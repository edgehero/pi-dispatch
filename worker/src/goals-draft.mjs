/**
 * pi's look at the goals (issue #1674, `REQ-GOALS`, `INT-GOALS-DRAFTS`): what one reads, how it is kept, what of its answer stands, and what a person said it may do. The console and the
 * worker read this one module; the job is goals-draft-runtime.mjs, the clock that asks for one by itself goals-draft-clock.mjs, a change of the goals goal-changes.mjs.
 *
 * WHAT IT READS IS WHAT THERE IS TO SORT: the goals that go on, by the pages' own order, and the open tasks whose title pi-dispatch has, the ones without a goal first and of those the ones no look
 * saw yet. A title is a stranger's, so it is data to the model and is never repeated here: a change names a task by its reference.
 *
 * WHAT COMES BACK NAMES ONLY WHAT WAS SENT (`changesFrom`): a key that was not given, a change that can not be, one that is so already and one a person did not want before are left out, over the goals
 * as they are when it comes back. What is left is done or asked by the switches as they are then.
 *
 * A PROPOSAL IS ABOUT THE GOALS AS THEY WERE (`about`): once one of the goals or the tasks it names is another, all of it is out of date and nothing of it is saved.
 *
 *   goals:drafts         the looks (draft-store.mjs), a week each
 *   goals:pi             a hash of a switch (`GOAL_SWITCHES`) to `1` or `0`: what a person changed. One that is not there is as it ships
 *   goals:pi:no          a hash of a change (`goalChangeKey`) to when a person left it out or took it back: not proposed again for `GOALS_NO_MS`
 *   goals:pi:last        what the newest look saw: `{ at, goals, free }`, `goals` a digest of every goal that went on and `free` the tasks it knows to have none
 *   goals:pi:day:<day>   how many looks pi began by itself that day
 */
import { createHash } from "node:crypto";
import { TOKEN_NAME_RE } from "./console-tokens.mjs";
import { DRAFT_OPEN, makeDraftStore } from "./draft-store.mjs";
import { GOAL_CHANGES_MAX, GOAL_MADE_MAX, GOAL_REASON_MAX, GOAL_SWITCHES, aboutOf, changesOver, goalChangeKey, goalChangeOf, madeNames, newGoalId, whole, withoutEmpty, wordOfTask, wordsOfGoal } from "./goal-changes.mjs";
import { doneByGoal, standing } from "./goal-read.mjs";
import { goalOrder, tasksWithoutGoal } from "./goal-state.mjs";
import { goalRecordOf, isEnded, isGoalId } from "./goals.mjs";
import { LOCAL_ITEM_RE } from "./local-item.mjs";
import { modelIdProblem, providerIdProblem } from "./model-ref.mjs";
import { TASK_DRAFT_CAP_MAX_MICROS } from "./task-draft-cap.mjs";
import { isTaskDraftId } from "./task-draft-ref.mjs";
import { outOfSight, redactAsRead, withoutHidden } from "./unseen.mjs";
import { WORK_ITEM_RE } from "./work-record.mjs";

export { isTaskDraftId as isGoalsDraftId, goalsDraftJobId } from "./task-draft-ref.mjs";

export const GOALS_DRAFTS_KEY = "goals:drafts";
export const goalsPiKeys = Object.freeze({ switches: "goals:pi", no: "goals:pi:no", last: "goals:pi:last", tick: "goals:pi:tick", day: (day) => `goals:pi:day:${day}` });
/** What a look reads and writes at most, as its runner has it (image/runner/src/goals-draft.mjs `GOALS_LIMITS`). */
export const GOALS_LIMITS = Object.freeze({ goals: 60, tasks: 200, changes: GOAL_CHANGES_MAX, made: GOAL_MADE_MAX, nameChars: 120, whyChars: 600, titleChars: 300, reasonChars: GOAL_REASON_MAX, wordsChars: 600, lines: 100 });
export const GOALS_DRAFT_MINUTES = 5;
/** How long an ask waits for a worker, how long one that began is waited for, and how long it is kept after it was asked for. */
export const GOALS_DRAFT_WAIT_MS = 10 * 60_000;
export const GOALS_DRAFT_RUN_MS = 15 * 60_000;
export const GOALS_DRAFT_KEEP_MS = 7 * 86_400_000;
/** The most asked for in one UTC day by people and by pi together, the most pi begins by itself, the most at once and the most kept. */
export const GOALS_DRAFTS_DAY = 24;
export const GOALS_LOOKS_DAY = 4;
export const GOALS_DRAFTS_IN_HAND = 1;
export const GOALS_DRAFTS_MAX = 40;
/** What a person did not want is not proposed again for as long as this. */
export const GOALS_NO_MS = 30 * 86_400_000;
/** What pi did alone stands on the page for as long as this. */
export const GOALS_DID_MS = 86_400_000;
const NO_MAX = 1000;

export const GOALS_DRAFT_STATES = Object.freeze(["pending", "running", "drafted", "failed", "stopped", "expired", "lost"]);
/**
 * Why there is none, a closed word each, which the console says in its own words: `changed` looks were turned off since it was asked for, `nothing` there was no goal and no task to look at, `no-draft` it
 * ended without an answer that reads; the others as task-draft.mjs's `TASK_DRAFT_WHY` words them.
 */
export const GOALS_DRAFT_WHY = Object.freeze(["cap", "bound", "budget", "model", "image", "changed", "nothing", "no-draft", "stopped"]);

const DIGEST_RE = /^[a-f0-9]{64}$/;
const REASON_RE = /^[a-z][a-z0-9-]{0,63}$/;
const lower = (v) => String(v).toLowerCase();
const isObject = (v) => v !== null && typeof v === "object" && !Array.isArray(v);
const only = (v, keys) => isObject(v) && Object.keys(v).sort().join() === keys;
const timeOf = (v) => typeof v === "string" && Number.isFinite(Date.parse(v));
const count = (v) => Number.isSafeInteger(v) && v >= 0;
const iso = (ms) => new Date(ms).toISOString();
const digest = (value) => createHash("sha256").update(JSON.stringify(value)).digest("hex");
const dayText = (day) => new Date(day * 86_400_000).toISOString().slice(0, 10);

// ---- what a look is about -------------------------------------------------------------------------------------------------------

/** The goals that go on, the ones that come first first. One that is completed is over for pi. */
const goingOn = (read, now) => goalOrder(read.goals, now.goals).filter((id) => !isEnded(read.goals.get(id)) && now.goals.get(id).steps === null);
/** The open tasks without a goal that a look is about: not those on a folder, whose words no look reads. */
const looseTasks = (now) => tasksWithoutGoal(now).filter((t) => !LOCAL_ITEM_RE.test(t.ref));
/** `{ goals, free }` of a read: a digest of what every goal says that goes on, and the open tasks without one, in small letters. */
export function goalsAsk(read) {
	const now = standing(read);
	const ids = goingOn(read, now);
	return { count: ids.length, goals: digest([...ids].sort().map((id) => [id, wordsOfGoal(read.goals.get(id))])), free: looseTasks(now).map((t) => lower(t.ref)).sort() };
}
/** What makes two asks the same one: the same goals, the same tasks without one, and the same words about the same proposal. */
export const goalsDraftDigest = ({ on, words = null, before = null }) => digest([on, words, before]);
export const askOn = (ask) => digest([ask.goals, ask.free]);

/** One line as the model may read it: no secret of this host, nothing nobody sees, no line of its own. Null for none. */
function lineOf(text, max, redact) {
	const seen = withoutHidden(redactAsRead(String(text ?? ""), redact).replace(/[\s\p{Cc}\p{Zl}\p{Zp}]+/gu, " ")).trim().slice(0, max).toWellFormed().trim();
	return seen === "" ? null : seen;
}
const FORMS = Object.freeze({
	task: (c, at) => `TASK | ${at.task(c.ref)} | ${c.goal === null ? "none" : at.goal(c.goal)}`, help: (c, at) => `LINK | ${at.goal(c.goal)} | ${at.goal(c.on)}`, new: (c, at) => `NEW | ${at.goal(c.goal)} | ${c.name}`,
	join: (c, at) => `JOIN | ${at.goal(c.goal)} | ${at.goal(c.on)}`, name: (c, at) => `NAME | ${at.goal(c.goal)} | ${c.name}`, day: (c, at) => `DAY | ${at.goal(c.goal)} | ${c.day}`,
});
/** The tasks of `titles` a look can read: one whose title shows nothing is in no look, so it is no reason for one either. */
export const readableTasks = (titles) => new Set([...titles].filter(([, title]) => lineOf(title, GOALS_LIMITS.titleChars, (text) => text) !== null).map(([ref]) => ref));
/** Changes as the lines the model writes them in, without the ones that name what it is not given. */
function linesOf(changes, keys, redact) {
	const made = new Map(changes.filter((c) => c.k === "new").map((c, i) => [c.goal, `n${i + 1}`]));
	const at = { goal: (id) => made.get(id) ?? keys.goalKey.get(id) ?? null, task: (ref) => keys.taskKey.get(lower(ref)) ?? null };
	return changes.flatMap((c) => { const line = FORMS[c.k](c, at); return / \| null(?: \||$)/.test(line) ? [] : [lineOf(`${line} | ${c.why ?? ""}`, 1000, redact)]; }).filter((l) => l !== null).slice(0, GOALS_LIMITS.lines);
}

/**
 * What the job reads, whole, the one place that says it: `{ input, keys, free }`, `input` null where there is nothing to look at. `titles` a Map of a task in small letters to its title, `seen` the tasks without a goal
 * a look saw before, `words` what a person asks, `before` the changes those words are about, `redact` this worker's redactor. `keys` say what each key stands for.
 */
export function goalsInput(read, { titles, seen = [], words = null, before = [], redact }) {
	const now = standing(read);
	const did = doneByGoal(read.done);
	const ids = goingOn(read, now).slice(0, GOALS_LIMITS.goals);
	const goalKey = new Map(ids.map((id, i) => [id, `g${i + 1}`]));
	const titled = (ref) => lineOf(titles.get(lower(ref)), GOALS_LIMITS.titleChars, redact);
	const old = new Set(seen);
	const free = looseTasks(now).map((t) => ({ ...t, goal: null })).sort((a, b) => Number(old.has(lower(a.ref))) - Number(old.has(lower(b.ref))));
	const given = ids.flatMap((id) => now.goals.get(id).own.map((t) => ({ ref: t.ref, project: t.project, goal: id })));
	const tasks = [...free, ...given].map((t) => ({ ...t, title: titled(t.ref) })).filter((t) => t.title !== null).slice(0, GOALS_LIMITS.tasks);
	const taskKey = new Map(tasks.map((t, i) => [lower(t.ref), `t${i + 1}`]));
	const keys = { goalKey, taskKey, goals: new Map([...goalKey].map(([id, key]) => [key, id])), tasks: new Map(tasks.map((t, i) => [`t${i + 1}`, t.ref])) };
	if (ids.length + tasks.length === 0) return { input: null, keys, free: [] };
	const input = {
		version: 1, today: dayText(read.today),
		goals: ids.map((id) => {
			const [goal, row] = [read.goals.get(id), now.goals.get(id)];
			return { key: goalKey.get(id), name: lineOf(goal.name, GOALS_LIMITS.nameChars, redact) ?? "(a goal)", why: goal.why === undefined ? null : lineOf(goal.why, GOALS_LIMITS.whyChars, redact), day: goal.day ?? null, helps: goal.helps.filter((on) => goalKey.has(on)).map((on) => goalKey.get(on)), open: row.own.length, done: (did.get(id) ?? []).length };
		}),
		tasks: tasks.map((t, i) => ({ key: `t${i + 1}`, project: lineOf(t.project, 100, redact) ?? "a project", goal: t.goal === null ? null : goalKey.get(t.goal), title: t.title })),
		words: words === null ? null : redactAsRead(words, redact), before: linesOf(before, { goalKey, taskKey }, redact),
	};
	return { input, keys, free: tasks.filter((t) => t.goal === null).map((t) => lower(t.ref)) };
}

/**
 * What a runner handed back, `{ version: 1, shown, changes: [{ k, of, to, why }] }`, as changes of the goals as they are now (`read`), or null for one that does not read. `keys` what each key stood for, `no` the
 * wishes a person left out before, `more` changes of an older look that nobody answered, taken after pi's own. `{ changes, shown }`.
 */
export function changesFrom(value, { read, keys, no = new Set(), more = [], who, redact, newId = newGoalId }) {
	if (!only(value, "changes,shown,version") || value.version !== 1 || !count(value.shown) || !Array.isArray(value.changes) || value.changes.length > GOAL_CHANGES_MAX) return null;
	if (!value.changes.every((c) => only(c, "k,of,to,why") && [c.k, c.of].every((v) => typeof v === "string") && [c.to, c.why].every((v) => v === null || typeof v === "string"))) return null;
	const made = new Map();
	for (const c of value.changes) if (c.k === "new" && !made.has(c.of) && made.size < GOAL_MADE_MAX) made.set(c.of, newId());
	const goal = (key) => made.get(key) ?? keys.goals.get(key) ?? null;
	const text = (v, max) => { const seen = v === null ? null : lineOf(v, max, redact); return seen === null || outOfSight(seen) !== null ? null : seen; };
	const known = new Set();
	const own = value.changes.flatMap((c) => {
		const why = text(c.why, GOAL_REASON_MAX);
		if (c.k === "new" && known.has(c.of)) return [];
		if (c.k === "new") known.add(c.of);
		const raw = {
			task: () => ({ k: "task", ref: keys.tasks.get(c.of), goal: c.to === null ? null : goal(c.to) ?? undefined, why }), help: () => ({ k: "help", goal: goal(c.of), on: goal(c.to), why }),
			new: () => ({ k: "new", goal: made.get(c.of), name: text(c.to, GOALS_LIMITS.nameChars), why }), join: () => ({ k: "join", goal: keys.goals.get(c.of), on: keys.goals.get(c.to), why }),
			name: () => ({ k: "name", goal: keys.goals.get(c.of), name: text(c.to, GOALS_LIMITS.nameChars), why }), day: () => ({ k: "day", goal: keys.goals.get(c.of), day: c.to, why }),
		}[c.k]?.() ?? null;
		const change = goalChangeOf(raw);
		return change === null ? [] : [change];
	});
	return { changes: standingChanges([...own, ...more], { read, no, who }), shown: value.shown };
}
/** The ones of `changes` that can be made of the goals as they are, that nobody left out before, and nothing that hangs on one that is not among them. */
export function standingChanges(changes, { read, no = new Set(), who }) {
	const names = madeNames(changes);
	let list = changes.filter((c) => !no.has(goalChangeKey(c, names)));
	for (let size = -1; size !== list.length;) {
		size = list.length;
		list = withoutEmpty(whole(changesOver(read, list, who).taken, changes));
	}
	return list.slice(0, GOAL_CHANGES_MAX);
}
/** What of the goals a list of changes was made on, `{ goals: [[id, digest]], tasks: [[ref, goal]] }`: what each goal it names says, and which goal each task was for: `none` where nobody said, `said` where a person said that it needs none. */
export function aboutNow(changes, read) {
	const { goals, tasks } = aboutOf(changes);
	const at = new Map([...standing(read).tasks].map(([ref, t]) => [lower(ref), t.goal ?? (t.by === "set" && t.idle !== true ? "said" : "none")]));
	return { goals: goals.map((id) => [id, digest(wordsOfGoal(read.goals.get(id)))]), tasks: tasks.map((ref) => [lower(ref), at.get(lower(ref)) ?? "gone"]) };
}
/** What of a proposal is still about the goals as they are: the changes that name no goal and no task that is another by now, and nothing that hangs on one that does. */
export function stillStanding(draft, read) {
	const now = aboutNow(draft.proposed, read);
	const other = new Set(["goals", "tasks"].flatMap((kind) => { const was = new Map(draft.about[kind]); return now[kind].filter(([key, at]) => was.get(key) !== at).map(([key]) => key); }));
	return whole(draft.proposed.filter((c) => ![c.goal, c.on, c.k === "task" ? lower(c.ref) : null].some((key) => other.has(key))), draft.proposed);
}
/** Whether a proposal is still about the goals as they are. */
export const stillAbout = (draft, read) => JSON.stringify(aboutNow(draft.proposed, read)) === JSON.stringify(draft.about);

// ---- how one is kept ------------------------------------------------------------------------------------------------------------

const changesIn = (list) => { const out = Array.isArray(list) && list.length <= GOAL_CHANGES_MAX ? list.map(goalChangeOf) : [null]; return out.includes(null) ? null : out; };
const pairs = (list, good) => Array.isArray(list) && list.length <= 1000 && list.every((p) => Array.isArray(p) && good(p));
const isWord = (v) => v === null || v === "none" || isGoalId(v);
const isRef = (v) => typeof v === "string" && WORK_ITEM_RE.test(v);
/** What an Undo needs (goal-changes.mjs `backOf`), or null. */
function storedBack(v) {
	if (!isObject(v) || !pairs(v.goals, (p) => p.length === 3 && isGoalId(p[0])) || !pairs(v.set, (p) => p.length === 3 && isRef(p[0]) && isWord(p[1]) && isWord(p[2]))) return null;
	const goals = v.goals.map(([id, before, after]) => [id, before === null ? null : goalRecordOf(before), goalRecordOf(after)]);
	return goals.some(([id, before, after], i) => after?.id !== id || (before === null) !== (v.goals[i][1] === null) || (before !== null && before.id !== id)) ? null : { goals, set: v.set.map((p) => [...p]) };
}
/** Whether an Undo can be kept: one of more than a thousand tasks can not, so what needs it is not done as one. */
export const undoKept = (back) => storedBack(back) !== null;
/** What pi does alone, kept on a look that runs before the goals are written, `{ did, back }`, or null: a worker that stops in between leaves an Undo. */
const storedDoing = (v) => { const [did, back] = isObject(v) ? [changesIn(v.did), storedBack(v.back)] : [null, null]; return did === null || did.length === 0 || back === null ? null : { did, back }; };
/** Whether a look did not come to its end: it is asked again another day, and its empty proposal takes no other's place. */
export const wentWrong = (d) => d.state !== "drafted" || d.why !== undefined;
/** How a look ends whose worker had begun to change the goals and never said how it went: what it did, with its Undo, and no proposal. */
export const cutOff = ({ did, back }) => ({ state: "drafted", why: "stopped", proposed: [], did, back, about: { goals: [], tasks: [] } });
const storedAbout = (v) => (isObject(v) && pairs(v.goals, ([id, d]) => isGoalId(id) && DIGEST_RE.test(d)) && pairs(v.tasks, ([ref, at]) => isRef(ref) && (at === "gone" || at === "said" || at === "none" || isGoalId(at))) ? { goals: v.goals, tasks: v.tasks } : null);
/** What a person said of a proposal: `{ at, by, no: true }`, or `{ at, by, kept, back }`, `kept` which of its changes, `undone` once it was taken back. */
function storedAnswer(v, size) {
	if (!isObject(v) || !timeOf(v.at) || typeof v.by !== "string" || !TOKEN_NAME_RE.test(v.by)) return null;
	const said = { at: v.at, by: v.by };
	if (v.no === true) return { ...said, no: true };
	const back = storedBack(v.back);
	if (back === null || !Array.isArray(v.kept) || !v.kept.every((n) => count(n) && n < size)) return null;
	return { ...said, kept: [...v.kept], back, ...(timeOf(v.undone) && { undone: v.undone }) };
}
/** What is wrong with a person's words to pi, as the end of a sentence, or null. */
export function goalsWordsProblem(words) {
	if (typeof words !== "string" || words.trim() === "" || words.trim().length > GOALS_LIMITS.wordsChars) return `must be 1 to ${GOALS_LIMITS.wordsChars} characters`;
	if (/\p{Cc}/u.test(words.replaceAll("\n", ""))) return "hold a control character";
	const unseen = outOfSight(words);
	return unseen === null ? null : `hold ${unseen}`;
}

/** The proposal in a stored record, `{ proposed, about, answer? }`, or null: of a look of pi, and of goals a person's session proposed (issue #1912, the console's goals-asked.mjs). */
export function storedProposal(a) {
	const [proposed, about] = [changesIn(a.proposed), storedAbout(a.about)];
	if (proposed === null || about === null) return null;
	const answer = a.answer === undefined ? null : storedAnswer(a.answer, proposed.length);
	return a.answer !== undefined && answer === null ? null : { proposed, about, ...(answer !== null && { answer }) };
}

/** A stored look REBUILT from its closed fields, or null for one this release does not read, which nothing acts on. */
export function storedGoalsDraft(text) {
	let a;
	try { a = JSON.parse(text); } catch { return null; }
	if (!isObject(a) || a.v !== 1 || !isTaskDraftId(a.id) || !GOALS_DRAFT_STATES.includes(a.state) || !timeOf(a.at)) return null;
	if (typeof a.auto !== "boolean" || !TOKEN_NAME_RE.test(a.by ?? "") || !DIGEST_RE.test(a.same ?? "") || !DIGEST_RE.test(a.on ?? "")) return null;
	if ((a.words !== undefined && goalsWordsProblem(a.words) !== null) || (a.before !== undefined && !isTaskDraftId(a.before))) return null;
	if (modelIdProblem(a.model) || providerIdProblem(a.provider)) return null;
	if (!count(a.capMicros) || a.capMicros === 0 || a.capMicros > TASK_DRAFT_CAP_MAX_MICROS || (a.state === "running" && !timeOf(a.startedAt))) return null;
	let draft = {};
	if (a.state === "running" && a.doing !== undefined) {
		const doing = storedDoing(a.doing);
		if (doing === null) return null;
		draft = { doing };
	}
	if (a.state === "drafted") {
		const [said, did] = [storedProposal(a), changesIn(a.did)];
		const back = a.back === undefined ? null : storedBack(a.back);
		if (said === null || did === null || (did.length > 0) !== (back !== null)) return null;
		const { proposed, about, answer } = said;
		draft = { proposed, did, about, ...(back !== null && { back }), ...(answer !== undefined && { answer }), ...(timeOf(a.undone) && { undone: a.undone }) };
	}
	return {
		v: 1, id: a.id, at: a.at, by: a.by, auto: a.auto, state: a.state, same: a.same, on: a.on, ...(a.words !== undefined && { words: a.words }), ...(a.before !== undefined && { before: a.before }), provider: a.provider, model: a.model, capMicros: a.capMicros, ...draft,
		...(typeof a.host === "string" && a.host.length <= 64 && { host: a.host }),
		...Object.fromEntries(["startedAt", "endedAt"].filter((k) => timeOf(a[k])).map((k) => [k, a[k]])),
		...(GOALS_DRAFT_WHY.includes(a.why) && { why: a.why }),
		...(typeof a.reason === "string" && REASON_RE.test(a.reason) && { reason: a.reason }),
		...(count(a.costMicros) && { costMicros: a.costMicros }),
	};
}

/** Where one stands at `at`, whatever its stored state says; null for one past its keep. */
export function goalsDraftStands(d, at) {
	if (at - Date.parse(d.at) > GOALS_DRAFT_KEEP_MS) return null;
	if (d.state === "pending" && at - Date.parse(d.at) > GOALS_DRAFT_WAIT_MS) return { ...d, state: "expired", endedAt: iso(at) };
	if (d.state === "running" && at - Date.parse(d.startedAt) > GOALS_DRAFT_RUN_MS) { const { doing, ...rest } = d; return { ...rest, ...(doing === undefined ? { state: "lost" } : cutOff(doing)), endedAt: iso(at) }; }
	return d;
}

/** Of `drafts`, the newest first: the one that has a proposal nobody answered, or null. A later look that ended with an answer takes an older one's place. */
export const openProposal = (drafts) => { const newest = drafts.find((d) => !wentWrong(d)); return newest !== undefined && newest.answer === undefined && newest.proposed.length > 0 ? newest : null; };

/** The looks over one Valkey client (draft-store.mjs, whose steps these are). */
export function makeGoalsDrafts({ redis, now, newId, key = GOALS_DRAFTS_KEY }) {
	const store = makeDraftStore({
		redis, ...(now && { now }), ...(newId && { newId }), key, isId: isTaskDraftId, recordOf: storedGoalsDraft, digestOf: goalsDraftDigest, standsAt: goalsDraftStands,
		limits: { keepMs: GOALS_DRAFT_KEEP_MS, max: GOALS_DRAFTS_MAX, sameMs: GOALS_DRAFT_KEEP_MS, day: GOALS_DRAFTS_DAY, inHand: GOALS_DRAFTS_IN_HAND },
	});
	return {
		...store,
		/** `doing` (`{ did, back }`) on a look that runs, or null to take it off: false for one that is over by now, which changes nothing. */
		doing: async (id, doing) => (await store.running(id, ({ doing: was, ...d }) => ({ ...d, ...(doing !== null && { doing }) }))) !== null,
		end: (id, next) => store.end(id, { ...next, doing: undefined }),
	};
}

// ---- what a person said pi may do, and what pi saw -------------------------------------------------------------------------------

const ON = Object.freeze({ 1: true, 0: false });
/** `makeGoalsPi({ redis, audit })`: the switches, what a person did not want, and what the last look saw. `audit` `makeRoadmapAudit`'s, for one that turns a switch. */
export function makeGoalsPi({ redis, audit = null, now = Date.now }) {
	return {
		/** Every switch as it stands. A value nobody here can read is off: pi does nothing alone on a word it does not know. */
		async switches() {
			const held = (await redis.hgetall(goalsPiKeys.switches)) ?? {};
			return Object.fromEntries(Object.entries(GOAL_SWITCHES).map(([name, ships]) => [name, held[name] === undefined ? ships : ON[held[name]] ?? false]));
		},
		/** Turn one, its audit row first. */
		async turn(name, on, { by, role = "person" }) {
			if (!Object.hasOwn(GOAL_SWITCHES, name) || typeof on !== "boolean") throw new Error("no such switch");
			if (audit === null) throw new Error("a switch needs the audit file");
			audit.append({ at: iso(now()), outcome: "goals-pi", switch: name, on, writer: { kind: role, by } });
			await redis.hset(goalsPiKeys.switches, name, on ? "1" : "0");
		},
		/** The wishes a person left out or took back in the last `GOALS_NO_MS`. */
		async no() { return new Set(Object.entries((await redis.hgetall(goalsPiKeys.no)) ?? {}).filter(([, at]) => now() - Number(at) < GOALS_NO_MS).map(([key]) => key)); },
		async refuse(keys) {
			if (keys.length === 0) return;
			const held = Object.entries((await redis.hgetall(goalsPiKeys.no)) ?? {}).sort((a, b) => Number(b[1]) - Number(a[1]));
			const old = held.filter(([, at], i) => i >= NO_MAX - keys.length || !(now() - Number(at) < GOALS_NO_MS)).map(([key]) => key);
			if (old.length > 0) await redis.hdel(goalsPiKeys.no, ...old);
			await redis.hset(goalsPiKeys.no, ...keys.flatMap((key) => [key, String(now())]));
		},
		/** What the newest look saw, or null. */
		async last() {
			let v;
			try { v = JSON.parse(await redis.get(goalsPiKeys.last)); } catch { return null; }
			return isObject(v) && count(v.at) && DIGEST_RE.test(v.goals ?? "") && Array.isArray(v.free) && v.free.every(isRef) ? { at: v.at, goals: v.goals, free: v.free } : null;
		},
		async saw({ goals, free }) { await redis.set(goalsPiKeys.last, JSON.stringify({ at: now(), goals, free })); },
		/** One of the day's looks by pi itself, taken before it is asked for: false once `GOALS_LOOKS_DAY` were. */
		async takeLook() {
			const key = goalsPiKeys.day(iso(now()).slice(0, 10));
			const n = Number(await redis.incr(key));
			await redis.pexpire(key, 2 * 86_400_000);
			return n <= GOALS_LOOKS_DAY;
		},
		async claim(token, ms) { return (await redis.set(goalsPiKeys.tick, token, "PX", ms, "NX")) === "OK"; },
	};
}
export { DRAFT_OPEN, GOAL_SWITCHES, wordOfTask };
