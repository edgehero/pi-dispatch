/**
 * A council's record (issue #1240, `INT-COUNCIL-RECORD`): one per request a project's council was asked about, from the
 * moment it is asked to the choice the person then made, and beside it what a project's people decided before.
 *
 *   council:r:<id>                 the record, JSON, `v` 1, or 2 for a set of questions (issue #1566), which an earlier release does not read. No text: ids, closed words, the choices' keys, roles, models,
 *                                  numbers and times, so every reader may see it
 *   council:t:<id>                 its private half, for operators: what was asked, as judged, and each vote's reason
 *   council:p:<project>            the project's council ids by when they were asked
 *   council:day:<project>:<day>    the UTC day's money: `held`, `spent` and `councils`, in micro-dollars
 *   council:d:<project>            the project's earlier decisions, for operators: what was asked, what was chosen, by whom
 *   council:open                   ids whose job is not done, by when to look at them again
 *   council:waiting                ids whose person has not decided, by when to look again
 *   council:run:<digest>           the council whose settle started this run, by the run's id (issue #1241)
 *   council:once:<word>            something said once about a council: its comment, or that its project is back in shadow
 *   council:settled:i:<item>       the councils that settled on one item, by when: at most three in 35 days
 *   council:settled:p:<project>    the councils of one project that settled, by when, on Valkey's clock: at most ten in 24 hours; `council:settled:full` is 24 hours with no room
 *   council:settled:ask:<digest>   one ask that was settled once on its item
 *   council:numbers                each project's last switch number (council-decide.mjs)
 *   council:writes                 the random ids of the newest 512 writes of a switch or a settle, which say whether the data went back (council-restored.mjs)
 *
 * A record's id is its request's: the store it is in, its id and its generation, so a request asked again is another council
 * and a park seen twice is the same one.
 *
 * EVERY CHANGE IS ONE COMPARE-AND-SET on the record's own bytes (`update`), with whatever moves beside it in the same script:
 * the day's hold, the indexes, the decision it adds. Two workers, a person's decision and a finished vote can meet on one
 * record, and only one of them writes over what it read. The change is a function of the record it is handed and is called
 * again when the record moved in between, so it must decide everything from that argument and leave nothing behind it.
 *
 * The record is kept 35 days (a work record's time), and the key lives from when the council was asked, however often it is
 * written. A request's own text lives in its own store and this only holds the copy that was judged.
 */
import { createHash } from "node:crypto";
import { COUNCIL_ACTS, COUNCIL_CLASSED, COUNCIL_CONDITIONS, COUNCIL_OUTCOMES, COUNCIL_PERSON, COUNCIL_SETTLES, COUNCIL_STOPS, COUNCIL_SURE } from "./council-count.mjs";
import { COUNCIL_ROLE_RE } from "./council-settings.mjs";
import { COUNCIL_SET_VERSION } from "./council-set.mjs";
import { splitModelEntry } from "./model-ref.mjs";
import { isProjectId } from "./project-id.mjs";
import { REQUEST_CHOICE_KEY_RE, REQUEST_QUESTIONS_MAX } from "./request-contract.mjs";
import { WORK_KEPT_MS } from "./retention.mjs";
import { requestRecordOf } from "./run-history.mjs";

export const COUNCIL_PREFIX = "council:";
export const COUNCIL_RECORD_VERSION = 1;
export const COUNCIL_KEPT_MS = WORK_KEPT_MS;
/**
 * Whether a request could be classed, and where not, why: it points elsewhere, its question is too long, it does not read as the language these rules
 * know (issue #1241), it shows a picture, its issue could not be read, was never given to the run, was changed or commented on since, or
 * anything of either was cut. `whole` is the one with a class.
 */
export const COUNCIL_CLASSABLE = Object.freeze(["whole", "elsewhere", "language", "leans", "rules", "long", "images", "unread", "as-of-now", "changed", "commented", "cut", "item-elsewhere", "item-language"]);
/** Why a file the members should see is not there for them. One the repository does not have is no such file. */
export const COUNCIL_FILE_MISSING = Object.freeze(["link", "large", "unreadable"]);
/** `pending`: written, its job not queued yet. `queued`, `voting` (its day's hold taken), `finished`. */
export const COUNCIL_STATES = Object.freeze(["pending", "queued", "voting", "finished"]);
export const COUNCIL_RECORD_MAX_BYTES = 32 * 1024;
/** A set (issue #1566) keeps a reason a member, a round and a question: fifty at most, each a short one (image/runner/src/council.mjs). */
export const COUNCIL_TEXT_MAX_BYTES = 128 * 1024;
/**
 * How long the issue's own text is kept for a council's members: as long as one can wait for its slot and vote, and no council
 * that ended keeps it at all (`MOVE`). It is the one text here that is neither the request nor an answer to it.
 */
export const COUNCIL_ITEM_KEPT_MS = 7 * 60 * 60_000;
/** The newest councils a project's index names. */
export const COUNCIL_LISTED = 200;
/** What is kept of earlier decisions: the newest 50 of a project, each for 90 days. */
export const COUNCIL_DECISIONS_KEPT = 50;
export const COUNCIL_DECISIONS_KEPT_MS = 90 * 86_400_000;
/** The longest ask and the longest words kept with an earlier decision, in characters. */
export const COUNCIL_ASK_MAX = 280;
/** How long a day's money is kept after its last change: past it, a day with nothing in it says nothing. */
export const COUNCIL_DAY_KEPT_MS = 3 * 86_400_000;

const ID_RE = /^[a-f0-9]{64}$/;
const DAY_RE = /^\d{4}-\d{2}-\d{2}$/;
const WORD_RE = /^[a-z0-9][a-z0-9-]{0,63}$/;
const plain = (v) => v !== null && typeof v === "object" && !Array.isArray(v);
const whole = (v) => Number.isSafeInteger(v) && v >= 0;
/** An instant a date can hold. What stands where one belongs is nothing, or one of these. */
const instant = (v) => whole(v) && v <= 8_640_000_000_000_000;
const none = (v) => v === undefined || v === null;
/** A list, or nothing at all: what is neither is no list with nothing in it. */
const listed = (v) => none(v) || Array.isArray(v);
const share = (v) => typeof v === "number" && v >= 0 && v <= 1;
const key = (v) => typeof v === "string" && (REQUEST_CHOICE_KEY_RE.test(v) || v === COUNCIL_PERSON);

/** The stores a request waits in: an approval, a question, and a project's roadmap with what its update may not change alone (issue #1242). */
export const COUNCIL_REQUEST_KINDS = Object.freeze(["approval", "question", "roadmap"]);
/** The council of one request: `kind` is the store it is in, `generation` 0 for one that is asked once, as all but a question are. */
export function councilId({ kind, id, generation = 0 }) {
	if (!COUNCIL_REQUEST_KINDS.includes(kind) || !ID_RE.test(id ?? "") || !whole(generation)) return null;
	return createHash("sha256").update(JSON.stringify([kind, id, generation])).digest("hex");
}
/** A choice as an issue shows it: its key, and the label a person read beside it, which is an agent's text: cut, on one line, and inside a code span, where no forge reads a name, a link or a tag. */
export const choiceShown = (choice, label) => { const words = typeof label === "string" ? Array.from(label.replace(/[\p{C}`\s]+/gu, " ").trim()).slice(0, 40).join("") : ""; return words === "" ? choice : `${choice}, \`${words}\``; };
/** The same of a set (issue #1566), a question by its place and never by the name an agent gave it: `1: per-key, `Per API key`; 2: gradual`. */
export const choicesShown = (choices) => choices.map(({ choice, label = null }, i) => `${i + 1}: ${choiceShown(choice, label)}`).join("; ");
/** Its one job's queue id. */
export const councilJobId = (id) => `council-${String(id).slice(0, 40)}`;
export const utcDay = (at) => new Date(at).toISOString().slice(0, 10);

/**
 * A record as every reader gets it, rebuilt field by field so nothing unknown rides along: null for anything that is not one,
 * `{ newer: true }` for one a later release wrote in a shape this build does not read. Damaged in one place is damaged: a time no
 * date holds, a round nobody votes in, a certainty that is no number or a list that is none answers null, for that record alone.
 * A page that met one of them halfway answered nothing at all, for every other council too.
 *
 * A set's (`COUNCIL_SET_VERSION`) has `questions`, one row for each in its own order, and no choice, class, look or lean of the whole: `votes` are then the
 * members' calls, whether each flagged the set and what it cost.
 */
export function councilRecordOf(value) {
	if (!plain(value)) return null;
	const set = value.v === COUNCIL_SET_VERSION;
	if (Number.isSafeInteger(value.v) && value.v > COUNCIL_SET_VERSION) return { newer: true, id: ID_RE.test(value.id ?? "") ? value.id : null };
	const { request: r } = value;
	if (!(set || value.v === COUNCIL_RECORD_VERSION) || !ID_RE.test(value.id ?? "") || !isProjectId(value.project) || !COUNCIL_STATES.includes(value.state) || !WORD_RE.test(value.mode ?? "") || !whole(value.at) || !plain(r) || councilId(r) !== value.id) return null;
	if (!Array.isArray(r.choices) || r.choices.length > 8 || !r.choices.every(key) || !Array.isArray(value.members) || value.members.length > 5 || value.members.length === 0 || !value.members.every((m) => COUNCIL_ROLE_RE.test(m?.role ?? "") && splitModelEntry(m?.model) !== null)) return null;
	if (!instant(value.at) || ![value.startedAt, value.endedAt, value.deadlineAt, value.person?.at, value.taken?.at].every((at) => none(at) || instant(at)) || ![1, 2].includes(value.rounds)) return null;
	if (![value.votes, value.looks, value.conditions, value.outcomes, value.mandate?.classes, value.mandate?.gates].every(listed)) return null;
	const questions = set ? questionsOf(value) : null;
	if (set ? questions === null || r.choices.length > 0 : value.questions !== undefined) return null;
	const classed = value.classed;
	if (!classedOk(classed)) return null;
	const calls = (Array.isArray(value.votes) ? value.votes : []).filter((v) => cast(v, value.members.length));
	return {
		v: value.v, id: value.id, project: value.project, mode: value.mode, state: value.state,
		request: { kind: r.kind, id: r.id, generation: r.generation, runId: typeof r.runId === "string" ? r.runId : null, item: typeof r.item === "string" ? r.item : null, gate: typeof r.gate === "string" ? r.gate : null, choices: [...r.choices],
			// Its priority and how much it holds, as a run's record counts it (`requestRecordOf`): what a viewer reads of a request.
			counts: requestRecordOf(r.counts), ...(r.kind === "roadmap" ? { change: word(r.change?.kind) } : {}) },
		members: value.members.map((m) => ({ role: m.role, model: m.model })),
		rounds: value.rounds, capMicros: number(value.capMicros), dayMicros: number(value.dayMicros), minutes: number(value.minutes),
		mandate: { classes: (value.mandate?.classes ?? []).filter(word), gates: (value.mandate?.gates ?? []).filter(word) },
		// Which council this was (`councilSetupDigest`): how often one agreed is never counted across two. And whether it was a request a council may
		// settle at all, looked at as such a one is, which is what its bar counts.
		setup: ID_RE.test(value.setup ?? "") ? value.setup : null, settles: value.settles === true, look: value.look === true,
		// What was asked, as a digest (council-settle.mjs `askDigest`): the same question asked again counts once.
		ask: ID_RE.test(value.ask ?? "") ? value.ask : null,
		at: value.at, startedAt: number(value.startedAt), endedAt: number(value.endedAt), deadlineAt: number(value.deadlineAt),
		jobId: typeof value.jobId === "string" ? value.jobId : null,
		read: plain(value.read) ? readOf(value.read) : null,
		classed: classedOf(classed),
		...(set ? { questions } : {}),
		// Whether a class was asked of this request at all, and how many votes were in when the worker last looked while they came.
		asked: typeof value.asked === "boolean" ? value.asked : null,
		voted: whole(value.voted) && value.voted <= value.members.length * 2 ? value.voted : null,
		// When a person took the request over while this council waited or voted (council-end.mjs). Who did is the audit log's.
		taken: plain(value.taken) && whole(value.taken.at) ? { at: value.taken.at } : null,
		// What each member said the request is before it voted (issue #1241): a closed word, a language and two counts. Empty where none was asked.
		looks: looksOf(value.looks, value.members.length),
		votes: set ? calls.map((v) => ({ member: v.member, round: v.round, enough: v.enough === true, flagged: v.flagged !== false, costMicros: number(v.costMicros), ms: number(v.ms) })) : votesOf(calls),
		costMicros: number(value.costMicros),
		conditions: (Array.isArray(value.conditions) ? value.conditions : []).filter((c) => COUNCIL_CONDITIONS.includes(c?.name)).map(conditionOf),
		// In the count's own order, then any a later release counts: a closed word too, shown as itself by a reader with none for it.
		outcomes: outcomesOf(value.outcomes),
		stop: COUNCIL_STOPS.includes(value.stop) ? value.stop : null, lean: key(value.lean) ? value.lean : null, would: key(value.would) ? value.would : null, why: word(value.why),
		// The run that goes on by a council's own word, and since when (issue #1241). Null for every request a person decided, or still may.
		settled: plain(value.settled) && whole(value.settled.at) && typeof value.settled.runId === "string" ? { at: value.settled.at, runId: value.settled.runId } : null,
		// Since when a person's no waits for word that the run has ended: it is told to stop again every minute until then (council-runtime.mjs).
		unstopped: plain(value.unstopped) && whole(value.unstopped.at) ? { at: value.unstopped.at } : null,
		person: plain(value.person) ? { choice: key(value.person.choice) ? value.person.choice : null, by: word(value.person.by), at: number(value.person.at), ended: word(value.person.ended), agreed: typeof value.person.agreed === "boolean" ? value.person.agreed : null, ...(set ? { asks: value.person.asks === true } : {}) } : null,
	};
}

const word = (v) => (typeof v === "string" && WORD_RE.test(v) ? v : null);
const number = (v) => (whole(v) ? v : null);
/** Whether a row is a call of one of `members` in a round there is. */
const cast = (v, members) => plain(v) && whole(v.member) && v.member < members && [1, 2].includes(v.round);
const votesOf = (calls) => calls.filter((v) => key(v.choice) && COUNCIL_SURE.includes(v.sure)).map((v) => ({ member: v.member, round: v.round, choice: v.choice, sure: v.sure, enough: v.enough === true, flagged: v.flagged !== false, costMicros: number(v.costMicros), ms: number(v.ms) }));
const looksOf = (looks, members) => (Array.isArray(looks) ? looks : []).filter((l) => plain(l) && whole(l.member) && l.member < members && COUNCIL_ACTS.includes(l.act)).map((l) => ({ member: l.member, act: l.act, besides: COUNCIL_ACTS.filter((act) => Array.isArray(l.besides) && l.besides.includes(act)), language: word(l.language), refers: whole(l.refers) ? l.refers : 0, found: whole(l.found) ? l.found : 0, costMicros: number(l.costMicros), ms: number(l.ms) }));
const classedOk = (classed) => none(classed) || (plain(classed) && COUNCIL_CLASSED.every((text) => plain(classed[text]) && WORD_RE.test(classed[text].category ?? "") && share(classed[text].confidence) && plain(classed[text].probabilities)));
const classedOf = (classed) => (none(classed) ? null : Object.fromEntries(COUNCIL_CLASSED.map((text) => [text, classOf(classed[text])])));
/**
 * A set's questions as every reader gets them, or null where one is damaged, which damages the record: `{ key, choices, vote, never, classable, asked, classed, looks,
 * votes, conditions, outcomes, lean, would, chose }`. `vote` is false for one no member is asked about, `classable` why it could or could not be classed, and `chose`
 * `{ choice, agreed }` what the person answered to it.
 */
function questionsOf(value) {
	const rows = value.questions;
	if (!Array.isArray(rows) || rows.length === 0 || rows.length > REQUEST_QUESTIONS_MAX || new Set(rows.map((q) => q?.key)).size !== rows.length) return null;
	if (!rows.every((q) => plain(q) && typeof q.key === "string" && REQUEST_CHOICE_KEY_RE.test(q.key) && Array.isArray(q.choices) && q.choices.length <= 8 && q.choices.every(key) && !(q.vote === true && q.choices.length < 2) && [q.votes, q.looks, q.conditions, q.outcomes].every(listed) && classedOk(q.classed))) return null;
	return rows.map((q) => ({
		key: q.key, choices: [...q.choices], vote: q.vote === true, never: word(q.never), classable: COUNCIL_CLASSABLE.includes(q.classable) ? q.classable : null, asked: typeof q.asked === "boolean" ? q.asked : null, classed: classedOf(q.classed),
		looks: looksOf(q.looks, value.members.length), votes: votesOf((q.votes ?? []).filter((v) => cast(v, value.members.length))), conditions: (q.conditions ?? []).filter((c) => COUNCIL_CONDITIONS.includes(c?.name)).map(conditionOf),
		outcomes: outcomesOf(q.outcomes), lean: key(q.lean) ? q.lean : null, would: key(q.would) ? q.would : null, chose: plain(q.chose) ? { choice: key(q.chose.choice) ? q.chose.choice : null, agreed: typeof q.chose.agreed === "boolean" ? q.chose.agreed : null } : null,
	}));
}

const outcomesOf = (list) => {
	const said = [...new Set(Array.isArray(list) ? list.filter((w) => typeof w === "string" && WORD_RE.test(w)) : [])];
	return [...COUNCIL_OUTCOMES.filter((w) => said.includes(w)), ...said.filter((w) => !COUNCIL_OUTCOMES.includes(w)).slice(0, 8)];
};
const classOf = (c) => ({ category: c.category, confidence: c.confidence, probabilities: Object.fromEntries(Object.entries(c.probabilities).filter(([name, p]) => WORD_RE.test(name) && share(p))) });
const readOf = (r) => ({
	files: (Array.isArray(r.files) ? r.files : []).filter((f) => ["AGENTS.md", "README.md"].includes(f?.name)).map((f) => ({ name: f.name, bytes: whole(f.bytes) ? f.bytes : 0, cut: f.cut === true, missing: COUNCIL_FILE_MISSING.includes(f.missing) ? f.missing : null })),
	base: /^(?:[a-f0-9]{40}|[a-f0-9]{64})$/.test(r.base ?? "") ? r.base : null,
	standing: whole(r.standing) ? r.standing : 0, decisions: whole(r.decisions) ? r.decisions : 0, comments: whole(r.comments) ? r.comments : 0,
	since: whole(r.since) ? r.since : 0, images: whole(r.images) ? r.images : 0,
	notes: r.notes === true, item: ["read", "cut", "unread"].includes(r.item) ? r.item : "unread", classed: COUNCIL_CLASSABLE.includes(r.classed) ? r.classed : "cut",
});

/** A condition's fact, by name: words, indexes, choice keys and counts only. */
function conditionOf(c) {
	const ok = typeof c.ok === "boolean" ? c.ok : null;
	if (c.name === "answered") return { name: c.name, ok, answered: whole(c.answered) ? c.answered : 0, of: whole(c.of) ? c.of : 0 };
	if (c.name === "context") return { name: c.name, ok, short: (Array.isArray(c.short) ? c.short : []).filter((w) => ["notes", "decisions", "request", "files", "member", "reference", "language"].includes(w)), decisions: whole(c.decisions) ? c.decisions : 0 };
	if (c.name === "unflagged") return { name: c.name, ok, by: (Array.isArray(c.by) ? c.by : []).filter(whole) };
	if (c.name === "floor") return { name: c.name, ok, why: typeof c.why === "string" && WORD_RE.test(c.why) ? c.why : null };
	if (c.name === "agree") return { name: c.name, ok, choices: (Array.isArray(c.choices) ? c.choices : []).filter((row) => Array.isArray(row) && key(row[0]) && whole(row[1])).map(([choice, n]) => [choice, n]) };
	return { name: c.name, ok };
}

const OPEN = `if redis.call('EXISTS', KEYS[1]) == 1 then return 0 end
redis.call('SET', KEYS[1], ARGV[1], 'PX', ARGV[4]); redis.call('SET', KEYS[2], ARGV[2], 'PX', ARGV[4])
if ARGV[9] ~= '' then redis.call('SET', KEYS[6], ARGV[9], 'PX', ARGV[10]) end
redis.call('ZADD', KEYS[3], ARGV[5], ARGV[3]); redis.call('ZREMRANGEBYRANK', KEYS[3], 0, -1 - tonumber(ARGV[8])); redis.call('PEXPIRE', KEYS[3], ARGV[4])
if ARGV[6] ~= '' then redis.call('ZADD', KEYS[4], ARGV[6], ARGV[3]) end
if ARGV[7] ~= '' then redis.call('ZADD', KEYS[5], ARGV[7], ARGV[3]) end
return 1`;

// One change of a record, on the bytes it was read as. ARGV[4] and ARGV[5] are the open and waiting indexes' next look: '' leaves
// the entry, '-' takes it out. ARGV[6..8] move the day's hold, spend and count; ARGV[9] is a limit the day must still hold
// ARGV[6] under. ARGV[11] are the earlier decisions to add, a JSON list of them as they are kept, and ARGV[16] the private half rewritten with the votes' reasons. ARGV[17]
// is '1' for a record this write finishes: the issue's text goes with it, however the council ended.
const MOVE = `if redis.call('GET', KEYS[1]) ~= ARGV[1] then return 'moved' end
if ARGV[9] ~= '' then
 local held = tonumber(redis.call('HGET', KEYS[4], 'held') or '0'); local spent = tonumber(redis.call('HGET', KEYS[4], 'spent') or '0')
 if held + spent + tonumber(ARGV[6]) > tonumber(ARGV[9]) then return 'capped' end
end
redis.call('SET', KEYS[1], ARGV[2], 'KEEPTTL')
if ARGV[4] == '-' then redis.call('ZREM', KEYS[2], ARGV[3]) elseif ARGV[4] ~= '' then redis.call('ZADD', KEYS[2], ARGV[4], ARGV[3]) end
if ARGV[5] == '-' then redis.call('ZREM', KEYS[3], ARGV[3]) elseif ARGV[5] ~= '' then redis.call('ZADD', KEYS[3], ARGV[5], ARGV[3]) end
if ARGV[6] ~= '0' then redis.call('HINCRBY', KEYS[4], 'held', ARGV[6]) end
if ARGV[7] ~= '0' then redis.call('HINCRBY', KEYS[4], 'spent', ARGV[7]) end
if ARGV[8] ~= '0' then redis.call('HINCRBY', KEYS[4], 'councils', ARGV[8]) end
if ARGV[6] ~= '0' or ARGV[7] ~= '0' then redis.call('PEXPIRE', KEYS[4], ARGV[10]) end
if ARGV[11] ~= '' then
 for _, row in ipairs(cjson.decode(ARGV[11])) do redis.call('ZADD', KEYS[5], ARGV[12], row) end
 redis.call('ZREMRANGEBYSCORE', KEYS[5], '-inf', ARGV[13])
 redis.call('ZREMRANGEBYRANK', KEYS[5], 0, -1 - tonumber(ARGV[14])); redis.call('PEXPIRE', KEYS[5], ARGV[15])
end
if ARGV[16] ~= '' then redis.call('SET', KEYS[6], ARGV[16], 'XX', 'KEEPTTL') end
if ARGV[17] == '1' then redis.call('DEL', KEYS[7]) end
return 'ok'`;

/** What bounds the settles is told by Valkey's own clock: a host's may be a day ahead, and a day that ends at midnight gives two days' worth in a minute. */
const CLOCK = `local t = redis.call('TIME'); local at = tonumber(t[1]) * 1000 + math.floor(tonumber(t[2]) / 1000)\n`;
// KEYS[4] on are what it asks, one key a question of a set (issue #1566): any of them settled there before is the whole of it settled before.
const DAY_MS = 86_400_000;
const TAKE = `${CLOCK}redis.call('ZREMRANGEBYSCORE', KEYS[1], '-inf', at - tonumber(ARGV[2])); redis.call('ZREMRANGEBYSCORE', KEYS[2], '-inf', at - tonumber(ARGV[5]))
for i = 4, #KEYS do if redis.call('EXISTS', KEYS[i]) == 1 then return 'before' end end
if redis.call('ZCARD', KEYS[1]) >= tonumber(ARGV[3]) then return 'item-full' end
if redis.call('EXISTS', KEYS[3]) == 1 or redis.call('ZCARD', KEYS[2]) >= tonumber(ARGV[4]) then return 'day-full' end
for i = 4, #KEYS do redis.call('SET', KEYS[i], ARGV[1], 'PX', ARGV[2]) end
redis.call('ZADD', KEYS[1], at, ARGV[1]); redis.call('PEXPIRE', KEYS[1], ARGV[2])
redis.call('ZADD', KEYS[2], at, ARGV[1]); redis.call('PEXPIRE', KEYS[2], ARGV[5])
return 'ok'`;
const LATELY = `${CLOCK}return {redis.call('ZCOUNT', KEYS[1], '(' .. string.format('%.0f', at - tonumber(ARGV[1])), '+inf'), redis.call('EXISTS', KEYS[2])}`;

/** How often `update` reads again after another writer moved the record: each loss means someone else's write landed. */
const TRIES = 8;

/**
 * The store. Every method throws on a client fault, which its callers treat as "not known": a hold that may not have been
 * taken starts nothing, and a vote that cannot be written is a council that failed.
 */
export function makeCouncilStore({ redis, now = Date.now, prefix = COUNCIL_PREFIX }) {
	const recordKey = (id) => `${prefix}r:${id}`;
	const textKey = (id) => `${prefix}t:${id}`;
	const itemKey = (id) => `${prefix}i:${id}`;
	const projectKey = (project) => `${prefix}p:${project}`;
	const dayKey = (project, day) => `${prefix}day:${project}:${day}`;
	const decisionsKey = (project) => `${prefix}d:${project}`;
	const openKey = `${prefix}open`;
	const waitingKey = `${prefix}waiting`;
	const parse = (raw) => { try { return JSON.parse(raw); } catch { return null; } };
	const at = (score) => (score === undefined ? "" : score === null ? "-" : String(score));

	const digest = (text) => createHash("sha256").update(String(text)).digest("hex");
	const runKey = (runId) => `${prefix}run:${digest(runId)}`;
	async function bytes(id) {
		const raw = ID_RE.test(id ?? "") ? await redis.get(recordKey(id)) : null;
		const value = raw === null ? null : parse(raw);
		const exposed = councilRecordOf(value);
		return { raw, key: recordKey(id), record: exposed === null ? null : exposed.newer ? exposed : value };
	}
	async function read(id) {
		return ID_RE.test(id ?? "") ? councilRecordOf(parse(await redis.get(recordKey(id)))) : null;
	}
	return {
		read,
		/**
		 * How long ago the requests of `ids` were put to their councils, by Valkey's clock alone, id to milliseconds: a record is given
		 * `COUNCIL_KEPT_MS` to live as it is written and keeps that, so what is left of it says. The worker that wrote a record and the
		 * console that reads it need not agree on the time. One that is gone, or whose life this release did not give, is left out.
		 */
		async ages(ids) {
			const wanted = [...new Set(ids)].filter((id) => ID_RE.test(id ?? ""));
			const left = await Promise.all(wanted.map((id) => redis.pttl(recordKey(id))));
			return new Map(wanted.map((id, i) => [id, COUNCIL_KEPT_MS - left[i]]).filter(([, age], i) => whole(left[i]) && left[i] > 0 && age >= 0));
		},
		/**
		 * The councils of `ids` in one read, id to record: one that is not there is left out, one of a later release is `{ newer, id }`. A damaged one
		 * is left out too, or `{ damaged, id }` for a reader that asks (`damaged`) since it would say of a missing one that nobody looked.
		 */
		async readMany(ids, { damaged = false } = {}) {
			const wanted = [...new Set(ids)].filter((id) => ID_RE.test(id ?? ""));
			const raws = wanted.length === 0 ? [] : await redis.mget(...wanted.map(recordKey));
			return new Map(wanted.map((id, i) => [id, councilRecordOf(parse(raws[i])) ?? (damaged && typeof raws[i] === "string" ? { damaged: true, id } : null)]).filter(([, record]) => record !== null));
		},
		/** The record as it is stored, with the fields the runtime alone reads (digests, the hold, what the project knew), or null. */
		stored: async (id) => (await bytes(id)).record,
		/** The same with the bytes it was read as and its key, for the one step that settles on it: `{ raw, key, record }`. */
		bytes,
		/** The run that goes on by this council's settle. Written before it is queued, and at its pickup again, before it does anything. */
		noteRun: (runId, id) => redis.set(runKey(runId), id, "PX", COUNCIL_KEPT_MS),
		/** The council whose settle started a run, or null for every other run. */
		async ofRun(runId) {
			const id = typeof runId === "string" && runId !== "" ? await redis.get(runKey(runId)) : null;
			return ID_RE.test(id ?? "") ? id : null;
		},
		/**
		 * Room for one settle, taken in one step (`COUNCIL_SETTLES`): `ok`, or why there is none: `before` this very ask was settled on the item already, `item-full`
		 * or `day-full`. `item` is the item's own name, `asks` what the request asks (council-settle.mjs `asksOf`). Taken before the write and never given
		 * back: where the settle then loses, the next one is closer to a person.
		 */
		takeSettle: ({ id, project, item, asks }) => redis.eval(TAKE, 3 + asks.length, `${prefix}settled:i:${digest(item.toLowerCase())}`, `${prefix}settled:p:${project}`, `${prefix}settled:full`, ...asks.map((ask) => `${prefix}settled:ask:${digest(ask)}`),
			id, COUNCIL_KEPT_MS, COUNCIL_SETTLES.item, COUNCIL_SETTLES.project, DAY_MS),
		/** The councils that settled on `item`, newest first. */
		settledOn: async (item) => (await redis.zrevrange(`${prefix}settled:i:${digest(item.toLowerCase())}`, 0, COUNCIL_SETTLES.item - 1)).filter((id) => ID_RE.test(id)),
		/** How many settles `project` made in the last 24 hours, every one it may make where there is no room left. */
		async settledLately(project) {
			const [made, full] = await redis.eval(LATELY, 2, `${prefix}settled:p:${project}`, `${prefix}settled:full`, DAY_MS);
			return Number(full) === 1 ? COUNCIL_SETTLES.project : Math.min(COUNCIL_SETTLES.project, Number(made));
		},
		/** No project has room for a settle in the next 24 hours: Valkey's data was put back, and nobody knows what was settled since (council-restored.mjs). */
		spendDay: () => redis.set(`${prefix}settled:full`, "1", "PX", DAY_MS),
		/** `once` is true for the first caller of `word` alone, across the fleet: taken before the act, so a thing said once is never said twice. */
		once: async (word) => (await redis.set(`${prefix}once:${word}`, "1", "PX", COUNCIL_KEPT_MS, "NX")) === "OK",
		/**
		 * Write a new council once. `open` and `waiting` are when the sweep looks at it. The issue in `text.item` goes to a key of its
		 * own with a short life, and nowhere for a council that has ended already. False where this request has one already.
		 */
		async open(record, text, { open = null, waiting = null } = {}) {
			const exposed = councilRecordOf(record);
			if (exposed === null || exposed.newer) throw new TypeError("council record is malformed");
			const { item, ...rest } = councilTextOf(text);
			const [json, body] = [JSON.stringify(record), JSON.stringify(rest)];
			if (Buffer.byteLength(json) > COUNCIL_RECORD_MAX_BYTES || Buffer.byteLength(body) > COUNCIL_TEXT_MAX_BYTES) throw new RangeError("council record is too large");
			return (await redis.eval(OPEN, 6, recordKey(record.id), textKey(record.id), projectKey(record.project), openKey, waitingKey, itemKey(record.id), json, body, record.id, COUNCIL_KEPT_MS, record.at, open === null ? "" : open, waiting === null ? "" : waiting, COUNCIL_LISTED, item && record.state !== "finished" ? JSON.stringify(item) : "", COUNCIL_ITEM_KEPT_MS)) === 1;
		},
		/**
		 * Change one record. `change(record)` is handed the stored record (with any field this build does not know, which stays)
		 * and answers null for nothing to do, or `{ record, open?, waiting?, hold?, spend?, count?, dayLimit?, day?, decisions?, text? }`:
		 * the next record and what moves with it. Answers `{ ok: true, record }`, `{ declined: true, record }`, `{ capped: true }`,
		 * or `{ missing: true }`. Called again on every loss, so `change` decides from its argument alone.
		 */
		async update(id, change) {
			for (let attempt = 0; attempt < TRIES; attempt++) {
				const raw = ID_RE.test(id ?? "") ? await redis.get(recordKey(id)) : null;
				const stored = parse(raw);
				const exposed = councilRecordOf(stored);
				if (exposed === null || exposed.newer) return { missing: true };
				const move = change(structuredClone(stored));
				if (move === null || move === undefined) return { declined: true, record: exposed };
				const next = JSON.stringify(move.record);
				if (councilRecordOf(move.record)?.id !== id || Buffer.byteLength(next) > COUNCIL_RECORD_MAX_BYTES) throw new TypeError("council record change is malformed");
				// All of one answer, so one time: a set (issue #1566) decides a question each, and any other request one thing.
				const decisions = (move.decisions ?? []).map(councilDecisionOf).filter((d) => d !== null);
				const day = move.day ?? utcDay(now());
				if (!DAY_RE.test(day) || ![move.hold ?? 0, move.spend ?? 0, move.count ?? 0].every(Number.isSafeInteger)) throw new TypeError("council day change is malformed");
				const body = move.text ? JSON.stringify(councilTextOf({ ...move.text, item: undefined })) : "";
				if (Buffer.byteLength(body) > COUNCIL_TEXT_MAX_BYTES) throw new RangeError("council text is too large");
				const answer = await redis.eval(MOVE, 7, recordKey(id), openKey, waitingKey, dayKey(exposed.project, day), decisionsKey(exposed.project), textKey(id), itemKey(id),
					raw, next, id, at(move.open), at(move.waiting), String(move.hold ?? 0), String(move.spend ?? 0), String(move.count ?? 0), move.dayLimit === undefined ? "" : String(move.dayLimit), COUNCIL_DAY_KEPT_MS,
					decisions.length > 0 ? JSON.stringify(decisions.map((d) => JSON.stringify(d))) : "", decisions[0]?.at ?? 0, now() - COUNCIL_DECISIONS_KEPT_MS, COUNCIL_DECISIONS_KEPT, COUNCIL_DECISIONS_KEPT_MS, body, move.record.state === "finished" ? "1" : "");
				if (answer === "ok") return { ok: true, record: councilRecordOf(move.record) };
				if (answer === "capped") return { capped: true };
			}
			throw new Error("council record kept moving");
		},
		/** The private half, for operators, or null, with the issue while a council still waits for it. */
		async readText(id) {
			if (!ID_RE.test(id ?? "")) return null;
			const [text, item] = (await redis.mget(textKey(id), itemKey(id))).map((raw) => (raw === null ? null : parse(raw)));
			return text === null ? null : councilTextOf({ ...text, item });
		},
		/** A project's councils, newest first. One this build cannot read is left out and said (`unreadable`). */
		async list(project, { limit = 50 } = {}) {
			const ids = (await redis.zrevrange(projectKey(project), 0, Math.max(0, Math.min(limit, COUNCIL_LISTED) - 1))).filter((id) => ID_RE.test(id));
			const raws = ids.length === 0 ? [] : await redis.mget(...ids.map(recordKey));
			const records = raws.filter((raw) => raw !== null).map((raw) => councilRecordOf(parse(raw)));
			const good = records.filter((r) => r !== null && !r.newer);
			return { records: good, unreadable: records.length - good.length };
		},
		async day(project, day = utcDay(now())) {
			const raw = (await redis.hgetall(dayKey(project, day))) ?? {};
			const n = (v) => (/^-?\d{1,15}$/.test(v ?? "") ? Math.max(0, Number(v)) : 0);
			return { held: n(raw.held), spent: n(raw.spent), councils: n(raw.councils) };
		},
		/** The project's earlier decisions, newest first. Private: what was asked and what a person said. */
		async decisions(project) {
			const since = now() - COUNCIL_DECISIONS_KEPT_MS;
			return (await redis.zrevrange(decisionsKey(project), 0, COUNCIL_DECISIONS_KEPT - 1)).map((raw) => councilDecisionOf(parse(raw))).filter((d) => d !== null && d.at > since);
		},
		/** Ids the sweep is due to look at, in either index, oldest first. */
		async due(index, limit = 50) {
			return (await redis.zrangebyscore(index === "open" ? openKey : waitingKey, "-inf", String(now()), "LIMIT", 0, limit)).filter((id) => ID_RE.test(id));
		},
		/** Look at `id` again at `next`, or never (null), with no change to the record. */
		async lookAgain(index, id, next) {
			const set = index === "open" ? openKey : waitingKey;
			if (next === null) await redis.zrem(set, id);
			else await redis.zadd(set, "XX", next, id);
		},
	};
}

const text = (v, max) => (typeof v === "string" ? Array.from(v.toWellFormed()).slice(0, max).join("") : null);

/**
 * One earlier decision on a project, rebuilt: `{ at, kind, class, gate, choice, label, by, who, ask, said, runId }`. `class` is the
 * decision model's word or null where none was asked; `choice` null for an answer in the person's own words; `by` `person` or
 * `council` and `who` the store's digest of them, never a name. `set` is the council of the set it was one question of (issue #1566). `ask` and `said` are text and reach operators only.
 */
export function councilDecisionOf(d) {
	if (!plain(d) || !whole(d.at) || !COUNCIL_REQUEST_KINDS.includes(d.kind) || !["person", "council"].includes(d.by)) return null;
	return {
		at: d.at, kind: d.kind,
		class: typeof d.class === "string" && WORD_RE.test(d.class) ? d.class : null,
		gate: typeof d.gate === "string" && d.gate.length <= 80 ? d.gate : null,
		choice: key(d.choice) ? d.choice : null, label: text(d.label, 40), by: d.by,
		who: typeof d.who === "string" && ID_RE.test(d.who) ? d.who : null,
		ask: text(d.ask, COUNCIL_ASK_MAX) ?? "", said: text(d.said, COUNCIL_ASK_MAX),
		runId: typeof d.runId === "string" && d.runId.length <= 200 ? d.runId : null,
		...(typeof d.set === "string" && ID_RE.test(d.set) ? { set: d.set } : {}),
	};
}

const textChoices = (choices) => (Array.isArray(choices) ? choices : []).filter((c) => key(c?.key)).map((c) => ({ key: c.key, label: text(c.label, 40) ?? c.key, effect: text(c.effect, 140) }));
/**
 * The private half, rebuilt: `{ ask, summary, choices: [{ key, label, effect }], reasons: [{ member, round, text, question? }], questions?, item? }`. `questions` are a set's
 * (issue #1566), `{ key, name, ask, choices }` each, and `question` the one a reason is about. `item` is the
 * issue as the asking run was given it, `{ title, body, cut }`, a key of its own (`council:i:<id>`) that no ended council has.
 */
export function councilTextOf(t) {
	if (!plain(t)) return null;
	return {
		ask: text(t.ask, 8000) ?? "", summary: text(t.summary, 4000),
		choices: textChoices(t.choices),
		...(Array.isArray(t.questions) ? { questions: t.questions.filter((q) => plain(q) && key(q.key)).slice(0, REQUEST_QUESTIONS_MAX).map((q) => ({ key: q.key, name: text(q.name, 20) ?? q.key, ask: text(q.ask, 200) ?? "", choices: textChoices(q.choices) })) } : {}),
		reasons: (Array.isArray(t.reasons) ? t.reasons : []).filter((r) => whole(r?.member) && [1, 2].includes(r?.round)).map((r) => ({ member: r.member, round: r.round, text: text(r.text, 600) ?? "", ...(key(r.question) ? { question: r.question } : {}) })),
		...(plain(t.item) && typeof t.item.title === "string" && typeof t.item.body === "string" ? { item: { title: text(t.item.title, 256), body: text(t.item.body, 8000), cut: t.item.cut === true } } : {}),
	};
}
