/**
 * What a page of Settings, or an automation's History, says of a deployment file that could not be drawn (issues #712, #988). The cards
 * of the old Configuration screen that stood here are Settings' own now (`settings.mjs`, issue #1362).
 */
import { DOCTOR_FILE_CHECKS, doctorQuote } from "../../doctor-view.mjs";
import { ageText } from "./common.mjs";

/**
 * Why a file does not load, as one sentence: the newest published doctor check about that file where one was published
 * (issue #712, `doctorQuote`), naming the host and its age, else the pointer to run doctor. Never the parser's own
 * message, which names this host's path; a published label had its paths cut before it left the host that wrote it.
 */
function doctorReason(s, what) {
  const id = DOCTOR_FILE_CHECKS[what];
  const q = id ? doctorQuote(s, id) : null;
  if (!q)
    return `The ${what} does not load; run pi-dispatch doctor for the reason.`;
  const where = q.own
    ? `on this host (${q.host}, ${ageText(q.ageMs)} ago)`
    : `on ${q.host} (its own copy of the file, ${ageText(q.ageMs)} ago)`;
  return `The ${what} does not load. pi-dispatch doctor ${where} says: ${q.label}${q.fix ? `. Fix: ${q.fix}` : ""}`;
}

/**
 * A settings overlay nobody could read, as its own sentence (issue #988): the settings reader folds a file it could not
 * read into `invalid`, and "does not load" is the word for a file that was read and is refused. Null for any other
 * view.
 */
const settingsUnreadable = (v) => {
  const code = /^settings file unreadable(?: \((E[A-Z0-9]{1,20})\))?/.exec(String(v?.unreadable ?? v?.invalid ?? ""));
  return code === null ? null : `The settings overlay cannot be read${code[1] ? ` (${code[1]})` : ""}.`;
};

/** A file view's trouble as one sentence (no parser message: it names the host's path), or null when it loaded. */
export function fileTrouble(v, what, s = null) {
  if (!v) return `The ${what} could not be read.`;
  if (v.unset) return `No ${what} is configured.`;
  if (v.missing) return `The ${what} does not exist.`;
  if (v.invalid) return doctorReason(s, what);
  // An agent's copy holds only that the read failed (`agentReadProjection`), so there is no code to name, and REJECTED is printing what it holds: "(true)".
  if (v.unreadable)
    return `The ${what} cannot be read${typeof v.unreadable === "string" ? ` (${v.unreadable})` : ""}.`;
  return null;
}

/** The settings overlay's trouble, or null: one that is not there holds no setting, and that is its answer. */
export const settingsTrouble = (v, s = null) => (v?.unset || v?.missing ? null : settingsUnreadable(v) ?? fileTrouble(v, "settings overlay", s));

/** The sentence for a file this page can draw and the worker's own parser refuses, or null where it does not (`readTriggers`' `doesNotLoad`). */
export const fileRefused = (v, what, s = null) => (v?.doesNotLoad === true ? doctorReason(s, what) : null);
