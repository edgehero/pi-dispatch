/**
 * A person's answer to a decision a project's goal waits for (issue #1573, `REQ-GOAL-DECISIONS`, the WorkHomeCalm card's "waits for you"), and
 * taking it back: acts of the console's one table, a person's alone (`action-policy.mjs`).
 *
 *   decision-answer   one of the choices, or the person's own words. Every later run and review of the project gets it as a settled answer
 *                     (`REQ-SETTLED-ANSWERS`), and so does the next roadmap update.
 *   decision-undo     take it back: the decision is open again, or the answer that stood before it stands again.
 *
 * IT STARTS NOTHING, spends nothing, moves nothing on the roadmap and says nothing on a forge. No council, answer rule, job, tool, agent
 * token or kept page may give one, and a viewer reads how many are open.
 *
 * A PERSON ANSWERS WHAT THEY READ. The form names the decision as it was drawn (`digest`): where the roadmap asks it otherwise by then,
 * nothing is written. What the project's list of settled answers loses for it is named in the preview, as every answer kept for a project is.
 * The audit row names the project and never the question or the answer, which are the flow's words and a person's.
 */
import { DECISION_ID_RE, DECISION_WORDS_MAX, ownAnswer, settledOfDecision } from "@edgehero/pi-dispatch/roadmap-decisions";
import { isProjectId } from "@edgehero/pi-dispatch/projects";
import { projectEntries, replacedBy } from "@edgehero/pi-dispatch/settled";
import { goneLine, quoted } from "./project-keep.mjs";
import { byOf } from "./roadmap-actions.mjs";

export const DECISION_ACTION_NAMES = Object.freeze(["decision-answer", "decision-undo"]);

const refuse = (refusal, status = 409) => ({ refusal, status });
const UNREAD = "The decisions of this project could not be read, so nothing was changed. Try again in a moment.";
const LATER = "A newer release of pi-dispatch wrote these decisions, so this console cannot change them. Upgrade the console.";
const MOVED = "The roadmap asks this otherwise now, or asks it no more. Nothing was decided: read it again.";
const GONE = "This answer does not stand any more: someone took it back, or a newer one took its place. Read the list again.";
const DECIDED = "Someone decided this already. Nothing was changed.";

/** What an Undo does not bring back: what the answer took off the project's settled list as it was given. */
const TOOK_LINES = Object.freeze({
  same: (project) => `The answer ${project} kept for this question before does not come back`,
  full: (project) => `The oldest answer of ${project}'s full list, which this one pushed out, does not come back`,
});
const dayOf = (at) => new Date(at).toISOString().slice(0, 10);

/** Its project's decisions as they stand, `{ row }` with the operator's words, or a refusal. */
async function decisionsOf(project, ctx) {
  const got = await ctx.a.roadmap.decisions([project], { words: true });
  if (got?.unreadable || !Array.isArray(got?.rows)) return { ...refuse(UNREAD, 503), state: "valkey" };
  const [row] = got.rows;
  return row === undefined || row.unread === true ? refuse(LATER) : { row };
}

/** Whether `project` keeps a roadmap now, by the projects file this console reads; a refusal where it does not, or that was not read. */
function keepsRoadmap(project, ctx) {
  const got = ctx.a.rm?.readProjects?.({ projectsPath: ctx.a.paths?.projectsFile ?? null, ...(ctx.fs ? { fs: ctx.fs } : {}) });
  if (!Array.isArray(got?.projects) || got.unreadable || got.invalid) return refuse("The projects file could not be read, so nothing was changed. Try again in a moment.");
  const mode = got.projects.find((p) => p?.id === project)?.roadmap?.mode;
  return mode === undefined || mode === "off" ? refuse(`Project ${project} keeps no roadmap now, so nothing waits for this answer. Nothing was changed.`) : null;
}

/**
 * Change what the project's runs are told, as the store asks it (`roadmap-store.mjs` `decide`): the new answer in, then the old one out.
 * `seen.mayStand` turns true where what is kept may have changed after all (issue #1614): a step was sent and not answered, or one that
 * was made could not be taken back.
 */
const settleBy = (project, replaces, ctx, seen) => async ({ add, drop }) => {
  const settled = ctx.a.fleet.settledAnswers;
  const noted = (got) => { if (got?.mayStand === true) seen.mayStand = true; return got; };
  if (add !== null) {
    const kept = noted(await settled.keepGoalAnswer(project, add, replaces));
    if (kept?.error !== undefined) return kept;
  }
  if (drop === null || drop.id === add?.id) return {};
  const gone = noted(await settled.dropForProject(project, [drop.id]));
  if (gone?.error === undefined) return {};
  if (add !== null && (await settled.dropForProject(project, [add.id]))?.error !== undefined) seen.mayStand = true;
  return gone;
};
/** One change of a decision over that, as the console says it. */
async function decided(project, replaces, ctx, change) {
  const seen = { mayStand: false };
  return outcomeOf(await change(settleBy(project, replaces, ctx, seen)), seen);
}

/** What keeping `entry` takes off the project's settled answers, named: `{ lines, replaces }`, or a refusal where they could not be read. */
async function placeFor(project, entry, ctx, but = []) {
  const list = await Promise.resolve().then(() => ctx.a.fleet.settledAnswers.project(project)).catch(() => ({ unread: true }));
  if (!Array.isArray(list?.settled)) return { ...refuse(`What project ${project} keeps already could not be read, so what this would replace is not known. Nothing was changed.`, 503), state: "valkey" };
  const gone = replacedBy(list.settled, projectEntries([entry], { source: "goal" }));
  const others = gone.filter((g) => !but.includes(g.entry.id));
  return { lines: others.map(goneLine(project)), took: [...new Set(others.map((g) => g.why))], replaces: gone.map((g) => g.entry.id) };
}

/** What the store answered, as the console says it. */
function outcomeOf(out, { mayStand }) {
  if (out?.outcome === "applied") return { ok: true, at: out.entry.at };
  if (out?.unreadable) return { invalid: "Valkey did not answer the write, so this may or may not have happened: read the list again before you try again", partial: true };
  if (out?.outcome === "unkept" && mayStand) return { invalid: "Valkey did not answer the change of the project's settled answers, so the decision was not kept and its runs may or may not get another answer: read both lists again before you try again", partial: true };
  if (out?.outcome === "unkept") return { invalid: out.error === "moved" ? "What the project keeps changed since the preview, and this would take off an answer you were not shown. Nothing was changed: try again." : out.error === "newer" ? LATER : "The project's settled answers could not be written, so nothing was changed. Try again." };
  return { invalid: { moved: MOVED, decided: DECIDED, gone: GONE, newer: LATER, busy: "The roadmap is being written just now, so nothing was changed. Try again in a moment." }[out?.outcome] ?? "The decisions could not be read back, so nothing was changed." };
}

const answer = {
  name: "decision-answer", kind: "decision-answer", paid: false, bulk: false, needs: ["fleet", "roadmap"],
  async preview(body, ctx) {
    const { project, decision, digest, choice, text } = body ?? {};
    if (!isProjectId(project)) return refuse("project must name a project", 400);
    if (typeof decision !== "string" || !DECISION_ID_RE.test(decision)) return refuse("decision must name a decision by its id", 400);
    if (typeof digest !== "string" || !/^[0-9a-f]{16}$/.test(digest)) return refuse("digest must name the decision as you read it", 400);
    const picked = choice !== undefined && choice !== null && choice !== "";
    if (picked && !/^[1-4]$/.test(String(choice))) return refuse("choice must be one of the choices, by its number", 400);
    if (picked && typeof text === "string" && text.trim() !== "") return refuse("Pick a choice or write your own answer, not both", 400);
    const off = keepsRoadmap(project, ctx);
    if (off !== null) return off;
    const got = await decisionsOf(project, ctx);
    if (got.refusal) return got;
    const d = got.row.open.find((e) => e.id === decision);
    if (d === undefined) return got.row.decided.some((e) => e.id === decision && e.stillAsked) ? refuse(DECIDED) : refuse(MOVED);
    if (d.digest !== digest) return refuse(MOVED);
    const own = picked ? { answer: d.choices[Number(choice) - 1]?.label } : ownAnswer(text);
    if (own.answer === undefined) {
      return refuse(own.why === "empty" ? "Pick a choice, or write your own answer. Nothing was changed." : own.why === "long" ? `Your answer is longer than ${DECISION_WORDS_MAX} characters. Nothing was changed.` : own.why === "ask" ? "This is a question, and nothing answers one here: write what you decide. To ask something, start a task. Nothing was changed." : own.why === undefined ? MOVED : `Your answer holds ${own.why}. Nothing was changed.`, 400);
    }
    const now = ctx.now();
    const place = await placeFor(project, settledOfDecision({ id: d.id, question: d.question, answer: own.answer, at: now }), ctx, d.before?.replaces ? [settledOfDecision(d.before).id] : []);
    if (place.refusal) return place;
    return {
      target: project,
      payload: { project, decision, digest, answer: own.answer, way: picked ? "choice" : "words", replaces: place.replaces, took: place.took },
      plan: { project, decision, answer: quoted(own.answer) },
      summary: [
        `Decide ${decision} for ${project}'s goal: ${quoted(own.answer)}`,
        `Asked: ${d.question}`,
        ...(d.before === null ? [] : d.before.replaces ? [`This takes the place of "${quoted(d.before.answer)}", decided on ${dayOf(d.before.at)}`] : [`"${quoted(d.before.answer)}", decided on ${dayOf(d.before.at)}, stays the answer to "${quoted(d.before.question)}"`]),
        `Later runs and reviews of ${project} get this answer, and so does the next roadmap update`,
        ...place.lines,
        "Nothing on the roadmap moves by it",
        "It starts no run and spends nothing",
      ],
    };
  },
  async apply(entry, ctx) {
    const p = entry.payload;
    const off = keepsRoadmap(p.project, ctx);
    if (off !== null) return { invalid: off.refusal };
    return decided(p.project, p.replaces, ctx, (settle) => ctx.a.roadmap.decide(p.project, { id: p.decision, digest: p.digest, answer: p.answer, way: p.way, took: p.took, by: byOf(ctx), settle }));
  },
};

const undo = {
  name: "decision-undo", kind: "decision-undo", paid: false, bulk: false, needs: ["fleet", "roadmap"],
  async preview(body, ctx) {
    const { project, decision, at } = body ?? {};
    if (!isProjectId(project)) return refuse("project must name a project", 400);
    if (typeof decision !== "string" || !DECISION_ID_RE.test(decision)) return refuse("decision must name a decision by its id", 400);
    if (!/^[1-9][0-9]{0,15}$/.test(String(at ?? ""))) return refuse("at must say when it was decided", 400);
    const got = await decisionsOf(project, ctx);
    if (got.refusal) return got;
    const e = got.row.decided.find((one) => one.id === decision && one.at === Number(at));
    if (e === undefined) return refuse(GONE, 404);
    const back = e.before === undefined ? null : settledOfDecision(e.before);
    const place = back === null ? { lines: [], replaces: [] } : await placeFor(project, back, ctx, [settledOfDecision(e).id]);
    if (place.refusal) return place;
    return {
      target: project,
      payload: { project, decision, at: e.at, replaces: place.replaces },
      plan: { project, decision },
      summary: [
        `Take back ${decision} of ${project}'s goal: ${quoted(e.answer)}`,
        `Asked: ${e.question}`,
        e.askedAgain ? "It is asked again already, and stays open" : e.stillAsked ? `It waits for a person again${back === null ? "" : e.beforeHeld ? `, and no job gets an answer to it until a person decides: "${quoted(e.before.answer)}", decided on ${dayOf(e.before.at)}, was given while it was asked otherwise` : `, and until then "${quoted(e.before.answer)}" stands, decided on ${dayOf(e.before.at)}`}` : `The last roadmap update asks it no more, so nobody is asked again${back === null ? "" : `. "${quoted(e.before.answer)}" stands again, decided on ${dayOf(e.before.at)}`}`,
        `Later runs and reviews of ${project} no longer get this answer, nor does the next roadmap update`,
        ...place.lines,
        ...(e.took ?? []).map((why) => TOOK_LINES[why](project)),
        "A run that works now keeps the answers it started with",
      ],
    };
  },
  async apply(entry, ctx) {
    const p = entry.payload;
    return decided(p.project, p.replaces, ctx, (settle) => ctx.a.roadmap.undecide(p.project, { id: p.decision, at: p.at, by: byOf(ctx), settle }));
  },
};

export const DECISION_ACTIONS = [answer, undo];

const DECIDE_AGAIN = "Decide it again: it waits on Home and on the project's Roadmap.";
export const DECISION_WRITE_RULES = Object.freeze({
  "decision-answer": {
    // When it was given is what an Undo names, and only the write knows it.
    fields: ["project", "decision", "digest", "choice", "text"], danger: false, atConfirm: true,
    undo: () => "Take the answer back",
    inverse: (out, _body, result) => (Number.isSafeInteger(result?.at) ? { action: "decision-undo", body: { project: out.payload.project, decision: out.payload.decision, at: result.at } } : null),
    confirmLabel: () => "Decide",
    done: (out) => `${out.plan.decision} is decided: ${out.plan.answer}`,
  },
  "decision-undo": {
    fields: ["project", "decision", "at"], danger: false,
    undo: () => DECIDE_AGAIN,
    inverse: () => null,
    confirmLabel: () => "Take it back",
    done: (out) => `${out.plan.decision} of ${out.plan.project}'s goal is taken back`,
  },
});
