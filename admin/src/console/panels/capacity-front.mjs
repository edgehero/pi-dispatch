/**
 * Spend, Capacity (issues #1361 and #1716, the WorkSpendCapacityCalm card): is there room, each machine in time, what jobs keep beside what
 * they use, and who used it. The same report as the parts behind it (capacity-pulse.mjs). Time nobody recorded is no data, never idle.
 */
import { normCapacity } from "../../capacity-chart.mjs";
import { hrefOf } from "../addresses.mjs";
import { html } from "../html.mjs";
import * as ui from "../kit.mjs";
import { capacityHostsText, capacityWait } from "./capacity-pulse.mjs";
import { HOSTS_UNREAD_TEXT, changesOffered, plural } from "./common.mjs";
import { moreLink } from "./fleet-parts.mjs";
import { NOT_KNOWN, acts, card, note, payload, ptag, rangeOf, rangeShort, say, wholeTime } from "./spend-parts.mjs";

const HOUR = 3_600_000;
const report = (v) => payload(v)?.capacity;
/** The report as the page may draw it, or null where it was not read or has no time yet. */
function drawnOf(v) {
  const raw = report(v), c = normCapacity(raw);
  return !c || c.unreachable || c.noTime ? null : { raw, c };
}
const known = (n) => Number.isFinite(n) && n >= 0;
/** A share in whole percents. A little is never drawn as none. */
const percent = (share) => (share > 0 && share < 0.01 ? "<1%" : `${Math.round(share * 100)}%`);
const endLink = (words, href) => html`<a class="link" href="${href}">${words}</a>`;

/** From here on there is no more than a slot or two left most of the time, and a job may wait for one. */
const NEARLY_FULL = 0.8;
/** Half the jobs waiting this long for a slot is no room, however idle the nights are. */
const LONG_WAIT_MS = 10 * 60_000;
/** The page's own answer. */
function roomTitle(busy, p50) {
  if (known(p50) && p50 >= LONG_WAIT_MS) return "Jobs wait for a slot";
  if (busy === null) return "Not known if there is room";
  return busy >= NEARLY_FULL ? "Almost no room" : "There is room";
}

/** `p-wcpc-top`: whether there is room, the moment most ran at once, and how long a job waits for a slot. */
export function capacityRoom(v) {
  const raw = report(v), c = normCapacity(raw);
  const title = "Is there room?";
  if (!c || c.unreachable) return card(title, say("The capacity report could not be read, so nothing is drawn and nothing reads as idle. The other views still work."));
  if (c.noTime) return card(title, say(html`No time in this range yet. It starts ${wholeTime(c.fromMs)}.`));
  const f = raw.fleet ?? {}, w = f.waits ?? {};
  const busy = known(f.busyPerMille) && c.hosts.length > 0 ? f.busyPerMille / 1000 : null;
  const slots = known(raw.totalSlots) && raw.totalSlots > 0 ? raw.totalSlots : null;
  const unread = raw.venuesUnreadable === true;
  // A peak of none over machines nobody read is not a quiet fleet (issue #962); one the records do show is still theirs.
  const peak = known(f.peak) && !(unread && f.peak === 0) ? f.peak : null;
  const at = known(f.peakAtMs) ? html`, ${wholeTime(f.peakAtMs)}` : null;
  const most = peak === null ? HOSTS_UNREAD_TEXT : peak === 0 ? "No job ran." : slots !== null && peak >= slots ? html`All ${slots} were in use at once${at}.` : html`At most ${peak}${slots === null ? "" : ` of ${slots}`} ran at once${at}.`;
  const used = raw.coverageCounts?.used;
  const nums = [
    known(w.p50Ms) ? html`<span><b>${capacityWait(w.p50Ms)}</b> or less to start, for half the jobs</span>` : null,
    known(w.p95Ms) ? html`<span><b>${capacityWait(w.p95Ms)}</b> or less, for 19 in 20</span>` : null,
    Number.isSafeInteger(used) ? html`<span><b>${used}</b> ${used === 1 ? "run" : "runs"}</span>` : null,
  ].filter((x) => x !== null);
  return card(roomTitle(busy, w.p50Ms), html`<p class="pg-say">${busy === null ? "How much of your slots was in use is not known." : `${percent(busy)} of your slots were in use.`} ${most}</p>${nums.length === 0 ? null : html`<p class="sp-n">${nums}</p>`}${f.incomplete ? note("Some history is missing, so this is of the time that has data. Missing time is never idle.") : null}`, { sub: rangeShort(v) });
}

/** The bars of a machine: this many at most, whatever the range, so an hour here is four of a week. */
const BARS_MAX = 45;
const TALL = 44;
/** A machine's buckets joined to `BARS_MAX` bars at most: `[{ fromMs, toMs, share, avg, peak, full }]`, `share` the part of it that has data. */
export function capacityBars(host, window, now) {
  const { fromMs, toMs, bucketMs } = window, end = known(now) && now > fromMs ? Math.min(now, toMs) : toMs;
  const all = Math.max(1, Math.ceil((end - fromMs) / bucketMs)), per = Math.ceil(all / BARS_MAX);
  const out = [];
  for (let i = 0; i < all; i += per) {
    const from = fromMs + i * bucketMs, to = Math.min(end, from + per * bucketMs);
    const mine = host.buckets.filter((b) => b.fromMs >= from && b.fromMs < to && b.coveredMs > 0);
    const covered = mine.reduce((n, b) => n + b.coveredMs, 0);
    out.push({
      fromMs: from, toMs: to, share: Math.min(1, covered / (to - from)), avg: covered === 0 ? null : mine.reduce((n, b) => n + ((b.avgMilli ?? 0) / 1000) * b.coveredMs, 0) / covered,
      peak: mine.reduce((n, b) => Math.max(n, b.peak), 0), full: mine.some((b) => (b.fullMs ?? 0) > 0),
    });
  }
  return out;
}
/** The share of its slots a machine's jobs took, over the time that has data, or null where its slots or its history are not known. */
export function slotShare(host) {
  const covered = host.buckets.reduce((n, b) => n + b.coveredMs, 0);
  if (host.slots === null || covered === 0) return null;
  return Math.min(1, host.buckets.reduce((n, b) => n + ((b.avgMilli ?? 0) / 1000) * b.coveredMs, 0) / covered / host.slots);
}
const utc = (ms) => `${new Date(ms).toISOString().slice(0, 16).replace("T", " ")} UTC`;
function machineRow(host, window, now, range) {
  const bars = capacityBars(host, window, now), n = bars.length;
  const top = Math.max(host.slots ?? 0, 1, ...(host.slots === null ? bars.map((b) => b.avg ?? 0) : []));
  const x = (at) => `${ui.svgNum((at / n) * 100, 0, 100, 2)}%`;
  const share = slotShare(host), full = host.facts?.full ?? null;
  const right = host.state === "not-shared" ? ["Not known", "its history is not here"] : host.state === "empty" ? ["No data", "no history here"]
    : share === null ? [`${host.facts.avg}`, "jobs at once, its slots are not known"] : [percent(share), full === null ? "how often full is not known" : `full ${full} of the time`];
  return html`<li><a href="#p-cap-${host.name}"><span><b>${host.name}</b><small>${host.slots === null ? "slots not known" : plural(host.slots, "slot")}</small></span><svg height="46" width="100%" role="img" aria-label="${host.name}, ${range}: ${right.join(", ")}">${host.slots === null ? null : html`<line x1="0" x2="100%" y1=".75" y2=".75"/>`}${bars.map((b, i) => {
    const gone = 1 - b.share, h = b.avg === null ? 0 : Math.max(b.avg > 0 ? 1 : 0, Math.min(1, b.avg / top) * TALL);
    const words = `${utc(b.fromMs)}: ${b.avg === null ? "no data" : `${Math.round(b.avg * 100) / 100} at once, at most ${b.peak}${b.full ? ", every slot in use for a part of it" : ""}${gone > 0.001 ? "; part has no data" : ""}`}`;
    return html`<g><title>${words}</title>${gone > 0.001 ? html`<rect class="cp-no" x="${x(i + 0.1)}" width="${x(gone * 0.8)}" y="2" height="${TALL}" rx="2"/>` : null}${h > 0 ? html`<rect class="cp-b${b.full ? " cp-b--f" : ""}" x="${x(i + 0.1 + gone * 0.8)}" width="${x(b.share * 0.8)}" y="${ui.svgNum(TALL + 2 - h, 0, TALL + 2, 1)}" height="${ui.svgNum(h, 0, TALL, 1)}" rx="2"/>` : null}</g>`;
  })}</svg><span class="cp-r"><b>${right[0]}</b><small>${right[1]}</small></span></a></li>`;
}
const AGO = Object.freeze({ "24h": "24 hours ago", "7d": "7 days ago", "30d": "30 days ago", "90d": "90 days ago", mtd: "the 1st" });
/** The most machines the page draws before a line has the others. */
const ROWS = 8;
/** `p-wcpc-each`: a line for each machine, how many of its slots were in use through the range. */
export function capacityEach(v) {
  const got = drawnOf(v);
  if (got === null) return html``;
  const { raw, c } = got, end = endLink("In numbers", "#p-wcpc-sum"), title = "Each machine";
  if (c.hosts.length === 0) return card(title, say(`${c.noRun.charAt(0).toUpperCase()}${c.noRun.slice(1)}.`), { end });
  const now = known(payload(v).nowMs) ? payload(v).nowMs : v.now;
  const machines = raw.venuesUnreadable === true ? capacityHostsText(raw) : null;
  return card(title, html`<ul class="cp">${c.hosts.slice(0, ROWS).map((h) => machineRow(h, c.window, now, rangeShort(v)))}</ul><p class="hx cp-x"><span>${AGO[rangeOf(v)]}</span><span>now</span></p><p class="sl-k"><span><i class="cp-k1"></i>jobs at once</span><span><i class="cp-k2"></i>every slot in use, for a part of it</span><span><i class="cp-k3"></i>no data</span></p>${moreLink(c.hosts.length - ROWS, "#p-wcpc-hosts")}${machines === null ? null : note(`${machines.charAt(0).toUpperCase()}${machines.slice(1)}.`)}`, { end });
}

const amount = (n, unit) => (n > 0 && n / unit < 0.05 ? "<0.1" : `${Math.round((n / unit) * 10) / 10}`);
/** `p-wcpc-size`: what the jobs of one machine kept beside what they used, of the one that kept most of its CPU, or else of its memory. */
export function capacityKept(v) {
  const got = drawnOf(v);
  if (got === null) return html``;
  const rows = (got.raw.hosts ?? []).filter((h) => got.c.hosts.some((x) => x.name === h.name) && h.kept && (h.kept.cpuCenti || h.kept.memMiB));
  const share = (x) => (x ? x.value / x.of : -1);
  const h = rows.sort((a, b) => share(b.kept.cpuCenti) - share(a.kept.cpuCenti) || share(b.kept.memMiB) - share(a.kept.memMiB))[0];
  // The size a job gets where neither its automation nor its project has one of its own is the machine's, and an operator's to change.
  const way = (key) => (v.role !== "operator" || !changesOffered(v) ? null : endLink("Change what a job gets", `${hrefOf("settings-defaults", { ...(h === undefined ? {} : { host: h.name }), change: key })}#p-wdfc-xchange`));
  if (h === undefined) return card("What jobs keep", note("Not known: no machine here says what its jobs may take."), { end: way("PI_JOB_MEMORY") });
  const { cpuCenti, usedCpuCenti, memMiB } = h.kept;
  const row = (label, small, x, unit, word) => (x === null ? null : html`<div class="meterrow"><span class="meterrow__l">${label}${small === null ? null : html`<small>${small}</small>`}</span>${ui.meter({ value: x.value, max: x.of, label: `${label} on ${h.name}`, status: "ok" })}<span class="meterrow__v"><b>${amount(x.value, unit)}</b> / ${amount(x.of, unit)} ${word}</span></div>`);
  const more = cpuCenti !== null && usedCpuCenti !== null && cpuCenti.value > usedCpuCenti.value;
  return card(more ? "Jobs keep more than they use" : "What jobs keep", html`${row("CPU kept", `on ${h.name}`, cpuCenti, 100, "cores")}${row("CPU used", null, usedCpuCenti, 100, "cores")}${row("Memory kept", cpuCenti === null ? `on ${h.name}` : null, memMiB, 1024, "GiB")}${note(`On average. What one job keeps, no other job can use.${usedCpuCenti === null ? " How much CPU they used is not recorded." : ""}`)}`, { end: way(cpuCenti === null ? "PI_JOB_MEMORY" : "PI_JOB_CPUS") });
}

const WHO = 6;
/** `p-wcpc-who`: the hours jobs worked, by project, over every machine, the most first. */
export function capacityWho(v) {
  const got = drawnOf(v);
  if (got === null) return html``;
  const by = new Map();
  let others = 0, rest = 0;
  for (const h of got.raw.hosts ?? []) for (const row of Array.isArray(h.projectMs) ? h.projectMs : []) {
    if (!known(row.runMs)) continue;
    if (row.others !== undefined) { others = Math.max(others, row.others); rest += row.runMs; } else by.set(row.project, (by.get(row.project) ?? 0) + row.runMs);
  }
  const all = [...by.values()].reduce((a, b) => a + b, 0) + rest;
  const title = "Who used it";
  if (all === 0) return card(title, note(got.c.hosts.some((h) => h.state === "numbers") ? "No job ran in this range." : "Not known: no machine's history is here."));
  const rows = [...by].sort((a, b) => b[1] - a[1]);
  // The report names each machine's first five, so what is behind them is of more than one project and has no name here.
  const cut = rows.slice(WHO), left = rest + cut.reduce((n, [, ms]) => n + ms, 0);
  const shown = [...rows.slice(0, WHO).map(([id, ms]) => [id === null ? "no project" : ptag(v, id), ms]), ...(left > 0 ? [[cut.length > 0 || others === 0 ? "others" : plural(others, "other"), left]] : [])];
  const most = Math.max(...shown.map(([, ms]) => ms));
  return card(title, html`<ul class="hb">${shown.map(([name, ms]) => html`<li>${typeof name === "string" ? html`<span>${name}</span>` : name}<svg height="14" width="100%" aria-hidden="true"><rect width="${ui.svgNum((ms / most) * 100, 0, 100, 1)}%" height="14" rx="4"/></svg><b>${percent(ms / all)}</b></li>`)}</ul>`, { sub: "hours of work" });
}

/** `p-wcpc-rest`: what is counted, how the chart reads, and what always-on automations keep. */
export function capacityRest(v) {
  const got = drawnOf(v);
  if (got === null) return html``;
  const n = got.raw.coverageCounts, r = got.raw.residentsShare;
  const never = n?.refusedBeforeSlot;
  return card(ui.REST_TITLE, ui.ways([
    { icon: "info", title: "What it counts", small: !Number.isSafeInteger(n?.used) ? "not said" : `${plural(n.used, "run")}${never > 0 ? `, and ${never} that never started` : ""}`, href: "#p-wcpc-count" },
    { icon: "eye", title: "How to read the chart", small: null, href: "#p-wcpc-key" },
    r?.count > 0 && known(r.memMiB) ? { icon: "rerun", title: `${plural(r.count, "always-on automation")} ${r.count === 1 ? "keeps" : "keep"} ${amount(r.memMiB, 1024)} GiB`, small: `on ${plural(r.hosts, "machine")}, all day${r.readInPart ? "; of the machines read" : ""}`, href: hrefOf("residents") } : null,
  ]));
}
