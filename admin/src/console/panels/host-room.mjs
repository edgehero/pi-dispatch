/**
 * What a machine has and what is left of it (issue #1361, the WorkHost card): its room, its last seven days and its disk (issue #1422).
 *
 * ROOM IS THE MACHINE'S OWN COUNT. The whole of its budget and what is promised come from its row; what the promise is made of (jobs,
 * sandboxes that wait paused, leftovers) from the row's list of jobs, and only where that list is whole. An always-on automation's share
 * is off the budget before any of it. THE WEEK is the seven-day fold Spend draws (`insights-assembly.mjs`), read once a page load; its
 * hours are drawn here in blocks of six, and an hour with no history is neither busy nor idle. THE DISK is the machine's own last look
 * (`machine-view.mjs`): a part it did not measure leaves the split unknown, and never a zero.
 */
import { bytesWords, keptLine, unreadDiskWords } from "@edgehero/pi-dispatch/disk-doctor";
import { projectBudgetRow } from "@edgehero/pi-dispatch/host-budget";
import { disksOf, holdUnmeasured } from "../../machine-view.mjs";
import { listed } from "../../words.mjs";
import { hrefOf } from "../addresses.mjs";
import { html } from "../html.mjs";
import * as ui from "../kit.mjs";
import { props, wfCard } from "./automation-page.mjs";
import { BEAT_FRESH_MS, ageText, beatAgeOf, plural, rowLastSeen, timeHtml, utcText } from "./common.mjs";
import { acts, list, note, operatorOf, runLink, tableOf } from "./fleet-parts.mjs";
import { LEFT_OUT_TEXT, askBlocked, ask, blockedNote, byHand, fold, line, machineOf, nameOf, notSaid, pullImage, readOf, says, settingsHref } from "./machine-parts.mjs";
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
  if (rules.length === 0) return view.role === "agent" && list(h.jobs).length > 0 ? LEFT_OUT_TEXT : "no project with a job here has a limit of its own";
  return rules.map((r) => [r.hostShare === null ? null : `${r.id} at most ${r.hostShare}% of it`, Number(r.minJobs) > 0 ? `${r.hostShare === null ? `${r.id} ` : ""}keeps room for ${plural(Number(r.minJobs), "job")}` : null].filter((x) => x !== null).join(", ")).join("; ");
}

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
    title: "Room",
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
  return html`<svg class="hw" viewBox="0 0 336 96" role="img" aria-label="Slots in use, by six hours, over 7 days from ${utcText(cap.window.fromMs)}. The most at once was ${most}${slots === null ? null : ` of ${slots}`}.">${blocks.map((b, i) => (b === null ? html`<rect class="hw-none" x="${x(i)}" y="4" width="10" height="92"/>` : html`<rect class="hw-bar" x="${x(i)}" y="${at(y(b.average))}" width="10" height="${at(96 - y(b.average))}"/>${b.peak > 0 ? html`<line class="hw-peak" x1="${x(i)}" x2="${x(i, 10)}" y1="${at(y(b.peak))}" y2="${at(y(b.peak))}"/>` : null}`))}${slots === null ? null : html`<line class="hw-slots" x1="0" x2="336" y1="${at(y(slots))}" y2="${at(y(slots))}"/>`}</svg><p class="wf-sys__l hw-key"><span><span class="hw-k hw-k--bar"></span>average in use</span><span><span class="hw-k hw-k--peak"></span>most at once</span>${slots === null ? null : html`<span><span class="hw-k hw-k--slots"></span>all ${plural(slots, "slot")}</span>`}<span><span class="hw-k hw-k--none"></span>no history</span></p>`;
}
const JOBS_ALONE = "Jobs only: an always-on automation is in none of these numbers, and a machine busy with other work reads as idle.";

export function hostWeek(view) {
  const cap = view.data?.hostCapacity;
  const host = cap?.hosts?.[0] ?? null;
  const title = "Last 7 days";
  const end = html`<a class="link" href="${hrefOf("insights-capacity")}">Every machine</a>`;
  const byCli = () => (operatorOf(view) ? ui.fallback([["pi-dispatch", "capacity", "--host", nameOf(view), "--since", "7d"]], { host: "The same report in a terminal, where --since takes another window." }) : null);
  // Issue #962: a report that names no such machine says that none is kept only where the registry and the fleet's mirror both answered.
  const none = cap !== null && typeof cap === "object" && !cap.unreachable && cap.sourcesRead === true && Array.isArray(cap.hosts) && cap.hosts.length === 0;
  const facts = host?.facts ?? null;
  const leaves = [...(cap?.truncated || host?.truncated ? ["The history was cut short; the time before it is no history."] : []), ...list(cap?.coverage), ...list(host?.caveats), ...(typeof host?.notes === "string" ? [host.notes] : [])];
  const leavesOut = leaves.length === 0 ? null : fold("What these numbers rest on", null, html`<ul class="wf-next">${leaves.map((line) => html`<li>${ui.mark()}<span>${line}</span></li>`)}</ul>`);
  if (facts === null) return wfCard({ title, end, body: html`${note(host?.notShared ?? (host?.empty || none ? HOST_CAPACITY_WORDS.none : HOST_CAPACITY_WORDS.unread))}${leavesOut}${byCli()}` });
  // An agent's copy holds the hours and not the report's own words, so what only those say is said to be left out (`notSaid`).
  const agent = view.role === "agent", noted = agent ? LEFT_OUT_TEXT : "not recorded";
  const windowMs = Number(cap.window?.toMs) - Number(cap.window?.fromMs);
  const buckets = list(host.buckets);
  const drawn = Number.isFinite(windowMs) && windowMs > 0 && Number(cap.window.bucketMs) > 0 && buckets.length > 0;
  const total = (key) => buckets.reduce((n, b) => n + Math.max(0, Number(b[key]) || 0), 0);
  const share = (ms) => `${Math.round(Math.max(0, Math.min(1, ms / windowMs)) * 100)}% of the time`;
  const p = (which) => new RegExp(`${which}\\s+([^,(]+)`).exec(facts.wait ?? "")?.[1]?.trim() ?? null;
  const plain = (text, lead) => (typeof text === "string" ? text.replace(new RegExp(`^${lead}:?\\s+`), "") : null);
  const promised = (text, lead) => { const t = plain(text, lead); return t === null ? noted : /^\d/.test(t) ? `${t} promised` : t; };
  const projects = list(facts.projects).map((line) => { const m = /^(.+?) (\d.*)$/.exec(line); return m ? [m[1], m[2]] : [line, ""]; });
  return wfCard({
    title, end,
    body: html`<div class="wf-stats">${stat("In use on average", facts.avg === undefined || facts.avg === null ? "Not known" : facts.slots === null || facts.slots === undefined ? facts.avg : `${facts.avg} of ${facts.slots}`, facts.avg === undefined || facts.avg === null ? noted : "slots, where history is known")}${stat("Most at once", facts.peak === undefined || facts.peak === null ? "Not known" : `${facts.peak}`, facts.full === null || facts.full === undefined ? `how long it was full is ${agent ? LEFT_OUT_TEXT : "not known"}` : `full for ${facts.full} of the time known`)}${stat("Wait for a slot", p("p95") ?? (agent ? "Not known" : "Not recorded"), p("p95") === null ? (agent ? LEFT_OUT_TEXT : "no run says it") : `95 of 100 waited less${p("p50") === null ? "" : `, half less than ${p("p50")}`}`)}</div>${drawn ? weekChart(cap, host, buckets) : null}${props([
      ["Busy", drawn ? share(total("busyMs")) : facts.busy ?? "not known"],
      ["Idle", drawn ? share(Math.max(0, total("coveredMs") - total("busyMs"))) : facts.idle ?? "not known"],
      ["No history", drawn ? share(Math.max(0, windowMs - total("coveredMs"))) : facts.missing ?? "none missing"],
      ["Memory", promised(facts.memory, "memory")],
      ["CPU", `${promised(facts.cpu, "CPU")}${typeof facts.cpuUsed === "string" ? `; ${facts.cpuUsed} used` : ""}`],
    ])}${projects.length > 0 ? fold("By project", "hours its jobs ran", props(projects)) : null}${leavesOut}${note(`${JOBS_ALONE} Read once, when this page opens.`)}${byCli()}`,
  });
}

// ---- its disk ----------------------------------------------------------------------------------------------------------------

const USES = Object.freeze({ "build-cache": "Build cache", sandboxes: "Kept sandboxes", "job-images": "Job images", "run-files": "Files of runs", valkey: "Valkey" });
/** Why the rest of a part stays, in the settings and counts of the record itself. */
function staysWhy(disk, id) {
  if (id === "build-cache") return `used in the last ${plural(disk.settings.cacheHours, "hour")}`;
  if (id === "sandboxes") return "pinned, or a question is open on it";
  if (id === "run-files") return "the daily sweep takes what is past its time";
  if (id === "valkey") return "the queue and its history";
  const kept = Object.entries(disk.images?.kept ?? {}).filter(([, n]) => n > 0);
  return disk.imagesUnread ? unreadDiskWords(disk.imagesUnread) : kept.length === 0 ? "none stays" : kept.map(keptLine).join("; ");
}
const WHERE = Object.freeze({ jobs: "the jobs", sandboxes: "the kept sandboxes", logs: "the logs", artifacts: "the kept files", checkpoints: "the checkpoints of durable runs", docker: "Docker", podman: "Podman" });
const diskName = (d, i, of) => (of === 1 ? null : d.ids.includes("docker") ? "Docker's own disk" : `The disk of ${listed(d.ids.map((id) => WHERE[id] ?? id))}`);

function diskBar(split) {
  const gb = (n) => Math.max(0, n / 1e9);
  const rows = [["other", split.other], ["keep", split.keep], ["may", split.may], ["free", split.free]];
  const total = rows.reduce((n, [, v]) => n + gb(v), 0);
  if (!(total > 0)) return null;
  // Shares of a fixed width: a bar's own numbers may be any size, and svgNum holds each to its range.
  let at = 0;
  const rects = rows.map(([kind, v]) => { const w = (gb(v) / total) * 460; const out = html`<rect class="wdk-${kind}" x="${ui.svgNum(at, 0, 460)}" y="0" width="${ui.svgNum(w, 0, 460)}" height="20"/>`; at += w; return out; });
  const words = [["other", "other files on this machine"], ["keep", "pi-dispatch keeps"], ["may", split.least ? "pi-dispatch may remove, or more" : "pi-dispatch may remove"], ["free", "free"]];
  return html`<svg class="wdk-bar" viewBox="0 0 460 20" preserveAspectRatio="none" role="img" aria-label="${bytesWords(split.other)} of other files, ${bytesWords(split.keep)} that pi-dispatch keeps, ${bytesWords(split.may)} it may remove, ${bytesWords(split.free)} free">${rects}</svg><ul class="wdk-key">${words.map(([kind, text]) => html`<li><span class="wdk-dot wdk-dot--${kind}"></span><b>${bytesWords(split[kind])}</b> ${text}</li>`)}</ul>`;
}

const DISK_STATE = Object.freeze({
  cleaning: "It cleans up now.", "nothing-left": "Its last clean-up found nothing more that it may remove.", off: "It does not clean up by itself: every mark is set to 0.",
});
/** What its last clean-up took, or null for none. */
function lastClean(view, last) {
  if (!last) return null;
  const took = [last.sandboxes > 0 ? plural(last.sandboxes, "sandbox", "sandboxes") : null, last.images > 0 ? plural(last.images, "job image") : null, last.cacheBytes > 0 ? `${bytesWords(last.cacheBytes)} of build cache` : null].filter((x) => x !== null);
  return note(html`Its last clean-up, ${timeHtml(last.at, view.now)}, took ${took.length === 0 ? "nothing" : listed(took)}.`);
}

export function hostDisk(view) {
  const disk = readOf(view).disk;
  const name = nameOf(view);
  const title = "Disk";
  if (disk === undefined) return view.role === "agent" || view.data?.machine === undefined ? wfCard({ title, body: note("Its disk is not shown here.") }) : html``;
  if (disk?.unread) return wfCard({ title, body: note("Not known: what the machine says of its disk could not be read. The next refresh tries again.") });
  if (disk === null) return machineOf(view) === null ? html`` : wfCard({ title, body: html`${note(`Not known: ${name}'s worker does not publish its disk. A release that cleans up by itself does.`)}${blockedNote(view)}` });
  const disks = disksOf(disk);
  const old = view.now - disk.at > 30 * 60_000;
  const parts = disks.map((d, i) => {
    const called = diskName(d, i, disks.length);
    const free = !d.read ? html`<p class="wdk-n">${d.unmeasured ? "Not measured: Docker has no image left to measure with" : "Its free space was not measured"}</p>` : html`<p class="wdk-n"><b>${bytesWords(d.free)} free</b>${d.total === null ? null : ` of ${bytesWords(d.total)}`}</p>`;
    const rows = list(d.uses).filter((r) => r.id !== "docker-other").map((r) => {
      const more = r.id === "run-files" ? "not counted" : r.removable === null ? "not known" : r.removable === 0 ? "nothing" : bytesWords(r.removable);
      return [html`<b>${USES[r.id] ?? "A part this console does not know"}</b>`, r.bytes === null ? "not measured" : bytesWords(r.bytes), more, staysWhy(disk, r.id)];
    });
    return html`${called === null ? null : html`<h3 class="wf-h3">${called}</h3>`}${free}${d.split === null ? (d.read && d.uses !== null ? note("What takes the rest is not known: a part of it was not measured.") : null) : diskBar(d.split)}${rows.length === 0 ? null : tableOf(called ?? title, ["What", { words: "Uses", num: true }, { words: "May remove", num: true }, "Why the rest stays"], rows)}`;
  });
  const held = disk.hold === null ? null : disks.filter((d) => d.held);
  const noImage = holdUnmeasured(disk);
  const hold = held === null ? null : noImage
    ? says("attention", ui.mark("fix"), html`<b>No new job starts here, and a clean-up cannot end it.</b> Docker has no image left, so how full its disk is cannot be measured. Pull the job image: the next look measures it again.`)
    : says("attention", ui.mark("fix"), html`<b>No new job starts here.</b> ${held.map((d) => { const called = disks.length === 1 ? "Its disk" : diskName(d, 0, 2); return !d.read ? `The free space of ${called.replace(/^(?=Its|The)./, (c) => c.toLowerCase())} could not be measured at the last look.` : d.marks === null ? null : `${called} has ${bytesWords(d.free)} left; jobs start again at ${bytesWords(d.marks.again)}.`; }).filter((x) => x !== null).join(" ")} Running jobs finish. It cleans up by itself, and so does Free space now.`);
  const clean = noImage ? pullImage(view) : ask(view, "host-disk-clean", "Free space now", { icon: "clock" });
  return wfCard({
    title, sub: html`Measured ${timeHtml(disk.at, view.now)}`,
    body: html`${hold}${old ? note("That is long ago for a look it takes every few minutes, so it may not be so any more.") : null}${disk.usage === null ? note("What takes the room was not measured yet.") : null}${parts}${DISK_STATE[disk.state] ? note(DISK_STATE[disk.state]) : null}${disk.imagesUnread ? note(`No image goes now: ${unreadDiskWords(disk.imagesUnread)}.`) : null}${lastClean(view, disk.last)}${acts([clean, operatorOf(view) && machineOf(view) !== null ? html`<a class="link" href="${settingsHref(name)}#p-wdk-alone">When it cleans up by itself</a>` : null])}${askBlocked(view) === null ? null : blockedNote(view)}`,
  });
}
