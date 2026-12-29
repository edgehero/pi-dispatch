/**
 * New automation (issue #1710, the WorkAutomationNewCalm card): what should start pi, what should it do, and is that what you meant.
 *
 *   `/automation/triggers/new`, `?starts=<kind>` one way to start it, `?recipe=` and `?draft=` what fills the form
 *     p-wanc-say     one sentence, from which the Assistant fills in the rest, or by hand where none is set up;
 *     p-wanc-does    what it will do, in four steps, drawn from the fields as they are typed;
 *     p-wanc-set     its settings, a line each, whose fields are the one form;
 *     p-wanc-json    lines pasted as JSON, a Delete's among them (`?starts=json`);
 *     p-wae-watch, p-wae-learn, p-wae-main   a watch, a learning automation, a test after a merge: each a form of its own;
 *     p-wanc-save    what happens when it is saved, with Save, and where its preview opens;
 *     p-wanc-kinds   every other way to start one.
 *
 * Nothing on this page writes: Save asks for the preview, which says the automation in words, each widening on its own line, and its lines in
 * the file, before one Confirm. The steps say what the fields hold and never what the page guesses: a field that is empty is said to be.
 */
import { AUTOMATION_NAME_MAX } from "@edgehero/pi-dispatch/automation-name";
import { FOLLOW_UP_TRIES, FOLLOW_UP_TRIES_MAX } from "@edgehero/pi-dispatch/follow-up";
import { NO_LIMIT_WORDS, isNoLimit, turnLimitText } from "../../no-limit-words.mjs";
import { PR_ACTIONS } from "@edgehero/pi-dispatch/triggers";
import { TRIGGER_RECIPES } from "../../trigger-recipes.mjs";
import { RUN_OPTION_WORDS } from "../../trigger-edit-core.mjs";
import { VENUE_LABEL, docsHref } from "../../words.mjs";
import { hrefOf } from "../addresses.mjs";
import { html } from "../html.mjs";
import * as ui from "../kit.mjs";
import { labelsHeld } from "../trigger-sandbox.mjs";
import { EDIT_WORDS, NEW_CHANGE_AT, NEW_KINDS, LIMITS_UNREAD, deploymentLimits, stopsList } from "./automation-edit.mjs";
import { wfCard } from "./automation-page.mjs";
import { canAct, changesOffered, noChangeText } from "./common.mjs";
import { listedResidentsOf } from "./residents.mjs";
import { SETTING_FORM, settingEdits, settingField, settingSaid } from "./setting-edit.mjs";
import { FORGE_NONE_HINT, FORGE_UNREAD_HINT, labelsHeldHint } from "./trigger.mjs";

/** The page's own words. What it shares with the Edit tab is in `EDIT_WORDS`. */
export const NEW_WORDS = Object.freeze({
  say: "What should start pi, and what should it do?",
  template: "Start from a template",
  fill: "Fill in the rest",
  again: "Fill in the rest again",
  foot: "The Assistant answers with a card that fills this page. Nothing is saved until you save it here.",
  does: "What it will do",
  set: "Its settings",
  save: "When you save it",
  saveFirst: "You read it first, with its lines in the file, and confirm it.",
  kinds: "Or start it another way",
  more: "Every other setting",
  moreAt: "on its Edit tab, once it is saved",
  none: "not said yet",
  json: "Paste it as JSON",
});
const W = NEW_WORDS;
/** The one form's id, by which Save, which stands beside it, sends it. */
export const NEW_FORM = "wae-new";

const say = (words, tone = null) => html`<p class="${tone === null ? "wf-say" : `wf-say tone-${tone}`}"><span>${words}</span></p>`;
const note = (words) => html`<p class="wf-sys__l">${words}</p>`;
const code = (text) => html`<span class="code">${text}</span>`;
const err = (field) => html`<p class="field__err" data-field-error="${field}" hidden></p>`;
/** Each forge as the page names it. */
const FORGE_NAMES = Object.freeze({ github: "GitHub", gitlab: "GitLab", forgejo: "Forgejo", azure: "Azure DevOps" });
/** The events of a forge automation, as the form names them, each the add's kind. */
const FORGE_EVENTS = Object.freeze([["label", "An issue gets a label"], ["comment", "Someone writes a phrase"], ["pull_request", "A pull request changes"], ["issue", "An issue or a pull request closes"]]);
/** The kinds with a form of their own (`p-wae-watch`, `p-wae-learn`, `p-wae-main`), each with its own preview. */
const OWN_FORMS = Object.freeze(["watch", "learning", "merge"]);

// ---- what the page opened with ----------------------------------------------------------------------------------------------------------

/** A recipe's fields, where the page was opened from one (`?recipe=`, Setup's): form defaults, never a write. */
const recipeOf = (view) => TRIGGER_RECIPES[view?.query?.recipe] ?? null;
/** The Assistant's draft, where its card opened the page (`?draft=`): form values, never a write. */
const draftIn = (view) => (view?.query?.draft && typeof view.query.draft === "object" ? view.query.draft : null);
/** What fills the form: the draft, else the recipe's fields, else nothing. */
const preOf = (view) => draftIn(view) ?? recipeOf(view)?.fields ?? {};
/** Which way to start it the page draws (`?starts=`), a draft's or a recipe's, else a label. */
export const newKindOf = (view) => (NEW_KINDS.some(([k]) => k === view?.query?.starts) ? view.query.starts : preOf(view).kind === "cron" ? "schedule" : ["watch", "learning"].includes(preOf(view).kind) ? preOf(view).kind : "forge");
/** The event the forge's form opens on. */
const eventOf = (view) => (FORGE_EVENTS.some(([k]) => k === preOf(view).kind) ? preOf(view).kind : view?.query?.starts === "phrase" ? "comment" : "label");
/** Whether a person may add one here. */
const mayAdd = (view) => canAct(view) && changesOffered(view);
/** Issue #1359 row 6: the address names a source or a learning automation to change, so the page is that one's form alone. */
const changing = (view) => typeof view?.query?.source === "string" || typeof view?.query?.dispatcher === "string";
/** Whether the page draws the one form of lines. */
const formed = (view) => mayAdd(view) && !changing(view) && ["forge", "phrase", "schedule"].includes(newKindOf(view));
/** A value as a box shows it: a list as its words, a number as its digits. */
const shown = (value) => (Array.isArray(value) ? value.join(" ") : typeof value === "string" ? value : Number.isSafeInteger(value) ? String(value) : "");
/** Several names as a sentence says them. */
const ors = (value) => { const words = shown(value).split(/[\s,]+/).filter(Boolean); return words.length === 0 ? null : words.join(" or "); };

/** `p-wanc-say`: the sentence the Assistant reads, or by hand where none is set up; and what filled the page in, where something did. */
export function newSay(view) {
  if (!mayAdd(view) || changing(view)) return null;
  const chat = (listedResidentsOf(view)?.fleetChat ?? null) !== null, recipe = recipeOf(view), draft = draftIn(view) !== null;
  const from = draft ? say(view.data?.draftFromCard === true ? EDIT_WORDS.drafted : EDIT_WORDS.linked) : recipe === null ? null : say(html`From the template <b>${recipe.title}</b>. Change what you like.`);
  // A watch, a learning automation and a test after a merge have a form that asks more than a sentence, so it is on the page before this one.
  if (OWN_FORMS.includes(newKindOf(view))) return from;
  const end = html`<a class="link" href="${hrefOf("starters")}">${W.template}</a>`;
  if (!chat) return wfCard({ title: W.say, end, body: html`${from}${note(EDIT_WORDS.offText)}<div class="tk__acts">${ui.outLink({ href: docsHref("docs/fleet-chat.md#declaring-it"), label: EDIT_WORDS.setUp, btn: ["sm"] })}</div>` });
  return wfCard({ title: W.say, end, body: html`${from}<textarea class="textarea" id="wae-say" rows="3" maxlength="2000" aria-label="In a sentence" placeholder="When an issue gets the label pi:fix-refund, fix it and open a pull request. Have the change reviewed."></textarea><div class="tk__acts"><button class="btn btn--sm" type="button" data-chat-say="${EDIT_WORDS.sentenceLead}" data-chat-say-field="wae-say">${ui.icon("edit", { size: "sm" })}${draft ? W.again : W.fill}</button></div>${from === null ? note(W.foot) : null}` });
}

// ---- words that follow the fields -------------------------------------------------------------------------------------------------------

/**
 * Words that say what a field of the form holds, drawn from what filled it and kept true by the script (`newSays`): `%` in `text` is the
 * value, `none` stands where it is empty. `when` draws a piece only while the field has that value ("1" is a box that is ticked).
 */
const follows = (name, value, text, none) => html`<span data-new-of="${name}" data-new-say="${text}" data-new-none="${none}">${value === null || value === undefined || value === "" ? none : text.split("%").join(value)}</span>`;
const when = (name, is, on, body) => html`<span data-new-of="${name}" data-new-is="${is}"${on ? null : html` hidden`}>${body}</span>`;
/** What the repository's field says, on the one forge that asks for it: every other forge starts a rule in all of its repositories, whatever stands there. */
const byForge = (view, azure, other) => {
  const forges = view?.data?.triggerEditor?.forges, pre = preOf(view);
  if (!Array.isArray(forges) || forges.length === 0) return other;
  const now = forges.includes(pre.forge) ? pre.forge : forges[0];
  return forges.map((f) => when("forge", f, f === now, f === "azure" ? azure : other));
};
/** One text for each event, of which the chosen one is drawn. */
const byEvent = (view, texts) => FORGE_EVENTS.map(([k]) => when("kind", k, eventOf(view) === k, texts[k]));

/** `p-wanc-does`: four steps, in the look of an automation's own. */
export function newDoes(view) {
  if (!formed(view)) return null;
  const pre = preOf(view), schedule = newKindOf(view) === "schedule", event = eventOf(view), of = (kind, value) => (event === kind ? value : null);
  const step = (glyph, title, small) => html`<li class="sp__s sp__s--set"><i>${ui.icon(glyph, { size: "sm" })}</i><b>${title}</b><small>${small}</small></li>`;
  // Azure DevOps names its one repository; every other forge starts it in all of them.
  const where = byForge(view, follows("repository", ["label", "comment"].includes(event) ? shown(pre.repository) : null, ", in %", ", in the one you name"), ", in any repository");
  const first = schedule ? step("clock", "On a schedule", follows("pattern", shown(pre.pattern), "%", "when is not said yet"))
    : step("bolt", byEvent(view, Object.fromEntries(FORGE_EVENTS)), byEvent(view, {
      label: html`${follows("labels", of("label", ors(pre.labels ?? pre.any)), "%", "which one is not said yet")}${where}`,
      comment: html`${follows("phrase", of("comment", shown(pre.phrase)), "%", "which one is not said yet")}${where}`,
      pull_request: follows("action", of("pull_request", ors(pre.action)), "%", "how is not said yet"),
      issue: follows("number", of("issue", shown(pre.number)), "number %", "any of them"),
    }));
  const second = step("edit", "pi works on it", follows("flow", shown(pre.flow), "with the skill %", "its skill is not said yet"));
  const rest = schedule ? [step("folder", "It stays in the folder", "nothing is checked or merged after it")]
    : [step("shield", html`${when("reviewOn", "", true, "The checks run")}${when("reviewOn", "1", false, "A review")}`, html`${when("reviewOn", "", true, "those of the repository")}${when("reviewOn", "1", false, "after the checks")}`), step("pr", "You merge", "pi merges nothing by itself")];
  return wfCard({ title: W.does, body: html`<ol class="sp">${[first, second, ...rest]}</ol>` });
}

// ---- its settings -----------------------------------------------------------------------------------------------------------------------

/** A box of the form, read by the form's own handler (`data-structured="trigger"`). `value` is what filled it in, which a person may not have written. */
const input = ({ name, label, placeholder = null, type = null, value = "", off = false, said = {} }) => html`<input class="input" type="text" name="${name}" aria-label="${label}" value="${value}" autocomplete="off" spellcheck="false"${settingSaid({ none: "none", ...said })}${placeholder === null ? null : html` placeholder="${placeholder}"`}${type === null ? null : html` data-type="${type}"`}${off ? html` disabled` : null}>`;
const boxed = ({ hint = null, ...of }) => settingField({ label: of.label, control: input(of), hint, error: of.name });
const tick = (name, words, on = false, said = null) => html`<label class="wf-check"><input type="checkbox" name="${name}"${settingSaid(said ?? { on: words, off: "no" })}${on ? html` checked` : null}> ${words}</label>`;
/** A switch in a row, as the Edit tab draws one. */
const switchRow = (name, title, sub, on = false) => html`<li class="setr"><span><b>${title}</b><small>${sub}</small></span><label class="wf-sw"><input type="checkbox" name="${name}" aria-label="${title}"${settingSaid({ on: `${title.charAt(0).toLowerCase()}${title.slice(1)}`, off: "off" })}${on ? html` checked` : null}></label></li>`;
const switches = (rows) => html`<ul class="setl ae-set">${rows}</ul>`;

/** What starts one on the forge: the forge, its event, and that event's own fields. */
function forgeFields(view) {
  const editor = view?.data?.triggerEditor ?? {}, pre = preOf(view), chosen = eventOf(view), forges = Array.isArray(editor.forges) ? editor.forges : [];
  // No forge set up: the list is required and holds nothing, so Save sends nothing, never a default forge.
  const forge = forges.length === 0 ? html`<select class="select" name="forge" aria-label="Forge" required></select>${say(Array.isArray(editor.forges) ? FORGE_NONE_HINT : FORGE_UNREAD_HINT, "attention")}<div class="tk__acts">${ui.btn({ href: hrefOf("connections"), kind: ["sm"], icon: "chev-r", label: "Open Connections" })}</div>`
    : html`<select class="select" name="forge" aria-label="Forge">${forges.map((f, i) => html`<option value="${f}"${(forges.includes(pre.forge) ? f === pre.forge : i === 0) ? html` selected` : null}>${FORGE_NAMES[f] ?? f}</option>`)}</select>`;
  const event = html`<select class="select" name="kind" aria-label="Event">${FORGE_EVENTS.map(([k, label]) => html`<option value="${k}"${k === chosen ? html` selected` : null}>${label}</option>`)}</select>`;
  // Each event's fields, shown and sent only while it is chosen (the script's `triggerFields`): a hidden one's controls are disabled.
  const group = (k, body) => html`<div data-trigger-kind="${k}"${k === chosen ? null : html` hidden`}>${body}</div>`;
  const of = (k, field) => ({ ...field, value: k === chosen ? field.value : "", off: k !== chosen });
  const azure = (k) => boxed(of(k, { name: "repository", label: "Repository", placeholder: "on Azure DevOps alone", value: shown(pre.repository), hint: "Any other forge starts it in every repository." }));
  const words = Object.entries(PR_ACTIONS).map(([f, acts]) => html`<br>On ${FORGE_NAMES[f] ?? f} ${code([...acts].join(" "))}`);
  return html`<div class="ew-f">${settingField({ label: "Forge", control: forge, error: "forge" })}${settingField({ label: "Event", control: event, error: "kind" })}</div>
${group("label", html`<div class="ew-f">${boxed(of("label", { name: "labels", label: "Labels, any of", type: "list", placeholder: "pi:fix-refund", value: shown(pre.labels ?? pre.any), hint: "Two automations need two labels." }))}${azure("label")}</div>`)}
${group("comment", html`<div class="ew-f">${boxed(of("comment", { name: "phrase", label: "Phrase", placeholder: "@pi", value: shown(pre.phrase) }))}${azure("comment")}</div>`)}
${group("pull_request", html`${boxed(of("pull_request", { name: "action", label: "What changes, in its forge's words", type: "list", placeholder: "opened synchronize", value: shown(pre.action), hint: words }))}${boxed(of("pull_request", { name: "reviewState", label: "Review says", type: "list", placeholder: "every verdict, unless you narrow it", value: shown(pre.reviewState) }))}${boxed(of("pull_request", { name: "labels", label: "Labels, any of", type: "list", placeholder: "needed for labeled", value: shown(pre.labels ?? pre.any) }))}`)}
${group("issue", html`${boxed(of("issue", { name: "number", label: "Its number", type: "int", placeholder: "any", value: shown(pre.number) }))}<label class="wf-check"><input type="checkbox" name="once"${settingSaid({ on: "once", off: "each time" })}${chosen !== "issue" ? html` disabled` : pre.once === true ? html` checked` : null}> Once</label>${note("Once needs a number, and is spent after one run. Someone with write access closes it.")}`)}`;
}
/** What starts it, as its line says it before anything is typed; null where nothing does. */
function startsLine(view) {
  const pre = preOf(view), on = FORGE_NAMES[pre.forge] ? ` on ${FORGE_NAMES[pre.forge]}` : "";
  if (newKindOf(view) === "schedule") return shown(pre.pattern) === "" && shown(pre.id) === "" ? null : [shown(pre.id), shown(pre.pattern)].filter(Boolean).join(", ");
  if (pre.kind === "label") return ors(pre.labels ?? pre.any) === null ? null : `an issue gets ${ors(pre.labels ?? pre.any)}${on}`;
  if (pre.kind === "comment") return shown(pre.phrase).trim() === "" ? null : `someone writes ${pre.phrase}${on}`;
  if (pre.kind === "pull_request") return `a pull request ${ors(pre.action) ?? "changes"}${on}`;
  if (pre.kind === "issue") return `${Number.isSafeInteger(pre.number) ? `number ${pre.number}` : "an issue or a pull request"} closes${pre.once === true ? ", once" : ""}${on}`;
  return null;
}

/** The lines, in the order a person fills them in. The first that must be said and is not opens by itself. */
function lines(view) {
  const editor = view?.data?.triggerEditor ?? {}, dflt = editor.defaults ?? {}, pre = preOf(view), schedule = newKindOf(view) === "schedule", { cap, turns, known, capKnown } = deploymentLimits(view), turnsSaid = known ? turnLimitText(turns) : "the deployment's";
  const blessed = (Array.isArray(editor.backends) ? editor.backends : []).map((b) => (typeof b === "string" ? b : b?.name)).filter((n) => typeof n === "string");
  const starts = startsLine(view), held = labelsHeld(view.data?.snapshot ?? {}), options = ["progress", "statusComment", "steer", "recover"].filter((k) => !schedule || !["statusComment", "recover"].includes(k));
  const line = (id, name, value, fields, { own = false, open = false } = {}) => ({ id: `wanc-${id}`, name, value, own, open, fields });
  const model = [pre.provider, pre.model].map(shown).filter(Boolean).join("/"), dfltModel = [dflt.provider, dflt.model].filter((v) => typeof v === "string").join("/");
  const size = [shown(pre.memory), pre.cpus === undefined ? "" : `${pre.cpus} CPUs`].filter(Boolean).join(" and "), limit = pre.maxTurns === undefined ? null : isNoLimit(pre.maxTurns) ? "no limit" : shown(pre.maxTurns);
  const rows = [
    line("name", "Called", "its skill and its row", boxed({ name: "name", label: "Name", placeholder: "Fix refund issues", hint: `At most ${AUTOMATION_NAME_MAX} characters. ${EDIT_WORDS.name}` })),
    schedule
      ? line("starts", "Starts", starts ?? W.none, html`<input type="hidden" name="kind" value="cron"><div class="ew-f">${boxed({ name: "id", label: "Its name in the file", placeholder: "docs-links", value: shown(pre.id) })}${boxed({ name: "pattern", label: "When, as 5 or 6 fields", placeholder: "0 2 * * *", value: shown(pre.pattern), hint: "In the machines' own time." })}</div>${boxed({ name: "folder", label: "Folder", placeholder: "/srv/docs", value: shown(pre.folder), hint: "A git folder on the machine that serves it." })}`, { own: starts !== null, open: starts === null })
      : line("starts", "Starts when", starts ?? W.none, forgeFields(view), { own: starts !== null, open: starts === null }),
    schedule ? line("task", "Its task", shown(pre.task) === "" ? W.none : "written", settingField({ label: "Its task", control: html`<textarea class="textarea" name="task" rows="3" aria-label="Its task"${settingSaid({ hidden: true })} placeholder="Look for broken links in docs/ and fix them. Change nothing else.">${ui.textareaText(shown(pre.task))}</textarea>`, hint: "A schedule has no issue, so this is all it is told. Only a person writes it.", error: "task" }), { own: shown(pre.task) !== "", open: shown(pre.task) === "" }) : null,
    line("does", "Does", shown(pre.flow) === "" ? W.none : `the skill ${shown(pre.flow)}`, settingField({ label: "Skill", control: html`<input class="input" type="text" name="flow" aria-label="Skill" list="wae-new-flows" autocomplete="off" spellcheck="false"${settingSaid({ as: "the skill %", none: W.none })} placeholder="fix" value="${shown(pre.flow)}"><datalist id="wae-new-flows">${(editor.flows ?? []).map((f) => html`<option value="${typeof f === "string" ? f : f.name}"></option>`)}</datalist>`, error: "flow" }), { own: shown(pre.flow) !== "", open: shown(pre.flow) === "" }),
    line("models", "Models", model === "" ? (dfltModel === "" ? "the deployment's" : dfltModel) : model, html`<div class="ew-f">${boxed({ name: "provider", label: "Provider", placeholder: dflt.provider ?? "the deployment's", value: shown(pre.provider) })}${boxed({ name: "model", label: "Model", placeholder: dflt.model ?? "the deployment's", value: shown(pre.model) })}</div>${note("A pool of models is chosen on its Edit tab, once it is saved.")}`, { own: model !== "" }),
    line("paid", "A run, paid", !capKnown ? null : cap === null ? "no limit" : `$${cap}`, html`${boxed({ name: "maxCostUsd", label: "Dollars a run", placeholder: !capKnown ? "the deployment's" : cap !== null ? cap : "none", said: { as: "$%" }, hint: !capKnown ? LIMITS_UNREAD : cap === null ? null : `The deployment's $${cap} counts where it is lower.` })}${tick("maxCostUsdNone", NO_LIMIT_WORDS.label, false, { on: "no limit of its own", off: "a limit" })}`),
    line("plan", "A run, on a plan", "no limit", boxed({ name: "maxSubscriptionUsd", label: "List price a run, in dollars", placeholder: "none", said: { as: "$% list price" } })),
    line("turns", "Turns", limit ?? (known ? turnsSaid : null), html`${boxed({ name: "maxTurns", label: "Turns a run", type: "turns", placeholder: turnsSaid, value: isNoLimit(pre.maxTurns) ? "" : shown(pre.maxTurns) })}${tick("maxTurnsNone", NO_LIMIT_WORDS.label, isNoLimit(pre.maxTurns), { on: "no limit", off: "a limit" })}${stopsList(view)}${note(NO_LIMIT_WORDS.keeps)}`, { own: limit !== null }),
    schedule ? null : line("ask", "When it asks", "it does not stop to ask", html`${switches([switchRow("asksOn", EDIT_WORDS.asks, "It stops at its question, and goes on after your answer.")])}${boxed({ name: "pauseHours", label: "Hours its sandbox waits", type: "int", placeholder: "its run ends", said: { as: "waits %h" }, hint: EDIT_WORDS.pauseHint })}`),
    line("locks", "Shares a lock", "none", html`${boxed({ name: "locks", label: "Locks", type: "list", placeholder: "no lock", hint: "Up to four names. Jobs that name the same lock run one at a time, on any machine." })}${schedule ? null : boxed({ name: "giveBack", label: EDIT_WORDS.giveBack, type: "list", placeholder: "none", said: { as: "gives back %" }, hint: `It gives back ${EDIT_WORDS.giveBackHint}` })}`),
    schedule ? null : line("review", "Review after it", "none", html`${switches([switchRow("reviewOn", "Review", "After the checks: a second agent on its model, with no token.")])}${boxed({ name: "reviewFlow", label: "The review's skill", placeholder: "review", said: { as: "the skill %" }, hint: "A skill of the default branch, never the change's own." })}${boxed({ name: "reviewMaxCostUsd", label: "A review at most, in dollars", placeholder: "its automation's limit", said: { as: "$%" }, hint: `It carries this automation's model, venue and time limits; no packages, no keys, no forge token.` })}${note(EDIT_WORDS.reviewAfter)}`),
    schedule ? null : line("repairs", "Repairs", "none", html`${switches([switchRow("roundsOn", "Repair", "A pull request that goes red, stops merging or is rejected goes back to pi in the same session, for an issue's label alone.")])}${settingField({ label: "Rounds a task", control: html`<input class="input" type="number" name="rounds" min="1" max="${String(FOLLOW_UP_TRIES_MAX)}" step="1" value="" placeholder="${String(FOLLOW_UP_TRIES)}" aria-label="Rounds a task" data-type="int"${settingSaid({ as: "% rounds" })}>`, hint: `${EDIT_WORDS.roundsNew}.`, error: "rounds" })}`),
    line("gets", "Its jobs get", "no keys, and every staged package", html`${note("Its keys, servers and tools are switched on its Edit tab once it is saved, each after a preview.")}${note(html`They reach everyone's hosts and its project's. <a class="link" href="${hrefOf("network")}">${EDIT_WORDS.reachOpen}</a>`)}`),
    line("venue", "Runs in", shown(pre.backend) === "" ? dflt.backend ?? "local" : shown(pre.backend), html`${settingField({ label: VENUE_LABEL, control: html`<select class="select" name="backend" aria-label="${VENUE_LABEL}"><option value=""${blessed.includes(pre.backend) ? null : html` selected`}>the deployment's, ${dflt.backend ?? "local"}</option>${blessed.map((name) => html`<option value="${name}"${name === pre.backend ? html` selected` : null}>${name}</option>`)}</select>`, error: "backend" })}${note(EDIT_WORDS.labelsText)}${note(held.length === 0 ? EDIT_WORDS.labelsNone : labelsHeldHint(view).trim())}`, { own: shown(pre.backend) !== "" }),
    line("size", "Memory and CPUs", size === "" ? "its project's" : size, html`<div class="ew-f">${boxed({ name: "memory", label: "Memory", placeholder: "its project's", value: shown(pre.memory), hint: "Such as 512m or 6g." })}${boxed({ name: "cpus", label: "CPUs", placeholder: "its project's", value: pre.cpus === undefined ? "" : String(pre.cpus), hint: "From 0.25." })}</div>`, { own: size !== "" }),
    line("while", "While it runs", options.filter((k) => pre[k] === true).map((k) => RUN_OPTION_WORDS[k].toLowerCase()).join(", ") || "none", switches(options.map((k) => html`${switchRow(k, RUN_OPTION_WORDS[k], RUN_OPTION_SAYS[k], pre[k] === true)}`)), { own: options.some((k) => pre[k] === true) }),
    { name: W.more, value: W.moreAt },
  ].filter((row) => row !== null);
  const first = rows.findIndex((row) => row.open === true);
  return rows.map((row, i) => ({ ...row, open: i === first }));
}
/** What each run option does, in a line. */
const RUN_OPTION_SAYS = Object.freeze({
  progress: "Its run and its task show where it is.",
  statusComment: "On the issue or the pull request: numbers, never its words.",
  steer: "You can message it while it runs.",
  recover: "From its last checkpoint after a machine stops, twice at most.",
});

/** `p-wanc-set`: its settings as one form, which Save, beside it, sends. */
export function newSettings(view) {
  if (!canAct(view) || changing(view)) return null;
  if (!changesOffered(view)) return wfCard({ title: W.set, body: say(noChangeText(view), "attention") });
  if (newKindOf(view) === "always") return wfCard({ title: "Always on", body: html`${note("A service of its own beside the job slots, with an image, a folder and a day's money.")}<div class="tk__acts">${ui.btn({ kind: ["sm"], icon: "chev-r", label: EDIT_WORDS.alwaysLink, href: hrefOf("resident-new") })}</div>` });
  if (!formed(view)) return null;
  return wfCard({ title: W.set, body: html`<form class="act" id="${NEW_FORM}" data-action="automation-add" data-structured="trigger" data-field-exact data-setting-new data-slot-to="${NEW_CHANGE_AT}" autocomplete="off"${SETTING_FORM}>${settingEdits(lines(view), { label: W.set })}</form>` });
}

/** `p-wanc-json`: lines pasted as JSON, previewed as they are. */
export function newJson(view) {
  if (!mayAdd(view) || newKindOf(view) !== "json" || changing(view)) return null;
  return wfCard({ title: W.json, body: html`<form class="act" id="${NEW_FORM}" data-action="automation-add" data-field-exact data-slot-to="${NEW_CHANGE_AT}" autocomplete="off"><div class="field"><textarea class="textarea" name="entry" data-type="json" rows="8" aria-label="Its lines, as JSON" placeholder='{"on": {"type": "label", "any": ["pi:fix-refund"]}, "run": {"kind": "github", "flow": "fix"}}'></textarea>${err("entry")}</div></form>${note(EDIT_WORDS.pasteFoot)}` });
}

/** `p-wanc-save`: what happens when it is saved, with Save, and where the preview opens. */
export function newSave(view) {
  const kind = newKindOf(view);
  if (!mayAdd(view) || kind === "always") return null;
  const slot = html`<div id="${NEW_CHANGE_AT}"></div>`;
  if (changing(view) || OWN_FORMS.includes(kind)) return wfCard({ title: EDIT_WORDS.newChangeTitle, body: html`${note(EDIT_WORDS.newFormFoot)}${slot}` });
  const { cap, capKnown } = deploymentLimits(view), editor = view?.data?.triggerEditor ?? {};
  const step = (glyph, title, small) => html`<li><i class="st-i">${ui.icon(glyph, { size: "sm" })}</i><span><b>${title}</b><small>${small}</small></span></li>`;
  const branch = "git";
  const every = byForge(view, "the one you name", "that pi-dispatch is connected to"), named = shown(preOf(view).repository);
  const steps = kind === "json" ? [step("bolt", "It is on at once", "Undo takes it out again"), step("key", "It gets no keys of its project", "unless its lines ask for them")] : [
    step("bolt", "It is on at once", "Undo takes it out again"),
    kind === "schedule" ? step("clock", "The machine that serves its folder starts it", "in that machine's own time") : step(branch, byEvent(view, { label: byForge(view, follows("repository", named, "A label starts it in %", "A label starts it in one repository"), "A label starts it in every repository"), comment: byForge(view, follows("repository", named, "The phrase starts it in %", "The phrase starts it in one repository"), "The phrase starts it in every repository"), pull_request: "It starts in every repository", issue: "It starts in every repository" }), byEvent(view, { label: every, comment: every, pull_request: "that pi-dispatch is connected to", issue: "that pi-dispatch is connected to" })),
    step("spend", html`${when("maxCostUsdNone", "", true, follows("maxCostUsd", "", "A run may pay $%", !capKnown ? "What a run may pay is not known" : cap === null ? "A run has no dollar limit" : `A run may pay $${cap}`))}${when("maxCostUsdNone", "1", false, "A run has no limit of its own")}`, html`${!capKnown ? "the deployment's limit could not be read" : cap === null ? follows("maxCostUsd", "", "the deployment sets none beside it", "the deployment sets none either") : follows("maxCostUsd", "", `never more than the deployment's $${cap}`, "the deployment's limit for every run")}${when("reviewOn", "1", false, follows("reviewMaxCostUsd", "", ", and $% for its review", ", and as much for its review"))}${when("roundsOn", "1", false, ", and as much again for each repair")}${when("maxTurnsNone", "1", isNoLimit(preOf(view).maxTurns), ", with no limit on its turns")}`),
    step("key", "Its jobs hold no keys", "until you switch them on"),
  ];
  const arm = editor.githubRestart === true && !["schedule", "json"].includes(kind) ? say(EDIT_WORDS.restart, "attention") : null;
  return wfCard({ title: W.save, body: html`<ol class="nt-s">${steps}</ol>${arm}<div class="tk__acts"><button class="btn btn--primary" type="submit" form="${NEW_FORM}">${ui.icon("done", { size: "sm" })}${EDIT_WORDS.save}</button>${ui.btn({ kind: ["ghost"], label: "Cancel", href: hrefOf("automation") })}</div>${note(W.saveFirst)}${slot}` });
}

/** `p-wanc-kinds`: every other way to start one, each at its own address. */
export function newKinds(view) {
  if (!mayAdd(view) || changing(view)) return null;
  const now = newKindOf(view) === "forge" && eventOf(view) === "comment" ? "phrase" : newKindOf(view), at = (starts) => hrefOf("trigger-add", starts === "forge" ? {} : { starts });
  const rows = [["forge", "tag", "An issue gets a label", "or a pull request changes"], ["schedule", "clock", "On a schedule", "every night, every Monday"], ["phrase", "comment", "Someone writes a phrase", "@pi in a comment"], ["merge", "pr", "After a merge", "does main still work"], ["always", "rerun", "Always on", "it stays and reacts"], ["watch", "eye", "Watch something", "an error, a page, a number"], ["learning", "info", "Learning", "it tries, and keeps what works"], ["json", "folder", W.json, "from git, or a Delete"]];
  return wfCard({ title: W.kinds, body: ui.ways(rows.filter(([k]) => k !== now).map(([k, icon, title, small]) => ({ icon, title, small, href: k === "always" ? hrefOf("resident-new") : at(k) }))) });
}

/** New automation's line under its title: only where it is not drawn, or changes what is there. */
export const newTitleLine = (view) => (!canAct(view) ? EDIT_WORDS.readOnly : changing(view) ? EDIT_WORDS.changeLine : null);

const cols = Object.freeze({ cls: "nt anw", items: [{ cls: "nt-l", items: ["p-wanc-say", "p-wanc-does", "p-wanc-set", "p-wanc-json"] }, { cls: "nt-l", items: ["p-wanc-save"] }] });
/** Where the panels stand; a kind with a form of its own takes the whole width, with its preview under it. Each places every panel: the ones it does not draw are empty. */
export const NEW_LAYOUT = Object.freeze([{ cls: "calm", items: [cols, "p-wae-watch", "p-wae-learn", "p-wae-main", "p-wanc-kinds"] }]);
export const NEW_FORM_LAYOUT = Object.freeze([{ cls: "calm anw-own", items: ["p-wanc-say", "p-wae-watch", "p-wae-learn", "p-wae-main", "p-wanc-save", "p-wanc-kinds", "p-wanc-does", "p-wanc-set", "p-wanc-json"] }]);
/** Which of the two this address draws. */
export const newLayoutOf = (view) => (changing(view) || OWN_FORMS.includes(newKindOf(view)) ? NEW_FORM_LAYOUT : NEW_LAYOUT);
