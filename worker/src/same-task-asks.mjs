/**
 * What a console asks a forge about tasks that look the same, and what it is answered (issue #1698, `INT-SAME-TASK-ASKS`). The console holds no forge
 * credential, so it writes an ASK for each repository, and a worker that serves that one answers it (same-task-taker.mjs).
 *
 *   tasks:same                      HASH    an ask's id to the ask, JSON (`sameAskOf`), gone with the worker that takes it, and as a whole a minute after the last
 *   tasks:same:a:<id>               STRING  its answer, JSON (`sameAnswerOf`), a minute at most
 *   tasks:same:n:<forge>:<minute>   STRING  how many a forge was asked that minute, over the whole deployment
 *
 * A PAGE WAITS FOR IT WHILE A PERSON TYPES, so it is nothing a request to a machine is (`INT-HOST-REQUESTS`): one is worth a few seconds, nobody asks it again,
 * and no list and no audit keeps it. NOTHING IS KEPT: not the words, which are loose ones a person's sentence was taken apart into, and not what was found.
 *
 * A leaf the console bundles: no forge client here.
 */
import { randomBytes } from "node:crypto";
import { valkeyClock } from "./new-task.mjs";
import { isProjectId } from "./project-id.mjs";
import { memberRepo } from "./roadmap-items.mjs";
import { SAME_COMMON_MAX, SAME_TASKS_SHOWN, SAME_WORDS_MAX, saidLists } from "./same-task.mjs";
import { workLoginOf, workRateKey, workTitleOf } from "./work-record.mjs";

export const SAME_ASKS_KEY = "tasks:same";
export const sameAnswerKey = (id, key = SAME_ASKS_KEY) => `${key}:a:${id}`;
export const sameCountKey = (kind, minute, key = SAME_ASKS_KEY) => `${key}:n:${kind}:${minute}`;
/** What is left of a forge's budget: GitHub counts a search with its GraphQL calls, so by its own word there (`left`), and elsewhere as the looks at pull requests left it. */
export const sameLeftKey = (kind, key = SAME_ASKS_KEY) => (kind === "github" ? `${key}:left:${kind}` : workRateKey(kind));

/** How long an ask is worth answering, and how long the console waits for it. */
export const SAME_ASK_MS = 4_000;
/** How long either stands at most, whoever forgot it. */
export const SAME_KEEP_MS = 60_000;
/** The most repositories of a project that are asked for one pause in the typing, and the most asks of one forge a minute, over the whole deployment. */
export const SAME_REPOS_MAX = 5;
export const SAME_ASKS_A_MINUTE = 30;
/** A forge with fewer calls left than this in its hour is not asked: the looks at pull requests and the roadmaps need them more. */
export const SAME_BUDGET_FLOOR = 1_000;
/** The most asks that stand at once, and the most tasks a person said are not the same that go with one. */
export const SAME_ASKS_MAX = 40;
export const SAME_NOT_MAX = 20;

/** What became of a task that a forge has: open, closed by a merged pull request (`fixed`), closed as not planned, which GitHub alone says, or closed some other way. */
export const SAME_STATES = Object.freeze(["open", "fixed", "not-planned", "closed"]);
/** Why a forge could not be asked: nobody answered in time (`no-host`), it was asked enough this minute (`rate`), its hour is nearly used (`low`), or it did not answer or refused. */
export const SAME_UNREAD = Object.freeze(["no-host", "rate", "low", "no-answer"]);
const HOUR_MS = 3_600_000;
/** The forges whose search was measured (`worker/test/fixtures/same-task-lab/`). Azure DevOps' is not (#1253), so of its tasks the titles kept here are all that is compared. */
export const SAME_FORGES = Object.freeze(["github", "gitlab", "forgejo"]);
/** Why one was closed as not planned, as the comment that closed it says, cut at a sentence. */
export const SAME_WHY_MAX = 160;

const ID_RE = /^[a-f0-9]{16}$/;
const isObject = (v) => v !== null && typeof v === "object" && !Array.isArray(v);
const WORD_RE = /^[\p{L}\p{N}]{2,32}$/u;
const FILE_RE = /^[^\s"'\\\p{Cc}\p{Cf}]{1,200}$/u;
const listOf = (v, re, most) => (Array.isArray(v) && v.length <= most && v.every((x) => typeof x === "string" && re.test(x)) ? [...v] : null);

const NUMBER_RE = /^[1-9][0-9]{0,9}$/;
/** An ask rebuilt from its closed fields, or null: `said` is what `taskSaid` made of the person's words, as lists (`saidLists`), `not` the numbers they said are not the same. */
export function sameAskOf(text) {
	let a;
	try {
		a = JSON.parse(text);
	} catch {
		return null;
	}
	if (!isObject(a) || a.v !== 1 || !ID_RE.test(a.id ?? "") || !Number.isSafeInteger(a.at) || !isProjectId(a.project) || memberRepo(a.member) === null || !isObject(a.said)) return null;
	const title = listOf(a.said.title, WORD_RE, SAME_WORDS_MAX);
	const words = listOf(a.said.words, WORD_RE, SAME_WORDS_MAX);
	const files = listOf(a.said.files, FILE_RE, SAME_WORDS_MAX);
	const common = listOf(a.said.common, WORD_RE, SAME_COMMON_MAX);
	const not = listOf(a.not, NUMBER_RE, SAME_NOT_MAX);
	return [title, words, files, common, not].includes(null) || words.length + files.length === 0 ? null : { v: 1, id: a.id, at: a.at, project: a.project, member: a.member, not, said: { title, words, files, common } };
}

const textOf = (v, max) => (typeof v === "string" ? workTitleOf(v.slice(0, 4 * max)) : null);
/** One task a forge found, rebuilt, or null: `{ ref, title, state, at, pr?, by?, why?, both }`, every text cleaned again as it is read. */
function foundOf(v, member) {
	if (!isObject(v) || !SAME_STATES.includes(v.state) || typeof v.ref !== "string" || v.ref.length > 260) return null;
	const at = v.ref.lastIndexOf("#");
	if (v.ref.slice(0, at).toLowerCase() !== member.toLowerCase() || !/^[1-9][0-9]{0,9}$/.test(v.ref.slice(at + 1))) return null;
	const title = textOf(v.title, 256);
	const words = listOf(v.both?.words, WORD_RE, SAME_WORDS_MAX);
	const files = listOf(v.both?.files, FILE_RE, SAME_WORDS_MAX);
	if (title === null || words === null || files === null || typeof v.both?.score !== "number") return null;
	const why = v.state === "not-planned" ? textOf(v.why, SAME_WHY_MAX) : null;
	const by = v.state === "open" ? null : workLoginOf(v.by);
	const pr = v.state === "fixed" && Number.isSafeInteger(v.pr) ? v.pr : null;
	const change = pr === null ? null : textOf(v.change, 256);
	return { ref: v.ref, title, state: v.state, at: Number.isSafeInteger(v.at) ? v.at : null, ...(pr !== null && { pr, ...(change !== null && { change }) }), ...(by !== null && { by }), ...(why !== null && { why }), both: { files, words, score: v.both.score } };
}
/** An answer rebuilt: `{ found }`, or `{ unread }` with why. Null for one this release does not read. */
export function sameAnswerOf(text, member) {
	let a;
	try {
		a = JSON.parse(text);
	} catch {
		return null;
	}
	if (!isObject(a) || a.v !== 1) return null;
	if (SAME_UNREAD.includes(a.unread)) return { unread: a.unread };
	return Array.isArray(a.found) && a.found.length <= SAME_TASKS_SHOWN ? { found: a.found.map((f) => foundOf(f, member)).filter((f) => f !== null) } : null;
}

/** KEYS: the asks. ARGV: how long they stand, the most of them, then each ask's id and text. The number that were put there: none where they do not all fit. */
const PUT_SCRIPT = `-- same-task-put
if redis.call('HLEN', KEYS[1]) + (#ARGV - 2) / 2 > tonumber(ARGV[2]) then return 0 end
for i = 3, #ARGV, 2 do redis.call('HSET', KEYS[1], ARGV[i], ARGV[i + 1]) end
redis.call('PEXPIRE', KEYS[1], ARGV[1])
return (#ARGV - 2) / 2`;
/**
 * Take one ask, so one worker has it: 1 where it was still there. 2 for a forge that was asked enough this minute, 3 for one whose budget is nearly used
 * (`sameLeftKey`). KEYS: the asks, the count, the budget. ARGV: the id, as read, the most a minute, how long the count stands, the least left.
 */
const TAKE_SCRIPT = `-- same-task-take
if redis.call('HGET', KEYS[1], ARGV[1]) ~= ARGV[2] then return 0 end
redis.call('HDEL', KEYS[1], ARGV[1])
local left = tonumber(redis.call('GET', KEYS[3]) or '')
if left and left < tonumber(ARGV[5]) then return 3 end
local n = redis.call('INCR', KEYS[2])
if n == 1 then redis.call('PEXPIRE', KEYS[2], ARGV[4]) end
if n > tonumber(ARGV[3]) then return 2 end
return 1`;

/** Both sides over one Valkey client. Each throws only where Valkey did not answer. Ages by Valkey's own clock, since two machines judge them. */
export function makeSameAsks({ redis, now = valkeyClock(redis), newId = () => randomBytes(8).toString("hex"), key = SAME_ASKS_KEY, sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms)) }) {
	return {
		/** The asks that stand: `[{ raw, ask }]`, without the ones past their time. */
		async standing() {
			const hash = (await redis.hgetall(key)) ?? {};
			const texts = Object.values(hash);
			if (texts.length === 0) return [];
			const at = await now();
			return texts.map((raw) => ({ raw, ask: sameAskOf(raw) })).filter(({ ask }) => ask !== null && at - ask.at <= SAME_ASK_MS);
		},
		/** Take one for this worker: `"mine"`, `"rate"` where its forge was asked enough this minute, `"low"` where its hour is nearly used, or null where another has it. */
		async take({ raw, ask }) {
			const { kind } = memberRepo(ask.member);
			const got = Number(await redis.eval(TAKE_SCRIPT, 3, key, sameCountKey(kind, Math.floor((await now()) / 60_000), key), sameLeftKey(kind, key), ask.id, raw, String(SAME_ASKS_A_MINUTE), String(2 * SAME_KEEP_MS), String(SAME_BUDGET_FLOOR)));
			return [null, "mine", "rate", "low"][got] ?? null;
		},
		/** What a forge says is left of its budget, until it is whole again. */
		async left(kind, remaining, resetAt) {
			const ttl = Math.ceil((resetAt ?? 0) - (await now()));
			await redis.set(sameLeftKey(kind, key), String(remaining), "PX", ttl > 0 && ttl <= HOUR_MS ? ttl : SAME_KEEP_MS);
		},
		answer: (ask, answer) => redis.set(sameAnswerKey(ask.id, key), JSON.stringify({ v: 1, ...answer }), "PX", SAME_KEEP_MS),
		/**
		 * The console's: what the forges of `members` have, asked at once and waited for together, until every one answered, `SAME_ASK_MS` passed or `signal`
		 * ended it, since the person typed on. `{ found, unread }`, `unread` the repositories that said nothing of theirs, each with why.
		 */
		async ask({ project, members, said, common = new Set(), not = [], signal = null }) {
			if (members.length === 0) return { found: [], unread: [] };
			const at = await now();
			const lists = saidLists(said, common);
			const away = (member) => not.filter((ref) => ref.toLowerCase().startsWith(`${member.toLowerCase()}#`)).map((ref) => ref.split("#").at(-1)).slice(-SAME_NOT_MAX);
			const asks = members.map((member) => ({ v: 1, id: newId(), at, project, member, not: away(member), said: lists }));
			const texts = asks.map((ask) => JSON.stringify(ask));
			const none = (why) => ({ found: [], unread: members.map((member) => ({ member, why })) });
			// One this release would not read back is not asked: a word of a shape no worker takes.
			if (texts.some((text) => sameAskOf(text) === null)) return none("no-answer");
			if (Number(await redis.eval(PUT_SCRIPT, 1, key, String(SAME_KEEP_MS), String(SAME_ASKS_MAX), ...asks.flatMap((ask, i) => [ask.id, texts[i]]))) === 0) return none("rate");
			const answers = new Map();
			const until = Date.now() + SAME_ASK_MS;
			while (answers.size < asks.length && Date.now() < until && signal?.aborted !== true) {
				await sleep(100);
				const left = asks.filter((ask) => !answers.has(ask.id));
				const got = await redis.mget(...left.map((ask) => sameAnswerKey(ask.id, key)));
				left.forEach((ask, i) => { if (typeof got?.[i] === "string") answers.set(ask.id, sameAnswerOf(got[i], ask.member) ?? { unread: "no-answer" }); });
			}
			// Taken back, so no forge is asked for a page that went on, and nothing of what was found stays.
			await Promise.all([redis.hdel(key, ...asks.map((ask) => ask.id)), answers.size > 0 ? redis.del(...[...answers.keys()].map((id) => sameAnswerKey(id, key))) : null]).catch(() => {});
			return { found: asks.flatMap((ask) => answers.get(ask.id)?.found ?? []), unread: asks.flatMap((ask) => { const why = answers.has(ask.id) ? answers.get(ask.id).unread : "no-host"; return why === undefined ? [] : [{ member: ask.member, why }]; }) };
		},
	};
}
