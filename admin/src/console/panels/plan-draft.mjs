/**
 * pi's draft of a goal's tasks on the goal's form (issue #1707, the WorkGoalTasksCalm card, `INT-PLAN-DRAFTS`): the button under the person's goal, with the most it may cost; where one that
 * was asked for stands, in New task's live panel `p-wntc-drafts`; and what is said of the tasks it gave.
 *
 * As a task's draft (task-draft.mjs): THE FORM NEVER CHANGES UNDER THE PERSON WRITING IN IT, and what a model wrote stands in fields a person reads, as text. The tasks come together, once pi
 * is done: a half list would be a plan nobody made.
 */
import { formatMicros } from "@edgehero/pi-dispatch/money";
import { PLAN_DRAFT_WAIT_MS, planDraftMembers } from "@edgehero/pi-dispatch/plan-draft";
import { memberRepo } from "@edgehero/pi-dispatch/roadmap-items";
import { draftMarks } from "@edgehero/pi-dispatch/task-draft";
import { FORGE_WORDS } from "../../new-task-view.mjs";
import { hrefOf } from "../addresses.mjs";
import { html } from "../html.mjs";
import * as ui from "../kit.mjs";
import { canAct, changesOffered, moneyHtml, plural } from "./common.mjs";
import { hrefTo } from "./overview.mjs";
import { TASK_DRAFT_WORDS, WAY, costSaid, offered, shortOf, tile } from "./task-draft.mjs";

const usd = (micros) => `$${formatMicros(micros)}`;
const listed = (words) => (words.length < 2 ? words.join("") : `${words.slice(0, -1).join(", ")} and ${words.at(-1)}`);

export const PLAN_DRAFT_WORDS = Object.freeze({
  ask: "Draft its tasks", again: "Draft its tasks again", own: "Write them yourself", stop: "Stop the draft",
  off: "You write the tasks yourself, which is free. Drafts by pi are turned off here (PI_TASK_DRAFT_COST_USD is 0).",
  unset: "You write the tasks yourself, which is free. pi drafts none now: PI_TASK_DRAFT_COST_USD is no amount a draft can have.",
  kept: "Your goal is kept: write its tasks yourself, or ask again.",
  mine: "with all its tasks",
});
const W = PLAN_DRAFT_WORDS;

/** The draft the form is filled with, or null: one that is done, for the project the form is for. */
export function planDraftShown(g) {
  const d = g?.drafted?.draft ?? null;
  return d?.state === "drafted" && d.project === g.project?.id ? d : null;
}
/** Whether pi could be asked for one here: drafts are on, the cap has room for one with this model, and a repository is there to read. */
const canAsk = (g, view) => offered(g) && g.members.length > 0 && shortOf(g, view) === null;
const askButton = (g, label, primary = false) => html`<button class="${`btn btn--sm${primary ? " btn--primary" : ""}`}" type="submit" form="wgn-ask">${ui.icon("edit", { size: "sm" })}${label}, up to ${usd(g.drafter.capMicros)}</button>`;

/** The form the button sends: the project, the draft whose end the person saw, and the goal and its day as they stand in the goal's own form (`goal-words`, `goal-by`). */
export function planDraftAskForm(g, view) {
  if (!canAsk(g, view)) return null;
  const seen = typeof view.query?.draft === "string" ? view.query.draft : null;
  return html`<form id="wgn-ask" data-action="plan-draft" hidden><input type="hidden" name="project" value="${g.project.id}"><input type="hidden" name="goal" data-type="goal-words"><input type="hidden" name="by" data-type="goal-by">${seen === null ? null : html`<input type="hidden" name="again" value="${seen}">`}</form>`;
}

/** Under the goal: have pi draft its tasks, or write them. While one is on its way or over, its own panel has the button, so it is right however the draft ends. */
export function planDraftOffer(g, view) {
  const named = typeof view.query?.draft === "string";
  const own = html`<a class="btn btn--sm btn--ghost" href="#p-wgn-tasks" data-goal-op="hand">${W.own}</a>`;
  if (!canAsk(g, view) || (named && planDraftShown(g) === null)) return own;
  return html`${named ? askButton(g, W.again) : askButton(g, W.ask, true)}${own}`;
}

/** Under that, before anything is pressed: what pi reads for it and with which model, or why there is none to ask for. */
export function planDraftHint(g, view) {
  if (!offered(g)) return html`<p class="wf-sys__l">${g.drafter?.capMicros === 0 ? W.off : W.unset}</p>`;
  const short = shortOf(g, view);
  if (short !== null) return tile(short.login ? TASK_DRAFT_WORDS.login : TASK_DRAFT_WORDS.short, `${short.why} ${short.way} You can write the tasks yourself, which is free.`, { fix: true, acts: ui.btn({ kind: ["sm"], icon: "chev-r", label: short.open.label, href: hrefTo(view, short.open.page) ?? hrefOf(short.open.page) }) });
  if (planDraftShown(g) !== null) return null;
  const read = planDraftMembers({ members: g.members }).map((m) => memberRepo(m).repo);
  return html`<p class="wf-sys__l">pi reads this goal, and the folders and README of ${read.length > 2 ? `${read.length} repositories` : listed(read)}, with ${g.drafter.provider}/${g.drafter.model}. pi takes no goal that holds a key.</p>`;
}

/** What is said under the tasks pi gave: what a text could do by itself once it is on a forge, what the draft cost, and the person's own tasks where they had some. */
export function planDraftNotes(g) {
  const d = planDraftShown(g);
  if (d === null) return null;
  const rows = d.tasks.flatMap((t, i) => {
    const { mentions, closing } = draftMarks({ title: t.title, body: t.text });
    return [
      closing.length === 0 ? null : { mark: "attention", title: html`Task ${String(i + 1)} says <b>${listed(closing)}</b>`, small: "a pull request that repeats it would close that" },
      mentions.length === 0 ? null : { mark: "attention", title: html`Task ${String(i + 1)} names <b>${listed(mentions)}</b>`, small: `${FORGE_WORDS[memberRepo(t.member).kind]} tells that account once the issue is made` },
    ];
  });
  const cost = Number.isSafeInteger(d.costMicros) ? html`It cost ${moneyHtml(d.costMicros)} of its ${moneyHtml(d.capMicros)} cap.` : html`It may have cost its whole cap, ${moneyHtml(d.capMicros)}.`;
  const mine = ui.lineList([{ mark: "edit", title: "What you wrote is kept", small: W.mine, button: html`<button class="btn btn--sm" type="button" data-goal-op="back">${TASK_DRAFT_WORDS.putBack}</button>` }], { say: true });
  return html`${ui.lineList(rows, { say: true })}${rows.every((row) => row === null) ? null : html`<p class="wf-sys__l">Take out what you do not mean.</p>`}<div data-goal-mine hidden>${mine}</div><p class="wf-sys__l">pi drafted these from the folders and the README of ${listed(d.read.map((m) => memberRepo(m).repo))}, with ${d.provider}/${d.model}. ${cost}</p>`;
}

/** Why one failed, and what that means for the person: the closed words of `PLAN_DRAFT_WHY`. */
const failedSaid = (d) => ({
  cap: d.costMicros === 0 ? ["The cap had no room for a draft", html`One with ${d.provider}/${d.model} could have gone past ${moneyHtml(d.capMicros)}, so none was asked for and nothing was spent.`] : ["The draft stopped at its cap", html`The next step would have gone past ${moneyHtml(d.capMicros)}, and it was not done.`],
  bound: ["The draft was stopped", `${d.provider}/${d.model} was billed more for one call than the most it was weighed at, so nothing more was asked and nothing of it is shown.`],
  budget: ["No room for a draft now", "A limit of the deployment, of the project or of its first repository is reached, so nothing was bought."],
  model: ["pi could not use the model", `${d.provider}/${d.model} may not be used on ${d.host ?? "its machine"}, or did not let it in.`],
  image: ["That machine's job image is too old", `The image on ${d.host ?? "the machine that took it"} is from before drafts of a goal's tasks, so nothing was bought. Rebuild it.`],
  repository: ["No way to the repositories", `${d.host ?? "The machine that took it"} could read none of them, so nothing was bought. Check its account.`],
  changed: ["Not drafted", "The project's repositories changed after you confirmed it, or drafts were turned off. Nothing was bought."],
  "no-draft": ["pi came back without tasks", "What it handed in is no list of tasks, so none of it is shown."],
  // The word for every end that has none of its own: a person's stop is one of them.
  stopped: ["The draft was stopped", d.costMicros === 0 ? "Its container never started, so nothing was spent." : "It ended before it was done."],
}[d.why] ?? ["The draft failed", "It ended before it was done."]);

/** `p-wntc-drafts` on the goal's form: where the draft the address names stands, and the one thing to do next. Empty with none, and above a form that shows it. */
export function planDraftPanel(view) {
  const g = view.data?.goal ?? null;
  const id = view.query?.draft;
  if (typeof id !== "string" || typeof view.query?.plan === "string" || !canAct(view) || !changesOffered(view) || !g?.drafted) return html``;
  const alone = (body) => html`<div class="wf-card">${body}</div>`;
  if (g.drafted.unreadable) return alone(tile("Not known now", "Where pi's draft stands could not be read. The next refresh tries again."));
  const d = g.drafted.draft;
  const again = g.project !== null && canAsk(g, view) ? askButton(g, W.again) : null;
  if (d === null) return alone(tile("This draft is no longer kept", "A draft is kept here for a day. Write the tasks yourself, or ask again.", { acts: again }));
  const stop = html`<form data-action="plan-draft-stop"><input type="hidden" name="draft" value="${d.id}">${ui.btn({ type: "submit", kind: ["sm", "ghost"], icon: "cancel", label: W.stop })}</form>`;
  const at = (mark, title, small, button) => html`<div class="wf-card">${ui.lineList([{ mark, title, small, button }], { say: true })}</div>`;
  const wait = PLAN_DRAFT_WAIT_MS / 60_000;
  // The form may be another project's by now, which the person picked meanwhile.
  const here = g.project?.id === d.project;
  const elsewhere = here ? "" : ` for ${d.project}`;
  const fix = ([title, text]) => {
    const way = WAY[d.why] ?? null;
    return alone(tile(title, html`${text}${costSaid(d)} ${W.kept}`, { fix: true, acts: html`${again}${way === null ? null : ui.btn({ kind: ["sm", "ghost"], icon: way[3], label: way[2], href: hrefTo(view, way[0]) ?? way[1] })}` }));
  };
  return {
    pending: () => at("hourglass", "Waiting for a machine", `One takes it within ${wait} minutes, or nothing is spent. You can go on writing.`, stop),
    running: () => at("edit", `pi is drafting its tasks${elsewhere}`, html`Up to ${usd(d.capMicros)}, about a minute. They come together. You can go on writing.`, stop),
    drafted: () => html`<template data-goal-ready>${at("done", `pi drafted ${plural(d.tasks.length, "task")}${elsewhere}`, "They open in place of what you wrote here, which stays at hand.", html`<a class="btn btn--sm" href="${hrefTo(view, "task-new", { goal: "1", project: d.project, draft: d.id }) ?? `/tasks/new?goal=1&project=${d.project}&draft=${d.id}`}" data-goal-use="${here ? "here" : "elsewhere"}">Use them</a>`)}</template>`,
    failed: () => fix(failedSaid(d)),
    stopped: () => alone(tile("You stopped the draft", `It had not begun, so nothing was spent. ${W.kept}`, { acts: again })),
    expired: () => alone(tile("No machine took it", `None answered within ${wait} minutes, so nothing was spent. ${W.kept}`, { fix: true, acts: again })),
    lost: () => alone(tile("Not known how it ended", `${d.host ?? "Its machine"} took it and said nothing more. Its whole cap, ${usd(d.capMicros)}, counts as spent, and nothing asks again by itself. ${W.kept}`, { fix: true, acts: again })),
  }[d.state]();
}
