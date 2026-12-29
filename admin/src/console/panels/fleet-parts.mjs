/**
 * What Fleet's pages share (issue #1361, the WorkFleetCalm, WorkJobsCalm, WorkLocksCalm and WorkVenuesCalm cards): the table and the note of the
 * one layout, a job and its task in a row, the buttons of the actions they offer, and what a waiting job's row says and offers.
 * Reads the snapshot's bounded projections alone, never a job's data. A title is a stranger's text, drawn for an operator alone
 * (`workTitles`, which no other role's load holds); its reference for every role.
 */
import { doctorHostsOf } from "../../doctor-view.mjs";
import { shortRef } from "../../words.mjs";
import { workItemOfRun } from "../../work-view.mjs";
import { PAGE_PATHS, hrefOf } from "../addresses.mjs";
import { html } from "../html.mjs";
import * as ui from "../kit.mjs";
import { waitActionsOf, waitContextOf, waitLinksOf, waitMoreHtml, waitNeedsPerson } from "../wait-words.mjs";
import { NEXT_REFRESH_TEXT, RUN_ID_RE, canAct, exactTimeHtml, plural, rowLastSeen, runLink as recordLink, unreadText, upgradeLeverCtx } from "./common.mjs";
import { JOBS_UNREAD_WORDS, LAST_SEEN_WORDS, NOT_BEATING_WORDS, slotOf, slotsOf, waitingSentence } from "./overview.mjs";

/** What a page read of the deployment's files: the snapshot's, or where Valkey did not answer the files as this console read them itself. */
export function filesRead(view) { return view.data?.snapshot ?? view.data?.files ?? null; }
export const list = (x) => (Array.isArray(x) ? x : []);
/**
 * Whether a leftover's job ended while its worker ran and its container was not seen to stop. Why it ended is not published: a person's
 * cancel, a time limit and a client that had to be killed leave the same row, so it is never said to be cancelled. One found when the
 * worker started is named by its container, and a digest says nothing of where it came from.
 */
export const whileJobEnded = (job) => !/^(?:container|sha256):/.test(String(job?.id));
/** What holds the slots leftovers hold, in words. */
export const heldByWords = (jobs) => (jobs.every(whileJobEnded) ? `held by ${jobs.length === 1 ? "a job" : "jobs"} that ended` : `held by ${jobs.length === 1 ? "a leftover container" : "leftover containers"}`);
export const operatorOf = (view) => view?.role === "operator";
export const runLink = (id) => recordLink(id, { pulse: true });
export const hostHref = (name) => hrefOf("host", { name });
export const venueHref = (name) => hrefOf("venues", { name });
export const linkHost = (name) => (typeof name === "string" && name !== "" ? html`<a class="link" href="${hostHref(name)}">${name}</a>` : "machine not published");
export const note = (body) => html`<p class="wf-sys__l">${body}</p>`;
export const spaced = (parts) => html`${parts.filter((p) => p !== null && p !== undefined).map((p, i) => html`${i > 0 ? " " : null}${p}`)}`;
/** A row's buttons, or null for none. */
export const acts = (parts) => (parts.some((p) => p !== null && p !== undefined) ? html`<div class="tk__acts">${spaced(parts)}</div>` : null);
/** A page's words where no snapshot was read, in the words of the cause (issue #1073). */
export const fleetUnreadText = (view) => unreadText(view, { lead: "The deployment's Valkey could not be read", retry: NEXT_REFRESH_TEXT });

/** The same buttons in a table's cell, where they stand under each other once the row's words need the room. */
export const cellActs = (parts) => (parts.some((p) => p !== null && p !== undefined) ? html`<div class="formrow">${spaced(parts)}</div>` : null);

/** The name of a column that holds a row's status mark. */
export const WHAT_IT_IS = "What it is";
/**
 * A table of the one layout, in a named box that scrolls sideways where it does not fit, its preview above it. A head is its words,
 * or `{ words, num, name }`: `num` lines its column up as numbers, `name` names a column with no words. A row is its cells,
 * `{ id, cells }` where something points at it, or `{ group }`, a heading across the table. `stack` lays each row out under itself,
 * its button beside it, where the card is too narrow for the columns (issue #1362): a phone, or a card beside a list.
 */
export function tableOf(label, heads, rows, { cls = null, stack = false } = {}) {
  const cols = heads.map((h) => (typeof h === "string" ? { words: h } : h));
  const cell = (c, i) => html`<td${cols[i].num ? html` class="num"` : stack && cols[i].name ? html` class="wt__go"` : null}${stack && i > 0 && cols[i].words && c !== "" ? html` data-l="${cols[i].words}"` : null}>${c}</td>`;
  // What a row is stands in a column as wide as its mark, and a group's rows stand under its heading.
  const kinds = ["wt", ...(cls === null ? [] : [cls]), ...(cols[0].name === WHAT_IT_IS ? ["wt--slot"] : []), ...(rows.some((r) => r.group !== undefined) ? ["wt--groups"] : [])].join(" ");
  const row = (r) => (r.group === undefined ? html`<tr${r.id ? html` id="${r.id}"` : null}>${(r.cells ?? r).map(cell)}</tr>` : html`<tr class="wt__g"><th scope="rowgroup" colspan="${String(cols.length)}">${r.group}</th></tr>`);
  return html`<div class="${stack ? "wt-wrap wt-wrap--st" : "wt-wrap"}" role="region" aria-label="${label}" tabindex="0" data-slot-above><table class="${kinds}"><thead><tr>${cols.map((c) => html`<th scope="col"${c.num ? html` class="num"` : null}${c.name ? html` aria-label="${c.name}"` : null}>${c.words ?? ""}</th>`)}</tr></thead><tbody>${rows.map(row)}</tbody></table></div>`;
}

/** A cell's reference (a job, a task, a machine, a queue), which wraps where its name is long; a short one takes its own width and no more. */
const REF_FITS = 24;
export const ref = (c, name) => (typeof name === "string" && name.length <= REF_FITS ? c : html`<span class="wt__r">${c}</span>`);
/** A cell's sentence, which keeps a width it reads in. */
export const said = (c) => html`<span class="wt__t">${c}</span>`;

/** An action's button, or null for a reader who changes nothing here. */
export const act = (view, action, label, hidden = [], { kind = null, icon = null, fields = null, slotTo = null, small = true } = {}) =>
  canAct(view) ? ui.actForm({ action, label, hidden, fields, slotTo, kind: [...(kind === null ? [] : [kind]), ...(small ? ["sm"] : [])], icon }) : null;
/** An action on one job, by its id and, where the action takes it, its queue. */
export const jobAct = (view, action, label, row, options) =>
  RUN_ID_RE.test(String(row?.jobId)) ? act(view, action, label, [["jobId", row.jobId], ...(row.queue && !["cancel-active", "cancel-held"].includes(action) ? [["queue", row.queue]] : [])], options) : null;

/** The forge or folder task a row is for: its own `item` (a waiting row's), else what its target names. */
export const itemOf = (row) => (typeof row?.item === "string" && row.item !== "" ? row.item : workItemOfRun(row));
/**
 * A row's task: its reference, opening its page, and for an operator its title. What names no task says what it is for: its target,
 * its project, or that none is recorded.
 */
export function taskOf(view, row) {
  const item = itemOf(row);
  const project = typeof row?.project === "string" && row.project !== "" ? row.project : null;
  if (item === null) return html`${typeof row?.target === "string" && row.target !== "" ? row.target : project ?? html`<span class="muted">no task recorded</span>`}`;
  const titles = operatorOf(view) ? view?.data?.workTitles?.titles : null;
  const title = titles && Object.hasOwn(titles, item) && typeof titles[item] === "string" ? titles[item] : null;
  return html`<a class="link" href="${hrefOf("task", { item })}" title="${item}">${shortRef(item)}</a>${title === null ? null : ` ${title}`}`;
}
/** A job by its task's title alone, for a line that is a link itself: the title for an operator, else the reference, the target, or its id. */
export function jobTitle(view, row) {
  const item = itemOf(row);
  const titles = operatorOf(view) ? view?.data?.workTitles?.titles : null;
  if (item !== null) return titles && Object.hasOwn(titles, item) && typeof titles[item] === "string" ? titles[item] : shortRef(item);
  if (typeof row?.target === "string" && row.target !== "") return row.target;
  // A scheduler's run by its automation and its time, never by the id its queue gave it, which stays in the title.
  const run = ui.schedulerRunOf(row?.jobId);
  return run === null || run.at === null ? String(row?.jobId ?? "a job") : html`<span title="${row.jobId}">${run.scheduler}, ${exactTimeHtml(run.at)} run</span>`;
}
/** What `taskOf` draws as plain text, for the room it needs. */
export const taskName = (view, row) => String(taskOf(view, row)).replace(/<[^>]*>/g, "");
/** The tasks Fleet's pages name, for the one read of their titles (`pages.mjs`). */
export const fleetItems = (snapshot) => [...new Set([snapshot?.waiting, { rows: snapshot?.active }, snapshot?.failed, snapshot?.held].flatMap((read) => list(read?.rows)).map(itemOf).filter((item) => typeof item === "string"))];

// ---- a waiting job ---------------------------------------------------------------------------------------------------------

const WAIT_LINKS = waitLinksOf(PAGE_PATHS);
const ctxOf = (view) => waitContextOf(view.data?.snapshot, operatorOf(view) ? "operator" : "viewer", view.now, view.data?.loginText);
/** A waiting job's status slot (issue #1325): one only a person can clear needs a fix; the rest ask nothing. */
export const waitSlot = (view, row) => slotOf(view, waitNeedsPerson(row, ctxOf(view)) === null ? null : "fix");
/** What a row in line waits on, by its bucket, where no status mark takes the slot. */
const WAIT_ICONS = Object.freeze({ slot: "hourglass", run: "chain", check: "clock", retry: "rerun", pause: "pause", paused: "pause" });
export const waitIcon = (view, row) => (waitNeedsPerson(row, ctxOf(view)) !== null ? waitSlot(view, row) : ui.icon(row.why === "size-never-fits" ? "fit" : WAIT_ICONS[row.bucket] ?? "hourglass", { size: "sm" }));
/** Whether a lever link says what the row's own button does (Start now's run page, Clear cooldown's Models panel). */
const leverLinked = (r, l, ctx) => waitActionsOf(r, ctx).some((a) => (a.action === "start-now" && l.page === "run" && l.query?.id === r.jobId) || (a.action === "cooldown-clear" && l.page === "models-all" && l.anchor === "p-wm2-cool"));
/** Why a job waits, what holds it and what a person can do (issue #1298, wait-words.mjs), one wording on every page; no link to the page it stands on (`here`). */
export const waitHtml = (view, r, { here = null } = {}) => html`${waitingSentence(r)}${waitMoreHtml(r, { ctx: ctxOf(view), href: (name, query) => ui.pageHref(view.pages ?? WAIT_LINKS, name, query), operator: operatorOf(view), drop: (l) => l.page === "fleet" || l.page === "jobs" || l.page === here || (l.page === "host" && l.query?.name === view.data?.hostName && !l.anchor) || (canAct(view) && leverLinked(r, l, upgradeLeverCtx(view))) })}`;
/** Whether `cancel-queued` takes it: it never started or stalled, recovers no run, and is no schedule's next start. */
export const cancellable = (r) => r.attemptsMade === 0 && r.stalled === 0 && r.recovery !== true && r.schedulerNext !== true;
const LEVER_KIND = Object.freeze({ "start-now": [null, "play"], "cooldown-clear": ["ghost", "rerun"], "host-upgrade": [null, "rerun"] });
/** What a person may do on the row itself (issues #1336, #1337, #1339): its reason's own lever, then Cancel. */
export const waitActs = (view, r) => (canAct(view) ? [...waitActionsOf(r, upgradeLeverCtx(view)).map((l) => act(view, l.action, l.label, l.fields, { kind: LEVER_KIND[l.action]?.[0] ?? null, icon: LEVER_KIND[l.action]?.[1] ?? null })), cancellable(r) ? jobAct(view, "cancel-queued", "Cancel", r, { kind: "ghost", icon: "cancel" }) : null].filter(Boolean) : []);

/** The published doctor row of machine `name`, or null. */
export const doctorOf = (snapshot, name) => doctorHostsOf(snapshot).find((r) => r.name === name) ?? null;

/**
 * What stands in each of a machine's slots (issue #1714), as its own row counts them: `[{ kind: "run", job, row }, { kind: "held",
 * job }, { kind: "free" }]`, the running ones first. `row` is the running job's in the snapshot, by which a page names it, or null
 * where that list does not hold it (it was cut, or the job started between the two reads): the slot is then taken by a job with
 * no name, never drawn free. A job that waits paused for an answer (`w`) gave its slot back and is in none. `total` is how many
 * slots the machine says it has; the caller judges first whether its row says that whole.
 */
export function slotJobs(snapshot, h, total) {
  const active = new Map(list(snapshot?.active).filter((r) => r.host === h?.name).map((r) => [r.jobId, r]));
  const taken = list(h?.jobs).filter((job) => job.w !== true);
  const run = taken.filter((job) => !job.o).map((job) => ({ kind: "run", job, row: active.get(job.id) ?? null }));
  const held = taken.filter((job) => job.o).map((job) => ({ kind: "held", job }));
  return [...run, ...held, ...Array.from({ length: Math.max(0, total - taken.length) }, () => ({ kind: "free" }))];
}

// ---- the lines of a calm page (issue #1714) ----------------------------------------------------------------------------------------

/** Settings as lines, `[name, value, href]`: each opens where it is set or told in full. */
export const setLines = (rows) => ui.setLines(rows.map(([name, value, href]) => ({ name, value, href })));
/** The way to what a list left out, on the same page. */
export const moreLink = (n, href) => (n > 0 ? html`<a class="cl-more" href="${href}">${String(n)} more</a>` : null);

/**
 * A machine's slots as System and Fleet both count them: `slotsOf`, and not known (`unlisted`) where its row does not list every job
 * it runs. One that is only counted may be held or wait for an answer, so whether it takes a slot is not known, and none is drawn free.
 */
export function rowSlots(s, h) {
  const sl = slotsOf(h, rowLastSeen(s, h));
  return sl.unknown === null && (!Array.isArray(h.jobs) || (h.jobsMore !== undefined && h.jobsMore !== 0)) ? { ...sl, unknown: "unlisted", run: 0, hold: 0, free: 0 } : sl;
}
/** Why a host's slots are not known, in a row's words (`rowSlots`' `unknown`). Read when it is drawn: `overview.mjs` and this module load each other. */
export function unknownSlotWords(unknown) {
  const words = { unread: JOBS_UNREAD_WORDS, stale: NOT_BEATING_WORDS, lastSeen: LAST_SEEN_WORDS, unlisted: "not every job on it is listed" }[unknown];
  return `${words.charAt(0).toUpperCase()}${words.slice(1)}`;
}
/** The most slots drawn as squares: past it a machine's line says them in numbers alone. */
const SQUARES_MAX = 12;
/** A machine's slots as squares, blue at work, yellow held, dashed free; in words where they are not known or are many. */
export function squares(name, sl) {
  if (sl.unknown !== null || sl.total === null) return html`<span></span>`;
  const busy = sl.run + sl.hold;
  if (sl.total > SQUARES_MAX) return html`<span>${String(busy)} of ${String(sl.total)} busy</span>`;
  const kinds = [...Array(sl.run).fill("run"), ...Array(sl.hold).fill("held"), ...Array(Math.max(0, sl.free)).fill("free")];
  return html`<span class="sq" role="img" aria-label="${name}: ${String(busy)} of ${plural(sl.total, "slot")} busy${sl.hold > 0 ? `, ${String(sl.hold)} of them held by ${sl.hold === 1 ? "a job that is" : "jobs that are"} gone` : ""}">${kinds.map((k) => html`<i class="sq--${k}"></i>`)}</span>`;
}

/** Whether a machine takes no job by its own name. */
export const sharedOnly = (h) => h.routes === false || h.routes === "false";
/** Whether a machine beats while its worker takes nothing from its queue. */
export const stopped = (h) => ["failed", "stalled"].includes(h.consumerHealth?.state);
/** Whether a machine starts a job in a slot that is free: not one whose worker stopped taking jobs, whose disk is nearly full, or each of whose lines is paused. */
export function takesJobs(s, h) {
  const paused = (name) => list(s?.queueCounts).find((q) => q.queue === name)?.paused === true;
  return !(stopped(h) || h.consumerHealth?.hold || (paused("pi-jobs") && (sharedOnly(h) || paused(`pi-jobs@${h.name}`))));
}

/** What a machine's line ends with: how many slots are free, that it takes no job into them now (`takes`), or why that is not known. */
export const freeWords = (sl, takes = true) => (sl.unknown !== null ? unknownSlotWords(sl.unknown) : sl.total === null ? "slots not published" : sl.free > 0 ? (takes ? `${String(sl.free)} free` : "takes no job now") : "full");

/** A machine on one line: its name, marked where something is wrong with it, its slots as squares, and how many are free. */
export function machineLine(name, sl, { wrong = false, takes = true, href = null } = {}) {
  const body = html`<b>${wrong ? html`${ui.mark("fix")} ` : null}${name}</b>${squares(name, sl)}<small>${freeWords(sl, takes)}</small>`;
  return html`<li>${href === null ? body : html`<a href="${href}">${body}</a>`}</li>`;
}

/** Refused hosts in a line's few words. Requests that no host could be named for count as requests, none is said only where every machine records, and a count is a floor where one does not. */
function refusedWords(net) {
  if (net.counts?.read !== "whole") return "not known";
  const { requests, hosts, recorded } = net.counts;
  const low = !["all", "off"].includes(recorded);
  if (hosts > 0) return `${low || net.floor?.hosts ? "at least " : ""}${plural(hosts, "host")} refused`;
  if (requests > 0) return `${low || net.floor?.requests ? "at least " : ""}${plural(requests, "request")} refused`;
  return { all: "nothing refused", some: "nothing recorded, not every machine records", none: "not recorded", off: "no egress policy" }[recorded] ?? "not known";
}
/** How many locks are held, or null where the page did not ask. One whose claim was not read, or that no worker wrote, may be held: the count is then a floor. */
function heldWords(locks) {
  if (locks === undefined) return null;
  if (!Array.isArray(locks?.locks) || locks.unread === true || locks.unreachable === true) return "not known";
  const held = locks.locks.filter((l) => l.holder).length;
  const unsure = locks.locks.some((l) => l.claimUnread === true || l.holderOdd === true);
  return unsure ? (held === 0 ? "not known" : `at least ${held} held`) : held === 0 ? "none held" : `${held} held`;
}

/** The three lines System and Fleet both have: the locks and the refused hosts as their page counts them, and the sandboxes, an operator's. What was not read is said to be not known, and is no 0. */
export function sharedWays(view) {
  // Null is a read that failed, and nothing at all a page or a console that has none.
  const net = view?.data?.network;
  return {
    locks: { icon: "slot-held", title: "Locks", small: heldWords(view?.data?.locks), href: hrefOf("locks") },
    sandboxes: operatorOf(view) ? { icon: "terminal", title: "Kept sandboxes", href: hrefOf("sandboxes") } : null,
    network: { icon: "globe", title: "Network", small: net === undefined ? null : net === null ? "not known" : refusedWords(net), href: hrefOf("network") },
  };
}
