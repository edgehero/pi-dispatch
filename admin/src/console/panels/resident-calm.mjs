/**
 * An always-on automation, drawn calm (issue #1712; the WorkResidentCalm, WorkResidentMessagesCalm and WorkResidentHistoryCalm cards):
 *
 *   Overview  what it asks, what it hears and what it sets in motion, its page, its week
 *   Messages  what people and it said, what went between it and other automations, what it read
 *   History   when it ran, why it stopped, its log
 *
 * These are the lines and the drawings. Each opens the whole of it, which `resident-page.mjs` draws as it did: every word of its page, the
 * thread, its segments as a table, its log, its files. PURE over the page's load (`pages.mjs`) and `resident-week.mjs`.
 *
 * WHAT WAS NOT READ IS SAID, never drawn as a 0: a count nobody could read is a question mark with its reason in words. WHO SEES WHAT is
 * `resident-page.mjs`' rule: its counts of today come from its audit, which is an operator's, so "What it does" is too; a viewer's week has no
 * reason and no crash in it, since why a segment ended is an operator's.
 */
import { runMark } from "./run-marks.mjs";
import { artifactPinId } from "@edgehero/pi-dispatch/artifact-pins";
import { formatMicros } from "@edgehero/pi-dispatch/money";
import { RESIDENT_READS_HOUR_MAX, RESIDENT_SEGMENTS_MAX } from "@edgehero/pi-dispatch/resident-view";
import { RESIDENT_KEEPING_STATES, RESIDENT_MESSAGE_COUNTED_STATES, RESIDENT_PAGE_ROWS, residentLastSaid, residentPageState } from "../../residents-view.mjs";
import { CRASH_REASONS, residentToday, residentWeek } from "../../resident-week.mjs";
import { hrefOf } from "../addresses.mjs";
import { html } from "../html.mjs";
import * as ui from "../kit.mjs";
import { ageText, canAct, changesOffered, timeHtml } from "./common.mjs";
import { wfCard } from "./frame.mjs";
import {
  MESSAGES_PAYS_NONE_TEXT, RESIDENT_AGENT_TEXT, RESIDENT_VIEWER_TEXT, auditRowsRead, localOf, logTail, messageBox, messageLineState, messageShort, messageWho, messageWithdraw, messagesNote, missing, modelsLine, operatorOf, pageStateWords,
  residentAnswered, residentDelete, residentGetsCard, residentItsPage, residentKeptPages, residentLogs, residentMessagesState, residentNeedsYou, residentOf, residentPagesOf, standingLines, threadCounts, threadOf, unsureOf,
} from "./resident-page.mjs";
import { dayHoldOf, residentAction, residentHref } from "./residents.mjs";

const usd = (micros) => `$${formatMicros(micros)}`;
const list = (x) => (Array.isArray(x) ? x : []);
const plural = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
const note = (words) => html`<p class="wf-sys__l">${words}</p>`;
const end = (href, label) => html`<a class="link" href="${href}">${label}</a>`;
const tab = (page, name, query = {}) => hrefOf(page, { name, ...query });
const short = (ref) => String(ref ?? "").split("/").at(-1);
/** `a, b and 2 more`: the first `most` of a list by name, and how many the rest are. */
const named = (names, most = 3) => (names.length <= most + 1 ? names.join(", ").replace(/, ([^,]*)$/, " and $1") : `${names.slice(0, most).join(", ")} and ${names.length - most} more`);
const DAY_MS = 86_400_000;
const WEEKDAYS = Object.freeze(["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"]);
/** A time of day; a record without a time that reads says so, and never takes the page with it. */
const hhmm = (ms) => (Number.isFinite(ms) ? new Date(ms).toISOString().slice(11, 16) : "a time not known");
const sameDay = (a, b) => Math.floor(a / DAY_MS) === Math.floor(b / DAY_MS);

/** Settings as lines, each opening the whole of it: `[name, value, set, href]`, null rows left out. `set` is one of its own, in bold. */
const setLines = (rows) => html`<ul class="sets">${rows.filter(Boolean).map(([name, value, set, href]) => html`<li><a href="${href}"><span>${name}</span>${set ? html`<b>${value}</b>` : html`<small>${value}</small>`}</a></li>`)}</ul>`;

/** Whether it runs now, by a status that holds now. */
const runsNow = (view, r) => RESIDENT_KEEPING_STATES.includes(r.state) && !residentLastSaid(r, { now: view.now, unknown: unsureOf(view, r) });

// ---- Overview ----------------------------------------------------------------------------------------------------------------------

/** Its line under its name: what it is for (an operator's), then where it runs and for how long, only while it does. */
export function residentHeadline(view) {
  const r = residentOf(view);
  const row = list(view?.data?.snapshot?.residents?.rows).find((x) => x?.name === view?.query?.name) ?? null;
  if (row?.entry?.console === true) return FLEET_CHAT_PAGE_LINE;
  const purpose = view?.role === "operator" && typeof row?.entry?.purpose === "string" ? row.entry.purpose : "An always-on automation: its worker keeps it running, outside the job slots.";
  const up = r && r.segment && Number.isFinite(view.now) && runsNow(view, r) ? ` Runs on ${r.elsewhere?.host ?? r.host ?? "its machine"} for ${longAge(view.now - Date.parse(r.segment.startedAt))}.` : "";
  return `${purpose}${up !== "" && !/[.!?]$/.test(purpose) ? "." : ""}${up}`;
}
/** An age in one whole unit, as a sentence says it: "47 minutes", "3 hours", "2 days". */
function longAge(ms) {
  if (!Number.isFinite(ms) || ms < 0) return "a time not known";
  const [n, unit] = ms < 60_000 ? [Math.floor(ms / 1000), "second"] : ms < 3_600_000 ? [Math.floor(ms / 60_000), "minute"] : ms < 2 * DAY_MS ? [Math.floor(ms / 3_600_000), "hour"] : [Math.floor(ms / DAY_MS), "day"];
  return plural(n, unit);
}
/** Issue #1292: the Assistant is an always-on automation of the console's own, and its page says so. */
export const FLEET_CHAT_PAGE_LINE = "The Assistant: the console's own helper, opened with the chat button on an operator's pages, so no list of always-on automations draws it.";

/** What needs a person (`p-wrsc-ask`): how it stands where something is wrong, then what it asks. Nothing at all while it runs and asks nothing. */
export function residentAsk(view) {
  const [stands, asks] = [residentStands(view), residentOf(view) ? residentNeedsYou(view) : html``];
  return String(stands) !== "" && String(asks) !== "" ? html`<div class="wf-stack">${stands}${asks}</div>` : html`${stands}${asks}`;
}

/**
 * How it stands, only where something is wrong or holds it: a crash loop, a pause and whose, a spent day, a grant that does
 * not hold, a refusal and what to fix, a word that is only what its worker last said. Fine says nothing. Its button is the one that helps.
 */
function residentStands(view) {
  const r = residentOf(view);
  if (!r) return wfCard({ title: "How it stands", body: missing(view) });
  const lines = standingLines(view, r);
  if (lines.length === 0) return html``;
  const spent = lines.some((l) => l.key === "spent");
  // Issue #1906: what a crash took is given back by a limit of its own; a higher day helps only from tomorrow.
  // Offered only where a worker that speaks runs it or is about to: a pause, a kill switch or a silent worker would take nothing.
  const lost = spent && r.spend?.crashed === true;
  const offered = canAct(view) && runsNow(view, r);
  const act = r.paused ? residentAction(r, view) : lost ? (offered ? ui.actForm({ action: "resident-new-limit", hidden: [["name", r.name]], label: "New limit for today", kind: ["sm", "paid"], icon: "spend" }) : null) : spent && changesOffered(view) ? ui.btn({ kind: ["sm"], icon: "edit", label: "Raise its day", href: tab("resident-edit", r.name) }) : null;
  const lead = lines.some((l) => l.tone === "failed") ? ui.mark("fix") : lines.some((l) => l.tone === "attention") ? html`<i class="st-i tone-attention">${ui.icon("attention", { size: "sm" })}</i>` : ui.mark();
  return html`<div class="wf-card rsc-st"><div class="rsc-st__l">${lead}<div>${lines.map((l) => html`<p>${l.text}</p>`)}</div></div>${act === null ? null : html`<div class="tk__acts">${act}</div>`}</div>`;
}

/** One end of the drawing: how many today, what, and more in words. `n` null is a count nobody could read, `more` says it is a floor. */
// Nothing counted in a list that is not whole is not known: "0+" would say a thing nobody can use.
const node = ({ kind, n, icon = null, title, small, href, more = false }) => html`<a class="alw-n${kind === "in" ? "" : ` alw-n--${kind}`}" href="${href}"><b>${icon !== null ? ui.icon(icon) : n === null || (n === 0 && more) ? html`<span aria-hidden="true">?</span><span class="sr">not known</span>` : `${n}${more ? "+" : ""}`}</b><span><strong>${title}</strong>${small === null ? null : html`<small>${small}</small>`}</span></a>`;
/** The lines between one side and the middle, one for each of its ends, at the middle of each. */
function flowLines(kinds, back) {
  const y = (i) => Math.round(((i + 0.5) / kinds.length) * 300);
  return html`<svg class="alw-w" viewBox="0 0 64 300" preserveAspectRatio="none" aria-hidden="true">${kinds.map((k, i) => html`<path class="${k === "you" || k === "no" ? `alw-p alw-p--${k}` : "alw-p"}" d="M${back ? "64" : "0"} ${String(y(i))} C32 ${String(y(i))} 32 150 ${back ? "0" : "64"} 150"/>`)}</svg>`;
}
/** The most ends drawn on one side: the rest are counted in the last one. */
const ENDS_MAX = 4;

/** What it hears and what it sets in motion, as the drawing's ends: `{ hears, sets }`. */
export function residentFlowEnds(view) {
  const r = residentOf(view);
  const local = localOf(view);
  const name = r.name;
  const audit = auditRowsRead(view);
  const feed = Array.isArray(local?.feed?.lines) && local.feed.absent !== true ? local.feed.lines : null;
  const living = view.data?.residentLiving ?? null;
  const asked = living === null || living.unreadable || living.questionsUnread ? null : list(living.questions);
  const today = residentToday({ audit: audit?.rows ?? null, feed, questions: asked, auditMax: audit?.max, auditShort: audit?.short === true, feedMax: RESIDENT_PAGE_ROWS, now: view.now });
  const entry = local?.block === "read" && local.known ? local : null;
  const messages = entry?.entryMessages ?? null;
  const reads = entry?.reads ?? null;
  const repos = list(reads?.repos).map((x) => x.replace(/^[a-z]+:/, "").split("/").at(-1));
  const partner = r.exchange?.with ?? null;
  const hears = [];
  if (entry?.forgeRead === true) hears.push({ kind: "in", n: today.hears.items, more: today.atLeast.audit, title: today.hears.items === 1 ? "issue it read" : "issues it read", small: repos.length ? named(repos) : null, href: `${tab("resident-messages", name)}#p-wrmc-read` });
  if (reads && (repos.length > 0 || list(reads.triggers).length > 0 || list(reads.folders).length > 0)) {
    const where = [repos.length ? (entry.forgeRead === true ? "in the same projects" : `in ${named(repos)}`) : null, list(reads.triggers).length ? `of ${named(list(reads.triggers), 2)}` : null].filter(Boolean).join(", ");
    hears.push({ kind: "in", n: today.hears.runs, more: today.atLeast.feed, title: today.hears.runs === 1 ? "run that ended" : "runs that ended", small: where === "" ? "in the folders it reads" : where, href: `${tab("resident-history", name)}#p-wrhc-feed` });
  }
  const from = [...(messages?.people ? ["people"] : []), ...list(messages?.from)];
  if (from.length > 0) hears.push({ kind: "in", n: today.hears.messages, more: today.atLeast.audit, title: today.hears.messages === 1 ? "message" : "messages", small: named(from), href: tab("resident-messages", name) });
  const sets = [];
  // A peer it may message, and one it did message today by an entry of before: each with its count, the most first.
  const counts = new Map(list(today.sets.peers).map((p) => [p.peer, p.count]));
  const thread = view.data?.residentThread?.state === "read" ? list(view.data.residentThread.records) : [];
  const peers = [...new Set([...counts.keys(), ...list(messages?.to)])];
  for (const peer of peers) {
    const row = list(view.data?.snapshot?.residents?.rows).find((x) => x?.name === peer) ?? null;
    const waits = thread.some((m) => m.from?.kind === "resident" && m.from.name === name && m.to === peer && m.state === "queued");
    const stopped = typeof row?.status?.state === "string" && !RESIDENT_KEEPING_STATES.includes(row.status.state);
    const purpose = typeof row?.entry?.purpose === "string" && row.entry.purpose.length <= 48 ? row.entry.purpose : null;
    sets.push({ kind: waits ? "no" : "out", n: today.sets.peers === null ? null : counts.get(peer) ?? 0, more: today.atLeast.audit, title: `to ${peer}`, small: waits ? (stopped ? `waits: ${peer} is not running` : "waits until it is read") : purpose, href: residentHref(peer) });
  }
  sets.sort((a, b) => (b.n ?? 0) - (a.n ?? 0));
  if (partner !== null && !peers.includes(partner)) {
    hears.push({ kind: "in", n: null, icon: "folder", title: `from ${partner}`, small: "the folder it writes for this one", href: residentHref(partner) });
    sets.push({ kind: "out", n: null, icon: "folder", title: `to ${partner}`, small: "the folder this one writes for it", href: residentHref(partner) });
  }
  if (entry?.entryPages?.questions === true && (today.sets.asks === null || today.sets.asks > 0)) sets.splice(1, 0, { kind: "you", n: today.sets.asks, title: "to you", small: today.sets.asks === null ? "whether it asks was not read" : today.sets.asks === 1 ? "waits for your answer" : "wait for your answer", href: "#p-wrsc-ask" });
  // The ends past the most are one, with the sum of their counts. A folder two of them share has no count, so it takes nothing from that sum.
  const cut = (ends, side) => {
    if (ends.length <= ENDS_MAX) return ends;
    const rest = ends.slice(ENDS_MAX - 1);
    const counted = rest.filter((x) => (x.icon ?? null) === null);
    return [...ends.slice(0, ENDS_MAX - 1), { kind: side, n: counted.length === 0 || counted.some((x) => x.n === null) ? null : counted.reduce((n, x) => n + x.n, 0), icon: counted.length === 0 ? "folder" : null, more: counted.some((x) => x.more), title: `to ${plural(rest.length, "other")}`, small: named(rest.map((x) => x.title.replace(/^to /, "")), 2), href: tab("resident-messages", name) }];
  };
  return { hears: cut(hears, "in"), sets: cut(sets, "out"), read: audit !== null, short: audit?.short === true, full: audit?.short !== true && (today.atLeast.audit || today.atLeast.feed), heard: feed !== null || !hears.some((x) => x.n === null && /ended$/.test(x.title)), entry: entry !== null };
}

/** Its models in the middle of the drawing: up to two by what each does, more by how many. */
function flowModels(r) {
  if (r.side !== "model") return "calls no model";
  const models = list(r.models).filter((m) => typeof m?.ref === "string");
  if (models.length === 0) return "no model listed";
  if (models.length > 2) return modelsLine(models);
  return models.map((m) => `${short(m.ref)} ${m.decision === true ? "decides" : "writes"}`).join(", ");
}

/** What it does (`p-wrsc-flow`): what it hears at the left, what it sets in motion at the right, each with its count of today. An operator's. */
export function residentFlow(view) {
  const r = residentOf(view);
  if (!r || !operatorOf(view)) return html``;
  const { hears, sets, read, short: part, full, heard, entry } = residentFlowEnds(view);
  if (entry && hears.length === 0 && sets.length === 0) return html``;
  const none = entry ? "Nothing its entry names." : "Not known.";
  // Its feed is a file on its own machine, which no other one copies.
  const [there, here] = [r.elsewhere?.host ?? r.host ?? null, localOf(view)?.selfHost ?? null];
  const deaf = there !== null && here !== null && there !== here ? `The runs it hears of are on record on ${there} alone, so how many ended is not known here.` : "The runs it hears of could not be read here, so how many ended is not known.";
  const why = [entry ? null : "Its entry could not be read from the triggers file, so what it hears and may set in motion is not known.", read ? null : "Its worker's record of today could not be read here, so its counts are not known.", part ? "Not every machine's record of today could be read, so a count may be higher." : null, full ? `Today has more lines than the ${RESIDENT_PAGE_ROWS} this page reads, so a count may be higher.` : null, heard ? null : deaf].filter(Boolean);
  const side = (title, ends, none) => html`<div class="alw-c"><h3>${title}</h3>${ends.length === 0 ? note(none) : ends.map(node)}</div>`;
  const body = html`<div class="alw">${side("It hears", hears, none)}${flowLines(hears.length === 0 ? [""] : hears.map((x) => x.kind), false)}<div class="alw-m"><span class="alw-i">${ui.icon("rerun")}</span><strong>${r.name}</strong><small>${flowModels(r)}</small></div>${flowLines(sets.length === 0 ? [""] : sets.map((x) => x.kind), true)}${side("It sets in motion", sets, none)}</div>${why.map(note)}`;
  return wfCard({ title: "What it does", sub: "today, by the clock of UTC", body });
}

/** How many of a table's rows Its page draws, and of its numbers. */
const PAGE_ROWS = 4;

/** Its page (`p-wrsc-page`): the sentence it wrote, its numbers and its newest rows. All of it opens the whole. */
export function residentPageCalm(view) {
  const r = residentOf(view);
  if (!r) return html``;
  const st = residentPageState(r, { now: view.now });
  if (st.state === "off") return html``;
  const sub = typeof st.updatedAt === "string" ? html`written ${timeHtml(Date.parse(st.updatedAt))}` : null;
  const page = view.data?.residentLiving?.view ?? null;
  const state = st.state === "live" ? null : html`<p class="wf-say${st.state === "refused" ? " tone-failed" : ""}">${ui.icon("attention", { size: "sm" })}<span>${pageStateWords(st, view, { questions: localOf(view)?.entryPages?.questions === true, away: r.state === "elsewhere" || r.state === "unknown" })}</span></p>`;
  // Another role's, a page not there yet and one whose words were not read: what the whole of it says is as short.
  if (!operatorOf(view) || page === null || ["none", "unknown"].includes(st.state)) return residentItsPage(view);
  const numbers = list(page.blocks).filter((b) => b.type === "numbers").flatMap((b) => b.items).slice(0, PAGE_ROWS);
  const table = list(page.blocks).find((b) => b.type === "table" && list(b.rows).length > 0) ?? null;
  const listed = table === null ? list(page.blocks).find((b) => b.type === "list" && list(b.items).length > 0) ?? null : null;
  const row = (cells) => {
    const [first, second = null, third = null, fourth = null] = cells;
    return html`<li><a href="#p-wrsc-whole">${ui.icon("issue", { size: "sm" })}<span>${plainCell(first)}${second === null ? null : html`: ${plainCell(second)}`}${third === null ? null : html`<small>${plainCell(third)}</small>`}</span>${fourth === null ? null : html`<small>${plainCell(fourth)}</small>`}</a></li>`;
  };
  const body = html`${state}${typeof page.summary === "string" ? html`<p class="pg-say${page.tone === "failed" || page.tone === "attention" ? ` tone-${page.tone}` : ""}">${page.summary}</p>` : null}${numbers.length === 0 ? null : html`<ul class="nm">${numbers.map((i) => html`<li><b>${String(i.value)}</b><span>${i.label}</span></li>`)}</ul>`}${table === null ? null : html`<ul class="cl cl--say">${table.rows.slice(0, PAGE_ROWS).map(row)}</ul>`}${listed === null ? null : html`<ul class="cl">${listed.items.slice(0, PAGE_ROWS).map((i) => html`<li><a href="#p-wrsc-whole">${ui.icon("layers", { size: "sm" })}<span>${i}</span></a></li>`)}</ul>`}`;
  return wfCard({ title: "Its page", sub, end: end("#p-wrsc-whole", "All of it"), body });
}

/** A cell of its page's table in words, for a line that is one link: an item and a run by name, a time by its age. */
function plainCell(c) {
  if (typeof c === "number" || typeof c === "string") return String(c);
  if (typeof c?.item === "string") return c.item.replace(/^[a-z]+:/, "").replace(/^[^/#]+\/(?=[^/#]+[#!])/, "");
  if (typeof c?.job === "string") return c.job;
  if (typeof c?.time === "string") return timeHtml(Date.parse(c.time));
  return typeof c?.status === "string" ? c.text ?? c.status : "";
}

/** One message as a talk draws it: who and when, its words (an operator's), how it stands and its answer under it. */
function talkRow(m, ctx, { state = true, act = true } = {}) {
  const mine = m.from.kind === "person";
  const answer = ctx.answerOf(m);
  const words = ctx.words && typeof m.text === "string" ? html`<p>${messageShort(m, ctx)}</p>` : null;
  const line = (x, you, more) => html`<li${you ? html` class="mg--you"` : null}><small>${x.from.kind === "resident" ? x.from.name : messageWho(x, ctx)}, ${timeHtml(x.at)}</small>${more}</li>`;
  const how = state && m.state !== "answered" ? html`<small>${messageLineState(m, ctx)}</small>` : m.state === "answered" && answer === null ? html`<small>answered</small>` : null;
  return html`${line(m, mine, html`${words}${how}${act ? messageWithdraw(m, ctx) : null}`)}${answer === null ? null : line(answer, answer.from.kind === "person", ctx.words && typeof answer.text === "string" ? html`<p>${messageShort(answer, ctx)}</p>` : html`<small>its answer</small>`)}`;
}

/** Messages on Overview (`p-wrsc-msg`): the newest one with a person, with the box under it. */
export function residentMessagesNewest(view) {
  const st = residentMessagesState(view);
  if (st === null) return html``;
  const name = view.query?.name ?? "";
  if (view.role === "agent") { const c = threadCounts(view.data?.residentThread); return c === null ? html`` : wfCard({ title: "Messages", end: end(tab("resident-messages", name), "All"), body: note(`${plural(c.total, "message")}, ${c.waits} not answered.`) }); }
  const ctx = threadOf(view, st);
  const all = ctx.read ? end(tab("resident-messages", name), `All ${ctx.records.length}`) : end(tab("resident-messages", name), "All");
  const newest = ctx.rows.find((m) => m.from.kind === "person" && !ENDED_STATES.includes(m.state)) ?? null;
  const box = messageBox(view, st, { rows: 1 });
  const why = messagesNote(view, st);
  if (newest === null && box === null && why === null && ctx.read && ctx.records.length === 0) return html``;
  return wfCard({ title: "Messages", end: all, body: html`${!ctx.read ? note("Its messages could not be read. The next refresh tries again.") : newest === null ? note("Nobody wrote to it yet.") : html`<ul class="mg">${talkRow(newest, ctx, { act: false })}</ul>`}${why === null ? null : note(why)}${box}` });
}

/** What it gets (`p-wrsc-gets`), a line each; each opens the whole of it, and Edit changes them. */
export function residentGetsLines(view) {
  const r = residentOf(view);
  if (!r) return html``;
  const operator = operatorOf(view);
  const local = localOf(view);
  const all = "#p-wrsc-getsall";
  const messages = local?.block === "read" && local.known ? local.entryMessages : null;
  const partners = [...new Set([...list(messages?.to), ...list(messages?.from), ...(r.exchange ? [r.exchange.with] : [])])];
  const models = list(r.models).filter((m) => typeof m?.ref === "string");
  const on = r.login ? `on ${named(r.login.providers)}'s plan` : operator && list(r.credentials).length > 0 ? "on their own keys" : null;
  const gib = Number.isSafeInteger(r.memMiB) ? `, ${Math.round((r.memMiB / 1024) * 100) / 100} GiB` : "";
  return wfCard({ title: "What it gets", end: changesOffered(view) ? end(tab("resident-edit", r.name), "Edit") : null, body: setLines([
    ["Runs on", `${r.elsewhere?.host ?? r.host ?? "a machine not known"}${gib}`, true, all],
    r.side !== "model" ? null : ["A day at most", Number.isSafeInteger(r.spend?.holdMicros) ? usd(dayHoldOf(r.spend)) : "not known", Number.isSafeInteger(r.spend?.holdMicros), all],
    r.side !== "model" ? ["Models", "none", false, all] : ["Models", `${models.length}${on === null ? "" : `, ${on}`}`, true, all],
    operator ? ["Reaches", list(r.egress).length === 0 ? "nothing outside" : plural(list(r.egress).length, "host"), list(r.egress).length > 0, all] : null,
    ["Writes to a forge", r.side === "writer" ? r.forge?.host ?? "yes" : "nothing", r.side === "writer", all],
    partners.length === 0 ? null : ["Works with", named(partners), true, all],
  ]) });
}

/** Its week over the load: `residentWeek`'s answer, or null where its segments were not all read. */
export function residentWeekOf(view) {
  const r = residentOf(view);
  if (!r || unsureOf(view, r) || !Number.isFinite(view.now)) return null;
  const living = view.data?.residentLiving ?? null;
  const spend = r.spend;
  const today = r.side !== "model" ? 0 : spend && !spend.unknown && Number.isSafeInteger(spend.settledMicros) ? spend.settledMicros : null;
  const running = r.segment && runsNow(view, r) ? { startedAt: r.segment.startedAt, keyless: r.side === "model" && spend?.spent === true } : null;
  return residentWeek({ segments: list(r.segments), running, audit: auditRowsRead(view)?.rows ?? null, questions: list(living?.questions), side: r.side, todayMicros: today, full: list(r.segments).length >= RESIDENT_SEGMENTS_MAX, now: view.now });
}

const PART_WORDS = Object.freeze({ ran: "ran", keyless: "ran without its models", paused: "stood still" });
const PART_CLS = Object.freeze({ ran: "rwk-r", keyless: "rwk-k", paused: "rwk-p" });
const crashWord = (reason) => (reason === "missed-heartbeat" ? "it gave no beat" : "it crashed");
const EVENT = Object.freeze({ asks: ["you", () => "it asked you"], answered: ["was", () => "it asked you, and it was answered"], crash: ["bad", (e) => crashWord(e.reason)] });
/** What each colour of the week means, only for what the week holds. */
const WEEK_KEY = Object.freeze([["ran", "rwk-k1", "runs"], ["keyless", "rwk-k2", "without its models"], ["paused", "rwk-k3", "stood still"], ["asks", "rwk-k4", "asks you"], ["answered", "rwk-k6", "asked, and answered"], ["crash", "rwk-k5", "crashed"]]);

/** A line for each day: 24 hours wide, when it ran, stood still or ran without its models, what happened, and what the day cost. */
export function weekDrawing(view, week, href) {
  const r = residentOf(view);
  // A new limit after a crash is today's alone (issue #1906).
  const holdOn = (dayMs) => (!Number.isSafeInteger(r?.spend?.holdMicros) ? null : sameDay(dayMs, view.now) ? r.spend.holdMicros : dayHoldOf(r.spend));
  const pct = (ms, day) => ui.svgNum(((ms - day) / DAY_MS) * 100, 0, 100);
  const wide = (p, day) => ui.svgNum(Math.max(((p.to - p.from) / DAY_MS) * 100 - 0.3, 0.4), 0, 100);
  const till = (ms, day) => (ms === day + DAY_MS ? "24:00" : hhmm(ms));
  const line = (d) => {
    const word = sameDay(d.dayMs, view.now) ? "Today" : WEEKDAYS[new Date(d.dayMs).getUTCDay()];
    const said = [...d.parts.map((p) => `${PART_WORDS[p.kind]} from ${hhmm(p.from)} to ${till(p.to, d.dayMs)}`), ...d.events.map((e) => `${EVENT[e.kind][1](e)} at ${hhmm(e.at)}`)].join(", ");
    const hold = holdOn(d.dayMs);
    const spent = hold !== null && d.paidMicros !== null && d.paidMicros >= hold && hold > 0;
    const paid = r.side !== "model" ? null : d.paidMicros === null ? html`<span title="not known"><span aria-hidden="true">?</span><span class="sr">not known</span></span>` : html`<span class="${spent ? "rwk-all" : ""}">${usd(d.paidMicros)}</span>`;
    return html`<li><a href="${href}"><b>${word}</b><svg height="26" width="100%" role="img" aria-label="${`${word}: ${said === "" ? "it did not run" : said}`}"><rect class="rwk-t" y="4" width="100%" height="18" rx="5"/>${d.parts.map((p) => html`<rect class="${PART_CLS[p.kind]}" x="${pct(p.from, d.dayMs)}%" y="4" width="${wide(p, d.dayMs)}%" height="18" rx="5"/>`)}${d.events.map((e) => html`<circle class="rwk-e rwk-e--${EVENT[e.kind][0]}" cx="${pct(e.at, d.dayMs)}%" cy="13" r="6.5"><title>${`${hhmm(e.at)}, ${EVENT[e.kind][1](e)}`}</title></circle>`)}</svg>${paid}</a></li>`;
  };
  const kinds = new Set(week.days.flatMap((d) => [...d.parts, ...d.events].map((x) => x.kind)));
  return html`<ul class="rwk">${week.days.map(line)}</ul><p class="hx rwk-h"><span>00:00</span><span>06:00</span><span>12:00</span><span>18:00</span><span>24:00 UTC</span></p><p class="sl-k">${WEEK_KEY.filter(([k]) => kinds.has(k)).map(([, cls, words]) => html`<span><i class="${cls}"></i>${words}</span>`)}</p>`;
}

/** What the days cost in words, "$6.13 in 7 days"; a floor says so, and a day nobody could count makes it not known. */
export function weekPaid(week, side) {
  const days = plural(week.days.length, "day");
  if (side !== "model") return null;
  return week.paidMicros === null ? `what ${days} cost is not known` : `${week.atLeast ? "at least " : ""}${usd(week.paidMicros)} in ${days}`;
}

/**
 * Why it started or stopped, as a line of its story: `[kind, title, text]`, by the segment that ended and the one after it. `after` is null
 * where none started since, and `known` false where that was not read: it then says neither. `runs` says that the one after it still runs.
 */
function endedStory(s, after, side, now, { known = true, runs = false } = {}) {
  const until = after === null ? null : Date.parse(after.startedAt) - Date.parse(s.endedAt);
  const at = `at ${hhmm(Date.parse(s.endedAt))}`;
  const again = until === null ? (known ? "It has not started since." : null) : null;
  const still = until === null ? (known ? "It stands still since." : null) : `It stood still for ${ageText(until)}.`;
  const keyless = side === "model" && after !== null && after.reservedMicros === null && after.settledMicros === null;
  // What it does without its models holds until midnight only for the one that runs now: one that stopped since is over.
  const without = (who) => (runs && sameDay(Date.parse(s.endedAt), now) ? `${who} runs without its models until midnight.` : `${who} ran without its models after that.`);
  const kept = s.basis === "reservation" ? "What it had reserved counts as spent." : null;
  const lost = [kept, keyless ? without(kept === null ? "It" : "So it") : null].filter(Boolean).join(" ");
  const since = [kept, again].filter(Boolean).join(" ") || null;
  switch (s.reason) {
    case "crashed": case "restart": return ["attention", `It crashed ${at}`, until === null ? since : lost === "" ? "It started again by itself." : lost];
    case "missed-heartbeat": return ["attention", `It gave no beat ${at}`, until === null ? since : lost === "" ? "It was started again." : lost];
    case "crash-loop": return ["attention", `It crashed once too often ${at}`, still];
    case "exit-2": return ["attention", `It stopped itself ${at}`, `It exited 2, which a start would not change.${still === null ? "" : ` ${still}`}`];
    case "paused": return ["pause", until === null ? `It was paused ${at}` : `It was paused for ${ageText(until)}`, until === null && known ? "Only a person resumes it." : null];
    case "kill-switch": return ["pause", `Everything was paused ${at}`, still];
    case "hold-spent": return ["spend", `Its day was spent ${at}`, until === null ? again : keyless ? without("It") : null];
    case "restart-asked": return ["rerun", until === null ? `It was stopped to restart ${at}` : `It restarted ${at}`, ["A person asked for it.", again].filter(Boolean).join(" ")];
    case "entry-changed": return ["edit", until === null ? `It was stopped to restart ${at}` : `It restarted ${at}`, ["Its settings were changed.", again].filter(Boolean).join(" ")];
    case "credential-expired": return ["attention", `It stopped ${at}`, "Its forge token ran out."];
    case "worker-stop": return ["fleet", `Its machine's worker stopped ${at}`, null];
    default: return null;
  }
}

/** How many lines its story on Overview has. */
const STORY_MAX = 4;

/** What happened in its week, newest first: what it asked, and why it stopped (an operator's). */
function weekStory(view, r) {
  const from = Math.floor(view.now / DAY_MS) * DAY_MS - 6 * DAY_MS;
  const segments = list(r.segments);
  const runs = r.segment && runsNow(view, r) ? { startedAt: r.segment.startedAt, reservedMicros: r.spend?.spent === true ? null : 0, settledMicros: r.spend?.spent === true ? null : 0 } : null;
  // Whether it runs now is not known while Valkey did not answer, or while its worker's last word is an old one.
  const known = runs !== null || (!unsureOf(view, r) && !residentLastSaid(r, { now: view.now, unknown: false }));
  const ended = operatorOf(view) ? segments.map((s, i) => { const told = endedStory(s, i === 0 ? runs : segments[i - 1], r.side, view.now, { known: i > 0 || known, runs: i === 0 && runs !== null }); return told === null ? null : { at: Date.parse(s.endedAt), kind: told[0], title: told[1], text: told[2] }; }) : [];
  const asked = list(view.data?.residentLiving?.questions).filter((q) => Number.isFinite(q.askedAt)).map((q) => ({ at: q.askedAt, kind: q.state === "open" ? "you" : "comment", title: `It asked you at ${hhmm(q.askedAt)}`, text: q.state === "open" ? null : ["answered", "claimed"].includes(q.state) ? "It has its answer." : "It is not open any more." }));
  return [...ended, ...asked].filter((x) => x !== null && Number.isFinite(x.at) && x.at >= from && x.at <= view.now).sort((a, b) => b.at - a.at).slice(0, STORY_MAX)
    .map((x) => ({ ...x, at: html`<time datetime="${new Date(x.at).toISOString()}">${sameDay(x.at, view.now) ? "Today" : WEEKDAYS[new Date(x.at).getUTCDay()]}</time>` }));
}

/** Its week (`p-wrsc-week`): the drawing, and beside it what happened. */
export function residentWeekCard(view) {
  const r = residentOf(view);
  if (!r) return html``;
  const history = end(tab("resident-history", r.name), "History");
  const week = residentWeekOf(view);
  if (week === null) return wfCard({ title: "Its week", end: history, body: note("Not known: Valkey did not answer every read, so a day may be missing. The next refresh tries again.") });
  if (week.days.length === 0) return wfCard({ title: "Its week", end: history, body: note("It has not run in the last 35 days.") });
  const story = weekStory(view, r);
  const drawn = weekDrawing(view, week, `${tab("resident-history", r.name)}#p-wrhc-all`);
  return wfCard({ title: "Its week", sub: weekPaid(week, r.side), end: history, body: story.length === 0 ? drawn : html`<div class="rwk-2"><div>${drawn}</div>${ui.story(story)}</div>` });
}

/** The rest of it on Overview (`p-wrsc-rest`): a line only where its part has something. */
export function residentRest(view) {
  const r = residentOf(view);
  if (!r) return html``;
  // An agent token reads no file it kept, so it has no answer here.
  const kept = residentPagesOf(view, r) ?? { state: "unknown", rows: [] };
  const pins = Array.isArray(view.data?.pins?.pins) ? new Set(view.data.pins.pins.map((x) => x.id)) : new Set();
  const pinned = list(kept.rows).filter((f) => !f.left && pins.has(artifactPinId({ kind: "resident", host: f.host ?? kept.host, subject: r.name, name: f.name }))).length;
  const answered = residentAnswered(view, { count: true });
  const off = residentPageState(r, { now: view.now }).state === "off";
  // A live update never asks another machine for its files, so a page kept there is said by its machine alone, first load or not: a count would come and go.
  const there = kept.host ?? r.elsewhere?.host ?? r.host ?? null;
  const here = localOf(view)?.selfHost ?? null;
  const now = list(kept.rows).filter((f) => !f.left).length;
  const keeps = there !== null && here !== null && there !== here ? `on ${there}` : kept.state === "kept" ? `${now === 0 ? "none now" : now}${pinned > 0 ? `, ${pinned} on Home` : ""}` : kept.state === "none" || kept.state === "files-off" ? "none" : "not known";
  const rows = [
    view.role === "agent" || kept.state === "off" ? null : { icon: "layers", title: "Pages it keeps", small: keeps, href: "#p-wrsc-kept" },
    answered !== null ? { icon: "done", title: "Answered today", small: String(answered), href: "#p-wrsc-answered" } : null,
    view.role === "agent" ? null : { icon: "info", title: "What its page may hold", small: off ? "it keeps none now" : "page.json", href: "#p-wrsc-how" },
    view.role === "viewer" ? { icon: "eye", title: "What a viewer sees here", small: null, href: "#p-wrsc-role" } : view.role === "agent" ? { icon: "eye", title: "What an agent token may do here", small: null, href: "#p-wrsc-role" } : null,
  ].filter(Boolean);
  return rows.length === 0 ? html`` : wfCard({ title: ui.REST_TITLE, body: ui.ways(rows) });
}
export const residentPageWhole = (view) => { const r = residentOf(view); return !r || !operatorOf(view) || residentPageState(r, { now: view.now }).state === "off" ? html`` : residentItsPage(view, { title: "All of its page" }); };
export const residentAnsweredCard = (view) => { const body = residentAnswered(view); return String(body ?? "") === "" ? html`` : wfCard({ title: "Answered today", body }); };
export const residentRole = (view) => (view.role === "viewer" || view.role === "agent" ? wfCard({ title: view.role === "viewer" ? "What a viewer sees here" : "What an agent token may do here", body: html`<p class="wf-say">${view.role === "viewer" ? RESIDENT_VIEWER_TEXT : RESIDENT_AGENT_TEXT}</p>` }) : html``);
export { residentGetsCard as residentGetsWhole, residentKeptPages, residentNeedsYou };

// ---- Messages ----------------------------------------------------------------------------------------------------------------------

/** The states of a message that nothing came of. */
const ENDED_STATES = Object.freeze(["refused", "withdrawn", "expired"]);
const TALK_MAX = 3;
const OTHERS_MAX = 4;

/** With people (`p-wrmc-talk`): the newest messages of people with each answer under it, and the box. */
export function messagesTalk(view) {
  const st = residentMessagesState(view);
  const name = view.query?.name ?? "";
  if (st === null) return wfCard({ title: "Messages", body: html`${note(view.role === "agent" ? "Its entry declares no messages." : "Nobody may message it: its entry has no messages. A person switches them on, on Edit.")}` });
  if (view.role === "agent") {
    const c = threadCounts(view.data?.residentThread);
    if (c === null) return wfCard({ title: "Messages", body: note("Its messages could not be read. The next refresh tries again.") });
    const by = RESIDENT_MESSAGE_COUNTED_STATES.filter((s) => c.counts[s] > 0).map((s) => `${c.counts[s]} ${s}`).join(", ");
    return wfCard({ title: "Messages", sub: `${c.waits} not answered`, body: html`${note(`${plural(c.total, "message")}${by === "" ? "" : `: ${by}`}.`)}${note("Counts and states only. A message is a person's to send.")}` });
  }
  const ctx = threadOf(view, st);
  const mine = ctx.rows.filter((m) => m.from.kind === "person" && !ENDED_STATES.includes(m.state));
  const box = messageBox(view, st, { rows: 2 });
  const why = messagesNote(view, st);
  const pays = residentOf(view)?.side === "model" ? `It may answer once, from its own ${Number.isSafeInteger(residentOf(view)?.spend?.holdMicros) ? `${usd(dayHoldOf(residentOf(view).spend))} ` : ""}day.` : MESSAGES_PAYS_NONE_TEXT;
  const talk = !ctx.read ? note("Its messages could not be read. The next refresh tries again.") : mine.length === 0 ? note("Nobody wrote to it yet.") : html`<ul class="mg">${mine.slice(0, TALK_MAX).map((m) => talkRow(m, ctx))}</ul>`;
  return wfCard({ title: "With people", end: ctx.read && ctx.records.length > 0 ? end("#p-wrmc-all", `All ${ctx.records.length}`) : null, body: html`${talk}${why === null ? null : note(why)}${box === null ? null : html`${box}${note(pays)}`}` });
}

/** A message's words on one line that is a link of its own, cut to what a line holds; null for whoever reads no words. */
function lineWords(m, ctx) {
  if (!ctx.words || typeof m.text !== "string") return null;
  const words = [...m.text.replace(/\s+/g, " ").trim()];
  return words.length <= LINE_CHARS ? words.join("") : `${words.slice(0, LINE_CHARS).join("").trimEnd()}\u2026`;
}
const LINE_CHARS = 110;

/** With other automations (`p-wrmc-other`): what did not arrive first, with the button that helps, then the newest ones, both ways. */
export function messagesOthers(view) {
  const st = residentMessagesState(view);
  if (st === null || view.role === "agent") return html``;
  const ctx = threadOf(view, st);
  const rows = ctx.rows.filter((m) => m.from.kind !== "person" && !ENDED_STATES.includes(m.state) && !(m.replyTo && typeof m.to !== "string"));
  if (rows.length === 0) return html``;
  const peerOf = (m) => (m.from.name === ctx.name ? (typeof m.to === "string" ? m.to : null) : m.from.name);
  const stuck = (m) => { const to = m.state === "queued" && typeof m.to === "string" ? ctx.residents.find((x) => x.name === m.to) : null; return to !== null && to !== undefined && !unsureOf(view, to) && !runsNow(view, to); };
  const said = (m) => lineWords(m, ctx);
  const waits = rows.filter(stuck);
  const newest = rows.filter((m) => !stuck(m)).slice(0, Math.max(1, OTHERS_MAX - waits.length));
  const way = (m) => (m.from.name === ctx.name ? `To ${peerOf(m) ?? "a person"}` : `From ${peerOf(m)}`);
  return wfCard({ title: "With other automations", body: html`${waits.length === 0 ? null : ui.lineList(waits.slice(0, OTHERS_MAX).map((m) => ({ mark: ui.mark("fix"), title: `${m.to} did not get one`, small: html`${said(m) === null ? null : html`“${said(m)}” `}${messageLineState(m, ctx)}`, href: messageHref(ctx, m), button: ui.btn({ kind: ["sm"], label: `Open ${m.to}`, href: residentHref(m.to) }) })), { say: true })}${ui.lineList(newest.map((m) => ({ mark: "comment", title: html`${way(m)}${said(m) === null ? null : html`: ${said(m)}`}`, small: messageLineState(m, ctx), href: messageHref(ctx, m) })), { say: true })}` });
}

/** Not delivered (`p-wrmc-not`): refused, withdrawn or ended without an answer, each with why. */
export function messagesNot(view) {
  const st = residentMessagesState(view);
  if (st === null || view.role === "agent") return html``;
  const ctx = threadOf(view, st);
  const rows = ctx.rows.filter((m) => ENDED_STATES.includes(m.state)).slice(0, OTHERS_MAX);
  if (rows.length === 0) return html``;
  const icon = { refused: "refused", withdrawn: "rerun", expired: "clock" };
  return wfCard({ title: "Not delivered", body: ui.lineList(rows.map((m) => ({ mark: icon[m.state], title: html`${messageWho(m, ctx)}, ${timeHtml(m.at)}${lineWords(m, ctx) === null ? null : `: ${lineWords(m, ctx)}`}`, small: messageLineState(m, ctx), href: messageHref(ctx, m) })), { say: true }) });
}
/** Where one message stands whole: the thread behind All, at that message; a role that reads no words opens the thread. */
const messageHref = (ctx, m) => (ctx.words ? `#lp-m-${m.id}` : "#p-wrmc-all");

/** Why its worker did not read an item for it, in words (`RESIDENT_READ_REFUSALS`), and the two of them that its entry settles. */
const READ_REFUSED = Object.freeze({
  "not-declared": "It may read no issue for now.", "not-in-reads": "It may not read that repository.", "not-in-feed": "No run it hears of names it.", "forge-unconfigured": "Its machine has no key for that forge.",
  rate: `It asked for more than ${RESIDENT_READS_HOUR_MAX} in an hour.`, "not-found": "The forge has no such issue, or does not show it.", unreadable: "What the forge answered could not be read.", "outbox-invalid": "What it asked for could not be read.",
});
const EDIT_LETS = Object.freeze(["not-declared", "not-in-reads"]);

/** What it read (`p-wrmc-read`): this hour's count against its bound, the newest items, and what was refused with its button. */
export function messagesRead(view) {
  const r = residentOf(view);
  if (!r || view.role === "agent") return html``;
  if (["unreadable", "invalid"].includes(localOf(view)?.block)) return wfCard({ title: "What it read", body: note("Not known: its entry could not be read from the triggers file, so whether issues are read for it is not known here.") });
  if (localOf(view)?.forgeRead !== true) return html``;
  const said = view.data?.residentForgeReads;
  const known = Number.isSafeInteger(said?.count);
  const operator = operatorOf(view);
  const meter = html`<div class="meterrow"><span class="meterrow__l">This hour</span>${known ? ui.meter({ value: said.count, max: RESIDENT_READS_HOUR_MAX, label: "Read this hour", status: said.count >= RESIDENT_READS_HOUR_MAX ? "failed" : said.count >= RESIDENT_READS_HOUR_MAX * 0.8 ? "attention" : "ok" }) : html`<span></span>`}<span class="meterrow__v">${known ? String(said.count) : "not known"} <span>/ ${String(RESIDENT_READS_HOUR_MAX)}</span></span></div>`;
  const audit = operator ? auditRowsRead(view) : null;
  const itemOf = (a) => (typeof a.item === "string" ? a.item.replace(/^[^/#]+\/(?=[^/#]+[#!])/, "") : "an item");
  const rows = list(audit?.rows);
  const read = rows.filter((a) => a.event === "item-read").slice(0, 3);
  // One refusal an item: it asks again while it may not read it.
  const refused = [...new Map(rows.filter((a) => a.event === "item-read-refused").map((a) => [a.item, a]).reverse()).values()].reverse().slice(0, 2);
  const lines = ui.lineList(read.map((a) => ({ mark: "eye", title: itemOf(a), small: timeHtml(Date.parse(a.at)), href: "#p-wrmc-texts" })));
  const no = ui.lineList(refused.map((a) => ({ mark: ui.mark("fix"), title: typeof a.item === "string" ? `${itemOf(a)} was refused` : "An item was refused", small: READ_REFUSED[a.reason] ?? (a.reason ? `Its worker said ${a.reason}.` : "No reason was recorded."), href: "#p-wrmc-texts", button: changesOffered(view) && EDIT_LETS.includes(a.reason) ? ui.btn({ kind: ["sm"], label: "Let it read", href: tab("resident-edit", r.name) }) : null })), { say: true });
  const none = operator && lines === null && no === null ? note(audit === null ? "Which issues it read could not be read here." : audit.short === true ? "Not every machine's record could be read, so which issues it read is not known." : "It read no issue lately.") : null;
  return wfCard({ title: "What it read", sub: "from outside, so it is data and never an order", end: operator ? end("#p-wrmc-texts", "The texts") : null, body: html`${meter}${lines}${no}${none}` });
}

/** The rest of it on Messages (`p-wrmc-rest`). */
export function messagesRest(view) {
  if (!residentOf(view) || view.role === "agent") return html``;
  const entry = localOf(view)?.block === "read" && localOf(view).known ? localOf(view).entryMessages : null;
  const from = [...(entry?.people ? ["people"] : []), ...list(entry?.from)];
  return wfCard({ title: ui.REST_TITLE, body: ui.ways([
    { icon: "shield", title: "Who is told", small: "two logs, never the words", href: "#p-wrmc-told" },
    entry ? { icon: "chain", title: "Who may message it", small: from.length === 0 ? "nobody" : named(from), href: changesOffered(view) ? tab("resident-edit", view.query?.name) : "#p-wrmc-told" } : null,
    entry ? { icon: "spend", title: "How many it may send", small: "30 an hour, 10 to one", href: "#p-wrmc-told" } : null,
  ]) });
}

// ---- History -----------------------------------------------------------------------------------------------------------------------

/** Its week on History (`p-wrhc-week`): three numbers, then the drawing. */
export function historyWeek(view) {
  const r = residentOf(view);
  if (!r) return wfCard({ title: "Its week", body: missing(view) });
  const week = residentWeekOf(view);
  if (week === null) return wfCard({ title: "Its week", body: note("Not known: Valkey did not answer every read, so a day may be missing. The next refresh tries again.") });
  if (week.days.length === 0) return wfCard({ title: "Its week", body: note("It has not run in the last 35 days.") });
  const floor = week.atLeast ? "at least " : "";
  const paid = r.side !== "model" ? null : week.paidMicros === null ? html`<span>${weekPaid(week, r.side)}</span>` : html`<span>${floor}<b>${usd(week.paidMicros)}</b> in ${plural(week.days.length, "day")}</span>`;
  return wfCard({ title: "Its week", body: html`<p class="sp-n">${paid}<span>${floor}<b>${String(week.starts)}</b> ${week.starts === 1 ? "start" : "starts"}</span>${week.crashes === null || week.crashes === 0 ? null : html`<span>${floor}<b>${String(week.crashes)}</b> ${week.crashes === 1 ? "crash" : "crashes"}</span>`}</p>${weekDrawing(view, week, "#p-wrhc-all")}` });
}

/** Why a start ended in a few words, for its line (an operator's). */
const ENDED_WORDS = Object.freeze({
  "segment-end": "the day ended", "hold-spent": "its day was spent", restart: "crashed", "restart-asked": "ended by a restart", "missed-heartbeat": "gave no beat in time", "crash-loop": "crashed once too often", "exit-2": "stopped itself, exit 2", paused: "paused",
  "kill-switch": "everything was paused", "entry-changed": "its settings were changed", "entry-removed": "it was taken out", "worker-stop": "its machine's worker stopped", crashed: "crashed", "credential-expired": "its forge token ran out",
});
const HOLDS_WORDS = Object.freeze(["paused", "kill-switch"]);
const SEGS_MAX = 6;

/** From when until when, as a person says it: "Tue 11:16 to 18:48", "Mon, the whole day". */
function spanWords(from, to, now) {
  if (!Number.isFinite(from) || !Number.isFinite(to)) return "At a time not known";
  const today = sameDay(from, now);
  const midnight = from % DAY_MS === 0;
  const over = to % DAY_MS === 0;
  const day = today ? null : now - from < 7 * DAY_MS ? WEEKDAYS[new Date(from).getUTCDay()] : new Date(from).toISOString().slice(0, 10);
  if (midnight && over && to - from === DAY_MS) return `${day ?? "Today"}, the whole day`;
  const start = midnight ? "midnight" : hhmm(from);
  return `${day === null ? (midnight ? "From midnight" : `From ${start}`) : `${day} ${start}`} to ${over ? "midnight" : sameDay(from, to) ? hhmm(to) : `${WEEKDAYS[new Date(to).getUTCDay()]} ${hhmm(to)}`}`;
}

/** Each start (`p-wrhc-segs`): from when until when, why it ended, what it cost and how long it ran. A line opens its log. */
export function historyStarts(view) {
  const r = residentOf(view);
  if (!r) return html``;
  const operator = operatorOf(view);
  const row = ({ mark, title, small, cost, age, href }) => html`<li><a href="${href}">${mark}<span class="rn-t"><b>${title}</b>${small === null ? null : html`<small>${small}</small>`}</span><span class="rn-c">${cost}</span><span class="rn-a">${age}</span></a></li>`;
  // One start's log is behind this page where its machine is this console's, and in Its log itself where it has to be asked for.
  const logsAt = operator && filesHere(view, r) ? "p-wrhc-logs" : "p-wrhc-log";
  const logOf = (n) => (operator ? `${tab("resident-history", r.name, { segment: n })}#${logsAt}` : "#p-wrhc-all");
  const money = (s) => (r.side !== "model" ? null : s.reservedMicros === null && s.settledMicros === null ? "$0.00" : s.settledMicros === null ? "not settled" : usd(s.settledMicros));
  const rows = [];
  if (r.segment && runsNow(view, r)) {
    const last = list(r.segments)[0] ?? null;
    const why = operator && last !== null ? { "restart-asked": "a person restarted it", restart: "it crashed before", crashed: "it crashed before", "missed-heartbeat": "it gave no beat before", "entry-changed": "its settings were changed" }[last.reason] ?? null : null;
    const keyless = r.side === "model" && r.spend?.spent === true;
    rows.push(row({ mark: runMark("work"), title: `It runs since ${sameDay(Date.parse(r.segment.startedAt), view.now) ? "" : `${WEEKDAYS[new Date(r.segment.startedAt).getUTCDay()]} `}${hhmm(Date.parse(r.segment.startedAt))}`, small: keyless ? `without its models: its day is ${r.spend.crashed === true ? "counted as spent after a crash" : "spent"}` : why, cost: r.side !== "model" ? null : Number.isSafeInteger(r.spend?.heldMicros) && r.spend.heldMicros > 0 ? `holds ${usd(r.spend.heldMicros)}` : null, age: ageText(view.now - Date.parse(r.segment.startedAt)), href: operator ? "#p-wrhc-log" : "#p-wrhc-all" }));
  }
  const closed = list(r.segments);
  for (const s of closed.slice(0, SEGS_MAX - rows.length)) {
    const from = Date.parse(s.startedAt), to = Date.parse(s.endedAt);
    const keyless = r.side === "model" && s.reservedMicros === null && s.settledMicros === null;
    const crashed = CRASH_REASONS.includes(s.reason);
    const why = [operator ? ENDED_WORDS[s.reason] ?? s.reason ?? null : null, keyless ? "without its models: the day was spent" : null, s.basis === "reservation" ? "it counts for all it had reserved" : null].filter(Boolean);
    const words = keyless && s.reason === "segment-end" ? why.slice(1) : why;
    rows.push(row({ mark: crashed ? ui.mark("fix") : HOLDS_WORDS.includes(s.reason) ? ui.icon("pause", { size: "sm" }) : keyless ? ui.icon("spend", { size: "sm" }) : runMark("done"), title: spanWords(from, to, view.now), small: words.length === 0 ? null : words.join(". ").replace(/\. (.)/g, (_, c) => `. ${c.toUpperCase()}`), cost: money(s), age: ageText(to - from), href: logOf(s.segment) }));
  }
  const left = closed.length + (r.segment && runsNow(view, r) ? 1 : 0) - rows.length;
  const unsure = unsureOf(view, r) ? note("Not known: Valkey did not answer every read, so a start may be missing.") : null;
  if (rows.length === 0) return wfCard({ title: "Each start", body: unsure ?? note("It has not run in the last 35 days.") });
  return wfCard({ title: "Each start", sub: operator ? "newest first. A line opens its log" : "newest first", body: html`<ul class="rn">${rows}</ul>${unsure}<a class="cl-more" href="#p-wrhc-all">${left > 0 ? `${left} more` : "As a table"}</a>` });
}

/** Whether its logs are read on this console's machine: then each start's own is behind the page. */
const filesHere = (view, r) => logTail(view, r) !== null;
/** The log of each start (`p-wrhc-logs`), whole: where its files are on another machine, Its log itself is this panel, and it is drawn once. */
export const historyLogs = (view) => { const r = residentOf(view); return r && filesHere(view, r) ? residentLogs(view) : html``; };

/** Its log (`p-wrhc-log`): the last lines as they come; Hold keeps them still. Another machine's is asked for there. An operator's. */
export function historyLog(view) {
  const r = residentOf(view);
  if (!r || !operatorOf(view)) return html``;
  const tail = logTail(view, r);
  if (tail === null) return residentLogs(view);
  if (tail.asked !== null) return wfCard({ title: "Its log", end: end(tab("resident-history", r.name), "Its newest log"), body: html`${note(`The log of start ${tail.asked} is open below.`)}` });
  const hold = view.query?.log === "hold";
  const seg = ui.seg([{ label: "Follow", href: tab("resident-history", r.name), on: !hold }, { label: "Hold", href: tab("resident-history", r.name, { log: "hold" }), on: hold }], { label: "The log" });
  const line = (text) => { const m = /^(?:\d{4}-\d\d-\d\dT)?(\d\d:\d\d:\d\d)(?:\.\d+)?Z?\s+(.*)$/.exec(text); return html`<li><time>${m?.[1] ?? ""}</time><span>${m?.[2] ?? text}</span></li>`; };
  const body = tail.lines.length === 0 ? note(tail.why) : html`<ol class="lgl">${tail.lines.slice(-LOG_LINES).reverse().map(line)}</ol><a class="cl-more" href="#p-wrhc-logs">The log of each start</a>`;
  return wfCard({ title: "Its log", end: seg, body });
}
const LOG_LINES = 6;

/** The rest of it on History (`p-wrhc-rest`). */
export function historyRest(view) {
  if (!residentOf(view) || view.role === "agent") return html``;
  const operator = operatorOf(view);
  const others = list(localOf(view)?.namedBy).length;
  return wfCard({ title: ui.REST_TITLE, body: ui.ways([
    operator ? { icon: "audit", title: "Every line about it", small: "its audit rows", href: "#p-wrhc-more" } : null,
    { icon: "runs", title: "The runs it hears of", small: "its feed", href: "#p-wrhc-feed" },
    operator ? { icon: "folder", title: "Its entry", small: "as the file holds it", href: "#p-wrhc-entry" } : null,
    String(residentDelete(view) ?? "") === "" ? null : { icon: "cancel", title: "Delete it", small: others === 0 ? "no other names it" : `${plural(others, "other")} ${others === 1 ? "names" : "name"} it`, href: "#p-wrhc-delete" },
  ]) });
}
