/**
 * What became of a run's work, in words (issue #1308): one wording for the run's page and the Outcomes list, so the two never say
 * different things of one run. PURE, over a run's record (`outcomeFactOf`) or a row of the report (`outcomesView`).
 *
 * WAYS TO NOT KNOW. An empty field is "not read yet" while a look is still to come (`pending`), and "not known" once none is.
 * `unknown` and `unreadable` were asked for and not told: "not known", "could not be read". None is a success, and none is nothing.
 */
import { workChecksText } from "../work-view.mjs";

export const NOT_READ_YET = "not read yet";
export const NOT_KNOWN = "not known";
/** An empty field, by whether a look is still to come. */
export const emptyText = (pending) => (pending ? NOT_READ_YET : NOT_KNOWN);
const empty = (v) => v === null || v === undefined;
/** `unknown` on a run's own record: a record starts with it, so before its first look it is not read yet, and after one it is not known. */
export const unknownText = (o, pending) => (o.looks?.length === 0 ? emptyText(pending) : NOT_KNOWN);
/** A run that ended well and left its branch as it was, wherever a run's end is said. */
export const NO_CHANGE_WORD = "Completed, no change";
export const CI_FILES_TEXT = "it changed CI or review files, so its checks are not independent of it";

/** Why a run's own page has no outcome to show, by what its read answered. */
export const OUTCOME_UNREAD_TEXT = "could not be read just now";
export const OUTCOME_NEWER_TEXT = "not known: a newer pi-dispatch than this console wrote it";
/** A run with no record of what became of its work, by its kind: a folder's, which has nothing to follow, one on a forge nobody follows yet, or a machine that did not follow it. */
const NOT_FOLLOWED = Object.freeze({ local: "not followed: a run on a folder opens no pull request", gitlab: "not followed yet on GitLab", azure: "not followed yet on Azure DevOps" });
export const notFollowedText = (kind) => (Object.hasOwn(NOT_FOLLOWED, kind ?? "") ? NOT_FOLLOWED[kind] : "not known: no record of what it delivered was kept");
/** What the run did to its own branch. */
export function outcomeChangeText(o, pending) {
  if (o.change === "none") return "none: it left its branch as it was";
  if (o.change === "pushed") return o.head === null ? "pushed" : `pushed, its head is ${o.head.slice(0, 7)}`;
  return unknownText(o, pending);
}
export const isMergedOutcome = (o) => o?.delivery === "merged" || o?.delivery === "moved";
/** Whether it was merged exactly as this run left it; null for a run with no pull request of its own. */
export function outcomeFirstPassText(o, pending) {
  if (isMergedOutcome(o)) return o.firstPass === true ? "yes: merged as this run left it" : o.firstPass === false ? "no: more was pushed before the merge" : NOT_KNOWN;
  if (o.delivery === "none") return null;
  if (o.delivery === "closed") return "no: it was closed without a merge";
  return o.delivery === "open" ? "not yet: it is told at the merge" : unknownText(o, pending);
}

/** The checks at the run's own head: `{ text, mark }`. */
export const outcomeChecksText = (checks, pending) => (empty(checks) ? { text: emptyText(pending), mark: null } : workChecksText(checks));
/** The review a second agent gave this head under a merge grant, or that there was none. Never a person's. */
export const OUTCOME_REVIEW_WORDS = Object.freeze({ approve: "approved", reject: "rejected", missing: "gave no verdict", none: "none" });
export const outcomeReviewText = (review, pending) => (empty(review) ? emptyText(pending) : OUTCOME_REVIEW_WORDS[review] ?? NOT_KNOWN);
/** What followed the merge. */
export const OUTCOME_AFTER_WORDS = Object.freeze({ watching: "still watched", stable: "stable", reverted: "reverted", "checks-failed": "its checks failed", unknown: NOT_KNOWN });
export const outcomeAfterText = (after, pending) => (empty(after) ? emptyText(pending) : OUTCOME_AFTER_WORDS[after] ?? NOT_KNOWN);

/** How a pull request ended, over all of its runs (`pull` of a row): merged as its first run left it, or after another push. */
export function pullText(pull) {
  const by = pull.mergedBy === "grant" ? ", by the merge grant" : "";
  if (pull.delivery === "merged") return `merged${pull.firstPass === true ? " as its first run left it" : pull.firstPass === false ? " after another push" : ""}${by}`;
  if (pull.delivery === "open") return pull.unread ? "open when last read" : "open";
  return pull.delivery === "closed" ? "closed, not merged" : NOT_KNOWN;
}
