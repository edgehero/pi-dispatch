/**
 * pi's look at the goals as the console reads it and asks for it (issue #1674, `REQ-GOALS`, `INT-GOALS-DRAFTS`): the looks over the held client, what a page shows of the newest one, and what a
 * person's answer to it makes of the goals. What a change is and what stands of a proposal are the worker's rules (goal-changes.mjs, goals-draft.mjs); a write goes through goals-service.mjs.
 *
 * A PROPOSAL IS ONE SET. A person keeps all of it or a part, over the goals as they were when pi made it: once one of them is another, none of it is saved and pi is asked again. What hangs on
 * a change that is left out is left out with it.
 */
import { DRAFT_OPEN, GOALS_DID_MS, askOn, goalsAsk, isGoalsDraftId, makeGoalsDrafts, makeGoalsPi, openProposal, stillAbout } from "@edgehero/pi-dispatch/goals-draft";
import { backOf, changesOver, goalChangeKey, madeNames, undoOver } from "@edgehero/pi-dispatch/goal-changes";
import { heldChange } from "@edgehero/pi-dispatch/goal-turn";
import { GOALS_DRAFT_MAX_TOKENS, goalsDraftRequestBytes } from "@edgehero/pi-dispatch/task-draft-cost";
import { makeRoadmapAudit } from "@edgehero/pi-dispatch/roadmap-store";
import { makeTaskDraftService } from "./task-draft-view.mjs";

/** What `makeDraftNeeds` weighs for a look: the least request its runner can make with these words, and the most it may answer. */
export const goalsDraftWeighed = (words = null) => ({ request: goalsDraftRequestBytes({ words }), maxTokens: GOALS_DRAFT_MAX_TOKENS });

const codeOf = (error) => (typeof error?.code === "string" && /^[A-Za-z][A-Za-z0-9_-]{0,31}$/.test(error.code) ? error.code : "error");
const guarded = async (fn) => { try { return await fn(); } catch (error) { return { unreadable: codeOf(error) }; } };

/**
 * The rows of a proposal, `[{ ns, change, helps }]`: each change a person keeps or leaves out, `ns` its places in the list. A goal that is made stands with what it helps as one row, as the page draws it.
 */
export function proposalRows(changes) {
  const made = madeNames(changes);
  const own = (c) => c.k === "help" && made.has(c.goal);
  return changes.flatMap((change, n) => {
    if (own(change)) return [];
    const helps = change.k === "new" ? changes.flatMap((c, i) => (own(c) && c.goal === change.goal ? [[i, c.on]] : [])) : [];
    return [{ ns: [n, ...helps.map(([i]) => i)], change, helps: helps.map(([, on]) => on) }];
  });
}
/** Which of `changes` go along with the ones a person ticked (`ns`, the first place of each row): `{ kept, with }`, places, `with` the ones ticked that are left out with a goal that is not made. */
export function keptOf(changes, ns) {
  const made = madeNames(changes);
  const ticked = new Set(ns);
  const place = new Map(changes.flatMap((c, i) => (c.k === "new" ? [[c.goal, i]] : [])));
  const own = (c) => c.k === "help" && made.has(c.goal);
  const chosen = changes.flatMap((c, i) => ((own(c) ? ticked.has(place.get(c.goal)) : ticked.has(i)) ? [i] : []));
  const has = (id) => typeof id !== "string" || !made.has(id) || ticked.has(place.get(id));
  const kept = chosen.filter((i) => [changes[i].goal, changes[i].on].every(has));
  return { kept, with: chosen.filter((i) => !kept.includes(i)) };
}

/** What `keep` of a proposal makes of `read`, as goals-service.mjs `plan` takes it, or a closed word why it can not: `old` once what it is about is another, `clash` where the kept ones can not all be. */
export function proposalOver(draft, kept, read, who) {
  if (!stillAbout(draft, read)) return { not: "old" };
  const out = changesOver(read, kept.map((i) => draft.proposed[i]), who);
  return out.left.length > 0 ? { not: "clash", left: out.left } : { goals: out.goals, gone: out.gone, set: out.set };
}
/** What an Undo of a previewed change needs (`backOf`), of a plan's `payload`. */
export const backOfPlan = (read, { goals, set }) => backOf(read, { goals, set: new Map(set.map(([ref, goal]) => [ref, goal === null ? null : { goal: goal === "none" ? null : goal }])) });
export { undoOver };

/** What pi did alone, and what a person kept, in the last day and not taken back: `[{ id, of, at, by, auto, changes }]`. */
function standing(drafts, now) {
  return drafts.filter((d) => d.state === "drafted").flatMap((d) => [
    ...(d.did.length > 0 && d.undone === undefined ? [{ id: d.id, of: "did", at: Date.parse(d.endedAt ?? d.at), by: "pi", changes: d.did, back: d.back }] : []),
    ...(d.answer?.kept !== undefined && d.answer.undone === undefined ? [{ id: d.id, of: "kept", at: Date.parse(d.answer.at), by: d.answer.by, changes: d.answer.kept.map((i) => d.proposed[i]), back: d.answer.back }] : []),
  ]).filter((row) => now - row.at < GOALS_DID_MS).sort((a, b) => b.at - a.at);
}
/** Those of them that `read` still has something of to take back: not one whose write never arrived, nor one of which all was changed since. */
export const standingRows = (drafts, now, read) => undoable(standing(drafts, now), read);
const undoable = (rows, read) => rows.filter((row) => { const out = undoOver(read, row.back, { at: read.at, by: "pi", role: "pi" }); return out.goals.length + out.gone.length + out.set.size > 0; }).map(({ back, ...row }) => row);

/**
 * What a person answers a proposal, over the store it is kept in: pi's own looks, and what a person's session proposed (issue #1912, goals-asked.mjs). `isNewest(all, id)` whether it is the one to answer, and
 * `refuse(changes, all)` keeps what was left out or taken back, so that it is not proposed again: pi's alone, for a session proposes what a person just said.
 */
export function proposalAnswers({ drafts, isId, now = () => Date.now(), isNewest = () => true, refuse = async () => {} }) {
  return {
    /** The proposal `id` where it is the one a person may answer: `{ draft }`, `{ not: "gone" | "newer" | "answered" }` or `{ unreadable }`. */
    proposal: (id) => guarded(async () => {
      if (!isId(id)) return { not: "gone" };
      const all = await drafts.all();
      const draft = all.find((d) => d.id === id);
      if (draft?.state !== "drafted" || draft.proposed.length === 0) return { not: "gone" };
      if (draft.answer !== undefined) return { not: "answered" };
      return isNewest(all, id) ? { draft } : { not: "newer" };
    }),
    /** What an Undo takes back, `of` `did` or `kept`: `{ draft, back, changes }`, `{ not: "gone" | "undone" }` or `{ unreadable }`. */
    undoable: (id, of) => guarded(async () => {
      const draft = isId(id) ? await drafts.read(id) : null;
      const [back, undone] = of === "did" ? [draft?.back, draft?.undone] : [draft?.answer?.back, draft?.answer?.undone];
      if (back === undefined) return { not: "gone" };
      return undone !== undefined ? { not: "undone" } : { draft, back, changes: of === "did" ? draft.did : draft.answer.kept.map((i) => draft.proposed[i]) };
    }),
    /** Not now, written on the look, and what it proposed remembered as not wanted: `{ noted }`, false where somebody answered first. */
    left: (id, { by }) => guarded(async () => {
      const at = new Date(now()).toISOString();
      const written = await drafts.note(id, (d) => (d.state !== "drafted" || d.answer !== undefined ? undefined : { ...d, answer: { at, by, no: true } }));
      if (written === null) return { noted: false };
      await refuse(written.proposed, written.proposed);
      return { noted: true };
    }),
    /**
     * A person's kept part taken as THE answer, before a goal is written: `{ draft, at }`, `{ not }` as `proposal` has it, or `{ unreadable }`. Of two who confirm at once, or one who said Not now meanwhile, one alone has it.
     */
    async claim(id, { by, kept, back }) {
      const got = await this.proposal(id);
      if (got.draft === undefined) return got;
      return guarded(async () => {
        const at = new Date(now()).toISOString();
        const written = await drafts.note(id, (d) => (d.state !== "drafted" || d.answer !== undefined ? undefined : { ...d, answer: { at, by, kept, back } }));
        return written === null ? { not: "answered" } : { draft: written, at };
      });
    },
    /** That answer taken back, where no goal was written after all: the proposal is open again. */
    unclaim: (id, { at, by }) => guarded(async () => ({ noted: (await drafts.note(id, ({ answer, ...d }) => (answer?.at === at && answer.by === by && answer.undone === undefined ? d : undefined))) !== null })),
    /** What a person left out of a proposal they answered, remembered. */
    leftOut: (draft) => guarded(async () => { await refuse(draft.proposed.filter((_, i) => !draft.answer.kept.includes(i)), draft.proposed); return { noted: true }; }),
    undone: (id, of) => guarded(async () => {
      const at = new Date(now()).toISOString();
      const written = await drafts.note(id, (d) => (of === "did" ? (d.back === undefined || d.undone !== undefined ? undefined : { ...d, undone: at }) : d.answer?.back === undefined || d.answer.undone !== undefined ? undefined : { ...d, answer: { ...d.answer, undone: at } }));
      if (written === null) return { noted: false };
      await refuse(of === "did" ? written.did : written.answer.kept.map((i) => written.proposed[i]), [...written.did, ...written.proposed]);
      return { noted: true };
    }),
  };
}

/** The looks over the console's held client, answered as a task's drafts are, with what a page and an answer need of them. */
export function makeGoalsDraftService({ redis, goals, logsDir = null, fs, now = () => Date.now(), pi: given = null, drafts = makeGoalsDrafts({ redis }), draftsOver = redis ? (client) => makeGoalsDrafts({ redis: client }) : () => drafts }) {
  const audit = typeof logsDir === "string" && logsDir !== "" ? makeRoadmapAudit({ logsDir, ...(fs ? { fs } : {}) }) : null;
  const pi = given ?? makeGoalsPi({ redis, audit, now });
  return {
    ...makeTaskDraftService({ redis, drafts, draftsOver }),
    /**
     * What Goals shows of pi, for an operator: `{ switches, ask, draft, open, did }` or `{ unreadable }`. `ask` how many goals go on and how many tasks have none, `draft` the newest look, `open` the proposal nobody
     * answered with `fits`, whether it is still about the goals as they are, and what all of it does to them (`got`), `did` what stands of the last day, and `draft.cut` whether the newest ended in the middle and nothing
     * of what it began is so.
     */
    page: () => guarded(async () => {
      const [all, switches] = await Promise.all([drafts.all(), pi.switches()]);
      const open = openProposal(all);
      const rows = standing(all, now());
      // Goals read before the newest look ended, or was answered, do not show what it did.
      const since = Math.max(0, ...all.flatMap((d) => [d.endedAt, d.answer?.at, d.answer?.undone, d.undone]).filter((v) => v !== undefined).map(Date.parse));
      const over = await goals.over((read) => {
        const ask = goalsAsk(read);
        const did = undoable(rows, read);
        if (open === null) return { ask, did, open: null };
        const who = { at: read.at, by: "pi", role: "pi" };
        const out = proposalOver(open, open.proposed.map((_, i) => i), read, who);
        const got = out.not === undefined ? heldChange(read, out, who).got ?? null : null;
        return { ask, did, open: { id: open.id, at: Date.parse(open.endedAt ?? open.at), auto: open.auto, words: open.words ?? null, changes: open.proposed, fits: got !== null, got: got === null ? null : { before: got.before, after: got.after, goals: got.goals } } };
      }, { since });
      if (over.unreadable) return over;
      const [newest = null] = all;
      const draft = newest === null ? null : (({ id, at, auto, state, provider, model, capMicros, host = null, costMicros = null, why = null, reason = null, proposed = [], did = [], answer = null }) => ({ id, at: Date.parse(at), auto, state, provider, model, capMicros, host, costMicros, why, reason, proposed: proposed.length, did: did.length, answered: answer !== null, cut: state === "drafted" && why !== null && rows.some((r) => r.id === id && r.of === "did") && !over.did.some((r) => r.id === id && r.of === "did") }))(newest);
      return { switches, ask: { goals: over.ask.count, free: over.ask.free.length }, draft, open: over.open, did: over.did };
    }),
    /** What a press asks about, over a read of now: `{ count, free, on, inHand, open }`, `open` the id of the proposal its words would be about. */
    ask: () => guarded(async () => {
      const [all, got] = await Promise.all([drafts.all(), goals.over((read) => goalsAsk(read), { fresh: true })]);
      if (got.unreadable) return got;
      return { count: got.count, free: got.free.length, on: askOn(got), inHand: all.some((d) => DRAFT_OPEN.includes(d.state)), open: openProposal(all)?.id ?? null };
    }),
    ...proposalAnswers({ drafts, isId: isGoalsDraftId, now, isNewest: (all, id) => openProposal(all)?.id === id, refuse }),
    switches: () => guarded(async () => ({ switches: await pi.switches() })),
    turn: (what, on, who) => guarded(async () => { await pi.turn(what, on, who); return { ok: true }; }),
  };
  function refuse(changes, all) { const names = madeNames(all); return pi.refuse([...new Set(changes.map((c) => goalChangeKey(c, names)))]); }
}
