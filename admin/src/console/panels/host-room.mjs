/**
 * What a machine has and what is left of it (issue #1715, the WorkHostCalm card): its room and its last seven days, each short on the page
 * (`hostRoomShort`, `hostWeekShort`) and whole one press behind it (`hostRoom`, `hostWeek`). Its disk is in `host-disk.mjs`.
 *
 * ROOM IS THE MACHINE'S OWN COUNT. The whole of its budget and what is promised come from its row; what the promise is made of (jobs,
 * sandboxes that wait paused, leftovers) from the row's list of jobs, and only where that list is whole. An always-on automation's share
 * is off the budget before any of it. THE WEEK is the seven-day fold Spend draws (`insights-assembly.mjs`), read once a page load; its
 * hours are drawn here in blocks of six, and an hour with no history is neither busy nor idle.
 */
import { durationText } from "@edgehero/pi-dispatch/capacity-cli";
import { projectBudgetRow } from "@edgehero/pi-dispatch/host-budget";
import { hrefOf } from "../addresses.mjs";
import { html } from "../html.mjs";
import * as ui from "../kit.mjs";
import { props, wfCard } from "./automation-page.mjs";
import { BEAT_FRESH_MS, ageText, beatAgeOf, plural, rowLastSeen, utcText, waitingFloor, waitingOf } from "./common.mjs";
import { capacityOf } from "./capacity-pulse.mjs";
import { budgetRow } from "./fleet.mjs";
import { list, moreLink, note, operatorOf, runLink, tableOf } from "./fleet-parts.mjs";
import { ptagHtml } from "./frame.mjs";
import { LEFT_OUT_TEXT, fold, line, machineOf, nameOf, notSaid, says, settingsHref } from "./machine-parts.mjs";
import { hostResidentsFact } from "./residents.mjs";

const num = (n) => (n !== null && n !== undefined && n !== "" && Number.isFinite(Number(n)) ? Number(n) : null);
const round = (n) => Math.round(n * 10) / 10;
const stat = (words, value, small) => html`<div class="wf-stat"><span>${words}</span><b>${value}</b><small>${small}</small></div>`;

// ---- room --------------------------------------------------------------------------------------------------------------------

const DIMENSIONS = Object.freeze({
  memory: { words: "Memory", budget: "budgetMemMiB", used: "usedMemMiB", held: "heldMemMiB", of: "m", by: 1024, text: (n) => `${round(n)} GiB`, mode: "memMode", total: "memTotalMiB", reserve: "memReserveMiB" },
  cpu: { words: "CPU", budget: "budgetCpuCenti", used: "usedCpuCenti", held: "heldCpuCenti", of: "c", by: 100, text: (n) => plural(round(n), "core"), mode: "cpuMode", total: "cpuTotalCenti", reserve: "cpuReserveCenti" },
});
/** The same in short, beside the field that changes it: `auto: 24 GiB`, `24 GiB, set by hand`, `off`. */
export function budgetNowText(h, key) {
  const d = DIMENSIONS[key];
  const mode = h.budgetFrom?.[d.mode] ?? null, budget = num(h[d.budget]);
  if (h[d.budget] === "off" || mode === "off") return "off";
  if (budget === null || budget <= 0) return mode === "auto" ? "auto" : "not published";
  const at = d.text(budget / d.by);
  return mode === "auto" ? `auto: ${at}` : mode === "value" ? `${at}, set by hand` : at;
}
/** How one budget is set: `auto: 28 GiB here, less 4 GiB for the machine`, by hand, or off; what the row does not say is said as that. */
export function budgetSetText(h, key, none = "not published") {
  const d = DIMENSIONS[key];
  const mode = h.budgetFrom?.[d.mode] ?? null;
  const budget = num(h[d.budget]);
  if (h[d.budget] === "off" || mode === "off") return "off";
  const at = budget === null || budget <= 0 ? null : d.text(budget / d.by);
  if (mode === "auto") { const [total, reserve] = [num(h.budgetFrom[d.total]), num(h.budgetFrom[d.reserve])]; return total === null || reserve === null ? `auto${at === null ? "" : `: ${at}`}` : `auto: ${d.text(total / d.by)} here, less ${d.text(reserve / d.by)} for the machine`; }
  if (mode === "value") return `set by hand${at === null ? "" : `: ${at}`}`;
  return at === null ? none : `${at}; how it was set is ${none}`;
}
const RESERVE_TEXT = Object.freeze({
  held: "held: every job runs under one slice whose quota is the CPU budget", "no-parent": "not held: its engine has no parent group to hold it in", unmanaged: "this venue holds none",
  "budget-unknown": "not checked: the CPU budget is not known yet", unreadable: "not known: the machine could not look at its quota", unset: "not held: no quota is set on the slice", differs: "not held: the slice's quota is not this budget",
});
function reserveText(rows, none) {
  if (!Array.isArray(rows)) return none;
  if (rows.length === 0) return "no venue published one";
  return html`<span>${rows.map((r, i) => html`${i > 0 ? "; " : null}<span class="code">${r.venue}</span> ${RESERVE_TEXT[r.status] ?? "a state this console does not know"}${r.status === "differs" && num(r.wantCenti) !== null && num(r.quotaCenti) !== null ? ` (${plural(r.quotaCenti / 100, "core")}, not ${r.wantCenti / 100})` : null}`)}</span>`;
}
const leftoverText = (seed, none) => (seed === "listed" ? "looked for when its worker started, and counted" : typeof seed === "string" && seed.startsWith("unlisted:") ? `could not be looked for on ${seed.slice(9)}, so no job starts there until they can be` : none);
const TIGHT = Object.freeze({ memory: "memory", cpu: "CPU", slots: "slots" });

/** What each project may take of this machine, for the projects whose jobs are on it or wait for it. */
function shareText(view, h) {
  const s = view.data.snapshot;
  if (!Array.isArray(s.scopedLimits?.limits)) return "not known here";
  const ids = [...new Set([...list(h.jobs).map((j) => j.p), ...list(s.waiting?.rows).filter((j) => j.host === h.name).map((j) => j.project)].filter((p) => typeof p === "string" && p !== ""))];
  const rules = ids.map((id) => ({ id, ...projectBudgetRow(s.scopedLimits.limits, id) })).filter((r) => r.hostShare !== null || Number(r.minJobs) > 0);
  // An agent's copy says whose a waiting job is and not whose a running one is.
  const unnamed = view.role === "agent" && (list(h.jobs).some((j) => typeof j?.p !== "string") || rules.length === 0 && list(s.waiting?.rows).some((j) => j.host === h.name));
  // Which projects have a job here is only as whole as the two lists it comes from.
  const unread = rowLastSeen(s, h) || h.jobsUnreadable || !Array.isArray(h.jobs) || Number(h.jobsMore ?? 0) !== 0 ? "not every job on it was read" : waitingOf(s) === null || waitingFloor(s.waiting) !== null ? "not every waiting job was read" : null;
  if (unnamed && rules.length === 0) return LEFT_OUT_TEXT;
  if (rules.length === 0) return unread === null ? "no project with a job here has a limit of its own" : `not known: ${unread}`;
  return rules.map((r) => [r.hostShare === null ? null : `${r.id} at most ${r.hostShare}% of it`, Number(r.minJobs) > 0 ? `${r.hostShare === null ? `${r.id} ` : ""}keeps room for ${plural(Number(r.minJobs), "job")}` : null].filter((x) => x !== null).join(", ")).join("; ") + (unread !== null ? `; there may be more: ${unread}` : unnamed ? `; whose jobs run on it is ${LEFT_OUT_TEXT}` : "");
}

/** `p-whc-room`: what is promised to jobs of its memory and of its CPU, a bar each. */
export function hostRoomShort(view) {
  const h = machineOf(view);
  if (h === null) return html``;
  const bars = [budgetRow(h, "Memory", "budgetMemMiB", "usedMemMiB", 1024, "GiB", "promised to jobs"), budgetRow(h, "CPU", "budgetCpuCenti", "usedCpuCenti", 100, "cores", "promised to jobs")].filter((x) => x !== null);
  return wfCard({
    title: "Room", end: html`<a class="link" href="#p-whc-room-open">How it is set</a>`,
    body: bars.length > 0 ? bars : note(view.role === "agent" ? `Not known: its budget is ${LEFT_OUT_TEXT}.` : "Not known: its worker does not publish its budget, or not yet."),
  });
}

/** `p-whc-room-open`, behind How it is set: the split over jobs, paused, leftover and free, and where each budget comes from. */
export function hostRoom(view) {
  const h = machineOf(view);
  if (h === null) return html``;
  const s = view.data.snapshot;
  const jobs = list(h.jobs);
  const leftovers = jobs.filter((j) => j.o), paused = jobs.filter((j) => j.w === true), running = jobs.filter((j) => !j.o && j.w !== true);
  const whole = Array.isArray(h.jobs) && h.jobsMore === 0 && !h.jobsUnreadable;
  const age = beatAgeOf(h);
  const last = rowLastSeen(s, h);
  const now = whole && !last && age !== null && age <= BEAT_FRESH_MS;
  const slots = num(h.concurrency);
  const taken = running.length + leftovers.length;
  const why = last ? "its row was not read this time" : !whole ? "its list of jobs was not published whole" : slots === null ? "it does not publish how many it has" : "it is late";
  const slotStat = now && slots !== null
    ? stat("Slots", `${taken} of ${slots}`, `taken${leftovers.length > 0 ? `, ${leftovers.length} by ${leftovers.length === 1 ? "a leftover" : "leftovers"}` : ""}`)
    : stat("Slots", slots === null ? "Not known" : `${slots}`, slots === null ? why : html`how many are free is not known: ${why}${taken > 0 && !whole ? `. At least ${taken} taken` : null}`);
  const budgetStat = (key) => {
    const d = DIMENSIONS[key];
    const [total, used] = [num(h[d.budget]), num(h[d.used])];
    if (h[d.budget] === "off") return stat(d.words, "Off", "nothing is counted");
    if (total === null || total <= 0) return stat(d.words, "Not known", view.role === "agent" ? `its budget is ${LEFT_OUT_TEXT}` : "its worker does not publish the budget, or not yet");
    return stat(d.words, used === null ? "Not known" : d.text(used / d.by), `promised of ${key === "cpu" ? round(total / d.by) : d.text(total / d.by)}`);
  };
  const parts = (key) => {
    const d = DIMENSIONS[key];
    const [total, used] = [num(h[d.budget]), num(h[d.used])];
    if (total === null || total <= 0 || used === null) return null;
    const sum = (rows) => rows.reduce((n, j) => n + (Number(j[d.of]) || 0), 0);
    const show = (n) => (key === "cpu" ? `${round(n / d.by)}` : d.text(n / d.by));
    // A paused sandbox gave its CPU back; the row still says what it is given when it wakes.
    return [d.words, show(sum(running)), show(key === "cpu" ? 0 : sum(paused)), show(sum(leftovers)), show(Math.max(0, total - used))];
  };
  const rows = whole && !last ? ["memory", "cpu"].map(parts).filter((r) => r !== null) : [];
  const keeps = paused.reduce((n, j) => n + (Number(j.m) || 0), 0);
  const waits = num(h.waiters);
  const queued = list(s.waiting?.rows).filter((r) => r.host === h.name && r.why === "host-budget");
  const oldest = queued.map((r) => r.queuedAt).filter(Number.isFinite).sort((a, b) => a - b)[0] ?? null;
  const kept = (num(h.heldMemMiB) ?? 0) + (num(h.heldCpuCenti) ?? 0) > 0;
  const residents = hostResidentsFact(h, view);
  const mode = (key) => (h[DIMENSIONS[key].budget] === "off" ? "off" : h.budgetFrom?.[DIMENSIONS[key].mode] ?? null);
  const how = [...new Set(["memory", "cpu"].map(mode).filter((m) => m !== null))].map((m) => ({ auto: "auto", value: "by hand", off: "off" })[m] ?? m);
  return wfCard({
    title: "How its room is set", end: operatorOf(view) ? html`<a class="link" href="${settingsHref(h.name)}#p-whsc-f2">Change</a>` : null,
    body: html`<div class="wf-stats">${slotStat}${budgetStat("memory")}${budgetStat("cpu")}</div>${rows.length > 0 ? tableOf("What its room is promised to", [{ name: "What" }, ...["Jobs", "Paused", "Leftover", "Free"].map((words) => ({ words, num: true }))], rows) : whole || last ? null : note("What it is promised to is not known: its list of jobs was not published whole.")}${paused.length > 0 && !last ? says(null, null, html`<b>${plural(paused.length, "sandbox waits", "sandboxes wait")} for an answer</b> and ${paused.length === 1 ? "keeps" : "keep"} ${keeps > 0 ? `${round(keeps / 1024)} GiB, and no slot or CPU` : "no slot, CPU or memory: it sleeps on disk"}. A nearly full disk closes ${paused.length === 1 ? "it" : "them"}, and so does a stop of the worker. ${paused.length === 1 ? "Its question stays" : "Their questions stay"} open either way.`) : null}${paused.length > 0 && operatorOf(view) ? html`<a class="link" href="${hrefOf("sandboxes")}#p-wsbc-paused">Every sandbox that waits</a>` : null}${fold("How the budget is set", how.length === 0 ? null : how.join(" and "), html`${props([
      ["Memory", budgetSetText(h, "memory", notSaid(view))],
      ["CPU", budgetSetText(h, "cpu", notSaid(view))],
      ["Waits for room", waits === null ? notSaid(view) : waits === 0 ? "nothing" : html`<span>${plural(waits, "job")}${oldest === null ? null : `, the oldest for ${ageText(Math.max(0, view.now - oldest))}`}${queued.length > 0 ? html` (${queued.slice(0, 5).map((r, i) => html`${i > 0 ? ", " : null}${runLink(r.jobId)}${TIGHT[r.budgetWhy] ? ` for ${TIGHT[r.budgetWhy]}` : null}`)}${queued.length > 5 ? ` and ${queued.length - 5} more` : null})` : null}.${kept ? ` ${["memory", "cpu"].map((key) => { const n = num(h[DIMENSIONS[key].held]); return n === null || n === 0 ? null : DIMENSIONS[key].text(n / DIMENSIONS[key].by); }).filter((x) => x !== null).join(" and ")} is kept free for the oldest.` : " The next room that frees is kept for the oldest."}</span>`],
      ["One project's share", shareText(view, h)],
      ...(residents === null ? [] : [["Always-on", line(residents)]]),
      ["CPU reserve", reserveText(h.cpuReserve, notSaid(view))],
      ["Leftovers", leftoverText(h.budgetSeed, notSaid(view))],
    ])}${note("Auto takes the container engine's own size. Off counts nothing: jobs then start by slots alone.")}`)}`,
  });
}

// ---- the last seven days -----------------------------------------------------------------------------------------------------

/** The card with no facts to draw: a read that showed no history for the machine, or a read that failed. */
export const HOST_CAPACITY_WORDS = Object.freeze({ none: "No history is kept here for this machine.", unread: "The machine's history could not be read." });
const BLOCKS = 28;
/** The window's hours in 28 blocks of six: `{ average, peak }`, or null for a block with no history. */
export function weekBlocks(cap, buckets) {
  const from = Number(cap.window.fromMs), size = (Number(cap.window.toMs) - from) / BLOCKS;
  return Array.from({ length: BLOCKS }, (_, i) => {
    const rows = buckets.filter((b) => b.fromMs >= from + i * size && b.fromMs < from + (i + 1) * size && Number(b.coveredMs) > 0);
    const covered = rows.reduce((n, b) => n + Number(b.coveredMs), 0);
    if (covered === 0) return null;
    return { average: rows.reduce((n, b) => n + (Math.max(0, Number(b.avgMilli) || 0) / 1000) * Number(b.coveredMs), 0) / covered, peak: Math.max(0, ...rows.map((b) => Number(b.peak) || 0)) };
  });
}
function weekChart(cap, host, buckets) {
  const blocks = weekBlocks(cap, buckets);
  const slots = num(host.slots);
  const most = Math.max(0, ...blocks.filter(Boolean).map((b) => b.peak));
  const top = Math.max(1, slots ?? 0, most);
  const y = (n) => 96 - (Math.min(n, top) / top) * 84.7;
  const at = (n) => ui.svgNum(n, 0, 96);
  const x = (i, more = 0) => ui.svgNum(i * 12 + 1 + more, 0, 336);
  return html`<svg class="hw" viewBox="0 0 336 96" role="img" aria-label="Slots in use, by six hours, over 7 days from ${utcText(cap.window.fromMs)}. The most at once was ${most}${slots === null ? null : ` of ${slots}`}.">${blocks.map((b, i) => (b === null ? html`<rect class="hw-none" x="${x(i)}" y="4" width="10" height="92"/>` : html`<rect class="hw-bar" x="${x(i)}" y="${at(y(b.average))}" width="10" height="${at(96 - y(b.average))}"/>${b.peak > 0 ? html`<line class="hw-peak" x1="${x(i)}" x2="${x(i, 10)}" y1="${at(y(b.peak))}" y2="${at(y(b.peak))}"/>` : null}`))}${slots === null ? null : html`<line class="hw-slots" x1="0" x2="336" y1="${at(y(slots))}" y2="${at(y(slots))}"/>`}</svg>`;
}
const weekKey = (slots) => html`<p class="wf-sys__l hw-key"><span><span class="hw-k hw-k--bar"></span>average in use</span><span><span class="hw-k hw-k--peak"></span>most at once</span>${slots === null ? null : html`<span><span class="hw-k hw-k--slots"></span>all ${plural(slots, "slot")}</span>`}<span><span class="hw-k hw-k--none"></span>no history</span></p>`;
const JOBS_ALONE = "Jobs only: an always-on automation is in none of these numbers, and a machine busy with other work reads as idle.";

/** The page's one read of the week: the report, this machine's part of it, and why there are no facts to draw (null where there are). */
function weekOf(view) {
  const cap = view.data?.hostCapacity;
  const host = cap?.hosts?.[0] ?? null;
  // Issue #962: a report that names no such machine says that none is kept only where the registry and the fleet's mirror both answered.
  const none = cap !== null && typeof cap === "object" && !cap.unreachable && cap.sourcesRead === true && Array.isArray(cap.hosts) && cap.hosts.length === 0;
  // Issue #1801: an agent's copy leaves the words out and keeps the hours, so they are worked out as Capacity does it.
  const own = view.role === "agent" ? list(capacityOf(view, cap)?.hosts).find((h) => h.name === host?.name)?.facts : null;
  const facts = own ?? host?.facts ?? null;
  const buckets = list(host?.buckets);
  const windowMs = Number(cap?.window?.toMs) - Number(cap?.window?.fromMs);
  return {
    cap, host, facts, buckets, windowMs, drawn: Number.isFinite(windowMs) && windowMs > 0 && Number(cap.window.bucketMs) > 0 && buckets.length > 0,
    why: facts !== null ? null : host?.notShared ?? (host?.empty || none ? HOST_CAPACITY_WORDS.none : HOST_CAPACITY_WORDS.unread),
  };
}
const waitOf = (facts, which) => new RegExp(`${which}\\s+([^,(]+)`).exec(facts?.wait ?? "")?.[1]?.trim() ?? null;

/** The most projects the short week draws; its numbers have the others. */
export const WEEK_PROJECTS = 4;
/** `p-whc-week`: how many slots were in use, how long a job waited for one, the week drawn, and the hours its jobs ran by project. */
export function hostWeekShort(view) {
  const { cap, host, facts, buckets, drawn, why } = weekOf(view);
  const title = "Last 7 days";
  const end = html`<a class="link" href="#p-whc-week-open">In numbers</a><a class="link" href="${hrefOf("insights-capacity")}">Every machine</a>`;
  if (facts === null) return wfCard({ title, end, body: note(why) });
  const s = view.data?.snapshot ?? null;
  const known = facts.avg !== undefined && facts.avg !== null;
  const wait = waitOf(facts, "p95");
  const rows = list(host.projectMs);
  const most = Math.max(1, ...rows.map((r) => r.runMs));
  const name = (r) => (r.others !== undefined ? plural(r.others, "other") : r.project === null ? "no project" : ptagHtml(r.project, s));
  const bar = (r) => html`<svg class="mb" height="8" aria-hidden="true"><rect class="mb__t" width="100%" height="8" rx="4"/><rect class="mb__f--run" width="${ui.svgNum((r.runMs / most) * 100, 0, 100, 1)}%" height="8" rx="4"/></svg>`;
  return wfCard({
    title, end,
    body: html`<p class="hs"><span><b>${!known ? "Not known" : facts.slots === null || facts.slots === undefined ? facts.avg : `${facts.avg} of ${facts.slots}`}</b> slots in use${known && (cap?.truncated || host?.truncated || (facts.missing ?? null) !== null) ? ", where its history is known" : null}</span><span><b>${wait ?? (view.role === "agent" ? "Not known" : "Not recorded")}</b> wait for one</span></p>${drawn ? html`${weekChart(cap, host, buckets)}<p class="hx"><span>7 days ago</span><span>now</span></p>` : null}${rows.length === 0 ? null : html`<ul class="hp" aria-label="Hours its jobs ran, by project">${rows.slice(0, WEEK_PROJECTS).map((r) => html`<li>${name(r)}${bar(r)}<b>${durationText(r.runMs)}</b></li>`)}</ul>${moreLink(rows.length - WEEK_PROJECTS, "#p-whc-week-open")}`}`,
  });
}

/** `p-whc-week-open`, behind In numbers: how long it was busy, idle or without history, what these numbers rest on, and the report's command. */
export function hostWeek(view) {
  const { cap, host, facts, buckets, windowMs, drawn, why } = weekOf(view);
  const title = "Last 7 days, in numbers";
  const end = html`<a class="link" href="${hrefOf("insights-capacity")}">Every machine</a>`;
  const byCli = () => (operatorOf(view) ? ui.fallback([["pi-dispatch", "capacity", "--host", nameOf(view), "--since", "7d"]], { host: "The same report in a terminal, where --since takes another window." }) : null);
  const leaves = [...(cap?.truncated || host?.truncated ? ["The history was cut short; the time before it is no history."] : []), ...list(cap?.coverage), ...list(host?.caveats), ...(typeof host?.notes === "string" ? [host.notes] : [])];
  const leavesOut = leaves.length === 0 ? null : fold("What these numbers rest on", null, html`<ul class="wf-next">${leaves.map((line) => html`<li>${ui.mark()}<span>${line}</span></li>`)}</ul>`);
  if (facts === null) return wfCard({ title, end, body: html`${note(why)}${leavesOut}${byCli()}` });
  // An agent's copy holds the hours and not the report's own words, so what only those say is said to be left out (`notSaid`).
  const agent = view.role === "agent", noted = agent ? LEFT_OUT_TEXT : "not recorded";
  const total = (key) => buckets.reduce((n, b) => n + Math.max(0, Number(b[key]) || 0), 0);
  const share = (ms) => `${Math.round(Math.max(0, Math.min(1, ms / windowMs)) * 100)}% of the time`;
  const p = (which) => waitOf(facts, which);
  const plain = (text, lead) => (typeof text === "string" ? text.replace(new RegExp(`^${lead}:?\\s+`), "") : null);
  const promised = (text, lead) => { const t = plain(text, lead); return t === null ? noted : /^\d/.test(t) ? `${t} promised` : t; };
  const projects = list(facts.projects).map((line) => { const m = /^(.+?) (\d.*)$/.exec(line); return m ? [m[1], m[2]] : [line, ""]; });
  return wfCard({
    title, end,
    body: html`<div class="wf-stats">${stat("In use on average", facts.avg === undefined || facts.avg === null ? "Not known" : facts.slots === null || facts.slots === undefined ? facts.avg : `${facts.avg} of ${facts.slots}`, facts.avg === undefined || facts.avg === null ? noted : "slots, where history is known")}${stat("Most at once", facts.peak === undefined || facts.peak === null ? "Not known" : `${facts.peak}`, facts.full === null || facts.full === undefined ? "how long it was full is not known" : `full for ${facts.full} of the time known`)}${stat("Wait for a slot", p("p95") ?? (agent ? "Not known" : "Not recorded"), p("p95") === null ? (agent ? LEFT_OUT_TEXT : "no run says it") : `95 of 100 waited less${p("p50") === null ? "" : `, half less than ${p("p50")}`}`)}</div>${drawn ? html`${weekChart(cap, host, buckets)}${weekKey(num(host.slots))}` : null}${props([
      ["Busy", drawn ? share(total("busyMs")) : facts.busy ?? "not known"],
      ["Idle", drawn ? share(Math.max(0, total("coveredMs") - total("busyMs"))) : facts.idle ?? "not known"],
      ["No history", drawn ? share(Math.max(0, windowMs - total("coveredMs"))) : facts.missing ?? "none missing"],
      ["Memory", promised(facts.memory, "memory")],
      ["CPU", `${promised(facts.cpu, "CPU")}${typeof facts.cpuUsed === "string" ? `; ${facts.cpuUsed} used` : ""}`],
    ])}${projects.length > 0 ? fold("By project", "hours its jobs ran", props(projects)) : null}${leavesOut}${note(`${JOBS_ALONE} Read once, when this page opens.`)}${byCli()}`,
  });
}
