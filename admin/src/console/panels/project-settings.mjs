/**
 * A project's Settings, the WorkProjectSettings card (issue #1363), but for its council (council-settings.mjs), its health targets
 * (project-health.mjs) and its job size (project-size.mjs):
 *
 *   p-wps-state     why the project could not be read, nothing else drawn;   p-wps-kinds      what its tasks were for (#1572);
 *   p-wps-loads     what its runs load, by host;                            p-wps-runs       the last 24 hours and what ran here;
 *   p-wps-defaults  what it opts out of, tiles for what is not built;       p-wps-settled    the answers kept for all its tasks;
 *   p-wps-network   its egress lists and what was refused;                  p-wps-members    its members and its name;
 *   p-wps-alloc     its share of the budget;                                p-wps-limits     its scoped-limits rows;
 *   p-wps-bundle    its secret bundle, by name;                             p-wps-delete     what refuses it, or the press.
 *
 * EACH PANEL SAYS ITS OWN UNREAD. One read that failed costs the panel that needed it, with the reason where one is known; nothing it
 * could not read is drawn as 0, none, the same on every host or met. A host whose row did not answer is named as not read.
 *
 * WHO SEES WHAT. An operator reads all of it, and on a console that takes changes presses what each panel offers, each a preview and a
 * Confirm by an action that existed before. A viewer reads the facts and the counts: no form, no Delete, no host a project allows or
 * blocks, no skill a run used, no answer. An agent's copy of a project holds less still (agent-read.mjs), and a panel it has nothing
 * for draws nothing.
 */
import { automationName } from "@edgehero/pi-dispatch/automation-name";
import { isForgeKind } from "@edgehero/pi-dispatch/forges";
import { parseMemory } from "@edgehero/pi-dispatch/job-size";
import { parseUsdMicros } from "@edgehero/pi-dispatch/money";
import { taskAutomationProblem } from "@edgehero/pi-dispatch/task-kinds";
import { LOADED_WORDS } from "../../loaded-words.mjs";
import { newerSkippedSentence } from "../../newer-release.mjs";
import { bundleDeclaredText } from "../../read-model.mjs";
import { FORGE_LABELS, listed, OUTCOME_KEY_WORDS } from "../../words.mjs";
import { hrefOf } from "../addresses.mjs";
import { html } from "../html.mjs";
import * as ui from "../kit.mjs";
import { foldHtml } from "../needs-you.mjs";
import { settledList } from "../settled-part.mjs";
import { tile } from "./automation-page.mjs";
import { canAct, changesOffered, clockHtml, moneyHtml, noChangeText, plural, runLink, triggerNameAt, usdText } from "./common.mjs";
import { field } from "./config-ui.mjs";
import { wordsHtml } from "./loaded-parts.mjs";
import { acts, card, cell, code, h4, note, opens, PROJECT_ROWS_SHOWN, projectOf, props, say, shortTable, sizeText, wt, wtRows } from "./project-parts.mjs";
import { projectSlot } from "./overview.mjs";
import { KIND_WORDS } from "./week.mjs";
import { inLineFloor, worstRunOf } from "./project.mjs";
import { hostsNotRead } from "./project-size.mjs";
import { NETWORK_WORDS, networkHref } from "./network-parts.mjs";

/** The words of the card's own panels, in one place: the ledger cites them, and a test holds the page to them. */
export const PROJECT_SETTINGS_WORDS = Object.freeze({
  kindsTitle: "What tasks were for",
  kindsNote: "The first rule that fits wins, in this order. A task no rule fits is not sorted, and is never counted as product. No model reads a task to sort it.",
  kindsNone: "No rule yet, so no finished task is sorted. Say which label or automation means product work, upkeep or the pipeline itself.",
  kindsAdd: "Add a rule",
  kindsLabel: "A label",
  kindsLabelHint: "As the forge has it. Labels are read on GitHub and Forgejo.",
  kindsAutomation: "Or an automation",
  kindsMeans: "Means",
  kindsWeek: "What a week came to",
  runsTitle: "Runs and triggers here",
  runsNote: "A forge's events come from any member that sends them. A schedule runs here when its folder is a member.",
  networkTitle: "Network",
  networkNote: "Beyond everyone's list, for every job of the project. A block here wins over every allow.",
  networkChange: "Change on Fleet > Network",
  networkUnread: "What was refused could not be read.",
  membersTitle: "Members",
  allocTitle: "Share of the budget",
  limitsTitle: "Limits",
  bundleTitle: "Secrets",
  elsewhere: "Its goal, and how its roadmap is kept, are on its Roadmap.",
});

const money = (v) => (usdText(v) === "-" ? "unknown" : moneyHtml(v));
const unknown = (v) => (v === null || v === undefined ? "unknown" : v);
const at = (value) => (typeof value === "number" ? value : Date.parse(value ?? ""));
const kindText = (t) => `${String(t.type ?? "unknown").replaceAll("_", " ")}${isForgeKind(t.forge) ? ` on ${t.forge}` : ""}`;
const link = (href, words) => html`<a class="link" href="${href}">${words}</a>`;
const errSlot = (name) => html`<p class="field__err" data-field-error="${name}" hidden></p>`;

/** A member as a line names it: a repository on a forge by its path, any other as it is written. */
const memberName = (m) => {
  const at = m.local ? null : /^([a-z]+):(.+)$/.exec(m.label);
  return at !== null && Object.hasOwn(FORGE_LABELS, at[1]) ? at[2] : m.label;
};

/** Under the heading, the card's line: the project's tag, its first members, and that these are its settings. Null where it was not read. */
export function projectSettingsHeadline(v) {
  const p = projectOf(v);
  if (p === null) return null;
  const slot = projectSlot(p.id, v.data?.snapshot);
  const named = p.members.filter((m) => typeof m.label === "string").map(memberName);
  const shown = named.length > 3 ? `${named.slice(0, 3).join(", ")} and ${named.length - 3} more` : named.join(", ");
  // An agent's copy names no member: how many there are is what it may say.
  const members = named.length === p.members.length ? shown : plural(p.members.length, "member");
  return html`<span class="wf-ptag${slot === null ? "" : ` wf-ptag--${slot}`}">${p.id}</span> ${members === "" ? "" : `${members} · `}its settings`;
}

/** `p-wps-state`: the one thing the page says where the project could not be read; every other panel then draws nothing. */
export function projectState(v) {
  const view = v?.data?.projectView ?? null;
  if (view !== null && view.state !== "unreadable") return null;
  return card({ title: "Project unavailable", body: say(view?.problem ?? "The project could not be read. Reload to try again.", "attention", "fix") });
}

const KIND_OPTIONS = Object.freeze([{ value: "product", label: "Product" }, { value: "upkeep", label: "Upkeep" }, { value: "self", label: "The pipeline itself" }]);
/** The automations a rule can name: by its name, else by the id of a schedule. One with neither cannot be named. */
const kindAutomations = (v) => [...new Set((v.data?.snapshot?.triggers?.triggers ?? []).map((t) => t.name ?? t.id ?? null).filter((name) => typeof name === "string" && taskAutomationProblem(name) === null))].sort();

/**
 * `p-wps-kinds`: which label or automation says what a task was for (issue #1572), the rules a week is counted by. A person adds one and takes one
 * out, each previewed; every reader sees them but an agent, whose copy has none.
 */
export function projectKinds(v) {
  const p = projectOf(v);
  if (p === null || v.role === "agent") return null;
  const w = PROJECT_SETTINGS_WORDS;
  const rules = p.taskKinds ?? [];
  const offers = changesOffered(v);
  const ways = kindAutomations(v);
  const row = (rule) => {
    const by = rule.label !== undefined ? ["label", rule.label] : ["automation", rule.automation];
    const out = offers ? ui.actForm({ action: "project-task-kinds", hidden: [["project", p.id], by, ["kind", "none"]], label: "Take out", kind: ["sm", "ghost"] }) : null;
    return html`<li class="setr"><span><b>${by[1]}</b><small>${by[0] === "label" ? "a label" : "an automation"}</small></span><span>${KIND_WORDS[rule.kind]}</span>${out}</li>`;
  };
  const add = !offers ? null : html`${h4(w.kindsAdd)}${ui.actForm({
    action: "project-task-kinds", hidden: [["project", p.id]], label: w.kindsAdd, kind: ["sm"], icon: "plus",
    fields: html`${ui.field({ label: w.kindsLabel, id: "f-kind-label", control: ui.input({ id: "f-kind-label", name: "label", maxlength: 255, autocomplete: "off" }), hint: w.kindsLabelHint })}${ways.length === 0 ? null
      : ui.field({ label: w.kindsAutomation, id: "f-kind-automation", control: ui.select({ id: "f-kind-automation", name: "automation", options: [{ value: "", label: "none" }, ...ways.map((name) => ({ value: name, label: name }))], value: "" }) })}${
      ui.field({ label: w.kindsMeans, id: "f-kind-means", control: ui.select({ id: "f-kind-means", name: "kind", options: KIND_OPTIONS, value: "product" }) })}`,
  })}`;
  return card({ title: w.kindsTitle, end: link(`${hrefOf("outcomes", { of: p.id })}#p-wo-week`, w.kindsWeek), body: html`${rules.length === 0 ? say(w.kindsNone) : html`<ul class="setl">${rules.map(row)}</ul>`}${note(w.kindsNote)}${add}` });
}

/**
 * What its runs load (issue #800): the last 7 days' records by host, with a warning when runs of one project load different things on
 * different hosts. A viewer reads the same words, and the top line has no way to the host. An agent's page draws no card: its copy
 * has no `loads`, by rule, and "could not be read" would be false.
 */
export function projectLoads(v) {
  const p = projectOf(v);
  if (p === null || v.role === "agent") return null;
  const l = p.loads;
  if (l === null || l === undefined) return card({ title: LOADED_WORDS.projectTitle, body: note("What its runs load could not be read.") });
  const opensHost = v.role === "operator" ? l.links.map((fix) => html` ${link(fix.href, fix.label)}`) : null;
  const top = l.state === "none" ? say(l.top) : say(html`<b>${l.top}</b>${opensHost}`, l.tone, l.tone === "ok" ? "ready" : l.tone === "attention" ? "fix" : null);
  const used = v.role === "operator" ? projectSkillsUsedRow(l.skillsUsed, Array.isArray(l.jobIds) ? l.jobIds.length : 0) : null;
  const rows = [...l.rows, ...(used ? [used] : [])].map((row) => [row.label, cell(wordsHtml(row.value), row.more === null || row.more === undefined || row.more.length === 0 ? null : wordsHtml(row.more))]);
  const hosts = l.hosts.length === 0 ? null : html`${h4("By host")}${wt("What its runs load, by host", [["Host"], ["Runs", true], ["Recorded", true], ["Extensions"], ["Flows"]], l.hosts.map((host) => [cell(html`<b>${host.name}</b>`, host.backend), String(host.runs), String(host.recorded), cell(wordsHtml(host.extensions)), cell(host.flows.length > 0 ? html`${host.flows.map((flow, i) => html`${i > 0 ? ", " : null}${code(flow)}`)}` : "-")]))}`;
  return card({ title: LOADED_WORDS.projectTitle, sub: l.sub, body: html`${top}${l.small.map((text) => note(text))}${rows.length > 0 ? wtRows(LOADED_WORDS.projectTitle, rows) : null}${hosts}${l.foot === null ? null : note(l.foot)}` });
}

/**
 * Issue #1201: the skills a project's runs of the last 7 days used, from their tool logs, an operator's alone: the most
 * used first, each with how many of the runs that say used it; "none" where those runs used none; "not known" where no
 * run's job image says, and "could not be read" where the logs could not be. Of at most the newest 200 runs.
 */
export function projectSkillsUsedRow(u, runs) {
  const row = (value, more = null) => ({ icon: "skill", label: "Used", value, more });
  if (u === undefined || u === null || runs === 0) return null;
  if (u.unreachable) return row("not known", "which skills its runs used could not be read");
  const among = u.read < runs ? `, among the newest ${u.read}` : "";
  if (u.reported === 0) return row("not known", `no run says which skills it used${among}: a job image from before this says nothing, and neither does a run with its live transcript off`);
  if (u.skills.length === 0) return row("none", `the ${plural(u.reported, "run")} that say read no skill's file${among}`);
  const parts = [];
  u.skills.slice(0, 8).forEach((k, i) => {
    if (i > 0) parts.push(", ");
    parts.push({ code: k.name }, ` in ${plural(k.runs, "run")}`);
  });
  const more = u.skills.length > 8 ? `and ${u.skills.length - 8} more; ` : "";
  return row(parts, `${more}of the ${plural(u.reported, "run")} that say which skills they used${among}`);
}

/** `p-wps-runs`: the last 24 hours in counts, the worst of them by name, and the triggers that ran here. */
export function projectRunsHere(v) {
  const p = projectOf(v);
  if (p === null) return null;
  const r = p.runs24h;
  const atLeast = p.historyIncomplete ? "at least " : "";
  const counts = Object.entries(r.counts).filter(([, count]) => count > 0).map(([key, count]) => `${count} ${OUTCOME_KEY_WORDS[key]?.word ?? key}`);
  const stat = (label, value, small) => html`<div class="wf-stat"><span>${label}</span><b>${value}</b>${small === null ? null : html`<small>${small}</small>`}</div>`;
  const { worst, word, short } = worstRunOf(r);
  const tone = ui.STATUS[word?.status ?? "attention"].tone;
  const worstLine = worst && worst.outcome !== "completed" ? say(html`<b>Worst:</b> ${runLink(worst.jobId, { pulse: true })} ${word?.word ?? "ended"}${worst.host ? html` on ${worst.host}` : null}: ${short}${short.endsWith("…") ? "" : "."}`, tone, "fix") : null;
  const floor = inLineFloor(r);
  // One word per case (issue #988, `triggersFile`): the file "does not exist", "does not load" or "could not be read". A file that is not
  // there names no trigger, which is said as that and never as "no run was attributed".
  const none = p.triggersKnown ? (p.historyIncomplete ? "No run that could be read was attributed to a trigger in the last 24 hours; the run history could not be read completely." : "No retained run here was attributed to a trigger in the last 24 hours.") : p.triggersFile === "does not exist" ? "The triggers file does not exist, so no run here is attributed to a trigger." : `The triggers file ${p.triggersFile ?? "could not be read"}, so which triggers ran here is unknown.`;
  const triggers = p.triggers.length === 0 ? note(none) : shortTable("Triggers that ran here", [["Trigger that ran here"], ["Runs", true]], p.triggers.map((t) => [cell(link(hrefOf("trigger", { index: t.index }), automationName(t, t.index, () => `Trigger ${t.index + 1}`)), `${kindText(t)}${t.id ? ` ${t.id}` : ""}${t.flow ? `, ${t.flow}` : ""}`), `${atLeast}${t.count}`]), "triggers");
  return card({
    title: PROJECT_SETTINGS_WORDS.runsTitle, sub: "last 24 hours", end: link(`/runs?project=${encodeURIComponent(p.id)}`, "All its runs"),
    body: html`<div class="wf-stats">${stat("Runs", `${atLeast}${r.total}`, counts.length > 0 ? counts.join(", ") : p.historyIncomplete ? "no run in what could be read" : "no retained runs")}${stat("In line", `${r.inLineIncomplete && r.inLine !== null && r.inLine !== undefined ? "at least " : ""}${unknown(r.inLine)}`, null)}</div>${floor === null ? null : note(floor.text)}${worstLine}${p.historyIncomplete ? note("Run counts are a bounded view; the retained history or a fleet mirror could not be read completely.") : null}${newerSkippedSentence(p.newerSkipped) ? note(`${newerSkippedSentence(p.newerSkipped)}: counts and spend leave them out.`) : null}${triggers}${note(PROJECT_SETTINGS_WORDS.runsNote)}`,
  });
}

/** The card's words for the defaults that are built, and a tile each for those that wait for their own issue. */
export const PROJECT_DEFAULTS_WORDS = Object.freeze({
  title: "Defaults this project opts out of",
  followUps: "Follow-ups",
  followUpsWhat: "pi fixes its own failed checks and conflicts, a few rounds a task",
  shadow: "Merging back to shadow",
  shadowWhat: "the Assistant or an agent may switch it back; only a person turns merging on",
  relay: "The model relay",
  relayWhat: "a job holds a token of its own, never the model key, where its machine has the relay",
  views: "Custom views",
  viewsWhat: "a page an agent or a run drew may show as a view here, sealed, with this project's numbers",
  foot: "On for every project unless it opts out here. Turning follow-ups off applies at once; every other change needs Confirm. Kept in projects.json, so losing Valkey never turns one back on.",
  later: Object.freeze([
    Object.freeze({ issue: 1314, title: "Draft a fix", text: "A run drafts a sentence for an automation's instructions, and a person adds it." }),
  ]),
});

/**
 * What a project opts out of (issue #1309 part 3, `p-wps-defaults`): its follow-ups, on unless it says otherwise, which wins over
 * whatever an automation says. A person's switch; a viewer reads its state. An agent's copy of a project carries no such field, so its
 * page draws no card.
 */
export function projectDefaults(v) {
  const p = projectOf(v);
  if (p === null || v.role === "agent") return null;
  const w = PROJECT_DEFAULTS_WORDS;
  const on = p.followUps !== false;
  const sw = changesOffered(v) ? ui.switchHtml({ action: "project-follow-ups", hidden: [["project", p.id], ["on", !on, "json"]], on, label: w.followUps }) : ui.switchHtml({ on, label: w.followUps });
  // Issue #1315: whether an agent may put its merge grants back in shadow by itself.
  const back = !(p.optOut ?? []).includes("merge-shadow");
  const shadow = changesOffered(v) ? ui.switchHtml({ action: "project-merge-shadow", hidden: [["project", p.id], ["on", !back, "json"]], on: back, label: w.shadow }) : ui.switchHtml({ on: back, label: w.shadow });
  // Issue #1311: whether its jobs go through the model relay of their machine.
  const relayed = !(p.optOut ?? []).includes("model-relay");
  const relay = changesOffered(v) ? ui.switchHtml({ action: "project-model-relay", hidden: [["project", p.id], ["on", !relayed, "json"]], on: relayed, label: w.relay }) : ui.switchHtml({ on: relayed, label: w.relay });
  // Issue #1329: whether a page somebody drew may show as a view of this project, with its numbers.
  const own = !(p.optOut ?? []).includes("custom-views");
  const views = changesOffered(v) ? ui.switchHtml({ action: "project-custom-views", hidden: [["project", p.id], ["on", !own, "json"]], on: own, label: w.views }) : ui.switchHtml({ on: own, label: w.views });
  return card({ title: w.title, body: html`<ul class="setl"><li class="setr"><span><b>${w.relay}</b><small>${w.relayWhat}</small></span>${relay}</li><li class="setr"><span><b>${w.followUps}</b><small>${w.followUpsWhat}</small></span>${sw}</li><li class="setr"><span><b>${w.shadow}</b><small>${w.shadowWhat}</small></span>${shadow}</li><li class="setr"><span><b>${w.views}</b><small>${w.viewsWhat}</small></span>${views}</li></ul>${note(w.foot)}<div class="stts wps-later">${w.later.map((part) => tile(part.title, `${part.text} Comes with #${part.issue}.`))}</div>${note(link(`${hrefOf("project-roadmap", { id: p.id })}#p-wrm-keep`, PROJECT_SETTINGS_WORDS.elsewhere))}` });
}

/** The words of the answers a person kept for the whole project (issue #1568), `p-wps-settled`. */
export const PROJECT_SETTLED_WORDS = Object.freeze({
  title: "Settled for the whole project",
  does: "Later runs and reviews of every task here work by these answers. pi can't ask one of them again, unless it says what changed since.",
  none: "None yet. Answer a question on its task and tick the box for the whole project, and the answer stands here.",
  viewer: "Its runs and reviews work by them. An operator reads what was asked and answered.",
  unread: "What is settled for the project could not be read. Its runs read it for themselves.",
});

/** `p-wps-settled`: each answer, where it was given, and the button that lets pi ask it again; how many, to a viewer. */
export function projectSettled(v) {
  const p = projectOf(v);
  const got = v.data?.projectSettled ?? null;
  if (p === null || got === null) return null;
  const w = PROJECT_SETTLED_WORDS;
  if (got.unread) return card({ title: w.title, body: note(w.unread) });
  if (got.count === 0) return card({ title: w.title, body: note(w.none) });
  const sub = plural(got.count, "answer");
  if (!Array.isArray(got.answers)) return card({ title: w.title, sub, body: note(w.viewer) });
  return card({ title: w.title, sub, body: html`${say(w.does)}${settledList(got.answers, v, { action: "settled-project-drop", of: ["project", p.id] })}` });
}

/** What the proxies' own record says of a count: a 0 means nothing where none of them records (egress-view.mjs `RECORDED_WORDS`). */
const RECORDED_NOTES = Object.freeze({
  some: "Not every machine records what its proxy refuses, so there may be more.",
  none: "No machine records what its proxy refuses, so nothing here says whether anything was.",
  off: "No machine has an egress policy, so nothing is refused.",
  unknown: "Whether the machines record what their proxies refuse is not known, so there may be more.",
});

/** No request on record, where that is not that none was refused. */
const NONE_REFUSED = Object.freeze({ some: "none on record", unknown: "none on record", none: "not known" });

/**
 * `p-wps-network` (issue #1416): the hosts a project allows and blocks beyond everyone's list, and what its jobs were refused in the
 * last seven days. An operator reads the hosts, whatever a job typed among them; everyone else how many.
 */
export function projectNetwork(v) {
  const p = projectOf(v);
  const got = v.data?.projectNetwork ?? null;
  if (p === null || got === null) return null;
  const w = PROJECT_SETTINGS_WORDS;
  const operator = v.role === "operator";
  const list = (key) => {
    const n = got[key]?.count;
    if (!Number.isSafeInteger(n)) return ["not known", null];
    const names = operator && Array.isArray(got[key].hosts) ? got[key].hosts : [];
    if (n === 0) return ["nothing", null];
    if (names.length === 0) return [plural(n, "host"), null];
    const shown = names.slice(0, PROJECT_ROWS_SHOWN);
    return [html`${shown.map((host, i) => html`${i > 0 ? ", " : null}${code(host)}`)}${n > shown.length ? ` and ${n - shown.length} more` : null}`, null];
  };
  const r = got.refused;
  const unreadHosts = hostsNotRead(v);
  const words = r?.read !== "whole" ? "not known" : r.requests === 0 && r.more ? "none that was listed" : `${r.more ? "at least " : ""}${r.requests === 0 ? NONE_REFUSED[r.recorded] ?? "nothing" : `${plural(r.requests, "request")} to ${plural(r.hosts, "host")}`}`;
  const top = operator && r?.read === "whole" && Array.isArray(r.top) && r.top.length > 0 ? foldHtml("The hosts it was refused", wt("Hosts refused in the last 7 days", [["Host"], ["Requests", true]], r.top.map((row) => [cell(code(row.host), row.last === null ? null : html`last ${clockHtml(row.last, v.now)}`), String(row.count)])), { sub: r.hosts > r.top.length ? `${r.top.length} of ${r.hosts}` : String(r.hosts) }) : null;
  return card({ title: w.networkTitle, body: html`${props([["Allows", ...list("allow")], ["Blocks", ...list("block")], ["Refused in 7 days", words]])}${r?.read !== "whole" ? note(w.networkUnread) : Object.hasOwn(RECORDED_NOTES, r.recorded) ? note(RECORDED_NOTES[r.recorded]) : null}${unreadHosts.length === 0 ? null : note(`Not read: ${listed(unreadHosts)}. What ${unreadHosts.length === 1 ? "it refuses" : "they refuse"} may be missing here.`)}${top}${operator ? acts(ui.btn({ kind: ["ghost", "sm"], icon: "chev-r", label: canAct(v) ? w.networkChange : NETWORK_WORDS.open, href: networkHref({ list: `project-${p.id}` }, "#p-wnet-edit") })) : null}${note(w.networkNote)}` });
}

/** Words of the project that the file holds with a character nobody sees in them (issue #1242): which, and that no reader is given it. */
const unseenHtml = (unseen) => {
  if (!Array.isArray(unseen) || unseen.length === 0) return null;
  const which = unseen.map((row) => (row.field === "name" ? "name" : row.field === "goal" ? "goal's name" : "roadmap's goals"));
  const marks = [...new Set(unseen.map((row) => row.character))];
  return say(`Its ${listed(which)} ${unseen.length > 1 || unseen[0].field === "goals" ? "hold" : "holds"} a character nobody sees (${listed(marks)}). It is left out wherever they are read; the next change of a project takes it out of the file.`, "attention", "fix");
};

/** A member by its name, with where it is under it: a repository of a forge, or a folder. */
const memberCell = (m) => {
  if (typeof m.label !== "string") return cell("Not named here", m.local ? "a folder" : "a repository");
  const on = m.local ? undefined : FORGE_LABELS[/^([a-z]+):./.exec(m.label)?.[1]];
  return cell(memberName(m), on !== undefined ? `a repository on ${on}` : m.local ? "a folder" : "a repository");
};

/** `p-wps-members`: each member with its runs this week and its last; Edit opens the list and the name people read, a form each. */
export function projectMembers(v) {
  const p = projectOf(v);
  if (p === null) return null;
  const least = (m) => (p.historyIncomplete && m.count !== null && m.count !== undefined ? "at least " : "");
  const lastOf = (m) => (m.last ? cell(runLink(m.last.jobId, { pulse: true }), clockHtml(at(m.last.at), v.now)) : cell(m.caveat ?? (p.historyIncomplete ? "no run in what could be read" : "no run in view")));
  const rows = p.members.map((m) => [memberCell(m), `${least(m)}${unknown(m.count)}`, lastOf(m)]);
  const members = p.editRefusal ? null : ui.actForm({ action: "project-edit", hidden: [["id", p.id]], label: "Preview the edit", kind: ["sm", "primary"], icon: "eye", fields: html`<div class="field"><label for="wps-members-input">Members</label>${ui.textarea({ id: "wps-members-input", name: "members", value: p.memberInput, rows: 4, maxlength: 16384 })}${errSlot("members")}</div>${note(p.memberInput === "" ? "One a line: a repository with its forge, or an absolute folder. A folder's path is not shown here, so write every member that stays. Blank keeps the current members." : "One a line: a repository with its forge, or an absolute folder. One you leave out leaves the project. Blank keeps the current members.")}` });
  const name = ui.actForm({ action: "project-edit", hidden: [["id", p.id]], label: "Preview the name", icon: "eye", fields: html`<div class="field"><label for="wps-name-input">Name people read</label><input class="input" id="wps-name-input" type="text" name="name" value="${p.project?.name ?? ""}" maxlength="120" autocomplete="off" data-sends-empty>${errSlot("name")}</div>${note(`Empty takes the name off, and its id ${p.id} is shown. The id never changes.`)}` });
  const edit = changesOffered(v) ? opens("wps-members-edit", "Edit", html`${members}${name}`) : null;
  return card({ title: PROJECT_SETTINGS_WORDS.membersTitle, sub: String(p.members.length), end: edit, body: html`${shortTable("Members", [["Member"], ["This week", true], ["Last run"]], rows, "members")}${note(`Runs of these members record project ${p.id} when a worker picks them up; a record keeps the project it was written with.`)}${unseenHtml(p.unseen)}${p.editRefusal ? say(p.editRefusal, "attention", "fix") : null}${edit === null && canAct(v) ? note(noChangeText(v, "projects file")) : null}` });
}

/** `p-wps-alloc`: its weight, floor and share, the split in force, and what that refused. */
export function projectAllocation(v) {
  const p = projectOf(v);
  if (p === null) return null;
  const a = p.allocation;
  // No split read is not no split published (issue #962), and refusals counted over a history read short are a floor.
  // The view's own sentence for it (issue #988): the envelope file in the word of its case, or a Valkey that did not answer.
  // An agent's copy carries no sentence, so with no split in it which of the two it was is not known.
  const unsaid = v.role === "agent" && !a.split;
  const noSplit = unsaid ? "not known" : a.problem ? `not known: ${a.problem.charAt(0).toLowerCase()}${a.problem.slice(1).replace(/\.( Run pi-dispatch doctor for the reason\.)?$/, "")}` : "No split has been published.";
  const floor = p.historyIncomplete ? "at least " : "";
  // Read, and no split published: nobody has a weight or a share yet, which is not a number nobody could read.
  const none = !unsaid && !a.problem && !a.split && !Number.isFinite(a.weight) && !Number.isFinite(a.shareMicros);
  const facts = a.unset
    ? note("No envelope is configured, so this project has no allocation share.")
    : props([["Weight", none ? "none yet" : `${unknown(a.weight)} of ${unknown(a.totalWeight)}`], ["Floor", html`${money(a.floorMicros)} a ${a.window}`], ["Share", html`${none ? "none yet" : money(a.shareMicros)} of the ${money(a.totalMicros)} ${a.window} envelope`], ["Refused by the split", `${floor}${a.refused} in this ${a.window}, among retained runs`], ["Split", a.split ? html`${code(a.split.id ?? "neutral")} by ${a.split.writer ?? "unknown"}${v.role === "agent" ? null : html`, applied ${clockHtml(at(a.split.appliedAt), v.now)}, until ${a.split.validUntil ? clockHtml(at(a.split.validUntil), v.now) : "no expiry"}`}` : noSplit]]);
  return card({ title: PROJECT_SETTINGS_WORDS.allocTitle, end: link(hrefOf("insights-budget-split"), "Budget split"), body: html`${facts}${a.problem ? note(a.problem) : null}` });
}

/** What each field of a scoped-limits row is called here, and how its value reads. */
const LIMIT_WORDS = Object.freeze({
  day: ["Jobs a day", String], week: ["Jobs a week", String], month: ["Jobs a month", String], concurrent: ["At once", String],
  dayUsd: ["Dollars a day", (value) => money(parseUsdMicros(value))], weekUsd: ["Dollars a week", (value) => money(parseUsdMicros(value))], monthUsd: ["Dollars a month", (value) => money(parseUsdMicros(value))],
  memory: ["Memory a job", (value) => sizeText(parseMemory(value))], cpus: ["CPUs a job", String],
  hostShare: ["Of each host's budget", (value) => `${value}%`], minJobs: ["Room on an admitting host", (value) => `at least ${plural(value, "job")}`],
});
const has = (row, key) => row[key] !== null && row[key] !== undefined;

/**
 * `p-wps-limits`: the scoped-limits rows that name it, and their two forms (issue #1293, PR 7): the scoped limits' own actions
 * (`limit-edit`, `limit-add`), each previewed and confirmed.
 */
export function projectLimits(v) {
  const p = projectOf(v);
  if (p === null) return null;
  // A cap nobody set is said where it is most asked: a day's jobs and how many at once. Any other shows where a row sets it.
  const factsOf = (row) => props(Object.entries(LIMIT_WORDS).flatMap(([key, [label, say_]]) => (has(row, key) ? [[label, say_(row[key])]] : key === "day" ? [[label, "no cap"]] : key === "concurrent" ? [[label, "no cap", "a local folder still runs one job at a time"]] : [])));
  const rows = p.limits.map((row) => html`${p.limits.length > 1 ? h4(`Row ${row.index + 1}`) : null}${factsOf(row)}${note(html`From scoped-limits row ${row.index + 1}, ${code(row.scope)}.`)}`);
  const area = (id, label, value) => html`<div class="field"><label for="${id}">${label}</label>${ui.textarea({ id, name: "limit", type: "json", rows: 6, maxlength: 16384, value: JSON.stringify(value, null, 2) })}${errSlot("limit")}</div>`;
  const change = (row) => opens(`wps-limit-${row.index + 1}`, p.limits.length > 1 ? `Change row ${row.index + 1}` : "Change", ui.actForm({ action: "limit-edit", hidden: [["index", row.index, "int"]], label: "Preview the change", kind: ["sm", "primary"], icon: "eye", fields: area(`wps-limit-${row.index + 1}-json`, "Fields to change, as JSON; a field left out keeps its value", Object.fromEntries(Object.keys(LIMIT_WORDS).filter((key) => has(row, key)).map((key) => [key, row[key]]))) }));
  const add = opens("wps-limit-add", "Add a limit", ui.actForm({ action: "limit-add", label: "Preview the add", kind: ["sm", "primary"], icon: "eye", fields: area("wps-limit-add-json", "The row, as JSON", { scope: `project:${p.id}`, day: 10 }) }));
  const forms = changesOffered(v) && !p.limitsUnreadable ? acts(...p.limits.map(change), add) : null;
  const none = p.limitsUnreadable ? note(`The scoped-limits file ${p.limitsFile ?? "could not be read"}. Its limits are not known.`) : note("No scoped-limits row names this project, so it has no cap of its own; a local folder still runs one job at a time.");
  return card({ title: PROJECT_SETTINGS_WORDS.limitsTitle, end: link(`${hrefOf("config")}#p-wse2-limits`, "Every limit"), body: html`${rows.length > 0 ? rows : none}${rows.length > 0 && p.limitsUnreadable ? none : null}${forms}` });
}

/** `p-wps-bundle`: its secret bundle by name, what its newest run received by name, and the person's form to bind it. */
export function projectBundle(v) {
  const p = projectOf(v);
  if (p === null) return null;
  const b = p.bundle;
  const frame = (body) => card({ title: PROJECT_SETTINGS_WORDS.bundleTitle, sub: "names only", end: link(hrefOf("secrets"), "Every secret"), body });
  if (p.bundleKnown === false) return frame(say(p.triggersFile === "does not exist" ? "The triggers file does not exist, so no secret bundle is bound to this project." : `The triggers file ${p.triggersFile ?? "does not load"}, so whether this project has a secret bundle is unknown. Run pi-dispatch doctor and correct the triggers file.`, p.triggersFile === "does not exist" ? null : "attention", p.triggersFile === "does not exist" ? null : "fix"));
  // An agent's copy names no resolver and no variable: how many its newest run got, and that the rest is not there.
  const names = b?.last?.variables;
  const count = Array.isArray(names) ? names.length : b?.last?.variablesCount;
  const got = !b?.last ? "no run in view" : Array.isArray(names) && names.length > 0 ? names.map((name, i) => html`${i > 0 ? ", " : null}${code(name)}`) : count === 0 ? "no variables" : Number.isSafeInteger(count) ? plural(count, "variable") : "not known";
  const facts = b
    ? props([["Bundle", html`${code(b.id)}${b.profile ? html` through ${code(b.profile)}` : null}`, b.format ?? "format unknown"], ["Newest run got", got, b.last ? html`${runLink(b.last.jobId, { pulse: true })}${b.last.at ? html` at ${clockHtml(at(b.last.at), v.now)}` : null}` : null], ...(b.declared === undefined && v.role === "agent" ? [] : [["Declared", bundleDeclaredText(b)]]), ["Opted out", b.optedOut?.length ? b.optedOut.map((i) => triggerNameAt(v, i, `trigger ${i + 1}`)).join(", ") : "no trigger"], ["Fork reviews", b.forkReviews ? "yes" : "no"]])
    : note("No secret bundle names this project.");
  return frame(html`${facts}${bundleForm(v, p)}`);
}

/**
 * Issue #1293 (PR 5): bind this project to a bundle resolver, change its binding, or unbind it, a person's form
 * (`project-bundle-set`, `project-bundle-unset`): the resolver picked from those this host declares, the reference typed
 * (never shown back), and whether a fork's pull request gets it. The preview shows the triggers file's `secretBundles`
 * as it changes, the reference written `(not shown)`, and says on its own line that it hands the project's jobs secrets.
 */
function bundleForm(v, p) {
  if (v.role !== "operator") return null;
  if (!canAct(v)) return note("This console is read-only, so it binds no bundle.");
  // A page that could not read the deployment says so once on its other cards (`noChangeText`); this one offers nothing.
  if (!changesOffered(v)) return null;
  const resolvers = Array.isArray(p.bundleResolvers) ? p.bundleResolvers : [];
  const b = p.bundle;
  const set = resolvers.length
    ? ui.actForm({ action: "project-bundle-set", hidden: [["project", p.id]], label: b ? "Preview the change" : "Preview binding it", kind: ["sm", "primary"], icon: "key", fields: html`${field("profile", "Bundle resolver", { options: resolvers, value: b?.profile ?? resolvers[0] })}${field("ref", "Reference the resolver is asked for", { required: true, max: 1024, hint: b ? "Write it again to change the binding: the one it has is never shown." : "Never shown back: the address of this project's environment in your secrets manager." })}<label class="wf-check"><input type="checkbox" name="forkReviews"${b?.forkReviews ? html` checked` : null}> A pull request from a fork gets it too</label>` })
    : note(html`No bundle resolver is declared on this host. ${link(hrefOf("secrets"), "Declare one on Secrets")} first.`);
  const unset = b ? ui.actForm({ action: "project-bundle-unset", hidden: [["project", p.id]], label: "Unbind", kind: ["sm", "danger"] }) : null;
  return acts(opens("wps-bundle-edit", b ? "Change or unbind" : "Bind a bundle", html`${set}${unset}`));
}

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

/** `p-wps-delete`: everything that refuses it, or the press. An operator's alone. */
export function projectDelete(v) {
  const p = projectOf(v);
  if (p === null || v.role !== "operator") return null;
  const title = `Delete ${p.id}`;
  // A page that could not read the deployment offers no change (issue #988): said once, here.
  if (canAct(v) && !changesOffered(v)) return card({ title, body: note(noChangeText(v, "projects file")) });
  if (p.deleteRefusal) return card({ title, body: html`${say(p.deleteRefusal, "attention", "fix")}${namesIt(p).length > 1 ? note(`All that names it now: ${listed(namesIt(p))}.`) : null}${changesOffered(v) ? acts(html`<button class="btn btn--danger btn--sm" type="button" disabled aria-disabled="true">${title}</button>`) : null}` });
  if (!changesOffered(v)) return card({ title, body: note("This console is read-only. A writable operator console can preview a delete.") });
  // The change lands on Projects: this page's address names no project once it is made.
  return card({ title, body: html`${note("Removing the project stops future pickups recording this id. Records already written keep it. The preview checks its limits, bundles and envelope floors again.")}${acts(ui.actForm({ action: "project-delete", lands: hrefOf("projects"), hidden: [["id", p.id]], label: title, kind: ["sm", "danger"] }))}` });
}
