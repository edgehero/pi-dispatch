/**
 * What the Tasks board draws (issue #1357, the WorkTasksCalm card), worked out once for the page's load and its panels: which
 * cards stand in each lane under the page's filters, in which order, and how many of them are drawn. The load reads a
 * title, a limit, a running job's progress and a request's words for exactly the cards this names, so a page of many tasks
 * asks Valkey for what it shows and no more.
 *
 * The lanes and what stands in each are the snapshot's (`work-view.mjs` `readWorkLanes`, through the worker's `laneOf`,
 * the only rule that puts an item in a lane): nothing here moves a card, a filter only leaves some out.
 *
 * It takes a project, so a project's Overview draws its own board from the same parts (#1309, `shortBoardOf`).
 */
import { goalsWeigh, holdIdOf, taskHoldId } from "./needs-you.mjs";
import { FOLLOW_UP_STOPS, TASK_ENDED, TASK_END_STOPS } from "@edgehero/pi-dispatch/follow-up";
import { WORK_LANES, refusedBySetup } from "@edgehero/pi-dispatch/work-lanes";
import { todoPriority } from "@edgehero/pi-dispatch/question-todo";
import { councilHas } from "../council-view.mjs";
import { waitingSinceOf, workIsPeoples, workItemOfRun } from "../work-view.mjs";

/** How many cards a lane draws, and how many once the reader asks for all of it (`?all=<lane>`). */
export const TASK_LANE_SHOWN = 10;
export const TASK_LANE_ALL = 40;
/** The page's two views of one list. The third, Timeline, is Projects' own page. */
export const TASK_VIEWS = Object.freeze(["board", "list"]);
/** Whose work: every task, pi's, or the ones whose pull request a person opened. */
export const TASK_WHO = Object.freeze(["pi", "people"]);

/** A request's priority rank, as Needs you orders items (`needs-you.mjs` `needsYouOrder`): Blocking, High, the rest. */
const PRIO_RANK = Object.freeze({ blocking: 0, high: 1 });

/**
 * Which cards of Needs you only wait there for now (issue #1240): the task stays in its lane, since a person may decide it at any
 * time, and its project's council has every request open on it, so nobody has to move it yet. The rule is the one count's
 * (`needsOf`, through `councilHas`), so the lane, the strip on Home and that number never say two things. A card kept from before
 * the question was asked is read by its item, as `raisedCardsOf` reads it.
 */
export function waitsForCouncil(snapshot, now) {
  const open = snapshot?.parkedUnreachable || !Array.isArray(snapshot?.parked) ? [] : snapshot.parked.filter((p) => p && p.answered !== true && typeof p.answering !== "string");
  if (!open.some((p) => councilHas(p.council, now))) return () => false;
  return (card) => {
    const items = cardItems(card).map((item) => String(item).toLowerCase());
    const its = open.filter((p) => (card?.asks ?? []).includes(p.jobId) || items.includes(workItemOfRun(p)));
    return its.length > 0 && its.every((p) => councilHas(p.council, now));
  };
}
/** Whether a Needs you item is there for its own task's page alone: one its council has for now, or a To do held until a day (issue #1470). Neither counts as a person's, so no number takes it. */
export const asksNobodyNow = (it) => it?.withCouncil === true || it?.onHold === true;
/** What a task its council has is called where its lane is drawn, on the board and on a roadmap. */
export const COUNCIL_LANE_WORDS = "With the council";
/** A lane's number where some of its tasks are with a council, `and 3 with a council`, beside how many only a person can move; null where none are. */
export const withCouncilText = (own, held) => (held === 0 ? null : own === 0 ? `${held} with a council` : `and ${held} with a council`);

/**
 * The board of `snapshot` under `query` (`{ project, who, all, now }`, each absent one null), or null where the lanes were not
 * asked for or could not be read: `{ read, lanes: { [lane]: { total, cards, more } }, total, of, projects }`. `total` is how
 * many cards the filters leave, `of` how many there are without them, `cards` the ones drawn and `more` how many past them.
 * Needs you has `council` beside it: how many of its `total` a council has for now (`waitsForCouncil`, judged at `now`), which
 * stand last in it.
 *
 * Every lane is oldest first, as the lanes read gives it ("the longest waiting first"), but two: Needs you keeps the order
 * every Needs you list has (`needsYouOrder`), and Done, where nothing waits, has what ended last
 * first. Done is folded: it draws none until it is opened, or until a search (`q`, issue #1449) looks for what may be in it.
 *
 * Issue #1319: with `sets` (`setsOnBoard`), a change across repositories is one card in its own lane (`lanes[lane].sets`), drawn once however many of
 * its tasks the filters keep, and its tasks have none of their own. A lane's number stays the number of tasks that stand in it, as Home, the sidebar
 * and Needs you count them, so a lane whose tasks are on such a card in another lane names it (`apart`: `[{ lane, n }]`).
 */
/** The open goals a task is for or that wait for `hold`, by id (issue #1674): `goals` as a page's load read them (`goalsShown`). */
export function goalsOfTask(goals, item, hold = null) {
  if (!Array.isArray(goals?.goals)) return [];
  const held = hold === null ? [] : goals.held?.[hold]?.goals ?? [];
  const ref = typeof item === "string" ? item.toLowerCase() : null;
  return goals.goals.filter((g) => g.ended === undefined && (held.includes(g.id) || (ref !== null && g.tasks.some((t) => t.ref.toLowerCase() === ref)))).map((g) => g.id);
}
/** Whether a goal filter leaves what stands for the goals `ids`: one goal's, or what is for no goal (`none`). */
export const goalKeeps = (asked, ids) => asked === undefined || asked === null || (asked === "none" ? ids.length === 0 : ids.includes(asked));
/** How many tasks a lane of the calm board shows (issue #1706): those of the goal that ends first on top. */
export const CALM_LANE_SHOWN = 4;
/** The first day a goal of a task ends, as text that sorts; the tasks of no dated goal after all others. */
const firstDayOf = (goals, item) => { const ids = goalsOfTask(goals, item); return goals?.goals?.filter((g) => ids.includes(g.id) && typeof g.day === "string").map((g) => g.day).sort()[0] ?? "9999"; };

export function boardOf(snapshot, query = {}) {
  const block = snapshot?.work ?? null;
  if (block === null || typeof block !== "object" || block.cards === null || typeof block.cards !== "object") return null;
  const project = typeof query?.project === "string" ? query.project : null;
  const who = TASK_WHO.includes(query?.who) ? query.who : null;
  // Issue #1359: an automation's Tasks tab keeps the cards it can tie to that automation (`automationCards`), a predicate a
  // page's load builds and never a query a person types. Issue #1449: the board's own search builds one too (`taskMatcher`).
  const mine = typeof query?.keep === "function" ? query.keep : null;
  const goals = query?.goals ?? null;
  const keeps = (card) => (project === null || card.project === project) && (query?.goal === undefined || query.goal === null || goalKeeps(query.goal, goalsOfTask(goals, card.item))) && (who === null || (who === "people") === workIsPeoples(card)) && (mine === null || mine(card) === true);
  const prio = new Map((Array.isArray(snapshot.parked) ? snapshot.parked : []).filter((p) => typeof p?.jobId === "string").map((p) => [p.jobId, PRIO_RANK[todoPriority(p.question, p.request?.priority, query?.now)] ?? 2]));
  const rankOf = (card) => Math.min(2, ...(card.asks ?? []).map((id) => prio.get(id) ?? 2));
  const held = waitsForCouncil(snapshot, query?.now);
  // Issue #1674: what holds up the most goals stands first, as in every Needs you list.
  const weigh = goalsWeigh(snapshot.goalsHeld);
  const asked = new Map((Array.isArray(snapshot.parked) ? snapshot.parked : []).filter((p) => typeof p?.jobId === "string").map((p) => [p.jobId, holdIdOf(p)]));
  const holds = (card) => [taskHoldId(card.item), ...(card.asks ?? []).map((id) => asked.get(id))];
  const lanes = {};
  let total = 0;
  let of = 0;
  const sets = (Array.isArray(query?.sets) ? query.sets : []).filter((set) => set.cards.some(keeps));
  const setLane = new Map(sets.flatMap((set) => set.cards.filter((card) => !set.asks.includes(card.item)).map((card) => [card.item, set.lane])));
  for (const lane of WORK_LANES) {
    const all = Array.isArray(block.cards[lane]) ? block.cards[lane] : [];
    const kept = all.filter(keeps);
    if (lane === "you") kept.sort((a, b) => held(a) - held(b) || weigh(holds(a), holds(b)) || rankOf(a) - rankOf(b) || (a.since ?? Infinity) - (b.since ?? Infinity));
    if (lane === "done") kept.reverse();
    // Issue #1706: the calm board draws Needs you as a list of its own, and in each other lane the first of the goal that ends first.
    const calm = query?.calm === true;
    if (calm && lane !== "done" && lane !== "you" && goals !== null) { const day = new Map(kept.map((card) => [card, firstDayOf(goals, card.item)])); kept.sort((a, b) => (day.get(a) < day.get(b) ? -1 : day.get(a) > day.get(b) ? 1 : 0)); }
    const shown = calm && lane === "you" ? 0 : query?.all === lane ? TASK_LANE_ALL : calm && typeof query?.q !== "string" ? CALM_LANE_SHOWN : lane === "done" && typeof query?.q !== "string" ? 0 : TASK_LANE_SHOWN;
    // Issue #1358: `own`, how many have no forge, drawn or not, for what the lane says of itself.
    const own = kept.filter((card) => card.folder).length;
    const alone = kept.filter((card) => !setLane.has(card.item));
    const its = shown === 0 ? [] : sets.filter((set) => set.lane === lane);
    const apart = WORK_LANES.map((other) => ({ lane: other, n: other === lane ? 0 : kept.filter((card) => setLane.get(card.item) === other).length })).filter((a) => a.n > 0);
    // A lane that draws none says how many it has, whatever card they are on.
    lanes[lane] = { total: kept.length, cards: alone.slice(0, shown), more: shown === 0 ? kept.length - apart.reduce((n, a) => n + a.n, 0) : Math.max(0, alone.length - shown), ...(its.length > 0 && { sets: its }), ...(apart.length > 0 && { apart }), ...(own > 0 && { own }), ...(lane === "you" ? { council: kept.filter(held).length } : {}) };
    total += kept.length;
    of += all.length;
  }
  const projects = [...new Set(WORK_LANES.flatMap((lane) => (Array.isArray(block.cards[lane]) ? block.cards[lane] : []).map((card) => card.project)).filter((p) => typeof p === "string" && p !== ""))];
  return { read: block.read, lanes, total, of, projects };
}

/** How many tasks a project's Overview names in each lane of its board in short. */
export const SHORT_LANE_SHOWN = 2;
/**
 * One project's board in short at `now`, for its Overview (the WorkProject card): `{ read, lanes: { [lane]: { total, cards } },
 * flight }`, every lane with its count and its first tasks in the board's own order, Done's newest first; `flight` is how many
 * are in the five lanes, the number the sidebar says of a project. Null where the lanes were not read.
 */
export function shortBoardOf(snapshot, project, now = null) {
  const board = boardOf(snapshot, { project, all: "done", now });
  if (board === null) return null;
  const lanes = Object.fromEntries(WORK_LANES.map((lane) => [lane, { ...board.lanes[lane], cards: board.lanes[lane].cards.slice(0, SHORT_LANE_SHOWN) }]));
  return { read: board.read, lanes, flight: board.total - lanes.done.total };
}

/**
 * How many open tasks each project has, for the sidebar (issue #1449): `{ read, of }`, `of` a map of project id to the number in the
 * five lanes before Done, the same number as `shortBoardOf`'s `flight` (a test holds the two together) in one pass over the cards, since
 * the sidebar lists every project on every page. A project with none is not in the map. Null where the lanes were not read.
 */
export function openTasksOf(snapshot) {
  const cards = snapshot?.work?.cards ?? null;
  if (cards === null || typeof cards !== "object") return null;
  const of = new Map();
  for (const lane of WORK_LANES) {
    if (lane === "done") continue;
    for (const card of Array.isArray(cards[lane]) ? cards[lane] : []) if (typeof card.project === "string") of.set(card.project, (of.get(card.project) ?? 0) + 1);
  }
  return { read: snapshot.work.read, of };
}

/** Every card the board draws, lane by lane, each once: a part that asks a person stands beside its set's card as well. */
export const drawnCards = (board) => (board === null ? [] : [...new Set(WORK_LANES.flatMap((lane) => [...(board.lanes[lane].sets ?? []).flatMap((set) => set.cards), ...board.lanes[lane].cards]))]);

/** The card of `item` wherever it stands, filtered out or past its lane's cards alike, or null. */
export function cardOf(snapshot, item) {
  const cards = snapshot?.work?.cards;
  if (typeof item !== "string" || cards === null || typeof cards !== "object") return null;
  for (const lane of WORK_LANES) for (const card of Array.isArray(cards[lane]) ? cards[lane] : []) if (card.item === item) return card;
  return null;
}

/**
 * The cards a load reads for: the ones drawn, and the one open in the side panel. `query.keepToo` is a second rule beside `keep` (issue
 * #1449): a live load that several roles share is drawn by each role's own search, and a viewer's draws the first tasks of a number where
 * an operator's draws the first of a title. What is read is then what either draws. Read for the operator's alone, a viewer's task went
 * without its progress exactly where other tasks' titles held the words, which told the viewer that they did.
 */
export function cardsToRead(snapshot, query = {}) {
  // A task's own page (issue #1357) draws one task, and its load reads for that one alone.
  if (query?.only === true) return [cardOf(snapshot, query.open)].filter((card) => card !== null);
  const own = drawnCards(boardOf(snapshot, query));
  const others = typeof query?.keepToo === "function" ? drawnCards(boardOf(snapshot, { ...query, keep: query.keepToo })) : [];
  const drawn = [...own, ...others.filter((card) => !own.some((c) => c.item === card.item))];
  const open = cardOf(snapshot, query?.open);
  return open === null || drawn.some((card) => card.item === open.item) ? drawn : [...drawn, open];
}

/**
 * The open questions and approvals on `item`, the oldest first, those being answered now among them: the ones its card in
 * Needs you names, and any whose own item it is. So a task opened from a request draws that request although the lanes were
 * not read, or were kept from before it was asked.
 */
export function requestsOf(snapshot, item) {
  if (typeof item !== "string" || snapshot?.parkedUnreachable) return [];
  const card = cardOf(snapshot, item);
  const asks = card?.asks ?? [];
  // The job's own pull request is its issue's card, so what is asked on it is asked on the task.
  const at = card?.pr?.ours === true && Number.isSafeInteger(card.pr.number) ? `${item.replace(/[#!][0-9]+$/, "")}${/^(?:gitlab|azure):/.test(item) ? "!" : "#"}${card.pr.number}` : null;
  const its = (p) => { const own = workItemOfRun(p); return own !== null && (own === item || own === at); };
  // The oldest by how long each has waited (`waitingSinceOf`, issue #1461: a question since it opened), as Needs you says it.
  return (Array.isArray(snapshot?.parked) ? snapshot.parked : []).filter((p) => p && p.answered !== true && (asks.includes(p.jobId) || its(p))).sort((a, b) => (waitingSinceOf(a) ?? Infinity) - (waitingSinceOf(b) ?? Infinity));
}

/** A task's items, its own and its pull request's as its forge writes one: a question on either is the same task's. */
export function cardItems(card) {
  const m = /^([a-z]+):(.+)[#!][0-9]+$/.exec(String(card?.item));
  if (m === null || !Number.isSafeInteger(card.pr?.number)) return [card?.item];
  return [card.item, `${m[1]}:${m[2]}${m[1] === "gitlab" || m[1] === "azure" ? "!" : "#"}${card.pr.number}`];
}

/**
 * What puts a task that nobody asked about in Needs you, read in `laneOf`'s order: `folder-ended` (issue #1358: a task with no forge, whose
 * run is over and left nothing to apply), `setup` (its last run could not start for the
 * setup), `task-end` (issue #1568: its rounds ended, and a person says how it ends), `task-ended` (they said so, and its last round left
 * something), `merge-left` (its merge gate left it to a person), `follow-ups-stopped` (issue #1309: someone else pushed, and a person has
 * it), else `conflict` or `checks-failed`. A gate that left it for its failed checks says what the checks say: there
 * is nothing to merge yet. Where both are wrong, what its follow-ups were about is what is said.
 */
export function raisedKindOf(card) {
  if (card?.folder) return "folder-ended";
  if (refusedBySetup(card)) return "setup";
  const red = card?.checks?.state === "failed";
  // Before what its gate says: that is one of the things the person decides about, and the answer ends the task whole.
  if (card?.followUp?.word === "stopped" && TASK_END_STOPS.includes(card.followUp.why) && (card.followUp.end ?? null) === null) return "task-end";
  if (card?.followUp?.word === "stopped" && card.followUp.why === TASK_ENDED) return "task-ended";
  if (card?.gate?.mode === "merge" && card.gate.outcome === "left" && !(red && card.gate.reason === "checks-failed")) return "merge-left";
  if (card?.followUp?.word === "stopped" && FOLLOW_UP_STOPS.includes(card.followUp.why)) return "follow-ups-stopped";
  return card?.mergeable === "conflict" && (!red || card.followUp?.cause === "conflict") ? "conflict" : "checks-failed";
}

/** The questions of automations that are always on that ask on a card (issue #1461), by their record's id; none on a card of an earlier read. */
export const cardQuestions = (card) => (Array.isArray(card?.questions) ? card.questions : []);
/** Issue #1495: the card an always-on automation's question asks on (the card names it among its `questions`), or null. */
export function cardOfQuestion(snapshot, id) {
  const cards = snapshot?.work?.cards;
  if (typeof id !== "string" || cards === null || typeof cards !== "object") return null;
  for (const lane of WORK_LANES) for (const card of Array.isArray(cards[lane]) ? cards[lane] : []) if (cardQuestions(card).includes(id)) return card;
  return null;
}
/** The record id of an always-on automation's question a parked row is (`readParkedRuns`), by its view or, in an agent's copy, which keeps no view, its own field; else null. */
export const residentQuestionIdOf = (p) => (typeof p?.resident !== "string" ? null : typeof p.question?.id === "string" ? p.question.id : typeof p.questionId === "string" ? p.questionId : null);
/** Whether anything asks on a card: a run's question or approval, or an always-on automation's question. */
export const cardAsks = (card) => (Array.isArray(card?.asks) ? card.asks.length : 0) + cardQuestions(card).length > 0;

/**
 * The tasks of the Needs you lane that nobody asked about, the ones that count beside the questions (issue #1309): not one a
 * question on its issue or its pull request already stands for (the lanes are kept a while, the questions are not), nor one an
 * always-on automation's question asks on (issue #1461: that question stands for it, as a run's does), nor one whose refused
 * run is itself a failed job that is listed, which are one thing to a person.
 */
export function raisedCardsOf(snapshot, { questions = [], failedRows = [] } = {}) {
  const cards = snapshot?.work?.cards?.you;
  const asking = new Set(questions.map(workItemOfRun).filter((item) => item !== null));
  const failed = new Set(failedRows.map((row) => row?.jobId));
  return (Array.isArray(cards) ? cards : []).filter((card) => Array.isArray(card?.asks) && !cardAsks(card) && !cardItems(card).some((item) => asking.has(String(item).toLowerCase())) && !(refusedBySetup(card) && failed.has(card.last?.runId)));
}

/**
 * Issue #1461: how many of the things Needs you counts stand on no task of the board's Needs you lane, so Home's strip, which
 * counts tasks, says what the list holds beside them: a failed job of no task there, a machine, a question of an always-on
 * automation that names no item. `items` are Needs you's own (`needsItemsOf`), `listed` the one number (`needsCountOf`'s count), which also counts what
 * no row could be drawn for (the questions and the failed jobs past the ones read). One that waits for a council is in neither.
 * Null where the lanes were not read with their cards.
 */
export function needsOffTask(snapshot, items, listed) {
  const cards = snapshot?.work?.cards?.you;
  if (!Array.isArray(cards) || !Array.isArray(items)) return null;
  const asks = new Set(cards.flatMap((card) => (Array.isArray(card?.asks) ? card.asks : [])));
  const questions = new Set(cards.flatMap(cardQuestions));
  // A request asked since the lanes were read stands on its item's card all the same, as `raisedCardsOf` reads it; and a failed
  // job on the item of a card (its row names the target without its forge) is that task's too.
  const own = new Set(cards.flatMap(cardItems).map((item) => String(item).toLowerCase()));
  const targets = new Set([...own].map((item) => item.slice(item.indexOf(":") + 1)));
  const refused = new Set(cards.filter((card) => refusedBySetup(card)).map((card) => card.last?.runId).filter((id) => typeof id === "string"));
  const failedOn = new Map((Array.isArray(snapshot?.failed?.rows) ? snapshot.failed.rows : []).filter((row) => typeof row?.target === "string").map((row) => [row.jobId, row.target.toLowerCase()]));
  const counted = items.filter((it) => !asksNobodyNow(it));
  const onTask = (it) => it.raised === true || (typeof it.jobId === "string" && (asks.has(it.jobId) || (it.kind === "failed" && (refused.has(it.jobId) || targets.has(failedOn.get(it.jobId)))))) || (it.kind === "resident-question" && questions.has(residentQuestionIdOf(it.request))) || (it.request != null && own.has(workItemOfRun(it.request)));
  return counted.filter((it) => !onTask(it)).length + Math.max(0, (Number.isSafeInteger(listed) ? listed : 0) - counted.length);
}

/**
 * The runs whose question or approval a load reads for, on a card it draws or on the task open: whether each can be answered here is
 * asked for these. A To do held until a day is among them (issue #1470): its card in In line names who ordered it.
 */
export const boardAsks = (snapshot, query = {}) => new Set([...cardsToRead(snapshot, query).flatMap((card) => [...(card.asks ?? []), ...(card.holds ?? []).map((hold) => hold.jobId)]), ...requestsOf(snapshot, query?.open).map((p) => p.jobId)]);

/**
 * The open requests of the cards a load reads for, by store (`requestTexts`' argument): what each asked in words is read
 * for the tasks on the page alone. A task's own page asks for one being answered too, whose question it still says.
 */
export function boardRequestIds(snapshot, query = {}) {
  if (snapshot?.parkedUnreachable) return { questions: [], approvals: [] };
  const asked = boardAsks(snapshot, query);
  const rows = (Array.isArray(snapshot?.parked) ? snapshot.parked : []).filter((p) => p && asked.has(p.jobId) && p.answered !== true && (query?.only === true || typeof p.answering !== "string"));
  const ids = (list) => [...new Set(list.filter((id) => /^[a-f0-9]{64}$/.test(id ?? "")))];
  return { questions: ids(rows.filter((p) => p.reason !== "awaiting-approval").map((p) => p.question?.id)), approvals: ids(rows.filter((p) => p.reason === "awaiting-approval").map((p) => p.approval?.requestId)) };
}
