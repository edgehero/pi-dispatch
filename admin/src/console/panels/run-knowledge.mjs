/**
 * What a run was told of its project and what it proposed for it (issues #1317, #1328), for What it loaded on an ended run's page (the
 * WorkRunCalm card's `p-wr-props`). Each row is counts and closed words of the run's record (`knowledge`, `notes`, `viewProposal`): a note's or
 * a view's own words are on the project's pages, for an operator, and never here.
 */
import { KNOWLEDGE_SKIPPED, NOTES_WHY } from "@edgehero/pi-dispatch/knowledge-record";
import { neverInContainer } from "../../loaded-words.mjs";
import { html } from "../html.mjs";
import { hrefOf } from "../addresses.mjs";
import { count } from "./common.mjs";
import { nestedText } from "./run-parts.mjs";

/** Why a run whose automation asks for it was told nothing, for each word the record may hold. */
export const TOLD_NOTHING_WORDS = Object.freeze({
  "triggers-unreadable": "the automations could not be read when it started",
  "state-unread": "what holds an answer back could not be read when it started, so none was given",
  "no-project": "it runs for no project",
  fork: "its pull request is from another repository, whose text is a stranger's",
  "head-unverified": "the forge did not say whose pull request this is",
});

/** Why a proposed note was not kept, for each word the record may hold. */
export const NOT_KEPT_WORDS = Object.freeze({
  "too-large": "the file it left was too large",
  "not-a-file": "what it left was not a plain file",
  invalid: "it was not in a note's form",
  hidden: "it held a character nobody sees",
  gap: "it held a gap that pushes words out of sight",
  "no-source": "it named a file that is not in the commit it ran on",
  "no-commit": "the files of its commit could not be listed",
  known: "the project had the same one already, or a person had dismissed it",
  full: "the project held as many notes as it can",
  unchecked: "it could not be checked for the job's credentials",
  "store-unread": "the project's notes could not be read or written",
});

const answers = (n) => `${count(n)} ${n === 1 ? "standing answer" : "standing answers"}`;

/** What the run's record says it was told, as `[value, more]`: given, held back, did not fit, or why none. */
export function toldText(record) {
  const knowledge = record.knowledge;
  if (knowledge === undefined || knowledge === null) return ["none", typeof record.project !== "string" || record.project === "" ? TOLD_NOTHING_WORDS["no-project"] : neverInContainer(record) ? "it ended before anything was handed to it" : "its automation does not ask for it, or a run like this one is never told"];
  if (KNOWLEDGE_SKIPPED.includes(knowledge.skipped)) return ["none", TOLD_NOTHING_WORDS[knowledge.skipped]];
  const { given, stale, left } = knowledge;
  if (![given, stale, left].every(Number.isSafeInteger)) return ["not known", "its record does not say it in a form this console reads"];
  const more = [stale > 0 ? `${count(stale)} left out until a person agrees to ${stale === 1 ? "it" : "them"} again` : null, left > 0 ? `${count(left)} did not fit` : null].filter(Boolean).join(", ");
  if (given > 0) return [`${answers(given)} given`, more === "" ? null : more];
  return ["none given", more === "" ? "the project has no answer about this repository or folder" : more];
}

/** The run's `notes` as `[value, more]`, or null for a run that could propose none. The record holds one reason, the first. */
export function notesText(notes) {
  if (!Number.isSafeInteger(notes?.proposed) || !Number.isSafeInteger(notes?.kept)) return null;
  const why = NOTES_WHY.includes(notes.why) ? NOT_KEPT_WORDS[notes.why] : null;
  if (notes.proposed === 0) return ["none", why];
  const lost = notes.proposed - notes.kept;
  return [`${count(notes.proposed)} proposed, ${notes.kept === 0 ? "none" : count(notes.kept)} kept for a person`, lost === 0 || why === null ? null : `${lost === 1 ? "not kept" : "the first not kept"}: ${why}`];
}

/** What a record says is of the run's end: it never says what waits now, which a person may have settled since. The view a job proposed of its project as one line (issue #1328): closed words and ids of the record's `viewProposal`, never the view's own. */
export function viewProposalText(u) {
  const said = u.outcome === "proposed" ? "proposed for a person to adopt" : u.outcome === "unchanged" ? "the project had the same one already" : `refused (${u.reason}): ${nestedText("viewProposal.reason", u.reason)}${typeof u.field === "string" ? ` The field is ${u.field}.` : ""}`;
  return `${typeof u.view === "string" ? `${u.view}, ` : ""}project ${u.project}: ${said}`;
}

/** The rows for What it loaded. */
export function knowledgeRows(record) {
  const row = (icon, label, [value, more]) => ({ icon, label, value, more });
  const notes = notesText(record.notes);
  return [
    row("info", "Knowledge", toldText(record)),
    ...(notes === null ? [] : [row("comment", "Proposed notes", notes)]),
    ...(record.viewProposal ? [row("eye", "Proposed view", [viewProposalText(record.viewProposal), null])] : []),
  ];
}

/** Where an operator finds what it proposed: the project's own page. Null where nothing of it can wait there, or the project is not known. */
export function proposedLinks(record, operator) {
  if (!operator || typeof record.project !== "string" || record.project === "") return null;
  const id = record.project;
  const links = [record.notes?.kept > 0 ? html`<a class="link" href="${hrefOf("project-knowledge", { id })}#p-wkn-prop">The project's proposed notes</a>` : null, record.viewProposal?.outcome === "proposed" ? html`<a class="link" href="${hrefOf("project-views", { id })}">The project's proposed views</a>` : null].filter(Boolean);
  return links.length === 0 ? null : html`<p class="ld-foot"><span>${links.map((link, i) => html`${i > 0 ? " · " : null}${link}`)}</span></p>`;
}
