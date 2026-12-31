/**
 * What a person does about a task whose follow-ups stopped (issue #1309 part 3, `REQ-FOLLOW-UPS`, the WorkTaskCalm and WorkNeedsYou
 * cards): three acts of the console's one table, each a person's alone (`action-policy.mjs`), each written to the item's work
 * record by the worker's own operations (`follow-up-asks.mjs`) and to nothing else.
 *
 *   task-end           How the task ends (issue #1568, `REQ-TASK-ROUNDS`), once: `choice` one of `TASK_ENDS`. For `last`, `smaller` and `own`
 *                      ONE more paid follow-up, past the rounds or past a failure sent before, at the commit the preview names: a
 *                      worker's next look sends it, with every check any follow-up passes read again, and drops it when the branch
 *                      moves, when it cannot go, or after an hour, and the question then stands again. `own` first sets the task's
 *                      finish line to the lines typed, over the ones its page was drawn with. `merge` makes what is left into issues,
 *                      and `close` closes the pull request and the issue: the next look does either, and both cost nothing.
 *   follow-up-stop     Stop following: nothing is sent for this task until someone takes that back. It only stops paid runs, so a
 *                      press applies at once (`atOnce`).
 *   follow-up-resume   Takes a Stop following back. The rounds and the failures already sent stay counted.
 *
 * THE PREVIEW JUDGES BY THE WORKER'S RULE (`mayEndTask`, `endRoundVerdict`, over the live triggers and projects files), so what a look would drop
 * in silence is refused here with its reason: the trigger changed, a project opted out, the task's limit, a failure that is gone.
 * It starts nothing itself: no console holds a forge's credentials, and a start on what a page read would skip what only the look
 * can ask (who pushed, whether the author may write, whether a question is open).
 */
import { TASK_ENDS, TASK_END_REFUSALS, TASK_END_ROUNDS, endRoundVerdict, followAgainNow, followUpNumbers, followUpPolicyOf, followUpUntold, followUpsOf, mayEndTask } from "@edgehero/pi-dispatch/follow-up";
import { finishTyped } from "@edgehero/pi-dispatch/finish-line";
import { entriesAsWritten } from "@edgehero/pi-dispatch/triggers";
import { followUpsOptedOut } from "@edgehero/pi-dispatch/projects";
import { isForgeTriggerOf } from "@edgehero/pi-dispatch/trigger-identity";
import { formatMicros } from "@edgehero/pi-dispatch/money";
import { WORK_ITEM_RE } from "@edgehero/pi-dispatch/work-record";
import { deploymentCapOf, eachRose, eachUnder, reviewDeploymentCap } from "../follow-up-view.mjs";
import { FOLLOW_AGAIN_MOVED, FOLLOW_UP_COST_MOVED, FOLLOW_UP_CRASH_TEXT, followAgainCostText, followAgainNowText, followUpCostText, followUpPastText, followUpProblemText, followUpUntoldText, followUpWhyText, lowerFirst } from "../follow-up-words.mjs";
import { unconfirmedWrite } from "../job-actions.mjs";
import { FORGE_LABELS, shortRef } from "../words.mjs";
import { FINISH_FAILED, FINISH_UNANSWERED } from "./finish-actions.mjs";
import { workItemOfRun } from "../work-view.mjs";
import { eachCostLabel, goesOn } from "./file-form-actions.mjs";

export const FOLLOW_UP_ASK_ACTION_NAMES = Object.freeze(["task-end", "follow-up-stop", "follow-up-resume"]);
const UNREAD = "The task's work record could not be read, so nothing was changed. Try again in a moment.";
const refuse = (refusal, status = 409) => ({ refusal, status });

/** Why nothing goes back where the task's trigger no longer lets it, past what `TASK_END_REFUSALS` says. */
const CANNOT = Object.freeze({
  none: "No automation that sends follow-ups made its last change, so there is no job to send it back to. A comment or the label asks for a run.",
  trigger: "The automation that made this change is no longer in the triggers file as it was, so there is no job to send it back to. A comment or the label asks for a run.",
  file: "The triggers file does not load, so which automation made this change is not known. Fix it first.",
  project: "Its project turned follow-ups off in its Settings. Turn them on there first.",
  off: "Its automation does not send follow-ups. Turn them on under Follow-ups on its page first.",
  shadow: "Its automation's follow-ups are in shadow, which records and sends nothing. Turn them on under Follow-ups on its page first.",
  forge: "Follow-ups are recorded on this forge and not sent yet. A comment or the label asks for a run.",
  closed: "Its issue is closed, and a closed issue gets no follow-up. Open it again first.",
  gone: "Nothing is wrong with its pull request now, so there is nothing to send it back for.",
});

const deploymentOf = ({ a, fs }) => deploymentCapOf({ rm: a.rm, paths: a.paths, env: a.env, fs });

/** The item a body names, its record read whole, or a refusal. The store's word for one it could not read is said as that. */
async function readTask(body, ctx) {
  const item = body?.item;
  if (typeof item !== "string" || !WORK_ITEM_RE.test(item)) return { refuse: refuse("item must name a task, such as github:owner/repo#12", 400) };
  const got = await ctx.a.fleet.followUpAsks.read(item);
  if (got.unread) return { refuse: { ...refuse(UNREAD, 503), state: "valkey" } };
  if (got.newer) return { refuse: refuse("A newer release of pi-dispatch wrote this task's record, so this console cannot judge it. Upgrade the console.") };
  if (got.record === null) return { refuse: refuse(`pi-dispatch keeps no work record of ${shortRef(item)}, so it follows nothing on it.`, 404) };
  return { item: got.record.item, record: got.record };
}

/**
 * The live trigger that made the task's change and what it says of follow-ups: `{ policy, each }`, with `why` of `CANNOT` where it sends
 * none, or `{ why }` alone where no such trigger is there to ask.
 */
function policyOfTask(item, record, ctx) {
  const { made } = followUpsOf(record);
  if (made === null) return { why: "none" };
  const kind = item.slice(0, item.indexOf(":"));
  const { rm, paths } = ctx.a;
  let entries = null;
  try { entries = entriesAsWritten(rm.loaderTriggers(ctx.fs.readFileSync(paths.triggersPath, "utf8"), paths.triggersPath)); } catch { /* said below */ }
  if (entries === null) return { why: "file" };
  const entry = entries[made.matched?.index];
  if (entry === undefined || !isForgeTriggerOf(entries, entry, { kind, flow: made.flow, target: { type: "issue" }, trigger: { matched: made.matched } })) return { why: "trigger" };
  const projects = rm.readProjects({ projectsPath: paths.projectsFile, fs: ctx.fs })?.projects ?? [];
  // Issue #1310: a review with no cap of its own or the automation's is counted at the deployment's, as the worker counts it.
  const deployment = deploymentOf(ctx);
  const policy = followUpPolicyOf(entry, { optedOut: followUpsOptedOut({ kind, repo: made.repo }, projects) === true, deploymentCapMicros: reviewDeploymentCap(deployment) });
  if (policy === null) return { why: "trigger" };
  const each = eachUnder({ micros: policy.capMicros, from: policy.capMicros === null ? null : "automation" }, deployment);
  return { policy, each, ...(policy.mode !== "on" && { why: policy.why === "project" ? "project" : policy.why === "forge-not-measured" ? "forge" : policy.mode }) };
}

/**
 * Whether what one may cost is still what the preview named, judged again at the Confirm over the live files and this deployment's
 * limit (`eachRose`). One whose trigger sends none any more costs nothing: the look that comes judges it once more.
 */
function costHolds(entry, record, ctx) {
  const live = policyOfTask(record.item, record, ctx);
  return live.why !== undefined || !eachRose(entry.payload?.each, live.each);
}
const refusedAtConfirm = (refused) => (refused.state === "valkey" ? { unreachable: true } : { invalid: refused.refusal });

/**
 * The two sentences of a Follow it again over the task as it is now, `{ now, cost, each }`: what stands, by the worker's own rule over its
 * record, its trigger and the last follow-up's place on its queue, and what each may cost from now on. One that is under way keeps the
 * limit it was queued with, so the larger of that and its automation's is what each may cost.
 */
async function followedAgain(record, ctx) {
  const live = policyOfTask(record.item, record, ctx);
  const last = await Promise.resolve().then(() => ctx.a.fleet.followUpAsks.last(record)).catch(() => null);
  const now = followAgainNow(record, live.policy ?? null, ctx.now(), { last });
  const policy = live.policy ?? null;
  const words = live.why === undefined ? null : { unread: live.why === "file", text: lowerFirst(CANNOT[live.why].split(/\.(?: |$)/)[0]) };
  let each = live.each ?? null;
  if (each !== null && ["running", "waiting"].includes(last?.state)) {
    const queued = eachUnder({ micros: last.capMicros, from: "automation" }, deploymentOf(ctx));
    if (eachRose(each, queued)) each = queued;
  }
  return {
    each,
    now: followAgainNowText(now, { on: policy?.on, full: followUpNumbers(followUpsOf(record)).full === true, live: words }),
    cost: followAgainCostText({ each, maxTries: policy?.maxTries, itemMicros: policy?.maxItemMicros ?? null, runs: last?.state === "running" }, words?.text),
  };
}
/** Why one more is refused where the rule sends none: the state it found, in the card's words, what no look could tell, or that nothing is wrong any more. */
function refusedBy(verdict, record, policy) {
  if (TASK_END_REFUSALS[verdict?.why] !== undefined) return TASK_END_REFUSALS[verdict.why];
  if (verdict?.word === "unable") return followUpWhyText(verdict);
  if (record.itemState === "closed") return CANNOT.closed;
  const untold = followUpUntoldText(followUpUntold(record, policy.on));
  return untold === null ? CANNOT.gone : `What is wrong with its pull request is not known: ${untold}. A later look may read it; a comment or the label asks for a run.`;
}

const spentText = (record, policy) => `The task cost $${formatMicros(record.spentMicros ?? 0)} so far${policy.maxItemMicros === null ? "" : ` of the $${formatMicros(policy.maxItemMicros)} it may cost in all`}`;

/** What one follow-up may cost: its reserve, or that nothing limits it. */
const oneCostText = (each) => (each.unread || each.micros === null ? followUpCostText({ each, maxTries: 1, itemMicros: null }) : `It holds 1 job slot and up to $${formatMicros(each.micros)} before its first token, in each dollar window that applies. ${FOLLOW_UP_CRASH_TEXT}`);

/** What each round is, first in its preview, and what pi is told to do with what is left. */
const ROUND_SAID = Object.freeze({
  last: Object.freeze({ title: "One last round", does: "It fixes what is left and nothing else" }),
  smaller: Object.freeze({ title: "Make it smaller", does: "It shows what stays and what goes, and then takes what is left out of the change" }),
  own: Object.freeze({ title: "One last round by your finish line", does: "It works to these lines, and a review judges the change by them alone" }),
});
const DIGEST_RE = /^[0-9a-f]{64}$/;
const FINISH_MOVED = "Done means changed since you read it, so nothing was changed. Read the task again.";
const FINISH_UNREAD = "What this task is done by could not be read, so nothing was changed. Try again in a moment.";

/** The lines a person typed as the task's own finish line, `{ lines, was, before }`, or a refusal. */
async function typedFinish(item, { lines, was }, ctx) {
  if (typeof was !== "string" || !DIGEST_RE.test(was)) return { refuse: refuse("was must name the lines this change is made over", 400) };
  const typed = finishTyped(lines ?? "");
  if (typed.refusal !== undefined) return { refuse: refuse(typed.refusal, 400) };
  if (typed.lines.length === 0) return { refuse: refuse("Write at least one line: what is true once this task is done.", 400) };
  const got = await ctx.a.fleet.finishLine.read(item);
  if (got.unread) return { refuse: { ...refuse(FINISH_UNREAD, 503), state: "valkey" } };
  if (got.digest !== was) return { refuse: refuse(FINISH_MOVED) };
  return { lines: typed.lines, was, before: got.finish?.lines ?? [] };
}

/** The preview of a round: what pi goes back for and does, what holds or drops it, and what it may cost. */
async function previewRound({ item, record, choice, typed }, ctx) {
  const live = policyOfTask(item, record, ctx);
  if (live.why) return refuse(CANNOT[live.why]);
  const verdict = endRoundVerdict(record, live.policy, ctx.now(), choice);
  if (verdict?.word !== "send" && verdict?.word !== "held") return refuse(refusedBy(verdict, record, live.policy));
  const own = choice === "own" ? await typedFinish(item, typed, ctx) : null;
  if (own?.refuse) return own.refuse;
  const { number, head } = record.pr;
  const ref = shortRef(item);
  const left = followUpProblemText({ cause: verdict.cause, checks: record.checks?.failed ?? null, findings: record.verdicts?.at(-1)?.count ?? null, pr: `PR #${number}` });
  const f = followUpsOf(record);
  const said = ROUND_SAID[choice];
  return {
    target: item,
    payload: { item, choice, pullRequest: number, head, each: live.each, ...(own !== null && { lines: own.lines, was: own.was }) },
    plan: { ref, choice, each: live.each },
    summary: [
      `${said.title} on ${ref}`,
      `pi goes back to it once, ${live.policy.fresh === true ? "in a new run on the same branch" : "in the same session"}, for ${left} at commit ${head.slice(0, 12)}`,
      said.does,
      ...(own === null ? [] : [...own.lines.map((line, i) => `${i + 1}. ${line}`), ...own.before.filter((line) => !own.lines.includes(line)).map((line) => `No longer: ${line}`)]),
      f.state.why === "follow-up-repeat" && typeof f.state.machine === "string" ? `Its last round was placed on ${f.state.machine}, which did not come back, and never ran. This one goes to a machine that runs` : f.state.why === "follow-up-repeat" ? `${verdict.cause === "conflict" ? "This same conflict was" : verdict.cause === "review" ? "These same findings were" : "These same failures were"} sent before, so nothing sends ${verdict.cause === "conflict" ? "it" : "them"} again by itself` : followUpPastText(f.state, live.policy.maxTries),
      "After it nothing goes back to pi and this task does not ask again: you merge it or close it",
      "The next look at the pull request sends it, with every check any follow-up passes read again: a question that waits, another job of the task or a pause holds it",
      "If anything else is pushed first, if it cannot go, or after an hour, it is dropped and the task asks again how it ends",
      spentText(record, live.policy),
    ],
    costNote: oneCostText(live.each),
  };
}

/** The preview of a merge as it is or of a close: what the next look does on the forge, and that nobody is asked again. */
function previewEnd({ item, record, choice }) {
  const { number, head } = record.pr;
  const ref = shortRef(item);
  const forge = FORGE_LABELS[item.slice(0, item.indexOf(":"))] ?? "its forge";
  const judged = (record.verdicts ?? []).findLast((one) => one?.head === head && one.verdict !== null);
  const v = judged?.verdict === "reject" ? judged : null;
  const yours = Number.isSafeInteger(judged?.yours) ? judged.yours : 0;
  const n = Number.isSafeInteger(v?.count) ? v.count : 0;
  const red = record.checks?.state === "failed";
  return {
    target: item,
    payload: { item, choice, pullRequest: number, head },
    plan: { ref, choice },
    // Neither starts a run. A close takes the work off the forge's open lists, and only a person puts it back there.
    free: true, ...(choice === "close" && { danger: true }),
    summary: choice === "close"
      ? [`Close ${ref}`, `At the next look pi-dispatch closes PR #${number} and ${ref} on ${forge}, without merging. The branch stays`, "It says so in one comment on the pull request", "Nothing goes back to pi for this task any more"]
      : [
          `Merge ${ref} as it is`,
          `You merge PR #${number} on ${forge}: pi-dispatch merges nothing for this`,
          ...(red ? [`${record.checks.failed === 1 ? "A check" : `${record.checks.failed ?? "Some"} checks`} failed on it, so pi-dispatch advises against it`] : []),
          n > 0 ? `At the next look pi-dispatch opens ${n === 1 ? "an issue for what its last review found" : `an issue for each of the ${n} things its last review found`}, or adds it as a comment where the same one is open. Anyone who reads the repository can read that. A security finding gets none and stays on the task's page` : yours > 0 ? null : "Its last review left nothing that becomes an issue",
          yours > 0 ? `It opens an issue for ${yours === 1 ? "the open test for a person" : "each open test for a person"}${n > 0 ? " too, in the same way" : ", or adds it as a comment where the same one is open"}` : null,
          "Nothing goes back to pi and this task does not ask again",
        ].filter((line) => line !== null),
  };
}

const end = {
  name: "task-end", kind: "task-end", paid: true, mayBeFree: true, bulk: false, movesTask: true, needs: ["fleet", "rm"],
  async preview(body, ctx) {
    const { item: asked, choice, lines, was } = body ?? {};
    if (!TASK_ENDS.includes(choice)) return refuse(`choice must be one of ${TASK_ENDS.join(", ")}`, 400);
    const task = await readTask({ item: asked }, ctx);
    if (task.refuse) return task.refuse;
    const { item, record } = task;
    const may = mayEndTask(record, choice);
    if (!may.ok) return refuse(TASK_END_REFUSALS[may.why] ?? TASK_END_REFUSALS["not-stopped"]);
    return TASK_END_ROUNDS.includes(choice) ? previewRound({ item, record, choice, typed: { lines, was } }, ctx) : previewEnd({ item, record, choice });
  },
  async apply(entry, ctx) {
    const { item, choice, pullRequest, head, lines, was } = entry.payload ?? {};
    const task = await readTask({ item }, ctx);
    if (task.refuse) return refusedAtConfirm(task.refuse);
    if (TASK_END_ROUNDS.includes(choice) && !costHolds(entry, task.record, ctx)) return { invalid: FOLLOW_UP_COST_MOVED };
    // The lines first: a round that went without them would work to the ones the person just replaced. Where it cannot be asked for
    // after them they stand all the same, and the answer says so.
    let set = false;
    if (choice === "own") {
      const may = mayEndTask(task.record, choice);
      if (!may.ok || task.record.pr.number !== pullRequest || task.record.pr.head !== head) return answerOf({ ok: false, why: may.ok ? "moved" : may.why });
      const got = await ctx.a.fleet.finishLine.set(item, { lines, was });
      if (got.mayStand === true) return { invalid: `${unconfirmedWrite(FINISH_UNANSWERED)} The last round was not asked for.`, partial: true };
      if (got.error !== undefined) return FINISH_FAILED[got.error] === undefined ? { unreachable: true } : { invalid: FINISH_FAILED[got.error] };
      if (!got.set) return { invalid: FINISH_MOVED };
      set = true;
    }
    const res = answerOf(await ctx.a.fleet.followUpAsks.end({ item, choice, pullRequest, head }));
    // Issue #1614: an ask that may stand is never told as one that was not made.
    if (set && res.partial === true) return { ...res, invalid: `Done means is set to your lines. ${res.invalid}` };
    return res.ok || !set ? res : { invalid: `Done means is set to your lines, and the last round was not asked for. ${res.invalid ?? "Valkey did not answer."}`, partial: true };
  },
};

const stop = {
  name: "follow-up-stop", kind: "follow-up-stop", paid: false, bulk: false, movesTask: true, needs: ["fleet"],
  async preview(body, ctx) {
    const task = await readTask(body, ctx);
    if (task.refuse) return task.refuse;
    const ref = shortRef(task.item);
    if (followUpsOf(task.record).off !== null) return { unchanged: `Follow-ups are stopped for ${ref} already` };
    return {
      target: task.item,
      payload: { item: task.item },
      plan: { ref, item: task.item },
      extra: { atOnce: true },
      summary: [`Stop following ${ref}`, "Nothing is sent back for this task until someone takes this back: finishing it is a person's", "A follow-up that runs now goes on; one that waits in line ends when it is picked up, free"],
    };
  },
  async apply(entry, ctx) {
    const res = answerOf(await ctx.a.fleet.followUpAsks.stop({ item: entry.payload?.item }));
    // One that runs already goes on, which a press that applied at once showed no preview of.
    return res.ok ? { ...res, says: await goesOn(ctx, (row) => workItemOfRun(row) === entry.payload.item) } : res;
  },
};

const resume = {
  name: "follow-up-resume", kind: "follow-up-resume", paid: true, bulk: false, movesTask: true, needs: ["fleet", "rm"],
  async preview(body, ctx) {
    const task = await readTask(body, ctx);
    if (task.refuse) return task.refuse;
    const { item, record } = task;
    const ref = shortRef(item);
    if (followUpsOf(record).off === null) return { unchanged: `Follow-ups are not stopped for ${ref}` };
    // Never free, whatever stands now: the forge moves on, and what it does next may be sent.
    const { now, cost, each } = await followedAgain(record, ctx);
    return { target: item, payload: { item, now, cost }, plan: { ref, item, each }, summary: [`Follow ${ref} again`, now], costNote: cost };
  },
  async apply(entry, ctx) {
    const task = await readTask({ item: entry.payload?.item }, ctx);
    if (task.refuse) return refusedAtConfirm(task.refuse);
    const { now, cost } = await followedAgain(task.record, ctx);
    if (now !== entry.payload.now || cost !== entry.payload.cost) return { invalid: FOLLOW_AGAIN_MOVED };
    const got = await ctx.a.fleet.followUpAsks.resume({ item: entry.payload.item });
    const res = answerOf(got);
    return res.ok && got.look !== "ok" ? { ...res, says: got.look === "capped" ? NO_LOOK : LOOK_UNSURE } : res;
  },
};

/** What the banner of a Follow it again says where the look it asks for does not come, or nobody knows: the stop is taken back all the same. */
const NO_LOOK = "As many tasks are followed as the bounds allow, so no look comes for this one now. A comment or the label asks for a run.";
const LOOK_UNSURE = "Valkey did not answer whether a look at its pull request comes.";

/** What the worker's operation answered, as a confirm says it. */
const ASK_FAILED = Object.freeze({
  moved: "The pull request moved since the preview, so nothing was asked for. Look at it as it stands now, and preview again.",
  already: "Someone stopped its follow-ups since the preview; nothing was changed.",
  "not-stopped": "Someone took the stop back since the preview; nothing was changed.",
  gone: "pi-dispatch no longer keeps this task's work record; nothing was changed.",
  capped: "As many tasks are followed as the bounds allow, so no look comes for this one. Ask for a run with a comment or the label.",
  contended: "Other writes to this task's record kept winning, so nothing was changed. Try again.",
  newer: "A newer release of pi-dispatch wrote this task's record; upgrade the console.",
});
/** Where Valkey did not answer the write itself, or the look after it: it may stand, so this never says that nothing changed. */
const ASK_UNSURE = "Valkey did not answer for all of this, so it may or may not stand. Look at the task again before you press once more.";
function answerOf(got) {
  if (got?.ok === true) return { ok: true };
  if (got?.why === "unreachable") return { unreachable: true };
  if (got?.why === "unsure") return { invalid: ASK_UNSURE, partial: true };
  return { invalid: ASK_FAILED[got?.why] ?? TASK_END_REFUSALS[got?.why] ?? "The task's work record was not written; nothing was changed. Preview it again." };
}

export const FOLLOW_UP_ASK_ACTIONS = [end, stop, resume];

export const FOLLOW_UP_ASK_WRITE_RULES = Object.freeze({
  "task-end": {
    fields: ["item", "choice", "lines", "was"], danger: false,
    undo: (out) => (TASK_END_ROUNDS.includes(out.plan.choice) ? "Stop following drops it while no look has sent it, and cancelling its run stops it after that." : out.plan.choice === "close" ? "Open both again on the forge. pi goes on with the issue once its label or a comment asks for a run." : "None: nothing was merged, and a comment or the label asks for another run."),
    inverse: () => null,
    confirmLabel: (out) => (out.plan.choice === "close" ? "Close this task" : out.plan.choice === "merge" ? "Merge it as it is" : `${out.plan.choice === "smaller" ? "Make it smaller" : "One last round"} ${eachCostLabel(out.plan.each).replace(/ each$/, "")}`),
    done: (out) => (out.plan.choice === "close" ? `${out.plan.ref} closes at the next look` : out.plan.choice === "merge" ? `${out.plan.ref} is ready for you to merge` : `Its last round was asked for on ${out.plan.ref}; the next look at its pull request sends it`),
  },
  "follow-up-stop": {
    fields: ["item"], danger: false,
    undo: (out) => `Follow ${out.plan.ref} again`,
    inverse: (out) => ({ action: "follow-up-resume", body: { item: out.plan.item } }),
    confirmLabel: () => "Stop following",
    done: (out) => `Stopped following ${out.plan.ref}`,
  },
  "follow-up-resume": {
    fields: ["item"], danger: false,
    undo: (out) => `Stop following ${out.plan.ref}`,
    inverse: (out) => ({ action: "follow-up-stop", body: { item: out.plan.item } }),
    confirmLabel: (out) => `Follow it again ${eachCostLabel(out.plan.each)}`,
    done: (out) => `Following ${out.plan.ref} again`,
  },
});
