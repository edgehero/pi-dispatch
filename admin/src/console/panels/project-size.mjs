/**
 * A project's Job size, the WorkProjectSettings card's `p-wps-size` (issue #1363): what a job of it is given, what is suggested,
 * each run's peak memory of the last 30 days against both with a run killed for memory in red, the verdicts in the worker's own
 * words, and the one press that previews the suggested size. The numbers and the words are `project-view.mjs`'s; nothing here
 * works out a size.
 *
 * ONLY A PERSON'S PRESS CHANGES ONE. The panel's form is the scoped limits' own action (`limit-edit`, `limit-add`), previewed and
 * confirmed. The same change as a call is a line to copy into the admin tools, which ask for their own Confirm; an operator whose
 * console takes changes reads it, as they alone could press it.
 */
import { formatCpus } from "@edgehero/pi-dispatch/job-size";
import { listed } from "../../words.mjs";
import { html } from "../html.mjs";
import * as ui from "../kit.mjs";
import { foldHtml } from "../needs-you.mjs";
import { changesOffered } from "./common.mjs";
import { acts, card, gibText, memoryWords, note, projectOf, props, say, sizeText } from "./project-parts.mjs";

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
  const lead = d?.suggested ? `suggest ${memory ? gibText(d.suggested) : `${formatCpus(d.suggested)} CPUs`}` : d?.reason === "not-enough-runs" ? "not enough runs" : d?.reason ?? "unknown";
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

export function projectSizing(v) {
  const p = projectOf(v);
  if (p === null) return null;
  const { size, sizing: s } = p;
  const cpus = (centi) => (Number.isFinite(centi) ? `${formatCpus(centi)} CPUs` : "CPUs not known");
  const known = size !== null && size !== undefined;
  const from = !known || !size.memorySource || !size.cpuSource ? null : size.memorySource === size.cpuSource ? `from ${size.memorySource === "project row" ? "the project row" : size.memorySource}` : `memory from ${size.memorySource}, CPUs from ${size.cpuSource}`;
  const given = known ? `${Number.isFinite(size.memMiB) ? sizeText(size.memMiB) : "memory not known"} and ${cpus(size.cpuCenti)} a job` : "not known: its settings could not be read";
  const suggested = suggestedText(s, cpus);
  const notRead = p.sizingReadInPart === true ? hostsNotRead(v) : [];
  // An agent's copy holds none of the worker's sentences, and `true` where one stood: a flag is no sentence to draw.
  const more = [memoryWords(s?.words?.memoryHeld), s?.words?.memoryFact, s?.words?.cpuFact, memoryWords(s?.words?.refusal), s?.words?.memoryCeiling].filter((words) => typeof words === "string" && words !== "");
  const action = changesOffered(v) ? s?.action ?? null : null;
  return card({
    title: "Job size", sub: "peak memory a run, last 30 days",
    body: html`${props([["Given", given, from], ["Suggested", suggested]])}${projectSizingChart(p)}${s ? html`${verdict("Memory", s.memory, s.words?.memory)}${verdict("CPUs", s.cpu, s.words?.cpu)}${more.map((words) => note(words.charAt(0).toUpperCase() + words.slice(1)))}` : note("No size suggestion could be read.")}${p.sizingUnreadable ? note("The measurements or scoped limits could not be read completely.") : null}${p.sizingReadInPart === true ? note(notRead.length === 0 ? PROJECT_SIZING_PART : `${PROJECT_SIZING_PART} Not read: ${listed(notRead)}.`) : null}${note(action === null ? "Measured inside the jobs, so it advises." : action.row === null ? `Measured inside the jobs, so it advises. Adds a scoped-limits row for project:${p.id}.` : `Measured inside the jobs, so it advises. Applies to scoped-limits row ${action.row}, project:${p.id}.`)}${action === null ? null : html`${acts(ui.actForm({ action: action.action, hidden: [...(action.index === undefined ? [] : [["index", action.index, "int"]]), ["limit", JSON.stringify(action.limit), "json"]], label: "Preview this size", icon: "eye" }))}${foldHtml("The same change as a call", html`<div class="cmd"><code>${sizeCallText(action)}</code><button class="btn btn--sm" type="button" data-copy hidden>Copy</button></div>${note("For the admin tools, which ask for a Confirm of their own.")}`, { sub: `dispatch_${action.action.replace("-", "_")}` })}`}`,
  });
}
