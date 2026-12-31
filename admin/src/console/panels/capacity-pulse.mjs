/**
 * Spend, Capacity (issues #1361 and #1716), behind the lines of the WorkSpendCapacityCalm card: how busy each machine was, hour by hour, over the
 * capacity report's own checked numbers and geometry. Time nobody recorded is "no data", never idle.
 */
import { INSIGHTS_CAPACITY_JOBS_ONLY, layoutCapacityChart, normCapacity } from "../../capacity-chart.mjs";
import { busyIdleText, durationText, milliText, shareText } from "@edgehero/pi-dispatch/capacity-cli";
import { VENUE_LABEL } from "../../words.mjs";
import { html } from "../html.mjs";
import * as ui from "../kit.mjs";
import { HOSTS_UNREAD, HOSTS_UNREAD_TEXT, plural } from "./common.mjs";
import { LEFT_OUT_TEXT } from "./machine-parts.mjs";
import { NOT_KNOWN, card, dayName, facts, note, say, stateTiles, stats, table, wholeTime } from "./spend-parts.mjs";

const payload = (v) => v.data?.insights?.capacity;
const valid = (n) => Number.isFinite(n) && n >= 0;
const list = (x) => (Array.isArray(x) ? x : []);
const percent = (n) => (valid(n) ? `${Math.round(n) / 10}%` : NOT_KNOWN);
export const capacityWait = (ms) => (ms < 1000 ? `${Math.round(ms)}ms` : ms < 60_000 ? `${Math.round(ms / 100) / 10}s` : ms < 3_600_000 ? `${Math.round(ms / 6000) / 10}m` : `${Math.round(ms / 360_000) / 10}h`);
/** The report's words without the name their row already has: "memory 12% of ..." under Memory promised. */
const bare = (text) => (text === null ? NOT_KNOWN : text.replace(/^(memory|CPU) /, ""));
const number = (n) => Math.round(n * 100) / 100;

/**
 * A machine's words from its own hours, for an agent (issue #1759): its copy leaves the words out and keeps the hours and each project's time,
 * so they are worked out as the worker does (capacity-cli `hostFacts`). Null where no hour of it was covered.
 * How long it was full is known, as the worker has it, once the slots of any hour are.
 */
function factsOfHours(raw, host, window) {
  const sum = (of) => host.buckets.reduce((n, b) => n + of(b), 0), covered = sum((b) => b.coveredMs), missing = window.toMs - window.fromMs - covered;
  if (covered === 0) return null;
  const own = list(raw.hosts).find((h) => h?.name === host.name)?.projectMs;
  return {
    ...busyIdleText(sum((b) => b.busyMs), covered), missing: missing > 0 ? shareText(missing, missing + covered) : null, avg: milliText(Math.round(sum((b) => (b.avgMilli ?? 0) * b.coveredMs) / covered)),
    slots: host.slots, peak: Math.max(...host.buckets.map((b) => b.peak)), full: host.buckets.some((b) => b.coveredMs > 0 && b.fullMs !== null) ? shareText(sum((b) => b.fullMs ?? 0), covered) : null,
    projects: list(own).filter((p) => valid(p?.runMs)).map((p) => `${p.others !== undefined ? plural(p.others, "other") : p.project ?? "(no project)"} ${durationText(p.runMs)}`),
  };
}
/** The report as the page draws it, for its reader: Spend's own, or the one a machine's page read (issue #1801). */
export const capacityOf = (v, raw = v.data?.insights?.capacity) => normCapacity(raw, v.role === "agent" ? { factsOf: (host, window) => factsOfHours(raw, host, window) } : {});

/**
 * How many machines the report weighs. With the registry unread (`venuesUnreadable`, issue #962) it holds only those the run records
 * name: none is "not known", never "0 machines", and some is a count of the records' own, said so.
 */
export function capacityHostsText(c) {
  if (c?.hostCount == null) return null;
  if (c.venuesUnreadable !== true) return plural(c.hostCount, "machine");
  return c.hostCount > 0 ? `${plural(c.hostCount, "machine")} the run records name; the machines themselves could not be read` : `how many machines is ${HOSTS_UNREAD}`;
}
/**
 * Residents' share of memory (issue #1136): what the live machines' workers say their residents reserve, taken off each machine's
 * budget before any job is admitted. Said only where one reserves something; a registry read in part says it is of those read.
 */
export function residentsShare(c) {
  const r = c?.residentsShare;
  const n = (x) => Number.isSafeInteger(x) && x >= 0;
  if (!r || !n(r.count) || r.count === 0 || !n(r.memMiB)) return null;
  const share = !n(r.budgetMemMiB) || r.budgetMemMiB + r.memMiB === 0 ? null : Math.round((r.memMiB / (r.budgetMemMiB + r.memMiB)) * 1000) / 10;
  return `${plural(r.count, "always-on automation")} ${r.count === 1 ? "reserves" : "reserve"} ${Math.round((r.memMiB / 1024) * 100) / 100} GiB${share === null ? "" : `, ${share}% of the memory on ${r.hosts === 1 ? "its machine" : "their machines"}`}, before any job is admitted${r.readInPart ? "; of the machines read" : ""}.`;
}
export function capacityTop(v) {
  const raw = payload(v);
  const c = capacityOf(v);
  if (!c || c.unreachable) return card("In numbers", say("The capacity report could not be read, so nothing is drawn and nothing reads as idle. The other views still work."));
  if (c.noTime) return card("In numbers", say(html`No time in this range yet. It starts ${wholeTime(c.fromMs)}.`));
  const f = raw.fleet ?? {};
  const w = f.waits;
  // A peak of none over machines nobody read is not a quiet fleet (issue #962); one the records do show is still theirs.
  const peakUnread = raw.venuesUnreadable === true && !(f.peak > 0);
  const slots = valid(raw.totalSlots) ? raw.totalSlots : null;
  const rows = c.hosts.map((h) => [html`<b>${h.name}</b>`, h.facts?.busy ?? "", h.facts?.idle ?? "", h.facts ? h.facts.missing ?? "" : "all of it"]);
  return card("In numbers", html`${stats([
    ["Busy", percent(f.busyPerMille), html`of slot time${capacityHostsText(raw) === null ? "" : `; ${capacityHostsText(raw)}`}`],
    ["Peak", peakUnread || !valid(f.peak) ? NOT_KNOWN : `${raw.venuesUnreadable === true ? "≥" : ""}${f.peak}${slots === null ? "" : ` of ${slots}`}`, peakUnread ? HOSTS_UNREAD_TEXT : valid(f.peakAtMs) ? html`jobs at once, ${wholeTime(f.peakAtMs)}` : "jobs at once"],
    ["Wait for a slot", valid(w?.p50Ms) ? capacityWait(w.p50Ms) : valid(w?.p95Ms) ? capacityWait(w.p95Ms) : "no run says", valid(w?.p95Ms) ? `${valid(w?.p50Ms) ? "median; " : ""}p95 ${capacityWait(w.p95Ms)}` : null],
    ["Memory promised", percent(f.promisedMemPerMille), valid(f.busiestHourMs) ? html`at the busiest hour, ${wholeTime(f.busiestHourMs)}` : "at the busiest hour"],
  ])}${f.incomplete ? note("Some of its history is missing, so these are not of the whole range. Missing time is no data, never idle.") : null}${rows.length === 0 ? say(`${c.noRun.charAt(0).toUpperCase()}${c.noRun.slice(1)}.`) : table("How busy each machine was", ["Machine", ["Busy", "num"], ["Idle", "num"], ["No data", "num"]], rows)}${residentsShare(raw) === null ? null : note(residentsShare(raw))}${note(`${INSIGHTS_CAPACITY_JOBS_ONLY} Busy and idle are of the time with data, no data is of the whole range.`)}`);
}

/**
 * One host's chart, drawn against `now`: the instant the report was assembled at (the payload's `nowMs`, issue #1073),
 * the end of the window its buckets were read over. Not the page's own instant: one read before the assembly's drew a
 * bar whose window ends after it with part of the bar missing (a first load after a start showed it), and a cached
 * report is up to its window older than the page, whose axis then ran past what was read and drew that time as no data.
 */
function chart(host, c, now) {
  const lay = layoutCapacityChart(host, { ...c.window, nowMs: now, width: 1000, height: 144 });
  const x = (value) => `${number(value / lay.width * 100)}%`;
  const bottom = lay.plot.y + lay.plot.h;
  const when = (ms) => new Date(ms).toISOString().slice(0, 16).replace("T", " ") + " UTC";
  const labels = [];
  const span = c.window.toMs - c.window.fromMs;
  const step = span <= 86_400_000 ? 4 * 3_600_000 : Math.ceil(span / 86_400_000 / 7) * 86_400_000;
  for (let at = Math.ceil(c.window.fromMs / step) * step; at < c.window.toMs; at += step) {
    const date = new Date(at);
    const clock = date.toISOString().slice(11, 16);
    // The browser writes both again in the reader's own zone (`data-axis-at`, script.mjs), as it does every time beside the chart.
    const hour = (cls) => html`<tspan${cls ? html` class="${cls}"` : null} data-axis-at="${at}" data-axis="hour">${clock}</tspan>`;
    labels.push({ x: lay.plot.x + (at - c.window.fromMs) / (c.window.toMs - c.window.fromMs) * lay.plot.w, text: span <= 86_400_000 ? hour(null) : html`<tspan data-axis-at="${at}" data-axis="day">${dayName(date.toISOString().slice(0, 10))}</tspan><tspan class="sp-w"> </tspan>${hour("sp-w")}` });
  }
  return html`<svg class="cp-chart" height="${lay.height + CHART_WORDS}" role="img" aria-label="Jobs at once on ${host.name}"><g transform="translate(0 ${CHART_WORDS})">
    ${labels.map((l) => html`<line class="cp-grid" x1="${x(l.x)}" x2="${x(l.x)}" y1="${lay.plot.y}" y2="${bottom}"></line>`)}
    ${lay.gaps.map((gap) => {
      const lines = [];
      for (let start = gap.x - lay.plot.h; start < gap.x + gap.w; start += 8) {
        const lo = Math.max(0, gap.x - start), hi = Math.min(lay.plot.h, gap.x + gap.w - start);
        if (hi > lo) lines.push(html`<line class="cp-hatch" x1="${x(start + lo)}" x2="${x(start + hi)}" y1="${bottom - lo}" y2="${bottom - hi}"></line>`);
      }
      return html`<g><title>${when(gap.fromMs)} to ${when(gap.toMs)}: no data, neither busy nor idle</title><rect class="cp-nd-bg" x="${x(gap.x)}" y="${lay.plot.y}" width="${x(gap.w)}" height="${lay.plot.h}"></rect>${lines}</g>`;
    })}
    ${lay.bars.map((bar) => html`<g><title>${when(bar.bucket.fromMs)}: average ${(bar.bucket.avgMilli ?? 0) / 1000}, at most ${plural(bar.bucket.peak ?? 0, "job")}${bar.partial ? "; part has no data" : ""}</title><rect x="${x(bar.x)}" y="${lay.plot.y}" width="${x(bar.w)}" height="${lay.plot.h}" fill="transparent"></rect>${bar.h > 0 ? html`<rect class="cp-bar" x="${x(bar.x)}" y="${number(bar.y)}" width="${x(Math.max(0.5, bar.w - 0.5))}" height="${number(bar.h)}"></rect>` : null}${bar.peakY !== null ? html`<rect class="cp-peak" x="${x(bar.x)}" y="${number(bar.peakY - 1)}" width="${x(Math.max(0.5, bar.w - 0.5))}" height="2"></rect>` : null}</g>`)}
    ${lay.limit ? html`<line class="cp-slots" x1="${x(lay.plot.x)}" x2="${x(lay.plot.x + lay.plot.w)}" y1="${number(lay.limit.y)}" y2="${number(lay.limit.y)}"></line><text class="cp-ll" x="${x(lay.plot.x)}" y="${number(lay.limit.y - 5)}">${lay.limit.label}</text>` : null}
    <line class="cp-base" x1="${x(lay.plot.x)}" x2="${x(lay.plot.x + lay.plot.w)}" y1="${bottom}" y2="${bottom}"></line>
    <line class="cp-now" x1="${x(lay.plot.x + lay.plot.w)}" x2="${x(lay.plot.x + lay.plot.w)}" y1="${lay.plot.y}" y2="${bottom}"></line>
    <text class="cp-ll cp-ll--now" x="${x(lay.plot.x + lay.plot.w)}" y="${lay.plot.y - 5}" text-anchor="end">now</text>
    ${labels.map((l) => html`<text class="cp-d" x="${x(l.x)}" y="${lay.height - 2}" text-anchor="middle">${l.text}</text>`)}
  </g></svg>`;
}

/** The room over the plot for "2 slots" and "now", so the line of a machine with every slot busy runs under them and not through. */
const CHART_WORDS = 14;
const PANEL_IDS = new Set(["hosts", "key", "coverage", "states"]);
export function capacityHosts(v) {
  const raw = payload(v);
  const c = capacityOf(v);
  if (!c || c.unreachable || c.noTime) return html``;
  const now = Number.isFinite(v.data?.insights?.nowMs) ? v.data.insights.nowMs : v.now;
  const drawn = c.hosts.map((host) => {
    const own = raw.hosts?.find((h) => h.name === host.name);
    const venues = (Array.isArray(own?.venues) ? own.venues : []).filter((s) => typeof s === "string" && /^[a-z][a-z0-9-]{0,63}$/.test(s)).slice(0, 16).map((s) => VENUE_LABEL[s] ?? s);
    const f = host.facts;
    const sub = `${venues.length > 0 ? venues.join(", ") : "venues not known"}, ${host.slots === null ? "slots not known" : plural(host.slots, "slot")}`;
    const body = html`${f ? null : say(host.notShared ?? (host.state === "not-shared" ? "Its history is not here." : "No history here."))}${chart(host, c, now)}${f ? facts([
      ["Jobs at once", `average ${f.avg}, peak ${f.peak}${f.slots === null ? "" : ` of ${f.slots}`}`], ["All slots busy", f.full === null ? NOT_KNOWN : `${f.full} of the time`], ...(host.fromHours === true ? [["Memory, CPU and waits", LEFT_OUT_TEXT]] : [["Memory promised", bare(f.memory)], ["CPU promised", bare(f.cpu)],
      ["CPU used", f.cpuUsed ?? NOT_KNOWN], ["Wait for a slot", f.wait ?? "no run says"]]), ["By project", f.projects.length > 0 ? f.projects.join(", ") : "no project"],
    ]) : null}${host.truncated ? ui.banner({ status: "attention", sm: true, title: "Its history is cut", body: html`It starts ${wholeTime(host.fromMs)}. The time before is drawn as no data, never as idle.` }) : null}${(host.caveats ?? []).map((text) => note(text))}${host.notes ? note(host.notes) : null}`;
    return html`<div${PANEL_IDS.has(host.name) ? null : html` id="p-cap-${host.name}"`}>${card(host.name, body, { sub })}</div>`;
  });
  const left = c.notDrawn ?? {};
  const names = (raw.hosts ?? []).filter((h) => !c.hosts.some((x) => x.name === h.name) && /^[A-Za-z0-9._-]{1,64}$/.test(h.name)).map((h) => h.name);
  const more = [
    (left.numbers ?? 0) + (left.empty ?? 0) + (left["not-shared"] ?? 0) > 0 ? `Machines past the first 20 are not drawn: ${names.join(", ")}.` : null,
    left.unnamed ? `${left.unnamed} not drawn: not a worker's name.` : null,
    left.repeated ? `${plural(left.repeated, "name")} the report holds twice ${left.repeated === 1 ? "is" : "are"} not drawn.` : null,
  ].filter(Boolean);
  return html`<div class="wf-stack">${drawn}${more.map((m) => note(m))}</div>`;
}

export const capacityKey = () => card("How to read the chart", html`<ul class="cp-key">${[
  [html`<rect class="cp-bar" x="4" y="1" width="12" height="14" rx="2"></rect>`, "Jobs at once, on average"], [html`<rect class="cp-peak" x="4" y="7" width="12" height="2"></rect>`, "The most at once"],
  [html`<line class="cp-slots" x1="0" x2="22" y1="8" y2="8"></line>`, "Its slots"], [html`<rect class="cp-nd-bg" width="22" height="16"></rect><line class="cp-hatch" x1="2" x2="14" y1="16" y2="0"></line>`, "No data: neither busy nor idle"],
  [html`<line class="cp-base" x1="0" x2="22" y1="15" y2="15"></line>`, "Empty: idle, no job had a slot"],
].map(([mark, words]) => html`<li><svg width="22" height="16" aria-hidden="true">${mark}</svg><span>${words}</span></li>`)}</ul><p class="wf-sys__l" data-axis-zone>The hours under a chart are UTC.</p>`);
export function capacityCoverage(v) {
  const c = payload(v);
  if (!c || c.unreachable || c.noTime) return html``;
  const fields = [["Runs counted", "used"], ["Refused before a slot", "refusedBeforeSlot"], ["Retried", "retried"], ["Without a size", "withoutSize"], ["Running now", "running"], ["Live runs not counted", "liveNotCounted"]];
  return card("What it counts", html`${c.coverageCounts ? facts(fields.map(([label, key]) => [label, c.coverageCounts[key] ?? NOT_KNOWN])) : note("This report does not say what it counted.")}${(Array.isArray(c.coverage) ? c.coverage : []).map((text) => note(text))}`);
}
/** Only what is true now and hides something: the report, or the machines behind it, not read. */
export function capacityStates(v) {
  const raw = payload(v);
  const tiles = raw && !raw.unreachable && !raw.noTime ? [
    ...(raw.venuesUnreadable ? [["fix", "The machines were not read", "How many slots there are is not known; the hours of the records stand."]] : []),
    ...(raw.venuesReadInPart ? [["fix", "Some machines were not read", "Their venues and slots are not known; the hours of the records stand."]] : []),
  ] : [];
  return tiles.length === 0 ? html`` : card("What is missing here", stateTiles(tiles));
}
