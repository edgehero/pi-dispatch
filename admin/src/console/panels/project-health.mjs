/**
 * A project's Health targets, a section of its Settings (issue #1316, the WorkProjectSettingsCalm card): each target with its limit and what it is
 * now, and Change targets, which opens a form a target.
 *
 * UNKNOWN IS NEVER MET. The states, the numbers and the reasons are the worker's own (`readHealth`); a target nobody could measure says
 * so with why and since when, and with the last number where there is one. Where the file or Valkey could not be read, no target is
 * said to be anything.
 *
 * THE FORMS (`health-set`, a person's alone). Each sends the fields `health-forms.mjs` names with the digest of the source and of the
 * rule it drew, so a page out of date is refused, and each is one preview and one Confirm. A target's name stays: another name is
 * another target. Its limit, its repository and its schedule are boxes; which script a probe's name stands for is declared on a
 * machine, on that machine's page, and no path of one is drawn here for anyone but an operator.
 *
 * WHO SEES WHAT. A viewer and an agent's token read ids, references, labels of the reviewed file, numbers, closed words and times.
 * The forms draw from the file's own entries (`fileForms`), which only a person's page that takes changes reads.
 */
import { HEALTH_FORGES, HEALTH_MEASURES, HEALTH_TARGETS_MAX, healthFormValues } from "../../health-forms.mjs";
import { FORGE_LABELS, listed, shortRef } from "../../words.mjs";
import { hrefOf } from "../addresses.mjs";
import { html } from "../html.mjs";
import * as ui from "../kit.mjs";
import { foldHtml } from "../needs-you.mjs";
import { changesOffered, clockHtml, plural, triggerNameAt } from "./common.mjs";
import { acts, card, cell, code, note, opens, PROJECT_ROWS_SHOWN, projectOf, say, shortTable } from "./project-parts.mjs";

const PANEL = "p-wpsc-health";

export const PROJECT_HEALTH_WORDS = Object.freeze({
  title: "Health targets",
  none: "None yet. A target is a number pi-dispatch measures itself, such as how long the default branch has been red, and one that is off can keep an issue open.",
  change: "Change targets",
  first: "Add a target",
  confirms: "Each change is previewed and confirmed. The script behind a probe is declared on a machine, on that machine's own page, never here.",
  noForm: "The triggers file could not be read here, so no form is drawn: nothing on it could be judged against the file.",
});

/** Why the panel knows nothing, by the reader's own word (health-view.mjs `HEALTH_UNREAD`). */
const UNREAD_WORDS = Object.freeze({
  "file-unreadable": "The triggers file could not be read, so its health targets are not known.",
  "file-invalid": "The triggers file does not load, so its health targets are not known. Run pi-dispatch doctor and correct it.",
  "store-unreadable": "The measurements could not be read, so whether a target is met is not known.",
});

/** Why a target is unknown, by the worker's own word (`HEALTH_UNKNOWN_REASONS`): a sentence without its capital, since it follows one. */
export const HEALTH_REASON_WORDS = Object.freeze({
  "forge-unreadable": "the forge did not answer",
  "probe-timeout": "its script took too long",
  "probe-invalid": "its script did not answer one number",
  "probe-unknown": "no machine that measured it declares its probe",
  "no-label": "the repository has no such label",
  "label-unread": "whether the repository has its label could not be read",
  "count-cut": "there are more than it reads at once, too many to say",
  "checks-pending": "its checks are still running",
  "no-checks": "its newest commit has no checks",
  "not-in-project": "its repository is not a member of the project",
  "not-measured": "it was not measured yet",
});

/** What a number of each measure counts: one, and more than one; a probe's is its own. */
const UNITS = Object.freeze({ "ci-red-hours": ["hour", "hours"], "open-items": ["", ""], "oldest-open-days": ["day", "days"], probe: ["", ""] });
const amount = (n, measure) => {
  const shown = String(Math.round(n * 10) / 10);
  const [one, more] = UNITS[measure] ?? ["", ""];
  return one === "" ? shown : `${shown} ${shown === "1" ? one : more}`;
};
const labelOf = (t) => (t.label ? `the label ${t.label}` : "its label");
const nameOf = (t) => (t.measure === "ci-red-hours" ? "CI red on the default branch" : t.measure === "open-items" ? `Open with ${labelOf(t)}` : t.measure === "oldest-open-days" ? `Oldest open with ${labelOf(t)}` : `Probe ${t.probe}`);
/** A target in words, its number now and its limit, for the Settings page's line of one nobody could measure (issue #1709). */
export const targetName = (t) => nameOf(t);
export const targetAmount = (t) => amount(t.value, t.measure);
export const targetLimit = (t) => (t.max === null ? `at least ${amount(t.min, t.measure)}` : `at most ${amount(t.max, t.measure)}`);
const repoText = (repo) => String(repo).replace(/^[a-z]+:/, "");
/** An off target first, then one nobody could measure, then those that are met. */
const ORDER = Object.freeze({ off: 0, unknown: 1, met: 2 });

function issueText(issue) {
  if (issue.number === null) return "an issue is being opened";
  const item = `${issue.repo}#${issue.number}`;
  return html`${issue.state === "closed" ? "its issue, closed: " : "filed as "}<a class="link" href="${hrefOf("task", { item })}">${shortRef(item)}</a>`;
}

function nowCell(t, now) {
  const value = Number.isFinite(t.value) ? `${t.atLeast ? "at least " : ""}${amount(t.value, t.measure)}` : null;
  const issues = t.issues.filter((issue) => t.state !== "met" || issue.state !== "closed").map((issue) => html`; ${issueText(issue)}`);
  if (t.state === "unknown") {
    const why = HEALTH_REASON_WORDS[t.unknown?.reason] ?? "why is not known";
    return cell(html`<b>Not known</b>`, html`${why}${Number.isFinite(t.unknown?.since) ? html`, since ${clockHtml(t.unknown.since, now)}` : null}${value === null ? null : `; it was ${value} when last measured`}${issues}`);
  }
  if (t.state === "off") return cell(html`<b>${value ?? "off"}</b>`, html`off${Number.isFinite(t.offSince) ? html` since ${clockHtml(t.offSince, now)}` : null}${issues}`);
  return cell(value ?? "met", html`met${Number.isFinite(t.valueAt) ? html`, measured ${clockHtml(t.valueAt, now)}` : null}${issues}`);
}

function targetsTable(sources, now, operator) {
  const rows = sources.flatMap((s) => s.targets.map((t) => ({ s, t }))).sort((a, b) => (ORDER[a.t.state] ?? 1) - (ORDER[b.t.state] ?? 1));
  const where = ({ s, t }) => [...(t.repo === null ? [] : [repoText(t.repo)]), sources.length > 1 ? `${s.source} ${t.id}` : t.id, ...(operator && t.probePath ? [t.probePath] : [])].join(" · ");
  // One that is off, or that nobody could measure, is never folded away.
  const first = Math.max(PROJECT_ROWS_SHOWN, rows.filter((row) => row.t.state !== "met").length);
  return shortTable("Health targets", [["Target"], ["Limit"], ["Now"]], rows.map((row) => [cell(nameOf(row.t), where(row)), cell(targetLimit(row.t)), nowCell(row.t, now)]), "targets", first);
}

// ---- the forms --------------------------------------------------------------------------------------------------------------

const MEASURE_WORDS = Object.freeze({ "ci-red-hours": "CI red", "open-items": "Open", "oldest-open-days": "Oldest open", probe: "Probe" });
const LIMIT_UNITS = Object.freeze({ "ci-red-hours": "hours", "open-items": "of them", "oldest-open-days": "days", probe: "as its script counts" });

const errSlot = (name) => html`<p class="field__err" data-field-error="${name}" hidden></p>`;
/** A box of a form, sent whole, an emptied one as empty, so that the planner can tell emptied from untouched. */
const box = (name, label, value, { short = false, fixed = false, placeholder = null } = {}) => html`<input class="wf-box wf-box--sm${short ? " ae-n" : ""}" type="text" name="${name}" aria-label="${label}" value="${value}" maxlength="256" autocomplete="off" spellcheck="false" data-sends-empty${placeholder === null ? null : html` placeholder="${placeholder}"`}${fixed ? html` readonly` : null}>`;
/** A choice of one. `name` is the radio group's own, `key` what it is sent as: the forge stands once under each measure it is asked for. */
const seg = (name, key, label, options, value) => html`<div class="seg" role="radiogroup" aria-label="${label}">${options.map(([v, words]) => html`<label><input type="radio" name="${name}" data-key="${key}" value="${v}"${v === value ? html` checked` : null}>${words}</label>`)}</div>`;
const row = (k, v, hint = null, wide = false) => html`<div${wide ? html` class="wps-wide"` : null}><dt>${k}</dt><dd>${v}${hint === null ? null : html`<span class="wf-hint">${hint}</span>`}</dd></div>`;
const forges = HEALTH_FORGES.map((f) => [f, FORGE_LABELS[f] ?? f]);
/** The boxes one measure asks for: shown and sent only while that measure is picked (`data-with`, the script's). */
const partOf = (value, picked, rows) => html`<div data-with="${value}" data-shown-with="${value}"${value === picked ? null : html` hidden`}><dl class="wf-props">${rows}</dl></div>`;

/**
 * One form: a target of the file (`target`), a new one of a source that stands (`source` alone), or the first of a new source.
 * `rule` is the watch rule that keeps its issue, where the file has one.
 */
function targetForm({ at, project, source = null, target = null, rule = null, suggest = null }) {
  const v = healthFormValues({ sourceId: source?.id ?? null, source: source?.source ?? null, target, rule: rule?.entry ?? null });
  const measure = HEALTH_MEASURES.includes(v.measure) ? v.measure : HEALTH_MEASURES[0];
  const repo = (m) => row("Repository", html`${seg(`${at}-forge-${m}`, "forge", "Its forge", forges, v.measure === m ? v.forge : suggest?.forge ?? "github")}${box("repo", "Repository", v.measure === m ? v.repo : suggest?.repo ?? "", { placeholder: "owner/name" })}${errSlot("forge")}${errSlot("repo")}`, null, true);
  const label = (m) => row("With the label", html`${box("label", "Label", v.measure === m ? v.label : "")}${errSlot("label")}`);
  const units = html`${HEALTH_MEASURES.map((m) => html`<span class="wf-hint" data-with="${m}" data-shown-with="${m}"${m === measure ? null : html` hidden`}>${LIMIT_UNITS[m]}</span>`)}`;
  const theTarget = html`<section class="ae-form"><h3>${ui.icon("eye", { size: "sm" })}The target</h3><dl class="wf-props">${[
    ...(source === null ? [row("Its source", html`${box("sourceId", "Source", "")}${errSlot("sourceId")}`, "a name of its own; its targets are measured together")] : []),
    row("Its name", html`${box("target", "Target", v.target, { fixed: target !== null })}${errSlot("target")}`, target !== null ? "kept as it is: another name is another target" : "such as main-green"),
    row("What it measures", html`${seg(`${at}-measure`, "measure", "What it measures", HEALTH_MEASURES.map((m) => [m, MEASURE_WORDS[m]]), measure)}${errSlot("measure")}`, null, true),
  ]}</dl>${partOf("ci-red-hours", measure, repo("ci-red-hours"))}${partOf("open-items", measure, html`${repo("open-items")}${label("open-items")}`)}${partOf("oldest-open-days", measure, html`${repo("oldest-open-days")}${label("oldest-open-days")}`)}${partOf("probe", measure, row("Probe", html`${box("probe", "Probe", v.probe)}${errSlot("probe")}`, "the name a machine declares in PI_HEALTH_PROBES, never its path"))}<dl class="wf-props">${row("Limit", html`${seg(`${at}-bound`, "bound", "Its limit is", [["max", "At most"], ["min", "At least"]], v.bound)}${box("limit", "Limit", v.limit, { short: true })}${units}${errSlot("bound")}${errSlot("limit")}`)}${row("Measured every", html`${box("every", "Minutes", v.every === "" ? "30" : v.every, { short: true })}<span>minutes</span>${errSlot("every")}`, source === null ? "15 to 1440" : `for every target of ${source.id}`)}</dl></section>`;
  // A rule that starts an investigation is that rule's own Edit tab's: no box of it is drawn, so nothing of it is sent.
  const investigates = rule !== null && rule.entry?.run?.mode !== "issue";
  const theIssue = html`<section class="ae-form"><h3>${ui.icon("flag", { size: "sm" })}The issue it keeps</h3>${investigates ? note(html`The rule ${code(rule.id)} starts an investigation when it is off. <a class="link" href="${hrefOf("trigger-edit", { index: rule.index })}">Change it on its own page</a>.`) : html`<dl class="wf-props">${row("Rule", html`${box("ruleId", "Rule", v.ruleId, { fixed: rule !== null })}${errSlot("ruleId")}`, rule === null ? "a name for a new rule; empty keeps no issue" : `for every target of ${v.sourceId} it reads`)}${row("Closes once met for", html`${box("closeAfter", "Closes once met for", v.closeAfter, { short: true, placeholder: "6h" })}${errSlot("closeAfter")}`, "empty never closes it")}${row("Opened in", html`${seg(`${at}-issue-forge`, "issueForge", "The issue's forge", forges, v.issueForge)}${box("issueRepo", "The issue's repository", v.issueRepo, { placeholder: "owner/name" })}${errSlot("issueForge")}${errSlot("issueRepo")}`, null, true)}</dl>`}</section>`;
  const hidden = ui.hiddenFields([["project", project], ...(source === null ? [] : [["sourceId", source.id], ["sourceDigest", source.digest]]), ...(rule === null || investigates ? [] : [["ruleDigest", rule.digest]])]);
  return html`<form class="act" data-action="health-set" data-field-exact data-slot-to="${PANEL}" autocomplete="off">${hidden}<div class="ae-forms">${theTarget}${theIssue}</div>${acts(ui.btn({ type: "submit", kind: ["sm", "primary"], icon: "eye", label: target === null ? "Preview the new target" : "Preview the change" }))}</form>`;
}

/** Taking a target away: its own press, whose preview is red. The last one of a source takes the source and its one rule with it. */
function removeForm({ source, target, readers }) {
  const last = source.source.health.targets.length === 1;
  const rule = last && readers.length === 1 ? readers[0] : null;
  return html`${acts(ui.actForm({ action: "health-set", hidden: [["remove", "yes"], ["project", source.source.project], ["sourceId", source.id], ["sourceDigest", source.digest], ["target", target], ...(rule === null ? [] : [["ruleId", rule.id], ["ruleDigest", rule.digest]])], label: "Remove this target", kind: ["sm", "ghost"], slotTo: PANEL }))}${last ? note(`It is the last target of ${source.id}, so the source goes with it${rule === null ? "" : `, and its rule ${rule.id}`}.`) : null}`;
}

/** Change targets: a fold a target, one to add to each source, and one for a new source. Null where this page takes no change. */
function changeForms(v, p, sources) {
  if (!changesOffered(v)) return null;
  const forms = v.data?.fileForms ?? null;
  if (forms === null || forms.unread) return note(PROJECT_HEALTH_WORDS.noForm);
  const mine = (forms.watchSources ?? []).filter((s) => s.source?.project === p.id && Array.isArray(s.source?.health?.targets));
  const rulesOn = (id) => (forms.watchRules ?? []).filter((r) => r.entry?.on?.source === id);
  // The rule that keeps a target's issue is the reader's to say, which knows what a rule matches; without it, the source's first.
  const ruleOf = (s, id) => {
    const named = sources?.find((x) => x.source === s.id)?.targets.find((t) => t.id === id)?.rules?.[0];
    const on = rulesOn(s.id);
    return on.find((r) => r.id === named) ?? on[0] ?? null;
  };
  // A new target starts at the project's first member on a forge that is measured.
  const member = p.members.map((m) => /^([a-z]+):(.+)$/.exec(m.label ?? "")).find((m) => m !== null && HEALTH_FORGES.includes(m[1]));
  const suggest = member ? { forge: member[1], repo: member[2] } : null;
  let n = 0;
  const folds = mine.flatMap((s) => {
    const targets = s.source.health.targets;
    const readers = rulesOn(s.id);
    return [
      ...targets.map((t) => foldHtml(nameOf(t), html`${targetForm({ at: `wps-h${(n += 1)}`, project: p.id, source: s, target: t.id, rule: ruleOf(s, t.id) })}${removeForm({ source: s, target: t.id, readers })}`, { sub: mine.length > 1 ? `${s.id} ${t.id}` : t.id })),
      targets.length < HEALTH_TARGETS_MAX
        ? foldHtml(`Add a target to ${s.id}`, targetForm({ at: `wps-h${(n += 1)}`, project: p.id, source: s, rule: readers.find((r) => r.entry?.run?.mode === "issue") ?? null, suggest }), { sub: `${targets.length} of ${HEALTH_TARGETS_MAX}` })
        : note(`${s.id} holds ${HEALTH_TARGETS_MAX} targets, the most one source has.`),
    ];
  });
  const first = foldHtml(mine.length === 0 ? "The first target" : "Add a target in a new source", targetForm({ at: `wps-h${(n += 1)}`, project: p.id, suggest }), { open: mine.length === 0, sub: "measured on its own schedule" });
  return acts(opens("wps-health-edit", mine.length === 0 ? PROJECT_HEALTH_WORDS.first : PROJECT_HEALTH_WORDS.change, html`<div class="wps-forms">${folds}${first}</div>${note(PROJECT_HEALTH_WORDS.confirms)}`));
}

/** What pi would start for a target that is off, in shadow or not: the triggers that repair the project, by name of the reader. */
function repairLine(v, health, id) {
  const repair = health.projects?.[id]?.repair ?? null;
  if (repair === null || !Array.isArray(repair.triggers) || repair.triggers.length === 0) return null;
  const count = Number.isSafeInteger(repair.count) ? repair.count : 0;
  return note(html`An issue of these targets can start ${listedLinks(v, repair.triggers)}. ${count === 0 ? "Its shadow record is empty so far." : `Its shadow record: ${repair.matched} of the last ${count} starts matched.`}`);
}
const listedLinks = (v, indexes) => html`${indexes.map((index, i) => html`${i === 0 ? null : i === indexes.length - 1 ? " and " : ", "}<a class="link" href="${hrefOf("trigger", { index })}">${triggerNameAt(v, index, `trigger ${index + 1}`)}</a>`)}`;

/** `p-wpsc-health`. */
export function projectHealth(v) {
  const p = projectOf(v);
  const got = v.data?.projectHealth ?? null;
  if (p === null || got === null) return null;
  const { title } = PROJECT_HEALTH_WORDS;
  if (got.unread) return card({ title, body: html`${say(UNREAD_WORDS[got.unread] ?? UNREAD_WORDS["store-unreadable"], "attention", "fix")}${got.unread === "store-unreadable" ? changeForms(v, p, null) : null}` });
  const sources = got.sources;
  if (sources.length === 0) return card({ title, body: html`${note(PROJECT_HEALTH_WORDS.none)}${changeForms(v, p, sources)}` });
  const total = (state) => sources.reduce((n, s) => n + (s.counts?.[state] ?? 0), 0);
  const sub = [["met", "met"], ["off", "off"], ["unknown", "not known"]].filter(([state]) => total(state) > 0).map(([state, words]) => `${total(state)} ${words}`).join(", ");
  const schedule = sources.map((s) => `${s.source} is measured every ${plural(s.intervalMinutes, "minute")}`);
  return card({ title, sub, body: html`${targetsTable(sources, v.now, v.role === "operator")}${note(`${listed(schedule)}, without a model. A target that is off keeps one issue open where a rule reads it, closed once it is met.`)}${repairLine(v, got, p.id)}${changeForms(v, p, sources)}` });
}
