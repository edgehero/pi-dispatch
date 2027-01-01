/**
 * Durable approval requests (issue #649). Every transition is a Valkey compare-and-set: a label, queue payload or
 * a second reply cannot replace the first accepted decision. Pending requests never expire as keys: the deadline
 * produces a durable decline instead. Callers authorize the actor before decide and keep this private store's text
 * out of run records and logs. Claiming again with the same job id supports infrastructure retry after queue.add.
 */
import { createHash } from "node:crypto";
import { readableActor } from "./decision-actor.mjs";
import { queueKey } from "./bullmq-internals.mjs";
import { ANSWER_TEXT_MAX_BYTES, scrubAnswerText } from "./console-answer.mjs";
import { forgeDeliveryJobId } from "./job-id.mjs";
import { FORGE_JOB_RETENTION_MS } from "./retention.mjs";
import { REQUEST_APPROVAL_CHOICES_MAX, REQUEST_APPROVAL_OWN, REQUEST_CHOICE_KEY_RE, REQUEST_CHOICE_LABEL_MAX, REQUEST_EFFECT_MAX, REQUEST_SUMMARY_MAX } from "./request-contract.mjs";

/**
 * How long a finished or cancelled request is kept, in MILLISECONDS (the `PEXPIRE` below, and the expiry comment's NX
 * mark in start.mjs): a day past a forge job's retention, so the evidence of a decision outlives every queued job that
 * could still carry its request id, the expiry job (a forge-kind job built from the request's `resumeJob`) included.
 * Derived, so lengthening the forge retention cannot leave it shorter than the jobs it answers for. Interpolated into
 * the script as a plain integer, so its text is what it was when this was the literal 32 days.
 */
export const APPROVAL_FINISHED_TTL_MS = FORGE_JOB_RETENTION_MS + 86_400_000;
export const APPROVAL_PREFIX = "run:approval:";
export const APPROVAL_DUE_KEY = `${APPROVAL_PREFIX}due`;
/**
 * Issue #1309: every request nobody ended yet, scored by when it was asked: the console's list of what waits, as the questions'
 * `run:question:open` is. The deadline index above holds only the requests with a deadline, and the run that asked leaves the run
 * history long before a request without one ends, while it still blocks its item.
 *
 * AN ENTRY IS A HINT, the record the truth: a worker of an earlier release ends a request and leaves its entry, so whoever reads
 * the list reads each record, goes on past the ended ones (`open`), and the sweep takes those out (`tidyOpen`). What an earlier
 * release asked and did not list, `fillOpen` adds as a worker starts.
 */
export const APPROVAL_OPEN_KEY = `${APPROVAL_PREFIX}open`;
/** The first release whose worker keeps that list. While a live worker is older, a request it asked may be in no list. */
export const APPROVAL_OPEN_SINCE = "5.7.0";
/** The most open requests one read of the list takes, the newest, and how many entries it looks through for them. */
export const APPROVALS_OPEN_READ = 200;
export const APPROVALS_OPEN_LOOKED = 5_000;
/** How much of the keyspace `fillOpen` looks through: keys a step, and steps, past which it stops and says so. */
export const APPROVAL_FILL_STEP = 500;
export const APPROVAL_FILL_STEPS = 2_000;
const ID = /^[A-Za-z0-9._:-]{1,200}$/;
const word = (v, max = 256) => typeof v === "string" && v.length > 0 && v.length <= max && !/[\u0000-\u001f\u007f]/u.test(v);
const instant = (v) => Number.isSafeInteger(v) && v >= 0;
const key = (id) => `${APPROVAL_PREFIX}request:${id}`;
export const approvalDueKey = (host) => `${APPROVAL_DUE_KEY}:${createHash("sha256").update(host).digest("hex")}`;

/** A derived target key, shared by publish and find; no attacker text is put in a Valkey key. */
export function approvalTargetKey(job) {
	if (!word(job?.kind) || !word(job?.repo) || !["issue", "pull_request"].includes(job?.target?.type) || !Number.isSafeInteger(job.target.number) || job.target.number <= 0) return null;
	return `${APPROVAL_PREFIX}target:${createHash("sha256").update(JSON.stringify([job.kind, job.repo, job.target.type, job.target.number])).digest("hex")}`;
}

function normalized(request) {
	if (request?.version !== undefined && request.version !== 1) return null;
	if (request?.sessionDigest !== undefined && (typeof request.sessionDigest !== "string" || !/^[a-f0-9]{64}$/.test(request.sessionDigest))) return null;
	if (!request || !ID.test(request.requestId ?? "") || !ID.test(request.runId ?? "") || !approvalTargetKey(request) || !word(request.action, 128) || !word(request.toolCallId) || !word(request.configDigest) || !word(request.sessionKey) || !word(request.host) || !instant(request.createdAt)) return null;
	if (request.hostQueue !== undefined && request.hostQueue !== null && (typeof request.hostQueue !== "string" || !/^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/.test(request.host) || request.hostQueue !== `pi-jobs@${request.host}`)) return null;
	if (request.expiresAt !== undefined && (!instant(request.expiresAt) || request.expiresAt <= request.createdAt)) return null;
	const out = { version: 1, requestId: request.requestId, runId: request.runId, kind: request.kind, repo: request.repo, target: { type: request.target.type, number: request.target.number }, action: request.action, toolCallId: request.toolCallId, configDigest: request.configDigest, sessionKey: request.sessionKey, host: request.host, createdAt: request.createdAt };
	if (request.expiresAt !== undefined) out.expiresAt = request.expiresAt;
	if (request.sessionDigest !== undefined) out.sessionDigest = request.sessionDigest;
	if (request.hostQueue !== undefined && request.hostQueue !== null) out.hostQueue = request.hostQueue;
	// Routing data is worker-authored and private; its JSON must remain bounded before it reaches Valkey.
	if (request.resumeJob !== undefined) {
		if (!request.resumeJob || typeof request.resumeJob !== "object" || Array.isArray(request.resumeJob)) return null;
		out.resumeJob = request.resumeJob;
	}
	if (Buffer.byteLength(JSON.stringify(out)) > 128 * 1024) return null;
	// Issue #1238: the request's PRIVATE copy of its summary and its request fields, scrubbed by the worker that parked it
	// (request-fields.mjs readApprovalHandoff), kept beside the identity and bound to it, each to its own bound so the
	// identity's stays what it was. No version: every reader of this store refuses a version above 1 (state-invalid, with
	// no newer path), and each keeps a field it does not know as it is (the scripts re-encode the whole record).
	if (request.summary !== undefined) {
		if (typeof request.summary !== "string" || request.summary.length > REQUEST_SUMMARY_MAX) return null;
		out.summary = request.summary;
	}
	if (request.request !== undefined) {
		if (!request.request || typeof request.request !== "object" || Array.isArray(request.request) || Buffer.byteLength(JSON.stringify(request.request)) > APPROVAL_REQUEST_MAX_BYTES) return null;
		out.request = request.request;
	}
	// Issue #1571: what a run proposes for protected files, as the worker judged it on the branch (protected-change.mjs). JSON in one
	// string, so no script of this store ever re-encodes a list in it. Private: an operator's read alone.
	if (request.change !== undefined) {
		if (typeof request.change !== "string" || Buffer.byteLength(request.change) > APPROVAL_CHANGE_MAX_BYTES) return null;
		out.change = request.change;
	}
	return out;
}

/** Issue #1571: the most bytes a proposed change takes in its record. */
export const APPROVAL_CHANGE_MAX_BYTES = 384 * 1024;

/** Issue #1238: the most bytes a request's fields take in its record, as JSON (the question record's bound). */
export const APPROVAL_REQUEST_MAX_BYTES = 192 * 1024;

/**
 * Issue #1238: a request's named choices beside Approve and Decline, `[{ key, label, effect? }]`, held to the request
 * contract's rule once more (a key of its shape, never approve or decline, a label of one line), or null for a request
 * without any. An operator's read only (the approval's buttons in Needs you and on the run page), never a viewer's, an
 * agent's or a log's: the labels and effects are model text.
 */
export function approvalChoicesOf(request) {
	const listed = request?.request?.choices;
	if (!Array.isArray(listed) || listed.length === 0) return null;
	const out = [];
	for (const choice of listed.slice(0, REQUEST_APPROVAL_CHOICES_MAX)) {
		if (!choice || typeof choice.key !== "string" || !REQUEST_CHOICE_KEY_RE.test(choice.key) || REQUEST_APPROVAL_OWN.includes(choice.key) || out.some((c) => c.key === choice.key)) continue;
		const label = typeof choice.label === "string" && choice.label.trim() !== "" && choice.label.length <= REQUEST_CHOICE_LABEL_MAX ? choice.label : choice.key;
		out.push({ key: choice.key, label, ...(typeof choice.effect === "string" && choice.effect.length <= REQUEST_EFFECT_MAX ? { effect: choice.effect } : {}) });
	}
	return out.length > 0 ? out : null;
}

/**
 * Whether the job `jobId` took the decision of `request`: it claimed it, or decided it and has not claimed it yet. A pickup
 * writes both before the gates that may put its job back in line, and a decision is for good, so nothing else can finish the
 * request from there (issue #1357).
 */
export const approvalTakenBy = (request, jobId) => (request?.state === "claimed" && request.jobId === jobId) || (request?.state === "decided" && request.decision?.decisionId === jobId);

/**
 * The job that carries out a council's decision on `request` (issue #1241), and the decision's own id: so a cancel of that job ends its
 * request as it does a person's, and the job exists once however often it is queued. It is the run that goes on, named as any run on
 * that forge is, and a comment names it; the request it carries out is the job's own field, whole.
 */
export const approvalCouncilDeliveryId = (requestId) => `council-${String(requestId).slice(0, 12)}`;
export const approvalCouncilJobId = (request) => forgeDeliveryJobId(request.kind, approvalCouncilDeliveryId(request.requestId));

/**
 * Issue #1571: the job that goes on after a proposed change stands on the branch, or that takes a patch back to the run that made it,
 * and the id of that decision. The worker writes the decision itself, in one step, so the job exists once however often it is
 * queued, and nothing on a queue can stand in for a person's approval.
 */
export const approvalChangeDeliveryId = (requestId) => `change-${String(requestId).slice(0, 12)}`;
export const approvalChangeJobId = (request) => forgeDeliveryJobId(request.kind, approvalChangeDeliveryId(request.requestId));
/** Whether the worker carries this decided request on by itself (`protected-change.mjs`), so no person's job is looked for. */
export const approvalCarried = (request) => typeof request?.change === "string" && request.decision !== undefined && request.decision.decisionId === approvalChangeJobId(request);

/**
 * The job that alone can finish `request` (issue #1357): the one that claimed it, or decided it for a person and has not
 * claimed it yet; null for any other request. Only a person's decision is written by the job that carries it out. A deadline's
 * own decline is the sweep's, which queues its job again, and so is a council's (issue #1241), so neither names a job
 * whose absence says that nothing goes on.
 */
export const approvalTakerOf = (request) => (request?.state === "claimed" ? request.jobId : request?.state === "decided" && TAKEN_BY.includes(request.decision?.actor?.kind) && !approvalCarried(request) ? request.decision.decisionId : null) ?? null;
const TAKEN_BY = Object.freeze(["forge", "operator", "panel"]);

/** Where that job is while it exists: its BullMQ hash, on the two queues the request's own host drains, the only host that takes one. */
const takerKeys = (request) => ["pi-jobs", `pi-jobs@${request.host}`].map((queue) => queueKey(queue, approvalTakerOf(request)));

const PUBLISH = `local prior = redis.call('GET', KEYS[1])
if prior then
 local valid, r = pcall(cjson.decode, prior)
 if not valid or type(r) ~= 'table' or r.version ~= 1 then return {'refused', 'state-invalid'} end
 if r.identity ~= ARGV[2] then return {'refused', 'request-conflict'} end
 if r.state ~= 'finished' then redis.call('ZADD', KEYS[5], 'NX', r.createdAt, r.requestId) end
 return {'ok', prior}
end
if redis.call('EXISTS', KEYS[2]) == 1 then return {'refused', 'target-pending'} end
local r = cjson.decode(ARGV[1]); r.state = 'pending'; r.identity = ARGV[2]
if ARGV[3] and ARGV[3] ~= '' then r.decision = cjson.decode(ARGV[3]); r.state = 'decided'; r.expiresAt = nil end
local raw = cjson.encode(r)
redis.call('SET', KEYS[1], raw); redis.call('SET', KEYS[2], r.requestId); redis.call('ZADD', KEYS[5], r.createdAt, r.requestId)
if r.expiresAt then redis.call('ZADD', KEYS[3], r.expiresAt, r.requestId); redis.call('ZADD', KEYS[4], r.expiresAt, r.requestId) end
if r.decision then redis.call('ZADD', KEYS[3], r.decision.at, r.requestId); redis.call('ZADD', KEYS[4], r.decision.at, r.requestId) end
return {'ok', raw}`;

const MOVE = `local raw = redis.call('GET', KEYS[1])
if not raw then return {'refused', 'request-missing'} end
local valid, r = pcall(cjson.decode, raw)
if not valid or type(r) ~= 'table' or r.version ~= 1 then return {'refused', 'state-invalid'} end
if (ARGV[1] == 'finish' or ARGV[1] == 'cancel') and r.state == 'finished' and r.jobId == ARGV[3] then return {'ok', raw} end
if redis.call('GET', KEYS[2]) ~= r.requestId then return {'refused', 'request-stale'} end
local op = ARGV[1]; local at = tonumber(ARGV[2])
if op == 'decide' or op == 'expire' then
 if r.state ~= 'pending' then
  if op == 'decide' and r.decision and r.decision.decisionId == ARGV[3] then return {'ok', raw} end
  if op == 'expire' and r.decision and r.decision.actor.kind == 'system' then return {'ok', raw} end
  return {'refused', 'already-decided'}
 end
 if op == 'expire' and (not r.expiresAt or at < r.expiresAt) then return {'refused', 'not-expired'} end
 if r.expiresAt and at >= r.expiresAt then
  r.decision = {decisionId = 'expiry-' .. r.requestId, decision = 'declined', actor = {kind = 'system', id = 'expiry'}, text = '', at = at}
 else
  r.decision = cjson.decode(ARGV[4])
  -- Issue #1571: a proposed change is approved by the worker's own step for it (approveChange), which binds what the person saw. No reply can.
  if type(r.change) == 'string' and r.decision.decision == 'approved' then return {'refused', 'change-needs-console'} end
  r.decision.at = at
 end
 r.state = 'decided'
 if r.decision.actor.kind ~= 'system' then redis.call('ZREM', KEYS[3], r.requestId); redis.call('ZREM', KEYS[4], r.requestId) end
elseif op == 'settle' then
 -- Issue #1241: a project's council settles a request with no person. Everything it was judged on is compared here, byte for byte, in
 -- the step that writes: this request as it was read, and beside it the council's own record and the switch that lets it decide. A person
 -- who answered, a deadline that passed, a council taken over and a switch turned off are each a 'moved' or a decided request, and
 -- nothing is written. The decision and the record go in together, so neither says what the other does not.
 if r.decision and r.decision.decisionId == ARGV[3] then return {'ok', raw} end
 if r.state ~= 'pending' or (r.expiresAt and at >= r.expiresAt) then return {'refused', 'already-decided'} end
 local p = cjson.decode(ARGV[4])
 if redis.sha1hex(raw) ~= p.seen then return {'refused', 'moved'} end
 for _, b in ipairs(p.beside) do
  local now = redis.call('GET', b.key)
  if not now or redis.sha1hex(now) ~= b.was then return {'refused', 'moved'} end
 end
 for _, b in ipairs(p.beside) do if type(b.next) == 'string' then redis.call('SET', b.key, b.next, 'KEEPTTL') end end
 r.decision = p.decision; r.decision.at = at; r.state = 'decided'
 if type(p.change) == 'string' then r.change = p.change end
 -- Due at once, whatever its deadline was: until its job claims it the host's sweep queues that job again, as it does a deadline's.
 redis.call('ZADD', KEYS[3], at, r.requestId); redis.call('ZADD', KEYS[4], at, r.requestId)
elseif op == 'change' then
 -- Issue #1571: what became of a proposed change, written on the request exactly as it was read, or not at all. Before a job claims it
 -- alone. 'reopen' gives it back to its person: only a decision the worker itself carries, so no job is left holding it.
 local p = cjson.decode(ARGV[4])
 if redis.sha1hex(raw) ~= p.seen then return {'refused', 'moved'} end
 if r.state ~= 'pending' and r.state ~= 'decided' then return {'refused', 'already-decided'} end
 if r.state == 'decided' and r.decision.decisionId ~= ARGV[3] then return {'refused', 'already-decided'} end
 r.change = p.change
 if p.decision then
  if r.state ~= 'decided' then return {'refused', 'not-decided'} end
  r.decision = p.decision; r.decision.at = at
 elseif p.reopen then
  r.state = 'pending'; r.decision = nil
  redis.call('ZREM', KEYS[3], r.requestId); redis.call('ZREM', KEYS[4], r.requestId)
  if r.expiresAt then redis.call('ZADD', KEYS[3], r.expiresAt, r.requestId); redis.call('ZADD', KEYS[4], r.expiresAt, r.requestId) end
 end
elseif op == 'claim' then
 if r.state == 'claimed' and r.jobId == ARGV[3] then return {'ok', raw} end
 if r.state ~= 'decided' then return {'refused', 'not-decided'} end
 r.state = 'claimed'; r.jobId = ARGV[3]; redis.call('ZREM', KEYS[3], r.requestId); redis.call('ZREM', KEYS[4], r.requestId)
elseif op == 'finish' then
 if r.state ~= 'claimed' or r.jobId ~= ARGV[3] then return {'refused', 'not-claimed'} end
 r.state = 'finished'; redis.call('DEL', KEYS[2]); redis.call('ZREM', KEYS[3], r.requestId); redis.call('ZREM', KEYS[4], r.requestId); redis.call('ZREM', KEYS[5], r.requestId)
elseif op == 'cancel' then
 if r.state == 'claimed' and r.jobId ~= ARGV[3] then return {'refused', 'not-claimed'} end
 if r.state ~= 'pending' and r.state ~= 'decided' and r.state ~= 'claimed' then return {'refused', 'request-stale'} end
 if not r.decision then r.decision = {decisionId = 'revocation-' .. r.requestId, decision = 'declined', actor = {kind = 'system', id = 'revocation'}, text = '', at = at} end
 r.state = 'finished'; r.jobId = ARGV[3]; redis.call('DEL', KEYS[2]); redis.call('ZREM', KEYS[3], r.requestId); redis.call('ZREM', KEYS[4], r.requestId); redis.call('ZREM', KEYS[5], r.requestId)
elseif op == 'release' then
 -- Issue #1357: a person ends a request whose taker's job is gone (a removal Valkey answered too late), judged in this one
 -- step: the taker is still the one whose keys these are, and none of them holds a job.
 local p = cjson.decode(ARGV[4])
 local taker = r.state == 'claimed' and r.jobId or (r.state == 'decided' and r.decision and (${TAKEN_BY.map((kind) => `r.decision.actor.kind == '${kind}'`).join(" or ")}) and r.decision.decisionId) or nil
 if not taker or taker ~= p.taker then return {'refused', 'not-claimed'} end
 for i = 6, #KEYS do if redis.call('EXISTS', KEYS[i]) == 1 then return {'refused', 'job-exists'} end end
 r.state = 'finished'; r.jobId = ARGV[3]; r.endedAt = at; redis.call('DEL', KEYS[2]); redis.call('ZREM', KEYS[3], r.requestId); redis.call('ZREM', KEYS[4], r.requestId); redis.call('ZREM', KEYS[5], r.requestId)
else return {'refused', 'operation-invalid'} end
raw = cjson.encode(r); redis.call('SET', KEYS[1], raw)
if op == 'finish' or op == 'cancel' or op == 'release' then redis.call('PEXPIRE', KEYS[1], ${APPROVAL_FINISHED_TTL_MS}) end
return {'ok', raw}`;

/**
 * Take out of the open list each id of ARGV whose request is over or gone, judged and removed in one step, so one that a person is
 * asked between a read and its removal is never dropped. KEYS[1] the list, KEYS[2..] the records of ARGV in their order.
 */
const TIDY = `local gone = 0
for i = 2, #KEYS do
 local raw = redis.call('GET', KEYS[i])
 local over = not raw
 if raw then local valid, r = pcall(cjson.decode, raw); over = valid and type(r) == 'table' and r.state == 'finished' end
 if over then gone = gone + redis.call('ZREM', KEYS[1], ARGV[i - 1]) end
end
return gone`;
/** List a request that is not over and is not listed yet: KEYS[1] the list, KEYS[2] its record. */
const LIST = `local raw = redis.call('GET', KEYS[2])
if not raw then return 0 end
local valid, r = pcall(cjson.decode, raw)
if not valid or type(r) ~= 'table' or r.state == 'finished' or type(r.createdAt) ~= 'number' then return 0 end
return redis.call('ZADD', KEYS[1], 'NX', r.createdAt, ARGV[1])`;

/** Whether an entry's record says that nothing waits any more: it is gone, or finished. One this release cannot read may wait. */
function overFor(raw) {
	if (typeof raw !== "string") return true;
	try { return JSON.parse(raw)?.state === "finished"; } catch { return false; }
}

const sha1 = (text) => createHash("sha1").update(String(text)).digest("hex");
const exposed = (raw) => {
	try {
		const request = JSON.parse(raw);
		if (request?.version !== 1 || !normalized(request) || !["pending", "decided", "claimed", "finished"].includes(request.state)) return null;
		if (request.state !== "pending" && (!request.decision || !["approved", "declined", "question"].includes(request.decision.decision) || !readableActor(request.decision.actor?.kind, request.decision.actor?.id) || !word(request.decision.actor.id, 200) || !instant(request.decision.at) || typeof request.decision.text !== "string")) return null;
		delete request.identity;
		return request;
	} catch { return null; }
};

/** Issue #1571: who sends a proposed change back to its run: the worker, by a fixed rule. */
export const SENT_BACK_BY = Object.freeze({ kind: "system", id: "protected-change" });
/** The proposed change a request holds, parsed, or null. */
export function changeOf(request) {
	try {
		const change = typeof request?.change === "string" ? JSON.parse(request.change) : null;
		return change !== null && typeof change === "object" && change.v === 1 && Array.isArray(change.files) ? change : null;
	} catch { return null; }
}

/** How often a proposed change came back to its person, and when it last did: `{ n, at }` (issue #1856), or null for one that never did. */
export const againOf = (change) => (Number.isSafeInteger(change?.again?.n) && change.again.n > 0 && Number.isSafeInteger(change.again.at) ? { n: change.again.n, at: change.again.at } : null);

/** Methods return {ok, request}, {refused}, or {error}; missing read/find returns request:null. */
export function makeApprovalStore({ redis, now = () => Date.now() } = {}) {
	if (!redis || typeof redis.eval !== "function") throw new TypeError("makeApprovalStore needs redis.eval");
	const safe = async (fn) => {
		try { return await fn(); } catch (error) { return { error: typeof error?.code === "string" && /^[A-Z0-9_]{1,40}$/.test(error.code) ? error.code : "approval-store-error" }; }
	};
	const read = (id) => safe(async () => {
		if (!ID.test(id ?? "")) return { refused: "request-invalid" };
		const raw = await redis.get(key(id));
		if (raw === null) return { ok: true, request: null };
		const request = exposed(raw);
		return request ? { ok: true, request } : { refused: "state-invalid" };
	});
	const decode = (result) => {
		if (result[0] !== "ok") return { refused: result[1] };
		const request = exposed(result[1]);
		return request ? { ok: true, request } : { refused: "state-invalid" };
	};
	const move = (op, id, marker = "", decision = null) => safe(async () => {
		const got = await read(id);
		if (!got.ok) return got;
		if (!got.request) return { refused: "request-missing" };
		const jobs = op === "release" ? takerKeys(got.request) : [];
		const at = now();
		if (!instant(at)) return { refused: "clock-invalid" };
		return decode(await redis.eval(MOVE, 5 + jobs.length, key(id), approvalTargetKey(got.request), APPROVAL_DUE_KEY, approvalDueKey(got.request.host), APPROVAL_OPEN_KEY, ...jobs, op, String(at), marker, JSON.stringify(decision)));
	});
	return {
		/** `sentBack` (issue #1571): the words a proposed change goes back to its run with, decided in the step that writes the request, so it never waits on a person. */
		publish: (request, { sentBack = null } = {}) => safe(async () => {
			const r = normalized(request);
			if (!r) return { refused: "request-invalid" };
			// Issue #1238: the identity a second publish is compared with is the request's identity alone, never its private
			// summary and fields, so the record holds that text once; for a request without them it is the whole record's
			// JSON, byte for byte what it always was.
			const { summary: _summary, request: _fields, change: _change, ...identity } = r;
			const decision = sentBack === null ? "" : JSON.stringify({ decisionId: approvalChangeJobId(r), decision: "declined", actor: SENT_BACK_BY, text: scrubAnswerText(String(sentBack)).slice(0, 2000), at: now() });
			return decode(await redis.eval(PUBLISH, 5, key(r.requestId), approvalTargetKey(r), APPROVAL_DUE_KEY, approvalDueKey(r.host), APPROVAL_OPEN_KEY, JSON.stringify(r), JSON.stringify(identity), decision));
		}),
		read,
		find: (job) => safe(async () => {
			const target = approvalTargetKey(job);
			if (!target) return { refused: "target-invalid" };
			const id = await redis.get(target);
			return id === null ? { ok: true, request: null } : read(id);
		}),
		// Issue #1238: `choice`, a named choice the request offered, rides only a `question` decision: it grants nothing, and
		// its key is what the console and the record name it by.
		decide: ({ requestId, decisionId, decision, actor, text = "", choice } = {}) => {
			if (!ID.test(decisionId ?? "") || !["approved", "declined", "question"].includes(decision) || !["forge", "operator", "panel"].includes(actor?.kind) || !word(actor?.id, 200) || typeof text !== "string" || Buffer.byteLength(text) > ANSWER_TEXT_MAX_BYTES || (typeof text.isWellFormed === "function" && !text.isWellFormed())) return Promise.resolve({ refused: "decision-invalid" });
			if (choice !== undefined && (decision !== "question" || typeof choice !== "string" || !REQUEST_CHOICE_KEY_RE.test(choice))) return Promise.resolve({ refused: "decision-invalid" });
			return move("decide", requestId, decisionId, { decisionId, decision, actor: { kind: actor.kind, id: actor.id }, text: scrubAnswerText(text), ...(choice !== undefined ? { choice } : {}) });
		},
		/**
		 * Issue #1241: a council's own decision, `council` its id, carried out by the job `approvalCouncilJobId` names. `judge(request)` is handed
		 * the request as it is stored now and answers at once, with no wait between its answer and the write: null for "a person's", or
		 * `{ choice, text, beside }`, the gate's own choice (`approve`, `decline`), the fixed words the run is given, and what must not have moved either, `[{ key, was, next? }]` with `was` the bytes
		 * it was read as. Refused `not-settled`, `moved` and `already-decided` each leave the request exactly as it was.
		 */
		settle: ({ requestId, council, judge } = {}) => safe(async () => {
			if (!ID.test(requestId ?? "") || !/^[a-f0-9]{64}$/.test(council ?? "") || typeof judge !== "function") return { refused: "decision-invalid" };
			const raw = await redis.get(key(requestId));
			const request = raw === null ? null : exposed(raw);
			if (request === null) return { refused: raw === null ? "request-missing" : "state-invalid" };
			const at = now();
			const ruling = instant(at) && request.change === undefined ? judge(structuredClone(request)) : null;
			if (ruling === null || !REQUEST_APPROVAL_OWN.includes(ruling?.choice) || !Array.isArray(ruling.beside)) return { refused: "not-settled" };
			const decisionId = approvalCouncilJobId(request);
			const decision = { decisionId, decision: ruling.choice === REQUEST_APPROVAL_OWN[0] ? "approved" : "declined", actor: { kind: "council", id: council }, text: typeof ruling.text === "string" ? ruling.text.slice(0, 400) : "" };
			return decode(await redis.eval(MOVE, 4, key(requestId), approvalTargetKey(request), APPROVAL_DUE_KEY, approvalDueKey(request.host), "settle", String(at), decisionId, JSON.stringify({ decision, seen: sha1(raw), beside: ruling.beside.map(({ key: name, was, next }) => ({ key: name, was: sha1(was), ...(typeof next === "string" ? { next } : {}) })) })));
		}),
		/**
		 * Issue #1571: a person's approval of a proposed change, taken before anything is written to the branch, so a deadline, a decline or
		 * a second person can no longer come between: `judge(request, change)` is handed what is stored now and answers the change to
		 * keep, or null for one that is not what the person saw. `actor` is the console's, a person.
		 */
		approveChange: ({ requestId, actor, judge } = {}) => safe(async () => {
			if (!ID.test(requestId ?? "") || !["operator", "panel"].includes(actor?.kind) || !word(actor?.id, 200) || typeof judge !== "function") return { refused: "decision-invalid" };
			const raw = await redis.get(key(requestId));
			const request = raw === null ? null : exposed(raw);
			if (request === null) return { refused: raw === null ? "request-missing" : "state-invalid" };
			const next = judge(request, changeOf(request));
			if (next === null) return { refused: "moved" };
			const change = JSON.stringify(next);
			if (Buffer.byteLength(change) > APPROVAL_CHANGE_MAX_BYTES) return { refused: "decision-invalid" };
			const decisionId = approvalChangeJobId(request);
			return decode(await redis.eval(MOVE, 4, key(requestId), approvalTargetKey(request), APPROVAL_DUE_KEY, approvalDueKey(request.host), "settle", String(now()), decisionId, JSON.stringify({ decision: { decisionId, decision: "approved", actor: { kind: actor.kind, id: actor.id }, text: "" }, change, seen: sha1(raw), beside: [] })));
		}),
		/**
		 * Issue #1571: write what became of a proposed change. `to(change, request)` answers `{ change }`, with `text` (what the run is told) or
		 * `sentBack` (the change goes back to the run instead) or `reopen: true` (its person is asked again), or null for nothing to write.
		 */
		noteChange: ({ requestId, to } = {}) => safe(async () => {
			if (!ID.test(requestId ?? "") || typeof to !== "function") return { refused: "decision-invalid" };
			const raw = await redis.get(key(requestId));
			const request = raw === null ? null : exposed(raw);
			if (request === null) return { refused: raw === null ? "request-missing" : "state-invalid" };
			const next = to(changeOf(request), request);
			if (next === null) return { refused: "moved" };
			const change = JSON.stringify(next.change);
			if (Buffer.byteLength(change) > APPROVAL_CHANGE_MAX_BYTES) return { refused: "decision-invalid" };
			const decisionId = approvalChangeJobId(request);
			const said = (text) => scrubAnswerText(String(text)).slice(0, 2000);
			const decision = typeof next.sentBack === "string" ? { decisionId, decision: "declined", actor: SENT_BACK_BY, text: said(next.sentBack) } : typeof next.text === "string" ? { ...request.decision, text: said(next.text) } : null;
			return decode(await redis.eval(MOVE, 5, key(requestId), approvalTargetKey(request), APPROVAL_DUE_KEY, approvalDueKey(request.host), APPROVAL_OPEN_KEY, "change", String(now()), decisionId, JSON.stringify({ seen: sha1(raw), change, ...(decision !== null ? { decision } : next.reopen === true ? { reopen: true } : {}) })));
		}),
		claim: ({ requestId, jobId } = {}) => ID.test(jobId ?? "") ? move("claim", requestId, jobId) : Promise.resolve({ refused: "job-invalid" }),
		finish: ({ requestId, jobId } = {}) => ID.test(jobId ?? "") ? move("finish", requestId, jobId) : Promise.resolve({ refused: "job-invalid" }),
		cancel: ({ requestId, jobId } = {}) => ID.test(jobId ?? "") ? move("cancel", requestId, jobId) : Promise.resolve({ refused: "job-invalid" }),
		/** Issue #1357: whether the job that took `request`'s decision is gone, `{ ok, taker, gone }`; a request none took is `{ ok, taker: null, gone: false }`. A read alone. */
		taken: (request) => safe(async () => {
			const taker = approvalTakerOf(request);
			return taker === null ? { ok: true, taker, gone: false } : { ok: true, taker, gone: (await redis.exists(...takerKeys(request))) === 0 };
		}),
		/**
		 * Issue #1357: end a request for `jobId` (a person, `approval-runtime.mjs`) whose decision's job `taker` is gone: refused
		 * `job-exists` while it is on a queue, and `not-claimed` for a request another job, or none, took.
		 */
		release: ({ requestId, taker, jobId } = {}) => ID.test(jobId ?? "") && ID.test(taker ?? "") ? move("release", requestId, jobId, { taker }) : Promise.resolve({ refused: "job-invalid" }),
		expire: (id) => move("expire", id),
		/**
		 * The requests nobody ended yet, the newest first, at most `limit`: `{ ok, requestIds, more }`, `more` how many entries were not
		 * looked at. An entry whose request is over or gone (what an earlier release's worker leaves) is gone past, a page at a time,
		 * so it never takes the place of one that waits. A read alone: a page of a console reads this, and writes nothing.
		 */
		open: (limit = APPROVALS_OPEN_READ) => safe(async () => {
			if (!Number.isSafeInteger(limit) || limit < 1 || limit > 1000) return { refused: "limit-invalid" };
			const requestIds = [];
			let looked = 0;
			while (requestIds.length < limit && looked < APPROVALS_OPEN_LOOKED) {
				const ids = await redis.zrevrange(APPROVAL_OPEN_KEY, looked, looked + limit - 1);
				if (!Array.isArray(ids) || ids.length === 0) return { ok: true, requestIds, more: 0 };
				const raws = await redis.mget(...ids.map(key));
				for (const [i, id] of ids.entries()) {
					if (requestIds.length === limit) break;
					looked += 1;
					if (ID.test(id) && !overFor(raws[i])) requestIds.push(id);
				}
				if (ids.length < limit) return { ok: true, requestIds, more: 0 };
			}
			return { ok: true, requestIds, more: Math.max(0, Number(await redis.zcard(APPROVAL_OPEN_KEY)) - looked || 0) };
		}),
		/** Take out every entry whose request is over or gone, what a worker of an earlier release left, `limit` at a time. `{ ok, removed }`. */
		tidyOpen: (limit = APPROVALS_OPEN_READ) => safe(async () => {
			if (!Number.isSafeInteger(limit) || limit < 1 || limit > 1000) return { refused: "limit-invalid" };
			let removed = 0;
			let kept = 0;
			for (let looked = 0; looked < APPROVALS_OPEN_LOOKED; looked += limit) {
				const ids = await redis.zrange(APPROVAL_OPEN_KEY, kept, kept + limit - 1);
				if (!Array.isArray(ids) || ids.length === 0) break;
				const gone = Number(await redis.eval(TIDY, 1 + ids.length, APPROVAL_OPEN_KEY, ...ids.map(key), ...ids)) || 0;
				removed += gone;
				kept += ids.length - gone;
				if (ids.length < limit) break;
			}
			return { ok: true, removed };
		}),
		/**
		 * List every request the store holds that is not over: the ones an earlier release asked before this list was there, or while
		 * one of its workers still runs. As a worker starts, in steps of `APPROVAL_FILL_STEP` keys with the event loop between them, at
		 * most `APPROVAL_FILL_STEPS` of them. `{ ok, listed, whole }`, `whole` false where it stopped at that bound.
		 */
		fillOpen: ({ steps = APPROVAL_FILL_STEPS, count = APPROVAL_FILL_STEP } = {}) => safe(async () => {
			let cursor = "0";
			let listed = 0;
			for (let step = 0; step < steps; step += 1) {
				const [next, keys] = await redis.scan(cursor, "MATCH", `${APPROVAL_PREFIX}request:*`, "COUNT", count);
				for (const found of keys) {
					const id = found.slice(`${APPROVAL_PREFIX}request:`.length);
					if (ID.test(id)) listed += Number(await redis.eval(LIST, 2, APPROVAL_OPEN_KEY, found, id)) || 0;
				}
				cursor = String(next);
				if (cursor === "0") return { ok: true, listed, whole: true };
				await new Promise((resolve) => setImmediate(resolve));
			}
			return { ok: true, listed, whole: false };
		}),
		hasPending: (host) => safe(async () => {
			if (!word(host)) return { refused: "host-invalid" };
			return { ok: true, pending: (await redis.zcard(approvalDueKey(host))) > 0 };
		}),
		due: (limit = 100, host = null) => safe(async () => {
			if (!Number.isSafeInteger(limit) || limit < 1 || limit > 1000 || !instant(now()) || host !== null && !word(host)) return { refused: "limit-invalid" };
			return { ok: true, requestIds: await redis.zrangebyscore(host === null ? APPROVAL_DUE_KEY : approvalDueKey(host), "-inf", String(now()), "LIMIT", 0, limit) };
		}),
	};
}
