/**
 * pi's draft of a task on New task's page (issue #1358 part 2, `DES-TASK-DRAFT`, the WorkNewTask card): the offer under the
 * person's words, with what it may cost and which model the words go to; `p-wn-pi`, where one that was asked for stands; and
 * what the form is filled with once it is there.
 *
 * THE FORM NEVER CHANGES UNDER THE PERSON WRITING IN IT. `p-wn-pi` is a live panel of its own above the form and holds no field:
 * while pi is at it, the form stands as it was and takes a task written by hand. A draft that is done is the form of a new page
 * load, which the browser script does by itself only where nothing was written meanwhile.
 *
 * WHAT A MODEL WROTE IS SHOWN, NEVER TRUSTED: it stands in fields the person reads and edits, as text, and what could tell someone
 * or close something from there is named beside it (`draftMarks`). Nothing is made of it before the person's own Confirm.
 */
import { formatMicros } from "@edgehero/pi-dispatch/money";
import { TASK_DRAFT_WAIT_MS, draftMarks } from "@edgehero/pi-dispatch/task-draft";
import { memberRepo } from "@edgehero/pi-dispatch/roadmap-items";
import { folderLookRefusal } from "../../folder-task-view.mjs";
import { FORGE_WORDS, automationName } from "../../new-task-view.mjs";
import { notionalBoundProviders } from "../../subscription-auth-view.mjs";
import { draftShort, draftShortSaid } from "../../task-draft-view.mjs";
import { html } from "../html.mjs";
import * as ui from "../kit.mjs";
import { canAct, changesOffered, moneyHtml } from "./common.mjs";
import { hrefTo } from "./overview.mjs";

const usd = (micros) => `$${formatMicros(micros)}`;

/** The draft's own words, the card's, exported for the tests. */
export const TASK_DRAFT_WORDS = Object.freeze({
  heading: "2 · pi's draft",
  text: "Text",
  byHand: "Or write the task yourself, which is free.",
  off: "You write the task yourself, which is free. Drafts by pi are turned off here (PI_TASK_DRAFT_COST_USD is 0).",
  unset: "You write the task yourself, which is free. pi drafts none now: PI_TASK_DRAFT_COST_USD is no amount a draft can have.",
  own: "Write it yourself, free",
  short: "The model needs a larger cap",
  kept: "Your words are kept: write the rest yourself, or draft again.",
  mine: "You wrote a title, a text or Done when of your own before this draft came.",
  putBack: "Put mine back",
});

const FIX = html`<span class="mk mk--fix" role="img" aria-label="Needs a fix" title="Needs a fix">${ui.icon("attention", { size: "sm" })}</span>`;
const PLAIN = html`<span class="mk" aria-hidden="true"></span>`;
const RUN = html`<span class="mk mk--run" role="img" aria-label="Working" title="Working">${ui.icon("running", { size: "sm" })}</span>`;
/** The card's tile for a state: what it is, what that means, and the one thing to do next. */
export const tile = (title, text, { fix = false, run = false, acts = null } = {}) => html`<article class="stt">${fix ? FIX : run ? RUN : PLAIN}<div><b>${title}</b><p>${text}</p>${acts === null ? null : html`<div class="tk__acts">${acts}</div>`}</div></article>`;

/** The draft the address names as the newest read has it, or null: where it was not read, or is no longer kept. */
export const draftIn = (view) => view.data?.newTask?.drafted?.draft ?? null;
/** Whether the form is for the draft's own repository or folder, and what that is called. */
const isFor = (nt, d) => (d.folder === undefined ? nt.repository?.member === d.member : nt.folder !== undefined && nt.project?.id === d.project && nt.folder.at === d.folder.at);
const placeOf = (d) => (d.folder === undefined ? memberRepo(d.member)?.repo ?? d.member : `the folder ${d.folder.name}`);
/** The draft the form is filled with, or null: one that is done, on the repository or the folder the form is for. */
export function draftShown(nt) {
  const d = nt?.drafted?.draft ?? null;
  return d?.state === "drafted" && isFor(nt, d) ? d : null;
}
/** What the form is on, for the words of the offer, or null where no draft can be made: nothing is chosen, or no run starts in that folder. */
const onOf = (nt) => (nt.repository ? nt.repository.repo : nt.folder && folderLookRefusal(nt.look) === null ? `the folder ${nt.folder.name}` : null);

/** The button that asks for one. It belongs to the form `draftAsk` draws, so it stands wherever the page needs it. */
const askButton = (label, capMicros) => html`<button class="btn btn--sm" type="submit" form="wn-ask">${ui.icon("edit", { size: "sm" })}${label}, up to ${usd(capMicros)}</button>`;
const offered = (nt) => Number.isSafeInteger(nt?.drafter?.capMicros) && nt.drafter.capMicros > 0;
/** Why the deployment's model can write no draft inside the cap, two sentences, or null where it can or nothing is known against it. */
function shortOf(nt, view) {
  const { needsMicros } = nt.drafter;
  if (!offered(nt) || !draftShort(nt.drafter, needsMicros, notionalBoundProviders(view.data?.snapshot?.subscriptionAuth, { now: view.now }))) return null;
  return draftShortSaid(nt.drafter, needsMicros);
}

/**
 * The form a Draft button sends: the repository or the folder, the draft whose end the person saw, and the words, which the browser script
 * takes from the box as they stand there (`nt-words`). Apart from the task's own form, since it asks for something else, and before it, so its
 * preview opens above the words.
 */
export function draftAsk(nt, view) {
  if (!offered(nt) || onOf(nt) === null || shortOf(nt, view) !== null) return null;
  const place = nt.repository ? html`<input type="hidden" name="repository" value="${nt.repository.member}">` : html`<input type="hidden" name="folder" value="${String(nt.folder.at)}" data-type="int">`;
  const seen = typeof view.query?.draft === "string" ? view.query.draft : null;
  return html`<form id="wn-ask" data-action="task-draft" data-nt-ask hidden><input type="hidden" name="project" value="${nt.project.id}">${place}<input type="hidden" name="words" data-type="nt-words">${seen === null ? null : html`<input type="hidden" name="again" value="${seen}">`}</form>`;
}

/** Under the words: what pi may do with them, what that may cost and where they go, said before anything is pressed. */
export function draftOffer(nt, view) {
  const on = onOf(nt);
  if (on === null) return null;
  if (!offered(nt)) return html`<p class="wf-hint">${nt?.drafter?.capMicros === 0 ? TASK_DRAFT_WORDS.off : TASK_DRAFT_WORDS.unset}</p>`;
  const { capMicros, provider, model } = nt.drafter;
  const short = shortOf(nt, view);
  if (short !== null) return tile(TASK_DRAFT_WORDS.short, `${short.join(" ")} ${TASK_DRAFT_WORDS.byHand}`, { acts: ui.btn({ kind: ["sm", "ghost"], icon: "chev-r", label: "Open Settings", href: hrefTo(view, "settings") ?? "/settings" }) });
  const shown = draftShown(nt);
  // While one is on its way or over, its own panel has the button, so it is right however the draft ends.
  const first = typeof view.query?.draft !== "string";
  const acts = first ? askButton("Draft it", capMicros) : shown === null ? null : html`${askButton("Draft again", capMicros)}<a class="btn btn--sm btn--ghost" href="${hrefTo(view, "task-new", { project: nt.project.id, ...(nt.repository ? { repository: nt.repository.member } : { folder: nt.folder.at + 1 }) }) ?? "/tasks/new"}" data-nt-own>${TASK_DRAFT_WORDS.own}</a>`;
  return html`${acts === null ? null : html`<div class="tk__acts">${acts}</div>`}<p class="wf-hint">pi reads only what you write here and ${nt.repository ? html`${on}'s code` : `the last commit of ${on}`}, with <span class="wf-mono">${provider}/${model}</span>. It drafts; you decide. A draft has a small cap of its own, ${moneyHtml(capMicros)}, apart from the task's limit. ${shown === null ? TASK_DRAFT_WORDS.byHand : null}</p>`;
}

/** What the form is filled with: the draft's own fields, or a task by hand, whose words are the person's where they asked for a draft. */
export function draftFields(nt) {
  const d = nt?.drafted?.draft ?? null;
  const shown = draftShown(nt);
  return shown === null ? { words: d?.words ?? "", title: "", body: null, doneWhen: "" } : { words: shown.words, title: shown.title, body: shown.body, doneWhen: shown.doneWhen.join("\n") };
}

/**
 * pi's word on the automation, right under it: that it is the one it suggested, that the person picked another or set their options for
 * it, or, where nothing is picked, why (`nt.unplaced`): pi found none that fits, or the one it found is another by now.
 */
export function draftPlaced(nt) {
  const d = draftShown(nt);
  if (d === null) return null;
  const { automation: picked } = nt;
  const same = (a) => d.automation !== undefined && a.index === d.automation.index && a.digest === d.automation.digest;
  if (picked === null) {
    if (nt.unplaced !== true) return null;
    return d.automation === undefined
      ? tile("pi found no automation for it", `None of ${nt.project.id}'s fits this work, as pi reads it. Pick one and Create task starts it, or only open the issue.`, { fix: true })
      : tile("The automation pi picked changed since", "So none is picked for you. Pick one and Create task starts it, or only open the issue.", { fix: true });
  }
  const other = nt.automations.find((a) => same(a) && a.not === null);
  // Nobody picked it: it is the one the options in the form are for, and the line goes with them.
  if (nt.optionsFor === true && !same(picked)) return html`<p class="wf-hint" data-nt-when="own">Your options are for this one.${other === undefined ? null : ` pi suggested ${automationName(other)}.`}</p>`;
  return html`<p class="wf-hint">${same(picked) ? "pi suggested this automation." : other !== undefined ? `You picked this one. pi suggested ${automationName(other)}.` : d.automation === undefined ? "You picked this one. pi found none that fits." : "You picked this one. The one pi suggested changed since."}</p>`;
}

/** The phrases of one kind, each bold; the browser script draws them again as the person takes them out (`data-nt-marks`). */
const marked = (words) => html`<span data-nt-marks="${JSON.stringify(words)}">${words.map((w, i) => html`${i === 0 ? null : i === words.length - 1 ? " and " : ", "}<b>${w}</b>`)}</span>`;

/** Beside a draft: what its text could do by itself, what it cost, and the person's own. */
export function draftNotes(nt) {
  const d = draftShown(nt);
  if (d === null) return null;
  // On a folder no forge reads its text, so nothing is told or closed from it.
  const { mentions, closing } = d.folder === undefined ? draftMarks(d) : { mentions: [], closing: [] };
  const cost = Number.isSafeInteger(d.costMicros) ? html`It cost ${moneyHtml(d.costMicros)} of its ${moneyHtml(d.capMicros)} cap.` : html`It may have cost its whole cap, ${moneyHtml(d.capMicros)}.`;
  // Files that hold secrets by their name are never read, and a key's shape is taken out of the rest: said as that, not what or where.
  const held = d.heldBack === true ? html` What looks like a key in ${placeOf(d)} was kept from pi.` : null;
  return html`${closing.length === 0 ? null : html`<div data-nt-mark>${tile(html`It says ${marked(closing)}`, "A pull request that repeats it would close that once it is merged. Take it out if you do not mean it.", { fix: true })}</div>`}${mentions.length === 0 ? null : html`<div data-nt-mark>${tile(html`It names ${marked(mentions)}`, `${FORGE_WORDS[nt.repository.kind]} tells an account that is named, once the issue is made. Take it out if you do not mean it.`, { fix: true })}</div>`}<p class="wf-hint" data-nt-cost>${cost}${held} Change what you like: nothing is made before you create it.</p><div data-nt-mine hidden>${tile("What you wrote is kept", TASK_DRAFT_WORDS.mine, { acts: html`<button class="btn btn--sm" type="button" data-nt-put-back>${TASK_DRAFT_WORDS.putBack}</button>` })}</div>`;
}

/** Why one failed, and what that means for the person: the closed words of `TASK_DRAFT_WHY`. */
const failedSaid = (d) => ({
  cap: d.costMicros === 0 ? ["The cap had no room for a draft", html`One with ${d.provider}/${d.model} could have gone past ${moneyHtml(d.capMicros)}, so none was asked for and nothing was spent.`] : ["The draft stopped at its cap", html`The next step would have gone past ${moneyHtml(d.capMicros)}, and it was not done.`],
  bound: ["The draft was stopped", html`${d.provider}/${d.model} was billed more for one call than the most it was weighed at, so nothing more was asked and nothing of it is shown.`],
  budget: ["No room for a draft now", `A limit of the deployment, of the project or of the ${d.folder === undefined ? "repository" : "folder"} is reached, so nothing was bought.`],
  model: ["pi could not use the model", `${d.provider}/${d.model} may not be used on ${d.host ?? "its machine"}, or did not let it in.`],
  image: ["That machine's job image is too old", `The image on ${d.host ?? "the machine that took it"} is from before drafts, so nothing was bought. Rebuild it.`],
  repository: d.folder !== undefined ? ["No last commit to draft from", `${d.host ?? "The machine that took it"} found none of ${placeOf(d)} that it can read, or starts nothing there, so nothing was bought.`] : ["No way to the repository", `${d.host ?? "The machine that took it"} could not fetch ${memberRepo(d.member)?.repo ?? d.member}, so nothing was bought. Check its account.`],
  changed: ["Not drafted", `The ${d.folder === undefined ? "repository" : "folder"} left the project after you confirmed it, or drafts were turned off. Nothing was bought.`],
  secret: ["Your words hold a key", "A key or a token stands in them, so they were sent nowhere and nothing was bought. Take it out first."],
  "no-draft": ["pi came back without a draft", "What it handed in is no draft, so none of it is shown."],
  stopped: ["The draft was stopped", d.costMicros === 0 ? "Its container never started, so nothing was spent." : "It ended before it was done."],
}[d.why] ?? ["The draft failed", "It ended before it was done."]);

/** What an ended draft cost, where that is known: the worker's own number, else the whole cap that was held. */
const costSaid = (d) => (d.costMicros === 0 ? null : Number.isSafeInteger(d.costMicros) ? html` It cost ${moneyHtml(d.costMicros)}.` : html` Its whole cap, ${moneyHtml(d.capMicros)}, counts as spent.`);
/** Where the way out is, for a reason whose fix has a page. */
const WAY = Object.freeze({ repository: ["connections", "/settings/connections", "Open Connections", "chev-r"], model: ["connections", "/settings/connections", "Open Connections", "chev-r"], image: ["fleet", "/fleet", "Open Fleet", "fleet"] });

/**
 * `p-wn-pi`: where the draft the address names stands, and the one thing to do next. Empty with no draft, and above a form that
 * shows it. That one is ready is for a form that does not show it yet, which the stream cannot tell apart from here, so it waits
 * in a template the browser script draws from (`data-nt-ready`).
 */
export function taskDraftPanel(view) {
  const nt = view.data?.newTask ?? null;
  const id = view.query?.draft;
  if (typeof id !== "string" || typeof view.query?.ask === "string" || view.query?.goal === true || !canAct(view) || !changesOffered(view) || !nt?.drafted) return html``;
  const { drafted } = nt;
  if (drafted.unreadable) return tile("Not known now", "Where pi's draft stands could not be read. The next refresh tries again.");
  const d = drafted.draft;
  const again = offered(nt) && shortOf(nt, view) === null ? askButton("Draft again", nt.drafter.capMicros) : null;
  if (d === null) return tile("This draft is no longer kept", "A draft is kept here for a day. Write the task yourself, or draft it again.", { acts: again });
  const stop = html`<form data-action="task-draft-stop"><input type="hidden" name="draft" value="${d.id}">${ui.btn({ type: "submit", kind: ["sm", "ghost"], icon: "cancel", label: "Stop the draft" })}</form>`;
  const wait = TASK_DRAFT_WAIT_MS / 60_000;
  const fix = (title, text) => {
    const way = d.folder !== undefined && d.why === "repository" ? null : WAY[d.why] ?? null;
    return tile(title, html`${text}${costSaid(d)} ${TASK_DRAFT_WORDS.kept}`, { fix: true, acts: html`${again}${way === null ? null : ui.btn({ kind: ["sm", "ghost"], icon: way[3], label: way[2], href: hrefTo(view, way[0]) ?? way[1] })}` });
  };
  // The form may be another repository's by now, which the person picked meanwhile.
  const elsewhere = isFor(nt, d) ? "" : ` for ${placeOf(d)}`;
  const machine = d.folder === undefined ? "a machine" : "the machine that has the folder";
  return {
    pending: () => tile(`Waiting for ${machine}`, `${d.folder === undefined ? "One" : "It"} takes it within ${wait} minutes, or nothing is spent. You can write it yourself meanwhile.`, { acts: stop }),
    running: () => tile(`pi is drafting${elsewhere}`, html`Up to ${moneyHtml(d.capMicros)}, about half a minute. You can write it yourself meanwhile.`, { run: true, acts: stop }),
    drafted: () => html`<template data-nt-ready>${tile(`pi's draft${elsewhere} is ready`, "It opens in place of what you wrote here, which stays at hand.", { acts: html`<a class="btn btn--sm" href="${hrefTo(view, "task-new", { draft: d.id }) ?? `/tasks/new?draft=${d.id}`}" data-nt-use="${elsewhere === "" ? "here" : "elsewhere"}">Use pi's draft</a>` })}</template>`,
    failed: () => fix(...failedSaid(d)),
    stopped: () => tile("You stopped the draft", `It had not begun, so nothing was spent. ${TASK_DRAFT_WORDS.kept}`, { acts: again }),
    expired: () => tile("No machine took it", `${d.folder === undefined ? "None" : "None that has the folder"} answered within ${wait} minutes, so nothing was spent. ${TASK_DRAFT_WORDS.kept}`, { fix: true, acts: again }),
    lost: () => tile("Not known how it ended", `${d.host ?? "Its machine"} took it and said nothing more. Its whole cap, ${usd(d.capMicros)}, counts as spent, and nothing asks again by itself. ${TASK_DRAFT_WORDS.kept}`, { fix: true, acts: again }),
  }[d.state]();
}
