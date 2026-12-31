/**
 * Where a task is, as five steps (issue #1568, the WorkChain card): Build, Test, Review, You, Merge; and a sixth, On main, where main is tested
 * after a merge (issue #1581, the WorkAfterMergeCalm card). One pure function over what the work
 * record, the checks, the review, the merge gate and the lane say, so the page has one answer and a test has every case in one table.
 *
 * ONE STEP IS WHERE IT STANDS, by the lane the board has it in (`laneOf`): the chain never says another thing than the board. The others say
 * what is behind it, what comes, and with a dashed ring what nothing in it is needed for. "You" is nearly always dashed: it lights up for a
 * protected file, a gate, or how the task should end. A question stands at the step it came from: pi's at Build, a review's at Review.
 *
 * WHILE PI BUILDS, what the checks and the review said was of the commit before. Only what sent the task back stays standing, and what
 * was fine beside it; the rest comes again.
 *
 * WHAT IS NOT KNOWN IS SAID AS THAT, or left empty, and never as passed. No step holds a word an agent wrote: numbers, times and closed words.
 *
 * `taskChain(t)` takes:
 *   lane       the board's lane, or null for a task on none (its record alone is known)
 *   ask        what an open request is, `{ kind: "question" | "approval" | "todo" | "review", n }`, or null
 *   need       why its lane is Needs you with nothing asked (`raisedKindOf`), or null
 *   working    how far its run is, words or null; `since` when it entered its lane, `reviewing` a review's run, `{ running, since }`, or null
 *   round      the round it is in or about to start, `{ cause, found, n, of, ahead }`: `found` how many things it goes back for, `ahead` where
 *              no run was started for it yet; or null. `rounds` those it had, oldest first (`workRounds`)
 *   queued     whether a job of it is in line, and `held` whose To do a person holds until a day, `pi` or `review`, or null
 *   waits      what it waits for where nothing of it goes on until then, in a step's few words ("until 17:10"), or null (issue #1792)
 *   runs       how many runs it had, or null for not known
 *   pr, checks, verdict, forgeReview, mergeable, measured, itemState, closedAt, end   the record's or the lane facts' own
 *   gate       the merge gate's word, `{ mode, outcome, reason }`, or null; `grant` whether its automation merges by itself, and `granted` whether it
 *              merged this pull request
 *   reviews    whether its automation has a review: true, false, or null for not known
 *   main       how its merge stands with main, `{ state, text }` (`mainStepOf`), or null where nothing tests main: there is no sixth step then
 *   viewer, forge   who reads it, and where a person merges it
 */
export const CHAIN_STEPS = Object.freeze(["build", "test", "review", "you", "merge"]);
export const CHAIN_NAMES = Object.freeze({ build: "Build", test: "Test", review: "Review", you: "You", merge: "Merge", main: "On main" });
export const CHAIN_STATES = Object.freeze(["done", "now", "you", "back", "later", "skip", "wait"]);

const count = (n, one, more = `${one}s`) => `${n} ${n === 1 ? one : more}`;
const isCount = (n) => Number.isSafeInteger(n) && n > 0;
const step = (state, text = "", over = {}) => ({ state, text, ...over });
/** How often a task was built: its first run and each round. */
const timesText = (n) => (n === 1 ? "once" : n === 2 ? "twice" : `${n} times`);
// One a person asked for past the rounds is none of them (`last`, or its number past the most).
const roundText = (r) => (r?.last === true ? "its last round" : !Number.isSafeInteger(r?.n) || !Number.isSafeInteger(r?.of) ? "" : r.n > r.of ? "one more round" : `round ${r.n} of ${r.of}`);
const whose = (t) => (t.viewer ? "a person's" : "yours");
/** What a gate left for now: another run of the task is at work, or a person's answer starts one, and the grant may merge after it. Any other left merge is a person's. `floor` as the WorkChain card has it. */
const GRANT_AGAIN = Object.freeze(["floor", "run-waits", "test-open", "take-back", "change-open", "approval-open", "question-open", "todo-open", "end-open", "run-open"]);
const mergeText = (t) => (t.grant && !(t.need === "merge-left" && !GRANT_AGAIN.includes(t.gate?.reason)) ? "by its merge grant" : `${whose(t)}, on ${t.forge}`);
const checksOf = (c) => {
  const all = [c?.passed, c?.failed, c?.pending];
  return all.every(Number.isSafeInteger) ? all[0] + all[1] + all[2] : 0;
};

/** What a merge gate left to a person, in a step's few words: a protected file by name, since it is the common one. */
const LEFT = Object.freeze({ floor: "a protected file", "file-off-paths": "a file outside its grant", "class-person": "a file that is a person's", "review-person": "the review asks for a look", "main-fails": "main still fails", "parts-not-ready": "its other parts", "set-partly-merged": "the rest of its change", "review-rejected": "the review said no", "review-missing": "no review came back", "checks-failed": "a failed check", "run-waits": "pi waits for an answer", "take-back": "a change to take back", "change-open": "a change to approve", "approval-open": "an approval", "question-open": "a question", "todo-open": "a To do", "end-open": "how should it end?", "run-open": "another run", "test-open": "a test for a person" });
const NEEDS = Object.freeze({ "task-end": "how should it end?", "follow-ups-stopped": "what is left", "checks-failed": "a failed check", conflict: "a conflict" });

/** The step the task stands at, `{ at, ...step }`, or null where nothing of it goes on: it ended, or no lane holds it. */
function here(t) {
  const { ask, lane } = t;
  if (lane === null || lane === "done") return null;
  if (ask !== null && lane === "you") {
    if (ask.kind === "approval") return { at: "you", ...step("you", ask.guarded === true && ask.n === 1 ? LEFT.floor : ask.n === 1 ? "an approval" : `${ask.n} approvals`) };
    if (ask.kind === "review") return { at: "review", ...step("you", "a test for a person") };
    return { at: "build", ...step("you", ask.kind === "todo" ? "a To do" : count(ask.n, "question")) };
  }
  if (lane === "work") return { at: "build", ...step("now", t.round !== null && roundText(t.round) !== "" ? roundText(t.round) : t.working ?? "at work", t.working === null && t.round === null ? { since: t.since } : {}) };
  if (lane === "line") {
    if (t.end?.choice === "close") return { at: "you", ...step("now", "being closed") };
    if (t.held !== null) return { at: t.held === "review" ? "review" : "build", ...step("now", "waits for a day") };
    return { at: "build", ...step("now", t.queued === false && roundText(t.round) !== "" ? roundText(t.round) : "in line", t.queued === false ? {} : { since: t.since }) };
  }
  if (lane === "you") {
    if (t.need === "setup" || t.need === null) return { at: "build", ...step("you", t.need === "setup" ? "could not start" : "") };
    if (t.need === "task-ended") return { at: "you", ...step("you", `${whose(t)} to finish`) };
    if (t.need === "merge-left") return { at: "you", ...step("you", Object.hasOwn(LEFT, t.gate?.reason ?? "") ? LEFT[t.gate.reason] : "its merge") };
    return { at: "you", ...step("you", NEEDS[t.need] ?? "") };
  }
  if (lane === "merge") return { at: "merge", ...(t.grant && t.gate?.outcome === "waiting" ? step("now", "by its merge grant") : step("you", `${whose(t)}, on ${t.forge}`)) };
  // In review: its checks first, then its review, then the person who merges it.
  if (t.pr?.draft === true) return { at: "merge", ...step("you", "a draft") };
  if (t.measured !== false && t.checks?.state === "pending") return { at: "test", ...step("now", checksOf(t.checks) > 0 ? `${t.checks.passed + t.checks.failed} of ${checksOf(t.checks)} done` : "running") };
  if (t.reviewing !== null) return { at: "review", ...step("now", t.reviewing.running ? "reads the change" : "in line", { since: t.reviewing.since }) };
  if (t.measured !== false && t.checks === null) return { at: "test", ...step("now", "not looked at yet") };
  if (t.reviews === true && t.verdict === null && t.pr?.ours !== false && ["passed", "none"].includes(t.checks?.state)) return { at: "review", ...step("now", "is next") };
  return { at: "merge", ...step("you", `${whose(t)}, on ${t.forge}`) };
}

const things = (n) => count(n, "thing");

/** Each step where the task does not stand at it. `at` is the step it stands at, or null; `building` that a run of it is what comes next. */
const SETTLED = Object.freeze({
  build: (t) => (t.runs === 0 && t.rounds.length === 0 ? step("later") : step("done", timesText(1 + t.rounds.length))),
  test(t) {
    if (t.pr === null) return t.at !== null ? step("later") : step("skip", "no pull request");
    if (t.measured === false) return step("later", "not known");
    const { state = null, passed, failed } = t.checks ?? {};
    const of = checksOf(t.checks);
    if (state === "failed") return step("back", of > 0 ? `${failed} of ${of} failed` : "a check failed");
    if (t.building && t.round?.cause !== "review") return step("later");
    if (state === "passed") return step("done", of > 0 ? `${passed} of ${of} passed` : "passed");
    if (state === "none") return step("skip", "no checks here");
    return step("later", state === "pending" ? "" : "not known");
  },
  review(t) {
    if (t.building) return t.round?.cause === "review" ? step("back", isCount(t.round.found) ? things(t.round.found) : "said no") : step("later");
    if (t.pr === null) return t.at !== null ? step("later") : step("skip", "no pull request");
    const v = t.verdict;
    if (v?.verdict === "approve") return step("done", isCount(v.yours) ? "a test for a person" : v.count === 0 ? "found nothing" : isCount(v.count) ? `noted ${things(v.count)}` : "approved");
    if (v?.verdict === "reject") return step("back", isCount(v.count) ? things(v.count) : isCount(v.yours) ? "a test for a person" : "said no");
    if (v !== null) return step("skip", "none came back");
    if (t.forgeReview === "approved") return step("done", "approved");
    if (t.forgeReview === "changes-requested") return step("back", "changes requested");
    if (t.at !== null) return t.reviews === true ? step("later") : t.reviews === false ? step("skip", "not switched on") : step("later", "not known");
    return step("skip", "not reviewed");
  },
  you(t) {
    if (t.end?.choice === "merge") return step("done", "merge it as it is");
    if (t.end?.choice === "close") return step("done", "close it");
    if (t.unplaced === true) return step("later", "not known");
    return t.building || t.at === "test" ? step("later") : step("skip", "nothing to decide");
  },
  merge(t) {
    if (t.pr?.state === "merged") return step("done", t.granted ? "by its merge grant" : "merged", { when: t.pr.closedAt ?? null });
    if (t.pr?.state === "closed" || t.lane === "done" || t.itemState === "closed" || t.end?.choice === "close") return step("skip", "not merged");
    if (t.pr === null && t.at === null) return step("skip", "no pull request");
    if (t.mergeable === "conflict") return step("back", "does not merge");
    return step("later", mergeText(t));
  },
});

/** The five steps in order, `[{ step, state, text, since?, when? }]`: at most one of them `now` or `you`, the one it stands at. */
export function taskChain(input) {
  const t = { ask: null, held: null, waits: null, need: null, working: null, reviewing: null, round: null, rounds: [], runs: null, pr: null, checks: null, verdict: null, forgeReview: null, mergeable: null, gate: null, grant: false, reviews: null, end: null, since: null, main: null, forge: "its forge", viewer: false, ...input };
  const at = here(t);
  const stands = at !== null && t.waits !== null && at.state === "now" ? { at: at.at, ...step("wait", t.waits) } : at;
  const facts = { ...t, at: stands?.at ?? null, building: stands?.at === "build" };
  const steps = CHAIN_STEPS.map((name) => {
    if (stands?.at !== name) return { step: name, ...SETTLED[name](facts) };
    const { at: _at, ...own } = stands;
    return { step: name, ...own };
  });
  if (t.main === null) return steps;
  // One step alone is where it stands: a task that something else goes on for says of main only that it comes.
  return [...steps, { step: "main", ...(t.main.state === "now" && stands !== null ? step("later") : step(t.main.state, t.main.text)) }];
}

/** What a round went back for, as a sentence's start. */
export function wentWrongText({ cause, n }) {
  if (cause === "conflict") return "The pull request did not merge";
  if (cause === "review") return isCount(n) ? `The reviewer found ${things(n)}` : "The reviewer said no";
  return isCount(n) ? `${count(n, "check")} failed` : "A check failed";
}
const themOf = ({ cause, n }) => (cause !== "conflict" && isCount(n) && n > 1 ? "them" : "it");

/**
 * Why it came back, `{ lead, text }`, or null for a task that never did: how often, and the newest reason with its round. `round` with
 * `ahead` is one no run was started for yet, which stands before the ones it had; `of` how many it may have.
 */
export function cameBackText({ rounds = [], round = null, of: most = null }) {
  const n = rounds.length;
  if (round?.ahead === true && round.cause !== null) return { lead: n === 0 ? "It goes back to pi." : `It goes back to pi for the ${["second", "third", "fourth", "fifth"][n - 1] ?? "next"} time.`, text: `${wentWrongText({ cause: round.cause, n: round.found })}${roundText(round) === "" ? "" : `, for ${roundText(round)}`}.` };
  if (n === 0) return null;
  const last = rounds.at(-1);
  const of = (round?.of ?? most) >= n ? ` of ${round?.of ?? most}` : "";
  const how = last.end !== undefined ? ", and a person gave it one last round" : `, and pi went back for ${themOf(last)} in round ${n}${of}`;
  return { lead: `It came back ${timesText(n)}.`, text: `${wentWrongText(last)}${how}.` };
}
