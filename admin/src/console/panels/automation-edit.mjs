/**
 * What an automation's Edit tab (`automation-edit-calm.mjs`) and New automation (`automation-new-calm.mjs`) share: their words, what a draft
 * may fill, which settings a kind can have, and what still stops a run with No limit.
 *
 *     p-wae-change   on the Edit tab, where the change of a watch rule's form and of an after-merge form opens.
 */
import { FOLLOW_UP_TRIES_MAX } from "@edgehero/pi-dispatch/follow-up";
import { protectedChangeOff } from "@edgehero/pi-dispatch/protected-change-forges";
import { NO_LIMIT_WORDS, noLimitFacts, noLimitStopItems } from "../../no-limit-words.mjs";
import { deploymentCapOf } from "../../trigger-gets-view.mjs";
import { FORM_DRAFT_KEYS, formDraftRefusal } from "../../watch-learn-forms.mjs";
import { html } from "../html.mjs";
import { automationOf, automationRowMissing, wfCard } from "./automation-page.mjs";
import { canAct, changesOffered } from "./common.mjs";

/** The words both pages use, and those the docs and the tests hold them to. */
export const EDIT_WORDS = Object.freeze({
  // Issues #1316, #1317, #1328: what its jobs are told of their project, what they may propose for it, and whose health issues it repairs.
  told: "Told what the project knows",
  notes: "May propose notes",
  views: "May propose a view",
  repairs: "Repairs health targets of",
  // Issue #1567: where a question's sandbox waits, and what it holds meanwhile.
  asks: "Stop and ask a person",
  pauseHours: "Hours its sandbox waits",
  pauseHint: "1 to 24. Its sandbox pauses when pi asks: it holds no slot, and it keeps its memory and what it was given until then; a GitHub App's token and a model relay's end as it pauses. Empty ends the run at its question.",
  giveBack: "Given back while it waits",
  giveBackHint: "the locks above that only make jobs take turns. A lock it keeps is freed after 15 minutes, with its sandbox closed.",
  changeTitle: "The change",
  changeSub: "one Confirm",
  changeHere: "Preview the change: each change stands here in words, each widening on its own line, then its lines in the file, before one Confirm.",
  noScript: "Changing an automation needs JavaScript: each change is counted and previewed here before it is written.",
  name: "A name is yours to leave out: without one the page reads its skill and its row.",
  startsStay: "What starts it stays as it is here: another kind, another label or another schedule is a new automation. Add that one, then delete this one under History.",
  // Issue #1568: how often a task may go back to pi, chosen as it is made; the rest of its follow-ups is on its Edit tab.
  roundsNew: `1 to ${FOLLOW_UP_TRIES_MAX}, for checks, conflicts and findings together. Then you say how the task ends`,
  reviewAfter: "A review runs once a head's checks passed, or, with no checks, after two looks. It merges nothing. What it finds beside Done means becomes an issue of its own.",
  agent: "An agent may propose its skill, venue, model, turns, size and run options with dispatch_trigger_edit, and a person confirms each. Not shown: what no dispatch_* tool reads.",
  sentenceLead: "Draft this automation, as New automation's fields, and propose it: ",
  broken: "The worker refuses this triggers file as it stands. A change here is judged over the whole file, so it is refused unless it mends it; pi-dispatch doctor says why.",
  // A server some machine lacks or has off: the mark is short, and which machines stands in the line under it, which wraps (#1359).
  notEvery: "Not on every machine",
  needsSignIn: "Needs a sign-in",
  linked: "From a link's fields: they are filled in, and every one is yours to change. Nothing is saved until you confirm it.",
  drafted: "From the Assistant's proposal: its fields are filled in, and every one is yours to change. Nothing is saved until you confirm it.",
  offText: "No Assistant is set up here, so you fill in the lines below yourself.",
  setUp: "Set up the Assistant",
  newChangeTitle: "The change",
  // Issue #1359 row 6: a watch's and a learning automation's form previews here too, and its Undo puts the file back as it was.
  newFormFoot: "You read the change here first, with its lines in the file, and confirm it. Undo puts them back.",
  save: "Save automation",
  pasteFoot: "Its lines, as the file holds one automation: the preview says each part in words before anything is saved, and what it cannot read stands under the box.",
  reachOpen: "Open Fleet > Network",
  labelsText: "Any machine that runs its venue takes its jobs. Name the labels one must hold on its Edit tab, once it is saved.",
  labelsNone: "No live machine says it holds a label.",
  restart: "A first GitHub automation takes webhooks only after the receiver restarts, since it arms GitHub when it starts.",
  alwaysLink: "Add an always-on automation",
  readOnly: "This console is read-only, so New automation is not drawn.",
  // Issue #1359 row 6: the line under a change's title, where the address names a source or a learning automation.
  changeLine: "Change it in its form; you see the change before it is saved.",
});

/** The kinds New automation starts from, each at its own address (`?starts=`). */
export const NEW_KINDS = Object.freeze([["forge", "On the forge"], ["phrase", "Someone writes a phrase"], ["schedule", "On a schedule"], ["merge", "After a merge"], ["always", "Always on"], ["watch", "Watch something"], ["learning", "Learning"], ["json", "Paste it as JSON"]]);
/**
 * What a draft may fill (issue #1359, the owner's decision 2): the fields the add takes (`TRIGGER_ADD_FIELDS`, every kind's, which a
 * test holds this to). The Assistant's proposal of a new automation opens this page with them (`?draft=`, the card's `fillHrefOf`);
 * a field only a person sets is never in one.
 */
export const DRAFT_FIELDS = Object.freeze(["kind", "forge", "labels", "any", "phrase", "action", "reviewState", "number", "once", "repository", "id", "pattern", "folder", "task", "flow", "model", "provider", "maxTurns", "memory", "cpus", "backend", "progress", "statusComment", "steer", "recover"]);
/**
 * Issue #1359 row 6: what a draft of a watch or a learning automation may fill, the boxes of its form (`watch-learn-forms.mjs`) but
 * the digests, which only a page that drew the file's values carries. A draft never names a value the file holds.
 */
export const FORM_DRAFT_FIELDS = Object.freeze({ watch: Object.freeze(["kind", ...FORM_DRAFT_KEYS.watch]), learning: Object.freeze(["kind", ...FORM_DRAFT_KEYS.learning]) });

/** A draft as the address carries it, parsed: a frozen object of its kind's fields with plain values, or null for anything else. */
export function draftOf(raw) {
  if (raw === null || typeof raw !== "object" || Array.isArray(raw)) return null;
  const word = (v, max) => typeof v === "string" && v.length <= max;
  const plainValue = (v) => word(v, 2000) || typeof v === "boolean" || Number.isSafeInteger(v) || (Array.isArray(v) && v.length <= 32 && v.every((w) => word(w, 200)));
  const takes = Object.hasOwn(FORM_DRAFT_FIELDS, raw.kind) ? FORM_DRAFT_FIELDS[raw.kind] : DRAFT_FIELDS;
  for (const [key, value] of Object.entries(raw)) if (!takes.includes(key) || !plainValue(value)) return null;
  // A watch's draft names a secret by its variable alone, as the Assistant's card is held to (`formDraftRefusal`).
  if (Object.hasOwn(FORM_DRAFT_FIELDS, raw.kind) && formDraftRefusal(raw.kind, Object.fromEntries(Object.entries(raw).filter(([k]) => k !== "kind"))) !== null) return null;
  return Object.freeze({ ...raw });
}

/** Where the preview of a watch rule's form and of an after-merge form opens on the Edit tab (`data-slot-to`). */
export const EDIT_CHANGE_AT = "wae-change-at";
/** Where New automation's previews open, its own form's and the watch and learning forms' (`p-wae-preview`). */
export const NEW_CHANGE_AT = "wae-new-at";

const note = (words) => html`<p class="wf-sys__l">${words}</p>`;

// ---- the Edit tab ------------------------------------------------------------------------------------------------------------

/** Whether a person may change it here: an operator, on a console that takes changes, over the entry the page drew. */
export const mayEdit = (view) => canAct(view) && changesOffered(view) && Number.isSafeInteger(view?.query?.index) && typeof view?.data?.triggerGets?.pageDigest === "string";

/**
 * What the deployment says of its limits, from the editor's read of the settings and `.env` (`readTriggerEditor`). `capKnown` is false too where
 * a cap is written that is no amount: the worker refuses to start on it, so no page may read it as no limit.
 */
export function deploymentLimits(view) {
  const d = view?.data?.triggerEditor?.defaults ?? {};
  const facts = view?.data?.triggerEditor?.limits ?? noLimitFacts({}, {});
  const known = view?.data?.triggerEditor?.limits !== undefined;
  return { known, capKnown: known && facts.capUsd !== undefined, turns: d.maxTurns ?? 30, cap: deploymentCapOf(d.maxCostUsd), facts };
}

/** What a page says in place of the deployment's limits where they were not read: never that there is none. */
export const LIMITS_UNREAD = "The deployment's limits could not be read, so what stops a run is not known here.";

/** What still stops a run, the card's list under Limits. */
export function stopsList(view, own = {}) {
  if (view?.data?.triggerEditor?.limits === undefined) return html`<p class="wf-hint">${LIMITS_UNREAD}</p>`;
  return html`<h3 class="wf-h4">${NO_LIMIT_WORDS.stopsTitle}</h3><ul class="ny__list">${noLimitStopItems(deploymentLimits(view).facts, own).map(([b, rest]) => html`<li><b>${b}</b>: ${rest}</li>`)}</ul>`;
}

/**
 * Why this automation can have no review of its own (`run.review`, issue #1310), in words, or null where it can: only a run that
 * pushes a branch of its own, whose pull request the worker finds again, is reviewed. The loader's own rule (review-stage.mjs).
 */
export function reviewNotOffered(t) {
  if (typeof t?.command === "string") return "a command's jobs open no pull request of their own";
  if (!["label", "issue", "cron"].includes(t?.type)) return "only an issue's label, its close, or a schedule on a repository opens a pull request of its own";
  if (t.type === "cron" && typeof t.repository !== "string") return "a schedule in a folder opens no pull request";
  if (t.runKind === "local") return "a run in a folder opens no pull request";
  if (Number.isSafeInteger(t.replicas) && t.replicas > 1) return "each replica opens a pull request of its own";
  return null;
}

/**
 * Why it can have none of one of the four, in words, or null where it can: the loader's own refusals (`validateKnowledgeFlags`,
 * `validateHealthRepair`), and what a command, which has no model, can do nothing with.
 */
export function knowsNotOffered(t, key) {
  if (typeof t?.command === "string") return key === "healthRepair" ? "a command's jobs repair no issue" : key === "knowledge" ? "a command has nobody to tell" : "a command's jobs have nobody to propose one";
  if (key !== "healthRepair") return null;
  if (t?.type !== "label") return "only an issue's label starts a repair";
  return Number.isSafeInteger(t.replicas) && t.replicas > 1 ? "a repair is one run for one issue, and this one starts several" : null;
}

/** What one approval gate does, at the only place of the console that sets `run.gates` (issue #1571). It says it is off as long as the worker refuses it. */
export const gatesSay = (off = protectedChangeOff("github")) => `run.gates takes ["protected-change"]: pi may then propose lines for a workflow file, a review rule or AGENTS.md, and a person approves them on the task's page. It needs run.resume${off === null ? ", and the merge App needs Workflows: Read and write on GitHub for a workflow file." : `. ${off[0].toUpperCase()}${off.slice(1)}.`}`;

/** `p-wae-change`: where the change of a watch rule's form and of an after-merge form opens, and its one Confirm. */
export function editChange(view) {
  const t = automationOf(view);
  if (!["watch", "after_merge"].includes(t?.type) || !canAct(view) || !changesOffered(view) || automationRowMissing(view)) return null;
  return wfCard({ title: EDIT_WORDS.changeTitle, sub: EDIT_WORDS.changeSub, body: html`${note(EDIT_WORDS.changeHere)}<div id="${EDIT_CHANGE_AT}"></div>` });
}
