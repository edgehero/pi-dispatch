import { test } from "node:test";
import assert from "node:assert/strict";
import { parsePauseWindows, loadPauseWindows, parseScopeString, pauseHoldOf, pauseHoldOfEverything, pauseHolds, pauseUntilMs, pauseWindowDigest, qualifiedScopeOf, scopeOf, unqualifiedScope, pauseRunEnd, windowEndAt, windowStartAfter } from "../src/pause-windows.mjs";
import { FORGE_KINDS } from "../src/forges.mjs";

const wrap = (windows) => JSON.stringify({ windows });
const parse = (windows) => parsePauseWindows(wrap(windows), "pw.json");
const ghJob = (repo) => ({ kind: "github", repo });
const localJob = (folder) => ({ kind: "local", folder });
const UTC = (y, mo, d, h, mi = 0) => Date.UTC(y, mo - 1, d, h, mi);

// ── validator ───────────────────────────────────────────────────────────────────────────────────────────

test("parsePauseWindows normalizes a full window and precomputes minutes", () => {
	const [w] = parse([{ scope: "acme/web", from: "22:00", to: "06:00", tz: "Europe/Amsterdam", days: ["Mon", "fri"], dateFrom: "2026-08-01", dateTo: "2026-08-31" }]);
	assert.equal(w.scope, "acme/web");
	assert.equal(w.fromMin, 22 * 60);
	assert.equal(w.toMin, 6 * 60);
	assert.equal(w.tz, "Europe/Amsterdam");
	assert.deepEqual(w.days, ["mon", "fri"]);
	assert.equal(w.dateFrom, "2026-08-01");
	assert.equal(w.dateTo, "2026-08-31");
});

test("parsePauseWindows defaults tz to UTC and drops optional fields when absent", () => {
	const [w] = parse([{ scope: "/srv/site", from: "09:00", to: "17:00" }]);
	assert.equal(w.tz, "UTC");
	assert.ok(!("days" in w) && !("dateFrom" in w) && !("dateTo" in w));
});

test("parsePauseWindows rejects malformed files fail-loud", () => {
	assert.throws(() => parsePauseWindows("{ not json", "pw.json"), /not valid JSON/);
	assert.throws(() => parsePauseWindows(JSON.stringify({}), "pw.json"), /must have a "windows" array/);
	assert.throws(() => parse(["nope"]), /must be an object/);
	assert.throws(() => parse([{ from: "09:00", to: "17:00" }]), /scope must be a non-empty string/);
	assert.throws(() => parse([{ scope: "x", from: "25:00", to: "06:00" }]), /from out of range/);
	assert.throws(() => parse([{ scope: "x", from: "9", to: "06:00" }]), /from must be "HH:MM"/);
	assert.throws(() => parse([{ scope: "x", from: "09:00", to: "09:00" }]), /from and to must differ/);
	assert.throws(() => parse([{ scope: "x", from: "09:00", to: "17:00", tz: "Mars/Phobos" }]), /not a valid IANA timezone/);
	assert.throws(() => parse([{ scope: "x", from: "09:00", to: "17:00", days: ["funday"] }]), /unknown weekday/);
	assert.throws(() => parse([{ scope: "x", from: "09:00", to: "17:00", days: [] }]), /non-empty array/);
	assert.throws(() => parse([{ scope: "x", from: "09:00", to: "17:00", dateFrom: "2026-13-01" }]), /dateFrom must be "YYYY-MM-DD"/);
	assert.throws(() => parse([{ scope: "x", from: "09:00", to: "17:00", dateFrom: "2026-08-31", dateTo: "2026-08-01" }]), /dateFrom must be <= dateTo/);
});

// ── loader ──────────────────────────────────────────────────────────────────────────────────────────────

test("loadPauseWindows returns [] when the file is unset (feature disabled)", () => {
	assert.deepEqual(loadPauseWindows({ pauseWindowsFile: null }), []);
});

test("loadPauseWindows throws when the configured file is missing, else parses it", () => {
	const cfg = { pauseWindowsFile: "/x/pw.json" };
	assert.throws(() => loadPauseWindows(cfg, { existsSync: () => false, readFileSync: () => "" }), /does not exist/);
	const windows = loadPauseWindows(cfg, { existsSync: () => true, readFileSync: () => wrap([{ scope: "a", from: "22:00", to: "06:00" }]) });
	assert.equal(windows.length, 1);
	assert.equal(windows[0].scope, "a");
});

// ── predicate: same-day window (UTC) ────────────────────────────────────────────────────────────────────

test("same-day UTC window: inside returns today's end, boundaries and outside return null", () => {
	const w = parse([{ scope: "acme/web", from: "09:00", to: "17:00" }]);
	assert.equal(pauseUntilMs(w, ghJob("acme/web"), UTC(2026, 7, 23, 12)), UTC(2026, 7, 23, 17), "inside -> ends 17:00 today");
	assert.equal(pauseUntilMs(w, ghJob("acme/web"), UTC(2026, 7, 23, 8, 59)), null, "before from");
	assert.equal(pauseUntilMs(w, ghJob("acme/web"), UTC(2026, 7, 23, 17)), null, "at to is already resumed (exclusive)");
});

// ── predicate: overnight window (UTC) ───────────────────────────────────────────────────────────────────

test("overnight UTC window: covers the evening and the following early morning to the same end", () => {
	const w = parse([{ scope: "acme/web", from: "22:00", to: "06:00" }]);
	assert.equal(pauseUntilMs(w, ghJob("acme/web"), UTC(2026, 7, 23, 23)), UTC(2026, 7, 24, 6), "23:00 -> ends 06:00 next day");
	assert.equal(pauseUntilMs(w, ghJob("acme/web"), UTC(2026, 7, 24, 3)), UTC(2026, 7, 24, 6), "03:00 (started prev night) -> ends 06:00 today");
	assert.equal(pauseUntilMs(w, ghJob("acme/web"), UTC(2026, 7, 24, 6)), null, "06:00 exclusive -> resumed");
	assert.equal(pauseUntilMs(w, ghJob("acme/web"), UTC(2026, 7, 24, 12)), null, "midday -> not paused");
});

// ── predicate: weekday + date gating ────────────────────────────────────────────────────────────────────

test("days gate the window's START day (2026-07-24 is a Friday)", () => {
	const w = parse([{ scope: "acme/web", from: "22:00", to: "06:00", days: ["fri"] }]);
	assert.equal(pauseUntilMs(w, ghJob("acme/web"), UTC(2026, 7, 24, 23)), UTC(2026, 7, 25, 6), "Fri night -> paused into Sat morning");
	assert.equal(pauseUntilMs(w, ghJob("acme/web"), UTC(2026, 7, 25, 3)), UTC(2026, 7, 25, 6), "Sat early morning still covered (started Fri)");
	assert.equal(pauseUntilMs(w, ghJob("acme/web"), UTC(2026, 7, 25, 23)), null, "Sat night not a Friday start -> not paused");
});

test("dateFrom/dateTo bound which days the window applies", () => {
	const w = parse([{ scope: "acme/web", from: "09:00", to: "17:00", dateFrom: "2026-08-01", dateTo: "2026-08-31" }]);
	assert.equal(pauseUntilMs(w, ghJob("acme/web"), UTC(2026, 8, 15, 12)), UTC(2026, 8, 15, 17), "in range -> paused");
	assert.equal(pauseUntilMs(w, ghJob("acme/web"), UTC(2026, 7, 31, 12)), null, "before range");
	assert.equal(pauseUntilMs(w, ghJob("acme/web"), UTC(2026, 9, 1, 12)), null, "after range");
});

// ── predicate: scope matching ───────────────────────────────────────────────────────────────────────────

test("scope matches repo (github) or folder (local), and * matches all", () => {
	assert.equal(scopeOf(ghJob("acme/web")), "acme/web");
	assert.equal(scopeOf(localJob("/srv/site")), "/srv/site");
	const repoW = parse([{ scope: "acme/web", from: "00:00", to: "23:59" }]);
	assert.ok(pauseUntilMs(repoW, ghJob("acme/web"), UTC(2026, 7, 23, 12)) !== null, "repo scope matches its github job");
	assert.equal(pauseUntilMs(repoW, localJob("/srv/site"), UTC(2026, 7, 23, 12)), null, "repo scope does not match a local job");
	const anyW = parse([{ scope: "*", from: "00:00", to: "23:59" }]);
	assert.ok(pauseUntilMs(anyW, ghJob("acme/web"), UTC(2026, 7, 23, 12)) !== null, "* matches github");
	assert.ok(pauseUntilMs(anyW, localJob("/srv/site"), UTC(2026, 7, 23, 12)) !== null, "* matches local");
	assert.equal(pauseUntilMs(anyW, { kind: "local" }, UTC(2026, 7, 23, 12)), null, "a job with no scope is never paused");
});

// ── predicate: non-UTC timezone (DST-correct via Intl) ──────────────────────────────────────────────────

test("a non-UTC window resolves its end in that zone's wall clock", () => {
	// 2026-07-23 23:00 America/New_York (EDT, UTC-4) == 2026-07-24 03:00 UTC. Window 22:00-06:00 EDT ends at
	// 2026-07-24 06:00 EDT == 2026-07-24 10:00 UTC.
	const w = parse([{ scope: "acme/web", from: "22:00", to: "06:00", tz: "America/New_York" }]);
	assert.equal(pauseUntilMs(w, ghJob("acme/web"), UTC(2026, 7, 24, 3)), UTC(2026, 7, 24, 10), "ends 06:00 New York == 10:00 UTC");
	assert.equal(pauseUntilMs(w, ghJob("acme/web"), UTC(2026, 7, 24, 12)), null, "08:00 EDT is past the window");
});

test("the latest end wins when two windows overlap; empty windows -> null", () => {
	const w = parse([
		{ scope: "acme/web", from: "22:00", to: "02:00" },
		{ scope: "acme/web", from: "22:00", to: "06:00" },
	]);
	assert.equal(pauseUntilMs(w, ghJob("acme/web"), UTC(2026, 7, 23, 23)), UTC(2026, 7, 24, 6), "held until the later end");
	assert.equal(pauseUntilMs([], ghJob("acme/web"), UTC(2026, 7, 23, 23)), null);
});

// ── forge-qualified scopes (issue #498) ─────────────────────────────────────────────────────────────────

test("qualifiedScopeOf is <kind>:<repo> for every forge kind (derived from FORGE_KINDS), the folder for a local job", () => {
	for (const kind of FORGE_KINDS) assert.equal(qualifiedScopeOf({ kind, repo: "acme/web" }), `${kind}:acme/web`);
	assert.equal(qualifiedScopeOf(localJob("/srv/site/")), "/srv/site/", "a local job's folder, unchanged");
	assert.equal(qualifiedScopeOf({ repo: "acme/web" }), null, "a forge job without kind");
	assert.equal(qualifiedScopeOf({ kind: "github" }), null, "a forge job without repo");
	assert.equal(qualifiedScopeOf(undefined), null);
	// NFC, like canonicalScope: an NFD repo name and an NFC one are one scope.
	assert.equal(qualifiedScopeOf({ kind: "github", repo: "acme/we\u0301b" }), "github:acme/w\u00e9b");
});

test("parseScopeString classifies local, qualified and bare, and refuses an unknown prefix naming the known kinds", () => {
	assert.deepEqual(parseScopeString("/srv/site"), { type: "local", kind: null, repo: null });
	assert.deepEqual(parseScopeString("C:\\srv"), { type: "local", kind: null, repo: null }, "a drive letter keeps today's handling");
	assert.deepEqual(parseScopeString("acme/web"), { type: "bare", kind: null, repo: null });
	assert.deepEqual(parseScopeString("acme/we:b"), { type: "bare", kind: null, repo: null }, "a colon after a slash is no prefix");
	for (const kind of FORGE_KINDS) assert.deepEqual(parseScopeString(`${kind}:acme/web`), { type: "qualified", kind, repo: "acme/web" });
	// The split is at the FIRST colon. No forge allows ":" in a repo or project path (GitHub, GitLab and Forgejo names are
	// [A-Za-z0-9._-] segments; Azure DevOps refuses ":" in project and repository names), so this never cuts a real repo.
	assert.deepEqual(parseScopeString("azure:proj/repo"), { type: "qualified", kind: "azure", repo: "proj/repo" });
	assert.throws(() => parseScopeString("gitub:acme/web"), (e) => e.piDispatchConfig === true && /unknown prefix "gitub:"/.test(e.message) && FORGE_KINDS.every((k) => e.message.includes(k)));
	assert.throws(() => parseScopeString("local:site"), /unknown prefix "local:"/);
	assert.throws(() => parseScopeString("forgejo: "), /names a forge and no repo/);
	assert.equal(unqualifiedScope("github:acme/web"), "acme/web");
	assert.equal(unqualifiedScope("acme/web"), "acme/web");
	assert.equal(unqualifiedScope("/srv/site"), "/srv/site");
});

test("parsePauseWindows accepts a qualified scope and refuses a near miss, naming the window", () => {
	const [w] = parse([{ scope: " github:acme/web ", from: "09:00", to: "17:00" }]);
	assert.equal(w.scope, "github:acme/web");
	assert.throws(() => parse([{ scope: "*", from: "09:00", to: "17:00" }, { scope: "gitub:acme/web", from: "09:00", to: "17:00" }]), (e) => /pause window at index 1/.test(e.message) && /unknown prefix/.test(e.message) && /pw\.json/.test(e.message));
	assert.equal(parse([{ scope: "*", from: "09:00", to: "17:00" }])[0].scope, "*", "* stays legal");
});

test("a qualified window pauses only its forge's job; a bare window pauses every forge's, as before", () => {
	const now = UTC(2026, 7, 23, 12);
	const fjJob = (repo) => ({ kind: "forgejo", repo });
	const qualified = parse([{ scope: "github:acme/web", from: "09:00", to: "17:00" }]);
	assert.equal(pauseUntilMs(qualified, ghJob("acme/web"), now), UTC(2026, 7, 23, 17));
	assert.equal(pauseUntilMs(qualified, fjJob("acme/web"), now), null, "the Forgejo job is not paused");
	const bare = parse([{ scope: "acme/web", from: "09:00", to: "17:00" }]);
	assert.equal(pauseUntilMs(bare, ghJob("acme/web"), now), UTC(2026, 7, 23, 17));
	assert.equal(pauseUntilMs(bare, fjJob("acme/web"), now), UTC(2026, 7, 23, 17));
	// scopeOf is unchanged: still the bare repo.
	assert.equal(scopeOf(fjJob("acme/web")), "acme/web");
});

test("parseScopeString refuses a qualified scope whose repo is not a forge repo's shape, and pause windows share the rule", () => {
	const refused = {
		"leading slash": "github:/acme/web",
		"trailing slash": "github:acme/web/",
		"empty segment": "github:acme//web",
		"whitespace at a segment's end": "github:acme /web",
		"whitespace at a segment's start": "github:acme/ web",
		"control character": "github:acme/web\tx",
		NUL: "github:acme/web\u0000",
		"a # tail": "github:acme/web#12",
		"a second prefix": "forgejo:github:acme/web",
		"one segment": "github:site",
	};
	for (const [what, scope] of Object.entries(refused)) {
		assert.throws(() => parseScopeString(scope), (e) => e.piDispatchConfig === true && /is not a forge repo/.test(e.message), what);
		assert.throws(() => parse([{ scope, from: "09:00", to: "17:00" }]), (e) => /pause window at index 0/.test(e.message) && /is not a forge repo/.test(e.message), `window: ${what}`);
	}
	assert.equal(parseScopeString("gitlab:group/sub/proj").repo, "group/sub/proj");
	// Azure DevOps names may hold spaces inside a segment: the window parses and pauses that Azure job only.
	const [w] = parse([{ scope: "azure:Fabrikam Fiber/Web App", from: "09:00", to: "17:00" }]);
	assert.equal(w.scope, "azure:Fabrikam Fiber/Web App");
	const now = UTC(2026, 7, 23, 12);
	assert.equal(pauseUntilMs([w], { kind: "azure", repo: "Fabrikam Fiber/Web App" }, now), UTC(2026, 7, 23, 17));
	assert.equal(pauseUntilMs([w], { kind: "github", repo: "Fabrikam Fiber/Web App" }, now), null);
});

// ── issue #846: a key written twice ─────────────────────────────────────────────────────────────────────

test("parsePauseWindows refuses a key written twice anywhere in the file, which JSON.parse would settle by keeping the last (#846)", () => {
	const two = '{"windows":[{"scope":"*","from":"01:00","to":"02:00"},{"scope":"*","from":"03:00","to":"04:00"}],"windows":[]}';
	assert.throws(() => parsePauseWindows(two, "pw.json"), (e) => e.piDispatchConfig === true && e.message === 'pause-windows file has a duplicate key "windows" at windows: JSON keeps the LAST value, so the file a person reads and the file that applies are not the same: pw.json');
	// Inside one window: the second `to` would quietly move the window's end.
	assert.throws(() => parsePauseWindows('{"windows":[{"scope":"*","from":"01:00","to":"02:00","to":"23:00"}]}', "pw.json"), /duplicate key "to" at windows\.0\.to/);
	// A key the file does not own is the file's too: the whole file is refused, as the triggers loader refuses its own.
	assert.throws(() => parsePauseWindows('{"windows":[],"note":1,"note":2}', "pw.json"), /duplicate key "note"/);
	// "Not valid JSON" stays the first thing said, and a doubled version is a broken file, never a newer one.
	assert.throws(() => parsePauseWindows('{"windows":[],"windows":', "pw.json"), /not valid JSON/);
	assert.throws(() => parsePauseWindows('{"version":1,"version":2,"windows":[]}', "pw.json"), (e) => /duplicate key "version"/.test(e.message) && e.newer !== true, "the duplicate is judged before the version JSON.parse keeps, which reads as newer");
	// The same key in two windows is two keys, not one written twice.
	assert.equal(parse([{ scope: "*", from: "01:00", to: "02:00" }, { scope: "*", from: "03:00", to: "04:00" }]).length, 2);
});

test("loadPauseWindows refuses a file with a key written twice, so the worker does not start on it (#846)", () => {
	const text = '{"windows":[{"scope":"*","from":"01:00","to":"02:00"}],"windows":[]}';
	assert.throws(() => loadPauseWindows({ pauseWindowsFile: "/d/pw.json" }, { existsSync: () => true, readFileSync: () => text }), (e) => e.piDispatchConfig === true && /duplicate key "windows"/.test(e.message));
});

// ── Issue #1298: which window holds a job ────────────────────────────────────────────────────────────────────────────

test("pauseHoldOf names the window that ends last, by a digest that both sides compute from the parsed file", () => {
	const text = JSON.stringify({ windows: [
		{ scope: "acme/web", from: "22:00", to: "06:00" },
		{ scope: "*", from: "21:00", to: "23:30", tz: "UTC" },
		{ scope: "other/repo", from: "00:00", to: "23:59" },
	] });
	const windows = parsePauseWindows(text, "pause-windows.json");
	const at = Date.UTC(2026, 6, 23, 23, 0);
	const job = { kind: "github", repo: "acme/web" };
	const held = pauseHoldOf(windows, job, at);
	assert.deepEqual(held, { until: Date.UTC(2026, 6, 24, 6, 0), window: pauseWindowDigest(windows[0]) }, "the overnight window ends last");
	assert.equal(held.until, pauseUntilMs(windows, job, at), "the same instant pauseUntilMs gives");
	assert.match(held.window, /^[0-9a-f]{16}$/);
	// A second parse of the same text gives the same digest (the console parses its own copy).
	assert.equal(pauseWindowDigest(parsePauseWindows(text, "x.json")[0]), held.window);
	// An edited window is a new digest; the scope or one weekday is enough.
	const edited = parsePauseWindows(JSON.stringify({ windows: [{ scope: "acme/web", from: "22:00", to: "06:00", days: ["mon"] }] }), "x.json");
	assert.notEqual(pauseWindowDigest(edited[0]), held.window);
	assert.equal(pauseHoldOf(windows, { kind: "github", repo: "acme/api" }, Date.UTC(2026, 6, 23, 12, 0)), null, "not paused: null");
	assert.equal(pauseHoldOf([], job, at), null);
	assert.equal(pauseWindowDigest(null), null);
});

test("two windows that end at once: the first in the file is the one named", () => {
	const windows = parsePauseWindows(JSON.stringify({ windows: [{ scope: "*", from: "22:00", to: "06:00" }, { scope: "acme/web", from: "23:00", to: "06:00" }] }), "x.json");
	assert.equal(pauseHoldOf(windows, { kind: "github", repo: "acme/web" }, Date.UTC(2026, 6, 23, 23, 30)).window, pauseWindowDigest(windows[0]));
});

test("a pause holds a job until a second before it ends, so a boundary tick never puts it back for a moment (#1325)", () => {
	const at = UTC(2026, 12, 14, 12);
	assert.equal(pauseHolds(null, at), false);
	assert.equal(pauseHolds({ until: at + 60_000 }, at), true);
	assert.equal(pauseHolds({ until: at + 1001 }, at), true);
	assert.equal(pauseHolds({ until: at + 1000 }, at), false);
	assert.equal(pauseHolds({ until: at }, at), false);
});

// ── the next start (issue #1360) ────────────────────────────────────────────────────────────────────────

test("windowStartAfter names the first start after an instant, never the window that is open, in the window's own zone", () => {
	const [daily] = parse([{ scope: "*", from: "18:00", to: "20:00" }]);
	assert.equal(windowStartAfter(daily, UTC(2026, 10, 8, 15)), UTC(2026, 10, 8, 18));
	assert.equal(windowStartAfter(daily, UTC(2026, 10, 8, 18)), UTC(2026, 10, 9, 18), "the start itself is not after itself");
	assert.equal(windowStartAfter(daily, UTC(2026, 10, 8, 19)), UTC(2026, 10, 9, 18), "open now: the next day's");
	// 02:00 in Amsterdam is 00:00 UTC in summer time and 01:00 after the clocks go back on 25 October 2026.
	const [night] = parse([{ scope: "*", from: "02:00", to: "06:00", tz: "Europe/Amsterdam" }]);
	assert.equal(windowStartAfter(night, UTC(2026, 10, 8, 15)), UTC(2026, 10, 9, 0));
	assert.equal(windowStartAfter(night, UTC(2026, 10, 25, 15)), UTC(2026, 10, 26, 1));
});

test("windowStartAfter keeps a window's weekdays and dates, and is null where no start falls within the days asked", () => {
	// 8 October 2026 is a Thursday.
	const [monday] = parse([{ scope: "*", from: "09:00", to: "10:00", days: ["mon"] }]);
	assert.equal(windowStartAfter(monday, UTC(2026, 10, 8, 15)), UTC(2026, 10, 12, 9));
	assert.equal(windowStartAfter(monday, UTC(2026, 10, 8, 15), { days: 3 }), null);
	const [thursday] = parse([{ scope: "*", from: "09:00", to: "10:00", days: ["thu"] }]);
	assert.equal(windowStartAfter(thursday, UTC(2026, 10, 8, 15)), UTC(2026, 10, 15, 9), "a week later, inside the default");
	const [dated] = parse([{ scope: "*", from: "22:00", to: "06:00", dateFrom: "2026-10-10", dateTo: "2026-10-10" }]);
	assert.equal(windowStartAfter(dated, UTC(2026, 10, 8, 15)), UTC(2026, 10, 10, 22));
	assert.equal(windowStartAfter(dated, UTC(2026, 10, 10, 23)), null, "its one night has started");
	const [past] = parse([{ scope: "*", from: "22:00", to: "06:00", dateTo: "2026-10-01" }]);
	assert.equal(windowStartAfter(past, UTC(2026, 10, 8, 15)), null);
});

test("windowStartAfter and windowEndAt agree: a minute into the start it names, the window is open", () => {
	const formatters = new Map();
	for (const w of parse([{ scope: "*", from: "22:00", to: "06:00", tz: "America/New_York", days: ["fri", "sun"] }, { scope: "acme/web", from: "00:00", to: "12:00", tz: "Asia/Tokyo" }])) {
		const start = windowStartAfter(w, UTC(2026, 10, 8, 15), { formatters });
		assert.equal(windowEndAt(w, start - 60_000), null);
		assert.ok(windowEndAt(w, start + 60_000) > start);
	}
	assert.equal(formatters.size, 2, "the caller's formatter cache is used");
});

test("near a clock change windowStartAfter names the minute windowEndAt opens at, in spring and in autumn", () => {
	const amsterdam = (from, to) => parse([{ scope: "*", from, to, tz: "Europe/Amsterdam" }])[0];
	// 25 October 2026: 02:59 is followed by 02:00 again, at 01:00 UTC. 01:30 is still summer time.
	assert.equal(windowStartAfter(amsterdam("01:30", "05:00"), UTC(2026, 10, 24, 20)), UTC(2026, 10, 24, 23, 30));
	assert.equal(windowStartAfter(amsterdam("02:30", "05:00"), UTC(2026, 10, 24, 20)), UTC(2026, 10, 25, 0, 30), "the first of the two");
	assert.equal(windowStartAfter(amsterdam("03:30", "05:00"), UTC(2026, 10, 24, 20)), UTC(2026, 10, 25, 2, 30));
	// 29 March 2026: 01:59 is followed by 03:00, at 01:00 UTC. 02:30 is never shown, so the window opens with the change.
	assert.equal(windowStartAfter(amsterdam("01:30", "05:00"), UTC(2026, 3, 28, 20)), UTC(2026, 3, 29, 0, 30));
	assert.equal(windowStartAfter(amsterdam("02:30", "05:00"), UTC(2026, 3, 28, 20)), UTC(2026, 3, 29, 1));
	assert.equal(windowStartAfter(amsterdam("03:30", "05:00"), UTC(2026, 3, 28, 20)), UTC(2026, 3, 29, 1, 30));
	// Sydney goes back at 03:00 on 5 April 2026, 16:00 UTC the day before: the clock is back inside a window that had ended.
	const [sydney] = parse([{ scope: "*", from: "22:00", to: "02:30", tz: "Australia/Sydney" }]);
	assert.equal(windowStartAfter(sydney, UTC(2026, 4, 4, 15, 40)), UTC(2026, 4, 4, 16));
	// And against windowEndAt itself, asked every five minutes, over windows and zones either side of Greenwich.
	const formatters = new Map();
	const holds = (w, at) => (windowEndAt(w, at, formatters) ?? 0) > at;
	const step = 5 * 60_000;
	for (const [tz, change] of [["Europe/Amsterdam", UTC(2026, 3, 29, 1)], ["Europe/Amsterdam", UTC(2026, 10, 25, 1)], ["America/New_York", UTC(2026, 3, 8, 7)], ["America/New_York", UTC(2026, 11, 1, 6)], ["Australia/Sydney", UTC(2026, 4, 4, 16)], ["Australia/Sydney", UTC(2026, 10, 3, 16)], ["Australia/Lord_Howe", UTC(2026, 4, 4, 15)]]) {
		for (const [from, to] of [["00:30", "01:30"], ["22:00", "02:30"], ["21:00", "01:45"], ["01:30", "02:30"], ["02:30", "03:30"], ["23:00", "02:15"], ["14:00", "02:30"]]) {
			const [w] = parse([{ scope: "*", from, to, tz }]);
			for (const now of [change - 4 * 3_600_000, change - 3_600_000, change - 1_800_000, change + 900_000]) {
				let opens = now + step;
				while (!(holds(w, opens) && !holds(w, opens - step))) opens += step;
				assert.equal(windowStartAfter(w, now, { formatters }), opens, `${tz} ${from} to ${to}, asked at ${new Date(now).toISOString()}`);
			}
		}
	}
});

test("pauseRunEnd follows a scope's windows that meet, to the end of the last, and no further than it is asked to", () => {
	const hour = 3_600_000;
	const at = UTC(2026, 10, 8, 23);
	const [evening, night, gap] = parse([{ scope: "*", from: "20:00", to: "00:00" }, { scope: "*", from: "00:00", to: "06:00" }, { scope: "*", from: "06:01", to: "08:00" }]);
	assert.deepEqual(pauseRunEnd([evening], at), { until: at + hour, more: false });
	assert.deepEqual(pauseRunEnd([night, evening, gap], at), { until: at + 7 * hour, more: false }, "a minute's gap ends it");
	assert.equal(pauseRunEnd([night, gap], at), null);
	assert.equal(pauseRunEnd([], at), null);
	const [day] = parse([{ scope: "*", from: "06:00", to: "20:00" }]);
	assert.deepEqual(pauseRunEnd([evening, night, day], at), { until: UTC(2026, 10, 16, 0), more: true }, "never open: a week looked at");
	assert.deepEqual(pauseRunEnd([evening, night], at, { withinMs: hour }), { until: at + hour, more: true });
	assert.deepEqual(pauseRunEnd([evening], at, { withinMs: hour }), { until: at + hour, more: false }, "one that ends where the look does ends");
	// Bounded by count too: 240 windows of six minutes that meet all day.
	const hhmm = (m) => `${String(Math.floor(m / 60) % 24).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}`;
	const short = parse(Array.from({ length: 240 }, (_, i) => ({ scope: "*", from: hhmm(i * 6), to: hhmm(i * 6 + 6) })));
	assert.deepEqual(pauseRunEnd(short, UTC(2026, 10, 8, 0)), { until: UTC(2026, 10, 8, 0) + 101 * 6 * 60_000, more: true });
});

test("on the night a clock changes a window holds while the clock shows a time inside it, and ends when it no longer does (issue #1587)", () => {
	const end = (tz, from, to, at) => { const e = windowEndAt(parse([{ scope: "*", from, to, tz }])[0], at); return e === null ? null : new Date(e).toISOString().slice(0, 16); };
	const ams = "Europe/Amsterdam";
	// 29 March 2026: 01:59 is followed by 03:00, at 01:00 UTC. The window of the issue, asked at its first minute and its last.
	assert.equal(end(ams, "00:30", "01:30", UTC(2026, 3, 28, 23, 30)), "2026-03-29T00:30");
	assert.equal(end(ams, "00:30", "01:30", UTC(2026, 3, 29, 0, 29)), "2026-03-29T00:30");
	assert.equal(end(ams, "00:30", "01:30", UTC(2026, 3, 29, 0, 30)), null);
	assert.equal(end(ams, "22:00", "02:30", UTC(2026, 3, 28, 22)), "2026-03-29T01:00", "a `to` the clock skips: the window ends with the change");
	assert.equal(end(ams, "22:00", "06:00", UTC(2026, 3, 28, 22)), "2026-03-29T04:00");
	// 25 October 2026: 02:59 is followed by 02:00 again, at 01:00 UTC. A `to` shown twice ends it twice.
	assert.equal(end(ams, "22:00", "02:30", UTC(2026, 10, 24, 21)), "2026-10-25T00:30", "the first 02:30");
	assert.equal(end(ams, "22:00", "02:30", UTC(2026, 10, 25, 0, 45)), null, "between the two the clock is past it");
	assert.equal(end(ams, "22:00", "02:30", UTC(2026, 10, 25, 1)), "2026-10-25T01:30", "and back inside, to the second");
	assert.equal(end(ams, "02:30", "05:00", UTC(2026, 10, 25, 0, 30)), "2026-10-25T01:00", "a clock that goes back out of the window ends it there");
	assert.equal(end(ams, "02:30", "05:00", UTC(2026, 10, 25, 1, 30)), "2026-10-25T04:00");
	assert.equal(end("Australia/Sydney", "20:00", "08:00", UTC(2026, 10, 3, 11)), "2026-10-03T21:00");
});

test("windowEndAt against the clock itself, minute by minute over both changes of a year in zones that change at other hours (issue #1587)", () => {
	const MIN = 60_000;
	const NAMES = ["sun", "mon", "tue", "wed", "thu", "fri", "sat"];
	const hhmm = (m) => `${String(Math.floor(m / 60)).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}`;
	const nights = [["Europe/Amsterdam", UTC(2026, 3, 28, 12)], ["Europe/Amsterdam", UTC(2026, 10, 24, 12)], ["America/New_York", UTC(2026, 3, 7, 17)], ["America/New_York", UTC(2026, 10, 31, 16)], ["Australia/Sydney", UTC(2026, 4, 4, 2)], ["Australia/Sydney", UTC(2026, 10, 3, 2)], ["America/Havana", UTC(2026, 3, 7, 17)], ["America/Havana", UTC(2026, 10, 31, 16)], ["Australia/Lord_Howe", UTC(2026, 4, 4, 2)], ["Asia/Beirut", UTC(2026, 3, 28, 10)]];
	const cuts = [[30, 90], [90, 150], [150, 210], [120, 180], [150, 60], [178, 172], [160, 126], [1320, 150], [1320, 360], [60, 1410], [0, 30], [1410, 0]];
	for (const [tz, from] of nights) {
		const clock = new Intl.DateTimeFormat("en-US", { timeZone: tz, hour12: false, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit" });
		// Two and a half days: a window that is on in the first day ends inside it.
		const shown = Array.from({ length: 3600 }, (_, i) => { const p = Object.fromEntries(clock.formatToParts(from + i * MIN).map((x) => [x.type, Number(x.value)])); return { min: (p.hour % 24) * 60 + p.minute, day: Date.UTC(p.year, p.month - 1, p.day) / 86_400_000 }; });
		const formatters = new Map();
		for (const [i, [a, b]] of cuts.entries()) {
			const days = i % 4 === 3 ? ["sat", "sun"] : null;
			const [w] = parse([{ scope: "*", from: hhmm(a), to: hhmm(b), tz, ...(days ? { days } : {}) }]);
			const runs = (day) => days === null || days.includes(NAMES[(day + 4) % 7]);
			const on = shown.map(({ min, day }) => (a < b ? min >= a && min < b && runs(day) : (min >= a && runs(day)) || (min < b && runs(day - 1))));
			const ends = new Array(on.length).fill(null);
			for (let m = on.length - 2; m >= 0; m--) if (on[m]) ends[m] = on[m + 1] ? ends[m + 1] : from + (m + 1) * MIN;
			for (let m = i % 5; m < 1500; m += 5) assert.equal(windowEndAt(w, from + m * MIN + 17_000, formatters), ends[m], `${tz} ${hhmm(a)} to ${hhmm(b)} at ${new Date(from + m * MIN).toISOString()}`);
		}
	}
});

test("pauseHoldOfEverything holds work with no scope by the windows over everything alone, and names the one that ends last (issue #1586)", () => {
	const at = UTC(2026, 10, 8, 12);
	const [day, late, repo, folder] = parse([{ scope: "*", from: "09:00", to: "17:00" }, { scope: "*", from: "11:00", to: "19:00" }, { scope: "acme/web", from: "09:00", to: "23:00" }, { scope: "/srv/site", from: "09:00", to: "23:00" }]);
	assert.deepEqual(pauseHoldOfEverything([day, late, repo, folder], at), { until: UTC(2026, 10, 8, 19), window: pauseWindowDigest(late) });
	assert.equal(pauseHoldOfEverything([repo, folder], at), null);
	assert.equal(pauseHoldOfEverything([day], UTC(2026, 10, 8, 18)), null);
	for (const none of [[], null, undefined]) assert.equal(pauseHoldOfEverything(none, at), null);
	assert.equal(pauseUntilMs([day], { kind: "local" }, at), null, "a job with no folder is still under no window of its own");
});
