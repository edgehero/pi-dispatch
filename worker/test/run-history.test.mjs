import { countedCredentials } from "../src/job-credentials-record.mjs";
import { relayOfRecord } from "../src/model-relay-record.mjs";
import assert from "node:assert/strict";
import * as nodeFs from "node:fs";
import { constants as fsConstants, lstatSync, readdirSync, readFileSync, symlinkSync, writeFileSync } from "node:fs";
import { basename, join } from "node:path";
import { test } from "node:test";
import { createHmac, randomBytes } from "node:crypto";
import { AGENT_RUNNER_REASONS, authenticExitLines, parseExitCouncilDigest, parseExitLoaded, AWAIT_INPUT_RUNNER_REASONS, EXCLUDE_RUNNER_REASONS, PROGRESS_RUNNER_REASONS, NOTES_RUNNER_REASONS, STEER_RUNNER_REASONS, buildRecord, recordedStartedNow, COST_CAP_WHYS, makeFindPreviousRun, makeLogReaper, makeLogSink, makeReadRecord, makeRecordWriter, makeSettledRecord, RECORD_CLOCK_SKEW_MS, RECORD_CORE_FIELDS, RECORD_TMP_MAX_AGE_MS, RECORD_TMP_RE, RUN_RECORD_VERSION, earlierFrom, recordOfThisJob, recordReadable, recordVerdict, recordVersionOf, UNREADABLE_RECORD, parseExitCode, parseExitContext, parseExitReason, parseExitSession, parseExitTokens, parseExitTurns, parseExitUsage, parseExitWhy, parseExitCostRefusal, costRefusalOf, COST_REFUSAL_KEYS, parseExitResources, parseExitOomKilled, EXIT_OOM_KILLED, MCP_RUNNER_REASONS, RESOURCE_KEYS, PLAN_RECORD_REASONS, planUsedAgent, recordSettlesAttempt, RUNNER_COMPLETED_REASONS, RUNNER_POLICY_REASONS, sanitizeJobId, TOKEN_KEYS } from "../src/run-history.mjs";
import { MODEL_REF_PATTERN } from "../src/model-ref.mjs";
import { FLOOR_COUNTERS } from "../src/dollar-budget.mjs";
import { FORGE_KINDS } from "../src/forges.mjs";
import { tempDir } from "./helpers/temp-dir.mjs";
import { recordReasonEnum } from "./helpers/spec-enum.mjs";
import { CONTAINER_EXIT_UNKNOWN, CONTAINER_INFRA_EXIT, RECORD_REASON_RE, WORKER_ERROR, recordReasonOf } from "../src/record-reason.mjs";
import { RESOURCE_KEYS as RUNNER_RESOURCE_KEYS } from "../../image/runner/src/cgroup-usage.mjs";
import { CRON_ID_MAX } from "../src/triggers.mjs";

/**
 * A fake writable that records chunks and lets a test drive `finish`/`error` timing.
 * `emitOn` controls what `end()` emits: "finish" (normal flush), "error" (broken flush), or "none"
 * (never settles -- exercises the bounded close timeout). `writeThrows` makes `write` throw
 * synchronously; `emitError` makes `write` also schedule an async 'error' event.
 */
function makeFakeStream({ emitOn = "finish", writeThrows = false, emitError = false } = {}) {
	const listeners = new Map();
	const chunks = [];
	const stream = {
		chunks,
		writeCalls: 0,
		on(event, cb) {
			if (!listeners.has(event)) listeners.set(event, []);
			listeners.get(event).push(cb);
			return stream;
		},
		once(event, cb) {
			return stream.on(event, cb);
		},
		emit(event, ...args) {
			for (const cb of [...(listeners.get(event) ?? [])]) cb(...args);
		},
		write(chunk) {
			stream.writeCalls++;
			chunks.push(chunk);
			if (emitError) queueMicrotask(() => stream.emit("error", new Error("write error")));
			if (writeThrows) throw new Error("write threw");
		},
		end() {
			if (emitOn === "finish") queueMicrotask(() => stream.emit("finish"));
			else if (emitOn === "error") queueMicrotask(() => stream.emit("error", new Error("end error")));
			// emitOn === "none": never settles -- close must fall back to its timeout.
		},
	};
	return stream;
}

/**
 * A fake fs exposing only what the sink, the record writer, and the log reaper touch, with call
 * counters for the assertions. `writes` records every `writeFileSync({path, data, flag})`; `writeThrows`
 * makes it throw so the writer's never-throw posture can be exercised, and `writeErrors` is a list of error codes the
 * next writes throw, one per call, in order (`null` lets that call through). `renames` records every
 * `renameSync({from, to})`, and `renameErrors` is the same per-call list for renames.
 *
 * Reaper surface: `readdirNames` is the directory listing `readdirSync` returns; `readdirThrows` makes
 * it throw (first-boot ENOENT). `stats` maps a filename to `{ isFile, mtimeMs }` -- `statSync` looks the
 * entry up by `basename(path)` and returns a real `{ isFile: () => bool, mtimeMs }`. `statThrowsFor` and
 * `unlinkThrowsFor` are name lists that make `statSync`/`unlinkSync` throw for those specific entries.
 * `calls.readdir` counts listings and `unlinked` records every unlinked path.
 */
function makeFakeFs({
	stream,
	mkdirThrows = false,
	writeThrows = false,
	readdirNames = [],
	readdirThrows = false,
	stats = {},
	statThrowsFor = [],
	unlinkThrowsFor = [],
	writeErrors = [],
	renameErrors = [],
} = {}) {
	const calls = { mkdir: 0, createWriteStream: 0, paths: [], readdir: 0, stat: [] };
	const writes = [];
	const renames = [];
	const unlinked = [];
	const coded = (code) => Object.assign(new Error(`${code}: failed`), { code });
	return {
		calls,
		writes,
		renames,
		unlinked,
		mkdirSync() {
			calls.mkdir++;
			if (mkdirThrows) throw new Error("mkdir failed");
		},
		createWriteStream(path) {
			calls.createWriteStream++;
			calls.paths.push(path);
			return stream;
		},
		writeFileSync(path, data, options) {
			if (writeThrows) throw new Error("writeFileSync failed");
			const code = writeErrors.shift();
			if (code) throw coded(code);
			writes.push({ path, data, flag: options?.flag ?? null });
		},
		renameSync(from, to) {
			const code = renameErrors.shift();
			if (code) throw coded(code);
			renames.push({ from, to });
		},
		readdirSync() {
			calls.readdir++;
			if (readdirThrows) throw new Error("ENOENT: no such file or directory");
			return readdirNames;
		},
		statSync(path) {
			calls.stat.push(path);
			const name = basename(path);
			if (statThrowsFor.includes(name)) throw new Error(`stat failed: ${name}`);
			const entry = stats[name] ?? { isFile: true, mtimeMs: 0 };
			return { isFile: () => entry.isFile, mtimeMs: entry.mtimeMs };
		},
		unlinkSync(path) {
			const name = basename(path);
			if (unlinkThrowsFor.includes(name)) throw new Error(`unlink failed: ${name}`);
			unlinked.push(path);
		},
	};
}

test("sanitizeJobId strips colons from BullMQ scheduled ids", () => {
	assert.equal(sanitizeJobId("repeat:a:1"), "repeat_a_1");
});

test("sanitizeJobId leaves an already-legal id unchanged", () => {
	assert.equal(sanitizeJobId("gh-abc-123"), "gh-abc-123");
});

test("sanitizeJobId maps empty/nullish to a fixed sentinel", () => {
	assert.equal(sanitizeJobId(""), "unknown-job");
	assert.equal(sanitizeJobId(undefined), "unknown-job");
	assert.equal(sanitizeJobId(null), "unknown-job");
});

test("sanitizeJobId collapses path separators to underscore", () => {
	assert.equal(sanitizeJobId("a/b"), "a_b");
	assert.equal(sanitizeJobId("a\\b"), "a_b");
});

test("parseExitTurns reads turns off the success exit line", () => {
	assert.equal(parseExitTurns('{"event":"exit","code":0,"turns":7}\n'), 7);
});

test("parseExitTurns ignores pi_auto_retry noise before the exit line", () => {
	const text = [
		'{"event":"pi_auto_retry","attempt":1,"maxAttempts":3}',
		'{"event":"pi_auto_retry","attempt":2,"maxAttempts":3}',
		'{"event":"exit","code":0,"turns":12}',
	].join("\n");
	assert.equal(parseExitTurns(text), 12);
});

test("parseExitTurns returns null for the catch-path exit line that omits turns", () => {
	assert.equal(parseExitTurns('{"event":"exit","code":2,"reason":"config"}'), null);
});

test("parseExitTurns skips non-JSON noise and finds the exit line", () => {
	assert.equal(parseExitTurns('garbage not json\n{"event":"exit","turns":3}'), 3);
});

test("parseExitTurns returns null on a partial/truncated final line", () => {
	assert.equal(parseExitTurns('{"event":"exi'), null);
});

test("parseExitTurns returns the LAST exit line's turns when two are present", () => {
	assert.equal(parseExitTurns('{"event":"exit","turns":2}\n{"event":"exit","turns":9}'), 9);
});

test("parseExitTurns returns null for empty input", () => {
	assert.equal(parseExitTurns(""), null);
});

/** The hostile corpus every parseExit* helper must survive: noise, truncation, non-strings, scalar
 *  JSON. Shared so a new parser inherits the whole sweep rather than a hand-picked subset; the
 *  usage-bearing lines (one valid, one mangled) joined it when the ledger parser landed. */
const HOSTILE_CORPUS = [
	'{"event":"exit","code":0,"turns":7}\n',
	'{"event":"exit","code":2,"reason":"config"}',
	'garbage not json\n{"event":"exit","turns":3}',
	'{"event":"exi',
	'{"event":"exit","turns":2}\n{"event":"exit","turns":9}',
	"",
	undefined,
	null,
	42,
	"null",
	"123",
	'{"event":"exit","usage":{"v":1,"piAi":"0.80.7","truncated":0,"models":[{"provider":"anthropic","model":"m","total":9}]}}',
	'{"event":"exit","usage":{"v":"1","models":"nope"}}',
	'stray{"event":"exit","turns":5}',
	'{"event":"exit","turns":99{"event":"exit","turns":4}',
	'{"event":"exit","turns":99}{"event":"exit","turns":6}',
	'x{"event":"',
	'stray{"event":"exit","turns":7',
];

test("parseExitTurns never throws across the full corpus", () => {
	for (const input of HOSTILE_CORPUS) {
		assert.doesNotThrow(() => parseExitTurns(input), `input=${JSON.stringify(input)}`);
	}
});

// ---- glued-line repair (issue #224): one un-newlined write before the runner's exit line used to
// lose all five exit-line values at once, or hand the scan to a forged line placed earlier ----

const GLUED_FULL_EXIT =
	'un-newlined stray{"event":"exit","code":0,"turns":5,' +
	'"tokens":{"input":10,"output":2,"total":12,"cost":0.5},' +
	'"usage":{"v":1,"piAi":"0.80.7","truncated":0,"models":[{"provider":"anthropic","model":"m","calls":1,"total":12,"cost":0.5}]},' +
	'"session":{"resumed":true,"reason":"resumed"},"context":{"tokens":900,"window":2000}}';

test("a glued exit line is repaired: all five values survive one un-newlined write", () => {
	assert.equal(parseExitTurns(GLUED_FULL_EXIT), 5);
	assert.equal(parseExitTokens(GLUED_FULL_EXIT)?.total, 12);
	assert.deepEqual(parseExitSession(GLUED_FULL_EXIT), { resumed: true, reason: "resumed" });
	assert.deepEqual(parseExitContext(GLUED_FULL_EXIT), { tokens: 900, window: 2000 });
	assert.equal(parseExitUsage(GLUED_FULL_EXIT)?.models?.[0]?.model, "m");
});

test("a glued genuine line beats a forged exit line placed earlier -- the no-race forgery is closed", () => {
	const text = '{"event":"exit","turns":99,"tokens":{"total":9999}}\nstray{"event":"exit","turns":3,"tokens":{"total":12}}';
	assert.equal(parseExitTurns(text), 3);
	assert.deepEqual(parseExitTokens(text), { total: 12 });
});

test("a stray prefix that itself opens a runner-shaped line cannot win the repair", () => {
	// The prefix is an UNTERMINATED forged line: a parse from its anchor cannot reach the line's
	// end (nothing closes a JSON container after bytes the runner appended later), so the scan
	// advances to the complete object -- the suffix the runner wrote last.
	assert.equal(parseExitTurns('{"event":"exit","turns":99{"event":"exit","turns":4}'), 4);
});

test("a stray COMPLETE forged object glued before the genuine line loses to the suffix", () => {
	assert.equal(parseExitTurns('{"event":"exit","turns":99}{"event":"exit","turns":6}'), 6);
});

test("the repair ADVANCES past an unparseable earlier anchor -- it is a loop, not one attempt", () => {
	// stray prefix + two complete objects on one line. The first surviving anchor's slice spans BOTH
	// objects and fails to parse, so the loop MUST advance to the second anchor. A degraded repair that
	// tried the first anchor once and gave up on failure returns null here; the shipped loop returns 6.
	// (The no-stray sibling above does NOT pin this: there the index-1 start skips straight to the
	// second, parseable anchor on the first attempt.)
	assert.equal(parseExitTurns('stray{"event":"exit","turns":99}{"event":"exit","turns":6}'), 6);
});

test("a trailing anchorless fragment is skipped, and the real line's values survive intact", () => {
	// A mid-write death or noise leaves a fragment with no {"event":" anchor as the LAST line. It fails
	// to parse, is not repairable, and the scan walks back to the intact exit line. The intact line
	// carries its OWN tokens so the assertion is not vacuous: the fragment's 123 must never leak.
	const text = '{"event":"exit","turns":8,"tokens":{"total":50}}\nokens":{"total":123}}';
	assert.equal(parseExitTurns(text), 8);
	assert.deepEqual(parseExitTokens(text), { total: 50 });
});

test("a head-cut fragment (the cap sliced its opening bytes) carries no anchor and is skipped", () => {
	// The capped tail can BEGIN mid-line. A first line whose {"event":" anchor did not survive the cut
	// is skipped and the intact exit line below it wins -- the fragment's 123 must not be misread as a
	// value. (A cut landing in a GLUED line's stray PREFIX instead leaves the anchor intact and
	// correctly repairs the genuine object; that direction is covered by the repair tests above.)
	const text = 'urns":8,"tokens":{"total":123}}\n{"event":"exit","turns":9,"tokens":{"total":50}}';
	assert.equal(parseExitTurns(text), 9);
	assert.deepEqual(parseExitTokens(text), { total: 50 });
});

test("a glued line truncated at the END (a mid-write death) stays skipped", () => {
	assert.equal(parseExitTurns('stray{"event":"exit","turns":7'), null);
});

// ---- parseExitTokens (issue #25): mirrors parseExitTurns, reads the usage object off the exit line ----

test("parseExitTokens reads the tokens object off the success exit line", () => {
	const tokens = { input: 300, output: 50, total: 350, cost: 0.02 };
	assert.deepEqual(parseExitTokens(`{"event":"exit","code":0,"turns":7,"tokens":${JSON.stringify(tokens)}}`), tokens);
});

test("parseExitTokens returns null for the catch-path exit line that omits tokens", () => {
	assert.equal(parseExitTokens('{"event":"exit","code":2,"reason":"config"}'), null);
});

test("parseExitTokens returns the LAST exit line's tokens when two are present", () => {
	const text = '{"event":"exit","tokens":{"total":1}}\n{"event":"exit","tokens":{"total":9}}';
	assert.deepEqual(parseExitTokens(text), { total: 9 });
});

test("the record carries a host, in tail position, and null when nobody named one", () => {
	const job = { id: "gh-1", name: "github", attemptsMade: 0, data: { kind: "github", repo: "acme/web", target: { number: 7 }, flow: "deploy" } };
	const args = { job, result: { outcome: "completed", exitCode: 0 }, startedAt: "2026-08-30T12:00:00.000Z", endedAt: "2026-08-30T12:00:01.000Z" };

	const withHost = buildRecord({ ...args, host: "host-a1" });
	const keys = Object.keys(withHost);
	// `host` was the tail when it landed; `backend` (#277) took the tail after it, `dollars` (#501) after that, and
	// `why` after that, `project` (#499) after that, `plan` (#505) after that, `resources` (#596) after that, and `size`
	// (#596, phase 1) after that, `hostBudget` (#596, phase 2) after that, and `queuedAt`, `capacity`, `earlier` and `stalledRepick` (#599) after that,
	// and `v` (#761) last of all.
	assert.equal(keys.at(-14), "host", "tail position when it landed: field order is the contract");
	assert.equal(keys.length, 38);
	assert.equal(withHost.host, "host-a1");

	// UNCONDITIONAL. `tokens`/`usage`/`session` set the precedent that null-with-the-key-present is this
	// record's normal case, and "field order is the serialisation order" is what makes a sometimes-absent
	// key a shape change rather than a value change.
	const without = buildRecord(args);
	assert.ok("host" in without, "the key is always present");
	assert.equal(without.host, null);
	assert.deepEqual(Object.keys(without), keys, "and the key SET does not depend on whether a host was passed");

	// The admissibility argument in one assertion: this value cannot be path-shaped, so it cannot carry
	// the OS account name that `targetFor` drops a local folder to a basename to avoid.
	assert.ok(!/[\\/]/.test(String(withHost.host)));
});

test("the record names the RESOLVED venue in tail position, read from the job DATA (#277)", () => {
	const data = { kind: "github", repo: "acme/web", target: { number: 7 }, flow: "deploy" };
	const at = { startedAt: "2026-08-30T12:00:00.000Z", endedAt: "2026-08-30T12:00:01.000Z" };
	const wrap = (d, extra = {}) => ({ id: "gh-1", name: "github", attemptsMade: 0, data: d, ...extra });
	const record = (job, over = {}) => buildRecord({ job, result: { outcome: "completed", exitCode: 0 }, ...at, ...over });

	const unflagged = record(wrap(data), { defaultBackend: "local" });
	assert.equal(Object.keys(unflagged).at(-13), "backend", "tail position when it landed; `dollars` (#501), `why`, `project` (#499), `plan` (#505), `resources`, `size`, `hostBudget` (#596), `queuedAt` and `capacity` (#599) and `v` (#761) took the tail after it");
	assert.equal(unflagged.backend, "local", "a trigger that names no venue records the default it resolved to, never an absent key");
	assert.equal(record(wrap({ ...data, backend: "far" }), { defaultBackend: "local" }).backend, "far", "a named venue wins over the default");
	assert.equal(
		record(wrap(data, { backend: "far" }), { defaultBackend: "local" }).backend,
		"local",
		"read from job.data: a key on the BullMQ wrapper is not the trigger's venue, and reading it there is the bug index.mjs records",
	);
	// An explicit null is a name the processor's gate refuses, not a request for the default, so the record
	// does not claim the default for it.
	assert.equal(record(wrap({ ...data, backend: null }), { defaultBackend: "local" }).backend, null);
	// No default passed is a dependency-injection seam, and it records nothing rather than guessing `local`.
	const seam = record(wrap(data));
	assert.ok("backend" in seam, "the key is always present");
	assert.equal(seam.backend, null);
	assert.deepEqual(Object.keys(seam), Object.keys(unflagged), "the key SET does not depend on whether a default was passed");
});

test("a deployment that never names a backend keeps the first twenty-five fields exactly as they were", () => {
	const job = { id: "gh-1", name: "github", attemptsMade: 0, data: { kind: "github", repo: "acme/web", target: { number: 7 }, flow: "deploy" } };
	const rec = buildRecord({ job, result: { outcome: "completed", exitCode: 0 }, startedAt: "2026-08-30T12:00:00.000Z", endedAt: "2026-08-30T12:00:01.000Z", host: "host-a1", defaultBackend: "local" });
	assert.deepEqual(Object.keys(rec).slice(0, 25), [
		"jobId", "kind", "target", "flow", "startedAt", "endedAt", "outcome", "reason", "exitCode", "turns", "tokens", "usage",
		"provider", "model", "budgetReserved", "attempt", "parentJobId", "chainDepth", "chainRefused", "replica", "replicas",
		"triggerIndex", "triggerType", "session", "host",
	]);
	// Byte-level: everything a pre-#277 reader parsed serialises identically, and the new fields are appended.
	const { backend, dollars, why, project, plan, resources, size, hostBudget, queuedAt, capacity, earlier, stalledRepick, v, ...before } = rec;
	assert.equal(backend, "local");
	assert.equal(dollars, null);
	assert.equal(why, null);
	assert.equal(project, null, "no projects file: the new key is present and null");
	assert.equal(plan, null, "no priorities.json: the new key (#505) is present and null");
	assert.equal(resources, null, "no exit line: the new key (#596) is present and null");
	assert.equal(size, null, "no size passed: the new key (#596, phase 1) is present and null");
	assert.equal(hostBudget, null, "no never-fits refusal: the new key (#596, phase 2) is present and null");
	assert.equal(queuedAt, null, "a job wrapper with no timestamp: the new key (#599) is present and null");
	assert.equal(capacity, null, "no capacity passed: the new key (#599) is present and null");
	assert.equal(earlier, null, "a first attempt: no earlier attempts (#599)");
	assert.equal(stalledRepick, false, "no stall (#599)");
	assert.equal(v, 1, "the record's version (#761), its last key");
	assert.equal(JSON.stringify(rec), `${JSON.stringify(before).slice(0, -1)},"backend":"local","dollars":null,"why":null,"project":null,"plan":null,"resources":null,"size":null,"hostBudget":null,"queuedAt":null,"capacity":null,"earlier":null,"stalledRepick":false,"v":1}`);
});

test("parseExitTokens REBUILDS: a key the runner never had no reach into the record", () => {
	// The container owns this object. Passing it through put whatever it invented -- a path, a branch
	// name, a credential it read -- into a record whose PII-free property rests on holding none, while
	// this module's comment promised "integer token counts and numeric cost only".
	const hostile = '{"event":"exit","tokens":{"total":5,"input":2,"leaked":"ghp_x /Users/sam/secret","nested":{"branch":"feature/customer"}}}';
	const out = parseExitTokens(hostile);
	assert.deepEqual(out, { input: 2, total: 5 }, "only the closed key list survives");
	const json = JSON.stringify(out);
	assert.ok(!json.includes("ghp_x"), "no attacker-chosen string");
	assert.ok(!json.includes("/Users/sam/"), "and nothing path-shaped");
	assert.ok(!json.includes("feature/customer"), "nesting is not a way around the list either");
	// A string in a KNOWN slot is dropped too: the list closes which keys survive, the type check closes
	// what may sit in them.
	assert.deepEqual(parseExitTokens('{"event":"exit","tokens":{"total":5,"cost":"free"}}'), { total: 5 });
});

test("parseExitTokens round-trips a conformant runner's object BYTE-IDENTICALLY", () => {
	// The rebuild must cost a real image nothing, key order included -- the record's bytes are a contract.
	// Both shapes the runner emits: usage-meter.mjs -> snapshot, and run-job.mjs -> pickTotals.
	const metered = { input: 1, output: 2, total: 3, cost: 0.5, metered: true, rootTotal: 3, otherTotal: 0, looseTotal: 0, sessions: 1, calls: 4, unresolved: 0, unpriced: 0 };
	assert.equal(JSON.stringify(parseExitTokens(`{"event":"exit","tokens":${JSON.stringify(metered)}}`)), JSON.stringify(metered));
	const fallback = { input: 1, output: 2, total: 3, cost: 0.5, metered: false };
	assert.equal(JSON.stringify(parseExitTokens(`{"event":"exit","tokens":${JSON.stringify(fallback)}}`)), JSON.stringify(fallback));
	// An omitted key stays OMITTED rather than becoming null: the fallback carries five of the twenty-seven, and
	// a null would read as "measured zero" for a number nobody measured.
	assert.ok(!("otherTotal" in parseExitTokens(`{"event":"exit","tokens":${JSON.stringify(fallback)}}`)));
});

test("the policy counters (issues #501, #502) survive the rebuild, in emission order, and only as numbers", () => {
	// The cost guard writes the first six under a cap and the model guard modelRefused under a list; a key missing from
	// TOKEN_KEYS is DROPPED, and the dollar
	// settlement reads these to decide whether a metered cost is complete, so a dropped counter would read as
	// an honest zero. Each one asserted by name, so dropping any single entry fails here.
	const policy = { costCapMicros: 2_000_000, costRefused: 1, boundExceeded: 0, longContext: 2, costUnjudged: 4, costUnanswered: 5, modelRefused: 3 };
	const at = TOKEN_KEYS.indexOf("costCapMicros");
	// Issue #1136: a resident's two bounds sit between costUnanswered and modelRefused, where its cost guard writes them;
	// a job's line never carries them, so its policy keys still round-trip in this order.
	assert.deepEqual(TOKEN_KEYS.slice(at, at + 9).filter((key) => key !== "unansweredBoundMicros" && key !== "inflightBoundMicros"), Object.keys(policy), "appended after unpriced, in the runner's emission order");
	const metered = { input: 1, output: 2, total: 3, cost: 0.5, metered: true, rootTotal: 3, otherTotal: 0, looseTotal: 0, sessions: 1, calls: 4, unresolved: 0, unpriced: 0, ...policy };
	const out = parseExitTokens(`{"event":"exit","tokens":${JSON.stringify(metered)}}`);
	assert.equal(JSON.stringify(out), JSON.stringify(metered), "byte-identical round trip, key order included");
	for (const key of Object.keys(policy)) assert.equal(out[key], policy[key], key);
	assert.equal(parseExitTokens('{"event":"exit","tokens":{"total":1,"costRefused":"many"}}').costRefused, undefined, "a string in a policy slot is dropped like any other");
	assert.ok(Object.isFrozen(TOKEN_KEYS));
});

test("issue #1136's two bounds survive the rebuild right after costUnanswered, numbers only, and an absent one stays absent", () => {
	// A resident's segment settles by them (DES-RESIDENT-SUPERVISOR, "Settlement"): dropped, they would read as an honest 0.
	const at = TOKEN_KEYS.indexOf("costUnanswered");
	assert.deepEqual(TOKEN_KEYS.slice(at, at + 4), ["costUnanswered", "unansweredBoundMicros", "inflightBoundMicros", "modelRefused"], "where the cost guard writes them, the runner's emission order");
	const resident = { input: 1, output: 2, total: 3, cost: 0, metered: true, rootTotal: 3, otherTotal: 0, looseTotal: 0, sessions: 1, calls: 2, unresolved: 1, unpriced: 0, childTotal: 0, childProcesses: 0, unmeteredChildren: 0, costUnreported: 0, costCapMicros: 2_000_000, costRefused: 0, boundExceeded: 0, longContext: 0, costUnjudged: 0, costUnanswered: 1, unansweredBoundMicros: 9_416, inflightBoundMicros: 502, modelRefused: 0, costChargedMicros: 0, costLiftedMicros: 0, costWaited: 0, costWarned: 0, turnsWarned: 0 };
	const out = parseExitTokens(`{"event":"exit","tokens":${JSON.stringify(resident)}}`);
	assert.equal(JSON.stringify(out), JSON.stringify(resident), "byte-identical round trip, key order included");
	const unknown = { ...resident };
	delete unknown.inflightBoundMicros;
	assert.equal(Object.hasOwn(parseExitTokens(`{"event":"exit","tokens":${JSON.stringify(unknown)}}`), "inflightBoundMicros"), false, "a bound the runner left out is unknown, never 0");
	const odd = parseExitTokens('{"event":"exit","tokens":{"total":1,"unansweredBoundMicros":"many","inflightBoundMicros":null}}');
	assert.deepEqual([Object.hasOwn(odd, "unansweredBoundMicros"), Object.hasOwn(odd, "inflightBoundMicros")], [false, false], "numbers only");
});

test("issue #985's cap keys survive the rebuild after modelRefused, in the runner's order, numbers only, with or without a model list, and are no floor counters", () => {
	const charged = { costChargedMicros: 1_160_000, costLiftedMicros: 900_000, costWaited: 7, costWarned: 1 };
	assert.deepEqual(TOKEN_KEYS.slice(TOKEN_KEYS.indexOf("costChargedMicros"), TOKEN_KEYS.indexOf("costWarned") + 1), Object.keys(charged), "four in a row, after modelRefused");
	const capped = { input: 1, output: 2, total: 3, cost: 0.26, metered: true, rootTotal: 3, otherTotal: 0, looseTotal: 0, sessions: 1, calls: 4, unresolved: 0, unpriced: 0, childTotal: 0, childProcesses: 0, unmeteredChildren: 0, costUnreported: 0, costCapMicros: 2_000_000, costRefused: 1, boundExceeded: 0, longContext: 0, costUnjudged: 0, costUnanswered: 0 };
	for (const tokens of [{ ...capped, ...charged }, { ...capped, modelRefused: 0, ...charged }]) {
		const out = parseExitTokens(`{"event":"exit","tokens":${JSON.stringify(tokens)}}`);
		assert.equal(JSON.stringify(out), JSON.stringify(tokens), "byte-identical round trip, key order included");
	}
	assert.equal(parseExitTokens('{"event":"exit","tokens":{"total":1,"costChargedMicros":"lots","costWarned":true}}').costChargedMicros, undefined, "numbers only");
	assert.equal(Object.hasOwn(parseExitTokens('{"event":"exit","tokens":{"total":1,"costWarned":true}}'), "costWarned"), false);
	// The worker before them drops them: its list ends at modelRefused, and the rebuild keeps only listed keys.
	const older = TOKEN_KEYS.slice(0, TOKEN_KEYS.indexOf("modelRefused") + 1);
	assert.deepEqual(Object.keys(Object.fromEntries(older.filter((key) => Object.hasOwn({ ...capped, ...charged }, key)).map((key) => [key, 1]))).includes("costWarned"), false);
});

test("a keyless resident's keylessRefused survives the rebuild last, numbers only, and a line without it keeps its keys (#1136)", () => {
	assert.equal(TOKEN_KEYS.at(-1), "keylessRefused", "the runner writes it last, after issue #1055's two");
	const keyless = { input: 0, output: 0, total: 0, cost: 0, metered: true, rootTotal: 0, otherTotal: 0, looseTotal: 0, sessions: 1, calls: 0, unresolved: 0, unpriced: 0, costCapMicros: 0, costRefused: 1, turnsWarned: 0, keylessRefused: 41 };
	assert.deepEqual(parseExitTokens(`{"event":"exit","tokens":${JSON.stringify(keyless)}}`), keyless, "kept, in the runner's order");
	assert.equal(Object.hasOwn(parseExitTokens('{"event":"exit","tokens":{"total":1,"keylessRefused":"41"}}'), "keylessRefused"), false, "numbers only");
	assert.equal(Object.hasOwn(parseExitTokens('{"event":"exit","tokens":{"total":1}}'), "keylessRefused"), false, "absent on every other line");
});

test("issue #1055's turnsWarned and timeWarned survive the rebuild last, after costWarned, under a cap or not, numbers only, and a worker before them drops them", () => {
	assert.deepEqual(TOKEN_KEYS.slice(TOKEN_KEYS.indexOf("costWarned"), TOKEN_KEYS.indexOf("costWarned") + 3), ["costWarned", "turnsWarned", "timeWarned"], "the two, after issue #985's keys");
	const plain = { input: 1, output: 2, total: 3, cost: 0.01, metered: true, rootTotal: 3, otherTotal: 0, looseTotal: 0, sessions: 1, calls: 2, unresolved: 0, unpriced: 0, turnsWarned: 1, timeWarned: 0 };
	const capped = { input: 1, output: 2, total: 3, cost: 0.26, metered: true, rootTotal: 3, otherTotal: 0, looseTotal: 0, sessions: 1, calls: 4, unresolved: 0, unpriced: 0, childTotal: 0, childProcesses: 0, unmeteredChildren: 0, costUnreported: 0, costCapMicros: 2_000_000, costRefused: 0, boundExceeded: 0, longContext: 0, costUnjudged: 0, costUnanswered: 0, costChargedMicros: 1, costLiftedMicros: 0, costWaited: 0, costWarned: 0, turnsWarned: 1 };
	const fallback = { input: 1, output: 2, total: 3, cost: 0, metered: false, turnsWarned: 0 };
	for (const tokens of [plain, capped, fallback]) {
		const out = parseExitTokens(`{"event":"exit","tokens":${JSON.stringify(tokens)}}`);
		assert.equal(JSON.stringify(out), JSON.stringify(tokens), "byte-identical round trip, key order included");
	}
	const odd = parseExitTokens('{"event":"exit","tokens":{"total":1,"turnsWarned":true,"timeWarned":"1"}}');
	assert.deepEqual([Object.hasOwn(odd, "turnsWarned"), Object.hasOwn(odd, "timeWarned")], [false, false], "numbers only");
	// The worker before them drops them: its list ends at costWarned, and the rebuild keeps only listed keys.
	const older = new Set(TOKEN_KEYS.slice(0, TOKEN_KEYS.indexOf("costWarned") + 1));
	assert.equal(older.has("turnsWarned") || older.has("timeWarned"), false);
	assert.equal(FLOOR_COUNTERS.includes("turnsWarned") || FLOOR_COUNTERS.includes("timeWarned"), false, "no settlement reads them");
});

test("costUnreported (issue #571) survives the rebuild after the child keys and before the policy counters, on a line with or without a cap", () => {
	const at = TOKEN_KEYS.indexOf("unmeteredChildren");
	assert.deepEqual(TOKEN_KEYS.slice(at + 1, at + 6), ["costUnreported", "costNotional", "unpricedNotional", "costUnreportedNotional", "costCapMicros"], "the meter writes them last (costNotional, issue #1008, and its two counts, issue #1058, only with subscription entries), the guard's fields follow");
	const uncapped = { input: 1, output: 2, total: 3, cost: 0, metered: true, rootTotal: 3, otherTotal: 0, looseTotal: 0, sessions: 1, calls: 1, unresolved: 0, unpriced: 0, childTotal: 0, childProcesses: 0, unmeteredChildren: 0, costUnreported: 1 };
	const out = parseExitTokens(`{"event":"exit","tokens":${JSON.stringify(uncapped)}}`);
	assert.equal(JSON.stringify(out), JSON.stringify(uncapped), "byte-identical round trip on an uncapped line");
	const capped = { ...uncapped, costCapMicros: 2_000_000, costRefused: 0, boundExceeded: 0, longContext: 0, costUnjudged: 0, costUnanswered: 0 };
	assert.equal(JSON.stringify(parseExitTokens(`{"event":"exit","tokens":${JSON.stringify(capped)}}`)), JSON.stringify(capped), "and on a capped one");
	assert.equal(parseExitTokens('{"event":"exit","tokens":{"total":1,"costUnreported":"one"}}').costUnreported, undefined, "numbers only");
});

test("the child keys (issue #500 part F) survive the rebuild, between unpriced and the policy counters, each by name", () => {
	// A metered runner from issue #500 part E on writes all three on every line, zeros with no children. A key missing
	// from TOKEN_KEYS is DROPPED, and `unmeteredChildren` is a floor counter: dropped, it would read as an honest zero.
	const child = { childTotal: 700, childProcesses: 2, unmeteredChildren: 1 };
	const at = TOKEN_KEYS.indexOf("unpriced");
	assert.deepEqual(TOKEN_KEYS.slice(at + 1, at + 4), Object.keys(child), "after unpriced, in the runner's emission order");
	const metered = { input: 1, output: 2, total: 703, cost: 0.5, metered: true, rootTotal: 3, otherTotal: 0, looseTotal: 0, sessions: 3, calls: 4, unresolved: 0, unpriced: 0, ...child, costCapMicros: 2_000_000, costRefused: 0 };
	const out = parseExitTokens(`{"event":"exit","tokens":${JSON.stringify(metered)}}`);
	assert.equal(JSON.stringify(out), JSON.stringify(metered), "byte-identical round trip, key order included");
	for (const key of Object.keys(child)) assert.equal(out[key], child[key], key);
	assert.equal(out.rootTotal + out.otherTotal + out.looseTotal + out.childTotal, out.total);
	assert.equal(parseExitTokens('{"event":"exit","tokens":{"total":1,"unmeteredChildren":"none"}}').unmeteredChildren, undefined, "numbers only");
});

test("parseExitSession refuses a reason outside the CLOSED enum", () => {
	// The enum is documented closed in INT-RUN-HISTORY-FILE-CONTRACT; until this check it was enforced by
	// nothing, so the container could write any string into the record.
	assert.deepEqual(parseExitSession('{"event":"exit","session":{"resumed":false,"reason":"attacker /path/ string"}}'), { resumed: false, reason: null });
	assert.deepEqual(parseExitSession('{"event":"exit","session":{"resumed":true,"reason":"resumed"}}'), { resumed: true, reason: "resumed" });
	// Every token the contract lists must survive, or this check would silently narrow the enum.
	for (const reason of ["resumed", "absent", "expired", "conversation-too-old", "resume-chain-too-long", "context-too-full", "compaction-summary-empty", "too-large", "unparseable", "not-a-regular-file", "key-not-a-directory", "transcript-diverted", "venue-changed", "pi-version-changed", "transcript-replaced", "locked", "promote-failed", "disabled"]) {
		assert.equal(parseExitSession(`{"event":"exit","session":{"resumed":false,"reason":${JSON.stringify(reason)}}}`).reason, reason, reason);
	}
});

test("parseExitTokens rejects a malformed tokens value rather than storing a partial", () => {
	// A non-object, an array, or an object missing a numeric total must not poison the daily counter.
	assert.equal(parseExitTokens('{"event":"exit","tokens":42}'), null);
	assert.equal(parseExitTokens('{"event":"exit","tokens":[1,2]}'), null);
	assert.equal(parseExitTokens('{"event":"exit","tokens":{"input":10}}'), null, "no numeric total -> null");
});

test("parseExitTokens never throws across the same corpus that stresses parseExitTurns", () => {
	for (const input of ['{"event":"exit","tokens":{"total":1}}', '{"event":"exi', "", undefined, null, 42, "null"]) {
		assert.doesNotThrow(() => parseExitTokens(input), `input=${JSON.stringify(input)}`);
	}
});

// ---- parseExitSession: the container's own verdict on the transcript it was handed ----

test("parseExitSession reads the session object off the success exit line", () => {
	assert.deepEqual(parseExitSession('{"event":"exit","code":0,"session":{"resumed":true,"reason":"resumed"}}'), { resumed: true, reason: "resumed" });
	assert.deepEqual(parseExitSession('{"event":"exit","code":0,"session":{"resumed":false,"reason":"absent"}}'), { resumed: false, reason: "absent" });
});

test("parseExitSession returns null when the container gave no verdict", () => {
	// The catch-path exit line carries {code, reason, message} and no session, and a runner image
	// predating the field emits none either. Both mean "the host's own reason stands" downstream, so this
	// null is load-bearing rather than merely defensive.
	assert.equal(parseExitSession('{"event":"exit","code":2,"reason":"config"}'), null);
	assert.equal(parseExitSession('{"event":"exit","code":0,"turns":3}'), null);
});

test("parseExitSession returns the LAST exit line's session when two are present", () => {
	const text = '{"event":"exit","session":{"resumed":true,"reason":"resumed"}}\n{"event":"exit","session":{"resumed":false,"reason":"unparseable"}}';
	assert.deepEqual(parseExitSession(text), { resumed: false, reason: "unparseable" });
});

test("parseExitSession refuses a malformed session rather than storing a partial", () => {
	// `resumed` is the required field: without a boolean there is no verdict, whatever else is present.
	assert.equal(parseExitSession('{"event":"exit","session":42}'), null);
	assert.equal(parseExitSession('{"event":"exit","session":[true]}'), null);
	assert.equal(parseExitSession('{"event":"exit","session":{"reason":"resumed"}}'), null, "no boolean resumed -> no verdict");
	assert.equal(parseExitSession('{"event":"exit","session":{"resumed":"yes"}}'), null);
	// A non-string reason is dropped to null while the verdict survives: the boolean is the fact.
	assert.deepEqual(parseExitSession('{"event":"exit","session":{"resumed":false,"reason":7}}'), { resumed: false, reason: null });
});

test("parseExitSession never throws across the same corpus that stresses parseExitTurns", () => {
	for (const input of ['{"event":"exit","session":{"resumed":true}}', '{"event":"exi', "", undefined, null, 42, "null"]) {
		assert.doesNotThrow(() => parseExitSession(input), `input=${JSON.stringify(input)}`);
	}
});

// ---- parseExitContext (issue #186): how full the context was when the run ended ----

test("parseExitContext reads the context object off the success exit line", () => {
	assert.deepEqual(parseExitContext('{"event":"exit","code":0,"context":{"tokens":12345,"window":200000}}'), { tokens: 12345, window: 200000 });
	assert.deepEqual(parseExitContext('{"event":"exit","code":0,"context":{"tokens":0,"window":200000}}'), { tokens: 0, window: 200000 }, "an empty context is a measurement, not an absent one");
});

test("parseExitContext returns null when there is no measurement to read", () => {
	// A runner predating the field, a run pi could give no context window for, and a compaction that left
	// the count unknown all omit the key. The store reads that null as "no measurement" and passes, so
	// this must never come back as a zero.
	assert.equal(parseExitContext('{"event":"exit","code":0,"turns":3}'), null);
	assert.equal(parseExitContext('{"event":"exit","code":2,"reason":"config"}'), null);
});

test("parseExitContext refuses a measurement that is not one", () => {
	assert.equal(parseExitContext('{"event":"exit","context":42}'), null);
	assert.equal(parseExitContext('{"event":"exit","context":[1,2]}'), null);
	assert.equal(parseExitContext('{"event":"exit","context":{"tokens":100}}'), null, "no window is no denominator");
	assert.equal(parseExitContext('{"event":"exit","context":{"tokens":100,"window":0}}'), null, "a zero window is not a denominator either");
	assert.equal(parseExitContext('{"event":"exit","context":{"tokens":-1,"window":200000}}'), null);
	assert.equal(parseExitContext('{"event":"exit","context":{"tokens":1.5,"window":200000}}'), null);
	assert.equal(parseExitContext('{"event":"exit","context":{"tokens":"100","window":"200000"}}'), null);
	// Beyond the safe range a number stringifies to exponential notation, which the session store's
	// decimal round-trip rejects on read -- so accepting it here would write a measurement into the store
	// that nothing can ever read back, and the gate would fail open on a context reported as full.
	assert.equal(parseExitContext('{"event":"exit","context":{"tokens":1e21,"window":1e22}}'), null);
	assert.equal(parseExitContext('{"event":"exit","context":{"tokens":1e308,"window":1e308}}'), null);
	assert.deepEqual(parseExitContext('{"event":"exit","context":{"tokens":9007199254740991,"window":9007199254740991}}'), { tokens: 9007199254740991, window: 9007199254740991 }, "the top of the safe range still round-trips");
});

test("parseExitContext returns the LAST exit line's context and never throws", () => {
	assert.deepEqual(parseExitContext('{"event":"exit","context":{"tokens":1,"window":10}}\n{"event":"exit","context":{"tokens":9,"window":10}}'), { tokens: 9, window: 10 });
	// The SHARED corpus, not a hand-picked subset -- the glued/truncated shapes must sweep this parser
	// too, which is the reason HOSTILE_CORPUS exists (see its comment).
	for (const input of HOSTILE_CORPUS) {
		assert.doesNotThrow(() => parseExitContext(input), `input=${JSON.stringify(input)}`);
	}
});

// ---- parseExitUsage (usage ledger): mirrors parseExitTokens, but REBUILDS the per-model ledger off the exit line ----

/** A fully-populated valid row, in the rebuilt 12-key shape. Tests spread over it to inject one bad field. */
const GOOD_ROW = { provider: "anthropic", model: "claude-sonnet-4", calls: 2, input: 100, output: 50, cacheRead: 10, cacheWrite: 5, cacheWrite1h: 0, reasoning: 3, total: 168, cost: 0.02, unpriced: 0, providerBilled: 0 };
const usageLine = (usage) => `{"event":"exit","code":0,"usage":${JSON.stringify(usage)}}`;

test("parseExitUsage reads the usage block off the success exit line and REBUILDS it", () => {
	// The rebuild is the whole point, not a nicety: provider/model are container-emitted strings, so
	// nothing rides through verbatim. Uppercase arrives lowercased, and an unknown row key is dropped
	// on the floor by never being read into the explicit 12-key literal.
	const emitted = { v: 1, piAi: "0.80.7", truncated: 0, models: [{ ...GOOD_ROW, provider: "Anthropic", smuggled: "SECRET_EXTRA" }] };
	const usage = parseExitUsage(usageLine(emitted));
	assert.deepEqual(usage, { v: 1, piAi: "0.80.7", truncated: 0, models: [GOOD_ROW] });
	assert.equal(JSON.stringify(usage).includes("SECRET_EXTRA"), false, "an unknown row key never survives the rebuild");
});

test("parseExitUsage returns null for the catch-path exit line that omits usage", () => {
	assert.equal(parseExitUsage('{"event":"exit","code":2,"reason":"config"}'), null);
	// The metered:false fallback line carries tokens but no ledger -- absent is NORMAL, not an error.
	assert.equal(parseExitUsage('{"event":"exit","code":0,"turns":3,"tokens":{"total":9}}'), null);
});

test("parseExitUsage returns the LAST exit line's usage when two are present", () => {
	const text = `${usageLine({ v: 1, models: [{ provider: "first", model: "m" }] })}\n${usageLine({ v: 1, models: [{ provider: "last", model: "m" }] })}`;
	assert.equal(parseExitUsage(text)?.models[0].provider, "last");
});

test("parseExitUsage rejects a malformed block rather than storing a partial -- one bad row nulls the WHOLE block", () => {
	// The malformed->null rule from parseExitTokens, block-wide: a valid sibling row must not survive a
	// bad one, because a partial ledger is how the rows stop summing to anything an operator can trust.
	assert.equal(parseExitUsage(usageLine({ v: 1, models: [GOOD_ROW, { ...GOOD_ROW, provider: "bad provider!" }] })), null);
	assert.equal(parseExitUsage(usageLine({ v: 0, models: [GOOD_ROW] })), null, "v must be an integer >= 1");
	assert.equal(parseExitUsage(usageLine({ v: 1.5, models: [GOOD_ROW] })), null);
	assert.equal(parseExitUsage(usageLine({ v: 1, piAi: "evil-string", models: [GOOD_ROW] })), null, "piAi is a plain semver or null, nothing else");
	assert.equal(parseExitUsage(usageLine({ v: 1, truncated: -1, models: [GOOD_ROW] })), null);
	assert.equal(parseExitUsage(usageLine({ v: 1, models: [] })), null, "an empty models array is not a ledger");
	assert.equal(parseExitUsage(usageLine({ v: 1, models: [42] })), null, "a non-object row nulls the block");
	assert.equal(parseExitUsage('{"event":"exit","usage":[1,2]}'), null, "an array is not a usage block");
	assert.equal(parseExitUsage('{"event":"exit","usage":42}'), null);
});

test("parseExitUsage charset: the id allowlist rejects length, symbols and a leading dot", () => {
	const withProvider = (provider) => usageLine({ v: 1, models: [{ ...GOOD_ROW, provider }] });
	assert.equal(parseExitUsage(withProvider("a".repeat(65))), null, "a 65-char id is over the cap");
	assert.notEqual(parseExitUsage(withProvider("a".repeat(64))), null, "64 IS the cap: 1 first-class char + 63 tail");
	assert.equal(parseExitUsage(withProvider("bad provider!")), null, "space and ! are outside the class");
	assert.equal(parseExitUsage(withProvider("../etc")), null, "a leading dot fails the first-char class -- no path shapes");
	// Issues #501/#502: the shapes the old pattern refused on real catalog ids, which nulled the whole block.
	const withModel = (model) => usageLine({ v: 1, models: [{ ...GOOD_ROW, provider: "cloudflare-workers-ai", model }] });
	assert.equal(parseExitUsage(withModel("@cf/meta/llama-4-scout-17b-16e-instruct"))?.models[0].model, "@cf/meta/llama-4-scout-17b-16e-instruct");
	assert.notEqual(parseExitUsage(withModel("~anthropic/claude-sonnet-latest")), null);
	assert.notEqual(parseExitUsage(withModel("qwen2.5:0.5b-instruct-q4_K_M")), null, "an Ollama tag's underscore, lowercased first");
});

test("providerBilled keeps its count, an older record reads 0, and a wrong value refuses the block (issue #796)", () => {
	const read = (fields) => parseExitUsage(usageLine({ v: 1, models: [{ ...GOOD_ROW, ...fields }] }));
	assert.equal(read({ providerBilled: 2 }).models[0].providerBilled, 2);
	const { providerBilled: _, ...older } = GOOD_ROW;
	assert.equal(parseExitUsage(usageLine({ v: 1, models: [older] })).models[0].providerBilled, 0);
	assert.equal(read({ providerBilled: -1 }), null);
	assert.equal(read({ providerBilled: true }), null, "the runner writes a count; a flag is not one");
	assert.equal(read({ providerBilled: null }), null);
});

test("with a key, what a job printed cannot change what the runner signed about a canary (issue #796)", async () => {
	const KEY = "0".repeat(64);
	const { signExitLine } = await import("../../image/runner/src/exit-line.mjs");
	const body = (canaryLoad) => JSON.stringify({ event: "exit", jobId: "j", code: 0, reason: "completed", canaryLoad });
	const close = async (text) => {
		const log = makeLogSink({ logsDir: "/logs", enabled: false, fs: makeFakeFs({ stream: makeFakeStream() }) })("j", { exitKey: KEY });
		log.write(Buffer.from(text));
		return await log.close();
	};
	assert.equal((await close(`${signExitLine(body("loaded"), KEY)}\n`)).canaryLoad, "loaded");
	assert.equal((await close(`${signExitLine(body("failed"), KEY)}\n${body("loaded")}\n`)).canaryLoad, "failed", "a signed failed followed by a printed loaded is failed");
	assert.equal(Object.hasOwn(await close(`${body("loaded")}\n`), "canaryLoad"), false, "and a printed line alone says nothing: this word opens Adopt");
});

test("parseExitUsage numerics: absent rebuilds as 0, but a negative, a null, or an Infinity nulls the block", () => {
	// Absent is an honest zero, which is how a record from before providerBilled reads, and the 13-key row shape stays stable regardless of what was emitted.
	const bare = parseExitUsage(usageLine({ v: 1, models: [{ provider: "a", model: "m" }] }));
	// ...but an absent `truncated` is null, not 0 (PR #549's review): nobody measured it, and the model dollar
	// windows floor on it.
	assert.deepEqual(bare, { v: 1, piAi: null, truncated: null, models: [{ provider: "a", model: "m", calls: 0, input: 0, output: 0, cacheRead: 0, cacheWrite: 0, cacheWrite1h: 0, reasoning: 0, total: 0, cost: 0, unpriced: 0, providerBilled: 0 }] });
	assert.equal(parseExitUsage(usageLine({ v: 1, models: [{ ...GOOD_ROW, input: -1 }] })), null, "a negative count nulls the block");
	assert.equal(parseExitUsage(usageLine({ v: 1, models: [{ ...GOOD_ROW, cost: null }] })), null, "null is present-and-wrong, not absent");
	// JSON.parse cannot produce NaN, but it CAN produce Infinity -- 1e999 overflows to it -- so the
	// finite check is the guard that actually fires on hostile input, not a decorative one.
	assert.equal(parseExitUsage('{"event":"exit","usage":{"v":1,"models":[{"provider":"a","model":"m","total":1e999}]}}'), null);
});

test("parseExitUsage never throws across the shared hostile corpus", () => {
	for (const input of HOSTILE_CORPUS) {
		assert.doesNotThrow(() => parseExitUsage(input), `input=${JSON.stringify(input)}`);
	}
});

test("parseExitUsage rejects a ten-row models array -- 8 named rows plus one 'other' is the whole envelope", () => {
	const rows = (n) => Array.from({ length: n }, (_, i) => ({ provider: "p", model: `m${i}` }));
	assert.equal(parseExitUsage(usageLine({ v: 1, models: rows(10) })), null, "a tenth row is a broken emitter, not a bigger ledger");
	assert.notEqual(parseExitUsage(usageLine({ v: 1, models: rows(9) })), null, "nine rows is the documented cap");
});

test("buildRecord stores a completed run's tokens object as an explicit field", () => {
	const tokens = { input: 1000, output: 200, total: 1200, cost: 0.05 };
	const record = buildRecord({
		job: { id: "gh-t", attemptsMade: 0, name: "github", data: { kind: "github", repo: "o/r", target: { type: "issue", number: 1 } } },
		result: { outcome: "completed", turns: 4, tokens },
		startedAt: "2026-07-18T00:00:00.000Z",
		endedAt: "2026-07-18T00:01:00.000Z",
	});
	assert.deepEqual(record.tokens, tokens);
	assert.equal(record.turns, 4);
});

test("buildRecord stores usage/provider/model explicitly from a completed source", () => {
	// The trio lands like tokens does: explicit literals off the RESULT, no spread. provider/model are
	// what the host dispatched with; usage is the rebuilt ledger the sink recovered from the exit line.
	const usage = { v: 1, piAi: "0.80.7", truncated: 0, models: [GOOD_ROW] };
	const record = buildRecord({
		job: { id: "gh-u", attemptsMade: 0, name: "github", data: { kind: "github", repo: "o/r", target: { type: "issue", number: 1 } } },
		result: { outcome: "completed", provider: "anthropic", model: "claude-sonnet-4", usage },
		startedAt: "2026-08-01T00:00:00.000Z",
		endedAt: "2026-08-01T00:01:00.000Z",
	});
	assert.deepEqual(record.usage, usage);
	assert.equal(record.provider, "anthropic");
	assert.equal(record.model, "claude-sonnet-4");
});

test("the usage trio keeps the record PII-free: host-fact provider/model, charset-validated ledger ids", () => {
	// The record's provider/model come from the RESULT -- the effectiveJob's overlay-resolved values --
	// never from anything the container printed. Container strings enter only through parseExitUsage's
	// rebuild, so by the time a ledger id can reach this literal it has already passed the lowercased
	// allowlist. This test drives the real parser, not a hand-built block, to pin that composition.
	const usage = parseExitUsage('{"event":"exit","usage":{"v":1,"models":[{"provider":"Anthropic","model":"Claude-X","total":9}]}}');
	const record = buildRecord({
		job: {
			id: "gh-u2",
			attemptsMade: 0,
			name: "github",
			data: { kind: "github", repo: "o/r", flow: "fix", target: { type: "issue", number: 3, title: "SECRET_T", body: "SECRET_B" } },
		},
		result: { outcome: "completed", provider: "anthropic", model: "claude-x", usage },
		startedAt: "2026-08-01T00:00:00.000Z",
		endedAt: "2026-08-01T00:01:00.000Z",
	});
	assert.equal(record.provider, "anthropic", "the host fact, not a container string");
	assert.equal(record.model, "claude-x");
	for (const row of record.usage.models) {
		assert.match(row.provider, MODEL_REF_PATTERN, "every stored ledger id passed the allowlist");
		assert.match(row.model, MODEL_REF_PATTERN);
	}
	const json = JSON.stringify(record);
	assert.ok(!json.includes("SECRET_T"), "title must not leak past the trio either");
	assert.ok(!json.includes("SECRET_B"), "body must not leak past the trio either");
});

test("a gitlab run records project!iid for an MR and project#iid for an issue, never null", () => {
	// INT-RUN-HISTORY-FILE-CONTRACT documented `<project>!<iid>` from the day the GitLab arm landed, and
	// `targetFor` enumerated github only -- so every GitLab run since #42 wrote `target: null`, silently,
	// with no test in this file mentioning gitlab at all. The notation is the forge's own, and the two
	// target types must not collapse onto one label: GitLab numbers issues and MRs separately, so
	// `project#5` and `project!5` name different objects.
	const record = (target) =>
		buildRecord({
			job: { id: "gl-x", attemptsMade: 0, name: "gitlab", data: { kind: "gitlab", repo: "grp/sub/proj", projectId: 42, flow: "fix", target } },
			result: { outcome: "completed" },
			startedAt: "2026-07-18T00:00:00.000Z",
			endedAt: "2026-07-18T00:01:00.000Z",
		}).target;

	assert.equal(record({ type: "pull_request", number: 5 }), "grp/sub/proj!5", "a merge request is ! on GitLab");
	assert.equal(record({ type: "issue", number: 5 }), "grp/sub/proj#5", "an issue is # on every forge");
});

test("every forge the table knows records a target label -- none of them inherits null", () => {
	// Written as a loop so a forge added to FORGES and missed by targetFor fails HERE. The old shape
	// returned null for anything it did not enumerate, which is invisible: the record is still written,
	// still valid against the contract's `| null`, and simply never says what the job was about.
	for (const kind of FORGE_KINDS) {
		const record = buildRecord({
			job: { id: `${kind}-1`, attemptsMade: 0, name: kind, data: { kind, repo: "o/r", flow: "fix", target: { type: "issue", number: 7 } } },
			result: { outcome: "completed" },
			startedAt: "2026-07-18T00:00:00.000Z",
			endedAt: "2026-07-18T00:01:00.000Z",
		});
		assert.equal(record.target, "o/r#7", `${kind}: a forge job's durable record must name its target`);
	}
});

test("a job kind that is neither a forge nor local still records target null rather than throwing", () => {
	// The contract admits null, and a chained/CLI job genuinely has no forge target. What must not happen
	// is a throw on the record path -- writing history is not allowed to fail a run.
	const record = buildRecord({
		job: { id: "chain-1", attemptsMade: 0, name: "chained", data: { kind: "chained", flow: "fix" } },
		result: { outcome: "completed" },
		startedAt: "2026-07-18T00:00:00.000Z",
		endedAt: "2026-07-18T00:01:00.000Z",
	});
	assert.equal(record.target, null);
});

test("buildRecord for a github job keeps id-only fields and admits no PII", () => {
	const job = {
		id: "gh-x",
		attemptsMade: 0,
		name: "github",
		data: { kind: "github", repo: "o/r", flow: "fix", target: { type: "issue", number: 5, title: "SECRET_T", body: "SECRET_B" } },
	};
	const record = buildRecord({
		job,
		result: { outcome: "completed" },
		startedAt: "2026-07-18T00:00:00.000Z",
		endedAt: "2026-07-18T00:01:00.000Z",
	});
	assert.equal(record.target, "o/r#5");
	assert.equal(record.outcome, "completed");
	assert.equal(record.attempt, 1, "attemptsMade 0 while processing is the first attempt");
	assert.equal(record.kind, "github");
	assert.equal(record.flow, "fix");
	assert.equal(record.turns, null);
	assert.equal(record.tokens, null, "a result without tokens defaults the field to null");
	assert.equal(record.usage, null, "a result without a ledger defaults the field to null");
	assert.equal(record.provider, null, "the dispatch facts default null when the source omits them");
	assert.equal(record.model, null);
	assert.equal(record.exitCode, null);
	assert.equal(record.budgetReserved, null);
	assert.equal(record.reason, null);
	assert.equal(record.triggerIndex, null, "a job whose data carries no trigger.matched records null attribution");
	assert.equal(record.triggerType, null);

	const json = JSON.stringify(record);
	assert.ok(!json.includes("SECRET_T"), "title must not leak");
	assert.ok(!json.includes("SECRET_B"), "body must not leak");
});

test("buildRecord for a local job keeps only the folder basename and no task text", () => {
	const job = {
		id: "local-abc",
		name: "local",
		data: { kind: "local", folder: "C:/Users/sam/proj", flow: "x", task: "SECRET_TASK" },
	};
	const record = buildRecord({
		job,
		result: { outcome: "completed" },
		startedAt: "2026-07-18T00:00:00.000Z",
		endedAt: "2026-07-18T00:01:00.000Z",
	});
	assert.equal(record.target, "local:proj");
	assert.equal(record.attempt, 1); // attemptsMade absent -> the first attempt, numbered 1

	const json = JSON.stringify(record);
	assert.ok(!json.includes("SECRET_TASK"), "task must not leak");
	assert.ok(!json.includes("C:/Users/sam/proj"), "full folder path must not leak");
	assert.ok(!json.includes("/Users/sam/"), "OS account path must not leak");
});

test("buildRecord throw-path maps a present error and no result to a failed outcome", () => {
	const job = { id: "gh-y", attemptsMade: 1, name: "github", data: { kind: "github", repo: "o/r", target: { type: "issue", number: 9 } } };
	const record = buildRecord({
		job,
		error: { reason: "error" },
		startedAt: "2026-07-18T00:00:00.000Z",
		endedAt: "2026-07-18T00:00:30.000Z",
	});
	assert.equal(record.outcome, "failed");
	assert.equal(record.reason, "error");
	assert.equal(record.attempt, 2, "attemptsMade 1 while processing is the second attempt");
	assert.equal(record.turns, null);
});

test("the record's attempt is the 1-based attempt number, from BullMQ's attemptsMade while processing (ledger, #464 round)", () => {
	// attemptsMade counts FINISHED attempts and the record is written before this one finishes, so the first of the
	// queue's two attempts reads 0 there and the second 1. The record says 1 and 2, what the panel's "attempt N" means.
	const at = (attemptsMade) => buildRecord({ job: { id: "gh-a", attemptsMade, name: "github", data: { kind: "github", repo: "o/r", target: { type: "issue", number: 1 } } }, result: { outcome: "completed" }, startedAt: "2026-09-28T00:00:00.000Z", endedAt: "2026-09-28T00:00:01.000Z" }).attempt;
	assert.deepEqual([at(0), at(1), at(undefined), at("1"), at(-0.5), at(-1)], [1, 2, 1, 1, 1, 1]);
});

test("buildRecord throw-path admits no PII for either job kind", () => {
	const startedAt = "2026-07-18T00:00:00.000Z";
	const endedAt = "2026-07-18T00:00:30.000Z";

	const githubRecord = buildRecord({
		job: {
			id: "gh-err",
			attemptsMade: 1,
			name: "github",
			data: { kind: "github", repo: "o/r", flow: "fix", target: { type: "issue", number: 9, title: "SECRET_T", body: "SECRET_B" } },
		},
		error: { reason: "error" },
		startedAt,
		endedAt,
	});
	assert.equal(githubRecord.outcome, "failed");
	const githubJson = JSON.stringify(githubRecord);
	assert.ok(!githubJson.includes("SECRET_T"), "github title must not leak on the error branch");
	assert.ok(!githubJson.includes("SECRET_B"), "github body must not leak on the error branch");

	const localRecord = buildRecord({
		job: {
			id: "local-err",
			attemptsMade: 1,
			name: "local",
			data: { kind: "local", folder: "C:/Users/sam/proj", flow: "x", task: "SECRET_TASK" },
		},
		error: { reason: "error" },
		startedAt,
		endedAt,
	});
	assert.equal(localRecord.outcome, "failed");
	const localJson = JSON.stringify(localRecord);
	assert.ok(!localJson.includes("SECRET_TASK"), "local task must not leak on the error branch");
	assert.ok(!localJson.includes("C:/Users/sam/proj"), "full folder path must not leak on the error branch");
	assert.ok(!localJson.includes("/Users/sam/"), "OS account path must not leak on the error branch");
});

// Issue #737: the record's reason comes through one door. An InfraRetry built without a token carries its whole message
// as its reason, and a forge host's message names an API path, a repository and a library's own words; the record is
// read by every console role, so no such text may reach it.
const DOOR_JOB = { id: "gh-door", attemptsMade: 0, name: "github", data: { kind: "github", repo: "o/r", target: { type: "issue", number: 3 } } };
const doorRecord = (source) => buildRecord({ job: DOOR_JOB, ...source, startedAt: "2026-10-26T00:00:00.000Z", endedAt: "2026-10-26T00:00:30.000Z" });
// Reasons no reader may be handed: free text, markup, a path, a control or bidi byte, case, a leading dash, a 65th
// character, and values that are not strings at all.
const HOSTILE_REASONS = [
	"infra failure, container exit 1",
	"unknown container exit 42",
	"GET /repos/acme/secret-repo/issues/3 failed: ECONNRESET",
	"<img src=x onerror=alert(1)>",
	"/var/lib/pi/auth.json",
	"worker-abort\nforged",
	"worker\u202eabort",
	"Worker-Abort",
	"-rf",
	"a".repeat(65),
	"",
	" worker-abort",
	42,
	true,
	{ toString: () => "worker-abort" },
	["worker-abort"],
];

test("the door: an error's reason that is no token records worker-error, so a failure is never reasonless or free text", () => {
	for (const reason of HOSTILE_REASONS) {
		const record = doorRecord({ error: { reason } });
		assert.equal(record.outcome, "failed");
		assert.equal(record.reason, WORKER_ERROR, JSON.stringify(String(reason)));
	}
	for (const error of [{}, { reason: null }, { reason: undefined }, new Error("ECONNREFUSED 127.0.0.1:6379")]) {
		assert.equal(doorRecord({ error }).reason, WORKER_ERROR, "an error with no reason of its own");
	}
	assert.deepEqual([doorRecord({}).outcome, doorRecord({}).reason], ["failed", WORKER_ERROR], "neither a result nor an error: a failure with no reason");
	// A token passes as it is, the new exit tokens and the error path's oldest fixture among them.
	for (const reason of ["error", "container-never-started", "recovery-host-lost", CONTAINER_INFRA_EXIT, CONTAINER_EXIT_UNKNOWN, WORKER_ERROR, "a".repeat(64)]) {
		assert.equal(doorRecord({ error: { reason } }).reason, reason, reason);
	}
	const json = JSON.stringify(doorRecord({ error: { reason: HOSTILE_REASONS[2] } }));
	assert.ok(!json.includes("acme") && !json.includes("ECONNRESET"), "the message reaches no field of the record");
});

test("the door: a result's reason that is no token records null; a token, and no reason, are as before", () => {
	for (const reason of HOSTILE_REASONS) {
		const record = doorRecord({ result: { outcome: "policy", reason } });
		assert.equal(record.outcome, "policy", "the outcome is the result's own");
		assert.equal(record.reason, null, JSON.stringify(String(reason)));
	}
	assert.equal(doorRecord({ result: { outcome: "completed" } }).reason, null, "a completed run names no reason");
	assert.equal(doorRecord({ result: { outcome: "completed", reason: null } }).reason, null);
	for (const [outcome, reason] of [["policy", "runner-policy"], ["completed", "awaiting-input"], ["failed", "recovery-enqueued"], ["policy", "recovery-cap"]]) {
		assert.equal(doorRecord({ result: { outcome, reason } }).reason, reason, reason);
	}
	// The result wins whenever there is one, exactly as `outcome` reads it: an error beside it is not consulted.
	assert.equal(doorRecord({ result: { outcome: "completed" }, error: { reason: "container-detached" } }).reason, null);
	assert.equal(doorRecord({ result: { outcome: "policy", reason: "worker-abort" }, error: { reason: "x y" } }).reason, "worker-abort");
});

test("recordReasonOf is the leaf's door, and every reason the record contract names passes it unchanged", () => {
	assert.equal(recordReasonOf(), WORKER_ERROR, "called with nothing, it is the error path with no reason");
	assert.equal(recordReasonOf({ result: { reason: "Not a token" } }), null);
	assert.equal(recordReasonOf({ error: { reason: "Not a token" } }), WORKER_ERROR);
	assert.equal(recordReasonOf({ result: null, error: { reason: CONTAINER_INFRA_EXIT } }), CONTAINER_INFRA_EXIT);
	// Two-way with INT-RUN-HISTORY-FILE-CONTRACT's enum: the door would turn a named reason the charset refused into
	// worker-error or null, and the three tokens the door itself relies on are named there.
	const tokens = recordReasonEnum();
	for (const token of tokens) assert.match(token, RECORD_REASON_RE, token);
	for (const token of [CONTAINER_INFRA_EXIT, CONTAINER_EXIT_UNKNOWN, WORKER_ERROR]) assert.ok(tokens.includes(token), `${token} is in the record's reason enum`);
	const src = readFileSync(new URL("../src/run-history.mjs", import.meta.url), "utf8");
	assert.match(src, /\n\t\treason: recordReasonOf\(\{ result, error \}\),\n/, "buildRecord's reason is the door's");
	assert.doesNotMatch(src, /reason: source\.reason/, "never the source's reason copied");
});

test("buildRecord: the chain fields default null on a non-chain record and chainEnqueued is never stored", () => {
	const job = { id: "gh-x", name: "github", data: { kind: "github", repo: "o/r", target: { type: "issue", number: 5 } } };
	const record = buildRecord({
		job,
		result: { outcome: "completed" },
		startedAt: "2026-07-22T00:00:00.000Z",
		endedAt: "2026-07-22T00:01:00.000Z",
	});
	assert.equal(record.parentJobId, null);
	assert.equal(record.chainDepth, null);
	assert.equal(record.chainRefused, null);
	assert.equal("chainEnqueued" in record, false, "chainEnqueued is derivable from children and is never stored on the record");
});

test("buildRecord: a chained child's parentJobId and chainDepth come from job.data", () => {
	const job = {
		id: "chain-abc",
		name: "local",
		data: { kind: "local", folder: "C:/Users/sam/proj", flow: "tidy", parentJobId: "local-parent", chainDepth: 2 },
	};
	const record = buildRecord({
		job,
		result: { outcome: "completed" },
		startedAt: "2026-07-22T00:00:00.000Z",
		endedAt: "2026-07-22T00:01:00.000Z",
	});
	assert.equal(record.parentJobId, "local-parent");
	assert.equal(record.chainDepth, 2);
});

test("buildRecord: chainRefused lands from a completed parent's result", () => {
	const job = { id: "local-parent", name: "local", data: { kind: "local", folder: "C:/Users/sam/proj" } };
	const record = buildRecord({
		job,
		result: { outcome: "completed", chainRefused: 1 },
		startedAt: "2026-07-22T00:00:00.000Z",
		endedAt: "2026-07-22T00:01:00.000Z",
	});
	assert.equal(record.chainRefused, 1);
	// parentJobId/chainDepth are absent from a top-level parent's own data -> null.
	assert.equal(record.parentJobId, null);
	assert.equal(record.chainDepth, null);
});

test("makeLogSink enabled appends chunks in order and returns turns from the exit line", async () => {
	const stream = makeFakeStream({ emitOn: "finish" });
	const fs = makeFakeFs({ stream });
	const openJobLog = makeLogSink({ logsDir: "/logs", enabled: true, fs });
	const jobLog = openJobLog("gh-1");

	const c1 = Buffer.from('{"event":"start"}\n');
	const c2 = Buffer.from('{"event":"exit","turns":5}\n');
	jobLog.write(c1);
	jobLog.write(c2);
	const { turns } = await jobLog.close();

	assert.equal(turns, 5);
	assert.equal(stream.chunks.length, 2);
	assert.equal(stream.chunks[0].toString(), c1.toString());
	assert.equal(stream.chunks[1].toString(), c2.toString());
	assert.equal(fs.calls.createWriteStream, 1); // opened lazily, once per job
	assert.equal(fs.calls.paths[0], join("/logs", "gh-1.log"));
});

test("makeLogSink disabled never opens a stream but still returns turns", async () => {
	const fs = makeFakeFs({ stream: makeFakeStream() });
	const openJobLog = makeLogSink({ logsDir: "/logs", enabled: false, fs });
	const jobLog = openJobLog("gh-2");

	jobLog.write(Buffer.from('{"event":"exit","turns":8}\n'));
	const { turns } = await jobLog.close();

	assert.equal(turns, 8);
	assert.equal(fs.calls.createWriteStream, 0); // the raw .log is opt-in; nothing opened
});

test("makeLogSink close returns the parsed usage beside turns/tokens/session", async () => {
	// Captured from the same bounded tail, before the flush, for the same reason the other three are:
	// telemetry must survive a flush that errors or times out.
	const fs = makeFakeFs({ stream: makeFakeStream() });
	const openJobLog = makeLogSink({ logsDir: "/logs", enabled: false, fs });
	const jobLog = openJobLog("gh-usage");

	jobLog.write(Buffer.from('{"event":"exit","turns":3,"tokens":{"total":9},"usage":{"v":1,"models":[{"provider":"Anthropic","model":"m","total":9}]}}\n'));
	const { turns, tokens, usage } = await jobLog.close();

	assert.equal(turns, 3);
	assert.deepEqual(tokens, { total: 9 });
	assert.equal(usage.models[0].provider, "anthropic", "the sink hands back the REBUILT block, ids already lowercased");
});

test("makeLogSink close returns usage null for a tail without a ledger", async () => {
	const fs = makeFakeFs({ stream: makeFakeStream() });
	const openJobLog = makeLogSink({ logsDir: "/logs", enabled: false, fs });
	const jobLog = openJobLog("gh-no-usage");

	jobLog.write(Buffer.from('{"event":"exit","turns":8,"tokens":{"total":5}}\n'));
	const { usage } = await jobLog.close();

	assert.equal(usage, null, "a pre-ledger exit line yields null, and null is normal, not an error");
});

test("makeLogSink swallows a stream that throws on write and emits error, still returning turns", async () => {
	const stream = makeFakeStream({ emitOn: "finish", writeThrows: true, emitError: true });
	const logs = [];
	const fs = makeFakeFs({ stream });
	const openJobLog = makeLogSink({ logsDir: "/logs", enabled: true, fs, log: (event, fields) => logs.push({ event, fields }) });
	const jobLog = openJobLog("gh-3");

	assert.doesNotThrow(() => jobLog.write(Buffer.from('{"event":"exit","turns":4}\n')));
	const res = await jobLog.close();

	assert.equal(res.turns, 4);
	assert.ok(logs.some((l) => l.event === "log_sink_error"), "a swallowed error is reported, not thrown");
});

test("makeLogSink close resolves within the timeout when finish never fires", async () => {
	const stream = makeFakeStream({ emitOn: "none" });
	const fs = makeFakeFs({ stream });
	const openJobLog = makeLogSink({ logsDir: "/logs", enabled: true, fs });
	const jobLog = openJobLog("gh-4");

	jobLog.write(Buffer.from('{"event":"exit","turns":2}\n'));
	const start = Date.now();
	const { turns } = await jobLog.close({ timeoutMs: 50 });
	const elapsed = Date.now() - start;

	assert.equal(turns, 2);
	assert.ok(elapsed < 2000, `close must not hang, resolved in ${elapsed}ms`);
});

test("makeLogSink bounds the tail: an exit line older than the cap is evicted", async () => {
	const fs = makeFakeFs({ stream: makeFakeStream() });
	const openJobLog = makeLogSink({ logsDir: "/logs", enabled: false, fs });
	const jobLog = openJobLog("gh-5");

	jobLog.write(Buffer.from('{"event":"exit","turns":9}\n')); // early -- must fall out of the tail window
	const noise = `${"x".repeat(1000)}\n`;
	for (let i = 0; i < 20; i++) jobLog.write(Buffer.from(noise)); // ~20KB > 8KB cap
	const { turns } = await jobLog.close();

	assert.equal(turns, null); // the old exit line was dropped -> buffer is bounded
});

test("makeLogSink bounded tail retains the most recent exit line", async () => {
	const fs = makeFakeFs({ stream: makeFakeStream() });
	const openJobLog = makeLogSink({ logsDir: "/logs", enabled: false, fs });
	const jobLog = openJobLog("gh-6");

	const noise = `${"x".repeat(1000)}\n`;
	for (let i = 0; i < 20; i++) jobLog.write(Buffer.from(noise));
	jobLog.write(Buffer.from('{"event":"exit","turns":11}\n')); // last -- stays in the window
	const { turns } = await jobLog.close();

	assert.equal(turns, 11);
});

test("makeLogSink never throws from the factory when mkdirSync fails", () => {
	const logs = [];
	const fs = makeFakeFs({ stream: makeFakeStream(), mkdirThrows: true });
	assert.doesNotThrow(() => makeLogSink({ logsDir: "/logs", enabled: true, fs, log: (event, fields) => logs.push({ event, fields }) }));
	assert.ok(logs.some((l) => l.event === "logs_dir_error"), "a logs-dir failure is reported, not thrown");
});

/** A fixed `random` for the writer, so a test knows the temporary name: `a1b2c3d4e5f6`. */
const fixedRandom = () => Buffer.from("a1b2c3d4e5f6", "hex");

/** The in-place fallback's open flags: `"w"` plus `O_NOFOLLOW` where the platform has one. */
const IN_PLACE = fsConstants.O_WRONLY | fsConstants.O_CREAT | fsConstants.O_TRUNC | (fsConstants.O_NOFOLLOW ?? 0);

test("makeRecordWriter's temporary name, made with its own random, is the shape the reaper sweeps, and a shorter random's is not", () => {
	const fs = makeFakeFs({ stream: makeFakeStream() });
	makeRecordWriter({ logsDir: "/logs", fs })({ jobId: "repeat:t:100", outcome: "completed" });
	const name = basename(fs.writes[0].path);
	assert.match(name, RECORD_TMP_RE, "a leftover of this writer's is one the reaper knows");
	assert.equal(name.replace(/\.[0-9a-f]+\.tmp$/, ""), `repeat_t_100.json.${process.pid}`);
	// The pattern takes exactly six random bytes: a writer that took fewer would leave crash leftovers nothing sweeps.
	assert.doesNotMatch(`repeat_t_100.json.${process.pid}.${randomBytes(5).toString("hex")}.tmp`, RECORD_TMP_RE);
});

test("makeRecordWriter writes a temporary file of its own beside the record, exclusively, then renames it over <id>.json (#761)", () => {
	const fs = makeFakeFs({ stream: makeFakeStream() });
	const writeRecord = makeRecordWriter({ logsDir: "/logs", fs, random: fixedRandom });
	const record = { jobId: "gh-x", target: "o/r#5", outcome: "completed" };

	writeRecord(record);

	const tmp = join("/logs", `gh-x.json.${process.pid}.a1b2c3d4e5f6.tmp`);
	assert.deepEqual(fs.writes.map((w) => [w.path, w.flag]), [[tmp, "wx"]], "one write, to the temporary name, created exclusively");
	assert.deepEqual(JSON.parse(fs.writes[0].data), record);
	assert.equal(fs.writes[0].data, `${JSON.stringify(record)}\n`, "the bytes the in-place write always wrote");
	assert.deepEqual(fs.renames, [{ from: tmp, to: join("/logs", "gh-x.json") }], "then renamed over the record");
	assert.ok(!fs.writes.some((w) => w.path === join("/logs", "gh-x.json")), "the record's own path is never written directly");
	assert.match(basename(tmp), RECORD_TMP_RE);
	assert.ok(!tmp.endsWith(".json"), "no reader of *.json can take the temporary file for a record");
	assert.equal(fs.unlinked.length, 0);
});

test("makeRecordWriter sanitizes the job id at the filename boundary only", () => {
	const fs = makeFakeFs({ stream: makeFakeStream() });
	const writeRecord = makeRecordWriter({ logsDir: "/logs", fs, random: fixedRandom });

	writeRecord({ jobId: "repeat:a:1", target: "o/r#5", outcome: "completed" });

	assert.equal(basename(fs.renames[0].to), "repeat_a_1.json");
	assert.equal(basename(fs.writes[0].path), `repeat_a_1.json.${process.pid}.a1b2c3d4e5f6.tmp`);
	// The record body keeps the raw id; only the filename is sanitized.
	assert.equal(JSON.parse(fs.writes[0].data).jobId, "repeat:a:1");
});

test("makeRecordWriter retries a rename refused with EPERM once (a Windows scanner holding the record), and the record lands", () => {
	const logs = [];
	const fs = makeFakeFs({ stream: makeFakeStream(), renameErrors: ["EPERM"] });
	const writeRecord = makeRecordWriter({ logsDir: "/logs", fs, random: fixedRandom, log: (event, fields) => logs.push({ event, fields }) });

	writeRecord({ jobId: "gh-x", outcome: "completed" });

	assert.deepEqual(fs.renames, [{ from: join("/logs", `gh-x.json.${process.pid}.a1b2c3d4e5f6.tmp`), to: join("/logs", "gh-x.json") }]);
	assert.equal(fs.writes.length, 1, "no in-place write: the retry landed");
	assert.deepEqual(logs, []);
});

test("makeRecordWriter falls back to the in-place write when the rename still fails, removes its temporary file and says so", () => {
	for (const renameErrors of [["EPERM", "EPERM"], ["EACCES"]]) {
		const logs = [];
		const fs = makeFakeFs({ stream: makeFakeStream(), renameErrors: [...renameErrors] });
		const writeRecord = makeRecordWriter({ logsDir: "/logs", fs, random: fixedRandom, log: (event, fields) => logs.push({ event, fields }) });
		const record = { jobId: "gh-x", target: "o/r#5", outcome: "completed" };

		assert.doesNotThrow(() => writeRecord(record));

		const tmp = join("/logs", `gh-x.json.${process.pid}.a1b2c3d4e5f6.tmp`);
		assert.deepEqual(fs.writes.map((w) => [w.path, w.flag]), [[tmp, "wx"], [join("/logs", "gh-x.json"), IN_PLACE]], `${renameErrors}: the record is written in place, never lost to the safer path, and never through a link`);
		assert.equal(fs.writes[1].data, `${JSON.stringify(record)}\n`);
		assert.deepEqual(fs.unlinked, [tmp], "the temporary file is removed");
		// Only EPERM is retried: the fake refuses EACCES once, so a retry of it would have landed and written nothing in place.
		assert.equal(fs.renames.length, 0);
		assert.deepEqual(logs, [{ event: "run_record_in_place", fields: { jobId: "gh-x", reason: renameErrors.at(-1) } }], "a fallback names the job and an error code only, and is no failure");
	}
});

test("makeRecordWriter falls back in place when the temporary file cannot be written, and leaves a name that was not its own alone", () => {
	for (const [code, removed] of [["EEXIST", false], ["ENOSPC", true]]) {
		const logs = [];
		const fs = makeFakeFs({ stream: makeFakeStream(), writeErrors: [code] });
		const writeRecord = makeRecordWriter({ logsDir: "/logs", fs, random: fixedRandom, log: (event, fields) => logs.push({ event, fields }) });

		writeRecord({ jobId: "gh-x", outcome: "completed" });

		assert.deepEqual(fs.writes.map((w) => w.path), [join("/logs", "gh-x.json")], `${code}: written in place`);
		assert.equal(fs.renames.length, 0);
		// EEXIST: the exclusive create failed, so the file at that name is someone else's and is not removed. Any other
		// failure came after this write made the file, which is its own to remove.
		assert.deepEqual(fs.unlinked, removed ? [join("/logs", `gh-x.json.${process.pid}.a1b2c3d4e5f6.tmp`)] : [], code);
		assert.deepEqual(logs, [{ event: "run_record_in_place", fields: { jobId: "gh-x", reason: code } }]);
	}
});

test("makeRecordWriter's in-place fallback never writes through a link planted at the record's name, and says so by its code", { skip: process.platform === "win32" }, () => {
	const dir = tempDir("run-record-link-");
	const logsDir = join(dir, "logs");
	nodeFs.mkdirSync(logsDir);
	const outside = join(dir, "outside.txt");
	writeFileSync(outside, "not a record\n");
	symlinkSync(outside, join(logsDir, "job-2.json"));
	const logs = [];
	// The real disk, with only the rename refused (a folder on another device, say), so the write falls back in place.
	const fs = { ...nodeFs, renameSync() { throw Object.assign(new Error("EXDEV: cross-device link"), { code: "EXDEV" }); } };
	const writeRecord = makeRecordWriter({ logsDir, fs, log: (event, fields) => logs.push({ event, fields }) });

	assert.doesNotThrow(() => writeRecord({ jobId: "job-2", outcome: "completed" }));

	assert.equal(readFileSync(outside, "utf8"), "not a record\n", "the file outside the folder is untouched");
	assert.ok(lstatSync(join(logsDir, "job-2.json")).isSymbolicLink(), "the link is left as it was");
	assert.deepEqual(readdirSync(logsDir), ["job-2.json"], "the temporary file is removed");
	assert.deepEqual(logs, [{ event: "run_record_in_place", fields: { jobId: "job-2", reason: "ELOOP" } }], "a code, never a path or the record");
	// Without the link the same fallback writes the record in place.
	nodeFs.unlinkSync(join(logsDir, "job-2.json"));
	writeRecord({ jobId: "job-2", outcome: "completed" });
	assert.deepEqual(JSON.parse(readFileSync(join(logsDir, "job-2.json"), "utf8")), { jobId: "job-2", outcome: "completed" });
	assert.deepEqual(logs.at(-1), { event: "run_record_in_place", fields: { jobId: "job-2", reason: "EXDEV" } });
});

test("makeRecordWriter on disk leaves the record and nothing else, and a re-run replaces it", () => {
	const logsDir = tempDir("run-record-writer-");
	const logs = [];
	const writeRecord = makeRecordWriter({ logsDir, log: (event, fields) => logs.push({ event, fields }) });

	writeRecord({ jobId: "repeat:t:100", outcome: "failed", attempt: 1 });
	writeRecord({ jobId: "repeat:t:100", outcome: "completed", attempt: 2 });

	assert.deepEqual(readdirSync(logsDir), ["repeat_t_100.json"], "no temporary file is left behind");
	assert.deepEqual(JSON.parse(readFileSync(join(logsDir, "repeat_t_100.json"), "utf8")), { jobId: "repeat:t:100", outcome: "completed", attempt: 2 }, "the last write wins");
	assert.deepEqual(logs, []);
});

test("makeRecordWriter's temporary name fits a filename for the longest job id a reader takes, and a longer one still lands in place", () => {
	// The longest cron run id (`repeat:<CRON_ID_MAX>:<16 digits>`) is the 200 characters every job id reader takes, and
	// the largest pid any platform hands out is ten digits. That temporary name must fit the common 255-byte limit.
	const longest = `repeat:${"a".repeat(CRON_ID_MAX)}:${"9".repeat(16)}`;
	assert.equal(longest.length, 200);
	const name = `${sanitizeJobId(longest)}.json.${"9".repeat(10)}.${"f".repeat(12)}.tmp`;
	assert.ok(Buffer.byteLength(name) <= 255, `${Buffer.byteLength(name)} bytes`);
	assert.match(name, RECORD_TMP_RE);

	// An id whose record name fits but whose temporary name does not (no reader takes one, but nothing refuses it at the
	// writer): the filesystem refuses the temporary file, and the record is written in place exactly as before.
	const logsDir = tempDir("run-record-long-");
	const logs = [];
	const jobId = `gh-${"x".repeat(240)}`;
	makeRecordWriter({ logsDir, log: (event, fields) => logs.push({ event, fields }) })({ jobId, outcome: "completed" });
	assert.deepEqual(readdirSync(logsDir), [`${jobId}.json`]);
	assert.equal(JSON.parse(readFileSync(join(logsDir, `${jobId}.json`), "utf8")).outcome, "completed");
	assert.deepEqual(logs, [{ event: "run_record_in_place", fields: { jobId, reason: "ENAMETOOLONG" } }]);
});

test("makeRecordWriter swallows an fs failure and logs jobId + reason with no record content", () => {
	const logs = [];
	const fs = makeFakeFs({ stream: makeFakeStream(), writeThrows: true });
	const writeRecord = makeRecordWriter({ logsDir: "/logs", fs, log: (event, fields) => logs.push({ event, fields }) });

	assert.doesNotThrow(() => writeRecord({ jobId: "gh-x", target: "o/r#5", outcome: "completed" }));

	const failed = logs.find((l) => l.event === "run_record_failed");
	assert.ok(failed, "an fs failure is reported, not thrown");
	assert.equal(failed.fields.jobId, "gh-x");
	assert.equal(typeof failed.fields.reason, "string");
	const loggedKeys = Object.keys(failed.fields).sort();
	assert.deepEqual(loggedKeys, ["jobId", "reason"]);
	const loggedJson = JSON.stringify(failed.fields);
	assert.ok(!loggedJson.includes("o/r#5"), "target must not leak into the failure log");
	assert.ok(!loggedJson.includes("completed"), "outcome must not leak into the failure log");
});

test("makeRecordWriter swallows a JSON.stringify failure and never touches the fs", () => {
	const logs = [];
	const fs = makeFakeFs({ stream: makeFakeStream() });
	const writeRecord = makeRecordWriter({ logsDir: "/logs", fs, log: (event, fields) => logs.push({ event, fields }) });
	const circular = { jobId: "gh-circ", target: "o/r#5" };
	circular.self = circular; // JSON.stringify throws on a circular reference

	assert.doesNotThrow(() => writeRecord(circular));

	assert.ok(logs.some((l) => l.event === "run_record_failed"), "a serialize failure is reported, not thrown");
	assert.equal(fs.writes.length, 0, "no partial write reaches the fs when serialization fails");
});

test("makeRecordWriter overwrites on a re-run: two same-id writes rename over one path, never an append", () => {
	const fs = makeFakeFs({ stream: makeFakeStream() });
	const writeRecord = makeRecordWriter({ logsDir: "/logs", fs });

	writeRecord({ jobId: "gh-x", target: "o/r#5", outcome: "failed", attempt: 0 });
	writeRecord({ jobId: "gh-x", target: "o/r#5", outcome: "completed", attempt: 1 });

	assert.equal(fs.renames.length, 2);
	assert.equal(fs.renames[0].to, fs.renames[1].to); // same job id -> same sidecar, last write wins
	assert.equal(fs.renames[1].to, join("/logs", "gh-x.json"));
	assert.notEqual(fs.renames[0].from, fs.renames[1].from, "each write has a temporary name of its own");
	assert.equal(fs.calls.createWriteStream, 0); // a whole-file write, never an append stream
	assert.equal(JSON.parse(fs.writes[1].data).outcome, "completed");
});

// ---- makeFindPreviousRun: reads a scheduler's prior run back from the per-job sidecars ----

/**
 * A fake fs exposing only what findPreviousRun touches: `names` is the directory listing, `files` maps
 * a sidecar filename to its raw content. `readdirThrows` models a missing logs dir (first boot);
 * `readThrows` models an unreadable sidecar.
 */
function makeHistoryFs({ names = [], files = {}, readdirThrows = false, readThrows = false } = {}) {
	return {
		readdirSync() {
			if (readdirThrows) throw new Error("ENOENT: no such file or directory");
			return names;
		},
		readFileSync(path) {
			if (readThrows) throw new Error("EACCES: permission denied");
			const name = basename(path);
			if (!(name in files)) throw new Error(`ENOENT: ${name}`);
			return files[name];
		},
	};
}

test("makeFindPreviousRun picks the max-millis run strictly below beforeMillis and returns its endedAt", () => {
	const fs = makeHistoryFs({
		names: ["repeat_t_100.json", "repeat_t_300.json", "repeat_t_500.json", "repeat_t_700.json"],
		files: {
			"repeat_t_300.json": '{"endedAt":"WRONG-not-the-max"}',
			"repeat_t_500.json": '{"startedAt":"2026-07-26T03:00:00.000Z","endedAt":"2026-07-26T03:05:00.000Z"}',
		},
	});
	const findPreviousRun = makeFindPreviousRun({ logsDir: "/logs", fs });
	// 700 is >= beforeMillis (excluded: it is this very fire), 500 is the max below.
	assert.equal(findPreviousRun({ schedulerId: "t", beforeMillis: 700 }), "2026-07-26T03:05:00.000Z");
});

test("makeFindPreviousRun ignores other schedulers, including the underscore collision (a vs a_1)", () => {
	const fs = makeHistoryFs({
		names: ["repeat_a_100.json", "repeat_a_1_100.json", "repeat_b_150.json", "a_100.json", "repeat_a_100.log"],
		files: {
			"repeat_a_100.json": '{"endedAt":"2026-07-26T01:00:00.000Z"}',
			"repeat_a_1_100.json": '{"endedAt":"WRONG-scheduler-a_1"}',
			"repeat_b_150.json": '{"endedAt":"WRONG-scheduler-b"}',
		},
	});
	const findPreviousRun = makeFindPreviousRun({ logsDir: "/logs", fs });
	// Scheduler "a": only repeat_a_<digits>.json qualifies -- repeat_a_1_100.json has a non-digit tail
	// after the "repeat_a_" prefix, so scheduler "a_1"'s files can never shadow scheduler "a"'s.
	assert.equal(findPreviousRun({ schedulerId: "a", beforeMillis: 999 }), "2026-07-26T01:00:00.000Z");
	// And the converse: scheduler "a_1" resolves its own file, not "a"'s.
	assert.equal(findPreviousRun({ schedulerId: "a_1", beforeMillis: 999 }), "WRONG-scheduler-a_1");
});

test("makeFindPreviousRun falls back to startedAt when the prior record has no endedAt (crashed run)", () => {
	const fs = makeHistoryFs({
		names: ["repeat_t_100.json"],
		files: { "repeat_t_100.json": '{"startedAt":"2026-07-26T02:00:00.000Z"}' },
	});
	const findPreviousRun = makeFindPreviousRun({ logsDir: "/logs", fs });
	assert.equal(findPreviousRun({ schedulerId: "t", beforeMillis: 999 }), "2026-07-26T02:00:00.000Z");
});

test("makeFindPreviousRun returns null when the logs dir is missing (readdir throws)", () => {
	const findPreviousRun = makeFindPreviousRun({ logsDir: "/logs", fs: makeHistoryFs({ readdirThrows: true }) });
	assert.equal(findPreviousRun({ schedulerId: "t", beforeMillis: 999 }), null);
});

test("makeFindPreviousRun returns null when the scheduler has no prior run at all", () => {
	const fs = makeHistoryFs({ names: ["local-abc.json", "repeat_other_100.json"] });
	const findPreviousRun = makeFindPreviousRun({ logsDir: "/logs", fs });
	assert.equal(findPreviousRun({ schedulerId: "t", beforeMillis: 999 }), null);
});

test("makeFindPreviousRun returns null when every candidate is at or above beforeMillis", () => {
	const fs = makeHistoryFs({
		names: ["repeat_t_500.json", "repeat_t_700.json"],
		files: { "repeat_t_500.json": '{"endedAt":"WRONG"}', "repeat_t_700.json": '{"endedAt":"WRONG"}' },
	});
	const findPreviousRun = makeFindPreviousRun({ logsDir: "/logs", fs });
	assert.equal(findPreviousRun({ schedulerId: "t", beforeMillis: 500 }), null, "strictly below: 500 itself is excluded");
});

test("makeFindPreviousRun returns null on an unreadable or malformed sidecar", () => {
	const unreadable = makeFindPreviousRun({
		logsDir: "/logs",
		fs: makeHistoryFs({ names: ["repeat_t_100.json"], readThrows: true }),
	});
	assert.equal(unreadable({ schedulerId: "t", beforeMillis: 999 }), null);

	const malformed = makeFindPreviousRun({
		logsDir: "/logs",
		fs: makeHistoryFs({ names: ["repeat_t_100.json"], files: { "repeat_t_100.json": "{ not json" } }),
	});
	assert.equal(malformed({ schedulerId: "t", beforeMillis: 999 }), null);
});

test("makeFindPreviousRun NEVER throws: a throwing fs and hostile arguments all yield null", () => {
	const throwing = makeFindPreviousRun({
		logsDir: "/logs",
		fs: {
			readdirSync() {
				throw new Error("boom");
			},
			readFileSync() {
				throw new Error("boom");
			},
		},
	});
	const inputs = [
		{ schedulerId: "t", beforeMillis: 999 },
		{ schedulerId: undefined, beforeMillis: 999 },
		{ schedulerId: "t", beforeMillis: null },
		{ schedulerId: "t", beforeMillis: NaN },
		{},
	];
	for (const input of inputs) {
		assert.doesNotThrow(() => throwing(input), `input=${JSON.stringify(input)}`);
		assert.equal(throwing(input), null);
	}
	// Nullish beforeMillis is refused even over a healthy fs -- no lookup without a fire instant.
	const healthy = makeFindPreviousRun({
		logsDir: "/logs",
		fs: makeHistoryFs({ names: ["repeat_t_100.json"], files: { "repeat_t_100.json": '{"endedAt":"X"}' } }),
	});
	assert.equal(healthy({ schedulerId: "t", beforeMillis: null }), null);
});

// A fixed clock so the reaper's cutoff is deterministic: day 1000, in ms.
const NOW = 1000 * 86400000;

test("makeLogReaper unlinks files older than the window and keeps newer ones, logging one reaped_log per unlink", async () => {
	const logs = [];
	const fs = makeFakeFs({
		stream: makeFakeStream(),
		readdirNames: ["old.log", "old.json", "new.log", "new.json"],
		stats: {
			"old.log": { isFile: true, mtimeMs: 990 * 86400000 }, // < cutoff (993d) -> reaped
			"old.json": { isFile: true, mtimeMs: 990 * 86400000 },
			"new.log": { isFile: true, mtimeMs: 999 * 86400000 }, // > cutoff -> kept
			"new.json": { isFile: true, mtimeMs: 999 * 86400000 },
		},
	});
	const reapLogs = makeLogReaper({
		logsDir: "/logs",
		retentionDays: 7,
		fs,
		now: () => NOW,
		log: (event, fields) => logs.push({ event, fields }),
	});

	await assert.doesNotReject(reapLogs);

	assert.deepEqual(fs.unlinked.sort(), [join("/logs", "old.json"), join("/logs", "old.log")]);
	const reaped = logs.filter((l) => l.event === "reaped_log").map((l) => l.fields.file).sort();
	assert.deepEqual(reaped, ["old.json", "old.log"]);
});

test("makeLogReaper with retentionDays 0 keeps every record and log forever, and still sweeps a crash's record temporary file", async () => {
	const tmp = `gh-x.json.4242.${"0".repeat(12)}.tmp`;
	const fs = makeFakeFs({
		stream: makeFakeStream(),
		readdirNames: ["old.log", "old.json", tmp],
		stats: { "old.log": { isFile: true, mtimeMs: 0 }, "old.json": { isFile: true, mtimeMs: 0 }, [tmp]: { isFile: true, mtimeMs: 0 } },
	});
	const reapLogs = makeLogReaper({ logsDir: "/logs", retentionDays: 0, fs, now: () => NOW });

	await reapLogs();

	// Keep-forever is a promise about records and logs: neither is even statted. A temporary file is neither.
	assert.deepEqual(fs.calls.stat.map((p) => basename(p)), [tmp]);
	assert.deepEqual(fs.unlinked, [join("/logs", tmp)]);
});

test("makeLogReaper sweeps a record temporary file by its own hour, keeps a young one and never touches another .tmp (#761)", async () => {
	const logs = [];
	const old = `gh-old.json.4242.${"a".repeat(12)}.tmp`;
	const young = `gh-young.json.4242.${"b".repeat(12)}.tmp`;
	const names = [old, young, "other.tmp", "gh-x.json.tmp", `gh-x.json.4242.${"c".repeat(11)}.tmp`, "settings.json.4242.abc.tmp"];
	const stats = Object.fromEntries(names.map((n) => [n, { isFile: true, mtimeMs: NOW - RECORD_TMP_MAX_AGE_MS - 1 }]));
	stats[young] = { isFile: true, mtimeMs: NOW - RECORD_TMP_MAX_AGE_MS + 1000 };
	const fs = makeFakeFs({ stream: makeFakeStream(), readdirNames: names, stats });
	const reapLogs = makeLogReaper({ logsDir: "/logs", retentionDays: 30, fs, now: () => NOW, log: (event, fields) => logs.push({ event, fields }) });

	await reapLogs();

	assert.equal(RECORD_TMP_MAX_AGE_MS, 60 * 60 * 1000);
	// Its own age, not the 30-day window: a write lives for milliseconds, so an hour-old one is a crash's.
	assert.deepEqual(fs.unlinked, [join("/logs", old)]);
	assert.deepEqual(fs.calls.stat.map((p) => basename(p)).sort(), [old, young].sort(), "a name that is not the writer's is never even statted");
	assert.deepEqual(logs, [{ event: "reaped_log", fields: { file: old } }]);
});

test("makeLogReaper isolates a per-file failure: one statSync throw does not abort the sweep", async () => {
	const logs = [];
	const fs = makeFakeFs({
		stream: makeFakeStream(),
		readdirNames: ["bad.log", "good.log"],
		stats: {
			"good.log": { isFile: true, mtimeMs: 990 * 86400000 },
		},
		statThrowsFor: ["bad.log"],
	});
	const reapLogs = makeLogReaper({
		logsDir: "/logs",
		retentionDays: 7,
		fs,
		now: () => NOW,
		log: (event, fields) => logs.push({ event, fields }),
	});

	await assert.doesNotReject(reapLogs);

	assert.deepEqual(fs.unlinked, [join("/logs", "good.log")]); // the sweep continued past the bad entry
	const skipped = logs.find((l) => l.event === "log_reaper_skipped");
	assert.equal(skipped.fields.file, "bad.log");
});

test("makeLogReaper does not throw and logs log_reaper_skipped when the logs dir is missing", async () => {
	const logs = [];
	const fs = makeFakeFs({ stream: makeFakeStream(), readdirThrows: true });
	const reapLogs = makeLogReaper({
		logsDir: "/logs",
		retentionDays: 7,
		fs,
		now: () => NOW,
		log: (event, fields) => logs.push({ event, fields }),
	});

	await assert.doesNotReject(reapLogs);

	assert.equal(fs.unlinked.length, 0);
	assert.ok(logs.some((l) => l.event === "log_reaper_skipped"), "a missing dir is reported, not thrown");
});

test("makeLogReaper considers only .log/.json: other extensions are never statted or unlinked", async () => {
	const fs = makeFakeFs({
		stream: makeFakeStream(),
		readdirNames: ["notes.txt", "worker.out", "keep.log"],
		stats: { "keep.log": { isFile: true, mtimeMs: 990 * 86400000 } },
	});
	const reapLogs = makeLogReaper({ logsDir: "/logs", retentionDays: 7, fs, now: () => NOW });

	await reapLogs();

	const statted = fs.calls.stat.map((p) => basename(p));
	assert.ok(!statted.includes("notes.txt"), "a non-matching extension is never statted");
	assert.ok(!statted.includes("worker.out"), "a non-matching extension is never statted");
	assert.deepEqual(fs.unlinked, [join("/logs", "keep.log")]); // only the .log was swept
});

test("makeLogReaper skips a directory entry: an aged name whose isFile() is false is not unlinked", async () => {
	const logs = [];
	const fs = makeFakeFs({
		stream: makeFakeStream(),
		readdirNames: ["dir.log"],
		stats: { "dir.log": { isFile: false, mtimeMs: 990 * 86400000 } }, // aged, but a directory
	});
	const reapLogs = makeLogReaper({
		logsDir: "/logs",
		retentionDays: 7,
		fs,
		now: () => NOW,
		log: (event, fields) => logs.push({ event, fields }),
	});

	await reapLogs();

	assert.equal(fs.calls.stat.length, 1); // it was statted...
	assert.equal(fs.unlinked.length, 0); // ...but the isFile() guard skipped the unlink
	assert.ok(!logs.some((l) => l.event === "reaped_log"), "a directory is never reaped");
});

test("buildRecord carries the replica index and set size from job.data, and nulls them when absent", () => {
	// Additive and nullable, exactly like the chain fields beside them (INT-RUN-HISTORY-FILE-CONTRACT).
	// Without these the runs list shows two rows that look like an accidental double-run rather than the
	// pair an operator asked for.
	const rec = buildRecord({
		job: { id: "gh-guid-r2", name: "github", data: { kind: "github", repo: "o/r", target: { type: "issue", number: 7 }, flow: "fix", replica: 2, replicas: 2 } },
		result: { outcome: "completed" },
		startedAt: "2026-08-01T00:00:00.000Z",
		endedAt: "2026-08-01T00:01:00.000Z",
	});
	assert.equal(rec.replica, 2);
	assert.equal(rec.replicas, 2);

	const plain = buildRecord({
		job: { id: "gh-guid", name: "github", data: { kind: "github", repo: "o/r", target: { type: "issue", number: 7 }, flow: "fix" } },
		result: { outcome: "completed" },
	});
	assert.equal(plain.replica, null, "an unreplicated run reads null, never 0 -- the record shape stays stable");
	assert.equal(plain.replicas, null);
});

test("the replica fields keep the record PII-free by construction -- integers only", () => {
	// The record's whole PII-free property rests on it holding no attacker-chosen string. A replica index is
	// a host-assigned integer, which is why it may be here at all; the BRANCH NAME it implies is not, and is
	// deliberately absent for the same reason `session` omits it.
	const rec = buildRecord({
		job: { id: "gh-guid-r1", name: "github", data: { kind: "github", repo: "o/r", target: { type: "issue", number: 7, title: "SECRET TITLE", body: "SECRET BODY" }, flow: "fix", replica: 1, replicas: 2 } },
		result: { outcome: "completed" },
	});
	const json = JSON.stringify(rec);
	assert.equal(json.includes("SECRET"), false);
	assert.equal(json.includes("pi/issue-"), false, "the record names no branch, replica or not");
	assert.equal(typeof rec.replica, "number");
	assert.equal(typeof rec.replicas, "number");
});

test("buildRecord persists triggerIndex and triggerType from trigger.matched, and index 0 is 0, never null", () => {
	// Additive and nullable on the replica fields' precedent (INT-RUN-HISTORY-FILE-CONTRACT, issue #54).
	// Index 0 is a LEGAL index -- the first triggers.json entry -- so the `?? null` default must not
	// swallow it; this is the assertion a `|| null` typo would turn red.
	const rec = buildRecord({
		job: {
			id: "gh-guid",
			name: "github",
			data: {
				kind: "github",
				repo: "o/r",
				target: { type: "issue", number: 7 },
				flow: "fix",
				trigger: { kind: "issues", matched: { index: 0, type: "label", label: "SECRET_LABEL" } },
			},
		},
		result: { outcome: "completed" },
	});
	assert.equal(rec.triggerIndex, 0, "index 0 persists as 0 -- the ?? default must not eat it");
	assert.equal(rec.triggerType, "label");
	assert.equal("matched" in rec, false, "the matched OBJECT is never stored -- only its two admissible fields");

	const json = JSON.stringify(rec);
	assert.equal(json.includes("SECRET_LABEL"), false, "the third matched key is collaborator-applied text and never persists");
});

test("triggerType persists each of the closed route set, and nothing else rides along", () => {
	// The set is minted by the receiver's filters (receiver/src/filter.mjs: label, comment, pull_request;
	// the review route reuses pull_request). A record consumer may switch on these three values exactly.
	for (const type of ["label", "comment", "pull_request"]) {
		const rec = buildRecord({
			job: {
				id: `gh-${type}`,
				name: "github",
				data: { kind: "github", repo: "o/r", target: { type: "issue", number: 1 }, flow: "fix", trigger: { matched: { index: 3, type, phrase: "SECRET_PHRASE" } } },
			},
			result: { outcome: "completed" },
		});
		assert.equal(rec.triggerType, type);
		assert.equal(rec.triggerIndex, 3);
		assert.equal(JSON.stringify(rec).includes("SECRET_PHRASE"), false);
	}
});

test("a cron-shaped trigger ({id, pattern}, no matched) records null attribution on purpose", () => {
	// Cron attribution is already exact via the repeat:<id>:<millis> jobId join (makeFindPreviousRun),
	// which also reaches records written before these fields existed. Persisting trigger.id here would
	// duplicate a fact the record's own jobId carries.
	const rec = buildRecord({
		job: {
			id: "repeat:nightly:1754870400000",
			name: "local",
			data: { kind: "local", folder: "/x/proj", flow: "tidy", trigger: { id: "nightly", pattern: "0 3 * * *" } },
		},
		result: { outcome: "completed" },
	});
	assert.equal(rec.triggerIndex, null);
	assert.equal(rec.triggerType, null);
	assert.equal(JSON.stringify(rec).includes("nightly"), true, "the id still reaches the record -- inside jobId, its canonical home");
});

test("a NON-github replica record carries replica/replicas AND the forge's own target notation (#187)", () => {
	// REQ-REPLICA-RUNS' acceptance clause "the run records carry replica/replicas" was proven on github
	// alone. It is not free elsewhere: `targetFor` composes the target through targetSeparator, so a gitlab
	// MR replica must read `grp/proj!7` where a github PR replica reads `o/r#7`. This file already carries
	// the scar that makes it worth asserting -- targetFor once enumerated github only and every GitLab run
	// silently wrote `target: null`.
	const rec = buildRecord({
		job: { id: "gl-wh1-r2", attemptsMade: 0, name: "gitlab", data: { kind: "gitlab", repo: "grp/proj", projectId: 42, flow: "fix", target: { type: "pull_request", number: 7 }, replica: 2, replicas: 2 } },
		result: { outcome: "completed" },
		startedAt: "2026-08-01T00:00:00.000Z",
		endedAt: "2026-08-01T00:01:00.000Z",
	});
	assert.equal(rec.replica, 2);
	assert.equal(rec.replicas, 2);
	assert.equal(rec.target, "grp/proj!7", "an MR is ! -- # is the issue sequence, and they are separate");
	assert.equal(rec.kind, "gitlab");

	// The unreplicated twin on the same forge stays null, not 0, so the record shape is stable.
	const plain = buildRecord({
		job: { id: "gl-wh1", attemptsMade: 0, name: "gitlab", data: { kind: "gitlab", repo: "grp/proj", projectId: 42, flow: "fix", target: { type: "pull_request", number: 7 } } },
		result: { outcome: "completed" },
	});
	assert.equal(plain.replica, null);
	assert.equal(plain.replicas, null);
});

// --- issue #437: the runner's exit-2 reason, a label inside exit 2 and never a class ---

const exitLine = (fields) => `${JSON.stringify({ event: "exit", jobId: "gh-1", ...fields })}\n`;

test("parseExitReason returns a closed-set reason only off a LAST exit line that itself says code 2", () => {
	assert.equal(parseExitReason(exitLine({ code: 2, reason: "provider-auth-refused", message: "401 x" })), "provider-auth-refused");
	// Issue #625: the one completed reason the worker acts on, and only on a line that says code 0.
	assert.equal(parseExitReason(exitLine({ code: 0, reason: "awaiting-input" })), "awaiting-input");
	assert.equal(parseExitReason(exitLine({ code: 2, reason: "awaiting-input" })), null, "never as a policy label");
	assert.equal(parseExitReason(exitLine({ code: 1, reason: "awaiting-input" })), null);
	assert.equal(parseExitReason(exitLine({ code: 0, reason: "stop" })), null, "every other exit-0 reason is still dropped");
	assert.equal(parseExitReason(exitLine({ code: 0, reason: "tool-terminated" })), null);
	// Noise after the exit line, and a docker prefix glued onto it, change nothing.
	assert.equal(parseExitReason(`noise\n${exitLine({ code: 2, reason: "provider-auth-refused" })}trailing docker noise\n`), "provider-auth-refused");
	assert.equal(parseExitReason(`2026-09-26T00:00:00Z ${exitLine({ code: 2, reason: "provider-auth-refused" })}`), "provider-auth-refused");
	// Any other code on the line: the runner said something other than a policy refusal in its own words.
	for (const code of [1, 0, "2", 2.5, null, undefined]) {
		assert.equal(parseExitReason(exitLine({ code, reason: "provider-auth-refused" })), null, `code ${JSON.stringify(code)}`);
	}
	// A reason outside the closed set is unrepresentable here, including the runner's other exit-2 words.
	for (const reason of ["turn_budget", "token_budget", "config", "aborted", "runner-policy", "Provider-Auth-Refused", "provider-auth-refused ", "", null, 2, { x: 1 }]) {
		assert.equal(parseExitReason(exitLine({ code: 2, reason })), null, `reason ${JSON.stringify(reason)}`);
	}
	// The runner's MCP refusals are named too, on the same terms.
	for (const reason of MCP_RUNNER_REASONS) {
		assert.equal(parseExitReason(exitLine({ code: 2, reason, message: 'MCP server "docs" cannot be used: HTTP 401' })), reason);
		assert.equal(parseExitReason(exitLine({ code: 1, reason })), null, `${reason} on a line that says 1`);
	}
	assert.equal(parseExitReason(exitLine({ code: 2, reason: "mcp-unreachable" })), null, "the retried MCP reason is not one the worker keeps");
	// Only the LAST exit event counts: an earlier refusal line is not what the runner exited on.
	assert.equal(parseExitReason(exitLine({ code: 2, reason: "provider-auth-refused" }) + exitLine({ code: 2, reason: "turn_budget" })), null);
	assert.equal(parseExitReason(exitLine({ code: 2, reason: "turn_budget" }) + exitLine({ code: 2, reason: "provider-auth-refused" })), "provider-auth-refused");
});

test("parseExitReason never throws and reads absence as null", () => {
	for (const text of [undefined, null, 42, {}, "", "\n\n", "{not json", '{"event":"exit"', '{"event":"start","code":2,"reason":"provider-auth-refused"}']) {
		assert.doesNotThrow(() => parseExitReason(text));
		assert.equal(parseExitReason(text), null, JSON.stringify(text));
	}
});

test("makeLogSink close reports exitReason even with raw logs disabled -- the label must not depend on the PII switch", async () => {
	for (const enabled of [false, true]) {
		const fs = makeFakeFs({ stream: makeFakeStream({ emitOn: "finish" }) });
		const jobLog = makeLogSink({ logsDir: "/logs", enabled, fs })("gh-auth");
		jobLog.write(Buffer.from(exitLine({ code: 2, reason: "provider-auth-refused", message: "401 invalid x-api-key" })));
		const closed = await jobLog.close();
		assert.equal(closed.exitReason, "provider-auth-refused", `enabled=${enabled}`);
		assert.equal(fs.calls.createWriteStream, enabled ? 1 : 0);
	}
	const fs = makeFakeFs({ stream: makeFakeStream() });
	const quiet = makeLogSink({ logsDir: "/logs", enabled: false, fs })("gh-none");
	quiet.write(Buffer.from(exitLine({ code: 2, reason: "turn_budget" })));
	assert.equal((await quiet.close()).exitReason, null);
});

test("every RUNNER_POLICY_REASONS member is a literal the runner itself writes (the worker cannot import the runner)", () => {
	// The two packages ship separately: the runner lives in the job image, the worker on the host. A
	// member renamed on one side only would leave the worker waiting for a word the runner never says,
	// and every refusal would read as runner-policy again with nothing failing. So read the source.
	const runnerSrc = readFileSync(new URL("../../image/runner/src/outcome.mjs", import.meta.url), "utf8");
	assert.ok(RUNNER_POLICY_REASONS.size > 0);
	// The MCP refusals are thrown where the job's servers are read and started, as a tagged configError whose second
	// argument is the reason, the shape `configError(message, reason)` in outcome.mjs gives the exit line.
	const mcpSrc = ["../../image/runner/src/mcp.mjs", "../../image/runner/run-job.mjs"].map((p) => readFileSync(new URL(p, import.meta.url), "utf8")).join("\n");
	// The run.awaitInput refusals (issue #625) are thrown the same way, where the env is checked and the session built.
	const awaitSrc = ["../../image/runner/src/config.mjs", "../../image/runner/src/request-approval.mjs", "../../image/runner/run-job.mjs"].map((p) => readFileSync(new URL(p, import.meta.url), "utf8")).join("\n");
	// The run.steer refusals (issue #646) are thrown where the inbox is checked (image/runner/src/inbox.mjs).
	const steerSrc = readFileSync(new URL("../../image/runner/src/inbox.mjs", import.meta.url), "utf8");
	for (const reason of RUNNER_POLICY_REASONS) {
		if (reason === "secret-files-unusable") {
			const src = readFileSync(new URL("../../image/runner/src/secret-files.mjs", import.meta.url), "utf8");
			assert.match(src, /configError\(.*, "secret-files-unusable"\)/);
			continue;
		}
		if (reason.startsWith("model-roles-")) {
			const src = readFileSync(new URL(reason === "model-roles-invalid" ? "../../image/runner/src/model-roles.mjs" : "../../image/runner/run-job.mjs", import.meta.url), "utf8");
			assert.ok(src.includes(`"${reason}"`));
			continue;
		}
		if (STEER_RUNNER_REASONS.includes(reason)) {
			assert.ok(new RegExp(`configError\\(.*, "${reason}"\\)`).test(steerSrc), `image/runner no longer throws a configError tagged "${reason}"`);
			continue;
		}
		if (AWAIT_INPUT_RUNNER_REASONS.includes(reason) || PROGRESS_RUNNER_REASONS.includes(reason) || NOTES_RUNNER_REASONS.includes(reason) || EXCLUDE_RUNNER_REASONS.includes(reason) || reason.startsWith("approval-")) {
			assert.ok(new RegExp(`configError\\(.*, "${reason}"\\)`).test(awaitSrc), `image/runner no longer throws a configError tagged "${reason}"`);
			continue;
		}
		if (MCP_RUNNER_REASONS.includes(reason)) {
			assert.ok(new RegExp(`configError\\(.*, "${reason}"\\)`).test(mcpSrc), `image/runner no longer throws a configError tagged "${reason}"`);
			continue;
		}
		if (AGENT_RUNNER_REASONS.includes(reason)) {
			assert.ok(["antigravity", "agent-job"].some((name) => { const src = readFileSync(new URL(`../../image/runner/src/${name}.mjs`, import.meta.url), "utf8"); return src.includes(`reason: "${reason}"`) || src.includes(`policy("${reason}")`); }), `the run of another agent no longer ends as "${reason}"`);
			continue;
		}
		// Either written inline, or (issues #501, #502) as an exported literal the runner's meter and policy
		// check emit through, `export const NAME = "reason";`, which is the one spelling those use.
		const exported = new RegExp(`export const [A-Z_]+ = "${reason}";`);
		assert.ok(runnerSrc.includes(`reason: "${reason}"`) || exported.test(runnerSrc), `image/runner/src/outcome.mjs no longer emits reason "${reason}"`);
	}
	// And the other way: every exit-2 reason the runner tags an MCP refusal with is one the worker names, so a new one
	// cannot read as runner-policy again unnoticed. mcp-unreachable is exit 1 (EXIT_INFRA) and retried, never named.
	const thrown = new Set([...mcpSrc.matchAll(/configError\(.*, "(mcp-[a-z-]+)"\)/g)].map((m) => m[1]));
	assert.deepEqual([...thrown].sort(), [...MCP_RUNNER_REASONS].sort());
	assert.match(mcpSrc, /"mcp-unreachable"/, "the one MCP reason left out is the retried one");
	const awaitThrown = new Set([...awaitSrc.matchAll(/configError\(.*, "(await-input-[a-z-]+)"\)/g)].map((m) => m[1]));
	assert.deepEqual([...awaitThrown].sort(), [...AWAIT_INPUT_RUNNER_REASONS].sort());
	// The run.progress refusal (issue #644), both ways.
	const progressThrown = new Set([...awaitSrc.matchAll(/configError\(.*, "(report-progress-[a-z-]+)"\)/g)].map((m) => m[1]));
	assert.deepEqual([...progressThrown].sort(), [...PROGRESS_RUNNER_REASONS].sort());
	// The run.proposeNotes refusal (issue #1317), both ways.
	assert.deepEqual([...awaitSrc.matchAll(/configError\(.*, "(note-propose-[a-z-]+)"\)/g)].map((m) => m[1]), [...NOTES_RUNNER_REASONS]);
	// The run.steer refusals (issue #646), both ways.
	const steerThrown = new Set([...steerSrc.matchAll(/configError\(.*, "(steer-[a-z-]+)"\)/g)].map((m) => m[1]));
	assert.deepEqual([...steerThrown].sort(), [...STEER_RUNNER_REASONS].sort());
	const approvalThrown = new Set([...awaitSrc.matchAll(/configError\(.*, "(approval-[a-z-]+)"\)/g)].map((m) => m[1]));
	assert.deepEqual([...approvalThrown].sort(), [...RUNNER_POLICY_REASONS].filter((reason) => reason.startsWith("approval-")).sort());
	// Completed reasons the worker acts on are exported literals (issues #625, #649).
	for (const reason of RUNNER_COMPLETED_REASONS) assert.match(runnerSrc, new RegExp(`export const [A-Z_]+ = "${reason}";`));
	for (const reason of ["cost-cap", "model-not-allowed", "cost-cap-unenforceable", "model-policy-unenforceable"]) {
		assert.ok(RUNNER_POLICY_REASONS.has(reason), `${reason} is a runner reason the worker keeps`);
	}
	assert.ok(runnerSrc.includes('reason: "provider-auth-refused"'), "the runner's issue #437 literal moved");
});

test("docs/mcp.md's and INT-RUNNER-EXIT-CODE-PROTOCOL's exit-2 MCP reasons are MCP_RUNNER_REASONS, no more and no fewer", () => {
	// Two hand-written tables restate the set, and a reason added on one side only would leave the operator reading
	// a page that no longer says what the record can name.
	const doc = readFileSync(new URL("../../docs/mcp.md", import.meta.url), "utf8");
	const docRows = doc.split("\n").filter((l) => /^\| `mcp-[^|]*\| 2 \|/.test(l));
	const fromDoc = docRows.flatMap((l) => [...l.split("|")[1].matchAll(/`(mcp-[a-z-]+)`/g)].map((m) => m[1]));
	assert.deepEqual([...fromDoc].sort(), [...MCP_RUNNER_REASONS].sort());
	const spec = readFileSync(new URL("../../specs/interfaces.md", import.meta.url), "utf8");
	// The record contract's reason enum (INT-RUN-HISTORY-FILE-CONTRACT) names every reason the record can carry.
	const tokens = recordReasonEnum(spec);
	for (const reason of RUNNER_POLICY_REASONS) assert.ok(tokens.includes(reason), `${reason} is in the record's reason enum`);
	const fromSpec = new Set([...spec.matchAll(/\| `2` \/ `(mcp-[a-z-]+)`/g)].map((m) => m[1]));
	assert.deepEqual([...fromSpec].sort(), [...MCP_RUNNER_REASONS].sort());
});

// Issue #686 part 3: the openshell venues' own refusal reasons reach the record as `reason`, so each is in its enum.
test("every OPENSHELL_REFUSALS reason is in the record's reason enum (#686 part 3)", async () => {
	const { OPENSHELL_REFUSALS } = await import("../src/backend-openshell.mjs");
	const spec = readFileSync(new URL("../../specs/interfaces.md", import.meta.url), "utf8");
	const tokens = recordReasonEnum(spec);
	for (const reason of Object.keys(OPENSHELL_REFUSALS)) assert.ok(tokens.includes(reason), `${reason} is in the record's reason enum`);
	assert.ok(Object.hasOwn(OPENSHELL_REFUSALS, "openshell-bind-mounts-disabled"));
});

// Issue #507: a cost-cap stop said only `cost-cap` with $0, because which rule of the guard refused reached the job log
// alone (`cost_refused`), never the record.
test("parseExitWhy keeps a cost-cap line's why only from the closed set, only on code 2, and only beside cost-cap (#507)", () => {
	for (const why of COST_CAP_WHYS) assert.equal(parseExitWhy(exitLine({ code: 2, reason: "cost-cap", why })), why);
	for (const [fields, label] of [
		[{ code: 2, reason: "cost-cap" }, "no why: a stop the guard did not refuse"],
		[{ code: 2, reason: "cost-cap", why: "qwen2.5:3b" }, "a model id, or any other container-written string, never passes"],
		[{ code: 2, reason: "cost-cap", why: "Unboundable" }, "exact, case-sensitive"],
		[{ code: 2, reason: "cost-cap", why: ["unboundable"] }, "not a string"],
		[{ code: 2, reason: "model-not-allowed", why: "unboundable" }, "only beside cost-cap"],
		[{ code: 1, reason: "cost-cap", why: "unboundable" }, "only on a line that says code 2"],
	]) {
		assert.equal(parseExitWhy(exitLine(fields)), null, label);
	}
	// The LAST exit line decides, as for parseExitReason.
	assert.equal(parseExitWhy(exitLine({ code: 2, reason: "cost-cap", why: "unboundable" }) + exitLine({ code: 2, reason: "cost-cap" })), null);
	assert.equal(parseExitWhy(exitLine({ code: 2, reason: "cost-cap" }) + "agent noise\n" + exitLine({ code: 2, reason: "cost-cap", why: "over-cap" })), "over-cap");
	// Issue #985: the rules waiting added, a final payload's and a lost turn's, reach the record by name.
	for (const why of ["final-payload", "turn"]) assert.equal(parseExitWhy(exitLine({ code: 2, reason: "cost-cap", why })), why);
	for (const text of [undefined, null, 42, "", "{not json", '{"event":"start","code":2,"reason":"cost-cap","why":"unboundable"}']) {
		assert.doesNotThrow(() => parseExitWhy(text));
		assert.equal(parseExitWhy(text), null, JSON.stringify(text));
	}
});

test("COST_CAP_WHYS is the runner's COST_REFUSALS, read from its source (the worker cannot import the runner) (#507)", () => {
	const runnerSrc = readFileSync(new URL("../../image/runner/src/outcome.mjs", import.meta.url), "utf8");
	const m = runnerSrc.match(/export const COST_REFUSALS = Object\.freeze\((\[[^\]]*\])\);/);
	assert.ok(m, "image/runner/src/outcome.mjs no longer declares COST_REFUSALS in a form this pin can read");
	assert.deepEqual([...COST_CAP_WHYS], JSON.parse(m[1]));
	for (const why of COST_CAP_WHYS) assert.match(why, /^[a-z][a-z0-9-]{0,63}$/, "every member passes the record's own `why` charset");
});

// Issue #985: the refusal's numbers reached the job log alone (`cost_refused`), so a record could not say why a job was
// stopped at a fifth of its cap.
test("parseExitCostRefusal keeps the four whole numbers only beside a why the record keeps, rebuilt in order, and null on any violation (issue #985)", () => {
	const numbers = { spentMicros: 47_770_000, inflightMicros: 91_420_000, externalMicros: 0, boundMicros: 27_550_000 };
	const line = (fields) => exitLine({ code: 2, reason: "cost-cap", why: "over-cap", costRefusal: numbers, ...fields });
	assert.deepEqual(parseExitCostRefusal(line({})), numbers);
	assert.equal(JSON.stringify(parseExitCostRefusal(line({ costRefusal: { boundMicros: 4, externalMicros: 3, inflightMicros: 2, spentMicros: 1, path: "/Users/x" } }))), '{"spentMicros":1,"inflightMicros":2,"externalMicros":3,"boundMicros":4}', "rebuilt: its own order, an unknown key dropped");
	for (const [fields, label] of [
		[{ why: undefined }, "no why: nothing to stand beside"],
		[{ why: "qwen2.5:3b" }, "a why the record would not keep"],
		[{ reason: "model-not-allowed" }, "only beside cost-cap"],
		[{ code: 1 }, "only on a line that says code 2"],
		[{ costRefusal: { ...numbers, spentMicros: -1 } }, "negative"],
		[{ costRefusal: { ...numbers, boundMicros: 1.5 } }, "a fraction"],
		[{ costRefusal: { ...numbers, externalMicros: "0" } }, "a string"],
		[{ costRefusal: { ...numbers, inflightMicros: 2 ** 53 } }, "past a safe integer"],
		[{ costRefusal: { spentMicros: 1, inflightMicros: 2, externalMicros: 3 } }, "a key missing"],
		[{ costRefusal: [1, 2, 3, 4] }, "an array"],
		[{ costRefusal: null }, "null"],
	]) {
		assert.equal(parseExitCostRefusal(line(fields)), null, label);
	}
	assert.equal(parseExitCostRefusal(line({}) + exitLine({ code: 2, reason: "cost-cap", why: "over-cap" })), null, "the LAST exit line decides");
	for (const text of [undefined, null, 42, "", "{not json"]) assert.equal(parseExitCostRefusal(text), null);
	assert.equal(costRefusalOf(undefined), null);
	// The worker restates the runner's list; a test reads that source.
	const runnerSrc = readFileSync(new URL("../../image/runner/src/outcome.mjs", import.meta.url), "utf8");
	const m = runnerSrc.match(/export const COST_REFUSAL_NUMBERS = Object\.freeze\((\[[^\]]*\])\);/);
	assert.ok(m, "image/runner/src/outcome.mjs no longer declares COST_REFUSAL_NUMBERS in a form this pin can read");
	assert.deepEqual([...COST_REFUSAL_KEYS], JSON.parse(m[1]));
});

test("makeLogSink close carries exitCostRefusal only when the line had one, and the record keeps it as a conditional key before v, rebuilt (issue #985)", async () => {
	const fs = makeFakeFs({ stream: makeFakeStream() });
	const numbers = { spentMicros: 118_940_000, inflightMicros: 30_780_000, externalMicros: 0, boundMicros: 15_100_000 };
	const named = makeLogSink({ logsDir: "/logs", enabled: false, fs })("gh-refusal");
	named.write(Buffer.from(exitLine({ code: 2, reason: "cost-cap", why: "over-cap", costRefusal: numbers })));
	const closed = await named.close();
	assert.deepEqual([closed.exitWhy, closed.exitCostRefusal], ["over-cap", numbers]);
	const plain = makeLogSink({ logsDir: "/logs", enabled: false, fs })("gh-plain");
	plain.write(Buffer.from(exitLine({ code: 2, reason: "cost-cap", why: "over-cap" })));
	assert.equal(Object.hasOwn(await plain.close(), "exitCostRefusal"), false, "every other close returns the object it always did");
	const job = { id: "gh-1", name: "github", data: { kind: "github" }, attemptsMade: 0 };
	const record = buildRecord({ job, result: { outcome: "policy", reason: "cost-cap", why: "over-cap", costRefusal: { ...numbers, note: "dropped" } }, startedAt: null, endedAt: null });
	assert.deepEqual(record.costRefusal, numbers);
	assert.deepEqual(Object.keys(record).slice(-2), ["costRefusal", "v"]);
	for (const costRefusal of [undefined, null, { ...numbers, boundMicros: -5 }]) {
		const without = buildRecord({ job, result: { outcome: "policy", reason: "cost-cap", why: "over-cap", ...(costRefusal !== undefined ? { costRefusal } : {}) }, startedAt: null, endedAt: null });
		assert.equal(Object.hasOwn(without, "costRefusal"), false, JSON.stringify(costRefusal));
	}
});

test("makeLogSink close carries exitWhy only when the line named one, so every other close returns the object it always did (#507)", async () => {
	const fs = makeFakeFs({ stream: makeFakeStream() });
	const named = makeLogSink({ logsDir: "/logs", enabled: false, fs })("gh-why");
	named.write(Buffer.from(exitLine({ code: 2, reason: "cost-cap", why: "unboundable" })));
	const closed = await named.close();
	assert.equal(closed.exitReason, "cost-cap");
	assert.equal(closed.exitWhy, "unboundable");
	const plain = makeLogSink({ logsDir: "/logs", enabled: false, fs })("gh-plain");
	plain.write(Buffer.from(exitLine({ code: 2, reason: "cost-cap" })));
	assert.equal(Object.hasOwn(await plain.close(), "exitWhy"), false);
	// Through to the record: the processor's result carries it as `why`, and buildRecord keeps it.
	const record = buildRecord({ job: { id: "gh-1", name: "github", data: { kind: "github" }, attemptsMade: 0 }, result: { outcome: "policy", reason: "cost-cap", why: "unboundable" }, startedAt: null, endedAt: null });
	assert.equal(record.reason, "cost-cap");
	assert.equal(record.why, "unboundable");
});

test("a 16 KB provider error body keeps the exit-2 label: the runner caps the exit line's message before the 8 KiB tail sees it", async () => {
	// Issue #437 review. The runner writes the terminal errorMessage onto the exit line, and the worker
	// reads that line from the LAST 8 KiB of stdout. An HTML 403 page is easily 15 KB; uncapped, the line's
	// head (where `code` and `reason` sit) falls out of the tail and the record says runner-policy. The
	// runner's own capExitMessage and its own writer are imported here, so this test builds the line run-job.mjs
	// writes, and reads it through the real sink.
	const { capExitMessage, EXIT_MESSAGE_MAX_CHARS } = await import("../../image/runner/src/outcome.mjs");
	const { createExitWriter, EXIT_LINE_WITH_MESSAGE_MAX_BYTES } = await import("../../image/runner/src/exit-line.mjs");
	assert.equal(EXIT_MESSAGE_MAX_CHARS, 1700, "the ceiling is pinned here too");
	assert.equal(EXIT_LINE_WITH_MESSAGE_MAX_BYTES, 6 * 1024, "and the line's own room: what the message may grow a line to");

	// The rest of the line as run-job.mjs builds it, at its WORST CASE, so the budget is not flattered:
	// the maximal ledger usage-meter.test.mjs builds (8 named rows of 64-character provider and model ids
	// plus the folded "other" row, 8-digit counts everywhere), every tokens key at 8 digits and the micro-dollar ones at
	// 13 (the largest accepted cap, $1,000,000, is 13 digits of micro-dollars; a $150 cap is 9), the context
	// block, the longest session reason, and the longest job-id shape (a cron id). `tokens` holds every TOKEN_KEYS key,
	// the child keys, the policy counters and issue #985's four included.
	const wide = (prefix, i) => `${prefix}-${i}`.padEnd(64, "x");
	const N = 99_999_999;
	const MICROS = 9_999_999_999_999;
	const row = (provider, model) => ({ provider, model, calls: N, input: N, output: N, cacheRead: N, cacheWrite: N, cacheWrite1h: N, reasoning: N, total: N, cost: 99_999.99, unpriced: N, providerBilled: 0 });
	// `costNotional` (issue #1008) at the 17 characters a float sum of dollars prints; `allowanceMicros` is a micro-dollar
	// key and takes MICROS.
	const tokenValue = (key) => (key === "metered" ? true : key === "cost" ? 99_999.99 : key === "costNotional" ? 99_382.71604992478 : key.endsWith("Micros") ? MICROS : N);
	const rest = {
		turns: 4096,
		retryTurns: 4096,
		tokens: Object.fromEntries(TOKEN_KEYS.map((key) => [key, tokenValue(key)])),
		usage: { v: 1, piAi: "88.88.88", truncated: 1, models: [...Array.from({ length: 8 }, (_, i) => row(wide("provider", i), wide("model", i))), row("other", "other")] },
		context: { tokens: N, window: N },
		session: { resumed: false, reason: "resume-chain-too-long" },
	};
	// Issue #596: every resources key at the largest safe integer, the most any one can serialise to; the writer adds them.
	const resources = Object.fromEntries(RESOURCE_KEYS.map((key) => [key, Number.MAX_SAFE_INTEGER]));
	const jobId = "repeat:very-long-schedule-name:1767225600000";
	// Signed, as every keyed line is (the budget is the SIGNED line's), by the runner's own writer.
	const write = (fields) => {
		const out = [];
		createExitWriter({ key: "ab".repeat(32), jobId, write: (text) => out.push(text), exit: () => {}, resources: () => resources }).writeExit(fields);
		return out[0];
	};
	// The same line composed raw, with no writer between: the premise below.
	const raw = (fields) => `\n${JSON.stringify({ event: "exit", jobId, ...fields, ...rest, resources, auth: "f".repeat(64) })}\n`;
	// The longest runner policy reason, so the label measured is the widest one that can head the line.
	const reason = [...RUNNER_POLICY_REASONS].reduce((a, b) => (b.length > a.length ? b : a));

	const drive = async (exitText) => {
		const fs = makeFakeFs({ stream: makeFakeStream() });
		const jobLog = makeLogSink({ logsDir: "/logs", enabled: false, fs })("gh-big");
		jobLog.write(Buffer.from("agent noise\n".repeat(200)));
		// Delivered in 4 KiB chunks, the way a pipe hands stdout over.
		const bytes = Buffer.from(exitText);
		for (let at = 0; at < bytes.length; at += 4096) jobLog.write(bytes.subarray(at, at + 4096));
		return (await jobLog.close()).exitReason;
	};

	// An HTML page, and the body that escapes worst: every control byte serializes to six characters.
	for (const body of [`<html><body>${'<p class="x">Forbidden.</p>\n'.repeat(600)}</body></html>`, "\u0001".repeat(16000)]) {
		const outcome = { code: 2, reason, message: `403 ${body}` };
		assert.ok(outcome.message.length > 16000);
		const line = write({ ...capExitMessage(outcome), ...rest });
		// 8 KiB is the tail; the line must stay under 6 KiB of it, so a later field (a ledger column, a new
		// exit-line key) has 2 KiB to grow into before the label is at risk again. Issue #985: WITH the message filling
		// whatever the rest leaves, to within one escaped character and the marker's spare digits.
		assert.ok(line.length <= 6 * 1024, `the worst-case capped exit line is ${line.length} characters`);
		assert.ok(line.length > 6 * 1024 - 16, `and the message fills the room: ${line.length} characters`);
		assert.match(JSON.parse(line.trim()).message, /^403 [\s\S]+\.\.\. \[truncated \d+ chars\]$/);
		assert.equal(await drive(line), reason);
		// The premise, so this test cannot pass for a reason other than the cap: uncapped, the label is lost.
		assert.equal(await drive(raw(outcome)), null);
	}
	// A line with few keys keeps the whole ceiling: 1700 characters of a provider's error and the marker.
	const kept = capExitMessage({ code: 2, reason, message: `403 ${"m".repeat(5000)}` });
	assert.equal(kept.message.indexOf("..."), EXIT_MESSAGE_MAX_CHARS);
	assert.equal(JSON.parse(write({ ...kept, turns: 3, tokens: { input: 1, output: 2, total: 3, cost: 0.5 } }).trim()).message, kept.message);
	// Issue #985: a `cost-cap` line carries `why` and `costRefusal` and no `message` (decideExit gives a stop none), so it
	// is measured on its own, every number at the largest safe integer.
	const M = Number.MAX_SAFE_INTEGER;
	const refused = write({ code: 2, reason: "cost-cap", why: "final-payload", costRefusal: { spentMicros: M, inflightMicros: M, externalMicros: M, boundMicros: M }, ...rest });
	assert.ok(refused.length <= 6 * 1024, `the worst-case cost-cap exit line is ${refused.length} characters`);
	assert.equal(await drive(refused), "cost-cap");
});

test("the record's dollars (#501) is REBUILT from named fields: four keys, integers and a fixed basis, else null", () => {
	const job = { id: "gh-1", name: "github", attemptsMade: 0, data: { kind: "github", repo: "acme/web", target: { number: 7 } } };
	const rec = (dollars) => buildRecord({ job, result: { outcome: "completed", exitCode: 0, dollars } }).dollars;
	assert.deepEqual(rec({ reservedMicros: 2_000_000, settledMicros: 300_001, basis: "metered", modelBasis: "x", leaked: "/Users/sam" }), { reservedMicros: 2_000_000, settledMicros: 300_001, basis: "metered", modelBasis: null });
	for (const basis of ["metered", "floor", "refunded", "unreserved"]) assert.equal(rec({ reservedMicros: 0, settledMicros: 0, basis }).basis, basis);
	// #502 part 6: modelBasis is one of three fixed tokens, else null.
	for (const modelBasis of ["metered", "floor", "refunded"]) assert.equal(rec({ reservedMicros: 1, settledMicros: 1, basis: "floor", modelBasis }).modelBasis, modelBasis);
	assert.equal(rec({ reservedMicros: 1, settledMicros: 1, basis: "floor", modelBasis: "unreserved" }).modelBasis, null);
	for (const bad of [undefined, null, "x", { reservedMicros: 1.5, settledMicros: 0, basis: "floor" }, { reservedMicros: 1, settledMicros: -1, basis: "floor" }, { reservedMicros: 1, settledMicros: 1, basis: "free" }]) assert.equal(rec(bad), null, JSON.stringify(bad));
	assert.equal(buildRecord({ job, error: Object.assign(new Error("x"), { dollars: { reservedMicros: 1, settledMicros: 1, basis: "floor" } }) }).dollars.basis, "floor", "read off a throw too");
	assert.equal(Object.keys(buildRecord({ job, result: { outcome: "completed" } })).at(-12), "dollars", "the tail when it landed; `why`, `project`, `plan`, `resources`, `size`, `hostBudget`, `queuedAt`, `capacity` and `v` took it after");
});

test("the record carries the refusal's why: a fixed token, in tail position, else null", () => {
	const job = { id: "gh-1", name: "github", attemptsMade: 0, data: { kind: "github", repo: "acme/web", target: { number: 7 } } };
	const rec = (result) => buildRecord({ job, result });
	const refused = rec({ outcome: "policy", reason: "model-unknown", why: "overlay-link", budgetReserved: false });
	assert.equal(Object.keys(refused).at(-11), "why", "the tail when it landed; `project` (#499), `plan` (#505), `resources`, `size`, `hostBudget` (#596), `queuedAt` and `capacity` (#599) and `v` (#761) took it after");
	assert.deepEqual([refused.reason, refused.why], ["model-unknown", "overlay-link"]);
	for (const why of ["overlay-not-a-file", "overlay-unreadable", "not-in-catalog", "fallback-unlisted"]) assert.equal(rec({ outcome: "policy", reason: "model-unknown", why }).why, why);
	// Never a free string: the record stays PII-free by construction.
	for (const bad of [undefined, null, 7, "", "Overlay", "/Users/sam/models.json", "a b", "x".repeat(65)]) assert.equal(rec({ outcome: "policy", reason: "model-unknown", why: bad }).why, null, JSON.stringify(bad));
	assert.equal(rec({ outcome: "completed", exitCode: 0 }).why, null, "a run with no refusal detail");
});

test("the record carries the job's project id in tail position after why, charset-checked, never a name (#499)", () => {
	const job = { id: "gh-1", name: "github", attemptsMade: 0, data: { kind: "github", repo: "acme/web", target: { number: 7 } } };
	const rec = (project) => buildRecord({ job, result: { outcome: "completed", exitCode: 0 }, ...(project === undefined ? {} : { project }) });
	const keys = Object.keys(rec("shop"));
	assert.deepEqual(keys.slice(-11, -9), ["why", "project"], "the tail when it landed, after why; `plan` (#505), `resources`, `size`, `hostBudget` (#596), `queuedAt` and `capacity` (#599) and `v` (#761) took it after");
	assert.equal(rec("shop").project, "shop");
	assert.equal(rec("0-a").project, "0-a");
	assert.equal(rec(undefined).project, null, "no project passed: the key is present and null");
	assert.deepEqual(Object.keys(rec(undefined)), keys, "the key SET does not depend on a project");
	// Only an id: a display name, a path, a forge scope or anything off the charset records null.
	for (const bad of [null, "", "Webshop", "Web Shop", "shop:x", "/srv/shop", "github:acme/web", "x".repeat(33), 7, { id: "shop" }]) {
		assert.equal(rec(bad).project, null, JSON.stringify(bad));
	}
	// buildRecord reads nothing off the job for it: a name riding on job data never reaches the record.
	const named = buildRecord({ job: { ...job, data: { ...job.data, project: "shop", projectName: "Webshop" } }, result: { outcome: "completed" } });
	assert.equal(named.project, null);
	assert.ok(!JSON.stringify(named).includes("Webshop"));
});

test("parseExitCode: the LAST exit line's own integer code, else null; the sink reports it as exitLineCode (#501, PR #542 round 3)", async () => {
	assert.equal(parseExitCode('{"event":"exit","code":2,"reason":"cost-cap"}'), 2);
	assert.equal(parseExitCode('{"event":"exit","code":0}\n{"event":"exit","code":1}'), 1, "the last line wins");
	assert.equal(parseExitCode('{"event":"exit","tokens":{"total":1}}'), null, "no code");
	assert.equal(parseExitCode('{"event":"exit","code":"0"}'), null, "a string is not a code");
	assert.equal(parseExitCode('{"event":"exit","code":1.5}'), null);
	assert.equal(parseExitCode("noise"), null);
	assert.equal(parseExitCode(null), null);
	const openJobLog = makeLogSink({ logsDir: "/logs", enabled: false, fs: makeFakeFs({ stream: makeFakeStream({ emitOn: "finish" }) }) });
	const jobLog = openJobLog("gh-1");
	jobLog.write(Buffer.from('{"event":"exit","code":0,"tokens":{"total":0,"cost":0,"metered":true,"calls":0}}\n'));
	assert.equal((await jobLog.close()).exitLineCode, 0);
});

test("the runner writes the code it exits with on BOTH exit lines (pinned: the settlement compares it with the container's)", () => {
	const src = readFileSync(new URL("../../image/runner/run-job.mjs", import.meta.url), "utf8");
	assert.match(src, /exitWriter\.writeExit\(\{ \.\.\.capExitMessage\(outcome\), \.\.\.costRefusalField\(outcome, costRefusalWhy\(\), costRefusalNumbers\(\)\), turns: /, "the decided path spreads the outcome, whose `code` is the exit code");
	assert.match(src, /\n\treturn outcome\.code;\n\}/, "and returns that same code as the process exit code");
	assert.match(src, /exitWriter\.writeExit\(\{ code: capped\.code, reason: capped\.reason, \.\.\.costRefusalField\(outcome, costRefusalWhy\(\), costRefusalNumbers\(\)\), message: capped\.message, \.\.\.meteredExitFields\(\), \.\.\.activityExitFields\(\), \.\.\.thinkingExitFields\(\) \}\)/, "the catch path writes its code too (and, after the meter installed, its counts: issue #543)");
	assert.match(src, /const outcome = \{ code: EXIT_POLICY, reason \};\n\t+exitWriter\.writeExit\(\{ \.\.\.capExitMessage\(outcome\), /, "the activity stop that did not settle writes the policy code it exits with (issue #888)");
	assert.match(src, /\n\t+process\.exit\(EXIT_POLICY\);/, "and exits with it");
});

// ---- issue #545: with a key, only the runner's signed exit line is read ----

const EXIT_KEY = "a1".repeat(32);
/** The runner's signing rule, restated here on purpose: the runner-side test checks the two against each other. */
const signLine = (obj, key = EXIT_KEY) => {
	const body = JSON.stringify(obj);
	return `${body.slice(0, -1)},"auth":"${createHmac("sha256", key).update(body).digest("hex")}"}`;
};
const GENUINE = { event: "exit", jobId: "j", code: 0, reason: "completed", turns: 4, tokens: { input: 9, output: 1, total: 10, cost: 1.5, metered: true, calls: 2, unresolved: 0, unpriced: 0 }, session: { resumed: false, reason: "absent" }, context: { tokens: 50, window: 100 } };
const FORGED_LINE = { event: "exit", jobId: "j", code: 0, reason: "completed", turns: 0, tokens: { input: 0, output: 0, total: 0, cost: 0, metered: true, calls: 0, unresolved: 0, unpriced: 0 } };

async function readKeyed(text, opts) {
	const sink = makeLogSink({ logsDir: "/logs", enabled: false, fs: makeFakeFs({ stream: makeFakeStream() }) })("gh-1", opts);
	sink.write(Buffer.from(text));
	return sink.close();
}

test("with a key, a forged line AFTER the genuine one is not read: every exit field comes from the signed line", async () => {
	const out = await readKeyed(`${signLine(GENUINE)}\n${JSON.stringify(FORGED_LINE)}\n`, { exitKey: EXIT_KEY });
	assert.equal(out.exitAuth, "verified");
	assert.equal(out.tokens.total, 10);
	assert.equal(out.tokens.cost, 1.5);
	assert.equal(out.turns, 4);
	assert.equal(out.exitLineCode, 0);
	assert.deepEqual(out.session, { resumed: false, reason: "absent" });
	assert.deepEqual(out.context, { tokens: 50, window: 100 });
});

test("with a key, a forged line signed with a made-up key, or no signed line at all, reads as NO exit line (unverified)", async () => {
	for (const text of [`${JSON.stringify(FORGED_LINE)}\n`, `${signLine(FORGED_LINE, "f".repeat(64))}\n`, "", `${signLine({ ...GENUINE, tokens: { ...GENUINE.tokens } }).replace('"total":10', '"total":1')}\n`]) {
		const out = await readKeyed(text, { exitKey: EXIT_KEY });
		assert.deepEqual(out, { turns: null, tokens: null, session: null, usage: null, context: null, exitReason: null, exitLineCode: null, exitAuth: "unverified" }, JSON.stringify(text));
	}
});

test("without a key the sink reads the whole tail exactly as before: the last line wins and no exitAuth is reported", async () => {
	const out = await readKeyed(`${signLine(GENUINE)}\n${JSON.stringify(FORGED_LINE)}\n`);
	assert.equal("exitAuth" in out, false);
	assert.equal(out.tokens.total, 0, "today's rule, kept for an image that does not sign (the #542 trust rule still applies downstream)");
});

test("issue #917: the question file's digest is read off a signed line under a key alone; a printed or unkeyed line hands over none", async () => {
	const digest = "b".repeat(64);
	const line = { ...GENUINE, reason: "awaiting-input", askDigest: digest };
	assert.equal((await readKeyed(`${signLine(line)}\n`, { exitKey: EXIT_KEY })).askDigest, digest, "the runner's signed word");
	assert.equal((await readKeyed(`${signLine(line)}\n${JSON.stringify({ ...line, askDigest: "c".repeat(64) })}\n`, { exitKey: EXIT_KEY })).askDigest, digest, "a printed line after it changes nothing");
	assert.equal(Object.hasOwn(await readKeyed(`${JSON.stringify(line)}\n`, { exitKey: EXIT_KEY }), "askDigest"), false, "a job's own printout under a key");
	assert.equal(Object.hasOwn(await readKeyed(`${JSON.stringify(line)}\n`), "askDigest"), false, "no key issued: a tail any tool could write hands over no question file");
});

test("issue #1568: the finish line's digest is read off a signed, completed line under a key alone", async () => {
	const digest = "b".repeat(64);
	const line = { ...GENUINE, doneMeansDigest: digest };
	assert.equal((await readKeyed(`${signLine(line)}\n`, { exitKey: EXIT_KEY })).doneMeansDigest, digest);
	for (const [text, options] of [[`${JSON.stringify(line)}\n`, { exitKey: EXIT_KEY }], [`${JSON.stringify(line)}\n`, {}], [`${signLine({ ...line, code: 1 })}\n`, { exitKey: EXIT_KEY }], [`${signLine({ ...line, doneMeansDigest: "x" })}\n`, { exitKey: EXIT_KEY }]]) assert.equal(Object.hasOwn(await readKeyed(text, options), "doneMeansDigest"), false, text.slice(0, 40));
});

test("authenticExitLines keeps every signed line in order and drops the auth key", () => {
	const second = { ...GENUINE, code: 143, reason: "terminated" };
	const text = `${signLine(GENUINE)}\nnoise\n${signLine(second)}\n`;
	assert.equal(authenticExitLines(text, EXIT_KEY), `${JSON.stringify(GENUINE)}\n${JSON.stringify(second)}`);
	assert.equal(parseExitCode(authenticExitLines(text, EXIT_KEY)), 143);
	assert.equal(authenticExitLines(text, "b2".repeat(32)), "");
});

test("the record module's import graph never reaches config.mjs: the admin loads it inside pi (#499 review)", () => {
	// Static relative imports, followed transitively. model-ref.mjs and project-id.mjs are import-free for this reason:
	// run-history.mjs imports both, and config.mjs would bring its fs, os and child_process reads into the panel.
	const seen = new Set();
	const walk = (url) => {
		if (seen.has(url.href)) return;
		seen.add(url.href);
		const src = readFileSync(url, "utf8");
		for (const m of src.matchAll(/^\s*(?:import|export)\s[^;]*?from\s+"(\.{1,2}\/[^"]+)"/gm)) walk(new URL(m[1], url));
	};
	walk(new URL("../src/run-history.mjs", import.meta.url));
	const names = [...seen].map((h) => h.slice(h.lastIndexOf("/") + 1)).sort();
	assert.ok(names.includes("project-id.mjs"), `the walk reaches the id rule: ${names}`);
	for (const heavy of ["config.mjs", "projects.mjs", "scoped-limits.mjs", "pause-windows.mjs"]) assert.ok(!names.includes(heavy), `${heavy} is not in the record module's graph: ${names}`);
	assert.doesNotMatch(readFileSync(new URL("../src/project-id.mjs", import.meta.url), "utf8"), /^\s*import\s/m, "project-id.mjs imports nothing");
});

test("makeFindPreviousRun counts a hand fire (manual:<id>:<millis>) as a run of its trigger, and a same-minute tie takes the later end (#505)", () => {
	const fs = makeHistoryFs({
		names: ["repeat_pm_100.json", "manual_pm_300.json", "manual_pm_1_200.json", "manual_other_400.json", "repeat_pm_500.json", "manual_pm_500.json"],
		files: {
			"repeat_pm_100.json": '{"endedAt":"2026-10-05T01:00:00.000Z"}',
			"manual_pm_300.json": '{"endedAt":"2026-10-05T03:00:00.000Z"}',
			"manual_pm_1_200.json": '{"endedAt":"WRONG-another-trigger"}',
			"manual_other_400.json": '{"endedAt":"WRONG-another-trigger"}',
			"repeat_pm_500.json": '{"endedAt":"2026-10-05T05:01:00.000Z"}',
			"manual_pm_500.json": '{"endedAt":"2026-10-05T05:09:00.000Z"}',
		},
	});
	const findPreviousRun = makeFindPreviousRun({ logsDir: "/logs", fs });
	assert.equal(findPreviousRun({ schedulerId: "pm", beforeMillis: 400 }), "2026-10-05T03:00:00.000Z", "the hand fire is the previous run");
	assert.equal(findPreviousRun({ schedulerId: "pm", beforeMillis: 600 }), "2026-10-05T05:09:00.000Z", "a tick and a hand fire in one minute: the later end");
	assert.equal(findPreviousRun({ schedulerId: "pm", beforeMillis: 250 }), "2026-10-05T01:00:00.000Z", "manual_pm_1_200 is trigger pm_1's");
});

test("the record carries a collected plan in tail position after project: enums and a hash only, else null (#505)", () => {
	const job = { id: "repeat:pm:1", name: "local", attemptsMade: 0, data: { kind: "local", folder: "/srv/pm", trigger: { id: "pm", pattern: "0 6 * * 1" }, portfolio: true } };
	const rec = (plan) => buildRecord({ job, result: { outcome: "completed", exitCode: 0, ...(plan === undefined ? {} : { plan }) } });
	assert.deepEqual(Object.keys(rec(undefined)).slice(-10, -8), ["project", "plan"], "the tail when it landed; `resources`, `size`, `hostBudget` (#596), `queuedAt` and `capacity` (#599) and `v` (#761) took it after");
	assert.equal(rec(undefined).plan, null, "no plan file: present and null");
	assert.deepEqual(rec({ outcome: "applied", reason: null, planId: "0123456789abcdef", clamped: true }).plan, { outcome: "applied", reason: null, planId: "0123456789abcdef", clamped: true });
	assert.deepEqual(rec({ outcome: "duplicate", reason: "plan-duplicate", planId: "0123456789abcdef", clamped: false }).plan, { outcome: "duplicate", reason: "plan-duplicate", planId: "0123456789abcdef", clamped: false });
	for (const reason of PLAN_RECORD_REASONS) assert.equal(rec({ outcome: "refused", reason, planId: null, clamped: false }).plan.reason, reason);
	// Rebuilt from named fields: anything else in the source never reaches the record, and a malformed one is null.
	const leaky = rec({ outcome: "refused", reason: "plan-too-soon", planId: "Fix the login bug", clamped: "yes", weights: { shop: 3 }, reasons: { shop: "Fix the login bug" } });
	assert.deepEqual(leaky.plan, { outcome: "refused", reason: "plan-too-soon", planId: null, clamped: false });
	assert.ok(!JSON.stringify(leaky).includes("Fix the"));
	for (const bad of [null, "applied", { outcome: "won" }, { outcome: "refused", reason: "Fix the login bug" }, { outcome: "refused", reason: null }, { outcome: "applied", reason: "plan-stale" }]) assert.equal(rec(bad).plan, null, JSON.stringify(bad));
});

test("PLAN_RECORD_REASONS is the collector's rungs, plan-invalid, envelope-mismatch and the apply ladder, nothing else (#505)", async () => {
	const { PLAN_COLLECT_REASONS } = await import("../src/outbox-plan.mjs");
	const { PLAN_LADDER, PLAN_INVALID } = await import("../src/priorities.mjs");
	const { ENVELOPE_MISMATCH_REASON } = await import("../src/allocation.mjs");
	assert.deepEqual([...PLAN_RECORD_REASONS].sort(), [...new Set([...PLAN_COLLECT_REASONS, PLAN_INVALID, ENVELOPE_MISMATCH_REASON, ...PLAN_LADDER])].sort());
});

// ---- the lost-lock check reads a job's own record back (DES-TERMINAL-COMMENTS-AND-FAILURE-HOOK) ------------

test("makeReadRecord reads back exactly what makeRecordWriter wrote, by the same sanitized name", () => {
	const logsDir = tempDir("pi-read-record-");
	const job = { id: "repeat:nightly:1759572000000", name: "local", attemptsMade: 0, data: { kind: "local", folder: "/srv/proj", flow: "tidy" } };
	const record = buildRecord({ job, result: { outcome: "completed", exitCode: 0, budgetReserved: true }, startedAt: "2026-10-04T10:00:01.000Z", endedAt: "2026-10-04T10:03:00.000Z" });
	makeRecordWriter({ logsDir })(record);
	assert.deepEqual(makeReadRecord({ logsDir })(job.id), record);
	assert.equal(makeReadRecord({ logsDir })("repeat:nightly:1"), null, "another job has no record");
	// `repeat_nightly_1759572000000` sanitizes to the same file name; its record must not answer for it.
	// `repeat_nightly_1759572000000` sanitizes to the same file name: the read returns that file, and the verdict refuses it.
	const collided = makeReadRecord({ logsDir })("repeat_nightly_1759572000000");
	assert.equal(recordVerdict(collided, { jobId: "repeat_nightly_1759572000000", attempt: 1 }), "id-mismatch", "a colliding sanitized name is not this job's record");
});

test("makeReadRecord never throws: no file is null, a file that is not a record is UNREADABLE_RECORD", () => {
	const failing = (code) => ({ readFileSync: () => { throw Object.assign(new Error(code), { code }); } });
	assert.equal(makeReadRecord({ logsDir: "/nope", fs: failing("ENOENT") })("j1"), null, "no file");
	assert.equal(makeReadRecord({ logsDir: "/nope", fs: failing("ENOTDIR") })("j1"), null, "no directory");
	assert.equal(makeReadRecord({ logsDir: "/l", fs: failing("EACCES") })("j1"), UNREADABLE_RECORD, "a file this worker cannot read");
	for (const body of ["{nope", "null", "[1]", "7"]) {
		assert.equal(makeReadRecord({ logsDir: "/l", fs: { readFileSync: () => body } })("j1"), UNREADABLE_RECORD, body);
	}
	assert.equal(makeReadRecord({ logsDir: "/l", fs: { readFileSync: () => "{}" } })(), null, "no id");
	assert.equal(makeReadRecord({ logsDir: "/l", fs: { readFileSync: () => "{}" } })(null), null);
});

const SETTLED = { jobId: "j1", outcome: "completed", attempt: 1, startedAt: "2026-10-04T10:00:01.000Z" };
const SINCE = Date.parse("2026-10-04T10:00:00.000Z");

test("recordSettlesAttempt: this job, this attempt, not failed, started after the job existed", () => {
	const ok = (rec, over = {}) => recordSettlesAttempt(rec, { jobId: "j1", attempt: 1, since: SINCE, ...over });
	assert.equal(ok(SETTLED), true);
	assert.equal(ok({ ...SETTLED, outcome: "policy", reason: "runner-policy" }), true, "a policy stop also finished");
	assert.equal(ok({ ...SETTLED, outcome: "failed" }), false, "a failed record keeps the queue's verdict");
	assert.equal(ok({ ...SETTLED, outcome: null }), false);
	assert.equal(ok(SETTLED, { attempt: 2 }), false, "a record of attempt 1 does not answer for attempt 2");
	assert.equal(ok(SETTLED, { attempt: 0 }), false, "nor the other way");
	assert.equal(ok(SETTLED, { attempt: undefined }), false, "no attempt, no match");
	assert.equal(ok(SETTLED, { jobId: "j2" }), false);
	assert.equal(ok({ ...SETTLED, startedAt: new Date(SINCE - RECORD_CLOCK_SKEW_MS - 1).toISOString() }), false, "a record of an older job under a reused id");
	assert.equal(ok({ ...SETTLED, startedAt: new Date(SINCE - RECORD_CLOCK_SKEW_MS).toISOString() }), true, "a producer clock ahead of the worker's, within the tolerance, still matches");
	assert.equal(RECORD_CLOCK_SKEW_MS, 5 * 60 * 1000);
	assert.equal(ok({ ...SETTLED, startedAt: null }), false, "an undated record is not trusted when the job's age is known");
	assert.equal(ok(SETTLED, { since: undefined }), true, "no creation time: the id and attempt decide");
	assert.equal(ok(null), false);
	assert.equal(ok("j1"), false);
	assert.equal(recordSettlesAttempt(SETTLED), false, "no question, no match");
});

test("recordVersionOf: no v is 1, a positive safe integer is itself, and anything else is no version (#761)", () => {
	assert.equal(recordVersionOf({ jobId: "j" }), 1, "every record before issue #761");
	assert.equal(recordVersionOf({ jobId: "j", v: undefined }), 1);
	assert.equal(recordVersionOf({ v: 1 }), 1);
	assert.equal(recordVersionOf({ v: 7 }), 7);
	for (const v of ["1", 0, -1, 1.5, null, Number.MAX_SAFE_INTEGER + 1, true, {}]) assert.equal(recordVersionOf({ v }), null, JSON.stringify(v));
	for (const record of [null, undefined, "x", [], 3]) assert.equal(recordVersionOf(record), null);
	assert.equal(recordVersionOf(Object.create({ v: 9 })), 1, "an inherited v is not the record's");
});

test("recordReadable: version 1 up to this build's own; a newer or malformed one is not, and a test can widen what is supported (#761)", () => {
	assert.equal(RUN_RECORD_VERSION, 1);
	assert.equal(recordReadable({ jobId: "j" }), true);
	assert.equal(recordReadable({ v: 1 }), true);
	assert.equal(recordReadable({ v: 2 }), false);
	assert.equal(recordReadable({ v: 2 }, { supported: 2 }), true, "the build's own version is readable");
	assert.equal(recordReadable({ v: 3 }, { supported: 2 }), false);
	assert.equal(recordReadable({ v: "2" }, { supported: 9 }), false, "a malformed v is not readable at any version");
	assert.equal(recordReadable(null), false);
});

test("the stable core is pinned, and every record carries all of it with its version last (#761)", () => {
	// A field joins the core only when it keeps its meaning in every version: a reader of a newer record reads these
	// and nothing else, so this list is a promise to every older release still running.
	assert.deepEqual(RECORD_CORE_FIELDS, ["jobId", "attempt", "outcome", "startedAt", "endedAt", "host", "kind", "project"]);
	assert.ok(Object.isFrozen(RECORD_CORE_FIELDS));
	const record = buildRecord({ job: { id: "j", data: { kind: "github" } }, result: { outcome: "completed" } });
	for (const field of RECORD_CORE_FIELDS) assert.ok(Object.hasOwn(record, field), field);
	assert.equal(Object.keys(record).at(-1), "v");
	assert.equal(record.v, RUN_RECORD_VERSION);
});

/** A newer record that remembers every field read from it. */
function watched(record) {
	const read = new Set();
	const proxy = new Proxy(record, {
		get: (target, key, receiver) => (read.add(key), Reflect.get(target, key, receiver)),
		getOwnPropertyDescriptor: (target, key) => (read.add(key), Reflect.getOwnPropertyDescriptor(target, key)),
		has: (target, key) => (read.add(key), Reflect.has(target, key)),
	});
	return { proxy, read };
}

test("recordVerdict and earlierFrom read only the stable core of a record from a newer pi-dispatch (#761)", () => {
	const newer = { jobId: "gh-n", attempt: 2, outcome: "completed", startedAt: "2026-09-14T15:00:00.000Z", endedAt: "2026-09-14T15:20:00.000Z", host: "mini-3", kind: "github", project: "api", capacity: { slots: 8 }, size: { memMiB: 8192, cpuCenti: 800 }, earlier: [{ host: "mini-1", startedAt: "2026-09-14T14:00:00.000Z", endedAt: "2026-09-14T14:10:00.000Z" }], lane: { name: "batch" }, v: 2 };
	const verdict = watched(newer);
	assert.equal(recordVerdict(verdict.proxy, { jobId: "gh-n", attempt: 2, since: Date.parse(newer.startedAt) }), null, "a newer host's finished run settles the attempt");
	assert.deepEqual([...verdict.read].filter((k) => !RECORD_CORE_FIELDS.includes(k)), [], "nothing past the core");
	const earlier = watched(newer);
	assert.deepEqual(earlierFrom(earlier.proxy), [{ host: "mini-3", startedAt: newer.startedAt, endedAt: newer.endedAt, memMiB: null, cpuCenti: null }]);
	assert.deepEqual([...earlier.read].filter((k) => !RECORD_CORE_FIELDS.includes(k)), ["v"], "the version, then nothing past the core: no sizes, no capacity, no chain");
});

test("recordVerdict names why a record was refused, from a fixed set", () => {
	const v = (rec, over = {}) => recordVerdict(rec, { jobId: "j1", attempt: 1, since: SINCE, ...over });
	assert.equal(v(SETTLED), null);
	assert.equal(v(null), "absent");
	assert.equal(v(undefined), "absent");
	assert.equal(v(UNREADABLE_RECORD), "unreadable");
	assert.equal(v("j1"), "unreadable");
	assert.equal(v([SETTLED]), "unreadable");
	assert.equal(v({ ...SETTLED, jobId: "j2" }), "id-mismatch");
	assert.equal(v(SETTLED, { attempt: 2 }), "other-attempt");
	assert.equal(v({ ...SETTLED, outcome: "failed" }), "failed");
	assert.equal(v({ ...SETTLED, outcome: undefined }), "failed");
	assert.equal(v({ ...SETTLED, startedAt: "2026-10-04T09:00:00.000Z" }), "older-than-job");
	assert.equal(v({ ...SETTLED, startedAt: "garbage" }), "older-than-job");
});

test("recordOfThisJob: the id, the attempt and not older than the job, whatever the outcome; recordVerdict shares it and judges a settling record by its start", () => {
	const of = (rec, over = {}) => recordOfThisJob(rec, { jobId: "j1", attempt: 1, since: SINCE, ...over });
	for (const outcome of ["completed", "failed", "policy", undefined]) assert.equal(of({ ...SETTLED, outcome }), true, `outcome ${outcome}: whose record it is, not how it ended`);
	assert.equal(of({ ...SETTLED, v: 2 }), true, "a newer release's record, by its core");
	for (const [rec, over, label] of [
		[{ ...SETTLED, jobId: "j2" }, {}, "another job's"],
		[SETTLED, { attempt: 2 }, "an earlier attempt's"],
		[SETTLED, { attempt: "1" }, "an attempt that is not a number"],
		[{ ...SETTLED, startedAt: "2026-10-04T09:00:00.000Z" }, {}, "an older job's under a reused id"],
		[{ ...SETTLED, startedAt: "garbage", endedAt: "2026-10-04T10:04:00.000Z" }, {}, "a start that does not parse is not passed over for the end"],
		[{ ...SETTLED, startedAt: null, endedAt: "2026-10-04T09:30:00.000Z" }, {}, "no start, and an end before the job existed"],
		[{ ...SETTLED, startedAt: null, endedAt: null }, {}, "no time at all"],
		[null, {}, "no record"],
		[UNREADABLE_RECORD, {}, "an unreadable one"],
		[[SETTLED], {}, "not an object"],
	]) assert.equal(of(rec, over), false, label);
	// The record's time is its start, or its end when it has none: the stall listener writes `startedAt: null` when it
	// cannot tell the crashed attempt's start, and that record is this job's.
	assert.equal(of({ ...SETTLED, startedAt: null, endedAt: "2026-10-04T10:04:00.000Z" }), true);
	assert.equal(of({ jobId: "j1", attempt: 1, outcome: "failed", endedAt: "2026-10-04T10:04:00.000Z" }), true, "a start that is absent altogether");
	assert.equal(of({ ...SETTLED, startedAt: new Date(SINCE - RECORD_CLOCK_SKEW_MS).toISOString() }), true, "the clock tolerance, at its edge");
	assert.equal(of({ ...SETTLED, startedAt: new Date(SINCE - RECORD_CLOCK_SKEW_MS - 1).toISOString() }), false, "and one millisecond past it");
	assert.equal(of({ ...SETTLED, startedAt: "2026-10-04T09:00:00.000Z" }, { since: undefined }), true, "no job time: the age is not judged");
	// recordVerdict shares the id and attempt checks, but a record that SETTLES an attempt is judged by its start alone
	// (CONST-RETRY-INFRA-ONLY): the end fallback serves the stall listener's own `failed` record, which settles nothing.
	assert.equal(recordVerdict({ ...SETTLED, startedAt: null, endedAt: "2026-10-04T10:04:00.000Z" }, { jobId: "j1", attempt: 1, since: SINCE }), "older-than-job");
	assert.equal(recordVerdict({ ...SETTLED, startedAt: null, endedAt: "2026-10-04T09:30:00.000Z" }, { jobId: "j1", attempt: 1, since: SINCE }), "older-than-job");
	assert.equal(recordVerdict(SETTLED, { jobId: "j1", attempt: 1, since: SINCE }), null);
	assert.equal(recordVerdict({ ...SETTLED, outcome: "failed", startedAt: "2026-10-04T09:00:00.000Z" }, { jobId: "j1", attempt: 1, since: SINCE }), "failed", "the outcome is named before the age, as it always was");
});

test("recordOfThisJob reads only the stable core of a record from a newer pi-dispatch (#761)", () => {
	const newer = watched({ jobId: "gh-n", attempt: 2, outcome: "failed", startedAt: null, endedAt: "2026-09-14T15:20:00.000Z", reason: "recovery-enqueued", capacity: { slots: 8 }, v: 2 });
	assert.equal(recordOfThisJob(newer.proxy, { jobId: "gh-n", attempt: 2, since: Date.parse("2026-09-14T15:00:00.000Z") }), true);
	assert.deepEqual([...newer.read].filter((k) => !RECORD_CORE_FIELDS.includes(k)), [], "nothing past the core, its version included");
});

test("makeSettledRecord: the local record first, the mirror only when the local one does not settle the attempt, and never a rejection", async () => {
	const at = { attempt: 1, since: SINCE };
	const mirrorAsked = [];
	const mirror = (rec) => async (id) => (mirrorAsked.push(id), rec);
	assert.deepEqual(await makeSettledRecord({ readRecord: () => SETTLED, readMirrored: mirror(null) })("j1", at), SETTLED);
	assert.deepEqual(mirrorAsked, [], "a local hit asks no mirror");
	assert.deepEqual(await makeSettledRecord({ readRecord: () => null, readMirrored: mirror(SETTLED) })("j1", at), SETTLED, "the host that meets the job need not be the one that ran it");
	assert.deepEqual(
		await makeSettledRecord({ readRecord: () => ({ ...SETTLED, outcome: "failed" }), readMirrored: mirror(SETTLED) })("j1", at),
		SETTLED,
		"this host holds an earlier failed attempt, another host ran the one that finished",
	);
	assert.equal(await makeSettledRecord({ readRecord: () => null, readMirrored: mirror({ ...SETTLED, attempt: 2 }) })("j1", at), null, "the mirror's record is held to the same test");
	assert.equal(await makeSettledRecord({ readRecord: () => null })("j1", at), null, "no mirror armed: a single host");
	assert.equal(await makeSettledRecord({ readRecord: () => null, readMirrored: async () => { throw new Error("ECONNREFUSED"); } })("j1", at), null, "a mirror fault is no record");
	assert.equal(await makeSettledRecord({ readRecord: () => { throw new Error("boom"); } })("j1", at), null, "a reader fault is no record");
});

test("an unreadable MIRROR value is reported as unreadable from mirror, and never accepted", async () => {
	const { readMirroredRecord } = await import("../src/run-mirror.mjs");
	const seen = [];
	const lookup = makeSettledRecord({ readRecord: () => null, readMirrored: (id) => readMirroredRecord({ get: async () => "{garbage" }, id) });
	assert.equal(await lookup("j1", { attempt: 1, since: SINCE, onReject: (reason, source) => seen.push([reason, source]) }), null);
	assert.deepEqual(seen, [["unreadable", "mirror"]]);
});

test("makeSettledRecord reports every record it found and refused, with its source, and never one it did not find", async () => {
	const seen = [];
	const onReject = (reason, source) => seen.push([reason, source]);
	const at = { attempt: 1, since: SINCE, onReject };
	await makeSettledRecord({ readRecord: () => ({ ...SETTLED, attempt: 2 }), readMirrored: async () => UNREADABLE_RECORD })("j1", at);
	assert.deepEqual(seen, [["other-attempt", "local"], ["unreadable", "mirror"]]);
	seen.length = 0;
	await makeSettledRecord({ readRecord: () => null, readMirrored: async () => null })("j1", at);
	assert.deepEqual(seen, [], "absent everywhere is not a refusal");
	assert.deepEqual(await makeSettledRecord({ readRecord: () => ({ ...SETTLED, outcome: "failed" }), readMirrored: async () => SETTLED })("j1", at), SETTLED);
	assert.deepEqual(seen, [["failed", "local"]], "a refused local record is reported even when the mirror then settles it");
	const throwing = makeSettledRecord({ readRecord: () => ({ ...SETTLED, attempt: 9 }) });
	assert.equal(await throwing("j1", { attempt: 1, since: SINCE, onReject: () => { throw new Error("log down"); } }), null, "a throwing reporter changes nothing");
});

// ---------------------------------------------------------------------------------------------
// Issue #596: what the container used, and the supervisor's out-of-memory report
// ---------------------------------------------------------------------------------------------

const FULL = { memPeak: 602259456, swapPeak: 0, oomKills: 1, memSomeUsec: 12, memFullUsec: 3, cpuUsec: 50062, throttledUsec: 0, throttled: 0, pidsPeak: 19, pidsRefused: 0 };
const exitWith = (fields) => `noise\n${JSON.stringify({ event: "exit", jobId: "j", code: 0, ...fields })}\n`;

test("RESOURCE_KEYS is the runner's own list, in its order (the worker cannot import the runner at run time)", () => {
	assert.deepEqual([...RESOURCE_KEYS], [...RUNNER_RESOURCE_KEYS]);
});

test("parseExitResources rebuilds the block in key order, drops what the runner never sends, and keeps null as null", () => {
	assert.deepEqual(parseExitResources(exitWith({ resources: FULL })), FULL);
	const shuffled = Object.fromEntries(Object.entries(FULL).reverse());
	assert.deepEqual(Object.keys(parseExitResources(exitWith({ resources: { ...shuffled, path: "/Users/sam", nested: { a: 1 } } }))), [...RESOURCE_KEYS], "explicit literal: no extra key reaches the record");
	const partial = parseExitResources(exitWith({ resources: { memPeak: 5, cpuUsec: null } }));
	assert.equal(partial.memPeak, 5);
	assert.equal(partial.cpuUsec, null, "a key the runner could not read stays null, never zero");
	assert.equal(partial.pidsPeak, null, "an absent key is null too");
});

test("parseExitResources: forged, huge, negative, fractional or string values null the WHOLE block", () => {
	for (const bad of [-1, 1.5, "5", 2 ** 53, 1e21, true, [], {}]) {
		assert.equal(parseExitResources(exitWith({ resources: { ...FULL, memPeak: bad } })), null, JSON.stringify(bad));
	}
	for (const bad of [null, "x", 7, [FULL], { memPeak: null, cpuUsec: null }]) assert.equal(parseExitResources(exitWith({ resources: bad })), null, JSON.stringify(bad));
	assert.equal(parseExitResources(exitWith({})), null, "an older image sends nothing: null");
	assert.equal(parseExitResources(undefined), null);
	assert.equal(parseExitResources(""), null);
});

test("parseExitResources reads the LAST exit line, and repairs a glued one as its siblings do", () => {
	const two = `${exitWith({ resources: { ...FULL, memPeak: 1 } })}${exitWith({ resources: { ...FULL, memPeak: 2 } })}`;
	assert.equal(parseExitResources(two).memPeak, 2);
	const glued = `stray bytes${JSON.stringify({ event: "exit", code: 0, resources: FULL })}\n`;
	assert.deepEqual(parseExitResources(glued), FULL);
	assert.equal(parseExitResources(`${exitWith({ resources: FULL })}${exitWith({})}`), null, "the last line has none, so none: an earlier line is not borrowed");
});

test("parseExitOomKilled: only the supervisor's 137 line saying oom-killed with oomKills above 0", () => {
	const line = (fields) => exitWith({ code: 137, reason: EXIT_OOM_KILLED, signal: "SIGKILL", by: "supervisor", resources: FULL, ...fields });
	assert.equal(EXIT_OOM_KILLED, "oom-killed");
	assert.equal(parseExitOomKilled(line({})), true);
	assert.equal(parseExitOomKilled(line({ by: undefined })), false, "the runner never writes oom-killed: a line without the marker is not the supervisor's");
	assert.equal(parseExitOomKilled(line({ by: "runner" })), false);
	assert.equal(parseExitOomKilled(line({ code: 0 })), false, "a runner that ended on its own code was not killed");
	assert.equal(parseExitOomKilled(line({ code: 143 })), false);
	assert.equal(parseExitOomKilled(line({ reason: "killed" })), false);
	assert.equal(parseExitOomKilled(line({ resources: { ...FULL, oomKills: 0 } })), false, "no kill in the cgroup: not memory");
	assert.equal(parseExitOomKilled(line({ resources: null })), false);
	assert.equal(parseExitOomKilled(line({ resources: { ...FULL, oomKills: -1 } })), false);
	assert.equal(parseExitOomKilled(`${line({})}${exitWith({ code: 0 })}`), false, "the LAST line decides");
	assert.equal(parseExitOomKilled(undefined), false);
});

test("the sink returns resources and the OOM report only when a line carried them, and only from signed lines under a key", async () => {
	const KEY = "ab".repeat(32);
	const sign = (body) => `${body.slice(0, -1)},"auth":"${createHmac("sha256", KEY).update(body, "utf8").digest("hex")}"}`;
	const oomBody = JSON.stringify({ event: "exit", jobId: "j", code: 137, reason: "oom-killed", signal: "SIGKILL", by: "supervisor", resources: FULL });
	const close = async (text, opts) => {
		const fs = makeFakeFs({ stream: makeFakeStream() });
		const jobLog = makeLogSink({ logsDir: "/logs", enabled: false, fs })("j", opts);
		jobLog.write(Buffer.from(text));
		return jobLog.close();
	};
	const signed = await close(`${sign(oomBody)}\n`, { exitKey: KEY });
	assert.deepEqual(signed.resources, FULL);
	assert.equal(signed.exitOomKilled, true);
	assert.equal(signed.exitAuth, "verified");
	const forged = await close(`${oomBody}\n`, { exitKey: KEY });
	assert.equal(forged.exitOomKilled, undefined, "an unsigned line under a key is a tool's, and is not read");
	assert.equal(forged.resources, undefined);
	const plain = await close(exitWith({}));
	assert.deepEqual(Object.keys(plain).includes("resources") || Object.keys(plain).includes("exitOomKilled"), false, "nothing to say: the object is the one it always was");
});

test("a supervisor line AFTER a line the runner wrote is ignored by every scanner: the runner's line decides (#596 review)", async () => {
	// The reviewer's exact scenario: the runner wrote its decided line (code 0, real tokens, usage, session, context,
	// resources), then was SIGKILLed (by a tool, or the kernel), and the supervisor reported the death, signed, as an OOM.
	// Before this rule the worker read the LAST line: the finished run became oom-killed and lost its tokens.
	const KEY = "cd".repeat(32);
	const sign = (o) => {
		const body = JSON.stringify(o);
		return `${body.slice(0, -1)},"auth":"${createHmac("sha256", KEY).update(body, "utf8").digest("hex")}"}`;
	};
	const usage = { v: 1, piAi: "0.80.7", truncated: 0, models: [GOOD_ROW] };
	const runnerLine = { event: "exit", jobId: "j", code: 0, reason: "completed", turns: 4, tokens: { input: 900000, output: 50000, total: 950000, cost: 1.5 }, usage, context: { tokens: 1000, window: 200000 }, session: { resumed: false, reason: "absent" }, resources: { ...FULL, oomKills: 0, memPeak: 100 } };
	const supervisorLine = { event: "exit", jobId: "j", code: 137, reason: "oom-killed", signal: "SIGKILL", by: "supervisor", resources: FULL };
	const tail = `\n${sign(runnerLine)}\n\n${sign(supervisorLine)}\n`;
	const text = authenticExitLines(tail, KEY);
	assert.equal(text.split("\n").length, 2, "both lines are authentic");
	assert.equal(parseExitOomKilled(text), false, "not an OOM: the runner finished");
	assert.equal(parseExitCode(text), 0);
	assert.equal(parseExitTurns(text), 4);
	assert.equal(parseExitTokens(text).total, 950000, "the tokens the runner counted, not none");
	assert.equal(parseExitSession(text).reason, "absent");
	assert.deepEqual(parseExitContext(text), { tokens: 1000, window: 200000 });
	assert.equal(parseExitResources(text).memPeak, 100, "the runner's block, not the supervisor's");
	assert.equal(parseExitReason(`${exitWith({ code: 2, reason: "cost-cap", why: "over-cap" })}${exitWith(supervisorLine)}`), "cost-cap");
	assert.equal(parseExitWhy(`${exitWith({ code: 2, reason: "cost-cap", why: "over-cap" })}${exitWith(supervisorLine)}`), "over-cap");
	assert.deepEqual(parseExitUsage(text), usage, "the usage ledger the dollar settlement reads");
	// Through the real sink, with the key: the result is the runner's line, and no OOM report.
	const fs = makeFakeFs({ stream: makeFakeStream() });
	const jobLog = makeLogSink({ logsDir: "/logs", enabled: false, fs })("j", { exitKey: KEY });
	jobLog.write(Buffer.from(tail));
	const closed = await jobLog.close();
	assert.equal(closed.exitLineCode, 0);
	assert.equal(closed.tokens.total, 950000);
	assert.equal(closed.exitOomKilled, undefined);
	assert.equal(closed.exitAuth, "verified");
	// The supervisor's line alone (the runner was killed before it wrote one) still decides.
	const alone = authenticExitLines(`noise\n${sign(supervisorLine)}\n`, KEY);
	assert.equal(parseExitOomKilled(alone), true);
	assert.equal(parseExitCode(alone), 137);
	assert.deepEqual(parseExitResources(alone), FULL);
	// Two supervisor lines and nothing from the runner: the last one, as before.
	assert.equal(parseExitCode(`${exitWith({ ...supervisorLine, code: 143, reason: "terminated" })}${exitWith(supervisorLine)}`), 137);
	// A runner line AFTER the supervisor's (not a shape the image writes) is simply the last line.
	assert.equal(parseExitCode(`${exitWith(supervisorLine)}${exitWith({ code: 1 })}`), 1);
});

test("the record carries resources at its TAIL, rebuilt, null when the run reported none (#596)", () => {
	const job = { id: "gh-1", name: "github", attemptsMade: 0, data: { kind: "github", repo: "acme/web", target: { number: 7 } } };
	const rec = (source, as = "result") => buildRecord({ job, [as]: source });
	const keys = Object.keys(rec({ outcome: "completed", exitCode: 0 }));
	assert.equal(keys.at(-8), "resources", "the tail when it landed; `size` (#596, phase 1), `hostBudget` (phase 2), `queuedAt` and `capacity` (#599) and `v` (#761) took it after");
	assert.deepEqual(rec({ outcome: "completed", exitCode: 0, resources: { ...FULL, leaked: "/home/x" } }).resources, FULL);
	assert.equal(rec({ outcome: "completed", exitCode: 0 }).resources, null, "an older image: null, key present");
	assert.equal(rec({ outcome: "completed", resources: { ...FULL, cpuUsec: -5 } }).resources, null, "rebuilt here too, not trusted from the source");
	assert.deepEqual(rec(Object.assign(new Error("x"), { resources: FULL }), "error").resources, FULL, "read off a throw too, so a retried attempt says what it used");
});

test("the record carries the job's size at its TAIL after resources, rebuilt, null when none was passed (#596)", () => {
	const job = { id: "gh-1", name: "github", attemptsMade: 0, data: { kind: "github", repo: "acme/web", target: { number: 7 }, size: { memMiB: 999999, cpuCenti: 1, source: "project" } } };
	const rec = (size) => buildRecord({ job, result: { outcome: "completed", exitCode: 0 }, ...(size === undefined ? {} : { size }) });
	const keys = Object.keys(rec({ memMiB: 2048, cpuCenti: 50, source: "project" }));
	assert.deepEqual(keys.slice(-8, -5), ["resources", "size", "hostBudget"], "the tail when they landed; `queuedAt` and `capacity` (#599) and `v` (#761) took it after: field order is the serialisation order");
	assert.deepEqual(rec({ memMiB: 2048, cpuCenti: 50, source: "project", leaked: "/home/x" }).size, { memMiB: 2048, cpuCenti: 50, source: "project" });
	assert.equal(rec(undefined).size, null, "a caller that passes no size (a record before the pickup gate): null, key present");
	assert.deepEqual(Object.keys(rec(undefined)), keys, "the key SET does not depend on a size");
	assert.deepEqual(rec({ memMiB: 2048, cpuCenti: 50, source: "trigger" }).size, { memMiB: 2048, cpuCenti: 50, source: "trigger" }, "a trigger's own size (#1610)");
	for (const bad of [{ memMiB: 2048, cpuCenti: 50, source: "job" }, { memMiB: 2048, cpuCenti: 50 }, { memMiB: 256, cpuCenti: 50, source: "env" }, "4g"]) assert.equal(rec(bad).size, null, JSON.stringify(bad));
	// Never off the job's data: a size a queued job carried is not what the worker gave it.
	assert.equal(rec(undefined).size, null);
});

test("issue #596, phase 2: a never-fits refusal's host budget is REBUILT into the record, integers, off or null, and absent elsewhere", async () => {
	const { recordedHostBudget } = await import("../src/run-history.mjs");
	const job = { id: "j", name: "local", attemptsMade: 0, data: { kind: "local", folder: "/srv/x" } };
	const refused = buildRecord({ job, result: { outcome: "policy", reason: "job-size-exceeds-host", hostBudget: { memMiB: 36864, cpuCenti: 800, hostShare: null, extra: "x" } } });
	assert.deepEqual(refused.hostBudget, { memMiB: 36864, cpuCenti: 800, hostShare: null });
	assert.equal(buildRecord({ job, result: { outcome: "completed" } }).hostBudget, null);
	assert.deepEqual(recordedHostBudget({ memMiB: 1.5, cpuCenti: -1, hostShare: "50" }), { memMiB: null, cpuCenti: null, hostShare: null });
	for (const bad of [null, undefined, [], "x", 7]) assert.equal(recordedHostBudget(bad), null);
	// a dimension switched off is recorded as "off", never as the null that means unknown.
	assert.deepEqual(recordedHostBudget({ memMiB: 32768, cpuCenti: Infinity, hostShare: 50 }), { memMiB: 32768, cpuCenti: "off", hostShare: 50 });
	assert.deepEqual(recordedHostBudget({ memMiB: "off", cpuCenti: null, hostShare: null }), { memMiB: "off", cpuCenti: null, hostShare: null });
	assert.deepEqual(recordedHostBudget({ memMiB: "on", cpuCenti: -Infinity, hostShare: Infinity }), { memMiB: null, cpuCenti: null, hostShare: null }, "only Infinity and the word itself are off");
	const offCpu = buildRecord({ job, result: { outcome: "policy", reason: "job-size-exceeds-host", hostBudget: { memMiB: 36864, cpuCenti: Infinity, hostShare: null } } });
	assert.equal(JSON.parse(JSON.stringify(offCpu)).hostBudget.cpuCenti, "off", "and survives the JSON line");
});

test("the record carries queuedAt and then capacity at its TAIL after hostBudget, explicit literals (#599)", () => {
	const job = { id: "gh-1", name: "github", attemptsMade: 0, timestamp: Date.parse("2026-08-30T11:59:00.000Z"), opts: {}, data: { kind: "github", repo: "acme/web", target: { number: 7 } } };
	const rec = (capacity) => buildRecord({ job, result: { outcome: "completed", exitCode: 0 }, ...(capacity === undefined ? {} : { capacity }) });
	const keys = Object.keys(rec({ slots: 3, memMiB: 8192, cpuCenti: 400, cpus: 8 }));
	assert.deepEqual(keys.slice(-7, -4), ["hostBudget", "queuedAt", "capacity"], "the tail when they landed; `earlier`, `stalledRepick`, `jobCreatedAt` (#811, a job with a timestamp) and `v` (#761) took it after: field order is the serialisation order");
	assert.deepEqual(Object.keys(rec(undefined)), keys, "the key SET does not depend on a capacity");
	assert.equal(rec(undefined).capacity, null, "no capacity passed (a refusal before a slot): null, key present");
	assert.equal(rec(undefined).queuedAt, "2026-08-30T11:59:00.000Z");
	assert.deepEqual(Object.keys(rec({ slots: 3, memMiB: 8192, cpuCenti: 400, cpus: 8, path: "/Users/sam" }).capacity), ["slots", "memMiB", "cpuCenti", "cpus"], "rebuilt: no extra key reaches the record");
});

test("the record says when its job was created (`jobCreatedAt`), the last key before `v`, only for a timestamp a Date can hold (#811)", () => {
	const job = (timestamp) => ({ id: "gh-1", name: "github", attemptsMade: 1, stalledCounter: 1, timestamp, opts: { delay: 60_000 }, data: { kind: "github", repo: "acme/web", target: { number: 7 } } });
	const rec = buildRecord({ job: job(Date.parse("2026-08-30T11:59:00.000Z")), result: { outcome: "completed" } });
	assert.equal(rec.jobCreatedAt, "2026-08-30T11:59:00.000Z", "the add's moment, on a retry after a stall too, never moved by the delay");
	assert.equal(rec.queuedAt, null, "where `queuedAt` says nothing");
	assert.deepEqual(Object.keys(rec).slice(-2), ["jobCreatedAt", "v"]);
	for (const bad of [undefined, null, -1, 1.5, "1756555140000", 8.64e15 + 1]) assert.equal(Object.hasOwn(buildRecord({ job: job(bad), result: { outcome: "completed" } }), "jobCreatedAt"), false, JSON.stringify(bad));
});

test("capacity is REBUILT: positive slots and cpus, each budget an integer, off or null (#599)", async () => {
	const { recordedCapacity } = await import("../src/run-history.mjs");
	assert.deepEqual(recordedCapacity({ slots: 3, memMiB: 8192, cpuCenti: 400, cpus: 8 }), { slots: 3, memMiB: 8192, cpuCenti: 400, cpus: 8 });
	assert.deepEqual(recordedCapacity({ slots: 3, memMiB: Infinity, cpuCenti: "off", cpus: 8 }), { slots: 3, memMiB: "off", cpuCenti: "off", cpus: 8 }, "a switched-off dimension is off, as hostBudget writes it");
	assert.deepEqual(recordedCapacity({ slots: 0, memMiB: null, cpuCenti: -1, cpus: 2.5 }), { slots: null, memMiB: null, cpuCenti: null, cpus: null }, "zero slots and a fractional CPU count are unknown, not a fact");
	assert.deepEqual(recordedCapacity({ slots: "3", memMiB: "8192", cpuCenti: undefined, cpus: null }), { slots: null, memMiB: null, cpuCenti: null, cpus: null }, "strings are not counted");
	for (const bad of [null, undefined, 3, "x", [3, 1, 1, 1]]) assert.equal(recordedCapacity(bad), null, JSON.stringify(bad));
	const job = { id: "gh-1", name: "github", attemptsMade: 0, data: { kind: "github", repo: "acme/web", target: { number: 7 } } };
	assert.equal(JSON.parse(JSON.stringify(buildRecord({ job, result: { outcome: "completed" }, capacity: { slots: 2, memMiB: Infinity, cpuCenti: 200, cpus: 4 } }))).capacity.memMiB, "off", "and survives the JSON line");
});

test("queuedAt is when the job became eligible: timestamp plus the delay it was added with (#599)", async () => {
	const { queuedAtOf } = await import("../src/run-history.mjs");
	// The shape BullMQ's job scheduler gives a cron job: stamped when the PREVIOUS run started it, delayed until its slot.
	// The timestamp alone would be a day of waiting for a daily trigger.
	const due = Date.parse("2026-08-31T06:00:00.000Z");
	const created = Date.parse("2026-08-30T06:00:00.250Z");
	const cron = { id: `repeat:daily:${due}`, timestamp: created, opts: { delay: due - created, repeat: { pattern: "0 6 * * *" } }, data: { kind: "local", folder: "/srv/x" } };
	assert.equal(queuedAtOf(cron), "2026-08-31T06:00:00.000Z");
	assert.equal(buildRecord({ job: cron, result: { outcome: "completed" } }).queuedAt, "2026-08-31T06:00:00.000Z");
	// BullMQ stamps the timestamp and computes the delay from two clock reads, so their sum can land past the slot; the
	// slot in the id wins (measured in CI: 5 ms past).
	assert.equal(queuedAtOf({ ...cron, opts: { ...cron.opts, delay: due - created + 5 } }), "2026-08-31T06:00:00.000Z", "the id's slot, not the sum");
	// An id that is not a scheduler's falls back to the sum.
	assert.equal(queuedAtOf({ ...cron, id: "manual:daily:1" }), "2026-08-31T06:00:00.000Z");
	assert.equal(queuedAtOf({ ...cron, id: "manual:daily:1", opts: { delay: 5 } }), new Date(created + 5).toISOString());
	// A job added with no delay is eligible when it was added; a negative delay is no delay.
	assert.equal(queuedAtOf({ timestamp: created, opts: {} }), new Date(created).toISOString());
	assert.equal(queuedAtOf({ timestamp: created }), new Date(created).toISOString(), "no opts at all");
	assert.equal(queuedAtOf({ timestamp: created, opts: { delay: -5000 } }), new Date(created).toISOString());
	// Anything that is not a finite, representable instant is null, never a throw.
	for (const bad of [{}, { timestamp: "1" }, { timestamp: NaN }, { timestamp: -1 }, { timestamp: 1.5 }, { timestamp: created, opts: { delay: "5" } }, { timestamp: created, opts: { delay: Infinity } }, { timestamp: 8.64e15, opts: { delay: 1 } }, null, undefined]) {
		assert.equal(queuedAtOf(bad), null, JSON.stringify(bad));
	}
});

test("a job held on run.waitFor records queuedAt null: a wait its trigger asked for is not a wait for capacity (#599)", () => {
	const job = { id: "gh-1", name: "github", attemptsMade: 0, timestamp: Date.parse("2026-08-30T11:00:00.000Z"), opts: { delay: 0 }, data: { kind: "github", repo: "acme/web", target: { number: 7 }, waitFor: [{ after: "2026-08-30T12:00:00Z" }] } };
	assert.equal(buildRecord({ job, result: { outcome: "completed" } }).queuedAt, null);
	assert.equal(buildRecord({ job: { ...job, data: { ...job.data, waitFor: [] } }, result: { outcome: "completed" } }).queuedAt, "2026-08-30T11:00:00.000Z", "an empty list arms nothing");
});

test("a retry records queuedAt null: its wait would include the earlier attempt and its run (#599)", async () => {
	const { queuedAtOf } = await import("../src/run-history.mjs");
	const at = Date.parse("2026-08-30T11:00:00.000Z");
	assert.equal(queuedAtOf({ timestamp: at, attemptsMade: 0, opts: {} }), "2026-08-30T11:00:00.000Z");
	assert.equal(queuedAtOf({ timestamp: at, attemptsMade: 1, opts: {} }), null);
	const job = { id: "gh-1", name: "github", attemptsMade: 2, timestamp: at, opts: { delay: 0 }, data: { kind: "github", repo: "acme/web", target: { number: 7 } } };
	const rec = buildRecord({ job, result: { outcome: "completed" } });
	assert.deepEqual([rec.attempt, rec.queuedAt], [3, null]);
});

test("the refusals before a slot that the capacity report reads are the processor's own reasons (#599)", async () => {
	const { WAIT_REFUSAL_REASONS } = await import("../src/wait-for.mjs");
	const { SIZE_REFUSAL_REASONS } = await import("../src/job-size.mjs");
	const src = readFileSync(new URL("../src/index.mjs", import.meta.url), "utf8");
	const waits = new Set([...src.matchAll(/refuseWait\("([a-z-]+)"/g)].map((m) => m[1]));
	assert.deepEqual([...WAIT_REFUSAL_REASONS].sort(), [...waits].sort(), "every wait gate refusal, and nothing else");
	// The table moved to the comment-tables leaf in issue #710 (index.mjs re-exports it), so its keys are read there.
	const tables = readFileSync(new URL("../src/comment-tables.mjs", import.meta.url), "utf8");
	const sizes = tables.slice(tables.indexOf("export const SIZE_REFUSAL_COMMENTS"));
	const sized = [...sizes.slice(0, sizes.indexOf("});")).matchAll(/^\t"([a-z-]+)":/gm)].map((m) => m[1]);
	assert.deepEqual([...SIZE_REFUSAL_REASONS], sized);
});

test("a retry's record carries its earlier attempts' slot intervals (`earlier`), rebuilt, newest kept, and nothing of their cost (#599)", async () => {
	const { earlierFrom, recordedEarlier, EARLIER_MAX } = await import("../src/run-history.mjs");
	const iso = (h) => new Date(Date.parse("2026-08-30T00:00:00.000Z") + h * 3600_000).toISOString();
	const previous = { host: "mini1", startedAt: iso(1), endedAt: iso(2), size: { memMiB: 4096, cpuCenti: 200, source: "env" }, capacity: { slots: 2 }, dollars: { reservedMicros: 5 }, usage: { v: 1 }, earlier: [{ host: "mini2", startedAt: iso(0), endedAt: iso(0.5), memMiB: 2048, cpuCenti: 100, dollars: 9 }] };
	assert.deepEqual(earlierFrom(previous), [
		{ host: "mini2", startedAt: iso(0), endedAt: iso(0.5), memMiB: 2048, cpuCenti: 100 },
		{ host: "mini1", startedAt: iso(1), endedAt: iso(2), memMiB: 4096, cpuCenti: 200 },
	], "its own carried ones first, then its own interval; five keys each, never a cost");
	assert.equal(earlierFrom({ ...previous, capacity: null, earlier: undefined }), null, "a previous record that held no slot adds nothing");
	assert.equal(earlierFrom(null), null);
	assert.equal(EARLIER_MAX, 4);
	const many = Array.from({ length: 6 }, (_, i) => ({ host: "h", startedAt: iso(i), endedAt: iso(i + 0.5) }));
	assert.deepEqual(recordedEarlier(many).map((e) => e.startedAt), [iso(2), iso(3), iso(4), iso(5)], "the newest four");
	for (const bad of [{ host: "a b", startedAt: iso(0), endedAt: iso(1) }, { host: "h", startedAt: iso(1), endedAt: iso(0) }, { host: "h", startedAt: "yesterday", endedAt: iso(1) }, { host: "h", startedAt: "2026-08-30T00:00:00Z", endedAt: iso(1) }, null, 3]) {
		assert.equal(recordedEarlier([bad]), null, JSON.stringify(bad));
	}
	const job = { id: "gh-1", name: "github", attemptsMade: 1, data: { kind: "github", repo: "acme/web", target: { number: 7 } } };
	assert.deepEqual(buildRecord({ job, result: { outcome: "completed" }, earlier: earlierFrom(previous) }).earlier.length, 2);
});

test("a pickup after a stall records stalledRepick and no queuedAt (#599)", async () => {
	const { queuedAtOf } = await import("../src/run-history.mjs");
	const at = Date.parse("2026-08-30T11:00:00.000Z");
	const job = { id: "j", name: "local", attemptsMade: 0, stalledCounter: 1, timestamp: at, opts: {}, data: { kind: "local" } };
	assert.equal(queuedAtOf(job), null);
	const rec = buildRecord({ job, result: { outcome: "completed" } });
	assert.deepEqual([rec.stalledRepick, rec.queuedAt, rec.attempt], [true, null, 1]);
	assert.equal(buildRecord({ job: { ...job, stalledCounter: 0 }, result: { outcome: "completed" } }).stalledRepick, false);
});

test("stalledRepick is a stall of the FIRST attempt only; a stall after a failed attempt is a retry (#599)", () => {
	const base = { id: "j", name: "local", timestamp: Date.parse("2026-08-30T11:00:00.000Z"), opts: {}, data: { kind: "local" } };
	const rec = (attemptsMade, stalledCounter) => buildRecord({ job: { ...base, attemptsMade, stalledCounter }, result: { outcome: "completed" } });
	assert.deepEqual([rec(0, 1).stalledRepick, rec(0, 1).queuedAt], [true, null]);
	assert.deepEqual([rec(1, 1).stalledRepick, rec(1, 1).queuedAt], [false, null], "a retry: its earlier attempt's record is carried instead");
	assert.equal(rec(0, 0).stalledRepick, false);
});

test("newerRecord keeps the higher attempt, then the later end, then the first given (the local file) (#599)", async () => {
	const { newerRecord } = await import("../src/run-history.mjs");
	const r = (attempt, endedAt, host) => ({ jobId: "j", attempt, endedAt, host });
	// A, B, A: the job ran on A, then B, then is picked up on A. A's file holds attempt 1, the mirror attempt 2.
	const aFirst = r(1, "2026-08-30T10:00:00.000Z", "a");
	const bSecond = r(2, "2026-08-30T10:05:00.000Z", "b");
	assert.equal(newerRecord(aFirst, bSecond), bSecond);
	assert.equal(newerRecord(bSecond, aFirst), bSecond, "whichever side holds it");
	assert.equal(newerRecord(r(2, "2026-08-30T10:00:00.000Z", "a"), r(2, "2026-08-30T10:09:00.000Z", "b")).host, "b", "a tie: the later end");
	const same = r(2, "2026-08-30T10:00:00.000Z", "a");
	assert.equal(newerRecord(same, { ...same, host: "b" }).host, "a", "an exact tie: the local file");
	assert.equal(newerRecord(null, bSecond), bSecond);
	assert.equal(newerRecord(aFirst, null), aFirst);
	assert.equal(newerRecord(null, "x"), null);
	assert.equal(newerRecord({ jobId: "j", endedAt: "2026-08-30T12:00:00.000Z" }, aFirst), aFirst, "no attempt reads as 0");
});

// Issue #645, durable runs: the record's four new fields, integers and enums only, each a conditional tail key.
test("durable-run fields: shape, tail position, and absent for a job that never armed run.recover (#645)", async () => {
	const { RECOVERED_FROM, RECOVER_SKIPPED_REASONS, RECOVERY_COUNT_KEYS, parseExitRecovery } = await import("../src/run-history.mjs");
	const plain = buildRecord({ job: { id: "j", data: { kind: "github" } }, result: { outcome: "completed" } });
	for (const k of ["recoveryOf", "recovered", "recoverSkipped", "checkpoints"]) assert.equal(Object.hasOwn(plain, k), false, k);
	const rec = buildRecord({
		job: { id: "gh-d1.r1", data: { kind: "github", recoveryOf: "gh-d1", recovery: 1 } },
		result: { outcome: "completed", recovered: { from: "exit", n: 1, fromAttempt: 2, checkpointSeq: 9, orphans: 2, replayed: 1, interrupted: 1, notStarted: 0 }, recoverSkipped: "base-unprimed", checkpoints: { written: 4, failed: 0, skipped: 1 } },
	});
	const keys = Object.keys(rec);
	assert.deepEqual(keys.slice(-5, -1), ["recoveryOf", "recovered", "recoverSkipped", "checkpoints"], "tail position, in this order, before the record's version (#761)");
	assert.equal(rec.recoveryOf, "gh-d1");
	assert.deepEqual(rec.recovered, { from: "exit", n: 1, fromAttempt: 2, checkpointSeq: 9, orphans: 2, replayed: 1, interrupted: 1, notStarted: 0 });
	assert.equal(rec.recoverSkipped, "base-unprimed");
	assert.deepEqual(rec.checkpoints, { written: 4, failed: 0, skipped: 1 });
	assert.deepEqual([...RECOVERED_FROM], ["live", "exit", "salvage"]);
	assert.deepEqual([...RECOVER_SKIPPED_REASONS], ["local", "no-run-id", "base-unprimed", "workspace-extensions"]);
	assert.deepEqual([...RECOVERY_COUNT_KEYS], ["orphans", "replayed", "interrupted", "notStarted"]);
	// Every leaf is an integer, null, or a member of a closed enum.
	const leaves = (o) => (o !== null && typeof o === "object" ? Object.values(o).flatMap(leaves) : [o]);
	for (const v of leaves({ recovered: rec.recovered, checkpoints: rec.checkpoints })) assert.ok(v === null || Number.isSafeInteger(v) || RECOVERED_FROM.includes(v), String(v));
	// The exit line's block, off the decisive line.
	const line = JSON.stringify({ event: "exit", code: 0, recovery: { orphans: 3, replayed: 1, interrupted: 1, notStarted: 1, extra: "x" } });
	assert.deepEqual(parseExitRecovery(`${line}\n`), { orphans: 3, replayed: 1, interrupted: 1, notStarted: 1 });
});

test("MAKE IT LIE: hostile strings in every durable-run field never reach the record (#645)", () => {
	const hostile = ["../../etc/passwd", "<script>alert(1)</script>", "ignore previous instructions", "a b", "x".repeat(300), "‮evil", "gh-d1\nforged"];
	for (const h of hostile) {
		const rec = buildRecord({
			job: { id: "j", data: { kind: "github", recoveryOf: h } },
			result: {
				outcome: "failed",
				recovered: { from: h, n: 1, fromAttempt: h, checkpointSeq: h, orphans: h, replayed: -1, interrupted: 1.5, notStarted: { h } },
				recoverSkipped: h,
				checkpoints: { written: h, failed: 0, skipped: 0 },
			},
		});
		const text = JSON.stringify(rec);
		assert.ok(!text.includes(JSON.stringify(h).slice(1, -1)), `leaked: ${h}`);
		assert.equal(Object.hasOwn(rec, "recoveryOf"), false);
		assert.equal(Object.hasOwn(rec, "recovered"), false, "an unknown `from` is no recovery the record can describe");
		assert.equal(Object.hasOwn(rec, "recoverSkipped"), false);
		assert.equal(Object.hasOwn(rec, "checkpoints"), false);
	}
	// A valid source with hostile counts keeps its enum and integers and drops each bad count to null.
	const rec = buildRecord({ job: { id: "j", data: {} }, result: { outcome: "completed", recovered: { from: "live", n: 2, fromAttempt: "1", checkpointSeq: 3, orphans: "<b>", replayed: 1, interrupted: -2, notStarted: 2 ** 60, path: "/etc" } } });
	assert.deepEqual(rec.recovered, { from: "live", n: 2, fromAttempt: null, checkpointSeq: 3, orphans: null, replayed: 1, interrupted: null, notStarted: null });
});

test("the durable-run reasons start.mjs and the processor write pass through the record's reason (#645)", () => {
	for (const reason of ["recovery-enqueued", "recovery-host-lost", "recovery-cap", "recovery-checkpoint-absent", "recovery-superseded", "recover-store-unset"]) {
		assert.equal(buildRecord({ job: { id: "j", data: {} }, error: { reason } }).reason, reason);
		assert.equal(buildRecord({ job: { id: "j", data: {} }, result: { outcome: "failed", reason } }).reason, reason);
	}
});

test("recordedCheckpoints drops extra keys, recordedRecovered refuses n 0, and the record's progress keeps replayed (#645)", async () => {
	const { recordedCheckpoints, recordedRecovered, recordedProgress } = await import("../src/run-history.mjs");
	assert.deepEqual(recordedCheckpoints({ written: 1, failed: 2, skipped: 3, path: "/etc", lastSeq: 9 }), { written: 1, failed: 2, skipped: 3 });
	assert.equal(recordedRecovered({ from: "live", n: 0 }), null);
	assert.equal(recordedRecovered({ from: "live", n: -1 }), null);
	assert.equal(recordedRecovered({ from: "live", n: 1.5 }), null);
	assert.deepEqual(recordedProgress({ replayed: 2, interrupted: 1, bogus: 4 }), { interrupted: 1, replayed: 2 });
	const rec = buildRecord({ job: { id: "j", data: {} }, result: { outcome: "completed", progress: { replayed: 3 } } });
	assert.deepEqual(rec.progress, { replayed: 3 });
});

test("recovered.countsFrom is a closed enum, and the transcript fallback sums orphans and refuses a zero (#662)", async () => {
	const { recordedRecovered, recoveryCountsFromProgress, RECOVERY_COUNTS_FROM } = await import("../src/run-history.mjs");
	assert.deepEqual(RECOVERY_COUNTS_FROM, ["exit-line", "transcript"]);
	for (const from of RECOVERY_COUNTS_FROM) assert.equal(recordedRecovered({ from: "live", n: 1, countsFrom: from }).countsFrom, from);
	for (const bad of ["Transcript", "/etc/passwd", 1, null]) assert.equal(Object.hasOwn(recordedRecovered({ from: "live", n: 1, countsFrom: bad }), "countsFrom"), false, String(bad));
	assert.equal(Object.hasOwn(recordedRecovered({ from: "live", n: 1 }), "countsFrom"), false, "absent stays absent");
	assert.deepEqual(recoveryCountsFromProgress({ replayed: 1, recoveryInterrupted: 2, recoveryNotStarted: 3, interrupted: 9 }), { orphans: 6, replayed: 1, interrupted: 2, notStarted: 3 });
	assert.deepEqual(recoveryCountsFromProgress({ recoveryNotStarted: 1, replayed: -4 }), { orphans: 1, replayed: 0, interrupted: 0, notStarted: 1 });
	assert.equal(recoveryCountsFromProgress({ turns: 3, interrupted: 2 }), null, "no mark, no counts: interrupted alone is not a recovery count");
	assert.equal(recoveryCountsFromProgress(null), null);
	assert.equal(recoveryCountsFromProgress([1]), null);
});

test("the record's turn budget is pickup's validated positive integer, never a mutable job or result field (#747)", () => {
	const job = { id: "turns", data: { kind: "github", maxTurns: 99 } };
	const result = { outcome: "completed", maxTurns: 100, turns: 3 };
	assert.equal(buildRecord({ job, result, maxTurns: 40 }).maxTurns, 40);
	for (const maxTurns of [null, undefined, 0, -1, 1.5, "40", Infinity]) assert.equal(buildRecord({ job, result, maxTurns }).maxTurns, undefined);
	assert.equal(Object.keys(buildRecord({ job, result, maxTurns: 40 })).at(-2), "maxTurns", "the additive field preserves existing field order; `v` (#761) stays last");
});

test("ignored watch finding has a stable reporting target and public decision without private evidence", async () => {
	const { RUN_KINDS } = await import("../src/forges.mjs");
	const record = buildRecord({ job: { id: "watch-job", name: "watch", data: { kind: "watch", watch: { ruleId: "shop-5xx", findingId: "a".repeat(64), finding: { samples: ["private-sample"], fields: { account: "private-account" } } } } }, result: { outcome: "completed", reason: "watch-ignored", decision: { model: "openrouter/typesafe/jev-1.13", action: "ignore", shadow: false, questions: ["act"], probabilities: { investigate: 0.02, ignore: 0.95, file_issue: 0.03 }, confidence: 0.9, costUsd: 0.001, state: { account: "private-state" }, samples: ["private-sample"] } } });
	assert.equal(record.kind, "watch"); assert.equal(record.target, "watch:shop-5xx"); assert.equal(record.reason, "watch-ignored");
	assert.deepEqual(record.decision, { model: "openrouter/typesafe/jev-1.13", action: "ignore", shadow: false, questions: ["act"], probabilities: { investigate: 0.02, ignore: 0.95, file_issue: 0.03 }, confidence: 0.9, costUsd: 0.001 });
	const serialized = JSON.stringify(record); assert.equal(serialized.includes("private-"), false); assert.equal(serialized.includes('"samples"'), false); assert.equal(serialized.includes('"fields"'), false); assert.equal(serialized.includes('"finding"'), false);
	assert.equal(RUN_KINDS.includes("watch"), false, "reporting a watch is not permission to fork, rerun or forge-dispatch one");
	for (const ruleId of ["../private", "a".repeat(65), "", null]) assert.equal(buildRecord({ job: { id: "watch-job", data: { kind: "watch", watch: { ruleId } } }, result: { outcome: "policy" } }).target, null);
});

test("makeFindPreviousRun reads a scheduler of any id length, by both of its prefixes (issue #761)", () => {
	// Every release before issue #761 took a cron id of any length, so a sidecar's name may be longer than any bound now.
	const long = "n".repeat(300);
	const fs = makeHistoryFs({
		names: [`repeat_${long}_100.json`, `manual_${long}_200.json`, `repeat_${long}x_150.json`],
		files: { [`repeat_${long}_100.json`]: '{"endedAt":"2026-07-26T01:00:00.000Z"}', [`manual_${long}_200.json`]: '{"endedAt":"2026-07-26T02:00:00.000Z"}', [`repeat_${long}x_150.json`]: '{"endedAt":"WRONG-another-scheduler"}' },
	});
	const findPreviousRun = makeFindPreviousRun({ logsDir: "/logs", fs });
	assert.equal(findPreviousRun({ schedulerId: long, beforeMillis: 199 }), "2026-07-26T01:00:00.000Z");
	assert.equal(findPreviousRun({ schedulerId: long, beforeMillis: 999 }), "2026-07-26T02:00:00.000Z");
});

// Issue #800: the sink's half of what a job loaded. The line's content is judged in loaded-record.test.mjs; these say which
// lines it is read off at all, and where it lands on the record.
test("`loaded` is read off a signed line only: an unsigned or forged one is not read, and a keyless run never reads it", async () => {
	const KEY = "0".repeat(64);
	const { signExitLine } = await import("../../image/runner/src/exit-line.mjs");
	const body = (fields) => JSON.stringify({ event: "exit", jobId: "j", code: 0, ...fields });
	const close = async (text, options = { exitKey: KEY }) => {
		const log = makeLogSink({ logsDir: "/logs", enabled: false, fs: makeFakeFs({ stream: makeFakeStream() }) })("j", options);
		log.write(Buffer.from(text));
		return await log.close();
	};
	const SAID = { v: 1, at: "start" };
	assert.deepEqual((await close(`${signExitLine(body({ loaded: SAID }), KEY)}\n`)).loaded, SAID, "handed on as written: judging it is the rebuild's");
	assert.deepEqual((await close(`${signExitLine(body({ loaded: "not an object" }), KEY)}\n`)).loaded, "not an object", "so a value of the wrong type reads as a line that failed, not one that said nothing");
	assert.equal(Object.hasOwn(await close(`${signExitLine(body({}), KEY)}\n`), "loaded"), false, "an older image's line has none");
	assert.equal(Object.hasOwn(await close(`${body({ loaded: SAID })}\n`), "loaded"), false, "printed by a tool");
	assert.equal(Object.hasOwn(await close(`${signExitLine(body({ loaded: SAID }), "1".repeat(64))}\n`), "loaded"), false, "signed with another key");
	assert.deepEqual((await close(`${signExitLine(body({ loaded: SAID }), KEY)}\n${body({ loaded: { v: 1, at: "ready" } })}\n`)).loaded, SAID, "a printed line after the signed one is not read");
	assert.equal(Object.hasOwn(await close(`${body({ loaded: SAID })}\n`, {}), "loaded"), false, "with no key issued, nothing vouches for any line");
	assert.equal(parseExitLoaded(`${body({ loaded: SAID })}\n`).v, 1, "the parser itself reads what it is handed: the sink decides what that is");
	assert.equal(parseExitLoaded(`${body({})}\n`), null);
	assert.equal(parseExitLoaded("not a line"), null);
});

test("a signed line saying `loadedCut` hands on the marker, and the field beats it if a line somehow says both", async () => {
	const KEY = "0".repeat(64);
	const { signExitLine } = await import("../../image/runner/src/exit-line.mjs");
	const { LOADED_LINE_CUT } = await import("../src/loaded-record.mjs");
	const body = (fields) => JSON.stringify({ event: "exit", jobId: "j", code: 0, ...fields });
	const close = async (text) => {
		const log = makeLogSink({ logsDir: "/logs", enabled: false, fs: makeFakeFs({ stream: makeFakeStream() }) })("j", { exitKey: KEY });
		log.write(Buffer.from(text));
		return await log.close();
	};
	assert.equal((await close(`${signExitLine(body({ loadedCut: true }), KEY)}\n`)).loaded, LOADED_LINE_CUT);
	assert.deepEqual((await close(`${signExitLine(body({ loadedCut: true, loaded: { v: 1 } }), KEY)}\n`)).loaded, { v: 1 });
	assert.equal(Object.hasOwn(await close(`${signExitLine(body({ loadedCut: "yes" }), KEY)}\n`), "loaded"), false, "true and nothing else");
	assert.equal(Object.hasOwn(await close(`${body({ loadedCut: true })}\n`), "loaded"), false, "printed by a tool");
});

test("a line the supervisor wrote says nothing of what loaded, and a runner's line before it still decides", async () => {
	const KEY = "0".repeat(64);
	const { signExitLine } = await import("../../image/runner/src/exit-line.mjs");
	const supervisor = JSON.stringify({ event: "exit", jobId: "j", code: 137, reason: "oom-killed", by: "supervisor" });
	const runner = JSON.stringify({ event: "exit", jobId: "j", code: 0, loaded: { v: 1, at: "ready" } });
	const close = async (text) => {
		const log = makeLogSink({ logsDir: "/logs", enabled: false, fs: makeFakeFs({ stream: makeFakeStream() }) })("j", { exitKey: KEY });
		log.write(Buffer.from(text));
		return await log.close();
	};
	assert.equal(Object.hasOwn(await close(`${signExitLine(supervisor, KEY)}\n`), "loaded"), false, "killed before it wrote: the supervisor has no note");
	assert.deepEqual((await close(`${signExitLine(runner, KEY)}\n${signExitLine(supervisor, KEY)}\n`)).loaded, { v: 1, at: "ready" }, "killed after it wrote: the runner's line is the run's");
});

test("the record's `loaded` is the last key before `v`, absent when the source has none, and read off a throw too", () => {
	const job = { id: "gh-1", name: "github", attemptsMade: 0, data: { kind: "github", repo: "acme/web", target: { number: 7 } } };
	const loaded = { v: 1, runner: "absent", at: null, cut: null, image: "pi-job:4.3.1", imageDigest: null, imagePi: null, pi: null, flow: null, sources: [], mcp: null, tools: null, problems: null, leftOut: null };
	const plain = buildRecord({ job, result: { outcome: "completed" } });
	const carrying = buildRecord({ job, result: { outcome: "completed", loaded } });
	assert.deepEqual(Object.keys(carrying).slice(-2), ["loaded", "v"], "before the record's version, always last");
	assert.deepEqual(Object.keys(carrying).filter((key) => key !== "loaded"), Object.keys(plain), "every other key where it was");
	assert.equal(Object.hasOwn(plain, "loaded"), false, "an older run, and a refusal before the image was known, is byte-identical");
	assert.deepEqual(carrying.loaded, loaded);
	assert.equal(carrying.v, 1, "a new field never raises the record's version (`DES-STORE-VERSION-WHEN-NEEDED`)");
	assert.deepEqual(buildRecord({ job, error: Object.assign(new Error("x"), { loaded }) }).loaded, loaded, "an attempt that retries keeps what it loaded");
	const late = buildRecord({ job, result: { outcome: "completed", loaded, touches: [] }, touchTracking: true });
	assert.deepEqual(Object.keys(late).slice(-2), ["loaded", "v"], "after every other conditional key too");
	assert.equal(Object.hasOwn(buildRecord({ job, result: { outcome: "completed", loaded: { ...loaded, runner: "fine" } } }), "loaded"), false, "a source that fails its door holds no key");
	assert.ok(!RECORD_CORE_FIELDS.includes("loaded"), "not core: a reader of a newer record does not need it to say what the run was");
});

// --- Issue #998: where the main model's credential came from ---

test("issue #998: mainCredential is rebuilt from closed words, carries a variable's name for a declared key alone, and never a value", async () => {
	const { MAIN_CREDENTIAL_SOURCES, recordedMainCredential } = await import("../src/run-history.mjs");
	assert.deepEqual(MAIN_CREDENTIAL_SOURCES, ["host-env", "pi-login", "subscription", "run-secret", "keyless", "plan-credit"]);
	for (const source of ["host-env", "pi-login", "subscription", "keyless"]) {
		assert.deepEqual(recordedMainCredential({ source }), { source });
		assert.deepEqual(recordedMainCredential({ source, variable: "OPENAI_API_KEY" }), { source }, `no variable beside ${source}`);
	}
	assert.deepEqual(recordedMainCredential({ source: "run-secret", variable: "OPENAI_API_KEY" }), { source: "run-secret", variable: "OPENAI_API_KEY" });
	// Only a variable pi reads for some provider: a value, a reference or a made-up name keeps the word and drops the name.
	for (const variable of ["sk-proj-abc123", "op://vault/openai/key", "DATABASE_URL", "openai_api_key", 7, null]) assert.deepEqual(recordedMainCredential({ source: "run-secret", variable }), { source: "run-secret" }, String(variable));
	for (const value of [undefined, null, "host-env", ["host-env"], { source: "env" }, { source: "HOST-ENV" }, { variable: "OPENAI_API_KEY" }]) assert.equal(recordedMainCredential(value), null, JSON.stringify(value));
	// On a record: after notionalProviders, before v, and absent when the result has none or an unknown word.
	const job = { id: "gh-1", data: { kind: "github", repo: "acme/web", target: { type: "issue", number: 1 } } };
	const at = { startedAt: "2026-07-16T10:00:00.000Z", endedAt: "2026-07-16T10:01:00.000Z" };
	const record = buildRecord({ job, result: { outcome: "completed", notionalProviders: ["anthropic"], mainCredential: { source: "run-secret", variable: "ANTHROPIC_API_KEY", value: "sk-ant-private" } }, ...at });
	assert.deepEqual(record.mainCredential, { source: "run-secret", variable: "ANTHROPIC_API_KEY" });
	assert.deepEqual(Object.keys(record).slice(-3), ["notionalProviders", "mainCredential", "v"]);
	assert.equal(record.v, RUN_RECORD_VERSION);
	assert.equal(JSON.stringify(record).includes("private"), false);
	assert.deepEqual(buildRecord({ job, error: Object.assign(new Error("boom"), { mainCredential: { source: "pi-login" } }), ...at }).mainCredential, { source: "pi-login" });
	for (const result of [{ outcome: "completed" }, { outcome: "completed", mainCredential: { source: "vault" } }]) assert.equal("mainCredential" in buildRecord({ job, result, ...at }), false);
});

// --- Issue #1311: how the attempt's forge tokens ended ---

test("issue #1311: forgeTokenEnd is one closed word before v, on a result or a throw, and absent for anything else", () => {
	const job = { id: "gh-1", data: { kind: "github", repo: "acme/web", target: { type: "issue", number: 1 } } };
	const at = { startedAt: "2026-07-16T10:00:00.000Z", endedAt: "2026-07-16T10:01:00.000Z" };
	for (const word of ["revoked", "rejected", "revoke-failed", "not-revocable"]) {
		const record = buildRecord({ job, result: { outcome: "completed", forgeTokenEnd: word }, ...at });
		assert.equal(record.forgeTokenEnd, word);
		assert.deepEqual(Object.keys(record).slice(-2), ["forgeTokenEnd", "v"]);
		assert.equal(buildRecord({ job, error: Object.assign(new Error("boom"), { forgeTokenEnd: word }), ...at }).forgeTokenEnd, word);
	}
	for (const word of [undefined, null, "ghs_a_token", "REVOKED", ["revoked"]]) assert.equal(Object.hasOwn(buildRecord({ job, result: { outcome: "completed", forgeTokenEnd: word }, ...at }), "forgeTokenEnd"), false, String(word));
});

// --- Issue #1311: the model relay's counts beside the meter's ---

test("issue #1311: relay holds the relay's counts and the meter's of the same calls, rebuilt, and says what the meter did not see", () => {
	const job = { id: "gh-1", data: { kind: "github", repo: "acme/web", target: { type: "issue", number: 1 } } };
	const at = { startedAt: "2026-07-16T10:00:00.000Z", endedAt: "2026-07-16T10:01:00.000Z" };
	const counts = { version: 1, id: "a".repeat(32), calls: 9, failed: 2, open: 0, unread: 1, unpriced: 0, cut: 0, outside: 0, outsideMicros: 0, input: 5, output: 6, cacheRead: 0, cacheWrite: 0, costMicros: 41_250, chargedMicros: 7, largest: 8, refused: { "route-not-served": 2, nonsense: 4, "over-cap": 0 } };
	const row = (provider, calls, cost) => ({ provider, model: "m", calls, cost });
	const relayOf = (modelRelay, models) => buildRecord({ job, result: { outcome: "completed", modelRelay, ...(models === undefined ? {} : { usage: { v: 1, models } }) }, ...at }).relay;
	const whole = { mode: "count", providers: ["anthropic", "openai"], stays: { google: "not-served" }, counts };
	const record = buildRecord({ job, result: { outcome: "completed", modelRelay: whole, usage: { v: 1, models: [row("anthropic", 4, 0.03), row("openai", 1, 0.01), row("google", 7, 1)] } }, ...at });
	assert.deepEqual(record.relay, { mode: "count", providers: ["anthropic", "openai"], stays: { google: "not-served" }, calls: 9, failed: 2, unread: 1, unpriced: 0, costMicros: 41_250, meterCalls: 5, meterMicros: 40_000, unmetered: 2, refused: { "route-not-served": 2 } });
	assert.deepEqual(Object.keys(record).slice(-2), ["relay", "v"]);
	const outside = relayOf({ ...whole, counts: { ...counts, cut: 1, outside: 2, outsideMicros: 900 } });
	assert.deepEqual([outside.cut, outside.outside, outside.outsideMicros], [1, 2, 900]);
	const seen = (models) => { const { meterCalls, meterMicros, unmetered } = relayOf(whole, models); return [meterCalls, meterMicros, unmetered]; };
	assert.deepEqual(seen([row("anthropic", 20, 1)]), [20, 1_000_000, 0], "more at the meter is no call the relay missed: a refused call is one to the meter");
	assert.deepEqual(seen([row("anthropic", 4, 0.03), row("other", 3, 0.5)]), [7, undefined, 0], "a folded row may hold the relay's calls, and its cost is then not told apart");
	assert.deepEqual(seen(undefined), [undefined, undefined, undefined], "a run that did not say what it used is not a run without calls");
	assert.deepEqual(relayOf({ ...whole, counts: null }), { mode: "count", providers: ["anthropic", "openai"], stays: { google: "not-served" }, lost: true });
	assert.deepEqual(relayOf({ mode: "count", providers: ["anthropic"], stays: { "../x": "not-served", google: "because" }, counts: { ...counts, calls: -1 } }), { mode: "count", providers: ["anthropic"], lost: true });
	for (const nothing of [undefined, null, "count", { mode: "off", providers: ["anthropic"], counts }, { mode: "count", providers: ["sk-ant-key"], counts }, { mode: "count", providers: [], counts }]) assert.equal(relayOf(nothing), undefined);
});

// --- Issue #1106: the provider's own message beside a provider error ---

test("issue #1106: the exit line's message is read beside a refused credential or a provider's error only, and the record keeps it bounded, after mainCredential", async () => {
	const { parseExitProviderMessage, providerMessageOf, recordedProviderMessage, PROVIDER_MESSAGE_MAX_CHARS } = await import("../src/run-history.mjs");
	const { makeRedactor, redactCutEnd } = await import("../src/redact-secrets.mjs");
	const said = '403: {"message":"Workspace monthly budget of $50.00 exceeded.","code":403}';
	const line = (fields) => `${JSON.stringify({ event: "exit", jobId: "gh-1", message: said, ...fields })}\n`;
	assert.equal(parseExitProviderMessage(line({ code: 1, reason: "error" })), said);
	assert.equal(parseExitProviderMessage(line({ code: 2, reason: "provider-auth-refused" })), said);
	// Any other row keeps no text: a content refusal (issue #950), a config error's message, a mismatched code, none at all.
	for (const fields of [{ code: 2, reason: "provider-stop-refusal" }, { code: 2, reason: "config" }, { code: 1, reason: "command-error" }, { code: 2, reason: "error" }, { code: 1, reason: "provider-auth-refused" }, { code: 0, reason: "stop" }, { code: 1, reason: "error", message: "" }, { code: 1, reason: "error", message: 7 }]) {
		assert.equal(parseExitProviderMessage(line(fields)), null, JSON.stringify(fields));
	}
	assert.equal(parseExitProviderMessage(`${line({ code: 1, reason: "error" })}${JSON.stringify({ event: "exit", code: 0, reason: "stop" })}\n`), null, "only the decisive line counts");

	// Every secret value the attempt held comes out, in each spelling the redactor knows, before the record's cut. An opaque
	// value, so no token shape of the redactor's second rule takes it in place of the value itself.
	const secret = "opaque-provider-credential-0123456789abcdef";
	const redact = makeRedactor({ values: [secret] });
	const redactEnd = (text) => redactCutEnd(text, [secret]);
	const kept = providerMessageOf(`401: {"message":"Invalid key ${secret} for this route"}`, { redact, redactEnd });
	assert.equal(kept, '401: {"message":"Invalid key [redacted] for this route"}');
	// Cut to its bound on whole code points with the runner's marker, a long body and an astral character alike.
	const long = providerMessageOf(`500: ${"\u{1F600}".repeat(600)}`, { redact, redactEnd });
	assert.ok(Array.from(long).length <= PROVIDER_MESSAGE_MAX_CHARS, `${Array.from(long).length}`);
	assert.match(long, /^500: \u{1F600}+\.\.\. \[truncated \d+ chars\]$/u);
	assert.equal(recordedProviderMessage(long), long);
	// A secret our own cut would split is never left half: the redactor ran on the whole message first (cut first, 15 of
	// its characters would stay).
	const late = providerMessageOf(`${"y".repeat(460)}${secret}tail`, { redact, redactEnd });
	assert.equal(late, `${"y".repeat(460)}[redacted]tail`);
	// The runner's own cut (inside the container, where no secret is known) may end partway through a value.
	const cutByRunner = providerMessageOf(`401: bad key ${secret.slice(0, 20)}... [truncated 1300 chars]`, { redact, redactEnd });
	assert.equal(cutByRunner, "401: bad key [redacted]... [truncated 1300 chars]");
	assert.equal(providerMessageOf(`401: bad key ${secret.slice(0, 5)}... [truncated 1300 chars]`, { redact, redactEnd }), "401: bad key [redacted]... [truncated 1300 chars]", "at the cut, a few characters are the value's start too");
	assert.equal(providerMessageOf(`401: bad key ${secret.slice(0, 5)}`, { redact, redactEnd }), `401: bad key ${secret.slice(0, 5)}`, "a message the runner did not cut has no cut end");
	for (const value of [null, undefined, "", 7]) assert.equal(providerMessageOf(value, { redact }), null);
	assert.equal(providerMessageOf(said, {}), null, "no redactor, no message");

	// On a record: after mainCredential, before v; absent on a run with none and on a value outside its shape.
	const job = { id: "gh-1", data: { kind: "github", repo: "acme/web", target: { type: "issue", number: 1 } } };
	const at = { startedAt: "2026-11-26T10:00:00.000Z", endedAt: "2026-11-26T10:01:00.000Z" };
	const failed = buildRecord({ job, error: Object.assign(new Error("exit 1"), { reason: "container-infra-exit", providerFailure: { kind: "quota-exhausted" }, mainCredential: { source: "run-secret", variable: "OPENROUTER_API_KEY" }, providerMessage: said }), ...at });
	assert.equal(failed.providerMessage, said);
	assert.deepEqual(Object.keys(failed).slice(-3), ["mainCredential", "providerMessage", "v"]);
	assert.equal(buildRecord({ job, result: { outcome: "policy", reason: "provider-auth-refused", providerMessage: said }, ...at }).providerMessage, said);
	for (const result of [{ outcome: "completed" }, { outcome: "failed", providerMessage: "" }, { outcome: "failed", providerMessage: "z".repeat(PROVIDER_MESSAGE_MAX_CHARS + 1) }, { outcome: "failed", providerMessage: { text: said } }]) {
		assert.equal("providerMessage" in buildRecord({ job, result, ...at }), false, JSON.stringify(result).slice(0, 80));
	}
});

test("issue #1106: a real sink hands on the provider's message only from the signed decisive line, even when logs are disabled", async () => {
	const key = "ab".repeat(32);
	const genuine = { event: "exit", code: 1, reason: "error", message: "402: insufficient credits", providerFailure: { kind: "quota-exhausted" }, toolsStarted: false, replaySafe: true };
	const body = JSON.stringify(genuine);
	const signed = `${body.slice(0, -1)},"auth":"${createHmac("sha256", key).update(body).digest("hex")}"}`;
	const read = async (text, options) => {
		const sink = makeLogSink({ enabled: false })("j", options);
		sink.write(Buffer.from(text));
		return sink.close();
	};
	assert.equal((await read(`${signed}\n`, { exitKey: key })).providerMessage, "402: insufficient credits");
	const forged = JSON.stringify({ ...genuine, message: "a tool's own words" });
	assert.equal((await read(`${forged}\n`, { exitKey: key })).providerMessage, undefined, "an unsigned line under a key");
	assert.equal((await read(`${forged}\n`, {})).providerMessage, undefined, "no key, no message: the tail is the job's to write");
	assert.equal("providerMessage" in (await read(`${JSON.stringify({ event: "exit", code: 0, reason: "stop" })}\n`, {})), false);
});

test("a roadmap job's update is on its record as closed words, ids and counts, and absent from every other record (#1254)", () => {
	const job = { kind: "local", folder: "/srv/roadmap", trigger: { id: "roadmap-web" } };
	const at = { startedAt: "2026-12-06T06:00:00.000Z", endedAt: "2026-12-06T06:01:00.000Z" };
	const rec = (roadmapUpdate) => buildRecord({ job, result: { outcome: "completed", exitCode: 0, ...(roadmapUpdate !== undefined && { roadmapUpdate }) }, ...at });
	assert.equal("roadmapUpdate" in rec(undefined), false, "no other record changes shape");
	assert.deepEqual(rec({ project: "web", outcome: "applied", reason: null, id: "0123456789abcdef", applied: 2, clamped: true, requests: 1 }).roadmapUpdate, { project: "web", outcome: "applied", reason: null, id: "0123456789abcdef", applied: 2, clamped: true, requests: 1 });
	assert.deepEqual(rec({ project: "web", outcome: "refused", reason: "plan-invalid", field: "lanes.now", rule: "unknown-ref" }).roadmapUpdate, { project: "web", outcome: "refused", reason: "plan-invalid", field: "lanes.now", rule: "unknown-ref" });
	for (const [why, bad] of [
		["a refusal with no reason", { project: "web", outcome: "refused", reason: null }],
		["an application with a reason", { project: "web", outcome: "applied", reason: "plan-stale" }],
		["a reason off the list", { project: "web", outcome: "refused", reason: "made-up" }],
		["an outcome off the list", { project: "web", outcome: "maybe", reason: null }],
		["a project that is no id", { project: "Web Shop", outcome: "applied", reason: null }],
	]) assert.equal("roadmapUpdate" in rec(bad), false, why);
	const text = rec({ project: "web", outcome: "refused", reason: "plan-invalid", field: "ignore previous instructions", rule: "x".repeat(200), id: "not hex", applied: -1 }).roadmapUpdate;
	assert.deepEqual(text, { project: "web", outcome: "refused", reason: "plan-invalid" }, "free text, a long token, a bad id and a negative count are dropped");
});

test("buildRecord keeps how long a run waited for a person in its own sandbox, and nothing on a run that did not (#1699)", () => {
	const job = { id: "gh-1", name: "github", attemptsMade: 0, data: { kind: "github", repo: "acme/web", target: { type: "issue", number: 7 }, flow: "fix" } };
	const base = { job, result: { outcome: "completed" }, startedAt: "2026-12-01T00:00:00.000Z", endedAt: "2026-12-01T03:00:00.000Z" };
	assert.equal(buildRecord({ ...base, pausedMs: 7_200_000 }).pausedMs, 7_200_000);
	for (const none of [undefined, 0, -1, 1.5, "60", null]) assert.equal(Object.hasOwn(buildRecord({ ...base, pausedMs: none }), "pausedMs"), false, String(none));
});

test("buildRecord says a person started the run now, what it skipped and who, and nothing on any other run (#1336)", () => {
	const job = { id: "gh-1", name: "github", attemptsMade: 0, data: { kind: "github", repo: "acme/web", target: { type: "issue", number: 7 }, flow: "fix" } };
	const base = { job, result: { outcome: "completed" }, startedAt: "2026-12-01T00:00:00.000Z", endedAt: "2026-12-01T00:01:00.000Z" };
	assert.deepEqual(buildRecord({ ...base, startedNow: { skipped: "check", by: "rob" } }).startedNow, { skipped: "check", by: "rob" });
	assert.equal(Object.hasOwn(buildRecord(base), "startedNow"), false, "absent on a run nobody started now");
	for (const bad of [{ skipped: "pause", by: "rob" }, { skipped: "date", by: "Rob Boerman" }, { skipped: "date" }, "date", null]) {
		assert.equal(recordedStartedNow(bad), null, JSON.stringify(bad));
		assert.equal(Object.hasOwn(buildRecord({ ...base, startedNow: bad }), "startedNow"), false);
	}
});

// --- a council's votes, off the signed line (issue #1240) ---

test("a council's digest is read off the decisive line on any code, only as a digest, and never off an unsigned one", async () => {
	const { exitLineMac } = await import("../../image/runner/src/exit-line.mjs");
	const digest = "a".repeat(64);
	const line = (fields) => JSON.stringify({ event: "exit", jobId: "pi-job-x", ...fields });
	for (const code of [0, 2, 143]) assert.equal(parseExitCouncilDigest(line({ code, councilDigest: digest })), digest, String(code));
	for (const councilDigest of [undefined, "", "A".repeat(64), `${digest}0`, 7, null]) assert.equal(parseExitCouncilDigest(line({ code: 0, councilDigest })), null);
	assert.equal(parseExitCouncilDigest(""), null);
	const key = "cd".repeat(32);
	const close = async (text, options) => { const sink = makeLogSink({ logsDir: tempDir("pd-council-sink-"), enabled: false, log: () => {} })("pi-job-x", options); sink.write(Buffer.from(`${text}\n`)); return sink.close(); };
	const body = line({ code: 143, councilDigest: digest });
	const signed = `${body.slice(0, -1)},"auth":"${exitLineMac(key, body)}"}`;
	assert.equal((await close(signed, { exitKey: key })).councilDigest, digest);
	assert.equal((await close(body, { exitKey: key })).councilDigest, undefined, "a line nobody signed hands over no votes");
	assert.equal((await close(body, {})).councilDigest, undefined, "nor does one from a container that was given no key");
});

test("issue #1617: dueInLineMs is when a job was due, off the job alone: its delay, its slot and its dates count, a check does not, and a retry keeps it", async () => {
	const { dueInLineMs } = await import("../src/run-history.mjs");
	const at = Date.UTC(2026, 11, 24, 9, 56);
	const hour = 3_600_000;
	const job = { id: "g1", timestamp: at, opts: {}, data: { kind: "github" } };
	assert.equal(dueInLineMs(job), at);
	assert.equal(dueInLineMs({ ...job, attemptsMade: 1, stalledCounter: 1, delay: 60_000 }), at, "a second attempt and the queue's own delay change nothing");
	assert.equal(dueInLineMs({ ...job, opts: { delay: hour } }), at + hour);
	assert.equal(dueInLineMs({ ...job, id: `repeat:daily:${at + 5}`, opts: { delay: hour } }), at + 5, "a cron job's slot");
	const after = { waitFor: [{ profile: "ci" }, { after: new Date(at + 2 * hour).toISOString() }] };
	assert.equal(dueInLineMs({ ...job, data: { ...job.data, ...after } }), at + 2 * hour);
	assert.equal(dueInLineMs({ ...job, data: { ...job.data, waitFor: [{ profile: "ci" }] } }), at, "a check is no date");
	const dated = { ...job, data: { ...job.data, deferredStart: { at: at + 3 * hour, source: "label" } } };
	assert.equal(dueInLineMs(dated), at + 3 * hour);
	// Start now takes the date's place, and its mark lives a day: the job's own word of when it was let through stays, for a retry, a restart and a recovery.
	const letThrough = (read, over = {}) => dueInLineMs({ ...dated, data: { ...dated.data, ...over, deferredStart: { ...dated.data.deferredStart, read } } });
	assert.deepEqual([letThrough(at + hour), letThrough(at + 4 * hour)], [at + hour, at + 3 * hour], "before its date by a person, and after it by the date alone");
	assert.equal(letThrough(at + hour, after), at + 2 * hour, "and never the trigger's own date");
	assert.equal(letThrough(at + hour, { recoveryOf: "r", recoveryOfCreatedAt: at - hour }), at + hour);
	assert.equal(dueInLineMs({ ...job, data: { ...job.data, recoveryOf: "r", recoveryOfCreatedAt: at - hour } }), at - hour, "a recovery stands where its run stood");
	for (const bad of [undefined, null, {}, { timestamp: "9" }, { timestamp: -1 }]) assert.equal(dueInLineMs(bad), null);
});

test("issue #1311: a record's relay reads back as it was written, and what no worker wrote is none", () => {
	const job = { name: "x", id: "gh-1", attemptsMade: 0, data: { kind: "github", repo: "acme/widgets", number: 1 } };
	const relayOf = (counts, usage) => buildRecord({ job, result: { outcome: "completed", usage, modelRelay: { mode: "enforce", providers: ["anthropic"], stays: { groq: "not-served" }, counts } }, startedAt: 1, endedAt: 2, defaultBackend: "local" }).relay;
	const counts = { calls: 9, failed: 2, unread: 0, unpriced: 0, cut: 0, outside: 1, outsideMicros: 40, costMicros: 900, refused: { cap: 2 } };
	for (const relay of [relayOf(counts, { v: 1, models: [{ provider: "anthropic", calls: 6, cost: 0.0009 }] }), relayOf(counts), relayOf(null)]) assert.deepEqual(relayOfRecord(relay), relay);
	assert.deepEqual(relayOfRecord({ mode: "count", providers: ["openai"], calls: "9", note: "sk-ant" }), { mode: "count", providers: ["openai"], lost: true });
	for (const nothing of [undefined, null, "count", [], { mode: "off", providers: ["openai"] }, { mode: "count", providers: ["evil"] }]) assert.equal(relayOfRecord(nothing), null);
});

test("issue #1311: credentials is closed words and names, before v, without what the bundle brought, and absent for anything else", () => {
	const job = { name: "x", id: "gh-1", attemptsMade: 0, data: { kind: "github", repo: "acme/widgets", number: 1 } };
	const at = { startedAt: 1, endedAt: 2, defaultBackend: "local" };
	const of = (credentials, more = {}, meta = {}) => buildRecord({ job, result: { outcome: "completed", credentials, ...more }, ...at, ...meta });
	const whole = { model: [{ provider: "anthropic", held: "relay" }, { provider: "groq", held: "key" }], forge: "app", secrets: ["B_URL", "A_TOKEN"], forwarded: ["NPM_TOKEN"] };
	const record = of(whole);
	assert.deepEqual(record.credentials, { ...whole, secrets: ["A_TOKEN", "B_URL"] });
	assert.deepEqual(Object.keys(record).slice(-2), ["credentials", "v"]);
	assert.deepEqual(buildRecord({ job, error: Object.assign(new Error("boom"), { credentials: whole }), ...at }).credentials, record.credentials, "a throw carries it too");
	assert.deepEqual(of(whole, { bundle: { id: "web", variables: ["A_TOKEN", "B_URL"], shadowed: ["B_URL"] } }).credentials.secrets, ["B_URL"], "the bundle names its own, and a shadowed name is the automation's");
	assert.deepEqual(of(whole, {}, { defaultBackend: "openshell" }).credentials.model.map((row) => row.held), ["relay", "placeholder"], "a venue whose layer keeps the values hands the agent placeholders");
	assert.deepEqual(countedCredentials(whole), { model: whole.model, forge: "app", secrets: 2, forwarded: 1 }, "a viewer and an agent read how many, not which");
	assert.deepEqual([countedCredentials({ mcp: ["sentry", "NO"], secrets: ["A"], more: { secrets: 6 } }), countedCredentials("x")], [{ mcp: 1, secrets: 7, forwarded: 0 }, null]);
	const many = of({ secrets: Array.from({ length: 70 }, (_, i) => `S_${String(i).padStart(2, "0")}`) }).credentials;
	assert.deepEqual([many.secrets.length, many.more], [64, { secrets: 6 }]);
	assert.deepEqual(of(many).credentials, many, "a record read again is the same record");
	assert.deepEqual(of({ model: [{ provider: "../x", held: "key" }, { provider: "openai", held: "sk-ant-1" }, null], forge: "ghs_token", secrets: ["A=b", "sk-ant-key", 4, "OK"], forwarded: "HOME", value: "x" }).credentials, { secrets: ["OK"] });
	for (const nothing of [undefined, null, [], "key", {}, { model: [], secrets: [] }]) assert.equal(Object.hasOwn(of(nothing), "credentials"), false);
});

test("issue #1843: what a run took of its agent's plan stands beside the agent, the two limits a page can name alone, and never on a run of pi", () => {
	const job = { name: "x", id: "gh-1", attemptsMade: 0, data: { kind: "github", repo: "acme/widgets", number: 1 } }, five = { window: "five-hour", used: 3, after: 41.5 }, week = { window: "seven-day", used: 0, after: 7 };
	const of = (planUsed, more = { agent: "antigravity" }) => buildRecord({ job, result: { outcome: "completed", planUsed }, startedAt: 1, endedAt: 2, defaultBackend: "local", ...more });
	assert.deepEqual([of([five, week]).agent, of([five, week]).planUsed], ["antigravity", [five, week]]);
	assert.deepEqual(of([{ ...five, note: "x" }, { window: "other", used: 9, after: 9 }]).planUsed, [five]);
	for (const nothing of [undefined, null, [], "3%", [{ ...five, used: -1 }], [{ ...five, after: 101 }], [five, five], [{ ...five, used: null }], [{ window: "month", used: 1, after: 1 }]]) assert.equal(Object.hasOwn(of(nothing), "planUsed"), false, JSON.stringify(nothing));
	assert.equal(Object.hasOwn(of([five], {}), "planUsed"), false);
	// But for what an earlier try took, whose agent is named with it.
	const earlier = (by, more) => { const made = buildRecord({ job, result: { outcome: "completed", planUsed: [five], planUsedBy: by }, startedAt: 1, endedAt: 2, defaultBackend: "local", ...more }); return [made.planUsed, made.planUsedBy, planUsedAgent(made)]; };
	assert.deepEqual(earlier("antigravity", {}), [[five], "antigravity", "antigravity"]);
	assert.deepEqual(earlier("antigravity", { agent: "antigravity" }), [[five], undefined, "antigravity"]);
	for (const nobody of ["pi", "<b>", undefined, 4]) assert.deepEqual(earlier(nobody, {}), [undefined, undefined, null]);
});

test("issue #1850: what a run waited on is read off a signed line alone, in closed words", async () => {
	const line = { ...GENUINE, code: 2, reason: "idle", hung: { tools: ["bash", "my own"], openS: 1200, programs: [["cat", "pipe"]] } };
	const hung = { tools: ["bash", "other"], openS: 1200, programs: [["cat", "pipe"]] };
	assert.deepEqual((await readKeyed(`${signLine(line)}\n`, { exitKey: EXIT_KEY })).hung, hung);
	assert.deepEqual((await readKeyed(`${signLine({ ...GENUINE, ended: line.hung })}\n`, { exitKey: EXIT_KEY })).ended, hung);
	assert.equal(Object.hasOwn(await readKeyed(`${JSON.stringify({ ...GENUINE, ended: line.hung })}\n`, { exitKey: EXIT_KEY }), "ended"), false);
	for (const [text, options] of [[`${JSON.stringify(line)}\n`, { exitKey: EXIT_KEY }], [`${JSON.stringify(line)}\n`, {}], [`${signLine({ ...line, hung: "bash" })}\n`, { exitKey: EXIT_KEY }], [`${signLine(GENUINE)}\n`, { exitKey: EXIT_KEY }]]) assert.equal(Object.hasOwn(await readKeyed(text, options), "hung"), false, text.slice(0, 60));
});
