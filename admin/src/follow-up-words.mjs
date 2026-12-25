/**
 * What the console says of a follow-up (issue #1309 part 3, `REQ-FOLLOW-UPS`) in the WorkBoard card's words (issue #1357): a
 * job's own pull request went red, and the work goes back to the job, a few times at most, and then to a person. From closed
 * words and numbers alone, a running job's own (`activeFollowUpOf`) or the lane facts' (`followUp`), so every role reads them
 * and no check is ever named. Pure text: who draws it escapes it.
 */
import { FOLLOW_UPS_KEPT, FOLLOW_UP_CAUSES, FOLLOW_UP_JOB_CAUSES, FOLLOW_UP_STOPS, FOLLOW_UP_STOP_WORDS, FOLLOW_UP_TRIES, TASK_ENDED, TASK_END_ROUNDS, TASK_END_STOPS } from "@edgehero/pi-dispatch/follow-up";
import { formatMicros } from "@edgehero/pi-dispatch/money";

const tries = (f) => Number.isSafeInteger(f?.try) && Number.isSafeInteger(f?.of) && f.try >= 1 && f.of >= 1;

/**
 * A running job's follow-up from its data, `{ cause, try, of, checks, end? }`, or null for a job that is none: what it went back
 * for, which round of how many, how many failed checks it was sent for, and how a person ended the task where it is the last one. Never their names, links or notes, which are the
 * words of whoever wrote the workflow.
 */
export function activeFollowUpOf(value) {
  if (value === null || typeof value !== "object" || !FOLLOW_UP_JOB_CAUSES.includes(value.cause) || !tries(value)) return null;
  // Issue #1310: a review's follow-up says how many findings it went back with, never a key or a line of them.
  return { cause: value.cause, try: value.try, of: value.of, checks: Array.isArray(value.checks) ? value.checks.length : 0, ...(value.cause === "review" && { findings: Array.isArray(value.findings) ? value.findings.length : 0 }), ...(TASK_END_ROUNDS.includes(value.end) && { end: value.end }) };
}

/** The id of a follow-up's job, as the worker makes it (`followUpDeliveryId`): a waiting one is known by it, its data unread. */
export const isFollowUpJobId = (id) => typeof id === "string" && /(?:^|-)follow-up-[0-9a-f]{32}(?:\.r[0-9]+)?$/.test(id);

/** Whether this round is past the ones the automation allows: a person asked for it, and no count of rounds is true of it. */
const asked = (f) => f.try > f.of;
const ONCE_MORE = "once more, as a person asked";
/** Whether it is the round a person ended the task with (issue #1568), from a job's own data or from the lane facts. */
const isLast = (f) => TASK_END_ROUNDS.includes(typeof f?.end === "string" ? f.end : f?.end?.choice);
const LAST_ROUND = "the last round";
/** `round 1 of 3`, or null where it is not known (the facts of an earlier worker). */
export const followUpTryText = (f) => (isLast(f) ? LAST_ROUND : !tries(f) ? null : asked(f) ? ONCE_MORE : `round ${f.try} of ${f.of}`);
/** The same within a sentence. */
export const followUpNthText = (f) => followUpTryText(f) ?? "round 1 of 3";

/**
 * What went wrong, as the thing it goes back for: `2 failed checks on PR #167`, `a conflict on PR #167`, and since issue #1310 a review's
 * `3 findings on PR #167` (`findings` how many, where it is known).
 */
export function followUpProblemText({ cause, checks = null, findings = null, pr = null } = {}) {
  const on = pr === null ? "" : ` on ${pr}`;
  if (cause === "conflict") return `a conflict${on}`;
  if (cause === "review") return `${Number.isSafeInteger(findings) && findings > 0 ? `${findings} ${findings === 1 ? "finding" : "findings"}` : "a review's findings"}${on}`;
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
  "on-hold": "once its To do is reported",
  paused: "once dispatch is resumed",
  unread: "once the forge answers",
  busy: "in a few minutes",
  "machine-away": "once the machine it was placed on runs again",
});

/** What a follow-up waits for whose machine is gone (issue #1321), by that machine's name where the look said it. */
export const followUpMachineText = (f) => (f?.why === "machine-away" && typeof f.machine === "string" ? `once ${f.machine} runs again` : null);
/** Whether it stopped because its machine did not come back: the failure was never sent, so no words of a repeat fit it. */
const machineLost = (f) => f?.why === "follow-up-repeat" && typeof f.machine === "string";

/** Where a red pull request goes next while a follow-up waits: `Goes back to pi for 2 failed checks on PR #167, once ...`. */
export const followUpWaitText = (what, why, until = null) => {
  const when = until ?? (Object.hasOwn(HELD_UNTIL, why ?? "") ? HELD_UNTIL[why] : null);
  return `Goes back to pi for ${followUpProblemText(what)}${when === null ? "" : `, ${when}`}`;
};

/**
 * Why the follow-ups of a task stopped, by the worker's one list (`FOLLOW_UP_STOP_WORDS`), or null for any other state. One that had
 * the most runs a task ever gets stopped at no number of rounds, so it has words of its own (`followUpAtMost`).
 */
export function followUpStopWhyText(f) {
  if (f?.word !== "stopped" || !Object.hasOwn(FOLLOW_UP_STOP_WORDS, f.why ?? "")) return null;
  if (followUpAtMost(f)) return "One task gets no more runs than this, those refused at their pickup included.";
  if (noneUsed(f)) return "It had more runs than pi keeps of one task, so none goes by itself any more.";
  if (machineLost(f)) return "Its machine did not run for an hour. A round goes to another one only if a person asks.";
  const words = f.cause === "conflict" || f.cause === "review" ? FOLLOW_UP_STOP_WORDS[f.why][f.cause] ?? FOLLOW_UP_STOP_WORDS[f.why] : FOLLOW_UP_STOP_WORDS[f.why];
  // After as many as it had: its automation may allow more by now, and what a person asked for is not one of them.
  const used = usedOf(f);
  return `${words.lead(Number.isSafeInteger(f.of) ? Math.min(used ?? f.of, f.of) : FOLLOW_UP_TRIES)}${words.rest}`;
}
/** The same as a card's "Why you" says it, the part of a sentence: `the same checks fail again: the same failures are never sent twice`. */
export function followUpWhyYouText(f) {
  const why = followUpStopWhyText(f);
  return why === null ? null : `${why.charAt(0).toLowerCase()}${why.slice(1).replace(/\.$/, "").replace(/\. (.)/, (_, c) => `: ${c.toLowerCase()}`)}`;
}
/** How many rounds were used, one a person asked for among them: a look counts the next one. Null where that is not known. */
const usedOf = (f) => (tries(f) ? f.try - 1 : null);
const triesText = (n) => `${n} ${n === 1 ? "round" : "rounds"}`;
/** Whether it stopped at the most runs one task ever gets (`followUpNumbers`) and not at its rounds, which may be fewer. */
const followUpAtMost = (f) => f.why === "follow-up-cap" && f.full === true;
/** Whether it stopped with no round used: its runs are more than its record holds, so what was sent is no longer known whole. */
const noneUsed = (f) => f.why === "follow-up-cap" && usedOf(f) === 0;
const PERSON_STOPPED = "A person stopped its follow-ups.";
/** Why none can go (`followUp.word` `unable`), by the state's own reason. */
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
  if (f.word === "stopped" && f.why === TASK_ENDED) return followUpEndText(f.end);
  if (f.word === "stopped") return f.why === "person" ? PERSON_STOPPED : followUpStopWhyText(f) ?? "Its follow-ups stopped.";
  if (f.word === "unable") return said(UNABLE) ?? "No follow-up can go.";
  if (f.word === "would" || f.word === "would-stop") {
    const where = f.why === "forge-not-measured" ? "Follow-ups are recorded on this forge and not sent yet" : "Its follow-ups are in shadow, recorded and not sent";
    return f.word === "would" ? `${where}: one would go back to pi now.` : `${where}: by now a person would have it.`;
  }
  return null;
}

/**
 * What stopped, first (issue #1309, the WorkNeedsYou card's "Stopped: PR #538 is still red after 3 rounds."), from the state's own
 * reason. `pr` is the pull request's label for who may read one, null for "its pull request".
 */
export function followUpStoppedText(f, { pr = null, findings = null } = {}) {
  const it = pr ?? "its pull request";
  const conflict = f.cause === "conflict";
  if (machineLost(f)) return `Stopped: its last round was placed on ${f.machine}, which did not come back, and never ran.`;
  // Issue #1310: the same keys at the next head, which are never sent twice.
  if (f.cause === "review" && f.why === "follow-up-repeat") return `Stopped: the reviewer found the same ${Number.isSafeInteger(findings) && findings > 0 ? `${findings} ${findings === 1 ? "thing" : "things"}` : "things"} again on ${it}.`;
  if (followUpAtMost(f)) return "Stopped: this task had the most runs one task ever gets.";
  if (noneUsed(f)) return "Stopped: this task had more runs than pi goes on from by itself.";
  const used = usedOf(f);
  if (f.cause === "review" && f.why === "follow-up-cap") return `Stopped: the reviewer still finds ${Number.isSafeInteger(findings) && findings > 0 ? `${findings} ${findings === 1 ? "thing" : "things"}` : "things"} on ${it} after ${used === null ? "its last round" : triesText(used)}.`;
  if (f.why === "follow-up-cap") return `Stopped: ${it} ${conflict ? "still does not merge" : "is still red"} after ${used === null ? "its last round" : triesText(used)}.`;
  if (f.why === "follow-up-repeat") return `Stopped: ${it} ${conflict ? "still does not merge into the same commit" : "failed the same checks again"}.`;
  if (f.why === "follow-up-item-spend") return "Stopped: one more round would pass what this task may cost.";
  return `Stopped: someone else pushed to ${it}.`;
}
/** Whether a person is asked how the task should end (issue #1568, `mayEndTask`'s rule over what a page holds): once, where its rounds ended. */
export const followUpAsksEnd = (f) => f?.word === "stopped" && TASK_END_STOPS.includes(f.why) && !isAsked(f) && (f.end ?? null) === null;
/** Whether its last round is over, or its close was refused, with something still wrong: a person merges it or closes it, and nobody asks. */
export const followUpEndLeft = (f) => f?.word === "stopped" && f.why === TASK_ENDED && (isLast(f) || f.end?.refused !== undefined);
/** Whether a person asked for a round that no look has answered yet (its instant). */
export const isAsked = (f) => Number.isSafeInteger(f?.asked);

/** What is left of a task whose last round is over, or that the forge did not close: the lead of its Needs you item. */
export function followUpLeftText(f, { pr = null, checks = null, findings = null, forge = "The forge" } = {}) {
  if (f.end?.refused !== undefined) return `${forge} did not close it${f.end.refused > 0 ? ` (${f.end.refused})` : " and never said why"}: close it there, or ask again.`;
  const it = pr ?? "its pull request";
  if (f.cause === "conflict") return `Its last round is over, and ${it} still does not merge.`;
  const n = f.cause === "review" ? findings : checks;
  return `Its last round is over: ${followUpProblemText({ cause: f.cause, checks, findings })} ${n === 1 ? "is" : "are"} left${pr === null ? "" : ` on ${pr}`}.`;
}
/** What comes of a task a person ended, one sentence, where nothing of it is left to say here. */
export function followUpEndText(end) {
  if (end?.choice === "merge") return end.done === true ? "It merges as it is. What its last review left became issues of their own." : "It merges as it is. What its last review left becomes issues at the next look.";
  if (end?.choice === "close") return end.done === true ? "pi-dispatch closed its pull request and its issue." : "pi-dispatch closes its pull request and its issue at the next look.";
  return "Its last round is over, and nothing goes back to pi any more.";
}
/** What a round costs a person to know before they agree to it: that nothing sends it but their asking, past the rounds or past a failure sent before. */
export function followUpPastText(f, maxTries) {
  const used = usedOf(f);
  return used !== null && used < maxTries ? `It stopped after ${triesText(used)}, so it goes once more only because a person asks` : `It had the ${triesText(maxTries)} its automation allows, so it goes once more only because a person asks`;
}

export const lowerFirst = (text) => `${text.charAt(0).toLowerCase()}${text.slice(1)}`;
/** Why nothing starts from an item as the last look left it, the part of a sentence: `FOLLOW_AGAIN_NONE` beside `UNABLE`. */
const FOLLOW_AGAIN_WHY = Object.freeze({
  "no-own-pull-request": "it has no pull request that a job of its automation opened",
  "pull-request-merged": "its pull request merged, and no look has found another one",
  "pull-request-closed": "its pull request is closed, and no look has found another one",
  "item-closed": "its issue is closed, and a closed issue gets no follow-up",
  "head-moved": "the forge's page of its pull request showed another commit than pi's last run left: someone pushed, or that page was behind its branch",
});
/** The same for a stop. One written down before holds until a run that someone asks for ends, whatever its own reason would say by now. */
const STOP_HELD = Object.freeze({ "follow-up-cap": null, "follow-up-repeat": "because a failure that was sent came back", "follow-up-item-spend": "at the task's limit", "follow-up-head-taken": "after someone else pushed to its branch" });
const STOP_NOW = Object.freeze({ [TASK_ENDED]: "a person said already how this task ends", "follow-up-repeat": "a failure that was sent came back, and one is never sent twice", "follow-up-item-spend": "one more round would pass what this task may cost" });
function stopPart(stop, held, full) {
  const used = usedOf(stop);
  if (stop.why === "follow-up-cap" && used !== null && used >= stop.of) return `its ${triesText(stop.of)} ${stop.of === 1 ? "is" : "are"} used`;
  if (held) return `it stopped ${STOP_HELD[stop.why] ?? (used ? `after ${triesText(used)}` : "before this")}, which holds until a run that someone asks for, or that the roadmap starts, ends`;
  if (stop.why === "follow-up-cap") return full ? "it had the most runs one task ever gets" : "it had more runs than pi keeps of one task";
  return STOP_NOW[stop.why];
}
const AGAIN = "once a look at its pull request finds nothing in the way";
/** What the last look could not tell of a pull request (`followUpUntold`), the part of a sentence, or null where it told all of it. */
const UNTOLD = Object.freeze({
  "pull-request": "its pull request could not be read", owner: "whose its pull request is could not be read", checks: "its checks could not be read",
  conflict: "nobody could say whether its pull request merges", base: "its pull request did not merge, and the commit it does not merge into could not be read",
});
export const followUpUntoldText = (unread) => (unread.length === 0 ? null : `at the last look ${unread.map((what) => UNTOLD[what]).join(", and ")}`);
/**
 * The first of the two sentences before a Follow it again is confirmed: what stands now, by the worker's own rule (`followAgainNow`), true
 * in every state since it says what it stands on, the last look, a queue or a file, and where that was not read. What others do next it
 * never promises: not that a look comes, and not what the next failure starts. `on` is what the
 * automation goes back for, `full` whether the task had the most runs one gets, `live` why its trigger sends none, or is not known.
 */
export function followAgainNowText(now, { on = [], full = false, live = null } = {}) {
  if (now.word === "running") return "A follow-up is under way now";
  if (now.word === "waiting") return "One waits in line, and goes on if it still may as it is picked up";
  if (now.word === "other-waiting") return "Another automation's follow-up waits in line and may go on";
  if (now.word === "jobs-unread") return "Whether a follow-up of this task waits in line or runs could not be read";
  if (now.word === "off") return live.unread ? `What starts from this is not known: ${live.text}` : `Nothing starts from this as things stand: ${live.text}`;
  if (now.word === "not-looked-at") return "What stands now is not known: no look at its pull request came since its last run ended";
  if (now.word === "unread") return `What stands now is not known: ${followUpUntoldText(now.unread)}`;
  if (now.word === "sends") return `${now.cause === "conflict" ? "Its conflict goes" : "Its failed checks go"} back to pi ${AGAIN}`;
  if (now.word === "sends-after-checks") return `Some of its checks still ran at the last look. What failed goes back to pi ${AGAIN}`;
  if (now.word === "next") return `Nothing its automation goes back for was wrong at the last look. A new ${on.length > 1 ? "failure" : on[0] === "conflict" ? "conflict" : "failed check"} may go back to pi while the last push is pi's own`;
  const why = now.stop !== null ? stopPart(now.stop, now.held, full) : FOLLOW_AGAIN_WHY[now.why] ?? lowerFirst(UNABLE[now.why]).replace(/\.$/, "");
  return `Nothing starts from this as things stood at the last look: ${why}`;
}

/** What a task cost over its follow-ups: `$1.86 of its $3.00 limit, over 3 follow-ups`, or null where its cost is not known. */
export function followUpSpentText(f, spentMicros, creditMicros = 0) {
  if (!Number.isSafeInteger(spentMicros)) return null;
  const of = Number.isSafeInteger(f?.limit) ? ` of its ${usd(f.limit)} limit` : "";
  // Issue #1606: the limit is of what is billed, so what a plan's included credit paid stands after it, never in it.
  const credit = Number.isSafeInteger(creditMicros) && creditMicros > 0 ? `, and ${usd(creditMicros)} of included credit` : "";
  return `${usd(spentMicros)}${of}${credit}${Number.isSafeInteger(f?.ran) && f.ran > 0 ? `, over ${f.ran} ${f.ran === 1 ? "follow-up" : "follow-ups"}` : ""}`;
}

/** What sends this task back to pi once it stopped, each stop's own: for a person who reads that nothing goes by itself. */
export function followUpStartsText(f) {
  if (f?.why === "follow-up-head-taken") return "A comment or the label hands the branch back to pi";
  if (f?.why === "follow-up-item-spend") return "A comment or the label asks for a run, and pi follows it again only once its automation allows more for one task";
  return "A comment or the label asks for a run";
}
/** What Stop following does, where nothing goes back by itself as it is. */
export const STOP_FOLLOWING_DOES = "nothing is sent back for this task until you take that back";

/**
 * What went wrong on a task's pull request while a person is asked (issue #1309): its failed checks, a conflict or both, in numbers
 * alone, or null. The question holds any follow-up, so this says what waits behind the answer.
 */
export function meanwhileText(card) {
  if (card?.pr?.state !== "open") return null;
  const c = card.checks;
  const total = [c?.passed, c?.failed, c?.pending].every(Number.isSafeInteger) ? c.passed + c.failed + c.pending : null;
  const red = c?.state === "failed" ? (total === null ? "a check failed" : `${c.failed} of ${total} checks failed`) : null;
  if (card.mergeable !== "conflict") return red === null ? null : `Meanwhile ${red} on its pull request.`;
  return red === null ? "Meanwhile its pull request no longer merges cleanly." : `Meanwhile ${red} on its pull request, and it no longer merges cleanly.`;
}

/**
 * Where an item's follow-ups stand, as one fact beside its pull request: `1 of 3, running`, `2 of 3, waits`, `stopped`,
 * `in shadow, none sent`; null for an item none was ever due on. `f` is `workFollowUps`' form of the record's, `running` a
 * running job's own.
 */
export function followUpFactText(f, running = null) {
  const of = (x) => (isLast(x) ? "the last round" : !tries(x) ? "one" : asked(x) ? "once more" : `${x.try} of ${x.of}`);
  if (running !== null) return `${of(running)}, running`;
  if (f === null || typeof f !== "object") return null;
  if (f.word === "held") return `${of(f)}, ${f.why === "in-flight" ? "sent" : "waits"}`;
  if (isAsked(f)) return isLast(f) ? "the last round, asked for" : "one more asked for";
  if (f.word === "stopped" && f.why === TASK_ENDED) return isLast(f) ? "ended after its last round" : f.end?.choice === "close" ? "ended: to be closed" : "ended: merges as it is";
  if (f.word === "stopped") return "stopped";
  if (f.word === "unable") return "none can go";
  if (f.word === "would" || f.word === "would-stop") return "in shadow, none sent";
  return Number.isSafeInteger(f.sent) && f.sent > 0 ? `${f.sent} sent` : Number.isSafeInteger(f.wouldSend) && f.wouldSend > 0 ? "in shadow, none sent" : null;
}

// ---- an automation's settings (the WorkAutomation and WorkAutomationEdit cards) ----------------------------------------------

const both = (on) => FOLLOW_UP_CAUSES.every((cause) => on.includes(cause));
const usd = (micros) => `$${formatMicros(micros)}`;

/** What they go back for: `failed checks and merge conflicts`, or the one of them. */
export const followUpCausesText = (on) => (both(on) ? "failed checks and merge conflicts" : on.includes("checks") ? "failed checks" : "merge conflicts");
/** `3 rounds a task`. */
export const followUpTriesText = (n) => `${n} ${n === 1 ? "round" : "rounds"} a task`;

/** Whose limit caps each one, after the amount: the smallest of the three that are set (`followUpSettingsOf`). */
const EACH_FROM = Object.freeze({ own: "", automation: ", the automation's limit", deployment: ", this deployment's limit" });
/** What each may cost: `$2.00, the automation's limit`, or that nothing bounds it, or that this deployment's limit is not known. */
export function followUpEachText(each) {
  if (each.unread) return "not known: this deployment's limit could not be read";
  return each.micros === null ? "no limit" : `${usd(each.micros)}${EACH_FROM[each.from] ?? ""}`;
}
/** What one task may cost in all; with no limit, the one bound there is: how many follow-ups an item ever gets. */
export const followUpItemText = (micros) => (micros === null ? `no limit, at most ${FOLLOW_UPS_KEPT} runs` : usd(micros));

/**
 * What every sum of rounds says with it: a job has a second start for a crash of its host, and its limit holds for each start, so the
 * sum is not the most there is.
 */
export const FOLLOW_UP_CRASH_TEXT = "A start lost to a crash may cost that again.";
/** The most `maxTries` of them come to on one pull request, under the task's own limit where that is less. */
const mostMicros = ({ each, maxTries, itemMicros }) => Math.min(each.micros * maxTries, itemMicros ?? Number.POSITIVE_INFINITY);

/**
 * What follow-ups that are on mean for a person who never opened a form (the WorkAutomation card): paid runs nobody starts, how many
 * of them, and what they come to at most. Null where none starts.
 */
export function followUpMostText(settings) {
  if (settings.mode !== "on" || !settings.fits) return null;
  const { each, maxTries } = settings;
  const runs = `at most ${maxTries} ${maxTries === 1 ? "run" : "runs"} a pull request`;
  const lead = "Each is a paid run that starts by itself:";
  if (each.unread) return `${lead} ${runs}, at a cost not known.`;
  if (each.micros === null) return `${lead} ${runs}, and nothing limits what one may cost.`;
  return `${lead} ${runs}, ${usd(mostMicros(settings))} in all. ${FOLLOW_UP_CRASH_TEXT}`;
}

/** Why settings that say on start none: a task's limit under what one round is counted at; null where one fits. */
export function followUpNoneFitsText(settings) {
  if (settings?.fits === undefined || settings.itemMicros === null) return null;
  const item = `one task may cost ${usd(settings.itemMicros)} in all`;
  // Exactly one round: it fits a task that cost nothing, and the run that opened the pull request is one that did.
  if (settings.fits) return settings.itemMicros === settings.counted.micros ? `None will start once a task cost anything: ${item}, and one round is counted at all of it.` : null;
  if (settings.counted.micros === null) return `None will start: ${item}, and neither they nor the automation says what one run may cost.`;
  return `None will start: ${item}, and one round is counted at ${usd(settings.counted.micros)}${EACH_FROM[settings.counted.from] ?? ""}.`;
}
/** What a Confirm of a Follow it again says where either of its two sentences is another one by now. */
export const FOLLOW_AGAIN_MOVED = "what stands now, or what each follow-up may cost, changed since this preview, so nothing was written; preview it again";
/** What a Confirm says where the cost its preview named is not what it would be now. */
export const FOLLOW_UP_COST_MOVED = "what each follow-up may cost changed since this preview, so nothing was written; preview it again";
/** What turning them off does not stop, in a preview. */
export const FOLLOW_UP_GOES_ON_TEXT = "a follow-up that runs now goes on; one that waits in line ends when it is picked up, free";
/** The same once they are off, in the banner's small line: how many go on, nothing where none runs, and that it is not known. */
export function followUpsGoOnText(running) {
  if (running === 0) return null;
  if (running === null) return "Whether a follow-up runs now could not be read; one that does goes on.";
  return running === 1 ? "The 1 follow-up that runs now goes on." : `The ${running} follow-ups that run now go on.`;
}

/**
 * What turning them on, or raising a limit, may cost, for the preview: each job's reserve, then the most a pull request and a
 * task can come to. With no cap anywhere it says that nothing bounds one, which is the thing to know before a Confirm.
 */
export function followUpCostText({ each, maxTries, itemMicros }) {
  const task = itemMicros === null ? ` No limit for one task, at most ${FOLLOW_UPS_KEPT} runs.` : ` One task stops at ${usd(itemMicros)}.`;
  if (each.unread) return `Each holds 1 job slot. What it may cost is not known: this deployment's limit could not be read.${task}`;
  if (each.micros === null) return `Each holds 1 job slot, and nothing limits what one may cost: no limit is set here, on the automation or for this deployment. At most ${followUpTriesText(maxTries)}.${task}`;
  return `Each holds 1 job slot and up to ${usd(each.micros)} before its first token, in each dollar window that applies: at most ${usd(mostMicros({ each, maxTries, itemMicros }))} for ${followUpTriesText(maxTries)}. ${FOLLOW_UP_CRASH_TEXT}${task}`;
}

/**
 * The second of the two sentences of a Follow it again, in one form in every state: what each may cost from now on and all of them. Null
 * `each` where the automation is not known, which `why` then says. One that runs already (`runs`) is past the task's limit if that was
 * lowered since, and costs what it may all the same.
 */
export function followAgainCostText({ each, maxTries, itemMicros, runs = false }, why = null) {
  if (each === null) return `What each follow-up may cost from now on is not known: ${why}`;
  if (each.unread) return "What each follow-up may cost from now on is not known: this deployment's limit could not be read";
  if (each.micros === null) return `Nothing limits what each follow-up may cost from now on, at most ${followUpTriesText(maxTries)}: no limit is set here, on the automation or for this deployment`;
  const most = Math.max(mostMicros({ each, maxTries, itemMicros }), runs ? each.micros : 0);
  return `Each follow-up may cost up to ${usd(each.micros)} from now on, at most ${usd(most)} in all for one task. ${FOLLOW_UP_CRASH_TEXT}`;
}

/** `2 for failed checks, 1 for a conflict`, the causes there are, checks first. */
function byCauseText({ checks, conflict }) {
  return [checks > 0 ? `${checks} for failed checks` : null, conflict > 0 ? `${conflict} for ${conflict === 1 ? "a conflict" : "conflicts"}` : null].filter((part) => part !== null).join(", ");
}

/** What was sent, or in shadow would have been, in the last 30 days: `3 sent, 2 turned green`. `totals` is `followUpTotals`'. */
export function followUpLastText(totals) {
  if (totals === null || totals === undefined || totals.unread) return "not known: the work records could not be read";
  const floor = totals.partial ? "at least " : "";
  const would = totals.would.checks + totals.would.conflict;
  const sent = totals.sent === 0 ? null : `${floor}${totals.sent} sent, ${totals.green} turned green`;
  const shadow = would === 0 ? null : `${floor}${would} would have gone in shadow: ${byCauseText(totals.would)}`;
  if (sent === null && shadow === null) return totals.partial ? "none in what could be read" : "none sent";
  return [sent, shadow].filter((part) => part !== null).join("; ");
}

/** What shadow would have sent in the last 7 days, for the preview that turns them on. */
export function followUpShadowText(totals) {
  if (totals === null || totals === undefined || totals.unread) return "What it would have sent in shadow could not be read";
  const { checks, conflict } = totals.wouldWeek;
  if (checks + conflict === 0) return totals.partial ? "In shadow it would have sent none in the last 7 days, in what could be read" : "In shadow it would have sent none in the last 7 days";
  return `In shadow it would have sent ${totals.partial ? "at least " : ""}${checks + conflict} in the last 7 days: ${byCauseText({ checks, conflict })}`;
}

/** How many of its tasks came to a person, and why: `1, after the same checks failed again`. */
export function followUpCameText(totals) {
  if (totals === null || totals === undefined || totals.unread) return "not known";
  const came = FOLLOW_UP_STOPS.map((why) => [totals.stopped[why] ?? 0, FOLLOW_UP_STOP_WORDS[why].came]).filter(([n]) => n > 0);
  const n = came.reduce((sum, [one]) => sum + one, 0);
  if (n === 0) return totals.partial ? "none in what could be read" : "none";
  return `${totals.partial ? "at least " : ""}${n}${came.length === 1 ? `, ${came[0][1]}` : `: ${came.map(([one, words]) => `${one} ${words}`).join(", ")}`}`;
}

/** The four reasons they stop, in the worker's own words: `{ why, lead, rest }`, for a trigger of `maxTries` rounds. */
export const followUpStopsList = (maxTries) => FOLLOW_UP_STOPS.map((why) => ({ why, lead: FOLLOW_UP_STOP_WORDS[why].lead(maxTries), rest: FOLLOW_UP_STOP_WORDS[why].rest }));

/** Why an automation that could have follow-ups has none (`followUpSettingsOf`'s `none`). */
export const FOLLOW_UP_NONE_WORDS = Object.freeze({
  session: "None: a follow-up goes on in the run's own session, and this automation keeps none. Turn on resume under Set by a person here, and they are on.",
  command: "None: this automation runs a command, and a command has no session to go back to.",
  replicas: "None: each event starts several runs, and each opens a pull request of its own.",
  flow: "None: this automation names no flow.",
  issue: "None: this automation starts when an issue closes, and a closed issue gets no follow-up.",
  invalid: "Not known: this automation's follow-ups do not load, so the worker goes on with the last triggers file that did. Doctor says what is wrong with them.",
});

/** Whether a change of the trigger's own job cap starts follow-ups that none of its tasks got before: then it is a paid Confirm. */
export const followUpCapStarts = (before, after) => before?.mode === "on" && after?.mode === "on" && before.fits === false && after.fits === true;

/**
 * What a trigger's own job cap does to its follow-ups, for the preview that raises it: they run under it wherever they name no cap
 * of their own. Null where it raises nothing of theirs. `before` and `after` are the trigger's settings either side of the change.
 */
export function followUpCapText(before, after) {
  if (after?.mode !== "on" || after.said.maxCostUsd !== null || before?.mode !== "on") return null;
  // A task's limit is judged by this cap, so moving it can end them, or start them where none fitted before (`followUpCapStarts`).
  if (!after.fits) return before.fits ? followUpNoneFitsText(after) : null;
  const most = `at most ${usd(mostMicros(after))} for ${followUpTriesText(after.maxTries)}. ${FOLLOW_UP_CRASH_TEXT}`;
  if (!before.fits) return `Its follow-ups, paid runs that start by themselves, can start now: each up to ${usd(after.each.micros)}, ${most}`;
  if (before.each.micros === null) return null;
  const was = usd(before.each.micros);
  if (after.each.micros === null) return `Its follow-ups, paid runs that start by themselves, lose this limit too, where each could cost up to ${was}: this deployment's limit is what is left, where it sets one.`;
  if (after.each.micros <= before.each.micros) return null;
  return `Its follow-ups, paid runs that start by themselves, may each cost up to ${usd(after.each.micros)} too, where it was ${was}: ${most}`;
}
