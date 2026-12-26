/**
 * An automation's follow-ups as its page draws them (issue #1309 part 3, the WorkAutomation card's `p-wa1-follow`): what its
 * settings come to now, by the worker's own rule (`followUpPolicyOf`), and what its follow-ups did, summed over the work
 * records of the items its runs worked on. Read only.
 *
 * Nothing of one item leaves here: the sums are numbers, the causes and the stop reasons, so every role may read them. A
 * check's name, a commit and an item's reference stay in the records.
 */
import { FOLLOW_UP_CAUSES, FOLLOW_UP_RUN_TYPES, FOLLOW_UP_STOPS, FOLLOW_UP_TRIES, followUpFits, followUpPolicyOf, followUpsOf } from "@edgehero/pi-dispatch/follow-up";
import { DOLLAR_ENV_NAMES, effectiveCostCapMicros } from "@edgehero/pi-dispatch/money";
import { WORK_RECORDS_READ, makeWorkStore } from "@edgehero/pi-dispatch/work-record";
import { workItemOfRun } from "./work-view.mjs";

const DAY = 86_400_000;
/** How far back an automation's page sums, and how far the preview that turns them on looks at what shadow would have sent. */
export const FOLLOW_UP_SUM_DAYS = 30;
export const FOLLOW_UP_SHADOW_DAYS = 7;

/** The loaded entry's parts `followUpPolicyOf` judges, from the row a page shows (`normalizeTriggerForDisplay`). */
const entryOf = (t) => ({ on: { type: t.type }, run: { kind: t.forge, ...(typeof t.flow === "string" && { flow: t.flow }), ...(typeof t.command === "string" && { command: t.command }), ...(t.resume === true && { resume: true }), ...(Number.isSafeInteger(t.replicas) && { replicas: t.replicas }), ...(t.maxCostUsd !== undefined && { maxCostUsd: t.maxCostUsd }), ...(t.followUp !== undefined && { followUp: t.followUp }), ...reviewOfRow(t) } });
// Issue #1310: the automation's review, its grant's or its own, whose run on a follow-up's head the item's limit counts too.
const reviewOfRow = (t) => (t.mergeGrant?.review !== undefined ? { mergeGrant: { review: t.mergeGrant.review } } : t.review !== undefined ? { review: t.review } : {});

/**
 * This deployment's per-job limit in micros, null where it sets none, or undefined where the settings could not be read or
 * hold an amount nobody can parse: what a job may cost is then not known, and never said to be the trigger's own limit.
 */
export function deploymentCapOf({ rm, paths, env, fs }) {
  try {
    const view = rm.readSettingsView({ settingsFile: paths.settingsFile, fs });
    if (view?.invalid) return undefined;
    const own = view?.overlay?.maxCostUsd;
    return effectiveCostCapMicros(undefined, own !== undefined && own !== null ? own : env?.[DOLLAR_ENV_NAMES.maxCostUsd] || null);
  } catch {
    return undefined;
  }
}

/**
 * Issue #1310: the deployment's per-job cap as the item's limit counts it for a review with no cap of its own or the trigger's
 * (`followUpPolicyOf`'s `deploymentCapMicros`): the cap, null for none (no bound, as the worker counts it), and 0 where it could
 * not be read, so that a page never says a follow-up stops for a cap it does not know.
 */
export const reviewDeploymentCap = (deployment) => (Number.isSafeInteger(deployment) ? deployment : deployment === null ? null : 0);

/** What each may cost, `{ micros, from }`, under this deployment's limit too, the smallest of them all. */
export function eachUnder(each, deployment) {
  if (deployment === undefined) return { micros: null, from: null, unread: true };
  return deployment !== null && (each.micros === null || deployment < each.micros) ? { micros: deployment, from: "deployment" } : each;
}

/**
 * What a trigger's follow-ups are now, or null for one that can have none by what starts it: `{ mode, why, on, maxTries,
 * each: { micros, from }, itemMicros, fits, counted, said }`, `none` in place of the rest for one whose run leaves nothing to go back
 * to, that an issue's close starts, or whose own field does not load (`invalid`: then the file does not, and the worker goes on with
 * the last one that did, so a mode it says is never read as the default, on).
 * `fits` is false where a task's limit is under the limit of one try, which the worker judges by `counted`, the trigger's own cap
 * and never this deployment's: none of them starts (`followUpFits`). A review with no cap of its own or the trigger's is counted at
 * the deployment's (issue #1310), as the worker counts it: none at all where the deployment has none, and nothing where it was not
 * read or not given, so that a page never says none starts for a cap it does not know.
 * `fresh` is true for one that keeps no session: each is a new run on the same branch (issue #1569), and `unset` where its file says nothing of
 * them, so they are off until a person turns them on.
 * `mode` is what happens (`shadow` with `why` `forge-not-measured` on a forge that records only), `said` what its own field
 * says. `each` is the smallest of the follow-up's cap, the trigger's and the deployment's, and `from` whose it is.
 * `deployment` is this deployment's cap in micros, null for none, undefined where it could not be read.
 */
export function followUpSettingsOf(t, limits = {}) {
  // A default value would take an unread limit for none, and say that nothing bounds what nobody could read.
  const deployment = Object.hasOwn(limits, "deployment") ? limits.deployment : null;
  if (t?.type === "issue" && t.runKind !== "local") return { none: "issue" };
  if (!FOLLOW_UP_RUN_TYPES.includes(t?.type) || t.runKind === "local") return null;
  if (t.followUp?.invalid === true) return { none: "invalid" };
  let policy;
  const deploymentCapMicros = Object.hasOwn(limits, "deployment") ? reviewDeploymentCap(deployment) : 0;
  // Issue #1569: one that keeps no session gets a new run on the same branch, and only where its file says so. Until then it is off.
  const unset = t.resume !== true && t.followUp === undefined;
  try { policy = followUpPolicyOf(entryOf(unset ? { ...t, followUp: { mode: "off", on: FOLLOW_UP_CAUSES, maxTries: FOLLOW_UP_TRIES } } : t), { deploymentCapMicros }); } catch { return null; }
  if (policy === null) return { none: typeof t.command === "string" ? "command" : typeof t.flow !== "string" ? "flow" : "replicas" };
  const own = policy.capMicros;
  const each = eachUnder({ micros: own, from: own === null ? null : t.followUp?.maxCostUsd !== undefined ? "own" : "automation" }, deployment);
  const counted = { micros: own, from: own === null ? null : t.followUp?.maxCostUsd !== undefined ? "own" : "automation" };
  return { mode: policy.mode, why: policy.why, on: policy.on, maxTries: policy.maxTries, each, itemMicros: policy.maxItemMicros, fits: followUpFits(policy), counted, ...(policy.fresh === true && { fresh: true }), ...(unset && { unset: true }), said: { mode: unset ? "off" : t.followUp?.mode ?? "on", maxCostUsd: t.followUp?.maxCostUsd ?? null, maxItemUsd: t.followUp?.maxItemUsd ?? null } };
}

/** Whether a trigger with these settings starts follow-ups: they are on, its forge is measured, and one fits a task's limit. */
export const followUpsStart = (settings) => settings !== null && settings !== undefined && settings.none === undefined && settings.mode === "on" && settings.fits;

/**
 * Whether what each may cost rose between a preview and its Confirm: a limit of this deployment taken away or raised by then, or not
 * readable any more. The preview named an amount a person agreed to, so it is asked for again (`FOLLOW_UP_COST_MOVED`).
 */
export function eachRose(before, now) {
  if (before === null || before === undefined) return now !== null && now !== undefined;
  if (now === null || now === undefined || before.unread) return false;
  if (now.unread) return true;
  return before.micros !== null && (now.micros === null || now.micros > before.micros);
}

/**
 * How many follow-ups run now that `match` is true of (an active row of `snapshot`), or null where the running jobs were not read,
 * or not all of them: what turning them off, or a stop, leaves going (`followUpsGoOnText`).
 */
export function followUpsRunning(snapshot, match) {
  if (!Array.isArray(snapshot?.active) || snapshot.activeUnreachable === true) return null;
  return snapshot.active.filter((row) => row?.followUp !== null && typeof row?.followUp === "object" && match(row)).length;
}

/** Whether following the pull request's last one left it green: its checks passed, or it merged. */
const turnedGreen = (record) => record.pr?.state === "merged" || (record.pr?.state === "open" && record.checks?.state === "passed" && record.mergeable !== "conflict");

/**
 * The sums over `records`, the items' whole records, for the trigger at `index`: `{ sent, green, would, wouldWeek, stopped }`.
 *
 * SENT is every follow-up that cost something or still may: one refused at its pickup (`unrun`) ended free and is none. It
 * counts for the trigger its run carried, or, while it waits, for the one the item's change came from. GREEN is one a pull
 * request, the last sent, where that pull request passed or merged after it: one that was followed by another did not turn
 * it green. STOPPED is the last stop of an item a person has or had, by its reason.
 */
export function sumFollowUps(records, { index, now }) {
  const out = { sent: 0, green: 0, would: { checks: 0, conflict: 0 }, wouldWeek: { checks: 0, conflict: 0 }, stopped: Object.fromEntries(FOLLOW_UP_STOPS.map((why) => [why, 0])) };
  const since = now - FOLLOW_UP_SUM_DAYS * DAY;
  const week = now - FOLLOW_UP_SHADOW_DAYS * DAY;
  for (const record of records) {
    const f = followUpsOf(record);
    const makes = f.made === null || f.made.matched?.index === index;
    const runs = new Map((Array.isArray(record.runs) ? record.runs : []).map((run) => [run.runId, run]));
    const ours = (s) => (runs.has(s.jobId) ? runs.get(s.jobId).triggerIndex === index : makes);
    const sent = f.sent.filter((s) => s.at >= since && !(s.unrun === true && s.passed !== true) && ours(s));
    out.sent += sent.length;
    const last = f.sent.at(-1);
    if (last !== undefined && sent.includes(last) && last.pr === record.pr?.number && runs.get(last.jobId)?.final === true && turnedGreen(record)) out.green += 1;
    if (!makes) continue;
    for (const s of f.shadow) {
      if (s.at < since || !Object.hasOwn(out.would, s.cause)) continue;
      out.would[s.cause] += 1;
      if (s.at >= week) out.wouldWeek[s.cause] += 1;
    }
    if (f.stopped !== null && f.stopped.at >= since && Object.hasOwn(out.stopped, f.stopped.why)) out.stopped[f.stopped.why] += 1;
  }
  return out;
}

/**
 * `{ ofRuns({ runs, whole, index, now }) }`: the sums over the items `runs` worked on (the trigger's own run records, newest
 * first), with `partial` where the history or the records were not read whole, or `{ unread: true }` where Valkey did not
 * answer. One command, at most `WORK_RECORDS_READ` items, the newest.
 */
export function makeFollowUpTotals({ redis }) {
  const store = makeWorkStore({ redis });
  return {
    async ofRuns({ runs, whole, index, now }) {
      const recent = (Array.isArray(runs) ? runs : []).filter((r) => Date.parse(r?.endedAt ?? r?.startedAt ?? "") >= now - FOLLOW_UP_SUM_DAYS * DAY);
      const items = [...new Set(recent.map(workItemOfRun).filter((item) => item !== null))];
      const got = await store.readMany(items);
      if (got.error !== undefined) return { unread: true };
      return { ...sumFollowUps(Object.values(got.records), { index, now }), ...(whole !== true || got.unread > 0 || items.length > WORK_RECORDS_READ ? { partial: true } : {}) };
    },
  };
}
