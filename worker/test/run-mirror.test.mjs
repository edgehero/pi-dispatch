import assert from "node:assert/strict";
import { test } from "node:test";
import { UNREADABLE_RECORD } from "../src/run-history.mjs";
import { MIRROR_MAX_DAYS, PRUNE_SCRIPT, RUNS_HORIZON, RUNS_INDEX, RUNS_SINCE, TRIM_SCRIPT, UNREAD_RECORD, hostsIn, makeRunMirror, mergeRuns, mirrorWindowMs, readMirroredPage, readMirroredRecord, readMirroredRuns, runRecordKey } from "../src/run-mirror.mjs";

const DAY = 24 * 60 * 60 * 1000;

// Every fixture in this file is dated 2026-08-30, and the writer trims its own index by AGE against
// its own clock immediately after adding to it. A mirror built on the default `Date.now` therefore
// deletes the member it just wrote, the moment the wall clock passes the retention window past the
// fixture date -- which is exactly what happened seven days after this file was written, in CI, on a
// tree nobody had touched (issue #284). So the clock is pinned to the fixtures rather than the
// fixtures being chased to the clock: these tests describe an instant, not a distance from today.
const AT = Date.parse("2026-08-30T12:00:00.000Z");
const anchored = (opts) => makeRunMirror({ now: () => AT, ...opts });

// A Valkey with real ZSET-and-string semantics for the handful of commands this uses. The ordering IS the
// mechanism under test, so a fake that only records calls would prove nothing.
function fakeRedis({ fail = false, hang = false } = {}) {
	const strings = new Map();
	const zset = new Map(); // member -> score
	const horizon = new Map(); // RUNS_HORIZON's member -> score
	const since = { value: null }; // RUNS_SINCE: { at, member } or null
	const calls = [];
	const guard = () => {
		if (fail) throw new Error("ECONNREFUSED");
		if (hang) return new Promise(() => {});
		return null;
	};
	return {
		strings,
		zset,
		calls,
		async set(k, v, _px, ms) {
			await guard();
			calls.push(["set", k]);
			strings.set(k, { v, expiresIn: ms });
		},
		horizon,
		since,
		async zadd(k, ...args) {
			await guard();
			// The horizon is its own key, written `ZADD runs:horizon GT <score> trim`: raised only, never lowered.
			if (k === RUNS_HORIZON) {
				// Redis semantics: `GT` only ever raises an existing score; without it, ZADD sets whatever it is given.
				const gt = args[0] === "GT";
				const [score, member] = gt ? args.slice(1) : args;
				calls.push(["zadd-horizon", ...args]);
				if (!gt || !horizon.has(member) || score > horizon.get(member)) horizon.set(member, score);
				return;
			}
			const [score, member] = args;
			calls.push(["zadd", member]);
			zset.set(member, score);
		},
		async zremrangebyscore(_k, _min, max) {
			await guard();
			const cut = Number(String(max).replace("(", ""));
			let n = 0;
			for (const [m, s] of zset) if (s < cut) (zset.delete(m), n++);
			return n;
		},
		async zremrangebyrank(_k, _start, stop) {
			await guard();
			// Redis semantics: rank 0 is the LOWEST score. `stop` negative counts from the end.
			const sorted = [...zset.entries()].sort((a, b) => a[1] - b[1]);
			const end = stop < 0 ? sorted.length + stop : stop;
			let n = 0;
			for (let i = 0; i <= end && i < sorted.length; i++) (zset.delete(sorted[i][0]), n++);
			return n;
		},
		// `TRIM_SCRIPT` and `PRUNE_SCRIPT`, done step for step on this fake's maps (the real scripts run against Valkey in
		// run-mirror.integration.test.mjs): the start checked and set from the index before the write (a new index starts
		// at the write, one whose start's member is gone at its oldest run), the member, the two trims, the horizon raised
		// by GT only when one removed something, and a trusted start handed on when its member is removed.
		async eval(script, nkeys, index, horizonKey, sinceKey, ...argv) {
			await guard();
			assert.deepEqual([nkeys, index, horizonKey, sinceKey], [3, RUNS_INDEX, RUNS_HORIZON, RUNS_SINCE]);
			const sorted = () => [...zset.entries()].sort((a, b) => a[1] - b[1] || (a[0] < b[0] ? -1 : 1));
			const held = () => since.value !== null && zset.has(since.value.member);
			const handOn = () => {
				const first = sorted()[0];
				since.value = first ? { ...since.value, member: first[0] } : null;
			};
			if (script === PRUNE_SCRIPT) {
				const [ttl, member, ...ids] = argv;
				const was = held();
				let top = null;
				for (const id of ids) {
					if (!zset.has(id)) continue;
					top = Math.max(top ?? -Infinity, zset.get(id));
					zset.delete(id);
				}
				calls.push(["prune", ...ids]);
				if (top !== null) {
					await this.zadd(horizonKey, "GT", top, member);
					calls.push(["pexpire", horizonKey, Number(ttl)]);
					if (was && !held()) handOn();
				}
				return top === null ? null : String(top);
			}
			assert.equal(script, TRIM_SCRIPT);
			const [cutoff, cap, ttl, member, score, id, writtenMs] = argv;
			calls.push(["eval", Number(cutoff), Number(cap), Number(ttl)]);
			const before = sorted()[0];
			if (before === undefined) since.value = { at: Number(writtenMs), member: id };
			else if (!held()) since.value = { at: before[1], member: before[0] };
			await this.zadd(index, score, id);
			calls.push(["pexpire", sinceKey, Number(ttl)]);
			const byAge = await this.zremrangebyscore(index, "-inf", `(${cutoff}`);
			const byCount = await this.zremrangebyrank(index, 0, -Number(cap) - 1);
			let h = byAge > 0 ? Number(cutoff) : null;
			if (byCount > 0) {
				const oldest = [...zset.values()].sort((a, b) => a - b)[0];
				if (oldest !== undefined) h = Math.max(h ?? oldest, oldest);
			}
			if (h !== null) {
				await this.zadd(horizonKey, "GT", h, member);
				calls.push(["pexpire", horizonKey, Number(ttl)]);
				if (!held()) handOn();
			}
			calls.push(["pexpire", index, Number(ttl)]);
			return h === null ? null : String(h);
		},
		async zrange(_k, start, stop, withScores) {
			await guard();
			const sorted = [...zset.entries()].sort((a, b) => a[1] - b[1]).slice(start, stop + 1);
			return withScores === "WITHSCORES" ? sorted.flatMap(([m, sc]) => [m, String(sc)]) : sorted.map(([m]) => m);
		},
		async pexpire(k, ms) {
			await guard();
			calls.push(["pexpire", k, ms]);
		},
		async zrevrangebyscore(_k, max, min, ...options) {
			await guard();
			const lo = min === "-inf" ? -Infinity : Number(String(min).replace("(", ""));
			const hi = max === "+inf" ? Infinity : Number(String(max).replace("(", ""));
			const limit = options.indexOf("LIMIT"), offset = Number(options[limit + 1]), count = Number(options[limit + 2]);
			const rows = [...zset.entries()]
				.filter(([, s]) => (String(min).startsWith("(") ? s > lo : s >= lo) && (String(max).startsWith("(") ? s < hi : s <= hi))
				.sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? 1 : -1))
				.slice(offset, offset + count);
			return options.includes("WITHSCORES") ? rows.flatMap(([m, score]) => [m, String(score)]) : rows.map(([m]) => m);
		},
		async mget(...keys) {
			await guard();
			return keys.map((k) => strings.get(k)?.v ?? null);
		},
		async zrem(_k, ...members) {
			await guard();
			for (const m of members) zset.delete(m);
		},
	};
}

const record = (jobId, endedAt, extra = {}) => ({ jobId, endedAt, host: "mini1", outcome: "completed", ...extra });

// --- the window ------------------------------------------------------------------------------------------

test("the mirror never outlives the files it is a view of", () => {
	// A view that can outlive its source is a second source of truth, which is what
	// DES-RUN-HISTORY-FLAT-FILES-NO-DB refuses. The mirror can never show a run whose file has been reaped.
	assert.equal(mirrorWindowMs(7), 7 * DAY, "shorter retention wins");
	assert.equal(mirrorWindowMs(365), MIRROR_MAX_DAYS * DAY, "and never deeper than any reader asks");
	assert.equal(mirrorWindowMs(0), MIRROR_MAX_DAYS * DAY, "keep-forever files clamp to the reader's ceiling, not to infinity");
});

// --- the writer ------------------------------------------------------------------------------------------

test("a record is stored whole, under its own TTL, and indexed by when it ended", async () => {
	// WHOLE, not a projection: the record is PII-free by construction, so copying it inherits that property
	// rather than re-deriving it at a second serialiser where the next added field must remember this file.
	const redis = fakeRedis();
	const m = anchored({ redis, retentionDays: 7 });
	const rec = record("job-1", "2026-08-30T12:00:00.000Z", { tokens: { total: 10 } });
	assert.equal(await m.mirror(rec, "job-1"), true);
	assert.deepEqual(JSON.parse(redis.strings.get(runRecordKey("job-1")).v), rec, "byte-for-byte the sidecar's own content");
	assert.equal(redis.strings.get(runRecordKey("job-1")).expiresIn, 7 * DAY);
	assert.equal(redis.zset.get("job-1"), Date.parse(rec.endedAt));
});

test("the index rolls with traffic and is trimmed by the writer", async () => {
	// Rolling expiry, deliberately unlike `budget.mjs`'s set-once rule: a budget window pushed forward by
	// traffic never resets, but an ACTIVITY index should roll, because that is what it describes.
	const redis = fakeRedis();
	await anchored({ redis, retentionDays: 7 }).mirror(record("j", "2026-08-30T12:00:00.000Z"), "j");
	// The DEEPEST reader window, never this writer's 7 days: the index is shared, and a short-retention writer that set
	// its TTL made every peer's history expire on a quiet day. Members are trimmed by score; the body keeps its own PX.
	// The mirror's start expires with it, at the same depth: one can never outlive the other by a writer's setting.
	assert.deepEqual(
		redis.calls.filter((c) => c[0] === "pexpire"),
		[["pexpire", RUNS_SINCE, mirrorWindowMs(0)], ["pexpire", RUNS_INDEX, mirrorWindowMs(0)]],
	);
	assert.equal(redis.strings.get(runRecordKey("j")).expiresIn, 7 * DAY);
	// The expiry is only half the claim. Without this the test passed for a week against an index the
	// writer's own age trim had already emptied: a `pexpire` on nothing is still a `pexpire`.
	assert.deepEqual([...redis.zset.keys()], ["j"], "and the member the expiry is being set over survives");
});

test("the index is capped by COUNT as well as by age", async () => {
	// The window alone does not bound memory: thousands of jobs a day would hold a quarter of a million
	// members for ninety-two days. The files on disk stay the complete history either way.
	const redis = fakeRedis();
	const m = anchored({ redis, retentionDays: 90, indexMax: 3 });
	for (let i = 0; i < 6; i++) await m.mirror(record(`j${i}`, new Date(Date.UTC(2026, 7, 30, 12, i)).toISOString()), `j${i}`);
	assert.equal(redis.zset.size, 3);
	assert.deepEqual([...redis.zset.keys()].sort(), ["j3", "j4", "j5"], "the newest survive");
});

test("a record older than the window is dropped from the index on the next write", async () => {
	const redis = fakeRedis();
	const now = Date.parse("2026-08-30T12:00:00.000Z");
	redis.zset.set("ancient", now - 40 * DAY);
	await makeRunMirror({ redis, retentionDays: 7, now: () => now }).mirror(record("fresh", "2026-08-30T12:00:00.000Z"), "fresh");
	assert.deepEqual([...redis.zset.keys()], ["fresh"]);
});

test("a mirror failure NEVER throws and is logged once, not once per job", async () => {
	// This runs on the job's own completion path, after the record is already on disk. A history blip must
	// cost a row in a fleet view and nothing else -- and a Valkey outage during a busy hour must not turn
	// one fault into a thousand log lines.
	const logs = [];
	for (const redis of [fakeRedis({ fail: true }), fakeRedis({ hang: true })]) {
		const m = anchored({ redis, retentionDays: 7, log: (e) => logs.push(e), timeoutMs: 40 });
		assert.equal(await m.mirror(record("j", "2026-08-30T12:00:00.000Z"), "j"), false);
		assert.equal(await m.mirror(record("k", "2026-08-30T12:00:00.000Z"), "k"), false);
	}
	assert.deepEqual(logs, ["run_mirror_failed", "run_mirror_failed"], "once per transition, not once per job");
});

test("a HANGING Valkey is bounded, because maxRetriesPerRequest null never rejects", async () => {
	const started = Date.now();
	assert.equal(await anchored({ redis: fakeRedis({ hang: true }), retentionDays: 7, timeoutMs: 100 }).mirror(record("j", "2026-08-30T12:00:00.000Z"), "j"), false);
	assert.ok(Date.now() - started < 2_000, "bounded, not hung");
});

// --- the reader ------------------------------------------------------------------------------------------

test("two round trips regardless of how many runs come back", async () => {
	const redis = fakeRedis();
	const m = anchored({ redis, retentionDays: 7 });
	for (let i = 0; i < 20; i++) await m.mirror(record(`j${i}`, new Date(Date.UTC(2026, 7, 30, 12, i)).toISOString()), `j${i}`);
	let ranges = 0;
	let gets = 0;
	const counting = { ...redis, async zrevrangebyscore(...a) { ranges++; return redis.zrevrangebyscore(...a); }, async mget(...a) { gets++; return redis.mget(...a); } };
	const { runs } = await readMirroredRuns(counting, { limit: 20 });
	assert.equal(runs.length, 20);
	assert.deepEqual([ranges, gets], [1, 1], "never one read per run");
});

test("an id whose body expired is pruned by the READER", async () => {
	// The per-key TTL fires independently of the index, so a member can outlive its body. A writer that
	// crashed cannot clean up after itself and a reader is already here -- `wait:held`'s posture.
	const redis = fakeRedis();
	await anchored({ redis, retentionDays: 7 }).mirror(record("alive", "2026-08-30T12:00:00.000Z"), "alive");
	redis.zset.set("gone", Date.parse("2026-08-30T11:00:00.000Z"));
	const { runs } = await readMirroredRuns(redis, { limit: 10 });
	assert.deepEqual(runs.map((r) => r.jobId), ["alive"]);
	assert.deepEqual([...redis.zset.keys()], ["alive"], "and the straggler is gone from the index");
});

test("prune: false skips an expired body and leaves the index alone (issue #641): a read that writes nothing", async () => {
	const redis = fakeRedis();
	await anchored({ redis, retentionDays: 7 }).mirror(record("alive", "2026-08-30T12:00:00.000Z"), "alive");
	redis.zset.set("gone", Date.parse("2026-08-30T11:00:00.000Z"));
	const before = redis.calls.length;
	const { runs } = await readMirroredRuns(redis, { limit: 10, prune: false });
	assert.deepEqual(runs.map((r) => r.jobId), ["alive"]);
	assert.deepEqual([...redis.zset.keys()].sort(), ["alive", "gone"], "the straggler stays");
	assert.deepEqual(redis.calls.slice(before), [], "no write was sent");
});

test("readMirroredPage: no client is off, an unreachable one says so, and it never throws", async () => {
	assert.deepEqual(await readMirroredPage(null), { runs: [], fetched: 0, frontier: null, degraded: "off" });
	const dead = await readMirroredPage(fakeRedis({ fail: true }));
	assert.match(dead.degraded, /^unreachable \(ECONNREFUSED\)/);
	assert.deepEqual([dead.runs, dead.fetched, dead.frontier], [[], 0, null]);
	const hung = await readMirroredPage(fakeRedis({ hang: true }), { timeoutMs: 20 });
	assert.match(hung.degraded, /^unreachable \(mirror timeout\)/);
});

test("archive continuations cross equal-score pages and missing bodies without skipping retained runs", async () => {
	const redis = fakeRedis();
	const mirror = anchored({ redis, retentionDays: 7 });
	for (let i = 0; i < 9; i++) await mirror.mirror(record(`j${i}`, new Date(AT - (i < 6 ? 0 : 1000)).toISOString()), `j${i}`);
	redis.strings.delete(runRecordKey("j4"));
	let cursor = { before: AT + 1 }, partial = false;
	const seen = [];
	for (let i = 0; i < 10; i++) {
		const page = await readMirroredPage(redis, { ...cursor, limit: 2, continuation: true });
		partial ||= page.partial === true;
		seen.push(...page.runs.map((r) => r.jobId));
		if (!page.next) break;
		cursor = page.next;
	}
	assert.equal(partial, true);
	assert.deepEqual(seen.sort(), ["j0", "j1", "j2", "j3", "j5", "j6", "j7", "j8"]);
});

test("OFF and UNREACHABLE are different facts and must not collapse", async () => {
	// A new panel meeting workers still below the version floor has to read "off", not "error": one says
	// nothing is mirroring, the other says we could not tell.
	assert.deepEqual(await readMirroredRuns(fakeRedis()), { runs: [], degraded: "off" });
	assert.deepEqual(await readMirroredRuns(null), { runs: [], degraded: "off" });
	const dead = await readMirroredRuns(fakeRedis({ fail: true }));
	assert.deepEqual(dead.runs, []);
	assert.match(dead.degraded, /^unreachable/);
});

test("hitting the cap reports TRUNCATED, so a fold can be labelled a floor", async () => {
	const redis = fakeRedis();
	const m = anchored({ redis, retentionDays: 7 });
	for (let i = 0; i < 5; i++) await m.mirror(record(`j${i}`, new Date(Date.UTC(2026, 7, 30, 12, i)).toISOString()), `j${i}`);
	assert.equal((await readMirroredRuns(redis, { limit: 3 })).degraded, "truncated");
	assert.equal((await readMirroredRuns(redis, { limit: 50 })).degraded, "ok");
});

// --- the merge -------------------------------------------------------------------------------------------

test("a retry that landed on ANOTHER host shows the later attempt", async () => {
	// The reason "local wins" alone is wrong: host A holds attempt 0 (failed) and host B mirrored attempt 1
	// (completed) under the same jobId. Local-wins would show the stale one.
	const local = [record("j1", "2026-08-30T10:00:00.000Z", { outcome: "failed" })];
	const mirrored = [record("j1", "2026-08-30T11:00:00.000Z", { outcome: "completed", host: "mini2" })];
	const merged = mergeRuns(local, mirrored);
	assert.equal(merged.length, 1);
	assert.equal(merged[0].outcome, "completed");
	assert.equal(merged[0].host, "mini2");
});

test("local breaks an exact tie, so a single host reads its own files", () => {
	const local = [record("j1", "2026-08-30T10:00:00.000Z", { outcome: "completed", host: "mine" })];
	const mirrored = [record("j1", "2026-08-30T10:00:00.000Z", { outcome: "completed", host: "theirs" })];
	assert.equal(mergeRuns(local, mirrored)[0].host, "mine");
});

test("the list is CUT AFTER the sort, never before", () => {
	// Slicing each source first makes the answer depend on which source happened to be longer -- the exact
	// defect `held.test.mjs` already exists to prevent.
	// The LOCAL pair is newest here while the mirrored pair is inserted first, so insertion order and time
	// order disagree. A cut-then-sort keeps the two oldest and reverses them, which a fixture whose two
	// orders happen to agree would report as correct.
	const local = [record("new1", "2026-08-30T09:00:00.000Z"), record("new2", "2026-08-30T08:00:00.000Z")];
	const mirrored = [record("old1", "2026-08-30T01:00:00.000Z"), record("old2", "2026-08-30T02:00:00.000Z")];
	assert.deepEqual(mergeRuns(local, mirrored, { limit: 2 }).map((r) => r.jobId), ["new1", "new2"]);
});

test("merging against an empty mirror is the identity, which is the shared-storage shape", () => {
	// On a shared PI_LOGS_DIR the local read IS the merged read, so no second code path is needed for it.
	const local = [record("a", "2026-08-30T02:00:00.000Z"), record("b", "2026-08-30T01:00:00.000Z")];
	assert.deepEqual(mergeRuns(local, [], { limit: 10 }), local);
	assert.deepEqual(mergeRuns(local, undefined, { limit: 10 }), local);
});

test("hosts come from the RECORDS, not from where a row was read", () => {
	// Which is what makes the host count correct on shared storage too, with no extra code.
	assert.deepEqual(hostsIn([record("a", "x", { host: "m2" }), record("b", "y", { host: "m1" }), record("c", "z", { host: "m1" })]), ["m1", "m2"]);
	assert.deepEqual(hostsIn([{ jobId: "a" }]), [], "a pre-#57 record names no host and invents none");
});

// ---- readMirroredRecord: the by-id read the lost-lock check falls back to on a fleet ----------------------

test("readMirroredRecord reads one record by its sanitized id; absent or unreachable is null, a value that is not a record is UNREADABLE_RECORD, never a throw", async () => {
	const rec = { jobId: "repeat:n:1", outcome: "completed", attempt: 1 };
	const asked = [];
	const redis = (value) => ({ get: async (k) => (asked.push(k), typeof value === "function" ? value() : value) });
	assert.deepEqual(await readMirroredRecord(redis(JSON.stringify(rec)), "repeat_n_1"), rec);
	assert.deepEqual(asked, [runRecordKey("repeat_n_1")], "one GET of the writer's own key, no index scan");
	assert.equal(await readMirroredRecord(redis(null), "x"), null, "absent (expired, or never mirrored)");
	assert.equal(await readMirroredRecord(redis("{nope"), "x"), UNREADABLE_RECORD, "unparseable: there, but not a record");
	assert.equal(await readMirroredRecord(redis("[1]"), "x"), UNREADABLE_RECORD, "not a record");
	assert.equal(await readMirroredRecord(redis("null"), "x"), UNREADABLE_RECORD);
	assert.equal(await readMirroredRecord(redis(""), "x"), UNREADABLE_RECORD, "an empty value");
	assert.equal(await readMirroredRecord(redis(() => Promise.reject(new Error("ECONNREFUSED"))), "x"), null, "unreachable");
	assert.equal(await readMirroredRecord({ get: () => new Promise(() => {}) }, "x", { timeoutMs: 5 }), null, "a server that never answers is bounded, not awaited forever");
	assert.equal(await readMirroredRecord(null, "x"), null, "no mirror armed");
	assert.equal(await readMirroredRecord(redis(JSON.stringify(rec)), ""), null, "no id");
});

test("readMirroredRecord with tellUnread answers UNREAD_RECORD for a GET that did not complete, and everything else as before (#737)", async () => {
	const rec = { jobId: "gh-1", outcome: "completed" };
	const redis = (value) => ({ get: async () => (typeof value === "function" ? value() : value) });
	const tell = { tellUnread: true };
	assert.equal(await readMirroredRecord(redis(() => Promise.reject(new Error("ECONNREFUSED"))), "x", tell), UNREAD_RECORD, "unreachable is not absent");
	assert.equal(await readMirroredRecord({ get: () => new Promise(() => {}) }, "x", { ...tell, timeoutMs: 5 }), UNREAD_RECORD, "no answer within the bound is not absent");
	assert.equal(await readMirroredRecord(redis(null), "x", tell), null, "absent is still null");
	assert.equal(await readMirroredRecord(redis("{nope"), "x", tell), UNREADABLE_RECORD);
	assert.deepEqual(await readMirroredRecord(redis(JSON.stringify(rec)), "gh-1", tell), rec);
	assert.ok(Object.isFrozen(UNREAD_RECORD) && UNREAD_RECORD !== UNREADABLE_RECORD);
});

// --- the fleet's history horizon (issue #599) --------------------------------------------------------------

test("a trim that removes runs raises the fleet's horizon: by age to the cutoff, by count to the oldest kept", async () => {
	const redis = fakeRedis();
	// Two hosts on one index: host B keeps 30 days, host A only 1. A's write trims B's older runs too.
	const b = anchored({ redis, retentionDays: 30 });
	for (const d of [3, 10]) await b.mirror(record(`b${d}`, new Date(AT - d * DAY).toISOString(), { host: "b" }), `b${d}`);
	assert.equal(redis.horizon.size, 0, "nothing trimmed, so no horizon at all");
	assert.ok(!redis.calls.some((c) => c[0] === "zadd-horizon"));
	await anchored({ redis, retentionDays: 1 }).mirror(record("a1", new Date(AT).toISOString(), { host: "a" }), "a1");
	assert.deepEqual([...redis.zset.keys()].sort(), ["a1"], "A's retention trimmed every older run of the fleet");
	assert.equal(redis.horizon.get("trim"), AT - DAY, "and said so: nothing before this instant is in the index");
	assert.deepEqual(redis.calls.filter((c) => c[0] === "pexpire" && c[1] === RUNS_HORIZON), [["pexpire", RUNS_HORIZON, mirrorWindowMs(0)]], "kept as long as any reader's deepest window");

	// A later trim by a longer retention never lowers it.
	await anchored({ redis, retentionDays: 30 }).mirror(record("b-old", new Date(AT - 40 * DAY).toISOString(), { host: "b" }), "b-old");
	assert.equal(redis.horizon.get("trim"), AT - DAY, "GT: raised only");

	// The count cap: the oldest REMAINING score, which a removed run ended at or before.
	const capped = fakeRedis();
	const m = anchored({ redis: capped, retentionDays: 30, indexMax: 2 });
	for (const h of [5, 4, 3]) await m.mirror(record(`c${h}`, new Date(AT - h * 3600_000).toISOString()), `c${h}`);
	assert.deepEqual([...capped.zset.keys()].sort(), ["c3", "c4"]);
	assert.equal(capped.horizon.get("trim"), AT - 4 * 3600_000);
});

test("a horizon write that fails is the mirror's failure: logged once, never thrown", async () => {
	const redis = fakeRedis();
	const logs = [];
	await anchored({ redis, retentionDays: 30 }).mirror(record("old", new Date(AT - 20 * DAY).toISOString()), "old");
	redis.zadd = async (k, ...args) => {
		if (k === RUNS_HORIZON) throw new Error("READONLY");
		return undefined;
	};
	assert.equal(await anchored({ redis, retentionDays: 1, log: (e, f) => logs.push([e, f.reason]) }).mirror(record("new", new Date(AT).toISOString()), "new"), false);
	assert.deepEqual(logs, [["run_mirror_failed", "READONLY"]]);
});

// --- the mirror's start (issue #599) -----------------------------------------------------------------------

test("the write that creates the index records when the mirror started, vouched for by its run; no later write or trim moves it", async () => {
	const redis = fakeRedis();
	let clock = AT;
	const b = makeRunMirror({ redis, retentionDays: 30, now: () => clock });
	// The record ended before the write: the start is the WRITE's time, since a peer's run that ended between the two
	// and was written before this write would have found an index already there.
	await b.mirror(record("first", new Date(AT - 3600_000).toISOString(), { host: "b" }), "first");
	assert.deepEqual(redis.since.value, { at: AT, member: "first" }, "the write's time, not the run's end, vouched for by the run");
	clock = AT + DAY;
	await b.mirror(record("second", new Date(AT + DAY).toISOString(), { host: "b" }), "second");
	assert.deepEqual(redis.since.value, { at: AT, member: "first" }, "a trusted start is kept");
	// A peer with a 1 day retention trims everything older, and raises the horizon; the start's `at` does not move, and
	// the run that remains vouches for it now.
	clock = AT + 3 * DAY;
	await makeRunMirror({ redis, retentionDays: 1, now: () => clock }).mirror(record("short", new Date(clock).toISOString(), { host: "a" }), "short");
	assert.deepEqual([...redis.zset.keys()], ["short"]);
	assert.equal(redis.horizon.get("trim"), AT + 2 * DAY);
	assert.deepEqual(redis.since.value, { at: AT, member: "short" }, "handed on, never moved");
});

test("a start whose run is gone is not trusted: a lost index starts again at the next write, an index without a trusted start at its oldest run", async () => {
	const redis = fakeRedis();
	let clock = AT;
	const m = makeRunMirror({ redis, retentionDays: 30, now: () => clock });
	await m.mirror(record("a", new Date(AT).toISOString()), "a");
	// Every runs:* key deleted (a flushed Valkey), or only the index (a start that outlived it): the next write's index
	// is new, and a start left from before vouches for runs that are gone, so it is replaced.
	redis.zset.clear();
	clock = AT + 5 * DAY;
	await m.mirror(record("b", new Date(clock).toISOString()), "b");
	assert.deepEqual(redis.since.value, { at: AT + 5 * DAY, member: "b" }, "the mirror starts again at this write");
	// An older worker recreated the index after it was lost (it knows nothing of the start): the start's run is not in
	// it, so this write starts it at the index's oldest run before the write, the most it can vouch for.
	redis.since.value = { at: AT, member: "gone" };
	redis.zset.clear();
	redis.zset.set("older", AT + 4 * DAY);
	clock = AT + 6 * DAY;
	await m.mirror(record("c", new Date(AT + 2 * DAY).toISOString()), "c");
	assert.deepEqual(redis.since.value, { at: AT + 4 * DAY, member: "older" }, "the oldest run BEFORE this write, not this write's older one");
	// No start at all (written before the key existed, or the key was lost): the same.
	redis.since.value = null;
	await m.mirror(record("d", new Date(AT + 6 * DAY).toISOString()), "d");
	assert.deepEqual(redis.since.value, { at: AT + 2 * DAY, member: "c" });
});

test("a pruning reader records the cut: the horizon is raised to the newest run it removed, and the start is handed on or deleted with the last run", async () => {
	const redis = fakeRedis();
	let clock = AT - 10 * DAY;
	const m = makeRunMirror({ redis, retentionDays: 30, now: () => clock });
	for (const d of [10, 9, 8, 2, 1]) {
		clock = AT - d * DAY;
		await m.mirror(record(`r${d}`, new Date(clock).toISOString()), `r${d}`);
	}
	// The three oldest bodies expired (a 7 day writer's PX) while their members stayed.
	for (const d of [10, 9, 8]) redis.strings.delete(runRecordKey(`r${d}`));
	const { runs } = await readMirroredRuns(redis, { limit: 50 });
	assert.deepEqual(runs.map((r) => r.jobId), ["r1", "r2"]);
	assert.deepEqual([...redis.zset.keys()].sort(), ["r1", "r2"]);
	assert.equal(redis.horizon.get("trim"), AT - 8 * DAY, "the time up to the newest pruned run is no longer whole");
	assert.deepEqual(redis.since.value, { at: AT - 10 * DAY, member: "r2" }, "the start handed on to the oldest run kept, `at` unchanged");
	// Every body gone: the last run pruned takes the start with it, so a worker that recreates the index cannot inherit it.
	for (const d of [2, 1]) redis.strings.delete(runRecordKey(`r${d}`));
	await readMirroredRuns(redis, { limit: 50 });
	assert.deepEqual([redis.zset.size, redis.since.value, redis.horizon.get("trim")], [0, null, AT - DAY]);
});

test("a pruning reader hands on only a start it trusted before the removal", async () => {
	const redis = fakeRedis();
	// A start whose run is not in this index (an older worker recreated it under the start), then one run pruned.
	redis.since.value = { at: AT - 30 * DAY, member: "gone" };
	redis.zset.set("b1", AT - DAY);
	redis.zset.set("b2", AT);
	redis.strings.set(runRecordKey("b2"), { v: JSON.stringify(record("b2", new Date(AT).toISOString())) });
	await readMirroredRuns(redis, { limit: 50 });
	assert.deepEqual([...redis.zset.keys()], ["b2"]);
	assert.deepEqual(redis.since.value, { at: AT - 30 * DAY, member: "gone" }, "never handed to a run of the new index");
});

test("untilMs reads the runs that ended after sinceMs and at or before it, so a longer window reads past a shorter one and no run twice (#1318)", async () => {
	const redis = fakeRedis();
	const m = anchored({ redis, retentionDays: 7 });
	for (let i = 0; i < 6; i++) await m.mirror(record(`j${i}`, new Date(Date.UTC(2026, 7, 30, 12, i)).toISOString()), `j${i}`);
	const at = (i) => Date.UTC(2026, 7, 30, 12, i);
	const newer = await readMirroredRuns(redis, { limit: 10, sinceMs: at(2) });
	const older = await readMirroredRuns(redis, { limit: 10, sinceMs: at(0), untilMs: at(2) });
	assert.deepEqual(newer.runs.map((r) => r.jobId), ["j5", "j4", "j3"]);
	assert.deepEqual(older.runs.map((r) => r.jobId), ["j2", "j1"], "the shorter read's start, included; its own start, not");
	assert.equal(older.degraded, "ok");
});

test("readMirrorStart: the index's trusted start and its last trim, by the capacity reader's one script, null when empty or silent (#1318)", async () => {
	const { READ_SCRIPT, RUNS_HORIZON_MEMBER, readMirrorStart } = await import("../src/run-mirror.mjs");
	const answering = (reply) => ({ async eval(script, n, ...rest) { assert.equal(script, READ_SCRIPT); assert.deepEqual([n, ...rest.slice(0, 4)], [3, RUNS_INDEX, RUNS_HORIZON, RUNS_SINCE, RUNS_HORIZON_MEMBER]); assert.equal(rest[4], "1790000000000"); return reply; } });
	const at = { nowMs: 1_790_000_000_000 };
	assert.deepEqual(await readMirrorStart(answering([4, "100", "200", "150", 1, []]), at), { startMs: 150, horizonMs: 200 });
	assert.deepEqual(await readMirrorStart(answering([4, "100", null, "150", 0, []]), at), { startMs: null, horizonMs: null }, "a start whose run left the index vouches for nothing");
	assert.equal(await readMirrorStart(answering([0]), at), null, "an empty index");
	assert.equal(await readMirrorStart({ async eval() { throw new Error("down"); } }, at), null);
	assert.equal(await readMirrorStart(null, at), null);
});
