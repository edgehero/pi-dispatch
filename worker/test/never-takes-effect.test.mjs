import assert from "node:assert/strict";
import { test } from "node:test";
import { NEVER_OPEN_HORIZON_MS, NEVER_REASONS, automationScope, neverOpens, neverTakesEffect, neverWords, possibleJobsOf } from "../src/never-takes-effect.mjs";
import { parsePauseWindows, pauseHoldOf, pauseHolds } from "../src/pause-windows.mjs";
import { parseProjects } from "../src/projects.mjs";
import { defaultRepeatStrategy } from "../src/queue.mjs";
import { parseScopedLimits } from "../src/scoped-limits.mjs";
import { SUBSCRIPTION_ROUTE_PROVIDERS } from "../src/subscription-routes.mjs";
import { parseTriggersDocument } from "../src/triggers.mjs";

// Issue #1325 (REQ-WHAT-APPLIES). The earlier-rule and labels proofs are held to the four real filters in
// receiver/test/never-earlier-rule.test.mjs; here is everything the worker's own files decide: a schedule with no next run,
// a job cap no window can hold, and a scope with no open hour.

const NOW = Date.UTC(2026, 11, 15, 12, 0);
const triggersOf = (triggers) => parseTriggersDocument(JSON.stringify({ version: 20, triggers }), "triggers.json").triggers;
const windowsOf = (windows) => parsePauseWindows(JSON.stringify({ windows }), "pause-windows.json");
const limitsOf = (limits) => parseScopedLimits(JSON.stringify({ version: 3, limits }), "scoped-limits.json");
const PROJECTS = parseProjects(JSON.stringify({ version: 1, projects: [{ id: "docs", members: ["github:acme/docs", "/srv/docs"] }] }), "projects.json");
const SETTINGS = { provider: "openrouter", model: "qwen3-coder", maxTurns: 30, maxCostUsd: "4.00" };
const PLANS = new Set(SUBSCRIPTION_ROUTE_PROVIDERS);

const nightly = (run = {}, on = {}) => ({ on: { type: "cron", id: "docs-nightly", pattern: "0 3 * * *", ...on }, run: { kind: "local", folder: "/srv/docs", flow: "tidy", task: "Tidy the docs", ...run } });
const onRepository = (run = {}) => ({ on: { type: "cron", id: "docs-weekly", pattern: "0 6 * * 1" }, run: { kind: "github", repository: "acme/docs", flow: "tidy", task: "Tidy the docs", ...run } });
const label = (run = {}, on = {}) => ({ on: { type: "label", any: ["pi:fix"], ...on }, run: { kind: "github", flow: "fix", ...run } });
const read = (input) => neverTakesEffect({ settings: SETTINGS, projects: PROJECTS, planProviders: PLANS, now: NOW, ...input, triggers: triggersOf(input.triggers ?? []) });
const capped = (triggers, more = {}) => read({ triggers, ...more }).notes.filter((n) => n.reason === "job-cap-over-window");

test("the clock is the caller's, and a clean set of files has nothing to say", () => {
	assert.throws(() => neverTakesEffect({ triggers: [] }), /clock/);
	assert.deepEqual(read({ triggers: [nightly(), label()] }), { notes: [], untold: [] });
	assert.equal(new Set(NEVER_REASONS).size, 5);
});

test("a schedule whose pattern has no next run never starts; one the scheduler refuses is the boot's to name", () => {
	const nextRunOf = (pattern) => defaultRepeatStrategy(NOW, { pattern });
	// No month of April and June has a 31st, and the scheduler takes such a pattern without a word. A 31st of February it
	// refuses, which stops the worker's start.
	const triggers = [nightly(), nightly({}, { id: "short", pattern: "0 0 31 4,6 *" }), nightly({}, { id: "refused", pattern: "0 0 31 2 *" }), nightly({}, { id: "leap", pattern: "0 0 29 2 *" })];
	assert.throws(() => nextRunOf("0 0 31 2 *"));
	assert.deepEqual(read({ triggers, nextRunOf }).notes, [{ reason: "no-next-run", index: 1 }]);
	assert.deepEqual(read({ triggers }).notes, [], "with nobody to ask, nothing is said");
});

test("a job cap above a window that applies never fits, and one equal to it does", () => {
	const limits = limitsOf([{ scope: "project:docs", dayUsd: "3.00" }]);
	assert.deepEqual(capped([nightly()], { limits }), [{ reason: "job-cap-over-window", index: 0, capMicros: 4_000_000, window: { ledger: "project", name: "docs", window: "day", capMicros: 3_000_000 }, pattern: nightly().on.pattern }]);
	assert.deepEqual(capped([nightly({ maxCostUsd: "3.00" })], { limits }), [], "equal fits, as a reservation does");
	assert.deepEqual(capped([nightly({ maxCostUsd: "3.000001" })], { limits }).length, 1);
	assert.deepEqual(capped([onRepository()], { limits }).length, 1, "a schedule on a repository of the project too");
	assert.deepEqual(capped([nightly({ folder: "/srv/site" })], { limits }), [], "a folder of no project is not the project's");
	assert.deepEqual(capped([nightly()], { limits: limitsOf([{ scope: "/srv/docs", weekUsd: "3.50" }]) })[0].window, { ledger: "scope", name: "/srv/docs", window: "week", capMicros: 3_500_000 });
	assert.deepEqual(capped([nightly()], { settings: { ...SETTINGS, dailyCostUsd: "3.00" } })[0].window, { ledger: "deployment", name: null, window: "day", capMicros: 3_000_000 });
});

test("a rule on a forge is held to what applies wherever it runs: its repository is the event's", () => {
	const scoped = limitsOf([{ scope: "acme/docs", dayUsd: "3.00" }, { scope: "project:docs", dayUsd: "3.00" }]);
	assert.deepEqual(capped([label()], { limits: scoped }), []);
	assert.equal(capped([label()], { limits: scoped, settings: { ...SETTINGS, monthlyCostUsd: "2.00" } }).length, 1);
	assert.equal(automationScope(triggersOf([label()])[0]), null);
	assert.deepEqual(automationScope(triggersOf([onRepository()])[0]), { kind: "github", repo: "acme/docs" });
	assert.equal(automationScope(triggersOf([{ on: { type: "label", any: ["pi"] }, run: { kind: "azure", repository: "web", flow: "fix" } }])[0]), null, "an Azure rule names no project");
});

test("only where every model a job can draw reserves dollars", () => {
	const settings = { ...SETTINGS, dailyCostUsd: "3.00" };
	const pool = (candidates, more = {}) => nightly({ models: candidates, maxCostUsd: "4.00", modelSelection: { strategy: "random", candidates }, ...more });
	assert.equal(capped([pool(["openrouter/qwen3-coder", "openrouter/glm-5"])], { settings }).length, 1);
	assert.deepEqual(capped([pool(["openrouter/qwen3-coder", "anthropic/claude-sonnet-5-5"])], { settings }), [], "a plan's draw reserves none, so such a rule starts");
	assert.equal(capped([pool(["openrouter/qwen3-coder", "anthropic/claude-sonnet-5-5"])], { settings, planProviders: new Set() }).length, 1, "with no plan on any machine each draw is paid");
	assert.deepEqual(capped([nightly({ provider: "anthropic", model: "claude-sonnet-5-5", models: ["anthropic/claude-sonnet-5-5"] })], { settings }), []);
	assert.equal(capped([nightly({ provider: "anthropic", model: "claude-sonnet-5-5" })], { settings }).length, 1, "with no list it may switch to any model, so its cap is held");
	assert.deepEqual(capped([nightly({ fallbackModels: ["anthropic/claude-sonnet-5-5"], models: ["openrouter/qwen3-coder", "anthropic/claude-sonnet-5-5"] })], { settings }), [], "its fallback may start");
	const free = { models: { providers: { lab: { baseUrl: "http://10.0.0.2:8000/v1", api: "openai-completions", models: [{ id: "small", cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 } }] } } }, endpoints: [{ id: "gpu", host: "10.0.0.2", port: 8000, slots: 1 }] };
	assert.deepEqual(capped([nightly({ provider: "lab", model: "small", models: ["lab/small"] })], { settings, modelEndpoints: free }), [], "a free local model reserves none");
});

test("a model's own window counts only where each draw meets one, and never against a provider that may be on a plan", () => {
	const both = ["openrouter/qwen3-coder", "openrouter/glm-5"];
	const pool = nightly({ models: both, modelSelection: { strategy: "random", candidates: both } });
	const one = limitsOf([{ scope: "model:openrouter/qwen3-coder", dayUsd: "1.00" }]);
	assert.deepEqual(capped([pool], { limits: one }), [], "the other candidate starts");
	assert.equal(capped([pool], { limits: limitsOf([{ scope: "model:openrouter/qwen3-coder", dayUsd: "1.00" }, { scope: "model:openrouter/glm-5", dayUsd: "1.00" }]) }).length, 1);
	assert.deepEqual(capped([nightly()], { limits: one })[0].window, { ledger: "model", name: "openrouter/qwen3-coder", window: "day", capMicros: 1_000_000 });
	assert.deepEqual(capped([nightly({ models: ["openrouter/glm-5", "anthropic/claude-sonnet-5-5"], model: "glm-5" })], { limits: limitsOf([{ scope: "model:anthropic/claude-sonnet-5-5", dayUsd: "1.00" }]) }), []);
});

test("what the files do not settle is not said: a role, no cap, and a cap in a word this build does not know", () => {
	const settings = { ...SETTINGS, dailyCostUsd: "3.00" };
	assert.deepEqual(capped([nightly({ model: "role:strong" })], { settings }), []);
	assert.deepEqual(capped([nightly()], { settings: { ...settings, maxCostUsd: null } }), []);
	const [entry] = triggersOf([nightly()]);
	assert.equal(possibleJobsOf({ ...entry, run: { ...entry.run, maxCostUsd: "lifted" } }, { settings }), null);
	assert.deepEqual(neverTakesEffect({ triggers: [{ ...entry, run: { ...entry.run, maxCostUsd: "lifted" } }], settings, now: NOW }).notes, []);
});

test("a file that does not load is named, so silence is never read as nothing wrong", () => {
	assert.deepEqual(read({ triggers: [nightly()], windows: null }).untold, [{ reason: "no-open-hour", file: "pause-windows" }]);
	assert.deepEqual(read({ triggers: [nightly()], limits: null }).untold, [{ reason: "job-cap-over-window", file: "scoped-limits" }]);
	assert.deepEqual(read({ triggers: [nightly()], settings: null }).untold, [{ reason: "job-cap-over-window", file: "settings" }]);
	assert.deepEqual(read({ triggers: [nightly()], projects: null }).untold, [{ reason: "job-cap-over-window", file: "projects" }]);
	assert.deepEqual(read({ triggers: [nightly()], modelEndpointsUnread: true }).untold, [{ reason: "job-cap-over-window", file: "model-endpoints" }]);
	assert.deepEqual(read({ triggers: [nightly()], settings: { ...SETTINGS, dailyCostUsd: "a lot" } }).untold, [{ reason: "job-cap-over-window", file: "settings" }]);
});

// ── No open hour ─────────────────────────────────────────────────────────────────────────────────────────────────────

const DAY_AND_NIGHT = [{ scope: "acme/docs", from: "20:00", to: "08:00" }, { scope: "acme/docs", from: "08:00", to: "20:00" }];
const DOCS = { kind: "github", repo: "acme/docs" };
const opens = (windows, job = DOCS, now = NOW) => !neverOpens(windowsOf(windows), job, now);

test("two windows that meet leave no open minute; one window, however long, only delays", () => {
	assert.equal(opens(DAY_AND_NIGHT), false);
	assert.equal(opens([{ scope: "acme/docs", from: "00:00", to: "23:59" }]), true);
	assert.equal(opens([{ scope: "acme/docs", from: "00:00", to: "23:59" }, { scope: "acme/docs", from: "23:00", to: "00:10" }]), false);
	assert.equal(opens([DAY_AND_NIGHT[0], { ...DAY_AND_NIGHT[1], from: "08:01" }]), true, "one open minute is open");
	assert.equal(opens([DAY_AND_NIGHT[0], { ...DAY_AND_NIGHT[1], days: ["mon", "tue", "wed", "thu", "fri", "sat"] }]), true, "Sunday's day is open");
	assert.equal(opens([DAY_AND_NIGHT[0], { ...DAY_AND_NIGHT[1], dateTo: "2030-01-01" }]), true, "a window with a date ends");
	assert.equal(opens([DAY_AND_NIGHT[0], { ...DAY_AND_NIGHT[1], scope: "acme/web" }]), true, "another repository's window is not this one's");
	assert.equal(opens([DAY_AND_NIGHT[0], { ...DAY_AND_NIGHT[1], scope: "*" }]), false, "one over everything is");
	assert.equal(opens([DAY_AND_NIGHT[0], { ...DAY_AND_NIGHT[1], scope: "github:acme/docs" }]), false);
	assert.equal(opens([DAY_AND_NIGHT[0], { ...DAY_AND_NIGHT[1], scope: "forgejo:acme/docs" }]), true, "nor another forge's");
});

test("time zones and clock changes count, over the whole coming year", () => {
	const amsterdam = { tz: "Europe/Amsterdam" };
	assert.equal(opens(DAY_AND_NIGHT.map((w) => ({ ...w, ...amsterdam }))), false, "both move together");
	// Twelve hours in UTC and twelve in Amsterdam: the summer's hour opens a gap, in March and not before.
	const mixed = [{ scope: "acme/docs", from: "20:00", to: "08:00" }, { scope: "acme/docs", from: "09:00", to: "21:00", ...amsterdam }];
	assert.equal(opens(mixed), true);
	const winter = pauseHoldOf(windowsOf(mixed), DOCS, Date.UTC(2027, 0, 12, 7, 59));
	assert.ok(pauseHolds(winter, Date.UTC(2027, 0, 12, 7, 59)), "in winter they meet");
	assert.equal(opens([mixed[0], { ...mixed[1], to: "22:00" }]), false, "an hour's overlap covers it");
	// London and New York change on different Sundays, so the gap is some weeks of spring alone.
	const ocean = [{ scope: "acme/docs", from: "20:00", to: "08:00", tz: "Europe/London" }, { scope: "acme/docs", from: "03:00", to: "15:00", tz: "America/New_York" }];
	assert.equal(opens(ocean), true);
});

/** The open minutes of `days` by the pickup's own test. */
function openMinutes(windows, days, step = 1) {
	const parsed = windowsOf(windows);
	const formatters = new Map();
	return days.flatMap(([from, length]) => Array.from({ length: Math.ceil((length * 24 * 60) / step) }, (_, i) => from + i * step * 60_000)).filter((at) => !pauseHolds(pauseHoldOf(parsed, DOCS, at, formatters), at));
}

test("the night a clock skips an hour is closed where windows meet inside it: the first ends and the next starts with the change (issue #1587)", () => {
	const zoned = (from, to) => ({ scope: "acme/docs", from, to, tz: "Europe/Amsterdam" });
	// 02:30 does not exist on 28 March 2027: the window to it is on until 03:00, when the clock is in the next.
	const skipped = [zoned("02:30", "14:00"), zoned("14:00", "02:30")];
	assert.equal(openMinutes(skipped, [[Date.UTC(2027, 2, 27), 2]]).length, 0);
	assert.equal(opens(skipped), false);
	assert.equal(opens([zoned("02:30", "14:00"), zoned("14:00", "01:59")]), true, "a minute the clock does show is still open");
	assert.equal(opens([zoned("03:00", "14:00"), zoned("14:00", "03:00")]), false);
	assert.equal(opens([zoned("02:30", "14:00"), zoned("14:00", "04:00")]), false, "an overlap covers it");
});

test("and the night one repeats an hour: the clock goes back out of one window and into the other (issue #1587)", () => {
	// New York repeats 01:00 to 02:00 on 7 November 2027. The window from 01:45 holds to the change, the one to 01:45 holds the
	// second 01:00 to 01:45, and the first holds again from there.
	const zoned = (from, to) => ({ scope: "acme/docs", from, to, tz: "America/New_York" });
	const repeated = [zoned("01:45", "09:30"), zoned("08:30", "01:45")];
	assert.equal(openMinutes(repeated, [[Date.UTC(2027, 10, 7), 1]]).length, 0);
	assert.equal(opens(repeated), false);
	// What no window covers is open both times the clock shows it.
	assert.equal(openMinutes([repeated[0], zoned("08:30", "01:00")], [[Date.UTC(2027, 10, 7), 1]]).length, 90);
});

test("the proof agrees with the pickup's own test, over windows drawn at random", () => {
	// A whole year is half a million questions, so each file is asked over a week and over the days a clock changes, where a gap
	// can hide.
	const times = ["00:00", "02:00", "02:30", "03:00", "08:00", "20:00", "23:30"];
	const changes = [Date.UTC(2027, 2, 14), Date.UTC(2027, 2, 28), Date.UTC(2027, 9, 31), Date.UTC(2027, 10, 7)].map((day) => [day, 1]);
	let state = 5;
	const pick = (list) => list[(state = (Math.imul(state, 1_103_515_245) + 12_345) >>> 0, (state >>> 16) % list.length)];
	let closed = 0;
	for (let file = 0; file < 40; file++) {
		const tz = pick([undefined, "Europe/Amsterdam", "America/New_York"]);
		const cut = [pick(times), pick(times), pick(times)];
		const windows = [[cut[0], cut[1]], [cut[1], cut[2]], [cut[2], cut[0]]].filter(([from, to]) => from !== to).map(([from, to]) => ({ scope: "acme/docs", from, to, ...(tz ? { tz } : {}), ...(pick([0, 0, 0, 1]) ? { days: ["sat", "sun"] } : {}) }));
		if (windows.length < 2) continue;
		const says = neverOpens(windowsOf(windows), DOCS, NOW);
		if (says) closed += 1;
		assert.equal(says, openMinutes(windows, changes, 5).length + openMinutes(windows, [[NOW, 7]], 30).length === 0, JSON.stringify(windows));
	}
	assert.ok(closed > 3, `${closed} files leave no open hour`);
	assert.ok(NEVER_OPEN_HORIZON_MS > 366 * 86_400_000);
});

test("the notes name each closed scope once, with its windows and the rules known to run there", () => {
	const triggers = [label(), onRepository(), nightly()];
	assert.deepEqual(read({ triggers, windows: windowsOf(DAY_AND_NIGHT) }).notes, [{ reason: "no-open-hour", scope: "acme/docs", windows: 2, rules: [1] }]);
	const folder = DAY_AND_NIGHT.map((w) => ({ ...w, scope: "/srv/docs" }));
	assert.deepEqual(read({ triggers, windows: windowsOf(folder) }).notes, [{ reason: "no-open-hour", scope: "/srv/docs", windows: 2, rules: [2] }]);
	const all = DAY_AND_NIGHT.map((w) => ({ ...w, scope: "*" }));
	assert.deepEqual(read({ triggers, windows: windowsOf([...all, ...DAY_AND_NIGHT]) }).notes, [{ reason: "no-open-hour", scope: "*", windows: 2, rules: [0, 1, 2] }], "everything is closed, said once");
	assert.deepEqual(read({ triggers, windows: windowsOf([all[0], DAY_AND_NIGHT[1]]) }).notes, [{ reason: "no-open-hour", scope: "acme/docs", windows: 2, rules: [1] }], "with the window over everything counted");
});

test("a watch rule's cap is left alone: its findings run under its own day's count, on a model its file may not name", () => {
	const watch = { on: { type: "watch", id: "errors", source: "prod", fingerprint: ["service"], minCount: 5, window: "10m", cooldown: "6h", maxPerDay: 4 }, run: { kind: "local", mode: "investigate", folder: "/srv/docs", flow: "triage", task: "Investigate", maxCostUsd: "4.00" } };
	const { triggers } = parseTriggersDocument(JSON.stringify({ version: 20, watchSources: { prod: { verify: "hmac-sha256", secretEnv: "WATCH_PROD_SECRET", maxPerDay: 10 } }, triggers: [watch, nightly()] }), "triggers.json");
	const { notes } = neverTakesEffect({ settings: SETTINGS, projects: PROJECTS, planProviders: PLANS, now: NOW, triggers, limits: limitsOf([{ scope: "project:docs", dayUsd: "3.00" }]) });
	assert.deepEqual(notes.filter((n) => n.reason === "job-cap-over-window").map((n) => n.index), [1], "the schedule beside it is judged");
});

test("a schedule that never fits is refused every night, every day or every time, by when it runs", () => {
	const title = (pattern, names = {}) => neverWords({ reason: "job-cap-over-window", index: 8, capMicros: 4_000_000, window: { ledger: "project", name: "docs", window: "day", capMicros: 3_000_000 }, ...(pattern === undefined ? {} : { pattern }) }, names).title;
	assert.equal(title("0 6 * * *", { titleOf: () => "Docs nightly" }), "Docs nightly is refused every night", "the card's own words");
	assert.deepEqual(["30 23 * * *", "0 14 * * *", "0 */2 * * *", "0 3 * * 1", undefined].map((pattern) => title(pattern)), ["Rule 9 is refused every night", "Rule 9 is refused every day", "Rule 9 is refused every time", "Rule 9 is refused every time", "Rule 9 is refused every time"]);
});
