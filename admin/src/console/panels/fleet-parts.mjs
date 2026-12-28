/**
 * What Fleet's pages share (issue #1361, the WorkFleet, WorkJobs, WorkLocks and WorkVenues cards): the table and the note of the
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
import { NEXT_REFRESH_TEXT, RUN_ID_RE, canAct, runLink as recordLink, unreadText, upgradeLeverCtx } from "./common.mjs";
import { slotOf, waitingSentence } from "./overview.mjs";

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
export const act = (view, action, label, hidden = [], { kind = null, icon = null, fields = null, slotTo = null } = {}) =>
  canAct(view) ? ui.actForm({ action, label, hidden, fields, slotTo, kind: [...(kind === null ? [] : [kind]), "sm"], icon }) : null;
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
