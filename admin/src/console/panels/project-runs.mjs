/**
 * A project's Runs tab (issue #1792, the WorkProjectRunsCalm card): what became of its runs of the last 24 hours, the runs themselves, what
 * started them and what they load, and the ways on. The day and the list are System > Runs' own (`runs.mjs`), narrowed to the project, so
 * the two pages say one number. `p-runs` is every run as a table and `p-wps-loads` all of what its runs load (project-settings.mjs), each
 * behind a line of the page.
 *
 * WHO SEES WHAT. A viewer reads every number and no title, and none of what its runs asked. An agent's copy of a project holds no loads, and
 * that panel then draws nothing.
 */
import { automationName } from "@edgehero/pi-dispatch/automation-name";
import { isForgeKind } from "@edgehero/pi-dispatch/forges";
import { newerSkippedSentence } from "../../newer-release.mjs";
import { hrefOf } from "../addresses.mjs";
import { html } from "../html.mjs";
import * as ui from "../kit.mjs";
import { count, plural } from "./common.mjs";
import { wfCard } from "./frame.mjs";
import { wordsHtml } from "./loaded-parts.mjs";
import { inLineFloor } from "./project.mjs";
import { spendWords, windowWords } from "./project-list-parts.mjs";
import { note, projectOf } from "./project-parts.mjs";
import { runsDay, runsList, runsTable, runsWaysSaid } from "./runs.mjs";
import { projectLoads } from "./project-settings.mjs";

/** The most automations the page names before the rest is one line. */
export const STARTED_SHOWN = 5;
export const PROJECT_RUNS_WORDS = Object.freeze({
  who: "What started them",
  whoHelp: "A forge's events come from any repository of the project that sends them. A schedule counts here when its folder is one of them.",
  load: "What they load",
  noTrigger: "No automation started one.",
  noTriggerPart: "None that was read was started by an automation. Not every run was read.",
  noFile: "The triggers file does not exist, so no automation has started one.",
  part: "Not every run was read, so each is at least this.",
  loadsUnread: "What its runs load could not be read.",
});
const link = (href, words) => html`<a class="link" href="${href}">${words}</a>`;
const kindText = (t) => `${String(t.type ?? "unknown").replaceAll("_", " ")}${isForgeKind(t.forge) ? ` on ${t.forge}` : ""}`;

/** `p-wprn-who`: the automations that started its runs of the last 24 hours, the most first. */
export function projectRunsWho(v) {
  const p = projectOf(v), W = PROJECT_RUNS_WORDS;
  if (p === null) return v?.data?.projectView?.state === "unreadable" ? wfCard({ title: W.who, body: note(v.data.projectView.problem ?? "The project could not be read, so what started them is not known.") }) : html``;
  const rows = [...p.triggers].sort((a, b) => b.count - a.count || a.index - b.index), most = rows[0]?.count ?? 0, more = rows.length - STARTED_SHOWN;
  const none = !p.triggersKnown ? (p.triggersFile === "does not exist" ? W.noFile : `The triggers file ${p.triggersFile ?? "could not be read"}, so what started them is not known.`) : p.historyIncomplete ? W.noTriggerPart : W.noTrigger;
  const bar = (t) => ({ name: automationName(t, t.index, () => `Automation ${t.index + 1}`), small: `${kindText(t)}${t.flow ? `, ${t.flow}` : ""}`, share: most > 0 ? t.count / most : null, value: `${p.historyIncomplete ? "≥" : ""}${count(t.count)}`, href: hrefOf("trigger", { index: t.index }) });
  const newer = newerSkippedSentence(p.newerSkipped);
  return wfCard({
    title: W.who, sub: "last 24 hours", help: { what: W.who, body: W.whoHelp, docs: "docs/console.md#one-project" },
    body: html`${rows.length === 0 ? note(none) : ui.usedBars(rows.slice(0, STARTED_SHOWN).map(bar), "Runs of each automation")}${more > 0 ? html`<a class="cl-more" href="${hrefOf("automation")}">${plural(more, "more automation")}</a>` : null}${rows.length > 0 && p.historyIncomplete && !newer ? note(W.part) : null}${newer ? note(`${newer}: counts and spend leave them out.`) : null}`,
  });
}

const LOADS_SAID = Object.freeze({ same: "The same on each machine", differs: "Not the same on each machine", incomplete: "Not known for every run" });
/** Where no run recorded it: that none did, or that nobody knows. */
const noneSaid = (p) => (p.historyIncomplete ? "Not known" : "Nothing yet");
/** What the read says of it, without the words the line's own title has already. */
const saidOf = (top) => top.replace(/^(?:Runs (?:differ by|load the same on each) host|Not known|Nothing to read): /, "");
/** `p-wprn-load`: what its runs of the last 7 days load, and whether each machine gives them the same; all of it is one press away. */
export function projectRunsLoad(v) {
  const p = projectOf(v), l = p?.loads ?? null, W = PROJECT_RUNS_WORDS;
  if (p === null || v.role === "agent") return html``;
  if (l === null) return wfCard({ title: W.load, body: note(W.loadsUnread) });
  const of = (label) => l.rows.find((r) => r.label === label) ?? null;
  const row = (icon, title, r) => (r === null ? null : { mark: icon, title, small: wordsHtml(r.value) });
  const mark = l.state === "differs" ? ui.mark("fix") : l.state === "same" ? ui.wellMark("The same") : "info";
  return wfCard({
    title: W.load, sub: l.sub, end: l.rows.length === 0 && l.hosts.length === 0 ? null : link("#p-wps-loads", "All of it"),
    body: ui.lineList([{ mark, title: l.state === "none" ? noneSaid(p) : LOADS_SAID[l.state] ?? LOADS_SAID.incomplete, small: saidOf(l.top) }, row("box", "pi", of("pi")), row("layers", "Extensions", of("Extensions")), row("skill", "Skills", of("Flows"))], { say: true }),
  });
}

/** `p-wprn-rest`: the ways on, each with its value now where the page's own reads have it. */
export function projectRunsRest(v) {
  const p = projectOf(v), id = v.query?.id ?? null;
  if (id === null || v?.data?.projectView?.state === "missing") return html``;
  const { merged, asks } = runsWaysSaid(v);
  const r = p?.runs24h ?? null, waits = r?.inLine ?? null, floor = r === null ? null : inLineFloor(r);
  const line = waits === null ? "not known" : waits === 0 ? (r.inLineIncomplete ? "not every queue was read" : "nothing waits") : `${r.inLineIncomplete ? "at least " : ""}${waits === 1 ? "1 waits" : `${count(waits)} wait`}`;
  const paid = p === null ? null : spendWords(p.spend), spent = paid === null || paid.used === null ? "not known" : `${paid.paid} ${windowWords(p.spend.window).toLowerCase()}`;
  return wfCard({
    title: ui.REST_TITLE, body: html`${ui.ways([
      { icon: "clock", title: "In line", small: line, href: hrefOf("jobs") },
      { icon: "pr", title: "Outcomes", small: merged, href: hrefOf("outcomes", { project: id }) },
      ...(v.role === "agent" ? [] : [{ icon: "comment", title: "What its runs keep asking", small: asks, href: `${hrefOf("zero-touch", { project: id })}#p-wzc-asks` }]),
      { icon: "spend", title: "What it spends", small: spent, href: hrefOf("insights", { project: id }) },
    ])}${floor === null ? null : note(floor.text)}`,
  });
}

export const PROJECT_RUNS_PANELS = Object.freeze([["p-wprn-day", runsDay], ["p-wprn-list", runsList], ["p-wprn-who", projectRunsWho], ["p-wprn-load", projectRunsLoad], ["p-wprn-rest", projectRunsRest], ["p-runs", runsTable], ["p-wps-loads", projectLoads]]);
export const PROJECT_RUNS_LAYOUT = Object.freeze([{ cls: "calm", items: ["p-wprn-day", "p-wprn-list", { cls: "nt nt--even", items: [{ cls: "nt-l", items: ["p-wprn-who"] }, { cls: "nt-l", items: ["p-wprn-load"] }] }, "p-wprn-rest", { cls: "rg-part", items: ["p-runs", "p-wps-loads"] }] }]);
