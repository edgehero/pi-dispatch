/**
 * What the console says of a follow-up (issue #1309 part 3, `REQ-FOLLOW-UPS`) in the WorkBoard card's words (issue #1357): a
 * job's own pull request went red, and the work goes back to the job, a few times at most, and then to a person. From closed
 * words and numbers alone, a running job's own (`activeFollowUpOf`) or the lane facts' (`followUp`), so every role reads them
 * and no check is ever named. Pure text: who draws it escapes it.
 */
import { FOLLOW_UP_CAUSES } from "@edgehero/pi-dispatch/follow-up";

const tries = (f) => Number.isSafeInteger(f?.try) && Number.isSafeInteger(f?.of) && f.try >= 1 && f.of >= 1;

/**
 * A running job's follow-up from its data, `{ cause, try, of, checks }`, or null for a job that is none: what it went back
 * for, which try of how many, and how many failed checks it was sent for. Never their names, links or notes, which are the
 * words of whoever wrote the workflow.
 */
export function activeFollowUpOf(value) {
  if (value === null || typeof value !== "object" || !FOLLOW_UP_CAUSES.includes(value.cause) || !tries(value)) return null;
  return { cause: value.cause, try: value.try, of: value.of, checks: Array.isArray(value.checks) ? value.checks.length : 0 };
}

/** The id of a follow-up's job, as the worker makes it (`followUpDeliveryId`): a waiting one is known by it, its data unread. */
export const isFollowUpJobId = (id) => typeof id === "string" && /(?:^|-)follow-up-[0-9a-f]{32}(?:\.r[0-9]+)?$/.test(id);

/** `follow-up 1 of 3`, or null where the try is not known (the facts of an earlier worker). */
export const followUpTryText = (f) => (tries(f) ? `follow-up ${f.try} of ${f.of}` : null);

/** What went wrong, as the thing it goes back for: `2 failed checks on PR #167`, `a conflict on PR #167`. */
export function followUpProblemText({ cause, checks = null, pr = null } = {}) {
  const on = pr === null ? "" : ` on ${pr}`;
  if (cause === "conflict") return `a conflict${on}`;
  return `${Number.isSafeInteger(checks) && checks > 0 ? `${checks} failed ${checks === 1 ? "check" : "checks"}` : "failed checks"}${on}`;
}

/** What a running follow-up does: `Fixing 2 failed checks on PR #167`. */
export const followUpDoingText = (what) => `${what.cause === "conflict" ? "Resolving" : "Fixing"} ${followUpProblemText(what)}`;

/**
 * When a held one goes: the rest of "Goes back to pi for ...", by the state the last look left; none where its own job says
 * it. The board says one only where no job of the task runs or waits, so what a look left as `busy` is over, and the next
 * look, every 5 minutes, sends it.
 */
const HELD_UNTIL = Object.freeze({
  "checks-pending": "once its other checks end",
  asked: "once its question is answered",
  paused: "once dispatch is resumed",
  unread: "once the forge answers",
  busy: "in a few minutes",
});

/** Where a red pull request goes next while a follow-up waits: `Goes back to pi for 2 failed checks on PR #167, once ...`. */
export const followUpWaitText = (what, why, until = null) => {
  const when = until ?? (Object.hasOwn(HELD_UNTIL, why ?? "") ? HELD_UNTIL[why] : null);
  return `Goes back to pi for ${followUpProblemText(what)}${when === null ? "" : `, ${when}`}`;
};

/** Why none goes back (`followUp.word` `stopped` and `unable`), by the state's own reason. */
const STOPPED = Object.freeze({
  "follow-up-cap": "It had every follow-up it gets, and is still red.",
  "follow-up-repeat": "pi went back for this same failure before, and the same one is never sent twice.",
  "follow-up-item-spend": "One more try would pass what its trigger may spend on this task.",
  "follow-up-head-taken": "Someone else pushed to the branch after pi, so the work is theirs.",
  person: "A person stopped its follow-ups.",
});
const UNABLE = Object.freeze({
  draft: "Its pull request is a draft, and no follow-up goes to one.",
  "push-unread": "Who pushed to it last is not known, so no follow-up goes.",
  "author-not-writer": "Its issue's author may not write to the repository, so no follow-up goes.",
  "author-unread": "Whether its issue's author may write is not known, so no follow-up goes.",
  "labels-changed": "Its issue's labels no longer fit the trigger, so no follow-up goes.",
  "too-many-checks": "It has more checks than one read holds, so no follow-up goes.",
});

/**
 * Why a red pull request is a person's and goes back to no job, one sentence, or null where follow-ups have nothing to say of
 * it (off, or not pi's own pull request).
 */
export function followUpWhyText(f) {
  if (f === null || typeof f !== "object") return null;
  const said = (words) => (Object.hasOwn(words, f.why ?? "") ? words[f.why] : null);
  if (f.word === "stopped") return said(STOPPED) ?? "Its follow-ups stopped.";
  if (f.word === "unable") return said(UNABLE) ?? "No follow-up can go.";
  if (f.word === "would" || f.word === "would-stop") {
    const where = f.why === "forge-not-measured" ? "Follow-ups are recorded on this forge and not sent yet" : "Its follow-ups are in shadow, recorded and not sent";
    return f.word === "would" ? `${where}: one would go back to pi now.` : `${where}: by now a person would have it.`;
  }
  return null;
}

/**
 * Where an item's follow-ups stand, as one fact beside its pull request: `1 of 3, running`, `2 of 3, waits`, `stopped`,
 * `in shadow, none sent`; null for an item none was ever due on. `f` is `workFollowUps`' form of the record's, `running` a
 * running job's own.
 */
export function followUpFactText(f, running = null) {
  const of = (x) => (tries(x) ? `${x.try} of ${x.of}` : "one");
  if (running !== null) return `${of(running)}, running`;
  if (f === null || typeof f !== "object") return null;
  if (f.word === "held") return `${of(f)}, ${f.why === "in-flight" ? "sent" : "waits"}`;
  if (f.word === "stopped") return "stopped";
  if (f.word === "unable") return "none can go";
  if (f.word === "would" || f.word === "would-stop") return "in shadow, none sent";
  return Number.isSafeInteger(f.sent) && f.sent > 0 ? `${f.sent} sent` : Number.isSafeInteger(f.wouldSend) && f.wouldSend > 0 ? "in shadow, none sent" : null;
}
