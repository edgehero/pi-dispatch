/**
 * A machine's own page, its Overview (issue #1715, the WorkHostCalm card): can it work, and what is on it? What is wrong with it leads, each
 * with its one button; then its slots as tiles, its week, its room (`host-room.mjs`) and its disk (`host-disk.mjs`), and a line each to the rest. A line opens
 * its part on the page (`rg-part`): every job, who takes them, doctor in full, its venues, its kept sandboxes, its labels and versions. Its
 * disk is a page of its own (`host-disk`), and its forms are on its Settings (`host-settings.mjs`).
 *
 * WHAT WAS NOT READ IS SAID AS THAT. A row the registry read did not reach is drawn as it was last seen, and its beat, slots and jobs
 * are not judged (issue #1062); no row says which case that is (`noRow`); a field an older worker does not publish is "not published".
 * Every change is a request the machine's own worker plans, behind the one preview (`INT-HOST-REQUESTS`); its commands stand with the
 * part they belong to. A VIEWER reads the same page without a button, an address, a path, a description or the words of doctor's checks.
 */
import { jobContainerName, sandboxNameOf } from "@edgehero/pi-dispatch/container-names";
import { ROUTE_FRESH_MS } from "@edgehero/pi-dispatch/capabilities";
import { consumerHealthText } from "@edgehero/pi-dispatch/consumer-health";
import { DOCTOR_SECTIONS } from "@edgehero/pi-dispatch/doctor-results";
import { hostQueueName } from "@edgehero/pi-dispatch/queue";
import { doctorByText, doctorCountsText, doctorProblems, doctorStale } from "../../doctor-view.mjs";
import { holdUnmeasured } from "../../machine-view.mjs";
import { venuesView } from "../../read-model.mjs";
import { VENUE_LABEL, listed, queueErrorsLine } from "../../words.mjs";
import { hrefOf } from "../addresses.mjs";
import { html } from "../html.mjs";
import * as ui from "../kit.mjs";
import { sandboxNativeLink } from "../sandbox-links.mjs";
import { props, wfCard } from "./automation-page.mjs";
import {
  RUN_ID_RE, ageText, beatAgeOf, canAct, clockHtml, doctorAskedLine, exactTimeHtml, hostActiveGap, hostAskOf, hostQueueErrorsOf, hostQueueOf, hostsUnread, plural,
  registryPartText, registryReadInPart, rowLastSeen, timeHtml, unaskedQueuesText, unreadHostText, upgradeAskedLine, upgradeFold, upgradeOfferOf, waitingFloor, waitingPausedUnread,
} from "./common.mjs";
import { labelsOf, machineProblems, slotTiles, waitsFor } from "./fleet.mjs";
import { awayOf } from "../away-rows.mjs";
import { WHAT_IT_IS, act, acts, cellActs, doctorOf, jobAct, jobTitle, list, moreLink, note, operatorOf, ref, rowSlots, runLink, tableOf, taskOf, venueHref, waitActs, waitHtml, waitIcon, whileJobEnded } from "./fleet-parts.mjs";
import { LEFT_OUT_TEXT, ask, blockedNote, byHand, doctorGap, fold, line, machineOf, nameOf, noRow, notSaid, othersInPart, pullImage, readOf, said, says, settingsHref } from "./machine-parts.mjs";
import { ptagHtml } from "./frame.mjs";
import { probeNamesOf } from "./host-probes.mjs";
import { HOST_NO_EXPIRY_TEXT, JOBS_UNREAD_TEXT, REGISTRY_UNREAD_TEXT, hostSkewText } from "./overview.mjs";
import { answerWords, askMark, pausedJob, questionHref } from "./paused-jobs.mjs";

export { hostRoom, hostRoomShort, hostWeek, hostWeekShort, HOST_CAPACITY_WORDS } from "./host-room.mjs";
export { hostDisk, hostDiskAlone, hostDiskShort } from "./host-disk.mjs";

const jobsOf = (h) => list(h?.jobs);
const slotTo = "p-whc-look";
export const sizeText = (size) => (size && Number.isFinite(size.memMiB) && Number.isFinite(size.cpuCenti) ? `${size.memMiB / 1024} GiB, ${plural(size.cpuCenti / 100, "core")}` : "size not published");
/**
 * Issue #1610: what a job in line for this machine asks for. Which automation queued it is not always known
 * here, and an automation may set its own size.
 */
const askedText = (snapshot, r) => ` It asks for ${sizeText(r.size ?? snapshot?.defaultSize)}${r.sizeUnsure === true ? ", or its automation's own" : ""}.`;
/** The doctor section a published failure of the network proxy stands under (`doctor.mjs`), which this page has a button for. */
const PROXY_CHECK_RE = /^egress\.proxy(?:-\d+)?$/;

// ---- the head -----------------------------------------------------------------------------------------------------------------

/** Run doctor, and the pause of its own queue: what a person comes to a machine's page for first. */
export function hostHead(view) {
  const h = machineOf(view);
  if (!canAct(view) || h === null) return html``;
  const queue = list(view.data?.snapshot?.queueCounts).find((q) => q.queue === hostQueueName(h.name)) ?? null;
  return acts([
    ask(view, "host-doctor", "Run doctor", { icon: "doctor", slotTo, small: false }),
    queue === null ? null : queue.paused ? act(view, "queue-resume", "Resume its own queue", [["queue", queue.queue]], { kind: "paid", icon: "play", slotTo, small: false }) : act(view, "queue-pause", "Pause its own queue", [["queue", queue.queue]], { icon: "pause", slotTo, small: false }),
  ]) ?? html``;
}

// ---- needs a look -------------------------------------------------------------------------------------------------------------

const HOLD_UNMEASURED = Object.freeze({
  word: "Docker has no image left",
  say: "So how full its disk is cannot be measured, and the hold stays. Pull the job image: the next look measures it again.",
});

/**
 * What is wrong with this machine, the worst first (`machineProblems`, Fleet's own rule), each with the act that ends it here, and
 * what only this page says: a row that does not expire, a clock that is off, a queue Valkey answered with an error. `act` null where
 * nothing here ends it.
 */
export function nowItems(view, h) {
  const s = view.data.snapshot;
  const name = h.name;
  const operator = operatorOf(view);
  const restart = () => ask(view, "host-restart", "Restart", { icon: "rerun" });
  const failing = operator ? list(doctorOf(s, name)?.checks).filter((c) => c.level === "fail") : [];
  const noImage = holdUnmeasured(readOf(view).disk);
  const OWN = {
    stopped: restart, restart,
    hold: () => (noImage ? pullImage(view) : ask(view, "host-disk-clean", "Free space now", { icon: "clock" })),
    doctor: () => (failing.some((c) => PROXY_CHECK_RE.test(String(c.id))) ? ask(view, "egress-start", "Start the proxy", { icon: "play" }) : null),
    upgrade: (p) => { const offer = p.line ? null : upgradeOfferOf(view, h); return offer === null ? null : ask(view, "host-upgrade", `Upgrade to ${offer.to}`, { icon: "rerun", hidden: [["version", offer.to]] }); },
    orphan: () => ask(view, "host-leftover-remove", "Free the slot", { hidden: [["all", "1"]] }),
    "doctor-old": () => ask(view, "host-doctor", "Run doctor", { icon: "doctor" }),
  };
  const items = machineProblems(view, h).map((p) => {
    const words = p.kind === "hold" && noImage ? { word: HOLD_UNMEASURED.word, say: operator ? HOLD_UNMEASURED.say : p.say } : { word: p.word, say: p.say };
    return { kind: p.kind, mild: p.mild === true, ...words, line: p.line ?? null, act: Object.hasOwn(OWN, p.kind) ? OWN[p.kind](p) : p.act() };
  });
  const skew = hostSkewText(h);
  if (skew !== null) items.push({ kind: "clock", word: "Its clock is off", say: `${skew} A token with a short life can fail there.`, line: null, act: null });
  if (h.noExpiry === true) items.push({ kind: "no-expiry", word: "Its row does not go away by itself", say: HOST_NO_EXPIRY_TEXT, line: null, act: null });
  if (h.jobsUnreadable) items.push({ kind: "jobs-unread", mild: true, word: "Its running jobs are not known", say: JOBS_UNREAD_TEXT, line: null, act: null });
  const errored = hostQueueErrorsOf(s, name);
  if (errored.length > 0) items.push({ kind: "queue-unread", word: "A queue of it was not read", say: `${queueErrorsLine(errored)}.`, line: null, act: null });
  return items;
}

/** A restart this console saw asked and the worker has not come back from: its start time is the one it had. */
export function restartAsked(view, h) {
  const asked = hostAskOf(view, h.name, "worker-restart");
  if (asked === null || (Number.isSafeInteger(asked.startedAt) && Number(h.startedAt) !== asked.startedAt)) return null;
  return note(html`${ui.icon("hourglass", { size: "sm" })} A restart was asked at ${exactTimeHtml(asked.at)}; its worker has not come back yet.`);
}

/** The commands the buttons above stand for, one each: they stand with the part that says more of the problem. */
const HAND = Object.freeze({
  stopped: [["pi-dispatch", "service", "restart"]], doctor: [["pi-dispatch", "up"]], "doctor-old": [], late: [["pi-dispatch", "service", "status"]],
});
const handOf = (view, h, kinds) => (h === null ? [] : [...new Map(nowItems(view, h).filter((p) => kinds.includes(p.kind)).flatMap((p) => HAND[p.kind] ?? []).map((argv) => [argv.join(" "), argv])).values()]);

/** The most lines Needs a look draws before a fold has the others. */
export const LOOK_MAX = 4;
/** Where the line of a problem leads: the part of this page, or the other page of this machine, that says more of it. */
function moreOf(view, kind) {
  const name = nameOf(view);
  if (kind === "hold") return hrefOf("host-disk", { name });
  if (kind === "restart" || kind === "relay" || kind === "relay-setup") return operatorOf(view) ? `${settingsHref(name)}#${kind === "restart" ? "p-whsc-f6" : "p-whsc-f8"}` : null;
  if (kind === "doctor" || kind === "doctor-old") return "#p-whc-doctor";
  if (["upgrade", "clock", "no-expiry", "name"].includes(kind)) return "#p-whc-labels";
  return kind === "gh-login" ? null : "#p-whc-list";
}

/**
 * `p-whc-look`: each thing that keeps this machine from work or soon will, what it stops, and its one button. Nothing at all where nothing is
 * wrong. An older release that holds no job up is a line under The rest of it. Without a row of the machine, which case that is (`noRow`).
 */
export function hostLook(view) {
  const h = machineOf(view);
  // Issue #1734: a machine that does not answer has a panel of its own above, which says all there is to say of now.
  if (awayOf(view.data?.snapshot, nameOf(view)) !== null) return null;
  if (h === null) {
    const why = noRow(view);
    const go = why.kind === "console" && operatorOf(view) ? [settingsHref(nameOf(view)), "Its settings"] : why.kind === "gone" && operatorOf(view) ? [hrefOf("host-retire", { name: nameOf(view) }), "Retire it"] : why.kind !== "unread" ? [hrefOf("fleet"), "Every machine"] : null;
    const silent = why.kind === "gone" && view.data?.snapshot ? silentText(view.data.snapshot, nameOf(view), null) : null;
    return wfCard({ title: why.title, body: html`<p class="kn-w">${why.body}</p>${silent === null ? null : note(silent)}${go === null ? null : acts([html`<a class="link" href="${go[0]}">${go[1]}</a>`])}` });
  }
  const s = view.data.snapshot;
  const last = rowLastSeen(s, h);
  const items = nowItems(view, h).filter((p) => p.kind !== "upgrade" || p.line !== null || waitsFor(s, h).some((r) => r.why === "newer-release"));
  const asked = restartAsked(view, h);
  const seen = last ? note(html`<b>It is drawn as it was last seen.</b> Its beat, slots and jobs are not known. ${unreadHostText(s, h.name) ?? (registryReadInPart(s) ? registryPartText(s) : REGISTRY_UNREAD_TEXT)}`) : null;
  if (items.length === 0 && asked === null && seen === null) return null;
  // One button that ends two things stands on the first of them.
  const drawn = new Set();
  const once = (act) => { const key = String(act ?? ""); if (key === "" || drawn.has(key)) return null; drawn.add(key); return act; };
  const silent = silentText(s, h.name, h);
  const rows = items.map((p) => ({
    mark: p.mild ? ui.mark() : ui.mark("fix"), title: p.word, href: moreOf(view, p.kind), button: once(p.act),
    small: p.kind === "late" && silent !== null ? `${p.say} ${silent}` : p.say,
  }));
  const later = rows.slice(LOOK_MAX);
  return wfCard({
    title: "Needs a look",
    body: html`${seen}${ui.lineList(rows.slice(0, LOOK_MAX), { say: true })}${later.length === 0 ? null : html`<details class="mrow-more" data-live-fold><summary class="cl-more">${later.length} more</summary>${ui.lineList(later, { say: true })}</details>`}${items.map((p) => p.line)}${asked}${items.length === 0 || items.some((p) => p.act !== null) ? null : blockedNote(view)}`,
  });
}

// ---- its jobs ----------------------------------------------------------------------------------------------------------------

/** Jobs on the host: the line for an active list that could not be read whole (issue #962), beside what was read. */
export const HOST_ACTIVE_UNREAD_TEXT = "The running jobs could not be read, so a job running on this machine may be missing here.";
/** What the table lacks of the running jobs, or null where nothing of THIS machine's is missing (issue #1036, `hostActiveGap`). */
function activeText(s, name) {
  const gap = hostActiveGap(s, name);
  if (gap === null) return null;
  if (gap.kind === "unasked") return unaskedQueuesText(s);
  if (gap.kind === "unknown") return HOST_ACTIVE_UNREAD_TEXT;
  return `${name} says it runs ${gap.missing === 1 ? "1 job that is" : `${gap.missing} jobs that are`} not listed here: the running jobs could not be read whole.`;
}

/** Whether a published id names a job: a digest never becomes a guessed container name. */
const namedId = (id) => typeof id === "string" && !id.startsWith("sha256:") && /^[A-Za-z0-9._:-]{1,128}$/.test(id);
/**
 * Issue #1293 (PR 6): the container a leftover's Remove names, `{ name, venue }`, as its machine's runtime lists it (the sandbox's own
 * name on OpenShell), or null where the published id is a digest or names no venue: then only Remove all, which the machine lists
 * itself, reaches it.
 */
export function orphanContainer(job) {
  const venue = job.v ?? job.venue;
  if (!namedId(job.id) || !["openshell", "openshell-bind", "local", "podman"].includes(venue)) return null;
  const container = job.id.startsWith("container:") ? job.id.slice(10) : jobContainerName(job.id);
  const name = venue.startsWith("openshell") ? sandboxNameOf(container) : container;
  return typeof name === "string" && /^pi-job-[A-Za-z0-9._-]{1,121}$/.test(name) ? { name, venue } : null;
}
/** A leftover's command on the machine: its removal by name, or, where no name is published, the list that names it. Never a guess. */
export function orphanCommand(job) {
  const venue = job.v ?? job.venue;
  const named = orphanContainer(job);
  if (["openshell", "openshell-bind"].includes(venue)) return named === null ? ["openshell", "sandbox", "list", "--selector", "pi.dispatch.owner=pi-dispatch"] : ["openshell", "sandbox", "delete", named.name];
  if (!["local", "podman"].includes(venue)) return null;
  const engine = venue === "podman" ? "podman" : "docker";
  return named === null ? [engine, "ps", "-a", "--filter", "name=pi-job-"] : [engine, "rm", "-f", named.name];
}
/** What a leftover is and where it came from, by its published id. */
function leftoverSays(job) {
  const id = String(job.id);
  const at = (words, none) => (job.s ? html`${words} ${clockHtml(job.s)}` : none);
  const from = id.startsWith("sha256:") ? html`Seen${at(" at", " at a time it did not publish")}; where it came from is not known`
    : id.startsWith("container:") ? html`Left from before its worker started${at("; seen at", "")}` : html`Its job ended${at(" at", "")}; its container was not seen to stop`;
  return html`${from}. It still holds ${sizeText({ memMiB: job.m, cpuCenti: job.c })}.`;
}

/** The most jobs in line one machine's page draws; the rest are on Jobs. */
export const MACHINE_LINE_MAX = 12;
const forText = (view, at) => (Number.isFinite(at) ? ageText(Math.max(0, view.now - at)) : "not known");

/** A queue's worker as a word, by the verdict of its own consumer. */
const VERDICTS = Object.freeze({
  idle: ["ok", "Responding"], busy: ["ok", "Responding"], paused: ["idle", "Paused"], starting: ["idle", "Starting"], stopping: ["idle", "Stopping"], reconnecting: ["attention", "Reconnecting"],
  "rate-limited": ["attention", "Slowed down"], stalled: ["attention", "Jobs are overdue"], failed: ["failed", "Stopped"], unknown: ["idle", "Not known"],
});
const consumers = (h) => list(h.consumerHealth?.rows).filter((c) => c.role !== "sandbox");
/** What a heartbeat says and what it does not, beside the table that does where there is one. */
const proves = (h) => (consumers(h).length === 0 && h.notRead !== true && (h.consumerHealth?.state ?? "unknown") === "unknown" ? "" : `A heartbeat alone does not prove a queue is served${consumers(h).length > 0 ? ": this table does" : ""}.`);
function takers(view, h) {
  const s = view.data.snapshot;
  const rows = consumers(h);
  if (rows.length === 0) return note(h.notRead === true ? "Who takes its jobs is not known: its row was not read." : consumerHealthText(h.consumerHealth));
  const table = tableOf(`Who takes the jobs of ${h.name}`, ["Queue", "Its worker", "Last look", "Last job", "In it"], rows.map((c) => {
    const queue = c.role === "host" ? hostQueueName(h.name) : "pi-jobs";
    const counts = list(s.queueCounts).find((q) => q.queue === queue)?.counts ?? null;
    const waits = counts === null ? null : (Number(counts.waiting) || 0) + (Number(counts.paused) || 0) + (Number(counts.delayed) || 0) + (Number(counts.prioritized) || 0);
    const [status, word] = VERDICTS[c.verdict] ?? VERDICTS.unknown;
    return [ref(html`<span class="code">${queue}</span>`, queue), ui.badge(status, word), c.lastFetchAt === null || c.lastFetchAt === undefined ? "not seen" : timeHtml(c.lastFetchAt, view.now), c.lastTakenAt === null || c.lastTakenAt === undefined ? "none seen" : timeHtml(c.lastTakenAt, view.now), waits === null ? "not read" : waits === 0 ? "nothing" : `${waits} ${waits === 1 ? "waits" : "wait"}`];
  }));
  return html`${table}${list(h.consumerHealth?.rows).some((c) => c.role === "sandbox" && ["failed", "stalled"].includes(c.verdict)) ? note("The one that prepares sandboxes has stopped, so a new sandbox is not made here.") : null}`;
}

/** The jobs in a machine's own line, waiting or due later, or null where its counts were not read. */
const lineOf = (s, name) => {
  const counts = list(s.queueCounts).find((q) => q.queue === hostQueueName(name))?.counts ?? null;
  return counts === null ? null : ["waiting", "paused", "delayed", "prioritized"].reduce((n, k) => n + (Number(counts[k]) || 0), 0);
};
/**
 * What becomes of its jobs while a machine is late or gone, in one sentence, or null while it beats. Late here is the receiver's own
 * bound (`ROUTE_FRESH_MS`, three missed beats), from which no job is sent to it that another can run; the page's word Late comes at a
 * minute. Where the registry was read whole and no other machine beats, nothing takes the shared jobs either.
 */
export function silentText(s, name, h) {
  const age = h === null ? null : beatAgeOf(h);
  if (h !== null && (h.notRead === true || age === null || age <= ROUTE_FRESH_MS)) return null;
  const others = list(s.hostBudgets).filter((o) => o.name !== name && beatAgeOf(o) !== null && beatAgeOf(o) <= ROUTE_FRESH_MS).length;
  const own = lineOf(s, name);
  const now = own === null || own === 0 ? "" : `, ${own} now`;
  const lead = h === null ? (awayOf(s, name) === null ? "It is gone" : "It does not answer") : "It has missed three heartbeats";
  if (others > 0) return `${lead}: another machine takes the shared jobs, and those for ${name} alone wait in its line${now}.`;
  if (hostsUnread(s) || registryReadInPart(s)) return `${lead}: those for ${name} alone wait in its line${now}. Whether another machine takes the shared jobs is not known.`;
  return `${lead}, and no other machine beats: the shared jobs wait, and so do those for ${name} alone${now}.`;
}

/** What is on the machine, read once for its tiles and its list alike. */
function onIt(view) {
  const name = nameOf(view), s = view.data.snapshot, h = machineOf(view), mine = hostQueueOf(name);
  return {
    name, s, h, active: list(s.active).filter((j) => j.host === name), leftovers: jobsOf(h).filter((j) => j.o),
    waiting: h === null ? list(s.waiting?.rows).filter((j) => j.host === name || j.queue === hostQueueName(name)) : waitsFor(s, h),
    gap: activeText(s, name), floor: waitingFloor(s.waiting, mine), pausedUnread: waitingPausedUnread(s.waiting, mine), readWaits: Boolean(s.waiting) && !s.waiting.unreachable,
  };
}

const SLOT_HELP = Object.freeze({
  what: "Slot", docs: "docs/console.md#machine-and-venue",
  body: "Room for one job at a time. How many there are is set in Settings. A question that waits for you holds none: its sandbox sleeps and keeps its memory, until you answer or the disk is nearly full.",
});
/** The most lines under the tiles; the list has every one. */
export const JOBS_LINES = 4;
/**
 * `p-whc-jobs`: a tile for each slot, then the jobs that wait paused for an answer, which hold none, and those in line. Where the slots are not
 * known, or no row of the machine is left, the running jobs are lines too, so none is on the machine unseen.
 */
export function hostJobs(view) {
  // Issue #1734: of a machine that does not answer, the panel above says what was on it and what becomes of each; whether one is at work there nobody knows.
  if (awayOf(view.data?.snapshot, nameOf(view)) !== null) return null;
  const title = `Jobs on ${nameOf(view)}`;
  if (!view.data?.snapshot) return wfCard({ title, body: note("Not known: the jobs on this machine could not be read.") });
  const { s, h, active, waiting, gap, floor, pausedUnread, readWaits } = onIt(view);
  const sl = h === null ? null : rowSlots(s, h);
  const tiled = sl !== null && sl.unknown === null && sl.total !== null;
  const line = (j, mark, small, href = null) => ({ mark, small, title: html`${typeof j.project === "string" && j.project !== "" ? html`${ptagHtml(j.project, s)} ` : null}${jobTitle(view, j)}`, href: href ?? (RUN_ID_RE.test(String(j.jobId)) ? hrefOf("run", { id: j.jobId }) : null) });
  const held = active.map((j) => [j, pausedJob(view, j.jobId)]);
  const rows = [
    ...held.filter(([, w]) => w !== null).map(([j, w]) => line(j, askMark(view), html`waits for ${answerWords(view)}, ${forText(view, w.pause?.since ?? j.startedAt)}`, questionHref(view, w))),
    ...(tiled ? [] : held.filter(([, w]) => w === null).map(([j]) => line(j, "running", `at work, ${forText(view, j.startedAt)}`))),
    ...waiting.map((r) => line(r, waitIcon(view, r), Number.isFinite(r.queuedAt) ? `in line, ${forText(view, r.queuedAt)}` : "in line")),
  ];
  const notes = [gap, h?.jobsUnreadable ? JOBS_UNREAD_TEXT : null, readWaits ? null : "Waiting jobs could not be read.", floor?.text ?? null, pausedUnread?.text ?? null].filter((x) => x !== null);
  const nothing = rows.length > 0 || notes.length > 0 || tiled || sl?.unknown ? null : note("No job runs here, and none waits for this machine.");
  return wfCard({
    title, help: h === null ? null : SLOT_HELP, end: html`<a class="link" href="#p-whc-list">Open the list</a>`,
    body: html`${h === null ? null : slotTiles(view, h, sl, { doing: true })}${rows.length === 0 ? null : ui.lineList(rows.slice(0, JOBS_LINES))}${moreLink(rows.length - JOBS_LINES, "#p-whc-list")}${nothing}${notes.map((t) => note(t))}`,
  });
}

/** `p-whc-list`, behind Open the list and Who takes its jobs: each attempt with Cancel and Remove, and which worker serves its lines. */
export function hostJobsList(view) {
  const name = nameOf(view);
  const title = `Every job on ${name}`;
  if (!view.data?.snapshot) return wfCard({ title, body: note("Not known: the jobs on this machine could not be read.") });
  const { s, h, active, waiting, leftovers, gap, floor, pausedUnread, readWaits } = onIt(view);
  let runs = 0, asks = 0;
  const rows = active.map((j) => {
    const waits = pausedJob(view, j.jobId);
    if (waits === null) runs += 1; else asks += 1;
    const href = waits === null ? null : questionHref(view, waits);
    return [
      waits === null ? ui.mark() : askMark(view), taskOf(view, j), ref(runLink(j.jobId), j.jobId),
      waits === null ? html`${ui.badge("running", "Working")}<span class="reason">${sizeText(j.size)}</span>` : html`${ui.badge("parked", `Waits for ${answerWords(view)}`)}<span class="reason">${waits.asleep ? "It sleeps on disk and holds no slot and no memory." : `It holds no slot${waits.memMiB === null ? "" : `, and ${waits.memMiB / 1024} GiB of memory`}.`}</span>`,
      forText(view, waits?.pause?.since ?? j.startedAt),
      cellActs([href === null ? null : ui.btn({ kind: ["sm"], label: "Open the question", href }), jobAct(view, "cancel-active", "Cancel", j, { kind: "ghost", icon: "cancel" })]),
    ];
  });
  for (const j of leftovers) {
    const named = orphanContainer(j);
    rows.push([
      ui.mark("fix"), html`a leftover container${j.p ? ` of ${j.p}` : null}`, namedId(j.id) && !String(j.id).startsWith("container:") ? ref(runLink(j.id), j.id) : html`<span class="muted">${String(j.id).startsWith("sha256:") ? "its id is not published" : "from before"}</span>`,
      html`${ui.badge("refused", whileJobEnded(j) ? "Not seen to stop" : "Left over")}<span class="reason">${leftoverSays(j)}</span>`, forText(view, Number(j.at)),
      cellActs([named === null ? null : ask(view, "host-leftover-remove", "Remove", { hidden: [["name", named.name]], kind: "ghost", icon: "cancel" })]),
    ]);
  }
  for (const r of waiting.slice(0, MACHINE_LINE_MAX)) {
    rows.push([waitIcon(view, r), taskOf(view, r), ref(runLink(r.jobId), r.jobId), html`${ui.badge("idle", "In line")}<span class="reason">${waitHtml(view, r)}.${askedText(s, r)}</span>`, forText(view, r.queuedAt), cellActs(waitActs(view, r))]);
  }
  // Its row does not list every job, or was not read just now: that no job is in it does not say that none runs.
  const unlisted = h !== null && rowSlots(s, h).unknown !== null;
  const parts = [
    gap === null && runs === 0 ? (unlisted ? "none is known to run" : "nothing runs") : runs > 0 ? `${gap === null ? "" : "at least "}${plural(runs, "run", "run")}${runs === 1 ? "s" : ""}` : "what runs is not known",
    asks > 0 ? `${asks} ${asks === 1 ? "waits" : "wait"} for an answer` : null,
    !readWaits ? "the line was not read" : waiting.length > 0 ? `${floor === null ? "" : "at least "}${waiting.length} in line` : null,
  ].filter((x) => x !== null);
  const unnamed = leftovers.filter((j) => orphanContainer(j) === null).length;
  const gone = h === null && noRow(view).kind === "gone";
  const silent = h !== null || gone ? silentText(s, name, h) : null;
  const looks = byHand(view, handOf(view, h, ["stopped", "late"]));
  return wfCard({
    title, sub: rows.length === 0 && gap === null && readWaits && floor === null ? null : parts.join(", "),
    body: html`${rows.length > 0 ? tableOf(title, [{ name: WHAT_IT_IS }, "Task", "Attempt", "State", { words: "For", num: true }, { name: "What you can do" }], rows, { cls: "wt--close wt--at" }) : note(gap !== null || !readWaits ? "None was read." : floor !== null ? `${unlisted ? "None is known to run here." : "No job runs here."} Whether one waits for this machine is not known.` : unlisted ? "None is known to run here, and none waits for this machine." : "No job runs here, and none waits for this machine.")}${gap === null ? null : note(gap)}${h?.jobsUnreadable ? note(JOBS_UNREAD_TEXT) : null}${Number(h?.jobsMore) > 0 ? note(`${plural(Number(h.jobsMore), "more running job")} it did not list.`) : null}${waiting.length > MACHINE_LINE_MAX ? note(html`${waiting.length - MACHINE_LINE_MAX} more in line on <a class="link" href="${hrefOf("jobs")}#p-wjc-hall">Jobs</a>.`) : null}${readWaits ? null : note("Waiting jobs could not be read.")}${floor === null ? null : note(floor.text)}${pausedUnread === null ? null : note(pausedUnread.text)}${leftovers.length > 0 ? html`${unnamed > 0 && view.role === "agent" ? note(`Which containers they are is ${LEFT_OUT_TEXT}.`) : unnamed > 0 ? note(`${unnamed === 1 ? "One of them did" : `${unnamed} of them did`} not publish which container it is; Remove all leftovers takes every one its container engine lists.`) : null}${acts([leftovers.length > 1 || unnamed > 0 ? ask(view, "host-leftover-remove", "Remove all leftovers", { hidden: [["all", "1"]], kind: "danger", icon: "cancel" }) : null])}${note("Its room comes back within seconds once the container is gone.")}${blockedNote(view)}${byHand(view, [...new Map(leftovers.map(orphanCommand).filter((argv) => argv !== null).map((argv) => [argv.join(" "), argv])).values()])}` : null}${looks}`,
  });
}

/** `p-whc-takers`, behind Who takes its jobs: which worker serves its two lines, and what a heartbeat does not prove. */
export function hostTakers(view) {
  const s = view.data?.snapshot ?? null, h = machineOf(view), name = nameOf(view);
  if (s === null || (h === null && noRow(view).kind !== "gone")) return html``;
  const silent = silentText(s, name, h);
  return wfCard({
    title: "Who takes its jobs",
    body: h === null ? note(silent) : html`${silent === null ? null : note(silent)}${takers(view, h)}${note(h.notRead === true || beatAgeOf(h) === null ? `Its last heartbeat was not read this time. ${proves(h)}` : `Last heartbeat ${ageText(beatAgeOf(h))} ago; one is late past 1 minute. ${proves(h)}`)}`,
  });
}

// ---- where its jobs run ------------------------------------------------------------------------------------------------------

/** When doctor last checked a venue there for real, off its published `live.*` checks, and how it went: only what they say. */
function liveCheck(doctor) {
  if (doctor === null || doctor.unreadable) return null;
  const rows = list(doctor.checks).filter((c) => String(c.id).startsWith("live."));
  if (rows.length === 0) return null;
  // An agent's copy names a check and not how it ended.
  return { at: doctor.at, failed: rows.some((c) => c.level === "fail"), unsaid: rows.some((c) => c.level === undefined || c.level === null) };
}
export function hostVenues(view) {
  const h = machineOf(view);
  if (h === null) return html``;
  const end = html`<a class="link" href="${hrefOf("venues")}">Compare all venues</a>`;
  const title = "Where jobs run here";
  if (!h.backends || !Array.isArray(h.backends.blessed)) return wfCard({ title, end, body: note(`Not known: ${h.name}'s worker does not publish its venues.`) });
  const seen = venuesView([h]);
  const live = liveCheck(doctorOf(view.data?.snapshot, h.name));
  const gap = doctorGap(view, h.name);
  const only = h.backends.blessed.length === 1;
  const asks = (venue) => {
    const rows = venue.properties.flatMap((p) => p.flooredOn.map((f) => ({ property: p.property, ...f })));
    if (rows.length === 0) return !h.backends.blessed.includes(venue.name) ? "" : view.role === "agent" ? LEFT_OUT_TEXT : "nothing";
    return html`${rows.map((f, i) => html`${i > 0 ? ", " : null}<span class="code">${f.property}=${f.want}</span> ${f.meets ? "meets it" : "falls below it"}`)}`;
  };
  const rows = seen.venues.map((venue) => [
    html`<a class="link" href="${venueHref(venue.name)}">${venue.name}</a>`,
    h.backends.blessed.includes(venue.name) ? (h.backends.default === venue.name ? "allowed, the default" : "allowed") : "not allowed",
    asks(venue),
    !h.backends.blessed.includes(venue.name) ? "" : live === null ? (gap === null ? "not checked" : `not known: ${gap}`) : only ? html`${timeHtml(live.at, view.now)}, ${live.failed ? "failed" : live.unsaid ? `how it ended is ${LEFT_OUT_TEXT}` : "passed"}` : html`${timeHtml(live.at, view.now)}: which one is not said`,
  ]);
  for (const other of seen.others) rows.push([html`<span class="code">${other.name}</span>`, "allowed", "this console does not know it", ""]);
  const os = seen.venues.filter((v) => v.openshell !== null && v.blessedOn.length > 0).map((v) => ({ name: v.name, ...v.openshell[0] }));
  const gateway = (o) => (o.unpublished ? "not published" : { local: "on this machine", remote: "on another machine", unknown: "not known since its worker started" }[o.gateway] ?? notSaid(view));
  return wfCard({
    title, end,
    body: html`${tableOf(title, [VENUE_LABEL, ref(`On ${h.name}`, h.name), "What it asks of it", "Checked for real"], rows)}${note("A venue's promise is proved by pi-dispatch, or asserted by something else that it cannot check. Each promise in full stands under Fleet > Venues.")}${fold("OpenShell here", null, os.length === 0 ? note(`Not allowed on ${h.name}, so it runs no gateway.`) : props(os.flatMap((o) => [[`${o.name}: engine`, o.engine ?? notSaid(view)], [`${o.name}: its gateway`, gateway(o)], [`${o.name}: modes`, list(o.modes).join(", ") || notSaid(view)]])))}`,
  });
}

// ---- its kept sandboxes ------------------------------------------------------------------------------------------------------

const SHELL_VENUES = Object.freeze(["local", "podman"]);
export function hostKept(view) {
  const h = machineOf(view);
  if (h === null) return html``;
  const title = "Kept sandboxes";
  const end = operatorOf(view) ? html`<a class="link" href="${hrefOf("sandboxes")}">Every sandbox</a>` : null;
  const hours = h.sandboxRetentionHours;
  const unread = operatorOf(view) && view.data?.sandboxHostsUnread === true ? note("The terminal targets could not be read, so where Open goes is not known.") : null;
  const count = Array.isArray(h.sandboxes) ? h.sandboxes.length + (Number(h.sandboxesMore) || 0) : null;
  const sub = hours === 0 ? (count > 0 ? `${count}, and no new one is kept here` : "none are kept here") : hours === null || hours === undefined ? "for how long is not published" : `${count === null ? "" : `${count}, `}for ${plural(Number(hours), "hour")} each`;
  if (!Array.isArray(h.sandboxes)) return wfCard({ title, sub, end, body: html`${note("Not known: its worker did not publish a list of kept sandboxes.")}${unread}` });
  const more = Number(h.sandboxesMore) > 0 ? note(`${plural(Number(h.sandboxesMore), "more kept sandbox", "more kept sandboxes")}, not listed here.`) : null;
  if (h.sandboxes.length === 0) return wfCard({ title, sub, end, body: html`${note(hours === 0 ? "This machine keeps no sandbox of a run that ended." : rowLastSeen(view.data?.snapshot, h) ? "None was kept when its row was last read." : "None is kept now.")}${more}${unread}` });
  const runs = list(view.data?.hostHistory?.records);
  let anyShell = false;
  const pins = [];
  const rows = h.sandboxes.map((x) => {
    const id = x.id ?? x.jobId;
    const digest = typeof id !== "string" || id.startsWith("sha256:");
    const pinned = (x.pin ?? x.pinned) === true;
    const over = Number.isFinite(x.until) && x.until <= view.now;
    const shell = SHELL_VENUES.includes(x.v ?? x.venue);
    const record = digest ? null : runs.find((r) => r?.jobId === id) ?? null;
    if (shell && !digest && (!over || pinned)) anyShell = true;
    if (shell && !digest && over && !pinned) pins.push(["pi-dispatch", "sandbox", id, "--pin"]);
    const until = Number.isFinite(x.until) ? clockHtml(x.until, view.now) : "not published";
    return [
      digest ? html`<span class="muted">its id is not published</span>` : ref(runLink(id), id), record === null ? html`<span class="muted">not known here</span>` : taskOf(view, record),
      html`${pinned ? html`pinned, until ${until}` : over ? html`its time was over ${until}` : until}${shell || (view.role === "agent" && (x.v ?? x.venue ?? null) === null) ? null : html`<span class="reason">${x.v ?? x.venue ?? "its venue"} has no shell to open.</span>`}`,
      operatorOf(view) && shell && !digest ? cellActs([over && !pinned ? null : sandboxNativeLink({ id, host: h.name, label: "Open", icon: "terminal" }), pinned ? null : ask(view, "sandbox-pin", over ? "Pin it to open it again" : "Pin", { hidden: [["id", id]], kind: "ghost", icon: "flag" })]) : "",
    ];
  });
  const target = view.data?.sandboxHosts?.hosts?.[h.name] ?? null;
  const unset = unread !== null ? unread : anyShell && operatorOf(view) && target === null ? note(html`This console was not told how to reach ${h.name} for Open. <a class="link" href="${settingsHref(h.name)}#p-whsc-f5">Set it</a>`) : null;
  return wfCard({
    title, sub, end,
    body: html`${tableOf(title, ["Run", "Task", "Kept until", { name: "What you can do" }], rows)}${note(html`Each keeps the run's clone, <span class="code">prompt.md</span> and <span class="code">event.json</span>, the text of the issue with them.`)}${more}${unset}${byHand(view, [["pi-dispatch", "sandbox", "--list"], ...pins.slice(0, 1)])}`,
  });
}

// ---- its labels and versions -------------------------------------------------------------------------------------------------

const shortDigest = (digest) => (digest.startsWith("sha256:") ? digest.slice(0, 15) : digest.slice(0, 12));
/** One published value beside every other machine's: the same, not the same, or not known while one of them publishes none. */
function beside(view, h, key) {
  const peers = list(view.data?.snapshot?.hostBudgets).filter((p) => p && p.name !== h.name);
  if (!h[key]) return null;
  const part = othersInPart(view, h);
  if (peers.length === 0) return part ? "the others were not read" : "the only machine";
  if (peers.some((p) => !p[key])) return "whether the others have the same is not known: not every one publishes it";
  const apart = peers.filter((p) => p[key] !== h[key]).map((p) => p.name);
  if (apart.length === 0 && part) return "the same where it was read";
  return apart.length === 0 ? (peers.length === 1 ? `the same as ${peers[0].name}'s` : "as the others") : `not the same as ${listed(apart.slice(0, 3))}${apart.length > 3 ? ` and ${apart.length - 3} more` : ""}`;
}
const PRINTS = Object.freeze([["Triggers file", "fpCron"], ["Dollar caps", "fpUsd"], ["Projects", "fpProjects"], ["Envelope", "fpEnvelope"]]);
const profiles = (h, prefix) => list(h.caps).filter((cap) => typeof cap === "string" && cap.startsWith(prefix)).map((cap) => cap.slice(2));

export function hostLabels(view) {
  const h = machineOf(view);
  if (h === null) return html``;
  const operator = operatorOf(view);
  const labels = labelsOf(h);
  const offer = upgradeOfferOf(view, h);
  const asked = upgradeAskedLine(view, h.name, h, "wf-sys__l");
  const code = (x) => html`<span class="code">${x}</span>`;
  const digest = typeof h.imageDigest === "string" && h.imageDigest !== "" ? h.imageDigest : null;
  const profileText = (names, what) => (names.length === 0 ? "none" : line(names.map((n, i) => html`${i > 0 ? ", " : null}${code(n)}`), `: ${what}`));
  const skew = hostSkewText(h);
  const last = beatAgeOf(h);
  // An agent's copy has no labels and no profiles, which is not that the machine has none, whatever else of its list the copy keeps (its probes).
  const none = notSaid(view), capsLeft = h.capsSeen === false || view.role === "agent";
  return wfCard({
    title: "Labels and versions", end: operator ? html`<a class="link" href="${settingsHref(h.name)}#p-whsc-f1">Change</a>` : null,
    body: html`${props([
      ["Labels", labels.length > 0 ? html`${labels.map((l, i) => html`${i > 0 ? " " : null}<span class="lbl">${l}</span>`)}` : capsLeft ? none : "none"],
      ["pi-dispatch", html`${h.version ?? none}${offer === null || asked !== null ? null : html` ${ask(view, "host-upgrade", `Upgrade to ${offer.to}`, { icon: "rerun", hidden: [["version", offer.to]] })}`}`],
      ["pi", typeof h.piVersion === "string" && h.piVersion !== "" ? `${h.piVersion} in its jobs` : none],
      ["Job image", html`${operator && h.image ? code(h.image) : null}${digest === null ? html`${operator && h.image ? html`<small>its digest is ${none}</small>` : none}` : html`<small title="${digest}">${shortDigest(digest)}, ${beside(view, h, "imageDigest")}</small>`}`],
    ])}${asked}${fold("What it published", last === null ? "its row, as last seen" : `its row, ${ageText(last)} ago`, html`${props([
      ["Started", line(h.startedAt ? timeHtml(Number(h.startedAt), view.now) : none, operator && h.pid ? `, process ${h.pid}` : null)],
      ["Jobs at once", h.concurrency ?? none],
      ["Time zone", html`${h.tz ?? none}${h.tz ? `, ${beside(view, h, "tz")}` : null}`],
      ["Clock", skew ?? (Number.isSafeInteger(h.skewMs) ? "in step with this console's" : "not known")],
      ["Queues", h.routes === false || h.routes === "false" ? line(code("pi-jobs"), " alone: it takes shared jobs only") : html`${code(hostQueueName(h.name))} ${code("pi-jobs")}`],
      ["Secret profiles", capsLeft ? none : profileText(profiles(h, "s:"), "a job that asks for one comes here")],
      ["Wait profiles", capsLeft ? none : profileText(profiles(h, "w:"), "a job that waits on one comes here")],
      ...PRINTS.map(([words, key]) => [words, h[key] ? line(code(String(h[key]).slice(0, 8)), `, ${beside(view, h, key)}`) : none]),
      ["Last heartbeat", last === null ? "not read this time" : `${ageText(last)} ago; its row goes after 90s without one`],
    ])}${h.noExpiry === true ? note(HOST_NO_EXPIRY_TEXT) : null}`)}${offer === null || asked !== null ? null : byHand(view, upgradeFold(offer.to))}`,
  });
}

// ---- doctor ------------------------------------------------------------------------------------------------------------------

/** One chip a section of doctor: how it ended there, or that it looked at nothing. */
function sections(checks, whole, bad) {
  return html`<div class="hd-secs">${DOCTOR_SECTIONS.map((section) => {
    const found = checks.filter((c) => String(c.id).startsWith(`${section}.`));
    const fails = found.filter((c) => c.level === "fail").length;
    const warns = found.filter((c) => c.level === "warn").length;
    // Its copy leaves out how a check ended: only where doctor counted nothing wrong did each of them pass.
    const unsaid = bad && found.some((c) => c.level === undefined || c.level === null);
    const state = fails > 0 ? "failing" : warns > 0 ? "warning" : unsaid ? `how it ended is ${LEFT_OUT_TEXT}` : found.length > 0 ? "passing" : whole ? "nothing to check here" : "nothing published";
    return html`<span class="hd-sec${fails > 0 ? " tone-failed" : warns > 0 ? " tone-attention" : found.length > 0 && !unsaid ? "" : " hd-sec--off"}">${ui.icon(fails > 0 ? "failed" : warns > 0 ? "attention" : found.length > 0 && !unsaid ? "done" : "minus", { size: "sm" })}${section}<span class="sr">: ${state}</span></span>`;
  })}</div>`;
}
export function hostDoctor(view) {
  const s = view.data?.snapshot ?? null;
  const name = nameOf(view);
  const operator = operatorOf(view);
  const title = "Doctor";
  const d = s === null ? null : doctorOf(s, name);
  const run = html`${operator ? doctorAskedLine(view, name, d && !d.unreadable ? d.at : null) : null}${acts([ask(view, "host-doctor", "Run doctor", { icon: "doctor" })])}${blockedNote(view)}${byHand(view, [["pi-dispatch", "doctor"], ...handOf(view, machineOf(view), ["doctor"])])}`;
  if (d === null) {
    const unread = s === null || Boolean(s.doctor?.unreachable);
    return wfCard({ title, body: html`${note(unread ? "Not known: the doctor results could not be read. The next refresh tries again." : hostsUnread(s) ? "Not known: which machines there are could not be read, so neither were their doctor results." : `Doctor has not run on ${name}, so this page cannot say how it is set up.`)}${run}` });
  }
  if (d.unreadable) return wfCard({ title, body: html`${note("Its published result cannot be read (a worker of another version may have written it).")}${run}` });
  const checks = list(d.checks);
  const problems = doctorProblems(d);
  const hidden = Number(d.more ?? 0);
  const rows = problems.map((c) => said(c.level === "fail" ? ui.mark("fix") : null, c.label, [c.fix ?? null, html`<span class="code">${c.id}</span>`]));
  return wfCard({
    title, sub: html`${doctorCountsText(d)}, ${timeHtml(d.at, view.now)}`,
    body: html`${doctorStale(d) ? says("attention", ui.mark("fix"), html`<b>This result is old.</b> It is older than two of its runs (every ${d.every}h), so it may no longer describe the machine.`) : null}${!operator ? (problems.length > 0 ? note("What it found is an operator's to read.") : null) : rows.length > 0 ? html`<ul class="wf-next">${rows}</ul>` : hidden > 0 ? null : note("Every check passed.")}${hidden > 0 ? note(`${plural(hidden, "more check")} not published; Run doctor on the machine itself names them all.`) : null}${run}${fold("What it looked at", `${DOCTOR_SECTIONS.length} parts`, html`${sections(checks, hidden === 0, Number(d.counts?.fail ?? 1) + Number(d.counts?.warn ?? 1) > 0)}${note(`${DOCTOR_SECTIONS.length} parts. A part with a line ${hidden === 0 ? "has nothing to check here" : "has nothing to check here, or its checks were not published"}.${d.openshell ? " The openshell venue was judged." : ""}`)}${note(html`It was ${doctorByText(d)}${d.version ? `, pi-dispatch ${d.version}` : null}.${d.workerRun && !d.by?.worker ? ` It took the place of its worker's own run${operator && d.workerRun.uid !== undefined ? ` (uid ${d.workerRun.uid})` : ""}, so it shows what another account sees there.` : null}`)}`)}`,
  });
}

/** Doctor's check that the concurrency is above the slot budget, as `{ concurrency, budget }`, or null. */
export function concurrencyAboveBudget(view, name) {
  for (const c of list(doctorOf(view.data?.snapshot, name)?.checks)) {
    const m = /\bconcurrency \(?(\d{1,4})\)? is above this host's slot budget(?: of)? \(?(\d{1,4})\)?/i.exec(String(c?.label ?? ""));
    if (m && Number(m[2]) >= 1) return { concurrency: Number(m[1]), budget: Number(m[2]) };
  }
  return null;
}

// ---- the rest of it ----------------------------------------------------------------------------------------------------------

/** The page's one mark for a part of it that fails. */
const failMark = () => ui.mark("fix");
/** What doctor found in short, `[words, fails]`, or that it is not known. */
function doctorShort(s, name) {
  const d = s === null ? null : doctorOf(s, name);
  if (d === null) return [s === null || Boolean(s.doctor?.unreachable) || hostsUnread(s) ? "not known" : "has not run", false];
  if (d.unreadable) return ["its result cannot be read", false];
  const n = (v) => (Number.isSafeInteger(v) && v > 0 ? v : 0);
  const fail = n(d.counts?.fail), warn = n(d.counts?.warn);
  const found = [fail > 0 ? `${plural(fail, "check fails", "checks fail")}` : null, warn > 0 ? `${warn}${fail > 0 ? "" : warn === 1 ? " check" : " checks"} ${warn === 1 ? "warns" : "warn"}` : null].filter((x) => x !== null);
  return [`${found.length === 0 ? "every check passed" : found.join(", ")}${doctorStale(d) ? ", an old result" : ""}`, fail > 0];
}
/** Who serves its two lines, in short: only what its worker's own look says. */
function servedShort(h) {
  const rows = consumers(h);
  if (h.notRead === true || rows.length === 0) return "not known";
  const bad = rows.filter((c) => ["failed", "stalled"].includes(c.verdict)).length;
  if (bad > 0) return `${bad} of ${plural(rows.length, "line")} ${bad === 1 ? "is" : "are"} not served`;
  if (!rows.every((c) => ["idle", "busy"].includes(c.verdict))) return [...new Set(rows.filter((c) => !["idle", "busy"].includes(c.verdict)).map((c) => (VERDICTS[c.verdict] ?? VERDICTS.unknown)[1].toLowerCase()))].join(", ");
  return rows.length === 2 ? "both lines are served" : `${plural(rows.length, "line is", "lines are")} served`;
}
function keptShort(view, h) {
  const hours = h.sandboxRetentionHours;
  if (!Array.isArray(h.sandboxes)) return "not known";
  const count = h.sandboxes.length + (Number(h.sandboxesMore) || 0);
  if (hours === 0) return count > 0 ? `${count}, and no new one is kept` : "none are kept here";
  return `${count === 0 ? (rowLastSeen(view.data?.snapshot, h) ? "none when its row was last read" : "none now") : count}${hours === null || hours === undefined ? "" : `, for ${plural(Number(hours), "hour")} each`}`;
}
/** The first of some names, and how many more there are. */
const few = (names, none) => (names.length === 0 ? none : `${names.slice(0, 3).join(", ")}${names.length > 3 ? ` and ${names.length - 3} more` : ""}`);

/** `p-whc-rest`: a line for each part that is fine or seldom needed, with its value now. */
export function hostRest(view) {
  const h = machineOf(view), s = view.data?.snapshot ?? null, name = nameOf(view), operator = operatorOf(view);
  const why = h === null ? noRow(view).kind : null;
  if (why === "unknown" || why === "renamed") return html``;
  const [found, fails] = doctorShort(s, name);
  const doctor = { icon: fails ? failMark() : "doctor", title: "Doctor", small: found, href: "#p-whc-doctor" };
  const leave = operator ? { icon: "edit", title: "Rename or retire", href: hrefOf("host-retire", { name }) } : null;
  if (h === null) return wfCard({ title: ui.REST_TITLE, body: ui.ways([doctor, why === "gone" ? leave : null]) });
  const blessed = list(h.backends?.blessed);
  const live = liveCheck(doctorOf(s, name));
  const offer = upgradeOfferOf(view, h);
  const probes = probeNamesOf(h);
  const left = h.capsSeen === false || view.role === "agent";
  return wfCard({ title: ui.REST_TITLE, body: ui.ways([
    doctor,
    { icon: "box", title: "Where jobs run here", small: blessed.length === 0 ? "not published" : `${few(blessed)}${live === null ? "" : live.failed ? ", its check failed" : live.unsaid ? "" : ", checked"}`, href: "#p-whc-venues" },
    { icon: "queue", title: "Who takes its jobs", small: servedShort(h), href: "#p-whc-takers" },
    { icon: "terminal", title: "Kept sandboxes", small: keptShort(view, h), href: "#p-whc-kept" },
    { icon: "tag", title: "Labels and versions", small: few(labelsOf(h), left ? notSaid(view) : "no label"), href: "#p-whc-labels" },
    offer === null ? null : { icon: "rerun", title: `Upgrade to ${offer.to}`, small: `it runs ${h.version}`, href: "#p-whc-labels" },
    { icon: "beat", title: "Health probes", small: probes === null ? (view.role === "agent" ? notSaid(view) : "not known") : few(probes, "none"), href: "#p-whc-probes" },
    leave,
  ]) });
}
