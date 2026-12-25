/** What more than one page of a project says of it: its title, its line of description, its worst run and why a count in line is a floor. */
import { OUTCOME_KEY_WORDS, REASON_HELD_SHORT, reasonWords, shortSentence } from "../../words.mjs";
import { waitingFloor } from "./common.mjs";

/**
 * Why the project's in-line count is a floor, from the marks its view carries (issue #1037, `inLineMarks`: the
 * waiting read's own), in the words every reader of the waiting set shares; null over a read that is whole.
 */
export const inLineFloor = (runs) => (runs?.inLineMarks !== null && typeof runs?.inLineMarks === "object" ? waitingFloor({ rows: [], ...runs.inLineMarks }) : null);
export const projectTitle = (view) => view?.project?.name || view?.id || "Project";
// One word per case (issue #988): under the title of a project whose file was read and is refused, the word its card
// says, where both said "could not be read" beside "does not load".
export const projectDescription = (view) => view?.state === "ready" ? `${view.members.length} member${view.members.length === 1 ? "" : "s"}; id ${view.id}${view.file ? ` in ${view.file}` : ""}.` : /does not load/.test(String(view?.problem ?? "")) ? "Project configuration does not load." : "Project configuration could not be read.";

/** The worst run of a project's last 24 hours, its outcome's word and why it ended so in a few words; `worst` null where none ran. */
export function worstRunOf(r) {
  const worst = r.worst;
  const word = OUTCOME_KEY_WORDS[worst?.outcome];
  const reason = reasonWords(worst?.reason);
  // Some catalog entries first explain the setting, then name its failing prerequisite. Keep that cause in a KPI.
  const cause = reason.known ? reason.sentence.match(/, and (.+?), so /)?.[1] : null;
  const brief = cause ? shortSentence(cause) : reason.short;
  return { worst, word, short: reason.known ? brief.charAt(0).toLowerCase() + brief.slice(1) : worst?.reasonHeld === true ? REASON_HELD_SHORT : "no reason is published" };
}
