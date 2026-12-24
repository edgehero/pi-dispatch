/** ProjectDetail's pure Pulse panels (#751); reads and planner preflights live in project-view.mjs. */
import { html } from "../html.mjs";
import * as ui from "../kit.mjs";
import { isForgeKind } from "@edgehero/pi-dispatch/forges";
import { formatCpus, parseMemory } from "@edgehero/pi-dispatch/job-size";
import { cpusText } from "@edgehero/pi-dispatch/size-suggest";
import { parseUsdMicros } from "@edgehero/pi-dispatch/money";
import { bundleDeclaredText } from "../../read-model.mjs";
import { listed, OUTCOME_KEY_WORDS, reasonWords, shortSentence } from "../../words.mjs";
import { newerSkippedSentence } from "../../newer-release.mjs";
import { flowSizesShown } from "../../trigger-size-shown.mjs";
import { noChangeText, canAct, changesOffered, plural, runLink, timeHtml, triggerNameAt, usdText, moneyHtml, waitingFloor, clockHtml, exactTimeHtml } from "./common.mjs";
import { LOADED_WORDS } from "../../loaded-words.mjs";
import { fixButton, loadedFoot, loadedList, stateLine, wordsHtml } from "./loaded-parts.mjs";
import { actForm, area, editor, field } from "./config-ui.mjs";
import { hrefOf } from "../addresses.mjs";
import { settledList } from "../settled-part.mjs";
import { automationName } from "@edgehero/pi-dispatch/automation-name";
import { pageMarks, runMark, slotOf } from "./overview.mjs";

const DAY = 86_400_000;
const data = (v) => v?.data?.projectView ?? null;
const ready = (v) => data(v)?.state === "ready";
const card = (title, body, sub = null) => ui.card({ title, body, sub });
const note = (s) => html`<p class="muted proj-note">${s}</p>`;
const n = (value) => Number.isFinite(value) ? Math.round(value * 100) / 100 : 0;
const sizeText = (mib) => Number.isFinite(mib) ? mib % 1024 === 0 ? `${mib / 1024} GiB` : `${mib} MiB` : "unknown";
const money = (v) => usdText(v) === "-" ? "unknown" : moneyHtml(v);
const unknown = (v) => v === null || v === undefined ? "unknown" : v;
/**
 * Why the project's in-line count is a floor, from the marks its view carries (issue #1037, `inLineMarks`: the
 * waiting read's own), in the words every reader of the waiting set shares; null over a read that is whole.
 */
const inLineFloor = (runs) => (runs?.inLineMarks !== null && typeof runs?.inLineMarks === "object" ? waitingFloor({ rows: [], ...runs.inLineMarks }) : null);
const at = (value) => typeof value === "number" ? value : Date.parse(value ?? "");
const linkRuns = (id) => `/runs?project=${encodeURIComponent(id)}`;
const issue = (v) => !data(v) || data(v)?.state === "unreadable" ? card("Project unavailable", note(data(v)?.problem ?? "The project could not be read. Reload to try again.")) : null;
const facts = (pairs) => ui.facts(pairs, { cols: 1 });
const gibText = (mib) => Number.isFinite(mib) ? `${(mib / 1024).toFixed(1)} GiB` : "unknown";
// The worker owns the evidence sentences. Convert only their memory-unit tokens, never a command or reason.
const memoryWords = (text) => typeof text === "string" ? text.replace(/\b(\d+(?:\.\d+)?)(g|m)\b/g, (_all, value, unit) => gibText(Number(value) * (unit === "g" ? 1024 : 1))) : text;
const runBadge = (r) => {
  if (typeof r.note === "string") return ui.badge("attention", r.note);
  const word = OUTCOME_KEY_WORDS[r.outcome];
  return ui.badge(r.outcome === "completed" ? "idle" : word?.status ?? "attention", word ? word.word.charAt(0).toUpperCase() + word.word.slice(1) : "Unknown", { icon: r.outcome === "completed" ? ui.STATUS.ok.icon : null });
};
const kindText = (t) => `${String(t.type ?? "unknown").replaceAll("_", " ")}${isForgeKind(t.forge) ? ` on ${t.forge}` : ""}`;

/**
 * The recent runs' empty line where the history was not read whole (`historyIncomplete`, issue #962): none was found in
 * what was read, which is not "no retained run", a whole read's sentence.
 */
export const PROJECT_RUNS_UNREAD = "Not known: the run history could not be read completely, and no run of this project is in what was read.";

/** The spend card where the hosts were not read at all (`spend.heldUnread`): no amount is "known from the hosts that reported it". */
export const PROJECT_HOLDS_UNREAD = "Held money is not known: the hosts could not be read.";

/** The same over a host registry read in part (issue #1062, `spend.heldReadInPart`): some rows did not answer. */
export const PROJECT_HOLDS_PART = "Held money is not known: the host registry was read in part.";

/** The Job size card over a host registry read in part (issue #1062, `sizingReadInPart`): judged on the rows read. */
export const PROJECT_SIZING_PART = "The host registry was read in part: this size is judged against the hosts whose rows answered, and a host whose row did not answer may take more.";

export const projectTitle = (view) => view?.project?.name || view?.id || "Project";
// One word per case (issue #988): under the title of a project whose file was read and is refused, the word its card
// says, where both said "could not be read" beside "does not load".
export const projectDescription = (view) => view?.state === "ready" ? `${view.members.length} member${view.members.length === 1 ? "" : "s"}; id ${view.id} in ${view.file}.` : /does not load/.test(String(view?.problem ?? "")) ? "Project configuration does not load." : "Project configuration could not be read.";

export function projectSpend(v) {
  if (!ready(v)) return issue(v);
  const s = data(v).spend;
  const splitKnown = Number.isFinite(s.settledMicros) && Number.isFinite(s.heldMicros);
  const totalKnown = Number.isFinite(s.usedMicros);
  const headline = splitKnown ? s.settledMicros : totalKnown ? s.usedMicros : s.settledMicros;
  const pct = totalKnown && s.shareMicros > 0 ? (s.usedMicros / s.shareMicros) * 100 : null;
  return card(`Spend this ${s.window}`, html`<div class="proj-kv"><b>${s.floor ? "at least " : ""}${money(headline)}</b><span>${splitKnown ? html`+ ${money(s.heldMicros)} held` : totalKnown ? "spent and held" : "spent; held amount unknown"}${s.envelope ? html`, of a ${money(s.shareMicros)} share` : "; no envelope, so no share"}</span></div>${pct === null ? null : html`${ui.meter({ value: s.usedMicros, max: s.shareMicros, label: "Spent and held against the project's allocation share" })}<p class="proj-meter-label">${money(s.usedMicros)} / ${money(s.shareMicros)}</p>`}${!splitKnown && totalKnown ? note("The split between spent and held is unknown.") : null}${s.heldIncomplete && !totalKnown ? note(s.heldUnread ? (s.heldReadInPart === true ? PROJECT_HOLDS_PART : PROJECT_HOLDS_UNREAD) : html`Held money is incomplete; ${money(s.heldKnownMicros)} is known from the hosts that reported it.`) : null}${s.problem ? note(s.problem) : null}`);
}

export function projectRuns(v) {
  if (!ready(v)) return null;
  const p = data(v); const r = p.runs24h;
  const counts = Object.entries(r.counts).filter(([, count]) => count > 0).map(([key, count]) => `${count} ${OUTCOME_KEY_WORDS[key]?.word ?? key}`);
  const worst = r.worst;
  const word = OUTCOME_KEY_WORDS[worst?.outcome];
  const reason = reasonWords(worst?.reason);
  // Some catalog entries first explain the setting, then name its failing prerequisite. Keep that cause in a KPI.
  const cause = reason.known ? reason.sentence.match(/, and (.+?), so /)?.[1] : null;
  const brief = cause ? shortSentence(cause) : reason.short;
  const short = reason.known ? brief.charAt(0).toLowerCase() + brief.slice(1) : "no reason is published";
  return card("Runs, last 24 hours", html`<div class="proj-kv"><b>${p.historyIncomplete ? "at least " : ""}${r.total}</b><span>${counts.length ? counts.join(", ") : p.historyIncomplete ? "no run in what could be read" : "no retained runs"}; ${unknown(r.inLine)} in line${r.inLineIncomplete ? " (at least)" : ""}</span></div>${inLineFloor(r) === null ? null : html`<p class="note">${inLineFloor(r).text}</p>`}${worst && worst.outcome !== "completed" ? html`<p class="proj-state tone-${ui.STATUS[word?.status ?? "attention"].tone}">${ui.icon(ui.STATUS[word?.status ?? "attention"].icon, { size: "sm" })}<span>${runLink(worst.jobId, { pulse: true })} ${word?.word ?? "ended"}${worst.host ? html` on ${worst.host}` : null}: ${short}${short.endsWith("…") ? "" : "."}</span></p>` : null}${p.historyIncomplete ? note("Run counts are a bounded view; the retained history or a fleet mirror could not be read completely.") : null}${newerSkippedSentence(p.newerSkipped) ? note(`${newerSkippedSentence(p.newerSkipped)}: counts and spend leave them out.`) : null}`);
}

export function projectSize(v) {
  if (!ready(v)) return null;
  const p = data(v); const s = p.size;
  return card("Job size", s ? html`<div class="proj-kv"><b>${sizeText(s.memMiB)}</b><span>and ${Number.isFinite(s.cpuCenti) ? cpusText(s.cpuCenti) : "unknown CPUs"} per job</span></div>${note(s.memorySource === s.cpuSource ? `From ${s.memorySource === "project row" ? "the project row" : s.memorySource}.` : `Memory from ${s.memorySource}; CPUs from ${s.cpuSource}.`)}${p.sizing?.memory?.reason === "oversized" ? html`<p class="proj-state tone-attention">${ui.icon("attention", { size: "sm" })}<span>Larger than its runs use: ${memoryWords(p.sizing.words?.memory)}. A smaller size is suggested.</span></p>` : null}` : note("The job size is unknown because its settings could not be read."));
}

/**
 * What its runs load (issue #800, the ProjectLoads card): the last 7 days' records by host, with a warning when runs of one
 * project load different things on different hosts. A viewer reads the same words, and the top line has no way to the host.
 * An agent's page draws no card: its copy has no `loads`, by rule, and "could not be read" would be false.
 */
export function projectLoads(v) {
  if (!ready(v) || v.role === "agent") return null;
  const l = data(v).loads;
  if (l === null || l === undefined) return card(LOADED_WORDS.projectTitle, note("What its runs load could not be read."));
  const opens = v.role === "operator" ? l.links.map((fix) => html`<a class="link" href="${fix.href}">${fix.label}</a> `) : null;
  const top = html`<p class="ld-top">${stateLine(l.tone, l.icon, l.top)} ${opens}${l.small.map((text) => html`<small>${text}</small>`)}</p>`;
  const hosts = l.hosts.length === 0 ? null : html`<div class="ld-more ld-host">${ui.tbl({ caption: "What its runs load, by host", stack: true, heads: [{ label: "Host", l: "" }, { label: "Runs", num: true }, { label: "Recorded", num: true }, "Extensions", "Flow"], rows: l.hosts.map((host) => [html`<b class="code">${host.name}</b> ${host.backend === null ? null : ui.vtag(host.backend)}`, { html: String(host.runs), num: true }, { html: String(host.recorded), num: true }, { html: wordsHtml(host.extensions), wide: true }, host.flows.length > 0 ? html`${host.flows.map((flow, at) => html`${at > 0 ? ", " : null}<span class="code">${flow}</span>`)}` : "-"]) })}</div>`;
  const used = v.role === "operator" ? projectSkillsUsedRow(l.skillsUsed, Array.isArray(l.jobIds) ? l.jobIds.length : 0) : null;
  const rows = used ? [...l.rows, used] : l.rows;
  return card(LOADED_WORDS.projectTitle, html`${top}${rows.length > 0 ? loadedList(rows) : null}${hosts}${l.foot === null ? null : loadedFoot(l.foot)}`, l.sub);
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

/** Words of the project that the file holds with a character nobody sees in them (issue #1242): which, and that no reader is given it. */
const unseenHtml = (unseen) => {
  if (!Array.isArray(unseen) || unseen.length === 0) return null;
  const which = unseen.map((row) => (row.field === "name" ? "name" : "roadmap's goals"));
  const marks = [...new Set(unseen.map((row) => row.character))];
  return html`<p class="proj-refusal">${ui.icon("attention", { size: "sm" })}<span>Its ${listed(which)} ${unseen.length > 1 || unseen[0].field === "goals" ? "hold" : "holds"} a character nobody sees (${listed(marks)}). It is left out wherever they are read; the next change of a project takes it out of the file.</span></p>`;
};

export function projectMembers(v) {
  if (!ready(v)) return null;
  const p = data(v);
  return card("Members", html`<ul class="rows proj-members">${p.members.map((m) => html`<li class="rowpill">${ui.icon(m.local ? "folder" : "git", { size: "sm" })}<b class="code">${m.label}</b><span>${m.local ? "folder" : "repository"}</span><span class="end">${p.historyIncomplete && m.count !== null && m.count !== undefined ? "at least " : ""}${unknown(m.count)} ${m.count === 1 ? "run" : "runs"} this week${m.last ? html` · last ${runLink(m.last.jobId, { pulse: true })} ${timeHtml(m.last.at)}` : m.caveat ? html` · ${m.caveat}` : p.historyIncomplete ? " · no run in what could be read" : " · no run in view"}</span></li>`)}</ul>${note(`Runs of these members record project ${p.id} when a worker picks them up; a record keeps the project it was written with.`)}${unseenHtml(p.unseen)}${p.editRefusal ? html`<p class="proj-refusal">${ui.icon("attention", { size: "sm" })}<span>${p.editRefusal}</span></p>` : changesOffered(v) ? actForm("project-edit", { hidden: [["id", p.id]], fields: html`<div class="field"><label for="proj-members-input">Members</label>${ui.textarea({ id: "proj-members-input", name: "members", value: p.memberInput, rows: 3, maxlength: 16384, describedBy: "proj-members-hint" })}<p class="field__err" data-field-error="members" hidden></p></div><p class="proj-edit-hint" id="proj-members-hint">One repository with its forge, or absolute folder per line. Blank keeps the current members.</p>`, label: "Preview the edit" }) : canAct(v) ? html`<p class="muted">${noChangeText(v, "projects file")}</p>` : null}`, `${p.members.length} members`);
}

/** Geometry is exported so tests can verify actual plotted values and changing run sizes, beyond a golden's bytes. */
export function layoutProjectSizingChart(series, { now, currentMiB, suggestedMiB = null } = {}) {
  const width = 560; const height = 190;
  const plot = { left: 68, right: 546, top: 15, bottom: 153 };
  const start = now - 30 * DAY;
  const valid = (Array.isArray(series) ? series : []).filter((p) => Number.isFinite(p?.at) && p.at >= start && p.at <= now && Number.isFinite(p.peakMiB) && p.peakMiB >= 0 && Number.isFinite(p.sizeMiB) && p.sizeMiB > 0).slice(-50).sort((a, b) => a.at - b.at);
  const maximum = Math.max(1024, currentMiB ?? 0, suggestedMiB ?? 0, ...valid.flatMap((p) => [p.peakMiB, p.sizeMiB]));
  const step = Math.max(256, 2 ** Math.ceil(Math.log2(maximum / 4)));
  const topMiB = Math.ceil(maximum / step) * step;
  const x = (t) => plot.left + ((t - start) / (30 * DAY)) * (plot.right - plot.left);
  const y = (m) => plot.bottom - (m / topMiB) * (plot.bottom - plot.top);
  const points = valid.map((p) => ({ ...p, x: x(p.at), y: y(p.peakMiB), sizeY: y(p.sizeMiB) }));
  const segments = [];
  let left = plot.left; let given = valid[0]?.sizeMiB ?? currentMiB;
  for (const p of points) {
    if (Number.isFinite(given)) segments.push({ x1: left, x2: p.x, y1: y(given), y2: y(given), mib: given });
    if (Number.isFinite(given) && given !== p.sizeMiB) segments.push({ x1: p.x, x2: p.x, y1: y(given), y2: p.sizeY, mib: p.sizeMiB });
    left = p.x; given = p.sizeMiB;
  }
  if (Number.isFinite(given)) segments.push({ x1: left, x2: plot.right, y1: y(given), y2: y(given), mib: given });
  if (Number.isFinite(currentMiB) && currentMiB !== given) segments.push({ x1: plot.right, x2: plot.right, y1: y(given), y2: y(currentMiB), mib: currentMiB });
  return { width, height, plot, topMiB, points, segments, suggestedY: Number.isFinite(suggestedMiB) && suggestedMiB > 0 ? y(suggestedMiB) : null, ticks: [0, 1, 2, 3, 4].map((i) => ({ value: (topMiB * i) / 4, y: y((topMiB * i) / 4) })), dates: [0, 10, 20, 30].map((days) => ({ x: x(start + days * DAY), label: new Date(start + days * DAY).toISOString().slice(5, 10), anchor: days === 0 ? "start" : days === 30 ? "end" : "middle" })) };
}

export function projectSizingChart(p) {
  const s = p.sizing;
  const geometry = layoutProjectSizingChart(s?.series, { now: p.now, currentMiB: p.size?.memMiB, suggestedMiB: s?.memory?.suggested });
  const g = geometry;
  const givenSizes = [...new Set(g.segments.map((segment) => segment.mib))];
  return html`<p class="proj-chart-unit">GiB</p><svg class="proj-chart" viewBox="0 0 ${g.width} ${g.height}" role="img" aria-label="Peak memory of each run against its given size and the suggestion, last 30 days"><title>Memory in GiB, over the 30 days ending ${new Date(p.now).toISOString().slice(0, 10)}</title>${g.ticks.map((t) => html`<line class="proj-grid" x1="${g.plot.left}" x2="${g.plot.right}" y1="${n(t.y)}" y2="${n(t.y)}"></line><text class="proj-axis" x="60" y="${n(t.y)}" text-anchor="end" dominant-baseline="middle">${n(t.value / 1024)}</text>`)}${g.segments.map((s) => html`<line class="proj-given" x1="${n(s.x1)}" x2="${n(s.x2)}" y1="${n(s.y1)}" y2="${n(s.y2)}"><title>Size given ${sizeText(s.mib)}</title></line>`)}${g.suggestedY === null ? null : html`<line class="proj-suggested" x1="${g.plot.left}" x2="${g.plot.right}" y1="${n(g.suggestedY)}" y2="${n(g.suggestedY)}"><title>Suggested memory ${sizeText(s.memory.suggested)}</title></line>`}${g.points.map((pt) => html`<circle class="${pt.oom ? "proj-peak proj-peak--oom" : "proj-peak"}" cx="${n(pt.x)}" cy="${n(pt.y)}" r="${pt.oom ? 5 : 4}"><title>${new Date(pt.at).toISOString()}: peak ${sizeText(pt.peakMiB)}, given ${sizeText(pt.sizeMiB)}${pt.oom ? ", out-of-memory kill" : ""}</title></circle>`)}${g.dates.map((d) => html`<text class="proj-axis" x="${n(d.x)}" y="175" text-anchor="${d.anchor}">${d.label}</text>`)}</svg><div class="keyrow proj-key"><span><i class="proj-key-peak"></i>peak of one run</span><span><i class="proj-key-given"></i>size given (solid): ${givenSizes.length === 1 ? sizeText(givenSizes[0]) : givenSizes.length > 1 ? "changes per run" : "unknown"}</span>${g.suggestedY === null ? null : html`<span><i class="proj-key-suggested"></i>suggestion (dashed): ${sizeText(s.memory.suggested)}</span>`}<span><i class="proj-key-oom"></i>out-of-memory kill (red)</span></div>${g.points.length ? null : note("No measured memory peaks in this window.")}`;
}

/**
 * What each flow's own runs suggest (issue #1610). A size suggested for one flow is set on its automation, on that page's Limits part:
 * linked where one automation runs the flow for this project alone, said in words where a size would reach further.
 */
function flowSizes(v, s) {
  const unread = s?.flowsUnread === true ? note("No flow is judged by itself, since the triggers file could not be read or does not load: every run counts in the project's own figures.") : null;
  const flows = flowSizesShown(s);
  if (flows.length === 0) return unread;
  const said = (f) => {
    const parts = [f.memory.suggested ? `${gibText(f.memory.suggested)} of memory` : null, f.cpu.suggested ? cpusText(f.cpu.suggested) : null].filter(Boolean);
    if (parts.length > 0) return `Its runs suggest ${parts.join(" and ")}: ${memoryWords([f.memory.suggested ? f.words.memory : null, f.cpu.suggested ? f.words.cpu : null].filter(Boolean).join("; "))}.`;
    if (f.words.memoryHeld) return `${upperFirst(memoryWords(f.words.memoryHeld))}.`;
    return f.memory.reason === "not-enough-runs" || f.cpu.reason === "not-enough-runs" ? `Not enough runs to judge it: ${memoryWords(f.memory.reason === "not-enough-runs" ? f.words.memory : f.words.cpu)}.` : "Its runs fit it.";
  };
  const open = (f) => (changesOffered(v) && f.call !== null && f.triggers.length === 1 ? html` <a class="link" href="${hrefOf("trigger-edit", { index: f.triggers[0] })}#p-wae-limits">Change its automation</a>` : null);
  return html`${flows.map((f) => html`<p class="proj-verdict"><b>Flow ${f.flow}:</b> ${sizeText(f.memory.current)} and ${cpusText(f.cpu.current)} ${f.sized ? "a job, set on its automation" : "a job, the project's size"}. ${said(f)}${f.words.refusal ? ` ${upperFirst(memoryWords(f.words.refusal))}.` : null}${f.words.byHand ? ` ${upperFirst(memoryWords(f.words.byHand))}.` : null}${open(f)}</p>`)}${unread}`;
}
const upperFirst = (text) => `${text.slice(0, 1).toUpperCase()}${text.slice(1)}`;

export function projectSizing(v) {
  if (!ready(v)) return null;
  const p = data(v); const s = p.sizing;
  const dim = (label, d, words) => html`<p class="proj-verdict"><b>${label}: ${d?.suggested ? `suggest ${label === "Memory" ? gibText(d.suggested) : cpusText(d.suggested)}` : d?.reason === "not-enough-runs" ? "not enough runs" : d?.reason ?? "unknown"}.</b> ${(label === "Memory" ? memoryWords(words) : words) ?? "No suggestion could be read."}</p>`;
  const action = s?.action;
  return card("Job size", html`${projectSizingChart(p)}${s ? html`${dim("Memory", s.memory, s.words?.memory)}${dim("CPUs", s.cpu, s.words?.cpu)}${[memoryWords(s.words?.memoryHeld), s.words?.memoryFact, s.words?.cpuFact, memoryWords(s.words?.refusal), s.words?.memoryCeiling].filter(Boolean).map(note)}` : note("No size suggestion could be read.")}${flowSizes(v, s)}${p.sizingUnreadable ? note("The measurements or scoped limits could not be read completely.") : null}${p.sizingReadInPart === true ? note(PROJECT_SIZING_PART) : null}${note("Measured inside the jobs, so advisory.")}${changesOffered(v) && action ? html`${note(action.row === null ? `Adds a scoped-limits row for project:${p.id}.` : `Applies to scoped-limits row ${action.row}, project:${p.id}.`)}${actForm(action.action, { hidden: [...(action.index === undefined ? [] : [["index", action.index, "int"]]), ["limit", JSON.stringify(action.limit), "json"]], label: "Preview this size" })}` : null}`, "peak memory per run, last 30 days");
}

export function projectRecent(v) {
  if (!ready(v)) return null;
  const p = data(v);
  const marks = pageMarks(v);
  const rows = p.recent.map((r) => [
    slotOf(v, runMark(r, marks)),
    { html: runLink(r.jobId, { pulse: true }), id: true },
    { html: r.target ?? "unknown", wide: true, tgt: true },
    runBadge(r),
    { html: timeHtml(r.at), when: true },
    { html: html`${r.costFloor && r.micros !== null ? "at least " : null}${money(r.micros)}`, num: true },
  ]);
  return card("Recent runs", html`${ui.tbl({ label: "Recent runs of this project", stack: true, heads: [ui.MARK_HEAD, { label: "Run", l: "" }, { label: "Target", l: "" }, { label: "Outcome", l: "" }, "Ended", { label: "Cost", num: true }], rows, empty: p.historyIncomplete ? PROJECT_RUNS_UNREAD : "No retained run recorded this project." })}<p class="tbl-foot"><a class="link" href="${linkRuns(p.id)}">${p.historyIncomplete ? "At least" : "All"} ${p.totalRuns} in Runs, filtered to ${p.id}</a></p>${note("The last five runs recorded with this project, within the retained view (30 days or this month, whichever reaches further).")}`);
}

/** The card's words for the one default that is built: the others join it with the issues that build them. */
export const PROJECT_DEFAULTS_WORDS = Object.freeze({
  title: "Defaults this project opts out of",
  followUps: "Follow-ups",
  followUpsWhat: "pi fixes its own failed checks and conflicts, a few rounds a task",
  foot: "On for every project unless it opts out here. Turning it off applies at once; turning it back on needs Confirm. Kept in projects.json, so losing Valkey never turns it back on.",
});

/**
 * What a project opts out of (issue #1309 part 3, the WorkProjectSettings card's `p-wps-defaults`): its follow-ups, on unless it
 * says otherwise, which wins over whatever an automation says. A person's switch; a viewer reads its state. An agent's copy of
 * a project carries no such field, so its page draws no card.
 */
export function projectDefaults(v) {
  if (!ready(v) || v.role === "agent") return null;
  const p = data(v);
  const w = PROJECT_DEFAULTS_WORDS;
  const on = p.followUps !== false;
  const sw = changesOffered(v) ? ui.switchHtml({ action: "project-follow-ups", hidden: [["project", p.id], ["on", !on, "json"]], on, label: w.followUps }) : ui.switchHtml({ on, label: w.followUps });
  return card(w.title, html`<ul class="setl"><li class="setr"><span><b>${w.followUps}</b><small>${w.followUpsWhat}</small></span>${sw}</li></ul><p class="wf-sys__l">${w.foot}</p>`);
}

/** The words of the answers a person kept for the whole project (issue #1568), the WorkProjectSettings card's `p-wps-settled`. */
export const PROJECT_SETTLED_WORDS = Object.freeze({
  title: "Settled for the whole project",
  does: "Later runs and reviews of every task here work by these answers. pi can't ask one of them again, unless it says what changed since.",
  none: "None yet. Answer a question on its task and tick the box for the whole project, and the answer stands here.",
  viewer: "Its runs and reviews work by them. An operator reads what was asked and answered.",
  unread: "What is settled for the project could not be read. Its runs read it for themselves.",
});

/** `p-wps-settled`: each answer, where it was given, and the button that lets pi ask it again; how many, to a viewer. */
export function projectSettled(v) {
  const got = v.data?.projectSettled ?? null;
  if (!ready(v) || got === null) return null;
  const w = PROJECT_SETTLED_WORDS;
  if (got.unread) return card(w.title, note(w.unread));
  const sub = got.count === 0 ? null : plural(got.count, "answer");
  if (got.count === 0) return card(w.title, note(w.none));
  if (!Array.isArray(got.answers)) return card(w.title, note(w.viewer), sub);
  return card(w.title, html`<p class="wf-say">${w.does}</p>${settledList(got.answers, v, { action: "settled-project-drop", of: ["project", data(v).id] })}`, sub);
}

export function projectAllocation(v) {
  if (!ready(v)) return null;
  const a = data(v).allocation;
  // No split read is not no split published (issue #962), and refusals counted over a history read short are a floor.
  // The view's own sentence for it (issue #988): the envelope file in the word of its case, or a Valkey that did not answer.
  const noSplit = a.problem ? `not known: ${a.problem.charAt(0).toLowerCase()}${a.problem.slice(1).replace(/\.( Run pi-dispatch doctor for the reason\.)?$/, "")}` : "No split has been published.";
  const floor = data(v).historyIncomplete ? "at least " : "";
  return card("Allocation", html`${a.unset ? note("No envelope is configured, so this project has no allocation share.") : html`${facts([["Weight", `${unknown(a.weight)} of ${unknown(a.totalWeight)}`], ["Floor", html`${money(a.floorMicros)} a ${a.window}`], ["Share", html`${money(a.shareMicros)} of the ${money(a.totalMicros)} ${a.window} envelope`], ["Split", a.split ? html`<span class="code">${a.split.id ?? "neutral"}</span> by ${a.split.writer ?? "unknown"}, applied ${timeHtml(at(a.split.appliedAt))}, until ${a.split.validUntil ? exactTimeHtml(at(a.split.validUntil)) : "no expiry"}` : noSplit], ["Refused by the split", `${floor}${a.refused} in this ${a.window}, among retained runs`]])}${a.problem ? note(a.problem) : null}`}<p><a class="link" href="${hrefOf("insights-budget-split")}">Open the budget split</a></p>`);
}

export function projectLimits(v) {
  if (!ready(v)) return null;
  const p = data(v);
  const words = {
    memory: (value) => `${sizeText(parseMemory(value))} memory`,
    cpus: (value) => `${value} CPUs`,
    day: (value) => `${value} jobs a day`, week: (value) => `${value} jobs a week`, month: (value) => `${value} jobs a month`, concurrent: (value) => `${value} at once`,
    dayUsd: (value) => html`${money(parseUsdMicros(value))} a day`, weekUsd: (value) => html`${money(parseUsdMicros(value))} a week`, monthUsd: (value) => html`${money(parseUsdMicros(value))} a month`,
    hostShare: (value) => `${value}% of each host's budget`, minJobs: (value) => `space for at least ${value} jobs on an admitting host`,
  };
  const rows = p.limits.map((l) => {
    const fields = Object.entries(words).filter(([key]) => l[key] !== null && l[key] !== undefined).map(([key, render]) => render(l[key]));
    return [`Row ${l.index + 1}`, html`<span class="code">${l.scope}</span>${fields.length ? html`: ${fields.map((value, index) => html`${index ? ", " : null}${value}`)}` : ": no caps or size fields set"}`];
  });
  // Issue #1293 (PR 7): its limits changed here, through the scoped limits' own actions (`limit-edit`, `limit-add`), each
  // previewed and confirmed; the page showed a tool call to copy where a form belongs.
  const forms = changesOffered(v) && !p.limitsUnreadable
    ? html`${p.limits.map((l) => editor(`Change row ${l.index + 1}`, actForm("limit-edit", { hidden: [["index", l.index, "int"]], fields: area("limit", "Fields to change, as JSON; a field left out keeps its value", { type: "json", rows: 4, value: JSON.stringify(Object.fromEntries(Object.keys(words).filter((key) => l[key] !== null && l[key] !== undefined).map((key) => [key, l[key]])), null, 2) }), label: `Preview the change of row ${l.index + 1}` })))}${editor("Add a limit for this project", actForm("limit-add", { fields: area("limit", "The row, as JSON", { type: "json", rows: 4, required: true, value: JSON.stringify({ scope: `project:${p.id}`, day: 10 }, null, 2) }), label: "Preview the add" }))}`
    : null;
  return card("Limits", html`${rows.length ? facts(rows) : note("No scoped-limits row names this project.")}${facts([["Jobs a day", p.limits[0]?.day ?? "not set"], ["At once", p.limits[0]?.concurrent ?? "not set; a local folder still runs one job at a time"]])}${p.limitsUnreadable ? note(`The scoped-limits file ${p.limitsFile ?? "could not be read"}.`) : null}${forms}<p><a class="link" href="${hrefOf("config")}#cf-scoped-limits">Open scoped limits</a></p>`);
}

export function projectBundle(v) {
  if (!ready(v)) return null;
  const p = data(v);
  const b = p.bundle;
  if (p.bundleKnown === false) return card("Secret bundle", html`${note(p.triggersFile === "does not exist" ? "The triggers file does not exist, so no secret bundle is bound to this project." : `The triggers file ${p.triggersFile ?? "does not load"}, so whether this project has a secret bundle is unknown. Run pi-dispatch doctor and correct the triggers file.`)}<p><a class="link" href="${hrefOf("secrets")}">Open secrets</a></p>`, "names only");
  return card("Secret bundle", html`${b ? facts([["Bundle", html`<span class="code">${b.id}</span> via <span class="code">${b.profile}</span> (${b.format ?? "format unknown"})`], ["Declared", bundleDeclaredText(b)], ["Last received", b.last ? html`${b.last.variables.length ? b.last.variables.join(", ") : "no variables"}; ${runLink(b.last.jobId, { pulse: true })}${b.last.at ? html` at ${clockHtml(at(b.last.at))}` : null}` : "no run in view"], ["Opted out", b.optedOut.length ? b.optedOut.map((i) => triggerNameAt(v, i, `trigger ${i + 1}`)).join(", ") : "no trigger"], ["Fork reviews", b.forkReviews ? "yes" : "no"]]) : note("No secret bundle names this project.")}${bundleForm(v, p)}<p><a class="link" href="${hrefOf("secrets")}">Open secrets</a></p>`, "names only");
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
    ? actForm("project-bundle-set", { hidden: [["project", p.id]], label: b ? "Preview the change" : "Preview binding it", icon: "key", fields: html`${field("profile", "Bundle resolver", { options: resolvers, value: b?.profile ?? resolvers[0], id: "proj-bundle-profile" })}${field("ref", "Reference the resolver is asked for", { required: true, max: 1024, id: "proj-bundle-ref", hint: b ? "Write it again to change the binding: the one it has is never shown." : "Never shown back: the address of this project's environment in your secrets manager." })}<label class="proj-check"><input type="checkbox" name="forkReviews"${b?.forkReviews ? html` checked` : null}> A pull request from a fork gets it too</label>` })
    : note(html`No bundle resolver is declared on this host. <a class="link" href="${hrefOf("secrets")}">Declare one on Secrets</a> first.`);
  const unset = b ? actForm("project-bundle-unset", { hidden: [["project", p.id]], label: "Unbind", danger: true }) : null;
  return editor(b ? "Change or unbind" : "Bind a bundle", html`${set}${unset}`);
}

export function projectTriggers(v) {
  if (!ready(v)) return null;
  const p = data(v);
  // One word per case (issue #988, `triggersFile`): the file "does not exist", "does not load" or "could not be read". A file that is not there
  // names no trigger, which is said as that and never as "no run was attributed". Where the page's own reader took the file and a planner
  // refused it, the bundle card says "does not load": it was read.
  return card("Triggers that ran here", html`${p.triggers.length ? html`<ul class="rows proj-triggers">${p.triggers.map((t) => html`<li class="rowpill"><a class="link" href="${hrefOf("trigger", { index: t.index })}">${automationName(t, t.index, () => `Trigger ${t.index + 1}`)}</a><span class="proj-trigger-desc">${kindText(t)}${t.id ? html` ${t.id}` : null}${t.flow ? html` → ${t.flow}` : null}</span><span class="end">${p.historyIncomplete ? "at least " : ""}${t.count} ${t.count === 1 ? "run" : "runs"}</span></li>`)}</ul>` : note(p.triggersKnown ? p.historyIncomplete ? "No run that could be read was attributed to a trigger in the last 24 hours; the run history could not be read completely." : "No retained run here was attributed to a trigger in the last 24 hours." : p.triggersFile === "does not exist" ? "The triggers file does not exist, so no run here is attributed to a trigger." : `The triggers file ${p.triggersFile ?? "could not be read"}, so which triggers ran here is unknown.`)}${note("Forge triggers fire on any member that sends events. A cron trigger runs here when its folder is a member.")}`, "last 24 hours");
}

export function projectDelete(v) {
  if (!ready(v) || v.role !== "operator") return null;
  const p = data(v);
  // A page that could not read the deployment offers no change (issue #988): said once, here.
  if (canAct(v) && !changesOffered(v)) return card("Delete", html`<p class="muted">${noChangeText(v, "projects file")}</p>`);
  return card("Delete", p.deleteRefusal ? html`<p class="proj-refusal">${ui.icon("attention", { size: "sm" })}<span>${p.deleteRefusal}</span></p>${changesOffered(v) ? html`<button class="btn btn--danger btn--sm" type="button" disabled aria-disabled="true">Delete ${p.id}</button>` : null}` : changesOffered(v) ? html`${note("Removing the project stops future pickups recording this id. Records already written keep it. The preview checks its limits, bundles and envelope floors again.")}${actForm("project-delete", { hidden: [["id", p.id]], label: `Delete ${p.id}` })}` : note("This console is read-only. A writable operator console can preview a delete."));
}
