import assert from "node:assert/strict";
import test from "node:test";
import { PLAN_PILOTS, fullestLimit, givesPlanUse, pilotsEnding, planHasRoom, planLimitName, planClock, planShare, planUseText, planUseView, planWorthALook } from "../src/plan-use-view.mjs";
import { SUBSCRIPTION_ROUTE_PROVIDERS } from "../src/subscription-routes.mjs";

const NOW = Date.parse("2026-12-08T15:42:00Z"), MINUTE = 60_000, HOUR = 60 * MINUTE;
const window = (usedPercent, over = {}) => ({ window: "seven-day", scope: "account", name: null, usedPercent, resetAt: NOW + 3 * 24 * HOUR, state: usedPercent >= 100 ? "exhausted" : "available", ...over });
const login = (windows, over = {}) => ({ provider: "anthropic", state: "connected", quota: { state: "available", until: null, observedAt: NOW - MINUTE, windows: [] }, use: { reading: windows === null ? null : { observedAt: NOW - MINUTE, windows, models: [] }, failedAt: null, full: null, runs7d: 4, runsToday: 1, workedAt: NOW - HOUR }, ...over });
const levels = (one, now = NOW, more = {}) => planUseView(one, now, more).limits.map((row) => row.level);

test("issue #1746: a limit is green under 80%, yellow from there and red at its end, and the account's come first", () => {
	const view = planUseView(login([window(84, { scope: "scoped", name: "Fable" }), window(61), window(79.9, { window: "five-hour" })]), NOW);
	assert.deepEqual(view.limits.map((row) => [row.name, row.level]), [["5 hours", "ok"], ["Week", "ok"], ["Week, Fable only", "high"]]);
	assert.deepEqual(levels(login([window(80), window(100, { window: "five-hour" })])), ["full", "high"]);
	assert.equal(planHasRoom(view), true); assert.equal(fullestLimit(view).usedPercent, 84); assert.equal(planWorthALook(view), "high");
});
test("issue #1746: a limit nobody here knows stands under its provider's own name", () => {
	assert.equal(planLimitName({ window: "other", scope: "scoped", name: "Something new" }), "Something new");
	assert.equal(planLimitName({ window: "seven-day", scope: "scoped", name: null }), "Week, for some models");
	assert.equal(planLimitName({ window: "other", scope: "account" }), "Another limit");
});
test("issue #1746: an old number is grey, no warning and no room: after 5 minutes, signed out, or with its machine off", () => {
	const near = login([window(97)]);
	assert.deepEqual(levels(near, NOW + 4 * MINUTE), ["high"]); assert.deepEqual(levels(near, NOW + 4 * MINUTE + 1), ["old"]);
	assert.deepEqual(levels(near, NOW, { away: true }), ["old"]); assert.deepEqual(levels({ ...near, state: "reauth-required" }), ["old"]);
	const later = planUseView(near, NOW + HOUR); assert.equal(planHasRoom(later), false); assert.equal(planWorthALook(later), null); assert.equal(later.at, NOW - MINUTE);
	assert.equal(planWorthALook(planUseView({ ...near, state: "disconnected" }, NOW)), "signed-out");
	assert.deepEqual(levels(login([window(10)], { use: { reading: { observedAt: NOW + HOUR, windows: [window(10)], models: [] } } })), ["old"], "a clock that is ahead is no new number");
});
test("issue #1746: after its reset an old number is gone, and so is each model's part of it", () => {
	const one = login([window(97, { resetAt: NOW + HOUR })]); one.use.reading.models = [{ id: "gemini-4-neon", usedPercent: 31 }];
	assert.equal(planUseView(one, NOW + HOUR - 1).models.length, 1);
	const view = planUseView(one, NOW + HOUR); assert.deepEqual([view.limits[0].gone, view.models.length, fullestLimit(view), planHasRoom(view)], [true, 0, null, false]);
});
test("issue #1746: ChatGPT has no number, whatever it is handed, and never has room", () => {
	const view = planUseView(login([window(12)], { provider: "openai" }), NOW);
	assert.deepEqual([view.gives, view.limits, view.at, planHasRoom(view), view.runs7d], [false, [], null, false, 4]);
	assert.deepEqual(SUBSCRIPTION_ROUTE_PROVIDERS.filter((provider) => givesPlanUse(provider) === false), ["openai"]); assert.equal(givesPlanUse("another"), null);
});
test("issue #1746: never read, an empty read and a failed one are three things", () => {
	const never = planUseView(login(null, { quota: null }), NOW); assert.deepEqual([never.at, never.limits, never.failedAt], [null, [], null]);
	const empty = planUseView(login([]), NOW); assert.deepEqual([empty.at, empty.limits, planHasRoom(empty)], [NOW - MINUTE, [], false]);
	const failed = login([window(40)]); failed.use.failedAt = NOW - 2; assert.equal(planUseView(failed, NOW).failedAt, NOW - 2);
	failed.use.failedAt = NOW - 2 * MINUTE; assert.equal(planUseView(failed, NOW).failedAt, null, "read since");
});
test("issue #1746: a machine of before says what its quota status measured, and an unknown limit is no 0%", () => {
	const old = { provider: "anthropic", state: "connected", quota: { state: "available", until: null, observedAt: NOW, windows: [{ window: "five-hour", scope: "account", usedPercent: 12, resetAt: null, state: "available" }, { window: "seven-day", scope: "account", usedPercent: null, resetAt: null, state: "unknown" }] } };
	const view = planUseView(old, NOW); assert.deepEqual(view.limits.map((row) => [row.name, row.level]), [["5 hours", "ok"], ["Week", "unknown"]]); assert.equal(view.runs7d, null);
});
test("issue #1746: full by the provider's own refusal is full, and over once its end has passed", () => {
	const full = { from: NOW - HOUR, until: NOW + HOUR, to: null }, one = login(null, { provider: "openai", quota: { state: "exhausted", until: NOW + HOUR, observedAt: NOW - HOUR, windows: [] } }); one.use.full = full;
	assert.deepEqual(planUseView(one, NOW).full, full); assert.equal(planWorthALook(planUseView(one, NOW)), "full");
	assert.deepEqual(planUseView(one, NOW + 2 * HOUR).full, { ...full, to: NOW + HOUR }); assert.equal(planWorthALook(planUseView(one, NOW + 2 * HOUR)), null);
	one.quota.until = null; one.use.full = { ...full, until: null }; assert.deepEqual(planUseView(one, NOW + 2 * HOUR).full, { from: NOW - HOUR, until: null, to: null });
});
test("issue #1746: a pilot is named from two weeks before its last day, for a provider that is used", () => {
	const at = (day) => pilotsEnding(Date.parse(`${day}T09:00:00Z`), { providers: ["google-ai-ultra", "anthropic"] }).map((row) => row.days);
	assert.deepEqual([at("2026-12-25"), at("2026-12-26"), at("2027-01-09"), at("2027-01-10")], [[], [14], [0], [-1]]);
	assert.deepEqual(pilotsEnding(Date.parse("2027-01-01T00:00:00Z"), { providers: ["anthropic"] }), []);
	assert.equal(PLAN_PILOTS["google-ai-ultra"].source, "https://aistudio.google.com/docs/google-ai-plan-in-other-apps");
});
test("issue #1746: a terminal has the same numbers and times as the pages, and no percent for ChatGPT", () => {
	const text = (one, company, now = NOW, more = {}) => planUseText(planUseView(one, now, more), now, { company });
	assert.deepEqual(text(login([window(61.4), window(99.6, { window: "five-hour", resetAt: NOW + HOUR })]), "Anthropic"), { read: "read 15:41", lines: ["5 hours: 99%, resets 16:42", "Week: 61%, resets Fri 15:42"] });
	assert.deepEqual(text(login([window(97, { resetAt: NOW + HOUR })]), "Anthropic", NOW + 2 * HOUR), { read: "read 15:41, old", lines: ["Week: not known since 16:42"] });
	assert.deepEqual(text(login(null, { quota: null }), "Google"), { read: null, lines: ["not read yet"] });
	assert.deepEqual(text(login([]), "Google").lines, ["Google gave no number, so how much is used is not known"]);
	const chat = login([window(12)], { provider: "openai", quota: { state: "exhausted", until: null, observedAt: NOW - HOUR, windows: [] } }); chat.use.full = { from: NOW - HOUR, until: null, to: null };
	const said = text(chat, "OpenAI"); assert.equal(said.read, null); assert.ok(said.lines.includes("full since 14:42, and OpenAI did not say until when")); assert.doesNotMatch(said.lines.join(" "), /%|room/);
	assert.deepEqual([planClock(NOW - 9 * 24 * HOUR, NOW), planShare(99.6), planShare(100)], ["29 Nov", "99%", "100%"]);
});

test("issue #1746: a limit without a number says so and is never 0%, and one full by a refusal alone has its end", () => {
	const none = window(null, { state: "unknown" }), shut = window(null, { window: "monthly", state: "exhausted", resetAt: NOW + HOUR });
	const view = planUseView(login([none, shut, window(20, { window: "five-hour" })]), NOW);
	assert.deepEqual(view.limits.map((row) => [row.name, row.level]), [["5 hours", "ok"], ["Week", "unknown"], ["Month", "full"]]);
	assert.equal(planHasRoom(planUseView(login([none]), NOW)), false); assert.equal(fullestLimit(view).usedPercent, 20);
	assert.deepEqual(planUseText(view, NOW, { company: "x" }).lines, ["5 hours: 20%, resets Fri 15:42", "Week: not known", "Month: full until 16:42"]);
});
test("issue #1746: the limits a machine's file leaves out are not shown, but for one that holds jobs", () => {
	const one = (used, over = {}) => planUseView({ ...login([window(12, { window: "five-hour" }), window(used), window(84, { scope: "scoped", name: "Fable" })]), quotaWindows: ["five-hour"], ...over }, NOW);
	const names = (view) => view.limits.map((row) => row.name);
	assert.deepEqual([names(one(61)), one(61).hidden], [["5 hours", "Week, Fable only"], 1]);
	assert.deepEqual(names(one(100)), ["5 hours", "Week", "Week, Fable only"]); assert.deepEqual(names(one(61, { reservePercent: 60 })), ["5 hours", "Week", "Week, Fable only"]);
	assert.equal(one(61, { quotaWindows: null }).hidden, 0, "a machine that does not say it leaves nothing out");
	assert.match(planUseText(planUseView({ ...login([window(5)]), quotaWindows: [] }, NOW), NOW, { company: "x" }).lines[0], /leaves its limits out/);
});
