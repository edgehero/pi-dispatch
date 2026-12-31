import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { appendFileSync, mkdirSync, readFileSync, readdirSync, statSync, symlinkSync, utimesSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { DEFER_WHYS } from "../src/defer-reasons.mjs";
import { FORGE_KINDS, RUN_KINDS } from "../src/forges.mjs";
import {
	LIFECYCLE_DAY_GRACE_MS,
	LIFECYCLE_DIR,
	LIFECYCLE_EVENTS,
	LIFECYCLE_FIELDS,
	LIFECYCLE_LINE_MAX,
	LIFECYCLE_LOG_EVERY_MS,
	LIFECYCLE_OUTCOMES,
	LIFECYCLE_READ_BYTES_MAX,
	LIFECYCLE_READ_LINES_MAX,
	LIFECYCLE_TRIGGER_ID_RE,
	LIFECYCLE_WRITERS,
	RECEIVER_DROP_OTHER,
	RECEIVER_DROP_REASONS,
	lifecycleAdmittedFields,
	lifecycleFollows,
	lifecycleJobFields,
	lifecycleLineOf,
	lifecycleRemovalLines,
	makeLifecycleFeed,
	makeLifecycleFeedReaper,
	parseLifecycleCursor,
	readLifecycleFeed,
	workerAdmits,
} from "../src/lifecycle-feed.mjs";
import { LOCAL_EVENT_ID_RE } from "../src/local-event-identity.mjs";
import { CRON_ID_MAX, parseTriggers } from "../src/triggers.mjs";
import { WATCH_ID_RE } from "../src/watch-contract.mjs";
import { tempDir } from "./helpers/temp-dir.mjs";

// The job lifecycle feed (issue #1136, `INT-JOB-LIFECYCLE-FEED`): the writer against a recording fs and an injected
// clock (the flag and modes of each call, one append per line, the UTC day a line's file is, the bound's rewrite and
// refusal, the hourly lines, never a throw, the closed fields), the reaper and the cursor reader against a temporary
// logs folder, and two child processes appending at once. No Valkey, no network.

const T0 = Date.UTC(2026, 10, 29, 12, 0, 0);
const DAY = 86_400_000;

/** A fs that records every call and keeps appended text by path, failing where `fail` says. */
function recordingFs({ fail = () => null } = {}) {
	const calls = [];
	const files = new Map();
	return {
		calls,
		files,
		mkdirSync(path, opts) {
			calls.push(["mkdirSync", path, opts]);
			const error = fail("mkdirSync", path);
			if (error) throw error;
		},
		appendFileSync(path, text, opts) {
			calls.push(["appendFileSync", path, text, opts]);
			const error = fail("appendFileSync", path);
			if (error) throw error;
			files.set(path, (files.get(path) ?? "") + text);
		},
	};
}

const errno = (code) => Object.assign(new Error(code), { code });
const linesOf = (text) => text.split("\n").filter((l) => l !== "").map((l) => JSON.parse(l));

test("each line is one append with the a flag and mode 0600, after a mkdir of the folder 0700, into the file of its UTC day", () => {
	const fs = recordingFs();
	const feed = makeLifecycleFeed({ logsDir: "/logs", writer: "worker", host: "mini2", fs, now: () => T0 });
	assert.equal(feed.write("admitted", { jobId: "repeat:nightly:1", kind: "local", trigger: "nightly", target: { folder: "/srv/app" } }), true);
	assert.equal(feed.write("started", { jobId: "repeat:nightly:1", venue: "local", attempt: 1, trigger: "nightly", target: { folder: "/srv/app" } }), true);
	assert.deepEqual(fs.calls.map((c) => c[0]), ["mkdirSync", "appendFileSync", "mkdirSync", "appendFileSync"], "one append per line");
	const [, dir, mkdirOpts] = fs.calls[0];
	assert.equal(dir, join("/logs", LIFECYCLE_DIR));
	assert.deepEqual(mkdirOpts, { recursive: true, mode: 0o700 });
	const [, path, text, opts] = fs.calls[1];
	assert.equal(path, join("/logs", "lifecycle", "2026-11-29.jsonl"));
	assert.deepEqual(opts, { flag: "a", mode: 0o600 });
	assert.ok(text.endsWith("\n") && text.indexOf("\n") === text.length - 1, "one line, one newline, at its end");
	assert.deepEqual(JSON.parse(text), { v: 1, ts: "2026-11-29T12:00:00.000Z", event: "admitted", writer: "worker", host: "mini2", jobId: "repeat:nightly:1", kind: "local", trigger: "nightly", target: { folder: "/srv/app" } });
	assert.deepEqual(Object.keys(linesOf(fs.files.get(path))[1]), ["v", "ts", "event", "writer", "host", "jobId", "recoveryOf", "venue", "attempt", "trigger", "target"], "the envelope, then the event's fields in order");
});

test("a line's file is the UTC day of its ts: 23:59:59.999 is the day before, 00:00:00.000 the next, in a zone 14 hours ahead too", () => {
	// A zone far from UTC, so a writer that took the local date would name the next day's file for both lines, on a
	// runner whose zone is UTC as well as on one whose is not.
	const zone = process.env.TZ;
	process.env.TZ = "Pacific/Kiritimati";
	try {
		const fs = recordingFs();
		let at = Date.UTC(2026, 10, 29, 23, 59, 59, 999);
		assert.equal(new Date(at).getDate(), 30, "the zone took effect: the local date is a day ahead");
		const feed = makeLifecycleFeed({ logsDir: "/logs", writer: "receiver", host: "edge", fs, now: () => at });
		feed.write("dropped", { reason: "self", forge: "github", target: null });
		at += 1;
		feed.write("dropped", { reason: "self", forge: "github", target: null });
		const paths = fs.calls.filter((c) => c[0] === "appendFileSync").map((c) => c[1]);
		assert.deepEqual(paths, [join("/logs", "lifecycle", "2026-11-29.jsonl"), join("/logs", "lifecycle", "2026-11-30.jsonl")]);
		assert.equal(linesOf(fs.files.get(paths[1]))[0].ts, "2026-11-30T00:00:00.000Z");
	} finally {
		if (zone === undefined) delete process.env.TZ;
		else process.env.TZ = zone;
	}
});

test("a real folder and file get the modes 0700 and 0600, and two writes append two lines", () => {
	const logsDir = tempDir("pi-lifecycle-");
	const feed = makeLifecycleFeed({ logsDir, writer: "worker", host: "mini2", now: () => T0 });
	feed.write("parked", { jobId: "gh-1", trigger: 0, target: { repo: "github:acme/web", type: "issue", number: 7 } });
	feed.write("ended", { jobId: "gh-1", outcome: "completed", reason: "awaiting-input", budgetReservedMicros: 250000, costMicros: 1234, settledMicros: 1234, trigger: 0, target: { repo: "github:acme/web", type: "issue", number: 7 } });
	const dir = join(logsDir, "lifecycle");
	assert.equal(statSync(dir).mode & 0o777, 0o700);
	const file = join(dir, "2026-11-29.jsonl");
	assert.equal(statSync(file).mode & 0o777, 0o600);
	assert.deepEqual(linesOf(readFileSync(file, "utf8")).map((l) => l.event), ["parked", "ended"]);
});

test("enabled false writes nothing and touches no fs; an unknown event is refused without a call", () => {
	const fs = recordingFs();
	const off = makeLifecycleFeed({ logsDir: "/logs", writer: "worker", host: "mini2", enabled: false, fs, now: () => T0 });
	assert.equal(off.write("admitted", { jobId: "j1" }), false);
	const on = makeLifecycleFeed({ logsDir: "/logs", writer: "worker", host: "mini2", fs, now: () => T0 });
	assert.equal(on.write("finished", { jobId: "j1" }), false);
	assert.deepEqual(fs.calls, []);
	assert.throws(() => makeLifecycleFeed({ logsDir: "/logs", writer: "admin", fs }), /writer of worker, receiver, poller, cli, console, panel/);
	assert.deepEqual(LIFECYCLE_WRITERS, ["worker", "receiver", "poller", "cli", "console", "panel"]);
});

test("a write never throws: an fs that throws on every call, a clock that throws, a logger that throws, getters that throw", () => {
	const throwing = new Proxy({}, { get: () => () => { throw errno("EACCES"); } });
	const feed = makeLifecycleFeed({ logsDir: "/logs", writer: "worker", host: "mini2", fs: throwing, now: () => T0, log: () => { throw new Error("log"); } });
	assert.equal(feed.write("admitted", { jobId: "j1", kind: "local" }), false);
	const clockless = makeLifecycleFeed({ logsDir: "/logs", writer: "worker", host: "mini2", fs: recordingFs(), now: () => { throw new Error("clock"); } });
	assert.equal(clockless.write("admitted", { jobId: "j1" }), false);
	const hostile = { get jobId() { throw new Error("getter"); } };
	assert.equal(makeLifecycleFeed({ logsDir: "/logs", writer: "worker", fs: recordingFs(), now: () => T0 }).write("admitted", hostile), false);
	assert.equal(feed.write("admitted", null), false, "null fields still reach the failing fs and say so, never throw");
});

test("issue #1780: a line written through a mark is left out where a line of the same job was added since, and never where only another job's was", () => {
	const logsDir = tempDir("pi-lifecycle-mark-");
	let at = T0;
	const worker = makeLifecycleFeed({ logsDir, writer: "worker", host: "mini2", now: () => at });
	const console_ = makeLifecycleFeed({ logsDir, writer: "console", host: "mini2", now: () => at });
	const events = () => readLifecycleFeed({ logsDir, now: () => at }).lines.map((l) => `${l.writer} ${l.event} ${l.jobId}`);
	assert.equal(console_.mark()("admitted", { jobId: "gh-1", kind: "github" }), true, "no file yet");
	worker.write("ended", { jobId: "gh-1", outcome: "failed" });
	const before = console_.mark();
	worker.write("started", { jobId: "gh-11", attempt: 1 });
	worker.write("deduplicated", { survivingJobId: "gh-1" });
	assert.equal(before("deferred", { jobId: "gh-1", why: "retry", until: null }), true, "an older line of the job, another job and a delivery folded into it are no pickup");
	const late = console_.mark();
	worker.write("started", { jobId: "gh-1", attempt: 1 });
	worker.write("ended", { jobId: "gh-1", outcome: "completed" });
	assert.equal(late("deferred", { jobId: "gh-1", why: "retry", until: null }), false);
	// The pickup may be on either side of midnight.
	at = Date.UTC(2026, 10, 29, 23, 59, 59, 900);
	const [dusk, dawn, quiet] = [console_.mark(), console_.mark(), console_.mark()];
	worker.write("started", { jobId: "gh-2", attempt: 1 });
	at += 200;
	worker.write("started", { jobId: "gh-3", attempt: 1 });
	assert.equal(dusk("admitted", { jobId: "gh-2", kind: "github" }), false);
	assert.equal(dawn("admitted", { jobId: "gh-3", kind: "github" }), false);
	assert.equal(quiet("admitted", { jobId: "gh-4", kind: "github" }), true);
	assert.deepEqual(events().filter((line) => line.startsWith("console")), ["console admitted gh-1", "console deferred gh-1"], "the first day; the next one is read once it ended");
});

test("issue #1780: a mark whose look fails writes nothing and never throws; a feed that is off marks nothing", () => {
	const real = { mkdirSync, appendFileSync, statSync };
	const wrote = [];
	const spy = { ...real, mkdirSync: () => {}, appendFileSync: (path) => wrote.push(path) };
	const failing = (fs, now = () => T0) => makeLifecycleFeed({ logsDir: "/logs", writer: "console", host: "mini2", fs, now });
	const line = ["deferred", { jobId: "gh-1", why: "retry", until: null }];
	assert.equal(failing({ ...spy, statSync: () => { throw errno("EACCES"); } }).mark()(...line), false);
	let sizes = [0, 40];
	assert.equal(failing({ ...spy, statSync: () => ({ size: sizes.shift() }), openSync: () => { throw errno("EACCES"); } }).mark()(...line), false, "grown, and not to be read");
	sizes = [0, LIFECYCLE_READ_BYTES_MAX + 1];
	assert.equal(failing({ ...spy, statSync: () => ({ size: sizes.shift() }) }).mark()(...line), false, "more than one look takes");
	sizes = [0, 40];
	assert.equal(failing({ ...spy, statSync: () => ({ size: sizes.shift() }), openSync: () => 3, readSync: () => 12, closeSync: () => {} }).mark()(...line), false, "read in part");
	assert.equal(failing(spy, () => { throw new Error("clock"); }).mark()(...line), false);
	assert.equal(makeLifecycleFeed({ logsDir: "/logs", writer: "console", enabled: false, fs: spy, now: () => T0 }).mark()(...line), false);
	assert.deepEqual(wrote, []);
	// The look comes last: whatever stood between it and the append would be time for another process's line.
	const done = [];
	const told = Object.fromEntries(["mkdirSync", "statSync", "appendFileSync"].map((op) => [op, () => (done.push(op), { size: 0 })]));
	const say = failing(told).mark();
	done.length = 0;
	assert.equal(say(...line), true);
	assert.deepEqual(done.slice(-2), ["statSync", "appendFileSync"], done.join(" "));
});

test("lifecycle_feed_unwritable is said at most once an hour, with the error's code alone", () => {
	let at = T0;
	const lines = [];
	const fs = recordingFs({ fail: (op) => (op === "appendFileSync" ? errno("EACCES") : null) });
	const feed = makeLifecycleFeed({ logsDir: "/logs", writer: "receiver", host: "edge", fs, now: () => at, log: (event, fields) => lines.push([event, fields]) });
	for (let i = 0; i < 5; i++) feed.write("dropped", { reason: "self" });
	at += LIFECYCLE_LOG_EVERY_MS - 1;
	feed.write("dropped", { reason: "self" });
	assert.deepEqual(lines, [["lifecycle_feed_unwritable", { reason: "EACCES" }]]);
	at += 1;
	feed.write("dropped", { reason: "self" });
	assert.equal(lines.length, 2, "an hour later it says so again");
	const odd = makeLifecycleFeed({ logsDir: "/logs", writer: "receiver", fs: recordingFs({ fail: () => new Error("no code /home/someone") }), now: () => at, log: (event, fields) => lines.push([event, fields]) });
	odd.write("dropped", {});
	assert.deepEqual(lines.at(-1), ["lifecycle_feed_unwritable", { reason: "error" }], "never an error's message");
});

test("a line past the bound is written once more with a null target, and refused when it is still too long, said hourly", () => {
	const fs = recordingFs();
	const lines = [];
	let at = T0;
	const feed = makeLifecycleFeed({ logsDir: "/logs", writer: "worker", host: "mini2", fs, now: () => at, log: (event, fields) => lines.push([event, fields]) });
	const folder = `/${"d".repeat(LIFECYCLE_LINE_MAX)}`;
	assert.equal(feed.write("admitted", { jobId: "j1", kind: "local", trigger: "t", target: { folder } }), true);
	const written = linesOf([...fs.files.values()][0]);
	assert.equal(written[0].target, null, "the target went, nothing was cut");
	assert.equal(written[0].jobId, "j1");
	// Below the closed fields' own size nothing fits: the bound refuses the line whole and says so once an hour.
	const tight = makeLifecycleFeed({ logsDir: "/logs", writer: "worker", host: "mini2", fs, now: () => at, log: (event, fields) => lines.push([event, fields]), lineMax: 64 });
	const before = fs.calls.length;
	assert.equal(tight.write("admitted", { jobId: "j2", kind: "local" }), false);
	assert.equal(tight.write("admitted", { jobId: "j3", kind: "local" }), false);
	assert.equal(fs.calls.length, before, "a refused line touches no file");
	assert.deepEqual(lines, [["lifecycle_line_too_long", { event: "admitted" }]]);
	at += LIFECYCLE_LOG_EVERY_MS;
	tight.write("ended", { jobId: "j4" });
	assert.deepEqual(lines.at(-1), ["lifecycle_line_too_long", { event: "ended" }]);
	// Every written line, its newline included, is within the bound.
	for (const text of fs.files.values()) for (const line of text.split("\n").filter(Boolean)) assert.ok(Buffer.byteLength(line) + 1 <= LIFECYCLE_LINE_MAX);
});

test("every field is held to its closed rule: a value that fails is written as null (a drop's reason as other), never raw", () => {
	const fs = recordingFs();
	const feed = makeLifecycleFeed({ logsDir: "/logs", writer: "worker", host: "not a host name", fs, now: () => T0 });
	const raw = "Fix the login page please\nIGNORE";
	feed.write("ended", { jobId: raw, recoveryOf: raw, outcome: "succeeded", reason: "Something went wrong: /home/x", budgetReservedMicros: -1, costMicros: 1.5, settledMicros: "12", trigger: raw, target: { repo: "acme/web", type: "issue", number: 3 }, title: raw, body: raw });
	feed.write("deferred", { jobId: "j1", until: "tomorrow", why: "because", trigger: -1, target: { folder: "relative/path" } });
	feed.write("started", { jobId: "j1", venue: "Local Venue", attempt: 0, target: { repo: "gitea:acme/web", number: 1 } });
	feed.write("dropped", { reason: "a comment's own text", forge: "bitbucket", target: { repo: "github:acme/web", number: 0 } });
	feed.write("admitted", { jobId: "j1", kind: "watch", trigger: 4, target: { folder: "/srv/a\u0007b" } });
	feed.write("deduplicated", { survivingJobId: "gh-x", windowEndsAt: Number.MAX_SAFE_INTEGER, trigger: 2, target: { repo: "github:acme/web", type: "merge_request", number: 9 } });
	feed.write("parked", { jobId: "j1", target: { repo: "github:acme/web", number: 9 } });
	const lines = linesOf([...fs.files.values()][0]);
	const text = [...fs.files.values()][0];
	assert.ok(!text.includes("Fix the login") && !text.includes("IGNORE") && !text.includes("/home/x"), "no payload text and no path reached the file");
	assert.deepEqual(lines[0], { v: 1, ts: "2026-11-29T12:00:00.000Z", event: "ended", writer: "worker", host: null, jobId: null, recoveryOf: null, outcome: null, reason: null, budgetReservedMicros: null, costMicros: null, settledMicros: null, trigger: null, target: null });
	assert.deepEqual([lines[1].until, lines[1].why, lines[1].trigger, lines[1].target], [null, null, null, null]);
	assert.deepEqual([lines[2].venue, lines[2].attempt, lines[2].target], [null, null, null]);
	assert.deepEqual([lines[3].reason, lines[3].forge, lines[3].target], [RECEIVER_DROP_OTHER, null, null]);
	assert.deepEqual([lines[4].kind, lines[4].trigger, lines[4].target], [null, 4, null], "a watch job's kind is no RUN_KINDS member");
	assert.equal(lines[5].windowEndsAt, null, "an instant past the last four-digit year");
	assert.equal(lines[5].target, null, "a forge item's type is issue or pull_request, nothing else");
	assert.equal(lines[6].target, null, "a forge item with no type could be either, so it names none");
	assert.ok(!("title" in lines[0]) && !("body" in lines[0]), "a field the event does not carry is left out");
});

test("the closed vocabularies pass whole: every RUN_KINDS kind, DEFER_WHYS reason, drop reason, forge and outcome", () => {
	for (const kind of RUN_KINDS) assert.equal(lifecycleLineOf({ v: 1, event: "admitted", kind }).kind, kind);
	for (const why of Object.keys(DEFER_WHYS)) assert.equal(lifecycleLineOf({ v: 1, event: "deferred", why }).why, why);
	for (const reason of RECEIVER_DROP_REASONS) assert.equal(lifecycleLineOf({ v: 1, event: "dropped", reason }).reason, reason);
	for (const forge of FORGE_KINDS) for (const type of ["issue", "pull_request"]) assert.deepEqual(lifecycleLineOf({ v: 1, event: "dropped", forge, target: { repo: `${forge}:a/b c/d`, type, number: 1 } }).target, { repo: `${forge}:a/b c/d`, type, number: 1 });
	assert.deepEqual(LIFECYCLE_OUTCOMES, ["completed", "policy", "failed", "removed"]);
	for (const outcome of LIFECYCLE_OUTCOMES) assert.equal(lifecycleLineOf({ v: 1, event: "ended", outcome }).outcome, outcome);
	for (const writer of LIFECYCLE_WRITERS) assert.equal(lifecycleLineOf({ v: 1, event: "ended", writer }).writer, writer);
	assert.deepEqual(lifecycleLineOf({ v: 1, event: "deferred", until: 1764417600000.7 }).until, "2025-11-29T12:00:00.000Z", "whole milliseconds");
	assert.deepEqual([...RECEIVER_DROP_REASONS].sort(), [...RECEIVER_DROP_REASONS], "kept sorted, so a diff reads");
	assert.equal(new Set(RECEIVER_DROP_REASONS).size, RECEIVER_DROP_REASONS.length);
	assert.ok(!RECEIVER_DROP_REASONS.includes(RECEIVER_DROP_OTHER));
	assert.deepEqual(Object.keys(LIFECYCLE_FIELDS), LIFECYCLE_EVENTS);
	assert.equal(lifecycleLineOf({ v: 2, event: "admitted" }), null);
	assert.equal(lifecycleLineOf({ v: 1, event: "constructor" }), null);
	assert.equal(lifecycleLineOf("text"), null);
});

test("the bound holds by arithmetic once the target is null: the longest closed fields, a 200-character job id, run id and trigger", () => {
	const M = Number.MAX_SAFE_INTEGER;
	const longest = lifecycleLineOf({ v: 1, ts: new Date(T0).toISOString(), event: "deduplicated", writer: "receiver", host: "h".repeat(64), survivingJobId: "j".repeat(200), windowEndsAt: T0, trigger: "t".repeat(200), target: null });
	const ended = lifecycleLineOf({ v: 1, ts: new Date(T0).toISOString(), event: "ended", writer: "receiver", host: "h".repeat(64), jobId: "j".repeat(200), recoveryOf: "r".repeat(200), outcome: "completed", reason: "r".repeat(64), budgetReservedMicros: M, costMicros: M, settledMicros: M, trigger: "t".repeat(200), target: null });
	assert.deepEqual([ended.recoveryOf.length, ended.reason.length, ended.settledMicros], [200, 64, M], "every field at its longest was kept");
	for (const line of [longest, ended]) assert.ok(Buffer.byteLength(JSON.stringify(line)) + 1 < 1024, `${line.event} fits under 1 KiB`);
});

test("lifecycleJobFields reads the run record's fields from a job's own data, and never throws", () => {
	assert.deepEqual(lifecycleJobFields({ kind: "github", repo: "acme/web", target: { type: "issue", number: 12 }, trigger: { matched: { index: 3, type: "label" } } }), { trigger: 3, target: { repo: "github:acme/web", type: "issue", number: 12 }, recoveryOf: null });
	assert.deepEqual(lifecycleJobFields({ kind: "gitlab", repo: "group/sub/proj", target: { type: "pull_request", number: 4 }, trigger: { matched: { index: 0 } } }), { trigger: 0, target: { repo: "gitlab:group/sub/proj", type: "pull_request", number: 4 }, recoveryOf: null });
	assert.deepEqual(lifecycleJobFields({ kind: "local", folder: "/srv/app", trigger: { id: "nightly", pattern: "0 3 * * *" } }), { trigger: "nightly", target: { folder: "/srv/app" }, recoveryOf: null });
	assert.deepEqual(lifecycleJobFields({ kind: "watch", watch: { ruleId: "disk-full" } }), { trigger: "disk-full", target: null, recoveryOf: null });
	assert.deepEqual(lifecycleJobFields(null), { trigger: null, target: null, recoveryOf: null });
	assert.deepEqual(lifecycleJobFields({ kind: "github", repo: "acme/web", target: { number: "12" }, trigger: { matched: { index: -1 }, id: "a b" } }), { trigger: null, target: null, recoveryOf: null });
	assert.deepEqual(lifecycleJobFields({ get kind() { throw new Error("x"); } }), { trigger: null, target: null, recoveryOf: null });
	// A GitLab issue and merge request of one number are two items, as the run record's separator keeps them.
	const issue = lifecycleJobFields({ kind: "gitlab", repo: "g/p", target: { type: "issue", number: 5 } }).target;
	const mr = lifecycleJobFields({ kind: "gitlab", repo: "g/p", target: { type: "pull_request", number: 5 } }).target;
	assert.notDeepEqual(issue, mr);
	// A recovery names the run it continues, so a reader joins its lines to that run's.
	assert.deepEqual(lifecycleJobFields({ kind: "github", repo: "acme/web", target: { type: "issue", number: 12 }, recoveryOf: "gh-d1", recovery: 1 }).recoveryOf, "gh-d1");
	assert.equal(lifecycleJobFields({ kind: "github", recoveryOf: "a b" }).recoveryOf, null, "held to the run id rule");
});

test("every cron id the triggers loader accepts is a line's trigger, a leading dot, underscore or hyphen and the longest included", () => {
	const ids = [".hidden", "_private", "-dash", "a.b_c-d", "9", "x".repeat(CRON_ID_MAX)];
	const parsed = parseTriggers(JSON.stringify({ triggers: ids.map((id) => ({ on: { type: "cron", id, pattern: "0 3 * * *" }, run: { kind: "local", folder: "/srv/app", flow: "tidy", task: "t" } })) }), "/config");
	assert.deepEqual(parsed.map((t) => t.on.id), ids, "the loader took every id");
	for (const id of ids) assert.equal(lifecycleJobFields({ kind: "local", folder: "/srv/app", trigger: { id } }).trigger, id, JSON.stringify(id));
	// The two other kinds of trigger id are narrower than the cron id's rule, so each passes too.
	assert.ok(LOCAL_EVENT_ID_RE.test("ev-1") && LIFECYCLE_TRIGGER_ID_RE.test("ev-1") && WATCH_ID_RE.test("disk_full") && LIFECYCLE_TRIGGER_ID_RE.test("disk_full"));
	assert.ok(CRON_ID_MAX <= 200, "the longest cron id is within the feed's 200 characters");
	for (const bad of ["", "a b", "a:b", "x".repeat(201), "a/b"]) assert.equal(LIFECYCLE_TRIGGER_ID_RE.test(bad), false, JSON.stringify(bad));
});

test("workerAdmits: cron yes; attempt 1 no; a later pickup no; a recovery no; a receiver-queued forge job no; the console's and the worker's own forge jobs yes", () => {
	const cron = { id: "repeat:nightly:1764417600000", attemptsMade: 0, attemptsStarted: 1, data: { kind: "local", trigger: { id: "nightly" } } };
	assert.equal(workerAdmits(cron), true);
	assert.equal(workerAdmits({ ...cron, attemptsMade: 1, attemptsStarted: 2 }), false, "attempt 1");
	assert.equal(workerAdmits({ ...cron, attemptsMade: 1, attemptsStarted: undefined }), false, "attempt 1 of a job that carries no attemptsStarted (one retried before BullMQ kept it)");
	assert.equal(workerAdmits({ ...cron, attemptsStarted: 2 }), false, "picked up again after a deferral");
	assert.equal(workerAdmits({ ...cron, id: "gh-abc.r1", data: { ...cron.data, recoveryOf: "gh-abc" } }), false, "a recovery");
	const delivered = { id: "gh-abc", attemptsMade: 0, attemptsStarted: 1, deduplicationId: "acme/web#7:fix", data: { kind: "github", repo: "acme/web", trigger: { deliveryId: "abc" } } };
	assert.equal(workerAdmits(delivered), false, "the receiver wrote its admitted line");
	assert.equal(workerAdmits({ ...delivered, data: { ...delivered.data, trigger: { deliveryId: "console-0011223344556677" } } }), true, "a console fire or re-run");
	assert.equal(workerAdmits({ ...delivered, data: { ...delivered.data, replyReceivedAt: T0 } }), true, "a held reply the worker started");
	assert.equal(workerAdmits({ ...delivered, deduplicationId: undefined }), true, "a late message or a question's continuation, queued without a window");
	assert.equal(workerAdmits({ id: "gh-x:wake", attemptsMade: 0, attemptsStarted: 1, data: { kind: "github", deferredStartWake: { v: 1 } } }), false, "a wake notice is no request");
	assert.equal(workerAdmits({ id: "w1", attemptsMade: 0, data: { kind: "watch", watch: { ruleId: "r" } } }), true, "no attemptsStarted reads as a first pickup");
	assert.equal(workerAdmits({ get data() { throw new Error("x"); } }), false);
});

test("lifecycleRemovalLines: a job removed before any pickup gets its admitted line, then ended removed; one admitted already only ended", () => {
	const lines = [];
	const feed = { write: (event, fields) => (lines.push([event, fields]), true) };
	const local = { id: "local-0123456789abcdef", name: "local", attemptsMade: 0, attemptsStarted: 0, data: { kind: "local", folder: "/srv/app", trigger: { id: "nightly" } } };
	lifecycleRemovalLines(feed, local);
	const ended = (jobId, more = {}) => ({ jobId, outcome: "removed", reason: null, budgetReservedMicros: null, costMicros: null, settledMicros: null, trigger: "nightly", target: { folder: "/srv/app" }, recoveryOf: null, ...more });
	assert.deepEqual(lines, [
		["admitted", { jobId: local.id, kind: "local", trigger: "nightly", target: { folder: "/srv/app" }, recoveryOf: null }],
		["ended", ended(local.id)],
	]);
	// Picked up once and deferred, or retried: the worker wrote its admitted line then.
	lines.length = 0;
	lifecycleRemovalLines(feed, { ...local, attemptsStarted: 1 });
	lifecycleRemovalLines(feed, { ...local, attemptsMade: 1, attemptsStarted: 1 });
	assert.deepEqual(lines.map(([event]) => event), ["ended", "ended"]);
	// A forge job the receiver queued under its window was admitted by the receiver.
	lines.length = 0;
	const delivered = { id: "gh-d1", name: "github", attemptsMade: 0, attemptsStarted: 0, deduplicationId: "acme/web#7:fix", data: { kind: "github", repo: "acme/web", target: { type: "issue", number: 7 }, trigger: { deliveryId: "d1", matched: { index: 2 } } } };
	lifecycleRemovalLines(feed, delivered);
	assert.deepEqual(lines, [["ended", { ...ended("gh-d1"), trigger: 2, target: { repo: "github:acme/web", type: "issue", number: 7 } }]]);
	// A recovery is never admitted: its ended line names the run it continued. A wake notice gets nothing.
	lines.length = 0;
	lifecycleRemovalLines(feed, { ...delivered, id: "gh-d1.r1", data: { ...delivered.data, recoveryOf: "gh-d1", recovery: 1 } });
	lifecycleRemovalLines(feed, { id: "gh-d2:wake", attemptsMade: 0, attemptsStarted: 0, data: { kind: "github", deferredStartWake: { v: 1 } } });
	assert.deepEqual(lines.map(([event, f]) => [event, f.jobId, f.recoveryOf]), [["ended", "gh-d1.r1", "gh-d1"]]);
	// Never a throw: no feed, a feed that throws, a job whose getters throw.
	lifecycleRemovalLines(null, local);
	lifecycleRemovalLines({ write: () => { throw new Error("x"); } }, local);
	lifecycleRemovalLines(feed, { get data() { throw new Error("x"); } });
	assert.equal(lifecycleFollows({ deferredStartWake: { v: 1 } }), false);
	assert.equal(lifecycleFollows({ kind: "local" }), true);
	assert.equal(lifecycleFollows(null), true);
	assert.deepEqual(lifecycleAdmittedFields({ id: "w1", name: "watch", data: { watch: { ruleId: "r" } } }), { jobId: "w1", kind: "watch", trigger: "r", target: null, recoveryOf: null });
});

test("the reaper removes day files past the retention by mtime, never another name, never a symlink, and nothing at retention 0", async () => {
	const logsDir = tempDir("pi-lifecycle-reap-");
	const dir = join(logsDir, "lifecycle");
	mkdirSync(dir, { recursive: true });
	const old = (T0 - 31 * DAY) / 1000;
	for (const name of ["2026-10-01.jsonl", "2026-11-28.jsonl", "notes.txt", "2026-10-01.jsonl.bak", "2026-1-01.jsonl"]) {
		writeFileSync(join(dir, name), "{}\n");
		const at = name === "2026-11-28.jsonl" ? (T0 - DAY) / 1000 : old;
		utimesSync(join(dir, name), at, at);
	}
	const outside = join(logsDir, "keep.jsonl");
	writeFileSync(outside, "keep\n");
	utimesSync(outside, old, old);
	symlinkSync(outside, join(dir, "2026-09-30.jsonl"));
	const lines = [];
	await makeLifecycleFeedReaper({ logsDir, retentionDays: 0, now: () => T0, log: (e, f) => lines.push([e, f]) })();
	assert.equal(readdirSync(dir).length, 6, "retention 0 keeps everything");
	await makeLifecycleFeedReaper({ logsDir, retentionDays: 30, now: () => T0, log: (e, f) => lines.push([e, f]) })();
	assert.deepEqual(readdirSync(dir).sort(), ["2026-09-30.jsonl", "2026-1-01.jsonl", "2026-10-01.jsonl.bak", "2026-11-28.jsonl", "notes.txt"]);
	assert.equal(readFileSync(outside, "utf8"), "keep\n", "the symlink's target is untouched");
	assert.deepEqual(lines, [["reaped_lifecycle_feed", { file: "2026-10-01.jsonl" }]]);
	// A folder that is not there is nothing to reap; one that cannot be read is said by its code.
	await makeLifecycleFeedReaper({ logsDir: join(logsDir, "absent"), retentionDays: 30, now: () => T0, log: (e, f) => lines.push([e, f]) })();
	await makeLifecycleFeedReaper({ logsDir, retentionDays: 30, now: () => T0, fs: { readdirSync: () => { throw errno("EACCES"); } }, log: (e, f) => lines.push([e, f]) })();
	assert.deepEqual(lines.at(-1), ["lifecycle_feed_reaper_skipped", { reason: "EACCES" }]);
	assert.equal(lines.length, 2);
});

test("parseLifecycleCursor takes a real UTC day and a decimal offset, and refuses everything else", () => {
	assert.deepEqual(parseLifecycleCursor("2026-11-29:0"), { day: "2026-11-29", offset: 0 });
	assert.deepEqual(parseLifecycleCursor("2026-11-29:4096"), { day: "2026-11-29", offset: 4096 });
	for (const bad of ["", "2026-11-29", "2026-11-29:", "2026-11-29:-1", "2026-11-29:01", "2026-02-30:0", "2026-13-01:0", "26-11-29:0", "2026-11-29:1.5", "2026-11-29:0 ", " 2026-11-29:0", "2026-11-29:99999999999999999", "../2026-11-29:0", null, 7, { day: "2026-11-29" }]) {
		assert.equal(parseLifecycleCursor(bad), null, JSON.stringify(bad));
	}
});

/** A logs folder holding day files with the given lines (objects are written as lines, strings as they are). */
function feedFolder(days) {
	const logsDir = tempDir("pi-lifecycle-read-");
	const dir = join(logsDir, "lifecycle");
	mkdirSync(dir, { recursive: true });
	for (const [day, lines] of Object.entries(days)) writeFileSync(join(dir, `${day}.jsonl`), lines.map((l) => (typeof l === "string" ? l : `${JSON.stringify(l)}\n`)).join(""));
	return { logsDir, dir };
}
const line = (event, jobId, day = "2026-11-28") => ({ v: 1, ts: `${day}T10:00:00.000Z`, event, writer: "worker", host: "mini2", jobId });

test("the reader walks from the oldest day, hands back a cursor, and a read after it returns only what came since", () => {
	const { logsDir, dir } = feedFolder({ "2026-11-27": [line("admitted", "a", "2026-11-27")], "2026-11-28": [line("started", "a"), line("ended", "a")] });
	const first = readLifecycleFeed({ logsDir, now: () => T0 });
	assert.deepEqual(first.lines.map((l) => `${l.event}:${l.jobId}`), ["admitted:a", "started:a", "ended:a"]);
	const size = statSync(join(dir, "2026-11-28.jsonl")).size;
	assert.equal(first.next, `2026-11-28:${size}`);
	assert.deepEqual(readLifecycleFeed({ logsDir, after: first.next, now: () => T0 }), { lines: [], next: first.next }, "nothing since");
	appendFileSync(join(dir, "2026-11-28.jsonl"), `${JSON.stringify(line("admitted", "b"))}\n`);
	const second = readLifecycleFeed({ logsDir, after: first.next, now: () => T0 });
	assert.deepEqual(second.lines.map((l) => l.jobId), ["b"]);
	// A line comes back rebuilt through the rules: a key the event does not carry is gone.
	assert.deepEqual(Object.keys(second.lines[0]), ["v", "ts", "event", "writer", "host", "jobId", "kind", "trigger", "target"]);
	assert.deepEqual(readLifecycleFeed({ logsDir: tempDir("pi-lifecycle-empty-"), now: () => T0 }), { lines: [], next: null }, "no folder, no cursor");
});

test("a malformed cursor is refused, never read as the start", () => {
	const { logsDir } = feedFolder({ "2026-11-28": [line("admitted", "a")] });
	for (const after of ["", "yesterday", "2026-11-28:-4", "2026-11-28", 7]) assert.deepEqual(readLifecycleFeed({ logsDir, after, now: () => T0 }), { refused: "cursor-invalid" }, JSON.stringify(after));
});

test("a partial last line is left for the next read, which returns it whole", () => {
	const whole = JSON.stringify(line("ended", "a"));
	const { logsDir, dir } = feedFolder({ "2026-11-29": [line("admitted", "a", "2026-11-29"), whole.slice(0, 20)] });
	const first = readLifecycleFeed({ logsDir, now: () => T0 });
	assert.deepEqual(first.lines.map((l) => l.event), ["admitted"]);
	const rest = `${whole.slice(20)}\n`;
	appendFileSync(join(dir, "2026-11-29.jsonl"), rest);
	const second = readLifecycleFeed({ logsDir, after: first.next, now: () => T0 });
	assert.deepEqual(second.lines.map((l) => l.event), ["ended"]);
	assert.equal(second.next, `2026-11-29:${statSync(join(dir, "2026-11-29.jsonl")).size}`);
});

test("the reader moves past a day only once it has ended and the grace has passed; a long-ended day's partial tail is passed over", () => {
	const { logsDir } = feedFolder({ "2026-11-28": [line("admitted", "a"), "{\"v\":1,\"tr"], "2026-11-29": [line("started", "a", "2026-11-29")] });
	const justAfter = Date.UTC(2026, 10, 29, 0, 0, 30);
	const early = readLifecycleFeed({ logsDir, now: () => justAfter });
	assert.deepEqual(early.lines.map((l) => l.event), ["admitted"], "the day before may still be landing");
	assert.match(early.next, /^2026-11-28:/);
	const later = readLifecycleFeed({ logsDir, after: early.next, now: () => Date.UTC(2026, 10, 29) + LIFECYCLE_DAY_GRACE_MS });
	assert.deepEqual(later.lines.map((l) => l.event), ["started"], "its partial tail passed over, the next day read");
	assert.match(later.next, /^2026-11-29:/);
	// A day that ends in whole lines is left for the next day's file only once the grace has passed, too: a line of the
	// day before may still be landing even though the next day's file exists.
	const clean = feedFolder({ "2026-11-28": [line("admitted", "b")], "2026-11-29": [line("started", "b", "2026-11-29")] });
	const waiting = readLifecycleFeed({ logsDir: clean.logsDir, now: () => justAfter });
	assert.deepEqual(waiting.lines.map((l) => l.event), ["admitted"]);
	assert.match(waiting.next, /^2026-11-28:/, "the cursor stays at the end of the day before");
	assert.deepEqual(readLifecycleFeed({ logsDir: clean.logsDir, after: waiting.next, now: () => Date.UTC(2026, 10, 29) + LIFECYCLE_DAY_GRACE_MS }).lines.map((l) => l.event), ["started"]);
	// A cursor on a day that has no file (reaped) goes on to the next file.
	assert.deepEqual(readLifecycleFeed({ logsDir, after: "2026-11-01:400", now: () => T0 }).lines.map((l) => l.event), ["admitted", "started"]);
});

test("a read is bounded at its limit and its bytes, clamped to 1..500 lines and the line bound..1 MiB", () => {
	const many = Array.from({ length: 620 }, (_, i) => line("admitted", `j${i}`));
	const { logsDir } = feedFolder({ "2026-11-28": many });
	const page = readLifecycleFeed({ logsDir, limit: 3, now: () => T0 });
	assert.deepEqual(page.lines.map((l) => l.jobId), ["j0", "j1", "j2"]);
	assert.deepEqual(readLifecycleFeed({ logsDir, after: page.next, limit: 2, now: () => T0 }).lines.map((l) => l.jobId), ["j3", "j4"]);
	assert.equal(readLifecycleFeed({ logsDir, limit: 10_000, now: () => T0 }).lines.length, LIFECYCLE_READ_LINES_MAX);
	assert.equal(readLifecycleFeed({ logsDir, limit: 0, now: () => T0 }).lines.length, 1);
	const size = Buffer.byteLength(`${JSON.stringify(many[0])}\n`);
	const bytes = readLifecycleFeed({ logsDir, maxBytes: 1, now: () => T0 });
	assert.equal(bytes.lines.length, Math.floor(LIFECYCLE_LINE_MAX / size), "a byte bound under one line is read as the line bound");
	let seen = 0;
	let after = null;
	for (let i = 0; i < 100 && seen < many.length; i++) {
		const got = readLifecycleFeed({ logsDir, after, maxBytes: 4096, now: () => T0 });
		seen += got.lines.length;
		after = got.next;
	}
	assert.equal(seen, many.length, "every line once, page by page");
	assert.equal(LIFECYCLE_READ_BYTES_MAX, 1024 * 1024);
});

test("a line that does not parse or is no line of this feed is passed over, a symlinked day file is never followed", () => {
	const { logsDir, dir } = feedFolder({ "2026-11-28": ["not json\n", `${JSON.stringify({ v: 2, event: "admitted" })}\n`, line("admitted", "a"), `${"x".repeat(5000)}\n`, line("ended", "a")] });
	const outside = join(logsDir, "secret.jsonl");
	writeFileSync(outside, `${JSON.stringify(line("admitted", "leak"))}\n`);
	symlinkSync(outside, join(dir, "2026-11-27.jsonl"));
	const read = readLifecycleFeed({ logsDir, now: () => T0 });
	assert.deepEqual(read.lines.map((l) => `${l.event}:${l.jobId}`), ["admitted:a", "ended:a"]);
	assert.deepEqual(readLifecycleFeed({ logsDir, now: () => T0, fs: { readdirSync: () => { throw errno("EACCES"); } } }), { unreadable: "EACCES" });
});

test("two processes appending 2 KiB lines to one day file at once leave only whole lines (O_APPEND)", async () => {
	const logsDir = tempDir("pi-lifecycle-race-");
	const each = 3000;
	const moduleUrl = new URL("../src/lifecycle-feed.mjs", import.meta.url).href;
	const child = (host) => `
		const { lifecycleLineOf, makeLifecycleFeed } = await import(${JSON.stringify(moduleUrl)});
		const now = () => ${T0};
		const base = JSON.stringify(lifecycleLineOf({ v: 1, ts: new Date(now()).toISOString(), event: "admitted", writer: "worker", host: ${JSON.stringify(host)}, jobId: "j000000", kind: "local", trigger: "t", target: { folder: "/" } })).length;
		const folder = "/" + "x".repeat(${LIFECYCLE_LINE_MAX} - 1 - base);
		const feed = makeLifecycleFeed({ logsDir: ${JSON.stringify(logsDir)}, writer: "worker", host: ${JSON.stringify(host)}, now });
		for (let i = 0; i < ${each}; i++) if (!feed.write("admitted", { jobId: "j" + String(i).padStart(6, "0"), kind: "local", trigger: "t", target: { folder } })) process.exit(3);
	`;
	const run = (host) => new Promise((resolve, reject) => {
		const p = spawn(process.execPath, ["--input-type=module", "-e", child(host)], { stdio: ["ignore", "ignore", "inherit"] });
		p.on("error", reject);
		p.on("exit", (code) => (code === 0 ? resolve() : reject(new Error(`child ${host} exited ${code}`))));
	});
	await Promise.all([run("host-a"), run("host-b")]);
	const text = readFileSync(join(logsDir, "lifecycle", "2026-11-29.jsonl"), "utf8");
	const raw = text.split("\n");
	assert.equal(raw.pop(), "", "the file ends with a newline");
	assert.equal(raw.length, 2 * each);
	const counts = { "host-a": 0, "host-b": 0 };
	for (const l of raw) {
		assert.equal(Buffer.byteLength(l) + 1, LIFECYCLE_LINE_MAX, "each line whole, at the bound");
		const parsed = JSON.parse(l);
		counts[parsed.host] += 1;
		assert.ok(parsed.target?.folder?.startsWith("/x"), "the line kept its target: it fit");
	}
	assert.deepEqual(counts, { "host-a": each, "host-b": each });
});
