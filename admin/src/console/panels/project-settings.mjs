/**
 * What a project's Settings pages share, and a report that is no setting (issue #1709): why a project could not be read
 * (`p-wps-state`, on every page of its settings, nothing else drawn), the line under the title of the opening page, and on the project's
 * tab Runs what its runs load, by host (`p-wps-loads`). The settings themselves are project-settings-home.mjs, project-sections.mjs, council-settings.mjs, project-health.mjs and project-login.mjs.
 *
 * EACH PANEL SAYS ITS OWN UNREAD. One read that failed costs the panel that needed it, with the reason where one is known; nothing it
 * could not read is drawn as 0, none or the same on every host. A host whose row did not answer is named as not read.
 *
 * WHO SEES WHAT. An operator reads the skills a run used and has the way to a host; a viewer reads neither. An agent's copy of a project
 * holds no loads (agent-read.mjs), and that panel then draws nothing.
 */
import { LOADED_WORDS } from "../../loaded-words.mjs";
import { listed } from "../../words.mjs";
import { html } from "../html.mjs";
import { canAct, changesOffered, noChangeText, plural } from "./common.mjs";
import { wordsHtml } from "./loaded-parts.mjs";
import { card, cell, code, h4, note, projectOf, say, wt, wtRows } from "./project-parts.mjs";
import { memberName } from "./project-sections.mjs";
import { projectSlot } from "./overview.mjs";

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
