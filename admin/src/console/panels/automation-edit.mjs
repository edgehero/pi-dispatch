/**
 * New automation and an automation's Edit tab (issue #1359, the WorkAutomationEdit card; #1456's No limit): every part a line with
 * what it holds and Change, which opens it in place, then the change in words beside them before one Confirm.
 *
 *   Edit  `/automation/triggers/<row>/edit`
 *     p-wae-it       the automation's parts: Called, Starts when, Runs, Limits, Its chain, Follow-ups, When it asks, Its jobs get,
 *                    and the bar that counts what is changed and not written yet, with Preview the change and Discard;
 *     p-wae-change   the change: where its preview opens, each change in words, each widening on its own line, when it takes
 *                    effect, what a host's own copy keeps, the job in line it refuses, Undo "as it was", its lines folded;
 *     p-wae-who      an agent token's page: what it may propose, and the nine fields only a person sets, out of every tool's reach.
 *   New   `/automation/triggers/new`, `?starts=forge|schedule|always|watch|learning`
 *     p-wae-sentence the sentence the Assistant reads (`data-chat-say`), whose proposal fills nothing by itself; with no Assistant
 *                    set up, `p-wae-sentence-off` stands in its place and the form is filled by hand;
 *     p-wae-parts    the parts of a new one, by kind: what starts it, what it runs, its limits with No limit;
 *     p-wae-preview  the change: Save automation, whose preview says it in words with the per-run reserve and Undo;
 *     p-wae-paste    lines pasted as JSON, a Delete's among them, previewed as they are;
 *     p-wae-reach          where its hosts are added: on New automation a way to them, on Edit the list (network-parts.mjs).
 *     p-wae-labels         the labels its machines can hold, and where one is required (issue #1321).
 *
 * ONE FORM, ONE CONFIRM. The Edit tab's parts are one form (`trigger-environment-edit`, the person's planner over
 * `planTriggerEditCore`), which carries the digest of the entry the page drew (`pageDigest`), so a page out of date is refused at
 * the preview. Follow-ups, When it asks and the job image, skills folder and locks keep forms of their own, each judged on its own,
 * so they stand after the one form and its bar: a form holds no other. A refusal is said under the control it names (`field`) and
 * ends "Nothing was changed.". REJECTED: the parts around the form, owned by its id (a `form` attribute), which let those three
 * stand in the card's order but left the browser's own reset and lookups blind to them.
 *
 * WHO MAY. A person sets every field here. A viewer and a read-only console read the tab as Settings: Every field and Who and what
 * it trusts, below, with nothing to change. An agent token changes nothing here: it may propose a skill, a venue, a model, turns and
 * the four run options through `dispatch_trigger_edit`, which a person confirms.
 */
import { FOLLOW_UP_TRIES, FOLLOW_UP_TRIES_MAX } from "@edgehero/pi-dispatch/follow-up";
import { BACKENDS } from "@edgehero/pi-dispatch/backends";
import { PR_ACTIONS } from "@edgehero/pi-dispatch/triggers";
import { AUTOMATION_NAME_MAX } from "@edgehero/pi-dispatch/automation-name";
import { NO_LIMIT_WORDS, capText, isNoLimit, noLimitFacts, noLimitStopItems, turnLimitText } from "../../no-limit-words.mjs";
import { RUN_OPTION_WORDS } from "../../trigger-edit-core.mjs";
import { jobSizeShown } from "../../trigger-list.mjs";
import { triggerWhoMayFire } from "../../trigger-policy.mjs";
import { TRIGGER_RECIPES } from "../../trigger-recipes.mjs";
import { VENUE_LABEL, docsHref, listed } from "../../words.mjs";
import { hrefOf } from "../addresses.mjs";
import { html } from "../html.mjs";
import { poolTitleOf } from "../../pool-names.mjs";
import { reviewOfRow } from "../pool-named.mjs";
import * as ui from "../kit.mjs";
import { foldHtml } from "../needs-you.mjs";
import { AUTOMATION_LOGIN_WORDS, automationCreditLine, automationLoginPart } from "./automation-login.mjs";
import { automationOf, automationRowMissing, automationTitle, props, tile, wfCard } from "./automation-page.mjs";
import { doesHtml, startsHtml } from "./automation.mjs";
import { canAct, changesOffered, noChangeText, plural, shownPath } from "./common.mjs";
import { listedResidentsOf } from "./residents.mjs";
import { getsOf } from "./trigger-gets.mjs";
import { TRIGGER_GETS_WORDS as W_GETS, deploymentCapOf } from "../../trigger-gets-view.mjs";
import { followUpLine, triggerFollowUpForm } from "./trigger-follow.mjs";
import { triggerCouncilPart } from "./trigger-council.mjs";
import { protectedChangeOff } from "@edgehero/pi-dispatch/protected-change-forges";
import { BUNDLE_UNREAD, FORGE_NONE_HINT, FORGE_UNREAD_HINT, KIND_STAYS_TEXT, OTHER_PERSON_KEYS, labelsHeldHint } from "./trigger.mjs";
import { labelsHeld } from "../trigger-sandbox.mjs";
import { triggerBundleOf } from "../../read-model.mjs";
import { wordsHtml } from "./loaded-parts.mjs";
import { FORM_DRAFT_KEYS, formDraftRefusal } from "../../watch-learn-forms.mjs";
import { WATCH_LEARN_WORDS } from "./automation-watch-learn.mjs";
import { MAIN_FORM_WORDS } from "./automation-main.mjs";
import { grantPart } from "./automation-merging.mjs";

/** The card's own words, for the ledger, the docs and the tests. */
export const EDIT_WORDS = Object.freeze({
  // Issues #1316, #1317, #1328: what its jobs are told of their project, what they may propose for it, and whose health issues it repairs.
  knowsTitle: "What it knows and proposes",
  told: "Told what the project knows",
  toldSub: "run.knowledge: its standing answers, as data. A review, a follow-up's draft, a council and a task on a folder are never told",
  notes: "May propose notes",
  notesSub: "run.proposeNotes: up to 3 a run; nothing reads one until a person adopts it. It needs a job image that has the tool",
  views: "May propose a view",
  viewsSub: "run.proposeViews: one a run, drawn by the console; it shows nothing until a person adopts it. It needs a job image that has the tool",
  repairs: "Repairs health targets of",
  repairsHint: "run.healthRepair: recorded, and nothing is started yet. Its own label is what starts it",
  knowsProject: "Only a job of a project has any of these. A run on a pull request from another repository is told nothing and proposes no note.",
  // Issue #1567: where a question's sandbox waits, and what it holds meanwhile.
  asks: "Stop and ask a person",
  pauseHours: "Hours its sandbox waits",
  pauseHint: "1 to 24. Its sandbox pauses when pi asks: it holds no slot, and it keeps its memory and what it was given until then; a GitHub App's token and a model relay's end as it pauses. Empty ends the run at its question.",
  pauseOff: "It does not stop to ask, so no sandbox waits. Set run.awaitInput under Another field first.",
  giveBack: "Given back while it waits",
  giveBackHint: "the locks above that only make jobs take turns. A lock it keeps is freed after 15 minutes, with its sandbox closed.",
  help: Object.freeze({ what: "Its parts", body: "Each part says what it holds. Change opens it in place, and only what you change is open. Nothing is written until you preview the change and confirm it; Undo puts the fields back as they were.", docs: "docs/console.md#an-automations-edit-tab" }),
  open: "only what you change is open",
  barOne: "1 change, not written yet:",
  barMany: "{n} changes, not written yet:",
  preview: "Preview the change",
  discard: "Discard",
  changeTitle: "The change",
  changeSub: "one Confirm",
  changeHere: "Preview the change: each change stands here in words, each widening on its own line, then its lines in the file, before one Confirm.",
  noScript: "Changing an automation needs JavaScript: each change is counted and previewed here before it is written.",
  name: "A name is yours to leave out: without one the page reads its skill and its row.",
  // Issue #1610: its jobs' own size, beside its limits: a run above it is ended, as at any other limit.
  sizeTitle: "Room on its machine",
  sizeMemory: "such as 512m or 6g. Empty takes its project's, or the deployment's",
  sizeCpus: "from 0.25, at most two decimals. Empty takes its project's, or the deployment's",
  sizeNote: "Each job holds this much of its machine while it runs. A change counts for jobs in line too. A job that needs more memory is ended, and what it spent is spent.",
  startsStay: "What starts it stays as it is here: another kind, another label or another schedule is a new automation. Add that one, then delete this one under History.",
  // Issue #1310: Its chain, with its own review switched here (run.review), a person's field.
  reviewedBy: "a skill of the default branch, never the change's own",
  reviewCarries: "it carries this automation's model, venue and time limits; no packages, no keys, no forge token",
  // Issue #1568: how often a task may go back to pi, chosen as it is made; the rest of its follow-ups is on its Edit tab.
  repairNew: "a pull request that goes red, stops merging or is rejected goes back to pi in the same session, for an issue's label only",
  roundsNew: `1 to ${FOLLOW_UP_TRIES_MAX}, for checks, conflicts and findings together. Then you say how the task ends`,
  reviewAfter: "A review runs once a head's checks passed, or, with no checks, after two looks. It merges nothing. What it finds beside Done means becomes an issue of its own.",
  reviewGrant: "Under a merge grant its review is this one, once a head: it is set with the grant, on its Merging tab.",
  howMany: "How many run at a time is its project's to say, under the project's Settings.",
  // Issue #1359 row 6: a watch rule's tab is its watch form (`p-wae-watch`), which says this of the source it shares.
  watch: WATCH_LEARN_WORDS.sourceShared,
  command: "A command's jobs run the command in its folder on its machine: its fields are set by hand in the file.",
  agentTitle: "Who may",
  agent: "An agent token may propose a skill, a venue, a model, turns, a job's size and the four run options through dispatch_trigger_edit; a person confirms each. Anything else is refused as a person's.",
  agentFields: "Out of every dispatch_* tool's reach: its dollar and list-price limits, its models, pool and fallbacks, its servers, tools, packages and extensions.",
  sentenceTitle: "In a sentence",
  sentenceHelp: Object.freeze({ what: "In a sentence", body: "The Assistant reads the sentence and proposes an automation beside the page, as a card. Its card fills this form and saves nothing: you read it, change it and press Save here.", docs: "docs/fleet-chat.md#what-it-changes" }),
  sentenceLead: "Draft this automation, as New automation's fields, and propose it: ",
  sentenceFill: "Fill the fields",
  sentenceFoot: "The Assistant answers beside the page with the fields it read, and a card that fills this form; a field only a person sets is left for you.",
  broken: "The worker refuses this triggers file as it stands. A change here is judged over the whole file, so it is refused unless it mends it; pi-dispatch doctor says why.",
  // A server some machine lacks or has off: the mark is short, and which machines stands in the line under it, which wraps (#1359).
  notEvery: "Not on every machine",
  needsSignIn: "Needs a sign-in",
  reloadDrops: "A Confirm of one of these, or of the head's switch, reloads the tab: save a change in the parts above first, or it is dropped.",
  linked: "From a link's fields: they are filled in, and every one is yours to change. Nothing is saved until you preview it and press Save.",
  drafted: "From the Assistant's proposal: its fields are filled in, and every one is yours to change. Nothing is saved until you preview it and press Save.",
  offTitle: "In a sentence, with no Assistant",
  offText: "No Assistant is set up here, so you fill in the form yourself: the fields below. Everything on this page works without one.",
  offFoot: "The fields start empty, and every one is yours to fill.",
  setUp: "Set up the Assistant",
  partsTitle: "Read it back",
  partsSub: "each part opens with Change",
  newChangeTitle: "The change",
  newChangeFoot: "Save previews the automation in words, with what each run may hold before it starts, and its lines in the file. Undo deletes it again.",
  // Issue #1359 row 6: a watch's and a learning automation's form previews here too, and its Undo puts the file back as it was.
  newFormFoot: "Its preview says the change in words, each widening on its own line, then its lines in the file, before one Confirm. Undo puts them back as they were.",
  save: "Save automation",
  pasteTitle: "Or paste it as JSON",
  pasteSub: "from git, or a Delete",
  pastePreview: "Preview these lines",
  pasteFoot: "Its lines, as the file holds one automation: the preview says each part in words before anything is saved, and what it cannot read stands under the box.",
  reachTitle: "May reach",
  reachText: "Its jobs reach everyone's list and its project's. Save it first; hosts for this automation alone are added on its Edit tab or on Fleet > Network.",
  reachOpen: "Open Fleet > Network",
  labelsTitle: "Machine labels",
  labelsText: "Its jobs run on any machine that runs its venue. To keep them to some machines, save it, then name the labels a machine must hold on its Edit tab, under Image, skills folder, locks, labels.",
  labelsNone: "No live machine says it holds a label.",
  restart: "A first GitHub automation takes webhooks only after the receiver restarts, since it arms GitHub when it starts.",
  restartButton: "Restart the receiver",
  alwaysLink: "Add an always-on automation",
  readOnly: "This console is read-only, so New automation is not drawn.",
  // Issue #1359 row 6: the line under a change's title, where the address names a source or a learning automation.
  changeLine: "Change it in its form; you see the change before it is saved.",
});

/** The kinds with a form of their own below the choice of what starts it (`p-wae-watch`, `p-wae-learn`, `p-wae-main`), each with its own preview. */
const OWN_FORMS = Object.freeze(["watch", "learning", "merge"]);
/** The kinds New automation starts from, each at its own address (`?starts=`). */
export const NEW_KINDS = Object.freeze([["forge", "On the forge"], ["schedule", "On a schedule"], ["merge", "After a merge"], ["always", "Always on"], ["watch", "Watch something"], ["learning", "Learning"]]);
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

/** The events of a forge automation, as the form names them, each the add's kind. */
const FORGE_EVENTS = Object.freeze([["label", "An issue gets a label"], ["comment", "Someone writes a phrase"], ["pull_request", "A pull request changes"], ["issue", "An issue or a pull request closes"]]);

/** The form an automation's Edit tab posts through, by its id. */
export const EDIT_FORM = "wae-edit";
/** Where its preview opens, beside the parts (`data-slot-to`). */
export const EDIT_CHANGE_AT = "wae-change-at";
const NEW_FORM = "wae-new";
/** Where New automation's previews open, its own form's and the watch and learning forms' (`p-wae-preview`). */
export const NEW_CHANGE_AT = "wae-new-at";

const operatorOf = (view) => view?.role === "operator";
const say = (words, tone = null) => html`<p class="${tone === null ? "wf-say" : `wf-say tone-${tone}`}"><span>${words}</span></p>`;
const note = (words) => html`<p class="wf-sys__l">${words}</p>`;
const why = (words) => html`<small class="ae-why">${words}</small>`;
const code = (text) => html`<span class="code">${text}</span>`;
const errSlot = (field) => html`<p class="field__err" data-field-error="${field}" hidden></p>`;
/**
 * Every control of the Edit tab's form starts disabled, as every action form's does, so a page with no script offers nothing that
 * does nothing; the script enables each (`data-enable`). Not `data-config-controls`, which a fieldset carries and the stylesheet
 * lays out as its contents.
 */
const DIS = html` disabled data-enable`;

/** One part, as the card draws it: its glyph, its name, what it holds, a Changed mark the script shows, and Change or Close. */
function part({ key, icon, title, says, body, id = null, open = false }) {
  return html`<details class="ae-part" data-entry-part="${key}" data-gets-part${id === null ? null : html` id="${id}"`}${open ? html` open` : null}><summary>${ui.icon(icon, { size: "sm" })}<b>${title}</b><span>${says}</span><span class="badge tone-attention" data-gets-changed hidden>${ui.icon("attention", { size: "sm" })}Changed</span><span class="link" data-entry-toggle data-open="Close" data-closed="Change">${open ? "Close" : "Change"}</span></summary><div class="ae-part__b">${body}</div></details>`;
}

/** A text box of the form: its name, the words the bar says when it moves, its value as the file holds it. */
function box({ name, label, value = "", word, placeholder = null, short = false, amount = false, int = false, list = null }) {
  return html`<input class="wf-box wf-box--sm${short ? " ae-n" : ""}" type="text" name="${name}" aria-label="${label}" value="${value === null || value === undefined ? "" : String(value)}" data-gets-word="${word}" maxlength="256" autocomplete="off" spellcheck="false"${placeholder === null ? null : html` placeholder="${placeholder}"`}${amount ? html` data-gets-amount` : null}${int ? html` data-gets-type="int"` : null}${list === null ? null : html` list="${list}"`}${DIS}>`;
}

/** A limit's No limit, beside its box (#1456): ticked sends the word, or `null` where no limit is the key gone (`sends`). */
const noLimit = ({ name, on, onWord, offWord, sends = "none" }) => html`<label class="wf-check"><input type="checkbox" data-gets-nolimit="${name}"${sends === "null" ? html` data-gets-nolimit-sends="null"` : null} data-gets-on="${onWord}" data-gets-off="${offWord}"${on ? html` checked` : null}${DIS}> ${NO_LIMIT_WORDS.label}</label>`;

/** A switch of a list's member or a run option, sent as the form reads it. */
const switchBox = (attrs, label, on) => html`<label class="wf-sw${on ? " wf-sw--on" : ""}"><input type="checkbox" aria-label="${label}"${attrs}${on ? html` checked` : null}${DIS}></label>`;
const setRow = (name, sub, control, tag = null) => html`<li class="setr"><span>${tag === null ? html`<b>${name}</b>` : html`<span class="setr__t"><b>${name}</b>${tag}</span>`}${sub === null ? null : html`<small>${sub}</small>`}</span>${control}</li>`;
const chip = (attrs, label, on) => html`<label class="ae-tool"><input type="checkbox"${attrs}${on ? html` checked` : null}${DIS}>${label}</label>`;

// ---- the Edit tab ------------------------------------------------------------------------------------------------------------

/** Whether a person may change it here: an operator, on a console that takes changes, over the entry the page drew. */
const mayEdit = (view) => canAct(view) && changesOffered(view) && Number.isSafeInteger(view?.query?.index) && typeof view?.data?.triggerGets?.pageDigest === "string";

/** What the deployment says of its limits, from the editor's read of the settings and `.env` (`readTriggerEditor`). */
function deploymentLimits(view) {
  const d = view?.data?.triggerEditor?.defaults ?? {};
  const facts = view?.data?.triggerEditor?.limits ?? noLimitFacts({}, {});
  return { turns: d.maxTurns ?? 30, cap: deploymentCapOf(d.maxCostUsd), facts };
}

/** Its limits in a line, as the card's: "$5.00 a run, $20.00 at list price on a plan, no limit on turns". */
function limitsLine(t, view) {
  const dep = deploymentLimits(view);
  const dollars = isNoLimit(t.maxCostUsd) ? "no dollar limit of its own" : t.maxCostUsd !== undefined && t.maxCostUsd !== null ? `${capText(t.maxCostUsd)} a run` : dep.cap === null ? "no dollar cap" : `the deployment's $${dep.cap} a run`;
  const plan = t.maxSubscriptionUsd !== undefined && t.maxSubscriptionUsd !== null ? `$${t.maxSubscriptionUsd} at list price on a plan` : "no list-price limit on a plan";
  const turns = isNoLimit(t.maxTurns) ? "no limit on turns" : Number.isSafeInteger(t.maxTurns) ? `${t.maxTurns} turns` : `the deployment's ${turnLimitText(dep.turns)} turns`;
  // Issue #1610: the size of its own, only where it sets one: every other automation's jobs have their project's.
  return `${dollars}, ${plan}, ${turns}${t.memory === undefined && t.cpus === undefined ? "" : `, ${jobSizeShown(t)} a job`}`;
}

/** What still stops a run, the card's list under Limits. */
function stopsList(view, own = {}) {
  return html`<h3 class="wf-h4">${NO_LIMIT_WORDS.stopsTitle}</h3><ul class="ny__list">${noLimitStopItems(deploymentLimits(view).facts, own).map(([b, rest]) => html`<li><b>${b}</b>: ${rest}</li>`)}</ul>`;
}

/** The Limits part's controls: dollars, list price and turns, each with No limit. */
/** The included credit's state beside the limit it needs, with the part that switches it: a form holds no other. */
function creditNote(view, t) {
  const line = automationCreditLine(view, t);
  return line === null ? null : html`<p class="wf-sys__l">${line[0].toUpperCase()}${line.slice(1)}. <a class="link" href="#p-wlg-set">${AUTOMATION_LOGIN_WORDS.title}</a></p>`;
}

function limitsBody(t, view) {
  const dep = deploymentLimits(view);
  const cap = isNoLimit(t.maxCostUsd) ? "" : t.maxCostUsd ?? "";
  const turns = isNoLimit(t.maxTurns) ? "" : t.maxTurns ?? "";
  return html`${props([
    ["Dollars a run, with an API key", html`<span class="ae-lim">${box({ name: "maxCostUsd", label: "Dollars a run", value: cap, word: "dollars a run changed", placeholder: dep.cap === null ? "the deployment's: none" : `the deployment's $${dep.cap}`, amount: true })}${noLimit({ name: "maxCostUsd", on: isNoLimit(t.maxCostUsd), onWord: "no dollar limit of its own", offWord: "a dollar limit" })}</span>${why(dep.cap === null ? "a pool that mixes plans and keys needs a limit, or No limit said out loud" : `it can only lower the deployment's $${dep.cap}; No limit lifts this automation's own, and that one still applies`)}${errSlot("maxCostUsd")}`],
    ["List price a run, on a plan", html`<span class="ae-lim">${box({ name: "maxSubscriptionUsd", label: "List price a run", value: t.maxSubscriptionUsd ?? "", word: "list price a run changed", placeholder: "none", amount: true })}${noLimit({ name: "maxSubscriptionUsd", on: t.maxSubscriptionUsd === undefined || t.maxSubscriptionUsd === null, onWord: "no list-price limit", offWord: "a list-price limit", sends: "null" })}</span>${why("no dollars are billed; it stops a run that would use a plan up")}${errSlot("maxSubscriptionUsd")}`],
    ["Turns a run", html`<span class="ae-lim">${box({ name: "maxTurns", label: "Turns a run", value: turns, word: "turns changed", placeholder: turnLimitText(dep.turns), short: true, int: true })}${noLimit({ name: "maxTurns", on: isNoLimit(t.maxTurns), onWord: "no limit on turns", offWord: "a limit on turns" })}</span>${why(`the deployment's own is ${turnLimitText(dep.turns)}`)}${errSlot("maxTurns")}`],
  ])}<h3 class="wf-h4">${EDIT_WORDS.sizeTitle}</h3>${props([
    ["Memory a job", html`${box({ name: "memory", label: "Memory a job", value: t.memory ?? "", word: "memory a job changed", placeholder: "its project's", short: true })}${why(EDIT_WORDS.sizeMemory)}${errSlot("memory")}`],
    ["CPUs a job", html`${box({ name: "cpus", label: "CPUs a job", value: t.cpus ?? "", word: "CPUs a job changed", placeholder: "its project's", short: true, amount: true })}${why(EDIT_WORDS.sizeCpus)}${errSlot("cpus")}`],
  ])}${note(EDIT_WORDS.sizeNote)}${creditNote(view, t)}${stopsList(view, t)}${t.type === "cron" ? note(NO_LIMIT_WORDS.schedule) : null}${note(NO_LIMIT_WORDS.keeps)}`;
}

/** The venues blessed here, each with the machines that run it where the registry says, the deployment's first. */
function venueSelect(t, view) {
  const editor = view?.data?.triggerEditor ?? {};
  const blessed = (Array.isArray(editor.backends) ? editor.backends : []).map((b) => (typeof b === "string" ? b : b?.name)).filter((name) => typeof name === "string");
  const dflt = editor.defaults?.backend ?? "local";
  const current = typeof t.backend === "string" ? t.backend : "";
  const names = [...new Set([...blessed, ...(current === "" ? [] : [current])])];
  return html`<select class="select" name="backend" aria-label="${VENUE_LABEL}" data-gets-word="venue changed" data-gets-was="${current}"${DIS}><option value=""${current === "" ? html` selected` : null}>the deployment's, ${dflt}</option>${names.map((name) => html`<option value="${name}"${current === name ? html` selected` : null}>${name}${BACKENDS[name] ? "" : ", not a venue this release knows"}${blessed.includes(name) ? "" : ", not blessed here"}</option>`)}</select>${errSlot("backend")}`;
}

/** The Model part of Runs: one model, in order, or drawn from a pool, with the pool's weights. */
function modelBody(gets) {
  const m = gets.model;
  const mode = (value, label) => html`<option value="${value}"${m.mode === value ? html` selected` : null}>${label}</option>`;
  const listChip = (key, ref, what, weight = null) => chip(html` data-gets-list="${key}" data-gets-value="${ref}" data-gets-on="${ref} back on ${what}" data-gets-off="${ref} off ${what}"${weight === null ? null : html` data-gets-weight="${weight}"`}`, ref, true);
  const add = (key, label, word) => html`<input class="wf-box wf-box--sm" type="text" aria-label="${label}" placeholder="provider/model" list="wae-model-refs" maxlength="2048" autocomplete="off" spellcheck="false" data-gets-add="${key}" data-gets-word="${word}"${DIS}>`;
  const share = (ref) => (m.sharesText ? (new RegExp(`${ref.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")} (\\d+%)`).exec(m.sharesText)?.[1] ?? "") : "");
  const pool = m.candidates.length === 0 ? note("Add 1 to 16 exact provider/model references.") : html`<div class="wt-wrap"><table class="wt"><thead><tr><th scope="col">Model</th><th scope="col">Weight</th><th scope="col" class="num">Share</th></tr></thead><tbody>${m.candidates.map((ref, i) => html`<tr><td>${listChip("randomCandidates", ref, "the pool", m.weights && Object.hasOwn(m.weights, ref) ? m.weights[ref] : null)}</td><td><input class="wf-box wf-box--sm ae-n" type="text" inputmode="numeric" aria-label="${`Weight of ${ref}`}" value="${m.weights && Object.hasOwn(m.weights, ref) ? String(m.weights[ref]) : ""}" placeholder="1" data-gets-weight-for="${ref}" data-gets-word="pool weights changed" id="${`wae-weight-${i}`}"${DIS}></td><td class="num">${share(ref)}</td></tr>`)}</tbody></table></div>`;
  // A list, where the card draws three pressed buttons: the form's one handler reads its value, and a keyboard reaches it the same.
  return html`<select class="select" aria-label="Model" data-gets-mode data-gets-was="${m.mode}"${DIS}>${mode("fixed", "One model")}${mode("fallback", "In order")}${mode("random", "Drawn from a pool")}${m.mode === "shared" ? mode("shared", `From ${m.poolTitle}, a shared pool`) : null}</select>${note(html`${m.mode === "shared" ? "Its pool is chosen" : "It can draw from a shared pool too,"} under <a class="link" href="#p-wae-pool">Its model</a>.`)}
<div data-gets-fixed${m.mode === "random" || m.mode === "shared" ? html` hidden` : null}>${props([
    ["Provider", box({ name: "provider", label: "Provider", value: m.provider, word: "provider changed", placeholder: m.deployment.provider ?? "the deployment's", list: "wae-providers" })],
    ["Model", box({ name: "model", label: "Model", value: m.model, word: "model changed", placeholder: m.deployment.model ?? "the deployment's", list: "wae-models" })],
  ])}</div>
<div data-gets-fallback${m.mode !== "fallback" ? html` hidden` : null}><h3 class="wf-h4">If it is rate limited</h3><div class="ae-tools">${m.fallbacks.map((ref) => listChip("fallbackModels", ref, "the fallbacks"))}</div>${add("fallbackModels", "Add a fallback", "fallbacks changed")}</div>
<div data-gets-random${m.mode !== "random" ? html` hidden` : null}>${pool}${add("randomCandidates", "Add candidates", "the pool changed")}${note(m.sharesText === undefined ? "Each eligible model has an equal chance; a weight from 1 to 100 beside it changes its share." : "Each eligible model's chance follows its weight, as a share of the whole pool, beside it.")}${note("One with no weight weighs 1, and the allowed list still applies.")}</div>
<h3 class="wf-h4">Allowed models</h3>${m.allowed.length > 0 ? html`<div class="ae-tools">${m.allowed.map((ref) => listChip("models", ref, "the allowed list"))}</div>` : note(m.allowedNone)}${add("models", m.allowed.length > 0 ? "Add a model" : "Limit to a list", "allowed models changed")}
<datalist id="wae-providers">${m.providers.map((p) => html`<option value="${p}"></option>`)}</datalist><datalist id="wae-models">${m.models.map((p) => html`<option value="${p}"></option>`)}</datalist><datalist id="wae-model-refs">${m.refs.map((p) => html`<option value="${p}"></option>`)}</datalist>`;
}

/** The four run options as switches (`data-gets-bool`), but those a schedule or a command cannot take. */
function optionsBody(t, view) {
  const d = view?.data?.triggerEditor?.defaults ?? {};
  const local = t.type === "cron" || t.runKind === "local";
  const rows = [["progress", "the run page and the task show where it is"], ["statusComment", "numbers only, never its words"], ["steer", "you can message it while it runs"], ["recover", "from its last checkpoint, at most twice"]].filter(([key]) => !local || !["statusComment", "recover"].includes(key));
  return html`<h3 class="wf-h4">While a run goes</h3><ul class="setl ae-set">${rows.map(([key, sub]) => {
    const on = typeof t[key] === "boolean" ? t[key] : d[key] === true;
    return setRow(RUN_OPTION_WORDS[key], html`run.${key}: ${sub}${typeof t[key] === "boolean" ? "" : ", as the deployment says"}`, html`${switchBox(html` data-gets-bool="${key}" data-gets-on="${RUN_OPTION_WORDS[key].toLowerCase()} on" data-gets-off="${RUN_OPTION_WORDS[key].toLowerCase()} off"`, RUN_OPTION_WORDS[key], on)}${errSlot(key)}`);
  })}</ul>`;
}

/** Runs: its skill, its model, its venue, then what only a person sets beside them, and the four run options. */
function runsBody(t, view, gets) {
  if (typeof t.command === "string") return html`${props([["Command", code(t.command)], ["Folder", typeof t.folder === "string" ? code(shownPath(t.folder)) : "not set"]])}${note(EDIT_WORDS.command)}`;
  const f = gets.flow;
  return html`${props([
    ["Skill", html`${box({ name: "flow", label: "Skill", value: f.flow, word: "skill changed", list: "wae-flows" })}<datalist id="wae-flows">${f.choices.map((c) => html`<option value="${c.name}" label="${c.from}"></option>`)}</datalist>${why("one a job can find: the repository's, the overlay's or a staged package's")}${errSlot("flow")}`],
    [VENUE_LABEL, venueSelect(t, view)],
    ["How many at a time", html`${EDIT_WORDS.howMany} <a class="link" href="${hrefOf("projects")}">Projects</a>`],
    ["At a plan's reserve", t.quotaReserve === true ? "it starts all the same (run.quotaReserve)" : "it waits, as new work does (run.quotaReserve, under Every field)"],
  ])}<h3 class="wf-h4">Model</h3>${modelBody(gets)}${optionsBody(t, view)}${note("Its job image, skills folder, locks and labels are each changed under Image, skills folder, waiting, locks, labels, below, after a preview of their own.")}`;
}

/** What only a person sets beside Runs, in a line: its image, its skills folder, its locks and its labels (`trigger-run-set`, each its own preview). */
const personLine = (t) => [typeof t.image === "string" ? `the image ${t.image}` : "each machine's own image", typeof t.skillsDir === "string" ? `skills from ${shownPath(t.skillsDir)}` : "no skills folder", Array.isArray(t.locks) && t.locks.length > 0 ? `one at a time with ${listed(t.locks)}` : "no lock", ...(Array.isArray(t.requires) && t.requires.length > 0 ? [`only on a machine with ${listed(t.requires)}`] : []), ...(Number.isSafeInteger(t.pauseHours) ? [`waits ${plural(t.pauseHours, "hour")} for an answer`] : [])].join(", ");

/** Its project's keys in a word, from the snapshot's bundles or with no snapshot the files' own (issue #962); neither read is not none. */
function bundleWord(t, view) {
  if (t.secretBundle === false) return "opted out";
  if (!view?.data?.snapshot && !view?.data?.fileBundles) return BUNDLE_UNREAD;
  const bundles = view.data.snapshot ? view.data.snapshot.secretBundles : view.data.fileBundles;
  const names = (bundles?.bundles ?? []).map((b) => `${b.project ?? "project"}: ${b.id}`).join(", ");
  return triggerBundleOf(t, bundles)?.id ?? (names ? `By event project: ${names}` : "no declared project bundle");
}

/** Its jobs get: the servers per machine, pi's own tools and each extension's as chips, the extensions as switches. */
function jobsBody(gets, t, view) {
  const m = gets.mcp;
  const tools = gets.tools;
  const e = gets.extensions;
  const servers = m.none ? note(m.noneWord) : html`<ul class="setl ae-set">${m.items.map((entry) => setRow(entry.name, entry.tag ? `${entry.lacks ? entry.tag : `on ${entry.tag}`} · ${entry.sub}` : entry.sub, switchBox(html` data-gets-list="mcp" data-gets-value="${entry.name}" data-gets-on="${entry.name} on" data-gets-off="${entry.name} off"`, entry.name, entry.on), entry.needsSignIn || (entry.tag && entry.lacks) ? html`${entry.needsSignIn ? html`<a class="badge tone-attention" href="${`${hrefOf("connections")}#p-mcp`}">${ui.icon("attention", { size: "sm" })}${EDIT_WORDS.needsSignIn}</a>` : null}${entry.tag && entry.lacks ? html`<span class="badge tone-attention">${ui.icon("attention", { size: "sm" })}${EDIT_WORDS.notEvery}</span>` : null}` : null))}</ul>`;
  const toolChip = (key, entry) => chip(html` data-gets-list="${key}" data-gets-value="${entry.name ?? entry.value}" data-gets-inverse data-gets-on="${entry.label} on" data-gets-off="${entry.label} off"`, entry.label, entry.on);
  const fromExtensions = tools.fromExtensions.map((group) => html`<h3 class="wf-h4">From ${group.heading}</h3><div class="ae-tools" role="group" aria-label="${`Tools from ${group.heading}`}">${group.chips.map((entry) => (entry.switched === false ? html`<span class="ae-tool">${entry.label}</span>` : toolChip("excludeExtensionTools", entry)))}</div>`);
  const extensions = html`<ul class="setl ae-set">${setRow("Staged packages", 'off writes packages: false, and none load, nor their tools and skills', html`<label class="wf-sw${e.packagesOn ? " wf-sw--on" : ""}"><input type="checkbox" aria-label="Staged packages" data-gets-flag="packages" data-gets-on="staged packages on" data-gets-off="staged packages off"${e.packagesOn ? html` checked` : null}${DIS}></label>`)}${e.items.filter((entry) => !(entry.moot && entry.on)).map((entry) => setRow(entry.name, entry.sub, entry.moot ? mootBox(entry) : switchBox(html` data-gets-list="excludeExtensions" data-gets-value="${entry.value}" data-gets-inverse data-gets-on="${entry.backOn}" data-gets-off="${entry.value} left out"`, entry.name, entry.on)))}</ul>`;
  // Where the machines' facts come from, and a read that did not answer said as such, never as no machine.
  return html`<p class="wf-sys__l">${wordsHtml(gets.hostsNote)}</p><h3 class="wf-h4">MCP servers</h3>${servers}<h3 class="wf-h4">pi's own tools</h3><div class="ae-tools" role="group" aria-label="pi's own tools">${tools.own.map((entry) => toolChip("excludeTools", entry))}</div>${fromExtensions}${tools.serverChips.length > 0 ? html`<h3 class="wf-h4">From ${tools.servers.join(", ")}</h3><div class="ae-tools">${tools.serverChips.map((entry) => toolChip("excludeTools", entry))}</div>` : null}${tools.other.length > 0 || tools.otherTools.length > 0 ? html`<h3 class="wf-h4">Also in the file</h3><div class="ae-tools">${[...tools.other.map((entry) => toolChip("excludeTools", entry)), ...tools.otherTools.map((entry) => (entry.switched === false ? html`<span class="ae-tool">${entry.label}</span>` : toolChip("excludeExtensionTools", entry)))]}</div>` : null}<h3 class="wf-h4">Extensions</h3>${extensions}${!e.packagesOn && e.items.some((entry) => entry.moot) ? note(W_GETS.extensionsMoot) : null}${e.more > 0 ? note(`And ${e.more} more past what the machines publish.`) : null}<p class="wf-sys__l">Secrets: ${gets.secrets.count > 0 ? `${gets.secrets.count} named` : "none named"}. Bundle: ${bundleWord(t, view)}. <a class="link" href="${hrefOf("secrets")}">Open Secrets</a></p>`;
}

/**
 * A package the file names under its "packages": false: no switch of its own, since none load, and its box kept, disabled, so what the
 * file says stays in the list an edit of the rest sends (`getsLists`).
 */
const mootBox = (entry) => html`<label class="wf-sw"><input type="checkbox" disabled aria-label="${entry.name}" data-gets-list="excludeExtensions" data-gets-value="${entry.value}" data-gets-inverse data-gets-on="${entry.backOn}" data-gets-off="${entry.value} left out"></label>`;

/** Its jobs get in a line, as the card's: "sentry and linear, every staged package, no bash". */
function jobsLine(gets) {
  const servers = gets.mcp.none ? "no MCP server" : gets.mcp.items.filter((entry) => entry.on).map((entry) => `${entry.name}${entry.needsSignIn ? " (needs a sign-in)" : ""}`);
  const off = gets.tools.own.filter((entry) => !entry.on && entry.defaultOn !== false).map((entry) => entry.label);
  return [Array.isArray(servers) ? (servers.length === 0 ? "no MCP server" : listed(servers)) : servers, gets.extensions.packagesOn ? "every staged package" : "no staged package", ...(off.length === 0 ? [] : [`no ${listed(off)}`])].join(", ");
}

/** Starts when, read: what starts it, and the facts of its kind, with who may start it. */
function startsBody(t, view) {
  const operator = operatorOf(view);
  const rows = t.type === "cron"
    ? [["Its name in the file", code(t.id ?? "")], ["Pattern", code(t.pattern ?? "")], [typeof t.repository === "string" ? "Repository" : "Folder", code(t.repository ?? shownPath(t.folder ?? ""))], ...(typeof t.worker === "string" ? [["Machine", t.worker]] : [])]
    : t.type === "label" ? [["Labels, any of", code((t.any ?? []).join(", "))], ["Where", t.repository ?? "in every repository pi-dispatch is connected to"]]
    : t.type === "comment" ? [["Phrase", code(t.phrase ?? "")], ["On", "an issue or a pull request"]]
    : t.type === "pull_request" ? [["Actions", code((t.action ?? []).join(", "))], ...(Array.isArray(t.reviewState) ? [["Review says", code(t.reviewState.join(", "))]] : []), ...(Array.isArray(t.any) ? [["Labels, any of", code(t.any.join(", "))]] : [])]
    : t.type === "issue" ? [["Its number", t.number ? `#${t.number}` : "any"], ["How often", t.once ? "once" : "every time"]]
    : t.type === "after_merge" ? [["Its name in the file", code(t.id ?? "")], ["Repository", code(t.repository ?? "")], ["Files", code((t.paths ?? []).join(", "))]]
    : [];
  return html`${props([...rows, ["Who may start it", operator || ["cron", "after_merge"].includes(t.type) ? triggerWhoMayFire(t) : "as its forge says"]])}${note(EDIT_WORDS.startsStay)}`;
}

/** How its chain lands a change, in a few words. */
const landLine = (t) => (t.mergeGrant ? `a merge grant, ${t.mergeGrant.mode !== "merge" ? "in shadow" : grantPart(t.mergeGrant) === null ? "in merge mode" : `in merge mode for ${grantPart(t.mergeGrant)} changes`}` : t.mayMerge === true ? "it may merge through the forge's checks" : "you merge");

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

/** What one review may cost, as Its chain says it: its own, else the automation's, else the deployment's. */
const reviewCapWords = (r, t) => (typeof r?.maxCostUsd === "string" ? `$${r.maxCostUsd}` : typeof t?.maxCostUsd === "string" && !isNoLimit(t.maxCostUsd) ? capText(t.maxCostUsd) : "the deployment's cap");

/** Its chain in a line, as the card's: "a review after the checks, $0.30 at most. You merge". */
function chainLine(t) {
  const r = reviewOfRow(t);
  const land = landLine(t);
  return `${r === null ? "no review" : `a review after the checks, ${reviewCapWords(r, t)} at most`}. ${land.charAt(0).toUpperCase()}${land.slice(1)}`;
}

/** One stage of Its chain, as the card draws it: its glyph or switch, its name, and how it is set. */
const stageRow = ({ mark, name, small, off = false }) => html`<li class="ae-st${off ? " ae-st--off" : ""}">${mark}<span><b>${name}</b><small>${small}</small></span></li>`;

/**
 * Its chain's six stages (issue #1310, `p-wae-chain`), for the Edit tab and New automation alike: Plan, Build, Checks, Review,
 * Repair, Land. `review` is Review's own control, a switch where it may be set here, else null with its words; `repair` Repair's.
 */
function chainStages(t, { review, reviewSmall, reviewOff, repair, repairOff, mends = null }) {
  return html`<ul class="ae-sts">${[
    stageRow({ mark: ui.icon("flag"), name: "Plan", small: "not set: a goal on New task splits into tasks, and each starts here", off: true }),
    stageRow({ mark: ui.icon("bolt"), name: "Build", small: typeof t.flow === "string" && t.flow !== "" ? `the skill ${t.flow}, always` : "its skill, always" }),
    stageRow({ mark: ui.icon("done"), name: "Checks", small: "the repository's own CI" }),
    stageRow({ mark: review ?? ui.icon("eye"), name: "Review", small: reviewSmall, off: reviewOff }),
    stageRow({ mark: mends ?? ui.icon("rerun"), name: "Repair", small: repair, off: repairOff }),
    stageRow({ mark: ui.icon("pr"), name: "Land", small: t.mergeGrant ? `its merge grant, ${t.mergeGrant.mode !== "merge" ? "in shadow: a person merges" : grantPart(t.mergeGrant) === null ? "in merge mode" : `in merge mode for ${grantPart(t.mergeGrant)} changes: a person merges the rest`}, on its Merging tab` : t.mayMerge === true ? "its agent may merge, through the forge's checks and approvals" : "a person merges; a merge grant is on its Merging tab" }),
  ]}</ul>`;
}

/** The two boxes of a review: its skill and what one may cost, named as the form that holds them sends them. */
function reviewBoxes({ flow, cap, names, disabled }) {
  const input = (name, label, value, placeholder, short) => html`<input class="wf-box wf-box--sm${short ? " ae-n" : ""}" type="text" name="${name}" aria-label="${label}" value="${value}" placeholder="${placeholder}" maxlength="64" autocomplete="off" spellcheck="false"${disabled ? DIS : null}>`;
  return props([
    ["Reviewed by", html`${input(names.flow, "The review's skill", flow, "review", false)}${why(EDIT_WORDS.reviewedBy)}${errSlot(names.flow)}`],
    ["A review at most", html`${input(names.cap, "A review at most", cap, "its automation's cap", true)}${why(EDIT_WORDS.reviewCarries)}${errSlot(names.cap)}`],
  ]);
}

/** Repair, as Its chain says it on the Edit tab: the follow-ups the automation sends, which are changed under Follow-ups. */
function repairWords(view, t) {
  const line = followUpLine(view);
  if (typeof line === "string" && line !== "") return { small: /^(on,|in shadow|off)/.test(line) ? `follow-ups ${line}; changed under Follow-ups` : line, off: !line.startsWith("on,") };
  return { small: "not set here: follow-ups go back to a pull request only on a label's runs that keep their session", off: true };
}

/**
 * `p-wae-chain` on the Edit tab (issue #1310): the six stages, and its own review switched here with its skill and what one may
 * cost, a person's field (`run.review` through `trigger-run-set`, its own preview). Under a grant the grant's review is this one,
 * set on the Merging tab; where no review can be had it says why.
 */
export function chainEditBody(view, t) {
  const r = reviewOfRow(t);
  const repair = repairWords(view, t);
  const notOffered = reviewNotOffered(t);
  if (r?.grant === true || notOffered !== null || !mayEdit(view)) {
    const small = r === null ? `not set: ${notOffered ?? "no second agent reads the change"}` : `${r.grant ? "its merge grant's second agent, " : ""}after the checks: the skill ${r.flow}, ${reviewCapWords(r, t)} at most`;
    return html`${chainStages(t, { reviewSmall: small, reviewOff: r === null, repair: repair.small, repairOff: repair.off })}${r?.grant === true ? note(html`${EDIT_WORDS.reviewGrant} <a class="link" href="${hrefOf("trigger-merging", { index: t.index })}">Merging</a>`) : null}${note(EDIT_WORDS.reviewAfter)}`;
  }
  const on = r !== null;
  const sw = html`<label class="wf-sw${on ? " wf-sw--on" : ""}"><input type="checkbox" name="on" aria-label="Review"${on ? html` checked` : null}${DIS}></label>`;
  const small = on ? `after the checks: the skill ${r.flow}, on ${typeof r.pool === "string" ? `a model from ${poolTitleOf(r.pool)}` : t.modelSelection !== undefined ? "a model from the pool of the work" : t.model ? `${t.model.startsWith("role:") ? `a model from ${t.model.slice(5)}` : t.model}` : "its model"}, ${reviewCapWords(r, t)} at most` : "not set: no second agent reads the change";
  return html`<form class="act" data-action="trigger-run-set" data-structured="review" data-slot-to="${EDIT_CHANGE_AT}" autocomplete="off"><input type="hidden" name="index" value="${String(view.query.index)}" data-type="int"><input type="hidden" name="pageDigest" value="${view.data.triggerGets.pageDigest}">${chainStages(t, { review: sw, reviewSmall: small, reviewOff: !on, repair: repair.small, repairOff: repair.off })}${reviewBoxes({ flow: r?.flow ?? "review", cap: typeof r?.maxCostUsd === "string" ? `$${r.maxCostUsd}` : "", names: { flow: "flow", cap: "maxCostUsd" }, disabled: true })}${typeof r?.pool === "string" ? html`<input type="hidden" name="pool" value="${r.pool}">` : null}${errSlot("value")}<div class="tk__acts"><button class="btn btn--sm" type="submit"${DIS}>Preview</button></div></form>${note(EDIT_WORDS.reviewAfter)}`;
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

/** `p-wae-knows` in a line, as the card's: "told what its project knows; proposes nothing; repairs no health target". */
export function knowsLine(t) {
  const may = [t.proposeNotes === true ? "notes" : null, t.proposeViews === true ? "a view" : null].filter(Boolean);
  return `${t.knowledge === true ? "told what its project knows" : "told nothing of its project's answers"}; ${may.length === 0 ? "proposes nothing" : `may propose ${may.join(" and ")}`}; ${typeof t.healthRepair === "string" ? `repairs ${t.healthRepair}'s health targets` : "repairs no health target"}`;
}

/**
 * `p-wae-knows`: three switches and a project, each a person's field with its own preview (`trigger-run-set`). Where one cannot be had
 * its place says why; one the file holds all the same can still be switched off. The projects are the file's, and one it names that is
 * there no more is said so.
 */
function knowsBody(view, t) {
  const digest = view.data?.triggerGets?.pageDigest;
  const may = changesOffered(view) && typeof digest === "string" && Number.isSafeInteger(view.query?.index);
  const set = (key, control) => html`<form class="act" data-action="trigger-run-set" data-slot-to="${EDIT_CHANGE_AT}" autocomplete="off"><input type="hidden" name="index" value="${String(view.query.index)}" data-type="int"><input type="hidden" name="pageDigest" value="${digest}"><input type="hidden" name="key" value="${key}"><span class="ae-lim">${control}<button class="btn btn--sm" type="submit">Preview</button></span>${errSlot("value")}</form>`;
  const toggle = (key, name, sub) => {
    const why = knowsNotOffered(t, key);
    if (why !== null && t[key] !== true) return setRow(name, `Not here: ${why}.`, null);
    return setRow(name, sub, may ? set(key, switchBox(html` name="value"`, name, t[key] === true)) : html`<span class="muted">${t[key] === true ? "on" : "off"}</span>`);
  };
  const why = knowsNotOffered(t, "healthRepair");
  const now = typeof t.healthRepair === "string" ? t.healthRepair : null;
  const declared = view.data?.snapshot?.projects?.projects;
  const ids = Array.isArray(declared) ? declared.map((p) => p?.id).filter((id) => typeof id === "string") : null;
  const options = [...(ids ?? []), ...(now === null || ids?.includes(now) ? [] : [now])];
  const named = (id) => (id !== now || ids === null || ids.includes(id) ? id : `${id}, which is no project any more`);
  const pick = html`<select class="select" name="value" data-type="json" aria-label="${EDIT_WORDS.repairs}"${DIS}><option value="">no project</option>${options.map((id) => html`<option value="${JSON.stringify({ project: id })}"${id === now ? html` selected` : null}>${named(id)}</option>`)}</select>`;
  const repair = why !== null && now === null ? setRow(EDIT_WORDS.repairs, `Not here: ${why}.`, null)
    : setRow(EDIT_WORDS.repairs, `${EDIT_WORDS.repairsHint}${ids === null ? ". The projects could not be read, so no other can be chosen" : ""}`, may ? set("healthRepair", pick) : html`<span class="muted">${now ?? "no project"}</span>`);
  return html`<ul class="setl ae-set">${toggle("knowledge", EDIT_WORDS.told, EDIT_WORDS.toldSub)}${toggle("proposeNotes", EDIT_WORDS.notes, EDIT_WORDS.notesSub)}${toggle("proposeViews", EDIT_WORDS.views, EDIT_WORDS.viewsSub)}${repair}</ul>${note(EDIT_WORDS.knowsProject)}${note("Each changes after its own preview and your Confirm, with an audit row; no tool and no agent can change one.")}`;
}

/** Its parts as lines, with nothing to change: what a page that takes no change still says of it. */
function readBack(t, view) {
  return props([
    ["Called", typeof t.name === "string" ? t.name : "no name: its skill and its row name it"],
    ["Starts when", startsHtml(t, view?.data?.scheduleZone?.zone ?? null)],
    ["Runs", doesHtml(t)],
    ["Limits", limitsLine(t, view)],
    ["Its jobs get", `Bundle: ${bundleWord(t, view)}.`],
    [EDIT_WORDS.knowsTitle, knowsLine(t)],
  ]);
}

/** `p-wae-it`: the automation's parts as one form, for a person who may change it. */
export function editParts(view) {
  const t = automationOf(view);
  if (t === null || automationRowMissing(view) || !canAct(view)) return null;
  const title = automationTitle(view);
  // A page that could not read the deployment offers no change (issue #988), and still says what the file holds: each part's line,
  // and its project's keys, from the files where the snapshot was not read.
  if (!changesOffered(view)) return wfCard({ title, help: EDIT_WORDS.help, body: html`${say(noChangeText(view), "attention")}${readBack(t, view)}` });
  // Issue #1359 row 6: a watch rule's tab is its watch form (`p-wae-watch`), its source and itself in one preview. Issue #1581: so is that of a test
  // of main the checks prove (`p-wae-main`), since it starts no run; one a skill proves has the parts of its runs beside it.
  if (t.type === "watch" || (t.type === "after_merge" && t.main?.proof === "checks")) return null;
  if (!mayEdit(view)) return wfCard({ title, help: EDIT_WORDS.help, body: say("This row could not be read whole, so it cannot be changed here. Reload the page.", "attention") });
  const got = getsOf(view);
  const gets = got?.gets ?? null;
  const index = view.query.index;
  const follow = triggerFollowUpForm(view);
  const council = triggerCouncilPart(view);
  const login = automationLoginPart(view, t, { index, pageDigest: view.data.triggerGets.pageDigest, slot: EDIT_CHANGE_AT });
  const parts = [
    part({ key: "name", icon: "edit", title: "Called", says: typeof t.name === "string" ? t.name : "no name: its skill and its row name it", body: html`${props([["Name", html`${box({ name: "name", label: "Name", value: t.name ?? "", word: "its name changed", placeholder: "its skill and its row" })}${why(`at most ${AUTOMATION_NAME_MAX} characters. ${EDIT_WORDS.name}`)}${errSlot("name")}`]])}` }),
    part({ key: "start", icon: "tag", title: "Starts when", says: html`${startsHtml(t, view?.data?.scheduleZone?.zone ?? null)}`, body: startsBody(t, view) }),
    part({ key: "runs", icon: "bolt", title: "Runs", says: html`${doesHtml(t)}${typeof t.backend === "string" ? `, in ${t.backend}` : ""}`, body: gets === null ? note("What its jobs get could not be read here, so its skill and model cannot be changed now.") : runsBody(t, view, gets) }),
    part({ key: "limits", icon: "spend", title: "Limits", id: "p-wae-limits", says: limitsLine(t, view), body: limitsBody(t, view) }),
    gets === null || typeof t.command === "string" ? null : part({ key: "jobs", icon: "box", title: "Its jobs get", id: "p-wae-jobs", says: jobsLine(gets), body: jobsBody(gets, t, view) }),
  ].filter(Boolean);
  // The parts with forms of their own, each its own preview, after the one form: a form holds no other.
  const own = [
    // Issues #1605 and #1606: whose plan pays, each a person's own preview.
    login === null ? null : part({ key: "login", icon: "key", title: AUTOMATION_LOGIN_WORDS.title, id: "p-wlg-set", says: login.says, body: login.body }),
    // Issue #1310: its own review is a person's field with its own preview, so Its chain stands with the parts that have forms.
    // A test of main (issue #1581) opens no pull request, so it has no chain; what follows it is on its own form.
    t.type === "after_merge" ? null : part({ key: "chain", icon: "chain", title: "Its chain", id: "p-wae-chain", says: chainLine(t), body: chainEditBody(view, t) }),
    follow === null ? null : part({ key: "follow", icon: "rerun", title: "Follow-ups", id: "p-wae-follow", says: followUpLine(view) ?? "", body: follow }),
    part({ key: "knows", icon: "info", title: EDIT_WORDS.knowsTitle, id: "p-wae-knows", says: knowsLine(t), body: knowsBody(view, t) }),
    council === null ? null : part({ key: "council", icon: "fleet", title: "When it asks", says: council.line, body: council.body }),
    typeof t.command === "string" ? null : part({ key: "person", icon: "shield", title: "Image, skills folder, waiting, locks, labels", says: personLine(t), body: personBody(view, t) }),
  ].filter(Boolean);
  const bar = html`<div class="ae-bar" role="status" data-gets-bar hidden>${ui.icon("edit", { size: "sm" })}<span><b data-gets-count data-one="${EDIT_WORDS.barOne}" data-many="${EDIT_WORDS.barMany}"></b> <span data-gets-words></span></span>${ui.btn({ type: "submit", kind: ["sm", "primary"], icon: "eye", label: EDIT_WORDS.preview })}<button class="btn btn--sm btn--ghost" type="reset">${EDIT_WORDS.discard}</button></div>`;
  const form = html`<form class="act" id="${EDIT_FORM}" data-action="trigger-environment-edit" data-structured="trigger-gets" data-field-exact data-slot-to="${EDIT_CHANGE_AT}" autocomplete="off"><input type="hidden" name="index" value="${String(index)}" data-type="int"><input type="hidden" name="pageDigest" value="${view.data.triggerGets.pageDigest}"><div class="ae-parts">${parts}</div>${bar}<noscript>${note(EDIT_WORDS.noScript)}</noscript></form>`;
  // The page's banner promises a link to the refusal that sent a person here, for the actions that keep one; this one does not.
  const unlinked = typeof view.query?.becauseRun === "string" ? say(W_GETS.notLinked, "attention") : null;
  // A file the worker's own parser refuses (`fileRefused`) keeps its form: the write puts the version the file needs, so a change here
  // can mend it (#800), and the tab says first that the worker refuses it. A file that does not load at all draws the card every tab
  // draws (`noRowCard`), with no form.
  const refused = view.data?.triggerGets?.fileRefused === true ? say(EDIT_WORDS.broken, "attention") : null;
  return wfCard({ title, help: EDIT_WORDS.help, sub: EDIT_WORDS.open, body: html`${refused}${unlinked}${form}${own.length === 0 ? null : html`<div class="ae-parts">${own}</div>${note(EDIT_WORDS.reloadDrops)}`}` });
}

/** What one approval gate does, at the only place of the console that sets `run.gates` (issue #1571). It says it is off as long as the worker refuses it. */
export const gatesSay = (off = protectedChangeOff("github")) => `run.gates takes ["protected-change"]: pi may then propose lines for a workflow file, a review rule or AGENTS.md, and a person approves them on the task's page. It needs run.resume${off === null ? ", and the merge App needs Workflows: Read and write on GitHub for a workflow file." : `. ${off[0].toUpperCase()}${off.slice(1)}.`}`;
/**
 * What only a person sets beside the one form, each its own preview through `trigger-run-set`, drawn in the card's rows: the job
 * image, the skills folder, its locks, the labels its machine must hold, and any other field a person sets, as JSON. Never a tool's, never an agent's.
 */
function personBody(view, t) {
  const digest = view.data?.triggerGets?.pageDigest;
  if (!changesOffered(view) || typeof digest !== "string" || !Number.isSafeInteger(view.query?.index)) return note(KIND_STAYS_TEXT);
  const own = (key, control, hint) => html`<form class="act" data-action="trigger-run-set" data-slot-to="${EDIT_CHANGE_AT}" autocomplete="off"><input type="hidden" name="index" value="${String(view.query.index)}" data-type="int"><input type="hidden" name="pageDigest" value="${digest}">${key === null ? null : html`<input type="hidden" name="key" value="${key}">`}<span class="ae-lim">${control}<button class="btn btn--sm" type="submit">Preview</button></span>${why(hint)}${errSlot("value")}</form>`;
  const text = ({ label, value, placeholder, type = null }) => html`<input class="wf-box wf-box--sm" type="text" name="value" aria-label="${label}" value="${value}" placeholder="${placeholder}" maxlength="1024" autocomplete="off" spellcheck="false"${type === null ? null : html` data-type="${type}"`}${DIS}>`;
  const others = [...new Set((view.data?.snapshot?.triggers?.triggers ?? []).filter((row) => row?.index !== t.index).flatMap((row) => (Array.isArray(row?.locks) ? row.locks : [])))].filter((name) => !(t.locks ?? []).includes(name)).sort();
  const locks = t.lockByRepository ? html`each job takes one lock by its repository. ${why("run.repositoryLock in the triggers file maps them")}` : own("locks", html`${text({ label: "Locks", value: Array.isArray(t.locks) ? t.locks.join(", ") : "", placeholder: "no lock", type: "list" })}${t.awaitInput === true ? html`<input class="wf-box wf-box--sm" type="text" name="giveBack" aria-label="${EDIT_WORDS.giveBack}" value="${(t.locksGivenBack ?? []).join(", ")}" placeholder="given back while it waits" maxlength="200" autocomplete="off" spellcheck="false" data-type="list" data-sends-empty${DIS}>` : null}`, `up to four names, a to z, 0 to 9 and hyphen: every job that names the same lock runs one at a time, on any machine. Empty removes them.${t.awaitInput === true ? ` The second box is ${EDIT_WORDS.giveBackHint}` : ""}${others.length > 0 ? ` Named by other automations: ${others.join(", ")}.` : ""}`);
  const another = own(null, html`<select class="select" name="key" aria-label="Field">${OTHER_PERSON_KEYS.map((k) => html`<option value="${k}">run.${k}</option>`)}</select><textarea class="wf-box ae-w" name="value" rows="2" data-type="json" aria-label="Its value, as JSON" placeholder="a string in quotes, a number, true or false, a list or an object" maxlength="16384" spellcheck="false"${DIS}></textarea>`, "Its value, as JSON. Empty removes the field.");
  return html`${props([
    ["Job image", own("image", text({ label: "Job image", value: typeof t.image === "string" ? t.image : "", placeholder: "each machine's own" }), "a name and tag, or a digest; each machine pulls it, or says it cannot")],
    ["Skills folder", own("skillsDir", text({ label: "Skills folder", value: typeof t.skillsDir === "string" ? t.skillsDir : "", placeholder: "none" }), "a folder on each machine that runs it, under the repository's own skills")],
    ["While it waits for an answer", t.awaitInput === true ? own("pauseHours", text({ label: EDIT_WORDS.pauseHours, value: Number.isSafeInteger(t.pauseHours) ? String(t.pauseHours) : "", placeholder: "its run ends", type: "int" }), EDIT_WORDS.pauseHint) : html`its run ends. ${why(EDIT_WORDS.pauseOff)}`],
    ["One at a time with", locks],
    ["Only on a machine with", own("requires", text({ label: "Labels", value: Array.isArray(t.requires) ? t.requires.join(", ") : "", placeholder: "no label", type: "list" }), `up to four labels, and a machine must hold them all: a job no live machine can run is refused before it spends anything. Empty lets any machine that runs its venue take it.${labelsHeldHint(view)}`)],
    ["Another field", html`${another}${typeof t.forge === "string" && t.runKind !== "local" ? why(gatesSay(protectedChangeOff(t.forge))) : null}`],
  ])}${note("Each changes after a preview and your Confirm, with an audit row; no tool and no agent can change one.")}${note("A change that widens what its jobs may do is said on its own line. Secret references are written here and never shown back.")}${note(KIND_STAYS_TEXT)}${note("A merge grant's mode is switched on its own card.")}`;
}

/** `p-wae-change`: where the change's preview opens, beside the parts, and its one Confirm. */
export function editChange(view) {
  const t = automationOf(view);
  const watch = t?.type === "watch" || t?.type === "after_merge";
  if (watch ? !(canAct(view) && changesOffered(view) && !automationRowMissing(view)) : !mayEdit(view)) return null;
  return wfCard({ title: EDIT_WORDS.changeTitle, sub: EDIT_WORDS.changeSub, body: html`${note(EDIT_WORDS.changeHere)}<div id="${EDIT_CHANGE_AT}"></div>` });
}

/** `p-wae-who`: on an agent token's page, what it may do here and what it never reaches. */
export function editWho(view) {
  if (view?.role !== "agent" || automationOf(view) === null) return null;
  return wfCard({ title: EDIT_WORDS.agentTitle, body: html`${say(EDIT_WORDS.agent)}${note(EDIT_WORDS.agentFields)}` });
}

// ---- New automation ----------------------------------------------------------------------------------------------------------

/** A recipe's fields, where the page was opened from one (`?recipe=`, Setup's): form defaults, never a write. */
const recipeOf = (view) => TRIGGER_RECIPES[view?.query?.recipe] ?? null;
/** The Assistant's draft, where its card opened the page (`?draft=`): form values, never a write. */
const draftIn = (view) => (view?.query?.draft && typeof view.query.draft === "object" ? view.query.draft : null);
/** What fills the form: the draft, else the recipe's fields, else nothing. */
const preOf = (view) => draftIn(view) ?? recipeOf(view)?.fields ?? {};
/** Each forge as the page names it. */
const FORGE_NAMES = Object.freeze({ github: "GitHub", gitlab: "GitLab", forgejo: "Forgejo", azure: "Azure DevOps" });

/** What starts it, as its part's line says it, from what fills the form (a draft or a recipe); null where nothing does. */
function startsLine(pre) {
  const words = (v) => (Array.isArray(v) ? (v.length === 0 ? null : v.join(" or ")) : typeof v === "string" && v.trim() !== "" ? v.split(/[\s,]+/).filter(Boolean).join(" or ") : null);
  const forge = FORGE_NAMES[pre.forge] ? ` on ${FORGE_NAMES[pre.forge]}` : "";
  if (pre.kind === "label") return words(pre.labels ?? pre.any) === null ? null : `an issue gets ${words(pre.labels ?? pre.any)}${forge}`;
  if (pre.kind === "comment") return typeof pre.phrase === "string" && pre.phrase.trim() !== "" ? `someone writes ${pre.phrase}${forge}` : null;
  if (pre.kind === "pull_request") return `a pull request ${words(pre.action) ?? "changes"}${forge}`;
  if (pre.kind === "issue") return `${Number.isSafeInteger(pre.number) ? `#${pre.number}` : "an issue or a pull request"} closes${pre.once === true ? ", once" : ""}${forge}`;
  if (pre.kind === "cron") return typeof pre.id === "string" && pre.id !== "" ? `the schedule ${pre.id}${typeof pre.pattern === "string" && pre.pattern !== "" ? `, ${pre.pattern}` : ""}` : null;
  return null;
}

/** What runs, as its part's line says it, from what fills the form; null where nothing does. */
function runsLine(pre) {
  const model = typeof pre.model === "string" && pre.model !== "" ? `on ${typeof pre.provider === "string" && pre.provider !== "" ? `${pre.provider}/` : ""}${pre.model}` : null;
  const parts = [typeof pre.flow === "string" && pre.flow !== "" ? `the skill ${pre.flow}` : null, model, typeof pre.backend === "string" && pre.backend !== "" ? `in ${pre.backend}` : null, ...["progress", "statusComment", "steer", "recover"].filter((k) => pre[k] === true).map((k) => RUN_OPTION_WORDS[k].toLowerCase())];
  const said = parts.filter(Boolean);
  return said.length === 0 ? null : said.join(", ");
}

/** A value as a box shows it: a list as its words, a number as its digits. */
const shown = (value) => (Array.isArray(value) ? value.join(" ") : typeof value === "string" ? value : Number.isSafeInteger(value) ? String(value) : "");
/** Which kind the page draws (`?starts=`), a draft's or a recipe's, else the forge's. */
const kindOf = (view) => (NEW_KINDS.some(([k]) => k === view?.query?.starts) ? view.query.starts : preOf(view).kind === "cron" ? "schedule" : ["watch", "learning"].includes(preOf(view).kind) ? preOf(view).kind : "forge");
/** Whether a person may add one here. */
const mayAdd = (view) => canAct(view) && changesOffered(view);
/** Issue #1359 row 6: the address names a source or a learning automation to change, so the page is that one's form alone. */
const changing = (view) => typeof view?.query?.source === "string" || typeof view?.query?.dispatcher === "string";

/** `p-wae-sentence`: the sentence the Assistant reads, where one is set up. */
export function newSentence(view) {
  if (!mayAdd(view) || changing(view)) return null;
  if ((listedResidentsOf(view)?.fleetChat ?? null) === null) return null;
  return wfCard({ title: EDIT_WORDS.sentenceTitle, help: EDIT_WORDS.sentenceHelp, body: html`<textarea class="wf-box" id="wae-say" rows="3" maxlength="2000" aria-label="Describe the automation" placeholder="When an issue gets the label pi:fix, fix it and open a pull request."></textarea><div class="tk__acts"><button class="btn btn--sm" type="button" data-chat-say="${EDIT_WORDS.sentenceLead}" data-chat-say-field="wae-say">${ui.icon("comment", { size: "sm" })}${EDIT_WORDS.sentenceFill}</button></div>${note(EDIT_WORDS.sentenceFoot)}` });
}

/** `p-wae-sentence-off`: where no Assistant is set up, in place of the box. */
export function newSentenceOff(view) {
  if (!mayAdd(view) || changing(view)) return null;
  if ((listedResidentsOf(view)?.fleetChat ?? null) !== null) return null;
  return wfCard({ title: EDIT_WORDS.offTitle, sub: "in place of the box", body: html`${say(EDIT_WORDS.offText)}<div class="tk__acts">${ui.outLink({ href: docsHref("docs/fleet-chat.md#declaring-it"), label: EDIT_WORDS.setUp, btn: ["sm"] })}</div>${note(EDIT_WORDS.offFoot)}` });
}

/** A field of New automation, read by the form's own handler (`data-structured="trigger"`), with its error slot. */
function newBox({ name, label, placeholder = null, type = null, value = "", hint = null, wide = false, off = false }) {
  return html`<input class="wf-box wf-box--sm${wide ? " ae-w" : ""}" type="text" name="${name}" aria-label="${label}" value="${value}" autocomplete="off" spellcheck="false"${placeholder === null ? null : html` placeholder="${placeholder}"`}${type === null ? null : html` data-type="${type}"`}${off ? html` disabled` : null}>${hint === null ? null : why(hint)}${errSlot(name)}`;
}

/** What starts a new one, by kind: the forge's events, a schedule, or a link to the forms that are elsewhere. */
function newStarts(view, kind) {
  const editor = view?.data?.triggerEditor ?? {};
  const pre = preOf(view);
  const chosen = FORGE_EVENTS.some(([k]) => k === pre.kind) ? pre.kind : "label";
  const checked = (on) => (on === true ? html` checked` : null);
  const forges = Array.isArray(editor.forges) ? editor.forges : [];
  const kinds = html`<nav class="seg ae-kinds" aria-label="Starts when">${NEW_KINDS.map(([k, label]) => html`<a href="${hrefOf("trigger-add", k === "forge" ? {} : { starts: k })}"${k === kind ? html` aria-current="page"` : null}>${label}</a>`)}</nav>`;
  if (kind === "always") return html`${kinds}${props([["Runs", "all the time, beside the job slots"], ["Its form", html`<a class="link" href="${hrefOf("resident-new")}">${EDIT_WORDS.alwaysLink}</a>`]])}${note("A service of its own, with an image, a folder and a day's money.")}`;
  // Issue #1359 row 6: their forms stand below this part, each a preview of its own (`p-wae-watch`, `p-wae-learn`).
  if (kind === "watch") return html`${kinds}${note(WATCH_LEARN_WORDS.belowWatch)}`;
  if (kind === "learning") return html`${kinds}${note(WATCH_LEARN_WORDS.belowLearn)}`;
  if (kind === "merge") return html`${kinds}${note(MAIN_FORM_WORDS.below)}`;
  if (kind === "schedule") {
    return html`${kinds}<input type="hidden" name="kind" value="cron">${props([
      ["Its name in the file", newBox({ name: "id", label: "Its name in the file", placeholder: "docs-links", value: shown(pre.id) })],
      ["Pattern", newBox({ name: "pattern", label: "Pattern", placeholder: "0 2 * * *", value: shown(pre.pattern), hint: "5 or 6 fields, in the machines' own time" })],
      ["Folder", newBox({ name: "folder", label: "Folder", placeholder: "/srv/docs", value: shown(pre.folder), hint: "a git folder on the machine that serves it" })],
    ])}<div class="field"><span class="field__l">Its task</span><textarea class="wf-box ae-w" name="task" rows="3" aria-label="Its task" placeholder="Look for broken links in docs/ and fix them. Change nothing else.">${ui.textareaText(shown(pre.task))}</textarea>${why("A schedule has no issue, so this is its whole prompt. Only a person writes it.")}${errSlot("task")}</div>`;
  }
  // No forge set up: the list is required and holds nothing, so Save sends nothing, never a default forge.
  const forgeSelect = forges.length === 0 ? html`<select class="select" name="forge" aria-label="Forge" required></select>${say(Array.isArray(editor.forges) ? FORGE_NONE_HINT : FORGE_UNREAD_HINT, "attention")}<div class="tk__acts">${ui.btn({ href: hrefOf("connections"), kind: ["sm"], icon: "chev-r", label: "Open Connections" })}</div>` : html`<select class="select" name="forge" aria-label="Forge">${forges.map((f) => html`<option value="${f}"${f === pre.forge ? html` selected` : null}>${FORGE_NAMES[f] ?? f}</option>`)}</select>`;
  const event = html`<select class="select" name="kind" aria-label="Event">${FORGE_EVENTS.map(([k, label]) => html`<option value="${k}"${k === chosen ? html` selected` : null}>${label}</option>`)}</select>`;
  // Each event's fields, shown and sent only while it is chosen (the script's `triggerFields`): a hidden one's controls are disabled.
  const group = (k, body) => html`<div data-trigger-kind="${k}"${k === chosen ? null : html` hidden`}>${body}</div>`;
  const words = Object.entries(PR_ACTIONS).map(([forge, acts]) => [`On ${FORGE_NAMES[forge] ?? forge}`, code([...acts].join(" "))]);
  return html`${kinds}${props([["Forge", forgeSelect], ["Event", event]])}
${group("label", props([["Labels, any of", newBox({ name: "labels", label: "Labels", type: "list", placeholder: "pi:fix-refund", value: chosen === "label" ? shown(pre.labels ?? pre.any) : "", off: chosen !== "label" })], ["Where", "in every repository pi-dispatch is connected to; on Azure DevOps, name its repository"], ["Repository", newBox({ name: "repository", label: "Repository", placeholder: "only on Azure DevOps", value: chosen === "label" ? shown(pre.repository) : "", off: chosen !== "label" })]]))}
${group("comment", props([["Phrase", newBox({ name: "phrase", label: "Phrase", placeholder: "@pi", value: chosen === "comment" ? shown(pre.phrase) : "", off: chosen !== "comment" })], ["Repository", newBox({ name: "repository", label: "Repository", placeholder: "only on Azure DevOps", value: chosen === "comment" ? shown(pre.repository) : "", off: chosen !== "comment" })]]))}
${group("pull_request", html`${props([["Actions, in its forge's words", newBox({ name: "action", label: "Actions", type: "list", placeholder: "opened synchronize", value: chosen === "pull_request" ? shown(pre.action) : "", off: chosen !== "pull_request" })], ["Review says", newBox({ name: "reviewState", label: "Review states", type: "list", placeholder: "every verdict, unless you narrow it", value: chosen === "pull_request" ? shown(pre.reviewState) : "", off: chosen !== "pull_request" })], ["Labels, any of", newBox({ name: "labels", label: "Labels", type: "list", placeholder: "needed for labeled", value: chosen === "pull_request" ? shown(pre.labels ?? pre.any) : "", off: chosen !== "pull_request" })], ...words])}`)}
${group("issue", props([["Its number", newBox({ name: "number", label: "Its number", type: "int", placeholder: "any", value: chosen === "issue" ? shown(pre.number) : "", off: chosen !== "issue" })], ["How often", html`<label class="wf-check"><input type="checkbox" name="once"${chosen === "issue" ? checked(pre.once) : html` disabled`}> Once</label>${why("once needs a number, and is spent after one run")}`], ["Who may close it", "someone with write access"]]))}
${note("A label names no repository on GitHub, GitLab or Forgejo: it starts in every repository pi-dispatch is connected to, and two automations need two labels.")}${editor.githubRestart === true ? tile(EDIT_WORDS.restartButton, EDIT_WORDS.restart) : null}`;
}

/** `p-wae-parts`: the parts of a new one, as one form whose Save previews it. */
export function newParts(view) {
  if (!canAct(view)) return null;
  if (!changesOffered(view)) return wfCard({ title: EDIT_WORDS.partsTitle, body: say(noChangeText(view), "attention") });
  const kind = kindOf(view);
  if (changing(view)) return null;
  // Issue #1359 row 6: a watch and a learning automation are forms of their own below this (`p-wae-watch`, `p-wae-learn`), so
  // this card only says what starts it and offers the other kinds.
  if (OWN_FORMS.includes(kind)) return wfCard({ title: "Starts when", sub: NEW_KINDS.find(([k]) => k === kind)[1], body: html`${draftIn(view) === null ? null : say(view.data?.draftFromCard === true ? EDIT_WORDS.drafted : EDIT_WORDS.linked)}${newStarts(view, kind)}` });
  const elsewhere = kind === "always" || OWN_FORMS.includes(kind);
  const editor = view?.data?.triggerEditor ?? {};
  const blessed = (Array.isArray(editor.backends) ? editor.backends : []).map((b) => (typeof b === "string" ? b : b?.name)).filter((n) => typeof n === "string");
  const dflt = editor.defaults ?? {};
  const turns = dflt.maxTurns ?? 30, cap = deploymentCapOf(dflt.maxCostUsd);
  const pre = preOf(view);
  const checked = (on) => (on === true ? html` checked` : null);
  const parts = [
    part({ key: "name", icon: "edit", title: "Called", says: "not set", open: true, body: props([["Name", newBox({ name: "name", label: "Name", placeholder: "Fix refund issues", hint: EDIT_WORDS.name })]]) }),
    // A part a draft or a recipe filled says what it holds, and is closed, as the card draws a filled one; one nothing filled is open.
    part({ key: "start", icon: "tag", title: "Starts when", says: startsLine(pre) ?? "not set", open: startsLine(pre) === null, body: newStarts(view, kind) }),
    ...(elsewhere ? [] : [
      part({ key: "runs", icon: "bolt", title: "Runs", says: runsLine(pre) ?? "not set", open: runsLine(pre) === null, body: html`${props([
        ["Skill", html`<input class="wf-box wf-box--sm" type="text" name="flow" aria-label="Skill" list="wae-new-flows" autocomplete="off" spellcheck="false" placeholder="fix" value="${shown(pre.flow)}"><datalist id="wae-new-flows">${(editor.flows ?? []).map((f) => html`<option value="${typeof f === "string" ? f : f.name}"></option>`)}</datalist>${errSlot("flow")}`],
        ["Model", html`${newBox({ name: "model", label: "Model", placeholder: dflt.model ?? "the deployment's", value: shown(pre.model) })}`],
        ["Provider", newBox({ name: "provider", label: "Provider", placeholder: dflt.provider ?? "the deployment's", value: shown(pre.provider) })],
        [VENUE_LABEL, html`<select class="select" name="backend" aria-label="${VENUE_LABEL}"><option value="">the deployment's, ${dflt.backend ?? "local"}</option>${blessed.map((name) => html`<option value="${name}"${name === pre.backend ? html` selected` : null}>${name}</option>`)}</select>${why("only those blessed here")}${errSlot("backend")}`],
      ])}<h3 class="wf-h4">While a run goes</h3><ul class="setl ae-set">${["progress", "statusComment", "steer", "recover"].filter((k) => kind !== "schedule" || !["statusComment", "recover"].includes(k)).map((k) => setRow(RUN_OPTION_WORDS[k], `run.${k}`, html`<label class="wf-sw"><input type="checkbox" name="${k}" aria-label="${RUN_OPTION_WORDS[k]}"${checked(pre[k])}></label>${errSlot(k)}`))}</ul>${note("Its model pool, image, skills folder, servers and tools are set on its Edit tab once it is saved.")}` }),
      // Issue #1567: whether it stops to ask, how long its sandbox waits, and its locks, with which it gives back meanwhile.
      part({ key: "asks", icon: "comment", title: "When it asks", says: "it does not stop to ask. No lock", body: html`${kind === "schedule" ? note("A schedule has no issue to ask on, so it does not stop to ask.") : html`<ul class="setl ae-set">${setRow(EDIT_WORDS.asks, "run.awaitInput", html`<label class="wf-sw"><input type="checkbox" name="asksOn" aria-label="${EDIT_WORDS.asks}"></label>`)}</ul>`}${props([
        ...(kind === "schedule" ? [] : [["While it waits for an answer", newBox({ name: "pauseHours", label: EDIT_WORDS.pauseHours, type: "int", placeholder: "its run ends", hint: EDIT_WORDS.pauseHint })]]),
        ["One at a time with", newBox({ name: "locks", label: "Locks", type: "list", placeholder: "no lock", hint: "up to four names: every job that names the same lock runs one at a time, on any machine" })],
        ...(kind === "schedule" ? [] : [[EDIT_WORDS.giveBack, newBox({ name: "giveBack", label: EDIT_WORDS.giveBack, type: "list", placeholder: "none", hint: EDIT_WORDS.giveBackHint })]]),
      ])}` }),
      // A turn limit the draft sets is said, and opens the part, so it is read before it is saved.
      part({ key: "limits", icon: "spend", title: "Limits", says: pre.maxTurns === undefined ? `the deployment's: ${cap !== null ? `$${cap} a run` : "no dollar cap"}, ${turnLimitText(turns)} turns` : `${cap !== null ? `the deployment's $${cap} a run` : "no dollar cap"}; ${isNoLimit(pre.maxTurns) ? "no turn limit" : `${pre.maxTurns} turns`}`, open: pre.maxTurns !== undefined || pre.memory !== undefined || pre.cpus !== undefined, body: html`${props([
        ["Dollars a run, with an API key", html`<span class="ae-lim">${newBox({ name: "maxCostUsd", label: "Dollars a run", placeholder: cap !== null ? `the deployment's $${cap}` : "none" })}<label class="wf-check"><input type="checkbox" name="maxCostUsdNone"> ${NO_LIMIT_WORDS.label}</label></span>`],
        ["List price a run, on a plan", html`<span class="ae-lim">${newBox({ name: "maxSubscriptionUsd", label: "List price a run", placeholder: "none" })}</span>`],
        ["Turns a run", html`<span class="ae-lim">${newBox({ name: "maxTurns", label: "Turns a run", type: "turns", placeholder: `the deployment's ${turnLimitText(turns)}`, value: isNoLimit(pre.maxTurns) ? "" : shown(pre.maxTurns) })}<label class="wf-check"><input type="checkbox" name="maxTurnsNone"${checked(isNoLimit(pre.maxTurns))}> ${NO_LIMIT_WORDS.label}</label></span>`],
      ])}<h3 class="wf-h4">${EDIT_WORDS.sizeTitle}</h3>${props([
        ["Memory a job", newBox({ name: "memory", label: "Memory a job", placeholder: "its project's", value: shown(pre.memory), hint: EDIT_WORDS.sizeMemory })],
        ["CPUs a job", newBox({ name: "cpus", label: "CPUs a job", placeholder: "its project's", value: pre.cpus === undefined ? "" : String(pre.cpus), hint: EDIT_WORDS.sizeCpus })],
      ])}${stopsList(view)}${note(NO_LIMIT_WORDS.keeps)}` }),
      // Issue #1310: its own review, switched with its skill and what one may cost; Save's preview says it as the widening it is.
      part({ key: "chain", icon: "chain", title: "Its chain", id: "p-wae-chain", says: "no review. You merge", body: html`${chainStages({ flow: pre.flow, type: kind === "schedule" ? "cron" : "label" }, { review: html`<label class="wf-sw"><input type="checkbox" name="reviewOn" aria-label="Review"></label>`, reviewSmall: "after the checks, once a head: a second agent on its model, with no token", reviewOff: true, repairOff: true, ...(kind === "schedule" ? { repair: "not here: follow-ups go back only to a pull request on a label's runs" } : { mends: html`<label class="wf-sw"><input type="checkbox" name="roundsOn" aria-label="Repair"></label>`, repair: EDIT_WORDS.repairNew }) })}${reviewBoxes({ flow: "", cap: "", names: { flow: "reviewFlow", cap: "reviewMaxCostUsd" }, disabled: false })}${kind === "schedule" ? null : props([["Rounds a task", html`<input class="wf-box wf-box--sm" type="number" name="rounds" data-type="int" min="1" max="${String(FOLLOW_UP_TRIES_MAX)}" placeholder="${String(FOLLOW_UP_TRIES)}" aria-label="Rounds a task">${why(EDIT_WORDS.roundsNew)}${errSlot("rounds")}`]])}${note(kind === "schedule" ? "A schedule in a folder opens no pull request, so it has no review: save one on a repository from its lines below." : EDIT_WORDS.reviewAfter)}` }),
      part({ key: "jobs", icon: "box", title: "Its jobs get", says: "no project keys; every staged package; no MCP server", body: note("A new automation opts out of its project's keys. Its keys, extensions, servers and tools are switched on its Edit tab once it is saved, each after a preview.") }),
    ]),
  ];
  const acts = elsewhere ? null : html`<div class="tk__acts">${ui.btn({ type: "submit", kind: ["sm", "primary"], icon: "done", label: EDIT_WORDS.save })}</div>`;
  const recipe = recipeOf(view);
  const from = draftIn(view) !== null ? say(view.data?.draftFromCard === true ? EDIT_WORDS.drafted : EDIT_WORDS.linked) : recipe === null ? null : say(html`From the recipe <b>${recipe.title}</b>: its fields are filled in, and every one is yours to change.`);
  return wfCard({ title: EDIT_WORDS.partsTitle, sub: EDIT_WORDS.partsSub, body: html`${from}<form class="act" id="${NEW_FORM}" data-action="automation-add" data-structured="trigger" data-field-exact data-slot-to="${NEW_CHANGE_AT}" autocomplete="off"><div class="ae-parts">${parts}</div>${acts}</form>` });
}

/** `p-wae-preview`: where Save's preview opens, with what it says. */
export function newChange(view) {
  if (!mayAdd(view) || kindOf(view) === "always") return null;
  return wfCard({ title: EDIT_WORDS.newChangeTitle, sub: shownPath("triggers.json"), body: html`${note(OWN_FORMS.includes(kindOf(view)) ? EDIT_WORDS.newFormFoot : EDIT_WORDS.newChangeFoot)}<div id="${NEW_CHANGE_AT}"></div>` });
}

/** `p-wae-paste`: lines pasted as JSON, previewed as they are. */
export function newPaste(view) {
  // A watch and a learning automation are not entries of the add's: their own forms stand on their pages.
  if (!mayAdd(view) || ["watch", "learning"].includes(kindOf(view))) return null;
  return wfCard({ title: EDIT_WORDS.pasteTitle, sub: EDIT_WORDS.pasteSub, body: html`<form class="act" data-action="automation-add" data-field-exact data-slot-to="${NEW_CHANGE_AT}" autocomplete="off"><div class="field"><textarea class="wf-box ae-w" name="entry" data-type="json" rows="4" aria-label="Its lines, as JSON" placeholder='{"on": {"type": "label", "any": ["pi:fix-refund"]}, "run": {"kind": "github", "flow": "fix"}}'></textarea>${errSlot("entry")}</div><div class="tk__acts">${ui.btn({ type: "submit", kind: ["sm"], icon: "edit", label: EDIT_WORDS.pastePreview })}</div></form>${note(EDIT_WORDS.pasteFoot)}` });
}

/** `p-wae-reach`: the tile of what comes later. */
export const newReach = (view) => (mayAdd(view) ? wfCard({ title: EDIT_WORDS.reachTitle, body: html`${note(EDIT_WORDS.reachText)}<div class="tk__acts">${ui.btn({ kind: ["ghost", "sm"], icon: "chev-r", label: EDIT_WORDS.reachOpen, href: hrefOf("network") })}</div>` }) : null);
/** `p-wae-labels` (issue #1321): where a machine's label is asked for, and the labels the live machines hold. */
export const newLabels = (view) => {
  if (!mayAdd(view)) return null;
  const held = labelsHeld(view.data?.snapshot ?? {});
  return wfCard({ title: EDIT_WORDS.labelsTitle, body: html`${say(EDIT_WORDS.labelsText)}${note(held.length === 0 ? EDIT_WORDS.labelsNone : labelsHeldHint(view).trim())}` });
};

/** New automation's line under its title, or why it is not drawn. */
export const newTitleLine = (view) => (!canAct(view) ? EDIT_WORDS.readOnly : changing(view) ? EDIT_WORDS.changeLine : "Say it in a sentence or fill it in; you see the change before it is saved.");
