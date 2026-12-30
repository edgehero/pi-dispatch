/**
 * The trigger edit's one body (issue #800), for the two planners that write a trigger's fields: `planTriggerEdit`
 * (`write-plans.mjs`), which every tool reaches, and the person's `trigger-environment-plans.mjs`, which no tool reaches.
 *
 * THIS MODULE IS IN EVERY TOOL'S IMPORT GRAPH, so it holds nothing a tool could use to reach a field it may not set. It takes
 * no person-only field: `planTriggerEditCore` reads only the flow, the venue, the model reference and the flags, and `baseRun` can
 * only change what the merged model reference is JUDGED against, never what is written. `write-plans.mjs` re-exports the
 * small helpers and not `planTriggerEditCore`, because `tool-actions.mjs` hands a tool `{ ...writePlans }`.
 *
 * PI-FREE, `write-plans.mjs`' rule, and held by the same walk: the console is a separate process that never loads pi.
 */
import { automationName } from "@edgehero/pi-dispatch/automation-name";
import * as nodeFs from "node:fs";
import { createHash } from "node:crypto";
import { parseBackendList } from "@edgehero/pi-dispatch/backends";
import { recoverVenueProblem, validateModelRef, validateProgressFlags, validateRecoverFlag, validateSteerFlag } from "@edgehero/pi-dispatch/triggers";
import { capWidens } from "@edgehero/pi-dispatch/cap-widens";
import { parseCpus, parseMemory } from "@edgehero/pi-dispatch/job-size";
import { TRIGGER_SIZE_FIELDS, triggerSizeOf } from "@edgehero/pi-dispatch/trigger-size";
import { readTriggers, triggerVenue, writeInputs } from "./read-model.mjs";

/**
 * The fields of a trigger's `run` a person edits on its page, named once: the action's `fields`, the planner's sweep and the
 * card's form all read this list. It lives here rather than beside the planner so the action table, which tools reach, can
 * name them without importing the planner. Image, secrets and `skillsDir` are not here: they change where they do today.
 */
export const CARD_FIELDS = Object.freeze(["flow", "provider", "model", "maxCostUsd", "maxSubscriptionUsd", "models", "fallbackModels", "modelSelection", "mcp", "packages", "excludeTools", "excludeExtensions", "excludeExtensionTools"]);

/**
 * The other fields of a trigger's `run` its Edit tab changes in the same form (issue #1359, the WorkAutomationEdit card): the
 * venue, the turn limit and the four run options, which `dispatch_trigger_edit` sets too. On the page they go through the person's
 * planner with the rest, so one preview and one Confirm say every change a person made, as the card's bar counts them.
 */
export const PAGE_RUN_FIELDS = Object.freeze(["backend", "maxTurns", ...TRIGGER_SIZE_FIELDS, "progress", "statusComment", "steer", "recover"]);
/** Each run option as the Edit tab and its preview name it (the WorkAutomationEdit card's While a run goes). */
export const RUN_OPTION_WORDS = Object.freeze({ progress: "Say its steps", statusComment: "One comment it keeps up to date", steer: "Take messages", recover: "Go on after a machine stops" });

/**
 * Every key `trigger-environment-edit` takes: which row, what the page saw (`pageDigest`), what it is called (`name`, issue
 * #1359), the fields, and the key order an Undo puts back (`keyOrder`, which only an Undo sends).
 */
export const TRIGGER_ENVIRONMENT_EDIT_FIELDS = Object.freeze(["index", "pageDigest", "name", ...CARD_FIELDS, ...PAGE_RUN_FIELDS, "keyOrder", "entryKeyOrder"]);

/**
 * What a page proves it saw: the sha256 of one raw entry as the file holds it. Captured when the page draws its form and
 * compared at the preview, because the Confirm's own `expect` starts at the preview and says nothing of the minutes a person
 * spent on the page before it. Of the ENTRY, not the file: an edit of another trigger, or the worker's disarm of another
 * one-shot, is no reason to send a person back. It covers the entry's prompt and secret references, so a page draws it only
 * into an operator's form.
 */
export function triggerEntryDigest(entry) {
  return createHash("sha256").update(JSON.stringify(entry)).digest("hex");
}

/** A shared model pool as its page knows it (issue #1683), for the Confirm of a page drawn from an older file. */
export function modelPoolDigest(pool) {
  return triggerEntryDigest({ candidates: pool?.candidates ?? null, weights: pool?.weights ?? null, ...(pool?.agents === undefined ? {} : { agents: pool.agents }) });
}

/** A trimmed non-empty string, or undefined (so a blank optional field drops out of the written JSON). */
export function optStr(x) {
  const s = String(x ?? "").trim();
  return s === "" ? undefined : s;
}

/** A plan's confirm: the title, the message, and the message as lines. */
export function confirmOf(title, message) {
  return { title, message, summary: message.split("\n") };
}

/** Human console rows count from one; tool indexes remain zero-based machine values. */
export function rowName(what, index, surface = "tool") {
  return surface === "console" ? `${what} row ${index + 1}` : `${what} #${index + 1}`;
}

/**
 * A trigger in a sentence of a preview, a refusal or a tool's answer: its own name where the file gives one, with its row in
 * brackets (issue #1359), else its row alone, as every one of them said it before. `entry` is the file's, or a display row.
 */
export function triggerRowName(entry, index, surface = "tool") {
  return automationName(entry, index, () => null) === null ? rowName("trigger", index, surface) : `${automationName(entry, index)} (${rowName("trigger", index, surface)})`;
}

/**
 * A change as a confirm says it, `key: before to after` (issue #737: words, not an arrow), each pair joined by a
 * comma. The console draws the same pairs with the two values in bold (`plan.changes`), so the words are this one rule.
 */
export function changeText(changes) {
  return changes.map(([key, before, after]) => `${key}: ${before} to ${after}`).join(", ");
}

/** A validator that throws, as a refusal: its own message, so the tool that re-throws it says the same words. */
export function refusalOf(fn) {
  try {
    fn();
    return null;
  } catch (e) {
    return String(e?.message ?? e);
  }
}

/**
 * Which backends this deployment blessed, answered by the WORKER'S OWN parser.
 *
 * An earlier version reimplemented the comma split here and justified it by saying `backends.mjs` was not
 * in this bundle. It already is: `index.ts` imports `read-model.mjs`, which reaches `triggers.mjs`, which
 * imports `backends.mjs` -- and the built `dist/index.mjs` contains `BACKENDS_TABLE`. So the duplicate
 * bought nothing and cost the two things a duplicate always costs. It did not dedupe, and it returned `[]`
 * for an unset variable while the worker returns `["local"]`, so on the DEFAULT deployment the picker told
 * an operator "this deployment blesses no backends" about a deployment that blesses one and would have run
 * the trigger fine.
 *
 * Falls back to `[]` only when the value cannot be parsed at all. `parseBackendList` throws on an unknown
 * name, which is the worker refusing to boot -- the panel is not the place to relitigate that, and an empty
 * list makes the picker refuse every name, which is the safe direction while the deployment is broken.
 */
export function blessedBackends(env) {
  try {
    return parseBackendList(env.PI_BACKENDS);
  } catch {
    return [];
  }
}

/**
 * Why `backend` cannot be named on a trigger here, or null (#227). REFUSED UNDER AN EMPTY SET rather than passed
 * through: a deployment that blesses nothing has no venue to name, so a picker that accepted a name here would author a
 * trigger the worker refuses pre-spend on every delivery -- a file that reads as chosen and never runs. Checked per call
 * rather than as a schema enum because a schema is frozen at registration while PI_BACKENDS is read per call.
 */
export function backendRefusal(backend, env) {
  const blessed = blessedBackends(env);
  if (blessed.length === 0) return "this deployment blesses no backends, so run.backend cannot be set (see PI_BACKENDS)";
  if (!blessed.includes(backend)) return `backend '${backend}' is not blessed by this deployment (PI_BACKENDS: ${blessed.join(", ")})`;
  return null;
}

/**
 * Why `run.recover` cannot be armed on a trigger whose jobs run in `backend` (its explicit `run.backend`), or, naming
 * none, in the deployment default `PI_BACKENDS[0]` read from `env`; or null (issue #712). The worker's own sentence
 * (`recoverVenueProblem`). The loader refuses the explicit pairing at the write too; the default one only the processor
 * can (the file does not know PI_BACKENDS), before spend on every delivery, so it is refused here, before the confirm.
 */
export function recoverVenueRefusal({ recover, backend, env }) {
  if (recover !== true) return null;
  const venue = triggerVenue(backend, env);
  return venue === null ? null : recoverVenueProblem(venue);
}

/** The two size fields of `f` that were sent (issue #1610): a blank one is a box left empty, `optStr`'s rule. */
const sizeSent = (f) => Object.fromEntries(TRIGGER_SIZE_FIELDS.filter((key) => f?.[key] !== undefined && f[key] !== "").map((key) => [key, typeof f[key] === "string" ? f[key].trim() : f[key]]));

/**
 * A trigger's own job size as the file keeps it (issue #1610, `REQ-TRIGGER-JOB-SIZE`), each field only when it was sent: the one
 * stored spelling (`triggerSizeOf`), so `"6144m"` is written as `"6g"` and a box's `"2"` as the number 2. A value that is no size is
 * passed through as sent, for the loader to refuse by name.
 */
export function sizeRun(f) {
  const sent = sizeSent(f);
  try {
    return triggerSizeOf(sent) ?? {};
  } catch {
    return sent;
  }
}

/** When a changed job size counts (issue #1610): the one field that reaches jobs already in line, since the worker reads it from the file at pickup. */
export const SIZE_IN_LINE_WORDS = "The job size also counts for its jobs already in line: each takes it as it starts. A running job keeps the size it has.";

/** The worker's own refusal of a size as sent, or null. */
export const sizeRefusal = (f) => refusalOf(() => triggerSizeOf(sizeSent(f)));

const SIZE_WORDS = Object.freeze({ memory: ["Memory a job", "memory", parseMemory], cpus: ["CPUs a job", "CPUs", parseCpus] });

/**
 * A change of a trigger's own size in words (issue #1610): `{ line, takes }`, or with `widening` in place of `takes` where it is known
 * to take more than before. A size is no grant and spends nothing: what it takes is room on a machine, which other jobs then wait
 * for. Where one side is the project's, which project and so which size a job has is decided at pickup, and the words say that.
 */
export function sizeChangeWords(key, before, after) {
  const [label, what, read] = SIZE_WORDS[key];
  const said = (value) => (value === undefined ? "its project's" : String(value));
  let more = false;
  try {
    more = before !== undefined && after !== undefined && read(after) > read(before);
  } catch {
    more = false; // a value the loader refuses is its to name
  }
  return {
    line: `${label}: ${said(before)} to ${said(after)}.`,
    ...(more
      ? { widening: `This takes more room: each of its jobs holds ${after}${key === "cpus" ? " CPUs" : ""} of its machine while it runs, where it held ${before}, so fewer jobs may run beside it.` }
      : after === undefined
        ? { takes: `Each job then holds its project's ${what} while it runs, or the deployment's where its project sets none.` }
        : before === undefined
          ? { takes: `Each job then holds ${after}${key === "cpus" ? " CPUs" : ""} of its machine while it runs, whatever its project's size is. A larger size leaves less room for other jobs; one too small for the work ends a run.` }
          : { takes: "A smaller size leaves more room for other jobs. One too small for the work ends a run." }),
  };
}

/** The #644 flags, #645's `recover` and #646's `steer` a tool call carries, each only when it is a boolean (see buildTriggerEntry). */
export function progressRun(f) {
  return {
    ...(typeof f.progress === "boolean" ? { progress: f.progress } : {}),
    ...(typeof f.statusComment === "boolean" ? { statusComment: f.statusComment } : {}),
    ...(typeof f.recover === "boolean" ? { recover: f.recover } : {}),
    ...(typeof f.steer === "boolean" ? { steer: f.steer } : {}),
  };
}

/**
 * The loader's own refusal of the #644 flags, #645's `recover` and #646's `steer` as sent (a non-boolean, a status
 * comment or a recovery on cron, a recovery or steering beside a command), or null. `command` is the entry's own: the
 * add tool writes none, and the edit tool passes the trigger's, so a recovery or steering armed onto a command trigger
 * is refused before the confirm.
 */
export function progressRefusal(params, onType, at, path, command = undefined) {
  return (
    refusalOf(() => validateProgressFlags({ progress: params.progress, statusComment: params.statusComment }, at, path, { onType })) ??
    refusalOf(() => validateRecoverFlag({ recover: params.recover, ...(command !== undefined ? { command } : {}) }, at, path, { onType })) ??
    refusalOf(() => validateSteerFlag({ steer: params.steer, ...(command !== undefined ? { command } : {}) }, at, path))
  );
}

/**
 * The current triggers as a display list, for index resolution + confirm text: `{ list }`, empty for a missing file, or
 * `{ refusal }` for a file that is there and gives no list. Counting those as no rows said "no trigger at row 3 (have 0)" of
 * a file holding 13.
 */
function triggerList(paths, fs = nodeFs) {
  const t = readTriggers({ triggersPath: paths.triggersPath, fs });
  if (t?.unreadable) return { refusal: `the triggers file could not be read (${t.unreadable}); nothing was changed` };
  if (t?.invalid) return { refusal: `the triggers file does not load (${t.invalid}); nothing was changed` };
  const list = Array.isArray(t?.triggers) ? t.triggers : [];
  return { list, count: Number.isSafeInteger(t?.count) ? t.count : list.length };
}

/**
 * The trigger at the file's `index`, which is what a plan's `mutate` writes to and what a page's row number counts: `{ cur }` or
 * `{ refusal }`. Never by its place in the display list, which drops an entry it cannot use, so that place can name the row after the
 * one being changed. A position the file holds with such an entry is no missing row, and a count of the list beside it would be false
 * of the file. REJECTED: letting a delete take that row, which finding it by that place did by accident while naming the row below it: a
 * person who has not read the entry should not remove it on a sentence about another.
 */
export function triggerAt(paths, index, surface, fs = nodeFs) {
  const { list, count, refusal } = triggerList(paths, fs);
  if (refusal) return { refusal };
  const cur = list.find((t) => t.index === index);
  if (cur) return { cur };
  if (index < count) return { refusal: `${rowName("trigger", index, surface)} is not one this can change: the file's entry there is not a usable trigger; nothing was changed` };
  return { refusal: surface === "console" ? `no trigger at row ${index + 1} (have ${count})` : `no trigger at index ${index} (have ${count})` };
}

/**
 * The trigger edit's body: which flow trigger `index` runs, and optionally its `backend`, `provider` and `model`, each merged
 * only when sent so an edit of the flow leaves every other key byte-identical. The model reference is judged alone and then
 * MERGED with the entry's own `run` (PR #536's review), before the confirm. `progress` and `statusComment` (issue #644) merge
 * the same way, and so does `recover` (issue #645), judged against the entry's own `run.command` as well as its type.
 * `surface` names the row (`rowName`). `baseRun`, when given, is what the rest of the same edit makes of the entry's `run`, so
 * the merged judgement sees the list or the key that edit replaces, not the one it leaves behind. `{ plan: { index, flow,
 * backend, ref, flags, row, type, changes, widens, mutate, target, expect, title, message, summary } }` or `{ refusal }`, where
 * `changes` is the message's `[key, before, after]` pairs (`changeText`).
 */
export function planTriggerEditCore({ params, paths, env, surface, fs = nodeFs, baseRun = null }) {
  const expect = writeInputs({ paths: [paths.triggersPath], fs });
  const { cur, refusal: unlisted } = triggerAt(paths, params.index, surface, fs);
  if (unlisted) return { refusal: unlisted };
  const row = triggerRowName(cur, params.index, surface);
  const flow = params.flow === undefined ? undefined : String(params.flow).trim();
  if (flow === "") return { refusal: "flow must be non-empty" };
  // #227, the same allowlist the add applies and for the same reason: the picker bounds what an operator
  // can choose, and the worker bounds what actually runs (DES-PER-TRIGGER-SECRET-PROFILE -- the overlay
  // is not the reviewed artifact).
  const backend = optStr(params.backend);
  if (backend !== undefined) {
    const venue = backendRefusal(backend, env);
    if (venue !== null) return { refusal: venue };
  }
  // #502. Blank means "not sent", optStr's rule for backend above. A sent value goes through the
  // worker's validator, the one parseTriggers runs at the write, so a malformed id is refused here
  // with the loader's own message instead of after the operator approved it.
  let ref;
  const alone = refusalOf(() => {
    ref = validateModelRef({ provider: optStr(params.provider), model: optStr(params.model), ...(params.maxTurns !== undefined ? { maxTurns: params.maxTurns } : {}) }, row, paths.triggersPath);
  });
  if (alone !== null) return { refusal: alone };
  // The display record carries no provider for a forge trigger, so the before half reads the raw
  // entry; a file that cannot be read shows "-" and the write itself decides.
  const rawRun = (() => {
    try {
      return JSON.parse(String(fs.readFileSync(paths.triggersPath, "utf8")))?.triggers?.[params.index]?.run ?? {};
    } catch {
      return {};
    }
  })();
  // #502 (PR #536's review): the MERGED run, before the confirm. A new provider or model checked alone passes, and
  // only the write's parse would then find it off the trigger's own `run.models`, after the operator approved it.
  const merged = refusalOf(() => validateModelRef({ ...(baseRun === null ? rawRun : baseRun(rawRun)), ...ref }, row, paths.triggersPath));
  if (merged !== null) return { refusal: merged };
  // #644. Merged only when sent, like backend; judged against the entry's own on.type (no status comment on cron).
  const progressFault = progressRefusal(params, cur.type, row, paths.triggersPath, rawRun.command);
  if (progressFault !== null) return { refusal: progressFault };
  // Issue #712: judged only when this edit sends `recover` or a venue, against the entry as it would be after it, so an
  // edit of the flow alone is not refused over a pairing the operator did not touch (the processor refuses that one per
  // delivery, by name, as before).
  if (typeof params.recover === "boolean" || backend !== undefined) {
    const recoverVenue = recoverVenueRefusal({ recover: typeof params.recover === "boolean" ? params.recover : rawRun.recover, backend: backend ?? rawRun.backend, env });
    if (recoverVenue !== null) return { refusal: recoverVenue };
  }
  // Issue #1610: its jobs' own size, each field merged only when sent, by the worker's own reader and in its one spelling.
  const sizeFault = sizeRefusal(params);
  if (sizeFault !== null) return { refusal: `${row}: ${sizeFault}` };
  const size = sizeRun(params);
  if (cur.type === "watch" && Object.keys(size).length > 0) return { refusal: `${row} is a watch rule, whose jobs run at their project's size: set memory and cpus on the project's row in the scoped limits` };
  const flags = progressRun(params);
  const index = params.index;
  // What the edit changes, each as `[key, before, after]` in the order the message has always listed them: the flow,
  // then the venue, the provider and the model it was sent, then the flags. The console bolds the two values.
  const changes = [
    ...(flow === undefined ? [] : [["flow", String(cur.flow ?? "-"), flow]]),
    ...(backend === undefined ? [] : [["backend", String(cur.backend ?? "-"), backend]]),
    ...["provider", "model", "maxTurns"].filter((k) => ref[k] !== undefined).map((k) => [k, String(rawRun[k] ?? "-"), String(ref[k])]),
    ...Object.keys(size).map((k) => [k, String(rawRun[k] ?? "-"), String(size[k])]),
    ...Object.keys(flags).map((k) => [k, String(rawRun[k] ?? "-"), String(flags[k])]),
  ];
  if (changes.length === 0) return { refusal: "send at least one trigger field to edit" };
  return {
    plan: {
      index,
      flow,
      backend,
      ref,
      // `backend`, `provider` and `model` are merged only when the caller sent them, so an edit that
      // changes just the flow leaves the entry byte-identical in every other key -- including a venue
      // or a model it already had.
      flags,
      size,
      // What its new size takes of a machine, a line each, for the Confirm (issue #1610).
      sizeLines: Object.keys(size).map((k) => sizeChangeWords(k, rawRun[k] ?? undefined, size[k])).map((w) => w.widening ?? w.takes),
      row,
      type: cur.type,
      changes,
      // Why its new turn limit lets its jobs do more, or null (issue #1456). An entry with none runs under the deployment's,
      // which this file does not say.
      widens: ref.maxTurns === undefined ? null : capWidens("maxTurns", rawRun.maxTurns ?? undefined, ref.maxTurns),
      // Its `run` as this edit leaves it, for what a Confirm says still stops a run with No limit (issue #1456).
      runAfter: { ...rawRun, ...(flow !== undefined && { flow }), ...(backend !== undefined && { backend }), ...ref, ...size, ...flags },
      mutate: (raw) => raw.map((tr, i) => (i === index ? { ...tr, run: { ...tr.run, ...(flow !== undefined && { flow }), ...(backend !== undefined && { backend }), ...ref, ...size, ...flags } } : tr)),
      target: paths.triggersPath,
      expect,
      ...confirmOf(`Edit ${row}`, `${row} (${cur.type}) ${changeText(changes)}`),
    },
  };
}
