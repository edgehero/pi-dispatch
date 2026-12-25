/**
 * A project's Knowledge tab, the WorkKnowledge card (issue #1317, `REQ-PROJECT-KNOWLEDGE`): the answers that stand, with the files they rest
 * on and whether those changed; what a person keeps for the whole project (#1568); what the council reads; the notes pi proposed; the
 * answers held back until a person agrees again; and one form for a new answer, an answer that is changed and a note that is edited.
 *
 * UNREAD IS NEVER FRESH. The service (`knowledge-data.mjs`) says of each answer that it is held back, that it stands, or null where that is
 * not known, and each part of its read is said for itself: the file, the kept looks, the notes.
 *
 * WHO SEES WHAT. The words of an answer, a note and a question are a person's or a model's: an operator reads them (`data.knowledge`,
 * which no other load holds), and every other reader the counts (`data.projectKnowledge`). A note is drawn as the data it is, escaped and
 * marked as pi's. Each press is a person's alone, a preview and a Confirm (`knowledge-actions.mjs`).
 *
 * NOTHING IS LEFT OUT of a long list: what is not drawn at once is folded, with how many. An answer that is held back is never folded away.
 */
import { KNOWLEDGE_LIMITS } from "@edgehero/pi-dispatch/knowledge";
import { NOTE_KEEP_MS, NOTES_LIMITS } from "@edgehero/pi-dispatch/knowledge-notes";
import { listed, shortRef, SOURCE_WHY_WORDS } from "../../words.mjs";
import { hrefOf } from "../addresses.mjs";
import { html, linesOf } from "../html.mjs";
import * as ui from "../kit.mjs";
import { foldHtml } from "../needs-you.mjs";
import { changesOffered, clockHtml, count, plural, runLink, timeHtml } from "./common.mjs";
import { card, line, NEXT_TRY, projectTag } from "./project-list-parts.mjs";

const DAY = 86_400_000;
const KEEP_DAYS = Math.round(NOTE_KEEP_MS / DAY);
/** How many rows a list draws before its fold, and how much of one answer. */
const ANSWERS_SHOWN = 10;
const ROWS_SHOWN = 5;
const WORDS_SHOWN = 280;
const FORM = "p-wk-form";

/** The page's own words, for the ledger, the docs and the tests. */
export const PROJECT_KNOWLEDGE_WORDS = Object.freeze({
  answers: "Standing answers",
  used: "Used says how many kept drafts cite it. A job gets an answer as data, never as an instruction.",
  sources: "Every source is a file on the default branch: when it changes, the answer is held back until a person agrees to it again.",
  none: "No standing answer yet. An answer you keep is read by every later job here, so pi does not ask it again.",
  noneRead: "No standing answer yet.",
  fileUnread: `The triggers file could not be read, so which answers stand is not known. ${NEXT_TRY}`,
  unread: "What this project knows could not be read, so it is not known. Load the page again.",
  looksUnread: "Whether the files of these answers changed is not known: Valkey did not answer. No answer is called up to date.",
  projectsUnread: "Whose files these are is not known: the projects file could not be read. No answer is called up to date.",
  kept: "Answers kept for the whole project",
  keptNone: "None yet. When you answer a question of pi you can keep the answer for every task of this project.",
  keptUnread: "What is kept for the whole project could not be read, so it is not known.",
  council: "The council's decision notes",
  councilNone: "This project has no council.",
  councilNotesNone: "None are written.",
  councilRead: "Read by each member with every request.",
  form: "Add an answer",
  formNote: "Edit, then adopt",
  formAnswer: "Change an answer",
  formKept: "Adopt an answer of the project",
  formFoot: "The preview reads the files as they are now, and says which changed. Nothing is saved before you confirm.",
  noteGone: `It was adopted, dismissed or is over ${KEEP_DAYS} days old, so its form is not here any more.`,
  answerGone: "It is not in the triggers file any more, so its form is not here.",
  keptGone: "It is not kept for the project any more, so its form is not here.",
  reconfirm: "To look at again",
  held: "Held back from every job, draft and council until you agree again.",
  heldNone: "None. An answer comes here when a file it rests on changed, or its review date passed.",
  proposed: "Proposed by pi",
  proposedNone: "No note waits. A job or an always-on automation proposes one where its automation lets it.",
  proposedUnread: "Whether a note waits is not known: Valkey did not answer.",
  unreadable: (n) => `${n === 1 ? "1 proposed note is" : `${n} proposed notes are`} in a form this release does not know, as a newer one may write ${n === 1 ? "it" : "them"}. ${n === 1 ? "It counts" : "They count"} towards the ${NOTES_LIMITS.open} a project keeps, and ${n === 1 ? "ends" : "end"} after ${KEEP_DAYS} days.`,
  proposedFoot: `pi wrote these, and nothing reads one until a person adopts it. A note ends after ${KEEP_DAYS} days; a project keeps ${NOTES_LIMITS.open}, then no new one is taken.`,
});
const W = PROJECT_KNOWLEDGE_WORDS;

const idOf = (view) => (typeof view?.query?.id === "string" ? view.query.id : null);
const declaredOf = (view) => (Array.isArray(view?.data?.snapshot?.projects?.projects) ? view.data.snapshot.projects.projects : []).find((p) => p?.id === idOf(view)) ?? null;
/** What an operator's load holds of it, or null for every other. */
const wholeOf = (view) => (view?.role === "operator" ? view.data?.knowledge ?? null : null);
const countsOf = (view) => view?.data?.projectKnowledge ?? null;
/** This page with one form open. */
export const knowledgeFormHref = (id, open, of = null) => `${hrefOf("project-knowledge", { id, open, ...(of === null ? {} : { of }) })}#${FORM}`;
const link = (href, words) => html`<a class="link" href="${href}">${words}</a>`;
const joined = (parts, between = ", ") => parts.filter((p) => p !== null && p !== undefined && p !== "").map((p, i) => html`${i > 0 ? between : null}${p}`);
/** A repository by its path, a folder whole: one line of where an answer or a file belongs. */
const placeText = (at) => (typeof at?.repo === "string" ? at.repo.replace(/^[a-z]+:/, "") : at?.folder ?? "no place");
const memberOf = (at) => at?.repo ?? at?.folder ?? null;
/** What proposed a note, or was adopted from: a run with its link, or an always-on automation, which has no run page. */
export const originHtml = (runId) => (typeof runId !== "string" ? null : runId.startsWith("resident:") ? html`the always-on automation ${link(hrefOf("resident", { name: runId.slice(9) }), runId.slice(9))}` : html`run ${runLink(runId, { pulse: true })}`);

/** A text whole where it is short, else its start, and the whole of it folded: `[words, fold]`, `fold` null for a short one. */
function cutWords(text, title = "The whole answer") {
  const flat = String(text).replace(/\s+/g, " ").trim();
  return flat.length <= WORDS_SHOWN ? [linesOf(text), null] : [`${flat.slice(0, WORDS_SHOWN - 1).trimEnd()}…`, foldHtml(title, html`<p class="ny__body">${linesOf(text)}</p>`)];
}

// ---- the head ---------------------------------------------------------------------------------------------------------------

export const projectKnowledgeTitle = (view) => declaredOf(view)?.name || idOf(view) || "Project";
/** Under the project's name: what it knows, in numbers; one that is not known says so and is never a 0. */
export function projectKnowledgeHeadline(view) {
  const id = idOf(view);
  const k = countsOf(view);
  const tag = projectTag(id, view?.data?.snapshot ?? null);
  if (k === null || k.state !== "read") return html`${tag} what it knows could not be read`;
  return html`${tag} what ${id} knows: ${joined([
    k.answers === null ? "its answers are not known" : plural(k.answers, "standing answer"),
    k.answers === null || k.answers === 0 ? null : k.reconfirm === null ? "whether one is to look at again is not known" : `${count(k.reconfirm)} to look at again`,
    k.notes === null ? "its notes are not known" : `${count(k.notes)} proposed${k.unreadable > 0 ? `, ${count(k.unreadable)} more this release does not know` : ""}`,
  ])}`;
}
export function projectKnowledgeEnd(view) {
  return changesOffered(view) && idOf(view) !== null ? html`<div class="wf-head__end">${ui.btn({ href: knowledgeFormHref(idOf(view), "add"), icon: "plus", label: W.form })}</div>` : null;
}

// ---- the answers that stand -------------------------------------------------------------------------------------------------

/** How one file is now, in words: the same, changed, gone, never read, nobody's, or not known; and since when it could not be read. */
function sourceWords(s, now) {
  const seen = s.at === null ? null : timeHtml(s.at, now);
  const unread = s.unreadSince === undefined ? null : html`not read since ${clockHtml(s.unreadSince, now)}: ${SOURCE_WHY_WORDS[s.unreadWhy] ?? "the read failed"}`;
  switch (s.state) {
    case "same": return joined([seen === null ? "the same" : html`the same, read ${seen}`, unread], "; ");
    case "changed": return joined([seen === null ? "changed since" : html`changed since, seen ${seen}`, unread], "; ");
    case "gone": return joined([seen === null ? "gone" : html`gone, seen ${seen}`, unread], "; ");
    case "unread": return html`not read since it was agreed to, so whether it changed is not known${unread === null ? null : html`; ${unread}`}`;
    case "unowned": return html`it is in ${placeText(s)}, which this project does not have, so no worker looks at it`;
    default: return "whether it changed is not known";
  }
}
const sourceHtml = (s, now, about) => html`<span class="wt__t">${memberOf(s) === about ? null : `${placeText(s)} `}${s.path}${typeof s.sha === "string" ? ` at ${s.sha.slice(0, 7)}` : null}<small>${sourceWords(s, now)}</small></span>`;

function reviewWords(a, now) {
  if (a.reviewAt === null) return a.reviewAfterDays === null ? null : `to look at again after ${plural(a.reviewAfterDays, "day")}`;
  return a.why.includes("review") ? html`its review date passed, ${clockHtml(a.reviewAt, now)}` : html`to look at again ${clockHtml(a.reviewAt, now)}`;
}

function answerRow(a, view, act) {
  const now = view.now;
  const id = idOf(view);
  const [words, whole] = cutWords(a.text);
  const others = a.projects.filter((p) => p !== id);
  const adopted = a.adopted === null ? "adopted by hand" : joined([html`adopted${a.adopted.by === null ? null : ` by ${a.adopted.by}`}, ${clockHtml(a.adopted.at, now)}`, a.adopted.from === null ? null : html`from ${originHtml(a.adopted.from)}`]);
  const place = joined([`about ${placeText(a)}`, others.length === 0 ? null : `also of ${listed(others)}`]);
  const hidden = a.why.includes("hidden") ? html`<small>Its words hold a character nobody sees, so nothing reads this answer. Change it, or take it out in triggers.json.</small>` : null;
  const review = reviewWords(a, now);
  const files = a.sources.length === 0 ? html`<span class="wt__t">no file<small>${review ?? "nothing says when to look at it again"}</small></span>` : html`${a.sources.map((s) => sourceHtml(s, now, memberOf(a)))}${review === null ? null : html`<span class="wt__t"><small>${review}</small></span>`}`;
  return html`<tr><td>${a.stale === true ? ui.mark("fix") : ui.mark()}</td><td><span class="wt__t"><b>${a.title}</b><small>${words}</small>${whole}${hidden}<small>${adopted}, ${place}.${act ? html` ${link(knowledgeFormHref(id, "answer", a.id), "Edit")}` : null}</small></span></td><td>${files}</td><td class="num">${a.used === null ? "not known" : count(a.used)}</td></tr>`;
}
const answersTable = (rows, label) => html`<div class="wt-wrap" role="region" aria-label="${label}" tabindex="0"><table class="wt wt--slot wt--wrap"><thead><tr><th scope="col"><span class="sr">Its state</span></th><th scope="col">Question and answer</th><th scope="col">Rests on</th><th scope="col" class="num">Used</th></tr></thead><tbody>${rows}</tbody></table></div>`;

/** What every reader but an operator is told: how many, and that the words are an operator's. */
function countedAnswers(k) {
  if (k === null || k.state !== "read") return card({ title: W.answers, body: line(W.unread) });
  const parts = [
    k.answers === null ? W.fileUnread : k.answers === 0 ? W.noneRead : `${plural(k.answers, "standing answer")}.`,
    k.answers === null || k.answers === 0 ? null : k.reconfirm === null ? "Whether one waits for a person to look at it again is not known." : `${k.reconfirm === 0 ? "None waits" : `${count(k.reconfirm)} ${k.reconfirm === 1 ? "waits" : "wait"}`} for a person to look at ${k.reconfirm === 1 ? "it" : "them"} again.`,
    k.notes === null ? "Whether a note waits is not known." : k.notes === 0 && k.unreadable > 0 ? null : `${k.notes === 0 ? "No note waits" : `${plural(k.notes, "note")} ${k.notes === 1 ? "waits" : "wait"}`} for a person to adopt.`,
    k.unreadable > 0 ? W.unreadable(k.unreadable) : null,
  ];
  return card({ title: W.answers, body: html`<p class="wf-say"><span>${joined(parts, " ")}</span></p>${line("An operator reads the questions, the answers and the files they rest on.")}` });
}

/** `p-wk-answers`. */
export function knowledgeAnswers(view) {
  if (view.role !== "operator") return countedAnswers(countsOf(view));
  const k = wholeOf(view);
  if (k === null) return card({ title: W.answers, body: line(W.unread) });
  if (!Array.isArray(k.answers)) return card({ title: W.answers, body: line(W.fileUnread) });
  if (k.answers.length === 0) return card({ title: W.answers, sub: "0", body: line(W.none) });
  const act = changesOffered(view);
  const held = k.answers.filter((a) => a.stale === true).length;
  const unsure = k.answers.some((a) => a.stale === null);
  const shown = Math.max(ANSWERS_SHOWN, held);
  const rows = k.answers.map((a) => answerRow(a, view, act));
  const why = k.looks === "unread" ? W.looksUnread : k.projects === "unread" ? W.projectsUnread : null;
  return card({
    title: W.answers, sub: joined([count(k.answers.length), unsure ? `${held > 0 ? `at least ${count(held)}` : "not known whether one is"} to look at again` : held === 0 ? null : `${count(held)} to look at again`]),
    body: html`${why === null ? null : line(why)}${answersTable(rows.slice(0, shown), W.answers)}${rows.length <= shown ? null : foldHtml(`${count(rows.length - shown)} more answers`, answersTable(rows.slice(shown), "More standing answers"))}${line(W.used)}${line(W.sources)}`,
  });
}

// ---- kept for the whole project, and the council's notes --------------------------------------------------------------------

/** `p-wk-kept`: what a person keeps for every run of the project (#1568), each with the way to make it a standing answer. */
export function knowledgeKept(view) {
  if (view.role === "agent") return null;
  const got = view.data?.projectSettled ?? null;
  if (got === null) return null;
  if (got.unread === true) return card({ title: W.kept, body: line(W.keptUnread) });
  if (view.role !== "operator" || !Array.isArray(got.answers)) return card({ title: W.kept, body: line(got.count === 0 ? "None." : `${plural(got.count, "answer")}, which an operator reads.`) });
  if (got.answers.length === 0) return card({ title: W.kept, sub: "0", body: line(W.keptNone) });
  const id = idOf(view);
  const act = changesOffered(view);
  const standing = wholeOf(view)?.answers ?? [];
  const row = (e) => {
    const same = standing.find((a) => a.text === e.answer && a.title === e.question) ?? null;
    const [words, whole] = cutWords(e.answer);
    const where = e.item === undefined ? (act ? ", on no task: you choose the repository" : ", on no task") : html` on ${link(hrefOf("task", { item: e.item }), shortRef(e.item))}`;
    return html`<li>${ui.icon("done", { size: "sm" })}<span><b>${e.question}</b><small>${words}</small>${whole}<small>answered ${clockHtml(e.at, view.now)}${where}. ${same !== null ? "It is a standing answer too." : act ? link(knowledgeFormHref(id, "kept", e.id), "Adopt it") : null}</small></span></li>`;
  };
  const rows = [...got.answers].reverse().map(row);
  return card({
    title: W.kept, sub: count(rows.length),
    body: html`<ul class="wf-next">${rows.slice(0, ROWS_SHOWN)}</ul>${rows.length <= ROWS_SHOWN ? null : foldHtml(`${count(rows.length - ROWS_SHOWN)} more`, html`<ul class="wf-next">${rows.slice(ROWS_SHOWN)}</ul>`)}<p class="wf-sys__l">pi asks these no more in this project. Adopt one and it is a standing answer too, with files that say when to look again.</p><p class="wf-sys__l">It stays on this list until you let pi ask again, under ${link(`${hrefOf("project", { id })}#p-wps-council`, "Settings")}.</p>`,
  });
}

/** `p-wk-council`: what each member of its council reads with every request; written in Settings, read here. */
export function knowledgeCouncil(view) {
  const p = declaredOf(view);
  if (p === null) return null;
  const c = p.council ?? null;
  const at = `${hrefOf("project", { id: idOf(view) })}#p-wps-council`;
  if (c === null) return card({ title: W.council, body: line(W.councilNone) });
  const notes = typeof c.notes === "string" && c.notes !== "" ? c.notes : null;
  const has = notes !== null || c.hasNotes === true;
  const way = changesOffered(view) ? link(at, has ? "Change them in Settings" : "Write them in Settings") : null;
  const [words, whole] = notes === null ? [null, null] : cutWords(notes, "All of them");
  if (!has) return card({ title: W.council, body: html`<p class="wf-sys__l">${W.councilNotesNone} ${way}</p>` });
  return card({ title: W.council, body: html`${view.role === "operator" && notes !== null ? html`<p class="wf-say"><span>${words}</span></p>${whole}` : line("They are set; an operator reads them.")}<p class="wf-sys__l">${W.councilRead} ${way}</p>` });
}

// ---- the form ---------------------------------------------------------------------------------------------------------------

/** One file a line, as the form writes it and `sourceRefs` reads it: a path of the answer's own place, or another member and a path. */
const sourceLines = (sources, about) => sources.map((s) => (memberOf(s) === about ? s.path : `${memberOf(s)} ${s.path}`)).join("\n");
const bytes = (text) => new TextEncoder().encode(text).length;

function answerForm({ view, action, hidden, title, text, sources, days, about, members }) {
  const long = bytes(title) > NOTES_LIMITS.titleBytes;
  const place = members === null
    ? html`<div class="field"><span class="field__l">Repository or folder</span><p class="wf-say"><span>${about.replace(/^[a-z]+:/, "")}</span></p></div>`
    : ui.field({ label: "Repository or folder", id: "wk-about", control: ui.select({ id: "wk-about", name: "about", value: about, options: [...(about === "" ? [{ value: "", label: "Choose one" }] : []), ...members.map((m) => ({ value: m, label: m }))] }), hint: "What the answer is about." });
  return html`<form class="act" data-action="${action}" data-slot-to="${FORM}" autocomplete="off">${ui.hiddenFields(hidden)}<div class="stack">
${ui.field({ label: "Its question", id: "wk-title", control: ui.input({ id: "wk-title", name: "title", value: title, sendsEmpty: true }), hint: long ? `This one is ${bytes(title)} bytes: shorten it to ${NOTES_LIMITS.titleBytes} or fewer.` : `At most ${NOTES_LIMITS.titleBytes} bytes: shorten a long one.` })}
${ui.field({ label: "Its answer", id: "wk-text", control: ui.textarea({ id: "wk-text", name: "text", value: text, rows: 4, sendsEmpty: true }), hint: "Every later job of the project reads these words as data." })}
${place}
${ui.field({ label: "Files it rests on", id: "wk-sources", control: ui.textarea({ id: "wk-sources", name: "sources", value: sources, rows: 3, sendsEmpty: true }), hint: `One path a line, at most ${KNOWLEDGE_LIMITS.sources}. A file of another repository of the project has its name first: github:acme/docs docs/guide.md. None means only its date holds it back.` })}
${ui.field({ label: "Look at it again after, in days", id: "wk-days", control: ui.input({ id: "wk-days", name: "reviewAfterDays", value: days, sendsEmpty: true }), hint: `${KNOWLEDGE_LIMITS.reviewMin} to ${KNOWLEDGE_LIMITS.reviewMax} days, or empty for never.` })}
<div class="tk__acts">${ui.btn({ type: "submit", kind: ["sm", "primary"], icon: "eye", label: "Preview" })}${view.query.open === undefined ? null : ui.btn({ href: hrefOf("project-knowledge", { id: idOf(view) }), kind: ["sm", "ghost"], label: "Close" })}</div></div></form>${line(W.formFoot)}`;
}

/** `p-wk-form`: the one form, of what the address opened; closed as Add an answer where it opened nothing. */
export function knowledgeForm(view) {
  if (!changesOffered(view)) return null;
  const id = idOf(view);
  const p = declaredOf(view);
  const k = wholeOf(view);
  const members = (Array.isArray(p?.members) ? p.members : []).map((m) => (typeof m === "string" ? m : m?.label)).filter((m) => typeof m === "string");
  if (members.length === 0) return null;
  const { open, of } = view.query;
  const add = ({ kept = null, ...over } = {}) => answerForm({ view, action: "standing-answer-add", hidden: [["projects", id, "list"], ...(kept === null ? [] : [["kept", kept]])], title: "", text: "", sources: "", days: "", about: members.length === 1 ? members[0] : "", members, ...over });
  const gone = (title, words) => card({ title, body: html`${line(words)}<div class="tk__acts">${ui.btn({ href: hrefOf("project-knowledge", { id }), kind: ["sm"], label: "Back to the list" })}</div>` });
  if (open === "note") {
    const n = k?.proposals?.find((x) => x.id === of) ?? null;
    if (n === null) return gone(W.formNote, Array.isArray(k?.proposals) ? W.noteGone : W.proposedUnread);
    return card({ title: W.formNote, body: answerForm({ view, action: "knowledge-adopt", hidden: [["project", id], ["id", n.id]], title: n.title, text: n.text, sources: sourceLines(n.sources, memberOf(n)), days: "", about: memberOf(n), members: null }) });
  }
  if (open === "answer") {
    const a = k?.answers?.find((x) => x.id === of) ?? null;
    if (a === null) return gone(W.formAnswer, Array.isArray(k?.answers) ? W.answerGone : W.fileUnread);
    const also = a.projects.filter((x) => x !== id);
    return card({ title: W.formAnswer, body: html`${also.length === 0 ? null : line(`It is an answer of ${listed(also)} too: a change counts there as well.`)}${answerForm({ view, action: "knowledge-reconfirm", hidden: [["id", a.id], ["seen", a.seen]], title: a.title, text: a.text, sources: sourceLines(a.sources, memberOf(a)), days: a.reviewAfterDays === null ? "" : String(a.reviewAfterDays), about: memberOf(a), members: null })}` });
  }
  if (open === "kept") {
    const got = view.data?.projectSettled ?? null;
    const e = got?.answers?.find((x) => x.id === of) ?? null;
    if (e === null) return gone(W.formKept, Array.isArray(got?.answers) ? W.keptGone : W.keptUnread);
    const repo = typeof e.item === "string" ? /^([a-z]+:.+)[#!]\d+$/.exec(e.item)?.[1]?.toLowerCase() ?? null : null;
    const about = members.find((m) => m.toLowerCase() === repo) ?? (members.length === 1 ? members[0] : "");
    return card({ title: W.formKept, body: add({ kept: e.id, title: e.question.replace(/\s+/g, " ").trim(), text: e.answer, about }) });
  }
  return open === "add" ? card({ title: W.form, body: add() }) : card({ title: W.form, body: foldHtml("Write an answer yourself", add(), { sub: "a preview first" }) });
}

// ---- to look at again, and the notes ----------------------------------------------------------------------------------------

/** Why an answer is held back, in one line. */
function heldWords(a, now) {
  const of = (state) => a.sources.filter((s) => s.state === state);
  const seen = (s) => (s.at === null ? "" : html`, seen ${timeHtml(s.at, now)}`);
  return joined([
    a.why.includes("hidden") ? "Its words hold a character nobody sees: change them" : null,
    ...of("changed").map((s) => html`${s.path} changed${seen(s)}`),
    ...of("gone").map((s) => html`${s.path} is gone${seen(s)}`),
    ...of("unowned").map((s) => html`${s.path} is in ${placeText(s)}, which this project does not have`),
    a.why.includes("review") ? html`${a.why.length === 1 ? "Its" : "its"} review date passed: ${plural(a.reviewAfterDays ?? 0, "day")} after ${a.adopted?.by ?? "a person"} adopted it` : null,
  ], "; ");
}

/** `p-wk-reconfirm`: each answer that is held back, and why, with Agree again and Edit. */
export function knowledgeReconfirm(view) {
  const k = wholeOf(view);
  if (k === null || !Array.isArray(k.answers)) return null;
  const held = k.answers.filter((a) => a.stale === true);
  const unsure = k.answers.some((a) => a.stale === null);
  if (held.length === 0) return card({ title: W.reconfirm, body: line(unsure ? "Whether one is to look at again is not known." : W.heldNone) });
  const id = idOf(view);
  const act = changesOffered(view);
  const rows = held.map((a) => {
    // Words nobody can read whole are changed and never agreed to as they are.
    const agree = a.why.includes("hidden") ? null : ui.actForm({ action: "knowledge-reconfirm", hidden: [["id", a.id], ["seen", a.seen]], label: "Agree again", kind: ["sm", "primary"], icon: "done", slotTo: "p-wk-reconfirm" });
    return html`<li>${ui.icon(a.why.length === 1 && a.why[0] === "review" ? "clock" : "attention", { size: "sm" })}<span><b>${a.title}</b><small>${heldWords(a, view.now)}.</small>${act ? html`<div class="tk__acts">${agree}${ui.btn({ href: knowledgeFormHref(id, "answer", a.id), kind: ["sm"], icon: "edit", label: "Edit" })}</div>` : null}</span></li>`;
  });
  return card({ title: W.reconfirm, sub: `${unsure ? "at least " : ""}${count(held.length)}`, body: html`<ul class="wf-next">${rows.slice(0, ROWS_SHOWN)}</ul>${rows.length <= ROWS_SHOWN ? null : foldHtml(`${count(rows.length - ROWS_SHOWN)} more`, html`<ul class="wf-next">${rows.slice(ROWS_SHOWN)}</ul>`)}${line(W.held)}` });
}

/** One note a model proposed: its words as the data they are, where from, when it ends, and what a person can do with it. */
function proposalHtml(n, view, act) {
  const id = idOf(view);
  const now = view.now;
  const [words, whole] = cutWords(n.text, "The whole note");
  const files = n.sources.length === 0 ? "Rests on no file" : html`Rests on ${n.sources.map((s, i) => html`${i > 0 ? ", " : null}${memberOf(s) === memberOf(n) ? null : `${placeText(s)} `}<span class="code">${s.path}</span>${typeof s.sha === "string" ? ` at ${s.sha.slice(0, 7)}` : null}`)}`;
  const hidden = [["project", id], ["id", n.id]];
  const acts = !act ? null : html`<div class="tk__acts">${ui.actForm({ action: "knowledge-adopt", hidden, label: "Adopt", kind: ["sm", "primary"], icon: "done", slotTo: "p-wk-proposed" })}${ui.btn({ href: knowledgeFormHref(id, "note", n.id), kind: ["sm"], icon: "edit", label: "Edit, then adopt" })}${ui.actForm({ action: "knowledge-dismiss", hidden, label: "Dismiss", kind: ["sm", "ghost"], slotTo: "p-wk-proposed" })}</div>`;
  return html`<li class="kn"><span class="kn__h"><span class="wf-pi wf-pi--sm" aria-label="pi">pi</span><b>${n.title}</b><small>from ${originHtml(n.runId) ?? "a run that is not known"}, ${timeHtml(n.at, now)}. Ends ${clockHtml(n.endsAt, now)}</small></span><p>${words}</p>${whole}<span class="kn__s">${files}, about ${placeText(n)}</span>${acts}</li>`;
}

/** `p-wk-proposed`. */
export function knowledgeProposed(view) {
  const k = wholeOf(view);
  if (k === null) return null;
  if (!Array.isArray(k.proposals)) return card({ title: W.proposed, body: line(W.proposedUnread) });
  const lost = countsOf(view)?.unreadable ?? 0;
  if (k.proposals.length === 0) return lost > 0 ? card({ title: W.proposed, sub: `${count(lost)} not shown`, body: line(W.unreadable(lost)) }) : card({ title: W.proposed, sub: "0", body: line(W.proposedNone) });
  const act = changesOffered(view);
  const rows = k.proposals.map((n) => proposalHtml(n, view, act));
  return card({ title: W.proposed, sub: `${count(rows.length)} ${rows.length === 1 ? "waits" : "wait"}`, body: html`<ul class="vw-props">${rows.slice(0, ROWS_SHOWN)}</ul>${rows.length <= ROWS_SHOWN ? null : foldHtml(`${count(rows.length - ROWS_SHOWN)} more notes`, html`<ul class="vw-props">${rows.slice(ROWS_SHOWN)}</ul>`)}${lost > 0 ? line(W.unreadable(lost)) : null}${line(W.proposedFoot)}` });
}

export const PROJECT_KNOWLEDGE_PANELS = Object.freeze([["p-wk-answers", knowledgeAnswers], ["p-wk-kept", knowledgeKept], ["p-wk-council", knowledgeCouncil], [FORM, knowledgeForm], ["p-wk-reconfirm", knowledgeReconfirm], ["p-wk-proposed", knowledgeProposed]]);
export const PROJECT_KNOWLEDGE_LAYOUT = Object.freeze([{ cls: "wf-cols", items: [{ cls: "wf-stack", items: ["p-wk-answers", "p-wk-kept", "p-wk-council"] }, { cls: "wf-stack", items: [FORM, "p-wk-reconfirm", "p-wk-proposed"] }] }]);
