import assert from "node:assert/strict";
import { test } from "node:test";
import { declaredRunLocks, isLocksNearMiss, lockPauseRules, parseTriggers, parseTriggersDocument, TRIGGERS_FILE_VERSION, TRIGGER_RUN_FIELD_VERSIONS, triggersFileVersionFor } from "../src/triggers.mjs";
import { LOCK_EXEMPT_FIELDS, makeFindLocks, makeFindQuestionPause } from "../src/triggers-file.mjs";
import { isLockList, lockHash, lockUnion, LOCK_NAME_RE, LOCKS_MAX } from "../src/named-locks.mjs";
import { hash16 } from "../src/fleet-lease.mjs";
import { localRunData } from "../src/local-job.mjs";
import { cronForgeRunData, loadSchedules } from "../src/schedules.mjs";
import { DRIVE_RUN_FIELDS } from "../src/roadmap-drive-start.mjs";
import { recoveryDataOf } from "../src/recovery-queue.mjs";
import { enqueueForgeJob } from "../src/queue.mjs";
import { JOB_DATA_FIELD_VERSIONS, JOB_DATA_VERSION, withJobDataVersion } from "../src/job-data-version.mjs";
import { parseScopedLimits } from "../src/scoped-limits.mjs";

// Issue #1394: `run.locks`, the named locks a trigger's jobs hold one at a time; the list a job carries (the owner's
// decision A); and the read of which locks a job takes at pickup (`makeFindLocks`), the union of the two.

const doc = (triggers, version = TRIGGERS_FILE_VERSION) => JSON.stringify({ version, triggers });
const load = (entry, version) => parseTriggers(doc([entry], version), "/triggers.json")[0];
const LABEL = { on: { type: "label", any: ["pi:deploy-check"] }, run: { kind: "github", flow: "deploy-check", locks: ["web-test-stack"] } };
const CRON = { on: { type: "cron", id: "bench", pattern: "0 3 * * *" }, run: { kind: "local", folder: "/srv/bench", flow: "bench", task: "run the bench", locks: ["web-test-stack", "bench"] } };
const CRON_FORGE = { on: { type: "cron", id: "nightly-deploy", pattern: "0 2 * * *" }, run: { kind: "github", repository: "acme/web", flow: "deploy", task: "deploy main", locks: ["web-test-stack"] } };

test("the names: a to z, 0 to 9 and hyphen, 1 to 32; at most 4; a list is distinct; the union is sorted and deduplicated", () => {
	assert.equal(LOCKS_MAX, 4);
	for (const ok of ["a", "web-test-stack", "x".repeat(32), "0-9"]) assert.ok(LOCK_NAME_RE.test(ok), ok);
	for (const bad of ["", "A", "a_b", "a b", "x".repeat(33), "lock:x", "é"]) assert.equal(LOCK_NAME_RE.test(bad), false, bad);
	assert.equal(isLockList(["a", "b"]), true);
	for (const bad of [[], ["a", "a"], ["a", "b", "c", "d", "e"], "a", [1], null, undefined]) assert.equal(isLockList(bad), false, JSON.stringify(bad));
	assert.deepEqual(lockUnion(["b", "a"], ["c", "a"], undefined), ["a", "b", "c"]);
	assert.equal(lockHash("x"), hash16("lock:x"), "a lock's keys hash lock:<name>, the scope hash rule");
});

test("run.locks loads on every forge kind and on cron, and needs triggers file version 19", () => {
	assert.equal(TRIGGER_RUN_FIELD_VERSIONS.locks, 19);
	assert.deepEqual(load(LABEL).run.locks, ["web-test-stack"]);
	assert.deepEqual(load(CRON).run.locks, ["web-test-stack", "bench"]);
	assert.deepEqual(load(CRON_FORGE).run.locks, ["web-test-stack"]);
	for (const [kind, on] of [["gitlab", { type: "label", any: ["x"] }], ["forgejo", { type: "comment", phrase: "@pi" }], ["github", { type: "issue", action: ["closed"] }], ["github", { type: "pull_request", action: ["opened"] }]]) {
		assert.deepEqual(load({ on, run: { kind, flow: "x", locks: ["l"] } }).run.locks, ["l"], `${kind} ${on.type}`);
	}
	// A local event command takes it through the cron rules its run is read by.
	const event = load({ on: { type: "label", forge: "github", id: "deploy", any: ["x"] }, run: { kind: "local", folder: "/srv/a", command: "deploy", worker: "build3", locks: ["l"] } });
	assert.deepEqual(event.run.locks, ["l"]);
	assert.equal(load({ on: LABEL.on, run: { kind: "github", flow: "x" } }).run.locks, undefined, "absent means none");
	assert.throws(() => load(LABEL, 18), /run\.locks needs triggers file version 19, and the file declares 18/);
	assert.equal(triggersFileVersionFor({ triggers: [LABEL] }), 19);
	assert.equal(triggersFileVersionFor({ triggers: [{ on: LABEL.on, run: { kind: "github", flow: "x" } }] }), 1, "a file without it keeps its version");
	// What a loader of 18 meets: a file stamped 19 is newer, so it waits for an upgrade instead of refusing it.
	assert.throws(() => parseTriggersDocument(doc([LABEL]), "/t.json", { supported: 18 }), (error) => error.newer === true);
});

test("run.locks refuses anything but 1 to 4 distinct names, beside replicas, and on a watch rule; a near miss is refused", () => {
	const at = (locks, extra = {}) => () => load({ on: LABEL.on, run: { kind: "github", flow: "x", locks, ...extra } });
	assert.throws(at([]), /must be a non-empty array of lock names/);
	assert.throws(at("web-test-stack"), /must be a non-empty array/);
	assert.throws(at(["Stack"]), /run\.locks\[0\] must be a lock name/);
	assert.throws(at(["x".repeat(33)]), /must be a lock name/);
	assert.throws(at(["a", "a"]), /names "a" twice/);
	assert.throws(at(["a", "b", "c", "d", "e"]), /names 5 locks, more than 4/);
	assert.throws(at(["a"], { replicas: 2 }), /run\.locks cannot be combined with run\.replicas/);
	for (const key of ["lock", "Locks", "LOCKS", "lock_names", "mutex", "mutexes", "lockName"]) {
		assert.throws(() => load({ on: LABEL.on, run: { kind: "github", flow: "x", [key]: ["a"] } }), /did you mean run\.locks\?/, key);
	}
	assert.throws(() => load({ on: { ...LABEL.on, locks: ["a"] }, run: { kind: "github", flow: "x" } }), /on\.locks is not a field/);
	assert.throws(() => load({ on: CRON.on, run: { ...CRON.run, lock: ["a"] } }), /did you mean run\.locks\?/);
	assert.equal(isLocksNearMiss("locks"), false, "the field itself");
	assert.equal(isLocksNearMiss("ⅼocks"), true, "a small roman numeral fifty for the l");
	assert.equal(isLocksNearMiss("blocks"), false, "another word");
	// A watch rule's run keys are a closed list that leaves it out.
	const watch = { on: { type: "watch", id: "errors", source: "s", every: "15m" }, run: { kind: "local", folder: "/srv/a", flow: "x", maxCostUsd: "1", locks: ["a"] } };
	assert.throws(() => parseTriggersDocument(JSON.stringify({ version: TRIGGERS_FILE_VERSION, watchSources: { s: { kind: "command", command: ["/bin/true"] } }, triggers: [watch] }), "/t.json"), /watch|unsupported/);
});

test("the list rides every job a trigger queues: cron, a cron run on a repository, a local event, a forge job and a drive start, stamped 19", async () => {
	assert.equal(JOB_DATA_FIELD_VERSIONS.locks, 19);
	assert.ok(JOB_DATA_VERSION >= 19, "a later field (issue #1409's thinking level at 20) raises the build's version, never the lock's");
	const cron = withJobDataVersion({ ...localRunData(load(CRON).run), trigger: { id: "bench" } });
	assert.deepEqual(cron.locks, ["web-test-stack", "bench"]);
	assert.equal(cron.dataVersion, 19, "a job carrying it is stamped with the version that knows it");
	assert.deepEqual(cronForgeRunData(load(CRON_FORGE).run).locks, ["web-test-stack"]);
	const plain = withJobDataVersion({ ...localRunData(load({ on: CRON.on, run: { ...CRON.run, locks: undefined } }).run), trigger: { id: "bench" } });
	assert.equal(plain.locks, undefined);
	assert.notEqual(plain.dataVersion, 19, "a job without it keeps its stamp, so an older worker still runs it");
	// The schedule's template, as the scheduler installs it.
	const [schedule] = loadSchedules({ triggersFile: "/t.json" }, { readFileSync: () => doc([CRON]), existsSync: () => true });
	assert.deepEqual(schedule.data.locks, ["web-test-stack", "bench"]);
	assert.equal(schedule.data.dataVersion, 19);
	assert.ok(DRIVE_RUN_FIELDS.includes("locks"), "a roadmap drive's real start carries its trigger's locks");
	// The queue's own field list, the last hand-written hop.
	let stored;
	const queue = { add: async (_name, data, opts) => ((stored = JSON.parse(JSON.stringify(data))), { id: opts.jobId }) };
	await enqueueForgeJob(queue, "github", { repo: "acme/web", target: { type: "issue", number: 7 }, flow: "deploy-check", trigger: { deliveryId: "d-1394", matched: { index: 0 } }, locks: ["web-test-stack"] });
	assert.deepEqual(stored.locks, ["web-test-stack"]);
	assert.equal(stored.dataVersion, 19);
	// A recovery is the run it recovers: it keeps the list.
	assert.deepEqual(recoveryDataOf(stored, { runId: "gh-1", n: 1, recoverBy: 1 }).locks, ["web-test-stack"]);
});

/** A findLocks over a fake triggers file the test can rewrite, delete or break. */
function world(entries, { version = TRIGGERS_FILE_VERSION } = {}) {
	const state = { text: doc(entries, version), mtimeMs: 1, missing: false };
	const logs = [];
	const fs = {
		statSync: () => {
			if (state.missing) throw Object.assign(new Error("gone"), { code: "ENOENT" });
			return { mtimeMs: state.mtimeMs, size: state.text.length };
		},
		readFileSync: () => {
			if (state.missing) throw Object.assign(new Error("gone"), { code: "ENOENT" });
			return state.text;
		},
	};
	const findLocks = makeFindLocks({ triggersPath: "/t.json", fs, log: (event, fields) => logs.push({ event, ...fields }) });
	const write = (next) => {
		state.text = typeof next === "string" ? next : doc(next, version);
		state.mtimeMs += 1;
		state.missing = false;
	};
	return { findLocks, write, logs, remove: () => void (state.missing = true) };
}
const labelJob = (extra = {}) => ({ kind: "github", repo: "acme/web", target: { type: "issue", number: 7 }, flow: "deploy-check", trigger: { deliveryId: "d", matched: { index: 0, type: "label", label: "pi:deploy-check" } }, ...extra });
const cronJob = (extra = {}) => ({ ...localRunData(load(CRON).run), trigger: { id: "bench", pattern: "0 3 * * *" }, ...extra });

test("findLocks: the union of the carried list and the live entry's, so a lock added or removed since the job was queued still holds it", () => {
	const w = world([LABEL]);
	assert.deepEqual(w.findLocks(labelJob()), { locks: ["web-test-stack"] }, "a job an older receiver queued without the list takes the live one");
	assert.deepEqual(w.findLocks(labelJob({ locks: ["billing"] })), { locks: ["billing", "web-test-stack"] });
	// The trigger stops naming the lock: the job queued with it still waits for it.
	w.write([{ on: LABEL.on, run: { kind: "github", flow: "deploy-check" } }]);
	assert.deepEqual(w.findLocks(labelJob({ locks: ["web-test-stack"] })), { locks: ["web-test-stack"] });
	// The trigger starts naming one: a job queued before it takes it too.
	w.write([{ on: LABEL.on, run: { ...LABEL.run, locks: ["web-test-stack", "billing"] } }]);
	assert.deepEqual(w.findLocks(labelJob()), { locks: ["billing", "web-test-stack"] });
	assert.deepEqual(w.findLocks(cronJob()), { locks: ["bench", "web-test-stack"] }, "the cron trigger is not in this file: the job takes the list it carries");
});

test("findLocks: a host with no triggers file holds the job by the list it carries (decision A)", () => {
	const w = world([LABEL]);
	w.remove();
	assert.deepEqual(w.findLocks(labelJob({ locks: ["web-test-stack"] })), { locks: ["web-test-stack"] });
	assert.deepEqual(w.findLocks(labelJob()), { locks: [] }, "no file and no list: nothing names a lock for it on this host");
});

test("findLocks: a job whose trigger the file no longer holds as it was takes the list it carries, never a refusal (the owner, 10 Dec)", () => {
	const w = world([LABEL]);
	const moved = labelJob({ trigger: { deliveryId: "d", matched: { index: 0, type: "label", label: "pi:other" } } });
	assert.deepEqual(w.findLocks({ ...moved, locks: ["web-test-stack"] }), { locks: ["web-test-stack"] });
	// A job of another trigger, one that never names a lock, is untouched by a lock named elsewhere in the file: an
	// approval reply that resumes another flow never matches its comment rule by identity, and runs as it always did.
	assert.deepEqual(w.findLocks(moved), { locks: [] });
	assert.equal(Object.hasOwn(w.findLocks(moved), "triggerChanged"), false);
});

test("findLocks: a broken file keeps the last good read; never read well, a trigger's run waits; a bad carried list is refused", () => {
	const w = world([LABEL]);
	assert.deepEqual(w.findLocks(labelJob()), { locks: ["web-test-stack"] });
	w.write("{ broken");
	assert.deepEqual(w.findLocks(labelJob()), { locks: ["web-test-stack"] }, "the last good read");
	assert.deepEqual(w.findLocks(labelJob()), { locks: ["web-test-stack"] });
	assert.equal(w.logs.filter((l) => l.event === "named_locks_last_good").length, 1, "logged once per failure");
	const fresh = world([LABEL]);
	fresh.write("{ broken");
	assert.deepEqual(fresh.findLocks(labelJob({ locks: ["web-test-stack"] })), { unreadable: "invalid" }, "the live entry may name a lock the list does not");
	assert.deepEqual(fresh.findLocks({ kind: "local", folder: "/srv/a", flow: "x", locks: ["a"] }), { locks: ["a"] }, "a job that is no trigger's run takes what it carries");
	for (const bad of [[], ["A"], ["a", "a"], "a", ["a", "b", "c", "d", "e"]]) assert.deepEqual(w.findLocks(labelJob({ locks: bad })), { invalid: true }, JSON.stringify(bad));
});

test("findLocks: a chained child, a fork and a watch job take no lock, whatever they carry (Q8); a recovery takes its run's", () => {
	const w = world([LABEL, CRON]);
	assert.deepEqual(LOCK_EXEMPT_FIELDS, ["parentJobId", "chainDepth", "fork", "watch"]);
	for (const field of LOCK_EXEMPT_FIELDS) assert.deepEqual(w.findLocks(labelJob({ [field]: field === "chainDepth" ? 1 : "x", locks: ["a"] })), { locks: [] }, field);
	assert.deepEqual(w.findLocks(labelJob({ recoveryOf: "gh-1", recovery: 1 })), { locks: ["web-test-stack"] });
	assert.deepEqual(w.findLocks(cronJob()), { locks: ["bench", "web-test-stack"] }, "a cron tick and a run fired by hand, by the cron id");
});

test("a scoped-limits row cannot take the lock: prefix, nor a near miss of it", () => {
	for (const scope of ["lock:x", "Lock:x", "locks:x", "lock :x", "LOCK:web-test-stack"]) {
		assert.throws(() => parseScopedLimits(JSON.stringify({ version: 2, limits: [{ scope, concurrent: 1 }] }), "sl.json"), /reserved for named locks.*run\.locks/, scope);
	}
	for (const scope of ["lock/web", "github:lock/web", "/srv/lock:x"]) {
		assert.doesNotThrow(() => parseScopedLimits(JSON.stringify({ version: 2, limits: [{ scope, concurrent: 1 }] }), "sl.json"), scope);
	}
});

test("repositoryLock chooses a concrete name, including a raw live edit, and preserves queued names", () => {
	const map = { default: "shared", byRepo: { "github:Acme/Web": "front", "github:acme/api": "back" } };
	const entry = { ...LABEL, run: { kind: "github", flow: LABEL.run.flow, repositoryLock: map } };
	assert.equal(triggersFileVersionFor({ triggers: [entry] }), 23);
	assert.throws(() => load(entry, 22), /version 23/);
	assert.throws(() => parseTriggersDocument(doc([entry]), "/t", { supported: 22 }), (e) => e.newer === true);
	assert.equal(load(entry).run.repositoryLock.byRepo["github:acme/web"], "front");
	const w = world([entry]);
	assert.deepEqual(w.findLocks(labelJob({ repo: "ACME/web", locks: ["old"] })), { locks: ["front", "old"] });
	assert.deepEqual(w.findLocks(labelJob({ repo: "acme/api" })), { locks: ["back"] });
	assert.deepEqual(w.findLocks(labelJob({ repo: "acme/web2" })), { locks: ["shared"] });
	for (const repo of [undefined, null, "", "web", "acme/..", "acme/web/more", "acme/web.git"]) {
		assert.deepEqual(w.findLocks(labelJob({ repo, locks: ["old"] })), { invalid: true });
	}
	w.write([LABEL]);
	assert.deepEqual(w.findLocks(labelJob({ locks: ["front"] })), { locks: ["front", "web-test-stack"] });
});

test("repositoryLock refuses ambiguous, misplaced and unsupported selectors", () => {
	const byRepo = { "github:acme/web": "one" };
	const repositoryLock = { default: "shared", byRepo };
	const run = { kind: "github", flow: "work", repositoryLock };
	for (const bad of [null, {}, "a", { byRepo }, { ...repositoryLock, byRepo: {} }, { ...repositoryLock, typo: 1 }, { ...repositoryLock, default: "No" },
		...[{ "acme/web": "a" }, { "github:acme/web/": "a" }, { "github:acme/web": "bad name" }, { ...byRepo, "github:Acme/WEB": "two" }].map((byRepo) => ({ ...repositoryLock, byRepo }))]) {
		assert.throws(() => load({ ...LABEL, run: { ...run, repositoryLock: bad } }), /repositoryLock/);
	}
	for (const fields of [{ locks: ["a"] }, { replicas: 2 }, { kind: "gitlab" }, { kind: "local" }, { repoLock: repositoryLock }, { repositoryLocks: repositoryLock }]) {
		assert.throws(() => load({ ...LABEL, run: { ...run, ...fields } }), /repositoryLock/);
	}
	for (const on of [{ type: "pull_request", action: ["opened"] }, { ...LABEL.on, repositoryLock }]) {
		assert.throws(() => load({ on, run }), /repositoryLock/);
	}
});

// Issue #1567 (REQ-QUESTION-PAUSE): what a waiting sandbox does with each lock, and how long its trigger lets it wait.
test("issue #1567: a lock may say what a paused sandbox does with it; the job still carries names, and only a file that says it needs version 24", () => {
	const said = { ...LABEL, run: { ...LABEL.run, locks: ["web-test-stack", { name: "web", whilePaused: "give-back" }, { name: "bench", whilePaused: "keep" }, { name: "plain" }] } };
	assert.deepEqual(load(said).run.locks, ["web-test-stack", "web", "bench", "plain"]);
	assert.deepEqual(lockPauseRules(said.run, "acme/web"), { "web-test-stack": "keep", web: "give-back", bench: "keep", plain: "keep" });
	assert.deepEqual(declaredRunLocks(said.run), ["web-test-stack", "web", "bench", "plain"]);
	assert.equal(triggersFileVersionFor({ triggers: [said] }), 24);
	assert.equal(triggersFileVersionFor({ triggers: [LABEL] }), 19, "names alone keep their version");
	assert.throws(() => load(said, 23), /version 24/);
	assert.throws(() => parseTriggersDocument(doc([said]), "/t.json", { supported: 23 }), (error) => error.newer === true);
	const at = (lock) => () => load({ ...LABEL, run: { ...LABEL.run, locks: [lock] } });
	assert.throws(at({ name: "web", whilePaused: "release" }), /whilePaused must be "keep" or "give-back"/);
	assert.throws(at({ name: "web", whilepaused: "keep" }), /whilepaused is not a field of a lock/);
	assert.throws(at({ whilePaused: "keep" }), /must be a lock name/);
	assert.throws(at(["web"]), /must be a lock name/);
	assert.throws(() => load({ ...LABEL, run: { ...LABEL.run, locks: ["web", { name: "web" }] } }), /names "web" twice/);
	const turns = { repositoryLock: { default: "repo-any", byRepo: { "github:acme/web": "repo-web" } } };
	assert.deepEqual(lockPauseRules(turns, "acme/web"), { "repo-web": "give-back" }, "a repository's lock only makes runs take turns");
	assert.deepEqual(lockPauseRules({}, "acme/web"), {});
});

test("issue #1567: run.pauseHours is 1 to 24 whole hours beside run.awaitInput, and a near miss is refused rather than dropped", () => {
	const at = (run, on = LABEL.on) => () => load({ on, run: { kind: "github", flow: "x", awaitInput: true, ...run } });
	for (const hours of [1, 24]) assert.doesNotThrow(at({ pauseHours: hours }));
	assert.equal(at({ pauseHours: 4 })().run.pauseHours, undefined, "read live by the worker, never carried");
	for (const bad of [0, 25, 1.5, "4", null, true]) assert.throws(at({ pauseHours: bad }), /run\.pauseHours must be a whole number of hours from 1 to 24/, String(bad));
	assert.throws(at({ pauseHours: 4, awaitInput: undefined }), /needs run\.awaitInput: true/);
	for (const near of ["pausehours", "pauseHour", "pauseFor", "keepPaused"]) assert.throws(at({ [near]: 4 }), /did you mean run\.pauseHours/, near);
	assert.throws(() => load({ ...CRON, run: { ...CRON.run, locks: undefined, command: "deploy", flow: undefined, task: undefined, pauseHours: 4 } }), /pauseHours|command/);
	assert.equal(triggersFileVersionFor({ triggers: [{ on: LABEL.on, run: { kind: "github", flow: "x", resume: true, awaitInput: true, pauseHours: 4 } }] }), triggersFileVersionFor({ triggers: [{ on: LABEL.on, run: { kind: "github", flow: "x", resume: true, awaitInput: true } }] }), "an older worker ends the run at its question, which is what the absence means");
});

test("issue #1567: how long a job may wait is read live, for a run of its own trigger as it stands, and is nothing on a guess", () => {
	const entry = { on: LABEL.on, run: { ...LABEL.run, awaitInput: true, pauseHours: 4 } };
	const files = { text: doc([entry]), mtimeMs: 1 };
	const fs = { statSync: () => ({ mtimeMs: files.mtimeMs, size: files.text.length }), readFileSync: () => files.text };
	const find = makeFindQuestionPause({ triggersPath: "/t.json", fs });
	const job = (over = {}) => labelJob({ awaitInput: true, ...over });
	assert.deepEqual(find(job()), { hours: 4, locks: { "web-test-stack": "keep" } });
	assert.equal(find(job({ awaitInput: undefined })), null);
	for (const copy of LOCK_EXEMPT_FIELDS) assert.equal(find(job({ [copy]: "x" })), null, copy);
	files.text = doc([{ on: LABEL.on, run: { ...LABEL.run, awaitInput: true } }]);
	files.mtimeMs += 1;
	assert.equal(find(job()), null, "off when absent");
	files.text = "{";
	files.mtimeMs += 1;
	assert.equal(find(job()), null);
});
