/**
 * Which run records are a trigger's: one rule, for every page that counts a trigger's runs (issue #988). `/automation/triggers`,
 * a trigger's own page and a project's page each had a rule of their own, and counted one history three ways: a
 * project's page took a record's row number alone, a trigger's page the row number and the type, and `/automation/triggers` the
 * row number, the type and the forge.
 *
 * A record needs the persisted raw index AND kind/type, or the cron id (`cronRunOf`, any id length: a record is this
 * deployment's own history), or the id of an After a merge automation, or a local event's own identity. A shared flow alone is never attribution, and neither is
 * a row number alone: rows are renumbered when one is added or deleted before them.
 */
import { cronRunOf } from "@edgehero/pi-dispatch/bullmq-internals";
import { mainRunOf, recordTypeMatches } from "@edgehero/pi-dispatch/trigger-identity";

/**
 * The same rule for a job at work now, whose row (`active`) names the automation that queued it and its type, and of a schedule's or a test
 * of main its id alone. A command's job is found by its own generation, never here.
 */
export function activeMatchesTrigger(row, trigger) {
  if (trigger === null || typeof trigger !== "object" || trigger.runKind === "local" && trigger.type !== "cron") return false;
  const byId = trigger.type === "cron" || trigger.type === "after_merge";
  return recordMatchesTrigger(byId ? { jobId: row?.jobId, kind: typeof trigger.repository === "string" && trigger.forge ? trigger.forge : "local" } : row, trigger);
}

export function recordMatchesTrigger(record, trigger) {
  if (trigger.type === "cron") {
    const run = cronRunOf(record?.jobId);
    // Issue #834: a cron run on a repository (a cron trigger naming its repository) is recorded with its forge's kind, a
    // folder run with "local".
    return record?.kind === (typeof trigger.repository === "string" && trigger.forge ? trigger.forge : "local") && run !== null && run.id === trigger.id;
  }
  // Issue #1581: a test of main is named by its id as a schedule's run is.
  if (trigger.type === "after_merge") return record?.kind === trigger.forge && mainRunOf(record?.jobId)?.id === trigger.id;
  if (trigger.runKind === "local") return record?.kind === "local" && record?.localEvent?.id === trigger.id && record?.localEvent?.forge === trigger.forge && record?.localEvent?.type === trigger.type && record?.localEvent?.digest === trigger.localEventDigest;
  return Number.isSafeInteger(record?.triggerIndex) && record.triggerIndex === trigger.index && recordTypeMatches(record, trigger.type) && record.kind === trigger.forge;
}
