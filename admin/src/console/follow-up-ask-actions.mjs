/**
 * What a person does about a task whose follow-ups stopped (issue #1309 part 3, `REQ-FOLLOW-UPS`, the WorkTask and WorkNeedsYou
 * cards): three acts of the console's one table, each a person's alone (`action-policy.mjs`), each written to the item's work
 * record by the worker's own operations (`follow-up-asks.mjs`) and to nothing else.
 *
 *   follow-up-again    Try once more: ONE more paid follow-up, past the tries or past a failure sent before, at the commit the
 *                      preview names. A worker's next look sends it, with every check any follow-up passes read again, and drops it
 *                      when the branch moves, when it cannot go, or after an hour.
 *   follow-up-stop     Stop following: nothing is sent for this task until someone takes that back. It only stops paid runs, so a
 *                      press applies at once (`atOnce`).
 *   follow-up-resume   Takes a Stop following back. The tries and the failures already sent stay counted.
 *
 * THE PREVIEW JUDGES BY THE WORKER'S RULE (`tryAgainVerdict`, over the live triggers and projects files), so what a look would drop
 * in silence is refused here with its reason: the trigger changed, a project opted out, the task's limit, a failure that is gone.
 * It starts nothing itself: no console holds a forge's credentials, and a start on what a page read would skip what only the look
 * can ask (who pushed, whether the author may write, whether a question is open).
 */
import { TRY_AGAIN_REFUSALS, followAgainVerdict, followUpNumbers, followUpPolicyOf, followUpsOf, mayTryAgain, tryAgainVerdict } from "@edgehero/pi-dispatch/follow-up";
import { followUpsOptedOut } from "@edgehero/pi-dispatch/projects";
import { isForgeTriggerOf } from "@edgehero/pi-dispatch/trigger-identity";
import { formatMicros } from "@edgehero/pi-dispatch/money";
import { WORK_ITEM_RE } from "@edgehero/pi-dispatch/work-record";
import { deploymentCapOf, eachRose, eachUnder } from "../follow-up-view.mjs";
import { FOLLOW_UP_COST_MOVED, FOLLOW_UP_CRASH_TEXT, followAgainNoneText, followAgainStartsText, followUpCostText, followUpPastText, followUpProblemText, followUpWhyText } from "../follow-up-words.mjs";
import { shortRef } from "../words.mjs";
import { workItemOfRun } from "../work-view.mjs";
import { eachCostLabel, goesOn } from "./file-form-actions.mjs";

export const FOLLOW_UP_ASK_ACTION_NAMES = Object.freeze(["follow-up-again", "follow-up-stop", "follow-up-resume"]);
const UNREAD = "The task's work record could not be read, so nothing was changed. Try again in a moment.";
const refuse = (refusal, status = 409) => ({ refusal, status });

/** Why nothing goes back where the task's trigger no longer lets it, past what `TRY_AGAIN_REFUSALS` says. */
const CANNOT = Object.freeze({
  trigger: "The automation that made this change is no longer in the triggers file as it was, so there is no job to send it back to. A comment or the label asks for a run.",
  file: "The triggers file does not load, so which automation made this change is not known. Fix it first.",
  project: "Its project turned follow-ups off in its Settings. Turn them on there first.",
  off: "Its automation does not send follow-ups. Turn them on under Follow-ups on its page first.",
  shadow: "Its automation's follow-ups are in shadow, which records and sends nothing. Turn them on under Follow-ups on its page first.",
  forge: "Follow-ups are recorded on this forge and not sent yet. A comment or the label asks for a run.",
  closed: "Its issue is closed, and a closed issue gets no follow-up. Open it again first.",
  gone: "Nothing is wrong with its pull request now, so there is nothing to send it back for.",
});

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

/** The live trigger that made the task's change and what it says of follow-ups: `{ policy, settings }`, or `{ why }` of `CANNOT`. */
function policyOfTask(item, record, ctx) {
  const { made } = followUpsOf(record);
  const kind = item.slice(0, item.indexOf(":"));
  const { rm, paths } = ctx.a;
  let entries = null;
  try { entries = rm.loaderTriggers(ctx.fs.readFileSync(paths.triggersPath, "utf8"), paths.triggersPath); } catch { /* said below */ }
  if (entries === null) return { why: "file" };
  const entry = entries[made?.matched?.index];
  if (entry === undefined || !isForgeTriggerOf(entries, entry, { kind, flow: made?.flow, target: { type: "issue" }, trigger: { matched: made?.matched } })) return { why: "trigger" };
  const projects = rm.readProjects({ projectsPath: paths.projectsFile, fs: ctx.fs })?.projects ?? [];
  const policy = followUpPolicyOf(entry, { optedOut: followUpsOptedOut({ kind, repo: made.repo }, projects) === true });
  if (policy === null) return { why: "trigger" };
  if (policy.mode !== "on") return { why: policy.why === "project" ? "project" : policy.why === "forge-not-measured" ? "forge" : policy.mode };
  const each = eachUnder({ micros: policy.capMicros, from: policy.capMicros === null ? null : "automation" }, deploymentCapOf({ rm, paths, env: ctx.a.env, fs: ctx.fs }));
  return { policy, each };
}

/**
 * Whether what one may cost is still what the preview named, judged again at the Confirm over the live files and this deployment's
 * limit (`eachRose`). One whose trigger sends none any more costs nothing: the look that comes judges it once more.
 */
function costHolds(entry, record, ctx) {
  const live = policyOfTask(record.item, record, ctx);
  return live.why !== undefined || !eachRose(entry.payload?.each, live.each);
}
/** The task's record as it is at a Confirm that may start paid runs, or the answer where it cannot be read or costs more now. */
async function atConfirm(entry, ctx) {
  const task = await readTask({ item: entry.payload?.item }, ctx);
  if (task.refuse) return { answer: task.refuse.state === "valkey" ? { unreachable: true } : { invalid: task.refuse.refusal } };
  return costHolds(entry, task.record, ctx) ? { record: task.record } : { answer: { invalid: FOLLOW_UP_COST_MOVED } };
}

/** Whose word holds for the whole repository, whatever automation a run of it came from. */
const EVERYWHERE = ["project", "forge"];
/**
 * What can run on a task once nobody stops it any more, by the worker's own verdict (`followAgainVerdict`) over its record, its trigger
 * and how it stands on the queues now; the stop that holds it, where one does, in the words its card will say.
 */
async function afterwards(record, live, ctx) {
  const jobs = await Promise.resolve().then(() => ctx.a.fleet.followUpAsks.jobs(record.item, record)).catch(() => ({}));
  const got = followAgainVerdict(record, live.policy ?? null, ctx.now(), { never: EVERYWHERE.includes(live.why), jobs: jobs ?? {} });
  return { ...got, stop: got.stop === null ? null : { ...got.stop, ...followUpNumbers(followUpsOf(record)) } };
}
/** What a follow-up nobody asks for one by one may cost, before its Confirm: its trigger's, or that its trigger is not known here. */
const COST_UNKNOWN = "Each holds 1 job slot. What it may cost is for its automation to say, and is not known here.";
/** Why one more is refused where the rule sends none: the state it found, in the card's words, or that nothing is wrong any more. */
const refusedBy = (verdict, record) => TRY_AGAIN_REFUSALS[verdict?.why] ?? (verdict?.word === "unable" ? followUpWhyText(verdict) : record.itemState === "closed" ? CANNOT.closed : CANNOT.gone);

const spentText = (record, policy) => `The task cost $${formatMicros(record.spentMicros ?? 0)} so far${policy.maxItemMicros === null ? "" : ` of the $${formatMicros(policy.maxItemMicros)} it may cost in all`}`;

/** What one follow-up may cost: its reserve, or that nothing limits it. */
const oneCostText = (each) => (each.unread || each.micros === null ? followUpCostText({ each, maxTries: 1, itemMicros: null }) : `It holds 1 job slot and up to $${formatMicros(each.micros)} before its first token, in each dollar window that applies. ${FOLLOW_UP_CRASH_TEXT}`);

const again = {
  name: "follow-up-again", kind: "follow-up-again", paid: true, bulk: false, movesTask: true, needs: ["fleet", "rm"],
  async preview(body, ctx) {
    const task = await readTask(body, ctx);
    if (task.refuse) return task.refuse;
    const { item, record } = task;
    const may = mayTryAgain(record);
    if (!may.ok) return refuse(TRY_AGAIN_REFUSALS[may.why] ?? TRY_AGAIN_REFUSALS["not-stopped"]);
    const live = policyOfTask(item, record, ctx);
    if (live.why) return refuse(CANNOT[live.why]);
    const verdict = tryAgainVerdict(record, live.policy, ctx.now());
    if (verdict?.word !== "send" && verdict?.word !== "held") return refuse(refusedBy(verdict, record));
    const { number, head } = record.pr;
    const ref = shortRef(item);
    const what = followUpProblemText({ cause: verdict.cause, checks: record.checks?.failed ?? null, pr: `PR #${number}` });
    return {
      target: item,
      payload: { item, pullRequest: number, head, each: live.each },
      plan: { ref, each: live.each },
      summary: [
        `Try once more on ${ref}`,
        `pi goes back to it once, in the same session, for ${what} at commit ${head.slice(0, 12)}`,
        followUpsOf(record).state.why === "follow-up-repeat" ? `${verdict.cause === "conflict" ? "This same conflict was" : "These same failures were"} sent before, so nothing sends ${verdict.cause === "conflict" ? "it" : "them"} again by itself` : followUpPastText(followUpsOf(record).state, live.policy.maxTries),
        "The next look at the pull request sends it, with every check any follow-up passes read again: a question that waits, another job of the task or a pause holds it",
        "It is dropped when anything else is pushed, when it cannot go, or after an hour",
        spentText(record, live.policy),
      ],
      costNote: oneCostText(live.each),
    };
  },
  async apply(entry, ctx) {
    const { item, pullRequest, head } = entry.payload ?? {};
    const { answer } = await atConfirm(entry, ctx);
    return answer ?? answerOf(await ctx.a.fleet.followUpAsks.again({ item, pullRequest, head }));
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
  name: "follow-up-resume", kind: "follow-up-resume", paid: true, mayBeFree: true, bulk: false, movesTask: true, needs: ["fleet", "rm"],
  async preview(body, ctx) {
    const task = await readTask(body, ctx);
    if (task.refuse) return task.refuse;
    const { item, record } = task;
    const ref = shortRef(item);
    if (followUpsOf(record).off === null) return { unchanged: `Follow-ups are not stopped for ${ref}` };
    const live = policyOfTask(item, record, ctx);
    const then = await afterwards(record, live, ctx);
    const starts = then.starts !== null;
    return {
      target: item,
      payload: { item, each: live.each ?? null, starts, doubt: then.doubt },
      plan: { ref, item, each: starts ? live.each ?? null : null },
      // Free is a promise: nothing runs after it, whatever happens on the forge, until a person asks for something again.
      free: !starts,
      summary: [
        `Follow ${ref} again`,
        ...(starts ? followAgainStartsText(then)
          : live.why !== undefined ? [`Nothing goes back by itself even so. ${CANNOT[live.why]}`]
          : followAgainNoneText(then, { draft: record.pr?.draft === true, cost: live.each === undefined ? null : eachCostLabel(live.each) })),
        ...(starts && then.starts === "next" && record.pr?.draft === true ? ["Its pull request is a draft now, and no follow-up goes to one until it is ready"] : []),
        ...(then.starts === "next" && then.doubt === null && record.checks?.tooMany === true ? ["It has more checks than one read holds, so only a conflict goes back to pi"] : []),
        ...(live.policy ? [spentText(record, live.policy)] : []),
      ],
      costNote: !starts ? null : live.each === undefined ? COST_UNKNOWN : then.more ? followUpCostText({ each: live.each, maxTries: live.policy.maxTries, itemMicros: live.policy.maxItemMicros }) : oneCostText(live.each),
    };
  },
  async apply(entry, ctx) {
    const { record, answer } = await atConfirm(entry, ctx);
    if (answer !== undefined) return answer;
    // One previewed as starting nothing is no paid Confirm: where one could run by now, it is asked for again, with its cost.
    if (entry.payload?.starts === false && (await afterwards(record, policyOfTask(record.item, record, ctx), ctx)).starts !== null) return { invalid: FOLLOW_UP_COST_MOVED };
    return answerOf(await ctx.a.fleet.followUpAsks.resume({ item: entry.payload?.item }));
  },
};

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
  return { invalid: ASK_FAILED[got?.why] ?? TRY_AGAIN_REFUSALS[got?.why] ?? "The task's work record was not written; nothing was changed. Preview it again." };
}

export const FOLLOW_UP_ASK_ACTIONS = [again, stop, resume];

export const FOLLOW_UP_ASK_WRITE_RULES = Object.freeze({
  "follow-up-again": {
    fields: ["item"], danger: false,
    undo: () => "Stop following drops it while no look has sent it, and cancelling its run stops it after that.",
    inverse: () => null,
    confirmLabel: (out) => `Try once more ${eachCostLabel(out.plan.each).replace(/ each$/, "")}`,
    done: (out) => `One more was asked for on ${out.plan.ref}; the next look at its pull request sends it`,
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
    confirmLabel: (out) => (out.free ? "Follow it again" : `Follow it again ${eachCostLabel(out.plan.each)}`),
    done: (out) => `Following ${out.plan.ref} again`,
  },
});
