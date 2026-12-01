/**
 * The question record (issue #917, REQ-QUESTION-LIFECYCLE, DES-QUESTION-RECORD-IS-THE-TRUTH, INT-QUESTION-STATE-CONTRACT):
 * one durable record per item, flow and key, and the only truth every console surface reads about a question a skill
 * asked. Distinct from the zero-touch `question-groups*` modules, which group parked questions for answer drafts.
 *
 * Every transition is one Valkey script, a compare-and-set on the record (`approval-state.mjs`'s shape): a label, a
 * queue payload or a second reply cannot replace the first accepted answer, and an unrelated run has no transition at
 * all. THE COMPLETE LIST OF WRITERS, each with its own operation below:
 *   1. a bound answer (`answer`, then `claim` by the continuation it started);
 *   2. in resume mode, the run that resumed the parked transcript (`resumed`, `parkedSource.runId === askedRunId`);
 *   3. `withdraw_question` from a completed run of the same item and flow that started after the ask (`withdraw`, by
 *      `flow`);
 *   4. an operator's withdraw, person-only and audited (`withdraw`, by `operator`), of an open question or of an
 *      answered one its continuation has not claimed (the way an operator stops that continuation: a cancelled job is
 *      queued again by the sweep);
 *   5. the sweep: expiry (`expire`: an open question past its 30 days, or an answered one whose continuation never
 *      claimed it, `unclaimed`), the item closing, merging or going away (`close`), a trigger change (`withdraw`, by
 *      `policy`);
 *   6. the cap (`publish` supersedes the oldest).
 * Asking again (`publish`) updates the same record: a new generation, one more ask, the newest run and text. Nothing
 * piles up, and the fixed "how to answer" comment is the caller's to post only when a record OPENS.
 *
 * Text, a choice's label (issue #1165) and the commented question's id are private: stored here, scrubbed, and never in
 * a run record, a log or an index.
 * `continueJob` (fresh mode) is the asking job's data, worker-authored, kept as a JSON string so the script's JSON codec
 * never rewrites a number or an empty list in it, bounded at 128 KiB. Methods return `{ ok, ... }`, `{ refused }` or
 * `{ error }`; a read of a missing record is `{ ok: true, record: null }`. A record of a newer version reads as
 * `{ newer: true }`: shown, never changed.
 */
import { createHash } from "node:crypto";
import { ANSWER_TEXT_MAX_BYTES, scrubAnswerText } from "./console-answer.mjs";
import { normalizeChoices, QUESTION_CHOICE_KEY_RE, QUESTION_CUES, QUESTION_KEY_RE, QUESTION_MODES, QUESTION_OPTIONS, questionTextValid } from "./question-contract.mjs";
import { FORGE_JOB_RETENTION_MS } from "./retention.mjs";

/**
 * The highest record version this build reads (DES-STORE-VERSION-WHEN-NEEDED). A record is written at the LOWEST version
 * its content needs (`questionRecordVersionFor`), so a record of today's content stays at 1 and an older build reads it.
 */
export const QUESTION_RECORD_VERSION = 2;
/**
 * The record version each answer option needs, beside 1 for the rest (issue #1165): an older build refuses an option it
 * does not know, and one unreadable record fails a console's whole read of the store, where a newer one is skipped.
 */
export const QUESTION_OPTION_VERSIONS = Object.freeze({ choice: 2 });
/** The version a record of these fields needs: the highest its options need, else 1. */
export function questionRecordVersionFor({ options } = {}) {
	return typeof options === "string" && Object.hasOwn(QUESTION_OPTION_VERSIONS, options) ? QUESTION_OPTION_VERSIONS[options] : 1;
}
export const QUESTION_PREFIX = "run:question:";
export const QUESTION_RECORD_PREFIX = `${QUESTION_PREFIX}q:`;
export const QUESTION_ITEM_PREFIX = `${QUESTION_PREFIX}item:`;
export const QUESTION_OPEN_KEY = `${QUESTION_PREFIX}open`;
export const QUESTION_DUE_KEY = `${QUESTION_PREFIX}due`;
export const QUESTION_CHECK_KEY = `${QUESTION_PREFIX}check`;

/** The states. `open` needs a person; `answered` waits for its continuation; the rest are terminal. */
export const QUESTION_STATES = Object.freeze(["open", "answered", "claimed", "withdrawn", "closed", "expired", "superseded"]);
export const QUESTION_TERMINAL_STATES = Object.freeze(["claimed", "withdrawn", "closed", "expired", "superseded"]);
/** Why a record closed, by state: who withdrew it, what the item did, or the cap. */
export const QUESTION_CLOSE_CAUSES = Object.freeze({ withdrawn: ["flow", "operator", "policy"], closed: ["merged", "closed", "gone"], expired: ["expiry", "unclaimed"], superseded: ["cap"] });

/**
 * A question expires a fixed 30 days after its latest ask; there is no per-trigger timeout. The same span bounds an
 * ANSWERED record whose continuation never claims it (`answer.claimBy`): until then the sweep queues the continuation
 * again under its own job id, and at that instant the record ends `expired` (cause `unclaimed`), so no key is dead for good.
 */
export const QUESTION_EXPIRY_MS = 30 * 86_400_000;
/**
 * How long a terminal record is kept, in MILLISECONDS: a day past a forge job's retention, so the state a run record
 * points at outlives every run record and queued job that names it. Derived, `APPROVAL_FINISHED_TTL_MS`'s rule.
 */
export const QUESTION_FINISHED_TTL_MS = FORGE_JOB_RETENTION_MS + 86_400_000;
/** The caps: open questions per item and flow (a fourth key supersedes the oldest), and per item. */
export const QUESTION_CAP_PER_FLOW = 3;
export const QUESTION_CAP_PER_ITEM = 8;
/** How often the sweep reads one open question's item state, and the most reads one tick makes. */
export const QUESTION_CHECK_INTERVAL_MS = 30 * 60_000;
export const QUESTION_CHECKS_PER_TICK = 20;
/** The asking job's data a fresh-mode record keeps, in bytes, and the run ids it remembers. */
export const QUESTION_CONTINUE_JOB_MAX_BYTES = 128 * 1024;
export const QUESTION_RUNS_KEPT = 5;

const ID = /^[a-f0-9]{64}$/;
const RUN_ID = /^[A-Za-z0-9._:-]{1,200}$/;
const word = (v, max = 256) => typeof v === "string" && v.length > 0 && v.length <= max && !/[\u0000-\u001f\u007f]/u.test(v);
const instant = (v) => Number.isSafeInteger(v) && v >= 0;
const hash = (value) => createHash("sha256").update(value).digest("hex");
const ITEM_TYPES = ["issue", "pull_request"];

/** The item a job or record is about, normalized, or null. The repository is compared without case, as forges do. */
export function questionItemOf(source) {
	if (!word(source?.kind, 32) || !word(source?.repo) || !ITEM_TYPES.includes(source?.target?.type) || !Number.isSafeInteger(source.target.number) || source.target.number <= 0) return null;
	return { kind: source.kind, repo: source.repo, target: { type: source.target.type, number: source.target.number } };
}

const itemTuple = (item) => [item.kind, String(item.repo).toLowerCase(), item.target.type, item.target.number];

/** The record's id: a digest of the item, the flow and the key, so no attacker text is ever a Valkey key. */
export function questionId({ kind, repo, target, flow, key }) {
	const item = questionItemOf({ kind, repo, target });
	if (!item || !word(flow, 200) || typeof key !== "string" || !QUESTION_KEY_RE.test(key)) return null;
	return hash(JSON.stringify([...itemTuple(item), flow, key]));
}

/** The set of open ids on an item. */
export function questionItemKey(source, prefix = QUESTION_PREFIX) {
	const item = questionItemOf(source);
	return item ? `${prefix}item:${hash(JSON.stringify(itemTuple(item)))}` : null;
}

/**
 * Every key of one store, from its prefix: `run:question:` in every deployment. A test passes its own prefix so its
 * records and its sweep's fleet-wide indexes are its own, never another suite's (the indexes are global by design).
 */
export function questionKeys(prefix = QUESTION_PREFIX) {
	return { prefix, recordPrefix: `${prefix}q:`, record: (id) => `${prefix}q:${id}`, item: (source) => questionItemKey(source, prefix), open: `${prefix}open`, due: `${prefix}due`, check: `${prefix}check`, decision: (decisionId) => `${prefix}decision:${hash(String(decisionId))}` };
}

/**
 * What a record says of ONE run's ask (issue #917): a run waits on its question only while the record is open AND the
 * record's current ask is still that run's (`generation`). A record asked again since (a later run of a resume chain, or
 * a re-ask under the same key) is `asked-again` for the older run, so one question is one waiting row on every surface.
 * Null without a record; every other state is the record's own.
 */
export function questionStateForRun(record, asked) {
	if (!record || typeof record !== "object" || typeof record.state !== "string") return null;
	if (record.state === "open" && Number.isSafeInteger(asked?.generation) && Number.isSafeInteger(record.generation) && record.generation !== asked.generation) return "asked-again";
	return record.state;
}

/** A new ask, held to the contract before it reaches the script. Returns the record's fields, or null. */
function normalizedAsk(ask) {
	const item = questionItemOf(ask);
	if (!item || !word(ask?.flow, 200) || typeof ask.key !== "string" || !QUESTION_KEY_RE.test(ask.key) || !QUESTION_CUES.includes(ask.cue) || !QUESTION_OPTIONS.includes(ask.options) || !QUESTION_MODES.includes(ask.mode)) return null;
	if (!RUN_ID.test(ask.runId ?? "") || !instant(ask.at) || (ask.text !== undefined && !questionTextValid(ask.text))) return null;
	// Fresh mode's continuation knows only what the question says, so a fresh record without it is never written.
	if (ask.mode === "fresh" && ask.text === undefined) return null;
	if (ask.commentId !== undefined && !/^(?:[1-9][0-9]{0,19}|[a-fA-F0-9-]{36})$/.test(ask.commentId)) return null;
	if (ask.triggerIndex !== undefined && (!Number.isSafeInteger(ask.triggerIndex) || ask.triggerIndex < 0)) return null;
	if (ask.configDigest !== undefined && !ID.test(ask.configDigest)) return null;
	// Issue #1165: a `choice` question's choices come with it and only with it; each label is model text, scrubbed as the
	// question is.
	const choices = ask.options === "choice" ? normalizeChoices(ask.choices) : null;
	if ((ask.options === "choice") !== (choices !== null) || (ask.options !== "choice" && ask.choices !== undefined)) return null;
	const out = { ...item, flow: ask.flow, key: ask.key, cue: ask.cue, options: ask.options, mode: ask.mode, runId: ask.runId, at: ask.at, needed: questionRecordVersionFor(ask) };
	if (choices !== null) {
		out.choices = normalizeChoices(choices.map((choice) => ({ key: choice.key, label: scrubAnswerText(choice.label) })));
		if (out.choices === null) return null;
	}
	if (ask.projectId !== undefined) out.projectId = ask.projectId;
	if (ask.azure !== undefined) out.azure = ask.azure;
	if (typeof ask.text === "string") out.text = scrubAnswerText(ask.text);
	if (ask.commentId !== undefined) out.commentId = ask.commentId;
	if (ask.triggerIndex !== undefined) out.triggerIndex = ask.triggerIndex;
	if (ask.configDigest !== undefined) out.configDigest = ask.configDigest;
	if (ask.mode === "resume") {
		if (!word(ask.sessionKey) || !word(ask.host)) return null;
		out.sessionKey = ask.sessionKey;
		out.host = ask.host;
	} else {
		if (!ask.continueJob || typeof ask.continueJob !== "object" || Array.isArray(ask.continueJob)) return null;
		const json = JSON.stringify(ask.continueJob);
		if (Buffer.byteLength(json) > QUESTION_CONTINUE_JOB_MAX_BYTES) return null;
		out.continueJobJson = json;
		if (ask.queue !== undefined) {
			if (!word(ask.queue, 80)) return null;
			out.queue = ask.queue;
		}
	}
	return out;
}

const SCRIPT = `local op = ARGV[1]; local at = tonumber(ARGV[2]); local p = cjson.decode(ARGV[3])
local prefix = ARGV[4]; local ttl = tonumber(ARGV[5]); local interval = tonumber(ARGV[6])
local perFlow = tonumber(ARGV[7]); local perItem = tonumber(ARGV[8]); local expiry = tonumber(ARGV[9]); local keep = tonumber(ARGV[10])
local function decode(raw)
 if not raw then return nil, nil end
 local valid, v = pcall(cjson.decode, raw)
 if not valid or type(v) ~= 'table' then return nil, 'state-invalid' end
 if type(v.version) == 'number' and v.version > ${QUESTION_RECORD_VERSION} then return nil, 'question-newer' end
 if type(v.version) ~= 'number' or v.version < 1 or v.version ~= math.floor(v.version) then return nil, 'state-invalid' end
 return v, nil
end
local function unindex(id)
 redis.call('SREM', KEYS[2], id); redis.call('ZREM', KEYS[3], id); redis.call('ZREM', KEYS[4], id); redis.call('ZREM', KEYS[5], id)
end
local function terminal(rec, state, cause, by)
 rec.state = state; rec.closed = {cause = cause, at = at}
 if by and by ~= '' then rec.closed.by = by end
 unindex(rec.id)
end
local function save(key, rec, final)
 redis.call('SET', key, cjson.encode(rec))
 if final then redis.call('PEXPIRE', key, ttl) end
end
local function claimBy(rec)
 local a = rec.answer or {}
 return tonumber(a.claimBy) or ((tonumber(a.at) or 0) + expiry)
end
local r, bad = decode(redis.call('GET', KEYS[1]))
if bad then return {'refused', bad} end
if op == 'publish' then
 local role
 if r and r.state == 'open' then
  if r.askedRunId == p.runId then return {'ok', cjson.encode(r), 'unchanged', '[]'} end
  r.generation = r.generation + 1; r.askCount = r.askCount + 1; role = 're-asked'
 elseif r and r.state == 'answered' and at < claimBy(r) then
  return {'ok', cjson.encode(r), 'kept', '[]'}
 elseif r then
  r.generation = r.generation + 1; r.askCount = 1; r.answer = nil; r.closed = nil; r.state = 'open'; r.openedAt = at; role = 'reopened'
  redis.call('PERSIST', KEYS[1])
 else
  r = {version = 1, id = p.id, state = 'open', generation = 1, askCount = 1, runs = {}, firstAskedAt = at, openedAt = at}; role = 'opened'
 end
 -- The version the ask needs (issue #1165), never lowered: a record a choice made 2 stays 2 when it is asked again
 -- without one, so a release reads the same record the same way whatever its latest ask was.
 local needed = tonumber(p.needed) or 1
 if r.version < needed then r.version = needed end
 for _, f in ipairs({'kind', 'repo', 'target', 'projectId', 'azure', 'flow', 'key', 'cue', 'options', 'choices', 'mode', 'text', 'commentId', 'triggerIndex', 'configDigest', 'sessionKey', 'host', 'continueJobJson', 'queue'}) do r[f] = p[f] end
 r.askedRunId = p.runId; r.askedAt = at; r.expiresAt = at + expiry
 local runs = {p.runId}
 for _, id in ipairs(r.runs or {}) do if #runs < keep and id ~= p.runId then table.insert(runs, id) end end
 r.runs = runs
 local superseded = {}
 if role == 'opened' or role == 'reopened' then
  -- The caps, oldest first: a fourth key of this flow, then a ninth on the item, supersedes the oldest open record.
  local mine, all = {}, {}
  for _, id in ipairs(redis.call('SMEMBERS', KEYS[2])) do
   if id ~= r.id then
    local other = decode(redis.call('GET', prefix .. id))
    if other and other.state == 'open' then
     table.insert(all, other)
     if other.flow == r.flow then table.insert(mine, other) end
    else redis.call('SREM', KEYS[2], id) end
   end
  end
  local function oldest(list) table.sort(list, function(a, b) if a.askedAt == b.askedAt then return a.id < b.id end return a.askedAt < b.askedAt end) end
  oldest(mine); oldest(all)
  local gone = {}
  while #mine >= perFlow do
   local o = table.remove(mine, 1); gone[o.id] = true
   terminal(o, 'superseded', 'cap'); save(prefix .. o.id, o, true); table.insert(superseded, o.id)
  end
  local left = {}
  for _, o in ipairs(all) do if not gone[o.id] then table.insert(left, o) end end
  while #left >= perItem do
   local o = table.remove(left, 1)
   terminal(o, 'superseded', 'cap'); save(prefix .. o.id, o, true); table.insert(superseded, o.id)
  end
 end
 redis.call('SADD', KEYS[2], r.id); redis.call('ZADD', KEYS[3], at, r.id); redis.call('ZADD', KEYS[4], r.expiresAt, r.id)
 if role ~= 're-asked' then redis.call('ZADD', KEYS[5], at + interval, r.id) end
 save(KEYS[1], r, false)
 return {'ok', cjson.encode(r), role, cjson.encode(superseded)}
end
if not r then return {'refused', 'question-missing'} end
if op == 'answer' then
 if r.state == 'answered' or r.state == 'claimed' then
  if r.answer and r.answer.decisionId == p.decisionId then return {'ok', cjson.encode(r)} end
  return {'refused', 'question-already-answered'}
 end
 if r.state ~= 'open' then return {'refused', 'question-closed'} end
 if r.generation ~= p.generation then return {'refused', 'question-stale'} end
 if r.mode ~= 'fresh' then return {'refused', 'question-mode'} end
 -- Issue #1165: a choice question takes one of the choices it lists at this generation, and only it takes a choice.
 local chosen = type(p.choice) == 'string' and p.choice ~= '' and p.choice or nil
 if r.options == 'choice' then
  local listed = false
  for _, c in ipairs(type(r.choices) == 'table' and r.choices or {}) do if c.key == chosen then listed = true end end
  if not listed then return {'refused', 'question-choice-invalid'} end
 elseif chosen then return {'refused', 'question-choice-invalid'} end
 r.state = 'answered'; r.answer = {decisionId = p.decisionId, actor = p.actor, text = p.text, at = at, continuation = p.continuation, claimBy = at + expiry}
 if p.decision and p.decision ~= '' then r.answer.decision = p.decision end
 if chosen then r.answer.choice = chosen end
 -- Waiting for its continuation: due at claimBy (then 'unclaimed'), and on the check schedule, where the sweep queues
 -- the continuation again under its own id. The decision key finds the record from the answering job's id on a retry.
 unindex(r.id); redis.call('ZADD', KEYS[4], r.answer.claimBy, r.id); redis.call('ZADD', KEYS[5], at + interval, r.id)
 if type(p.decisionKey) == 'string' and p.decisionKey ~= '' then redis.call('SET', p.decisionKey, r.id, 'PX', expiry + ttl) end
 save(KEYS[1], r, false); redis.call('PEXPIRE', KEYS[1], expiry + ttl)
elseif op == 'claim' then
 if r.state == 'claimed' and r.answer and r.answer.continuation == p.jobId then return {'ok', cjson.encode(r)} end
 if r.state ~= 'answered' then return {'refused', r.state == 'open' and 'question-not-answered' or 'question-closed'} end
 if r.generation ~= p.generation then return {'refused', 'question-stale'} end
 if not r.answer or r.answer.continuation ~= p.jobId then return {'refused', 'question-continuation-mismatch'} end
 r.state = 'claimed'; r.answer.claimedAt = at; unindex(r.id); save(KEYS[1], r, true)
elseif op == 'resumed' then
 if r.state == 'claimed' and r.answer and r.answer.continuation == p.runId then return {'ok', cjson.encode(r)} end
 if r.state ~= 'open' or r.mode ~= 'resume' then return {'refused', 'question-closed'} end
 if r.askedRunId ~= p.askedRunId then return {'refused', 'question-stale'} end
 r.state = 'claimed'; r.answer = {decisionId = p.runId, actor = {kind = 'resume', id = 'resume'}, text = '', at = at, continuation = p.runId, claimedAt = at}
 unindex(r.id); save(KEYS[1], r, true)
elseif op == 'withdraw' then
 if r.state == 'withdrawn' and r.closed and r.closed.cause == p.cause and (r.closed.by or '') == (p.by or '') then return {'ok', cjson.encode(r)} end
 if p.cause == 'policy' or p.cause == 'operator' then
  -- A changed trigger, or an operator, also ends an ANSWERED record its continuation has not claimed: the sweep then
  -- queues nothing again, and a continuation still queued refuses at its pickup. A claimed record ran: it stays.
  if r.state ~= 'open' and r.state ~= 'answered' then return {'refused', r.state == 'claimed' and 'question-already-answered' or 'question-closed'} end
 else
  if r.state ~= 'open' then return {'refused', r.state == 'answered' and 'question-already-answered' or 'question-closed'} end
 end
 if p.cause == 'flow' and (r.flow ~= p.flow or not (p.startedAt > r.askedAt)) then return {'refused', 'question-withdraw-stale'} end
 if p.generation and p.generation ~= r.generation then return {'refused', 'question-stale'} end
 terminal(r, 'withdrawn', p.cause, p.by); save(KEYS[1], r, true)
elseif op == 'close' then
 if r.state == 'closed' and r.closed and r.closed.cause == p.cause then return {'ok', cjson.encode(r)} end
 if r.state ~= 'open' then return {'refused', 'question-closed'} end
 terminal(r, 'closed', p.cause); save(KEYS[1], r, true)
elseif op == 'expire' then
 if r.state == 'expired' then return {'ok', cjson.encode(r)} end
 if r.state == 'answered' then
  if at < claimBy(r) then return {'refused', 'question-not-expired'} end
  terminal(r, 'expired', 'unclaimed'); save(KEYS[1], r, true)
 elseif r.state ~= 'open' then redis.call('ZREM', KEYS[4], r.id); return {'refused', 'question-closed'}
 else
  if at < r.expiresAt then return {'refused', 'question-not-expired'} end
  terminal(r, 'expired', 'expiry'); save(KEYS[1], r, true)
 end
elseif op == 'checked' then
 if r.state ~= 'open' then redis.call('ZREM', KEYS[5], r.id); return {'refused', 'question-closed'} end
 r.checkedAt = at; save(KEYS[1], r, false)
else return {'refused', 'operation-invalid'} end
return {'ok', cjson.encode(r)}`;

const CLAIM_CHECKS = `local due = redis.call('ZRANGEBYSCORE', KEYS[1], '-inf', ARGV[1], 'LIMIT', 0, tonumber(ARGV[2]))
for _, id in ipairs(due) do redis.call('ZADD', KEYS[1], tonumber(ARGV[1]) + tonumber(ARGV[3]), id) end
return due`;

/**
 * The record as the store hands it out: shape-checked, `continueJob` parsed back, or null for anything this build did
 * not write. A newer version is `{ newer: true }`.
 */
export function exposedQuestion(raw) {
	let record;
	try {
		record = typeof raw === "string" ? JSON.parse(raw) : raw;
	} catch {
		return null;
	}
	if (!record || typeof record !== "object") return null;
	if (Number.isSafeInteger(record.version) && record.version > QUESTION_RECORD_VERSION) return { newer: true, id: ID.test(record.id ?? "") ? record.id : null };
	// A version below what the record's own content needs was not written by this build's publish (issue #1165).
	if (!Number.isSafeInteger(record.version) || record.version < questionRecordVersionFor(record) || !ID.test(record.id ?? "") || !QUESTION_STATES.includes(record.state) || !questionItemOf(record) || !word(record.flow, 200) || !QUESTION_KEY_RE.test(record.key ?? "") || !QUESTION_CUES.includes(record.cue) || !QUESTION_OPTIONS.includes(record.options) || !QUESTION_MODES.includes(record.mode)) return null;
	if (!Number.isSafeInteger(record.generation) || record.generation < 1 || !Number.isSafeInteger(record.askCount) || record.askCount < 1 || !RUN_ID.test(record.askedRunId ?? "") || !instant(record.askedAt) || !instant(record.expiresAt)) return null;
	// Issue #1165: a choice record's choices as the contract holds them, its answer one of them; no other record has either.
	const choices = record.options === "choice" ? normalizeChoices(record.choices) : null;
	if ((record.options === "choice") !== (choices !== null) || (record.options !== "choice" && record.choices !== undefined)) return null;
	if (record.answer?.choice !== undefined && !choices?.some((c) => c.key === record.answer.choice)) return null;
	const out = { ...record, runs: Array.isArray(record.runs) ? record.runs.filter((id) => RUN_ID.test(id ?? "")) : [] };
	if (choices !== null) out.choices = choices;
	delete out.continueJobJson;
	if (typeof record.continueJobJson === "string") {
		try {
			out.continueJob = JSON.parse(record.continueJobJson);
		} catch {
			return null;
		}
	}
	return out;
}

/**
 * The fields a console may show: no text, no comment id, no continuation data, no session key. A choice question's
 * choices by their keys alone (`choiceKeys`, issue #1165): a label is model text, private like the question, and only an
 * operator's read carries it (`questionChoicesOf`).
 */
export function publicQuestion(record) {
	if (!record || record.newer === true) return record?.newer === true ? { newer: true, id: record.id ?? null } : null;
	return {
		id: record.id, state: record.state, mode: record.mode, kind: record.kind, repo: record.repo, target: { ...record.target }, flow: record.flow, cue: record.cue, options: record.options,
		...(Array.isArray(record.choices) ? { choiceKeys: record.choices.map((choice) => choice.key) } : {}),
		generation: record.generation, askCount: record.askCount, askedRunId: record.askedRunId, askedAt: record.askedAt, firstAskedAt: record.firstAskedAt ?? record.askedAt, expiresAt: record.expiresAt, runs: [...record.runs],
		...(record.answer ? { answer: { at: record.answer.at, actorKind: record.answer.actor?.kind ?? null, ...(record.answer.decision ? { decision: record.answer.decision } : {}), ...(record.answer.choice ? { choice: record.answer.choice } : {}), ...(record.answer.continuation ? { continuation: record.answer.continuation } : {}) } } : {}),
		...(record.closed ? { closed: { cause: record.closed.cause, at: record.closed.at } } : {}),
	};
}

/**
 * A choice question's choices with their labels (issue #1165), `[{ key, label }]`, or null for any other record: an
 * operator's read only (the run page's private copy, Parked's buttons), never a viewer's, an agent's or a log's.
 */
export function questionChoicesOf(record) {
	if (!record || record.newer === true || record.options !== "choice") return null;
	const choices = normalizeChoices(record.choices);
	return choices === null ? null : choices.map((choice) => ({ ...choice }));
}

/** Methods return `{ ok, ... }`, `{ refused }` or `{ error }` (a code only, never a value). */
export function makeQuestionStore({ redis, now = () => Date.now(), prefix = QUESTION_PREFIX } = {}) {
	const keys = questionKeys(prefix);
	const recordKey = keys.record;
	// A reader (`status --target`, the console) needs no `eval`; a writer without one fails each write as a store error.
	if (!redis || (typeof redis.eval !== "function" && typeof redis.get !== "function")) throw new TypeError("makeQuestionStore needs a Valkey client");
	const safe = async (fn) => {
		try {
			return await fn();
		} catch (error) {
			return { error: typeof error?.code === "string" && /^[A-Z0-9_]{1,40}$/.test(error.code) ? error.code : "question-store-error" };
		}
	};
	const clock = () => {
		const at = now();
		return instant(at) ? at : null;
	};
	const run = (op, id, item, payload) => redis.eval(SCRIPT, 5, recordKey(id), keys.item(item), keys.open, keys.due, keys.check, op, String(clock()), JSON.stringify(payload ?? {}), keys.recordPrefix, String(QUESTION_FINISHED_TTL_MS), String(QUESTION_CHECK_INTERVAL_MS), String(QUESTION_CAP_PER_FLOW), String(QUESTION_CAP_PER_ITEM), String(QUESTION_EXPIRY_MS), String(QUESTION_RUNS_KEPT));
	const decode = (result) => {
		if (!Array.isArray(result) || result[0] !== "ok") return { refused: typeof result?.[1] === "string" ? result[1] : "state-invalid" };
		const record = exposedQuestion(result[1]);
		return record && record.newer !== true ? { ok: true, record } : { refused: "state-invalid" };
	};
	const read = (id) => safe(async () => {
		if (!ID.test(id ?? "")) return { refused: "question-invalid" };
		const raw = await redis.get(recordKey(id));
		if (raw === null) return { ok: true, record: null };
		const record = exposedQuestion(raw);
		if (record?.newer === true) return { ok: true, newer: true, record: null };
		return record ? { ok: true, record } : { refused: "state-invalid" };
	});
	// Each move reads the record first, so the item set key comes from the record itself, never from the caller.
	const move = (op, id, payload) => safe(async () => {
		const got = await read(id);
		if (!got.ok) return got;
		if (got.newer) return { refused: "question-newer" };
		if (!got.record) return { refused: "question-missing" };
		if (clock() === null) return { refused: "clock-invalid" };
		return decode(await run(op, id, got.record, payload));
	});
	return {
		read,
		/** Publish an ask: `{ ok, record, role, superseded }`, role one of opened, reopened, re-asked, unchanged, kept. */
		publish: (ask) => safe(async () => {
			const fields = normalizedAsk(ask);
			if (!fields) return { refused: "question-invalid" };
			const id = questionId(fields);
			if (clock() === null) return { refused: "clock-invalid" };
			const result = await run("publish", id, fields, { ...fields, id });
			const out = decode(result);
			if (!out.ok) return out;
			let superseded = [];
			try {
				superseded = JSON.parse(result[3]);
			} catch {}
			return { ...out, role: result[2], superseded: Array.isArray(superseded) ? superseded.filter((x) => ID.test(x)) : [] };
		}),
		/**
		 * Bind an answer: a decision (`approved`, `declined`) on an approve-decline question, a `choice` key on a choice one
		 * (issue #1165, refused `question-choice-invalid` unless the record lists it at this generation), else text alone.
		 */
		answer: ({ id, generation, decisionId, actor, decision = null, choice = null, text = "", continuation } = {}) => {
			if (!Number.isSafeInteger(generation) || !RUN_ID.test(decisionId ?? "") || !RUN_ID.test(continuation ?? "") || !["forge", "operator", "panel"].includes(actor?.kind) || !word(actor?.id, 200) || (decision !== null && !["approved", "declined"].includes(decision)) || (choice !== null && (typeof choice !== "string" || !QUESTION_CHOICE_KEY_RE.test(choice))) || (decision !== null && choice !== null) || typeof text !== "string" || Buffer.byteLength(text) > ANSWER_TEXT_MAX_BYTES || (typeof text.isWellFormed === "function" && !text.isWellFormed())) return Promise.resolve({ refused: "answer-invalid" });
			return move("answer", id, { generation, decisionId, actor: { kind: actor.kind, id: actor.id }, decision: decision ?? "", choice: choice ?? "", text: scrubAnswerText(text), continuation, decisionKey: keys.decision(decisionId) });
		},
		/**
		 * The record a job already answered (`answer.decisionId === decisionId`), found by the answering job's id even though
		 * it left the open index: `{ ok, record }`, `{ ok, record: null }` for none. A retry of an answering job reads this
		 * first, so it queues the same continuation again rather than running as an ordinary comment or refusing itself.
		 */
		answeredBy: (decisionId) => safe(async () => {
			if (!RUN_ID.test(decisionId ?? "")) return { refused: "job-invalid" };
			const id = await redis.get(keys.decision(decisionId));
			if (id === null || !ID.test(id)) return { ok: true, record: null };
			const got = await read(id);
			if (!got.ok || got.newer) return got.newer ? { refused: "question-newer" } : got;
			return { ok: true, record: got.record?.answer?.decisionId === decisionId ? got.record : null };
		}),
		claim: ({ id, generation, jobId } = {}) => Number.isSafeInteger(generation) && RUN_ID.test(jobId ?? "") ? move("claim", id, { generation, jobId }) : Promise.resolve({ refused: "job-invalid" }),
		resumed: ({ id, askedRunId, runId } = {}) => RUN_ID.test(askedRunId ?? "") && RUN_ID.test(runId ?? "") ? move("resumed", id, { askedRunId, runId }) : Promise.resolve({ refused: "job-invalid" }),
		withdraw: ({ id, cause, by = "", flow = null, startedAt = null, generation = null } = {}) => {
			if (!QUESTION_CLOSE_CAUSES.withdrawn.includes(cause) || typeof by !== "string" || by.length > 200 || (cause === "flow" && (!word(flow, 200) || !instant(startedAt))) || (generation !== null && !Number.isSafeInteger(generation))) return Promise.resolve({ refused: "withdraw-invalid" });
			return move("withdraw", id, { cause, by, ...(flow !== null ? { flow } : {}), ...(startedAt !== null ? { startedAt } : {}), ...(generation !== null ? { generation } : {}) });
		},
		close: ({ id, cause } = {}) => QUESTION_CLOSE_CAUSES.closed.includes(cause) ? move("close", id, { cause }) : Promise.resolve({ refused: "close-invalid" }),
		expire: (id) => move("expire", id, {}),
		checked: (id) => move("checked", id, {}),
		/** The open records on an item, newest ask first. A record this build cannot read is skipped, never counted as none. */
		openOnItem: (source) => safe(async () => {
			const key = keys.item(source);
			if (!key) return { refused: "item-invalid" };
			const ids = (await redis.smembers(key)).filter((id) => ID.test(id));
			const records = [];
			let unreadable = 0;
			for (const id of ids) {
				const got = await read(id);
				if (got.ok && got.record && got.record.state === "open") records.push(got.record);
				else if (!got.ok || got.newer) unreadable++;
			}
			records.sort((a, b) => b.askedAt - a.askedAt || (a.id < b.id ? -1 : 1));
			return { ok: true, records, unreadable };
		}),
		/**
		 * Several records by id in one read (the console's): `{ ok, records }`, a Map of id to the record, `{ newer: true }`
		 * for a newer version, or null for none. One unreadable record fails the read whole, never shown as missing.
		 */
		readMany: (ids) => safe(async () => {
			const wanted = [...new Set((Array.isArray(ids) ? ids : []).filter((id) => ID.test(id ?? "")))].slice(0, 1000);
			const records = new Map();
			if (wanted.length === 0) return { ok: true, records };
			const raws = await redis.mget(...wanted.map(recordKey));
			for (const [i, id] of wanted.entries()) {
				if (raws[i] === null || raws[i] === undefined) { records.set(id, null); continue; }
				const record = exposedQuestion(raws[i]);
				if (record === null) return { refused: "state-invalid" };
				records.set(id, record.newer ? { newer: true, id } : record);
			}
			return { ok: true, records };
		}),
		/** The console's index: up to `limit` open ids, newest first, with the total. */
		openIds: (limit = 200) => safe(async () => {
			if (!Number.isSafeInteger(limit) || limit < 1 || limit > 1000) return { refused: "limit-invalid" };
			const ids = await redis.zrevrange(keys.open, 0, limit - 1);
			return { ok: true, ids: ids.filter((id) => ID.test(id)), total: await redis.zcard(keys.open) };
		}),
		/**
		 * The open questions on an item as `status --target` names it (`owner/repo#12`, `group/project!7`), read off the
		 * console's index (newest first, at most `limit` ids): the public fields only, no text and no key.
		 */
		openForItemName: (name, { limit = 1000, itemName } = {}) => safe(async () => {
			if (typeof name !== "string" || typeof itemName !== "function" || !Number.isSafeInteger(limit) || limit < 1 || limit > 1000) return { refused: "item-invalid" };
			const ids = (await redis.zrevrange(keys.open, 0, limit - 1)).filter((id) => ID.test(id));
			const questions = [];
			let unreadable = 0;
			for (const id of ids) {
				const got = await read(id);
				if (!got.ok || got.newer) { unreadable++; continue; }
				const record = got.record;
				if (!record || record.state !== "open" || String(itemName(record)).toLowerCase() !== name.toLowerCase()) continue;
				const shown = publicQuestion(record);
				questions.push({ id: shown.id, state: shown.state, mode: shown.mode, cue: shown.cue, options: shown.options, flow: shown.flow, generation: shown.generation, askCount: shown.askCount, askedRunId: shown.askedRunId, askedAt: shown.askedAt, expiresAt: shown.expiresAt });
			}
			return { ok: true, questions, unreadable, complete: ids.length < limit };
		}),
		due: (limit = 100) => safe(async () => {
			const at = clock();
			if (!Number.isSafeInteger(limit) || limit < 1 || limit > 1000 || at === null) return { refused: "limit-invalid" };
			return { ok: true, ids: (await redis.zrangebyscore(keys.due, "-inf", String(at), "LIMIT", 0, limit)).filter((id) => ID.test(id)) };
		}),
		/**
		 * Claim up to `limit` open questions whose item state is due a read, across the fleet: one script moves each claimed
		 * id's next check `QUESTION_CHECK_INTERVAL_MS` ahead, so two workers never read the same item in one interval.
		 */
		claimChecks: (limit = QUESTION_CHECKS_PER_TICK) => safe(async () => {
			const at = clock();
			if (!Number.isSafeInteger(limit) || limit < 1 || limit > QUESTION_CHECKS_PER_TICK || at === null) return { refused: "limit-invalid" };
			const ids = await redis.eval(CLAIM_CHECKS, 1, keys.check, String(at), String(limit), String(QUESTION_CHECK_INTERVAL_MS));
			return { ok: true, ids: (Array.isArray(ids) ? ids : []).filter((id) => ID.test(id)) };
		}),
	};
}
