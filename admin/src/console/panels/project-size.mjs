/**
 * The size of a project's jobs, on its Settings' Money and size (issue #1363, the WorkProjectSettingsCalm card): what a job of it is given, what is suggested,
 * each run's peak memory of the last 30 days against both with a run killed for memory in red, the verdicts in the worker's own
 * words, and the one press that previews the suggested size. The numbers and the words are `project-view.mjs`'s; nothing here
 * works out a size.
 *
 * ONLY A PERSON'S PRESS CHANGES ONE. The panel's form is the scoped limits' own action (`limit-edit`, `limit-add`), previewed and
 * confirmed. The same change as a call is a line to copy into the admin tools, which ask for their own Confirm; an operator whose
 * console takes changes reads it, as they alone could press it.
 */
import { parseMemory } from "@edgehero/pi-dispatch/job-size";
import { cpusText } from "@edgehero/pi-dispatch/size-suggest";
import { flowSizesShown } from "../../trigger-size-shown.mjs";
import { listed } from "../../words.mjs";
import { hrefOf } from "../addresses.mjs";
import { html } from "../html.mjs";
import * as ui from "../kit.mjs";
import { foldHtml } from "../needs-you.mjs";
import { changesOffered, plural } from "./common.mjs";
import { gibText, memoryWords, note, props, say, sizeText } from "./project-parts.mjs";

const DAY = 86_400_000;
const n = (value) => (Number.isFinite(value) ? Math.round(value * 100) / 100 : 0);

/** The panel over a host registry read in part (issue #1062, `sizingReadInPart`): judged on the rows that answered. */
export const PROJECT_SIZING_PART = "The host registry was read in part: this size is judged against the hosts whose rows answered, and a host whose row did not answer may take more.";

/** The hosts whose row did not answer this read, by name: said as not read, never as one more that agrees or differs. */
export const hostsNotRead = (view) => (Array.isArray(view?.data?.snapshot?.hostBudgets) ? view.data.snapshot.hostBudgets : []).filter((h) => h?.notRead === true && typeof h.name === "string").map((h) => h.name).sort();

/** Geometry is exported so tests can verify actual plotted values and changing run sizes, beyond a golden's bytes. */
export function layoutProjectSizingChart(series, { now, currentMiB, suggestedMiB = null } = {}) {
  const width = 560; const height = 190;
  const plot = { left: 68, right: 546, top: 20, bottom: 153 };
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

/** The chart and its key. A point is one run's peak; the solid line the size each run was given, the dashed one the suggestion. */
export function projectSizingChart(p) {
  const s = p.sizing;
  if (!s) return null;
  const g = layoutProjectSizingChart(s?.series, { now: p.now, currentMiB: p.size?.memMiB, suggestedMiB: s?.memory?.suggested });
  if (g.points.length === 0) return note("No measured memory peaks in the last 30 days.");
  const givenSizes = [...new Set(g.segments.map((segment) => segment.mib))];
  const killed = g.points.filter((pt) => pt.oom).length;
  const chart = html`<svg viewBox="0 0 ${g.width} ${g.height}" role="img" aria-label="Peak memory of each run against its given size and the suggestion, last 30 days"><title>Memory in GiB, over the 30 days ending ${new Date(p.now).toISOString().slice(0, 10)}</title>${g.ticks.map((t) => html`<line class="wps-grid" x1="${g.plot.left}" x2="${g.plot.right}" y1="${n(t.y)}" y2="${n(t.y)}"></line><text class="wps-axis" x="60" y="${n(t.y)}" text-anchor="end" dominant-baseline="middle">${n(t.value / 1024)}</text>`)}${g.segments.map((line) => html`<line class="wps-given" x1="${n(line.x1)}" x2="${n(line.x2)}" y1="${n(line.y1)}" y2="${n(line.y2)}"><title>Size given ${sizeText(line.mib)}</title></line>`)}${g.suggestedY === null ? null : html`<line class="wps-suggested" x1="${g.plot.left}" x2="${g.plot.right}" y1="${n(g.suggestedY)}" y2="${n(g.suggestedY)}"><title>Suggested memory ${sizeText(s.memory.suggested)}</title></line>`}${g.points.map((pt) => html`<circle class="${pt.oom ? "wps-peak wps-peak--oom" : "wps-peak"}" cx="${n(pt.x)}" cy="${n(pt.y)}" r="${pt.oom ? 5 : 4}"><title>${new Date(pt.at).toISOString()}: peak ${sizeText(pt.peakMiB)}, given ${sizeText(pt.sizeMiB)}${pt.oom ? ", out-of-memory kill" : ""}</title></circle>`)}${g.dates.map((d) => html`<text class="wps-axis" x="${n(d.x)}" y="175" text-anchor="${d.anchor}">${d.label}</text>`)}</svg>`;
  const given = givenSizes.length === 1 ? sizeText(givenSizes[0]) : givenSizes.length > 1 ? "changes per run" : "unknown";
  return html`<figure class="wps-chart"><figcaption>GiB</figcaption>${chart}<div class="wps-key"><span><i class="wps-key--peak"></i>peak of one run</span><span><i></i>size given: ${given}</span>${g.suggestedY === null ? null : html`<span><i class="wps-key--suggested"></i>suggested: ${sizeText(s.memory.suggested)}</span>`}${killed === 0 ? null : html`<span><i class="wps-key--oom"></i>killed for memory: ${killed} ${killed === 1 ? "run" : "runs"}</span>`}</div></figure>`;
}

/** One verdict, memory or CPUs, in the worker's words. A copy without them keeps the verdict and says nothing more; one with no verdict says so. */
function verdict(label, d, words) {
  const memory = label === "Memory";
  const lead = d?.suggested ? `suggest ${memory ? gibText(d.suggested) : cpusText(d.suggested)}` : d?.reason === "not-enough-runs" ? "not enough runs" : d?.reason ?? "unknown";
  return say(html`<b>${label}: ${lead}.</b> ${(typeof words === "string" ? (memory ? memoryWords(words) : words) : null) ?? (d?.suggested || d?.reason ? null : "No suggestion could be read.")}`, memory && d?.reason === "oversized" ? "attention" : null);
}

/** The suggested size as the call the admin tools take: rebuilt from the checked action, never the worker's text as it came. */
export const sizeCallText = (action) => `dispatch_${action.action.replace("-", "_")} ${JSON.stringify({ ...(action.index === undefined ? {} : { index: action.index }), ...action.limit })}`;

/**
 * What is suggested, memory and CPUs each in a few words that agree with their verdicts below: a size where there is one, "the size it
 * has" only where both fit, and what stands in the way of a suggestion where the runs ask for more or are too few.
 */
function suggestedText(s, cpus) {
  if (!s) return "not known";
  const [m, c] = [s.memory, s.cpu];
  const both = (reason) => !m?.suggested && !c?.suggested && m?.reason === reason && c?.reason === reason;
  if (both("fits")) return "the size it has";
  if (both("not-enough-runs")) return "not enough runs yet";
  const memory = m?.suggested ? sizeText(m.suggested) : m?.reason === "oom-killed" ? (m.held === "largest" ? "more memory than this host offers" : "more memory than it has") : m?.reason === "fits" ? "the memory it has" : m?.reason === "not-enough-runs" ? "not enough runs yet for its memory" : null;
  const cores = c?.suggested ? cpus(c.suggested) : c?.reason === "fits" ? "the CPUs it has" : c?.reason === "not-enough-runs" ? "not enough runs yet for its CPUs" : null;
  if (memory === null && cores === null) return "not known";
  return m?.suggested && c?.suggested ? `${memory} and ${cores}` : `${memory ?? "memory not known"}, and ${cores ?? "CPUs not known"}`;
}

const upperFirst = (text) => `${text.slice(0, 1).toUpperCase()}${text.slice(1)}`;
/** The most flows the panel says before it folds the rest. */
const FLOWS_SHOWN = 4;

/** The automations that set a size of their own and may run for this project (`sizedByOf`). */
const sizedBy = (s) => (Array.isArray(s?.sizedBy) ? s.sizedBy : []);
/** What a job of automation `t` gets, in words: `null` for one that sets none: its own, and the project's where it sets no more. */
function jobSize(t, size) {
  const mib = t?.memMiB ?? size?.memMiB, centi = t?.cpuCenti ?? size?.cpuCenti;
  if (!Number.isFinite(mib) && !Number.isFinite(centi)) return "a size that is not known";
  if (!Number.isFinite(centi)) return `${sizeText(mib)} a job, CPUs not known`;
  return Number.isFinite(mib) ? `${sizeText(mib)} and ${cpusText(centi)} a job` : `${cpusText(centi)} a job, memory not known`;
}
/** What a flow's jobs get: one size where every automation that runs it gives the same, else each automation's own. */
function flowGiven(f, s, size) {
  const own = new Map(sizedBy(s).map((t) => [t.index, t]));
  const groups = new Map();
  for (const index of f.triggers) {
    const t = own.get(index) ?? null, words = `${jobSize(t, size)}${t === null ? ", the project's size" : ""}`;
    groups.set(words, [...(groups.get(words) ?? []), index]);
  }
  if (groups.size === 1) return `${[...groups.keys()][0]}${own.has(f.triggers[0]) ? ", set on its automation" : ""}`;
  return [...groups].map(([words, list]) => `${words}, on ${listed(list.map((index) => `trigger #${index + 1}`))}`).join("; ");
}

/**
 * What each flow's own runs suggest (issue #1610). A size suggested for one flow is set on its automation, on that page's Limits part:
 * linked where one automation runs the flow for this project alone, said in words where a size would reach further.
 */
function flowSizes(v, s, size) {
  const unread = s?.flowsUnread === true ? note("No flow is judged by itself, since the triggers file could not be read or does not load: every run counts in the project's own figures.") : null;
  const flows = flowSizesShown(s);
  // An agent's copy holds `true` where a sentence stood: the verdict stays, and what it rests on is not said.
  const text = (words) => (typeof words === "string" && words !== "" ? memoryWords(words) : null);
  const because = (...words) => { const said = words.map(text).filter(Boolean); return said.length === 0 ? "." : `: ${said.join("; ")}.`; };
  const said = (f) => {
    const parts = [f.memory.suggested ? `${gibText(f.memory.suggested)} of memory` : null, f.cpu.suggested ? cpusText(f.cpu.suggested) : null].filter(Boolean);
    if (parts.length > 0) return `Its runs suggest ${parts.join(" and ")}${because(f.memory.suggested ? f.words?.memory : null, f.cpu.suggested ? f.words?.cpu : null)}`;
    if (text(f.words?.memoryHeld) !== null) return `${upperFirst(text(f.words.memoryHeld))}.`;
    if (f.memory.held) return "Its runs ask for more memory than it can be given.";
    return f.memory.reason === "not-enough-runs" || f.cpu.reason === "not-enough-runs" ? `Not enough runs to judge it${because(f.memory.reason === "not-enough-runs" ? f.words?.memory : f.words?.cpu)}` : "Its runs fit it.";
  };
  const more = (f) => [f.words?.refusal, f.words?.byHand].map(text).filter(Boolean).map((words) => ` ${upperFirst(words)}.`);
  const open = (f) => (changesOffered(v) && f.call !== null && f.triggers.length === 1 ? html` <a class="link" href="${hrefOf("trigger-edit", { index: f.triggers[0] })}#p-wae-limits">Change its automation</a>` : null);
  const lines = flows.map((f) => say(html`<b>Flow ${f.flow}:</b> ${flowGiven(f, s, size)}. ${said(f)}${more(f)}${open(f)}`));
  // An automation that sets a size and stands in no flow's line: one that runs a command, and one that starts no job now.
  const alone = sizedBy(s).filter((t) => t.flow === null || t.idle === true).map((t) => say(html`<b>Trigger #${t.index + 1}:</b> ${jobSize(t, size)}, set on it. It runs ${t.flow === null ? "a command" : `flow ${t.flow}`}.${t.idle ? " It starts no job now, and one of its jobs still in line gets this size." : ""}`));
  const all = [...lines, ...alone];
  return html`${all.slice(0, FLOWS_SHOWN)}${all.length <= FLOWS_SHOWN ? null : foldHtml(plural(all.length - FLOWS_SHOWN, alone.length === 0 ? "more flow" : "more line"), html`${all.slice(FLOWS_SHOWN)}`)}${unread}`;
}

/**
 * What a job is given and what its runs suggest, for the money section (issue #1709): the props and verdicts behind a fold, and the notes
 * that say what was not read, which stand in sight. The chart (`projectSizingChart`) and the press (`sizePress`) stand on the section itself.
 */
export function sizeInFull(v, p) {
  const { size, sizing: s } = p;
  const cpus = (centi) => (Number.isFinite(centi) ? cpusText(centi) : "CPUs not known");
  const known = size !== null && size !== undefined;
  const from = !known || !size.memorySource || !size.cpuSource ? null : size.memorySource === size.cpuSource ? `from ${size.memorySource === "project row" ? "the project row" : size.memorySource}` : `memory from ${size.memorySource}, CPUs from ${size.cpuSource}`;
  // A size on an automation wins over this one (issue #1610), a command's as a flow's. Where one that starts jobs has a size, or where nobody
  // could look, the project's is not every job's. One that is off starts none, so its line alone says what its jobs still in line get.
  const others = !s || s.flowsUnread === true || sizedBy(s).some((t) => t.idle !== true);
  const given = known ? `${Number.isFinite(size.memMiB) ? sizeText(size.memMiB) : "memory not known"} and ${cpus(size.cpuCenti)} a job` : "not known: its settings could not be read";
  const suggested = suggestedText(s, cpus);
  const notRead = p.sizingReadInPart === true ? hostsNotRead(v) : [];
  // An agent's copy holds none of the worker's sentences, and `true` where one stood: a flag is no sentence to draw.
  const more = [memoryWords(s?.words?.memoryHeld), s?.words?.memoryFact, s?.words?.cpuFact, memoryWords(s?.words?.refusal), s?.words?.memoryCeiling].filter((words) => typeof words === "string" && words !== "");
  const action = changesOffered(v) ? s?.action ?? null : null;
  return html`${props([["Given", given, from === null || !others ? from : `${from}, unless its automation sets its own`], ["Suggested", suggested]])}${s ? html`${verdict("Memory", s.memory, s.words?.memory)}${verdict("CPUs", s.cpu, s.words?.cpu)}${more.map((words) => note(words.charAt(0).toUpperCase() + words.slice(1)))}` : note("No size suggestion could be read.")}${flowSizes(v, s, size)}${p.sizingReadInPart === true ? note(notRead.length === 0 ? PROJECT_SIZING_PART : `${PROJECT_SIZING_PART} Not read: ${listed(notRead)}.`) : null}${note(action === null ? "Measured inside the jobs, so it advises." : action.row === null ? `Measured inside the jobs, so it advises. Adds a scoped-limits row for project:${p.id}.` : `Measured inside the jobs, so it advises. Applies to scoped-limits row ${action.row}, project:${p.id}.`)}${action === null ? null : foldHtml("The same change as a call", html`<div class="cmd"><code>${sizeCallText(action)}</code><button class="btn btn--sm" type="button" data-copy hidden>Copy</button></div>${note("For the admin tools, which ask for a Confirm of their own.")}`, { sub: `dispatch_${action.action.replace("-", "_")}` })}`;
}

/** The suggestion's memory in the console's units, or its own word where that is no size a job takes: the preview then says why. */
const memoryOf = (text) => { try { return sizeText(parseMemory(text)); } catch { return String(text); } };
/** The press that previews the suggested size, named by what it would set; null where nothing is suggested or this page takes no change. */
export function sizePress(v, p, { icon = null } = {}) {
  const action = changesOffered(v) ? p.sizing?.action ?? null : null;
  if (action === null) return null;
  const { limit } = action;
  const words = [limit.memory === undefined ? null : memoryOf(limit.memory), limit.cpus === undefined ? null : plural(Number(limit.cpus), "CPU")].filter((word) => word !== null && word !== "unknown");
  return ui.actForm({ action: action.action, hidden: [...(action.index === undefined ? [] : [["index", action.index, "int"]]), ["limit", JSON.stringify(limit), "json"]], label: words.length === 0 ? "Preview this size" : `Preview ${words.join(" and ")}`, icon });
}
