/**
 * The sections of a project's Settings (issue #1709, the WorkProjectSettingsCalm card's opened parts), each on an address of its own under
 * `/projects/<id>/settings/` with the list of sections beside it:
 *
 *   p-wps-nav        the sections, and the way back;            p-wpsc-kept-open  the answers kept for all its tasks (#1568);
 *   p-wpsc-money     its limits, its share, the size of a job;  p-wpsc-kinds      what its tasks were for (#1572);
 *   p-wpsc-secret    its secret bundle by name, its network;    p-wpsc-repos      its members, its name, and Delete.
 *
 * Its council (council-settings.mjs), its health targets (project-health.mjs) and the login its work runs on (project-login.mjs) are
 * sections too, in files of their own.
 *
 * EACH PANEL SAYS ITS OWN UNREAD: nothing that could not be read is drawn as 0, none or met. An operator reads all of it, and on a console
 * that takes changes presses what each offers, each a preview and a Confirm by an action that existed before. A viewer reads the facts and
 * the counts: no form, no Delete, no host a project allows or blocks, no answer. An agent's copy holds less still (agent-read.mjs).
 */
import { parseMemory } from "@edgehero/pi-dispatch/job-size";
import { parseUsdMicros } from "@edgehero/pi-dispatch/money";
import { taskAutomationProblem } from "@edgehero/pi-dispatch/task-kinds";
import { bundleDeclaredText } from "../../read-model.mjs";
import { FORGE_LABELS, listed, shortRef } from "../../words.mjs";
import { PROJECT_SECTIONS, hrefOf } from "../addresses.mjs";
import { html, linesOf } from "../html.mjs";
import * as ui from "../kit.mjs";
import { foldHtml } from "../needs-you.mjs";
import { RULE_MAX } from "../project-keep.mjs";
import { canAct, changesOffered, clockHtml, moneyHtml, plural, runLink, triggerNameAt, usdText } from "./common.mjs";
import { field } from "./config-ui.mjs";
import { NETWORK_WORDS, networkHref } from "./network-parts.mjs";
import { projectSlot } from "./overview.mjs";
import { acts, card, cell, code, h4, note, opens, PROJECT_ROWS_SHOWN, projectOf, props, say, says, sizeText, wt } from "./project-parts.mjs";
import { hostsNotRead, projectSizingChart, sizeInFull, sizePress } from "./project-size.mjs";
import { KIND_WORDS } from "./week.mjs";

/** The words of the sections, in one place: the ledger cites them, and a test holds the pages to them. */
export const PROJECT_SECTION_WORDS = Object.freeze({
  kept: "What pi does not ask again",
  keptAgain: "Let pi ask again",
  ruleBack: "Take it back",
  ruleChange: "Change it",
  ruleWords: "What pi has to do every time",
  ruleSee: "See what changes",
  keptNone: "Nothing yet. Answer a question on its task and tick the box for the whole project, and the answer stands here.",
  keptDoes: "Later runs and reviews of every task here work by them. pi can't ask one again, unless it says what changed since.",
  keptViewer: "Its runs and reviews work by them. An operator reads what was asked and answered.",
  keptUnread: "The answers could not be read. Its runs read them for themselves.",
  money: "What it may spend",
  change: "Change the limits",
  split: "Budget split",
  kinds: "Kinds of work",
  kindsNote: "The first rule that fits wins. A task that no rule fits is not sorted, and is never counted as product. No model reads a task to sort it.",
  kindsNone: "No rule yet, so no finished task is sorted. Say which label or automation means product work, upkeep or the pipeline itself.",
  kindsAdd: "Add a rule",
  kindsLabel: "A label",
  kindsLabelHint: "As the forge has it. Labels are not read on Azure DevOps.",
  kindsAutomation: "Or an automation",
  kindsMeans: "Means",
  kindsWeek: "What a week came to",
  secrets: "Secrets and network",
  secretsNote: "Names only. A value is never shown.",
  secretsChange: "Change or unbind",
  secretsBind: "Bind a bundle",
  networkChange: "Change the network",
  networkUnread: "What was refused could not be read.",
  repos: "Repositories",
  reposEdit: "Edit members and name",
  reposRecord: "A run's record keeps the project it was written with.",
});
const W = PROJECT_SECTION_WORDS;

const money = (v) => (usdText(v) === "-" ? "not known" : moneyHtml(v));
const at = (value) => (typeof value === "number" ? value : Date.parse(value ?? ""));
const link = (href, words) => html`<a class="link" href="${href}">${words}</a>`;
const errSlot = (name) => html`<p class="field__err" data-field-error="${name}" hidden></p>`;
const upper = (text) => `${text.charAt(0).toUpperCase()}${text.slice(1)}`;

// ---- the list of sections ------------------------------------------------------------------------------------------------------------

/** What an agent's copy of a project never holds: no line, no way and no panel of it, and a page that says so. */
export const NOT_AGENTS = Object.freeze(["project-council", "project-kinds"]);
export const notAgentsHtml = () => card({ title: "Not in an agent's copy", body: note("This page is a person's, so it shows an agent token nothing.") });

/** One sentence under each section's title; its council's is said by what it is (`councilSectionText`). */
const ABOUT = Object.freeze({
  "project-answers": () => "These answers hold for every task.",
  "project-health": () => "What has to stay true, measured without a model.",
  "project-money": () => "What its jobs may cost, and what one job gets.",
  "project-kinds": () => "What its finished tasks count as.",
  "project-secrets": () => "What a job gets, and what it may reach.",
  "project-repositories": () => "What belongs to it, and what people call it.",
});
/** What its council is, in a sentence: how many look, or that nobody does before the person. */
function councilSectionText(v, p) {
  const council = p.council ?? null, n = Array.isArray(council?.members) ? council.members.length : 0;
  const you = v.role === "operator" ? "you do" : "a person does";
  if (council === null || council.mode === "off" || n === 0) return `Every request comes to ${v.role === "operator" ? "you" : "a person"} first.`;
  return `${["", "One model looks", "Two models look", "Three models look", "Four models look", "Five models look"][n] ?? `${n} models look`} at a request before ${you}.`;
}
/** Under a section's title: the project, and what the section is about. */
export function projectSectionHeadline(v) {
  const p = projectOf(v);
  if (p === null) return null;
  const slot = projectSlot(p.id, v.data?.snapshot);
  return html`<span class="wf-ptag${slot === null ? "" : ` wf-ptag--${slot}`}">${p.id}</span> ${v.page === "project-council" ? councilSectionText(v, p) : ABOUT[v.page]?.() ?? ""}`;
}

/** `p-wps-nav`: the sections beside the one that is open, and the way back; on a phone it is that link alone. */
export function projectSectionNav(v) {
  const id = v?.query?.id;
  if (typeof id !== "string") return null;
  return html`<nav class="sn" aria-label="Settings of ${id}"><a class="sn__b" href="${hrefOf("project", { id })}">${ui.icon("chev-l", { size: "sm" })}Settings</a>${PROJECT_SECTIONS.filter(([page]) => v.role !== "agent" || !NOT_AGENTS.includes(page)).map(([page, label]) => html`<a class="sn__s" href="${hrefOf(page, { id })}"${v.page === page ? html` aria-current="page"` : null}>${label}</a>`)}</nav>`;
}
/** Where a section's panels stand: beside its list, one under another. */
export const sectionLayout = (items) => Object.freeze([{ cls: "calm", items: [{ cls: "snp", items: ["p-wps-nav", { cls: "snp__r", items: ["p-wps-state", ...items] }] }] }]);

// ---- answers -------------------------------------------------------------------------------------------------------------------------

/** The most of one answer its line shows: the whole of a longer one is folded under it. */
const ANSWER_LINE = 280;
/** How many answers stand in sight before the rest is folded. */
const ANSWERS_SHOWN = 8;
/** `p-wpsc-kept-open`: each answer with the task it was given on and the button that lets pi ask it again; how many, to a viewer. */
export function projectAnswers(v) {
  const p = projectOf(v);
  const got = v.data?.projectSettled ?? null;
  if (p === null || got === null) return null;
  const frame = (body, sub = null) => card({ title: W.kept, sub, body });
  if (got.unread) return frame(note(W.keptUnread));
  if (got.count === 0) return frame(note(W.keptNone));
  if (!Array.isArray(got.answers)) return frame(note(W.keptViewer), plural(got.count, "answer"));
  // Issue #1745: a rule a person wrote beside a no to a To do. pi was asked nothing here, so its words are the whole of it.
  const ruleRow = (e) => ({
    mark: ui.icon("shield", { size: "sm" }), href: e.item === undefined ? null : hrefOf("task", { item: e.item }), title: e.question,
    small: html`${e.answer === e.question ? null : html`<b>${linesOf(e.answer.slice(e.answer.indexOf("\n") + 1))}</b><br>`}A rule for every run, written ${clockHtml(e.at, v.now)}${e.item === undefined ? null : ` on ${shortRef(e.item)}`}`,
    act: canAct(v) ? ui.actForm({ action: "settled-project-drop", hidden: [["project", p.id], ["id", e.id]], label: W.ruleBack }) : null,
    below: canAct(v) ? foldHtml(W.ruleChange, html`<form class="act" data-action="settled-rule-change" autocomplete="off"><input type="hidden" name="project" value="${p.id}"><input type="hidden" name="id" value="${e.id}">${ui.field({ label: W.ruleWords, id: `wpsc-${e.id}`, control: ui.textarea({ id: `wpsc-${e.id}`, name: "rule", rows: 3, maxlength: RULE_MAX, value: e.answer }) })}<div class="tk__acts"><button class="btn btn--sm" type="submit">${W.ruleSee}</button></div></form>`) : null,
  });
  const row = (e) => {
    if (e.source === "rule") return ruleRow(e);
    const line = e.answer.replace(/\s+/g, " ").trim(), long = line.length > ANSWER_LINE;
    return {
      mark: ui.icon("done", { size: "sm" }), href: e.item === undefined ? null : hrefOf("task", { item: e.item }), title: e.question,
      small: html`<b>${long ? `${line.slice(0, ANSWER_LINE - 1).trimEnd()}…` : line}</b>, answered ${clockHtml(e.at, v.now)}${e.item === undefined ? null : ` on ${shortRef(e.item)}`}`,
      act: canAct(v) ? ui.actForm({ action: "settled-project-drop", hidden: [["project", p.id], ["id", e.id]], label: W.keptAgain }) : null,
      below: long ? foldHtml("The whole answer", html`<p class="ny__body">${linesOf(e.answer)}</p>`) : null,
    };
  };
  const rows = [...got.answers].sort((a, b) => b.at - a.at).map(row);
  return frame(html`${says(rows.slice(0, ANSWERS_SHOWN))}${rows.length <= ANSWERS_SHOWN ? null : foldHtml("Earlier answers", says(rows.slice(ANSWERS_SHOWN)), { sub: String(rows.length - ANSWERS_SHOWN) })}${note(W.keptDoes)}`, plural(got.count, "answer"));
}

// ---- money and size ------------------------------------------------------------------------------------------------------------------

/** The least of `field` over the scoped-limits rows that name the project: each of them holds, so the lowest is what it meets first. */
export function leastLimit(p, key, valueOf = Number) {
  const set = (p.limits ?? []).filter((row) => row[key] !== null && row[key] !== undefined).map((row) => valueOf(row[key])).filter(Number.isFinite);
  return set.length === 0 ? null : Math.min(...set);
}
/** A limit as its line says it: not known where the file was not read, "no limit" where no row sets one. */
export const limitText = (p, key, said, valueOf) => { if (p.limitsUnreadable || !Array.isArray(p.limits)) return "not known"; const n = leastLimit(p, key, valueOf); return n === null ? "no limit" : said(n); };
/** The same of what a person asks about a day, `key` its field's end: where only a longer window has a limit, that one, and never "no limit". */
export function dayLimitText(p, key, said, valueOf) {
  const field = (window) => (key === "Usd" ? `${window}Usd` : window);
  if (key === "concurrent" || p.limitsUnreadable || !Array.isArray(p.limits)) return limitText(p, key === "Usd" ? "dayUsd" : key || "day", said, valueOf);
  const window = ["day", "week", "month"].find((w) => leastLimit(p, field(w), valueOf) !== null) ?? "day";
  const value = limitText(p, field(window), said, valueOf);
  return window === "day" ? value : html`${value} a ${window}`;
}
/** What one job of it gets, in words. */
export function jobGetsText(p) {
  const { memMiB, cpuCenti } = p.size ?? {};
  if (!Number.isFinite(memMiB) && !Number.isFinite(cpuCenti)) return "not known";
  return `${Number.isFinite(memMiB) ? sizeText(memMiB) : "memory not known"} and ${Number.isFinite(cpuCenti) ? plural(cpuCenti / 100, "CPU") : "CPUs not known"}`;
}

/** What each field of a scoped-limits row is called here, and how its value reads. */
const LIMIT_WORDS = Object.freeze({
  day: ["Jobs a day", String], week: ["Jobs a week", String], month: ["Jobs a month", String], concurrent: ["At once", String],
  dayUsd: ["Dollars a day", (value) => money(parseUsdMicros(value))], weekUsd: ["Dollars a week", (value) => money(parseUsdMicros(value))], monthUsd: ["Dollars a month", (value) => money(parseUsdMicros(value))],
  memory: ["Memory a job", (value) => sizeText(parseMemory(value))], cpus: ["CPUs a job", String],
  hostShare: ["Of each host's budget", (value) => `${value}%`], minJobs: ["Room on an admitting host", (value) => `at least ${plural(value, "job")}`],
});
const has = (row, key) => row[key] !== null && row[key] !== undefined;


/** Its weight, floor and share of the split in force, and what that refused: said where there is no split, and why where it was not read. */
function shareInFull(v, p) {
  const a = p.allocation;
  if (a.unset) return note("No envelope is configured, so this project has no allocation share.");
  // No split read is not no split published (issue #962), and refusals counted over a history read short are a floor.
  // An agent's copy carries no sentence, so with no split in it which of the two it was is not known.
  const unsaid = v.role === "agent" && !a.split;
  const noSplit = unsaid || a.problem ? "not known" : "No split has been published.";
  const none = !unsaid && !a.problem && !a.split && !Number.isFinite(a.weight) && !Number.isFinite(a.shareMicros);
  return html`${props([["Weight", none ? "none yet" : !Number.isFinite(a.weight) ? "not known" : `${a.weight} of ${a.totalWeight ?? "not known"}`], ["Floor", html`${money(a.floorMicros)} a ${a.window}`], ["Share", html`${none ? "none yet" : money(a.shareMicros)} of the ${money(a.totalMicros)} ${a.window} envelope`], ["Refused by the split", `${p.historyIncomplete ? "at least " : ""}${a.refused} in this ${a.window}, among retained runs`], ["Split", a.split ? html`${code(a.split.id ?? "neutral")} by ${a.split.writer ?? "unknown"}${v.role === "agent" ? null : html`, applied ${clockHtml(at(a.split.appliedAt), v.now)}, until ${a.split.validUntil ? clockHtml(at(a.split.validUntil), v.now) : "no expiry"}`}` : noSplit]])}${a.problem ? note(a.problem) : null}`;
}
/** Its share and its floor, each in a few words for the section's own facts. */
function shareFacts(v, p) {
  const a = p.allocation;
  if (a.unset) return [["Its share", "no budget split here"]];
  const share = !Number.isFinite(a.shareMicros) ? (a.problem || a.split || v.role === "agent" ? "not known" : "none yet") : html`${money(a.shareMicros)} of ${money(a.totalMicros)} a ${a.window}${Number.isFinite(a.weight) && Number.isFinite(a.totalWeight) ? `, weight ${a.weight} of ${a.totalWeight}` : null}`;
  return [["Its share", share], ["Never less than", Number.isFinite(a.floorMicros) ? html`${money(a.floorMicros)} a ${a.window}` : a.problem ? "not known" : "no floor"]];
}

/** The scoped-limits rows that name it, a row at a time, every limit each sets. */
function limitsInFull(p) {
  const factsOf = (row) => props(Object.entries(LIMIT_WORDS).flatMap(([key, [label, said]]) => (has(row, key) ? [[label, said(row[key])]] : [])));
  return html`${p.limits.map((row) => html`${p.limits.length > 1 ? h4(`Row ${row.index + 1}`) : null}${factsOf(row)}${note(html`From scoped-limits row ${row.index + 1}, ${code(row.scope)}.`)}`)}${note(link(`${hrefOf("settings-defaults")}#p-wdfc-xlim`, "Every limit"))}`;
}
/** The forms that change its limits (issue #1293, PR 7): the scoped limits' own actions, each previewed and confirmed. */
function limitForms(v, p) {
  if (!changesOffered(v) || p.limitsUnreadable) return null;
  const area = (id, label, value) => html`<div class="field"><label for="${id}">${label}</label>${ui.textarea({ id, name: "limit", type: "json", rows: 6, maxlength: 16384, value: JSON.stringify(value, null, 2) })}${errSlot("limit")}</div>`;
  const change = (row) => foldHtml(p.limits.length > 1 ? `Change row ${row.index + 1}` : "Change what is set", ui.actForm({ action: "limit-edit", hidden: [["index", row.index, "int"]], label: "Preview the change", kind: ["sm", "primary"], icon: "eye", fields: area(`wps-limit-${row.index + 1}-json`, "Fields to change, as JSON; a field left out keeps its value", Object.fromEntries(Object.keys(LIMIT_WORDS).filter((key) => has(row, key)).map((key) => [key, row[key]]))) }), { open: p.limits.length === 1 });
  const add = foldHtml("Add a limit", ui.actForm({ action: "limit-add", label: "Preview the add", kind: ["sm", ...(p.limits.length === 0 ? ["primary"] : [])], icon: "eye", fields: area("wps-limit-add-json", "The row, as JSON", { scope: `project:${p.id}`, day: 10 }) }), { open: p.limits.length === 0 });
  return opens("wps-limits-edit", W.change, html`<div class="wps-forms">${p.limits.map(change)}${add}</div>`);
}

/** `p-wpsc-money`: what holds its spending and what a job of it gets, the peaks of its runs against that size, and the ways to change each. */
export function projectMoney(v) {
  const p = projectOf(v);
  if (p === null) return null;
  const dollars = (micros) => moneyHtml(micros);
  const press = sizePress(v, p, { icon: "eye" });
  const facts = props([["A day, at most", dayLimitText(p, "Usd", dollars, parseUsdMicros)], ["Jobs at once", limitText(p, "concurrent", String), !p.limitsUnreadable && leastLimit(p, "concurrent") === null ? "a local folder still runs one job at a time" : null], ["Jobs a day", dayLimitText(p, "", String)], ...shareFacts(v, p), ["One job gets", jobGetsText(p)]]);
  return card({ title: W.money, body: html`${facts}${p.limitsUnreadable ? say(`The scoped-limits file ${p.limitsFile ?? "could not be read"}. Its limits are not known.`, "attention", "fix") : null}${p.allocation.problem ? say(p.allocation.problem, "attention", "fix") : null}${projectSizingChart(p)}${p.sizingUnreadable ? note("The measurements or scoped limits could not be read completely.") : null}${acts(press, limitForms(v, p), ui.btn({ kind: ["ghost", "sm"], icon: "chev-r", label: W.split, href: hrefOf("insights-budget-split") }))}<div class="wps-forms">${foldHtml("Why this size", sizeInFull(v, p), { sub: "peak memory a run, last 30 days" })}${foldHtml("Its share in full", shareInFull(v, p))}${(p.limits ?? []).length === 0 ? null : foldHtml("Every limit it has", limitsInFull(p), { sub: plural(p.limits.length, "row") })}</div>` });
}

// ---- kinds of work -------------------------------------------------------------------------------------------------------------------

const KIND_OPTIONS = Object.freeze([{ value: "product", label: "Product" }, { value: "upkeep", label: "Upkeep" }, { value: "self", label: "The pipeline itself" }]);
/** The automations a rule can name: by its name, else by the id of a schedule. One with neither cannot be named. */
const kindAutomations = (v) => [...new Set((v.data?.snapshot?.triggers?.triggers ?? []).map((t) => t.name ?? t.id ?? null).filter((name) => typeof name === "string" && taskAutomationProblem(name) === null))].sort();

/**
 * `p-wpsc-kinds`: which label or automation says what a task was for (issue #1572), the rules a week is counted by. A person adds one and
 * takes one out, each previewed; every reader sees them but an agent, whose copy has none.
 */
export function projectKinds(v) {
  const p = projectOf(v);
  if (p === null) return null;
  if (v.role === "agent") return notAgentsHtml();
  const rules = p.taskKinds ?? [];
  const offers = changesOffered(v);
  const ways = kindAutomations(v);
  const row = (rule) => {
    const label = rule.label !== undefined;
    const by = label ? ["label", rule.label] : ["automation", rule.automation];
    return { mark: ui.icon(label ? "tag" : "bolt", { size: "sm" }), title: `The ${by[0]} ${by[1]}`, value: KIND_WORDS[rule.kind], act: offers ? ui.actForm({ action: "project-task-kinds", hidden: [["project", p.id], by, ["kind", "none"]], label: "Take out", kind: ["sm", "ghost"] }) : null };
  };
  const add = !offers ? null : acts(opens("wps-kind-add", W.kindsAdd, ui.actForm({
    action: "project-task-kinds", hidden: [["project", p.id]], label: "Preview the rule", kind: ["sm", "primary"], icon: "eye",
    fields: html`${ui.field({ label: W.kindsLabel, id: "f-kind-label", control: ui.input({ id: "f-kind-label", name: "label", maxlength: 255, autocomplete: "off" }), hint: W.kindsLabelHint })}${ways.length === 0 ? null
      : ui.field({ label: W.kindsAutomation, id: "f-kind-automation", control: ui.select({ id: "f-kind-automation", name: "automation", options: [{ value: "", label: "none" }, ...ways.map((name) => ({ value: name, label: name }))], value: "" }) })}${
      ui.field({ label: W.kindsMeans, id: "f-kind-means", control: ui.select({ id: "f-kind-means", name: "kind", options: KIND_OPTIONS, value: "product" }) })}`,
  })));
  return card({ title: W.kinds, end: link(`${hrefOf("outcomes", { of: p.id })}#p-woc-week`, W.kindsWeek), body: html`${rules.length === 0 ? say(W.kindsNone) : says(rules.map(row))}${add}${note(W.kindsNote)}` });
}

// ---- secrets and network -------------------------------------------------------------------------------------------------------------

/** What the proxies' own record says of a count: a 0 means nothing where none of them records (egress-view.mjs `RECORDED_WORDS`). */
const RECORDED_NOTES = Object.freeze({
  some: "Not every machine records what its proxy refuses, so there may be more.",
  none: "No machine records what its proxy refuses, so nothing here says whether anything was.",
  off: "No machine has an egress policy, so nothing is refused.",
  unknown: "Whether the machines record what their proxies refuse is not known, so there may be more.",
});

/** No request on record, where that is not that none was refused. */
const NONE_REFUSED = Object.freeze({ some: "none on record", unknown: "none on record", none: "not known" });

/** The hosts one of its own lists holds, by name to an operator (`null` where none may be named), by how many to every other reader. */
function hostList(got, operator) {
  const n = got?.count;
  if (!Number.isSafeInteger(n)) return "not known";
  if (n === 0) return null;
  const names = operator && Array.isArray(got.hosts) ? got.hosts : [];
  if (names.length === 0) return plural(n, "host");
  const shown = names.slice(0, PROJECT_ROWS_SHOWN);
  return html`${shown.map((host, i) => html`${i > 0 ? ", " : null}${code(host)}`)}${n > shown.length ? ` and ${n - shown.length} more` : null}`;
}

/** What a job of it gets by name, from which bundle, and who does not: the facts, a line where they were not read, and the rest in full. */
function bundleFacts(v, p) {
  const b = p.bundle;
  if (p.bundleKnown === false) {
    const gone = p.triggersFile === "does not exist";
    return { rows: [["A job gets", gone ? "no secret bundle" : "not known"]], says: say(gone ? "The triggers file does not exist, so no secret bundle is bound to this project." : `The triggers file ${p.triggersFile ?? "does not load"}, so whether this project has a secret bundle is unknown. Run pi-dispatch doctor and correct the triggers file.`, gone ? null : "attention", gone ? null : "fix"), full: null };
  }
  if (!b) return { rows: [["A job gets", "no secret bundle"]], says: null, full: null };
  // An agent's copy names no resolver and no variable: how many its newest run got, and that the rest is not there.
  const names = b.last?.variables;
  const count = Array.isArray(names) ? names.length : b.last?.variablesCount;
  const got = !b.last ? "no run in view" : Array.isArray(names) && names.length > 0 ? names.map((name, i) => html`${i > 0 ? ", " : null}${code(name)}`) : count === 0 ? "no variables" : Number.isSafeInteger(count) ? plural(count, "variable") : "not known";
  const out = b.optedOut?.length ? b.optedOut.map((i) => triggerNameAt(v, i, `trigger ${i + 1}`)) : [];
  const notFor = [...out, ...(b.forkReviews ? [] : ["reviews of a fork"])];
  return {
    rows: [["A job gets", got, html`from ${b.id}`], ["Not for", notFor.length === 0 ? "nobody left out" : upper(listed(notFor))]],
    says: null,
    full: props([["Bundle", html`${code(b.id)}${b.profile ? html` through ${code(b.profile)}` : null}`, b.format ?? "format unknown"], ["Newest run got", got, b.last ? html`${runLink(b.last.jobId, { pulse: true })}${b.last.at ? html` at ${clockHtml(at(b.last.at), v.now)}` : null}` : null], ...(b.declared === undefined && v.role === "agent" ? [] : [["Declared", bundleDeclaredText(b)]]), ["Opted out", out.length > 0 ? out.join(", ") : "no trigger"], ["Fork reviews", b.forkReviews ? "yes" : "no"]]),
  };
}

/**
 * `p-wpsc-secret`: what a job of it gets by name, and (issue #1416) the hosts it may reach beyond everyone's list and what its jobs were
 * refused in seven days. An operator reads the hosts, whatever a job typed among them; everyone else how many.
 */
export function projectSecrets(v) {
  const p = projectOf(v);
  if (p === null) return null;
  const got = v.data?.projectNetwork ?? null;
  const operator = v.role === "operator";
  const b = bundleFacts(v, p);
  const r = got?.refused ?? null;
  const unreadHosts = hostsNotRead(v);
  const words = r?.read !== "whole" ? "not known" : r.requests === 0 && r.more ? "none that was listed" : `${r.more ? "at least " : ""}${r.requests === 0 ? NONE_REFUSED[r.recorded] ?? "nothing" : `${plural(r.requests, "request")} to ${plural(r.hosts, "host")}`}`;
  const allow = hostList(got?.allow, operator), block = hostList(got?.block, operator);
  const reach = got === null ? [["It may reach", "not known"]] : [["It may reach", allow === null ? "everyone's list" : html`${allow}${allow === "not known" ? null : ", beside everyone's list"}`], ...(block === null ? [] : [["Never", block, "a block wins over every allow"]]), ["Refused in 7 days", words]];
  const top = operator && r?.read === "whole" && Array.isArray(r.top) && r.top.length > 0 ? foldHtml("The hosts it was refused", wt("Hosts refused in the last 7 days", [["Host"], ["Requests", true]], r.top.map((row) => [cell(code(row.host), row.last === null ? null : html`last ${clockHtml(row.last, v.now)}`), String(row.count)])), { sub: r.hosts > r.top.length ? `${r.top.length} of ${r.hosts}` : String(r.hosts) }) : null;
  const notes = got === null ? null : html`${r?.read !== "whole" ? note(W.networkUnread) : Object.hasOwn(RECORDED_NOTES, r.recorded) ? note(RECORDED_NOTES[r.recorded]) : null}${unreadHosts.length === 0 ? null : note(`Not read: ${listed(unreadHosts)}. What ${unreadHosts.length === 1 ? "it refuses" : "they refuse"} may be missing here.`)}`;
  const net = operator ? ui.btn({ kind: ["ghost", "sm"], icon: "chev-r", label: canAct(v) ? W.networkChange : NETWORK_WORDS.open, href: networkHref({ list: `project-${p.id}` }, "#p-wnc-edit") }) : null;
  const form = p.bundleKnown === false ? null : bundleForm(v, p);
  return card({ title: W.secrets, end: link(hrefOf("secrets"), "Every secret"), body: html`${props([...b.rows, ...reach])}${b.says}${notes}${form === null && net === null ? null : acts(form?.press ?? null, net)}${form?.note ?? null}${b.full === null && top === null ? null : html`<div class="wps-forms">${b.full === null ? null : foldHtml("Its secret bundle in full", b.full)}${top}</div>`}${note(W.secretsNote)}` });
}

/**
 * Issue #1293 (PR 5): bind this project to a bundle resolver, change its binding, or unbind it, a person's form
 * (`project-bundle-set`, `project-bundle-unset`): the resolver picked from those this host declares, the reference typed
 * (never shown back), and whether a fork's pull request gets it. The preview shows the triggers file's `secretBundles`
 * as it changes, the reference written `(not shown)`, and says on its own line that it hands the project's jobs secrets.
 */
function bundleForm(v, p) {
  if (v.role !== "operator") return null;
  if (!canAct(v)) return { press: null, note: note("This console is read-only, so it binds no bundle.") };
  // A page that could not read the deployment says so once, at its top (`projectState`).
  if (!changesOffered(v)) return null;
  const resolvers = Array.isArray(p.bundleResolvers) ? p.bundleResolvers : [];
  const b = p.bundle;
  const set = resolvers.length
    ? ui.actForm({ action: "project-bundle-set", hidden: [["project", p.id]], label: b ? "Preview the change" : "Preview binding it", kind: ["sm", "primary"], icon: "key", fields: html`${field("profile", "Bundle resolver", { options: resolvers, value: b?.profile ?? resolvers[0] })}${field("ref", "Reference the resolver is asked for", { required: true, max: 1024, hint: b ? "Write it again to change the binding: the one it has is never shown." : "Never shown back: the address of this project's environment in your secrets manager." })}<label class="wf-check"><input type="checkbox" name="forkReviews"${b?.forkReviews ? html` checked` : null}> A pull request from a fork gets it too</label>` })
    : note(html`No bundle resolver is declared on this host. ${link(hrefOf("secrets"), "Declare one on Secrets")} first.`);
  const unset = b ? ui.actForm({ action: "project-bundle-unset", hidden: [["project", p.id]], label: "Unbind", kind: ["sm", "danger"] }) : null;
  return { press: opens("wps-bundle-edit", b ? W.secretsChange : W.secretsBind, html`${set}${unset}`), note: null };
}


// ---- repositories --------------------------------------------------------------------------------------------------------------------

/** Words of the project that the file holds with a character nobody sees in them (issue #1242): which, and that no reader is given it. */
const unseenHtml = (unseen) => {
  if (!Array.isArray(unseen) || unseen.length === 0) return null;
  const which = [...new Set(unseen.map((row) => (row.field === "name" ? "name" : row.field === "goal" ? "goal's name" : row.field === "part" ? "parts" : "roadmap's goals")))];
  const marks = [...new Set(unseen.map((row) => row.character))];
  return say(`Its ${listed(which)} ${unseen.length > 1 || ["goals", "part"].includes(unseen[0].field) ? "hold" : "holds"} a character nobody sees (${listed(marks)}). It is left out wherever they are read; the next change of a project takes it out of the file.`, "attention", "fix");
};

/** A member as a line names it: a repository on a forge by its path, any other as it is written. */
export const memberName = (m) => {
  const forge = m.local ? null : /^([a-z]+):(.+)$/.exec(m.label);
  return forge !== null && Object.hasOwn(FORGE_LABELS, forge[1]) ? forge[2] : m.label;
};

/**
 * Everything the page read that names the project, so that a person clears it in one go: the planner's refusal is of the first thing it
 * met, and its next press would meet the next one.
 */
function namesIt(p) {
  const rows = p.limits.map((row) => row.index + 1);
  return [
    ...(rows.length > 0 ? [`scoped limits ${rows.length === 1 ? "row" : "rows"} ${listed(rows.map(String))}`] : []),
    ...(p.bundle ? [`the secret bundle ${p.bundle.id}`] : []),
    ...(Number.isFinite(p.allocation?.floorMicros) ? ["an envelope floor"] : []),
  ];
}

/** Everything that refuses its delete, or the press. An operator's alone. */
function deletePart(v, p) {
  if (v.role !== "operator") return null;
  const press = `Delete ${p.id}`;
  // A page that could not read the deployment offers no change, and says so once, at its top (`projectState`).
  if (canAct(v) && !changesOffered(v)) return null;
  if (p.deleteRefusal) return html`${say(html`<b>${p.id} can't be deleted yet.</b> ${p.deleteRefusal}`, "attention", "fix")}${namesIt(p).length > 1 ? note(`All that names it now: ${listed(namesIt(p))}.`) : null}${changesOffered(v) ? acts(html`<button class="btn btn--danger btn--sm" type="button" disabled aria-disabled="true">${press}</button>`) : null}`;
  if (!changesOffered(v)) return note("This console is read-only. A writable operator console can preview a delete.");
  // The change lands on Projects: this page's address names no project once it is made.
  return html`${acts(ui.actForm({ action: "project-delete", lands: hrefOf("projects"), hidden: [["id", p.id]], label: press, kind: ["sm", "danger"] }))}${note("Records already written keep its id. The preview checks its limits, bundles and envelope floors again.")}`;
}

/** `p-wpsc-repos`: each member with its runs this week, the form that changes them and the name people read, and its delete. */
export function projectRepositories(v) {
  const p = projectOf(v);
  if (p === null) return null;
  const row = (m) => {
    const named = typeof m.label === "string";
    const on = !named || m.local ? undefined : FORGE_LABELS[/^([a-z]+):./.exec(m.label)?.[1]];
    const known = m.count !== null && m.count !== undefined;
    return {
      mark: ui.icon(m.local ? "folder" : "git", { size: "sm" }), href: m.last ? hrefOf("run", { id: m.last.jobId }) : null, title: named ? memberName(m) : "Not named here",
      small: html`${on !== undefined ? `on ${on}` : m.local ? "a folder" : "a repository"}, ${m.last ? html`last run ${clockHtml(at(m.last.at), v.now)}` : m.caveat ?? (p.historyIncomplete ? "no run in what could be read" : "no run in view")}`,
      value: known ? `${p.historyIncomplete ? "at least " : ""}${plural(m.count, "run")} this week` : "runs not known",
    };
  };
  const members = p.editRefusal ? null : ui.actForm({ action: "project-edit", hidden: [["id", p.id]], label: "Preview the edit", kind: ["sm", "primary"], icon: "eye", fields: html`<div class="field"><label for="wps-members-input">Members</label>${ui.textarea({ id: "wps-members-input", name: "members", value: p.memberInput, rows: 4, maxlength: 16384 })}${errSlot("members")}</div>${note(p.memberInput === "" ? "One a line: a repository with its forge, or an absolute folder. A folder's path is not shown here, so write every member that stays. Blank keeps the current members." : "One a line: a repository with its forge, or an absolute folder. One you leave out leaves the project. Blank keeps the current members.")}` });
  const name = ui.actForm({ action: "project-edit", hidden: [["id", p.id]], label: "Preview the name", icon: "eye", fields: html`<div class="field"><label for="wps-name-input">Name people read</label><input class="input" id="wps-name-input" type="text" name="name" value="${p.project?.name ?? ""}" maxlength="120" autocomplete="off" data-sends-empty>${errSlot("name")}</div>${note(`Empty takes the name off, and its id ${p.id} is shown. The id never changes.`)}` });
  const edit = changesOffered(v) ? acts(opens("wps-members-edit", W.reposEdit, html`${members}${name}`)) : null;
  const rows = p.members.map(row);
  return card({ title: W.repos, body: html`${says(rows.slice(0, PROJECT_ROWS_SHOWN))}${rows.length <= PROJECT_ROWS_SHOWN ? null : foldHtml(`${rows.length - PROJECT_ROWS_SHOWN} more members`, says(rows.slice(PROJECT_ROWS_SHOWN)))}${note(W.reposRecord)}${edit}${unseenHtml(p.unseen)}${p.editRefusal ? say(p.editRefusal, "attention", "fix") : null}${deletePart(v, p)}` });
}
