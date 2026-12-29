/**
 * What a project's Settings pages share, and the two reports that are no setting (issue #1709): why a project could not be read
 * (`p-wps-state`, on every page of its settings, nothing else drawn), the line under the title of the opening page, and on the project's
 * tab Runs what its runs load, by host (`p-wps-loads`), and its last 24 hours with what ran here (`p-wps-runs`). The settings themselves
 * are project-settings-home.mjs, project-sections.mjs, council-settings.mjs, project-health.mjs and project-login.mjs.
 *
 * EACH PANEL SAYS ITS OWN UNREAD. One read that failed costs the panel that needed it, with the reason where one is known; nothing it
 * could not read is drawn as 0, none or the same on every host. A host whose row did not answer is named as not read.
 *
 * WHO SEES WHAT. An operator reads the skills a run used and has the way to a host; a viewer reads neither. An agent's copy of a project
 * holds no loads (agent-read.mjs), and that panel then draws nothing.
 */
import { automationName } from "@edgehero/pi-dispatch/automation-name";
import { isForgeKind } from "@edgehero/pi-dispatch/forges";
import { LOADED_WORDS } from "../../loaded-words.mjs";
import { newerSkippedSentence } from "../../newer-release.mjs";
import { listed, OUTCOME_KEY_WORDS } from "../../words.mjs";
import { hrefOf } from "../addresses.mjs";
import { html } from "../html.mjs";
import * as ui from "../kit.mjs";
import { canAct, changesOffered, noChangeText, plural, runLink } from "./common.mjs";
import { wordsHtml } from "./loaded-parts.mjs";
import { card, cell, code, h4, note, projectOf, say, shortTable, wt, wtRows } from "./project-parts.mjs";
import { memberName } from "./project-sections.mjs";
import { projectSlot } from "./overview.mjs";
import { inLineFloor, worstRunOf } from "./project.mjs";

/** The words of its reports, in one place, which a test holds the page to. */
export const PROJECT_SETTINGS_WORDS = Object.freeze({
  runsTitle: "Runs and triggers here",
  runsNote: "A forge's events come from any member that sends them. A schedule runs here when its folder is a member.",
});

const unknown = (v) => (v === null || v === undefined ? "unknown" : v);
const at = (value) => (typeof value === "number" ? value : Date.parse(value ?? ""));
const kindText = (t) => `${String(t.type ?? "unknown").replaceAll("_", " ")}${isForgeKind(t.forge) ? ` on ${t.forge}` : ""}`;
const link = (href, words) => html`<a class="link" href="${href}">${words}</a>`;

/** Under the title: the project's tag and its first members. Null where it was not read. */
export function projectSettingsHeadline(v) {
  const p = projectOf(v);
  if (p === null) return null;
  const slot = projectSlot(p.id, v.data?.snapshot);
  const named = p.members.filter((m) => typeof m.label === "string").map(memberName);
  // An agent's copy names no member: how many there are is what it may say.
  const members = named.length !== p.members.length ? plural(p.members.length, "member") : named.length > 3 ? `${named.slice(0, 3).join(", ")} and ${named.length - 3} more` : listed(named);
  return html`<span class="wf-ptag${slot === null ? "" : ` wf-ptag--${slot}`}">${p.id}</span> ${members}`;
}

/** The file each page of its settings changes, whose meeting with the machines is what a deployment that was not read leaves unknown. */
const CHANGES_FILE = Object.freeze({ project: "projects file", "project-council": "projects file", "project-health": "triggers file", "project-money": "scoped-limits file", "project-kinds": "projects file", "project-secrets": "triggers file", "project-repositories": "projects file" });

/**
 * `p-wps-state`: the one thing the page says where the project could not be read; every other panel then draws nothing. Where the
 * deployment was not read (issue #988) it says once why the page below offers no change, to the one who would have been offered it.
 */
export function projectState(v) {
  const view = v?.data?.projectView ?? null;
  if (view !== null && view.state !== "unreadable") return view.state === "ready" && canAct(v) && !changesOffered(v) && Object.hasOwn(CHANGES_FILE, v.page) ? card({ title: "Nothing can be changed now", body: say(noChangeText(v, CHANGES_FILE[v.page]), "attention", "fix") }) : null;
  return card({ title: "Project unavailable", body: say(view?.problem ?? "The project could not be read. Reload to try again.", "attention", "fix") });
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
  // The runs above are of the run history, which was read: what the project's own files say beside them was not.
  if (p === null) return v?.data?.projectView?.state === "unreadable" ? card({ title: PROJECT_SETTINGS_WORDS.runsTitle, body: say(v.data.projectView.problem ?? "The project could not be read, so its last 24 hours are not known.", "attention", "fix") }) : null;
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
    title: PROJECT_SETTINGS_WORDS.runsTitle, help: { what: "Runs and triggers", body: PROJECT_SETTINGS_WORDS.runsNote, docs: "docs/console.md#one-project" }, sub: "last 24 hours", end: link(`/runs?project=${encodeURIComponent(p.id)}`, "All its runs"),
    body: html`<div class="wf-stats">${stat("Runs", `${atLeast}${r.total}`, counts.length > 0 ? counts.join(", ") : p.historyIncomplete ? "no run in what could be read" : "no retained runs")}${stat("In line", `${r.inLineIncomplete && r.inLine !== null && r.inLine !== undefined ? "at least " : ""}${unknown(r.inLine)}`, null)}</div>${floor === null ? null : note(floor.text)}${worstLine}${p.historyIncomplete ? note("Run counts are a bounded view; the retained history or a fleet mirror could not be read completely.") : null}${newerSkippedSentence(p.newerSkipped) ? note(`${newerSkippedSentence(p.newerSkipped)}: counts and spend leave them out.`) : null}${triggers}`,
  });
}
