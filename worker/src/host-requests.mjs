/**
 * Host requests (issue #1293, `INT-HOST-REQUESTS`): the console asks a host's own worker for a host operation through a
 * host-bound control queue, `pi-host-requests@<host>`, built as the sandbox control queue is (`sandbox-prepare-requests.mjs`,
 * `INT-SANDBOX-CONTROL-CONTRACT`) and never the paid processor: no run slot, no reservation, no run record, no status
 * comment, no model call, and no `pi-jobs` discovery (the name does not start with `pi-jobs`).
 *
 *   - Each request is rebuilt field by field from the closed vocabulary (`setup-contract.mjs`: `HOST_OPERATIONS`, each
 *     operation's input), at the enqueue and again at the consumer, so no request carries a command, an executable, an
 *     argument vector, a path, an environment or a token.
 *   - 32 pending slots per host, each `SET host:req:pending:<host>:<n> <id> NX PX 120000`, released only by their holder.
 *   - `jobId` is the request's id (32 hex); attempts one, since a host operation is never retried behind a person's back;
 *     results in the job's return value, kept 7 days and 1,000 jobs.
 *   - A request lives two minutes: the consumer refuses an older one as `expired`, and the console stops waiting sooner.
 *   - The consumer runs at concurrency one, and logs one line per request (its operation, phase, id and who asked; never
 *     a value). A host whose own `.env` sets `PI_HOST_REQUESTS=0` starts none.
 *   - A request that carries a sealed value (issue #1293 PR 5, `INT-HOST-SEAL-KEY`: a secret's `env-set` apply, and since
 *     PR 6b a sign-in's answer, `auth-login`'s `answer` step) is removed
 *     from Valkey when it completes or fails (`removeOnComplete`, `removeOnFail`), so its ciphertext lives only while it
 *     waits or runs; its answer, which never holds the value, is kept beside it for the request's two minutes
 *     (`host:req:result:<host>:<id>`), where the console reads it.
 *
 * Authority is write access to Valkey (the owner's decision, 2026-12-09); what a writer of Valkey can still ask is
 * `OQ-063`.
 */
import { Worker } from "bullmq";
import { randomBytes } from "node:crypto";
import { endsWithItsClient } from "./bullmq-internals.mjs";
import { makeQueue } from "./queue.mjs";
import { assertJudgedConnection, onValkeyError } from "./connection.mjs";
import { TOKEN_NAME_RE } from "./console-tokens.mjs";
import { WORKER_NAME_RE, hostRequestsQueueName } from "./worker-name.mjs";
import { RELEASE_IF_MINE } from "./fleet-lease.mjs";
import { ELSEWHERE_LIMITS, HOST_LIMITS, HOST_OPERATIONS, HOST_PHASES, HOST_REQUESTS_VERSION, MACHINE_KEPT_APART, MACHINE_OPERATIONS, hostInputOf, loginAnswerOp, validHostResult } from "./setup-contract.mjs";

export { hostRequestsQueueName } from "./worker-name.mjs";

const REQUEST_OP_TIMEOUT_MS = 3_000;
const HEX32 = /^[a-f0-9]{32}$/;
const HEX64 = /^[a-f0-9]{64}$/;
/**
 * A pattern test that takes a string alone: `RegExp.test` coerces, so `["<32 hex>"]` passed as an id and rode into the
 * log line and the result (security review of #1293). Every field of a request or a result is tested through this.
 */
const is = (re, v) => typeof v === "string" && re.test(v);
const object = (v) => v !== null && typeof v === "object" && !Array.isArray(v);

/** An answer as its job returns it where the answer is kept apart: a log's lines taken out, every other field as it is. */
export const withoutLines = (result) => (result?.plan?.shown ? { ...result, plan: { ...result.plan, shown: null } } : result);

/** One pending slot's key; the family `host:*` already names (`docs/backup.md`), a request's claim and nothing else. */
export const hostRequestSlotKey = (host, slot) => `host:req:pending:${host}:${slot}`;
/** A sealed request's answer once its job is gone (issue #1293 PR 5), for the request's two minutes: never a value. */
export const hostRequestResultKey = (host, id) => `host:req:result:${host}:${id}`;
/** Whether a request carries a sealed value (a secret's set, a sign-in's answer): its job is removed when it ends, and its answer kept apart. */
export const carriesSealed = (request) => (request?.op === "env-set" || ["forge-connect", "valkey-own"].includes(request?.op) || loginAnswerOp(request?.op, request?.input)) && request?.input?.sealed !== undefined;
/**
 * Issue #1359 (row 11): whether a request's job is removed when it ends and its answer kept apart for its two minutes, as a
 * sealed one's: one that carries a value, and the apply of a copy of a triggers file (it carries the file's text) and of a
 * log's read (its answer carries the log's lines). Their plans carry neither, so a worker from before them answers a plan
 * `unsupported` on a job that is kept, which the console reads and says; an apply follows a planned answer alone. Issue #1361:
 * so is the worker's own log (`service-log`), and #1362 what `MACHINE_KEPT_APART` names beside it.
 */
export const keptApart = (request) => carriesSealed(request) || (request?.phase === "apply" && (request?.op === "triggers-copy" || request?.op === "resident-log" || MACHINE_KEPT_APART.includes(request?.op)));

/** `metaWrite` is `makeQueue`'s (issue #1036): false for a reader that writes nothing by building its queues. */
export function makeHostRequestsQueue(connection, { host, metaWrite = true } = {}) {
	return makeQueue(connection, { name: hostRequestsQueueName(host), metaWrite });
}

/**
 * A request rebuilt from its closed fields, `{ request }`, or `{ refused }` with a closed reason: an unknown version or
 * operation is `unsupported`, anything else that does not hold to the contract `invalid-request`. A plan carries no
 * `expected`; an apply carries the plan's 64-hex digest.
 */
export function hostRequestOf(raw) {
	if (!object(raw) || raw.version !== HOST_REQUESTS_VERSION) return { refused: "unsupported" };
	if (!HOST_OPERATIONS.includes(raw.op)) return { refused: "unsupported" };
	if (!is(HEX32, raw.id) || !is(WORKER_NAME_RE, raw.host) || !is(TOKEN_NAME_RE, raw.by) || !HOST_PHASES.includes(raw.phase)) return { refused: "invalid-request" };
	if (raw.phase === "apply" ? !is(HEX64, raw.expected) : raw.expected !== undefined) return { refused: "invalid-request" };
	const input = hostInputOf(raw.op, raw.input);
	if (input === null) return { refused: "invalid-request" };
	// Issue #1293 (PR 5): a secret's set carries its sealed value with the apply alone, and asks for the App's webhook
	// secret there alone: a plan that carried a value would hold it in Valkey for nothing.
	if (raw.op === "env-set" && input.mode !== undefined && ((raw.phase === "apply") !== (input.sealed !== undefined) || (input.appHook !== undefined && raw.phase !== "apply"))) return { refused: "invalid-request" };
	// Issue #1293 (PR 6b): a sign-in's answer rides its apply alone, sealed, as a secret's value does.
	if (loginAnswerOp(raw.op, input) && (raw.phase === "apply") !== (input.sealed !== undefined)) return { refused: "invalid-request" };
	// Issue #1361: a person's confirm rides the apply of a machine operation alone; one without it is refused by the operations.
	if (MACHINE_OPERATIONS.includes(raw.op) && raw.phase === "plan" && input.confirm !== undefined) return { refused: "invalid-request" };
	// Issue #1362: a forge's token and a global file's text ride their apply alone, as every value does.
	if (["forge-connect", "valkey-own"].includes(raw.op) && (raw.phase === "apply") !== (input.sealed !== undefined)) return { refused: "invalid-request" };
	if (raw.op === "global-write" && (raw.phase === "apply" && input.becomes !== null) !== (input.text !== undefined)) return { refused: "invalid-request" };
	return { request: { version: HOST_REQUESTS_VERSION, id: raw.id, host: raw.host, by: raw.by, op: raw.op, phase: raw.phase, ...(raw.phase === "apply" ? { expected: raw.expected } : {}), input } };
}

const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

function bounded(promise, timeoutMs = REQUEST_OP_TIMEOUT_MS) {
	return new Promise((resolve, reject) => {
		const timer = setTimeout(() => reject(new Error("host request did not answer")), timeoutMs);
		Promise.resolve(promise).then((r) => { clearTimeout(timer); resolve(r); }, (e) => { clearTimeout(timer); reject(e); });
	});
}

/** Release a request's own claim: only while the slot still names this request (the holder), never another's. */
async function releaseSlot(redis, data) {
	if (!Number.isInteger(data?.slot) || data.slot < 0 || data.slot >= HOST_LIMITS.pendingMax || !is(WORKER_NAME_RE, data?.host) || !is(HEX32, data?.id)) return;
	await bounded(redis.eval(RELEASE_IF_MINE, 1, hostRequestSlotKey(data.host, data.slot), data.id)).catch(() => {});
}

/**
 * Put a request on its host's queue: `{ id, state: "pending" }`, `{ refused }` (nothing was asked: a request that does not
 * hold to the contract, another host's queue, a used id, or 32 requests already pending), or `{ id, state: "unknown" }`
 * where Valkey did not confirm it (the request may still land, and expires with its slot).
 */
export async function enqueueHostRequest(queue, raw, { now = Date.now, random = randomBytes } = {}) {
	const parsed = hostRequestOf({ ...raw, version: raw?.version ?? HOST_REQUESTS_VERSION, id: raw?.id ?? random(16).toString("hex") });
	if (parsed.refused) return { refused: parsed.refused };
	const request = parsed.request;
	if (queue?.name !== hostRequestsQueueName(request.host)) return { refused: "wrong-host" };
	let redis;
	let slot = null;
	try {
		if (await bounded(queue.getJob(request.id))) return { refused: "invalid-request" };
		redis = await bounded(queue.client);
		for (let i = 0; i < HOST_LIMITS.pendingMax; i++) {
			const taken = await bounded(redis.set(hostRequestSlotKey(request.host, i), request.id, "PX", HOST_LIMITS.requestTtlMs, "NX"));
			if (taken === "OK") { slot = i; break; }
		}
		if (slot === null) return { refused: "requests-full" };
		const stored = { ...request, requestedAt: Number(now()), slot };
		const keep = { age: HOST_LIMITS.resultAgeSeconds, count: HOST_LIMITS.resultCount };
		// A sealed value's job goes when it ends, completed or failed: its ciphertext is never kept past its answer. So does a
		// copy's text and a log's lines (issue #1359).
		const sealed = keptApart(request);
		await bounded(queue.add("host-request", stored, { jobId: request.id, attempts: 1, removeOnComplete: sealed ? true : keep, removeOnFail: sealed ? true : keep }));
		const saved = await bounded(queue.getJob(request.id));
		const back = saved ? hostRequestOf(saved.data) : null;
		if (!back?.request || !same(back.request, request) || saved.data.slot !== slot) {
			// A sealed request read back as another is taken off the queue at once, never left there for its host.
			if (sealed && saved) await bounded(saved.remove()).catch(() => {});
			await releaseSlot(redis, stored);
			return { refused: "invalid-request" };
		}
		return { id: request.id, state: "pending" };
	} catch {
		// A timed-out add can still land on reconnect. Its claim is kept until it expires; the id says which to look for.
		return { id: request.id, state: "unknown" };
	}
}

/**
 * Where a request is: `pending` (waiting for its host), `active` (its host is answering), `done` with the host's result
 * read back through `validHostResult`, `failed` (the consumer threw), or `unknown` (no such job, or an answer that does
 * not read). `unreachable` where Valkey did not answer the read.
 */
export async function readHostRequest(queue, id, { host = null, op = null } = {}) {
	if (!is(HEX32, id)) return { id: null, state: "unknown" };
	try {
		const job = await bounded(queue.getJob(id));
		if (!job) {
			// A sealed request's job is gone once answered: its answer is kept apart, read through the same allowlist.
			if (is(WORKER_NAME_RE, host) && queue?.name === hostRequestsQueueName(host)) {
				const redis = await bounded(queue.client);
				const raw = await bounded(redis.get(hostRequestResultKey(host, id)));
				let result = null;
				// Issue #1359: a log's answer is the largest kept apart (`ELSEWHERE_LIMITS.answerKeptBytes`).
				try { result = typeof raw === "string" && raw.length <= ELSEWHERE_LIMITS.answerKeptBytes ? JSON.parse(raw) : null; } catch { result = null; }
				if (result !== null && validHostResult(result) && result.id === id && (op === null || result.op === null || result.op === op)) return { id, state: "done", result };
			}
			return { id, state: "unknown", gone: true };
		}
		const parsed = hostRequestOf(job.data);
		if (parsed.refused || job.id !== id) return { id, state: "unknown" };
		const raw = await bounded(job.getState());
		if (raw === "completed") {
			const result = job.returnvalue;
			if (!validHostResult(result) || result.id !== id || (result.op !== null && result.op !== parsed.request.op)) return { id, state: "unknown" };
			return { id, state: "done", result };
		}
		if (raw === "failed") return { id, state: "failed" };
		if (raw === "active") return { id, state: "active" };
		return { id, state: ["waiting", "prioritized", "delayed", "paused", "waiting-children"].includes(raw) ? "pending" : "unknown" };
	} catch {
		return { id, state: "unknown", unreachable: true };
	}
}

/**
 * Wait for a request's answer, up to `timeoutMs`: the host's result, or `{ state: "timeout", last }` with where the
 * request last was. Polled, so nothing holds a blocking connection for a person's preview.
 */
export async function waitHostRequest(queue, id, { timeoutMs, pollMs = 200, now = Date.now, sleep = (ms) => new Promise((r) => setTimeout(r, ms)), host = null, op = null } = {}) {
	const until = Number(now()) + timeoutMs;
	let last = { id, state: "unknown" };
	for (;;) {
		last = await readHostRequest(queue, id, { host, op });
		if (last.state === "done" || last.state === "failed") return last;
		if (Number(now()) >= until) return { id, state: "timeout", last: last.state };
		await sleep(Math.min(pollMs, Math.max(1, until - Number(now()))));
	}
}

/** How many of a machine's last requests a page reads. */
export const REQUESTS_LISTED = 50;
/** Where a listed request stands. `no-answer`: its two minutes passed, or its host ended while it had it. */
export const LISTED_STATES = Object.freeze(["sent", "taken", "done", "refused", "no-answer"]);

/**
 * The last requests a machine was sent, newest first (issue #1361): `{ rows, more }`, each row `{ id, op, phase, by, at, endedAt,
 * state, result, reason }`, rebuilt from the closed request and the host's answer read through its allowlist. Never an input,
 * a plan or a line of an answer. A request whose job goes when it ends (`keptApart`: a secret, a sign-in's answer, a log, a copied
 * file) is here only while it waits or runs; the audit has it. Throws where Valkey did not answer: that is no empty list.
 */
export async function listHostRequests(queue, { limit = REQUESTS_LISTED, now = Date.now } = {}) {
	const most = Math.max(1, Math.min(REQUESTS_LISTED, limit));
	const groups = await bounded(Promise.all([["completed"], ["failed"], ["active"], ["waiting", "paused", "prioritized", "delayed"]].map(async (types) => ({ types, jobs: await queue.getJobs(types, 0, most) }))));
	const rows = [];
	for (const { types, jobs } of groups) for (const job of jobs) {
		const request = job ? hostRequestOf(job.data).request : null;
		if (!request || !Number.isSafeInteger(job.data.requestedAt)) continue;
		const row = { id: request.id, op: request.op, phase: request.phase, by: request.by, at: job.data.requestedAt, endedAt: Number.isSafeInteger(job.finishedOn) ? job.finishedOn : null, state: "sent", result: null, reason: null };
		if (types[0] === "active") row.state = "taken";
		else if (types[0] === "failed") row.state = "no-answer";
		else if (types[0] === "completed") {
			const result = validHostResult(job.returnvalue) && job.returnvalue.id === request.id ? job.returnvalue : null;
			row.state = result === null || result.reason === "expired" ? "no-answer" : result.state === "refused" ? "refused" : "done";
			if (result !== null) Object.assign(row, { result: result.state, reason: result.reason });
		} else if (Number(now()) - row.at > HOST_LIMITS.requestTtlMs) row.state = "no-answer";
		rows.push(row);
	}
	const sorted = [...new Map(rows.map((r) => [r.id, r])).values()].sort((a, b) => b.at - a.at || a.id.localeCompare(b.id));
	return { rows: sorted.slice(0, most), more: sorted.length > most };
}

/**
 * The consumer on this host's queue, at concurrency one, beside the job processor and never inside it. `operations` is
 * `{ plan(op, input), apply(op, input, expected) }` (`host-operations.mjs`), each answering `{ state, reason, digest?,
 * effects?, plan? }`. A request for another host is refused `wrong-host`, one older than two minutes (or stamped more than
 * 30 seconds ahead of this host's clock) `expired`, an unknown version or operation `unsupported`; every answer is one
 * log line. A slot is released by its holder once the request is answered.
 */
export function startHostRequestsWorker({ connection, host, operations, now = Date.now, Worker: WorkerClass = Worker, workerOptions = {}, log = () => {} } = {}) {
	assertJudgedConnection(connection);
	if (!operations || typeof operations.plan !== "function" || typeof operations.apply !== "function") throw new Error("the host request worker needs its operations");
	const name = hostRequestsQueueName(host);
	const worker = new WorkerClass(name, async (job) => {
		const data = job.data;
		const parsed = hostRequestOf(data);
		const id = is(HEX32, data?.id) ? data.id : is(HEX32, job.id) ? job.id : "0".repeat(32);
		const known = parsed.request ?? null;
		const answer = (state, reason, extra = {}) => ({ version: HOST_REQUESTS_VERSION, id, op: known?.op ?? (HOST_OPERATIONS.includes(data?.op) ? data.op : null), phase: known?.phase ?? (HOST_PHASES.includes(data?.phase) ? data.phase : null), state, reason, ...extra });
		let result;
		const redis = await worker.client;
		try {
			if (parsed.refused) result = answer("refused", parsed.refused);
			else if (known.host !== host) result = answer("refused", "wrong-host");
			else if (!Number.isSafeInteger(data.requestedAt) || Number(now()) < data.requestedAt - HOST_LIMITS.aheadMs || Number(now()) - data.requestedAt > HOST_LIMITS.requestTtlMs) result = answer("refused", "expired");
			else {
				let got;
				try {
					// The request's own id, host and stamp, which a sealed value is bound to (`INT-HOST-SEAL-KEY`).
					// And who asked, which a backup's record names (issue #1322 PR 11): a token's name, never more.
					got = known.phase === "plan" ? await operations.plan(known.op, known.input) : await operations.apply(known.op, known.input, known.expected, { id: known.id, host: known.host, requestedAt: data.requestedAt, by: known.by });
				} catch {
					got = { state: known.phase === "apply" ? "unknown" : "refused", reason: "unavailable" };
				}
				const extra = { ...(got?.digest ? { digest: got.digest } : {}), ...(Array.isArray(got?.effects) ? { effects: got.effects } : {}), ...(got?.plan ? { plan: got.plan } : {}) };
				result = answer(got?.state ?? "unknown", got?.reason ?? "unavailable", extra);
				// An answer this contract does not hold to is no answer: said as unknown, never passed on.
				if (!validHostResult(result)) result = answer(known.phase === "apply" ? "unknown" : "refused", "unavailable");
			}
		} finally {
			await releaseSlot(redis, data);
		}
		// A sealed request's job is removed as it ends, so its answer is kept apart for the console, its two minutes.
		if (known && keptApart(known)) await bounded(redis.set(hostRequestResultKey(known.host, known.id), JSON.stringify(result), "PX", HOST_LIMITS.requestTtlMs)).catch(() => {});
		log("host_request", { id, op: result.op, phase: result.phase, by: known ? known.by : null, state: result.state, reason: result.reason });
		// Issue #1359: what the job returns BullMQ copies into the queue's events stream, which keeps it past the job and past any
		// two minutes. So a request whose answer is kept apart returns it without what only that answer may hold, a log's lines
		// (`shown`): the whole answer is the one kept apart above, read by the console where the job is gone.
		return known && keptApart(known) ? withoutLines(result) : result;
	}, { lockDuration: 30_000, ...workerOptions, connection, concurrency: 1, maxStalledCount: 0 });
	onValkeyError(worker, "host request worker");
	endsWithItsClient(worker);
	return worker;
}
