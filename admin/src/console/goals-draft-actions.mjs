/**
 * What a person asks of pi about the goals, and what they answer it (issue #1674, the WorkGoals card, `REQ-GOALS`, `INT-GOALS-DRAFTS`), entries of the console's one action table:
 *
 *   goals-organise        ask pi for a look, with words of one's own or without: it buys one job
 *   goals-organise-stop   stop it
 *   goals-keep            confirm a proposal, all of it or a part (`keep`, the places a person left ticked)
 *   goals-leave           not now: none of it, and pi does not propose the same again for a month
 *   goals-undo            take back what pi did alone (`of: "did"`) or what was confirmed (`of: "kept"`), as one
 *   goals-may             what pi may do without asking, one switch at a time
 *   goals-propose         issue #1912: new goals a person's session puts before them, within the grant they set (`agent-goals.mjs`). It makes none
 *
 * `goals-keep`, `goals-leave` and `goals-undo` answer a session's proposal too: its id alone says whose it is (`isGoalsAskedId`).
 *
 * ONE SPENDS MONEY, on a press, so it is previewed and confirmed as every paid action is. The others start nothing. A proposal is about the goals as they were: where one of them is another by the confirm,
 * nothing of it is written.
 *
 * A PERSON'S ALONE. The Assistant may put the first one on a card, for a person to confirm; what pi proposed is answered on Goals.
 */
import { GOALS_DRAFTS_DAY, GOALS_DRAFT_WAIT_MS, GOALS_LIMITS, GOALS_LOOKS_DAY, GOALS_NO_MS, GOAL_SWITCHES, goalsDraftJobId, goalsWordsProblem, isGoalsDraftId, stillAbout, undoKept } from "@edgehero/pi-dispatch/goals-draft";
import { backOf, changeRows } from "@edgehero/pi-dispatch/goal-changes";
import { publishRedactor, secretValuesIn } from "@edgehero/pi-dispatch/doctor-results";
import { formatMicros } from "@edgehero/pi-dispatch/money";
import { redactAsRead } from "@edgehero/pi-dispatch/task-draft";
import { GOALS_PROPOSE, proposedOf } from "../agent-goals.mjs";
import { askedFits, isGoalsAskedId, newGoalsAskedId } from "../goals-asked.mjs";
import { backOfPlan, goalsDraftWeighed, keptOf, proposalOver, undoOver } from "../goals-draft-view.mjs";
import { saidOfBody } from "../request-words.mjs";
import { writeUnanswered } from "../job-actions.mjs";
import { escapeInterpreted } from "../panel.mjs";
import { draftShort, draftShortSaid, goalsTermsOf } from "../task-draft-view.mjs";
import { draftLoginLive } from "./draft-login-live.mjs";
import { dayWords } from "./goal-part.mjs";
import { STALE, UNSURE, effectWords, laterWords, listed, nameOf, preview, unwritten, whoOf } from "./goals-actions.mjs";
import { changeText, quotedChanges } from "./goals-pi-words.mjs";
import { modelKnown } from "./new-task-actions.mjs";
import { byOf } from "./roadmap-actions.mjs";

const usd = (micros) => `$${formatMicros(micros)}`;
const MONTH = GOALS_NO_MS / 86_400_000;
const UNREAD = { refusal: "The deployment's Valkey did not answer, so nothing was done. Try again in a moment.", status: 503, state: "valkey" };
const FULL = Object.freeze({
  busy: "pi is looking at the goals already: wait for it, or stop it on Goals",
  day: `pi was asked ${GOALS_DRAFTS_DAY} times today, which is the most in a day (UTC)`,
  full: "no room is left to keep another look: try again in a moment",
});
const OUT_OF_DATE = "The goals changed since pi proposed this, so it is out of date and nothing was saved. Ask pi to make it again";
const NOT = Object.freeze({
  gone: "This proposal is not there any more. Reload the page; nothing was changed.",
  newer: "pi made a newer proposal, which holds what is left of this one. Reload the page; nothing was changed.",
  answered: "This proposal was answered already. Reload the page; nothing was changed.",
  undone: "This was taken back already. Nothing was changed.",
});
/** The store an answer to the proposal `id` goes to: pi's looks, or what a session proposed. */
const draftsOf = (ctx, id) => (isGoalsAskedId(id) ? ctx.a.goalsAsked ?? GONE_ONES : ctx.a.goalsDrafts);
const GONE_ONES = Object.freeze({ proposal: async () => ({ not: "gone" }), undoable: async () => ({ not: "gone" }), left: async () => ({ noted: false }) });
/** How many goals a list of changes makes: what a session proposes is new goals alone, and what they help is one line with them. */
const madeIn = (changes) => changes.filter((c) => c.k === "new").length;
const outOfDate = (session) => (session === null ? OUT_OF_DATE : `The goals changed since ${session} proposed this, or a day in it went by, so nothing was saved. Ask it to propose this again`);
const plural = (n, word) => `${n} ${word}${n === 1 ? "" : "s"}`;
/** The four changes a switch is about, as the page's table has them, and the look itself. */
export const MAY_WORDS = Object.freeze({
  task: "Give a task a goal", link: "Link a goal to another goal", shape: "Make, split or join goals", words: "Change a name or a day", look: "Look by itself",
});

const organise = {
  name: "goals-organise", kind: "goals-organise", paid: true, bulk: false, needs: Object.freeze(["rm", "goalsDrafts"]),
  async preview(body, ctx) {
    const asked = body?.words;
    if (asked !== undefined && asked !== null && asked !== "" && goalsWordsProblem(asked) !== null) return { refusal: `Your words ${goalsWordsProblem(asked)}. Nothing was asked`, status: 400 };
    const words = typeof asked === "string" && asked.trim() !== "" ? asked.trim() : null;
    if (words !== null && redactAsRead(words, publishRedactor(secretValuesIn(ctx.a.env ?? {}))) !== words) return { refusal: "Your words hold what looks like a key or a token, and they would go to a model: take it out. Nothing was asked" };
    const terms = goalsTermsOf({ env: ctx.a.env ?? {}, overlay: ctx.reserveInputs().overlay ?? {} });
    if (terms.capMicros === 0) return { refusal: "Looks at the goals are turned off here (PI_GOALS_LOOK_COST_USD is 0). Nothing was asked" };
    if (terms.capMicros === null) return { refusal: "What a look may spend (PI_GOALS_LOOK_COST_USD) does not read, so none is asked for. Nothing was asked" };
    const at = await ctx.a.goalsDrafts.ask();
    if (at.unreadable) return UNREAD;
    if (at.count === 0 && at.free === 0) return { refusal: "There is no goal and no open task to look at yet. Nothing was asked" };
    if (at.inHand) return { refusal: `${FULL.busy}. Nothing was asked` };
    const fields = { auto: false, on: at.on, ...(words !== null && { words, ...(at.open !== null && { before: at.open }) }), provider: terms.provider, model: terms.model, capMicros: terms.capMicros };
    const same = await ctx.a.goalsDrafts.sameAs(fields);
    if (same?.unreadable) return UNREAD;
    const model = `${fields.provider}/${fields.model}`;
    if (modelKnown(ctx, fields.provider, fields.model) === false) return { refusal: `No price is known here for ${model}, the deployment's model, and a look needs one: pick another on Settings. Nothing was asked` };
    const held = await draftLoginLive(ctx, terms);
    if (held) return held;
    const needs = ctx.a.draftNeeds?.(terms, goalsDraftWeighed(words)) ?? null;
    if (draftShort(terms, needs) && draftShort(terms, needs, (await ctx.reserveInputsLive()).notional)) return { refusal: `${draftShortSaid(terms, needs).join(" ")} Nothing was asked` };
    const reserve = ctx.a.rm.estimateReserve?.({ kind: "local", taskDraft: {}, provider: fields.provider, model: fields.model, models: [model], maxCostUsd: formatMicros(fields.capMicros) }, ctx.reserveInputs()) ?? null;
    if (reserve?.invalid) return { refusal: `${reserve.invalid}. Nothing was asked` };
    const lines = [
      `Model: ${model}`,
      ...(words === null ? [] : [`Your words: ${words.replaceAll("\n", " ")}`]),
      `It reads your goals and the titles of the open tasks, and nothing else: ${plural(at.count, "goal")}, and ${plural(at.free, "task")} without one`,
      "It does alone what Goals lets it, and asks you for the rest. It never says that a goal is completed or proven, and never ends one",
      ...(at.open === null ? [] : [words === null ? "What you did not answer yet stays in what it proposes next" : "What it proposes next takes the place of what you did not answer yet"]),
      ...(typeof same?.id === "string" ? ["It was asked exactly this before, and nothing changed since. This is another look, and it costs again"] : []),
      `It stops at ${usd(fields.capMicros)} at most, held before it starts, and counts in the deployment's day`,
      `A machine takes it within ${GOALS_DRAFT_WAIT_MS / 60_000} minutes, or nothing is spent`,
    ].map(escapeInterpreted);
    return {
      target: "goals", payload: { fields, again: same?.id ?? null }, reserve, holds: [{ data: { kind: "local", provider: fields.provider, model: fields.model, models: [model] }, reserve }],
      summary: [`Let pi look at the goals, for up to ${usd(fields.capMicros)}`, ...lines],
    };
  },
  async apply(entry, ctx) {
    const { fields, again } = entry.payload;
    const out = await ctx.a.goalsDrafts.add({ ...fields, by: byOf(ctx) }, { again });
    if (out?.unreadable) return { invalid: "Valkey did not answer, so pi may or may not be asked: reload Goals, which shows where it stands", partial: true };
    // Pressed twice, in two tabs, or after an answer that was lost: the one there is, and nothing is bought for this one.
    if (out?.outcome === "same") return { ok: true, jobId: goalsDraftJobId(out.id) };
    if (Object.hasOwn(FULL, out?.outcome ?? "")) return { invalid: `${FULL[out.outcome]}. Nothing was asked` };
    if (out?.outcome !== "added") return { invalid: "what you asked was not kept, so nothing was asked: try again" };
    const { id } = out.draft;
    const queued = await ctx.a.rm.enqueueGoalsDraft(id, { url: ctx.a.paths.valkeyUrl });
    if (queued?.unreachable) {
      const ended = await ctx.a.goalsDrafts.unqueued(id);
      return ended?.unreadable ? { invalid: "Valkey stopped answering: no look is on its way, and nothing is spent. After 10 minutes Goals lets you ask again", partial: true } : { unreachable: true };
    }
    return { ok: true, jobId: goalsDraftJobId(id) };
  },
};

const stop = {
  name: "goals-organise-stop", kind: "goals-organise-stop", paid: false, bulk: false, needs: Object.freeze(["goalsDrafts", "fleet"]),
  async preview(body, ctx) {
    const id = body?.draft;
    if (!isGoalsDraftId(id)) return { refusal: "draft must be the id of a look", status: 400 };
    const got = await ctx.a.goalsDrafts.read(id);
    if (got?.unreadable) return UNREAD;
    if (got?.draft?.state !== "pending" && got?.draft?.state !== "running") return { refusal: "This look is over already: reload the page to see it" };
    return { target: goalsDraftJobId(id), payload: { id }, summary: ["Stop pi's look at the goals", got.draft.state === "running" ? "pi is at it: its machine is asked to stop it, and what it used until then is spent" : "It has not begun, so it never will, and nothing is spent"] };
  },
  async apply(entry, ctx) {
    const { id } = entry.payload;
    const got = await ctx.a.goalsDrafts.stop(id);
    if (got?.unreadable) return writeUnanswered(got, { what: "The look", done: "stopped", asked: "the stop", next: "Reload the page to see where it stands." });
    if (got?.stopped === "stopped") return { ok: true, jobId: goalsDraftJobId(id) };
    if (got?.stopped !== "running") return { invalid: "this look was over by then: reload the page to see it" };
    const res = await ctx.a.fleet.cancelActive({ jobId: goalsDraftJobId(id) });
    if (res?.note) return { invalid: res.note };
    if (res?.ack !== undefined) return { ok: true, jobId: goalsDraftJobId(id) };
    return { invalid: "its machine did not answer, so it may still be at it: the page says how it ends" };
  },
};

/** A previewed change of the goals written, its audit rows one a change, held to `still` over the read it is written at, then `then()`, what is kept of the answer; `unkept` what is said where that failed. */
async function written(entry, ctx, rows, then, { still, unkept }) {
  const got = await ctx.a.goals.apply(entry.payload.change, whoOf(ctx), rows, { still });
  if (got.unreadable) return unwritten(got);
  if (got.outcome === "stale") return { invalid: STALE };
  if (got.outcome === "busy") return { invalid: "The goals were being changed at the same moment, so nothing was saved: try again" };
  const noted = await then();
  // The goals are changed by now: what is not known is only whether the page can take it back as one.
  return noted.unreadable || noted.noted === false ? { invalid: unkept, partial: true } : { ok: true };
}
/** The places of a body, `keep`: the ticked boxes, or one value alone. */
const placesOf = (value) => {
  const list = typeof value === "string" ? [value] : value;
  return Array.isArray(list) && list.length <= GOALS_LIMITS.changes && list.every((v) => typeof v === "string" && /^\d{1,2}$/.test(v)) ? [...new Set(list.map(Number))] : null;
};

const keep = {
  name: "goals-keep", kind: "goals-keep", paid: false, bulk: false, needs: Object.freeze(["goals", "goalsDrafts"]),
  async preview(body, ctx) {
    const [id, places] = [body?.draft, placesOf(body?.keep ?? [])];
    if (places === null) return { refusal: "keep must be the places of the changes to keep", status: 400 };
    if (places.length === 0) return { refusal: "No change is ticked. Tick the ones to keep, or press Not now", status: 400 };
    const got = await draftsOf(ctx, id).proposal(id);
    if (got.unreadable) return UNREAD;
    if (got.not) return { refusal: NOT[got.not], status: 409 };
    const { draft } = got;
    const session = draft.session ?? null;
    const all = draft.proposed;
    if (places.some((n) => n >= all.length)) return { refusal: NOT.gone, status: 409 };
    const { kept, with: along } = keptOf(all, places);
    if (kept.length === 0) return { refusal: "What you ticked needs a goal that you left out. Tick that one too. Nothing was changed", status: 409 };
    return preview(ctx, (read, who) => {
      // Of a session's, all of it has to fit still, whatever part of it is ticked: the page says of an old one that nothing of it can be made.
      if (session !== null && !askedFits(draft, read, who)) return { refusal: `${outOfDate(session)}.`, status: 409 };
      const out = proposalOver(draft, kept, read, who);
      if (out.not === undefined && !undoKept(backOf(read, out))) return { refusal: "This changes more tasks than one Undo can take back. Leave out the goal that would become part of another. Nothing was changed.", status: 409 };
      if (out.not === "old") return { refusal: `${outOfDate(session)}.`, status: 409 };
      return out.not === "clash" ? { refusal: "These changes can not all be made without the ones you left out. Tick those too, or leave more out. Nothing was changed.", status: 409 } : out;
    }, (plan) => {
      const changes = kept.map((i) => all[i]);
      const shown = session === null ? all : quotedChanges(all);
      const names = new Map(shown.flatMap((c) => (session !== null && c.k === "new" ? [[c.goal, c.name]] : [])));
      const words = { goals: new Map([...plan.read.goals, ...[...plan.goals].map(([goal, g]) => [goal, names.has(goal) ? { ...g, name: names.get(goal) } : g])]), before: plan.read.goals, today: plan.read.today };
      // A goal that is made without one it was to help stays, and only that link goes: the rest of what is left out goes as a whole.
      const loose = new Set(along.filter((i) => all[i].k === "help" && changes.some((c) => c.k === "new" && c.goal === all[i].goal)).map((i) => all[i].goal)).size;
      const gone = along.filter((i) => !(all[i].k === "help" && changes.some((c) => c.k === "new" && c.goal === all[i].goal)));
      const [n, left] = session === null ? [kept.length, all.length - kept.length] : [madeIn(changes), madeIn(all) - madeIn(changes)];
      return {
        target: draft.id, kept, back: backOfPlan(plan.read, plan.payload), n, changes, ...(session !== null && { session }),
        summary: [
          session === null ? `Confirm ${plural(n, "change")} to the goals` : `Make ${plural(n, "goal")} that ${session} proposed`, ...kept.map((i) => changeText(shown[i], words)),
          ...(loose === 0 ? [] : [`${plural(loose, "ticked goal")} ${loose === 1 ? "was" : "were"} to help a goal you left out: ${loose === 1 ? "it is" : "they are"} made, and not linked to that one`]),
          ...(gone.length === 0 ? [] : [`${plural(gone.length, "ticked change")} ${gone.length === 1 ? "needs" : "need"} a goal you left out, so ${gone.length === 1 ? "it is" : "they are"} left out too`]),
          ...(left === 0 ? [] : [session === null ? `${plural(left, "change")} left out: pi does not propose ${left === 1 ? "it" : "them"} again for ${MONTH} days` : `${plural(left, "goal")} left out, and gone from here`]),
          ...changes.filter((c) => c.k === "new" && c.day !== undefined).flatMap((c) => laterWords(words.goals, c.goal, plan.read.today)),
          ...effectWords(plan, []), "It starts nothing, and one Undo takes all of it back",
        ],
      };
    });
  },
  async apply(entry, ctx) {
    const { kept, back, changes } = entry.payload;
    const by = byOf(ctx);
    // The answer first, so one confirm alone has it; then the goals, held to the whole of what the proposal is about.
    const drafts = draftsOf(ctx, entry.target);
    if (drafts === GONE_ONES) return { invalid: NOT.gone };
    const claim = await drafts.claim(entry.target, { by, kept, back });
    if (claim.unreadable) return { invalid: UNSURE, partial: true };
    if (claim.not) return { invalid: NOT[claim.not] };
    let old = false;
    const out = await written(entry, ctx, changeRows(changes, { outcome: "goals-kept", draft: entry.target }), () => drafts.leftOut(claim.draft), {
      still: (read) => { old = !(claim.draft.session === undefined ? stillAbout(claim.draft, read) : askedFits(claim.draft, read, { ...whoOf(ctx), at: read.at })); return !old; },
      unkept: "The goals were changed. What you left out could not be written down, so pi may propose it again",
    });
    // Nothing was written: the proposal is there again, to look at anew.
    if (out.ok !== true && out.partial !== true) await drafts.unclaim(entry.target, { at: claim.at, by });
    return old ? { invalid: outOfDate(entry.payload.session ?? null) } : out;
  },
};

const leave = {
  name: "goals-leave", kind: "goals-leave", paid: false, bulk: false, needs: Object.freeze(["goalsDrafts"]),
  async preview(body, ctx) {
    const got = await draftsOf(ctx, body?.draft).proposal(body?.draft);
    if (got.unreadable) return UNREAD;
    if (got.not) return { refusal: NOT[got.not], status: 409 };
    const { session = null } = got.draft;
    if (session !== null) {
      const n = madeIn(got.draft.proposed);
      return { target: got.draft.id, payload: { n, session }, summary: [`Leave out the ${n === 1 ? "goal" : plural(n, "goal")} ${session} proposed`, `No goal is made, and the proposal is gone from here. ${session} can propose again`], extra: { atOnce: true } };
    }
    const n = got.draft.proposed.length;
    return { target: got.draft.id, payload: { n }, summary: [`Leave out all ${plural(n, "change")} pi proposes`, `No goal changes, and pi does not propose ${n === 1 ? "it" : "them"} again for ${MONTH} days`], extra: { atOnce: true } };
  },
  async apply(entry, ctx) {
    const got = await draftsOf(ctx, entry.target).left(entry.target, { by: byOf(ctx) });
    if (got.unreadable) return { invalid: UNSURE, partial: true };
    return got.noted ? { ok: true } : { invalid: NOT.answered };
  },
};

const undo = {
  name: "goals-undo", kind: "goals-undo", paid: false, bulk: false, needs: Object.freeze(["goals", "goalsDrafts"]),
  async preview(body, ctx) {
    const [id, of] = [body?.draft, body?.of];
    if (!["did", "kept"].includes(of)) return { refusal: "of must be did or kept", status: 400 };
    const got = await draftsOf(ctx, id).undoable(id, of);
    if (got.unreadable) return UNREAD;
    if (got.not) return { refusal: NOT[got.not], status: 409 };
    const { draft, back } = got;
    const session = draft.session ?? null;
    let { changes } = got;
    let kept = 0;
    return preview(ctx, (read, who) => {
      const out = undoOver(read, back, who);
      kept = out.kept;
      // Of a session's goals, the ones somebody changed since stay, so they are none of what is taken out.
      if (session !== null) changes = got.changes.filter((c) => out.gone.includes(c.goal));
      return out.goals.length + out.gone.length + out.set.size === 0 ? { unchanged: "Somebody changed all of this since, so nothing is left to take back; nothing was changed" } : { goals: out.goals, gone: out.gone, set: out.set };
    }, (plan) => {
      const words = { goals: new Map([...plan.goals, ...plan.read.goals]), before: new Map([...plan.read.goals, ...back.goals.flatMap(([goal, was]) => (was === null ? [] : [[goal, was]]))]), today: plan.read.today };
      const n = session === null ? changes.length : madeIn(changes);
      return {
        target: draft.id, of, n, changes, ...(session !== null && { session }),
        summary: [
          session !== null ? `Take out ${plural(n, "goal")} that ${session} proposed` : `Take back ${plural(n, "change")} ${of === "did" ? "pi made alone" : "you kept of pi's proposal"}`, ...(session === null ? changes : quotedChanges(changes)).map((c) => changeText(c, words, { back: true })),
          ...(kept === 0 ? [] : [`${kept} of the goals and tasks it is about ${kept === 1 ? "was" : "were"} changed by somebody since, and ${kept === 1 ? "stays" : "stay"} as ${kept === 1 ? "it is" : "they are"}`]),
          ...effectWords(plan, []), ...(session !== null ? [] : [`pi does not do or propose ${changes.length === 1 ? "it" : "them"} again for ${MONTH} days`]),
        ],
      };
    });
  },
  apply: (entry, ctx) => written(entry, ctx, changeRows(entry.payload.changes, { outcome: "goals-undone", draft: entry.target }), () => draftsOf(ctx, entry.target).undone(entry.target, entry.payload.of), {
    still: () => true, unkept: "It was taken back, and this could not be written on the proposal, so its Undo still stands here and finds nothing to take back",
  }),
};

const may = {
  name: "goals-may", kind: "goals-may", paid: false, bulk: false, needs: Object.freeze(["goalsDrafts"]),
  async preview(body, ctx) {
    const { what, on } = body ?? {};
    const next = on === true || on === "true" ? true : on === false || on === "false" ? false : null;
    if (typeof what !== "string" || !Object.hasOwn(GOAL_SWITCHES, what) || next === null) return { refusal: `what must be one of ${Object.keys(GOAL_SWITCHES).join(", ")}, and on true or false`, status: 400 };
    const got = await ctx.a.goalsDrafts.switches();
    if (got.unreadable) return UNREAD;
    if (got.switches[what] === next) return { unchanged: `${MAY_WORDS[what]} is ${next ? "on" : "off"} already; nothing was changed` };
    const terms = goalsTermsOf({ env: ctx.a.env ?? {} });
    const lines = what === "look"
      ? next
        ? ["pi looks at the goals by itself once a day where one changed, and after a new task without a goal", terms.capMicros > 0 ? `A look costs ${usd(terms.capMicros)} at most, and it begins ${GOALS_LOOKS_DAY} a day at most: ${usd(terms.capMicros * GOALS_LOOKS_DAY)} a day` : "Looks are turned off for this console by PI_GOALS_LOOK_COST_USD, so none is made until that is another"]
        : ["pi looks only when you ask it to. Organise with pi still works"]
      : next ? ["pi does it without asking you, where it looks at the goals. What it did stands on Goals for a day, with an Undo", "It starts nothing, and it never says that a goal is completed or proven, or ends one"] : ["pi proposes it from now on, and you confirm it"];
    return { target: what, payload: { what, on: next }, summary: [`${MAY_WORDS[what]}: ${next ? "on" : "off"}`, ...lines], ...(!next && { extra: { atOnce: true } }) };
  },
  async apply(entry, ctx) {
    const { by, role } = whoOf(ctx);
    const got = await ctx.a.goalsDrafts.turn(entry.payload.what, entry.payload.on, { by, role });
    return got.unreadable ? { invalid: UNSURE, partial: true } : { ok: true };
  },
};

/** A proposed goal as a line of its session's own preview: its words alone, and the goals it helps by what the session called them. */
const proposedText = (goal, i, { list, today }) => {
  const c = goal;
  const words = [...(c.day === undefined ? [] : [`by ${dayWords(c.day, today)}`]), ...(c.projects === undefined ? [] : [`in ${listed(c.projects)}`]), ...(c.label === undefined ? [] : [`with the label ${c.label}`]), ...(helpsOf(list[i]).length === 0 ? [] : [`helps ${listed(helpsOf(list[i]))}`])];
  return escapeInterpreted(`${list.length === 1 ? "" : `#${i + 1} `}${c.name}${words.length === 0 ? "" : `, ${words.join(", ")}`}`);
};
const helpsOf = (given) => (typeof given?.helps === "string" ? [given.helps] : given?.helps ?? []);

const propose = {
  name: GOALS_PROPOSE, kind: GOALS_PROPOSE, paid: false, bulk: false, needs: Object.freeze(["goals", "goalsAsked"]),
  async preview(body, ctx) {
    // Whom it is for stands on the grant, so a person's own call has nobody to put it before.
    if (typeof ctx.requestFor !== "string") return { refusal: "A session proposes goals, with a token that a person let do that on Settings > Access. Make your own on Goals, or open a link that fills in New goal. Nothing was proposed.", status: 409 };
    const list = body?.goals;
    const redact = publishRedactor(secretValuesIn(ctx.a.env ?? {}));
    const who = { at: ctx.now(), by: ctx.session.name, role: "agent" };
    const got = await ctx.a.goals.over((read) => { const made = proposedOf(list, read, { hides: (text) => redactAsRead(text, redact) !== text, who }); return made.refusal ? made : { ...made, today: read.today }; }, { fresh: true });
    if (got.unreadable) return UNREAD;
    if (got.refusal) return got;
    const before = await ctx.a.goalsAsked.openOf(ctx.session.name);
    if (before.unreadable) return UNREAD;
    const [made, person] = [got.proposed.filter((c) => c.k === "new"), ctx.requestFor];
    return {
      target: newGoalsAskedId(), payload: { proposed: got.proposed, about: got.about, said: saidOfBody(body, { session: true }).said?.onWordOf, n: made.length },
      summary: [
        `Propose ${plural(made.length, "goal")} to ${person}`, ...made.map((c, i) => proposedText(c, i, { list, today: got.today })),
        ...(before.open ? ["It takes the place of what this session proposed before and nobody answered"] : []),
        `It waits on Goals for a week, and is a goal only once ${person} confirms it there`,
      ],
    };
  },
  async apply(entry, ctx) {
    const { proposed, about, said } = entry.payload;
    const draft = { proposed, about };
    const fits = await ctx.a.goals.over((read) => ({ ok: askedFits(draft, read, { at: read.at, by: ctx.session.name, role: "agent" }) }), { fresh: true });
    if (fits.unreadable) return { invalid: "The goals could not be read, so nothing was proposed. Try again" };
    if (!fits.ok) return { invalid: "The goals changed since the preview, so nothing was proposed: preview it again" };
    const kept = await ctx.a.goalsAsked.add({ id: entry.target, session: ctx.session.name, for: ctx.requestFor, said, proposed, about });
    if (kept.unreadable) return kept.unanswered === true ? { invalid: "Valkey did not answer the write, so this may or may not wait on Goals: look there before you propose it again", partial: true } : { invalid: "What you proposed could not be kept, so nothing was proposed. Try again" };
    return { ok: true, proposal: entry.target };
  },
};

export const GOALS_DRAFT_ACTIONS = Object.freeze([organise, stop, keep, leave, undo, may, propose]);
export const GOALS_DRAFT_ACTION_NAMES = Object.freeze(GOALS_DRAFT_ACTIONS.map((a) => a.name));

/** Their write rules; `paidLabel` is the table's own, so the paid confirm names its cost as every other one does. */
export const goalsDraftWriteRules = (paidLabel) => ({
  "goals-organise": {
    fields: ["words"], danger: false, undo: () => "What it spent is spent. What it does alone has an Undo on Goals, and the rest waits for you.", inverse: () => null,
    confirmLabel: (out) => paidLabel("Ask pi", out.reserve), done: () => "Asked pi to look at the goals",
  },
  "goals-organise-stop": { fields: ["draft"], danger: false, undo: () => "Ask again on Goals.", inverse: () => null, confirmLabel: () => "Stop it", done: () => "Stopped pi's look at the goals" },
  "goals-keep": {
    fields: ["draft", "keep"], danger: false, undo: () => "Take all of it back", inverse: (out) => ({ action: "goals-undo", body: { draft: out.target, of: "kept" } }),
    confirmLabel: (out) => (out.payload.session === undefined ? `Confirm ${plural(out.payload.n, "change")}` : `Make ${plural(out.payload.n, "goal")}`),
    done: (out) => (out.payload.session === undefined ? `Changed the goals: ${plural(out.payload.n, "change")} of pi's proposal` : `Made ${plural(out.payload.n, "goal")} that ${out.payload.session} proposed`),
  },
  "goals-leave": {
    fields: ["draft"], danger: false, undo: (out) => (out.payload?.session === undefined ? "No undo: ask pi in words for what you want after all" : `No undo: ask ${out.payload.session} to propose it again`), inverse: () => null,
    confirmLabel: () => "Not now", done: (out) => `Left out what ${out.payload?.session ?? "pi"} proposed`,
  },
  "goals-undo": {
    fields: ["draft", "of"], danger: false, undo: () => "No undo: change a goal on its own page, or ask pi in words", inverse: () => null,
    confirmLabel: (out) => `Take ${out.payload.n === 1 ? "it" : "them"} ${out.payload.session === undefined ? "back" : "out"}`, done: (out) => (out.payload.session === undefined ? `Took back ${plural(out.payload.n, "change")} to the goals` : `Took out ${plural(out.payload.n, "goal")} that ${out.payload.session} proposed`),
  },
  [GOALS_PROPOSE]: {
    fields: ["goals", "onWordOf"], danger: false, undo: () => "Not now on Goals leaves it out", inverse: () => null,
    confirmLabel: () => "Propose", done: (out) => `Proposed ${plural(out.payload.n, "goal")}`,
  },
  "goals-may": {
    fields: ["what", "on"], danger: false, undo: (out) => `Switch it ${out.payload.on ? "off" : "on"} again`, inverse: (out) => ({ action: "goals-may", body: { what: out.payload.what, on: !out.payload.on } }),
    confirmLabel: (out) => (out.payload.on ? "Switch it on" : "Switch it off"), done: (out) => `${MAY_WORDS[out.payload.what]}: ${out.payload.on ? "on" : "off"}`,
  },
});
