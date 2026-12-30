/**
 * What a project knows, the WorkKnowledgeCalm card (issues #1317, #1708, `REQ-PROJECT-KNOWLEDGE`): the notes pi proposes, the answers a person has
 * to agree to again, how often each answer was used, and what is settled for the whole project (#1568). Every answer with its files, and what
 * the council reads, open under The rest of it; the one form, for a new answer, one that is changed and a note that is edited, stands on top
 * where the address opens it.
 *
 * UNREAD IS NEVER FRESH. The service (`knowledge-data.mjs`) says of each answer that it is held back, that it stands, or null where that is
 * not known, and each part of its read is said for itself: the file, the kept looks, the notes.
 *
 * WHO SEES WHAT. The words of an answer, a note and a question are a person's or a model's: an operator reads them (`data.knowledge`,
 * which no other load holds), and every other reader the counts (`data.projectKnowledge`). A note is drawn as the data it is, escaped and
 * marked as pi's. Each press is a person's alone, a preview and a Confirm (`knowledge-actions.mjs`).
 *
 * NOTHING IS LEFT OUT of a long list: what is not drawn at once is folded, with how many.
 */
import { KNOWLEDGE_LIMITS } from "@edgehero/pi-dispatch/knowledge";
import { NOTE_KEEP_MS, NOTES_LIMITS } from "@edgehero/pi-dispatch/knowledge-notes";
import { listed, shortRef, SOURCE_WHY_WORDS } from "../../words.mjs";
import { hrefOf } from "../addresses.mjs";
import { html, linesOf } from "../html.mjs";
import * as ui from "../kit.mjs";
import { foldHtml } from "../needs-you.mjs";
import { changesOffered, clockHtml, count, plural, runLink, timeHtml } from "./common.mjs";
import { card, line, NEXT_TRY } from "./project-list-parts.mjs";

const DAY = 86_400_000;
const KEEP_DAYS = Math.round(NOTE_KEEP_MS / DAY);
/** How many rows a list draws before its fold, and how much of one answer. */
const ANSWERS_SHOWN = 10;
const ROWS_SHOWN = 4;
const NOTES_SHOWN = 2;
const WORDS_SHOWN = 280;
/** How much of an answer stands under its question in a list of lines. */
const LINE_SHOWN = 90;
const FORM = "p-wkn-form";
/** Every answer with its files, and what the council reads: under The rest of it, each at its own address. */
const EVERY = "every-answer";
const COUNCIL = "council-notes";

/** The page's own words, for the ledger, the docs and the tests. */
export const PROJECT_KNOWLEDGE_WORDS = Object.freeze({
  know: "What pi knows",
  knowSub: "and how often it helped",
  all: "Every answer",
  used: "The number says how many kept drafts cite it. A job gets an answer as data, never as an instruction.",
  sources: "Every source is a file on the default branch: when it changes, the answer is held back until a person agrees to it again.",
  none: "No standing answer yet. An answer you keep is read by every later job here, so pi does not ask it again.",
  noneRead: "No standing answer yet.",
  fileUnread: `The triggers file could not be read, so which answers stand is not known. ${NEXT_TRY}`,
  unread: "What this project knows could not be read, so it is not known. Load the page again.",
  looksUnread: "Whether the files of these answers changed is not known: Valkey did not answer. No answer is called up to date.",
  projectsUnread: "Whose files these are is not known: the projects file could not be read. No answer is called up to date.",
  kept: (id) => `Settled for all of ${id}`,
  keptSub: "pi asks these no more",
  keptNone: "None yet. When you answer a question of pi you can keep the answer for every task of this project.",
  keptUnread: "What is kept for the whole project could not be read, so it is not known.",
  council: "What the council reads",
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
  reconfirm: "Is this still true?",
  held: "Held back from every job, draft and council until you agree again.",
  proposed: (n) => `pi proposes ${n === 1 ? "1 note" : `${n} notes`}`,
  heldRead: "Held back from every job, draft and council until a person agrees again.",
  proposedSub: "nothing reads them until you adopt one", proposedRead: "nothing reads them until a person adopts one",
  proposedLost: "What pi proposes",
  proposedUnread: "Whether a note waits is not known: Valkey did not answer.",
  unreadable: (n) => `${n === 1 ? "1 proposed note is" : `${n} proposed notes are`} in a form this release does not know, as a newer one may write ${n === 1 ? "it" : "them"}. ${n === 1 ? "It counts" : "They count"} towards the ${NOTES_LIMITS.open} a project keeps, and ${n === 1 ? "ends" : "end"} after ${KEEP_DAYS} days.`,
  proposedFoot: `A note ends after ${KEEP_DAYS} days; a project keeps ${NOTES_LIMITS.open}, then no new one is taken.`,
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

/** One line of a text, for a list: its start where it is long. */
const short = (text) => { const flat = String(text).replace(/\s+/g, " ").trim(); return flat.length <= LINE_SHOWN ? flat.replace(/\.$/, "") : `${flat.slice(0, LINE_SHOWN - 1).trimEnd()}…`; };
/** The first `shown` of `rows` through `wrap`, and the rest of them folded with how many. */
const foldRows = (rows, shown, wrap, what = "more") => html`${wrap(rows.slice(0, shown))}${rows.length <= shown ? null : foldHtml(what === "more" ? `${count(rows.length - shown)} more` : plural(rows.length - shown, what), wrap(rows.slice(shown)))}`;

// ---- the head ---------------------------------------------------------------------------------------------------------------

export const projectKnowledgeTitle = (view) => `What ${declaredOf(view)?.name || idOf(view) || "a project"} knows`;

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
/** The questions of `rows`, with how much of the most used each was. A bar is an answer's alone where how often it was used is known. */
function usedBars(answers, id, act) {
  const most = Math.max(1, ...answers.map((a) => a.used ?? 0));
  return ui.usedBars(answers.map((a) => ({
    name: a.title, small: joined([a.why.includes("hidden") ? "its words hold a character nobody sees" : short(a.text), a.stale === true ? "held back" : a.stale === null ? "not known whether it still holds" : null]),
    share: a.used === null ? null : a.used / most, value: a.used === null ? "?" : count(a.used), kind: a.stale === true ? "wait" : null, href: act ? knowledgeFormHref(id, "answer", a.id) : null,
  })), "How often each answer was used");
}
const answersTable = (rows, label) => html`<div class="wt-wrap" role="region" aria-label="${label}" tabindex="0"><table class="wt wt--slot wt--wrap"><thead><tr><th scope="col"><span class="sr">Its state</span></th><th scope="col">Question and answer</th><th scope="col">Rests on</th><th scope="col" class="num">Used</th></tr></thead><tbody>${rows}</tbody></table></div>`;

/** What every reader but an operator is told: how many, and that the words are an operator's. */
function countedAnswers(k) {
  if (k === null || k.state !== "read") return card({ title: W.know, body: line(W.unread) });
  const parts = [
    k.answers === null ? W.fileUnread : k.answers === 0 ? W.noneRead : `${plural(k.answers, "standing answer")}.`,
    k.answers === null || k.answers === 0 ? null : k.reconfirm === null ? "Whether one waits for a person to look at it again is not known." : `${k.reconfirm === 0 ? "None waits" : `${count(k.reconfirm)} ${k.reconfirm === 1 ? "waits" : "wait"}`} for a person to look at ${k.reconfirm === 1 ? "it" : "them"} again.`,
    k.notes === null ? "Whether a note waits is not known." : k.notes === 0 && k.unreadable > 0 ? null : `${k.notes === 0 ? "No note waits" : `${plural(k.notes, "note")} ${k.notes === 1 ? "waits" : "wait"}`} for a person to adopt.`,
    k.unreadable > 0 ? W.unreadable(k.unreadable) : null,
  ];
  return card({ title: W.know, body: html`<p class="wf-say"><span>${joined(parts, " ")}</span></p>${line("An operator reads the questions, the answers and the files they rest on.")}` });
}

/** `p-wkn-know`: each answer pi has here and how often it helped, the most used first; what is held back says so. */
export function knowledgeKnow(view) {
  if (view.role !== "operator") return countedAnswers(countsOf(view));
  const k = wholeOf(view);
  const end = changesOffered(view) && typeof idOf(view) === "string" ? ui.btn({ href: knowledgeFormHref(idOf(view), "add"), icon: "plus", label: W.form }) : null;
  if (k === null) return card({ title: W.know, body: line(W.unread) });
  if (!Array.isArray(k.answers)) return card({ title: W.know, body: line(W.fileUnread) });
  if (k.answers.length === 0) return card({ title: W.know, end, body: line(W.none) });
  const why = k.looks === "unread" ? W.looksUnread : k.projects === "unread" ? W.projectsUnread : null;
  const rows = [...k.answers].sort((a, b) => (b.used ?? -1) - (a.used ?? -1));
  return card({ title: W.know, sub: W.knowSub, end, body: html`${why === null ? null : line(why)}${foldRows(rows, ROWS_SHOWN, (some) => usedBars(some, idOf(view), changesOffered(view)), "more answer")}` });
}

/** Every answer with its files: a table under The rest of it, the ones held back never behind its fold. */
function everyAnswer(view, k) {
  const act = changesOffered(view);
  const held = k.answers.filter((a) => a.stale === true).length;
  const shown = Math.max(ANSWERS_SHOWN, held);
  const rows = [...k.answers].sort((a, b) => Number(b.stale === true) - Number(a.stale === true)).map((a) => answerRow(a, view, act));
  return html`${foldRows(rows, shown, (some) => answersTable(some, W.all), "more answer")}${line(W.used)}${line(W.sources)}`;
}

// ---- kept for the whole project, and the council's notes --------------------------------------------------------------------

/** `p-wkn-kept`: what a person keeps for every run of the project (#1568), each a way to make it a standing answer. */
export function knowledgeKept(view) {
  if (view.role === "agent") return null;
  const got = view.data?.projectSettled ?? null;
  if (got === null) return null;
  const id = idOf(view);
  const title = W.kept(id);
  if (got.unread === true) return card({ title, body: line(W.keptUnread) });
  if (view.role !== "operator" || !Array.isArray(got.answers)) return card({ title, body: line(got.count === 0 ? "None." : `${plural(got.count, "answer")}, which an operator reads.`) });
  if (got.answers.length === 0) return card({ title, body: line(W.keptNone) });
  const act = changesOffered(view);
  const standing = wholeOf(view)?.answers ?? [];
  const row = (e) => {
    // Issue #1745: a rule is changed and taken back where the answers are, and is no question to adopt an answer to.
    if (e.source === "rule") return { mark: "shield", title: e.question, href: `${hrefOf("project-answers", { id })}#p-wpsc-kept-open`, small: joined([e.answer === e.question ? "A person's rule for every run" : short(e.answer), clockHtml(e.at, view.now)]) };
    const stands = standing.some((a) => a.text === e.answer && a.title === e.question);
    return {
      mark: "done", title: e.question, href: act && !stands ? knowledgeFormHref(id, "kept", e.id) : typeof e.item === "string" ? hrefOf("task", { item: e.item }) : null,
      small: joined([short(e.answer), typeof e.by === "string" ? html`${clockHtml(e.at, view.now)} by ${e.by}` : clockHtml(e.at, view.now), stands ? "a standing answer too" : null]),
    };
  };
  return card({ title, sub: W.keptSub, body: html`${foldRows([...got.answers].reverse().map(row), ROWS_SHOWN, (some) => ui.lineList(some, { say: true }))}${act ? html`<p class="wf-sys__l">Open one to make it a standing answer. ${link(`${hrefOf("project-answers", { id })}#p-wpsc-kept-open`, "Let pi ask one again")}</p>` : null}` });
}

/** What each member of its council reads with every request, written in Settings and read here: a row of The rest of it, or null for no such project. */
function councilWay(view) {
  const p = declaredOf(view);
  if (p === null) return null;
  const row = { icon: "shield", title: W.council, id: COUNCIL };
  const c = p.council ?? null;
  if (c === null) return { ...row, small: "no council", body: line(W.councilNone) };
  const at = hrefOf("project-council", { id: idOf(view) });
  const notes = typeof c.notes === "string" && c.notes !== "" ? c.notes : null;
  const has = notes !== null || c.hasNotes === true;
  const way = changesOffered(view) ? link(at, has ? "Change them in Settings" : "Write them in Settings") : null;
  if (!has) return { ...row, small: "no notes", body: html`<p class="wf-sys__l">${W.councilNotesNone} ${way}</p>` };
  const [words, whole] = notes === null ? [null, null] : cutWords(notes, "All of them");
  return { ...row, small: "its decision notes", body: html`${view.role === "operator" && notes !== null ? html`<p class="wf-say"><span>${words}</span></p>${whole}` : line("They are set; an operator reads them.")}<p class="wf-sys__l">${W.councilRead} ${way}</p>` };
}

/** `p-wkn-rest`. */
export function knowledgeRest(view) {
  const k = wholeOf(view);
  const all = Array.isArray(k?.answers) && k.answers.length > 0 ? { icon: "folder", title: W.all, small: "with the files it rests on", id: EVERY, body: everyAnswer(view, k) } : null;
  const rows = ui.ways([councilWay(view), all]);
  return rows === null ? null : card({ title: ui.REST_TITLE, body: rows });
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
<div class="tk__acts">${ui.btn({ type: "submit", kind: ["sm", "primary"], icon: "eye", label: "Preview" })}${ui.btn({ href: hrefOf("project-knowledge", { id: idOf(view) }), kind: ["sm", "ghost"], label: "Close" })}</div></div></form>${line(W.formFoot)}`;
}

/** `p-wkn-form`: the one form, of what the address opened; no form where it opened nothing. */
export function knowledgeForm(view) {
  if (!changesOffered(view)) return null;
  const id = idOf(view);
  const p = declaredOf(view);
  const k = wholeOf(view);
  const members = (Array.isArray(p?.members) ? p.members : []).map((m) => (typeof m === "string" ? m : m?.label)).filter((m) => typeof m === "string");
  if (members.length === 0) return null;
  const { open, of } = view.query;
  if (open === undefined) return null;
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
    const where = html`Answered ${clockHtml(e.at, view.now)}${typeof e.by === "string" ? ` by ${e.by}` : null}${typeof e.item === "string" ? html` on ${link(hrefOf("task", { item: e.item }), shortRef(e.item))}` : null}.`;
    return card({ title: W.formKept, body: html`${line(where)}${add({ kept: e.id, title: e.question.replace(/\s+/g, " ").trim(), text: e.answer, about })}` });
  }
  return card({ title: W.form, body: add() });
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

/** `p-wkn-again`: each answer that is held back, and why, with Agree again beside it; its line opens it to be changed. Null where none is. */
export function knowledgeAgain(view) {
  const k = wholeOf(view);
  if (k === null || !Array.isArray(k.answers)) return null;
  const held = k.answers.filter((a) => a.stale === true);
  if (held.length === 0) return null;
  const id = idOf(view);
  const act = changesOffered(view);
  const row = (a) => {
    const change = act ? knowledgeFormHref(id, "answer", a.id) : null;
    // Words nobody can read whole are changed and never agreed to as they are.
    const button = !act ? null : a.why.includes("hidden") ? ui.btn({ href: change, label: "Change it" }) : ui.actForm({ action: "knowledge-reconfirm", hidden: [["id", a.id], ["seen", a.seen]], label: "Agree again", kind: [], icon: "done", slotTo: "p-wkn-again" });
    return { mark: a.why.length === 1 && a.why[0] === "review" ? "clock" : "attention", title: a.title, small: html`${heldWords(a, view.now)}.`, href: change, button };
  };
  return card({ title: W.reconfirm, body: html`${foldRows(held.map(row), ROWS_SHOWN, (some) => ui.lineList(some, { say: true }))}${line(act ? W.held : W.heldRead)}` });
}

/** One note a model proposed: its words as the data they are, where from, what it rests on, when it ends, and what a person can do with it. */
function proposalHtml(n, view, act, first) {
  const id = idOf(view);
  const now = view.now;
  const [words, whole] = cutWords(n.text, "The whole note");
  const files = n.sources.length === 0 ? "It rests on no file" : html`It rests on ${n.sources.map((s, i) => html`${i > 0 ? ", " : null}${memberOf(s) === memberOf(n) ? null : `${placeText(s)} `}${s.path}`)}`;
  const hidden = [["project", id], ["id", n.id]];
  const acts = !act ? null : html`<div class="tk__acts">${ui.actForm({ action: "knowledge-adopt", hidden, label: "Adopt", kind: first ? ["answer"] : [], icon: "done", slotTo: "p-wkn-prop" })}${ui.btn({ href: knowledgeFormHref(id, "note", n.id), kind: first ? [] : ["ghost"], label: W.formNote })}${ui.actForm({ action: "knowledge-dismiss", hidden, label: "Dismiss", kind: ["ghost"], slotTo: "p-wkn-prop" })}</div>`;
  return html`<li><span class="kn-q">${n.title}</span><p>${words}</p>${whole}<small>from ${originHtml(n.runId) ?? "a run that is not known"}, ${timeHtml(n.at, now)}. ${files}. About ${placeText(n)}, ends ${clockHtml(n.endsAt, now)}</small>${acts}</li>`;
}

/** `p-wkn-prop`: the notes that wait for a person. Null where none does. */
export function knowledgeProposed(view) {
  const k = wholeOf(view);
  if (k === null) return null;
  if (!Array.isArray(k.proposals)) return card({ title: W.proposedLost, body: line(W.proposedUnread) });
  const lost = countsOf(view)?.unreadable ?? 0;
  if (k.proposals.length === 0) return lost > 0 ? card({ title: W.proposedLost, body: line(W.unreadable(lost)) }) : null;
  const act = changesOffered(view);
  const rows = k.proposals.map((n, i) => proposalHtml(n, view, act, i === 0));
  return card({ title: W.proposed(rows.length), sub: act ? W.proposedSub : W.proposedRead, body: html`${foldRows(rows, NOTES_SHOWN, (some) => html`<ul class="knw" data-ask>${some}</ul>`, "more note")}${lost > 0 ? line(W.unreadable(lost)) : null}${line(W.proposedFoot)}` });
}

/** While a form is open the page is that form: the rest comes back with Close. */
const unlessOpen = (draw) => (view) => (view.query.open !== undefined && changesOffered(view) ? null : draw(view));
export const PROJECT_KNOWLEDGE_PANELS = Object.freeze([[FORM, knowledgeForm], ["p-wkn-prop", unlessOpen(knowledgeProposed)], ["p-wkn-again", unlessOpen(knowledgeAgain)], ["p-wkn-kept", unlessOpen(knowledgeKept)], ["p-wkn-know", unlessOpen(knowledgeKnow)], ["p-wkn-rest", unlessOpen(knowledgeRest)]]);
export const PROJECT_KNOWLEDGE_LAYOUT = Object.freeze([FORM, "p-wkn-prop", { cls: "nt nt--even", items: [{ cls: "nt-l", items: ["p-wkn-again", "p-wkn-kept"] }, { cls: "nt-l", items: ["p-wkn-know"] }] }, "p-wkn-rest"]);
