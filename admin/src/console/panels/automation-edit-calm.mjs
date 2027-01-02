/**
 * An automation's Edit tab (issue #1710, the WorkAutomationEditCalm card): a line for every setting it can have, with its value. Bold is set
 * here; grey comes from its project or the deployment, and is the value that counts. A press on a line opens its fields under it.
 *
 *   `/automation/triggers/<row>/edit`, `?pick=` and `?pool=` open where its model comes from
 *     p-waec-top     the chips and Find a setting, which hide lines (`data-lines-top` in `script.mjs`), and what keeps this page from changing it;
 *     p-wae-pool     where its model comes from, while somebody chooses (`automation-pool.mjs`);
 *     p-waec-when    its week with its quiet hours, and what makes a job wait;
 *     p-waec-does    what starts it, its skill, and what follows: the review, the repairs, the merging. The lines of its own kind stand here;
 *     p-waec-spend   dollars, a plan's limit and its credit, turns and time;
 *     p-waec-asks    whether it may ask, who looks first, how long it waits, and a raise;
 *     p-waec-gets    keys, servers, extensions, tools, hosts and devices;
 *     p-waec-model   the models it draws from, thinking, and whose plan pays;
 *     p-waec-where   the machine, the venue, its size, and what it leaves behind;
 *     p-waec-bar     what changed, in words, with Discard and one Preview.
 *
 * TWO WAYS TO SAVE, since the planners have two. What the one planner takes together (`trigger-environment-edit`: its name, skill, models,
 * limits, tools, venue, size and run options) is one form, whose fields stand in the lines by their `form` attribute and whose bar has the one
 * Preview. Every other setting is a person's, taken one at a time, some paid and some with no undo, so its line holds a form and a Preview of
 * its own: a form holds no other, which is why the one form is not around them (`data-fields-in`).
 *
 * WHICH LINES. `takes` says which kind of automation can have what, the worker's own loader's rules, held to it by a test. A setting this kind
 * can't have is no line, unless its file holds it all the same. Another test holds the lines to docs/triggers.md: a setting it names and no line
 * has fails there, so one added later can't be forgotten here.
 *
 * WHO READS WHAT. A viewer reads every line with its value and changes nothing: no key's name, no instructions. An operator on a console that
 * takes no change still opens the instructions, the task, what starts it and its hosts. An agent token's read leaves
 * fields out, and a line of one says so, never "not set".
 */
import { watchFormShown } from "./automation-watch-learn.mjs";
import { BACKENDS } from "@edgehero/pi-dispatch/backends";
import { AUTOMATION_NAME_MAX } from "@edgehero/pi-dispatch/automation-name";
import { FORK_THINKING_LEVELS } from "@edgehero/pi-dispatch/fork-job";
import { parseMemory } from "@edgehero/pi-dispatch/job-size";
import { formatMicros } from "@edgehero/pi-dispatch/money";
import { protectedChangeOff } from "@edgehero/pi-dispatch/protected-change-forges";
import { followUpSettingsOf } from "../../follow-up-view.mjs";
import { triggerBundleOf } from "../../read-model.mjs";
import { scheduledOccurrences } from "../../trigger-list.mjs";
import { NO_LIMIT_WORDS, isNoLimit, turnLimitText } from "../../no-limit-words.mjs";
import { triggerWhoMayFire } from "../../trigger-policy.mjs";
import { VENUE_LABEL, listed } from "../../words.mjs";
import { hrefOf } from "../addresses.mjs";
import { html } from "../html.mjs";
import * as ui from "../kit.mjs";
import { mixDrawn, mixLine, poolTitleOf } from "../pool-mix.mjs";
import { automationPickHref, namedParts, reviewOfRow } from "../pool-named.mjs";
import { labelsHeld } from "../trigger-sandbox.mjs";
import { agentBoxes, agentLines, agentsDrawNone, getsAgent, otherAgentOn } from "./model-agents.mjs";
import { agentNeedsHtml } from "./agents.mjs";
import { choiceSaid, choiceWord } from "../../login-words.mjs";
import { automationLoginPart } from "./automation-login.mjs";
import { automationWeek } from "./automation-week.mjs";
import { grantPart } from "./automation-merging.mjs";
import { AUTOMATION_SESSION_DAYS, automationTrust, entryJson, quoted } from "./automation-fields.mjs";
import { EDIT_WORDS, LIMITS_UNREAD, deploymentLimits, gatesSay, knowsNotOffered, mayEdit, reviewNotOffered, stopsList } from "./automation-edit.mjs";
import { automationOf, automationRowMissing, automationTitle, props, wfCard } from "./automation-page.mjs";
import { startsHtml } from "./automation.mjs";
import { poolsFor, reviewPoolBody } from "./automation-pool.mjs";
import { canAct, changesOffered, clockHtml, count, noChangeText, plural, shownPath } from "./common.mjs";
import { noHours, windowText } from "./hours.mjs";
import { wordsHtml } from "./loaded-parts.mjs";
import { reachBody } from "./network-parts.mjs";
import { partsOf, poolHref } from "./pools.mjs";
import { SETTING_FORM, settingBar, settingEdits, settingField, settingSaid } from "./setting-edit.mjs";
import { followUpLine, triggerFollowUpForm } from "./trigger-follow.mjs";
import { getsOf } from "./trigger-gets.mjs";
import { TRIGGER_GETS_WORDS as W_GETS, noStagedWords } from "../../trigger-gets-view.mjs";
import { triggerCouncilPart } from "./trigger-council.mjs";
import { BUNDLE_UNREAD, KIND_STAYS_TEXT, OTHER_PERSON_KEYS, labelsHeldHint } from "./trigger.mjs";

/** The page's own words, for the docs, the ledger and the tests. */
export const EDIT_CALM_WORDS = Object.freeze({
  when: "When it may run", does: "What it does", spend: "What it may spend", asks: "When it needs you", gets: "What its jobs get", model: "Its models", where: "Where it runs",
  all: "All", here: "Set here", find: "Find a setting",
  findNone: "No setting has that in its name, its value or its field.",
  another: "Use another pool",
  reloads: "Save these first: a line with a Preview of its own loads the page again.",
  fileOnly: "Only the triggers file sets this one. These are its lines:",
  command: "A command's settings are set by hand in the file.",
  kept: "What the file says here could not be read. Load the page again.",
  one: "One model", role: "A role", own: "A pool of its own", shared: "A shared pool", order: "In order", orderNeeds: "In order needs a second model: add a fallback first.",
  time: "The job gets a warning at 70% of its time.",
  raise: "A raise of a run's limit needs both lines at once, so the file sets it first. After that its number is changed here.",
  size: "An empty box takes its project's size. It counts for the jobs in line too. A job that needs more memory is ended, and what it spent is spent.",
});
const W = EDIT_CALM_WORDS;
/** The one form's id, by which its fields name it, and where its preview opens. */
export const EDIT_FORM = "wae-edit";
export const EDIT_BAR_AT = "wae-bar-at";
/** A field an agent token's read leaves out, which the line above them explains: never "not set". */
const UNREAD_BY_AGENT = "not shown";

const list = (v) => (Array.isArray(v) ? v : []);
const operatorOf = (view) => view?.role === "operator";
const agentOf = (view) => view?.role === "agent";
const say = (words, tone = null) => html`<p class="${tone === null ? "wf-say" : `wf-say tone-${tone}`}"><span>${words}</span></p>`;
const note = (words) => html`<p class="wf-sys__l">${words}</p>`;
const code = (text) => html`<span class="code">${text}</span>`;
const err = (field) => html`<p class="field__err" data-field-error="${field}" hidden></p>`;
const usd = (value) => { const n = Number(value); return Number.isFinite(n) ? `$${n.toFixed(2)}` : `$${value}`; };
/** A control of the one form, wherever it stands; and one of a line's own form. Each starts disabled, and the script enables it. */
const MAIN = html` form="${EDIT_FORM}" disabled data-enable`;
const OWN = html` disabled data-enable`;

// ---- which kind can have what ---------------------------------------------------------------------------------------------------------

/** The kind, as the rules below ask it. */
function kindOf(t) {
  const command = typeof t.command === "string", cron = t.type === "cron", merge = t.type === "after_merge";
  return { command, cron, merge, event: !cron && !merge && t.type !== "watch" && t.runKind !== "local", local: t.runKind === "local" || (cron && typeof t.repository !== "string"), watch: t.type === "watch" };
}
/**
 * Whether this kind of automation can have `run.<key>`, by the loader's own refusals (worker/src/triggers.mjs). What it takes and nothing would
 * do with, such as a task on an issue's label, is no line either.
 */
export function takes(t, key) {
  const k = kindOf(t);
  switch (key) {
    case "resume": case "awaitInput": case "pauseHours": case "instructions": case "gates": case "gateTimeout": case "gateBudgetRaiseUsd": case "recover": return k.event && !k.command;
    case "waitFor": case "statusComment": return k.event;
    case "replicas": return k.event;
    case "mayMerge": return !k.command && !k.local && !k.cron;
    case "task": return (k.cron || k.merge) && !k.command;
    case "flow": case "steer": case "council": case "knowledge": case "proposeNotes": case "proposeViews": return !k.command;
    case "healthRepair": return knowsNotOffered(t, "healthRepair") === null;
    case "review": return reviewNotOffered(t) === null;
    case "portfolio": return k.cron && k.local && !k.command;
    case "github": return k.local;
    case "retainSandbox": return k.local && k.command;
    case "onlyWhenOff": return k.cron;
    case "worker": return k.cron || k.merge || k.local;
    case "folder": return k.local;
    case "repository": return !k.local && (k.cron || k.merge);
    default: return true;
  }
}

// ---- values that come from elsewhere ----------------------------------------------------------------------------------------------------

/** The project its runs were in, where they were all in one; else null: a rule on every repository has its project's settings run by run. */
function projectOf(view) {
  const ran = [...new Set(list(view.data?.triggerDetail?.history).map((r) => r?.project).filter((p) => typeof p === "string" && p !== ""))];
  return ran.length === 1 ? list(view.data?.snapshot?.projects?.projects).find((p) => p?.id === ran[0]) ?? { id: ran[0] } : null;
}
const itsProject = (view) => projectOf(view)?.id ?? "its project";
/** The deployment's answer for a field, undefined where it was not read. */
const deployed = (view, key) => view.data?.triggerEditor?.defaults?.[key];
/** The same for a switch: off where the deployment was read and names none, undefined where it was not read. */
const deployedSwitch = (view, key) => (view.data?.triggerEditor?.defaults === undefined ? undefined : deployed(view, key) === true);

/** Minutes as the page says them: null is none, 0 is off, and undefined was not read. */
const minutes = (n, { zero = "off", before = "" } = {}) => (n === undefined ? null : n === null || n === "none" || n === 0 ? zero : `${before}${count(n)}m`);
/** The deployment's minutes for a run (`noLimitFacts`), by the field that would set them here. */
const DEPLOYED_MINUTES = Object.freeze({ maxMinutes: "maxMinutes", idleTimeoutMinutes: "idleMinutes", stallTimeoutMinutes: "stallMinutes" });

/** What one run may cost, of its own limit and the deployment's: the smaller one counts, and says whose it is. */
function paidOf(view, t) {
  const { capKnown: read, cap: dep } = deploymentLimits(view);
  const mine = t.maxCostUsd === undefined || t.maxCostUsd === null ? null : isNoLimit(t.maxCostUsd) ? Infinity : Number(t.maxCostUsd);
  if (!read) return { value: mine === null ? null : mine === Infinity ? "no limit of its own" : `at most ${usd(mine)}`, own: mine !== null };
  const cap = dep === null ? Infinity : Number(dep), least = Math.min(mine ?? Infinity, cap);
  return { value: least === Infinity ? "no limit" : usd(least), own: mine !== null && mine <= cap && (mine !== Infinity || cap === Infinity) };
}

/** A size as the page says it, "8 GiB and 4": of its own where it says so, its project's for the rest, else the deployment's. */
function sizeOf(view, t) {
  const p = projectOf(view), dep = view.data?.snapshot?.defaultSize ?? null;
  const memory = t.memory ?? p?.memory ?? (Number.isFinite(dep?.memMiB) ? `${dep.memMiB}m` : null), cpus = t.cpus ?? p?.cpus ?? (Number.isFinite(dep?.cpuCenti) ? dep.cpuCenti / 100 : null);
  if (memory === null && cpus === null) return { value: null, memory: null, cpus: null };
  let mib = null;
  try { mib = memory === null ? null : parseMemory(String(memory)); } catch { mib = null; }
  const room = memory === null ? "not known" : Number.isFinite(mib) && mib >= 1024 ? `${Number((mib / 1024).toFixed(2))} GiB` : String(memory);
  const whose = t.memory !== undefined && t.cpus !== undefined ? "" : p !== null && (p.memory !== undefined || p.cpus !== undefined) ? `, as ${p.id}` : p === null && kindOf(t).event ? ", or its project's" : "";
  return { value: `${room} and ${cpus ?? "CPUs not known"}${t.memory !== undefined || t.cpus !== undefined ? "" : whose}`, memory: room, cpus: cpus === null ? null : String(cpus) };
}

/** Its project's keys in a word, from the snapshot's bundles or with no snapshot the files' own (issue #962); neither read is not none. */
function bundleWord(t, view) {
  if (t.secretBundle === false) return "none: it leaves its project's out";
  if (!view.data?.snapshot && !view.data?.fileBundles) return BUNDLE_UNREAD;
  const bundles = view.data.snapshot ? view.data.snapshot.secretBundles : view.data.fileBundles, all = list(bundles?.bundles);
  if (bundles?.unreadable) return BUNDLE_UNREAD;
  // A rule of the forge names no project: its runs say which one, and that project's bundle is what its next job gets.
  const p = projectOf(view), mine = triggerBundleOf(t, bundles) ?? (p === null ? null : all.find((b) => b.project === p.id) ?? null);
  if (mine) return operatorOf(view) ? `${mine.id}, its project's` : "its project's";
  return p !== null ? `${p.id} has none` : all.length === 0 ? "no project has any" : `its project's, of ${plural(all.length, "project")}`;
}

// ---- controls ----------------------------------------------------------------------------------------------------------------------------

/** A text box of the one form, read by the script's one reader of it (`data-gets-*`), with how the bar says its value (`settingSaid`). */
const box = ({ name, label, value = "", placeholder = null, amount = false, int = false, from = null, said = {} }) => html`<input class="input" type="text" name="${name}" aria-label="${label}" value="${value === null || value === undefined ? "" : String(value)}" data-gets-word="${label}" maxlength="256" autocomplete="off" spellcheck="false"${placeholder === null ? null : html` placeholder="${placeholder}"`}${amount ? html` data-gets-amount` : null}${int ? html` data-gets-type="int"` : null}${from === null ? null : html` list="${from}"`}${settingSaid(said)}${MAIN}>`;
/** A limit's No limit, beside its box (#1456): ticked sends the word, or `null` where no limit is the key gone (`sends`). */
const noLimit = ({ name, on, sends = "none" }) => html`<label class="wf-check"><input type="checkbox" data-gets-nolimit="${name}"${sends === "null" ? html` data-gets-nolimit-sends="null"` : null}${on ? html` checked` : null}${MAIN}> ${NO_LIMIT_WORDS.label}</label>`;
const limitBox = (label, control, tick, hint, error) => html`<div class="field"><span class="field__label">${label}</span><span class="ew-u">${control}${tick}</span>${hint === null ? null : html`<small class="field__hint">${hint}</small>`}${err(error)}</div>`;
const switchBox = (attrs, label, on, form = MAIN) => html`<label class="wf-sw${on ? " wf-sw--on" : ""}"><input type="checkbox" aria-label="${label}"${attrs}${on ? html` checked` : null}${form}></label>`;
const setRow = (name, sub, control, tag = null) => html`<li class="setr"><span>${tag === null ? html`<b>${name}</b>` : html`<span class="setr__t"><b>${name}</b>${tag}</span>`}${sub === null ? null : html`<small>${sub}</small>`}</span>${control}</li>`;
const switches = (rows) => html`<ul class="setl ae-set">${rows}</ul>`;
const chip = (attrs, label, on) => html`<label class="ae-tool"><input type="checkbox"${attrs}${on ? html` checked` : null}${MAIN}>${label}</label>`;
/** A run option as a switch of the one form. */
const option = (view, t, key, name, sub, words = { on: "yes", off: "no" }) => setRow(name, sub, html`${switchBox(html` data-gets-bool="${key}" data-gets-on="${name} on" data-gets-off="${name} off"${settingSaid(words)}`, name, typeof t[key] === "boolean" ? t[key] : deployed(view, key) === true)}${err(key)}`);

/** A line's own form: one field a person sets, with its own Preview, opened where it stands (`trigger-run-set`). */
function own(view, key, control, { label = null, hint = null } = {}) {
  const field = label === null ? control : html`<label class="field"><span class="field__label">${label}</span>${control}</label>`;
  return html`<div data-slot-here><form class="act wae-own" data-action="trigger-run-set" autocomplete="off"><input type="hidden" name="index" value="${String(view.query.index)}" data-type="int"><input type="hidden" name="pageDigest" value="${view.data.triggerGets.pageDigest}">${key === null ? null : html`<input type="hidden" name="key" value="${key}">`}${field}${hint === null ? null : html`<small class="field__hint">${hint}</small>`}<button class="btn btn--sm" type="submit"${OWN}>Preview</button>${err("value")}</form></div>`;
}
const ownText = (label, value, { placeholder = null, type = null, name = "value", max = 1024 } = {}) => html`<input class="input" type="text" name="${name}" aria-label="${label}" value="${value ?? ""}"${placeholder === null ? null : html` placeholder="${placeholder}"`} maxlength="${String(max)}" autocomplete="off" spellcheck="false"${type === null ? null : html` data-type="${type}"`}${OWN}>`;
const ownArea = (label, value, { placeholder = null, type = null, rows = 3, max = 16384 } = {}) => html`<textarea class="textarea" name="value" aria-label="${label}" rows="${String(rows)}" maxlength="${String(max)}" spellcheck="false"${placeholder === null ? null : html` placeholder="${placeholder}"`}${type === null ? null : html` data-type="${type}"`}${OWN}>${ui.textareaText(value ?? "")}</textarea>`;
/** One switch with its own Preview, as a row that says what it does. */
const ownSwitch = (view, key, name, sub, on) => own(view, key, switches([setRow(name, sub, switchBox(html` name="value"`, name, on, OWN))]));

/** A text of its entry for an operator who can't change it here, or the word that it was not read. */
const quote = (text) => (text === null ? note(W.kept) : html`<blockquote class="ny__q"><p>${text}</p></blockquote>`);
/** What only the file sets: its lines, to copy. */
const fileLines = (text, why = W.fileOnly) => html`${note(why)}<div class="cmd"><code>${text}</code><button class="btn btn--sm" type="button" data-copy hidden>Copy</button></div>`;

/** The venues blessed here, the deployment's first. */
function venueSelect(t, view) {
  const editor = view.data?.triggerEditor ?? {};
  const blessed = list(editor.backends).map((b) => (typeof b === "string" ? b : b?.name)).filter((name) => typeof name === "string");
  const current = typeof t.backend === "string" ? t.backend : "", names = [...new Set([...blessed, ...(current === "" ? [] : [current])])];
  return html`<select class="select" name="backend" aria-label="${VENUE_LABEL}" data-gets-word="${VENUE_LABEL}" data-gets-was="${current}"${MAIN}><option value=""${current === "" ? html` selected` : null}>the deployment's, ${editor.defaults?.backend ?? "local"}</option>${names.map((name) => html`<option value="${name}"${current === name ? html` selected` : null}>${name}${BACKENDS[name] ? "" : ", not a venue this release knows"}${blessed.includes(name) ? "" : ", not blessed here"}</option>`)}</select>`;
}

/** What it draws from: one model, in order, or a pool of its own with its weights, and which models are allowed at all. */
function drawsBody(gets, view) {
  const m = gets.model;
  const mode = (value, label) => html`<option value="${value}"${m.mode === value ? html` selected` : null}>${label}</option>`;
  const listChip = (key, ref, what, weight = null) => chip(html` data-gets-list="${key}" data-gets-value="${ref}" data-gets-on="${ref} back on ${what}" data-gets-off="${ref} off ${what}"${weight === null ? null : html` data-gets-weight="${weight}"`}`, ref, true);
  const add = (key, label) => html`<label class="field"><span class="field__label">${label}</span><input class="input" type="text" aria-label="${label}" placeholder="provider/model" list="wae-model-refs" maxlength="2048" autocomplete="off" spellcheck="false" data-gets-add="${key}" data-gets-into="${{ models: "the allowed list", fallbackModels: "the fallbacks", randomCandidates: "the pool" }[key]}" data-gets-word="${label}"${MAIN}></label>`;
  const weightOf = (ref) => (m.weights && Object.hasOwn(m.weights, ref) ? m.weights[ref] : null);
  const agentsOf = (ref) => agentLines(view, m, ref, m.agents?.[ref] === undefined ? weightOf(ref) : null), shut = agentsDrawNone(m.candidates.map(agentsOf));
  const share = (ref) => (m.sharesText ? (new RegExp(`${ref.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")} (\\d+%)`).exec(m.sharesText)?.[1] ?? "") : "");
  const pool = m.candidates.length === 0 ? null : html`<div class="wt-wrap"><table class="wt"><thead><tr><th scope="col">Model</th><th scope="col">Weight</th><th scope="col" class="num">Share</th></tr></thead><tbody>${m.candidates.map((ref, i) => html`<tr><td>${listChip("randomCandidates", ref, "the pool", weightOf(ref))}</td><td>${agentsOf(ref) !== null ? agentBoxes(agentsOf(ref), ref, (one) => html`${getsAgent(ref, one, m.agents?.[ref] === undefined ? (one.chosen ? weightOf(ref) ?? 1 : undefined) : m.agents[ref][one.agent])}${MAIN}`) : html`<input class="input ae-n" type="text" inputmode="numeric" aria-label="${`Weight of ${ref}`}" value="${weightOf(ref) ?? ""}" placeholder="1" data-gets-weight-for="${ref}" data-gets-word="${`Weight of ${ref}`}" id="${`wae-weight-${i}`}"${MAIN}>`}</td><td class="num">${share(ref)}</td></tr>`)}</tbody></table></div>`;
  return html`<label class="field"><span class="field__label">Its model</span><select class="select" aria-label="Its model" data-gets-mode data-gets-was="${m.mode}" data-gets-order-needs="${W.orderNeeds}"${MAIN}>${mode("fixed", W.one)}${mode("fallback", W.order)}${mode("random", W.own)}${m.mode === "shared" ? mode("shared", `From ${m.poolTitle}, a shared pool`) : null}</select></label>
<div data-gets-fixed${m.mode === "random" || m.mode === "shared" ? html` hidden` : null}><div class="ew-f">${settingField({ label: "Provider", control: box({ name: "provider", label: "Provider", value: m.provider, placeholder: m.deployment.provider ?? "the deployment's", from: "wae-providers" }), error: "provider" })}${settingField({ label: "Model", control: box({ name: "model", label: "Model", value: m.model, placeholder: m.deployment.model ?? "the deployment's", from: "wae-models" }), error: "model" })}</div></div>
<div data-gets-fallback${m.mode !== "fallback" ? html` hidden` : null}><h3 class="wf-h4">If it is rate limited</h3><div class="ae-tools">${m.fallbacks.map((ref) => listChip("fallbackModels", ref, "the fallbacks"))}</div>${add("fallbackModels", "Add a fallback")}</div>
<div data-gets-random${m.mode !== "random" ? html` hidden` : null}>${pool}${add("randomCandidates", "Add a model to its pool")}${note("A weight is from 1 to 100, and none weighs 1. The allowed list still applies.")}${shut === null ? null : note(shut)}</div>
<h3 class="wf-h4">Allowed models</h3>${m.allowed.length > 0 ? html`<div class="ae-tools">${m.allowed.map((ref) => listChip("models", ref, "the allowed list"))}</div>` : note(m.allowedNone)}${add("models", m.allowed.length > 0 ? "Allow one more" : "Limit it to a list")}
<datalist id="wae-providers">${m.providers.map((p) => html`<option value="${p}"></option>`)}</datalist><datalist id="wae-models">${m.models.map((p) => html`<option value="${p}"></option>`)}</datalist><datalist id="wae-model-refs">${m.refs.map((p) => html`<option value="${p}"></option>`)}</datalist>`;
}

/** What it draws from for who reads it: its model, what it goes on with where that one is rate limited, in order, and what it may use at all. */
function drawsRead(t) {
  const names = (refs) => refs.map((ref, i) => html`${i > 0 ? ", " : null}${code(ref)}`);
  const rows = [["If it is rate limited", list(t.fallbackModels)], ["Allowed models", list(t.models)]].filter(([, refs]) => refs.length > 0);
  return rows.length === 0 ? null : props(rows.map(([name, refs]) => [name, html`<span>${names(refs)}</span>`]));
}

/** The servers of its machines, each a switch, with what is wrong with one said beside it. */
function serversBody(gets) {
  const m = gets.mcp, warn = (words) => html`<span class="badge tone-attention">${ui.icon("attention", { size: "sm" })}${words}</span>`;
  const tag = (entry) => (entry.needsSignIn || (entry.tag && entry.lacks) ? html`${entry.needsSignIn ? html`<a class="badge tone-attention" href="${hrefOf("connections-mcp")}">${ui.icon("attention", { size: "sm" })}${EDIT_WORDS.needsSignIn}</a>` : null}${entry.tag && entry.lacks ? warn(EDIT_WORDS.notEvery) : null}` : null);
  return html`${m.none ? note(m.noneWord) : switches(m.items.map((entry) => setRow(entry.name, entry.tag ? `${entry.lacks ? entry.tag : `on ${entry.tag}`} · ${entry.sub}` : entry.sub, switchBox(html` data-gets-list="mcp" data-gets-value="${entry.name}" data-gets-on="${entry.name} on" data-gets-off="${entry.name} off"`, entry.name, entry.on), tag(entry))))}${note(wordsHtml(gets.hostsNote))}`;
}
/**
 * A package the file names under its "packages": false: no switch of its own, since none load, and its box kept, disabled, so what the
 * file says stays in the list an edit of the rest sends (`getsLists`).
 */
const mootBox = (entry) => html`<label class="wf-sw"><input type="checkbox" form="${EDIT_FORM}" disabled aria-label="${entry.name}" data-gets-list="excludeExtensions" data-gets-value="${entry.value}" data-gets-inverse data-gets-on="${entry.backOn}" data-gets-off="${entry.value} left out"></label>`;
function extensionsBody(gets) {
  const e = gets.extensions;
  const all = setRow("Staged packages", "off loads none of them, nor their tools and skills, but the one a Claude login needs", switchBox(html` data-gets-flag="packages" data-gets-on="staged packages on" data-gets-off="staged packages off"`, "Staged packages", e.packagesOn));
  const each = e.items.filter((entry) => !(entry.moot && entry.on)).map((entry) => setRow(entry.name, entry.sub, entry.moot ? mootBox(entry) : switchBox(html` data-gets-list="excludeExtensions" data-gets-value="${entry.value}" data-gets-inverse data-gets-on="${entry.backOn}" data-gets-off="${entry.value} left out"`, entry.name, entry.on)));
  return html`${switches([all, ...each])}${!e.packagesOn && e.items.some((entry) => entry.moot) ? note(W_GETS.extensionsMoot) : null}${e.more > 0 ? note(`And ${e.more} more past what the machines publish.`) : null}${note(wordsHtml(gets.hostsNote))}`;
}
function toolsBody(gets) {
  const tools = gets.tools;
  const one = (key) => (entry) => (entry.switched === false ? html`<span class="ae-tool">${entry.label}</span>` : chip(html` data-gets-list="${key}" data-gets-value="${entry.name ?? entry.value}" data-gets-inverse data-gets-on="${entry.label} on" data-gets-off="${entry.label} off"`, entry.label, entry.on));
  const group = (title, chips) => (chips.length === 0 ? null : html`<h3 class="wf-h4">${title}</h3><div class="ae-tools" role="group" aria-label="${title}">${chips}</div>`);
  return html`${group("pi's own tools", tools.own.map(one("excludeTools")))}${tools.fromExtensions.map((from) => group(`From ${from.heading}`, from.chips.map(one("excludeExtensionTools"))))}${group(`From ${tools.servers.join(", ")}`, tools.serverChips.map(one("excludeTools")))}${group("Also in the file", [...tools.other.map(one("excludeTools")), ...tools.otherTools.map(one("excludeExtensionTools"))])}`;
}

// ---- the lines -----------------------------------------------------------------------------------------------------------------------------

/** The switches whose `false` says something: each is on where nothing is set, or takes the deployment's. */
const FALSE_SAYS = Object.freeze(["progress", "statusComment", "steer", "recover", "retainSandbox", "packages", "council", "secretBundle", "followUp"]);
/** Whether a field of the row is set here. The row says what is not set as `false`, none, one try or no host, which is no setting. */
export function holds(key, value) {
  if (value === undefined || value === null || value === false) return value === false && FALSE_SAYS.includes(key);
  if (key === "secrets" || key === "secretFiles") return (Array.isArray(value) ? value.length : value) !== 0;
  if (key === "replicas") return value > 1;
  if (["packages", "secretBundle", "retainSandbox"].includes(key)) return false; // `true` is what each is where nothing is set
  if (key === "egress") return (value.allow ?? 0) > 0;
  if (key === "logins" || key === "onlyLogins") return Object.keys(value).length > 0;
  return !Array.isArray(value) || value.length > 0;
}

/**
 * What a page's lines are drawn with: the row, who reads it, and whether a line opens. `line` is one row for `settingEdits`: `keys` are its
 * fields in the file, by which it is found, set here and left out where this kind takes none of them. `fields` is drawn for who may change it,
 * and `read` for everybody else: what a line opens that is only read.
 */
function drawer(view, t, bare = false) {
  const opens = !bare && mayEdit(view) && !kindOf(t).watch, agent = agentOf(view), command = kindOf(t).command;
  const got = opens && !command ? getsOf(view)?.gets ?? null : null;
  const has = (key) => (key === "review" ? reviewOfRow(t) !== null : key === "repositoryLock" ? t.lockByRepository === true : holds(key, t[key]));
  const line = (id, name, keys, { value, own: bold = keys.some(has), fields = null, read = null, one = false, href = null, always = false, extra = false, file = false, open = false, also = [] }) => {
    if (keys.length > 0 && !always && !keys.some((key) => has(key) || takes(t, key))) return null;
    const lost = agent && keys.length > 0 && !always && !keys.some(has), part = agent && !lost && !always && keys.some((key) => t[key] === undefined && takes(t, key));
    // What a command's jobs get is set by hand, but for its name and its limits, which the one form takes of any automation.
    const drawn = opens && fields !== null ? fields() ?? read?.() ?? null : read?.() ?? null;
    const where = keys.length === 0 ? null : note(html`In the file: ${keys.map((key, i) => html`${i > 0 ? ", " : null}${code(["name", "off", "on"].includes(key) ? key : `run.${key}`)}`)}`);
    return { id: `wae-${id}`, name, value: lost ? UNREAD_BY_AGENT : part ? html`${value}, part ${UNREAD_BY_AGENT}` : value, own: bold && !lost, here: bold || keys.some(has), href: opens || extra ? href : null, fields: drawn === null ? null : html`${drawn}${where}`, open, done: opens && !one && !file && !extra, find: extra ? null : [...new Set([...keys, ...also])].join(" "), extra };
  };
  return { opens, got, has, line, command };
}

/** `p-waec-when`: the lines beside its week. */
function whenLines(view, t, d, quiet) {
  const p = projectOf(view), limits = view.data?.snapshot?.scopedLimits ?? null, limitsRead = limits !== null && !limits.unreadable && !limits.invalid, limit = p === null ? null : list(limits?.limits).find((l) => l?.scope === `project:${p.id}`)?.concurrent;
  const hours = !quiet.known ? null : quiet.windows.length === 0 ? noHours(quiet) : quiet.windows.map((w) => `${windowText(w)}${w.scope === "*" ? ", for everything" : ""}`).join("; ");
  // An agent's copy keeps how many it waits for and not what (issue #1773).
  const waits = list(t.waitFor).some((w) => !w?.after && !w?.profile) ? [UNREAD_BY_AGENT] : list(t.waitFor).map((w) => (w.after ? html`until ${clockHtml(Date.parse(w.after), view.now)}` : `the check ${w.profile}`));
  const others = [...new Set(list(view.data?.snapshot?.triggers?.triggers).filter((row) => row?.index !== t.index).flatMap((row) => list(row?.locks)))].filter((name) => !list(t.locks).includes(name)).sort();
  return [
    d.line("hours", "Quiet hours", [], { value: hours, href: `${hrefOf("settings-defaults")}#p-wdfc-xwin` }),
    d.line("waits", "Waits for", ["waitFor"], { value: waits.length === 0 ? "nothing" : waits.map((w, i) => html`${i > 0 ? ", " : null}${w}`), one: true, fields: () => own(view, "waitFor", ownArea("What it waits for, as JSON", t.waitFor === undefined ? "" : JSON.stringify(t.waitFor), { type: "json", rows: 2, placeholder: '[{"after": "2027-01-04T09:00:00Z"}, {"profile": "jira"}]' }), { hint: "A time, or a check this deployment has. Empty waits for nothing." }) }),
    d.line("locks", "Shares a lock", [t.lockByRepository ? "repositoryLock" : "locks"], { also: ["repositoryLock"],
      value: t.lockByRepository ? "one lock by its repository" : list(t.locks).length > 0 ? listed(t.locks) : "none", own: t.lockByRepository === true || list(t.locks).length > 0, one: true,
      fields: () => (d.command ? null : t.lockByRepository ? fileLines('"repositoryLock": { … }', "Which repository takes which lock is a map only the triggers file holds.") : own(view, "locks", html`${ownText("Locks", list(t.locks).join(", "), { placeholder: "no lock", type: "list" })}${t.awaitInput === true ? html`<label class="field"><span class="field__label">${EDIT_WORDS.giveBack}</span><input class="input" type="text" name="giveBack" aria-label="${EDIT_WORDS.giveBack}" value="${list(t.locksGivenBack).join(", ")}" placeholder="none" maxlength="200" autocomplete="off" spellcheck="false" data-type="list" data-sends-empty${OWN}></label>` : null}`, { hint: `Up to four names. Jobs that name the same lock run one at a time, on any machine.${others.length > 0 ? ` Others name ${listed(others)}.` : ""}${t.awaitInput === true ? ` It gives back ${EDIT_WORDS.giveBackHint}` : ""}` })),
    }),
    d.line("atonce", "At once", [], { value: p === null ? "as its project says" : !limitsRead ? null : Number.isSafeInteger(limit) ? `${count(limit)}, ${p.id}'s limit` : "no limit", href: p === null ? hrefOf("projects") : hrefOf("project-money", { id: p.id }) }),
    d.line("reserve", "At a plan's reserve", ["quotaReserve"], { value: t.quotaReserve === true ? "it starts all the same" : "it waits", own: t.quotaReserve === true, file: true, fields: () => fileLines('"quotaReserve": true') }),
  ];
}

/** `p-waec-does`: what starts it, what it runs, and what follows. The lines of its own kind stand among them. */
function doesLines(view, t, d) {
  const k = kindOf(t), operator = operatorOf(view), review = reviewOfRow(t);
  const words = (which) => { const text = quoted(view, which); return text === null ? null : plural(text.split("\n").length, "line"); };
  const text = (id, name, key, max) => d.line(id, name, [key], { value: t[key] === undefined || t[key] === false ? "none" : operator ? words(key === "task" ? "task" : key) ?? "not read" : "set, for operators to read", own: Boolean(t[key]), one: true, read: () => (t[key] && operator ? quote(quoted(view, key)) : null), fields: () => { const was = quoted(view, key); return d.command ? null : t[key] && was === null ? note(W.kept) : own(view, key, ownArea(name, was ?? "", { rows: 4, max }), { hint: key === "task" ? "It has no issue, so this is its whole prompt. Only a person writes it." : "It stands above the issue's text, as yours and not the issue's." }); } });
  const f = agentOf(view) ? null : followUpSettingsOf(t, { deployment: view.data?.followUps?.deployment ?? null }), follow = f === null || f.none !== undefined ? null : f;
  const trust = automationTrust(view);
  const next = !k.cron || t.off === true ? null : scheduledOccurrences({ pattern: t.pattern, zone: view.data?.scheduleZone?.zone ?? null, start: view.now, end: view.now + 400 * 86_400_000, now: view.now, limit: 1 }).occurrences[0]?.at ?? null;
  const mode = t.mergeGrant ? (t.mergeGrant.mode === "merge" ? grantPart(t.mergeGrant) === null ? "by itself, for what its grant allows" : `by itself for ${grantPart(t.mergeGrant)} changes, the rest in shadow` : "in shadow") : t.mayMerge === true ? "its agent may" : operator ? "yours" : "a person's";
  const at = k.merge ? "#p-wae-main" : null;
  return [
    d.line("name", "Called", ["name"], { value: typeof t.name === "string" ? t.name : automationTitle(view), fields: () => settingField({ label: "Name", control: box({ name: "name", label: "Name", value: t.name ?? "", placeholder: "its skill and its row" }), hint: `At most ${AUTOMATION_NAME_MAX} characters. ${EDIT_WORDS.name}`, error: "name" }) }),
    d.line("starts", k.cron || k.merge ? "Starts" : "Starts when", ["on"], { value: startsHtml(t, view.data?.scheduleZone?.zone ?? null, { when: "" }), own: true, always: true, file: true, read: () => (agentOf(view) ? null : startsBody(t, view)) }),
    k.cron ? d.line("next", "Next", [], { value: t.off === true ? "it is switched off" : next === null ? null : clockHtml(next, view.now) }) : null,
    ["pull_request", "issue"].includes(t.type) && operator ? d.line("whom", "Of whom", [], { value: triggerWhoMayFire(t) }) : null,
    ["pull_request", "issue"].includes(t.type) ? d.line("once", "One time only", [], { value: t.once === true ? "yes" : "no", own: t.once === true }) : null,
    t.runKind === "local" && Number.isSafeInteger(t.debounceSeconds) ? d.line("quiet", "Waits until it is quiet", [], { value: plural(t.debounceSeconds, "second") }) : null,
    k.watch ? d.line("mode", "On a match", ["mode"], { value: t.mode === "issue" ? "it opens an issue" : "pi investigates", own: true, always: true }) : null,
    k.watch ? d.line("perday", "A day at most", [], { value: t.maxPerDay === null ? null : count(t.maxPerDay) }) : null,
    k.command ? d.line("does", "Does", ["command"], { value: html`the command ${code(t.command)}`, own: true, file: true, fields: () => note(W.command) })
      : k.watch && t.mode === "issue" || (k.merge && t.main?.proof === "checks") ? null
      : d.line("does", "Does", ["flow"], { value: typeof t.flow === "string" ? `the skill ${t.flow}` : null, own: true, fields: () => (d.got === null ? null : html`${settingField({ label: "Skill", control: html`${box({ name: "flow", label: "Skill", value: d.got.flow.flow, from: "wae-flows" })}<datalist id="wae-flows">${d.got.flow.choices.map((c) => html`<option value="${c.name}" label="${c.from}"></option>`)}</datalist>`, hint: "One a job can find: the repository's, the overlay's or a staged package's.", error: "flow" })}`) }),
    k.merge ? d.line("proof", "Says it works", ["main"], { value: t.main?.proof === "checks" ? "the repository's own checks" : `the skill ${t.flow}`, own: true, always: true, href: at }) : null,
    k.merge ? d.line("hold", "While main fails", ["main"], { value: t.main?.hold === false ? "merges of those files go on" : "merges of those files wait", own: t.main?.hold === false, always: true, href: at }) : null,
    k.merge ? d.line("fix", "Fixes it with", ["main"], { value: t.main?.fix ?? "nothing: it asks a person", own: typeof t.main?.fix === "string", always: true, href: at }) : null,
    k.merge ? d.line("status", "Shows on pull requests", ["main"], { value: t.main?.status === true ? "yes" : "no", own: t.main?.status === true, always: true, href: at }) : null,
    typeof t.folder === "string" || typeof t.repository === "string" ? d.line("in", "In", [typeof t.repository === "string" ? "repository" : "folder"], { value: typeof t.repository === "string" ? t.repository : html`the folder ${shownPath(t.folder)}`, own: true, always: true, one: true, fields: () => (d.command || k.merge || !k.cron ? null : typeof t.repository === "string" ? own(view, "repository", ownText("Repository", t.repository)) : own(view, "folder", ownText("Folder", t.folder), { hint: "A git folder on the machine that runs it." })) }) : null,
    text("task", "Its task", "task", 16384),
    text("instructions", "Your instructions", "instructions", 2000),
    d.line("target", "Only while a target is off", ["onlyWhenOff"], { value: typeof t.onlyWhenOff === "string" ? t.onlyWhenOff : "always", one: true, fields: () => (typeof t.onlyWhenOff === "string" && entryJson(view, "onlyWhenOff") === null ? note(W.kept) : own(view, "onlyWhenOff", ownText("Its source and target, as JSON", entryJson(view, "onlyWhenOff"), { type: "json", placeholder: '{"source": "web-health", "target": "main-green"}' }), { hint: "It leaves out a run while that target is met. Empty runs it always." })) }),
    d.has("roadmap") ? d.line("roadmap", "Keeps the roadmap of", ["roadmap"], { value: t.roadmap, file: true, fields: () => note(html`Its hour and its limits are on <a class="link" href="${hrefOf("project-roadmap", { id: t.roadmap })}">that roadmap</a>.`) }) : null,
    d.has("roadmapDrive") ? d.line("drive", "Started by the roadmap of", ["roadmapDrive"], { value: t.roadmapDrive, file: true, fields: () => note(html`How far it may drive is on <a class="link" href="${hrefOf("project-roadmap", { id: t.roadmapDrive })}">that roadmap</a>.`) }) : null,
    k.watch || k.merge ? null : d.line("replicas", "Tries side by side", ["replicas"], { value: String(t.replicas ?? 1), own: Number.isSafeInteger(t.replicas) && t.replicas > 1, one: true, fields: () => (d.command ? null : own(view, "replicas", ownText("Tries side by side", t.replicas > 1 ? t.replicas : "", { type: "int", placeholder: "1" }), { hint: "Each try opens a change of its own, and you keep one. Each is paid." })) }),
    k.merge || k.watch ? null : d.line("review", "Review after it", ["review"], { value: review === null ? "none" : `${typeof review.pool === "string" ? poolTitleOf(review.pool) : review.flow}${typeof review.maxCostUsd === "string" ? `, ${usd(review.maxCostUsd)}` : ""}`, one: true, fields: () => reviewBody(view, t, review), read: () => (review === null ? null : props([["Its skill", typeof review.flow === "string" ? code(review.flow) : null], ["Draws from", typeof review.pool === "string" ? poolTitleOf(review.pool) : "what the work draws from"], ["May cost", typeof review.maxCostUsd === "string" ? usd(review.maxCostUsd) : null]].filter(([, value]) => value !== null))) }),
    follow === null ? null : d.line("repairs", "Repairs", ["followUp"], { value: follow.mode === "off" ? "none" : `${follow.mode === "shadow" ? "in shadow, " : ""}${plural(follow.maxTries, "round")}${Number.isFinite(follow.itemMicros) ? `, $${formatMicros(follow.itemMicros)}` : ""}`, one: true, always: true, fields: () => { const form = triggerFollowUpForm(view); return form === null ? note(followUpLine(view) ?? "") : html`<div data-slot-here>${form}</div>`; } }),
    k.merge || k.watch || k.local || k.command ? null : d.line("merging", "Merging", ["mergeGrant", "mayMerge"], { value: mode, always: true, one: true, fields: () => html`${note(html`A grant, and what it may merge, is on <a class="link" href="${hrefOf("trigger-merging", { index: t.index })}">Merging</a>.`)}${grantBody(view, t)}${takes(t, "mayMerge") ? ownSwitch(view, "mayMerge", "Its agent may merge", "through the forge's own checks and approvals, when its skill or your instructions ask for it", t.mayMerge === true) : null}` }),
    trust === null || k.merge && t.main?.proof === "checks" ? null : { ...d.line("trust", "Who and what it trusts", [], { value: trust.sub, extra: true }), fields: trust.body, done: false },
  ];
}

/**
 * Its own review (`run.review`, issue #1310): a switch, its skill and what one may cost, in one form of a person's; and the pool it draws
 * from. Under a grant the grant's review is this one and is set with it, all but its pool: no other page has that choice.
 */
function reviewBody(view, t, review) {
  if (review?.grant === true) return html`${note(html`Its merge grant's review is this one, once a head. It is set with the grant, on <a class="link" href="${hrefOf("trigger-merging", { index: t.index })}">Merging</a>.`)}${reviewPoolBody(view)}`;
  if (reviewNotOffered(t) !== null) return note(`Not here: ${reviewNotOffered(t)}.`);
  const row = switches([setRow("A second agent reads the change", "Once a head, after its checks. It merges nothing.", switchBox(html` name="on"`, "Review", review !== null, OWN))]);
  return html`<div data-slot-here><form class="act wae-own" data-action="trigger-run-set" data-structured="review" autocomplete="off"><input type="hidden" name="index" value="${String(view.query.index)}" data-type="int"><input type="hidden" name="pageDigest" value="${view.data.triggerGets.pageDigest}">${row}<div class="ew-f">${settingField({ label: "Its skill", control: ownText("The review's skill", review?.flow ?? "review", { name: "flow", max: 64 }), hint: "One of the default branch, never the change's own.", error: "flow" })}${settingField({ label: "A review at most", control: ownText("A review at most", typeof review?.maxCostUsd === "string" ? `$${review.maxCostUsd}` : "", { name: "maxCostUsd", max: 64, placeholder: "its automation's limit" }), hint: "It gets no keys and no token.", error: "maxCostUsd" })}</div>${typeof review?.pool === "string" ? html`<input type="hidden" name="pool" value="${review.pool}">` : null}<button class="btn btn--sm" type="submit"${OWN}>Preview</button>${err("value")}</form></div>${review === null ? null : reviewPoolBody(view)}`;
}

/** What starts it, read: a start of another kind is another automation. */
function startsBody(t, view) {
  const rows = t.type === "cron" ? [["Its name in the file", code(t.id ?? "")], ["Pattern", code(t.pattern ?? "")]]
    : t.type === "label" ? [["Labels, any of", code(list(t.any).join(", "))], ["Where", t.repository ?? "in every repository pi-dispatch is connected to"]]
    : t.type === "comment" ? [["Phrase", code(t.phrase ?? "")], ["On", "an issue or a pull request"]]
    : t.type === "pull_request" ? [["Actions", code(list(t.action).join(", "))], ...(Array.isArray(t.reviewState) ? [["Review says", code(t.reviewState.join(", "))]] : []), ...(Array.isArray(t.any) ? [["Labels, any of", code(t.any.join(", "))]] : [])]
    : t.type === "issue" ? [["Its number", t.number ? `#${t.number}` : "any"], ["How often", t.once ? "once" : "every time"]]
    : t.type === "after_merge" ? [["Its name in the file", code(t.id ?? "")], ["Files", code(list(t.paths).join(", "))]] : [];
  return html`${props([...rows, ["Who may start it", triggerWhoMayFire(t)]])}${note(EDIT_WORDS.startsStay)}${note(KIND_STAYS_TEXT)}`;
}

/** `p-waec-spend`: what it may spend. */
function spendLines(view, t, d) {
  const paid = paidOf(view, t), dep = deploymentLimits(view), turns = isNoLimit(t.maxTurns) ? "no limit" : Number.isSafeInteger(t.maxTurns) ? count(t.maxTurns) : !dep.known ? null : turnLimitText(dep.turns);
  const noPlan = t.maxSubscriptionUsd === undefined || t.maxSubscriptionUsd === null;
  const credit = d.opens ? automationLoginPart(view, t, { index: view.query.index, pageDigest: view.data.triggerGets.pageDigest, slot: null })?.credit ?? null : null;
  const dflt = (key, words) => minutes(view.data?.triggerEditor?.limits?.[DEPLOYED_MINUTES[key]], { zero: words.zero });
  const time = (id, name, key, words, hint) => d.line(id, name, [key], { value: minutes(t[key] ?? view.data?.triggerEditor?.limits?.[DEPLOYED_MINUTES[key]], words), one: true, fields: () => (d.command ? null : own(view, key, ownText(name, t[key], { type: "int", placeholder: dflt(key, words)?.replace(/m$/, "") ?? "the deployment's" }), { label: "Minutes", hint: t[key] === undefined || dflt(key, words) === null ? hint : `${hint} The deployment's is ${dflt(key, words)}.` })) });
  const took = Math.max(0, ...list(view.data?.triggerDetail?.history).map((r) => Date.parse(r?.endedAt ?? "") - Date.parse(r?.startedAt ?? "")).filter(Number.isFinite));
  return [
    d.line("paid", "A run, paid", ["maxCostUsd"], { ...paid, fields: () => html`${limitBox("Dollars a run, on an API key", box({ name: "maxCostUsd", label: "Dollars a run", value: isNoLimit(t.maxCostUsd) ? "" : t.maxCostUsd ?? "", placeholder: !dep.capKnown ? "the deployment's" : dep.cap === null ? "no limit" : `the deployment's $${dep.cap}`, amount: true, said: { as: "$%" } }), noLimit({ name: "maxCostUsd", on: isNoLimit(t.maxCostUsd) }), !dep.capKnown ? "The deployment's own limit could not be read. The lower of the two counts." : dep.cap === null ? "A pool that mixes plans and keys needs a number, or No limit." : `It can only lower the deployment's $${dep.cap}. No limit lifts its own, and that one still counts.`, "maxCostUsd")}${stopsList(view, t)}${t.type === "cron" ? note(NO_LIMIT_WORDS.schedule) : null}${note(NO_LIMIT_WORDS.keeps)}` }),
    d.line("plan", "A run, on a plan", ["maxSubscriptionUsd"], { value: noPlan ? "no limit" : `${usd(t.maxSubscriptionUsd)} list price`, fields: () => limitBox("List price a run", box({ name: "maxSubscriptionUsd", label: "List price a run", value: t.maxSubscriptionUsd ?? "", placeholder: "no limit", amount: true, said: { as: "$%" } }), noLimit({ name: "maxSubscriptionUsd", on: noPlan, sends: "null" }), "No dollars are billed. It stops a run that would use a plan up.", "maxSubscriptionUsd") }),
    d.line("credit", "A plan's extra credit", ["planCredit"], { value: credit?.says ?? (t.planCredit === true ? "first, when it is full" : t.planCredit === false ? "off here" : "not used"), one: true, fields: () => (credit === null ? note("No login it can run on has an extra credit.") : html`<div data-slot-here>${credit.body}</div>`) }),
    d.line("turns", "Turns", ["maxTurns"], { value: turns, fields: () => limitBox("Turns a run", box({ name: "maxTurns", label: "Turns a run", value: isNoLimit(t.maxTurns) ? "" : t.maxTurns ?? "", placeholder: dep.known ? turnLimitText(dep.turns) : "the deployment's", int: true }), noLimit({ name: "maxTurns", on: isNoLimit(t.maxTurns) }), dep.known ? `The deployment's own is ${turnLimitText(dep.turns)}.` : "The deployment's own could not be read.", "maxTurns") }),
    time("minutes", "A run takes", "maxMinutes", { zero: "no limit", before: "at most " }, `${W.time}${took >= 60_000 ? ` Its longest run read here took ${count(Math.round(took / 60_000))} minutes.` : ""}`),
    time("idle", "No sign of life", "idleTimeoutMinutes", { before: "stops after " }, "It stops a run that says nothing for so long. 0 never does."),
    time("stall", "No step by the model", "stallTimeoutMinutes", { before: "stops after " }, "It stops a run whose model takes no step for so long. 0 never does."),
  ];
}

/** `p-waec-asks`: when it needs a person. */
function askLines(view, t, d) {
  const council = triggerCouncilPart(view), gates = list(t.gates), raise = gates.includes("budget-raise"), days = Number.isSafeInteger(t.gateTimeout) ? `, for ${plural(t.gateTimeout, "day")}` : "";
  const heard = t.steer ?? deployedSwitch(view, "steer");
  const asked = [raise ? `up to ${usd(t.gateBudgetRaiseUsd)}` : null, gates.includes("protected-change") ? "lines for protected files" : null].filter(Boolean);
  return [
    d.line("ask", "May ask you", ["awaitInput"], { value: t.awaitInput === true ? "yes" : "no", one: true, fields: () => ownSwitch(view, "awaitInput", EDIT_WORDS.asks, "It stops at its question, and goes on after your answer.", t.awaitInput === true) }),
    council === null ? null : d.line("council", "Council first", ["council"], { value: t.council === false ? "no" : council.line, one: true, fields: () => html`<div data-slot-here>${council.body}</div>` }),
    d.line("pause", "Waits for an answer", ["pauseHours"], { value: t.awaitInput !== true ? "it does not ask" : Number.isSafeInteger(t.pauseHours) ? `${t.pauseHours}h, paused` : "its run ends", one: true, fields: () => (t.awaitInput === true ? own(view, "pauseHours", ownText(EDIT_WORDS.pauseHours, t.pauseHours, { type: "int", placeholder: "its run ends" }), { label: "Hours", hint: EDIT_WORDS.pauseHint }) : note("It does not stop to ask, so nothing waits. Turn on May ask you first.")) }),
    d.line("raise", "A raise", ["gates", "gateTimeout", "gateBudgetRaiseUsd"], { value: agentOf(view) ? UNREAD_BY_AGENT : asked.length === 0 ? "it asks for none" : `${asked.join(", and ")}${days}`, own: gates.length > 0, one: true, fields: () => html`${raise ? own(view, "gateBudgetRaiseUsd", ownText("A run may be raised to", t.gateBudgetRaiseUsd), { label: "A run may be raised to, in dollars" }) : fileLines('"gates": ["budget-raise"], "gateBudgetRaiseUsd": "8.00"', W.raise)}${gates.length > 0 ? own(view, "gateTimeout", ownText("Days it waits", t.gateTimeout, { type: "int", placeholder: "no end" }), { label: "Days it waits for you" }) : null}${own(view, "gates", ownText("What it may ask for", gates.join(", "), { type: "list", placeholder: "nothing" }), { label: "What it may ask for", hint: typeof t.forge === "string" ? gatesSay(protectedChangeOff(t.forge)) : null })}` }),
    d.line("resume", "Keeps its session", ["resume"], { value: t.resume === true ? plural(AUTOMATION_SESSION_DAYS, "day") : "no", one: true, fields: () => ownSwitch(view, "resume", "Keeps its session", `The next run on the same issue goes on where the last one stopped, within ${AUTOMATION_SESSION_DAYS} days unless a machine says another number.`, t.resume === true) }),
    d.line("steer", "Hears your comments", ["steer"], { value: heard === undefined ? null : heard ? "yes" : "no", fields: () => switches([option(view, t, "steer", "Hears your comments", "You can message it while it runs.")]) }),
  ];
}

/** `p-waec-gets`: what its jobs get. No key's name on any page. The row's `secrets` counts its keys and its key files (read-model.mjs), so the files are not added to it (issue #1773). */
function getsLines(view, t, d) {
  const keys = Number.isSafeInteger(t.secrets) ? t.secrets : list(t.secrets).length, bundle = bundleWord(t, view);
  const off = list(t.excludeTools), left = [...list(t.excludeExtensions), ...list(t.excludeExtensionTools)], hosts = t.egress?.allow ?? 0, k = kindOf(t);
  const secret = (key, name) => own(view, key, ownArea(name, "", { type: "json", rows: 2, placeholder: '{"STRIPE_KEY": "op://ci-vault/stripe/api-key"}' }), { label: name, hint: "Written here and never shown back. Empty takes them away." });
  const what = `What ${itsProject(view)} knows`;
  return [
    d.line("keys", "Keys", ["secrets", "secretFiles", "secretsProfile", "secretBundle"], { value: keys > 0 ? `${count(keys)} of its own${t.secretBundle === false ? "" : `, and ${bundle}`}` : bundle, one: true, fields: () => (d.command ? null : html`${secret("secrets", "Keys, as JSON")}${secret("secretFiles", "Keys as files, as JSON")}${own(view, "secretsProfile", ownText("Read with the profile", t.secretsProfile, { placeholder: "the deployment's" }), { label: "Read with the profile" })}${ownSwitch(view, "secretBundle", "Its project's keys too", "Off keeps its jobs out of its project's keys.", t.secretBundle !== false)}${note(html`<a class="link" href="${hrefOf("secrets")}">Secrets</a> has every key, and where it is read from.`)}`), read: () => (typeof t.secretsProfile === "string" ? props([["Read with the profile", code(t.secretsProfile)]]) : null) }),
    d.line("servers", "MCP servers", ["mcp"], { value: list(t.mcp).length === 0 ? "none" : listed(t.mcp), fields: () => (d.got === null ? null : serversBody(d.got)) }),
    d.line("extensions", "Extensions", ["packages", "excludeExtensions", "excludeExtensionTools"], { value: t.packages === false ? noStagedWords(t) : left.length === 0 ? "all" : `all but ${listed(left)}`, own: t.packages === false || left.length > 0, fields: () => (d.got === null ? null : extensionsBody(d.got)) }),
    d.line("tools", "Tools", ["excludeTools", "noTools", "tools"], { value: off.length === 0 ? "all" : `no ${listed(off)}`, own: off.length > 0, fields: () => (d.got === null ? null : toolsBody(d.got)) }),
    d.line("reach", "May reach", ["egress"], { value: hosts > 0 ? `everyone's list, and ${plural(hosts, "host")} of its own` : "everyone's list", own: hosts > 0, one: true, fields: () => html`<div data-slot-here>${reachBody(view, view.query.index)}</div>`, read: () => (operatorOf(view) ? reachBody(view, view.query.index) : null) }),
    d.line("devices", "Private devices", ["privateEndpoints"], { value: list(t.privateEndpoints).length === 0 ? "none" : listed(t.privateEndpoints), one: true, fields: () => (d.command ? null : own(view, "privateEndpoints", ownText("Private devices", list(t.privateEndpoints).join(", "), { type: "list", placeholder: "none" }), { hint: "By the names this deployment gave them." })) }),
    d.line("github", "Its forge's token", ["github"], { value: t.github === true ? "a GitHub token" : "none", own: t.github === true, one: true, fields: () => (d.command ? null : ownSwitch(view, "github", "A GitHub token", "The same short-lived token a job for an issue gets.", t.github === true)) }),
    d.line("knows", what, ["knowledge", "portfolio"], { value: `${t.knowledge === true ? "told" : "not told"}${t.portfolio === true ? ", and it splits the budget of every project" : ""}`, one: true, fields: () => html`${takes(t, "knowledge") || t.knowledge === true ? ownSwitch(view, "knowledge", EDIT_WORDS.told, "Its standing answers, as data. A review, a repair, a council, a task on a folder and a pull request from another repository are never told.", t.knowledge === true) : null}${takes(t, "portfolio") || t.portfolio === true ? ownSwitch(view, "portfolio", "Splits the budget", "Its jobs write how the budget is split over every project.", t.portfolio === true) : null}` }),
    k.command && k.local ? d.line("retain", "Keeps its sandbox", ["retainSandbox"], { value: t.retainSandbox === false ? "no" : "yes", own: t.retainSandbox === false }) : null,
  ];
}

/** `p-waec-model`: what it draws from, how hard it thinks, and whose plan pays. */
function modelLines(view, t, d) {
  const m = d.got?.model ?? null, login = d.opens ? automationLoginPart(view, t, { index: view.query.index, pageDigest: view.data.triggerGets.pageDigest, slot: null })?.login ?? null : null;
  const names = login?.names ?? [...new Set([...Object.keys(t.logins ?? {}), ...Object.keys(t.onlyLogins ?? {})])].map((provider) => choiceSaid(choiceWord(t, provider))), from = t.modelPool !== undefined ? W.shared : t.modelSelection !== undefined ? W.own : list(t.fallbackModels).length > 0 ? W.order : typeof t.model === "string" && t.model.startsWith("role:") ? W.role : W.one;
  return [
    d.line("draws", "Draws from", ["model", "provider", "modelSelection", "fallbackModels", "models"], { value: `${from.charAt(0).toLowerCase()}${from.slice(1)}${list(t.models).length > 0 ? `, of ${count(t.models.length)} allowed` : ""}`, fields: () => (m === null ? null : drawsBody(d.got, view)), read: () => drawsRead(t) }),
    d.line("thinking", "Thinking", ["thinkingLevel"], { value: t.thinkingLevel ?? "medium", one: true, fields: () => own(view, "thinkingLevel", html`<select class="select" name="value" data-type="json" aria-label="Thinking"${OWN}><option value=""${t.thinkingLevel === undefined ? html` selected` : null}>medium, as pi has it</option>${FORK_THINKING_LEVELS.map((level) => html`<option value="${JSON.stringify(level)}"${level === t.thinkingLevel ? html` selected` : null}>${level}</option>`)}</select>`, { hint: "Each model takes the nearest level it has." }) }),
    d.line("login", "Signed in as", ["logins", "onlyLogins"], { value: names.length === 0 ? "each plan's own" : listed(names), own: names.length > 0, one: true, fields: () => (login?.body ? html`<div data-slot-here>${login.body}</div>` : note("It can run on no plan, so there is no login to choose.")) }),
    d.line("side", "Side work", ["auxiliaryModels"], { value: list(t.auxiliaryModels).length === 0 ? "the same model" : listed(t.auxiliaryModels), one: true, fields: () => own(view, "auxiliaryModels", ownText("Models for side work", list(t.auxiliaryModels).join(", "), { type: "list", placeholder: "none" }), { hint: "Other models its extensions may call, each on its allowed list. They are paid on top." }) }),
    list(t.auxiliaryModels).length === 0 && t.optionalModels === undefined ? null : d.line("without", "Goes without", ["optionalModels"], { value: t.optionalModels === undefined ? "what its machine allows" : list(t.optionalModels).length === 0 ? "none of them: it waits" : listed(t.optionalModels), own: t.optionalModels !== undefined, one: true, fields: () => html`${own(view, "optionalModels", ownText("Side work it may go without", list(t.optionalModels).join(", "), { type: "list", placeholder: "what its machine allows" }), { hint: "Models for side work that a job starts and goes on without, while their plan is full or they are signed out." })}${Array.isArray(t.optionalModels) && t.optionalModels.length === 0 ? null : own(view, "optionalModels", html`<input type="hidden" name="value" value="[]" data-type="json">${note("Or: it needs every one of them, whatever its machine allows.")}`)}` }),
  ];
}

/**
 * What its jobs need of their agent (issue #1320), of its own fields and of what the deployment adds: its switches, its limit in dollars and the
 * packages its machines have staged. An agent's own read leaves fields out, so it gets no list that would look whole.
 */
function agentPart(view, t, d) {
  if (agentOf(view)) return null;
  const switched = Object.fromEntries(["steer", "recover", "progress", "awaitInput"].filter((key) => takes(t, key)).map((key) => [key, t[key] ?? deployedSwitch(view, key)]));
  const { capKnown, cap } = deploymentLimits(view), staged = list(d.got?.extensions?.items).length > 0;
  // Whose plan pays, a token limit and the model roles are the machine's to say at the start, and what it has staged only to who may change it.
  const unsure = { tokenBudget: "where your deployment sets a token limit", roleHelpers: "where model roles are set", subscriptionAuth: "where a plan pays", ...(staged || t.packages === false ? {} : { piExtensions: "where its machine has some" }) };
  return html`${agentNeedsHtml({ ...t, ...switched }, { capped: cap !== null, subscription: Object.keys(t.logins ?? {}).length > 0, packages: staged }, unsure)}${capKnown ? null : note(LIMITS_UNREAD)}${otherAgentOn(view, t.index)}`;
}

/** `p-waec-where`: where it runs. */
function whereLines(view, t, d) {
  const needs = list(t.requires), held = labelsHeld(view.data?.snapshot ?? {}), lack = held.length === 0 ? [] : needs.filter((name) => !held.some((h) => h.label === name));
  const size = sizeOf(view, t), dflt = deployed(view, "backend"), steps = t.progress ?? deployedSwitch(view, "progress"), comment = t.statusComment ?? deployedSwitch(view, "statusComment"), recover = t.recover ?? deployedSwitch(view, "recover");
  const may = [t.proposeNotes === true ? "notes" : null, t.proposeViews === true ? "a view" : null, typeof t.healthRepair === "string" ? `repairs for ${t.healthRepair}` : null].filter(Boolean);
  const venue = t.backend ?? dflt;
  return [
    d.line("machine", "Machine", ["worker", "requires"], { value: lack.length > 0 ? html`${ui.mark("fix", { beside: true })} no machine has ${listed(lack)}` : [t.worker, needs.length > 0 ? `one with ${listed(needs)}` : null].filter(Boolean).join(", ") || "any", one: true, fields: () => (d.command ? null : html`${takes(t, "worker") ? own(view, "worker", ownText("Machine", t.worker, { placeholder: "any" }), { label: "By its name" }) : null}${own(view, "requires", ownText("Labels", needs.join(", "), { type: "list", placeholder: "no label" }), { label: "With these labels", hint: `Up to four, and a machine must hold them all.${labelsHeldHint(view)}` })}`) }),
    d.line("venue", "Runs in", ["backend", "image", "agent"], { value: venue === undefined ? null : `${venue}${typeof t.image === "string" ? `, ${t.image}` : ""}`, one: d.command, fields: () => d.command ? agentPart(view, t, d) : html`${settingField({ label: VENUE_LABEL, control: venueSelect(t, view), error: "backend" })}${own(view, "image", ownText("Job image", t.image, { placeholder: "each machine's own" }), { label: "Job image", hint: "A name and tag, or a digest. Each machine pulls it, or says it can't." })}${agentPart(view, t, d)}`, read: () => agentPart(view, t, d) }),
    d.line("skills", "Skills folder", ["skillsDir"], { value: typeof t.skillsDir === "string" ? shownPath(t.skillsDir) : "none", one: true, fields: () => (d.command ? null : own(view, "skillsDir", ownText("Skills folder", t.skillsDir, { placeholder: "none" }), { hint: "On each machine that runs it. The repository's own skills come first." })) }),
    d.line("size", "Memory and CPUs", ["memory", "cpus"], { value: size.value, fields: () => html`<div class="ew-f">${settingField({ label: "Memory", control: box({ name: "memory", label: "Memory", value: t.memory ?? "", placeholder: t.memory === undefined && size.memory !== null ? size.memory : "its project's" }), hint: "Such as 512m or 6g.", error: "memory" })}${settingField({ label: "CPUs", control: box({ name: "cpus", label: "CPUs", value: t.cpus ?? "", placeholder: t.cpus === undefined && size.cpus !== null ? size.cpus : "its project's", amount: true }), hint: "From 0.25.", error: "cpus" })}</div>${note(W.size)}` }),
    d.line("steps", "Shows its steps", ["progress", "statusComment"], { value: steps === undefined || comment === undefined ? null : comment ? `${steps ? "yes, and" : "only"} in a comment` : steps ? "yes" : "no", fields: () => d.command ? null : switches([option(view, t, "progress", "Shows its steps", "Its run and its task show where it is."), takes(t, "statusComment") ? option(view, t, "statusComment", "One comment, kept up to date", "On the issue or the pull request: numbers, never its words.") : null]) }),
    d.line("recover", "After a crash", ["recover"], { value: recover === undefined ? null : recover ? "goes on from its last step" : "starts over", fields: () => switches([option(view, t, "recover", "Goes on after a machine stops", "From its last checkpoint, twice at most.", { on: "goes on", off: "starts over" })]) }),
    d.line("propose", "May propose", ["proposeNotes", "proposeViews", "healthRepair"], { value: may.length === 0 ? "nothing" : listed(may), own: may.length > 0, one: true, fields: () => proposeBody(view, t) }),
    d.opens && !d.command ? d.line("another", "Another field", [], { value: "as JSON", extra: true, one: true, fields: () => html`${own(view, null, html`<select class="select" name="key" aria-label="Field"${OWN}>${OTHER_PERSON_KEYS.map((key) => html`<option value="${key}">run.${key}</option>`)}</select>${ownArea("Its value, as JSON", "", { type: "json", rows: 2, placeholder: "a string in quotes, a number, true or false, a list or an object" })}`, { hint: "Empty takes the field away." })}${note("A change that lets its jobs do more is said on a line of its own. No tool and no agent can make one.")}` }) : null,
  ];
}

/** Its merge grant as the file holds it, changed whole: its classes, its paths and its review have no box of their own. */
function grantBody(view, t) {
  if (!t.mergeGrant && !takes(t, "mergeGrant")) return null;
  const now = entryJson(view, "mergeGrant");
  if (t.mergeGrant && now === null) return note(W.kept);
  return own(view, "mergeGrant", ownArea("Its merge grant, as JSON", now, { type: "json", rows: now === null ? 3 : 8, placeholder: '{"mode": "shadow", "paths": ["docs/**"]}' }), { label: "Its merge grant", hint: "The preview says each thing it may merge that it could not before. Empty takes the grant away." });
}

/** Notes, a view, and whose health issues it repairs, each with its own Preview. */
function proposeBody(view, t) {
  const now = typeof t.healthRepair === "string" ? t.healthRepair : null, declared = view.data?.snapshot?.projects?.projects, ids = Array.isArray(declared) ? declared.map((p) => p?.id).filter((id) => typeof id === "string") : null;
  const options = [...(ids ?? []), ...(now === null || ids?.includes(now) ? [] : [now])], named = (id) => (id !== now || ids === null || ids.includes(id) ? id : `${id}, which is no project any more`);
  const why = knowsNotOffered(t, "healthRepair");
  const repair = why !== null && now === null ? null : own(view, "healthRepair", html`<select class="select" name="value" data-type="json" aria-label="${EDIT_WORDS.repairs}"${OWN}><option value="">no project</option>${options.map((id) => html`<option value="${JSON.stringify({ project: id })}"${id === now ? html` selected` : null}>${named(id)}</option>`)}</select>`, { label: EDIT_WORDS.repairs, hint: `Its label starts one, and nothing else does.${ids === null ? " The projects could not be read, so no other can be chosen." : ""}` });
  return html`${ownSwitch(view, "proposeNotes", EDIT_WORDS.notes, "Up to 3 a run. Nothing reads one until a person takes it over. Its job image must have the tool.", t.proposeNotes === true)}${ownSwitch(view, "proposeViews", EDIT_WORDS.views, "One a run. It shows nothing until a person takes it over. Its job image must have the tool.", t.proposeViews === true)}${repair}`;
}

// ---- the page ------------------------------------------------------------------------------------------------------------------------------

/** Every group of lines of the page's automation, or null where it holds none. One place, so the chips count what the panels draw. */
export function editLines(view, { bare = false } = {}) {
  const t = automationOf(view);
  if (t === null || automationRowMissing(view)) return null;
  const d = drawer(view, t, bare), k = kindOf(t), week = bare ? { quiet: { known: false, windows: [] } } : automationWeek(view, t);
  // A watch rule and a test of main by its own checks start no run of these settings: only what they do is said.
  const runs = !k.watch && !(k.merge && t.main?.proof === "checks"), spends = runs || (k.watch && t.mode !== "issue");
  // A watch rule's form says what it does and may spend, so for who may change it only what the form does not hold is a line.
  const formed = k.watch && watchFormShown(view);
  const groups = {
    when: runs ? whenLines(view, t, d, week.quiet) : [], does: doesLines(view, t, d).filter((row) => !formed || row?.id === "wae-trust"), spend: !spends || formed ? [] : k.watch ? spendLines(view, t, d).slice(0, 1) : spendLines(view, t, d), asks: runs ? askLines(view, t, d) : [], gets: runs ? getsLines(view, t, d) : [],
    model: runs && !k.command ? modelLines(view, t, d) : [], where: runs ? whereLines(view, t, d) : [],
  };
  return { t, d, week, groups: Object.fromEntries(Object.entries(groups).map(([key, rows]) => [key, rows.filter((row) => row !== null && row !== undefined)])) };
}

/** The addresses of its lines, for a page that leads to one: a setting its kind cannot have has no line. Worked out once a page. */
const lineIds = new WeakMap();
export function editLineIds(view) {
  if (!lineIds.has(view)) lineIds.set(view, new Set(Object.values(editLines(view, { bare: true })?.groups ?? {}).flat().map((row) => row.id)));
  return lineIds.get(view);
}

const drawn = (view, key, body = (lines) => lines) => {
  const all = editLines(view), rows = all?.groups[key] ?? [];
  return rows.length === 0 ? null : body(settingEdits(rows, { label: W[key] }), all);
};
const card = (key) => (view) => drawn(view, key, (lines) => wfCard({ title: W[key], body: lines }));

/** `p-waec-top`: the chips and Find a setting, and before them what keeps this page from changing anything, or from being trusted whole. */
export function editTop(view) {
  const all = editLines(view);
  if (all === null) return null;
  const { t, d, groups } = all, rows = Object.values(groups).flat().filter((row) => row.extra !== true), here = rows.filter((row) => row.here).length, k = kindOf(t);
  const said = [
    view.data?.triggerGets?.fileRefused === true && canAct(view) ? say(EDIT_WORDS.broken, "attention") : null,
    canAct(view) && !changesOffered(view) ? say(noChangeText(view), "attention") : null,
    canAct(view) && changesOffered(view) && !mayEdit(view) ? say("This row could not be read whole, so it can't be changed here. Load the page again.", "attention") : null,
    // The page's banner promises a link to the refusal that sent a person here, for the actions that keep one; this one does not.
    typeof view.query?.becauseRun === "string" && canAct(view) ? say(W_GETS.notLinked, "attention") : null,
    d.opens && d.got === null && !d.command && !k.watch && !(k.merge && t.main?.proof === "checks") ? say("What its jobs get could not be read here, so its skill, models and tools can't be changed now.", "attention") : null,
    agentOf(view) ? say(EDIT_WORDS.agent) : null,
    d.command && d.opens ? say(W.command) : null,
  ].filter(Boolean);
  const press = (show, words, n, on) => html`<button class="chip${on ? " chip--on" : ""}" type="button" data-lines-show="${show}" aria-pressed="${on ? "true" : "false"}">${words} ${count(n)}</button>`;
  // Without the script nothing would hide a line, so the chips are not shown. An agent token's read can't tell what is set, so it has no counts.
  const counts = agentOf(view) ? null : html`<div class="gl-pick" role="group" aria-label="Show">${press("all", W.all, rows.length, true)}${press("here", W.here, here, false)}${press("else", `From ${itsProject(view)} and the deployment`, rows.length - here, false)}</div>`;
  const chips = k.watch || rows.length < 10 ? null : html`<div class="ew-top" data-lines-top hidden>${counts}<input class="wf-box wf-box--sm" type="search" aria-label="${W.find}" placeholder="${W.find}" autocomplete="off" spellcheck="false"><p class="wf-sys__l" role="status" data-lines-none hidden>${W.findNone}</p></div>`;
  return said.length === 0 && chips === null ? null : html`${said}${chips}`;
}

/** `p-waec-when`: its week with its quiet hours, and beside it what makes a job wait. */
export const editWhen = (view) => drawn(view, "when", (lines, { week }) => wfCard({ title: W.when, sub: "UTC", body: html`<div class="wh"><div>${week.html}${week.notes.map(note)}</div><div>${lines}</div></div>` }));
export const editDoes = card("does");
export const editSpend = card("spend");
export const editAsks = card("asks");
export const editGets = card("gets");
export const editWhere = card("where");

/** `p-waec-model`: its pool first, as its mix, then the lines. */
export const editModel = (view) => drawn(view, "model", (lines, { t, d }) => {
  const pools = list(view.data?.models?.sharedPools), pool = t.modelPool === undefined ? null : pools.find((p) => p.name === t.modelPool.name && p.scope === t.modelPool.scope) ?? null;
  const known = view.data?.snapshot?.subscriptionAuth != null, models = list(t.modelSelection?.candidates).length, parts = models === 0 || agentOf(view) ? null : namedParts(view, t.modelSelection, { of: t });
  // An agent's read of the file leaves the weights out: a shared pool is drawn from the pools' own read, and one of its own is counted, never drawn as equal shares.
  const mix = parts === null ? null : known ? mixLine(parts) : mixDrawn(parts, null);
  const dep = view.data?.triggerEditor?.defaults ?? {}, ref = [t.provider ?? dep.provider, t.model ?? dep.model].filter((v) => typeof v === "string").join("/");
  const lead = t.modelPool?.missing === true ? html`<p class="ew-p">${ui.mark("fix", { beside: true })}<b>${poolTitleOf(t.modelPool.name)} is gone, so it starts nothing until you choose a pool.</b></p>`
    : pool !== null ? html`<a class="ew-p" href="${poolHref(pool)}"><b>${poolTitleOf(pool.name)}</b>${mix ?? mixLine(partsOf(view.data?.models ?? {}, pool))}</a>`
    : mix !== null ? html`<p class="ew-p"><b>${t.modelPool === undefined ? W.own : poolTitleOf(t.modelPool.name)}</b>${mix}</p>`
    : models > 0 ? html`<p class="ew-p"><b>${t.modelPool === undefined ? W.own : poolTitleOf(t.modelPool.name)}</b><small>${plural(models, "model")}, and their shares are not in this read</small></p>`
    : html`<p class="ew-p"><b>${typeof t.model === "string" && t.model.startsWith("role:") ? `The role ${t.model.slice(5)}` : W.one}</b><span class="code">${typeof t.model === "string" && t.model.startsWith("role:") ? list(view.data?.models?.roles).find((r) => r.role === t.model.slice(5))?.model ?? "" : ref !== "" ? ref : view.data?.triggerEditor?.defaults === undefined ? "not known" : "the deployment's own"}</span></p>`;
  const end = d.opens ? ui.btn({ label: poolsFor(view, t).length === 0 ? "Use a pool" : W.another, href: automationPickHref(view.query.index, "shared"), kind: "sm", icon: "layers" }) : null;
  return wfCard({ title: W.model, end, body: html`${lead}${lines}` });
});

/** `p-waec-bar`: the one form, which holds what changed and its one Preview; its fields stand in the lines above. */
export function editBar(view) {
  const all = editLines(view);
  if (all === null || !all.d.opens || (all.t.type === "after_merge" && all.t.main?.proof === "checks")) return null;
  return html`<form class="act" id="${EDIT_FORM}" data-action="trigger-environment-edit" data-structured="trigger-gets" data-fields-in="main" data-field-exact data-slot-to="${EDIT_BAR_AT}" autocomplete="off"${SETTING_FORM}><input type="hidden" name="index" value="${String(view.query.index)}" data-type="int"><input type="hidden" name="pageDigest" value="${view.data.triggerGets.pageDigest}">${settingBar({ then: W.reloads, hidden: true })}<noscript>${note(EDIT_WORDS.noScript)}</noscript></form><div id="${EDIT_BAR_AT}"></div>`;
}

/** The page's panels in their order, and where each stands. */
export const EDIT_PANELS = Object.freeze([["p-waec-top", editTop], ["p-waec-when", editWhen], ["p-waec-does", editDoes], ["p-waec-spend", editSpend], ["p-waec-asks", editAsks], ["p-waec-gets", editGets], ["p-waec-model", editModel], ["p-waec-where", editWhere], ["p-waec-bar", editBar]]);
const two = (left, right) => ({ cls: "wf-cols wf-cols--even", items: [{ cls: "wf-stack", items: [left] }, { cls: "wf-stack", items: [right] }] });
export const EDIT_LAYOUT = Object.freeze([{ cls: "calm wae-calm", items: ["p-waec-top", "p-wae-main", "p-wae-watch", "p-wae-change", "p-wae-pool", "p-waec-when", two("p-waec-does", "p-waec-spend"), two("p-waec-asks", "p-waec-gets"), two("p-waec-model", "p-waec-where"), "p-waec-bar"] }]);
