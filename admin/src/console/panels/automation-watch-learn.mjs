/**
 * A watch and a learning automation as forms (issue #1359, the WorkAutomationEdit card's `p-wae-watch` and `p-wae-learn`):
 *
 *   New automation, `?starts=watch`         a source, then a rule on it, and what it starts; `&source=<id>` the source filled in,
 *                                            to change it, and a rule on it the form's to add;
 *   a watch rule's Edit tab                  its source and itself filled in (`/automation/triggers/<row>/edit`);
 *   New automation, `?starts=learning`       a learning automation, in shadow or step by step; `&dispatcher=<id>` one filled in.
 *
 * Each form is one preview and one Confirm (`watch-set`, `dispatcher-set`), whose planner lays the boxes over what the page drew,
 * so a box left as it was keeps the file's value; the form carries the digest of each part it drew, so a page out of date is
 * refused. A refusal is said under the box it names and ends "Nothing was changed.".
 *
 * WHO MAY. A person, signed in as an operator, on a console that takes changes. A viewer reads the watch and the learning pages and
 * an automation's Settings; a read-only console draws no form; an agent token and the fleet chat may only propose: the Assistant's
 * card fills this form (`?draft=`, the owner's decision 2) and writes nothing, and no tool reaches either action.
 */
import { WORKFLOW_LIMITS } from "@edgehero/pi-dispatch/dispatcher-contract";
import { ANSWER_ROWS, FORMAT_WORDS, PULL_KINDS, WATCH_ISSUE_FORGES, answersText, dispatcherFormValues, watchFormValues } from "../../watch-learn-forms.mjs";
import { hrefOf } from "../addresses.mjs";
import { html } from "../html.mjs";
import * as ui from "../kit.mjs";
import { automationOf, props, tile, wfCard } from "./automation-page.mjs";
import { canAct, changesOffered } from "./common.mjs";

/** The card's words for the two forms, in one place: the ledger cites them, and a test holds the page to them. */
export const WATCH_LEARN_WORDS = Object.freeze({
  watchTitle: "Watch something",
  watchHelp: Object.freeze({ what: "Watch something", body: "Findings from logs or alerts, sent signed or read by pi-dispatch. A rule groups them, waits for enough of them, and starts one bounded thing. A finding is data: it never picks a model, a folder or a repository.", docs: "docs/watch.md#watch-findings-from-logs-and-alerts" }),
  watchSub: "a source, then a rule on it",
  sends: "A source that sends",
  reads: "Or a source pi-dispatch reads",
  rule: "The rule",
  starts: "What it starts",
  secretWhy: "an environment name on the receiver, never its value",
  posts: "It posts to {path}, each delivery signed and dated.",
  readNote: "A file needs its whole path and the words a line holds; journald needs its unit.",
  investigates: "An investigation reads only, needs a dollar limit and never changes code.",
  closeWhy: "quiet for this long; the same finding later opens it again",
  previewWatch: "Preview the watch",
  widens: "A change that lets it start a paid look, open an issue or query an address is said on its own line.",
  existing: "A source of that name is used as it is where its boxes are left empty.",
  sourceStays: "A rule stays on its source here: a rule on another source is a new rule.",
  sourceShared: "A change of its source here is a change for every rule that reads it.",
  deleteNote: "Delete previews in red, with the lines it takes out; its findings are kept, and Undo puts it back.",
  belowWatch: "Its source, its rule and what it starts are the form below, with a preview of their own.",
  belowLearn: "What it reads, its model, its answers and its limits are the form below, with a preview of their own.",
  sourceOnly: "A rule on it is yours to add: leave the rule's name empty to change the source alone.",
  taskWhy: "a finding has no issue to read, so this is the job's whole prompt; the finding is handed to it as data",
  learnTitle: "Learning",
  learnHelp: Object.freeze({ what: "Learning", body: "Reads events your watch rules already admit, and either says what it would do about each or follows one through in small steps. A person lists what its steps may start.", docs: "docs/dispatchers.md#dispatchers" }),
  shadow: "It decides, in shadow",
  steps: "Or it follows something, step by step",
  // The card says "No other mode loads" beside steps, which loads: said true here.
  shadowNote: "It writes what it would do and starts nothing.",
  stepsNote: "Each step is a fresh job with an empty, read-only workspace.",
  startsNote: "It works on the issue that a watch rule this one reads keeps, so one of those must keep one. It starts in shadow: it writes down what it would start until you let it, on its own page.",
  noStarts: "No other watch rule in the file starts an investigation.",
  looksNote: "One run of each may cost this much, which must fit in the dollars of one run in all, below:",
  sameWhy: "fields of the event, such as service: an event of another one starts its own run; empty wakes it on any",
  // The card's Change beside the answers' line: a fold the width of its part under them, so no box of an answer is out of sight.
  answersChange: "Change its answers",
  noWould: "nothing: it only writes down its answer",
  previewLearn: "Preview the change",
  noRules: "No watch rule is in the triggers file yet, and a learning automation reads one: add a watch first.",
  unread: "The triggers file could not be read here, so this form is not drawn: nothing on it could be judged against the file.",
  gone: "The triggers file holds no {what} {id} any more: reload the page it was opened from.",
});

export const say = (words, tone = null) => html`<p class="${tone === null ? "wf-say" : `wf-say tone-${tone}`}"><span>${words}</span></p>`;
export const note = (words) => html`<p class="wf-sys__l">${words}</p>`;
export const why = (words) => html`<small class="ae-why">${words}</small>`;
export const errSlot = (field) => html`<p class="field__err" data-field-error="${field}" hidden></p>`;
const code = (text) => html`<span class="code">${text}</span>`;

/** A box of a form: sent whole, an emptied one as empty (`data-sends-empty`), so the planner can tell emptied from untouched. */
export function box({ name, label, value = "", placeholder = null, short = false, wide = false, list = null, fixed = false }) {
  return html`<input class="wf-box wf-box--sm${short ? " ae-n" : ""}${wide ? " ae-w" : ""}" type="text" name="${name}" aria-label="${label}" value="${value}" maxlength="4096" autocomplete="off" spellcheck="false" data-sends-empty${placeholder === null ? null : html` placeholder="${placeholder}"`}${list === null ? null : html` list="${list}"`}${fixed ? html` readonly` : null}>`;
}
/** A box with its error slot under it. */
export const field = (args, hint = null) => html`${box(args)}${hint === null ? null : why(hint)}${errSlot(args.name)}`;
/** A text area of a form, sent the same way. */
export const area = ({ name, label, value = "", placeholder = null, rows = 2 }) => html`<textarea class="wf-box wf-box--sm ae-w" name="${name}" rows="${String(rows)}" aria-label="${label}" maxlength="16384" spellcheck="false" data-sends-empty${placeholder === null ? null : html` placeholder="${placeholder}"`}>${ui.textareaText(value)}</textarea>${errSlot(name)}`;
/** A choice of one, drawn as the card's pressed buttons: radios in a seg, sent under `key`, each its own value. */
export const seg = (key, label, options, value) => html`<div class="seg" role="radiogroup" aria-label="${label}">${options.map(([v, words]) => html`<label><input type="radio" name="${key}" data-key="${key}" value="${v}"${v === value ? html` checked` : null}>${words}</label>`)}</div>${errSlot(key)}`;
export const propsOf = (rows) => html`<dl class="wf-props">${rows}</dl>`;
export const row = (k, v) => html`<div><dt>${k}</dt><dd>${v}</dd></div>`;
/**
 * The props one choice draws (`data-with`): sent and shown only while that choice is picked (`data-shown-with`, the script's). A
 * plain wrapper carries `hidden`, since the props' own rows are laid out as grids, which a browser's `[hidden]` does not beat.
 */
export const withRows = (value, picked, rows) => html`<div data-with="${value}" data-shown-with="${value}"${value === picked ? null : html` hidden`}>${propsOf(rows.map(([k, v]) => row(k, v)))}</div>`;
/**
 * A part's heading that is also its choice: the radio in the kit's check (its ink), then the card's glyph and words, its label. The
 * words wrap as a heading's do, where a whole label of the kit's check would not.
 */
const pickHead = ({ id, key, value, on, icon, words }) => html`<h3><span class="wf-check"><input type="radio" id="${id}" name="${key}" data-key="${key}" value="${value}"${on ? html` checked` : null}></span>${ui.icon(icon, { size: "sm" })}<label for="${id}">${words}</label></h3>`;
/** Chips of the file's watch rules, each ticked where `on` holds it, sent as one list under `key`. */
const chips = (key, label, rules, on) => html`<div class="ae-tools" role="group" aria-label="${label}">${rules.map((id) => html`<label class="ae-tool"><input type="checkbox" name="${key}" data-in-list="${key}" value="${id}"${on.includes(id) ? html` checked` : null}>${id}</label>`)}</div>${errSlot(key)}`;

/** Whether a person may change the file here, and the file's forms were read. */
export const formsOf = (view) => (canAct(view) && changesOffered(view) ? view.data?.fileForms ?? null : null);
/** The Assistant's draft, where its card opened the page for this kind: its fields over the page's own. */
const draftFor = (view, kind) => (view?.query?.draft?.kind === kind ? view.query.draft : null);
/** A draft's value as a box shows it. */
const shownOf = (v) => (Array.isArray(v) ? v : typeof v === "string" ? v : Number.isSafeInteger(v) ? String(v) : typeof v === "boolean" ? String(v) : undefined);
const over = (values, draft) => (draft === null ? values : { ...values, ...Object.fromEntries(Object.entries(draft).filter(([k]) => k !== "kind" && Object.hasOwn(values, k)).map(([k, v]) => [k, shownOf(v) ?? values[k]])) });

/** The card for a form the page cannot draw, and why. */
const cannot = (title, words) => wfCard({ title, body: say(words, "attention") });

// ---- watch -----------------------------------------------------------------------------------------------------------------

/**
 * `p-wae-watch`: the watch form. `mode` is `new` (New automation), `source` (one source filled in) or `rule` (a rule's Edit tab);
 * `at` the id of the card its preview opens in.
 */
function watchCard(view, { forms, source = null, rule = null, mode, at }) {
  const sourceId = source?.id ?? rule?.entry?.on?.source ?? null;
  const drawnSource = source ?? (sourceId === null ? null : forms.watchSources?.find((s) => s.id === sourceId) ?? null);
  const v = over(watchFormValues({ sourceId, source: drawnSource?.source ?? null, rule: rule?.entry ?? null }), draftFor(view, "watch"));
  const editor = view?.data?.triggerEditor ?? {};
  const forges = WATCH_ISSUE_FORGES.filter((f) => (Array.isArray(editor.forges) ? editor.forges.includes(f) : true) || f === v.forge);
  const fixedSource = mode !== "new";
  const fixedRule = mode === "rule";
  const pull = PULL_KINDS.includes(v.pull) ? v.pull : "sends";
  const hidden = [
    drawnSource === null ? null : html`<input type="hidden" name="sourceDigest" value="${drawnSource.digest}">`,
    rule === null ? null : html`<input type="hidden" name="ruleDigest" value="${rule.digest}">`,
  ];
  const existing = mode === "new" ? html`<datalist id="wae-sources">${(forms.watchSources ?? []).map((s) => html`<option value="${s.id}"></option>`)}</datalist>` : null;
  // A source that sends is the choice no From names: one radio group across the two parts, so pressing a From leaves it, and
  // pressing this heading's leaves every From, as the card draws a source that sends with none pressed.
  const sends = html`<section class="ae-form">${pickHead({ id: "wae-pull-sends", key: "pull", value: "sends", on: pull === "sends", icon: "plug", words: WATCH_LEARN_WORDS.sends })}${propsOf([
    row("Its name", html`${field({ name: "sourceId", label: "Source", value: v.sourceId, list: mode === "new" ? "wae-sources" : null, fixed: fixedSource }, mode === "new" ? WATCH_LEARN_WORDS.existing : null)}${existing}`),
    row("It is", html`${seg("format", "It is", Object.entries(FORMAT_WORDS).map(([key, words]) => [key, words.pick]), Object.hasOwn(FORMAT_WORDS, v.format) ? v.format : "finding")}${Object.entries(FORMAT_WORDS).map(([key, words]) => html`<small class="ae-why" data-with="${key}" data-shown-with="${key}"${key === v.format ? null : html` hidden`}>${words.why}</small>`)}`),
    row("Its secret", field({ name: "secretEnv", label: "Secret's name", value: v.secretEnv }, WATCH_LEARN_WORDS.secretWhy)),
    row("A delivery at most", html`${box({ name: "maxBodyBytes", label: "Bytes", value: v.maxBodyBytes, placeholder: "its default", short: true })} bytes${errSlot("maxBodyBytes")}`),
    row("A day at most", field({ name: "sourcePerDay", label: "A day", value: v.sourcePerDay, placeholder: "1000", short: true })),
  ])}${note(html`It posts to ${code(`/watch/${v.sourceId === "" ? "its-name" : v.sourceId}`)}, and each delivery is checked before a byte of it is read as an alert.`)}${mode === "rule" ? note(WATCH_LEARN_WORDS.sourceShared) : null}</section>`;
  const every = (kind) => [["Every", html`${box({ name: "every", label: "Seconds", value: pull === kind ? v.every : "", placeholder: "30", short: true })} seconds${errSlot("every")}`], ["Says it is", field({ name: "says", label: "Fields", value: pull === kind ? v.says : "" })]];
  const reads = html`<section class="ae-form"><h3>${ui.icon("eye", { size: "sm" })}${WATCH_LEARN_WORDS.reads}</h3>${propsOf(row("From", seg("pull", "From", [["file", "A log file"], ["journald", "journald"], ["loki", "Loki"]], pull)))}${withRows("file", pull, [["Path", field({ name: "path", label: "Path", value: v.path })], ["Words a line holds", field({ name: "contains", label: "Words a line holds", value: v.contains })], ...every("file")])}${withRows("journald", pull, [["Unit", field({ name: "unit", label: "Unit", value: v.unit })], ...every("journald")])}${withRows("loki", pull, [["Address", field({ name: "url", label: "Address", value: v.url })], ["Query", field({ name: "query", label: "Query", value: v.query })], ["Read key's name", field({ name: "readKey", label: "Key's name", value: v.readKey }, WATCH_LEARN_WORDS.secretWhy)], ...every("loki")])}${note(WATCH_LEARN_WORDS.readNote)}</section>`;
  const fingerprints = rule?.entry?.on?.maxFingerprints ?? 256;
  const theRule = html`<section class="ae-form"><h3>${ui.icon("flag", { size: "sm" })}${WATCH_LEARN_WORDS.rule}</h3>${propsOf([
    row("Its name", field({ name: "ruleId", label: "Rule", value: v.ruleId, fixed: fixedRule }, mode === "source" ? WATCH_LEARN_WORDS.sourceOnly : null)),
    row("Matches", field({ name: "match", label: "Match", value: v.match, placeholder: "every finding" })),
    row("One finding is", field({ name: "fingerprint", label: "Fingerprint", value: v.fingerprint })),
    row("After", html`${box({ name: "minCount", label: "Count", value: v.minCount, placeholder: "1", short: true })} within ${box({ name: "window", label: "Window", value: v.window, short: true })}${errSlot("minCount")}${errSlot("window")}`),
    row("Then quiet for", field({ name: "cooldown", label: "Cooldown", value: v.cooldown, short: true })),
    row("At most", html`${box({ name: "perDay", label: "A day", value: v.perDay, short: true })} a day, ${fingerprints.toLocaleString("en-US")} at once${errSlot("perDay")}`),
  ])}${fixedRule ? note(WATCH_LEARN_WORDS.sourceStays) : null}</section>`;
  const mode2 = v.mode === "issue" ? "issue" : "investigate";
  // The forges an issue may be kept on, as the card's pressed buttons: a seg the height of the boxes, in its own row.
  const forgeSelect = seg("forge", "On", forges.map((f) => [f, { github: "GitHub", gitlab: "GitLab", forgejo: "Forgejo" }[f]]), v.forge || forges[0]);
  const starts = html`<section class="ae-form"><h3>${ui.icon("play", { size: "sm" })}${WATCH_LEARN_WORDS.starts}</h3>${propsOf([row("It", seg("mode", "It", [["issue", "Opens an issue"], ["investigate", "Investigates"]], mode2)), row("Issue in", html`${box({ name: "repo", label: "Repository", value: v.repo })}${errSlot("repo")}`), row("On", forgeSelect), row("Closes it after", field({ name: "closeAfter", label: "Quiet for", value: v.closeAfter, placeholder: "never", short: true }, WATCH_LEARN_WORDS.closeWhy))])}${withRows("investigate", mode2, [
    ["Skill", field({ name: "flow", label: "Skill", value: v.flow })],
    ["Folder", field({ name: "folder", label: "Folder", value: v.folder })],
    ["Its task", html`${area({ name: "task", label: "Its task", value: v.task })}${why(WATCH_LEARN_WORDS.taskWhy)}`],
    ["May cost", field({ name: "maxCostUsd", label: "Dollars", value: v.maxCostUsd, short: true })],
  ])}${note(WATCH_LEARN_WORDS.investigates)}</section>`;
  const form = html`<form class="act" data-action="watch-set" data-field-exact data-slot-to="${at}" autocomplete="off">${hidden}<div class="ae-forms">${sends}${reads}${theRule}${starts}</div><div class="tk__acts">${ui.btn({ type: "submit", kind: ["sm", "primary"], icon: "eye", label: WATCH_LEARN_WORDS.previewWatch })}</div>${note(WATCH_LEARN_WORDS.widens)}</form>`;
  // Its Delete, which Watch's own forms of JSON offered too: the rule's or the source's own action, a red preview whose diff holds the
  // lines to put back, refused while a rule reads the source or a dispatcher reads the rule. Its own form: a form holds no other.
  const del = mode === "rule"
    ? ui.actForm({ action: "watch-rule-set", hidden: [["id", rule.id], ["expectedDigest", rule.digest], ["rule", "null", "json"]], label: `Delete ${rule.id}`, kind: ["sm", "ghost"] })
    : mode === "source" ? ui.actForm({ action: "watch-source-set", hidden: [["id", drawnSource.id], ["expectedDigest", drawnSource.digest], ["source", "null", "json"]], label: `Delete ${drawnSource.id}`, kind: ["sm", "ghost"] }) : null;
  return wfCard({ title: WATCH_LEARN_WORDS.watchTitle, help: WATCH_LEARN_WORDS.watchHelp, sub: mode === "rule" ? `${v.ruleId}, on ${v.sourceId}` : mode === "source" ? `the source ${v.sourceId}` : WATCH_LEARN_WORDS.watchSub, body: html`${form}${del === null ? null : html`<div class="tk__acts">${del}</div>${note(WATCH_LEARN_WORDS.deleteNote)}`}` });
}

/** `p-wae-watch` on New automation (`?starts=watch`, and with `&source=` one source filled in). */
export function newWatch(view, at) {
  if (view?.query?.starts !== "watch" && !(view?.query?.starts === undefined && view?.query?.draft?.kind === "watch")) return null;
  if (!canAct(view) || !changesOffered(view)) return null;
  const forms = formsOf(view);
  if (forms === null || forms.unread) return cannot(WATCH_LEARN_WORDS.watchTitle, WATCH_LEARN_WORDS.unread);
  const id = view.query?.source ?? null;
  if (id === null) return watchCard(view, { forms, mode: "new", at });
  const source = forms.watchSources?.find((s) => s.id === id) ?? null;
  if (source === null) return cannot(WATCH_LEARN_WORDS.watchTitle, WATCH_LEARN_WORDS.gone.replace("{what}", "watch source").replace("{id}", id));
  return watchCard(view, { forms, source, mode: "source", at });
}

/** Whether this watch rule's form is drawn, with what it holds: for who may change it, where its rule was read. */
export const watchFormShown = (view) => automationOf(view)?.type === "watch" && canAct(view) && changesOffered(view) && formsOf(view)?.watchRules?.some((r) => r.index === view.query?.index) === true;
/** `p-wae-watch` on a watch rule's Edit tab: its source and itself, filled in. */
export function editWatch(view, at) {
  const t = automationOf(view);
  if (t === null || t.type !== "watch" || !canAct(view) || !changesOffered(view)) return null;
  const forms = formsOf(view);
  if (forms === null || forms.unread) return cannot(WATCH_LEARN_WORDS.watchTitle, WATCH_LEARN_WORDS.unread);
  const rule = forms.watchRules?.find((r) => r.index === view.query?.index) ?? null;
  if (rule === null) return cannot(WATCH_LEARN_WORDS.watchTitle, WATCH_LEARN_WORDS.gone.replace("{what}", "watch rule").replace("{id}", t.id ?? `at row ${(view.query?.index ?? 0) + 1}`));
  return watchCard(view, { forms, rule, mode: "rule", at });
}

// ---- learning --------------------------------------------------------------------------------------------------------------

/** `p-wae-learn` on New automation (`?starts=learning`, and with `&dispatcher=` one filled in). */
export function newLearn(view, at) {
  if (view?.query?.starts !== "learning" && !(view?.query?.starts === undefined && view?.query?.draft?.kind === "learning")) return null;
  if (!canAct(view) || !changesOffered(view)) return null;
  const forms = formsOf(view);
  if (forms === null || forms.unread) return cannot(WATCH_LEARN_WORDS.learnTitle, WATCH_LEARN_WORDS.unread);
  const id = view.query?.dispatcher ?? null;
  const drawn = id === null ? null : forms.dispatchers?.find((d) => d.id === id) ?? null;
  if (id !== null && drawn === null) return cannot(WATCH_LEARN_WORDS.learnTitle, WATCH_LEARN_WORDS.gone.replace("{what}", "learning automation").replace("{id}", id));
  const rules = (forms.watchRules ?? []).map((r) => r.id);
  if (rules.length === 0) return wfCard({ title: WATCH_LEARN_WORDS.learnTitle, help: WATCH_LEARN_WORDS.learnHelp, body: html`${say(WATCH_LEARN_WORDS.noRules)}<div class="tk__acts">${ui.btn({ href: hrefOf("trigger-add", { starts: "watch" }), kind: ["sm"], icon: "eye", label: "Add a watch" })}</div>` });
  const v = over(dispatcherFormValues(id, drawn?.dispatcher ?? null), draftFor(view, "learning"));
  const mode = v.dmode === "workflow" ? "workflow" : "shadow";
  const pick = (value, icon, words) => pickHead({ id: `wae-learn-${value}`, key: "dmode", value, on: mode === value, icon, words });
  const answers = Array.from({ length: ANSWER_ROWS }, (_, i) => i + 1);
  // Each answer's four boxes stacked, a heading each: a table of four columns in half a part scrolled all but its first out of sight.
  // Each answer a group of its own, a stack's gap above each heading, its four boxes under the card's uppercase labels.
  const answerTable = html`<div class="stack">${answers.map((n) => html`<div class="field"><h3 class="wf-h4">Answer ${String(n)}</h3>${propsOf([
    row("Its word", field({ name: `opt${n}`, label: `Answer ${n}`, value: v[`opt${n}`] })),
    row("From", field({ name: `at${n}`, label: `From, answer ${n}`, value: v[`at${n}`], placeholder: "never", short: true })),
    row("When it is the answer", field({ name: `means${n}`, label: `When answer ${n} is the answer`, value: v[`means${n}`] })),
    row("It would", field({ name: `would${n}`, label: `What answer ${n} would do`, value: v[`would${n}`], placeholder: "nothing" })),
  ])}</div>`)}</div>`;
  const summary = answersText(drawn?.dispatcher ?? null);
  const would = answers.map((n) => (v[`opt${n}`] !== "" && v[`would${n}`] !== "" ? `${v[`opt${n}`]}: ${v[`would${n}`]}` : null)).filter(Boolean).join("; ");
  const shadow = html`<section class="ae-form" data-with="shadow">${pick("shadow", "eye", WATCH_LEARN_WORDS.shadow)}${propsOf([
    row("Reads", chips("reads", "Watch rules", rules, v.reads)),
    row("Asks", field({ name: "model", label: "Decision model", value: v.model })),
    row("A decision at most", field({ name: "decisionCap", label: "A decision", value: v.decisionCap, short: true })),
    row("Answers", summary === "" ? "none yet" : summary),
    row("It would", would === "" ? WATCH_LEARN_WORDS.noWould : would),
    row("Decisions a day", field({ name: "decisionsPerDay", label: "Decisions", value: v.decisionsPerDay, short: true })),
    row("Paid a day", field({ name: "paidPerDay", label: "Dollars", value: v.paidPerDay, short: true })),
  ])}<details class="wf-fold"${(mode === "shadow" && summary === "") || draftFor(view, "learning") !== null ? html` open` : null}><summary>${ui.icon("edit", { size: "sm" })}<b>${WATCH_LEARN_WORDS.answersChange}</b></summary><div class="wf-fold__b">${answerTable}</div></details>${note(WATCH_LEARN_WORDS.shadowNote)}</section>`;
  const W = WORKFLOW_LIMITS;
  // Only what the file would take: a rule that starts an investigation and is not one it reads, and whatever it names already.
  const named = [...(forms.mayLook ?? []), ...v.mayLook.filter((id) => !(forms.mayLook ?? []).some((r) => r.id === id)).map((id) => ({ id, perRun: null }))].filter((r) => !(v.wfReads ?? []).includes(r.id));
  const looks = named.map((r) => r.id);
  const costs = named.filter((r) => r.perRun !== null).map((r) => `${r.id} $${r.perRun}`);
  const lets = [...new Set([...(forms.labelAutomations ?? []), ...v.mayStart])];
  const may = html`${row("May look with", looks.length === 0 ? WATCH_LEARN_WORDS.noStarts : html`${chips("mayLook", "Watch rules whose investigation it may start", looks, v.mayLook)}${costs.length === 0 ? null : why(`${WATCH_LEARN_WORDS.looksNote} ${costs.join(", ")}`)}`)}${lets.length === 0 ? null : row("May start", html`${chips("mayStart", "Label automations it may start", lets, v.mayStart)}${why(WATCH_LEARN_WORDS.startsNote)}`)}${row("May propose", html`<select class="wf-box wf-box--sm" name="proposes" aria-label="Whether it may propose an automation">${[["no", "nothing"], ["yes", "a scheduled automation, for you to adopt"]].map(([value, words]) => html`<option value="${value}"${v.proposes === value ? html` selected` : null}>${words}</option>`)}</select>${errSlot("proposes")}`)}`;
  const n = (name, label, placeholder) => box({ name, label, value: v[name], placeholder, short: true });
  const steps = html`<section class="ae-form" data-with="workflow">${pick("workflow", "steer", WATCH_LEARN_WORDS.steps)}<div class="field"><span class="field__l">Model</span>${box({ name: "stepModel", label: "Model", value: v.stepModel, wide: true })}${errSlot("stepModel")}</div>${propsOf([
    row("Reads", chips("wfReads", "Watch rules it reads", rules, v.wfReads)),
    row("Wakes on", chips("wakes", "Watch rules", rules, v.wakes)),
    row("Wakes only for the same", html`${field({ name: "sameFields", label: "Fields that must match", value: v.sameFields })}${why(WATCH_LEARN_WORDS.sameWhy)}`),
    row("Each step", area({ name: "task", label: "Step", value: v.task })),
    row("A step at most", html`${n("stepCap", "Dollars a step", null)} ${n("stepTurns", "Turns a step", "20")} turns ${n("stepMinutes", "Minutes a step", String(W.stepMinutesMax))} minutes${errSlot("stepCap")}${errSlot("stepTurns")}${errSlot("stepMinutes")}`),
    row("Waits, minutes", html`${n("waitMin", "Waits at least, minutes", String(W.wakeMinMinutes))} to ${n("waitMax", "Waits at most, minutes", String(W.wakeMaxMinutes))}${errSlot("waitMin")}${errSlot("waitMax")}`),
    row("Hands on", html`${n("handsOn", "Checkpoint", "4096")} bytes${errSlot("handsOn")}`),
    may,
  ])}<div class="field"><span class="field__l">One run in all</span><span class="ae-lim">${n("maxSteps", "Steps", "12")} steps ${n("maxHours", "Hours", "72")} hours ${n("maxWakes", "Wakes an hour", "6")} wakes an hour ${n("maxUsd", "Dollars a run", null)} in all ${n("maxActive", "At once", "4")} at once</span>${["maxSteps", "maxHours", "maxWakes", "maxUsd", "maxActive"].map(errSlot)}</div>${note(WATCH_LEARN_WORDS.stepsNote)}</section>`;
  const hidden = drawn === null ? null : html`<input type="hidden" name="expectedDigest" value="${drawn.digest}">`;
  const form = html`<form class="act" data-action="dispatcher-set" data-field-exact data-slot-to="${at}" autocomplete="off">${hidden}<div class="ae-forms">${shadow}${steps}</div><div class="stack"><div class="field"><span class="field__l">Its name</span>${box({ name: "id", label: "Its name", value: v.id, wide: true, fixed: drawn !== null })}${errSlot("id")}</div><div class="field"><span class="field__l">What it is for</span><textarea class="wf-box wf-box--sm ae-w" name="purpose" rows="1" aria-label="What it is for" maxlength="240" spellcheck="false" data-sends-empty>${ui.textareaText(v.purpose)}</textarea>${errSlot("purpose")}</div><div class="tk__acts">${ui.btn({ type: "submit", kind: ["sm", "primary"], icon: "eye", label: WATCH_LEARN_WORDS.previewLearn })}</div></div></form>`;
  return wfCard({ title: WATCH_LEARN_WORDS.learnTitle, help: WATCH_LEARN_WORDS.learnHelp, sub: drawn === null ? null : drawn.id, body: form });
}
