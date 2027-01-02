/**
 * The triggers file's fields a page used to send a person to the file for (issue #1293, section B, PR 7), each now a
 * person's form, previewed and confirmed through the console's one pipeline, audited, and written through the file's
 * one funnel (`writeTriggers`) against the bytes the preview read:
 *
 *   trigger-run-set   one key of a trigger's `run` that the trigger page used to list under "Read only here": its job
 *                     image, its skills folder, its secrets, waits, limits, grants and the rest (`TRIGGER_RUN_PERSON_KEYS`).
 *                     `value` absent or null removes the key; `keyOrder` (an Undo's) puts the run's keys back in order.
 *   trigger-put-back  the models, the limits and the instructions a trigger had before a person changed them (issue #1724), in one write
 *   trigger-arm       a spent one-shot armed again: `on.disarmed` removed, the entry kept at its place, so its raw index,
 *                     every run record's identity, stays (`INT-TRIGGERS-FILE-CONTRACT`, the sentinel). With `disarmed`,
 *                     the mark written back: the Undo, a person marking it spent as the contract allows.
 *   main-set          a test of main after a merge (issue #1581), added or changed by its form's boxes, or as its Undo puts it back.
 *   watch-rule-set    a watch rule added, changed or deleted (`rule` null), by its id, on Watch.
 *   watch-source-set  a watch source added, changed or deleted, by its id, on Watch.
 *   answer-rule-set   an answer rule (`answerRules`) added, changed or deleted, by its id, on the answer rules' page.
 *   trigger-follow-up the follow-ups a trigger's pull requests get (`run.followUp`, issue #1309): a mode alone, from a button, or
 *                     every setting, from the form (`form`); `followUp` whole is an Undo's. What it may cost is said by its
 *                     action (`file-form-actions.mjs`), which reads this deployment's limit.
 *   watch-set         a watch source and the rule on it in one write (issue #1359), from New automation's watch form or a rule's
 *                     Edit tab, its boxes laid over what the page drew (`watch-learn-forms.mjs`); `source` and `rule` are an Undo's.
 *   health-set        one health target, its source and the rule that keeps its issue, in one write (issue #1316)
 *   dispatcher-set    a learning automation, a dispatcher of the `dispatchers` block (issue #1359), from New automation's learning
 *                     form the same way; `dispatcher` is an Undo's.
 *
 * NO TOOL REACHES THIS MODULE, the owner's decision of 2026-12-09 ("no agent tool gets any of it"): only the console's own
 * `cli.mjs` builds it and hands it to the actions through `ctx.a.fileForms`, which no tool's context carries, and the
 * policy of each action is `person` (`action-policy.mjs`). `file-forms-boundary.test.mjs` walks every tool's import graph.
 *
 * WHAT A PAGE SAW. A trigger's form carries the digest of the entry its page drew (`pageDigest`), and a rule's or a
 * source's the digest of the value its page drew (`expectedDigest`), so a file reordered or edited since the page was
 * drawn is refused rather than changing whatever now sits there; the Confirm's own `expect` covers the minutes between
 * the preview and the Confirm. A refusal of the loader is said in its own words: every preview dry-runs the funnel.
 *
 * ONE CHANGE, ONE WAY BACK. Each Undo is the same action with the old value, previewed the same way, and it writes the
 * very bytes the file held where the file was in the writer's layout; where it was not, the preview says the first write
 * puts the whole file in that layout, and the Undo puts the values back. An Undo never carries a secret reference:
 * changing `run.secrets` or `run.secretFiles` has no Undo button, and says so.
 */
import { createHash } from "node:crypto";
import * as nodeFs from "node:fs";
import { basename } from "node:path";
import { modelSelectionProblem, namedPoolOf } from "@edgehero/pi-dispatch/model-ref";
import { reviewCapOf } from "@edgehero/pi-dispatch/review-stage";
import { poolMixes } from "./model-pool-plans.mjs";
import { hasOwnLimit } from "./models-view.mjs";
import { ANSWER_ID_RE } from "@edgehero/pi-dispatch/answerer";
import { FOLLOW_UP_CAUSES, FOLLOW_UP_MODES, FOLLOW_UP_TRIES, FOLLOW_UP_TRIES_MAX } from "@edgehero/pi-dispatch/follow-up";
import { formatMicros, parseUsdMicros } from "@edgehero/pi-dispatch/money";
import { classMode } from "@edgehero/pi-dispatch/merge-grant";
import { isNoLimit } from "@edgehero/pi-dispatch/no-limit";
import { triggersFileText, writeTriggers } from "@edgehero/pi-dispatch/triggers-file";
import { WATCH_BODY_MAX, WATCH_ID_RE, isHealthSource, watchFormatOf } from "@edgehero/pi-dispatch/watch-contract";
import { DISPATCHER_ID_RE, validateDispatchers } from "@edgehero/pi-dispatch/dispatcher-contract";
import { workflowConfigDigest } from "@edgehero/pi-dispatch/dispatcher-workflow-runtime";
import { DISPATCHER_FORM_FIELDS, WATCH_FORM_FIELDS, WORKFLOWS_STOP_LINE, FORMAT_WORDS, checkedWords, dispatcherFromForm, watchFromForm } from "./watch-learn-forms.mjs";
import { FORK_THINKING_LEVELS } from "@edgehero/pi-dispatch/fork-job";
import { dryRunFs } from "./console/actions.mjs";
import { locksGivenBack, locksWritten, TRIGGER_RUN_PERSON_KEYS, fileFormValueDigest } from "./file-form-fields.mjs";
import { MAIN_FORM_FIELDS, MAIN_TESTS_START, fixLabelsOf, limitsRaised, mainFixStarts, mainFormValues, mainFromForm, ownCapOf, pathsAdded } from "./main-check-form.mjs";
import { MAIN_ROUNDS_MAX } from "@edgehero/pi-dispatch/main-check";
import { HEALTH_FORM_FIELDS, healthFromForm } from "./health-forms.mjs";
import { FOLLOW_UP_GOES_ON_TEXT, FOLLOW_UP_NONE_WORDS, followUpCausesText, followUpEachText, followUpItemText, followUpNoneFitsText, followUpTriesText } from "./follow-up-words.mjs";
import { followUpSettingsOf, followUpsStart } from "./follow-up-view.mjs";
import { normalizeTriggerForDisplay, writeInputs } from "./read-model.mjs";
import { repairsLeftLines } from "./repairs-left.mjs";
import { rowName, triggerEntryDigest, triggerRowName } from "./trigger-edit-core.mjs";
import { automationName } from "@edgehero/pi-dispatch/automation-name";
import { CHANGE_FIELDS, valueChange } from "./automation-changed.mjs";

/** The triggers-file actions this module plans. `envelope-rebase` is the other of issue #1293's forms, a Valkey write. */
export { TRIGGER_RUN_PERSON_KEYS, fileFormValueDigest };
export const FILE_FORM_ACTIONS = Object.freeze(["trigger-run-set", "trigger-put-back", "trigger-arm", "watch-rule-set", "watch-source-set", "answer-rule-set", "trigger-follow-up", "main-set", "watch-set", "dispatcher-set", "health-set"]);

/** The keys whose values are secret references: said by name, never shown, never carried by an Undo. */
const SECRET_KEYS = Object.freeze(["secrets", "secretFiles"]);
/** The keys whose values are a person's prose: said by their length, the diff shows them. */
const PROSE_KEYS = Object.freeze(["instructions", "task"]);

const sha = (text) => createHash("sha256").update(text).digest("hex");
const DIGEST_RE = /^[0-9a-f]{64}$/;
const plain = (v) => v !== null && typeof v === "object" && !Array.isArray(v);
const same = (a, b) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);
const refuse = (refusal, status = 400) => ({ refusal, status });
const short = (text, max = 120) => (text.length > max ? `${text.slice(0, max - 1)}…` : text);
const listed = (names) => (names.length <= 1 ? names.join("") : `${names.slice(0, -1).join(", ")} and ${names.at(-1)}`);
const namesOf = (value) => (plain(value) ? Object.keys(value) : Array.isArray(value) ? value.map((x) => (plain(x) ? x.name : x)).filter((x) => typeof x === "string") : []);
const added = (before, after) => namesOf(after).filter((name) => !namesOf(before).includes(name));

/** A run value as a preview line says it: names only for secrets, a length for prose, else its JSON, cut. */
function said(key, value) {
  if (value === undefined) return "not set";
  if (SECRET_KEYS.includes(key)) return namesOf(value).length ? `the names ${listed(namesOf(value))}` : "no names";
  if (PROSE_KEYS.includes(key)) return typeof value === "string" ? `a text of ${value.length} characters` : short(JSON.stringify(value));
  return short(typeof value === "string" ? value : JSON.stringify(value));
}

/** A number of a run key, or null where it is not one. */
const num = (value) => (typeof value === "number" && Number.isFinite(value) ? value : typeof value === "string" && /^\d+(\.\d+)?$/.test(value.trim()) ? Number(value) : null);
const grew = (before, after) => (num(after) !== null && (num(before) === null || num(after) > num(before)));

/**
 * What a change of `run.<key>` lets its jobs do that they could not, on its own line (the owner's decision: a change that
 * widens what jobs may do, merging, egress, private endpoints, the job image, shows on its own line), or null.
 */
/** pi's thinking levels in order (`FORK_THINKING_LEVELS`), for whether a change of `run.thinkingLevel` raises it. */
const THINKING_ORDER = FORK_THINKING_LEVELS;

/** Whether the parts of a grant beside its classes and its second agent only got narrower: fewer paths, files or lines, and the rest as it was. */
function grantNarrows(was, is) {
  const apart = ({ paths: _paths, maxFiles: _files, maxLines: _lines, allowManifests: _manifests, ...others }) => others;
  const less = (key) => num(is[key]) !== null && num(was[key]) !== null && num(is[key]) <= num(was[key]);
  return same(apart(was), apart(is)) && added(was.paths, is.paths).length === 0 && less("maxFiles") && less("maxLines") && (is.allowManifests !== true || was.allowManifests === true);
}

/** What a change of a grant's second agent opens: without it nobody reads a change before it merges, and another one reads it differently. A lower limit opens nothing. */
function reviewWidens(was, is) {
  if (same(was, is) || !plain(was)) return null;
  if (!plain(is)) return "Merging: no second agent reads a change before it merges.";
  const parts = [
    was.flow !== is.flow ? `with the skill ${is.flow} and no longer ${was.flow}` : null,
    was.maxCostUsd !== undefined && (is.maxCostUsd === undefined || grew(was.maxCostUsd, is.maxCostUsd)) ? `up to ${is.maxCostUsd === undefined ? "this automation's own cap" : `$${is.maxCostUsd}`} each, which was $${was.maxCostUsd}` : null,
    was.pool !== is.pool ? `on ${is.pool === undefined ? "the models of its work" : `a model from the pool ${is.pool}`}` : null,
  ].filter((part) => part !== null);
  return parts.length === 0 ? null : `Merging: its second agent reads a change ${parts.join(", ")}.`;
}

/**
 * What an edit of a merge grant opens (issue #834), a sentence for each: what it covers now, where that changed; and what a class or the parts
 * of a change no longer keep back (issues #1315 and #1319). Null where it only narrows a switch, which merges less.
 */
function mergeGrantWidens(was, is) {
  if (!plain(is) || same(is, was)) return null;
  const rest = ({ classes: _classes, together: _together, review: _review, ...grant }) => grant;
  const sorted = (grant, cls) => (Array.isArray(grant?.classes?.[cls]) ? grant.classes[cls] : []);
  const low = added(sorted(was, "low"), sorted(is, "low"));
  // A path off a low class that is in shadow is normal, which merges where that does: it is held back no longer.
  const freed = was === null || classMode(was, "low") === "merge" || classMode(is, "normal") !== "merge" ? [] : added(sorted(is, "low"), sorted(was, "low")).filter((path) => !sorted(is, "person").includes(path));
  const person = was === null ? [] : added(sorted(is, "person"), sorted(was, "person"));
  const lines = [
    was === null || (!same(rest(was), rest(is)) && !grantNarrows(rest(was), rest(is))) ? `Merging: its grant covers ${Array.isArray(is.paths) ? is.paths.join(", ") : "its paths"}, at most ${is.maxFiles ?? "?"} files and ${is.maxLines ?? "?"} lines${is.allowManifests ? ", manifests and lockfiles included" : ""}.` : null,
    low.length > 0 ? `Merging: a change of ${low.join(", ")} alone is low, which ${plain(is.review) ? "asks no second agent" : "has a record and a mode of its own"}.` : null,
    freed.length > 0 ? `Merging: a change of ${freed.join(", ")} is no longer low, which is in shadow, and merges as the rest does.` : null,
    person.length > 0 ? `Merging: ${person.join(", ")} ${person.length === 1 ? "is" : "are"} no longer always a person's.` : null,
    was === null ? null : reviewWidens(was.review, is.review),
    was?.together === true && is.together !== true ? "Merging: a part of a change across repositories merges without waiting for the others." : null,
  ].filter((line) => line !== null);
  return lines.length === 0 ? null : lines.join(" ");
}

/** Whose cap a review with none of its own runs under. */
const capBeside = (run) => (run === undefined || run?.maxCostUsd !== undefined ? "this automation's own cap" : "what the deployment allows");
/** Issue #1683: what a review without a limit meets on a pool that may mix who pays. This form reads no login, so it says where, and not that it does. */
function reviewUnlimited(run, review, modelPools) {
  const name = review.pool ?? namedPoolOf(run?.modelSelection), own = run?.modelSelection;
  const pools = typeof name === "string" ? Object.values(plain(modelPools) ? modelPools : {}).flatMap((named) => (plain(named) && Object.hasOwn(named, name) ? [named[name]] : [])) : modelSelectionProblem(own) === null ? [own] : [];
  const mixed = pools.filter((pool) => Array.isArray(pool?.candidates) && poolMixes(pool, null));
  if (hasOwnLimit(reviewCapOf(review, run ?? {})) || mixed.length === 0) return null;
  return `It has no limit of its own, and ${mixed.length < pools.length ? "a version of " : ""}${typeof name === "string" ? `the pool ${name}` : "the pool of the work"} holds models of more than one provider: where a subscription pays for one of them and an API key for another, its reviews are refused (auth-route-unbounded). Give it a number`;
}
const WIDENS = Object.freeze({
  // Issues #1605 and #1606: whose plan pays. Only an entry put back whole brings one here: each has a preview of its own.
  logins: (b, a) => `Who pays: its jobs run on ${a === undefined ? "their project's login, or their machine's default" : Object.entries(a).map(([provider, id]) => `${id} for ${provider}`).join(", ")}.`,
  onlyLogins: (b, a) => (a === undefined ? "Who pays: its jobs may go on with another login when their plan is full." : `Who pays: its jobs are held to ${Object.entries(a).map(([provider, only]) => (only === true ? `the one login it names for ${provider}` : `the group ${only} for ${provider}`)).join(", ")}, and to no other.`),
  planCredit: (b, a) => (a === true ? "Billing: when its login's plan is full, its jobs may use the credit that plan includes." : a === undefined && b === false ? "Billing: its jobs use an included credit that is for every automation again." : null),
  image: (b, a) => `The job image: what its jobs run, with their credentials inside, is ${a === undefined ? "each host's own job image" : a}${b === undefined ? ", where it was each host's own" : `, where it was ${b}`}.`,
  command: (b, a) => (a !== undefined ? `What runs: the command ${short(String(a))}, inside its job's container.` : null),
  folder: (b, a) => (a !== undefined ? `The folder its jobs mount: ${a}.` : null),
  skillsDir: (b, a) => (a !== undefined ? `The skills its jobs load: the folder ${a} on each host that runs them.` : null),
  worker: (b, a) => (a !== undefined ? `The host that runs it: ${a}.` : null),
  mayMerge: (b, a) => (a === true && b !== true ? "Merging: its jobs may merge a pull request through the forge's checks and approvals." : null),
  mergeGrant: (b, a) => mergeGrantWidens(plain(b) ? b : null, a),
  privateEndpoints: (b, a) => (added(b, a).length ? `Private endpoints: its jobs may reach ${listed(added(b, a))}.` : null),
  // Issue #1394: a lock taken away lets its jobs run beside the jobs of every other trigger that names it.
  // Issue #1567: and one given back while a question waits lets another job change what it guards before this one goes on.
  locks: (b, a) => {
    const gives = locksGivenBack(a).filter((name) => !locksGivenBack(b).includes(name));
    const lines = [
      ...(added(a, b).length ? [`Overlap: its jobs no longer wait for ${listed(added(a, b))}, so they may run beside another trigger's job that names ${added(a, b).length === 1 ? "it" : "them"}.`] : []),
      ...(gives.length ? [`Overlap: while a job of it waits for an answer, another job may take ${listed(gives)}. Only for a lock that makes jobs take turns, never for a stack or a device a job may leave half changed.`] : []),
    ];
    return lines.length === 0 ? null : lines.join(" ");
  },
  pauseHours: (b, a) => (grew(b ?? 0, a) ? `Credentials: a job that asks keeps its container, with the keys and secrets it was given in it, up to ${a} ${a === 1 ? "hour" : "hours"}, where ${b === undefined ? "it was gone at once" : `it was up to ${b}`}. A GitHub App's token and a model relay's end as it pauses. Nothing runs in it meanwhile.` : null),
  // Issue #1321: a label no longer required lets its jobs, credentials and all, run on a machine without it. A job in line
  // keeps the labels it was queued with.
  requires: (b, a) => (added(a, b).length ? `Where it runs: new jobs may run on a machine without ${listed(added(a, b))}.` : null),
  secrets: (b, a) => (added(b, a).length ? `Credentials: its jobs get ${listed(added(b, a))}.` : null),
  secretFiles: (b, a) => (added(b, a).length ? `Credentials: its jobs get the files ${listed(added(b, a))}.` : null),
  secretsProfile: (b, a) => (!same(a, b) ? `Credentials: its secrets are read by the resolver ${a ?? "named default"}.` : null),
  secretBundle: (b, a) => (b === false && a !== false ? "Credentials: its jobs get their project's secret bundle." : null),
  github: (b, a) => (a === true && b !== true ? "A forge token: its jobs get the per-job GitHub token." : null),
  // An empty list is a person's word that it needs every helper: taken away, the list of the machine counts again.
  optionalModels: (b, a) => (Array.isArray(b) && a === undefined ? "Helpers: its jobs may go without the helpers that their machine's PI_OPTIONAL_MODELS names." : added(b, a).length ? `Helpers: its jobs start, and go on, without ${listed(added(b, a))} while its plan is full or it is signed out.` : null),
  auxiliaryModels: (b, a) => (added(b, a).length ? `Billing: its jobs may also bill ${listed(added(b, a))}.` : null),
  // Issue #1409: a higher thinking level is more output tokens on every call its jobs make, so a raise is said on its own
  // line. Absent is pi's default, `medium`, on BOTH sides: removing `low` raises the jobs to `medium`, and indexOf of an
  // absent level would read as below every level and say nothing. pi's order, `THINKING_ORDER`; an unknown word is the
  // loader's refusal, never a widening this line can judge. A job already queued with no level takes the new one at pickup.
  thinkingLevel: (b, a) => (THINKING_ORDER.indexOf(a ?? "medium") > THINKING_ORDER.indexOf(b ?? "medium") ? `Spend: its jobs think at ${a === undefined ? "pi's default, medium" : a}${b === undefined ? ", where they used pi's default, medium" : `, where they thought at ${b}`}, jobs already queued without a level too, which is more tokens on every call (each model runs at the nearest level it has).` : null),
  replicas: (b, a) => (grew(b ?? 1, a) ? `Spend: each event starts up to ${a} sandboxes.` : null),
  gateBudgetRaiseUsd: (b, a) => (grew(b, a) ? `Spend: an approval may raise a job's cap by up to $${a}.` : null),
  maxMinutes: (b, a) => (a === undefined && b !== undefined ? "Time: its jobs run under the deployment's time limit." : grew(b, a) ? `Time: its jobs may run up to ${a} minutes.` : null),
  // Issue #1316: `healthRepair` widens nothing: it records what it would start, and starts nothing. Nor does `proposeViews` (issue #1328):
  // what its jobs ask for with it shows nothing until a person adopts it.
  roadmapDrive: (b, a) => (a === true && b !== true ? "Starts: its roadmap's drive may start runs with no label." : null),
  // Issue #1317: what a person adopted reaches its jobs, and its jobs may say something back, which reaches nobody but you.
  knowledge: (b, a) => (a === true && b !== true ? "Reads: its jobs get what the project knows, the answers a person adopted, in a file. No run of a pull request from another repository does." : null),
  proposeNotes: (b, a) => (a === true && b !== true ? "Notes: its jobs may each propose up to 3 notes for the project. Only a person adopts one. They need a job image that has the tool; an older image refuses its jobs until it is rebuilt." : null),
  // Issue #1626: a schedule without its condition, or with another, runs on days it was left out.
  onlyWhenOff: (b, a) => (plain(b) && !same(a, b) ? `Spend: it no longer ends free on a day the health target ${b.target} is met${plain(a) ? `, and does on a day ${a.target} is` : ", so it runs at every hour of its schedule"}.` : null),
  // Issue #1310: a review bought on every head once its checks passed, with nobody asking, or one that may now cost more.
  review: (b, a, run) => (plain(a) && (!plain(b) || grew(b.maxCostUsd ?? null, a.maxCostUsd ?? null) || (b.maxCostUsd !== undefined && a.maxCostUsd === undefined)) ? `Spend: a second agent reviews each head of its pull requests once the checks passed, with the skill ${a.flow}, up to ${a.maxCostUsd === undefined ? capBeside(run) : `$${a.maxCostUsd}`} each, on ${typeof a.pool === "string" ? `a model from the pool ${a.pool}` : run?.modelSelection !== undefined ? "a model from the pool of its work" : "its model"}, with nobody asking.` : null),
});

/** What a change needs that widens nothing, by its key: a job of an image without the tool is refused before it starts (issue #1328). */
const RUN_NEEDS = Object.freeze({
  proposeViews: (a) => (a === true ? "Its jobs may each propose one view of the project, which shows nothing until a person adopts it. They need a job image that has the tool; an older image refuses its jobs until it is rebuilt" : null),
});

/** The sentence of a change of `run.<key>`. */
function changeLine(key, before, after) {
  if (after === undefined) return `run.${key}: ${said(key, before)} removed.`;
  if (before === undefined) return `run.${key}: ${said(key, after)}, where this trigger set none.`;
  return `run.${key}: ${said(key, before)} to ${said(key, after)}.`;
}

/**
 * The words of the automation's own switch (`run.council`, issue #1242), which is no field of a form but one question: does its
 * project's council look at its requests before they reach a person. Null for any value but on and off, which the general words say.
 */
function councilWords(entry, index, before, after) {
  if (after !== undefined && typeof after !== "boolean") return null;
  const [name, on] = [automationName(entry, index), after !== false];
  const said = on ? "the council looks first" : "its requests come to you without the council";
  return {
    title: on ? `Let the council look first at ${name}` : `Take the council off ${name}`,
    lines: on
      ? ["The council looks first: each request of its runs goes to its project's council, where it has one, before it reaches you", "Each member's provider reads the request, and each council may cost up to its cap"]
      : ["Its requests come to you without the council, and so do those of runs they start"],
    undoWords: before === false ? `Take the council off ${name} again` : `Let the council look first at ${name} again`,
    done: `${name}: ${said}`,
  };
}

/**
 * The words of an automation's own review (`run.review`, issue #1310): a second agent's read of each head once its checks passed,
 * which a person adds, changes or takes off. Null for a value that is not one, which the general words say and the loader refuses.
 */
function reviewWords(entry, index, before, after, modelPools) {
  if (after !== undefined && !plain(after)) return null;
  const name = automationName(entry, index);
  const cap = (r) => (r.maxCostUsd === undefined ? `up to ${capBeside(entry.run)}` : `up to $${r.maxCostUsd}`);
  const said = (r) => `a second agent reviews each head once its checks passed, with the skill ${r.flow}${typeof r.pool === "string" ? ` on a model from the pool ${r.pool}` : ""}, ${cap(r)} each`;
  if (after === undefined) {
    return { title: `Take the review off ${name}`, lines: ["No second agent reviews its changes any more: what its pull requests need is the checks and a person", "A review already asked for a head still runs and is kept"], undoWords: `Put the review back on ${name}`, done: `${name}: no review` };
  }
  return {
    title: plain(before) ? `Change the review of ${name}` : `Add a review to ${name}`,
    lines: [`${said(after).charAt(0).toUpperCase()}${said(after).slice(1)}`, "It reads the change with no token; what it finds is on the run page and the task, for operators, and what is beside the task's Done means goes to an issue, or on the same one where that is open", "A rejection with findings goes back to the job as a follow-up where follow-ups are on, counting toward the same tries", reviewUnlimited(entry.run, after, modelPools)].filter((line) => line !== null),
    undoWords: plain(before) ? `Put the review of ${name} back as it was` : `Take the review off ${name} again`,
    done: `${name}: ${said(after)}`,
  };
}

/** A run with `key` set to `value` (undefined removes it), its keys in `order` where one is given. */
function runWith(run, key, value, order = null) {
  const next = { ...(plain(run) ? run : {}) };
  if (value === undefined) delete next[key];
  else next[key] = value;
  if (order === null) return next;
  return Object.fromEntries(order.map((k) => [k, next[k]]));
}

/** The document with its triggers replaced: `triggers` keeps its place among the top-level keys. */
const withTriggers = (doc, triggers) => ({ ...doc, triggers });

/** What a trigger's follow-ups are as `entry` says them now, before this deployment's limit: null for one that can have none. */
const followUpsOfEntry = (entry) => followUpSettingsOf(normalizeTriggerForDisplay(entry));
/** The modes by how much they start, so a change that only goes down them stops paid runs and starts none. */
const MODE_RANK = Object.freeze({ off: 0, shadow: 1, on: 2 });
const MODE_SAID = Object.freeze({ on: "on", shadow: "in shadow", off: "off" });
/** An amount as a form sends it: text, a leading dollar sign allowed; empty or absent is no limit of its own. */
const amountIn = (value) => (typeof value === "string" && value.trim() !== "" ? value.trim().replace(/^\$\s*/, "") : undefined);
const above = (after, before) => before !== null && (after === null || after > before);

/**
 * The next `run.followUp`: the old one with what the form changed, and a field this does not change left as the file has it
 * (absent included), so a save says only what a person said. `{ refusal }` for a body no form sends.
 */
function followUpNext(before, body, unsaid) {
  const said = plain(before) ? { ...before } : {};
  if (body.mode !== undefined) {
    if (!FOLLOW_UP_MODES.includes(body.mode)) return refuse(`mode must be one of ${FOLLOW_UP_MODES.join(", ")}`);
    if (body.mode !== (said.mode ?? unsaid)) said.mode = body.mode;
  }
  if (body.form === true) {
    const on = ["checks", "conflict"].filter((cause) => body[cause] === true);
    if (on.length === 0) return refuse("choose failed checks, merge conflicts or both; to have none sent, choose Off");
    const was = Array.isArray(said.on) ? said.on : FOLLOW_UP_CAUSES;
    if (on.length !== was.length || on.some((cause) => !was.includes(cause))) said.on = on;
    const rounds = body.maxTries ?? FOLLOW_UP_TRIES;
    if (!Number.isSafeInteger(rounds) || rounds < 1 || rounds > FOLLOW_UP_TRIES_MAX) return refuse(`rounds a task must be 1 to ${FOLLOW_UP_TRIES_MAX}`);
    if (rounds !== (said.maxTries ?? FOLLOW_UP_TRIES)) said.maxTries = rounds;
    for (const [key, what] of [["maxCostUsd", "what each may cost"], ["maxItemUsd", "what one task may cost in all"]]) {
      const amount = amountIn(body[key]);
      if (amount === undefined) delete said[key];
      else if (!/^[0-9]{1,9}(?:\.[0-9]{1,6})?$/.test(amount) || Number(amount) === 0) return refuse(`${what} must be an amount in dollars above 0, such as $2.00, or empty`);
      else if (String(said[key]) !== amount) said[key] = amount;
    }
  }
  return { after: Object.keys(said).length === 0 ? undefined : said };
}

/**
 * Why the loader would refuse these two limits beside the automation's own, in the form's words, or null: what it would answer names
 * fields of a file nobody on this page has open.
 */
function amountsRefusal(run, after) {
  const micros = (value) => { try { return value === undefined ? null : parseUsdMicros(value, "amount"); } catch { return null; } };
  const [each, own] = [micros(after?.maxCostUsd), micros(run.maxCostUsd)];
  // Issue #1456: the loader asks a number of a follow-up beside an automation with no dollar limit.
  if (isNoLimit(run.maxCostUsd) && each === null && (after?.mode ?? "on") === "on") return "What each may cost needs an amount: this automation's own runs have no dollar limit, and a follow-up starts with nobody asking, so it keeps one";
  if (each !== null && own !== null && each > own) return `What each may cost is at most $${formatMicros(own)}, this automation's own limit for a run. Lower it, or raise that limit first, under What its jobs get`;
  if (micros(after?.maxItemUsd) !== null && each === null && own === null) return "A limit for one task needs to know what one run may cost. Set what each may cost, or a limit for this automation's runs first, under What its jobs get";
  return null;
}

/** What a change of follow-ups moves, a line each: the mode first, with what they go back for, else each setting moved. */
function followUpLines(before, after) {
  if (before.said.mode !== after.said.mode) {
    const from = `From ${before.said.mode} to ${after.said.mode}`;
    if (after.said.mode === "on") return [`${from}, for ${followUpCausesText(after.on)}, at most ${followUpTriesText(after.maxTries)}`, ...(after.fresh === true ? ["Each is a new run on the same branch, told what failed, without the earlier conversation: this automation keeps no session"] : [])];
    const then = after.said.mode === "off" ? "a pull request that goes red waits for a person" : "what it would send is recorded, and nothing is sent";
    return [`${from}: ${then}`, ...(before.mode === "on" ? [FOLLOW_UP_GOES_ON_TEXT.charAt(0).toUpperCase() + FOLLOW_UP_GOES_ON_TEXT.slice(1)] : [])];
  }
  const lines = [];
  if (followUpCausesText(before.on) !== followUpCausesText(after.on)) lines.push(`For ${followUpCausesText(after.on)}, where it was ${followUpCausesText(before.on)}`);
  if (before.maxTries !== after.maxTries) lines.push(`At most ${followUpTriesText(after.maxTries)}, where it was ${before.maxTries}`);
  if (before.each.micros !== after.each.micros || before.each.from !== after.each.from) lines.push(`Each may cost ${followUpEachText(after.each)}, where it was ${followUpEachText(before.each)}`);
  if (before.itemMicros !== after.itemMicros) lines.push(`One task in all: ${followUpItemText(after.itemMicros)}, where it was ${followUpItemText(before.itemMicros)}`);
  return lines.length === 0 ? ["The same settings, written another way"] : lines;
}

/**
 * The planner of each action: from the body and the document as the preview read it, `{ refusal }`, `{ unchanged }` or
 * `{ row, edit(doc) -> doc, lines, widenings, inverse | null, noUndo? }`. `edit` is pure: it is run on the preview's read,
 * on the funnel's own read under its lock (which `expect` holds to the same bytes), and on the file as it will be, to say
 * whether the Undo writes back the very bytes.
 */
/** Whether `after` is a number above `before` (an amount or a count; absent `before` is the default the caller reads). */
const raised = (before, after) => num(after) !== null && num(before) !== null && num(after) > num(before);

/**
 * What a source's change lets in that it did not (issue #1359: a new source, a higher cap and a read are each on a line of their
 * own): the receiver takes deliveries from outside, and a read reaches a file, a journal or an address from the receiver's host.
 */
function sourceWidenings(id, current, next) {
  if (isHealthSource(next)) return healthWidenings(id, current, next);
  const perDay = (s) => s?.maxPerDay ?? 1000;
  const unit = watchFormatOf(next) === "finding" ? "deliveries" : "alerts, each counted once for every rule that takes it,";
  const bytes = (s) => s?.maxBodyBytes ?? WATCH_BODY_MAX[watchFormatOf(s)] ?? 65536;
  return [
    ...(current === undefined ? [`A new source: the receiver takes deliveries at /watch/${id}, ${watchFormatOf(next) === "finding" ? "signed with" : `${checkedWords(next)},`} the secret named ${next.secretEnv ?? "?"}, up to ${perDay(next)} ${unit} a day.`] : []),
    ...(current !== undefined && raised(perDay(current), perDay(next)) ? [`A higher cap: source ${id} takes up to ${perDay(next)} ${unit} a day, where it took ${perDay(current)}.`] : []),
    // Issue #1323: a shared token covers no byte of an alert, so a source that moves to it is checked less than it was.
    ...(current !== undefined && watchFormatOf(next) === "alertmanager" && watchFormatOf(current) !== "alertmanager" ? [`A weaker check: a delivery to ${id} is ${checkedWords(next)}, where it was ${checkedWords(current)}. The token covers no byte of the alert.`] : []),
    ...(current !== undefined && raised(bytes(current), bytes(next)) ? [`A higher cap: source ${id} takes findings of up to ${bytes(next)} bytes, where it took ${bytes(current)}.`] : []),
    ...((current === undefined || !same(current.pull, next.pull)) && plain(next.pull) ? [`A read: the receiver's host reads ${next.pull.kind === "file" ? `the file ${next.pull.path}` : next.pull.kind === "journald" ? `the journal of ${next.pull.unit}` : `${next.pull.url ?? "a Loki endpoint"}`} for it.`] : []),
  ];
}

/** What a health source's change starts reading (issue #1316): each target's forge read or script, new or another than it was. */
function healthWidenings(id, current, next) {
  const read = (t) => (t?.measure === "probe" ? `the probe ${t.probe}, a script on a machine that declares it` : `${t?.repo} on its forge`);
  const list = (s) => (Array.isArray(s?.health?.targets) ? s.health.targets : []);
  const had = new Set(list(current).map(read));
  const fresh = [...new Set(list(next).map(read))].filter((r) => !had.has(r));
  const [was, is] = [current?.health?.intervalMinutes, next.health.intervalMinutes];
  return [
    ...(fresh.length ? [`A read: a worker measures ${listed(fresh)} for ${id}, every ${is} minutes, with no model and no spend.`] : []),
    ...(was !== undefined && is < was ? [`More often: ${id} is measured every ${is} minutes, where it was every ${was}.`] : []),
  ];
}

/** What a health source's change says it does: each target added, changed or gone, and what happens to the issue of one that goes. */
function healthLines(id, current, next) {
  const list = (s) => (Array.isArray(s?.health?.targets) ? s.health.targets : []);
  const says = (t) => `${t.id} (${t.measure}, ${t.max !== undefined ? `at most ${t.max}` : `at least ${t.min}`})`;
  const [before, after] = [new Map(list(current).map((t) => [t.id, t])), new Map(list(next).map((t) => [t.id, t]))];
  const gone = [...before.keys()].filter((k) => !after.has(k));
  const put = [...after.values()].filter((t) => !same(before.get(t.id), t));
  return [
    ...(put.length ? [`Health source ${id} measures ${listed(put.map(says))}`] : [`Health source ${id} is changed`]),
    ...(gone.length ? [`${listed(gone)} ${gone.length === 1 ? "is" : "are"} measured no more. An issue open for ${gone.length === 1 ? "it" : "them"} stays open for a person to close: nothing measures it well again`] : []),
  ];
}

/** The forms that can take a health target or the rule that opens its issue away: each says what that leaves (`repairsLeftLines`). */
const LEAVES_REPAIRS = Object.freeze(["watch-rule-set", "watch-source-set", "watch-set", "health-set"]);
const planOf = (name, body, doc) => {
  const plan = PLANNERS[name](body, doc);
  if (!LEAVES_REPAIRS.includes(name) || plan.refusal || plan.unchanged) return plan;
  return { ...plan, lines: [...plan.lines, ...repairsLeftLines(doc, plan.edit(structuredClone(doc)))] };
};

/** A form's boxes out of a body, its digests left to the planner. */
const boxesOf = (body, fields) => Object.fromEntries(fields.filter((k) => !["sourceDigest", "ruleDigest", "expectedDigest"].includes(k) && body[k] !== undefined).map((k) => [k, body[k]]));

/** The first letter of a sentence made a clause's, to join two plans' words in one. */
const clause = (text) => `${text.charAt(0).toLowerCase()}${text.slice(1)}`;

/** Why a form is refused before a box is read: the source or the rule its page drew is gone or changed since. Null for none. */
function drawnRefusal(body, doc, form) {
  const sources = plain(doc.watchSources) ? doc.watchSources : {};
  const triggers = Array.isArray(doc.triggers) ? doc.triggers : [];
  const sourceId = typeof form.sourceId === "string" ? form.sourceId.trim() : "";
  const ruleId = typeof form.ruleId === "string" ? form.ruleId.trim() : "";
  for (const [digest, what, id, value] of [[body.sourceDigest, "watch source", sourceId, Object.hasOwn(sources, sourceId) ? sources[sourceId] : undefined], [body.ruleDigest, "watch rule", ruleId, triggers.find((t) => t?.on?.type === "watch" && t.on.id === ruleId)]]) {
    if (digest === undefined) continue;
    if (typeof digest !== "string" || !DIGEST_RE.test(digest)) return refuse("this form carries no digest of what its page drew; reload the page and try again");
    if (value === undefined) return refuse(`${what} ${id} is gone since its page was drawn; reload the page and look again. Nothing was changed`, 409);
    if (fileFormValueDigest(value) !== digest) return refuse(`${what} ${id} changed since its page was drawn; reload the page and look again. Nothing was changed`, 409);
  }
  return null;
}

/**
 * Issue #1359: what the watch form (`p-wae-watch`) changes, a source and the rule on it in one write, or what its Undo puts back,
 * planned by the two planners of Watch's own forms so the guards, the words and the way back are theirs. The rule is planned
 * first and the source over the file the rule leaves, so an Undo that deletes both finds no rule reading the source.
 */
function watchSetPlan(raw, doc) {
  const { sourceId, source, sourceDigest, ruleId, rule, ruleDigest, at } = raw;
  if (source === undefined && rule === undefined) return refuse("a watch change names a source, a rule or both");
  const rulePlan = rule === undefined ? null : PLANNERS["watch-rule-set"]({ id: ruleId, rule, at, expectedDigest: ruleDigest }, doc);
  if (rulePlan?.refusal) return rulePlan;
  const afterRule = rulePlan === null || rulePlan.unchanged ? doc : rulePlan.edit(structuredClone(doc));
  const sourcePlan = source === undefined ? null : PLANNERS["watch-source-set"]({ id: sourceId, source, expectedDigest: sourceDigest }, afterRule);
  if (sourcePlan?.refusal) return sourcePlan;
  const plans = [rulePlan, sourcePlan].filter((p) => p !== null && !p.unchanged);
  if (plans.length === 0) return { unchanged: (rulePlan ?? sourcePlan).unchanged };
  const [r, s] = [rulePlan?.unchanged ? null : rulePlan, sourcePlan?.unchanged ? null : sourcePlan];
  const joined = (key) => plans.map((p, i) => (i === 0 ? p[key] : clause(p[key]))).join(", and ");
  return {
    row: (r ?? s).row,
    title: joined("title"),
    edit: (d) => plans.reduce((acc, p) => p.edit(acc), d),
    lines: plans.flatMap((p) => p.lines),
    // A new source first: the rule on it can do nothing before it.
    widenings: [...(s?.widenings ?? []), ...(r?.widenings ?? [])],
    inverseOf: (afterDoc) => {
      const back = {};
      if (r !== null) {
        const b = r.inverseOf(afterDoc);
        Object.assign(back, { ruleId: b.id, rule: b.rule, ...(b.expectedDigest === undefined ? {} : { ruleDigest: b.expectedDigest }), ...(b.at === undefined ? {} : { at: b.at }) });
      }
      if (s !== null) {
        const b = s.inverseOf(afterDoc);
        Object.assign(back, { sourceId: b.id, source: b.source, ...(b.expectedDigest === undefined ? {} : { sourceDigest: b.expectedDigest }) });
      }
      return back;
    },
    undoWords: joined("undoWords"),
    done: joined("done"),
  };
}

/**
 * What a workflow dispatcher's open workflows are bound to, the worker's own digest over its own reading of the entry
 * (`validateDispatchers`, `workflowConfigDigest`), or null where it is no workflow dispatcher or does not load: a move out of
 * steps or a delete is a change of binding too. Its limits are left out, as the worker leaves them out.
 */
function workflowBoundOf(id, entry, doc) {
  if (!plain(entry) || entry.mode !== "workflow") return null;
  try {
    const rules = new Set((Array.isArray(doc.triggers) ? doc.triggers : []).filter((t) => t?.on?.type === "watch" && typeof t.on.id === "string").map((t) => t.on.id));
    // What it may start and propose is no part of what a workflow is bound to (issue #1268), and is judged against the whole file elsewhere.
    const { starts: _starts, proposes: _proposes, ...workflow } = plain(entry.workflow) ? entry.workflow : {};
    return workflowConfigDigest(validateDispatchers({ [id]: { ...entry, workflow } }, "triggers.json", { watchRules: rules })[id]);
  } catch {
    return `unread:${fileFormValueDigest(entry)}`;
  }
}

/** What a learning automation may start (issue #1268), by the names its list has: `{ looks, codes }`. */
function startsOf(d) {
  const list = d?.mode === "workflow" && Array.isArray(d.workflow?.starts) ? d.workflow.starts : [];
  const named = (key) => list.map((s) => s?.[key]).filter((x) => typeof x === "string");
  return { looks: named("watchRule"), codes: named("automation") };
}
/** A dispatcher's lines on what it may start and propose, one for each kind; none where it may do neither. */
function startsSaid(d) {
  const { looks, codes } = startsOf(d);
  return [
    ...(looks.length > 0 ? [`A step may start the read-only investigation of ${listed(looks)} on its event, inside the run's own dollar limit`] : []),
    ...(codes.length > 0 ? [`A step may ask for ${listed(codes)}, which changes code, on the issue its watch rule keeps: in shadow until 9 of its last 10 were right and a person lets it start`] : []),
    ...(d?.mode === "workflow" && d.workflow?.proposes === true ? ["A step may propose a schedule, which a person adopts or not"] : []),
  ];
}

/** A dispatcher's line in words: its mode, what it reads and what it may spend. */
function dispatcherSaid(d) {
  const reads = (Array.isArray(d?.inputs) ? d.inputs : []).map((i) => i?.watchRule).filter((x) => typeof x === "string");
  if (d?.mode === "workflow") {
    const w = d.workflow ?? {};
    return `it follows each event of ${listed(reads) || "no watch rule"} in steps of ${w.step?.model ?? "?"}, up to $${w.step?.maxCostUsd ?? "?"} a step and $${w.limits?.maxUsdPerWorkflow ?? "?"} a run, ${w.limits?.maxActive ?? 4} at once`;
  }
  return `it decides each event of ${listed(reads) || "no watch rule"} with ${d?.decide?.model ?? "?"}, up to $${d?.decide?.maxCostUsd ?? "?"} a decision, ${d?.limits?.decisionsPerDay ?? "?"} decisions and $${d?.limits?.maxUsdPerDay ?? "?"} a day, in shadow`;
}

/**
 * What a dispatcher's change lets it do that it could not (issue #1359, each on a line of its own): a new one, steps instead of
 * shadow, a watch rule it did not read, a model it did not ask, and each cap raised.
 */
function dispatcherWidenings(id, current, next) {
  if (next === undefined) return [];
  if (current === undefined) {
    const w = next.workflow ?? {};
    return [next.mode === "workflow" ? `Starts: ${id} starts paid steps on the events its watch rules admit, up to $${w.step?.maxCostUsd ?? "?"} a step and $${w.limits?.maxUsdPerWorkflow ?? "?"} a run, ${w.limits?.maxActive ?? 4} at once.` : `Spend: ${id} makes a paid decision of each event its watch rules admit, up to $${next.decide?.maxCostUsd ?? "?"} each and $${next.limits?.maxUsdPerDay ?? "?"} a day.`];
  }
  const lines = [];
  // Issue #1268: each name its list gains. One that changes code still starts nothing by this.
  const [had, has] = [startsOf(current), startsOf(next)];
  for (const name of has.looks.filter((x) => !had.looks.includes(x))) lines.push(`Starts: a step of ${id} may start the investigation of ${name}, which reads and is paid.`);
  for (const name of has.codes.filter((x) => !had.codes.includes(x))) lines.push(`Asks for: a step of ${id} may ask for ${name}, which changes code. It starts in shadow.`);
  // Issue #1359 row 6: out of steps, it asks a paid decision of every event again, as a new one in shadow does.
  if (current.mode === "workflow" && next.mode !== "workflow") lines.push(`Spend: ${id} makes a paid decision of each event its watch rules admit, up to $${next.decide?.maxCostUsd ?? "?"} each and $${next.limits?.maxUsdPerDay ?? "?"} a day.`);
  if ((current.mode ?? "shadow") !== "workflow" && next.mode === "workflow") lines.push(`Starts: ${id} follows events in paid steps instead of writing down, in shadow, what it would do.`);
  const readsOf = (d) => (Array.isArray(d?.inputs) ? d.inputs : []).map((i) => i?.watchRule);
  const more = readsOf(next).filter((r) => !readsOf(current).includes(r));
  if (more.length > 0) lines.push(`Reads: ${id} now takes the events of ${listed(more)} too.`);
  const cap = (label, before, after, unit = "") => (raised(before, after) ? [`A higher cap: ${label} ${unit}${after}, where it was ${unit}${before}.`] : []);
  if (next.mode === "workflow" && current.mode === "workflow") {
    const [a, b] = [current.workflow ?? {}, next.workflow ?? {}];
    if (a.step?.model !== b.step?.model) lines.push(`A model: each step runs ${b.step?.model}, where it ran ${a.step?.model}.`);
    lines.push(
      ...cap("a step may cost", a.step?.maxCostUsd, b.step?.maxCostUsd, "$"),
      ...cap("a step may take turns:", a.step?.maxTurns ?? 20, b.step?.maxTurns ?? 20),
      ...cap("a step may run minutes:", a.step?.maxMinutes ?? 30, b.step?.maxMinutes ?? 30),
      ...cap("one run may cost", a.limits?.maxUsdPerWorkflow, b.limits?.maxUsdPerWorkflow, "$"),
      ...cap("one run may take steps:", a.limits?.maxSteps ?? 12, b.limits?.maxSteps ?? 12),
      ...cap("one run may last hours:", a.limits?.maxAgeHours ?? 72, b.limits?.maxAgeHours ?? 72),
      ...cap("it may wake, times an hour:", a.limits?.maxWakesPerHour ?? 6, b.limits?.maxWakesPerHour ?? 6),
      ...cap("runs at once:", a.limits?.maxActive ?? 4, b.limits?.maxActive ?? 4),
    );
  } else if (next.mode !== "workflow" && (current.mode ?? "shadow") !== "workflow") {
    const [a, b] = [current, next];
    if (a.decide?.model !== b.decide?.model) lines.push(`A model: its decisions are asked of ${b.decide?.model}, where they were asked of ${a.decide?.model}.`);
    lines.push(
      ...cap("a decision may cost", a.decide?.maxCostUsd, b.decide?.maxCostUsd, "$"),
      ...cap("decisions a day:", a.limits?.decisionsPerDay, b.limits?.decisionsPerDay),
      ...cap("it may be paid a day", a.limits?.maxUsdPerDay, b.limits?.maxUsdPerDay, "$"),
    );
  }
  return lines;
}

/** The keys Put it back writes: what `automation-changed.mjs` keeps of a change, and no other key of a run. */
const PUT_BACK_KEYS = Object.freeze(Object.values(CHANGE_FIELDS).flat());
/** What one of them lets a job do that it may not now, or null: what a form of that key says, and for the limits no form of a person's has, one that goes up or goes away. */
function putBackWidens(key, before, after, run) {
  if (WIDENS[key] !== undefined) return WIDENS[key](before, after, run) ?? null;
  if (!CHANGE_FIELDS.limits.includes(key) || before === undefined) return null;
  const words = valueChange(key, before, after);
  if (after === undefined) return `A limit goes: ${words}.`;
  return grew(before, after) || (num(after) === null && num(before) !== null) ? `A higher limit: ${words}.` : null;
}

const PLANNERS = {
  "trigger-run-set"(body, doc) {
    const { index, pageDigest, key, keyOrder } = body;
    if (!Number.isSafeInteger(index) || index < 0) return refuse("index must be a trigger's row in the file, 0 or more");
    if (typeof pageDigest !== "string" || !DIGEST_RE.test(pageDigest)) return refuse("this form carries no digest of the trigger its page drew; reload the trigger's page and try again");
    if (!TRIGGER_RUN_PERSON_KEYS.includes(key)) return refuse(`key must be one of ${TRIGGER_RUN_PERSON_KEYS.join(", ")}`);
    if (keyOrder !== undefined && (!Array.isArray(keyOrder) || keyOrder.some((k) => typeof k !== "string"))) return refuse("keyOrder must be a list of the run's keys");
    const triggers = Array.isArray(doc.triggers) ? doc.triggers : [];
    const entry = triggers[index];
    if (!plain(entry)) return refuse(`there is no ${rowName("trigger", index, "console")}; nothing was changed`, 404);
    const row = triggerRowName(entry, index, "console");
    if (triggerEntryDigest(entry) !== pageDigest) return refuse(`${row} changed since its page was drawn, or the file was reordered; reload the trigger's page and look again. Nothing was changed`, 409);
    const run = plain(entry.run) ? entry.run : {};
    const before = run[key];
    // Issue #1394: a lock box left empty, or a list with no name, takes the locks away (the loader refuses an empty list).
    // Issue #1321: and a labels box, the same way.
    // Issue #1319: a grant's one switch, whether the parts of a change across repositories merge together, set on the grant as the file has it.
    if (body.together !== undefined) {
      if (key !== "mergeGrant" || body.value !== undefined || typeof body.together !== "boolean") return refuse("together is true or false, of run.mergeGrant alone, and never beside its value");
      if (!plain(before)) return refuse(`${row} has no merge grant, so nothing of it merges by itself; nothing was changed`, 409);
      if ((before.together === true) === body.together) return { unchanged: `${row} already ${body.together ? "merges the parts of a change together" : "merges each part by itself"}; nothing was changed` };
      const { together: _was, ...rest } = before;
      const out = PLANNERS["trigger-run-set"]({ ...body, together: undefined, value: body.together ? { ...before, together: true } : rest }, doc);
      return out.edit === undefined ? out : {
        ...out,
        title: body.together ? `Merge the parts of a change of ${row} together` : `Let each part of a change of ${row} merge by itself`,
        lines: [body.together
          ? "Where a change needs more than one repository, each part waits until every part is ready, and they merge in their order. A part whose own grant is in shadow, or that has none, is a person's to merge, so the others wait for that"
          : "Where a change needs more than one repository, each part merges once its own conditions hold"],
        done: `${row} ${body.together ? "merges the parts of a change together" : "merges each part of a change by itself"}; no run was started`,
      };
    }
    let after = body.value === null || (["locks", "requires"].includes(key) && Array.isArray(body.value) && body.value.length === 0) ? undefined : body.value;
    // Issue #1567: a box holds names; what the file says of each while a question waits stays, or is what the box beside it says.
    if (body.giveBack !== undefined && (key !== "locks" || !Array.isArray(body.giveBack) || body.giveBack.some((name) => typeof name !== "string"))) return refuse("giveBack must be a list of lock names, beside run.locks");
    if (key === "locks" && Array.isArray(after) && after.every((name) => typeof name === "string")) {
      after = locksWritten(after, body.giveBack, before);
      if (after === null) return refuse("Given back while it waits names a lock that is not one of its locks. Nothing was changed");
    }
    if (typeof after === "string" && after.trim() === "") return refuse(`run.${key} cannot be blank: leave it empty to remove it`);
    // A grant's mode is switched by its own two actions, each with its own Confirm (merge-grant-on is a danger confirm):
    // this form writes the grant's other fields, and a new grant starts in shadow.
    if (key === "mergeGrant" && plain(after) && !same(after.mode ?? "shadow", plain(before) ? before.mode ?? "shadow" : "shadow")) return refuse(`a merge grant's mode is switched on its card, with Turn shadow off or Back to shadow; write the grant with its mode as it is (${plain(before) ? (plain(before.mode) ? JSON.stringify(before.mode) : before.mode ?? "shadow") : "shadow, for a new grant"})`);
    if (same(before, after) && keyOrder === undefined) return { unchanged: `${row} already says this of run.${key}; nothing was changed` };
    const order = keyOrder === undefined ? null : keyOrder;
    if (order !== null) {
      const keys = Object.keys(runWith(run, key, after));
      if (order.length !== keys.length || keys.some((k) => !order.includes(k))) return refuse("keyOrder must name each of the run's keys once");
    }
    const edit = (d) => {
      const list = Array.isArray(d.triggers) ? [...d.triggers] : [];
      list[index] = { ...list[index], run: runWith(list[index]?.run, key, after, order) };
      return withTriggers(d, list);
    };
    const widening = WIDENS[key]?.(before, after, run) ?? null;
    // Issue #1309: follow-ups are on wherever a trigger can have them, so a key that makes it one that can (a session kept, one
    // run an event) starts paid runs nobody asks for one by one, and says so.
    const [had, has] = [followUpsOfEntry(entry), followUpsOfEntry({ ...entry, run: runWith(run, key, after) })];
    const follows = followUpsStart(has) && !followUpsStart(had);
    const starts = follows ? `Starts: follow-ups are on. A pull request its jobs open that goes red or stops merging goes back to its job by itself, at most ${followUpTriesText(has.maxTries)}, each a paid run. They are turned off under Follow-ups.` : null;
    // An Undo writes the old value back where it was: a key this change removes comes back in its place (`keyOrder`).
    const words = key === "council" ? councilWords(entry, index, before, after) : key === "review" ? reviewWords(entry, index, before, after, doc.modelPools) : null;
    const back = SECRET_KEYS.includes(key) ? null : (afterEntry) => ({ index, pageDigest: triggerEntryDigest(afterEntry), key, ...(before === undefined ? {} : { value: before }), ...(key === "locks" && before !== undefined ? { giveBack: locksGivenBack(before) } : {}), ...(before !== undefined && after === undefined ? { keyOrder: Object.keys(run) } : {}) });
    return {
      row,
      title: `Change run.${key} of ${row}`,
      edit,
      lines: [changeLine(key, before, after), RUN_NEEDS[key]?.(after), followUpsStart(had) && has?.unset === true ? "Its follow-ups go off with its session: a pull request that goes red waits for a person, until they are turned on again under Follow-ups" : null].filter(Boolean),
      widenings: [widening, starts].filter((line) => line !== null),
      // What each of those may cost, the action adds, behind a paid Confirm (`file-form-actions.mjs`).
      ...(follows && { follows: has }),
      inverseOf: back === null ? null : (afterDoc) => back(afterDoc.triggers[index]),
      noUndo: back === null ? `Put run.${key} back with this form: the console keeps no copy of a secret reference, so this change has no Undo` : null,
      undoWords: `Put run.${key} of ${row} back as it was`,
      done: `Changed run.${key} of ${row}; no run was started`,
      ...words,
    };
  },

  "trigger-follow-up"(body, doc) {
    const { index, pageDigest, keyOrder } = body;
    if (!Number.isSafeInteger(index) || index < 0) return refuse("index must be a trigger's row in the file, 0 or more");
    if (typeof pageDigest !== "string" || !DIGEST_RE.test(pageDigest)) return refuse("this form carries no digest of the trigger its page drew; reload the trigger's page and try again");
    if (keyOrder !== undefined && (!Array.isArray(keyOrder) || keyOrder.some((k) => typeof k !== "string"))) return refuse("keyOrder must be a list of the run's keys");
    const entry = (Array.isArray(doc.triggers) ? doc.triggers : [])[index];
    if (!plain(entry)) return refuse(`there is no ${rowName("trigger", index, "console")}; nothing was changed`, 404);
    const row = triggerRowName(entry, index, "console");
    if (triggerEntryDigest(entry) !== pageDigest) return refuse(`${row} changed since its page was drawn, or the file was reordered; reload the trigger's page and look again. Nothing was changed`, 409);
    const run = plain(entry.run) ? entry.run : {};
    const now = followUpsOfEntry(entry);
    if (now === null) return refuse(`${row} can have no follow-ups: only a label's runs push to the branch of their own open issue; nothing was changed`, 409);
    if (now.none) return refuse(`${row} can have no follow-ups. ${FOLLOW_UP_NONE_WORDS[now.none]}`, 409);
    const before = run.followUp;
    const next = Object.hasOwn(body, "followUp") ? { after: body.followUp === null ? undefined : body.followUp } : followUpNext(before, body, run.resume === true ? "on" : null);
    if (next.refusal) return next;
    const { after } = next;
    const tooMuch = amountsRefusal(run, after);
    if (tooMuch !== null) return refuse(`${tooMuch}; nothing was changed`);
    if (same(before, after) && keyOrder === undefined) return { unchanged: `${row}'s follow-ups already say this; nothing was changed` };
    const order = keyOrder === undefined ? null : keyOrder;
    if (order !== null) {
      const keys = Object.keys(runWith(run, "followUp", after));
      if (order.length !== keys.length || keys.some((k) => !order.includes(k))) return refuse("keyOrder must name each of the run's keys once");
    }
    const then = followUpsOfEntry({ ...entry, run: runWith(run, "followUp", after) });
    const [was, is] = [now.said.mode, then?.said?.mode ?? now.said.mode];
    const title = was === is ? `Change the follow-ups of ${row}` : is === "on" ? `Turn follow-ups on for ${row}` : is === "off" ? `Turn follow-ups off for ${row}` : `Put follow-ups in shadow for ${row}`;
    // What starts or may start a paid run that none did before: on from anything else, or a limit raised while they are on.
    const raises = followUpsStart(then) && (!followUpsStart(now) || then.on.some((cause) => !now.on.includes(cause)) || then.maxTries > now.maxTries || above(then.each.micros, now.each.micros) || above(then.itemMicros, now.itemMicros));
    return {
      row,
      title,
      auditedAs: "trigger-edit",
      edit: (d) => {
        const list = Array.isArray(d.triggers) ? [...d.triggers] : [];
        list[index] = { ...list[index], run: runWith(list[index]?.run, "followUp", after, order) };
        return withTriggers(d, list);
      },
      // A value the loader refuses (an Undo's, say) has no settings: the funnel's own words say why below.
      lines: then === null || then.none ? [] : [...followUpLines(now, then), ...(then.mode === "on" && followUpNoneFitsText(then) !== null ? [followUpNoneFitsText(then).replace(/\.$/, "")] : [])],
      widenings: [],
      followUp: { before: now, after: then, raises, atOnce: MODE_RANK[is] < MODE_RANK[was] && same(runWith(plain(before) ? before : {}, "mode", undefined), runWith(plain(after) ? after : {}, "mode", undefined)), forge: run.kind ?? null, stops: now.mode === "on" && then?.mode !== "on" },
      inverseOf: (afterDoc) => ({ index, pageDigest: triggerEntryDigest(afterDoc.triggers[index]), followUp: before === undefined ? null : before, ...(before !== undefined && after === undefined ? { keyOrder: Object.keys(run) } : {}) }),
      undoWords: was === is ? `Put the follow-ups of ${row} back as they were` : was === "on" ? `Turn follow-ups on again for ${row}` : was === "shadow" ? "Back to shadow" : "Turn them off again",
      done: was === is ? `Changed the follow-ups of ${row}; no run was started` : `Follow-ups are ${MODE_SAID[is]} for ${row}`,
    };
  },

  "trigger-put-back"(body, doc) {
    const { index, pageDigest, values } = body;
    if (!Number.isSafeInteger(index) || index < 0) return refuse("index must be a trigger's row in the file, 0 or more");
    if (typeof pageDigest !== "string" || !DIGEST_RE.test(pageDigest)) return refuse("this button carries no digest of the trigger its page drew; reload the trigger's page and try again");
    const keys = plain(values) ? Object.keys(values) : [];
    if (keys.length === 0 || keys.some((key) => !PUT_BACK_KEYS.includes(key))) return refuse(`values must hold what goes back, of ${PUT_BACK_KEYS.join(", ")}`);
    const triggers = Array.isArray(doc.triggers) ? doc.triggers : [];
    const entry = triggers[index];
    if (!plain(entry)) return refuse(`there is no ${rowName("trigger", index, "console")}; nothing was changed`, 404);
    const row = triggerRowName(entry, index, "console");
    if (triggerEntryDigest(entry) !== pageDigest) return refuse(`${row} changed since its page was drawn, or the file was reordered; reload the trigger's page and look again. Nothing was changed`, 409);
    const run = plain(entry.run) ? entry.run : {};
    // A null is a key the trigger had not set.
    const moved = keys.filter((key) => !same(run[key], values[key]));
    if (moved.length === 0) return { unchanged: `${row} already has these; nothing was changed` };
    const next = (from) => moved.reduce((to, key) => runWith(to, key, values[key] === null ? undefined : values[key]), from);
    const edit = (d) => {
      const list = Array.isArray(d.triggers) ? [...d.triggers] : [];
      list[index] = { ...list[index], run: next(list[index]?.run) };
      return withTriggers(d, list);
    };
    return {
      row,
      title: `Put ${row} back`,
      edit,
      lines: moved.map((key) => { const words = valueChange(key, run[key], values[key]); return words === null ? changeLine(key, run[key], values[key] === null ? undefined : values[key]) : `Its ${words}.`; }),
      widenings: moved.map((key) => putBackWidens(key, run[key], values[key] ?? undefined, run)).filter((line) => line !== null),
      inverseOf: (afterDoc) => ({ index, pageDigest: triggerEntryDigest(afterDoc.triggers[index]), values: Object.fromEntries(moved.map((key) => [key, run[key] ?? null])) }),
      undoWords: `Give ${row} what it had just now again`,
      done: `${row} has what it had before; no run was started`,
    };
  },

  "trigger-arm"(body, doc) {
    const { index, pageDigest, disarmed } = body;
    if (!Number.isSafeInteger(index) || index < 0) return refuse("index must be a trigger's row in the file, 0 or more");
    if (typeof pageDigest !== "string" || !DIGEST_RE.test(pageDigest)) return refuse("this button carries no digest of the trigger its page drew; reload the trigger's page and try again");
    if (disarmed !== undefined && !(plain(disarmed) && typeof disarmed.at === "string" && Object.keys(disarmed).every((k) => ["at", "jobId"].includes(k)) && (disarmed.jobId === undefined || typeof disarmed.jobId === "string"))) return refuse("disarmed must be a spent mark, { at, jobId }");
    const triggers = Array.isArray(doc.triggers) ? doc.triggers : [];
    const entry = triggers[index];
    if (!plain(entry)) return refuse(`there is no ${rowName("trigger", index, "console")}; nothing was changed`, 404);
    const row = triggerRowName(entry, index, "console");
    if (triggerEntryDigest(entry) !== pageDigest) return refuse(`${row} changed since its page was drawn, or the file was reordered; reload the trigger's page and look again. Nothing was changed`, 409);
    if (entry.on?.once !== true) return refuse(`${row} is not a one-shot, so it is never spent and has nothing to arm; nothing was changed`, 409);
    const mark = entry.on.disarmed;
    if (disarmed === undefined && mark === undefined) return { unchanged: `${row} is armed already; nothing was changed` };
    if (disarmed !== undefined && mark !== undefined) return { unchanged: `${row} is spent already; nothing was changed` };
    const edit = (d) => {
      const list = Array.isArray(d.triggers) ? [...d.triggers] : [];
      const on = { ...list[index].on };
      if (disarmed === undefined) delete on.disarmed;
      else on.disarmed = { ...disarmed };
      list[index] = { ...list[index], on };
      return withTriggers(d, list);
    };
    const number = Number.isSafeInteger(entry.on.number) ? ` for item #${entry.on.number}` : "";
    const lines = disarmed === undefined
      ? [`${row} matches its next event${number} again, once: it stays at its row, so its history keeps its number`, `It was spent by ${typeof mark?.jobId === "string" ? mark.jobId : "a run"}${typeof mark?.at === "string" ? ` at ${mark.at}` : ""}; a run of that job still retrying marks it spent again when it records`]
      : [`${row} is marked spent: it matches nothing until it is armed again, and keeps its row`];
    return {
      row,
      title: disarmed === undefined ? `Arm ${row} again` : `Mark ${row} spent`,
      edit,
      lines,
      widenings: disarmed === undefined ? ["Starts: its next matching event may start one more paid run."] : [],
      inverseOf: (afterDoc) => ({ index, pageDigest: triggerEntryDigest(afterDoc.triggers[index]), ...(disarmed === undefined ? { disarmed: { ...mark } } : {}) }),
      undoWords: disarmed === undefined ? `Mark ${row} spent again` : `Arm ${row} again`,
      done: disarmed === undefined ? `Armed ${row} again; no run was started` : `Marked ${row} spent`,
    };
  },

  "watch-rule-set"(body, doc) {
    const { id, rule, at, expectedDigest } = body;
    if (typeof id !== "string" || !WATCH_ID_RE.test(id)) return refuse("id must be a watch rule's id: a letter or digit, then up to 63 of letters, digits, _ and -");
    const triggers = Array.isArray(doc.triggers) ? doc.triggers : [];
    const index = triggers.findIndex((t) => t?.on?.type === "watch" && t.on.id === id);
    const current = index < 0 ? undefined : triggers[index];
    const next = rule === null ? undefined : rule;
    const guard = guardOf("watch rule", id, current, expectedDigest, next);
    if (guard) return guard;
    // Issue #1359: a rule a dispatcher reads is not deleted from under it, refused in the WorkWatchCalm card's words before the
    // loader's dry run would refuse the whole file in its own.
    if (next === undefined && current !== undefined) {
      const readers = plain(doc.dispatchers) ? Object.entries(doc.dispatchers).filter(([, d]) => Array.isArray(d?.inputs) && d.inputs.some((input) => input?.watchRule === id)).map(([name]) => name) : [];
      if (readers.length > 0) return refuse(`${listed(readers)} ${readers.length === 1 ? "reads" : "read"} the rule ${id}. Take it out of ${readers.length === 1 ? readers[0] : readers.length === 2 ? "both" : "each of them"} first. Nothing was changed`, 409);
    }
    if (next !== undefined) {
      // The watch contract judges the rule inside the funnel's own loader (`normalizeWatchRule`, `normalizeWatchSources`,
      // watch-contract.mjs), in its own words, and the preview dry-runs that loader. REJECTED: calling the contract here
      // too, which said the same words for every rule and could never refuse one the loader admits.
      if (!plain(next) || !plain(next.on) || next.on.type !== "watch" || next.on.id !== id) return refuse(`the rule must be a watch entry whose on.type is watch and on.id is ${id}`);
    }
    if (at !== undefined && (!Number.isSafeInteger(at) || at < 0 || at > triggers.length || current !== undefined)) return refuse("at places a new rule at a row of the file, 0 to its length");
    const place = current !== undefined ? index : at ?? triggers.length;
    const row = rowName("trigger", place, "console");
    const edit = (d) => {
      const list = Array.isArray(d.triggers) ? [...d.triggers] : [];
      const where = list.findIndex((t) => t?.on?.type === "watch" && t.on.id === id);
      if (next === undefined) list.splice(where, 1);
      else if (where >= 0) list[where] = structuredClone(next);
      else list.splice(place, 0, structuredClone(next));
      return withTriggers(d, list);
    };
    const mode = next?.run?.mode;
    const cap = next?.run?.maxCostUsd;
    const queries = plain(next?.run?.queryLogs) ? Object.values(next.run.queryLogs).map((q) => q?.endpoint).filter((e) => typeof e === "string") : [];
    const before = plain(current?.run?.queryLogs) ? Object.values(current.run.queryLogs).map((q) => q?.endpoint).filter((e) => typeof e === "string") : [];
    const newQueries = queries.filter((q) => !before.includes(q));
    // Issue #1359: the form takes the whole entry, so a rule whose `off` it leaves out is switched on by it, which starts runs as the
    // rule's own Switch on does. One it keeps off starts nothing, whatever it may do once it is on.
    const isOff = next?.off === true;
    const switchedOn = next !== undefined && current?.off === true && !isOff;
    const again = mode === "issue" ? `may open or reopen an issue in ${next?.run?.issue?.repo ?? "its repository"}` : `may start a paid job, up to $${cap ?? "?"} each`;
    return {
      row,
      title: next === undefined ? `Delete watch rule ${id}` : current === undefined ? `Add watch rule ${id}` : `Change watch rule ${id}`,
      edit,
      lines: next === undefined
        ? [`Watch rule ${id} (${row}) is removed: its findings are kept, and no new finding of its starts anything`, "The rows after it move up by one, as a deleted trigger's do"]
        : [current === undefined ? `Watch rule ${id} is added as ${row}, on source ${next.on.source ?? "?"}` : `Watch rule ${id} (${row}) is replaced by the rule as written here`, ...(isOff && current?.off !== true ? ["It is switched off: no finding of its starts anything until it is switched on. Switch off on its trigger page does the same and checks first that every machine reads the switch"] : [])],
      widenings: [
        ...(switchedOn ? [`Starts: it is switched on. Each finding that meets it ${again}.`] : []),
        // Issue #1359: a lower cap narrows, so only a new investigation or a higher cap is said as one.
        ...(next !== undefined && !isOff && !switchedOn && mode === "investigate" && (current === undefined || current.run?.mode !== "investigate" || raised(current.run?.maxCostUsd, cap)) ? [`Starts: each finding it admits may start a paid investigation, up to $${cap ?? "?"} a job.`] : []),
        ...(next !== undefined && current !== undefined && !isOff && raised(current.on?.maxPerDay, next.on?.maxPerDay) ? [`A higher cap: it admits up to ${next.on.maxPerDay} findings a day, where it admitted ${current.on.maxPerDay}.`] : []),
        // Another folder or skill is a new read: what its investigations see, and what they run.
        ...(next !== undefined && current !== undefined && mode === "investigate" && current.run?.mode === "investigate" && typeof next.run?.folder === "string" && next.run.folder !== current.run?.folder ? [`A read: its investigations read the folder ${next.run.folder}, where they read ${current.run?.folder ?? "none"}.`] : []),
        ...(next !== undefined && current !== undefined && mode === "investigate" && current.run?.mode === "investigate" && typeof next.run?.flow === "string" && next.run.flow !== current.run?.flow ? [`Its skill: its investigations run ${next.run.flow}, where they ran ${current.run?.flow ?? "none"}.`] : []),
        ...(next !== undefined && !isOff && !switchedOn && mode === "issue" && current?.run?.mode !== "issue" ? [`A forge write: each finding it admits may open an issue in ${next.run?.issue?.repo ?? "its repository"}.`] : []),
        ...(newQueries.length ? [`Egress: its jobs may query ${listed(newQueries)}.`] : []),
      ],
      inverseOf: (afterDoc) => {
        if (next === undefined) return { id, rule: structuredClone(current), at: index };
        const now = afterDoc.triggers.find((t) => t?.on?.type === "watch" && t.on.id === id);
        return current === undefined ? { id, rule: null, expectedDigest: fileFormValueDigest(now) } : { id, rule: structuredClone(current), expectedDigest: fileFormValueDigest(now) };
      },
      undoWords: next === undefined ? `Add watch rule ${id} back, at its row` : current === undefined ? `Delete watch rule ${id} again` : `Put watch rule ${id} back as it was`,
      done: next === undefined ? `Deleted watch rule ${id}` : current === undefined ? `Added watch rule ${id}` : `Changed watch rule ${id}`,
    };
  },

  "main-set"(body, doc) {
    const triggers = Array.isArray(doc.triggers) ? doc.triggers : [];
    const rowOf = (list, name) => list.findIndex((t) => t?.on?.type === "after_merge" && t.on.id === name);
    let { id, entry: next, expectedDigest } = body;
    if (next === undefined) {
      const drawn = body.entryDigest;
      const at = rowOf(triggers, typeof body.mainId === "string" ? body.mainId.trim() : "");
      if (drawn !== undefined && at < 0) return refuse(`the test ${body.mainId ?? ""} is gone since its page was drawn; reload the page and look again. Nothing was changed`, 409);
      const got = mainFromForm(boxesOf(body, MAIN_FORM_FIELDS.filter((k) => k !== "entryDigest")), doc, drawn === undefined ? null : triggers[at]);
      if (got.refusal) return { refusal: got.refusal, field: got.field, status: 400 };
      ({ id, entry: next } = got);
      expectedDigest = drawn;
    }
    if (typeof id !== "string") return refuse("id must be the name of an After a merge automation");
    const index = rowOf(triggers, id);
    const current = index < 0 ? undefined : triggers[index];
    if (next === null) next = undefined;
    const guard = guardOf("test of main", id, current, expectedDigest, next);
    if (guard) return guard;
    if (next !== undefined && (!plain(next) || next.on?.type !== "after_merge" || next.on.id !== id)) return refuse(`the entry must be an After a merge automation whose on.id is ${id}`);
    const { at } = body;
    if (at !== undefined && (!Number.isSafeInteger(at) || at < 0 || at > triggers.length || current !== undefined)) return refuse("at places a new automation at a row of the file, 0 to its length");
    const place = current !== undefined ? index : at ?? triggers.length;
    const row = rowName("trigger", place, "console");
    const before = current === undefined ? null : mainFormValues(current);
    const after = next === undefined ? null : mainFormValues(next);
    const called = automationName(next ?? current, place);
    const repo = (next ?? current).run?.repository ?? "its repository";
    // What starts a paid run nobody asks for one by one, that did not: a test, one of other files, a fix, or either again once it is switched on. A lower
    // cap starts none, and a higher one is said beside it.
    const isOn = next !== undefined && next.off !== true;
    // Of another repository it is another test, whatever its name.
    const moved = next !== undefined && current !== undefined && (next.run?.kind !== current.run?.kind || next.run?.repository !== current.run?.repository);
    const wasOn = current !== undefined && current.off !== true && !moved;
    const cap = ownCapOf(after?.maxCostUsd);
    const [were, are] = [before, after].map((v) => (v === null ? [] : v.paths.split("\n").filter(Boolean)));
    const more = isOn && wasOn && before.proof === "skill" && after.proof === "skill" ? limitsRaised(before, after) : [];
    const wider = isOn && wasOn ? pathsAdded(were, are) : [];
    const narrower = isOn && wasOn && before.hold === "yes" && after.hold === "yes" ? pathsAdded(are, were) : [];
    const testsNow = isOn && after.proof === "skill" && (!wasOn || before.proof !== "skill" || wider.length > 0 || more.length > 0);
    const fixesNow = isOn && after.fix !== "" && (!wasOn || before.fix !== after.fix);
    const fixer = fixesNow ? fixLabelsOf(triggers, next.run?.kind).get(after.fix) : undefined;
    const gone = next !== undefined && before?.proof === "skill" && after.proof === "checks" ? Object.keys(current.run).filter((key) => !["kind", "repository", "main"].includes(key)).map((key) => `run.${key}`) : [];
    const files = after === null ? "" : `${listed(after.paths.split("\n").slice(0, 4))}${after.paths.split("\n").length > 4 ? " and more" : ""}`;
    return {
      row, title: next === undefined ? `Delete ${called}` : current === undefined ? `Add ${called}` : `Change ${called}`,
      edit: (d) => {
        const list = Array.isArray(d.triggers) ? [...d.triggers] : [];
        const where = rowOf(list, id);
        if (next === undefined) list.splice(where, 1);
        else if (where >= 0) list[where] = structuredClone(next);
        else list.splice(place, 0, structuredClone(next));
        return withTriggers(d, list);
      },
      lines: next === undefined ? [`${called} (${row}) is removed: main of ${repo} is tested no more, and no merge waits for it`, "The rows after it move up by one"] : [
        `${current === undefined ? `It is ${row}. ` : ""}After a merge into the default branch of ${repo} that changes ${files}, ${after.proof === "checks" ? "pi-dispatch reads the checks on main. No run, and nothing paid" : `pi runs ${after.flow} on the newest commit to test it`}`,
        after.hold === "yes" ? "While main fails, the merges of those files that a merge grant would make wait. Yours on the forge never do" : "While main fails, merges go on as they do now",
        after.fix === "" ? "Nothing fixes main by itself: a person does" : `While main fails, one task with the label ${after.fix} fixes it first, for at most ${MAIN_ROUNDS_MAX} rounds. Then you are asked. The repository must be in a project: without one no task is made`,
        ...(after.status === "yes" ? ["Open pull requests say that main fails, as a commit status. On GitHub the App needs the right to write commit statuses"] : []),
        ...(gone.length > 0 ? [`With the checks as the proof no run starts, so what only a run has leaves the file: ${gone.join(", ")}`] : []),
        ...(next.off === true ? ["It is switched off: nothing is tested and nothing waits until it is switched on"] : []),
      ],
      widenings: [
        ...(testsNow ? [MAIN_TESTS_START] : []),
        ...(more.length > 0 ? [`Spend: one test may use more: ${listed(more)}.`] : []),
        // Of the run's other fields, what the form of a key says of each (`trigger-run-set`): an entry put back whole may hold any of them.
        ...(next === undefined || after.proof === "checks" ? [] : Object.keys(WIDENS).filter((key) => !same(current?.run?.[key], next.run[key])).map((key) => WIDENS[key](current?.run?.[key], next.run[key]) ?? null).filter((line) => line !== null)),
        ...(fixesNow ? [mainFixStarts(after.fix)] : []),
        ...(next !== undefined && after.status === "yes" && (moved || before?.status !== "yes") ? ["A forge write: a commit status on the open pull requests of that repository."] : []),
        ...(isOn && wasOn && before.hold === "yes" && after.hold === "no" ? ["Merging: a merge grant merges while main fails."] : []),
        ...(moved && current.off !== true && before.hold === "yes" ? [`Merging: no merge into ${current.run?.repository ?? "the repository it had"} waits for main any more.`] : []),
        ...(narrower.length > 0 ? [`Merging: while main fails, a merge grant merges what changes only ${listed(narrower.slice(0, 4))}${narrower.length > 4 ? " and more" : ""}.`] : []),
      ],
      ...(testsNow || fixesNow ? { tests: { ...(testsNow ? { cap } : {}), fixes: fixesNow, ...(fixesNow ? { fixCap: ownCapOf(fixer?.run?.maxCostUsd) } : {}) } } : {}),
      inverseOf: (afterDoc) => {
        if (next === undefined) return { id, entry: structuredClone(current), at: index };
        const digest = fileFormValueDigest(afterDoc.triggers[rowOf(afterDoc.triggers, id)]);
        return { id, entry: current === undefined ? null : structuredClone(current), expectedDigest: digest };
      },
      undoWords: next === undefined ? `Add ${called} back, at its row` : current === undefined ? `Delete ${called} again` : `Put ${called} back as it was`,
      done: next === undefined ? `Deleted ${called}` : current === undefined ? `Added ${called}` : `Changed ${called}`,
    };
  },

  "watch-source-set"(body, doc) {
    const { id, source, expectedDigest } = body;
    if (typeof id !== "string" || !WATCH_ID_RE.test(id)) return refuse("id must be a watch source's id: a letter or digit, then up to 63 of letters, digits, _ and -");
    const sources = plain(doc.watchSources) ? doc.watchSources : {};
    const current = Object.hasOwn(sources, id) ? sources[id] : undefined;
    const next = source === null ? undefined : source;
    const guard = guardOf("watch source", id, current, expectedDigest, next);
    if (guard) return guard;
    // Issue #1359: a source a rule still reads is not deleted from under it, refused in the WorkWatchCalm card's words before the
    // loader's dry run would refuse the whole file in its own.
    if (next === undefined && current !== undefined) {
      const readers = (Array.isArray(doc.triggers) ? doc.triggers : []).filter((t) => t?.on?.type === "watch" && t.on.source === id && typeof t.on.id === "string").map((t) => t.on.id);
      if (readers.length > 0) return refuse(readers.length === 1 ? `the rule ${readers[0]} takes its findings from ${id}. Delete that rule first, or point it at another source. Nothing was changed` : `the rules ${listed(readers)} take their findings from ${id}. Delete those rules first, or point them at another source. Nothing was changed`, 409);
    }
    const edit = (d) => {
      const block = { ...(plain(d.watchSources) ? d.watchSources : {}) };
      if (next === undefined) delete block[id];
      else block[id] = structuredClone(next);
      const out = { ...d, watchSources: block };
      if (Object.keys(block).length === 0) delete out.watchSources;
      return out;
    };
    return {
      row: `watch source ${id}`,
      title: next === undefined ? `Delete watch source ${id}` : current === undefined ? `Add watch source ${id}` : `Change watch source ${id}`,
      edit,
      lines: next === undefined && isHealthSource(current) ? [`Health source ${id} is removed: nothing measures its targets any more, and an issue open for one stays open for a person to close`] : isHealthSource(next) ? healthLines(id, current, next) : next === undefined ? [`Watch source ${id} is removed: the receiver refuses its deliveries from its next start`] : [watchFormatOf(next) === "finding" ? `Watch source ${id} checks each delivery's hmac-sha256 signature with the secret named ${next.secretEnv ?? "?"}, from the receiver's next start` : `Watch source ${id} takes ${FORMAT_WORDS[watchFormatOf(next)]?.pick ?? "a vendor"}'s own alerts, each delivery ${checkedWords(next)}, its secret named ${next.secretEnv ?? "?"}, from the receiver's next start`],
      widenings: next === undefined ? [] : sourceWidenings(id, current, next),
      inverseOf: (afterDoc) => (next === undefined ? { id, source: structuredClone(current) } : current === undefined ? { id, source: null, expectedDigest: fileFormValueDigest(afterDoc.watchSources?.[id]) } : { id, source: structuredClone(current), expectedDigest: fileFormValueDigest(afterDoc.watchSources?.[id]) }),
      undoWords: next === undefined ? `Add watch source ${id} back` : current === undefined ? `Delete watch source ${id} again` : `Put watch source ${id} back as it was`,
      done: next === undefined ? `Deleted watch source ${id}` : current === undefined ? `Added watch source ${id}` : `Changed watch source ${id}`,
    };
  },

  "answer-rule-set"(body, doc) {
    const { id, rule, at, expectedDigest } = body;
    if (typeof id !== "string" || !ANSWER_ID_RE.test(id)) return refuse("id must be an answer rule's id: a lowercase letter, then up to 63 of lowercase letters, digits, _ and -");
    const rules = Array.isArray(doc.answerRules) ? doc.answerRules : [];
    const index = rules.findIndex((r) => r?.id === id);
    const current = index < 0 ? undefined : rules[index];
    const next = rule === null ? undefined : rule;
    const guard = guardOf("answer rule", id, current, expectedDigest, next);
    if (guard) return guard;
    if (next !== undefined && (!plain(next) || next.id !== id)) return refuse(`the rule must be an object whose id is ${id}`);
    if (at !== undefined && (!Number.isSafeInteger(at) || at < 0 || at > rules.length || current !== undefined)) return refuse("at places a new rule in the list, 0 to its length");
    const place = current !== undefined ? index : at ?? rules.length;
    const edit = (d) => {
      const list = Array.isArray(d.answerRules) ? [...d.answerRules] : [];
      const where = list.findIndex((r) => r?.id === id);
      if (next === undefined) list.splice(where, 1);
      else if (where >= 0) list[where] = structuredClone(next);
      else list.splice(place, 0, structuredClone(next));
      const out = { ...d, answerRules: list };
      if (list.length === 0) delete out.answerRules;
      return out;
    };
    const projects = Array.isArray(next?.projects) ? next.projects : [];
    // Issue #1792: a rule that only sorts from now on, or drafts fewer kinds, is taken at its press; more kinds, or a lower bar, are said.
    const kinds = current === undefined || next === undefined ? [] : added(current.categories, next.categories);
    const lower = current !== undefined && next !== undefined && next.confidence < current.confidence;
    const percent = (n) => `${Number((n * 100).toFixed(4))}%`;
    const less = current !== undefined && next !== undefined && kinds.length === 0 && !(current.mode === "classify" && next.mode !== "classify") && same({ ...current, mode: next.mode, categories: next.categories }, next);
    return {
      ...(less && { atOnce: true }),
      row: `answer rule ${id}`,
      title: next === undefined ? `Delete answer rule ${id}` : current === undefined ? `Add answer rule ${id}` : `Change answer rule ${id}`,
      edit,
      lines: next === undefined
        ? [`Answer rule ${id} is removed: a question that parks from now on waits for a person alone, as with no rule`]
        : [`Answer rule ${id}: ${next.mode === "classify" ? "classifies" : current?.mode === "classify" ? "from now on drafts an answer to" : "drafts an answer to"} the questions of ${listed(projects) || "no project"}; a person still sends every answer, and no tool can set this rule`],
      widenings: next === undefined ? [] : [
        ...(current === undefined || !same(current.maxCostUsd, next.maxCostUsd) || added(current.projects, next.projects).length > 0 || (current.mode === "classify" && next.mode !== "classify") ? [`Starts: a question that parks in ${listed(projects) || "its projects"} may start a ${next.mode === "classify" ? "classifying" : "drafting"} job, up to $${next.maxCostUsd ?? "?"} each, with ${next.model ?? "its model"}.`] : []),
        ...(kinds.length > 0 || lower ? [`It ${next.mode === "classify" ? "sorts" : "drafts"} more: ${[kinds.length > 0 ? `${listed(kinds)} too` : null, lower ? `from ${percent(next.confidence)} sure on, and not ${percent(current.confidence)}` : null].filter(Boolean).join(", and ")}.`] : []),
      ],
      inverseOf: (afterDoc) => {
        if (next === undefined) return { id, rule: structuredClone(current), at: index };
        const now = (afterDoc.answerRules ?? []).find((r) => r?.id === id);
        return current === undefined ? { id, rule: null, expectedDigest: fileFormValueDigest(now) } : { id, rule: structuredClone(current), expectedDigest: fileFormValueDigest(now) };
      },
      undoWords: next === undefined ? `Add answer rule ${id} back, in its place` : current === undefined ? `Delete answer rule ${id} again` : `Put answer rule ${id} back as it was`,
      done: next === undefined ? `Deleted answer rule ${id}` : current === undefined ? `Added answer rule ${id}` : `Changed answer rule ${id}`,
    };
  },

  /**
   * Issue #1359: a watch source and the rule on it, from New automation's watch form or a rule's Edit tab (its boxes as a person
   * left them, or under `form`, with the digests of what the page drew), or as their Undo puts them back (`source`, `rule`, null
   * deleting): a body that names either value is an Undo's.
   */
  "watch-set"(body, doc) {
    if (body.source !== undefined || body.rule !== undefined) return watchSetPlan(body, doc);
    const form = plain(body.form) ? body.form : boxesOf(body, WATCH_FORM_FIELDS);
    const stale = drawnRefusal(body, doc, form);
    if (stale) return stale;
    const got = watchFromForm(form, doc, { sourceDrawn: body.sourceDigest !== undefined, ruleDrawn: body.ruleDigest !== undefined });
    if (got.refusal) return { refusal: got.refusal, field: got.field, status: 400 };
    if (got.source === undefined && got.rule === undefined) return { unchanged: "the form says what the file holds already; nothing was changed" };
    return watchSetPlan({
      sourceId: got.sourceId, ...(got.source === undefined ? {} : { source: got.source, ...(body.sourceDigest === undefined ? {} : { sourceDigest: body.sourceDigest }) }),
      ruleId: got.ruleId, ...(got.rule === undefined ? {} : { rule: got.rule, ...(body.ruleDigest === undefined ? {} : { ruleDigest: body.ruleDigest }) }),
    }, doc);
  },

  /**
   * Issue #1316: one health target, its source and the rule that keeps its issue, from its form (the boxes, with the digests of what the
   * page drew), or as its Undo puts them back, as `watch-set` does. One write, by the same two planners.
   */
  "health-set"(body, doc) {
    if (body.source !== undefined || body.rule !== undefined) return watchSetPlan(body, doc);
    const form = boxesOf(body, HEALTH_FORM_FIELDS);
    const stale = drawnRefusal(body, doc, form);
    if (stale) return stale;
    const got = healthFromForm(form, doc, { sourceDrawn: body.sourceDigest !== undefined, ruleDrawn: body.ruleDigest !== undefined });
    if (got.refusal) return { refusal: got.refusal, field: got.field, status: 400 };
    if (got.source === undefined && got.rule === undefined) return { unchanged: "the form says what the file holds already; nothing was changed" };
    return watchSetPlan({
      sourceId: got.sourceId, ...(got.source === undefined ? {} : { source: got.source, ...(body.sourceDigest === undefined ? {} : { sourceDigest: body.sourceDigest }) }),
      ruleId: got.ruleId, ...(got.rule === undefined ? {} : { rule: got.rule, ...(body.ruleDigest === undefined ? {} : { ruleDigest: body.ruleDigest }) }),
    }, doc);
  },

  /**
   * Issue #1359: a learning automation, a dispatcher of the file's `dispatchers` block, added or changed from New automation's
   * learning form (`form`, with the digest of the entry the page drew), or as its Undo puts it back (`dispatcher`, null deleting).
   */
  "dispatcher-set"(body, doc) {
    const block = plain(doc.dispatchers) ? doc.dispatchers : {};
    let { id, dispatcher: next } = body;
    const { expectedDigest } = body;
    // A body that names the dispatcher's value is an Undo's; any other is the form's boxes, or the same under `form`.
    if (next === undefined) {
      const form = plain(body.form) ? body.form : boxesOf(body, DISPATCHER_FORM_FIELDS);
      const formId = typeof form.id === "string" ? form.id.trim() : "";
      if (expectedDigest !== undefined) {
        if (typeof expectedDigest !== "string" || !DIGEST_RE.test(expectedDigest)) return refuse("this form carries no digest of what its page drew; reload the page and try again");
        if (!Object.hasOwn(block, formId)) return refuse(`learning automation ${formId} is gone since its page was drawn; reload the page and look again. Nothing was changed`, 409);
        if (fileFormValueDigest(block[formId]) !== expectedDigest) return refuse(`learning automation ${formId} changed since its page was drawn; reload the page and look again. Nothing was changed`, 409);
      }
      const got = dispatcherFromForm(form, doc, { drawn: expectedDigest !== undefined });
      if (got.refusal) return { refusal: got.refusal, field: got.field, status: 400 };
      if (got.dispatcher === undefined) return { unchanged: `learning automation ${got.id} already says this; nothing was changed` };
      ({ id, dispatcher: next } = got);
    } else if (typeof id !== "string" || !DISPATCHER_ID_RE.test(id)) return refuse("id must be a dispatcher's id: 1 to 48 lowercase letters, digits and dashes, starting with a letter");
    if (next === null) next = undefined;
    const current = Object.hasOwn(block, id) ? block[id] : undefined;
    const guard = guardOf("learning automation", id, current, expectedDigest, next);
    if (guard) return guard;
    if (next !== undefined && !plain(next)) return refuse("the dispatcher must be an object, as the dispatchers block holds one");
    // Issue #1359 row 6: a workflow is bound to its step, waits, checkpoint and inputs (`workflowConfigDigest`, the worker's): a
    // change of any, a move out of steps or a delete stops each open one at its next step, which the preview says on its own line.
    const stopsWorkflows = current?.mode === "workflow" && workflowBoundOf(id, current, doc) !== workflowBoundOf(id, next, doc);
    const edit = (d) => {
      const dispatchers = { ...(plain(d.dispatchers) ? d.dispatchers : {}) };
      if (next === undefined) delete dispatchers[id];
      else dispatchers[id] = structuredClone(next);
      const out = { ...d, dispatchers };
      if (Object.keys(dispatchers).length === 0) delete out.dispatchers;
      return out;
    };
    return {
      row: `learning automation ${id}`,
      title: next === undefined ? `Delete learning automation ${id}` : current === undefined ? `Add learning automation ${id}` : `Change learning automation ${id}`,
      edit,
      lines: [
        ...(next === undefined
          ? [`Learning automation ${id} is removed: its journal and its workflows are kept until they expire, and no new event reaches it`]
          : [`Learning automation ${id}: ${dispatcherSaid(next)}`, ...(next.mode === "workflow" ? ["Each step is a fresh read-only job of at most 30 minutes; between steps nothing runs"] : ["It writes down what it would have done, and starts no job"]), ...startsSaid(next)]),
        ...(stopsWorkflows ? [WORKFLOWS_STOP_LINE] : []),
      ],
      stopsWorkflows,
      widenings: dispatcherWidenings(id, current, next),
      inverseOf: (afterDoc) => (next === undefined ? { id, dispatcher: structuredClone(current) } : { id, dispatcher: current === undefined ? null : structuredClone(current), expectedDigest: fileFormValueDigest(afterDoc.dispatchers?.[id]) }),
      undoWords: next === undefined ? `Add learning automation ${id} back` : current === undefined ? `Delete learning automation ${id} again` : `Put learning automation ${id} back as it was`,
      done: next === undefined ? `Deleted learning automation ${id}` : current === undefined ? `Added learning automation ${id}; it starts on the next event its watch rules admit` : `Changed learning automation ${id}`,
    };
  },
};

/**
 * What a rule's or a source's form proves it saw: a change or a delete names the digest of the value its page drew, and
 * an add names none, so a value added, changed or removed since the page was drawn is refused. `{ refusal }`,
 * `{ unchanged }` or null.
 */
function guardOf(what, id, current, expectedDigest, next) {
  if (expectedDigest !== undefined && (typeof expectedDigest !== "string" || !DIGEST_RE.test(expectedDigest))) return refuse("expectedDigest must be the digest of the value the page drew");
  if (current === undefined) {
    if (next === undefined) return { unchanged: `there is no ${what} ${id}; nothing was changed` };
    if (expectedDigest !== undefined) return refuse(`${what} ${id} is gone since its page was drawn; reload the page and look again. Nothing was changed`, 409);
    return null;
  }
  if (expectedDigest === undefined) return refuse(`a ${what} named ${id} exists already: change it from its own form, which says what it saw. Nothing was changed`, 409);
  if (fileFormValueDigest(current) !== expectedDigest) return refuse(`${what} ${id} changed since its page was drawn; reload the page and look again. Nothing was changed`, 409);
  if (next !== undefined && same(current, next)) return { unchanged: `${what} ${id} already says this; nothing was changed` };
  return null;
}

/** The body a preview judges: the action's own keys only (the action table has already refused any other). */
const bodyOf = (body) => (plain(body) ? body : {});

/**
 * `createFileFormActions({ paths, fs, now, versions })` -> `{ preview(name, body, who), apply(name, entry, who) }`.
 * `who`: `{ surface, role }`; only a person signed in as an operator, at the console, is answered. `versions` are the
 * funnel's version rules, injectable for tests.
 */
export function createFileFormActions({ paths, fs = nodeFs, now = Date.now, versions = {} } = {}) {
  /** One read of the file and the action's judgement of it: everything a preview and an apply share. Never writes. */
  function judge(name, body, who) {
    if (!Object.hasOwn(PLANNERS, name)) return refuse(`${name} is not one of this console's triggers-file forms`);
    if (who?.surface !== "console" || who?.role !== "operator") return refuse("only a person signed in as an operator changes this, at the console; no tool and no agent can. Nothing was changed", 403);
    if (!paths?.triggersPath) return refuse("this console does not name its triggers file; nothing was changed", 409);
    const expect = writeInputs({ paths: [paths.triggersPath], fs });
    const beforeText = expect[0]?.text ?? null;
    let doc;
    if (beforeText === null) doc = { triggers: [] };
    else {
      try {
        doc = JSON.parse(String(beforeText));
      } catch {
        return refuse("the triggers file could not be read, so this could not be judged; nothing is written over a file this page cannot read", 409);
      }
      if (!plain(doc)) return refuse("the triggers file does not hold an object, so this could not be judged; nothing was changed", 409);
    }
    const plan = planOf(name, bodyOf(body), doc);
    if (plan.refusal || plan.unchanged) return plan;
    return { ...plan, doc, expect, beforeText };
  }

  /** A refusal of the funnel's in words a page may show: the file by its name, never by a path of this host. */
  const unpathed = (text) => String(text).split(paths.triggersPath).join(basename(paths.triggersPath));

  /** The funnel, with this plan's edit: `mutate` the triggers, `mutateDocument` the rest, both from the funnel's own read. */
  const write = (plan, expect, onFs) => writeTriggers({
    triggersPath: paths.triggersPath,
    mutate: (current) => plan.edit({ triggers: structuredClone(current) }).triggers ?? [],
    mutateDocument: (d) => plan.edit(d),
    expect,
    fs: onFs,
    now,
    ...versions,
  });

  return {
    preview(name, body, who) {
      const plan = judge(name, body, who);
      if (plan.refusal || plan.unchanged) return plan;
      // The funnel itself against a file system that keeps every write in memory: the bytes the Confirm will write, or the
      // loader's own refusal in its words.
      const dry = dryRunFs(fs);
      let result;
      try {
        result = write(plan, plan.expect, dry);
      } catch (error) {
        return refuse(`the change could not be checked (${typeof error?.code === "string" ? error.code : "error"}); nothing was changed`, 500);
      }
      if (result?.unreadable) return refuse("the triggers file could not be read, so this could not be previewed; nothing was changed", 503);
      if (result?.invalid) return refuse(`rejected: ${unpathed(result.invalid)}`, result.newer ? 409 : 400);
      const afterText = dry.files.get(paths.triggersPath);
      const afterDoc = JSON.parse(afterText);
      // The Undo, previewed the same way from the file as this write leaves it, and whether it writes back these very bytes.
      let inverse = plan.inverseOf === null ? null : plan.inverseOf(afterDoc);
      let comesBack = false;
      if (inverse !== null) {
        const back = PLANNERS[name](inverse, afterDoc);
        if (back.refusal || back.unchanged) inverse = null;
        else {
          const restored = back.edit(structuredClone(afterDoc));
          comesBack = triggersFileText(restored.triggers ?? [], restored, versions) === plan.beforeText;
        }
      }
      const keepsLayout = plan.beforeText === null || `${JSON.stringify(plan.doc, null, 2)}\n` === plan.beforeText;
      const reach = "on each host whose worker and receiver read this triggers file; a fleet whose hosts keep their own copies needs the change on each";
      const summary = [
        plan.title,
        ...plan.lines,
        ...plan.widenings.map((line) => `This widens what its jobs may do. ${line}`),
        `It applies from the next read of the file, ${reach}`,
        ...(keepsLayout ? [] : ["This file is not in the writer's layout, so this write also rewrites all of it: spacing and line breaks move in lines this change does not touch, as the diff shows. Undo puts the values back, not that layout"]),
        "Only a person makes this change: no tool and no agent can",
        `Audited as ${plan.auditedAs ?? name}`,
      ];
      const undo = inverse === null ? plan.noUndo ?? `Change ${plan.row} back with this form: this page would refuse what it said before` : comesBack ? plan.undoWords : `${plan.undoWords}; the file stays in the form the writer gives it`;
      return {
        target: paths.triggersPath,
        payload: { name, body: structuredClone(bodyOf(body)) },
        expect: plan.expect,
        beforeText: plan.beforeText ?? "",
        afterText,
        plan: { row: plan.row, title: plan.title, undo, inverse: inverse === null ? null : { action: name, body: inverse }, done: plan.done, widenings: plan.widenings, ...(plan.atOnce === true && { atOnce: true }), ...(plan.followUp === undefined ? {} : { followUp: plan.followUp }), ...(plan.follows === undefined ? {} : { follows: plan.follows }), ...(plan.tests === undefined ? {} : { tests: plan.tests }), ...(plan.stopsWorkflows ? { stopsWorkflows: true } : {}) },
        summary,
        // The file's own digests, for the audit row (INT-CONSOLE-AUDIT-LOG), as a trigger edit's are.
        beforeDigest: sha(plan.beforeText ?? ""),
        afterDigest: sha(afterText),
      };
    },

    apply(name, entry, who) {
      if (entry?.payload?.name !== name) return { invalid: "this confirmation holds another change; preview it again" };
      const plan = judge(name, entry.payload.body, who);
      if (plan.refusal) return { invalid: plan.refusal };
      if (plan.unchanged) return { invalid: `${plan.unchanged}: it was changed since this preview, and nothing was written` };
      // The preview's snapshot: a file that changed between the two is refused by the funnel, not overwritten. A confirm
      // without one is refused, never written blind.
      if (!Array.isArray(entry?.expect) || entry.expect.length === 0) return { invalid: "this confirm carries no read of the triggers file; preview it again" };
      const out = write(plan, entry.expect, fs);
      return out?.invalid ? { ...out, invalid: unpathed(out.invalid) } : out;
    },
  };
}
