/**
 * What the pages and the planner of issue #1293's triggers-file forms (PR 7) share, and nothing that writes: the keys of
 * a trigger's `run` a person sets on its page, the digest a rule's or a source's form carries of the value its page drew,
 * and the read of the entries those forms change. The planner (`file-forms.mjs`) is loaded by the console's `cli.mjs`
 * alone; a panel imports this module instead, so drawing a form never reaches the planner.
 */
import { createHash } from "node:crypto";
import * as nodeFs from "node:fs";
import { isNoLimit } from "@edgehero/pi-dispatch/no-limit";

/**
 * The keys of a trigger's `run` a person sets on its page with `trigger-run-set`: every key the trigger page listed under
 * "Read only here" but `kind`, and `retainSandbox`. `kind` stays as it is: it follows what starts the trigger, and a
 * trigger of another kind is a new trigger. The keys of What its jobs get (`CARD_FIELDS`) and of the Edit form keep their
 * own forms.
 */
export const TRIGGER_RUN_PERSON_KEYS = Object.freeze(["image", "skillsDir", "secrets", "secretFiles", "secretsProfile", "secretBundle", "resume", "awaitInput", "pauseHours", "waitFor", "replicas", "instructions", "task", "folder", "repository", "command", "worker", "github", "mayMerge", "mergeGrant", "portfolio", "roadmap", "roadmapDrive", "healthRepair", "proposeViews", "gates", "gateTimeout", "gateBudgetRaiseUsd", "idleTimeoutMinutes", "stallTimeoutMinutes", "maxMinutes", "privateEndpoints", "locks", "requires", "thinkingLevel", "auxiliaryModels", "optionalModels", "retainSandbox", "council", "review", "knowledge", "proposeNotes", "onlyWhenOff", "agent"]);

const plain = (v) => v !== null && typeof v === "object" && !Array.isArray(v);

/**
 * Issue #1567: a list of lock names from a box as `run.locks` holds it, each in `giveBack` given back while a question waits
 * (`whilePaused`), and any other as `before` wrote it. With no `giveBack` the names keep what the file says of each, so a form
 * that asks only for names changes nothing else. Null where `giveBack` names a lock the list does not.
 */
export function locksWritten(names, giveBack, before) {
  const was = new Map((Array.isArray(before) ? before : []).filter(plain).map((lock) => [lock.name, lock]));
  const gives = giveBack ?? [...was.values()].filter((lock) => lock.whilePaused === "give-back").map((lock) => lock.name);
  if (giveBack !== undefined && giveBack.some((name) => !names.includes(name))) return null;
  return names.map((name) => (gives.includes(name) ? { name, whilePaused: "give-back" } : was.has(name) && was.get(name).whilePaused !== "give-back" ? was.get(name) : name));
}

/** The names in a `run.locks` list that are given back while a question waits. */
export const locksGivenBack = (locks) => (Array.isArray(locks) ? locks.filter((lock) => plain(lock) && lock.whilePaused === "give-back" && typeof lock.name === "string").map((lock) => lock.name) : []);

/** A rule's or a source's digest, as its page draws it into its form: the value as JSON. */
export const fileFormValueDigest = (value) => createHash("sha256").update(JSON.stringify(value ?? null)).digest("hex");

/**
 * The watch rules, watch sources, answer rules and dispatchers as the file holds them, each with the digest its form carries, for
 * an operator's page alone (a rule holds secret names and queries): `{ watchRules, watchSources, answerRules, dispatchers }`, or
 * `{ unread }` for a file that could not be read. A missing file holds none of them.
 */
export function readFileFormEntries({ triggersPath, fs = nodeFs } = {}) {
  if (typeof triggersPath !== "string" || triggersPath === "") return { unread: "no triggers file is named" };
  let doc;
  try {
    doc = JSON.parse(fs.readFileSync(triggersPath, "utf8"));
  } catch (error) {
    if (error?.code === "ENOENT") return { watchRules: [], watchSources: [], answerRules: [], dispatchers: [], mainTests: [], mayLook: [], labelAutomations: [] };
    return { unread: typeof error?.code === "string" ? error.code : "does not parse" };
  }
  if (!plain(doc)) return { unread: "does not hold an object" };
  const triggers = Array.isArray(doc.triggers) ? doc.triggers : [];
  return {
    watchRules: triggers.flatMap((entry, index) => (entry?.on?.type === "watch" && typeof entry.on.id === "string" ? [{ id: entry.on.id, index, entry, digest: fileFormValueDigest(entry) }] : [])),
    watchSources: plain(doc.watchSources) ? Object.entries(doc.watchSources).map(([id, source]) => ({ id, source, digest: fileFormValueDigest(source) })) : [],
    answerRules: Array.isArray(doc.answerRules) ? doc.answerRules.flatMap((rule) => (typeof rule?.id === "string" ? [{ id: rule.id, rule, digest: fileFormValueDigest(rule) }] : [])) : [],
    // Issue #1581: the tests of main after a merge, each with what its Edit tab's form is drawn from.
    mainTests: triggers.flatMap((entry, index) => (entry?.on?.type === "after_merge" && typeof entry.on.id === "string" && Array.isArray(entry.on.paths) && plain(entry.run) ? [{ id: entry.on.id, index, entry, digest: fileFormValueDigest(entry) }] : [])),
    // Issue #1359: the learning automations, which New automation's learning form changes by the same digest.
    dispatchers: plain(doc.dispatchers) ? Object.entries(doc.dispatchers).map(([id, dispatcher]) => ({ id, dispatcher, digest: fileFormValueDigest(dispatcher) })) : [],
    // Issue #1268: what one of them may start, by name, as the file's own rules have it (`readStarts`, dispatcher-contract.mjs): the watch
    // rules that start an investigation, and the label automations whose name is theirs alone, that run one paid job with a cap on a forge
    // where a watch rule keeps an issue. `perWorkflow` is what one run of a rule may cost, which its workflow's own limit must hold.
    mayLook: triggers.flatMap((t) => (t?.on?.type === "watch" && typeof t.on.id === "string" && plain(t.run) && (t.run.mode ?? "investigate") === "investigate" ? [{ id: t.on.id, perRun: typeof t.run.maxCostUsd === "string" ? t.run.maxCostUsd : null }] : [])),
    labelAutomations: triggers.filter((t) => t?.on?.type === "label" && typeof t.name === "string" && triggers.filter((x) => x?.name === t.name).length === 1 && t.run?.command === undefined && (t.run?.replicas ?? 1) === 1 && t.run?.maxCostUsd !== undefined && !isNoLimit(t.run.maxCostUsd) && triggers.some((w) => w?.on?.type === "watch" && w.run?.issue?.kind === t.run.kind)).map((t) => t.name),
  };
}
