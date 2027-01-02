/**
 * The parts of an always-on automation's own page, each whole (issue #1359; `REQ-RESIDENT-SERVICES`, `INT-CONSOLE-STATE-API`
 * "Residents and the lifecycle feed"): its page in every state, its thread, its reads, its segments, its log, its files and Delete.
 * Since issue #1712 its four tabs open with the lines and drawings of `resident-calm.mjs`, and these stand behind them. Its Edit tab
 * is `resident-edit.mjs`.
 *
 * Needs you is the very item Home, Tasks and a task draw (`needsItemsOf`, filtered to this automation): its question has one
 * record, and answering on any of them settles it everywhere. Its page here is the page it writes, never its questions: those
 * are the item's.
 *
 * WHO SEES WHAT: an operator sees all of it. A viewer reads states, times,
 * segments and spend, its models by name with their rates, its machine, size and lease, that its page asks for a look, and its
 * messages' states; never its words, purpose, image, egress hosts, keys, entry, log, audit or a reason code, and no button.
 * An agent token reads ids, times, counts and closed words, and its Messages panel with counts and states, never a word
 * (the owner's decision of 15 Dec). No page writes the `residents` block but a person's previewed, confirmed and audited form.
 *
 * NOT KNOWN IS NOT NONE: a Valkey that did not answer leaves what it would have given "not known", said once, never a resident
 * "not started yet"; a status older than its worker's cadence is what its worker last said, never now.
 */
import { allAnswerers, anyAnswerer } from "./looks-along.mjs";
import { formatMicros } from "@edgehero/pi-dispatch/money";
import { RESIDENT_EGRESS_UNREAD_TEXT, RESIDENT_LOG_CAP_BYTES, RESIDENT_LOG_TAIL_BYTES, RESIDENT_PAGE_BLOCKS, RESIDENT_PAGE_CAPS, RESIDENT_PAGE_MAX_BYTES, RESIDENT_PAGE_QUESTION_BYTES, RESIDENT_PAGE_QUESTIONS_MAX, RESIDENT_PAGE_REFUSALS, RESIDENT_PAGE_TONES, RESIDENT_PAGE_VERSION, RESIDENT_READS_HOUR_MAX, RESIDENT_SEGMENTS_MAX, residentEgressLostText } from "@edgehero/pi-dispatch/resident-view";
import { RESIDENT_MESSAGE_TEXT_MAX_BYTES } from "@edgehero/pi-dispatch/resident-messages";
import { RESIDENT_KEEPING_STATES, RESIDENT_MESSAGE_COUNTED_STATES, RESIDENT_PAGE_ROWS, residentFilesHost, residentLastSaid, residentModelRate, residentPageState, residentPagesView } from "../../residents-view.mjs";
import { forgeLinkOf } from "../../read-model.mjs";
import { html } from "../html.mjs";
import * as ui from "../kit.mjs";
import { hrefOf } from "../addresses.mjs";
import { auditDetail, auditDid } from "../resident-audit-words.mjs";
import { needCalmHtml } from "../needs-calm.mjs";
import { onItsTask, wholeWithin } from "../needs-you.mjs";
import { photoHref, todoWays } from "../todo-part.mjs";
import { isTodo, todoSaidText, todoWay } from "@edgehero/pi-dispatch/question-todo";
import { needsItemsOf, needsOf, projectsByJob } from "./overview.mjs";
import { waitedFor } from "./request.mjs";
import { pinControl } from "./pins.mjs";
import { ELSEWHERE_WORDS, askLines, elsewhereAskOf } from "./elsewhere-parts.mjs";
import { ELSEWHERE_LIMITS } from "@edgehero/pi-dispatch/setup-contract";
import { NEXT_REFRESH_TEXT, RESIDENT_WORDS_WHOLE, ageText, canAct, changesOffered, clockHtml, count, dayText, exactTimeHtml, residentAuditUnread, residentWordsOf, residentWordsWhole, timeHtml, unreadText } from "./common.mjs";
import { EGRESS_OFF_TEXT, EGRESS_STAYED_TEXT, HOLD_CRASHED_TEXT, HOLD_RAISE_TEXT, HOLD_SPENT_TEXT, NEW_LIMIT_WORDS, PAGE_STATE_WORDS, PAGE_TONE_VIEWER, RESIDENT_LOGIN_WORDS, RESIDENT_STATE_WORDS, residentAction, residentNotionalWords, residentRestart, residentsOf, stateSentence } from "./residents.mjs";

/** The four pages of one always-on automation, by their `PAGES` keys, in the order its views name them. */
export const RESIDENT_PAGES = Object.freeze(["resident", "resident-messages", "resident-edit", "resident-history"]);

const usd = (micros) => `$${formatMicros(micros)}`;
const plural = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
const gib = (mib) => `${Math.round((mib / 1024) * 100) / 100} GiB`;
const cores = (centi) => `${centi / 100} ${centi === 100 ? "core" : "cores"}`;
const list = (x) => (Array.isArray(x) ? x : []);
const msOfIso = (iso) => (typeof iso === "string" ? Date.parse(iso) : Number(iso));
const timeOf = (iso) => timeHtml(msOfIso(iso));
const clockOf = (iso) => clockHtml(msOfIso(iso));
const exactOf = (iso) => exactTimeHtml(msOfIso(iso));
const kib = (bytes) => (bytes >= 1024 * 1024 ? `${Math.round((bytes / (1024 * 1024)) * 10) / 10} MiB` : `${Math.max(1, Math.round(bytes / 1024))} KiB`);
const hostHref = (name) => hrefOf("host", { name });
export const residentHref = (name) => hrefOf("resident", { name });
const tabHref = (page, name, query = {}) => hrefOf(page, { name, ...query });

/** The page's resident, as the role reads it (`residentsOf`), or null. */
export const residentOf = (view) => residentsOf(view)?.rows?.find((r) => r.name === view.query?.name) ?? null;
/** Whether a read that did not answer may have left this resident's lease, pause or segments out. */
export const unsureOf = (view, r) => Boolean(residentsOf(view)?.unknown) || r?.state === "unknown";
export const localOf = (view) => view.data?.residentLocal ?? null;
export const operatorOf = (view) => view.role === "operator";
/** Its audit rows: its machine's file where this console is on it, else the copy its worker keeps in Valkey (issue #1382). */
const auditRowsOf = (view) => list(auditRowsRead(view)?.rows);
/**
 * The same with how many were asked for, `{ rows, max, short }`, or null where neither the file nor the copy was read: never an empty list then.
 * `short` says that rows may be missing from the copy: a machine could not be read, or its own machine sends none now.
 */
export function auditRowsRead(view) {
  const audit = localOf(view)?.audit;
  if (Array.isArray(audit?.rows) && audit.absent !== true) return { rows: audit.rows, max: RESIDENT_PAGE_ROWS, short: false };
  const copy = view.data?.residentAudit?.rows;
  return Array.isArray(copy) ? { rows: copy.map((r) => r.row), max: RESIDENT_PAGE_ROWS, short: copyShort(view, view.data.residentAudit) } : null;
}
/** Whether the copy may lack rows of this automation: no machine could be listed, one was not read, or one it runs or ran on sends none now or is not among them. */
function copyShort(view, copy) {
  if (residentAuditUnread(copy)) return true;
  const r = residentOf(view);
  const its = new Set([r?.host, r?.elsewhere?.host, r?.reportedBy, localOf(view)?.host, ...copy.rows.map((x) => x.machine)]);
  const machines = list(copy.machines?.list);
  const at = r?.elsewhere?.host ?? r?.host ?? null;
  if (at !== null && !machines.some((m) => m.machine === at)) return true;
  return machines.some((m) => m.skipped === true || ((m.silent || m.older || m.gone) && its.has(m.machine)));
}

// ---- the parts every panel shares ------------------------------------------------------------------------------------

/** A card of the one layout: its head (title, `?`, a count or a line, an end) and its body. */
const cardHtml = ({ title, help = null, sub = null, end = null, body }) => html`<div class="wf-card"><div class="wf-card__h"><h2>${title}</h2>${help}${sub === null ? null : html`<span class="wf-card__sub">${sub}</span>`}${end === null ? null : html`<span class="wf-card__end">${end}</span>`}</div>${body}</div>`;
const say = (words, tone = null) => html`<p class="${tone === null ? "wf-say" : `wf-say tone-${tone}`}"><span>${words}</span></p>`;
const note = (words) => html`<p class="wf-sys__l">${words}</p>`;
const fold = (title, sub, body, { open = false, id = null } = {}) => html`<details class="wf-fold" data-live-fold${id === null ? null : html` id="${id}"`}${open ? html` open` : null}><summary>${ui.icon("chev-r", { size: "sm" })}<b>${title}</b>${sub === null ? null : html`<span>${sub}</span>`}</summary><div class="wf-fold__b">${body}</div></details>`;
const props = (rows) => html`<dl class="wf-props">${rows.filter(Boolean).map(([k, v]) => html`<div><dt>${k}</dt><dd>${v}</dd></div>`)}</dl>`;
const table = (label, heads, rows) => html`<div class="wt-wrap" role="region" aria-label="${label}" tabindex="0"><table class="wt"><thead><tr>${heads.map((h) => (typeof h === "string" ? html`<th scope="col">${h}</th>` : html`<th scope="col"${h.num ? html` class="num"` : null}>${h.label}</th>`))}</tr></thead><tbody>${rows.map((cells) => html`<tr>${cells.map((c) => (c !== null && typeof c === "object" && c.num ? html`<td class="num">${c.html}</td>` : html`<td>${c}</td>`))}</tr>`)}</tbody></table></div>`;
const next = (items) => html`<ul class="wf-next">${items.map(([glyph, title, small]) => html`<li>${ui.icon(glyph, { size: "sm" })}<span><b>${title}</b>${small === null || small === undefined ? null : html`<small>${small}</small>`}</span></li>`)}</ul>`;
const tile = (mark, title, words, acts = null) => html`<article class="stt">${ui.mark(mark)}<div><b>${title}</b><p>${words}</p>${acts}</div></article>`;
const tip = (what, body, docs = "docs/residents.md") => ui.tip({ what, body, docs });

/** Why there is no resident to draw: the snapshot not read, or Valkey not answering this row. */
export function missing(view) {
  return say(residentsOf(view) === null ? unreadText(view, { lead: "The deployment's Valkey could not be read", then: "so what this automation's worker last said is not known", retry: NEXT_REFRESH_TEXT }) : "Not known: Valkey did not answer the read of this automation.", "attention");
}

// ---- its views and its head ------------------------------------------------------------------------------------------

/**
 * Its views: Overview, Messages, Edit and History, each its own address. Edit is an
 * operator's, as its entry is, so a viewer's and an agent's row leave it out.
 */
export function residentViews(view, page) {
  const name = view.query?.name;
  const views = [["resident", "Overview", "home"], ["resident-messages", "Messages"], ...(operatorOf(view) ? [["resident-edit", "Edit"]] : []), ["resident-history", "History"]];
  return html`<nav class="wf-views" aria-label="Always-on views">${views.map(([to, label, glyph]) => html`<a href="${tabHref(to, name)}"${to === page ? html` aria-current="page"` : null}>${glyph ? ui.icon(glyph, { size: "sm" }) : null}${label}</a>`)}</nav>`;
}

/** The states a person's restart acts on are `residentRestart`'s; Pause needs no Confirm, Resume and Restart do. */
export function residentHeadEnd(view, page = "resident") {
  const r = residentOf(view);
  if (!r) return null;
  const st = residentMessagesState(view);
  const message = st?.box === true ? ui.btn({ href: `${tabHref("resident-messages", r.name)}#lp-message-text`, label: "Message it", kind: ["sm"], icon: "steer" }) : null;
  const acts = html`${page === "resident-messages" ? null : message}${residentAction(r, view, { head: true })}${residentRestart(r, view)}`;
  return String(acts) === "" ? null : html`<div class="wf-head__end">${acts}</div>`;
}

// ---- the status line ---------------------------------------------------------------------------------------------------

/** A state's tone as the status line's (the card draws Running as all being well). */
const LINE_TONE = Object.freeze({ running: "ok", idle: null, attention: "attention", failed: "failed", refused: "failed" });

/**
 * What a person has to know of how it stands, one line each, `{ key, tone, text }`: nothing while it runs and all is well. A status that is
 * only what its worker last said, what holds or stops it (`stateSentence`), a spent day, and a grant that does not hold.
 */
export function standingLines(view, r) {
  const unsure = unsureOf(view, r);
  const lines = [];
  const raise = changesOffered(view) ? ` ${HOLD_RAISE_TEXT}` : "";
  const sentence = stateSentence(r, view, unsure, { running: false });
  if (sentence !== null) lines.push({ key: "state", tone: LINE_TONE[sentence.tone] ?? null, text: sentence.text });
  // Said once: running, what it does without its key; stopped, only until when (no second "its day hold is spent").
  if (r.side === "model" && r.spend?.crashed === true) lines.push({ key: "spent", tone: "attention", text: html`<b>Its day is ${HOLD_CRASHED_TEXT.split(", ")[0]}</b>, ${HOLD_CRASHED_TEXT.split(", ")[1]}.${r.newLimit ? html` The new limit asked ${timeOf(r.newLimit.at)} was not given: ${NEW_LIMIT_WORDS[r.newLimit.refused] ?? html`<code>${r.newLimit.refused}</code>`}.` : null}` });
  else if (r.side === "model" && r.spend?.spent === true) lines.push({ key: "spent", tone: "attention", text: RESIDENT_KEEPING_STATES.includes(r.state) ? html`<b>Its day is spent.</b> ${HOLD_SPENT_TEXT.charAt(0).toUpperCase()}${HOLD_SPENT_TEXT.slice(1)}.${raise}` : html`<b>Its day is spent</b> until 00:00 UTC.${raise}` });
  const lost = grantLine(r, view, unsure);
  if (lost !== null) lines.push(lost);
  return lines;
}

/** What a viewer reads of an always-on automation, and what is an operator's (the card's "As a viewer"). */
export const RESIDENT_VIEWER_TEXT = "You read its state, times, segments and spend, its models by name with their rates, its machine, size and lease, its page's tone, and its messages' states. Its words, purpose, image, hosts, keys, entry, log, audit, reason codes and every button are operators'.";
/** What an agent token reads and may do (the card's "As an agent token"): `dispatch_resident_pause` alone, a person confirms the rest. */
export const RESIDENT_AGENT_TEXT = "An agent token reads its name, state, times, counts and closed words. It may pause it, which only stops spending. Resume and Restart are a person's. It cannot answer it, message it, read its words or change its entry.";

/**
 * A running automation whose grant a check found not holding (issue #1152), or whose proxy no check could read (#1158): what it
 * reaches meanwhile, every role; why, an operator's. Null for none, and for a status that is only what its worker last said.
 */
function grantLine(r, view, unsure) {
  if (residentLastSaid(r, { now: view.now, unknown: unsure })) return null;
  if (r.egressLost) {
    const why = operatorOf(view) && typeof r.egressLost.why === "string" ? html` ${residentEgressLostText(r.egressLost)}. <span class="code">${r.egressLost.why}</span>` : null;
    return { key: "grant", tone: "failed", text: html`<b>Its grant does not hold since ${clockOf(r.egressLost.at)}:</b> ${r.egressLost.stayed ? EGRESS_STAYED_TEXT : EGRESS_OFF_TEXT}.${why}` };
  }
  if (r.egressUnread) return { key: "grant", tone: "attention", text: html`<b>Its grant is unconfirmed since ${clockOf(r.egressUnread.since)}:</b> ${RESIDENT_EGRESS_UNREAD_TEXT}.` };
  return null;
}

// ---- Needs you (#1462) ----------------------------------------------------------------------------------------------

/** After its questions, where an answer from its own page goes, said once. */
export const NEEDS_YOU_AFTER_TEXT = "Starts no run and spends nothing: the answer reaches its inbox.";

/** The form of a question that lists its choices, or takes a yes or a no: a row a way with what it does, then one Send. Null where none is listed. */
function choicesForm(it, id) {
  const { questionId, generation, options, choices, suggested = null } = it.residentAnswer;
  const effectOf = (label) => list(it.more?.effects).find((e) => e.label === label)?.effect ?? null;
  const rows = options === "approve-decline"
    ? [["approve", "Approve"], ["decline", "Decline"]].map(([value, label]) => ({ value, send: "decision", label, effect: effectOf(label) }))
    : list(choices).filter((c, i, all) => all.findIndex((x) => x.key === c.key) === i).map((c) => { const label = c.label || c.key; return { value: c.key, send: "choice", label, effect: effectOf(label) }; });
  if (rows.length === 0) return null;
  const words = options === "approve-decline" ? [{ with: "decline", label: "Reason for declining, if you want to say", placeholder: "Why not?" }] : [];
  return ui.requestForm({ action: "question-answer", id, hidden: [["questionId", questionId], ["generation", generation, "int"]], options: rows, suggested, suggestedBy: it.asked?.advised === true ? "the council advises" : "pi suggests", submit: "Send answer", after: NEEDS_YOU_AFTER_TEXT, words });
}

/**
 * Needs you (`p-wrsc-ask`, issue #1462): its questions that wait, each the very item Home, the board and a task draw
 * (`needCalmHtml`, issue #1706), its words whole while the panel's share lasts (`wholeWithin`), the one named by `?question=` whole
 * always; a question in words with its form here, since this is its home. Nothing waits: no card at all.
 */
export function residentNeedsYou(view) {
  const r = residentOf(view);
  const name = view.query?.name;
  const s = view.data?.snapshot ?? null;
  const operator = operatorOf(view);
  const items = s && view.role !== "agent" ? needsItemsOf(needsOf(s, { now: view.now, held: true }), view, projectsByJob(s)).filter((it) => it.kind === "resident-question" && it.asker === name) : [];
  const named = view.query?.question ?? null;
  const whole = wholeWithin(items).map((it, i) => (items[i].request?.question?.id === named ? items[i] : it));
  const drawn = whole.map((it, i) => {
    const q = it.request?.question ?? {};
    const open = canAct(view) && q.state === "open" && /^[a-f0-9]{64}$/.test(q.id ?? "") && Number.isSafeInteger(q.generation);
    // Its home: a question in words is answered here in its own form, and one with choices in the form a run's has (issue #1712), each choice
    // with what it does. Its own words are no answer to one that lists its choices: the planner takes one of them (`planResidentAnswer`).
    const words = open && q.options === "free-text" ? ui.questionAnswerForms({ questionId: q.id, generation: q.generation, options: "free-text", id: `lp-question-${i + 1}`, hint: NEEDS_YOU_AFTER_TEXT }) : open && it.residentAnswer ? choicesForm(it, `lp-question-${i + 1}`) : null;
    // Issue #1462: a To do is ticked, held and reported here, its home, as a job's is on its task (`todoWays`): its report reaches its
    // inbox and starts no run. Its form's address is this page's with the question named, so a row's Done… lands on it.
    const todo = isTodo(q) && it.todoOf ? todoWays(it.request, view, it.todoOf.words, { id: `lp-todo-${i + 1}`, address: (over) => tabHref("resident", name, { question: q.id, ...over }) }) : null;
    const ways = todo === null ? words : null;
    // On its own page its reference names it and leads nowhere: this is where it leads.
    const here = { ...onItsTask(it), refHref: null, title: todo !== null ? `${name} has something for you` : `${name} asks`, answerHref: null, ...(ways !== null || todo !== null ? { acts: null, after: null } : {}) };
    // Where a question stands on its forge is said where it is about something there; the automation itself is this page.
    const held = (it.checked ?? []).find(([what]) => what === "Held back")?.[1] ?? null;
    return needCalmHtml(here, { now: view.now, viewer: !operator, who: name, readers: allAnswerers(view), out: it.linkedRef ? null : html``, parts: todo !== null ? { todo } : ways === null ? {} : { ways }, under: held === null ? null : html`<p class="ny__s">Held back: ${held}.</p>`, id: /^[a-f0-9]{64}$/.test(q.id ?? "") ? `lp-q-${q.id.slice(0, 12)}` : null });
  });
  const heading = view.role === "viewer" ? `Waits for ${anyAnswerer(view)}` : "Needs you";
  if (drawn.length === 0) {
    // A question its page holds while the questions' read did not answer is not "nothing waits".
    if (r && s?.parkedUnreachable === true && localOf(view)?.entryPages?.questions === true) return cardHtml({ title: heading, body: say("Whether it asks you something is not known: the questions that wait could not be read. The next refresh tries again.", "attention") });
    return html``;
  }
  return html`<div class="nq nq--own"><p class="tln__h tone-parked">${heading}<b>${count(drawn.length)}</b></p>${drawn}</div>`;
}

/** Issue #1292: after who answered, where they confirmed it on the Assistant's card. */
export const RESIDENT_ANSWERED_THROUGH_CHAT = "on the Assistant's card";

/** An answer as words: the choice's label, approve, decline with its reason, or the text. */
function answerWords(q) {
  const a = q.answer;
  if (!a) return null;
  // Issue #1462: a To do's report, what came of it and what was sent back.
  // Issue #1745: which other way, and a site only as the one it may read now: this is an operator's.
  if (a.report && todoWay(a.report.outcome)) return `${todoSaidText(a.report.outcome, "it")}${a.report.hosts ? `, on ${a.report.hosts.join(", ")}` : ""}${a.text ? `: ${a.text}` : ""}`;
  // Issue #1653: the photo that went along opens from its own words.
  const photo = a.report?.photo ? html`, <a class="link" href="${photoHref(q, a.report.photo)}" target="_blank" rel="noopener">with a photo</a>` : null;
  if (a.report) return a.report.outcome === "done" ? html`reported done${a.report.reference ? `, ${a.report.reference}` : ""}${photo}${a.text ? `: ${a.text}` : ""}` : `reported that it cannot be done${a.text ? `: ${a.text}` : ""}`;
  if (typeof a.choice === "string" && a.choice !== "") return list(q.choices).find((c) => c.key === a.choice)?.label ?? a.choice;
  if (a.decision === "approve") return "approve";
  if (a.decision === "decline") return a.text ? `decline: ${a.text}` : "decline";
  return a.text ?? "";
}

/**
 * What was answered today (UTC), newest first, from its page's question records: what it asked (an operator's), what was
 * answered and by whom (an operator's; anyone else reads when), on the Assistant's card where it was confirmed there (issue
 * #1292), and whether its worker wrote it into its inbox yet. Null where none was; `count` asks for how many alone.
 */
export function residentAnswered(view, { count = false } = {}) {
  const questions = list(view.data?.residentLiving?.questions);
  // A page drawn with no clock (a width check's sweep, a test) has no today: nothing is "answered today" then.
  if (questions.length === 0 || !Number.isFinite(view.now)) return null;
  const day = new Date(view.now).toISOString().slice(0, 10);
  const name = view.query?.name;
  const at = (q) => (Number.isFinite(q.answer?.at) ? q.answer.at : Number.isFinite(q.answeredAt) ? q.answeredAt : null);
  const done = questions.filter((q) => ["answered", "claimed"].includes(q.state) && at(q) !== null && new Date(at(q)).toISOString().slice(0, 10) === day).sort((a, b) => at(b) - at(a));
  if (done.length === 0) return null;
  if (count) return done.length;
  const operator = operatorOf(view);
  const given = view.data?.residentLiving?.answeredThrough;
  const through = (q) => {
    const mine = given !== null && typeof given === "object" && Object.hasOwn(given, q.id ?? "") ? given[q.id] : null;
    return operator && q.answer && mine?.by === q.answer.by && Number.isSafeInteger(mine?.generation) && mine.generation === q.generation && typeof q.answer.decisionId === "string" && Array.isArray(mine.decisions) && mine.decisions.includes(q.answer.decisionId);
  };
  const rows = done.map((q) => {
    const title = operator && typeof q.question === "string" ? residentWordsOf(q.question).text : q.cueWords ?? "Its question";
    const verb = q.answer?.report ? "" : "answered: ";
    const who = operator && q.answer ? html`${verb}${answerWords(q)}, by ${q.answer.by ?? "a person"}${through(q) ? ` ${RESIDENT_ANSWERED_THROUGH_CHAT}` : ""} at ${clockHtml(at(q))}` : html`answered${q.photo === true ? ", with a photo," : ""} at ${clockHtml(at(q))}`;
    // It is in the inbox from the moment its worker wrote it there; what left its page is not in this list any more.
    const where = Number.isFinite(q.deliveredAt) ? html`in ${name}'s inbox since ${clockHtml(q.deliveredAt)}` : q.state === "claimed" ? `in ${name}'s inbox` : "its worker writes it to its inbox within a few seconds";
    // Issue #1872: and which tasks go on then, because they waited for it, as a task's own page says it.
    const waited = operator && q.answer?.report?.outcome === "done" ? waitedFor(view, q.item ?? null, q.request) : [];
    return [q.state === "claimed" ? "done" : "clock", title, html`${who} · ${where}${waited.length === 0 ? null : ` · ${waited.join(" and ")} waited for this`}`];
  });
  return html`${next(rows)}${note(`An answer starts no run and spends nothing; a stopped ${name} finds it at its next start.`)}`;
}

// ---- its page (#1164) ------------------------------------------------------------------------------------------------

/** A row's page state at the view's instant (`residentPageState`). */
const pageStateOf = (r, view) => residentPageState(r, { now: view.now });

/** A page's state in one sentence, beside its last good page where it shows one. */
export function pageStateWords(st, view, { questions = false, away = false } = {}) {
  const updated = typeof st.updatedAt === "string" ? html`written ${timeOf(st.updatedAt)}` : "its time not known";
  switch (st.state) {
    case "off": return html`Not switched on: its entry has no <span class="code">pages</span>. A person switches its page on, on Edit.`;
    case "none": return "Switched on, and no page yet: its worker reads page.json once a minute. Wait a minute, or read its log.";
    case "refused": return html`A newer page was refused (<span class="code">${st.refusal.reason}</span>${typeof st.refusal.at === "string" ? html` at ${clockOf(st.refusal.at)}` : null}). ${typeof st.updatedAt === "string" ? html`Shown: its last good page, ${updated}. What it writes must change.` : "It has no good page before it."}`;
    case "stale": return html`It runs, and wrote no page for ${ageText(view.now - Date.parse(st.readAt))}. Shown as of ${clockOf(st.readAt)}: read its log.`;
    case "stopped": return away ? html`Shown as last published, ${updated}.${questions ? " Its questions can still be answered." : ""}` : html`Shown as of the stop, ${updated}.${questions ? " Its questions can still be answered: an answer waits for it and is in its inbox when it starts." : ""}`;
    default: return "Not known: Valkey did not answer, so its page could not be read. The next refresh tries again.";
  }
}

/** An item (`<forge>:<owner>/<name>#<n>`) as its page draws it: linked to its forge only for a repository its entry reads. */
function itemHtml(item, view, linked) {
  const [, forge, target] = /^([a-z]+):(.*)$/.exec(item) ?? [];
  const href = linked === true && forge ? forgeLinkOf({ kind: forge, target }, view.data?.env ?? {}) : null;
  const shown = (target ?? item).replace(/^[^/#]+\/(?=[^/#]+[#!])/, "");
  return href ? ui.outLink({ href, label: shown }) : html`<span class="code">${shown}</span>`;
}

/** A table cell of its page, drawn by its kind: a number, its text, an item, a run, a time or a status. */
export function pageCell(c, view) {
  if (typeof c === "number") return { num: true, html: html`${String(c)}` };
  if (typeof c === "string") return c;
  if (c && typeof c.item === "string") return itemHtml(c.item, view, c.linked);
  if (c && typeof c.job === "string") return c.linked === true ? html`<a class="link code" href="${hrefOf("run", { id: c.job })}">${c.job}</a>` : html`<span class="code">${c.job}</span>`;
  if (c && typeof c.time === "string") return timeOf(c.time);
  if (c && typeof c.status === "string") return ui.badge(RESIDENT_PAGE_TONES.includes(c.status) ? (c.status === "ok" ? "ok" : c.status === "failed" ? "failed" : c.status === "attention" ? "attention" : "idle") : "idle", c.text ?? c.status);
  return "";
}

/** A block of its page as the console draws it, in its own order; never a question, which is Needs you's. */
function pageBlock(b, view) {
  if (b.type === "numbers") return html`<div class="wf-stats">${b.items.map((i) => html`<div class="${i.tone && i.tone !== "idle" && i.tone !== "ok" ? `wf-stat tone-${i.tone}` : "wf-stat"}"><span>${i.label}</span><b>${String(i.value)}</b></div>`)}</div>`;
  if (b.type === "table") return html`<h3 class="wf-h4">${b.title}</h3>${table(b.title, b.columns, b.rows.map((row) => row.map((c) => pageCell(c, view))))}`;
  if (b.type === "list") return html`<h3 class="wf-h4">${b.title}</h3><ul class="rs-list">${b.items.map((i) => html`<li>${i}</li>`)}</ul>`;
  if (b.type === "text") return say(html`${b.text.split("\n").map((line, i) => (i === 0 ? html`${line}` : html`<br>${line}`))}`);
  return null;
}

/** Its page's summary: the first sentence bold, as the card writes it, in the page's own tone. */
export function summaryHtml(summary, tone) {
  const cut = summary.search(/\.\s/);
  const lead = cut < 0 ? summary : summary.slice(0, cut + 1);
  const rest = cut < 0 ? "" : summary.slice(cut + 1);
  return say(html`<b>${lead}</b>${rest}`, tone === "ok" || tone === "attention" || tone === "failed" ? tone : null);
}

/** A page's summary and blocks for a project's own view of it (issue #1328), an operator's to read; `only` draws the blocks of one type. */
export const residentBlocksHtml = (page, view, { only = null } = {}) => html`${only === null && typeof page?.summary === "string" ? summaryHtml(page.summary, page.tone) : null}${list(page?.blocks).filter((b) => b.type !== "question" && (only === null || b.type === only)).map((b) => pageBlock(b, view))}`;

/** The characters that stand as one line of what is drawn short, and the most lines a text takes of it. */
const LINE_CHARS = 45;
const TEXT_LINES_MAX = 4;
const cellChars = (c) => (typeof c === "string" ? c.length : typeof c === "number" ? String(c).length : c?.text?.length ?? 12);
/** How many lines an entry of a block takes: two thirds for a number, and as many as its words or, under one another on a phone, its columns need. */
const LINES_OF = Object.freeze({
  numbers: () => 2 / 3,
  list: (item) => Math.ceil(item.length / LINE_CHARS),
  table: (row) => Math.max(Math.ceil(row.length / 2), Math.ceil(row.reduce((n, c) => n + cellChars(c), 0) / LINE_CHARS)),
});
const ENTRIES = Object.freeze({ numbers: "items", list: "items", table: "rows" });
/** `text` cut at a word where it is longer than `most`. */
const wordsCut = (text, most) => (text.length <= most ? text : `${text.slice(0, most).replace(/\s+\S*$/, "")} …`);
/**
 * The first `rows` lines of a page's blocks, for a page that shows more than it (issue #1720): `{ page, left }`, with `left` where something of it is not
 * there. What is left out is whole entries from the end, a title counts as a line, and the first entry of all always stands; a text, and a first line of a
 * list that is longer than there is room for, is cut at a word.
 */
export function residentFirstBlocks(page, { only = null, rows }) {
  const blocks = [];
  let free = rows, left = false, some = false;
  for (const b of list(page?.blocks).filter((x) => x.type !== "question" && (only === null || x.type === only))) {
    if (left || free < 0.5) { left = true; break; }
    if (b.type === "text") {
      const lines = b.text.split("\n"), fits = [];
      let room = Math.min(Math.max(1, Math.floor(free)), TEXT_LINES_MAX);
      for (const line of lines) {
        if (room <= 0) { left = true; break; }
        const own = wordsCut(line, room * LINE_CHARS), took = Math.max(1, Math.ceil(Math.min(line.length, room * LINE_CHARS) / LINE_CHARS));
        fits.push(own); room -= took; free -= took;
        if (own !== line) { left = true; break; }
      }
      blocks.push(left ? { ...b, text: fits.join("\n") } : b); some = true;
      continue;
    }
    const own = [], name = ENTRIES[b.type];
    if (b.type !== "numbers") free -= 1;
    for (const entry of b[name]) {
      const lines = LINES_OF[b.type](entry);
      if (lines > free + 0.01) {
        if (some) { left = true; break; }
        // The first entry is always there. One that stands whole leaves nothing out by itself: what comes after it decides that.
        const cut = b.type === "list" ? wordsCut(entry, Math.max(1, free) * LINE_CHARS) : entry;
        if (cut !== entry) { own.push(cut); left = some = true; break; }
      }
      own.push(entry); some = true; free -= lines;
    }
    if (own.length > 0 || !left) blocks.push({ ...b, [name]: own });
  }
  return { page: { ...page, blocks }, left };
}

/** The seven steps from the file to an answer and back, and the five rules that stay as they are (the card's fold). */
export const RESIDENT_PAGE_STEPS = Object.freeze([
  ["In its container", "writes page.json in /pages, whole each time. No port, no terminal"],
  ["Its worker, once a minute", "reads it, checks it, takes out its own keys' values, keeps the last good page beside a refusal"],
  ["Valkey", "holds the page, and a record for each question"],
  ["Every console", "draws the page here, and its questions on Home and Tasks"],
  ["A person", "answers. Free: nothing starts and nothing spends"],
  ["Its worker, within a few seconds", "writes the answer as one file into /inbox, which it reads and cannot write"],
  ["In its container", "acts on it and takes the question off its page"],
]);
export const RESIDENT_PAGE_RULES = Object.freeze([
  ["shield", "Only a person switches it on", "pages, and questions, in its entry"],
  ["comment", "An answer is the one way in", "to a question it asked itself, or a message where its entry takes them"],
  ["eye", "No script and no styling", "links only to an item it reads or a run that exists"],
  ["spend", "Free", "a page and an answer spend nothing and start no job"],
  ["attention", "It fails loudly", "a page that breaks the format is refused with its reason, never drawn in part"],
]);

/** What each refusal of a page means (`RESIDENT_PAGE_REFUSALS`), in the card's words; a test holds the two to each other. */
export const RESIDENT_PAGE_REFUSAL_WORDS = Object.freeze({
  "page-too-big": `past ${RESIDENT_PAGE_MAX_BYTES / 1024} KiB, and ${RESIDENT_PAGE_QUESTION_BYTES / 1024} KiB more for each question`,
  "page-invalid": "any other rule: a wrong field, a control character, a time that is not UTC",
  "page-question-unsupported": "a question, where its entry does not ask any",
  "page-questions-too-many": `more than ${RESIDENT_PAGE_QUESTIONS_MAX} questions on one page`,
});

/** What each of its blocks may hold, from the worker's own bounds (`RESIDENT_PAGE_CAPS`). */
function blockWords(type) {
  const C = RESIDENT_PAGE_CAPS;
  if (type === "numbers") return `1 to ${C.numbers}: a label of ${C.label} characters, a whole number and a tone`;
  if (type === "table") return `1 to ${C.columns} columns and ${C.rows} rows. A cell is text of ${C.cell}, a number, an item, a run, a time or a status`;
  if (type === "list") return `a title and ${C.list} items of ${C.text.toLocaleString("en-US")} characters`;
  if (type === "text") return `${C.text.toLocaleString("en-US")} characters, the one place a line may break`;
  return "a key, its words of 4,000 characters, and an answer in words, approve or decline, or 2 to 4 choices";
}

/** How its page works and what page.json may hold, in folds. */
export function pageHowFolds({ open = false } = {}) {
  const steps = html`<ol class="ins__s">${RESIDENT_PAGE_STEPS.map(([t, s], i) => html`<li><span class="wf-n">${String(i + 1)}</span><span class="ins__t"><b>${t}</b><small>${s}</small></span></li>`)}</ol>`;
  const rules = next(RESIDENT_PAGE_RULES);
  const file = html`${table("The file", ["Field", "What it holds"], [[html`<span class="code">version</span>`, `1 to ${RESIDENT_PAGE_VERSION}: 2 for a To do, 3 for a step with its command, 4 for a picture or a table with a question, 5 for a photo in a report`], [html`<span class="code">updatedAt</span>`, "a UTC time, to the second"], [html`<span class="code">tone</span>`, RESIDENT_PAGE_TONES.join(", ").replace(/, ([^,]*)$/, " or $1")], [html`<span class="code">summary</span>`, `one line of ${RESIDENT_PAGE_CAPS.summary} characters`], [html`<span class="code">blocks</span>`, `${RESIDENT_PAGE_CAPS.blocks}, and up to ${RESIDENT_PAGE_QUESTIONS_MAX} questions beside them`]])}${note(`At most ${RESIDENT_PAGE_MAX_BYTES / 1024} KiB, and ${RESIDENT_PAGE_QUESTION_BYTES / 1024} KiB more for each question.`)}`;
  const blocks = table("Its blocks", ["Block", "What it holds"], RESIDENT_PAGE_BLOCKS.map((b) => [html`<span class="code">${b}</span>`, blockWords(b)]));
  const fields = note("Optional, each: a priority, what it blocks, an effect for each choice, its recommendation with how sure, a summary, up to 6 details, up to 8 links. A link is https, shown with its host and never fetched. A detail is text or a table, with up to 2 pictures: files in /pages whose names begin with ask-.");
  const refused = table("Why a page is refused", ["Refused as", "When"], RESIDENT_PAGE_REFUSALS.map((x) => [html`<span class="code">${x}</span>`, RESIDENT_PAGE_REFUSAL_WORDS[x]]));
  return html`${fold("From the file to an answer, and back", `${RESIDENT_PAGE_STEPS.length} steps`, steps, { open })}${fold("What stays as it is", `${RESIDENT_PAGE_RULES.length} rules`, rules, { open })}${fold("The file", "one JSON object, 5 fields", file, { open })}${fold(`Its ${RESIDENT_PAGE_BLOCKS.length} blocks`, RESIDENT_PAGE_BLOCKS.join(", "), blocks, { open })}${fold("A question's own fields", "#1462", fields, { open })}${fold("Why a page is refused", `${RESIDENT_PAGE_REFUSALS.length} reasons`, refused, { open })}`;
}

/** What its page may hold (`p-wrsc-how`): how its page works and what page.json may hold, for whoever writes its program. */
export const residentPageHow = (view) => (view.role === "agent" ? html`` : cardHtml({ title: "What its page may hold", sub: "page.json", body: pageHowFolds() }));

/** A viewer's line where its page's words are an operator's. */
export const PAGE_WORDS_OPERATORS_TEXT = "Its words are operators' to read: you see its state, its time and its tone.";

/**
 * Its page (`p-wrsc-whole`, issue #1164): drawn from the file it writes, in every state (live, not switched on, none yet,
 * refused with its reason and the last good page, stale, stopped, not known), never blank: its summary with its tone, its
 * numbers, tables, lists and texts in its own order, each word escaped, an item linked only for a repository its entry reads
 * and a run only where it exists. Its questions are Needs you's.
 * A viewer reads its state, time and tone; an agent its counts.
 */
export function residentItsPage(view, { title = "Its page" } = {}) {
  const r = residentOf(view);
  const help = tip("Its page", "Data it writes to page.json; its worker reads it once a minute and checks it, and the console draws it, with no script or styling of its own. Its questions stand under Needs you. Its words are operators' to read.", "docs/residents.md#its-living-page");
  if (!r) return cardHtml({ title, help, body: missing(view) });
  const living = view.data?.residentLiving ?? null;
  const st = pageStateOf(r, view);
  const [tone, glyph, word] = PAGE_STATE_WORDS[st.state];
  const end = html`${ui.badge(tone === "idle" ? "idle" : tone, word, { icon: glyph })}${typeof st.updatedAt === "string" ? html`<span class="muted">written ${timeOf(st.updatedAt)}</span>` : null}`;
  const stateLine = st.state === "live" ? null : say(pageStateWords(st, view, { questions: localOf(view)?.entryPages?.questions === true, away: r.state === "elsewhere" || r.state === "unknown" }), st.state === "refused" ? "failed" : st.state === "stale" || st.state === "stopped" ? "attention" : null);
  if (["off", "none", "unknown"].includes(st.state)) return cardHtml({ title, help, end, body: html`${stateLine}` });
  if (view.role === "agent") {
    const c = st.counts ?? r.page?.counts ?? null;
    const parts = c ? [plural(c.numbers ?? 0, "numbers block"), plural(c.tables ?? 0, "table"), plural(c.lists ?? 0, "list"), plural(c.texts ?? 0, "text"), plural(c.questions ?? 0, "question")] : [];
    return cardHtml({ title, end, body: html`${stateLine}${say(parts.length ? `It holds ${parts.join(", ")}.` : "Its counts are not known.")}` });
  }
  if (!operatorOf(view)) return cardHtml({ title, help, end, body: html`${stateLine}${st.tone ? say(PAGE_TONE_VIEWER[st.tone], st.tone === "idle" ? null : st.tone) : null}${note(PAGE_WORDS_OPERATORS_TEXT)}` });
  const page = living?.view ?? null;
  if (page === null) return cardHtml({ title, help, end, body: html`${stateLine}${say(living?.unreadable ? "Its blocks could not be read from Valkey: the next refresh tries again." : "Its blocks are not read on this load.", "attention")}` });
  const blocks = list(page.blocks).filter((b) => b.type !== "question").map((b) => pageBlock(b, view));
  const unjudged = living?.unknown ? say("Its stored page is one this release cannot read: its blocks are left out.", "attention") : null;
  return cardHtml({ title, help, end, body: html`${stateLine}${unjudged}${typeof page.summary === "string" ? summaryHtml(page.summary, page.tone) : null}${blocks}` });
}

// ---- what it did, its spend, the pages it keeps ---------------------------------------------------------------------

/** Why another machine's pages were not read here, in words. */
const PAGES_ELSEWHERE = Object.freeze({
  "not-running": (host) => `${host}'s worker is not running, so its pages could not be asked for.`,
  "no-answer": (host) => `${host} did not answer in time. Reload to ask again.`,
  busy: (host) => `${host} was busy sending other files. Reload to ask again.`,
  earlier: (host) => `${host} runs an earlier release, which keeps no automation's pages a console can ask for.`,
});

/** With `PI_ARTIFACTS_MAX_FILES=0` on the machine that keeps them: no file is kept, and its page still works. */
export const PAGES_NONE_KEPT_TEXT = "None kept: the machine that keeps them keeps no file (its kept files per run is 0, on Settings). Its page and its questions still work.";

/** The pages it keeps as this page may draw them (`residentPagesView`). */
export function residentPagesOf(view, r) {
  const local = localOf(view);
  const pagesOn = local?.block === "read" && local.known ? local.entryPages !== null : r.pagesOn === true;
  return residentPagesView(view.data?.residentPages ?? null, { role: view.role, name: r.name, pagesOn, selfHost: local?.selfHost ?? null });
}

/**
 * Pages it keeps (`p-wrsc-kept`, issue #1162): the files it keeps in `/pages`, page.json aside, each with when it was written,
 * its size, Pin (issue #1192) and Open inside the console in a sealed frame; those that left with when they go. A viewer sees
 * them as a run's artifacts; an agent's page reads none.
 */
export function residentKeptPages(view) {
  const title = "Pages it keeps";
  if (view.role === "agent") return cardHtml({ title, body: say("An agent's page reads no file an automation kept.") });
  const r = residentOf(view);
  const help = tip(title, `Files it writes to /pages${r?.host ? `, on ${r.host}` : ""}. Each opens in a sealed frame, never with your session.`, "docs/residents.md#its-pages");
  if (!r) return cardHtml({ title, help, body: missing(view) });
  const v = residentPagesOf(view, r);
  const body = (words) => cardHtml({ title, help, body: say(words) });
  if (v.state === "off") return body("Not switched on: its entry has no pages. A person switches them on, on Edit.");
  if (v.state === "files-off") return body(PAGES_NONE_KEPT_TEXT);
  if (v.state === "none") return body("None yet: its worker reads /pages each minute and at each segment end.");
  if (v.state === "unreadable") return body("Its pages' list could not be read.");
  if (v.state === "unknown") return body("Not known: its pages were not read on this load.");
  if (v.state === "elsewhere") return cardHtml({ title, help, body: say(html`${(PAGES_ELSEWHERE[v.why] ?? PAGES_ELSEWHERE["no-answer"])(v.host ?? "its machine")}${v.host ? html` <a class="link" href="${hostHref(v.host)}">${v.host}</a>` : null}`) });
  if (v.rows.length === 0) return body("It keeps no page now; page.json is drawn as Its page.");
  const rows = v.rows.map((f) => [f.name, f.left ? html`left ${timeOf(f.leftAt)}, kept until ${exactOf(f.keepUntil)}` : html`${timeOf(f.changedAt)}, ${f.sizeText}`, html`${f.left || v.host === null ? null : pinControl(view, { kind: "resident", host: v.host, subject: r.name, name: f.name })}${ui.btn({ href: f.href, label: "Open", kind: ["sm", "ghost"], icon: "eye" })}`]);
  return cardHtml({ title, help, body: table("The pages it keeps", ["File", "Written", ""], rows) });
}

// ---- what it gets -----------------------------------------------------------------------------------------------------

/** A model's input rate in the card's words, or that the catalog does not price it. */
function rateWords(m) {
  const rate = residentModelRate(m.ref, m.decision === true);
  return rate === null ? "its rate not in the catalog" : `$${Number(rate.toFixed(4))} a million input tokens`;
}
const providerOf = (ref) => (typeof ref === "string" && ref.includes("/") ? ref.slice(0, ref.indexOf("/")) : "its provider");

/** Its models per provider in one line, "3 decision models and 1 chat model on openrouter", for more than two. */
export function modelsLine(models) {
  const listed = list(models).filter((m) => typeof m?.ref === "string");
  return [...new Set(listed.map((m) => providerOf(m.ref)))].map((p) => {
    const of = listed.filter((m) => providerOf(m.ref) === p);
    const d = of.filter((m) => m.decision === true).length;
    return `${[d > 0 ? plural(d, "decision model") : null, of.length - d > 0 ? plural(of.length - d, "chat model") : null].filter(Boolean).join(" and ")} on ${p}`;
  }).join("; ");
}

/** What its day has cost so far, of what it may, and what its running start still holds: a ledger nobody could read is not known, never $0.00. */
function dayWords(r) {
  const s = r.spend;
  const of = Number.isSafeInteger(s?.holdMicros) ? `of its ${usd(s.holdMicros)} day` : null;
  if (!s || s.unknown || !Number.isSafeInteger(s.settledMicros)) return `not known${of === null ? "" : `, ${of}`}`;
  const held = Number.isSafeInteger(s.heldMicros) && s.heldMicros > 0 ? `; ${r.segment && RESIDENT_KEEPING_STATES.includes(r.state) ? "its running start" : "a start not settled yet"} holds ${usd(s.heldMicros)} until it ends` : "";
  return `${usd(s.settledMicros)}${of === null ? "" : ` ${of}`}${held}`;
}

/**
 * What it gets (`p-wrsc-getsall`), four folds: where it runs (its image and command, an operator's; its machine, size and lease),
 * its models with their input rates, its Model login and its keys by name (an operator's), more than two folded under one line,
 * what it reaches (an operator's hosts; a grant that does not hold, every role's), and what it reads (its feed, its forge read
 * and the hour's count, its messages, its exchange, its forge write). Change leads to Edit.
 */
export function residentGetsCard(view) {
  const r = residentOf(view);
  const end = changesOffered(view) ? html`<a class="link" href="${tabHref("resident-edit", view.query?.name)}">Change</a>` : null;
  if (!r) return cardHtml({ title: "What it gets", end, body: missing(view) });
  const operator = operatorOf(view);
  const local = localOf(view);
  const unsure = unsureOf(view, r);
  const host = r.elsewhere?.host ?? r.host ?? "a machine not known";
  const size = `${Number.isSafeInteger(r.memMiB) ? gib(r.memMiB) : "memory not known"} and ${Number.isSafeInteger(r.cpuCenti) ? cores(r.cpuCenti) : "CPU not known"}, no job slot`;
  const lease = r.lease ? `held by ${r.lease.host}, generation ${r.lease.generation}` : unsure ? "not known" : "not held";
  const beating = Number.isSafeInteger(r.heartbeatAgeMs) && RESIDENT_KEEPING_STATES.includes(r.state) && !residentLastSaid(r, { now: view.now, unknown: unsure });
  const where = fold("Where it runs", `${host}${Number.isSafeInteger(r.memMiB) ? `, ${gib(r.memMiB)}` : ""}`, props([
    operator && local?.image ? ["Image", html`<span class="code">${local.image.replace(/@sha256:([0-9a-f]{12})[0-9a-f]+$/, "@sha256:$1")}</span>`] : null,
    ["Runs", html`${operator && local?.command ? html`<span class="code">${local.command}</span> ` : null}on ${host}${r.venue ? `, ${r.venue}` : ""}`],
    ["Size", size],
    ["Its lease", html`${lease}${r.elsewhere ? html`. ${r.elsewhere.why === "twin" ? `Two workers carry the name ${r.elsewhere.host}: worker names must be unique` : `Its entry names ${r.host}: worker names must be unique`}.` : null}`],
    ["Its beat", Number.isSafeInteger(r.heartbeatS) ? `${beating ? `${ageText(r.heartbeatAgeMs)} ago, ` : ""}missed after ${ageText(r.heartbeatS * 1000)}` : r.heartbeatS === null ? "none declared: only its container's exit is watched" : "not known"],
    ["Restarts", restartsWords(r, view, unsure)],
  ]));
  const parts = [where];
  if (r.side === "model") {
    const models = list(r.models).filter((m) => typeof m?.ref === "string");
    const keys = list(r.credentials);
    const each = html`${models.map((m) => html`<p><span class="code">${m.ref}</span> ${m.decision === true ? "decisions" : "chat"} <span class="muted">${rateWords(m)}</span></p>`)}`;
    const login = r.segment ? (r.login ? html`${r.login.providers.join(", ")} subscription: ${r.login.notional ? residentNotionalWords(r.login.providers) : RESIDENT_LOGIN_WORDS.paid}` : `API keys: ${RESIDENT_LOGIN_WORDS.none}`) : null;
    const keyRow = operator ? ["Keys, by name", keys.length ? html`${keys.map((c, i) => html`${i ? " " : null}<span class="code">${c}</span>`)}` : "none in its entry: a local model, or a key its worker holds for itself"] : null;
    const sub = `${models.length}${operator ? `, ${plural(keys.length, "key")}` : ""}`;
    const body = html`${models.length > 2 ? fold(modelsLine(models), String(models.length), each, { open: true }) : each}${props([["Its day", dayWords(r)], login === null ? null : ["Model login", login], keyRow])}`;
    parts.push(fold("Its models", sub, models.length ? body : say("None listed.")));
  } else if (r.side === "writer") {
    parts.push(fold("Its forge credential", r.forge?.host ?? "its forge", props([["Forge", operator && r.forge?.profile ? html`<span class="code">${r.forge.profile}</span> on ${r.forge.host}, a renewable operator profile, by name` : `a write token on ${r.forge?.host ?? "its forge"}`], ["Model keys", "none"]])));
  }
  const hosts = list(r.egress);
  const reach = operator ? html`${hosts.length ? html`${hosts.map((h, i) => html`${i ? " " : null}<span class="code">${h}</span>`)} on port 443, through ${host}'s proxy.` : "No outside host: it reaches nothing past its machine."}` : "Its entry's hosts are an operator's to read: port 443 only, through its machine's proxy.";
  const lost = r.egressLost && !residentLastSaid(r, { now: view.now, unknown: unsure }) ? tile("fix", "It reaches no host", html`${host}'s proxy is off its network since ${clockOf(r.egressLost.at)}. It keeps running, and reaches nothing until a check writes its grant again. The top of its page says so too.`) : null;
  parts.push(fold("What it reaches", operator ? plural(hosts.length, "host") : "its entry's", html`${say(reach)}${lost}`, { open: lost !== null }));
  const reads = readsRows(r, view, local);
  if (reads !== null) parts.push(fold("What it reads", reads.sub, props(reads.rows)));
  return cardHtml({ title: "What it gets", end, body: html`${parts}` });
}

/**
 * Its restarts in words: how many in its window and where it stops, while it runs; how many its entry allows, while a pause or a
 * crash loop holds it; not known where its worker's word is only what it last said, or not read.
 */
function restartsWords(r, view, unsure) {
  const window = Number.isSafeInteger(r.restartsWithinMinutes) ? ` in ${r.restartsWithinMinutes} minutes` : "";
  const stops = Number.isSafeInteger(r.restartsMax) ? `, stops past ${r.restartsMax}` : "";
  if (r.state === "paused" || r.state === "crash-loop") return `${Number.isSafeInteger(r.restartsMax) ? r.restartsMax : "how many not known"} allowed${window}`;
  if (r.state === "unknown" || residentLastSaid(r, { now: view.now, unknown: unsure }) || !Number.isSafeInteger(r.restarts)) return `not known${window}${stops}`;
  return `${r.restarts}${window}${stops}`;
}

/** What it reads, as What it gets' last fold: its feed, its forge read, its messages, its exchange and its forge write. */
function readsRows(r, view, local) {
  const operator = operatorOf(view);
  const rows = [];
  const subs = [];
  if (operator && local?.reads) {
    const repos = list(local.reads.repos).map((x) => x.replace(/^[a-z]+:/, ""));
    const triggers = list(local.reads.triggers);
    const folders = list(local.reads.folders);
    const feed = [repos.length ? `the jobs on ${repos.join(", ")}` : null, triggers.length ? `${triggers.length === 1 ? "trigger" : "triggers"} ${triggers.join(", ")}` : null, folders.length ? plural(folders.length, "folder") : null].filter(Boolean);
    rows.push(["Feed", feed.length ? feed.join("; ") : "nothing: its feed copy holds no line"]);
    subs.push("feed");
  } else if (!operator) {
    rows.push(["Feed", "the job lines its feed copy holds, ids and closed codes"]);
    subs.push("feed");
  }
  if (local?.forgeRead === true) {
    const said = view.data?.residentForgeReads;
    rows.push(["Forge read", `their issues, through its worker: ${Number.isSafeInteger(said?.count) ? `${said.count} of ${RESIDENT_READS_HOUR_MAX}` : "how many not known"} this hour`]);
    subs.push("issues");
  }
  if (local?.proposeNotes === true) rows.push(["Notes", "it may propose notes about its project, at most 3 a day, for a person to adopt"]);
  const m = local?.block === "read" && local.known ? local.entryMessages : null;
  if (m) {
    const both = list(m.to).filter((x) => list(m.from).includes(x));
    const to = list(m.to).filter((x) => !both.includes(x));
    const from = list(m.from).filter((x) => !both.includes(x));
    rows.push(["Messages", [m.people ? "from people" : null, ...both.map((x) => `with ${x}, both ways`), ...to.map((x) => `to ${x}`), ...from.map((x) => `from ${x}`)].filter(Boolean).join("; ") || "none"]);
    subs.push("messages");
  }
  if (r.exchange) {
    rows.push(["Exchange", html`with <a class="link" href="${residentHref(r.exchange.with)}">${r.exchange.with}</a>: a folder each way, its own to write, its partner's to read`]);
    subs.push("exchange");
  }
  if (r.side === "model") rows.push(["Forge write", "none: it holds no forge token"]);
  return rows.length === 0 ? null : { rows, sub: subs.join(", ") || "its feed" };
}

// ---- Messages (#1266) ------------------------------------------------------------------------------------------------

export const MESSAGES_PAYS_NONE_TEXT = "It calls no model, so its answer spends nothing.";
/** A viewer reads states and times (the card's "Messages, as another role reads it"). */
export const MESSAGES_VIEWER_TEXT = "You see each message's state and time. Their words, who sent them, the box and Withdraw are operators'.";
export const MESSAGES_UNKNOWN_TEXT = "Not known: Valkey did not answer the read of its messages. The next refresh tries again.";
export const MESSAGES_NONE_TEXT = "No message yet.";
export const messagesNoPeopleText = (name) => `Takes none from people: its entry's messages do not say people, so there is no box and no person can message ${name}. A person changes that on Edit.`;
export const messagesOlderWorkerText = (host) => `${host ?? "Its worker"} runs a worker of an earlier release that delivers no messages. The box waits for the upgrade.`;
export const MESSAGE_WAIT_WORDS = Object.freeze({ paused: "paused", "crash-loop": "stopped in a crash loop", stopped: "stopped", refused: "refused at its start", "not-started": "not started yet", "no-word": "not heard from in a day" });
export const messagesWaitText = (name, state) => `${name} is ${MESSAGE_WAIT_WORDS[state] ?? "not running"}: a message waits for its next start, and Withdraw takes it back. Once delivered, Withdraw removes its file, which it may have read.`;
export const messagesFileUnreadText = (name, unread) => `Not known: the triggers file ${unread?.why === "invalid" ? `does not load here${unread.newer ? " (a newer pi-dispatch wrote it)" : ""}` : "could not be read"}, so who may message ${name} is not known. Nothing is sent or withdrawn here until it ${unread?.why === "invalid" ? "loads" : "is read"}.`;

/** Why a refused message was refused, by its record's word (`RESIDENT_MESSAGE_RECORD_REASONS`, held both ways by a test). */
export const MESSAGE_REFUSED_WORDS = Object.freeze({
  "not-declared": (r) => (r.from?.kind === "person" ? "its entry took no messages from people when its worker came to deliver it" : "both entries must name the pair, and they do not"),
  rate: () => "past the hour's sends: 30 a resident, 10 to one partner",
  "text-empty": () => "its text was empty",
  "text-too-long": () => "its text was over 8 KiB",
  "text-invalid": () => "its text was not valid text",
  "outbox-invalid": () => "its outbox entry was not one its worker reads",
  unknown: () => "the message it answers is no longer kept",
  "not-addressed": () => "the message it answers was not to it",
  "not-open": () => "the message it answers was no longer open",
  expired: () => "the message it answers had expired",
  "already-answered": () => "the message it answers already had its one answer",
});

/** The mark each state is drawn with (the card's): answered ready, refused a fix, the rest none, each said in words. */
const MESSAGE_MARK = Object.freeze({ answered: "ready", refused: "fix" });

/**
 * What the Messages panel may draw (issue #1266): `null` where it is not drawn (an entry that declares no `messages`), else
 * `{ r, entry, unread, delivers, people, act, box }`. An agent's page draws it too, with counts (issue #1359).
 */
export function residentMessagesState(view) {
  const r = residentOf(view);
  const local = localOf(view);
  // Issue #1359 (N7): an agent's row says whether its entry declares messages (`agentResidents`' `messages`, there only when
  // it does), since its load reads no file: one that declares none is said so, never "0 messages" of a thread it cannot have.
  if (view.role === "agent" && r && r.state !== "unknown" && r.messages !== true) return null;
  if (view.role === "agent") return r?.messages || view.data?.residentThread?.state === "read" ? { r, entry: null, unread: null, delivers: Boolean(r?.messages), people: false, act: false, box: false } : null;
  const entry = local?.block === "read" && local.known ? local.entryMessages ?? null : undefined;
  if (entry === null || (entry === undefined && !r?.messages)) return null;
  const unread = entry === undefined ? (local?.block === "invalid" ? { why: "invalid", newer: local.newer === true } : { why: "unreadable" }) : null;
  const delivers = Boolean(r?.messages);
  const people = entry === undefined ? r?.messages?.people === true : entry.people === true;
  const act = canAct(view) && unread === null;
  return { r, entry: entry ?? null, unread, delivers, people, act, box: act && r !== null && r.state !== "unknown" && people && delivers };
}

/** A person as a row says them: their session name where the panel draws the words, "A person" anywhere else. */
const personName = (p, ctx) => (ctx.words && typeof p?.by === "string" && p.by !== "" ? p.by : "A person");
/** Where a message's words are read whole: its Messages tab, with that message drawn in full. */
export const residentMessageHref = (name, id) => `${hrefOf("resident-messages", { name, message: id })}#lp-m-${id}`;

/** A message's state in words, at the page's clock. */
function messageStateText(m, ctx) {
  const to = typeof m.to === "string" ? m.to : null;
  if (m.state === "queued") {
    const row = to === null ? null : to === ctx.name ? ctx.r : ctx.residents.find((x) => x.name === to) ?? null;
    if (row && RESIDENT_KEEPING_STATES.includes(row.state) && !residentLastSaid(row, { now: ctx.now })) return `Queued: ${to === ctx.name ? "its" : `${to}'s`} worker delivers it within seconds.`;
    if (row && Object.hasOwn(MESSAGE_WAIT_WORDS, row.state)) return `Queued: ${row.name} is ${MESSAGE_WAIT_WORDS[row.state]}. It waits for its next start.`;
    return `Queued: ${to ?? "its recipient"}'s worker delivers it while ${to ?? "it"} runs.`;
  }
  if (m.state === "delivered") {
    const at = Number.isSafeInteger(m.deliveredAt) ? html` ${clockHtml(m.deliveredAt)}` : null;
    if (m.from.kind === "person") return html`Delivered${at} · not answered yet.${ctx.act ? " Withdraw takes its file back; it may have read it." : null}`;
    if (to === null) return "Its answer, shown here.";
    return html`Delivered${at} to ${to === ctx.name ? "its" : `${to}'s`} read-only inbox, as data`;
  }
  if (m.state === "answered") {
    const at = Number.isSafeInteger(m.answeredAt) ? html` ${clockHtml(m.answeredAt)}` : null;
    const a = ctx.words ? null : ctx.answerOf(m);
    return a === null ? html`Answered${at}` : html`Answered${at} by ${answerWho(a, ctx)}. ${ctx.operator ? "Its words are not in this read." : "Its words are operators'."}`;
  }
  if (m.state === "withdrawn") return Number.isSafeInteger(m.deliveredAt) ? html`Withdrawn after it was delivered at ${clockHtml(m.deliveredAt)}: it may have read it.` : "Withdrawn before it was delivered";
  if (m.state === "refused") {
    if (!ctx.words || typeof m.reason !== "string") return "Refused: nothing was delivered.";
    const why = Object.hasOwn(MESSAGE_REFUSED_WORDS, m.reason) ? MESSAGE_REFUSED_WORDS[m.reason](m) : `${m.reason}, no explanation yet`;
    return html`Refused: ${why}. Nothing was delivered (<span class="code">${m.reason}</span>).`;
  }
  if (m.state === "expired") return "Expired: 7 days went by with no answer";
  return `${m.state}, no explanation yet`;
}

export function messageWho(m, ctx) {
  if (m.from.kind === "person") return personName(m.from, ctx);
  if (m.from.name !== ctx.name) return `From ${m.from.name}`;
  return typeof m.to === "string" ? `To ${m.to}` : `Answer to ${personName(m.to, ctx).replace(/^A person$/, "a person")}`;
}
const answerWho = (a, ctx) => (a.from.kind === "person" ? personName(a.from, ctx) : a.from.name);

function messageWords(m, ctx, cls = "rs-t") {
  if (!ctx.words || typeof m.text !== "string") return null;
  const shown = residentWordsOf(m.text, { whole: ctx.whole.has(m.id) || m.id === ctx.query });
  const link = shown.cut ? html` <a class="link" href="${residentMessageHref(ctx.name, m.id)}">${RESIDENT_WORDS_WHOLE}</a>` : null;
  return html`<p class="${cls}">${shown.text}${link}</p>`;
}

/** Withdraw, on a message of a person that is still open; null where there is none to take back. */
export const messageWithdraw = (m, ctx) => (ctx.act && m.from.kind === "person" && m.to === ctx.name && (m.state === "queued" || m.state === "delivered") ? html`<div class="tk__acts">${ui.actForm({ action: "resident-message-withdraw", hidden: [["name", ctx.name], ["id", m.id]], label: "Withdraw", kind: ["sm", "ghost"] })}</div>` : null);

/** How a message stands, as the one line under it in a talk: the whole sentence is in the thread. */
export function messageLineState(m, ctx) {
  const to = typeof m.to === "string" ? m.to : null;
  if (m.state === "delivered") return m.from.kind === "person" ? "delivered, not answered yet" : Number.isSafeInteger(m.deliveredAt) ? html`delivered at ${clockHtml(m.deliveredAt)}` : "delivered";
  if (m.state === "answered") return "answered";
  if (m.state === "queued") {
    const row = to === null ? null : ctx.residents.find((x) => x.name === to) ?? null;
    return row && Object.hasOwn(MESSAGE_WAIT_WORDS, row.state) ? `${row.name} is ${MESSAGE_WAIT_WORDS[row.state]}, so it waits.` : `waits for ${to === ctx.name || to === null ? "its" : `${to}'s`} worker`;
  }
  if (m.state === "withdrawn") return Number.isSafeInteger(m.deliveredAt) ? "withdrawn after it was delivered: it may have read it" : "withdrawn before it was delivered";
  if (m.state === "refused") return ctx.words && typeof m.reason === "string" ? `refused: ${Object.hasOwn(MESSAGE_REFUSED_WORDS, m.reason) ? MESSAGE_REFUSED_WORDS[m.reason](m) : m.reason}` : "refused";
  if (m.state === "expired") return "no answer in 7 days, so it ended";
  return m.state;
}

/** One row of the thread: its mark, who and when, its words (an operator's), its answer under it, its state, and Withdraw. */
function messageRow(m, ctx) {
  const answers = [];
  for (let a = ctx.answerOf(m); a !== null && !answers.includes(a); a = ctx.answerOf(a)) answers.push(a);
  const withdraw = messageWithdraw(m, ctx);
  const under = ctx.words ? answers.map((a) => (a.state === "delivered" && a.from.kind === "resident" && typeof a.to !== "string" || a.state === "answered" || a.state === "delivered" ? html`<p class="rs-re"><b>${answerWho(a, ctx)}</b> · ${clockHtml(a.at)}${typeof a.text === "string" ? html`<br>${residentWordsOf(a.text, { whole: ctx.whole.has(a.id) || a.id === ctx.query }).text}` : null}</p>` : html`<small>${messageStateText(a, ctx)}</small>`)) : null;
  const anchor = ctx.words ? html` id="lp-m-${m.id}"` : null;
  return html`<li class="rs-q"${anchor}>${ui.mark(MESSAGE_MARK[m.state] ?? null, { word: m.state === "answered" ? "Answered" : null })}<div><b>${messageWho(m, ctx)}</b> <span class="muted">· ${timeHtml(m.at)}</span>${messageWords(m, ctx)}${under}<small>${messageStateText(m, ctx)}</small>${withdraw}</div></li>`;
}

/** An agent's thread in counts and states: from the counts its load kept, or a live tick's records counted here. */
export function threadCounts(thread) {
  if (thread?.state !== "read") return null;
  if (thread.counts) return thread;
  const records = list(thread.records);
  const counts = Object.fromEntries(RESIDENT_MESSAGE_COUNTED_STATES.map((s) => [s, records.filter((m) => m.state === s).length]));
  return { state: "read", total: records.length, waits: records.filter((m) => m.from?.kind === "person" && (m.state === "queued" || m.state === "delivered")).length, counts };
}

/**
 * Its messages as a page draws them: `{ read, records, rows, words, act, answerOf, ... }`, `rows` newest first with each answer under its
 * message (`answerOf`) and out of the list. `words` is an operator's own load; `read` false is a read that did not answer.
 */
export function threadOf(view, st) {
  const name = st?.r?.name ?? view.query?.name ?? "";
  const thread = view.data?.residentThread ?? null;
  const operator = operatorOf(view);
  const read = thread?.state === "read";
  const records = read ? list(thread.records) : [];
  const words = operator && read && thread.words === true;
  const byId = new Map(records.map((m) => [m.id, m]));
  const answerOf = (m) => (typeof m.answerId === "string" ? byId.get(m.answerId) ?? null : records.find((x) => x.replyTo === m.id) ?? null);
  const under = new Set(records.filter((m) => m.replyTo !== null && byId.has(m.replyTo) && answerOf(byId.get(m.replyTo)) === m).map((m) => m.id));
  const rows = records.filter((m) => !under.has(m.id));
  const texts = [];
  for (const m of rows) {
    texts.push([m.id, m.text]);
    for (let a = answerOf(m), seen = 0; a !== null && seen < records.length; a = answerOf(a), seen++) texts.push([a.id, a.text]);
  }
  const wholeAt = words ? residentWordsWhole(texts.map(([, x]) => (typeof x === "string" ? x : null))) : new Set();
  const whole = new Set(texts.filter((_, i) => wholeAt.has(i)).map(([id]) => id));
  return { name, r: st?.r ?? null, residents: residentsOf(view)?.rows ?? [], now: view.now, act: st?.act === true, read, records, rows, words, operator, whole, answerOf, unreadable: read ? thread.unreadable ?? 0 : 0, query: view.query?.message ?? null };
}

/** How many characters of a message a talk draws: the rest of it is in the thread, whole. */
const TALK_CHARS = 280;
/** A message's words for a talk: the whole of a short one, a longer one's start with the way to its rest. */
export function messageShort(m, ctx, { max = TALK_CHARS } = {}) {
  const text = String(m.text ?? "").replace(/\s+/g, " ").trim();
  return [...text].length <= max ? text : html`${`${[...text].slice(0, max).join("").trimEnd()}\u2026`} <a class="link" href="${residentMessageHref(ctx.name, m.id)}">${RESIDENT_WORDS_WHOLE}</a>`;
}

/** Why there is no box, or why a message waits, in one sentence; null where the box is there and its worker takes it at once. */
export function messagesNote(view, st) {
  const { r } = st;
  const name = r?.name ?? view.query?.name ?? "";
  if (st.unread) return messagesFileUnreadText(name, st.unread);
  if (!st.delivers && r !== null && r.state !== "unknown") return r.at === null ? `${r.host ?? "Its worker"} has said nothing of ${name} in the last day, so whether it delivers messages is not known. The box waits for its worker.` : messagesOlderWorkerText(r.host);
  if (!st.people) return messagesNoPeopleText(name);
  return st.delivers && r !== null && Object.hasOwn(MESSAGE_WAIT_WORDS, r.state) ? messagesWaitText(name, r.state) : null;
}

/** The box a person writes to it in, with its own preview; null for whoever may not send one. */
export function messageBox(view, st, { rows = 2, id = "lp-message-text" } = {}) {
  if (!st.box) return null;
  const name = st.r?.name ?? view.query?.name ?? "";
  return html`<div class="mg-b">${ui.actForm({ action: "resident-message", hidden: [["name", name]], fields: html`<label class="sr" for="${id}">Message ${name}</label><textarea id="${id}" class="textarea" name="text" rows="${String(rows)}" maxlength="${String(RESIDENT_MESSAGE_TEXT_MAX_BYTES)}" placeholder="${`Message ${name}`}" required></textarea>`, label: "Preview", kind: ["sm", "primary"] })}</div>`;
}

/**
 * Every message (`p-wrmc-all`, issue #1266): the thread newest first (who, when, an operator's words, each answer under its message, the
 * state in words, Withdraw). A viewer reads states and times. An agent token reads no thread: its page counts them (the owner's decision
 * of 15 Dec).
 */
export function residentThread(view) {
  const st = residentMessagesState(view);
  if (st === null || view.role === "agent") return html``;
  const ctx = threadOf(view, st);
  const help = tip("Messages", `Each goes to its read-only inbox through its worker, as data, and gets one answer. One still open after 7 days expires.${pairText(st.entry, ctx.name)}`, "docs/residents.md#its-messages");
  if (!ctx.read) return cardHtml({ title: "All messages", help, body: say(MESSAGES_UNKNOWN_TEXT, "attention") });
  const waiting = ctx.records.filter((m) => m.from.kind === "person" && m.to === ctx.name && (m.state === "queued" || m.state === "delivered")).length;
  const sub = waiting === 0 ? "none waits for an answer" : `${waiting} ${waiting === 1 ? "waits" : "wait"} for an answer`;
  const unreadable = ctx.unreadable > 0 ? say(`${plural(ctx.unreadable, "message")} on its thread ${ctx.unreadable === 1 ? "is" : "are"} one this release cannot read: left out.`, "attention") : null;
  const body = ctx.rows.length === 0 ? say(MESSAGES_NONE_TEXT) : html`<ol class="wf-rows rs-thread">${ctx.rows.map((m) => messageRow(m, ctx))}</ol>`;
  return cardHtml({ title: ctx.records.length === 0 ? "All messages" : `All ${plural(ctx.records.length, "message")}`, help, sub, body: html`${operatorOf(view) ? null : note(MESSAGES_VIEWER_TEXT)}${unreadable}${body}` });
}

/** The pair its entry declares, said in Messages' `?`. */
function pairText(entry, name) {
  const both = list(entry?.to).filter((x) => list(entry?.from).includes(x));
  const to = list(entry?.to).filter((x) => !both.includes(x));
  return `${both.length ? ` ${name} and ${both.join(", ")} may message each other, since both entries name the other.` : ""}${to.length ? ` ${name} may message ${to.join(", ")}.` : ""}`;
}

/**
 * What its worker read for it (`p-wrmc-texts`, issue #1263): this hour's count against its bound and that it holds no forge
 * token, then (an operator's, from its machine's audit) each item read or refused, when, and how. The text it got is in its
 * inbox on its machine, never drawn here.
 */
export function residentReads(view) {
  const r = residentOf(view);
  const local = localOf(view);
  const help = tip("Forge read", "An issue or pull request its feed names: title, body and comments. Its worker fetches them, takes secrets out, marks the text as from outside and writes it into its inbox.", "docs/residents.md#an-items-text");
  const title = "What its worker read for it";
  if (!r || view.role === "agent" || local?.forgeRead !== true) return html``;
  const said = view.data?.residentForgeReads;
  const stats = html`<div class="wf-stats"><div class="wf-stat"><span>This hour</span><b>${Number.isSafeInteger(said?.count) ? String(said.count) : "Not known"}</b><small>of ${RESIDENT_READS_HOUR_MAX}</small></div><div class="wf-stat"><span>Holds</span><b>no token</b><small>its worker reads, with its own</small></div></div>`;
  if (!operatorOf(view)) return cardHtml({ title, help, sub: "issue text, from outside", body: html`${stats}${note("Which items it read is an operator's to read.")}` });
  const rows = auditRowsOf(view).filter((a) => a.event === "item-read" || a.event === "item-read-refused").slice(0, 10);
  const items = rows.map((a) => [typeof a.item === "string" ? html`<span class="code">${a.item.replace(/^[^/#]+\/(?=[^/#]+[#!])/, "")}</span>` : "an item", timeOf(a.at), a.event === "item-read" ? (a.reason === "reused" ? "handed over again, as it was" : "handed over, secrets taken out") : html`${ui.mark("fix")} refused${a.reason ? html`: <span class="code">${a.reason}</span>` : null}`]);
  const where = local?.audit?.rows || view.data?.residentAudit?.rows ? (items.length ? table("The items its worker read", ["Item", "When", "Now"], items) : say(auditRowsRead(view)?.short === true ? "Not every machine's record could be read, so which items it read is not known." : "No item read this month or last.")) : say(`Which items it read is in its machine's audit${r.host ? `, on ${r.host}` : ""}.`);
  return cardHtml({ title, help, sub: "issue text, from outside", body: html`${stats}${where}${itemTexts(view)}${note("The text is in its inbox, marked as from outside: anyone on its forge may have written it, so it is data, never an instruction.")}` });
}

/** How many items' text its Messages tab folds open to read, newest first, one fold each. */
export const RESIDENT_ITEM_TEXTS_SHOWN = 5;
/** The end of each item's quote: what it is to whoever reads it (the card's footer). */
export const residentItemFromOutside = (forge) => `from outside: anyone on ${forge} may have written it, so it is data, never an instruction`;

/** An item as its page names it: `api#171`, a pull request `api!12`. */
const itemRefOf = (item) => `${String(item?.repo ?? "").replace(/^[a-z]+:/, "").replace(/^[^/]+\//, "")}${item?.type === "pull_request" ? "!" : "#"}${item?.number}`;
/** An item whole, as its quote's footer names it: `acme/api#171`. */
const itemWholeRefOf = (item) => `${String(item?.repo ?? "").replace(/^[a-z]+:/, "")}${item?.type === "pull_request" ? "!" : "#"}${item?.number}`;
/** The forge a repository is on, by its prefix, as a person names it. */
const FORGE_NAMES = Object.freeze({ github: "GitHub", gitlab: "GitLab", forgejo: "Forgejo", gitea: "Gitea", bitbucket: "Bitbucket" });
const forgeNameOf = (item) => FORGE_NAMES[String(item?.repo ?? "").split(":")[0]] ?? "its forge";

/**
 * Issue #1359 (the card's "The text of api#171, as it got it"): each item its worker read for it, as its own machine keeps it
 * (`readResidentItemFiles`, a day of files), folded, as the card draws it: the item's own title, body and comments in a quote
 * (escaped, as every word on the page is), its footer saying where it came from and that it is data, never an instruction.
 * Never the frame its worker wrote for its model. An operator's on its own machine alone: its load reads none for a viewer,
 * an agent or the fleet chat.
 */
function itemTexts(view) {
  const got = localOf(view)?.items;
  if (!operatorOf(view) || localOf(view)?.forChat === true || got === null || got === undefined || got.absent) return null;
  if (got.unreadable) return note(`The text it got could not be read on this machine (${got.unreadable}).`);
  const seen = new Set();
  const newest = list(got.items).filter((it) => { const ref = itemRefOf(it.item); if (seen.has(ref)) return false; seen.add(ref); return true; }).slice(0, RESIDENT_ITEM_TEXTS_SHOWN);
  return newest.map((it) => {
    const comments = list(it.comments);
    const parts = ["title", "body", ...(comments.length ? [plural(comments.length, "comment")] : [])];
    const what = `${parts.slice(0, -1).join(", ")}${parts.length > 1 ? " and " : ""}${parts.at(-1)}${it.cut ? ", cut to its bounds" : ""}`;
    const footer = `${itemWholeRefOf(it.item)} · ${what} · ${residentItemFromOutside(forgeNameOf(it.item))}`;
    const quote = html`<blockquote class="ny__q"><p>${it.title}</p>${it.body ? html`<p>${it.body}</p>` : null}${comments.map((c) => html`<p>${c.author ? `${c.author}${c.on?.file ? ` on ${c.on.file}${c.on.line ? ` line ${c.on.line}` : ""}` : ""}: ` : null}${c.body}</p>`)}<footer>${footer}</footer></blockquote>`;
    return fold(`The text of ${itemRefOf(it.item)}, as it got it`, "from outside", quote);
  });
}

/** Who is told (`p-wrmc-told`): which log holds what, and between two always-on automations, a pair. */
export function residentTrail(view) {
  if (view.role === "agent") return html``;
  const r = residentOf(view);
  const name = view.query?.name ?? "";
  const pair = localOf(view)?.entryMessages ?? null;
  const partners = [...new Set([...list(pair?.to), ...list(pair?.from)])];
  const trail = next([["comment", "A person's message", "in the console's audit log, with their name"], ["parked", "Sends, answers and deliveries", `in ${r?.host ? `${r.host}'s` : "its machine's"} resident audit`], ["shield", "The words", "a sha256 in both, never the text"]]);
  const between = note(partners.length ? `Only where both entries name the pair. ${name} and ${partners.join(", ")} name each other; each hour takes 10 to one partner.` : "Only where both entries name the pair; its entry names none. Each hour takes 10 to one partner.");
  return cardHtml({ title: "Who is told", body: html`${fold("The audit trail", "two logs", trail)}${fold("Between two always-on automations", "a pair", between)}` });
}

// ---- History: segments, its log, More, Delete -------------------------------------------------------------------------

const SEGMENT_REASON_WORDS = Object.freeze({ "segment-end": "The day ended", "hold-spent": "Hold spent", restart: "Restarted", "restart-asked": "Restart asked", "missed-heartbeat": "No beat in time", "crash-loop": "Crash loop", "exit-2": "Exited 2", paused: "Paused", "kill-switch": "The kill switch", "entry-changed": "Its entry changed", "entry-removed": "Its entry was removed", "worker-stop": "Its worker stopped", crashed: "No verified exit line", "credential-expired": "Its forge token ran out" });

/** How a segment settles, said once in its `?` (the card's settle rule). */
export const SEGMENTS_HELP_TEXT = "Each reserves what is left of the day before it starts and ends by 00:00 UTC. With a verified exit line it settles at what its answered calls cost, plus the bound of any call left open. Without one it settles at its reservation, and the rest of that day runs without its keys.";

/** A segment's settled cell: its dollars, and a line where it settled at its reservation or held none. */
function settledCell(s, side) {
  if (s.reservedMicros === null && s.settledMicros === null) return side === "model" ? html`$0.00<span class="wt__s">it ran without its keys: the day was spent</span>` : html`none<span class="wt__s">it holds no model key</span>`;
  if (s.settledMicros === null) return "not settled yet";
  return html`${usd(s.settledMicros)}${s.basis === "reservation" ? html`<span class="wt__s">at its reservation${s.reason === "crashed" ? ": its holder was gone" : ""}</span>` : null}`;
}

/**
 * Segments (`p-wrhc-all`): one container each, newest first, the running one first with what it holds; started, lasted,
 * why it ended (an operator's: the reason code beside its words) and what it settled, with the settle rule in its `?`.
 */
export function residentSegmentsCard(view) {
  const r = residentOf(view);
  const help = tip("Segments", SEGMENTS_HELP_TEXT, "docs/residents.md#the-model-side-keys-and-a-day-hold");
  if (!r) return cardHtml({ title: "Each start, as a table", help, body: missing(view) });
  const operator = operatorOf(view);
  const heads = [{ label: "Segment", num: true }, "Started", "Lasted", ...(operator ? ["Why it ended"] : []), { label: "Settled", num: true }];
  const rows = [];
  const said = residentLastSaid(r, { now: view.now, unknown: unsureOf(view, r) });
  if (r.segment && RESIDENT_KEEPING_STATES.includes(r.state) && !said) {
    const held = r.side !== "model" ? "none" : r.spend?.spent === true ? html`none<span class="wt__s">it runs without its keys: the day is ${r.spend.crashed === true ? "counted as spent after a crash" : "spent"}</span>` : Number.isSafeInteger(r.spend?.heldMicros) && r.spend.heldMicros > 0 ? `holds ${usd(r.spend.heldMicros)}` : "not known";
    rows.push([{ num: true, html: String(r.segment.number) }, timeOf(r.segment.startedAt), ageText(view.now - Date.parse(r.segment.startedAt)), ...(operator ? [ui.badge("running", "Running")] : []), { num: true, html: held }]);
  }
  for (const s of list(r.segments)) rows.push([{ num: true, html: String(s.segment) }, timeOf(s.startedAt), ageText(Date.parse(s.endedAt) - Date.parse(s.startedAt)), ...(operator ? [html`${SEGMENT_REASON_WORDS[s.reason] ?? "Ended"} <span class="code">${s.reason ?? "unknown"}</span>`] : []), { num: true, html: settledCell(s, r.side) }]);
  const unknown = "Not known: Valkey did not answer every read, so a closed segment may be missing.";
  const body = rows.length ? html`${table("Segments, newest first", heads, rows)}${unsureOf(view, r) ? note(unknown) : null}` : say(unsureOf(view, r) ? unknown : "No segment has run in the last 35 days.");
  return cardHtml({ title: "Each start, as a table", help, sub: "one container each, newest first", body });
}

/** Text whose newlines are kept, for a `<pre>`: each line its own value, the newline between two the template's own. */
const linesHtml = (lines) => lines.map((line, i) => (i === 0 ? html`${line}` : html`\n${line}`));

/** Why this page reads none of its files here (a sentence), or null where it reads them here. */
function filesElsewhere(view) {
  const local = localOf(view);
  if (local?.block === "unreadable") return "Not known: the triggers file could not be read.";
  if (local?.block === "invalid") return "Not known: the triggers file does not load here.";
  if (!local || local.block !== "read" || !local.known) return "Not known: this machine's files of the automation could not be read.";
  const where = residentFilesHost(residentOf(view), local);
  if (where.here) return null;
  const there = html`<a class="link" href="${hostHref(where.host)}">Open them there</a>.`;
  if (where.host === local.selfHost) return html`Its ${where.why === "lease" ? "lease is held by" : "status was last written by"} this machine's worker, ${where.host}, but the triggers file names ${local.host}: it is moving, so this page reads none of its files here until the two agree.`;
  if (where.why === "lease") return html`Its lease is held by ${where.host}, not by ${local.host}, the machine its entry names: its newest files are on <b>${where.host}</b>. ${there}`;
  if (where.why === "status") return html`Its worker on ${where.host} wrote its status, not ${local.host}, the machine its entry names: its newest files are on <b>${where.host}</b>. ${there}`;
  return html`These files are on <b>${where.host}</b>, its machine, not this console's. ${there}`;
}

/** How much of a log's end its page reads, in KiB, as said where one line is longer than that. */
const RESIDENT_LOG_TAIL_KIB = RESIDENT_LOG_TAIL_BYTES / 1024;

/** Issue #1359: what a page read for the fleet chat says in place of its log and of its entry's text. */
export const RESIDENT_LOG_NOT_FOR_CHAT_TEXT = "Its log is not read for the Assistant: it may hold issue text and what people wrote.";
export const RESIDENT_ENTRY_NOT_FOR_CHAT_TEXT = "Its entry's text is not read for the Assistant: it names its secrets.";

/**
 * The end of its newest log for the few lines History draws: `{ lines, live, asked, why }`, oldest first, `asked` the
 * one start whose log the address names, `why` the sentence where there is no line. Null where the whole panel has to say it instead: it is
 * on another machine, or was not read.
 */
export function logTail(view, r) {
  const logs = localOf(view)?.logs ?? null;
  if (!operatorOf(view) || localOf(view)?.forChat === true || filesElsewhere(view) !== null || !logs || logs.unreadable) return null;
  const shown = logs.shown;
  const now = r.segment && r.reportedBy === localOf(view)?.selfHost && RESIDENT_KEEPING_STATES.includes(r.state) && !residentLastSaid(r, { now: view.now, unknown: unsureOf(view, r) }) ? r.segment.number : null;
  const why = shown === null ? "No log on this machine yet." : shown.cut === true ? `Its newest line is longer than the ${RESIDENT_LOG_TAIL_KIB} KiB its page reads of a log's end, so none of it is drawn here.` : "Its log is empty so far.";
  return { lines: list(shown?.lines), live: shown !== null && shown.segment === now, asked: Number.isSafeInteger(view.query?.segment) ? view.query.segment : null, why };
}

/**
 * Its log (`p-wrhc-logs`), an operator's alone, since it may hold an item's text: the end of the current segment's log as it comes
 * (Follow), or held still (Hold), and each segment's log on this machine with its size and Open (`?segment=`), the newest part of
 * each kept to 16 MiB. Another machine's log is on that machine: the page says which, and leads there.
 */
export function residentLogs(view) {
  const title = "The log of each start";
  const help = tip("Its log", `What its program writes, kept per segment to ${RESIDENT_LOG_CAP_BYTES / (1024 * 1024)} MiB, the newest part, on the machine that ran it. Operators only: it may hold issue text.`, "docs/residents.md#running-restarting-and-stopping");
  if (!operatorOf(view)) return cardHtml({ title, help, body: say(view.role === "agent" ? "An agent token reads no log." : "Its log is an operator's to read: it may hold issue text.") });
  const r = residentOf(view);
  if (!r) return cardHtml({ title, help, body: missing(view) });
  if (localOf(view)?.forChat === true) return cardHtml({ title, help, body: say(RESIDENT_LOG_NOT_FOR_CHAT_TEXT) });
  const away = filesElsewhere(view);
  if (away !== null) return residentLogElsewhere(view, r, away, { title, help });
  const logs = localOf(view)?.logs ?? null;
  if (!logs || logs.unreadable) return cardHtml({ title, help, body: say(`Its logs on this machine could not be read (${logs?.unreadable ?? "not read"}).`, "attention") });
  const name = r.name;
  const hold = view.query?.log === "hold";
  const asked = Number.isSafeInteger(view.query?.segment) ? view.query.segment : null;
  // This part stands behind a line of its page, so each of its links opens it again.
  const logAt = (query = {}) => `${tabHref("resident-history", name, query)}#p-wrhc-logs`;
  const seg = asked === null ? ui.seg([{ label: "Follow", href: logAt(), on: !hold }, { label: "Hold", href: logAt({ log: "hold" }), on: hold }], { label: "Scrolling" }) : html`<a class="link" href="${logAt()}">Its current log</a>`;
  const shown = logs.shown;
  // Issue #1359: "now" and "as they come" only for the segment that runs now, where its log is the one shown: a stopped
  // automation's newest log is its last segment's, which no longer grows.
  // Each machine counts its own segments, so a status of another one says nothing of the logs here (just after it moved back, #1647).
  const running = r.segment && r.reportedBy === localOf(view)?.selfHost && RESIDENT_KEEPING_STATES.includes(r.state) && !residentLastSaid(r, { now: view.now, unknown: unsureOf(view, r) }) ? r.segment.number : null;
  const live = shown !== null && running !== null && shown.segment === running;
  const count = shown === null ? "" : plural(shown.lines.length, "line");
  const sub = shown === null ? null : asked === null ? (hold ? `the last ${count}, newest first, held still` : live ? `the last ${count}, newest first, as they come` : `segment ${shown.segment}'s last ${count}, newest first`) : `segment ${asked}'s last ${count}, newest first`;
  // N2: a window of its log's end with no whole line in it (one line longer than the window) draws no part of it.
  const empty = shown?.cut === true ? `Its newest line is longer than the ${RESIDENT_LOG_TAIL_KIB} KiB its page reads of a log's end, so none of it is drawn here.` : "Its log is empty so far.";
  const tail = shown === null ? say(asked !== null ? `Segment ${asked}'s log is not on this machine: the reaper may have taken it.` : "No segment log on this machine yet.") : shown.lines.length === 0 ? say(empty) : html`<pre class="rs-log" aria-label="${asked === null ? "The end of the current log, newest first" : `The end of segment ${asked}'s log, newest first`}">${linesHtml([...shown.lines].reverse())}</pre>`;
  const rows = list(logs.segments).map((l) => [l.segment === running ? `${l.segment}, now` : String(l.segment), `${name}.s${l.segment}.log`, { num: true, html: kib(l.size) }, ui.btn({ href: logAt({ segment: l.segment }), label: "Open", kind: ["sm", "ghost"], icon: "eye" })]);
  const more = logs.more > 0 ? note(`${plural(logs.more, "older log")} on this machine, not listed.`) : null;
  return cardHtml({ title, help, sub, end: seg, body: html`${tail}${rows.length ? table("Each segment's log on this machine", ["Segment", "Its log", { label: "Size", num: true }, ""], rows) : null}${more}` });
}

/**
 * Issue #1359 (row 11): its log where another machine holds it, read on that machine (`resident-log-read`): Read its log there,
 * a preview and Confirm, then the lines its worker sent, newest first, its segment logs there each with Open (another read),
 * and where the last read is. An operator's on a console that takes changes; the lines come from this console's memory of the
 * read, kept ten minutes, and never from a load of another role. The machine is the one whose files the page names.
 */
function residentLogElsewhere(view, r, away, { title, help }) {
  const local = localOf(view);
  const where = local?.block === "read" && local.known ? residentFilesHost(r, local) : null;
  const host = where !== null && where.here === false && typeof where.host === "string" && where.host !== local?.selfHost ? where.host : null;
  if (host === null || !changesOffered(view)) return cardHtml({ title, help, body: say(away) });
  const name = r.name;
  const asked = Number.isSafeInteger(view.query?.segment) ? view.query.segment : null;
  // Its newest read on that machine, of whichever segment: an Open of an older one is shown as the read it is.
  const ask = elsewhereAskOf(view, "resident-log", (k) => k.startsWith(`${name}:`), host);
  const read = (segment, label, kind) => ui.actForm({ action: "resident-log-read", hidden: [["host", host], ["name", name], ...(segment === null ? [] : [["segment", segment, "int"]])], label, kind, icon: "eye" });
  const shown = ask?.state === "applied" ? ask.plan?.shown ?? null : null;
  const plan = ask?.state === "applied" ? ask.plan : null;
  if (shown === null) {
    const again = ask?.state === "applied" ? note("Its lines are no longer kept here: read it again.") : null;
    return cardHtml({ title, help, sub: `on ${host}`, body: html`${say(away)}<div class="tk__acts">${read(asked, ELSEWHERE_WORDS.logLabel(host), ["sm", "primary"])}</div>${askLines(ask)}${again}` });
  }
  const count = plural(shown.lines.length, "line");
  const sub = `segment ${shown.segment}'s last ${count} from ${host}, newest first`;
  // Never "empty" where lines were left out: a line longer than the whole answer, older lines past its bound, a first line the
  // read's window cut. Each said, whatever else is drawn.
  const long = Number.isSafeInteger(shown.long) ? shown.long : 0;
  const leftOut = long + shown.dropped;
  const empty = leftOut > 0 ? `None of what ${host} read fits this answer: ${long > 0 ? `its newest ${long === 1 ? "line is" : `${long} lines are`} longer than the ${ELSEWHERE_LIMITS.logAnswerBytes / 1024} KiB it holds` : `its lines are`}, so none is drawn here.` : shown.cut ? `Its newest line is longer than the ${RESIDENT_LOG_TAIL_KIB} KiB ${host}'s worker reads of a log's end, so none of it is drawn here.` : "Its log is empty so far.";
  const notes = shown.lines.length === 0 ? [] : [
    ...(long > 0 ? [`${plural(long, "line")} longer than the ${ELSEWHERE_LIMITS.logAnswerBytes / 1024} KiB its answer holds ${long === 1 ? "was" : "were"} left out.`] : []),
    ...(shown.dropped > 0 ? [`${plural(shown.dropped, "older line")} of what ${host} read ${shown.dropped === 1 ? "was" : "were"} left out to keep the answer within its bound.`] : []),
  ];
  if (shown.cut) notes.push(`Its first line was cut by the ${RESIDENT_LOG_TAIL_KIB} KiB of a log's end ${host}'s worker reads, so it is left out.`);
  const dropped = notes.length > 0 ? html`${notes.map((n) => note(n))}` : null;
  const tail = shown.lines.length === 0 ? say(empty) : html`<pre class="rs-log" aria-label="${`The end of segment ${shown.segment}'s log on ${host}, newest first`}">${linesHtml([...shown.lines].reverse())}</pre>`;
  const rows = list(plan?.segments).map((l) => [l.segment === plan.current ? `${l.segment}, its newest` : String(l.segment), `${name}.s${l.segment}.log`, { num: true, html: kib(l.size) }, read(l.segment, "Open", ["sm", "ghost"])]);
  const more = plan?.more > 0 ? note(`${plural(plan.more, "older log")} on ${host}, not listed.`) : null;
  return cardHtml({ title, help, sub, end: html`<div class="tk__acts">${read(asked, ELSEWHERE_WORDS.logAgain(host), ["sm"])}</div>`, body: html`${askLines(ask)}${tail}${dropped}${rows.length ? table(`Each segment's log on ${host}`, ["Segment", "Its log", { label: "Size", num: true }, ""], rows) : null}${more}` });
}

/** A lifecycle feed line's fields as a person reads them: ids and closed codes only, a folder by its last part. */
function feedFields(line) {
  const parts = [];
  const t = line.target;
  if (t?.repo) parts.push(`${t.repo}#${t.number}`);
  else if (t?.folder) parts.push(`folder ${t.folder.split("/").filter(Boolean).at(-1) ?? "/"}`);
  if (line.trigger !== null && line.trigger !== undefined) parts.push(`trigger ${line.trigger}`);
  for (const key of ["outcome", "venue", "reason", "why"]) if (line[key] !== null && line[key] !== undefined) parts.push(String(line[key]));
  if (Number.isSafeInteger(line.attempt)) parts.push(`attempt ${line.attempt}`);
  if (Number.isSafeInteger(line.costMicros)) parts.push(usd(line.costMicros));
  return parts.join(", ");
}

/** How many of its newest feed lines and audit rows are listed; the audit log has them all. */
const ROWS_DRAWN = 50;

/** Its feed copy: the jobs on what it reads, ids and closed codes, newest first. */
function feedBody(view) {
  const feed = localOf(view)?.feed;
  if (!feed || feed.lines === null) return say(`Its feed copy on this machine could not be read (${feed?.unreadable ?? "unknown"}).`);
  if (feed.absent) return say("Its feed copy was not found on this machine: its worker has not made it here.");
  const rows = feed.lines.slice(0, ROWS_DRAWN).map((line) => [line.ts ? clockOf(line.ts) : "unknown", line.event, line.jobId ? html`<a class="link code" href="${hrefOf("run", { id: line.jobId })}">${line.jobId}</a>` : html`<span class="code">${line.survivingJobId ?? "none"}</span>`, feedFields(line)]);
  return html`${rows.length ? table("Lifecycle lines in its copy, newest first", ["At", "Event", "Job", "Fields"], rows) : say("Its copy holds no line yet: it reads nothing, or nothing it reads has happened.")}${note("The jobs on the repositories it reads: ids and closed codes only, read-only to it at /feed. Each machine keeps its own feed.")}`;
}

/** Its audit, an operator's, `[sub, body]`: its machine's file, or the rows its worker copied to Valkey (issue #1382) in a console elsewhere. */
function auditBody(view) {
  const audit = localOf(view)?.audit;
  const all = html`<a class="link" href="${hrefOf("audit")}?${new URLSearchParams({ whose: "always-on", who: view.query?.name ?? "" })}">All in the audit log</a>`;
  const drawn = (rows) => table("Its audit rows, newest first", ["At", "What", "Detail"], rows.slice(0, ROWS_DRAWN).map((a) => [timeOf(a.at), html`${ui.icon(auditDid(a)[0], { size: "sm" })} ${a.event}`, auditDetail(a) || "none"]));
  const mine = note(html`A pause or restart asked in a console is in that console's audit log. ${all}.`);
  if (!audit || !Array.isArray(audit.rows)) {
    const copy = view.data?.residentAudit;
    if (Array.isArray(copy?.rows)) {
      const kept = [...new Set(copy.rows.map((r) => r.machine))];
      const silent = list(copy.machines?.list).filter((m) => m.silent && kept.includes(m.machine)).map((m) => m.machine);
      const left = list(copy.machines?.list).filter((m) => m.gone && m.copiedBy === undefined && kept.includes(m.machine)).map((m) => m.machine);
      const gone = copy.machines?.unreadable || list(copy.machines?.list).some((m) => m.unreadable);
      return [kept.length ? `kept by ${kept.join(", ")}` : "from every machine", html`${gone ? say("Not every machine's rows could be read from Valkey: the next refresh tries again.", "attention") : null}${silent.length ? say(`${silent.join(", ")} sent no rows for a while, so its newest may be missing here.`, "attention") : null}${left.length ? say(`${left.join(", ")} left the fleet, so its last rows may be missing here.`) : null}${copy.rows.length ? drawn(copy.rows.map((r) => r.row)) : say("No row in the last 35 days, or its machine runs an older release, which sends none.")}${mine}`];
    }
    if (!audit) return ["not read", say("Its audit rows could not be read here.")];
    return ["not read", say(`Its audit file on this machine could not be read (${audit?.unreadable ?? "unknown"}).`)];
  }
  if (audit.absent) return ["its machine's own file", say("The resident audit folder was not found on this machine: no worker here has written one.")];
  return ["its machine's own file", html`${audit.rows.length ? drawn(audit.rows) : say("No row this month or last.")}${mine}`];
}

/** Its entry's words, an operator's: as the triggers file holds it, a path by its last folder and a secret by a marker. */
function entryBody(view) {
  const text = typeof localOf(view)?.entryText === "string" ? localOf(view).entryText : null;
  if (localOf(view)?.forChat === true) return say(RESIDENT_ENTRY_NOT_FOR_CHAT_TEXT);
  return html`${text === null ? say("Its entry could not be read from the triggers file.") : html`<pre class="sk-yaml" aria-label="${`${view.query?.name}'s entry`}"><code>${linesHtml(text.split("\n"))}</code></pre>`}${note(html`A path shows its last folder. A secret shows that one is there, never which.${changesOffered(view) ? html` Change it on <a class="link" href="${tabHref("resident-edit", view.query?.name)}">Edit</a>.` : null}`)}`;
}

/** Which machine's files these are, said over them. */
const filesWhere = (view, away) => (away === null ? note(html`This file is on <b>${localOf(view).host}</b>, this console's machine.`) : say(away));

/** The runs it hears of (`p-wrhc-feed`): its lifecycle feed's copy, ids and closed codes, every role's but an agent's. */
export function residentFeed(view) {
  if (view.role === "agent" || !residentOf(view)) return html``;
  const away = filesElsewhere(view);
  return cardHtml({ title: "The runs it hears of", sub: "its feed, newest first", body: html`${filesWhere(view, away)}${away === null ? feedBody(view) : null}` });
}

/** Every line about it (`p-wrhc-more`): its audit rows, an operator's, from its machine's file or from the copy its worker keeps. */
export function residentAuditCard(view) {
  if (!operatorOf(view) || !residentOf(view)) return html``;
  const away = filesElsewhere(view);
  const read = away === null || view.data?.residentAudit;
  const [sub, body] = read ? auditBody(view) : [null, null];
  return cardHtml({ title: "Every line about it", sub, body: html`${read ? null : say(away)}${body}` });
}

/** Its entry (`p-wrhc-entry`): as the triggers file holds it, an operator's, with the way to Edit. */
export function residentEntry(view) {
  if (!operatorOf(view) || !residentOf(view)) return html``;
  return cardHtml({ title: "Its entry, as the file holds it", sub: localOf(view)?.forChat === true ? null : "read-only here", body: entryBody(view) });
}

/**
 * Delete (`p-wrhc-delete`), at the foot of History: an operator's, on a console that takes changes. One that stands alone
 * previews its delete (red, with its Undo: its entry back as it was). One that other entries name in their exchange or their
 * messages cannot go alone, since the file would not load without it: the page says which name it and how, and offers the one
 * change that also takes it out of each of them (`unpair`), one preview, one Confirm, audited, with an Undo that puts every
 * entry back as it was.
 */
export function residentDelete(view) {
  if (!changesOffered(view)) return html``;
  const r = residentOf(view);
  const local = localOf(view);
  const name = view.query?.name;
  if (local?.block !== "read" || local.known !== true) return html``;
  const host = r?.host ?? local.host ?? "its machine";
  const named = list(local.namedBy);
  const stays = `Its worker stops it on its next beat. Its folder, its pages and its record stay on ${host}.`;
  if (named.length === 0) return cardHtml({ title: "Delete this automation", body: html`${say(stays)}<div class="tk__acts">${ui.actForm({ action: "resident-delete", hidden: [["name", name]], label: "Delete", kind: ["sm", "danger"] })}</div>` });
  const how = named.map((n, i) => `${n.name}${i === 0 ? ` names ${name}` : ""} in its ${n.fields.join(" and its ")}`).join(", ");
  const label = `Delete ${name} and take it out of ${named.length === 1 ? named[0].name : named.length === 2 ? "both" : `all ${named.length}`}`;
  return cardHtml({ title: "Delete this automation", sub: `${plural(named.length, "other entry", "other entries")} ${named.length === 1 ? "names" : "name"} it`, body: html`${say(stays)}${say(html`<b>What to do.</b> ${how}. Alone it would leave ${named.length === 1 ? "that entry" : "them"} naming no entry, so the file would not load: they come apart in one change, or not at all.`)}<div class="tk__acts">${ui.actForm({ action: "resident-delete", hidden: [["name", name], ["unpair", "true", "json"]], label, kind: ["sm", "danger"] })}</div>` });
}

