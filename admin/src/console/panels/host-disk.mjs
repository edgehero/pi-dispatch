/**
 * A machine's disk (issue #1422, issue #1715, the WorkDiskCalm card): will it get full, and what can go? Short on the machine's own page
 * (`hostDiskShort`), and a page of its own (`host-disk`): what can go with a bar for each kind and why the rest stays (`hostDisk`), what the
 * machine does by itself as a scale with its free space on it (`hostDiskAlone`), and the form of its marks (`hostDiskWhen`).
 *
 * THE DISK is the machine's own last look (`machine-view.mjs`): a part it did not measure leaves the split unknown, and never a zero.
 * Purple is not used here, for a full disk waits for nobody: what stays is dark, and what can go is grey.
 */
import { bytesWords, keptLine, unreadDiskWords } from "@edgehero/pi-dispatch/disk-doctor";
import { disksOf, holdUnmeasured, markedDisk } from "../../machine-view.mjs";
import { listed } from "../../words.mjs";
import { hrefOf } from "../addresses.mjs";
import { html } from "../html.mjs";
import * as ui from "../kit.mjs";
import { wfCard } from "./automation-page.mjs";
import { plural, timeHtml } from "./common.mjs";
import { list, note, operatorOf } from "./fleet-parts.mjs";
import { ask, askBlocked, blockedNote, machineOf, nameOf, pullImage, readOf, says } from "./machine-parts.mjs";

const USES = Object.freeze({ "build-cache": "Build cache", sandboxes: "Kept sandboxes", "job-images": "Job images", "run-files": "Files of runs", valkey: "The queue" });
/** Why the rest of a part stays, in the settings and counts of the record itself. */
function staysWhy(disk, id) {
  if (id === "build-cache") return `used in the last ${plural(disk.settings.cacheHours, "hour")}`;
  if (id === "sandboxes") return "pinned, or a question is open on it";
  if (id === "run-files") return "the daily sweep takes what is past its time";
  if (id === "valkey") return "all of it stays: the queue and its history";
  const kept = Object.entries(disk.images?.kept ?? {}).filter(([, n]) => n > 0);
  return disk.imagesUnread ? unreadDiskWords(disk.imagesUnread) : kept.length === 0 ? "none stays" : kept.map(keptLine).join("; ");
}
const WHERE = Object.freeze({ jobs: "the jobs", sandboxes: "the kept sandboxes", logs: "the logs", artifacts: "the kept files", checkpoints: "the checkpoints of durable runs", docker: "Docker", podman: "Podman" });
const diskName = (d, i, of) => (of === 1 ? null : d.ids.includes("docker") ? "Docker's own disk" : `The disk of ${listed(d.ids.map((id) => WHERE[id] ?? id))}`);

/** One disk to scale: other files, what pi-dispatch keeps, what may go, and free. `lead` draws its words as the page's key. */
function diskBar(split, lead) {
  const gb = (n) => Math.max(0, n / 1e9);
  const rows = [["other", split.other], ["keep", split.keep], ["may", split.may], ["free", split.free]];
  const total = rows.reduce((n, [, v]) => n + gb(v), 0);
  if (!(total > 0)) return null;
  // Shares of a fixed width: a bar's own numbers may be any size, and svgNum holds each to its range.
  let at = 0;
  const rects = rows.map(([kind, v]) => { const w = (gb(v) / total) * 460; const out = html`<rect class="wdk-${kind}" x="${ui.svgNum(at, 0, 460)}" y="0" width="${ui.svgNum(w, 0, 460)}" height="20"/>`; at += w; return out; });
  const go = split.least ? "can go, or more" : "can go";
  const key = lead
    ? html`<p class="sl-k"><span><i class="dkr-k1"></i>${bytesWords(split.other)} other files</span><span><i class="dkr-k2"></i>${bytesWords(split.keep)} stays</span><span><i class="dkr-k3"></i>${bytesWords(split.may)} ${go}</span></p>`
    : html`<ul class="wdk-key">${[["other", "other files"], ["keep", "stays"], ["may", go]].map(([kind, text]) => html`<li><span class="wdk-dot wdk-dot--${kind}"></span><b>${bytesWords(split[kind])}</b> ${text}</li>`)}</ul>`;
  return html`<svg class="wdk-bar" viewBox="0 0 460 20" preserveAspectRatio="none" role="img" aria-label="${bytesWords(split.other)} of other files, ${bytesWords(split.keep)} that stays, ${bytesWords(split.may)} that ${go}, ${bytesWords(split.free)} free">${rects}</svg>${key}`;
}
/** A disk's free space in words, and its bar where every part of it was measured. */
function diskFree(d, called, lead = false) {
  const free = !d.read ? html`<p class="wdk-n">${d.unmeasured ? "Not measured: Docker has no image left to measure with" : "Its free space was not measured"}</p>` : html`<p class="wdk-n"><b>${bytesWords(d.free)} free</b>${d.total === null ? null : ` of ${bytesWords(d.total)}`}</p>`;
  return html`<div class="dk">${called === null ? null : html`<h3 class="wf-h3">${called}</h3>`}${free}${d.split === null ? (d.read && d.uses !== null ? note("What takes the rest is not known: a part of it was not measured.") : null) : diskBar(d.split, lead)}</div>`;
}

const DISK_STATE = Object.freeze({
  cleaning: "It cleans up now.", "nothing-left": "Its last clean-up found nothing more that it may remove.", off: "It does not clean up to make room: every mark is set to 0.",
});
/** What its last clean-up took, or null for none. */
function lastClean(view, last) {
  if (!last) return null;
  const took = [last.sandboxes > 0 ? plural(last.sandboxes, "sandbox", "sandboxes") : null, last.images > 0 ? plural(last.images, "job image") : null, last.cacheBytes > 0 ? `${bytesWords(last.cacheBytes)} of build cache` : null].filter((x) => x !== null);
  return note(html`Its last clean-up, ${timeHtml(last.at, view.now)}, took ${took.length === 0 ? "nothing" : listed(took)}.`);
}

/** What the machine says of its disk: `{ disk }` with a record, or `{ say }` with why there is none, or null where there is nothing to say. */
function diskOf(view) {
  const disk = readOf(view).disk;
  if (disk === undefined) return view.role === "agent" || view.data?.machine === undefined ? { say: note("Its disk is not shown here.") } : null;
  if (disk?.unread) return { say: note("Not known: what the machine says of its disk could not be read. The next refresh tries again.") };
  if (disk === null) return machineOf(view) === null ? null : { say: html`${note(`Not known: ${nameOf(view)}'s worker does not publish its disk. A release that cleans up by itself does.`)}${blockedNote(view)}` };
  return { disk };
}
const OLD_LOOK_TEXT = "That is long ago for a look it takes every few minutes, so it may not be so any more.";
const oldLook = (view, disk) => view.now - disk.at > 30 * 60_000;
const cleanAct = (view, disk, options) => (holdUnmeasured(disk) ? pullImage(view) : ask(view, "host-disk-clean", disk.state === "nothing-left" ? "Check again" : "Free space now", { icon: "clock", ...options }));

/** `p-whc-disk`, on the machine's own page: how much is free, and one bar for each disk. */
export function hostDiskShort(view) {
  const got = diskOf(view);
  if (got === null) return html``;
  const name = nameOf(view);
  const more = html`<a class="link" href="${hrefOf("host-disk", { name })}">What fills it</a>`;
  if (got.say) return wfCard({ title: "Disk", body: got.say });
  const disks = disksOf(got.disk);
  const old = oldLook(view, got.disk) ? note(html`Measured ${timeHtml(got.disk.at, view.now)}. ${OLD_LOOK_TEXT}`) : null;
  return wfCard({ title: "Disk", end: html`${more}${cleanAct(view, got.disk)}`, body: html`${old}${disks.map((d, i) => diskFree(d, diskName(d, i, disks.length)))}` });
}

/** One kind of file on a disk: its name and why the rest of it stays, its bar beside the largest, and what may go of it. */
function diskRow(disk, r, most) {
  const none = r.id === "valkey" || r.removable === 0;
  const may = r.id === "run-files" && r.removable === null ? "not counted" : r.removable === null ? "not known" : none ? "nothing" : bytesWords(r.removable);
  const name = USES[r.id] ?? "A part this console does not know";
  const share = (n) => Math.max(0, Math.min(1, n / most)) * 100;
  const goes = r.bytes === null ? 0 : share(Math.min(r.removable ?? 0, r.bytes)), all = r.bytes === null ? 0 : share(r.bytes);
  const pct = (n) => ui.svgNum(n, 0, 100, 1);
  const bar = html`<svg height="16" width="100%" role="img" aria-label="${name}: ${r.bytes === null ? "not measured" : bytesWords(r.bytes)}, ${may} can go">${all - goes > 0 ? html`<rect class="dkr-k" width="${pct(all - goes)}%" height="16" rx="4"/>` : null}${goes > 0 ? html`<rect class="dkr-m" x="${pct(all - goes)}%" width="${pct(goes)}%" height="16" rx="4"/>` : null}</svg>`;
  return html`<li><b>${name}<small>${staysWhy(disk, r.id)}</small></b>${bar}<span><b>${may}</b><small>${r.bytes === null ? "not measured" : `of ${bytesWords(r.bytes)}`}</small></span></li>`;
}

/** `p-wdkc-now`, the disk's own page: what can go, one bar for each disk and one for each kind of file on it. */
export function hostDisk(view) {
  const got = diskOf(view);
  if (got === null) return html``;
  if (got.say) return wfCard({ title: "What can go", body: got.say });
  const { disk } = got;
  const disks = disksOf(disk);
  const old = oldLook(view, disk);
  const split = disks.map((d) => d.split);
  const whole = disk.usage !== null && split.some((x) => x !== null) && disks.every((d) => d.split !== null || !d.uses?.length);
  const may = split.reduce((n, x) => n + (x?.may ?? 0), 0), least = split.some((x) => x?.least === true);
  // Run files are not counted by their machine, so where nothing else can go it is not known that nothing can.
  const uncounted = disks.some((d) => list(d.uses).some((r) => r.id !== "valkey" && r.id !== "docker-other" && r.removable === null));
  const title = !whole || may === 0 && (least || uncounted) ? "What can go" : may === 0 ? "Nothing can go" : `${bytesWords(may)} ${least ? "or more " : ""}can go`;
  const parts = disks.map((d, i) => {
    const called = diskName(d, i, disks.length);
    const rows = list(d.uses).filter((r) => r.id !== "docker-other");
    const most = Math.max(1, ...rows.map((r) => r.bytes ?? 0));
    return html`${diskFree(d, called, true)}${rows.length === 0 ? null : html`<ul class="dkr"${called === null ? null : html` aria-label="${called}"`}>${rows.map((r) => diskRow(disk, r, most))}</ul>`}`;
  });
  const held = disk.hold === null ? null : disks.filter((d) => d.held);
  const hold = held === null ? null : holdUnmeasured(disk)
    ? says("attention", ui.mark("fix"), html`<b>No new job starts here, and a clean-up cannot end it.</b> Docker has no image left, so how full its disk is cannot be measured. Pull the job image: the next look measures it again.`)
    : says("attention", ui.mark("fix"), html`<b>No new job starts here.</b> ${held.map((d) => { const called = disks.length === 1 ? "Its disk" : diskName(d, 0, 2); return !d.read ? `The free space of ${called.replace(/^(?=Its|The)./, (c) => c.toLowerCase())} could not be measured at the last look.` : d.marks === null ? null : `${called} has ${bytesWords(d.free)} left; jobs start again at ${bytesWords(d.marks.again)}.`; }).filter((x) => x !== null).join(" ")} Running jobs finish. It cleans up by itself, and so does Free space now.`);
  // Where it may take nothing more, what fills the disk is not pi-dispatch's: only a person can take that away.
  const others = disk.state === "nothing-left" ? Math.max(0, ...split.map((x) => x?.other ?? 0)) : 0;
  return wfCard({
    title, sub: html`measured ${timeHtml(disk.at, view.now)}`, end: cleanAct(view, disk, { kind: "primary" }),
    body: html`${hold}${old ? note(OLD_LOOK_TEXT) : null}${DISK_STATE[disk.state] ? note(`${DISK_STATE[disk.state]}${others > 0 ? ` Other files on this machine take ${bytesWords(others)}. Free some there.` : ""}`) : null}${disk.usage === null ? note("What takes the room was not measured yet.") : null}${parts}${disk.imagesUnread ? note(`No image goes now: ${unreadDiskWords(disk.imagesUnread)}.`) : null}${lastClean(view, disk.last)}${askBlocked(view) === null ? null : blockedNote(view)}`,
  });
}

/** `p-wdkc-alone`: what it does by itself, as a scale with the free space on it, over the disk its marks are said of (`markedDisk`). */
export function hostDiskAlone(view) {
  const got = diskOf(view);
  const title = "What it does by itself";
  if (got === null) return html``;
  if (got.say) return wfCard({ title, body: note("Not known while its disk is not.") });
  const { disk } = got;
  const { low, critical } = disk.settings;
  const on = markedDisk(disk);
  const end = operatorOf(view) ? html`<a class="link" href="#p-wdkc-xwhen">Change when</a>` : null;
  const at = (n) => bytesWords(n);
  const clean = low === 0 ? null : on === null ? `${low}%` : at(on.marks.clean), hold = critical === 0 ? null : on === null ? `${critical}%` : at(on.marks.hold);
  const line = (tone, words, small) => html`<li class="dkl--${tone}"><i></i><span><b>${words}</b><small>${small}</small></span></li>`;
  const lines = html`<ul class="dkl">${line("c", clean === null ? "It cleans once a day" : `Above ${clean}, it cleans once a day`, "what is past its time goes")}${clean === null ? line("b", "It does not clean at once", "that mark is set to 0") : line("b", `Under ${clean}, it cleans at once`, "the oldest first, a few at a time")}${hold === null ? line("a", "Jobs start on a full disk too", "that mark is set to 0. A full disk then breaks running jobs") : line("a", `Under ${hold}, no new job starts`, `running jobs finish. ${on === null ? "It goes on by itself above it" : `It goes on at ${at(on.marks.again)}`}`)}</ul>`;
  return wfCard({ title, end, body: html`${on === null || !on.read ? note("Its free space was not measured, so where it stands is not drawn.") : diskScale(on, clean !== null, hold !== null)}${lines}${disksOf(disk).length < 2 || on === null ? null : note(`It has more than one disk, and each is looked at by itself. This is ${on.held ? "the one that holds its jobs back" : "the smallest that was measured"}.`)}` });
}
/** The scale: red where no job starts, yellow where it cleans at once, green above, and its free space on it. It ends at four times the clean-up mark, or at the whole disk. */
function diskScale(on, cleans, holds) {
  const { marks, free, total } = on;
  const lead = cleans ? marks.clean : holds ? marks.hold : 0;
  const top = lead === 0 ? total : Math.min(total, lead * 4);
  const x = (n) => Math.max(0, Math.min(100, (n / top) * 100));
  const pct = (n) => `${ui.svgNum(n, 0, 100, 2)}%`;
  const h = holds ? x(marks.hold) : 0, c = cleans ? Math.max(h, x(marks.clean)) : h, f = x(free);
  const band = (kind, from, to) => (to - from <= 0 ? null : html`<rect class="dkg-${kind}" x="${pct(from)}" y="44" width="${pct(to - from)}" height="14" rx="4"/>`);
  // Two marks close to each other would write over each other: then each stands on its own side.
  const near = c - h < 14;
  const mark = (n, bytes, anchor) => html`<text class="dkg-x" x="${pct(n)}" y="76" text-anchor="${anchor}">${bytesWords(bytes)}</text>`;
  const said = [`${bytesWords(free)} free.`, cleans ? `Under ${bytesWords(marks.clean)} it cleans up at once` : null, holds ? `${cleans ? "under" : "Under"} ${bytesWords(marks.hold)} no new job starts` : null].filter((t) => t !== null);
  return html`<svg class="dkg" height="80" width="100%" role="img" aria-label="${said[0]}${said.length > 1 ? ` ${said.slice(1).join(", ")}.` : ""}">${band("a", 0, h)}${band("b", h, c)}${band("c", c, 100)}<text class="dkg-n" x="${pct(f)}" y="16" text-anchor="${f < 12 ? "start" : f > 88 ? "end" : "middle"}">${bytesWords(free)}</text><line class="dkg-l" x1="${pct(f)}" x2="${pct(f)}" y1="22" y2="60"/>${holds ? mark(h, marks.hold, near ? "end" : "middle") : null}${cleans ? mark(c, marks.clean, near ? "start" : "middle") : null}</svg>`;
}
