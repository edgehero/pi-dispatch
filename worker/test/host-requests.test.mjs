import assert from "node:assert/strict";
import { test } from "node:test";
import { EventEmitter } from "node:events";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { parseConnection } from "../src/connection.mjs";
import { enqueueHostRequest, hostRequestOf, hostRequestResultKey, hostRequestSlotKey, hostRequestsQueueName, readHostRequest, startHostRequestsWorker } from "../src/host-requests.mjs";
import { HOST_CHILD_OPERATIONS, HOST_LIMITS, HOST_OPERATIONS, HOST_OVERLAY_OPERATIONS, HOST_REQUESTS_VERSION, HOST_LOGIN_OPERATIONS, MACHINE_OPERATIONS, SETUP_EFFECTS, SETUP_OPERATIONS, SETUP_REASONS, hostInputOf, validHostResult } from "../src/setup-contract.mjs";
import { hostNamesField, parseHostNames, parseHostRequests, readLiveHosts } from "../src/host-registry.mjs";
import { hostRequestsEnabled } from "../src/config.mjs";

// Issue #1293 (INT-HOST-REQUESTS): the host request queue, its closed request, its slots and its consumer, on fakes.

const instant = 1_800_000_000_000;
const hex = (n, len = 32) => n.toString(16).padStart(len, "0");
const request = (n = 0, over = {}) => ({ version: HOST_REQUESTS_VERSION, id: hex(n), host: "worker-a", by: "alice", op: "doctor", phase: "plan", input: {}, ...over });

function redisFake() {
	const values = new Map();
	return { values, get: async (key) => values.get(key) ?? null, set: async (key, value, ...args) => { if (args.includes("NX") && values.has(key)) return null; values.set(key, value); return "OK"; }, eval: async (_script, _count, key, value) => { if (values.get(key) === value) return Number(values.delete(key)); return 0; } };
}

function queueFake(redis = redisFake(), host = "worker-a") {
	const jobs = new Map();
	return { name: hostRequestsQueueName(host), client: Promise.resolve(redis), jobs, getJob: async (jobId) => jobs.get(jobId) ?? null, add: async (name, data, opts) => {
		if (!jobs.has(opts.jobId)) jobs.set(opts.jobId, { id: opts.jobId, data, opts, name, getState: async () => "waiting" });
		return jobs.get(opts.jobId);
	} };
}

test("a request is rebuilt field by field from the closed vocabulary; an unknown version or operation is unsupported, any other shape invalid", () => {
	const rebuilt = hostRequestOf({ ...request(), command: "rm -rf /", env: { A: "1" }, path: "/etc", token: "secret", argv: ["x"] }).request;
	assert.deepEqual(rebuilt, request(), "nothing but the contract's fields survives");
	assert.equal(hostRequestOf({ ...request(), version: 2 }).refused, "unsupported");
	assert.equal(hostRequestOf({ ...request(), op: "exec" }).refused, "unsupported");
	for (const patch of [{ id: "../../x" }, { id: "A".repeat(32) }, { host: "--option" }, { host: "a:b" }, { by: "Alice" }, { by: "../x" }, { phase: "status" }, { expected: "a".repeat(64) }, { phase: "apply" }, { phase: "apply", expected: "short" }, { input: { extra: 1 } }]) {
		assert.equal(hostRequestOf({ ...request(), ...patch }).refused, "invalid-request", JSON.stringify(patch));
	}
	assert.deepEqual(hostRequestOf({ ...request(), phase: "apply", expected: "a".repeat(64) }).request.expected, "a".repeat(64));
	// worker-restart's input: drained with a deadline of 1 to 240 minutes, or now with none.
	assert.deepEqual(hostInputOf("worker-restart", { mode: "drained", deadlineMin: 30 }), { mode: "drained", deadlineMin: 30 });
	assert.deepEqual(hostInputOf("worker-restart", { mode: "now" }), { mode: "now" });
	for (const bad of [{ mode: "drained" }, { mode: "drained", deadlineMin: 0 }, { mode: "drained", deadlineMin: 241 }, { mode: "drained", deadlineMin: "30" }, { mode: "now", deadlineMin: 5 }, { mode: "later" }, { mode: "now", path: "/x" }, undefined]) assert.equal(hostInputOf("worker-restart", bad), null, JSON.stringify(bad));
	for (const op of ["doctor", "receiver-restart", "egress-start"]) {
		assert.deepEqual(hostInputOf(op, {}), {});
		assert.deepEqual(hostInputOf(op, undefined), {});
		assert.equal(hostInputOf(op, { mode: "now" }), null);
	}
	assert.throws(() => hostRequestsQueueName("a:b"), /checked host/);
	assert.equal(hostRequestsQueueName("worker-a"), "pi-host-requests@worker-a");
	assert.doesNotMatch(hostRequestsQueueName("worker-a"), /^pi-jobs/, "pi-jobs discovery never finds a host request");
	assert.equal(hostRequestSlotKey("worker-a", 3), "host:req:pending:worker-a:3");
});

test("the vocabulary is one list, checked both ways: every reason and effect the consumer and its operations name is in the closed lists", () => {
	const src = (rel) => readFileSync(fileURLToPath(new URL(`../src/${rel}`, import.meta.url)), "utf8");
	const named = new Set();
	for (const file of ["host-requests.mjs", "host-operations.mjs", "host-env-ops.mjs", "host-auth.mjs", "host-logins.mjs", "login-file.mjs", "host-upgrade.mjs", "host-backup.mjs", "host-elsewhere.mjs", "machine-ops.mjs", "machine-proxy.mjs", "machine-rename.mjs", "machine-retire.mjs", "machine-manage.mjs", "machine-endpoints.mjs", "forge-connect.mjs"]) {
		for (const m of src(file).matchAll(/(?:refused\(|reason: |answer\("[a-z]+", )"([a-z-]+)"/g)) named.add(m[1]);
		for (const m of src(file).matchAll(/refused: "([a-z-]+)"/g)) named.add(m[1]);
		if (file === "login-file.mjs") for (const m of src(file).matchAll(/\bno\("([a-z-]+)"/g)) named.add(m[1]);
	}
	// Issue #1361: a machine operation's effects, each a word of the list, wherever its answer is built.
	for (const file of ["machine-ops.mjs", "machine-proxy.mjs", "machine-rename.mjs", "machine-retire.mjs", "machine-manage.mjs", "machine-endpoints.mjs", "forge-connect.mjs"]) for (const list of src(file).matchAll(/effects(?:: | = )\[([^\]]*)\]/g)) for (const m of list[1].matchAll(/"([a-z-]+)"/g)) assert.ok(SETUP_EFFECTS.includes(m[1]), `${m[1]} is a closed effect`);
	assert.ok(named.size >= 10, `the scan finds the names (${[...named].join(", ")})`);
	for (const reason of named) assert.ok(SETUP_REASONS.includes(reason), `${reason} is a closed reason`);
	for (const effect of ["start-doctor", "restart-scheduled", "restart-receiver", "start-proxy", "write-env", "write-settings", "remove-leftover", "start-import", "start-login", "send-login-answer", "stop-login", "sign-out", "read-usage", "grant-trial", "start-upgrade", "start-pi-update", "start-canary"]) assert.ok(SETUP_EFFECTS.includes(effect));
	for (const file of ["host-auth.mjs", "host-logins.mjs"]) for (const m of src(file).matchAll(/effects: \["([a-z-]+)"\]/g)) assert.ok(SETUP_EFFECTS.includes(m[1]), `${m[1]} is a closed effect`);
	// The child's operation for each host operation is one the child knows, and every host operation has one but the
	// overlay's (issue #1293 PR 4): this console's own settings.json is the console's own `setting-set` to write. Nor the
	// two of PR 6: a leftover is judged against the jobs a running worker holds (a stopped one holds none, and its next
	// start's boot reaper removes every leftover), and the import is the running worker's own bounded child.
	// Nor the four of PR 6b: a connection is signed in, out, read and trialled by the worker of the host that owns it, and
	// the console's own host keeps its browser sign-in (`setup-login.mjs`) where that worker takes no requests.
	// Nor `upgrade` (PR 8), which only a running worker does: it installs beside itself and then restarts, and a stopped
	// worker's host has no worker to ask. Nor PR 6c's two, each the running worker's own bounded child too: a pi update
	// and a model canary. Nor PR 11's backup and restore: the worker starts each as a run its service manager keeps, which
	// the setup child has no manager's unit to stand in for. Nor issue #1359's three: each is asked of ANOTHER machine's worker
	// for what only that machine holds (its schedule, its file and its kept file, its log), and the setup child is this console's
	// own host alone. Nor issue #1264's two: the sign-in's grant stays with the worker that renews it. Nor issue #1422's two: what may go is judged against what the running worker holds.
	// Nor issue #1361's eight and #1362's six: each is one machine's worker on itself, and a console's own machine is asked as any other.
	// Nor `counted-dollars`: what a running job holds is only its own worker's to say. Nor issue #1605's five: the worker of the machine that keeps the logins writes its file, and without one `pi-dispatch auth` does.
	assert.deepEqual(Object.keys(HOST_CHILD_OPERATIONS).sort(), HOST_OPERATIONS.filter((op) => !HOST_OVERLAY_OPERATIONS.includes(op) && !HOST_LOGIN_OPERATIONS.includes(op) && !MACHINE_OPERATIONS.includes(op) && !["counted-dollars", "egress-lists", "leftover-remove", "import-pi", "auth-login", "auth-logout", "auth-usage", "auth-trial", "mcp-login", "mcp-logout", "agent-login", "agent-logout", "upgrade", "pi-update", "canary", "backup", "restore", "cron-fire", "triggers-copy", "resident-log", "triggers-restore", "disk-clean", "image-adopt"].includes(op)).sort());
	for (const op of Object.values(HOST_CHILD_OPERATIONS)) assert.ok(SETUP_OPERATIONS.includes(op));
	// The consumer's switch is the list: the operations module answers each, and nothing else.
	const ops = src("host-operations.mjs");
	for (const op of HOST_OPERATIONS.filter((o) => !MACHINE_OPERATIONS.includes(o) && !HOST_LOGIN_OPERATIONS.includes(o))) assert.match(ops, new RegExp(`"${op}"`), `${op} has its plan in host-operations.mjs`);
	assert.equal(ops.split("HOST_LOGIN_OPERATIONS.includes(op)").length, 3, "a login's five, planned and applied by host-logins.mjs");
	// Issue #1361's are handed in by name, all of them by the one place that puts them together.
	const wired = src("machine-wiring.mjs") + src("machine-proxy.mjs");
	for (const op of MACHINE_OPERATIONS) assert.match(wired, new RegExp(`^\\t\\t"?${op}"?: `, "m"), `${op} is wired`);
	assert.equal(SETUP_REASONS.length, new Set(SETUP_REASONS).size, "each reason once");
});

test("a host's answer is read back through its allowlist: closed words, a 64-hex digest, each operation's own facts, never a value", () => {
	const ok = { version: 1, id: hex(1), op: "doctor", phase: "plan", state: "planned", reason: "ready", digest: "d".repeat(64), plan: { boundSec: 120, running: false, lastAt: instant, lastByWorker: true, everyHours: 24 } };
	assert.equal(validHostResult(ok), true);
	assert.equal(validHostResult({ ...ok, plan: { ...ok.plan, path: "/etc/x" } }), false, "an extra fact");
	assert.equal(validHostResult({ ...ok, digest: undefined }), false, "a plan carries its digest");
	assert.equal(validHostResult({ ...ok, reason: "Error: EACCES /home/x" }), false, "a closed reason, never an error's text");
	assert.equal(validHostResult({ ...ok, stdout: "x" }), false);
	assert.equal(validHostResult({ version: 1, id: hex(1), op: null, phase: null, state: "refused", reason: "unsupported" }), true, "an unread request's refusal names no operation");
	assert.equal(validHostResult({ version: 1, id: hex(1), op: null, phase: null, state: "applied", reason: "ready" }), false);
	assert.equal(validHostResult({ version: 1, id: hex(1), op: "exec", phase: "plan", state: "refused", reason: "unsupported" }), false);
	const restart = { version: 1, id: hex(2), op: "worker-restart", phase: "plan", state: "planned", reason: "ready", digest: "e".repeat(64), plan: { mode: "now", deadlineMin: null, managed: true, manager: "systemd", jobs: [{ id: "gh-1", ageSec: 30 }], jobsMore: 0, underWay: false, exitCode: 75 } };
	assert.equal(validHostResult(restart), true);
	assert.equal(validHostResult({ ...restart, plan: { ...restart.plan, jobs: [{ id: "gh 1; rm", ageSec: 1 }] } }), false, "a job id holds to its charset");
	assert.equal(validHostResult({ ...restart, plan: { ...restart.plan, manager: "init" } }), false);
});

test("enqueue is host-bound, holds one of 32 pending slots for two minutes, attempts once, and keeps results 7 days and 1,000 jobs", async () => {
	const redis = redisFake();
	const queue = queueFake(redis);
	for (let i = 0; i < HOST_LIMITS.pendingMax; i++) assert.equal((await enqueueHostRequest(queue, request(i), { now: () => instant })).state, "pending");
	assert.equal((await enqueueHostRequest(queue, request(100), { now: () => instant })).refused, "requests-full");
	assert.equal(redis.values.size, 32);
	assert.equal((await enqueueHostRequest(queue, request(0), { now: () => instant })).refused, "invalid-request", "a used id is never a second request");
	assert.equal((await enqueueHostRequest(queue, request(101, { host: "worker-b" }), { now: () => instant })).refused, "wrong-host");
	assert.equal((await enqueueHostRequest(queue, { ...request(102), op: "exec" }, { now: () => instant })).refused, "unsupported");
	const job = queue.jobs.get(hex(0));
	assert.equal(job.data.requestedAt, instant);
	assert.equal(job.data.slot, 0);
	assert.equal(job.opts.attempts, 1, "a host operation is never retried behind a person's back");
	assert.deepEqual(job.opts.removeOnComplete, { age: 7 * 86_400, count: 1000 });
	assert.deepEqual(job.opts.removeOnFail, { age: 7 * 86_400, count: 1000 });
	assert.equal(job.opts.jobId, hex(0), "the job's id is the request's");
	assert.equal(HOST_LIMITS.requestTtlMs, 120_000);
	// A Valkey that does not answer is no refusal: the id is said, and its claim expires on its own.
	const broken = { ...queueFake(), getJob: () => Promise.reject(new Error("down")) };
	assert.deepEqual(await enqueueHostRequest(broken, request(5), { now: () => instant }), { id: hex(5), state: "unknown" });
});

test("readHostRequest says where a request is and passes on only a result that holds to the contract", async () => {
	const queue = queueFake();
	const job = { id: hex(1), data: { ...request(1), requestedAt: instant, slot: 0 }, getState: async () => "waiting" };
	queue.jobs.set(hex(1), job);
	assert.equal((await readHostRequest(queue, hex(1))).state, "pending");
	job.getState = async () => "active";
	assert.equal((await readHostRequest(queue, hex(1))).state, "active");
	job.getState = async () => "completed";
	job.returnvalue = { version: 1, id: hex(1), op: "doctor", phase: "plan", state: "planned", reason: "ready", digest: "d".repeat(64), plan: { boundSec: 120, running: false, lastAt: null, lastByWorker: null, everyHours: 24 } };
	assert.equal((await readHostRequest(queue, hex(1))).state, "done");
	job.returnvalue = { ...job.returnvalue, plan: { ...job.returnvalue.plan, secret: "x" } };
	assert.equal((await readHostRequest(queue, hex(1))).state, "unknown");
	job.returnvalue = { ...job.returnvalue, op: "egress-start", plan: undefined, state: "refused", reason: "egress-off", digest: undefined };
	assert.equal((await readHostRequest(queue, hex(1))).state, "unknown", "an answer for another operation is no answer");
	job.getState = async () => "failed";
	assert.equal((await readHostRequest(queue, hex(1))).state, "failed");
	assert.equal((await readHostRequest(queue, hex(9))).state, "unknown");
	assert.equal((await readHostRequest(queue, "../x")).state, "unknown");
});

function consumerWorld({ operations, now = () => instant } = {}) {
	const redis = redisFake();
	const lines = [];
	class FakeWorker extends EventEmitter {
		constructor(name, handler, options) { super(); this.name = name; this.handler = handler; this.options = options; this.client = Promise.resolve(redis); }
	}
	const calls = [];
	const ops = operations ?? { plan: async (op, input) => { calls.push(["plan", op, input]); return { state: "planned", reason: "ready", digest: "d".repeat(64), plan: { boundSec: 120, running: false, lastAt: null, lastByWorker: null, everyHours: 24 } }; }, apply: async (op, input, expected) => { calls.push(["apply", op, input, expected]); return { state: "applied", reason: "ready", effects: ["start-doctor"] }; } };
	const worker = startHostRequestsWorker({ connection: parseConnection("redis://127.0.0.1:6379"), host: "worker-a", operations: ops, now, Worker: FakeWorker, log: (event, data) => lines.push([event, data]) });
	const job = (over = {}) => {
		const data = { ...request(7), requestedAt: instant, slot: 3, ...over };
		redis.values.set(hostRequestSlotKey(typeof data.host === "string" ? data.host : "worker-a", 3), data.id);
		return { id: data.id, data };
	};
	return { redis, worker, job, lines, calls };
}

test("the consumer answers its own host's requests at concurrency one, logs one line without a value, and releases the slot it was given", async () => {
	const w = consumerWorld();
	assert.equal(w.worker.name, "pi-host-requests@worker-a");
	assert.equal(w.worker.options.concurrency, 1);
	assert.equal(w.worker.options.maxStalledCount, 0, "a request that stalled is never run twice");
	const planned = await w.worker.handler(w.job());
	assert.equal(planned.state, "planned");
	assert.equal(validHostResult(planned), true);
	assert.deepEqual(w.calls, [["plan", "doctor", {}]]);
	assert.equal(w.redis.values.size, 0, "the slot is released by its holder");
	assert.deepEqual(w.lines, [["host_request", { id: hex(7), op: "doctor", phase: "plan", by: "alice", state: "planned", reason: "ready" }]]);
	const applied = await w.worker.handler(w.job({ phase: "apply", expected: "d".repeat(64) }));
	assert.equal(applied.state, "applied");
	assert.deepEqual(w.calls.at(-1), ["apply", "doctor", {}, "d".repeat(64)]);
});

test("the consumer refuses another host's request, an expired one, a future one and an unknown version or operation, and asks no operation", async () => {
	const w = consumerWorld();
	const answer = async (over, now = null) => {
		const world = now ? consumerWorld({ now }) : w;
		const got = await world.worker.handler(world.job(over));
		assert.equal(world.calls.length, 0, `${JSON.stringify(over)}: nothing was planned or applied`);
		assert.equal(world.redis.values.size, 0, "a refused request releases its slot too");
		assert.equal(validHostResult(got), true, JSON.stringify(got));
		return got;
	};
	assert.equal((await answer({ host: "worker-b" })).reason, "wrong-host");
	assert.equal((await answer({}, () => instant + HOST_LIMITS.requestTtlMs + 1)).reason, "expired");
	assert.equal((await answer({ requestedAt: instant + HOST_LIMITS.aheadMs + 1 })).reason, "expired", "a request stamped from the future");
	assert.equal((await answer({ requestedAt: "soon" })).reason, "expired");
	const version = await answer({ version: 2 });
	assert.equal(version.reason, "unsupported");
	const op = await answer({ op: "exec" });
	assert.deepEqual([op.reason, op.op], ["unsupported", null]);
	assert.equal((await answer({ by: "Mallory!" })).reason, "invalid-request");
	assert.equal((await answer({ phase: "apply" })).reason, "invalid-request", "an apply without its plan's digest");
});

test("an operation that throws, or answers outside the contract, is said as unavailable (refused for a plan, unknown for an apply)", async () => {
	const throwing = consumerWorld({ operations: { plan: async () => { throw new Error("EACCES /home/secret"); }, apply: async () => { throw new Error("boom"); } } });
	const plan = await throwing.worker.handler(throwing.job());
	assert.deepEqual([plan.state, plan.reason], ["refused", "unavailable"]);
	assert.doesNotMatch(JSON.stringify(plan), /EACCES|secret/);
	const apply = await throwing.worker.handler(throwing.job({ phase: "apply", expected: "a".repeat(64) }));
	assert.deepEqual([apply.state, apply.reason], ["unknown", "unavailable"]);
	const leaky = consumerWorld({ operations: { plan: async () => ({ state: "planned", reason: "ready", digest: "d".repeat(64), plan: { path: "/etc/shadow" } }), apply: async () => ({ state: "applied", reason: "Error: oops" }) } });
	assert.deepEqual([(await leaky.worker.handler(leaky.job())).reason], ["unavailable"]);
	assert.equal((await leaky.worker.handler(leaky.job({ phase: "apply", expected: "a".repeat(64) }))).state, "unknown");
});

test("the registry row: hostRequests is the version a worker answers, restartNeeded names keys only, and an older row reads as none and unknown", async () => {
	assert.equal(parseHostRequests("1"), 1);
	for (const raw of ["", "0", "-1", "1.5", "abc", undefined, null, "1000"]) assert.equal(parseHostRequests(raw), null, String(raw));
	assert.equal(hostNamesField(["PI_JOB_IMAGE", "PI_CONCURRENCY", "PI_CONCURRENCY"], "envKey"), '["PI_CONCURRENCY","PI_JOB_IMAGE"]');
	assert.equal(hostNamesField(["sk-live=abc", "PI_X"], "envKey"), '["PI_X"]', "a name off the grammar never rides, a value never can");
	assert.equal(hostNamesField([], "envKey"), "[]");
	assert.deepEqual(parseHostNames("[]", "envKey"), []);
	assert.equal(parseHostNames("", "envKey"), null);
	assert.equal(parseHostNames('["lower"]', "envKey"), null);
	const rows = { "host:h:new": { name: "new", beatAt: String(instant), hostRequests: "1", restartNeeded: '["PI_JOB_IMAGE"]' }, "host:h:old": { name: "old", beatAt: String(instant) } };
	const redis = { smembers: async () => ["new", "old"], hgetall: async (key) => rows[key] ?? {}, srem: async () => 0 };
	const read = await readLiveHosts(redis, { now: () => instant });
	const byName = Object.fromEntries(read.hosts.map((h) => [h.name, h]));
	assert.equal(byName.new.hostRequests, 1);
	assert.deepEqual(byName.new.restartNeeded, ["PI_JOB_IMAGE"]);
	assert.equal(byName.old.hostRequests, null, "a worker from before the field answers no request");
	assert.equal(byName.old.restartNeeded, null, "and whether it needs a restart is not known");
});

test("PI_HOST_REQUESTS: on unless 0, and any other value refuses to boot", () => {
	assert.equal(hostRequestsEnabled({}), true);
	assert.equal(hostRequestsEnabled({ PI_HOST_REQUESTS: "" }), true);
	assert.equal(hostRequestsEnabled({ PI_HOST_REQUESTS: "1" }), true);
	assert.equal(hostRequestsEnabled({ PI_HOST_REQUESTS: "0" }), false);
	for (const bad of ["false", "off", "no", " 0"]) assert.throws(() => hostRequestsEnabled({ PI_HOST_REQUESTS: bad }), /invalid PI_HOST_REQUESTS/);
});

// Security review of #1293: `RegExp.test` coerces, so a one-element array passed as a string field.
test("a field of a request or a result is a string before any pattern is asked of it: a one-element array is refused", async () => {
	for (const patch of [{ id: [hex(1)] }, { host: [["worker-a"]] }, { by: ["alice"] }, { phase: "apply", expected: ["b".repeat(64)] }]) {
		assert.equal(hostRequestOf({ ...request(1), ...patch }).refused, "invalid-request", JSON.stringify(patch));
	}
	const plan = { boundSec: 120, running: false, lastAt: null, lastByWorker: null, everyHours: null };
	assert.equal(validHostResult({ version: 1, id: [hex(1)], op: "doctor", phase: "plan", state: "planned", reason: "ready", digest: "c".repeat(64), plan }), false);
	assert.equal(validHostResult({ version: 1, id: hex(1), op: "doctor", phase: "plan", state: "planned", reason: "ready", digest: ["c".repeat(64)], plan }), false);
	assert.equal((await readHostRequest(queueFake(), [hex(1)])).state, "unknown");
	assert.equal((await enqueueHostRequest(queueFake(), { ...request(2), by: ["alice"] }, { now: () => instant })).refused, "invalid-request");
	// The consumer: an array never rides into the log line or the answer.
	const w = consumerWorld();
	const got = await w.worker.handler({ id: hex(3), data: { ...request(3), id: [hex(3)], by: ["alice"], requestedAt: instant, slot: 0 } });
	assert.equal(got.id, hex(3), "the job's own id, a string");
	assert.equal(got.reason, "invalid-request");
	assert.deepEqual(w.lines.map(([, d]) => [typeof d.id, d.by]), [["string", null]]);
	assert.equal(w.calls.length, 0);
});

test("a secret's set carries its sealed value with its apply alone, its job goes as it ends, and its answer is read apart (#1293 PR 5)", async () => {
	const sealed = { v: 1, keyId: "0123456789abcdef", epk: "A".repeat(43), nonce: "B".repeat(16), ct: "C".repeat(40) };
	const secret = (n, phase, input) => request(n, { op: "env-set", phase, ...(phase === "apply" ? { expected: "e".repeat(64) } : {}), input });
	const add = { key: "WEBHOOK_SECRET", mode: "add", restart: "now" };
	assert.deepEqual(hostRequestOf(secret(1, "plan", add)).request.input, add);
	assert.equal(hostRequestOf(secret(1, "plan", { ...add, sealed })).refused, "invalid-request", "a plan never carries a value");
	assert.equal(hostRequestOf(secret(1, "apply", add)).refused, "invalid-request", "a secret's apply carries its sealed value");
	assert.equal(hostRequestOf(secret(1, "plan", { ...add, appHook: true })).refused, "invalid-request", "the App's webhook secret is asked with the apply alone");
	assert.deepEqual(hostRequestOf(secret(1, "apply", { ...add, sealed, appHook: true })).request.input, { ...add, sealed, appHook: true });
	assert.equal(hostRequestOf(secret(1, "apply", { ...add, sealed: { ...sealed, keyId: ["0123456789abcdef"] } })).refused, "invalid-request", "a sealed value's fields are strings");
	const redis = redisFake();
	const queue = queueFake(redis);
	assert.equal((await enqueueHostRequest(queue, secret(2, "plan", add), { now: () => instant })).state, "pending");
	assert.equal((await enqueueHostRequest(queue, secret(3, "apply", { ...add, sealed }), { now: () => instant })).state, "pending");
	assert.deepEqual([queue.jobs.get(hex(2)).opts.removeOnComplete, queue.jobs.get(hex(2)).opts.removeOnFail], [{ age: 7 * 86_400, count: 1000 }, { age: 7 * 86_400, count: 1000 }], "a plan's answer is kept as any other");
	assert.deepEqual([queue.jobs.get(hex(3)).opts.removeOnComplete, queue.jobs.get(hex(3)).opts.removeOnFail], [true, true], "a sealed value's job goes when it completes or fails");
	// Its answer, once its job is gone, is read from its own key through the same allowlist, for its host and operation.
	queue.jobs.delete(hex(3));
	const answer = { version: 1, id: hex(3), op: "env-set", phase: "apply", state: "applied", reason: "ready", effects: ["write-env"] };
	redis.values.set(hostRequestResultKey("worker-a", hex(3)), JSON.stringify(answer));
	assert.deepEqual(await readHostRequest(queue, hex(3), { host: "worker-a", op: "env-set" }), { id: hex(3), state: "done", result: answer });
	assert.deepEqual(await readHostRequest(queue, hex(3), { host: "worker-a", op: "doctor" }), { id: hex(3), state: "unknown", gone: true }, "another operation's answer is no answer");
	assert.deepEqual(await readHostRequest(queue, hex(3), { host: "worker-b", op: "env-set" }), { id: hex(3), state: "unknown", gone: true }, "another host's queue");
	redis.values.set(hostRequestResultKey("worker-a", hex(3)), JSON.stringify({ ...answer, plan: { value: "x" } }));
	assert.deepEqual(await readHostRequest(queue, hex(3), { host: "worker-a", op: "env-set" }), { id: hex(3), state: "unknown", gone: true }, "an answer off the contract");
});
