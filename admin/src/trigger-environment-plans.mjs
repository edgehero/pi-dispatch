/**
 * A person's change to what a trigger's jobs get (issue #800, `trigger-environment-edit`, `CARD_FIELDS`), with one preview
 * and one Confirm: which flow and model they run on, what each may spend, which servers and tools they reach, whether they
 * load the staged packages, and which extensions and extension tools they go without.
 *
 * DELIBERATELY OUTSIDE `write-plans.mjs`, and that is the boundary, not a tidiness. `tool-actions.mjs` hands a tool
 * `{ ...writePlans }`, every export, so a planner there is a planner a model's call can reach. `TOOL_PROOF_FIELDS` are
 * the operator's to write, and a person at the console is the operator while a model's call is not, even behind a confirm.
 * This module is loaded by the console's `cli.mjs` alone and handed to the action
 * through `ctx.a`, which a tool's context does not carry. `trigger-environment-boundary.test.mjs` walks the import graph of
 * `tool-actions.mjs` and of the extension to hold that, so the action table takes the field names from `trigger-edit-core.mjs`
 * and never imports this file. REJECTED: a parameter on `planTriggerEdit`, which any call that reaches it could pass.
 *
 * WHY THE PREVIEW JUDGES MORE THAN THE FILE. The file's parser cannot know a deployment's cap, a model's first call or the
 * jobs in line, and each of those fails later, for free or nearly (CONST-BUDGET-BEFORE-TOKENS). So the preview says what the
 * loader cannot, before anything is written, and the funnel's own parser still has the last word on the file itself: the
 * preview dry-runs `writeTriggers` and refuses in its words.
 *
 * ONE CHANGE, ONE WAY BACK. Keys that are not sent keep their values and their places; `null` deletes a key. An Undo is an edit
 * like any other, previewed the same way, and puts back the keys it touched: the old value as JSON reads it from the file,
 * `null` for a key the edit added, and `keyOrder` where putting a deleted key back would otherwise leave it at the end. In a
 * file the writer wrote those are the same bytes. In one it did not, the first write puts the whole file in its form, as every
 * writer of this file does: its layout, a `"version": 1` written as nothing, a number as JSON reads it, a stamp nothing needs gone
 * and a stamp added back first. No Undo restores those, and it says "as it was" only where it writes the bytes it found.
 */
import { createHash } from "node:crypto";
import * as nodeFs from "node:fs";
import { basename, join } from "node:path";
import { DEFAULT_MODEL, DEFAULT_PROVIDER, allowedModelsFrom, forwardEnvList } from "@edgehero/pi-dispatch/config";
import { HOST_SET, hostKey } from "@edgehero/pi-dispatch/host-registry";
import { agentOpen } from "@edgehero/pi-dispatch/agents";
import { egressArmed } from "@edgehero/pi-dispatch/egress";
import { parseAllowlist } from "@edgehero/pi-dispatch/egress-allowlist";
import { triggerJobDataVersion } from "@edgehero/pi-dispatch/job-data-version";
import { overlayEntryNamed } from "@edgehero/pi-dispatch/loaded-record";
import { FIRST_CALL_SHORT_TASK_BYTES, boundModelOf, builtinChatModels as catalogChatModels, builtinModel as catalogModel, checkModelsKnown as catalogCheck, firstCallBoundMicros, firstCallFloorMicros } from "@edgehero/pi-dispatch/model-catalog";
import { FORGE_MCP_KINDS, FORGE_MCP_SERVER_NAME, forgeMcpServer, readOverlayMcp } from "@edgehero/pi-dispatch/mcp-config";
import { makeMcpCheck, mcpRouteCuts, reservedJobNames } from "@edgehero/pi-dispatch/mcp-preflight";
import { readOverlayModels } from "@edgehero/pi-dispatch/model-endpoints";
import { checkFailoverCandidate, selectFailoverJob } from "@edgehero/pi-dispatch/model-failover";
import { RADIUS_COST_CAP_FIX, RADIUS_COST_CAP_LABEL } from "@edgehero/pi-dispatch/model-observation";
import { agentLabel, agentOfJob, agentShut, linesOf, openIfPlanned, openOfList, openPool } from "@edgehero/pi-dispatch/model-agents";
import { failoverListUsable, modelOnList, modelSelectionProblem, modelSelectionShares, modelShareText, namedPoolOf, splitModelEntry } from "@edgehero/pi-dispatch/model-ref";
import { effectiveCostCapMicros, formatMicros, optionalUsdMicros, parseUsdMicros } from "@edgehero/pi-dispatch/money";
import { isNoLimit } from "@edgehero/pi-dispatch/no-limit";
import { outputCapView, outputUnboundable } from "@edgehero/pi-dispatch/output-cap";
import { approvalConfigDigest, entryQuestionDigest } from "@edgehero/pi-dispatch/pickup-file-gates";
import { parseProjects } from "@edgehero/pi-dispatch/projects";
import { explainReason } from "@edgehero/pi-dispatch/reason-catalog";
import { readOverlay } from "@edgehero/pi-dispatch/runtime-settings";
import { DEFAULT_ON_TOOL_NAMES, EXCLUDABLE_TOOL_NAMES, asWritten, entriesAsWritten, isFreshAskRun, parseTriggers, parseTriggersDocument, triggersFileVersionProblem } from "@edgehero/pi-dispatch/triggers";
import { triggersFileText, writeTriggers } from "@edgehero/pi-dispatch/triggers-file";
import { isSubscriptionAdapter } from "@edgehero/pi-dispatch/updates-subscription-adapters";
import { agentFactsOf, allowedFor, refusalOf, reviewAsks, shutText } from "./agent-places.mjs";
import { agentsJoinedText } from "./model-agent-reach.mjs";
import { notionalBoundProviders, planProvidersOf } from "./subscription-auth-view.mjs";
import { dryRunFs } from "./console/actions.mjs";
import { toolNamesOfRuns } from "./loaded-words.mjs";
import { poolMixes } from "./model-pool-plans.mjs";
import { collectModelPolicies, hasOwnLimit } from "./models-view.mjs";
import { poolTitleOf } from "./pool-names.mjs";
import { PROVIDER_KEY_NAMES, providerKeyNames } from "./provider-key-names.mjs";
import { followUpSettingsOf } from "./follow-up-view.mjs";
import { followUpCapStarts, followUpCapText, followUpTriesText } from "./follow-up-words.mjs";
import { FOLLOW_UP_TRIES, FOLLOW_UP_TRIES_MAX } from "@edgehero/pi-dispatch/follow-up";
import { erroredReadWords, normalizeTriggerForDisplay, readScopedLimits, writeInputs } from "./read-model.mjs";
import { CARD_FIELDS, PAGE_RUN_FIELDS, RUN_OPTION_WORDS, TRIGGER_ENVIRONMENT_EDIT_FIELDS, backendRefusal, planTriggerEditCore, progressRefusal, recoverVenueRefusal, sizeChangeWords, SIZE_IN_LINE_WORDS, sizeRefusal, sizeRun, triggerEntryDigest, triggerRowName } from "./trigger-edit-core.mjs";
import { automationNameProblem } from "@edgehero/pi-dispatch/automation-name";
import { DEFAULT_MAX_TURNS, isTurnLimit } from "@edgehero/pi-dispatch/no-limit";
import { TRIGGER_SIZE_FIELDS } from "@edgehero/pi-dispatch/trigger-size";
import { NO_LIMIT_WORDS, noLimitConfirmLines, noLimitFacts, turnLimitText } from "./no-limit-words.mjs";
import { locksGivenBack, locksWritten, TRIGGER_RUN_PERSON_KEYS } from "./file-form-fields.mjs";
import { dollarRowsWithoutCap } from "@edgehero/pi-dispatch/scoped-limits";
import { planTriggerAdd } from "./write-plans.mjs";
import { LOGIN_PACKAGES, alsoNaming } from "./trigger-gets-view.mjs";
import { fieldNamed, listed, refusedJobWords } from "./words.mjs";
import { MAIN_TESTS_START, mainFixStarts } from "./main-check-form.mjs";

const plain = (value) => value !== null && typeof value === "object" && !Array.isArray(value);
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
// `field` (issue #1359): the control a refusal is said under, by its key, so the page never guesses it from the words.
const refuse = (refusal, status = 400, state = null, field = null) => ({ refusal, status, ...(state ? { state } : {}), ...(field ? { field } : {}) });
const denied = { refusal: "Only a person in the operator console can change what a trigger's jobs get.", status: 403 };
const unreadableFile = () => refuse("The triggers file could not be read, so this change could not be judged. Nothing is written over a file this page cannot read.", 409, "changed");
const authority = (ctx) => ctx?.surface === "console" && ctx?.role === "operator";
const money = (micros) => `$${formatMicros(micros)}`;
const sha = (text) => createHash("sha256").update(text).digest("hex");
const STRING_FIELDS = Object.freeze(["provider", "model"]);
const LIST_FIELDS = Object.freeze(["models", "fallbackModels", "mcp", "excludeTools", "excludeExtensions", "excludeExtensionTools"]);
/** The fields whose change is judged against what a job may call and spend (`judgeModels`), and only then. */
const MODEL_OR_CAP = Object.freeze(["provider", "model", "models", "fallbackModels", "modelSelection", "maxCostUsd"]);
/** The fields whose change the pickup's MCP check speaks of. A model edit reaches the same check and is not asked: it would speak of a server nobody touched. */
const MCP_CHECK_FIELDS = Object.freeze(["mcp", "excludeTools"]);
/** A server as the most generous host could route it, so what still cuts it off is the file's doing on every host. */
const ANY_HOST_SERVER = Object.freeze({ exposure: "direct" });
/** The one line a pickup warning stands beside: what the console, reading this host's files, cannot see. */
const PICKUP_TAIL = "This reads this host's .env and overlay; what the worker's own service environment sets cannot be seen from here.";
/** The most job ids a preview names. A queue can hold 200 in view, and the sentence stays a sentence. */
const SKEW_NAMED_MAX = 5;
/** How long the preview waits for the jobs in line, `SNAPSHOT_TIMEOUT_MS`'s bound and for its reason. */
const JOBS_READ_MS = 10_000;
/** What `failoverOrder` answers the worker's loop with for a model it has nothing against, so the loop goes on to the next. */
const NOTHING_AGAINST = "nothing-against";
/** The fields that decide which models a job has. An edit of any of them changes what the others mean to a job. */
const MODEL_FIELDS = Object.freeze(["provider", "model", "models", "fallbackModels", "modelSelection"]);

/**
 * Every key of `run` this planner writes (issue #1359): the card's, and the venue, the turn limit and the four run options the
 * Edit tab changes in the same form (`PAGE_RUN_FIELDS`).
 */
const RUN_FIELDS = Object.freeze([...CARD_FIELDS, ...PAGE_RUN_FIELDS]);
/** The four run options, each a switch: `true`, `false`, or `null` for what the deployment says. */
const FLAG_FIELDS = Object.freeze(["progress", "statusComment", "steer", "recover"]);
/** Said beside a lifted limit (issue #1456): only a person sets one; an agent's proposal of it waits for them. */
const NO_LIMIT_AGENT_LINE = "Only a person lifts a limit: an agent's proposal of No limit waits for a person.";
/** The refusal of a turn limit that is not one, under its field (`run.maxTurns`, which the page's script places it by). */
export const TURNS_REFUSED = "Refused: turns is a whole number of 1 or more, or No limit";
/** Turning `recover` on, said as the widening it is: a lost run is paid for again. */
export const RECOVER_WIDENS = "This widens what a run may spend: a run lost with its machine is continued, at most twice, and each recovery holds a job cap of its own.";
/** Pasted lines that name `secretBundle: true` (issue #1359): what a form never writes, on a line of its own. */
export const BUNDLE_WIDENS = "This widens what its jobs hold: the lines name secretBundle true, so every job gets its project's whole secret bundle.";

/** A built-in tool no job has unless an extension turns it on: `DEFAULT_ON_TOOL_NAMES`' other half. */
const offByDefault = (name) => EXCLUDABLE_TOOL_NAMES.has(name) && !DEFAULT_ON_TOOL_NAMES.has(name);

/** Why this body is not one the form could send, or null: nothing is read until it is. */
/** How a pool splits a model between agents (issue #1778), in words, or nothing. */
const agentSplitText = (agents) => Object.entries(agents ?? {}).map(([ref, split]) => ` ${ref} runs ${Object.entries(split).map(([agent, weight]) => `${weight} with ${agentLabel(agent)}`).join(" and ")} of its weight.`).join("");

function shapeProblem(body) {
  if (!plain(body)) return "The change must be an object of the trigger's fields.";
  const unknown = Object.keys(body).find((key) => body[key] !== undefined && !TRIGGER_ENVIRONMENT_EDIT_FIELDS.includes(key));
  if (unknown !== undefined) return `This form takes ${TRIGGER_ENVIRONMENT_EDIT_FIELDS.join(", ")} only; ${fieldNamed(unknown)} is not one of them.`;
  if (!Number.isSafeInteger(body.index) || body.index < 0) return "index must be a whole number, 0 or more.";
  if (typeof body.pageDigest !== "string" || !/^[a-f0-9]{64}$/.test(body.pageDigest)) return "The page did not say what it saw (pageDigest). Reload it and make the change again.";
  if (body.flow === null) return "A trigger's flow cannot be removed: choose another flow.";
  // Issue #1359: what it is called, a person's word; empty or null takes the name away, and the rule is the writer's own.
  if (body.name !== undefined && body.name !== null && typeof body.name !== "string") return "name must be a string, or null to take the name away.";
  if (typeof body.name === "string" && body.name.trim() !== "" && automationNameProblem(body.name) !== null) return { text: `Refused: its name ${automationNameProblem(body.name)}`, field: "name" };
  // Issue #1456: a turn limit is a whole number or the word, and null leaves it to the deployment. 0 and every other word fail closed.
  if (body.maxTurns !== undefined && body.maxTurns !== null && !isTurnLimit(body.maxTurns)) return { text: TURNS_REFUSED, field: "maxTurns" };
  // Issue #1610: a size by the worker's own reader, each under its box; null gives the field back to the project.
  for (const key of TRIGGER_SIZE_FIELDS) {
    if (body[key] === undefined || body[key] === null) continue;
    const fault = body[key] === "" ? `run.${key} must be a size, or null for its project's` : sizeRefusal({ [key]: body[key] });
    if (fault !== null) return { text: `Refused: ${fault}`, field: key };
  }
  if (body.backend !== undefined && body.backend !== null && (typeof body.backend !== "string" || body.backend.trim() === "")) return { text: "backend must be a venue's name, or null to use the deployment's", field: "backend" };
  for (const key of FLAG_FIELDS) if (body[key] !== undefined && body[key] !== null && typeof body[key] !== "boolean") return { text: `${key} must be true or false, or null to use the deployment's`, field: key };
  if (body.flow !== undefined && typeof body.flow !== "string") return "flow must be a string.";
  // Blank is what a text box sends for "no value", and the shared body reads blank as not sent: here that would be a change
  // that silently is not one, so removing a key says so with null.
  for (const key of STRING_FIELDS) if (body[key] !== undefined && body[key] !== null && (typeof body[key] !== "string" || body[key].trim() === "")) return `${key} must be a non-empty string, or null to remove it.`;
  for (const key of LIST_FIELDS) if (body[key] !== undefined && body[key] !== null && (!Array.isArray(body[key]) || body[key].some((entry) => typeof entry !== "string"))) return `${key} must be a list of names, or null to remove it.`;
  if (body.modelSelection !== undefined && body.modelSelection !== null && !plain(body.modelSelection)) return "modelSelection must be a random candidate pool, or null to remove it.";
  if (body.keyOrder !== undefined && (!Array.isArray(body.keyOrder) || body.keyOrder.some((key) => typeof key !== "string"))) return "keyOrder must be a list of the entry's run keys.";
  if (body.entryKeyOrder !== undefined && (!Array.isArray(body.entryKeyOrder) || body.entryKeyOrder.some((key) => typeof key !== "string"))) return "entryKeyOrder must be a list of the entry's keys.";
  return null;
}

/** The two dollar amounts the card writes (issue #1008 added the allowance), each one value however it is written. */
const AMOUNT_FIELDS = Object.freeze(["maxCostUsd", "maxSubscriptionUsd"]);

/** A dollar value as the page says it, the word for no limit in words; a value the parser refuses is the funnel's to name, so this never throws. */
function dollars(value) {
  if (isNoLimit(value)) return "no limit";
  try {
    return money(parseUsdMicros(value, "run.maxCostUsd"));
  } catch {
    return String(value);
  }
}

/**
 * Whether two values of a key say one thing. `null` is absent (the loader's rule for the model keys), and a cap is its amount: `1.5`
 * and `"1.50"` are one cap, so neither is a change to say, to write or to undo. A value that does not parse stays itself, for the
 * funnel to refuse. REJECTED: reading `run.packages: true` as no key. A job loads the staged packages under either, but `true` is an
 * operator's word that this flow needs them, and doctor fails a host with none staged only on that word (`requiring`), so the page
 * could not clear it, nor put it back.
 */
function sameToAJob(key, before, after) {
  const read = (value) => {
    if (TRIGGER_SIZE_FIELDS.includes(key)) return value === null ? value : sizeRun({ [key]: value })[key];
    if (!AMOUNT_FIELDS.includes(key)) return value;
    try {
      return parseUsdMicros(value, `run.${key}`);
    } catch {
      return value;
    }
  };
  return same(read(before) ?? null, read(after) ?? null);
}

/** Host names in a sentence, sorted: `listed` keeps the order it is given, and a registry's order is nobody's to read. */
const hostsNamed = (names) => listed([...names].sort());

/** What a list gained and lost, and whether only its order moved. */
function delta(before, after) {
  const was = Array.isArray(before) ? before : [];
  const now = Array.isArray(after) ? after : [];
  const added = now.filter((name) => !was.includes(name));
  const removed = was.filter((name) => !now.includes(name));
  return { added, removed, reordered: added.length === 0 && removed.length === 0 && !same(was, now) };
}

/** A model list's change in words, `models` and `fallbackModels` alike. */
function listChange(word, before, after) {
  if (after === undefined) return `${word}: the list removed.`;
  if (before === undefined) return `${word}: ${after.join(", ")}, where this trigger listed none.`;
  const d = delta(before, after);
  if (d.reordered) return `${word}: the same models in a new order.`;
  return `${word}: ${[d.added.length ? `${d.added.join(", ")} added` : "", d.removed.length ? `${d.removed.join(", ")} removed` : ""].filter(Boolean).join(", ")}.`;
}

/**
 * Each change in words (`write-plans.mjs` `planTriggerDelete`, #737: a confirm says what it does in words and never an arrow),
 * with a widening said as one, on a line of its own. `facts` is what the spend judgement read (`judgeModels`), there whenever
 * a model field or the cap was sent, and those are the only changes that read it. Whether a job may call more models is not
 * said here: that is the resolver's answer, before and after (`callableWidening`), not this key's.
 */
function changeWords(key, before, after, facts, effective = null) {
  const removedKey = after === undefined;
  const addedKey = before === undefined;
  switch (key) {
    case "flow":
      return { line: `Flow: ${before ?? "none"} to ${after}.` };
    case "provider":
    case "model": {
      const word = key === "provider" ? "Provider" : "Model";
      if (removedKey) return { line: `${word}: ${before} removed${effective?.modelSelection ? ", so its jobs use the random pool" : ", so its jobs use the deployment's"}.` };
      return { line: `${word}: ${before ?? "the deployment's"} to ${after}.` };
    }
    case "maxCostUsd": {
      const was = facts.capOf(before);
      const will = facts.capOf(after);
      // Issue #1456: "none" is a widening whatever the amounts come to. Beside no cap at all, or under the deployment's, it
      // moves no number, and it is still what lets a random pool spend an API key with no cap of this trigger's.
      const lifts = isNoLimit(after) && !isNoLimit(before);
      const widened = lifts || (was !== null && will === null) || (was !== null && will !== null && will > was);
      const under = facts.deploymentCap === null ? "the deployment sets none, so its jobs have no cap" : `its jobs run under the deployment's ${money(facts.deploymentCap)}`;
      return {
        line: removedKey ? `Job cap: ${dollars(before)} removed; ${under}.` : addedKey ? `Job cap: ${dollars(after)}, where this trigger set none${isNoLimit(after) ? `; ${under}` : ""}.` : `Job cap: ${dollars(before)} to ${dollars(after)}${isNoLimit(after) ? `; ${under}` : ""}.`,
        ...(widened ? { widening: `This widens what each job may spend: ${will === null ? "no cap at all" : lifts ? `no cap of its own, up to the deployment's ${money(will)}` : `up to ${money(will)}`}.` } : {}),
      };
    }
    case "maxSubscriptionUsd": {
      // Issue #1008: the list-price allowance for subscription calls. The trigger's alone, so removing it leaves no limit
      // at all, and raising it lets a job's subscription calls use more; both are said as widenings. No facts are read: no
      // deployment value stands behind it and it changes no model a job may call.
      const read = (value) => {
        try {
          return value === undefined || value === null ? null : parseUsdMicros(value, "run.maxSubscriptionUsd");
        } catch {
          return null;
        }
      };
      const was = read(before);
      const will = read(after);
      const widened = (was !== null && will === null) || (was !== null && will !== null && will > was);
      return {
        line: removedKey ? `Subscription allowance: ${dollars(before)} removed; its jobs' subscription calls have no dollar limit.` : addedKey ? `Subscription allowance: ${dollars(after)} at list price, where this trigger set none.` : `Subscription allowance: ${dollars(before)} to ${dollars(after)}.`,
        ...(widened ? { widening: `This widens what each job's subscription calls may use: ${will === null ? "no allowance at all" : `up to ${money(will)} at list price`}.` } : {}),
      };
    }
    case "models":
      return { line: listChange("Allowed models", before, after) };
    case "modelSelection": {
      if (after === undefined) return { line: namedPoolOf(before) !== null ? `Shared pool: it draws from ${poolTitleOf(before.pool)} no longer; one model or ordered fallbacks apply.` : "Random selection: removed; fixed or ordered fallback mode applies." };
      // Issue #1683: a shared pool is changed on its own page, so here only its name can come.
      if (namedPoolOf(after) !== null) return { line: `Shared pool: each new run draws one model from ${poolTitleOf(after.pool)}, as that pool is when it starts. No primary or fallback order applies.` };
      // Issue #996: a weighted pool says each candidate's share of the pool, the page's own rule; one without weights reads as before.
      // Issue #1778: a split that goes while its model stays is said, as a shared pool's preview says it.
      const joined = Object.keys(before?.agents ?? {}).filter((ref) => after.candidates.includes(ref) && after.agents?.[ref] === undefined);
      const shares = (after.weights !== undefined || after.agents !== undefined) && modelSelectionProblem(after) === null ? modelSelectionShares(after).map(({ ref, share }) => `${ref} ${modelShareText(share)}`).join(", ") : null;
      return { line: `Random selection: one eligible model from ${after.candidates.join(", ")}${shares === null ? "" : `, weighted to these shares of the pool: ${shares}`}, chosen once per new run.${agentSplitText(after.agents)}${joined.length === 0 ? "" : ` ${agentsJoinedText(joined)}`} No primary or fallback order applies.` };
    }
    case "fallbackModels":
      return { line: listChange("Fallback models", before, after) };
    case "mcp": {
      const d = delta(before, after);
      const moved = [...d.added.map((name) => `${name} on`), ...d.removed.map((name) => `${name} off`)];
      // An empty list the loader refuses, taken out: nothing moves, and "MCP: ." says nothing at all.
      return { line: d.reordered ? "MCP: the same servers in a new order." : moved.length > 0 ? `MCP: ${moved.join(", ")}.` : "MCP: the empty list the file held removed.", addedServers: d.added };
    }
    case "packages": {
      if (after === false) return { line: "Staged packages: off." };
      if (before === false) return { line: "Staged packages: on.", widening: `This widens what its jobs load: every package staged on the host that runs them${effective?.excludeExtensions?.length > 0 ? ", less what run.excludeExtensions leaves out" : ""}.` };
      // Of this row alone: doctor counts every row (`requiring`), so clearing one says nothing of what it does while another says `true`.
      return { line: after === true ? "Staged packages: stay on, and the file now says this flow needs them, so doctor fails a host with none staged." : "Staged packages: stay on, and the file no longer says this flow needs them." };
    }
    case "excludeTools": {
      const raw = delta(before, after);
      if (raw.reordered) return { line: "Tools: the same removals in a new order." };
      // What a job lacks is the loader's list and not the file's: a watch rule's keeps edit, write, bash and powershell off
      // whatever the file says. And a tool a job would not have anyway comes back to nothing: pi's defaults are read, bash,
      // edit and write, so taking `ls` out of the list turns nothing on until an extension does.
      const d = delta(effective?.before ?? before, effective?.after ?? after);
      const moved = [...d.added.map((name) => `${name} off`), ...d.removed.map((name) => (offByDefault(name) ? `${name} no longer removed, and off unless an extension turns it on` : `${name} on`))];
      if (moved.length > 0) {
        const wider = d.removed.filter((name) => !offByDefault(name));
        return { line: `Tools: ${moved.join(", ")}.`, ...(wider.length > 0 ? { widening: `This widens what its jobs can do: ${wider.join(", ")} back on.` } : {}) };
      }
      const named = [raw.added.length > 0 ? `now names ${listed(raw.added)}` : "", raw.removed.length > 0 ? `no longer names ${listed(raw.removed)}` : ""].filter(Boolean).join(" and ");
      return { line: named !== "" ? `Tools: the file's list ${named}, and what its jobs lack does not change.` : "Tools: the empty list the file held removed." };
    }
    case "excludeExtensions": {
      const d = delta(before, after);
      if (d.reordered) return { line: "Extensions: the same names left out, in a new order." };
      const left = Array.isArray(after) ? after : [];
      // A name taken off beside another that means an entry it means: that entry stays out, so "back on" is said only less what the other still takes.
      const stays = [...new Set(d.removed.flatMap((name) => alsoNaming(left, name)))];
      const moved = [...d.added.map((name) => `${name} left out`), ...d.removed.map((name) => `${name} ${alsoNaming(left, name).length > 0 ? "off the list" : "back on"}`)];
      if (moved.length === 0) return { line: "Extensions: the empty list the file held removed." };
      const word = d.removed.length === 1 ? "it" : "them";
      return {
        line: `Extensions: ${moved.join(", ")}.`,
        // Of a name and not of a package: a file names the same thing for every host, and on each it may be a package, an overlay entry or nothing.
        ...(d.added.length > 0 ? { takes: "Where a name is a staged package, its tools, skills, prompt templates and themes go with it. Where it is an overlay extension, its code does not run." } : {}),
        // A staged package stays out under the file's false, so of such a row the name comes back only as an overlay entry. The planner cannot tell which it is on a host.
        ...(d.removed.length > 0 ? { widening: `This widens what its jobs load: ${listed(d.removed)} back on each host that holds ${word}${effective?.packages === false && !d.removed.every((name) => LOGIN_PACKAGES.has(name)) ? `, as an overlay extension, since the file's "packages": false keeps staged packages out` : ""}${stays.length > 0 ? `, less what ${listed(stays)} still ${stays.length === 1 ? "leaves" : "leave"} out` : ""}.` } : {}),
      };
    }
    case "excludeExtensionTools": {
      const d = delta(before, after);
      if (d.reordered) return { line: "Extension tools: the same removals in a new order." };
      const moved = [...d.added.map((name) => `${name} off`), ...d.removed.map((name) => `${name} on`)];
      if (moved.length === 0) return { line: "Extension tools: the empty list the file held removed." };
      return { line: `Extension tools: ${moved.join(", ")}.`, ...(d.removed.length > 0 ? { widening: `This widens what its jobs can do: ${listed(d.removed)} back on, wherever something a job loads brings ${d.removed.length === 1 ? "it" : "them"}.` } : {}) };
    }
    case "maxTurns": {
      // Issue #1456: the word is a widening whatever the numbers come to, and so is a higher number, or none where the deployment's
      // is higher. Where the entry sets none, the deployment's applies, which `facts` read (`limitFacts`).
      const deployment = facts?.deploymentTurns;
      const said = (value) => (value === undefined ? (deployment === undefined ? "the deployment's" : `the deployment's ${turnLimitText(deployment)}`) : turnLimitText(value));
      const bound = (value) => (value === undefined ? (deployment === undefined ? null : deployment) : value);
      const [was, will] = [bound(before), bound(after)];
      const higher = (a, b) => (isNoLimit(b) ? !isNoLimit(a) : !isNoLimit(a) && Number.isSafeInteger(a) && Number.isSafeInteger(b) && b > a);
      const widened = was !== null && will !== null && higher(was, will);
      return {
        line: `Turns: ${said(before)} to ${said(after)}.`,
        ...(widened ? { widening: isNoLimit(will) ? `This widens what a run may do: turns go from ${turnLimitText(was)} to no limit. Idle, a full plan, its limits and Stop still end one.` : `This widens what a run may do: turns go from ${turnLimitText(was)} to ${will}.` } : {}),
      };
    }
    case "memory":
    case "cpus":
      return sizeChangeWords(key, before, after);
    case "backend":
      return { line: `Venue: ${before ?? "the deployment's"} to ${after ?? "the deployment's"}.` };
    case "progress":
    case "statusComment":
    case "steer":
    case "recover": {
      const word = (value) => (value === true ? "on" : value === false ? "off" : "the deployment's");
      // A run lost with its machine is continued, and each recovery holds a job cap of its own (docs/durable-runs.md).
      return { line: `${RUN_OPTION_WORDS[key]} (run.${key}): ${word(before)} to ${word(after)}.`, ...(key === "recover" && after === true && before !== true ? { widening: RECOVER_WIDENS } : {}) };
    }
    default:
      throw new RangeError(`no words for ${key}`);
  }
}

/**
 * What a job of this trigger may call that it could not before, from what the real resolver answers for the entry on each side,
 * per project: `"any model"`, a list of names, or null. Not from whether `run.models` was there: it replaces the deployment's
 * list (`effectiveJobOf`), and under a role map the resolver unions the main model and every role's into it, so a list added to
 * a trigger with none can still make a model callable, and removing one can leave a real list in place. No list on the old
 * side means any model already, so nothing can widen there.
 */
function callableWidening(before, after, envList) {
  const listOf = (job) => job.models ?? envList ?? null;
  const was = new Map(before.runs.map((job) => [job.project ?? null, listOf(job)]));
  const fresh = new Set();
  let any = false;
  for (const job of after.runs) {
    const old = was.get(job.project ?? null);
    if (old === null || old === undefined) continue;
    const now = listOf(job);
    if (now === null) any = true;
    else for (const ref of now) if (!old.includes(ref)) fresh.add(ref);
  }
  return any ? "any model" : fresh.size > 0 ? [...fresh].join(", ") : null;
}

/** A server's where and key, when every host that has it agrees; a sentence must be true of each host a job can land on. */
function serverReach(name, hosts) {
  const rows = hosts.flatMap((host) => (host?.state === "current" && Array.isArray(host.mcp) ? host.mcp.filter((row) => row?.name === name && row.enabled === true) : []));
  if (rows.length === 0 || new Set(rows.map((row) => JSON.stringify([row.where, row.keys]))).size !== 1) return name;
  const [{ where, keys }] = rows;
  if (typeof where !== "string") return name;
  return `${where}${Array.isArray(keys) && keys.length > 0 ? `, with ${listed(keys)} by name` : ""}`;
}

/**
 * The hosts whose publication says a flow is not theirs to give (`doctor:loads:<name>`), read as `serverHosts` reads them: a host that
 * has not published, or whose publication is old or whose skills were cut or unread, says nothing. What is published is a host's
 * overlay skills and a staged package only where a trigger already resolved one, so this is no claim about a repository, a
 * trigger's skills folder or a package's other skills: the warning names those, and a repository can gain the flow at any commit.
 */
function hostsWithoutFlow(flow, hosts, loadsPackages, excluded = []) {
  const answers = (host) => host?.state === "current" && Array.isArray(host.skills) && !(host.unread ?? []).includes("skills") && !(host.more?.skills > 0);
  // A package this trigger leaves out by name brings it no skill, as doctor's own reading has it (`flowTierOf`).
  const holds = (host) => host.skills.includes(flow) || (host.flows ?? []).some((row) => row?.flow === flow && (row.tier === "overlay" || (row.tier === "package" && loadsPackages && !excluded.includes(row.package))));
  return hosts.filter((host) => answers(host) && !holds(host)).map((host) => host.name);
}

/**
 * Whether this host's publication says it holds an extension of this name, as a job reads a name: a staged package by its manifest name, or an
 * overlay entry by its file stem, file name or folder name (`overlayEntryNamed`). The overlay's own switch does not come into it: the worker's
 * `extensionsNotHere` asks what is on the host, on or off, and a name held and shut is no typo.
 */
const hostHolds = (host, name) => (host?.state === "current" && ((host.packages ?? []).some((row) => row?.name === name) || (host.extensions ?? []).some((row) => overlayEntryNamed(name, row?.name ?? ""))));

/** Whether this host's lists are whole and in date, so a name not on them is one it does not hold. */
const answersForExtensions = (host) => host?.state === "current" && Array.isArray(host.packages) && Array.isArray(host.extensions) && !(host.unread ?? []).some((part) => part === "packages" || part === "extensions") && !(host.more?.packages > 0) && !(host.more?.extensions > 0);

/**
 * Which names no host holds: `refused` where every host listed answered, since then the file reads as keeping out what nothing here has, and
 * `unknown` where one could not say. REJECTED: refusing on the hosts that did answer. Each host has its own overlay and stage, and the one that
 * cannot say may be the one that holds it.
 */
function namesOnNoHost(names, rows) {
  const free = names.filter((name) => !rows.some((host) => hostHolds(host, name)));
  return rows.length > 0 && rows.every(answersForExtensions) ? { refused: free, unknown: [] } : { refused: [], unknown: free };
}

/** Why a name no host holds stands refused, in one sentence, for the preview and for the Undo that would write it back. */
const onNoHostRefusal = (names) => `No live host holds ${listed(names)}, as each one's last doctor run published it, so leaving ${names.length === 1 ? "it" : "them"} out would keep nothing out. Check the name, or run pi-dispatch doctor on the host that has it.`;

/**
 * Whether a job of this run needs its image to declare `loadExclusions`: the half of the worker's gate that a trigger's file decides, restated because the gate is not exported, and held to it by a test. The other half is a `run.excludeTools` beside a role map, set at the job's pickup, which this sentence does not speak of. A host publishes no image's
 * capabilities to this page, and `run.image` can name any image, so a sentence says what such an image does and where to look. REJECTED: reading the hosts' images to predict one, from a label nothing here reads.
 */
const needsLoadExclusions = (run) => run?.excludeExtensions !== undefined || run?.excludeExtensionTools !== undefined;

/** Whether the file leaves a job able to stop over a name no staged package or overlay extension brought: the file's half of `excludeToolsStrict` (run-container.mjs). The host's and the job's halves are in the sentence. */
const holdsNothingBack = (run) => run?.packages !== false && !(Array.isArray(run?.excludeExtensions) && run.excludeExtensions.length > 0);

/** What `run.excludeExtensionTools` does to a job, as far as the file decides it, each line true of every host a job can land on. */
function extensionToolLines({ was, now, seen }) {
  const before = Array.isArray(was?.excludeExtensionTools) ? was.excludeExtensionTools : [];
  const after = Array.isArray(now?.excludeExtensionTools) ? now.excludeExtensionTools : [];
  const added = after.filter((name) => !before.includes(name));
  const toolWords = [];
  const unconfirmed = added.filter((name) => !(seen ?? []).includes(name));
  if (unconfirmed.length > 0) toolWords.push(`No run of this trigger this page can read names ${listed(unconfirmed)}, so it cannot confirm ${unconfirmed.length === 1 ? "that name" : "those names"}.`);
  if (holdsNothingBack(now)) {
    // Every name when the change itself is what turns the stop on: a name that has only ever been reported may be a typo.
    const asked = holdsNothingBack(was) ? added : after;
    if (asked.length > 0) toolWords.push(`A job that reaches its container with nothing held back from it, no parent job and every extension loaded stops before its prompt as exclude-tool-not-loaded if no staged package or overlay extension registered ${asked.length === 1 ? asked[0] : `one of ${listed(asked)}`} when it loaded.`);
  } else if (after.length > 0 && (holdsNothingBack(was) || unconfirmed.length > 0)) {
    toolWords.push("A name in run.excludeExtensionTools that no staged package or overlay extension brought stops no job of this trigger while it holds extensions back: the job runs, and its log and record name it, so a misspelled name removes nothing.");
  }
  return toolWords;
}

/**
 * The hosts whose doctor found this trigger's flow in a package this change leaves out (`flows`, `flowTierOf`, first hit wins), so no tier above it
 * held it there. Another package may also hold it, and a forge's repository is not on a host, so the sentence says "unless", as the flow's own warning does.
 * A row's `basis` (issue #869) is not read here: a row judged for the file as it was can only add a warning, which that "unless" covers, and the
 * card's rule (`flowRowFor`) would only take one away. "As doctor last read it" says whose answer it is, the card's flow row's own words, so
 * beside a host the card calls unknown it reads as that run's.
 */
function hostsLosingFlow({ index, flow, names, hosts }) {
  const groups = new Map();
  for (const host of hosts) {
    if (host?.state !== "current") continue;
    const row = (host.flows ?? []).find((entry) => entry?.trigger === index && entry?.flow === flow && entry?.tier === "package" && names.includes(entry?.package));
    if (row) groups.set(row.package, [...(groups.get(row.package) ?? []), host.name]);
  }
  return [...groups];
}

/**
 * Which hosts have a server, by what each published (`doctor:loads:<name>`), read as the card reads it (`readHostLoadsView`'s
 * `state`). A host that has not published, whose publication is old or was written by a newer release, or whose list of servers
 * was cut or unread, reads unknown: never as having it, and never as lacking it. Names go in order, whatever order the registry
 * answers in, so a sentence reads the same on a preview, on the card and from one page load to the next.
 */
function serverHosts(name, hosts) {
  const has = [];
  const lacks = [];
  const unknown = [];
  for (const host of hosts) {
    const row = Array.isArray(host?.mcp) ? host.mcp.find((entry) => entry?.name === name) : undefined;
    const answers = host?.state === "current" && Array.isArray(host?.mcp) && !(host?.unread ?? []).includes("mcp");
    if (row?.enabled === true && answers) has.push(host.name);
    else if (answers && (row !== undefined || !(host?.more?.mcp > 0))) lacks.push(host.name);
    else unknown.push(host.name);
  }
  const parts = [has.length ? `${hostsNamed(has)} ${has.length === 1 ? "has" : "have"} it` : "", lacks.length ? `${hostsNamed(lacks)} ${lacks.length === 1 ? "does" : "do"} not` : "", unknown.length ? `${hostsNamed(unknown)} ${unknown.length === 1 ? "reads" : "read"} unknown` : ""].filter(Boolean);
  return parts.join("; ");
}

/** The keys a job's models and cap read from a worker's environment. */
const MODEL_FACT_KEYS = Object.freeze(["PI_PROVIDER", "PI_MODEL", "PI_MAX_COST_USD", "PI_ALLOWED_MODELS"]);

/**
 * The deployment's `.env` as far as a model edit needs it, or what could not be read of it: `{ env, note }`. The file and not the
 * console's own environment, for `judgeMcp`'s reason and with more at stake: that environment is built once at the console's
 * start with its shell winning, so it could pass a cap above the one in the file, and `loadSchedules` refuses the whole file over
 * that. A file it cannot vouch for leaves those keys unjudged and says so, and says what is at stake, since Confirm stays: another
 * host may read its own. REJECTED: believing a key's own plain line beside a line the loader reads differently. Under a sourcing
 * shell that other line may run anything: `OTHER=ab export PI_MAX_COST_USD=9`, `unset`, or `exit`. The test beside this one measures
 * each in a real shell. A line that is only a value it cannot read, as `OTHER=ab cd` is
 * to systemd, is no such line: the reader takes the key's value there, and the cap is judged.
 */
function modelEnv(readHostEnv) {
  const cannot = "so the deployment's job cap and its list of models could not be judged here. A trigger's cap above what the worker reads makes it refuse the whole file.";
  let read;
  try {
    read = readHostEnv(MODEL_FACT_KEYS);
  } catch {
    return { env: {}, note: `This host's .env could not be read as the worker reads it, ${cannot}` };
  }
  if (read.hazardLine) return { env: read.env, note: `Line ${read.hazardLine} of this host's .env could not be read as the worker reads it, ${cannot}` };
  if (read.unread.length > 0) return { env: read.env, note: `This host's .env holds ${listed(read.unread)} in a line that could not be read as the worker reads it, ${cannot}` };
  return { env: read.env, note: null };
}

/**
 * What the deployment says of a job's models and cap, read fresh for each judgement, or the refusal that it cannot say:
 * `deployment` as a job resolves it (overlay over env), `deploymentCap` the merged cap, `ceiling` the most a trigger's may be.
 */
function modelFacts({ paths, readHostEnv, fs }) {
  const { env, note } = modelEnv(readHostEnv);
  let settings;
  try {
    settings = paths.settingsFile ? readOverlay(paths.settingsFile, { fs }) : { overlay: {} };
  } catch {
    return refuse("The deployment's settings could not be read, so this change could not be judged.", 409);
  }
  // Both, in one sentence: `readOverlay` answers `invalid` for a read that failed as for a file that does not hold, and an EIO told to "correct it" sends a person to a file with nothing wrong in it.
  if (settings.invalid) return refuse("The deployment's settings file could not be read, or is invalid; correct that before changing a trigger's model or cap.", 409);
  let envList;
  try {
    envList = allowedModelsFrom(env);
  } catch {
    return refuse("PI_ALLOWED_MODELS is invalid; correct it before changing a trigger's model or cap.", 409);
  }
  const set = (value) => (value === undefined || value === null || value === "" ? null : value);
  const deployment = { provider: settings.overlay.provider ?? env.PI_PROVIDER ?? DEFAULT_PROVIDER, model: settings.overlay.model ?? env.PI_MODEL ?? DEFAULT_MODEL, maxCostUsd: set(settings.overlay.maxCostUsd) ?? set(env.PI_MAX_COST_USD) };
  let deploymentCap;
  let ceiling;
  try {
    deploymentCap = optionalUsdMicros(deployment.maxCostUsd, "maxCostUsd");
    // The lower of the two the worker reads. A job runs under the merged cap (`effectiveJobOf`), and `loadSchedules` refuses
    // the whole file over one above the env's, whichever way an overlay moved the merged one.
    const envCap = optionalUsdMicros(set(env.PI_MAX_COST_USD), "PI_MAX_COST_USD");
    ceiling = [deploymentCap, envCap].filter((cap) => cap !== null).reduce((low, cap) => (low === null ? cap : Math.min(low, cap)), null);
  } catch {
    return refuse("The deployment's job cap could not be read; correct it before changing a trigger's model or cap.", 409);
  }
  return { deployment, deploymentCap, ceiling, envList, note, capOf: (value) => effectiveCostCapMicros(value, deployment.maxCostUsd) };
}

/**
 * What still stops a run, as the deployment says it (issue #1456): its turn limit (the settings over `PI_MAX_TURNS`, else 30), its
 * idle, stall and time limits, its cap for one run and its day's windows (`noLimitFacts`). A read that fails says not known.
 */
function limitFacts({ paths, readHostEnv, fs }) {
  let env = {};
  let overlay = {};
  try {
    env = readHostEnv()?.env ?? {};
  } catch {
    env = {};
  }
  try {
    overlay = paths.settingsFile ? readOverlay(paths.settingsFile, { fs })?.overlay ?? {} : {};
  } catch {
    overlay = {};
  }
  const raw = overlay.maxTurns ?? env.PI_MAX_TURNS;
  const deploymentTurns = raw === undefined || raw === "" ? DEFAULT_MAX_TURNS : isNoLimit(raw) ? raw : /^\d+$/.test(String(raw)) ? Number(raw) : undefined;
  // The dollar rows of scoped-limits.json that would hold a job with no cap at all (`dollarRowsWithoutCap`): each refuses every job it
  // applies to. A file that cannot be read is not known, and refuses nothing here; the worker's own check still stands.
  let dollarRows;
  try {
    const scoped = readScopedLimits({ scopedLimitsPath: paths.scopedLimitsPath, fs });
    dollarRows = scoped.missing ? 0 : Array.isArray(scoped.limits) ? dollarRowsWithoutCap(scoped.limits, null).length : undefined;
  } catch {
    dollarRows = undefined;
  }
  return { deploymentTurns, dollarRows, ...noLimitFacts(env, overlay) };
}

export function createTriggerEnvironmentActions({ paths, env = {}, fs = nodeFs, now = Date.now, checkModelsKnown = catalogCheck, builtinModel = catalogModel, builtinChatModels = catalogChatModels, readHosts = async () => ({ unreachable: "the live hosts are not wired" }), readHostLoads = async () => ({ hosts: [] }), readSkew = async () => ({ rows: [], incomplete: true }), readQuestionsAsked = async () => ({ unreachable: true }), readParkedApprovals = async () => ({ unreachable: true }), readRunRecords = async () => null, versionTables = {}, jobsReadMs = JOBS_READ_MS, deploymentDir = ".", readHostEnv = () => ({ env, unread: [] }), readEndpoints = () => [], packagesStaged = () => false, readSubscriptionStatus = async () => null } = {}) {
  const triggersTables = versionTables.triggers ?? {};
  const jobDataTables = versionTables.jobData ?? {};

  /**
   * One judgement's read of the overlay models.json: at most once, and a read that failed stays failed for every model asked of
   * it. Answering null to the next one read as an overlay with nothing in it, so that model was priced from the builtin table
   * and judged known or unknown without the file that may define it.
   */
  const overlayReader = () => {
    let read = null;
    return () => {
      if (read === null) {
        try {
          read = { overlay: readOverlayModels(paths.globalPiDir, { readFileSync: (...args) => fs.readFileSync(...args), lstatSync: (...args) => fs.lstatSync(...args) }) };
        } catch (error) {
          read = { error };
        }
      }
      if (Object.hasOwn(read, "error")) throw read.error;
      return read.overlay;
    };
  };

  /** What a job of this entry resolves to under the file's role map and the projects, as the worker resolves it. */
  function policyOf({ entry, text, facts }) {
    try {
      const { modelRoles: roles, modelPools, modelAgents } = parseTriggersDocument(text, paths.triggersPath, triggersTables);
      const projects = paths.projectsFile ? parseProjects(fs.readFileSync(paths.projectsFile, "utf8"), paths.projectsFile) : [];
      return { modelAgents, resolved: collectModelPolicies({ entries: [entry], modelRoles: roles, modelPools, projects, deployment: facts.deployment, envList: facts.envList, resolveFolder: (path) => fs.realpathSync(path) }) };
    } catch {
      return refuse("The trigger's project or role policy could not be read; correct those files before changing its model or cap.", 409);
    }
  }

  /**
   * What the worker's pickup would say of this edit. A preview refuses only what the file alone decides, and that holds on every
   * host: exclusions that leave a server no way in however a host routes it. Everything else depends on this host (its overlay,
   * its `.env`, its allowlist, its endpoints), and another host may run the job, so it is a warning, in the worker's own reason,
   * and the person can still Confirm. REJECTED: refusing on this host's answer. A change that works on the host that will run it
   * cost a person the page, and pickup's own refusal is free and names its reason, so a warning costs little.
   *
   * It speaks only of what the edit touches: a server it adds, and a route it newly cuts. Each added server is asked alone, without
   * the exclusions, so a server nobody touched neither speaks nor hides one behind it; the routes are asked apart, new cuts only.
   */
  function judgeMcp({ was, run, entry, text, facts }) {
    const names = Array.isArray(run?.mcp) ? run.mcp : [];
    if (names.length === 0) return { warnings: [] };
    const wasNames = Array.isArray(was?.mcp) ? was.mcp : [];
    const excluded = new Set(run.excludeTools ?? []);
    const wasExcluded = new Set(was?.excludeTools ?? []);
    const newCuts = (servers, list, options) => {
      const already = new Set(mcpRouteCuts(servers, list.was, wasExcluded, options).map((cut) => cut.name));
      return mcpRouteCuts(servers, list.now, excluded, options).filter((cut) => !already.has(cut.name));
    };
    const anyHost = Object.fromEntries([...new Set([...names, ...wasNames])].map((name) => [name, ANY_HOST_SERVER]));
    const [cut] = newCuts(anyHost, { was: wasNames, now: names });
    if (cut) return refuse(`On every host this trigger's jobs would be refused as mcp-excluded, before they spend. ${cut.name}: ${cut.why}. ${explainReason("mcp-excluded").next ?? ""}`.trim());

    const could = (line) => ({ warnings: [line, PICKUP_TAIL] });
    if (facts.refusal) return could("The deployment's settings could not be read as the worker reads them, so the worker's pickup check could not be run.");
    const policy = policyOf({ entry, text, facts });
    if (policy.refusal) return could("The trigger's project or role policy could not be read, so the worker's pickup check could not be run.");
    const notRead = "This host's .env could not be read as the worker reads it, so the worker's pickup check could not be run.";
    let host;
    try {
      host = readHostEnv(["PI_FORWARD_ENV", "PI_EGRESS", "GITLAB_URL"]);
    } catch {
      return could(notRead);
    }
    if (host.hazardLine) return could(`Line ${host.hazardLine} of this host's .env could not be read as the worker reads it, so the worker's pickup check could not be run.`);
    if (host.unread.length > 0) return could(`This host's .env holds ${listed(host.unread)} in a line that could not be read as the worker reads it, so the worker's pickup check could not be run.`);
    let egress;
    let forwardEnv;
    try {
      egress = egressArmed(host.env);
      forwardEnv = forwardEnvList(host.env.PI_FORWARD_ENV, egress);
    } catch {
      return could("This host's PI_EGRESS or PI_FORWARD_ENV is one the worker refuses, so the worker's pickup check could not be run.");
    }
    let forwarded;
    try {
      forwarded = readHostEnv(forwardEnv);
    } catch {
      return could(notRead);
    }
    // A line the reader cannot vouch for is no answer either way, so the check treats the key as held and a sentence says so.
    const hostEnv = { ...forwarded.env, ...Object.fromEntries(forwarded.unread.map((key) => [key, "unread"])) };
    const gitlabUrl = host.env.GITLAB_URL ?? "https://gitlab.com";
    const read = (dir) => readOverlayMcp(dir, { readFileSync: (...args) => fs.readFileSync(...args), lstatSync: (...args) => fs.lstatSync(...args) });
    const readOverlayDoc = overlayReader();
    // Which of the check's own reads threw: the sentence names that one, and the `.env` it did not touch stays out of it.
    let failedRead = null;
    const named = (what, reader) => () => {
      try {
        return reader();
      } catch (error) {
        failedRead = what;
        throw error;
      }
    };
    const check = makeMcpCheck({
      globalPiDir: paths.globalPiDir,
      forwardEnv,
      hostEnv,
      egress,
      // The worker's is null where it serves no GitLab, and such a host refuses the job for that; this host cannot tell.
      gitlabUrl,
      read,
      // Issue #1619: a pool's job runs on a model it drew, and never on the deployment's in its place: what any of them holds.
      reserved: (job) => new Set((job.modelSelection === undefined ? [job] : [...new Set(job.modelSelection.candidates.map((ref) => splitModelEntry(ref).provider))].map((provider) => ({ ...job, provider })))
        .flatMap((one) => [...reservedJobNames(one, { readModels: readOverlayDoc, defaultProvider: facts.deployment.provider, allowedModels: facts.envList, everyProvider: Object.keys(PROVIDER_KEY_NAMES), candidatesOf: providerKeyNames })])),
      allowlist: named("egress allowlist", () => {
        try {
          return parseAllowlist(fs.readFileSync(join(deploymentDir, "egress-allowlist.conf"), "utf8"));
        } catch (error) {
          if (error?.code === "ENOENT") return [];
          throw error;
        }
      }),
      endpoints: named("model endpoints", readEndpoints),
    });
    const jobs = policy.resolved.runs.length > 0 ? policy.resolved.runs : [{ provider: facts.deployment.provider, model: facts.deployment.model, project: null }];
    const whose = (hit) => {
      if (hit.size === jobs.length) return "this trigger's jobs";
      const projects = [...hit].map((job) => job.project).filter((project) => project !== null);
      const outside = [...hit].some((job) => job.project === null);
      const where = [projects.length > 0 ? `${projects.length === 1 ? "project" : "projects"} ${listed(projects)}` : "", outside ? "no project" : ""].filter(Boolean).join(" and ");
      return `this trigger's jobs in ${where}`;
    };
    const warnings = [];
    // Issue #1683: the models a shared pool holds for these jobs, where the entry has its name alone.
    const drawnOf = (job) => (job.modelSelection === undefined ? {} : { modelSelection: job.modelSelection });
    const added = delta(wasNames, names).added;
    const refusals = new Map();
    for (const name of added) {
      for (const job of jobs) {
        const list = job.models ?? facts.envList ?? null;
        failedRead = null;
        let answer;
        try {
          answer = check({ ...run, ...drawnOf(job), mcp: [name], excludeTools: undefined, provider: job.provider, model: job.model, ...(list === null ? {} : { models: list }) });
        } catch {
          warnings.push(failedRead ? `This host's ${failedRead} could not be read, so the worker's pickup check could not judge ${name}.` : `The worker's pickup check could not judge ${name} on this host.`);
          continue;
        }
        if (answer.unavailable) warnings.push(failedRead ? `This host's ${failedRead} could not be read just now, so the worker's pickup check could not judge ${name}; a pickup asks again.` : `An overlay file the worker's pickup check reads could not be read just now, so it could not judge ${name}; a pickup asks again.`);
        if (!answer.refused) continue;
        const key = JSON.stringify([answer.refused, answer.name, answer.why]);
        if (!refusals.has(key)) refusals.set(key, { answer, hit: new Set() });
        refusals.get(key).hit.add(job);
      }
    }
    // Issue #1264: servers whose sign-ins are kept on different hosts, which no server shows on its own, so asked of the list.
    if (added.length > 0 && names.length > 1) {
      try {
        const answer = check({ ...run, ...drawnOf(jobs[0]), mcp: names, excludeTools: undefined, provider: jobs[0].provider, model: jobs[0].model });
        if (answer.refused === "mcp-sign-in-split") refusals.set("mcp-sign-in-split", { answer, hit: new Set(jobs) });
      } catch {
        // A read that failed was said above, for each server.
      }
    }
    for (const { answer, hit } of refusals.values()) {
      // What to do is the reason's own line (`docs/reasons.md`). This one's way out is also not on this page, so it says where.
      const elsewhere = answer.refused === "mcp-secret-unmapped" ? " `run.secrets` is set in the triggers file, not on this page." : "";
      warnings.push(`On this host ${whose(hit)} would be refused as ${answer.refused}, before they spend. ${answer.name ?? "The list"}: ${answer.why}. ${explainReason(answer.refused).next ?? ""}${elsewhere}`.trim());
    }
    let overlay = null;
    try {
      overlay = read(paths.globalPiDir || "");
    } catch {
      // The servers it adds were told so by the check. Exclusions alone were not, and nothing below can judge them.
      if (added.length === 0) warnings.push("This host's overlay mcp.json could not be read, so whether these tools still reach a server could not be judged here.");
    }
    if (overlay !== null) {
      const servers = { ...overlay.servers };
      if (FORGE_MCP_KINDS.includes(run.kind)) servers[FORGE_MCP_SERVER_NAME] = forgeMcpServer(run.kind, { gitlabUrl });
      const offered = (list) => list.filter((name) => Object.hasOwn(servers, name) && servers[name].enabled !== false);
      for (const hostCut of newCuts(servers, { was: offered(wasNames), now: offered(names) }, { autoEnableCodemode: overlay.autoEnableCodemode })) {
        warnings.push([`On this host this trigger's jobs would be refused as mcp-excluded, before they spend. ${hostCut.name}: ${hostCut.why}.`, explainReason("mcp-excluded").next, "Another host's overlay may route it another way."].filter(Boolean).join(" "));
      }
      for (const name of added) {
        const passed = new Set([...Object.keys(run.secrets ?? {}), ...(servers[name]?.transport === "stdio" ? Object.keys(run.secretFiles ?? {}) : [])]);
        for (const ref of Object.hasOwn(servers, name) ? servers[name].refs ?? [] : []) {
          if (forwarded.unread.includes(ref) && !passed.has(ref)) warnings.push(`${ref} is forwarded by this host, and its line in the .env could not be read as the worker reads it, so whether ${name} gets that key could not be judged here.`);
        }
      }
    }
    return { warnings: warnings.length > 0 ? [...new Set(warnings), PICKUP_TAIL] : [] };
  }

  /**
   * The worker's own selection (`selectFailoverJob`) asked of a job's models on this host: each candidate in its order, with what the
   * file and this host's settings hold against it, or `NOTHING_AGAINST`. Its loop and its check, and no copy of either. Every candidate
   * is answered as if it had not passed, or the loop would stop at the first and say nothing of one behind it. So this is what those
   * facts say of each model, and never what a job will do: a key, an egress entry, a cooldown, a dollar window or a busy endpoint can
   * each pass over or stop a candidate this has nothing against, and no preview reads them.
   */
  async function failoverOrder(job, list, overlay) {
    const order = [];
    await selectFailoverJob({ ...job, models: list }, {
      redis: { get: async () => null },
      id: "preview",
      models: overlay,
      now,
      log: (event, row) => {
        if (event === "model_candidate_skipped") order.push(row);
      },
      checkCandidate: async (candidate) => (await checkFailoverCandidate(candidate, { models: overlay, lookup: builtinModel })) ?? NOTHING_AGAINST,
    });
    return order;
  }

  /**
   * The providers the live hosts' published status binds to a subscription with no paid extra usage (issue #1008,
   * `notionalBoundProviders`), whose calls the job cap does not bound. Read at most once per judgement and within the jobs
   * read's bound; a status that cannot be read, or one late, names none, so every model is judged against the cap as before.
   */
  const notionalProviders = async () => (await payersHere()).notional;
  /** Both readings of that status: `planned` (issue #1778) is every provider a login pays for here, null where that is not known. */
  async function payersHere() {
    let timer;
    try {
      const late = new Promise((resolve) => {
        timer = setTimeout(resolve, jobsReadMs, null);
      });
      const status = await Promise.race([Promise.resolve().then(() => readSubscriptionStatus()), late]);
      return { notional: notionalBoundProviders(status, { now: now() }), planned: planProvidersOf(status, { now: now() }) };
    } catch {
      return { notional: new Set(), planned: null };
    } finally {
      clearTimeout(timer);
    }
  }

  /**
   * What a job of this entry would call under the deployment's cap (issue #800), judged when the edit touches a model field or the
   * cap, and then of the proposed entry whole, so an edit of the flow is never refused over a pairing the person did not touch, and
   * taking a fallback off a row is not silent about a main the worker then refuses. Asking only of what moved said nothing of that.
   *
   * What pickup refuses for free and this host's overlay or `.env` decides (a model it does not know, a list that comes from its
   * PI_ALLOWED_MODELS) is a warning: another host may hold what this one lacks, `judgeMcp`'s rule. On a job with fallbacks it is said of
   * the model alone, "a job cannot use X (why)", which holds whatever else the job has. REJECTED: naming the model a job starts on, or
   * saying what a job does next. A key, an egress entry, a cooldown or a busy endpoint can each pass over a model this has nothing
   * against, so "starts on" named models the worker's selection refused, and "a job moved to it starts a paid container" was false of a
   * model selection never moves a job to.
   *
   * What stays a refusal costs more than a free refusal: a cap above the deployment's refuses the whole file at the loader, and a cap
   * the model a job starts on cannot clear refuses its every call inside a paid container, so those are stopped here
   * (CONST-BUDGET-BEFORE-TOKENS). That is the first candidate this has nothing against, which is never said, and where the amount is known
   * the trigger's main model too, whatever this host's list says and whether or not it has fallbacks: a host whose list holds it starts
   * on it. A main no cap can bound refuses only with no fallbacks, since selection answers `model-unpriced` and no container starts on it.
   * Any other model that cannot clear it is a warning that a job cannot use it under this cap. A list the file itself contradicts on every
   * host is the loader's to refuse, in the funnel. One that clears only the smallest possible request is said out loud (`thin`).
   *
   * Of a model already said to be one a job cannot use, a bound that cannot be computed is not said, and any other such model gets no
   * amount beside it. REJECTED: skipping the bound of every model said to be unusable, which dropped the main's refusal to a warning about
   * this host alone, so one row at one cap warned on the host without the model and refused on the host with it.
   */
  async function judgeModels({ entry, text, facts, touched }) {
    const run = entry.run;
    const has = (key) => touched.includes(key);
    const capTouched = has("maxCostUsd");
    const modelsTouched = MODEL_FIELDS.some(has);
    // "none" (issue #1456) is above nothing: it lifts this trigger's cap alone, and its jobs run under the deployment's.
    if (capTouched && run.maxCostUsd !== undefined && run.maxCostUsd !== null && !isNoLimit(run.maxCostUsd) && facts.ceiling !== null) {
      let asked;
      try {
        asked = parseUsdMicros(run.maxCostUsd, "run.maxCostUsd");
      } catch (error) {
        return refuse(String(error?.message ?? error), 400, null, "maxCostUsd");
      }
      // Never "raise the deployment's cap": a trigger cannot, so the sentence says who can move it. The worker runs the smaller of the two,
      // so a value above reads as allowing more than it does, and above the env's it refuses the whole file at load.
      if (asked > facts.ceiling) return refuse(`A trigger's job cap can only lower the deployment's: ${money(asked)} is above its ${money(facts.ceiling)}. Set ${money(facts.ceiling)} or less here, or remove this trigger's cap to run under the deployment's. The deployment's own cap belongs to its settings, not to this page.`, 400, null, "maxCostUsd");
    }
    const readOverlayDoc = overlayReader();
    const policy = policyOf({ entry, text, facts });
    if (policy.refusal) return policy;
    const { resolved } = policy;
    if (resolved.checks.length > 0 && resolved.runs.length === 0) return refuse(`This trigger's model could not be resolved (${resolved.checks[0].reason}): every job would be refused before it spends. Correct its model or its role.`);
    const warnings = new Set();
    for (const unresolved of resolved.checks) warnings.add(`${unresolved.project ? `In project ${unresolved.project}` : "In no project"} this trigger's model could not be resolved (${unresolved.reason}), so those jobs would be refused before they spend. Correct its model or its role.`);
    const unjudged = new Set();
    const thin = new Set();
    const refsOf = (entries) => (Array.isArray(entries) ? entries : []).map(splitModelEntry).filter((ref) => ref !== null).map((ref) => ({ provider: ref.provider, id: ref.model }));
    const onHost = (reason, sentence) => `On this host this trigger's jobs would be refused as ${reason}, before they spend: ${sentence}`;
    // The catalog's answer of one model, one sentence whichever question reached it, and whether it said a job cannot use that model.
    const sayCatalog = (ref) => {
      const name = `${ref.provider}/${ref.id}`;
      const known = checkModelsKnown([ref], { readOverlay: readOverlayDoc });
      if (known?.unavailable) warnings.add(`The overlay's models.json could not be read just now, so whether this deployment knows ${name} could not be judged here; a pickup asks again.`);
      // Not the model's fault and no other model's way out: every model on this provider, or every model at all, meets this.
      else if (known?.unknown && known.why !== "not-in-catalog") warnings.add(`The overlay's models.json could not be read or used for ${name} (${known.why}), so this host cannot run it. Fix that file, since another model may be refused the same way.`);
      else if (known?.unknown) warnings.add(onHost("model-unknown", `${name} is a model this deployment does not know (${known.why}). Choose one from the catalog, or declare it in the overlay's models.json.`));
      else if (known?.ok !== true && !known?.fallbackUnlisted) warnings.add(`The model catalog could not judge ${name} here; a pickup asks again.`);
      return known?.unknown !== undefined;
    };
    for (const job of resolved.runs) {
      const random = job.modelSelection?.strategy === "random";
      const candidates = refsOf(job.modelSelection?.candidates);
      // Issue #1683: a pool that mixes who pays needs a limit of its automation's own, or a pickup refuses each of its jobs.
      if (random && candidates.length > 0 && !hasOwnLimit(job.maxCostUsd) && poolMixes(job.modelSelection, facts.notional ??= await notionalProviders())) warnings.add(`${job.part === "review" ? "The pool of its review" : "Its pool"} holds models a subscription pays for beside models an API key pays for, and without a limit of its own these jobs are refused (auth-route-unbounded). Give it a number${job.part === "review" ? "" : ", or No limit"}.`);
      // Issue #1778: what an agent that can't take its jobs has of its models, which its jobs go on without or are refused for.
      const choice = policy.modelAgents, otherAgents = Object.keys(choice ?? {}).length > 0 || job.modelSelection?.agents !== undefined;
      if (otherAgents && facts.agentFacts === undefined) facts.agentFacts = await agentFactsOf({ readHosts, packagesStaged, cap: facts.deployment.maxCostUsd, ms: jobsReadMs });
      const agentFacts = facts.agentFacts, asks = job.part === "review" ? reviewAsks(entry?.run, job.maxCostUsd) : entry?.run ?? {}, allowed = otherAgents ? allowedFor(agentFacts.places, asks, agentFacts) : agentOpen;
      const asked = { ...job, agent: job.agent ?? entry?.run?.agent }, refs = random ? job.modelSelection.candidates ?? [] : [`${job.provider}/${job.model}`, ...(job.fallbackModels ?? [])], agents = [...new Set(refs.flatMap((ref) => (random ? linesOf(job.modelSelection, ref, { job: asked, choice: policy.modelAgents }).map((line) => line.agent) : [agentOfJob(asked, splitModelEntry(ref)?.provider, { choice: policy.modelAgents })])).filter((agent) => agentShut(agent, allowed)))];
      const pool = random ? openPool(job.modelSelection, { job: asked, choice, allowed }) : null;
      if (agents.length > 0 || pool?.open.size === 0 && pool.shut.length > 0) {
        const shut = random ? pool.shut : refs.filter((ref) => agentShut(agentOfJob(asked, splitModelEntry(ref)?.provider, { choice }), allowed)), refusal = agents.length === 0 ? "agent-not-allowed" : refusalOf(agentFacts.places, agents[0], asks, agentFacts);
        if (!random && openIfPlanned(refs, shut)) facts.planned = facts.planned === undefined ? (await payersHere()).planned : facts.planned;
        const planned = facts.planned ?? null, none = random ? pool.open.size === 0 : openOfList(refs, shut, { planned }).length === 0, keys = !random && none && shut.length < refs.length;
        const noPi = random && openPool(job.modelSelection, { job: { ...asked, agent: "pi" }, choice, allowed }).open.size === 0;
        const what = none ? (keys ? `a key pays for its other models, and those don't take its first one's place, so its jobs are refused (${refusal})` : `none of these models can start, so its jobs are refused (${refusal})`) : random ? "its part of the pool is not drawn" : openIfPlanned(refs, shut, { planned }) ? `its jobs go on with the other models only where a plan pays for them, and are refused (${refusal}) where a key does` : "its jobs go on with the other models";
        const way = !none ? "" : noPi ? " Take the split between agents out of that pool, or give it another model." : " Keep the automation with pi, or give it another model.";
        if (agents.length > 0) warnings.add(`${agents.map((agent) => shutText(agentFacts.places, agent, asks, agentFacts)).join(" ")} So ${what.replace(", so its jobs are refused", ", and its jobs are refused")}.${way}`);
        else warnings.add(`It is kept with pi, and its pool has no share with pi, so its jobs are refused (agent-not-allowed).${way}`);
      }
      const main = { provider: job.provider, id: job.model };
      const mainName = `${main.provider}/${main.id}`;
      const list = job.models ?? facts.envList ?? null;
      if (random && list === null) return refuse("A random pool needs an explicit allowed-model list. Set run.models on this trigger, or PI_ALLOWED_MODELS on the worker; the pool does not grant authority by itself.");
      const fallbacks = refsOf(job.fallbackModels);
      const failover = fallbacks.length > 0;
      const unusable = new Set();
      // The model a job starts on: its main one, or on a job with fallbacks the first the file and this host's settings hold nothing against.
      let startName = random ? null : mainName;
      let selected = false;
      if (failover) {
        const offList = fallbacks.find((ref) => !failoverListUsable({ models: list, fallbackModels: [`${ref.provider}/${ref.id}`] }));
        // A list written in this entry that leaves out its own fallback never gets here: the loader refuses that, in the funnel.
        if (modelsTouched && offList) warnings.add(onHost("model-failover-no-candidate", `every fallback must be on the allowed list (run.models, or PI_ALLOWED_MODELS when the trigger has none), and ${offList.provider}/${offList.id} is not.`));
        let overlay;
        try {
          overlay = readOverlayDoc();
          selected = true;
        } catch {
          // Said below, by the questions that need the file, and no candidate is judged without it.
        }
        if (selected) {
          const order = await failoverOrder(job, list, overlay);
          const start = order.find((row) => row.reason === NOTHING_AGAINST)?.model;
          startName = start;
          if (modelsTouched) {
            const against = order.filter((row) => row.reason !== NOTHING_AGAINST);
            for (const row of against) unusable.add(row.model);
            const named = against.map((row) => `${row.model} (${row.reason})`);
            if (order.length > 0 && start === undefined) warnings.add(onHost("model-failover-no-candidate", `a job cannot use ${listed(named)}, and has no model left.`));
            else for (const row of against) warnings.add(`On this host a job cannot use ${row.model} (${row.reason}).`);
          }
        }
      }
      // A job with fallbacks reaches none of these as itself, since selection answers for each of its models. One whose overlay could
      // not be read is asked what can be said without it, and that names the file and claims nothing of a model.
      if (modelsTouched && !selected) {
        for (const ref of [...(random ? candidates : [{ ...main, main: true }]), ...refsOf(run.models), ...fallbacks]) {
          if (sayCatalog(ref)) unusable.add(`${ref.provider}/${ref.id}`);
        }
      }
      // Pickup's order, and its one answer: unknown, then a main off the list, then a listed model's own fallbacks. Each says only the first.
      if (modelsTouched && random && Array.isArray(list)) for (const ref of candidates) {
        if (!modelOnList(list, ref.provider, ref.id)) warnings.add(onHost("model-not-allowed", `${ref.provider}/${ref.id} is outside this host's allowed models; the worker cannot select it. Choose an allowed candidate, or review PI_ALLOWED_MODELS on the worker.`));
      }
      if (modelsTouched && !random && !failover && Array.isArray(list) && unusable.size === 0) {
        // A main model and a list both written in this entry that disagree never get here: the loader refuses them, in the funnel.
        if (!modelOnList(list, main.provider, main.id)) {
          unusable.add(mainName);
          warnings.add(onHost("model-not-allowed", `${mainName} is not on the models they may call here. Add it to the list, or choose another model.`));
        } else {
          const known = checkModelsKnown(refsOf(list), { readOverlay: readOverlayDoc });
          if (known?.fallbackUnlisted) {
            unusable.add(`${known.fallbackUnlisted.provider}/${known.fallbackUnlisted.id}`);
            warnings.add(onHost("model-not-allowed", `${known.fallbackUnlisted.provider}/${known.fallbackUnlisted.id} declares fallback models the allowed list does not name. Add them to the list, or remove it.`));
          }
        }
      }
      const cap = facts.capOf(job.maxCostUsd);
      if (cap === null) continue;
      facts.notional ??= await notionalProviders();
      // The main model and what the trigger itself names. Not the deployment's list or a role map's every model: a job under a
      // cap simply cannot call one it does not fit, and lowering this trigger's cap is no fault of a model it never asked for.
      for (const ref of new Map([...(random ? candidates : [main]), ...refsOf(run.models), ...fallbacks].map((one) => [`${one.provider}/${one.id}`, one])).values()) {
        const name = `${ref.provider}/${ref.id}`;
        // Issue #1008: a model whose provider the published status binds to a subscription with no paid extra usage is
        // not judged against the cap at all. The runner admits such a call with no bound (no first call, no output cap),
        // so no amount of this cap can refuse it, and saying one would refuse a trigger the worker runs.
        if (facts.notional.has(ref.provider)) continue;
        const said = unusable.has(name);
        const amountRefuses = random || name === mainName || name === startName;
        if (said && !amountRefuses) continue;
        // The model a job starts on cannot make a call, inside a container it paid for. Any other is one a job cannot use.
        const stopped = (refusal, warning, refuses = random || name === startName) => {
          if (refuses) return refuse(refusal);
          if (!said) warnings.add(warning);
          return null;
        };
        // An amount read without the file would be a guess, so it says what a model edit says of that file.
        let overlay;
        try {
          overlay = readOverlayDoc();
        } catch {
          sayCatalog(ref);
          continue;
        }
        const view = outputCapView({ models: overlay, provider: ref.provider, modelId: ref.id, builtinModel, builtinChatModels });
        if (view?.api === "pi-messages" || (view?.api === undefined && ref.provider === "radius")) {
          const refused = stopped(`${name}: ${RADIUS_COST_CAP_LABEL}. ${RADIUS_COST_CAP_FIX}.`, `${name}: ${RADIUS_COST_CAP_LABEL}, so a job cannot use it under this cap.`);
          if (refused) return refused;
          continue;
        }
        if (outputUnboundable(view)) {
          const refused = stopped(`${name}'s output cap travels as max_completion_tokens to a server that may ignore it, so the runner counts every call to it unboundable and refuses it under a job cap. Set "compat": { "maxTokensField": "max_tokens" } on it in models.json, or choose another model: docs/egress.md, "Local model servers".`, `${name}'s output cap travels as max_completion_tokens to a server that may ignore it, so a job cannot use it under this cap.`);
          if (refused) return refused;
          continue;
        }
        const priced = boundModelOf(ref, { builtinModel, overlay });
        const floor = firstCallFloorMicros(priced);
        if (floor === null) {
          if (!said) unjudged.add(name);
          continue;
        }
        // The amount a person is told is a short task's, never the floor's: a cap at the floor admits a request no job sends,
        // so it would read as the answer and refuse every real job. The floor only decides which of the two this is: below
        // it nothing can be sent at all, and between the two a job small enough might be.
        const shortTask = firstCallBoundMicros(priced, FIRST_CALL_SHORT_TASK_BYTES);
        if (shortTask <= cap) continue;
        const room = facts.ceiling === null || shortTask <= facts.ceiling;
        const out = room ? `Choose another model, or a job cap of at least ${money(shortTask)}; a repository's context files and a longer task need more.` : "A trigger can only lower the deployment's job cap: choose another model. The deployment's own cap belongs to its settings, not to this page.";
        // "At least", because the bound is a lower one for any larger request: it grows with the whole of it, and a repository's
        // context files go in the system prompt before any task does (`FIRST_CALL_SHORT_TASK_BYTES` holds none).
        if (floor > cap) {
          const refused = stopped(`${name} needs at least ${money(shortTask)} for a short task's first call, above ${room ? "this trigger's" : "the deployment's"} ${money(room ? cap : facts.ceiling)} job cap, so the runner would refuse every call to it before it is sent. ${out}`, `${name} needs at least ${money(shortTask)} for a short task's first call, so a job cannot use it under this cap.`, amountRefuses);
          if (refused) return refused;
          continue;
        }
        thin.add(`${name} clears this ${money(cap)} job cap only for the smallest first call: a short task's needs ${money(shortTask)}, so most jobs that call it would be refused before they spend. ${out}`);
      }
    }
    return { unjudged: [...unjudged], thin: [...thin], warnings: [...warnings] };
  }

  /**
   * Everything the file and the settings say, with no queue or registry read: the preview's and the apply's one judgement. The
   * apply runs it again because a deployment's cap can move between the two, and `expect` covers only the triggers file.
   */
  async function judge(rawBody) {
    const body = plain(rawBody) ? { ...rawBody, ...(typeof rawBody.index === "string" && /^\d{1,6}$/.test(rawBody.index) ? { index: Number(rawBody.index) } : {}) } : rawBody;
    const problem = shapeProblem(body);
    if (problem) return typeof problem === "string" ? refuse(problem) : refuse(problem.text, 400, null, problem.field);
    if (typeof body.backend === "string") body.backend = body.backend.trim();
    // In the file's one spelling (issue #1610), so a box's "2" is the number, and "6144m" over "6g" is no change.
    Object.assign(body, sizeRun(Object.fromEntries(TRIGGER_SIZE_FIELDS.filter((key) => body[key] !== undefined && body[key] !== null).map((key) => [key, body[key]]))));
    if (!paths?.triggersPath) return refuse("This console does not name its triggers file.", 409);
    const expect = writeInputs({ paths: [paths.triggersPath], fs });
    let doc;
    let beforeText;
    try {
      beforeText = fs.readFileSync(paths.triggersPath, "utf8");
      doc = JSON.parse(beforeText);
    } catch {
      return unreadableFile();
    }
    const newer = triggersFileVersionProblem(doc, { supported: triggersTables.supported });
    if (newer?.newer) return refuse(`${newer.message}, so nothing was written and nothing in it was lost; change it with that release.`, 409);
    const entry = Array.isArray(doc?.triggers) ? doc.triggers[body.index] : undefined;
    const row = triggerRowName(entry, body.index, "console");
    if (!plain(entry) || !plain(entry.run)) return refuse(`There is no usable trigger at row ${body.index + 1}. Reload the page; if it stays, correct that row in the file.`, 409, "changed");
    // What the Confirm's `expect` cannot cover: the minutes on the page before this preview. The entry, not the file, so another
    // trigger's edit does not send this person back (`triggerEntryDigest`).
    if (triggerEntryDigest(entry) !== body.pageDigest) return refuse("This trigger changed since the page drew it, so nothing was changed. Reload the page and make the change again.", 409, "changed");

    // What the trigger edit's own body judges: a value, by the loader's words. The rest, and a null, this planner applies. A form
    // that had nothing to send and one that sent what the file holds are one answer: a model typed that is already on the list
    // sends nothing, and that is no error, only no change.
    // The preview owns this transition too: removing the old primary and order must appear in its diff and Undo.
    if (body.modelSelection !== undefined && body.modelSelection !== null) {
      for (const key of ["provider", "model", "fallbackModels"]) if (body[key] === undefined) body[key] = null;
    }
    const sent = RUN_FIELDS.filter((key) => body[key] !== undefined && !sameToAJob(key, entry.run[key], body[key]));
    // Issue #1359: what it is called, beside its `run`. Blank takes the name away, as the name's own form does.
    const nameBefore = typeof entry.name === "string" ? entry.name : null;
    const nameNext = body.name === undefined ? undefined : typeof body.name === "string" && body.name.trim() !== "" ? body.name.trim() : null;
    const nameSent = nameNext !== undefined && nameNext !== nameBefore;
    if (sent.length === 0 && !nameSent) return { unchanged: `${row} already says this.` };
    // The venue and the run options, as the trigger edit's own body judges them, against the entry as it would be after: an edit that
    // sends neither is not refused over a pairing nobody touched (the worker refuses that one per delivery, by name, as before).
    const after = (key) => (sent.includes(key) ? (body[key] ?? undefined) : entry.run[key]);
    if (sent.includes("backend") && body.backend !== null) {
      const venue = backendRefusal(body.backend.trim(), env);
      if (venue !== null) return refuse(venue, 400, null, "backend");
    }
    if (sent.some((key) => FLAG_FIELDS.includes(key) || key === "backend")) {
      const flags = Object.fromEntries(FLAG_FIELDS.filter((key) => sent.includes(key) && body[key] !== null).map((key) => [key, body[key]]));
      const flagFault = progressRefusal(flags, entry.on?.type, row, paths.triggersPath, entry.run.command);
      if (flagFault !== null) return refuse(flagFault, 400, null, Object.keys(flags).find((key) => flagFault.includes(key)) ?? Object.keys(flags)[0] ?? null);
      const recoverVenue = recoverVenueRefusal({ recover: after("recover"), backend: after("backend"), env });
      if (recoverVenue !== null) return refuse(recoverVenue, 400, null, sent.includes("recover") ? "recover" : "backend");
    }
    const coreKeys = ["flow", "provider", "model"].filter((key) => typeof body[key] === "string");
    const restKeys = sent.filter((key) => !coreKeys.includes(key));
    const withRest = (run) => {
      const next = { ...run };
      for (const key of restKeys) {
        if (body[key] === null) delete next[key];
        else next[key] = body[key];
      }
      return next;
    };
    let core = null;
    if (coreKeys.length > 0) {
      const planned = planTriggerEditCore({ params: { index: body.index, ...Object.fromEntries(coreKeys.map((key) => [key, body[key]])) }, paths, env, surface: "console", fs, baseRun: withRest });
      if (planned.refusal) return refuse(planned.refusal);
      core = planned.plan;
    }
    const finish = (run) => {
      const next = withRest(run);
      if (body.keyOrder === undefined) return next;
      if (!same([...body.keyOrder].sort(), Object.keys(next).sort())) return null;
      return Object.fromEntries(body.keyOrder.map((key) => [key, next[key]]));
    };
    // A name taken away, given where there was none (first, as the writer puts it), or changed in its place; an Undo's
    // `entryKeyOrder` puts it back where it stood.
    const named = (tr) => {
      if (!nameSent) return tr;
      const { name: _was, ...rest } = tr;
      const next = nameNext === null ? rest : Object.hasOwn(tr, "name") ? { ...tr, name: nameNext } : { name: nameNext, ...tr };
      return body.entryKeyOrder !== undefined && same([...body.entryKeyOrder].sort(), Object.keys(next).sort()) ? Object.fromEntries(body.entryKeyOrder.map((key) => [key, next[key]])) : next;
    };
    const mutate = (raw) => (core ? core.mutate(raw) : raw).map((tr, i) => (i === body.index ? { ...named(tr), run: finish(tr.run) } : tr));
    if (finish(core ? core.mutate(doc.triggers)[body.index].run : entry.run) === null) return refuse("This trigger's keys changed since the edit being undone. Reload the page and make the change again.", 409, "changed");

    // The funnel itself, against a file system that keeps every write in memory: the bytes the Confirm will write, or its own
    // words for why not. What it stamps as the file's version is the file's need.
    const dry = dryRunFs(fs);
    let result;
    try {
      result = writeTriggers({ triggersPath: paths.triggersPath, mutate, expect, fs: dry, now, ...triggersTables });
    } catch (error) {
      return refuse(`the change could not be checked (${typeof error?.code === "string" ? error.code : "error"}); nothing was changed`);
    }
    // The read inside the funnel can fail where the one above did not, and says what the one above says.
    if (result?.unreadable) return unreadableFile();
    if (result?.invalid) return refuse(`rejected: ${hostless(result.invalid)}`, result.newer ? 409 : 400);
    const afterText = dry.files.get(paths.triggersPath);
    const afterDoc = JSON.parse(afterText);
    const nextEntry = afterDoc.triggers[body.index];
    // By value, key by key: a reorder alone moves nothing a job reads, and the writer's own formatting is not a change.
    const touched = RUN_FIELDS.filter((key) => !same(entry.run[key], nextEntry.run[key]));
    const nameTouched = !same(entry.name ?? null, nextEntry.name ?? null);
    if (touched.length === 0 && !nameTouched) return { unchanged: `${row} already says this.` };

    // Each side's `run` as the loader keeps it, which is what a job gets. The old side is one the loader may refuse, since a person
    // can come here to fix it: then what the file held is all there is to compare with, and it has no way back.
    const loadedRun = (text) => {
      try {
        // As the file has it: one that is off is changed like any other (issue #1359), and stays off.
        return asWritten(parseTriggers(text, paths.triggersPath, triggersTables)[body.index])?.run ?? null;
      } catch {
        return undefined;
      }
    };
    const wasLoaded = loadedRun(beforeText);
    const wasRun = wasLoaded ?? entry.run;
    const nowRun = loadedRun(afterText) ?? nextEntry.run;
    // Issue #1456: No limit on dollars where the deployment sets no cap and a dollar row would hold one: every job it reaches is refused.
    if (touched.includes("maxCostUsd") && isNoLimit(nextEntry.run.maxCostUsd)) {
      const limits = limitFacts({ paths, readHostEnv, fs });
      if (limits.capUsd === null && limits.dollarRows > 0) return refuse(NO_LIMIT_WORDS.noCapWindow, 400, null, "maxCostUsd");
    }

    let facts = null;
    let unjudged = [];
    let thin = [];
    let warnings = [];
    if (sent.some((key) => MODEL_OR_CAP.includes(key))) {
      facts = modelFacts({ paths, readHostEnv, fs });
      if (facts.refusal) return facts;
      const judged = await judgeModels({ entry: nextEntry, text: afterText, facts, touched });
      if (judged.refusal) return judged;
      unjudged = judged.unjudged;
      thin = judged.thin;
      warnings = [...(facts.note ? [facts.note] : []), ...judged.warnings];
    }
    // Only an edit of the servers or the exclusions: a model edit would be told about a server nobody touched.
    const reachesPickup = touched.some((key) => MCP_CHECK_FIELDS.includes(key));
    if (reachesPickup) {
      facts ??= modelFacts({ paths, readHostEnv, fs });
      const judged = judgeMcp({ was: wasRun, run: nowRun, entry: nextEntry, text: afterText, facts });
      if (judged.refusal) return judged;
      warnings = [...warnings, ...judged.warnings];
    }

    // Undo: the keys it touched, as the file held them. A key the file held as null is the one value `null` cannot say (it
    // means delete), and a trigger the same judgement would refuse today is one this page would refuse to put back, so each of
    // those is said by hand rather than offered as a button that refuses.
    const afterDigest = triggerEntryDigest(nextEntry);
    const heldNull = touched.find((key) => entry.run[key] === null);
    // A file the loader refused as it was: this write may be what fixes it, and no button writes the broken one back.
    const beforeLoads = wasLoaded !== undefined;
    let backRefused = null;
    if (beforeLoads && heldNull === undefined) {
      if (touched.some((key) => MODEL_OR_CAP.includes(key))) backRefused = (await judgeModels({ entry, text: beforeText, facts, touched })).refusal ?? null;
      if (backRefused === null && reachesPickup) backRefused = judgeMcp({ was: nowRun, run: wasRun, entry, text: beforeText, facts }).refusal ?? null;
    }
    let inverse = null;
    if (beforeLoads && heldNull === undefined && backRefused === null) {
      const fields = { ...(nameTouched ? { name: entry.name ?? null } : {}), ...Object.fromEntries(touched.map((key) => [key, entry.run[key] ?? null])) };
      const replayed = { ...nextEntry.run };
      for (const [key, value] of Object.entries(fields)) {
        if (key === "name") continue;
        if (value === null) delete replayed[key];
        else replayed[key] = value;
      }
      // The entry's own keys as the Undo's name would leave them (`named`): a name given back where there was none goes first.
      const others = Object.keys(nextEntry).filter((key) => key !== "name");
      const replayedKeys = !nameTouched || !Object.hasOwn(entry, "name") ? others : Object.hasOwn(nextEntry, "name") ? Object.keys(nextEntry) : ["name", ...others];
      inverse = { action: "trigger-environment-edit", body: { index: body.index, pageDigest: afterDigest, ...fields, ...(same(Object.keys(replayed), Object.keys(entry.run)) ? {} : { keyOrder: Object.keys(entry.run) }), ...(nameTouched && !same(replayedKeys, Object.keys(entry)) ? { entryKeyOrder: Object.keys(entry) } : {}) } };
    }
    // Whether these bytes are the writer's spacing and line breaks, its stamp wherever this file holds it. On a hand-written file they are not: the first write
    // puts all of it in the writer's layout, every line of the diff moves for that, so the Confirm may not read as though only this key moved. REJECTED: asking
    // the writer what it writes changing nothing. It owns the stamp, so over a file in its layout whose stamp says more or less than the file needs it moves that
    // one line, and "rewrites all of it" stood beside the sentence that says what happens to the stamp.
    const keepsLayout = `${JSON.stringify(doc, null, 2)}\n` === beforeText;
    // Whether the Undo writes these very bytes, by the writer's own text for the entry as it was over the file as this write leaves it. It owns the stamp there too:
    // one the file held below "triggers" comes back first, and one nothing needs does not come back, so the words are asked of the bytes and not of the layout.
    const comesBack = inverse !== null && triggersFileText(afterDoc.triggers.map((tr, i) => (i === body.index ? entry : tr)), afterDoc, triggersTables) === beforeText;
    const undo = !beforeLoads ? `Edit ${row} back by hand: the file did not load as it was, and this page will not write that back` : inverse !== null ? (comesBack ? `Put ${row} back as it was` : `Put ${row}'s values back; the file stays in the form the writer gives it`) : heldNull !== undefined ? `Edit ${row} back by hand: the file held run.${heldNull} as null, which this page cannot write` : `Edit ${row} back by hand: this page would refuse what it said before. ${backRefused}`;

    const effectiveTools = wasLoaded ? { before: wasRun.excludeTools ?? [], after: nowRun.excludeTools ?? [] } : null;
    // The turn limit's words read what the deployment says where the entry sets none (issue #1456).
    const limits = touched.includes("maxTurns") || touched.includes("maxCostUsd") ? limitFacts({ paths, readHostEnv, fs }) : null;
    const changes = [
      ...(nameTouched ? [{ key: "name", line: nameNext === null ? `Called: ${nameBefore} taken away, so pages name it by its skill and its row.` : nameBefore === null ? `Called: ${nameNext}, where it had no name.` : `Called: ${nameBefore} to ${nameNext}.` }] : []),
      ...touched.map((key) => ({ key, ...changeWords(key, entry.run[key] ?? undefined, nextEntry.run[key] ?? undefined, key === "maxTurns" ? limits : facts, key === "excludeTools" ? effectiveTools : ["packages", "excludeExtensions", "provider", "model"].includes(key) ? nowRun : null) })),
    ];
    if (sent.some((key) => MODEL_OR_CAP.includes(key))) {
      const before = policyOf({ entry, text: afterText, facts });
      const after = policyOf({ entry: nextEntry, text: afterText, facts });
      const callable = before.refusal || after.refusal ? null : callableWidening(before.resolved, after.resolved, facts.envList);
      const named = changes.filter((change) => ["provider", "model", "models", "fallbackModels", "modelSelection"].includes(change.key)).at(-1);
      if (callable !== null && named) named.widening = `This widens which models its jobs may call: ${callable}.`;
    }
    const need = {
      triggersVersion: Number.isSafeInteger(afterDoc.version) ? afterDoc.version : 1,
      // Over what the loader keeps of each trigger, doctor's count: a `run` key it drops reaches no job, so it needs nothing.
      jobDataVersion: entriesAsWritten(parseTriggers(afterText, paths.triggersPath, triggersTables)).reduce((most, trigger) => Math.max(most, triggerJobDataVersion(trigger?.run, jobDataTables)), 1),
    };
    const fileVersion = Number.isSafeInteger(doc.version) ? doc.version : 1;
    return { body, expect, row, type: entry.on?.type, once: entry.on?.once === true, beforeText, afterText, mutate, dry, changes, unjudged, thin, warnings, keepsLayout, undo, inverse, need, fileVersion, stamped: Object.hasOwn(doc, "version"), wasRun, nextRun: nowRun };
  }

  /**
   * Each live host against the proposed file's need (#761, `INT-HOST-REGISTRY-CONTRACT`). Refuses on a lower version, on none
   * (a worker from before the field drops a key it does not know, which for a narrowing runs the job wider on a clean record),
   * and on a registry it cannot read, since "unknown" is not "every host reads it". Nothing is read while the need is 1: every
   * release reads that, and a Valkey blink must not refuse an edit that needs nothing of it.
   */
  /**
   * What the gate's refusal says after its lead over a read of `key` that Valkey answered with an error (issue #1036),
   * and the status it answers with: the key and the reply's code, then what the code's class supports and nothing more (`erroredReadWords`, over `replyErrorClass`). A key of another type and a
   * permission this Valkey user lacks last until someone puts them right, so each is a conflict (409) that names what
   * to do first and never says to try again; a Valkey that could not serve the read just then is a read to repeat
   * (503, "try again"); any other code is said as it is, with no remedy claimed. Each was the one sentence before,
   * "remove or repair its key", which was false of a sound row an ACL kept this user from reading, and of a row read
   * whole three seconds after a busy script. Short on purpose: an audit row keeps 200 code points of a refusal
   * (`CONSOLE_AUDIT_FIELD_MAX`), the sentence it replaces had 339, and the part that was cut was the remedy. With the
   * longest worker name (64) each of these fits, which a test holds.
   */
  function answeredWithError(key, code) {
    const w = erroredReadWords(key, code);
    if (w.first !== null) return { said: `${w.said}. ${w.first}. Nothing was written.`, status: 409 };
    return { said: `${w.said}. Nothing was written${w.again ? "; try again" : ""}.`, status: 503 };
  }

  async function versionGate(need) {
    const wanted = Object.entries(need).filter(([, version]) => version > 1);
    if (wanted.length === 0) return { hosts: null };
    let read;
    try {
      read = await readHosts();
    } catch {
      read = null;
    }
    // The index itself answered with an error (issue #1036, `readHosts`' `error`) is said with its code, by its class.
    if (!Array.isArray(read?.hosts)) {
      if (typeof read?.error === "string") {
        const index = answeredWithError(HOST_SET, read.error);
        return refuse(`The live hosts could not be read: ${index.said}`, index.status);
      }
      return refuse("The live hosts could not be read, so nothing says each reads what this change needs. Nothing was written; try again.", 503);
    }
    // A listing whose rows were not all read in time (issue #1062) is "unknown" too: the host whose row was not read
    // may read less, and the gate would pass the change over it. A row Valkey answered with an error (issue #1036,
    // `hostErrors`) is named with its key and its code, and what the refusal tells a person depends on the code's
    // class: the first row of the class that most needs a hand is the one named.
    if (read.incomplete) {
      const errored = read.hostErrors !== null && typeof read.hostErrors === "object" ? Object.entries(read.hostErrors).filter(([, code]) => typeof code === "string").sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)) : [];
      const first = ["key", "permission", "other", "passing"].flatMap((cls) => errored.filter(([name, code]) => erroredReadWords(hostKey(name), code).class === cls))[0];
      if (first) {
        const row = answeredWithError(hostKey(first[0]), first[1]);
        return refuse(`Not every live host could be read: ${row.said}`, row.status);
      }
      return refuse(`Not every live host could be read (${read.incomplete}), so nothing says each reads what this change needs. Nothing was written; try again.`, 503);
    }
    const hosts = read.hosts.filter((host) => typeof host?.name === "string");
    const silent = hosts.filter((host) => wanted.some(([field]) => host[field] === undefined || host[field] === null || host[field] === ""));
    const older = hosts.filter((host) => !silent.includes(host) && wanted.some(([field, version]) => !(Number.isSafeInteger(Number(host[field])) && Number(host[field]) >= version)));
    if (silent.length > 0 || older.length > 0) {
      const what = wanted.map(([field, version]) => `${field === "triggersVersion" ? "the triggers file" : "the job data"} at version ${version}`).join(" and ");
      const parts = [older.length ? `${hostsNamed(older.map((host) => host.name))} ${older.length === 1 ? "reads" : "read"} less, and would hold every job this file touches` : "", silent.length ? `${hostsNamed(silent.map((host) => host.name))} ${silent.length === 1 ? "publishes" : "publish"} no version, and would drop what ${silent.length === 1 ? "it does" : "they do"} not know, which can run a job wider on a clean record` : ""].filter(Boolean);
      return refuse(`This change needs ${what}. ${parts.join("; ")}. Upgrade ${silent.length + older.length === 1 ? "that host" : "those hosts"} first.`, 409);
    }
    return { hosts: hosts.map((host) => host.name) };
  }

  /** The jobs in line this file would refuse, on the proposed entry. A slow queue costs the sentence, never the preview. */
  async function jobsRefused(index, dry) {
    let timer;
    try {
      const late = new Promise((resolve) => {
        timer = setTimeout(resolve, jobsReadMs, { rows: [], incomplete: true });
      });
      return (await Promise.race([Promise.resolve().then(() => readSkew(index, dry)), late])) ?? { rows: [], incomplete: true };
    } catch {
      return { rows: [], incomplete: true };
    } finally {
      clearTimeout(timer);
    }
  }

  /**
   * The open questions this trigger asked that the change withdraws (issue #1140): the question check withdraws an open
   * question, with a comment on its item, once the trigger's question digest (`entryQuestionDigest`, of the entry as the
   * loader keeps it: event type, forge, flow and ask mode) is no longer the one it was asked under. Only one the file as it
   * stands keeps is this change's to withdraw; one it already refuses is withdrawn whatever this change says. Null where
   * the change moves no digest, `{ count, complete }` from `readQuestionsAsked`, or `{ unreachable: true }` where the file
   * or the store could not say. A slow read costs the sentence, never the preview.
   */
  async function questionsWithdrawn(judged) {
    const digestOf = (text) => entryQuestionDigest(asWritten(parseTriggers(text, paths.triggersPath, triggersTables)[judged.body.index]));
    let live;
    let next;
    try {
      live = digestOf(judged.beforeText);
      next = digestOf(judged.afterText);
    } catch {
      return judged.wasRun?.awaitInput === true ? { unreachable: true } : null;
    }
    if (live === null || live === next) return null;
    let timer;
    try {
      const late = new Promise((resolve) => {
        timer = setTimeout(resolve, jobsReadMs, { unreachable: true });
      });
      const read = await Promise.race([Promise.resolve().then(() => readQuestionsAsked(judged.body.index, live)), late]);
      return Number.isSafeInteger(read?.count) && read.count >= 0 ? { count: read.count, complete: read.complete === true } : { unreachable: true };
    } catch {
      return { unreachable: true };
    } finally {
      clearTimeout(timer);
    }
  }

  /**
   * The sentence for `questionsWithdrawn`: none where nothing is withdrawn, a count (a floor where the read was cut), or
   * that it is not known. Never a count of none for a read that did not finish.
   */
  function questionLines(read) {
    if (read === null || (read.complete && read.count === 0)) return [];
    if (read.unreachable) return ["The open questions could not be read, so whether this change withdraws any that this trigger asked is not known: any it does is withdrawn at its next check, with a comment on its item."];
    if (read.count === 0) return ["Not every open question could be read, so this change may withdraw some that this trigger asked: any it does is withdrawn at its next check, with a comment on its item."];
    return [`This change withdraws ${read.complete ? "" : "at least "}${read.count} open question${read.count === 1 ? "" : "s"} this trigger asked, ${read.count === 1 ? "at its next check" : "each at its next check"}; each item gets a comment saying so.`];
  }

  /**
   * The parked approvals of this trigger that the change cancels (issue #1141): a reply to a parked request, or the sweep
   * at its deadline, checks the request's initiating job against the live entry (`approvalConfigDigest`: its gates, their
   * deadline and raise, and its job cap), and cancels one whose policy changed. Only a gated trigger whose digest the
   * change moves has any this change cancels; one the file as it stands already cancels is not this change's. Null where
   * nothing can be cancelled, `{ count, complete }` from `readParkedApprovals`, or `{ unreachable: true }`. A slow read
   * costs the sentence, never the preview.
   */
  async function approvalsCancelled(judged) {
    if (!Array.isArray(judged.wasRun?.gates) || approvalConfigDigest(judged.wasRun) === approvalConfigDigest(judged.nextRun ?? {})) return null;
    let timer;
    try {
      const late = new Promise((resolve) => {
        timer = setTimeout(resolve, jobsReadMs, { unreachable: true });
      });
      const read = await Promise.race([Promise.resolve().then(() => readParkedApprovals(judged.body.index, judged.dry)), late]);
      return Number.isSafeInteger(read?.count) && read.count >= 0 ? { count: read.count, complete: read.complete === true, kept: read.kept === true } : { unreachable: true };
    } catch {
      return { unreachable: true };
    } finally {
      clearTimeout(timer);
    }
  }

  /**
   * The sentence for `approvalsCancelled`, `questionLines`' rule: a count, a floor, or that it is not known. A trigger whose
   * approvals carry no deadline is counted off the parked runs the console read (`kept`), which never list them all: the
   * sentence says which ones it counted, and that one parked before them goes the same way.
   */
  function approvalLines(read) {
    if (read === null || (read.complete && read.count === 0)) return [];
    if (read.unreachable) return ["The parked approvals could not be read, so whether this change cancels any of this trigger's is not known: any it does is cancelled when it is answered or reaches its deadline."];
    if (read.kept) {
      const unseen = "Its approvals have no deadline, so any parked under its current policy before those runs is not seen here, and this change cancels it when it is answered.";
      if (read.count === 0) return [`The parked runs this console read name no parked approval of this trigger that this change cancels. ${unseen}`];
      return [`This change cancels at least ${read.count} parked approval${read.count === 1 ? "" : "s"} of this trigger, ${read.count === 1 ? "when it is" : "each when"} answered: the ones the parked runs this console read name. ${unseen}`];
    }
    if (read.count === 0) return ["Not every parked approval could be read, so this change may cancel some of this trigger's: any it does is cancelled when it is answered or reaches its deadline."];
    const n = `${read.complete ? "" : "at least "}${read.count}`;
    return [read.count === 1 ? `This change cancels ${n} parked approval of this trigger when it is answered or reaches its deadline.` : `This change cancels ${n} parked approvals of this trigger, each when it is answered or reaches its deadline.`];
  }

  /** The tool names this trigger's runs show, or null where that cannot be said. A slow read costs the confirmation, never the preview. */
  async function runTools(index) {
    let timer;
    try {
      const late = new Promise((resolve) => {
        timer = setTimeout(resolve, jobsReadMs, null);
      });
      return toolNamesOfRuns(await Promise.race([Promise.resolve().then(() => readRunRecords(index)), late]));
    } catch {
      return null;
    } finally {
      clearTimeout(timer);
    }
  }

  /**
   * The jobs in line this file refuses, in one sentence whichever check refuses each (`readTriggerSkew`): a row with a `reason`
   * is another of the worker's checks that read the file (issues #1078, #1140 and #1141), named by the worker's own reason
   * and why, in the words the trigger page uses for the same row (`refusedJobWords`, issue #1135). `skews`, `pools`, `questions`, `approvals`, `once`, `merges` and `privates` say which
   * refusals a job of this trigger can meet, for the sentence over a line not read whole: a schedule's jobs carry no index
   * the skew check compares, and each other check refuses only a trigger's job that carries what it reads, before or after
   * the change: a pool, a question asked in fresh mode (a continuation), gates, a one-shot, merge permission, private
   * endpoints.
   */
  function skewLines({ rows = [], incomplete = false }, { skews = true, pools = false, questions = false, approvals = false, once = false, merges = false, privates = false } = {}) {
    const lines = [];
    if (rows.length > 0) {
      const said = rows.slice(0, SKEW_NAMED_MAX).map((row) => `${row.jobId} ${refusedJobWords(row)}`);
      const more = rows.length - said.length;
      // Names, and no way out: a job a `/command` queued is not re-run from the console, so no instruction here holds of them all.
      lines.push(`With this change, a host reading this file refuses ${rows.length} of this trigger's jobs in line, before ${rows.length === 1 ? "it spends" : "they spend"}: ${said.join(", ")}${more > 0 ? ` and ${more} more` : ""}.`);
    }
    const reasons = [...(skews ? ["trigger-skew"] : []), ...(pools ? ["model-selection-policy-changed"] : []), ...(questions ? ["question-policy-changed"] : []), ...(approvals ? ["approval-policy-changed"] : []), ...(once ? ["once-already-spent"] : []), ...(merges ? ["merge-policy-changed"] : []), ...(privates ? ["private-endpoint-withdrawn"] : [])];
    const either = reasons.length < 2 ? reasons.join("") : `${reasons.slice(0, -1).join(", ")} or ${reasons.at(-1)}`;
    if (incomplete && reasons.length > 0) lines.push(`The jobs in line could not all be read, so any of them may also be refused as ${either}.`);
    return lines;
  }

  async function preview(body, ctx) {
    if (!authority(ctx)) return denied;
    const judged = await judge(body);
    if (judged.refusal || judged.unchanged) return judged;
    const gate = await versionGate(judged.need);
    if (gate.refusal) return gate;
    const { row, changes, unjudged, thin } = judged;
    // What applies on each side, the deployment's turns where the entry sets none: taking an automation's own number out under a
    // deployment of No limit lifts its limit as surely as the word does.
    const limitsMoved = changes.some((change) => change.key === "maxTurns" || change.key === "maxCostUsd");
    const liftFacts = limitsMoved ? limitFacts({ paths, readHostEnv, fs }) : null;
    const turnsOf = (run) => run?.maxTurns ?? liftFacts?.deploymentTurns;
    const liftsTurns = limitsMoved && isNoLimit(turnsOf(judged.nextRun)) && !isNoLimit(turnsOf(judged.wasRun));
    const liftsDollars = limitsMoved && isNoLimit(judged.nextRun?.maxCostUsd) && !isNoLimit(judged.wasRun?.maxCostUsd);
    let { undo, inverse } = judged;
    const added = changes.flatMap((change) => change.addedServers ?? []);
    // `forge` is the job's own forge and its own token (DES-FORGE-MCP), in no overlay, so no host lacks it and no host publishes it.
    const servers = added.filter((name) => name !== "forge");
    const flowChange = changes.some((change) => change.key === "flow");
    const excludedChange = changes.some((change) => change.key === "excludeExtensions");
    const excludedNow = judged.nextRun?.excludeExtensions ?? [];
    const leaving = excludedChange ? delta(judged.wasRun?.excludeExtensions, excludedNow) : { added: [], removed: [] };
    let hosts = [];
    let hostsUnread = false;
    if (servers.length > 0 || flowChange || excludedChange) {
      try {
        const read = await readHostLoads();
        hosts = read?.hosts ?? [];
        // No row for a read that failed is no statement about any host, and "no host has published" would be one.
        hostsUnread = !read || read.unreachable === true;
      } catch {
        hostsUnread = true;
      }
    }
    const reach = [...servers.map((name) => serverReach(name, hosts)), ...(added.includes("forge") ? ["the job's own forge server"] : [])];
    // True of every shape, so no branch has to know what else this preview says: a warning, a model, a cap or a host may stop a job
    // at pickup, and one that gets past them all connects. REJECTED: leaving "connect" out where a warning stands, which one source
    // of warnings could not know about another's.
    const said = changes.map((change) => (change.addedServers?.length > 0 ? { ...change, widening: `This widens what its jobs reach: a job that reaches its container connects to ${listed(reach)}.` } : change));
    const lacking = flowChange ? hostsWithoutFlow(judged.body.flow, hosts, judged.nextRun?.packages !== false, excludedNow) : [];
    // A name read against the live hosts where this change read them, and it reads them whenever it adds a name: it then needs version 2. A live host with no record of its own cannot say.
    const hostRows = gate.hosts === null ? hosts : gate.hosts.map((name) => hosts.find((host) => host?.name === name) ?? { name, state: "unknown" });
    const noHost = namesOnNoHost(leaving.added, hostRows);
    if (noHost.refused.length > 0) return refuse(onNoHostRefusal(noHost.refused));
    // Undo is a change like any other, so one that would be refused is no button: `judge`'s rule for the rest.
    const backOnNoHost = namesOnNoHost(leaving.removed, hostRows).refused;
    if (inverse !== null && backOnNoHost.length > 0) {
      inverse = null;
      undo = `Edit ${row} back by hand: this page would refuse what it said before. ${onNoHostRefusal(backOnNoHost)}`;
    }
    const unknownHosts = hostRows.filter((host) => !answersForExtensions(host)).map((host) => host.name);
    const leavingStaged = leaving.added.filter((name) => hosts.some((host) => host?.state === "current" && (host.packages ?? []).some((pkg) => pkg?.name === name)));
    const exclusionWords = [];
    if (noHost.unknown.length > 0) {
      if (hostsUnread) exclusionWords.push(`What the hosts published could not be read, so which of them hold ${listed(noHost.unknown)} is unknown.`);
      // The publications are not nothing: the card's rows read them, and a stopped host's can be in date. They are only not a running host's word for today.
      else if (hostRows.length === 0) exclusionWords.push(`No host is live right now, so no running host says whether it holds ${listed(noHost.unknown)}; the card's rows read what each one last published.`);
      else exclusionWords.push(`No host that can say holds ${listed(noHost.unknown)}, and ${hostsNamed(unknownHosts)} ${unknownHosts.length === 1 ? "reads" : "read"} unknown. A name no host holds leaves nothing out, so check it.`);
    }
    if (judged.nextRun?.packages !== false && typeof judged.nextRun?.flow === "string") {
      for (const [pkg, names] of hostsLosingFlow({ index: judged.body.index, flow: judged.nextRun.flow, names: leaving.added, hosts })) exclusionWords.push(`As doctor last read it, ${hostsNamed(names)} ${names.length === 1 ? "finds" : "find"} ${judged.nextRun.flow} in ${pkg}, which this change leaves out. A job there runs without its flow unless something else it loads holds it, such as its repository.`);
    }
    // Only where this change is what starts asking it of the image: a job that already carried either list met this already.
    if (needsLoadExclusions(judged.nextRun) && !needsLoadExclusions(judged.wasRun)) exclusionWords.push("A job of this trigger on an image whose dev.pi-dispatch.capabilities label does not list loadExclusions is refused as job-image-load-exclusions-unsupported, before it spends. The Image row says which image each host runs.");
    for (const name of leaving.added.filter(isSubscriptionAdapter)) exclusionWords.push(`${name} is a subscription connection's adapter, so a job on that connection is refused as auth-adapter-disabled, before it spends.`);
    // Only a schedule runs a canary (`canaryTriggers`), and only a name some host stages is a canary's package. One in line already carries no such key, and is not refused for it.
    if (judged.type === "cron") for (const name of leavingStaged) exclusionWords.push(`A package canary of ${name} run as this trigger from now on is refused as package-canary-excluded, before it spends.`);
    const toolsMoved = changes.some((change) => ["excludeExtensionTools", "excludeExtensions", "packages"].includes(change.key));
    const addsTools = delta(judged.wasRun?.excludeExtensionTools, judged.nextRun?.excludeExtensionTools).added.length > 0;
    const toolLines = toolsMoved ? extensionToolLines({ was: judged.wasRun, now: judged.nextRun, seen: addsTools ? await runTools(judged.body.index) : null }) : [];
    // Issue #1309: a job cap caps the follow-ups too, where they name none of their own, and nobody asks for those one by one.
    const followed = (run) => followUpSettingsOf(normalizeTriggerForDisplay({ on: { type: judged.type }, run: run ?? {} }));
    const [hadFollowUps, hasFollowUps] = [followed(judged.wasRun), followed(judged.nextRun)];
    const followUpCap = followUpCapText(hadFollowUps, hasFollowUps);
    const warnings = [
      ...judged.warnings,
      ...(followUpCap === null ? [] : [followUpCap]),
      ...exclusionWords,
      ...toolLines,
      // No list of where else a job looks: a row can withhold the staged packages, and a sentence naming them would offer what it does not load.
      ...(lacking.length > 0 ? [`${hostsNamed(lacking)} ${lacking.length === 1 ? "has" : "have"} no skill named ${judged.body.flow} in ${lacking.length === 1 ? "its" : "their"} overlay. A job there runs without its flow unless something else it loads holds it, such as its repository.`] : []),
      ...(flowChange && hostsUnread ? [`What the hosts published could not be read, so which of them have ${judged.body.flow} is unknown.`] : []),
    ];
    // A schedule's and a watch rule's jobs carry no matched index, so the skew check has nothing to compare them with: it answers
    // `ok` for every one (`makeCheckWaitSkew`). A schedule's jobs with a pool are the pool check's all the same (issue #1078): it
    // finds their entry by the schedule's id, and refuses one whose pool this change no longer holds or allows. So a schedule
    // with a pool before or after the change reads its jobs in line, and any other schedule or watch rule reads nothing and has
    // nothing to say about what could not be read.
    const pools = Boolean(judged.wasRun?.modelSelection || judged.nextRun?.modelSelection);
    const skews = judged.type !== "cron" && judged.type !== "watch";
    const noSkew = !skews && !(judged.type === "cron" && pools);
    // Three independent reads, each bounded by `jobsReadMs` of its own, at once: the jobs in line, the open questions the
    // change withdraws (issue #1140) and the parked approvals it cancels (issue #1141).
    const [skew, withdrawn, cancelled] = await Promise.all([noSkew ? { rows: [], incomplete: false } : jobsRefused(judged.body.index, judged.dry), questionsWithdrawn(judged), approvalsCancelled(judged)]);
    // Issue #1140: only a question asked in fresh mode queues a continuation, the job the question check refuses for the file.
    const questions = isFreshAskRun(judged.wasRun) || isFreshAskRun(judged.nextRun);
    // Issue #1141: the checks that read what only some triggers declare, each named where this one does before or after.
    const beforeOrAfter = (test) => test(judged.wasRun ?? {}) || test(judged.nextRun ?? {});
    const readBy = { approvals: beforeOrAfter((run) => Array.isArray(run.gates)), once: judged.once, merges: beforeOrAfter((run) => run.mayMerge === true), privates: beforeOrAfter((run) => Array.isArray(run.privateEndpoints) && run.privateEndpoints.length > 0) };
    const sizeMoves = changes.some((change) => TRIGGER_SIZE_FIELDS.includes(change.key));
    const onlySize = sizeMoves && changes.every((change) => TRIGGER_SIZE_FIELDS.includes(change.key));
    const lines = [
      ...said.flatMap((change) => [change.line, ...(change.takes ? [change.takes] : []), ...(change.widening ? [change.widening] : [])]),
      // Issue #1456: a change that lifts a limit says what still stops a run (the card's No limit, in the Confirm).
      ...noLimitConfirmLines({ turns: liftsTurns, dollars: liftsDollars, facts: liftFacts ?? {}, own: judged.nextRun ?? {} }),
      ...(liftsTurns || liftsDollars ? [NO_LIMIT_AGENT_LINE] : []),
      ...(judged.keepsLayout ? [] : ["This file is not in the writer's layout, so this write also rewrites all of it: spacing and line breaks move in lines this change does not touch, and what each key says does not. Undo puts the values back, not that layout."]),
      ...warnings,
      ...thin,
      // Each of these is about when this file's change takes effect, and each holds of a fleet where hosts keep their own copy
      // (docs/multi-host.md, trap 2: syncing the file is the operator's). "New deliveries use this" did not: this host's file is
      // all this page writes, and a receiver in compose's single-file mount reads it only at its restart.
      ...(onlySize ? [] : ["The services reading this file use it from their next reload, for the jobs they queue after that."]),
      // Issue #1610: a job's size is the one field the worker reads at pickup, so the sentences on either side do not hold for it.
      ...(sizeMoves ? [SIZE_IN_LINE_WORDS] : []),
      ...(onlySize ? [] : [sizeMoves ? `Apart from its size, a job already in line keeps what it was queued with and runs without this change${noSkew ? "" : ", unless it is named below as refused"}. A running job is not touched.` : noSkew ? "A job already in line keeps what it was queued with and runs without this change. A running job is not touched." : "A job already in line keeps what it was queued with and runs without this change, unless it is named below as refused. A running job is not touched."]),
      ...(judged.wasRun?.modelSelection || judged.nextRun?.modelSelection ? ["Random jobs recheck this trigger's current pool and allowed-model list before starting. A changed pool or a candidate no longer allowed refuses the old queued policy."] : []),
      "A host with its own copy of this file keeps what it has until that copy changes.",
      ...(judged.type === "cron" ? ["While hosts' copies differ on a schedule, no host installs a change to one, so this one moves when they agree."] : []),
      ...skewLines(skew, { skews, pools, questions, ...readBy }),
      ...questionLines(withdrawn),
      ...approvalLines(cancelled),
      ...(judged.need.triggersVersion > judged.fileVersion ? [`Stamps the file version ${judged.need.triggersVersion}: a host from before 5.0.0 ignores that and runs this trigger's jobs wider, and a later host that reads less waits on every trigger's jobs.`] : []),
      ...(judged.need.triggersVersion < judged.fileVersion ? [`The file no longer needs version ${judged.fileVersion}, so this write takes the stamp off.`] : []),
      // The one stamp no line above speaks of: a `"version": 1`, or one the loader cannot read, which a file needing no more than version 1 is written without.
      ...(judged.need.triggersVersion === 1 && judged.fileVersion === 1 && judged.stamped ? ["This write also takes the file's \"version\" line off: a file that needs no more than version 1 is written without one."] : []),
      ...(judged.need.triggersVersion > 1 && judged.need.triggersVersion === judged.fileVersion ? [`The file stays at version ${judged.fileVersion}.`] : []),
      ...(gate.hosts === null ? [] : [gate.hosts.length > 0 ? `${hostsNamed(gate.hosts)} ${gate.hosts.length === 1 ? "reads" : "each read"} what this change needs.` : "No host is live right now, so no host's release could be checked."]),
      ...servers.map((name) => `A job on a host without ${name}, or with it off, is refused as mcp-server-unknown, before it spends; a host with no overlay or no mcp.json refuses it as mcp-config-invalid.${hosts.length > 0 ? ` ${serverHosts(name, hosts)}.` : hostsUnread ? " What the hosts published could not be read, so which of them have it is unknown." : " No host has published which servers it has."}`),
      ...(unjudged.length > 0 ? [`The first call on ${listed(unjudged)} could not be bounded here.`] : []),
      `Written to ${basename(paths.triggersPath)} on this host and audited as trigger-edit, by ${typeof ctx.name === "string" && ctx.name !== "" ? ctx.name : "the operator"} at the console.`,
    ];
    return {
      target: paths.triggersPath,
      expect: judged.expect,
      beforeText: judged.beforeText,
      afterText: judged.afterText,
      summary: [`Change ${row}`, ...lines],
      // Issue #1456: a change that lifts a limit is confirmed with the yellow Confirm, as a paid act is.
      ...(liftsTurns || liftsDollars ? { widens: true } : {}),
      // Issue #1309: where this cap lets follow-ups start that none of its tasks got, the action names their cost behind a paid Confirm.
      plan: { index: judged.body.index, row, ...(followUpCapStarts(hadFollowUps, hasFollowUps) ? { follows: hasFollowUps } : {}), changes: said.map(({ key, line, widening }) => ({ key, line, ...(widening ? { widening } : {}) })), warnings, skew: { rows: skew.rows ?? [], incomplete: skew.incomplete === true }, need: judged.need, undo, inverse },
      payload: { body: structuredClone(judged.body) },
      // The file's, for the audit row (INT-CONSOLE-AUDIT-LOG): not `triggerEntryDigest`, which is one entry's.
      beforeDigest: sha(judged.beforeText),
      afterDigest: sha(judged.afterText),
    };
  }

  async function apply(entry, ctx) {
    if (!authority(ctx)) return { invalid: denied.refusal };
    if (!entry?.payload?.body) return { invalid: "This confirmation holds no change; preview it again." };
    const judged = await judge(entry.payload.body);
    if (judged.refusal) return { invalid: judged.refusal };
    if (judged.unchanged) return { invalid: judged.unchanged };
    const gate = await versionGate(judged.need);
    if (gate.refusal) return { invalid: gate.refusal };
    // The preview's snapshot, not this judgement's: `expect` is what says nothing moved between the two.
    return writeTriggers({ triggersPath: paths.triggersPath, mutate: judged.mutate, expect: Array.isArray(entry.expect) ? entry.expect : judged.expect, fs, now, ...triggersTables });
  }

  // ---- New automation (issue #1359, the WorkAutomationEdit card) ------------------------------------------------------------

  /**
   * A person's new automation: the form's fields, which the add tool's own planner judges and builds (`planTriggerAdd`, so a form and
   * a tool make one shape of entry), with what only a person sets on top (its name, its dollar limits, No limit); or a whole entry
   * pasted as JSON, a Delete's lines among them, which the file's own loader judges. Either way the file's funnel has the last word,
   * dry-run first, then the Edit tab's own judgements of the whole entry, since every key of a new one is new: the venue, the cap
   * against the deployment's and each model's first call (`judgeModels`), its servers (`judgeMcp`) and, at the preview and the
   * apply, each live host against what the file then needs (`versionGate`). The preview says each part in words, what it widens on
   * its own line, and that Undo deletes it again.
   *
   * Pasted lines are written with `secretBundle: false` unless they name the key, as the form's entry is: a paste is no way round
   * the add's opt-out. Lines that name it `true` say so as a widening of their own.
   */
  async function judgeAdd(rawBody) {
    if (!plain(rawBody)) return refuse("The new automation must be an object of its fields.");
    if (!paths?.triggersPath) return refuse("This console does not name its triggers file.", 409);
    const expect = writeInputs({ paths: [paths.triggersPath], fs });
    let doc;
    let beforeText;
    try {
      beforeText = fs.readFileSync(paths.triggersPath, "utf8");
      doc = JSON.parse(beforeText);
    } catch (error) {
      // No file yet is a first automation: the funnel writes it.
      if (error?.code !== "ENOENT") return unreadableFile();
      beforeText = null;
      doc = { triggers: [] };
    }
    const newer = triggersFileVersionProblem(doc, { supported: triggersTables.supported });
    if (newer?.newer) return refuse(`${newer.message}, so nothing was written; add it with that release.`, 409);
    let entry;
    let pasted = false;
    if (rawBody.entry !== undefined) {
      // Lines copied back, a Delete's or the file's: one entry, as the file holds it.
      const given = rawBody.entry;
      if (!plain(given) || !plain(given.on) || !plain(given.run)) return refuse("Refused: paste one automation, as its lines in the file: an object with \"on\" and \"run\"", 400, null, "entry");
      entry = structuredClone(given);
      // Never on one that starts no run (issue #1581, `run.main.proof: "checks"`): it holds no keys, and the file refuses the field there.
      if (entry.run.secretBundle === undefined && !(entry.on.type === "after_merge" && entry.run.main?.proof === "checks")) entry.run.secretBundle = false;
      pasted = true;
      // The venue, as the form's is judged (`planTriggerAdd`): one this deployment does not bless, or a recovery where it cannot run.
      if (entry.run.backend !== undefined) {
        const venue = typeof entry.run.backend === "string" && entry.run.backend.trim() !== "" ? backendRefusal(entry.run.backend.trim(), env) : "run.backend must be a venue's name";
        if (venue !== null) return refuse(hostless(venue), 400, null, "entry");
      }
      const recoverVenue = recoverVenueRefusal({ recover: entry.run.recover, backend: typeof entry.run.backend === "string" ? entry.run.backend.trim() : undefined, env });
      if (recoverVenue !== null) return refuse(hostless(recoverVenue), 400, null, "entry");
    } else {
      const fields = plain(rawBody.trigger) ? { ...rawBody.trigger } : null;
      if (fields === null) return refuse("The new automation's fields are missing; fill the form again.");
      const person = {};
      for (const key of ["name", "maxCostUsd", "maxSubscriptionUsd", "maxCostUsdNone", "maxTurnsNone", "reviewOn", "reviewFlow", "reviewMaxCostUsd", "roundsOn", "rounds", "asksOn", "pauseHours", "locks", "giveBack"]) {
        if (fields[key] !== undefined) person[key] = fields[key];
        delete fields[key];
      }
      if (person.maxTurnsNone === true) fields.maxTurns = "none";
      if (fields.maxTurns !== undefined && !isTurnLimit(fields.maxTurns)) return refuse(TURNS_REFUSED, 400, null, "maxTurns");
      const planned = planTriggerAdd({ params: fields, paths, env, tool: "this form", surface: "console", fs });
      if (planned.refusal) return refuse(hostless(planned.refusal), 400, null, fieldOfAdd(planned.refusal));
      const { on, run } = planned.plan.entry;
      const name = typeof person.name === "string" && person.name.trim() !== "" ? person.name.trim() : null;
      if (name !== null && automationNameProblem(name) !== null) return refuse(`Refused: its name ${automationNameProblem(name)}`, 400, null, "name");
      const amount = (value) => (typeof value === "string" ? value.trim().replace(/^\$/, "") : value);
      const cap = person.maxCostUsdNone === true ? "none" : amount(person.maxCostUsd);
      const plan = amount(person.maxSubscriptionUsd);
      // Issue #1310: its own review, a person's, switched on Its chain with its skill and what one may cost; the loader judges it.
      const reviewCap = amount(person.reviewMaxCostUsd);
      const review = person.reviewOn === true ? { flow: typeof person.reviewFlow === "string" ? person.reviewFlow.trim() : person.reviewFlow, ...(reviewCap === undefined || reviewCap === "" ? {} : { maxCostUsd: reviewCap }) } : undefined;
      // Issue #1568: how many rounds a task gets, a person's, which its runs keep their session for. Three is what no word means.
      const rounds = person.roundsOn === true ? person.rounds ?? FOLLOW_UP_TRIES : null;
      if (rounds !== null && fields.kind !== "label") return refuse("Rounds go with a label automation: only its runs open a pull request that goes back to pi. Switch Repair off, or start it with a label.", 400, null, "rounds");
      if (rounds !== null && (!Number.isSafeInteger(rounds) || rounds < 1 || rounds > FOLLOW_UP_TRIES_MAX)) return refuse(`Rounds a task must be 1 to ${FOLLOW_UP_TRIES_MAX}`, 400, null, "rounds");
      // Issue #1567: whether it may stop and ask, how long its sandbox then waits, and its locks with which are given back meanwhile.
      if (person.pauseHours !== undefined && person.asksOn !== true) return refuse("A sandbox waits only where pi may ask. Switch Stop and ask a person on, or leave the hours empty.", 400, null, "pauseHours");
      const named = Array.isArray(person.locks) && person.locks.length > 0 ? person.locks : null;
      const gives = Array.isArray(person.giveBack) && person.giveBack.length > 0 ? person.giveBack : undefined;
      const locks = named === null ? (gives === undefined ? undefined : null) : locksWritten(named, gives, undefined);
      if (locks === null) return refuse("Given back while it waits names a lock that is not one of its locks.", 400, null, "giveBack");
      const waits = { ...(person.asksOn === true ? { awaitInput: true } : {}), ...(person.pauseHours === undefined ? {} : { pauseHours: person.pauseHours }), ...(locks === undefined ? {} : { locks }) };
      entry = { ...(name === null ? {} : { name }), on, run: { ...run, ...waits, ...(cap === undefined || cap === "" ? {} : { maxCostUsd: cap }), ...(plan === undefined || plan === "" ? {} : { maxSubscriptionUsd: plan }), ...(review === undefined ? {} : { review }), ...(rounds === null ? {} : { resume: true, ...(rounds === FOLLOW_UP_TRIES ? {} : { followUp: { maxTries: rounds } }) }) } };
    }
    // The box a refusal stands under: the one the lines came from, else the field it names.
    const under = (field) => (pasted ? "entry" : field);
    const index = Array.isArray(doc?.triggers) ? doc.triggers.length : 0;
    const dry = dryRunFs(fs);
    let result;
    try {
      result = writeTriggers({ triggersPath: paths.triggersPath, mutate: (list) => [...list, entry], expect, fs: dry, now, ...triggersTables });
    } catch (error) {
      return refuse(`the new automation could not be checked (${typeof error?.code === "string" ? error.code : "error"}); nothing was changed`);
    }
    if (result?.unreadable) return unreadableFile();
    if (result?.invalid) return refuse(`Refused: ${hostless(result.invalid)}`, result.newer ? 409 : 400, null, under(fieldOfAdd(result.invalid)));
    const afterText = dry.files.get(paths.triggersPath);
    const afterDoc = JSON.parse(afterText);
    const written = afterDoc.triggers[index];
    // Its `run` as the loader keeps it, which is what a job gets.
    let loaded;
    try {
      loaded = asWritten(parseTriggers(afterText, paths.triggersPath, triggersTables)[index])?.run ?? written.run;
    } catch {
      loaded = written.run;
    }
    const limits = limitFacts({ paths, readHostEnv, fs });
    // No cap of its own, none of the deployment's, and a dollar row that would hold one (issue #1456): every job it reaches is refused.
    if (isNoLimit(written.run.maxCostUsd) && limits.capUsd === null && limits.dollarRows > 0) return refuse(NO_LIMIT_WORDS.noCapWindow, 400, null, under("maxCostUsd"));
    const facts = modelFacts({ paths, readHostEnv, fs });
    if (facts.refusal) return facts;
    const models = await judgeModels({ entry: written, text: afterText, facts, touched: MODEL_OR_CAP });
    if (models.refusal) return { ...models, field: under(models.field ?? "model") };
    const servers = judgeMcp({ was: {}, run: loaded, entry: written, text: afterText, facts });
    if (servers.refusal) return { ...servers, field: "entry" };
    const need = {
      triggersVersion: Number.isSafeInteger(afterDoc.version) ? afterDoc.version : 1,
      jobDataVersion: entriesAsWritten(parseTriggers(afterText, paths.triggersPath, triggersTables)).reduce((most, trigger) => Math.max(most, triggerJobDataVersion(trigger?.run, jobDataTables)), 1),
    };
    return {
      entry: written,
      index,
      pasted,
      expect,
      beforeText: beforeText ?? "",
      afterText,
      need,
      fileVersion: Number.isSafeInteger(doc.version) ? doc.version : 1,
      limits,
      warnings: [...(facts.note ? [facts.note] : []), ...models.warnings, ...servers.warnings],
      unjudged: models.unjudged,
      thin: models.thin,
    };
  }

  async function previewAdd(body, ctx) {
    if (!authority(ctx)) return denied;
    const judged = await judgeAdd(body);
    if (judged.refusal) return judged;
    const gate = await versionGate(judged.need);
    if (gate.refusal) return gate;
    const { entry, index, pasted, limits } = judged;
    const row = triggerRowName(entry, index, "console");
    const run = entry.run;
    const capWords = isNoLimit(run.maxCostUsd) ? `no limit of its own${limits.capUsd ? `: the deployment's $${limits.capUsd} a run still applies` : ""}` : run.maxCostUsd !== undefined ? `up to ${dollars(run.maxCostUsd)} with an API key, held before it starts` : limits.capUsd ? `up to the deployment's $${limits.capUsd} with an API key, held before it starts` : "any amount with an API key: neither it nor the deployment sets a cap for one run";
    // Its turns against the deployment's, as the Edit tab says a change of them (`changeWords`): a higher number or none is a widening.
    const turns = run.maxTurns === undefined ? null : changeWords("maxTurns", undefined, run.maxTurns, limits);
    const lifts = { turns: isNoLimit(run.maxTurns), dollars: isNoLimit(run.maxCostUsd) };
    // What a pasted entry carries that only a person sets, each a grant or a widening, said on a line of its own.
    const grants = pasted ? PERSON_GRANT_KEYS.filter((key) => run[key] !== undefined) : [];
    const lines = [
      `1 automation added, as row ${index + 1}: ${startsWords(entry)}. Nothing else in the file changes.`,
      `Each run may cost ${capWords}; on a plan, no dollars${run.maxSubscriptionUsd === undefined ? "" : `, up to ${dollars(run.maxSubscriptionUsd)} at list price`}.`,
      ...(entry.on?.type === "after_merge" && entry.off !== true ? [...(run.main?.proof === "checks" ? [] : [MAIN_TESTS_START]), ...(run.main?.fix === undefined ? [] : [mainFixStarts(run.main.fix)])] : []),
      ...(turns?.widening ? [turns.widening] : []),
      ...(lifts.dollars ? ["This widens what a run may spend: no dollar cap of its own."] : []),
      // Issue #1310: its own review, said with what each may cost, and as the widening it is: a paid run on each head nobody asks for.
      ...(run.review !== null && typeof run.review === "object" && !pasted ? [`After its checks pass, a second agent reviews each head of its pull requests: the skill ${run.review.flow}, up to ${run.review.maxCostUsd !== undefined ? dollars(run.review.maxCostUsd) : run.maxCostUsd !== undefined && !isNoLimit(run.maxCostUsd) ? dollars(run.maxCostUsd) : "the deployment's cap"} each, held before it starts. It posts no comment on the pull request, and what it finds beside a task's Done means becomes an issue of its own, or a comment on one that is open already.`, "This widens what it may spend: a review of each head, with nobody asking."] : []),
      // Issue #1568: and its rounds, the same way: paid runs nobody asks for, how many a task gets, and that a person then ends it.
      ...(run.resume === true && !pasted ? [`A pull request of its own that goes red, stops merging${run.review === undefined ? "" : " or is rejected by its review"} goes back to pi in the same session, at most ${followUpTriesText(run.followUp?.maxTries ?? FOLLOW_UP_TRIES)}, up to ${run.maxCostUsd !== undefined && !isNoLimit(run.maxCostUsd) ? dollars(run.maxCostUsd) : limits.capUsd ? `the deployment's $${limits.capUsd}` : "any amount"} each. After that you say how the task ends.`, "This widens what it may spend: rounds that start with nobody asking."] : []),
      // Issue #1567: how long the keys of a job that asks stay in its container, and a lock another job may take meanwhile.
      ...(run.pauseHours !== undefined && !pasted ? [`A job that asks keeps its container paused for up to ${run.pauseHours} ${run.pauseHours === 1 ? "hour" : "hours"}, with the keys and secrets it was given in it. A GitHub App's token and a model relay's end as it pauses; any other goes on. Nothing runs in it meanwhile.`] : []),
      ...(locksGivenBack(run.locks).length > 0 && !pasted ? [`While it waits, another job may take ${listed(locksGivenBack(run.locks))}.`] : []),
      ...noLimitConfirmLines({ turns: lifts.turns, dollars: lifts.dollars, facts: limits, own: run }),
      ...(lifts.turns || lifts.dollars ? [NO_LIMIT_AGENT_LINE] : []),
      ...TRIGGER_SIZE_FIELDS.filter((key) => run[key] !== undefined).flatMap((key) => { const words = sizeChangeWords(key, undefined, run[key]); return [words.line, words.takes]; }),
      ...(run.recover === true ? [RECOVER_WIDENS] : []),
      ...grants.map((key) => `This widens what its jobs may do: the lines set run.${key}, which only a person sets.`),
      ...(run.secretBundle === true ? [BUNDLE_WIDENS] : run.secretBundle === false ? ["Its jobs hold no project keys: a new automation opts out of its project's bundle, and a person turns them on under Its jobs get once it is saved."] : []),
      ...judged.warnings,
      ...judged.thin,
      ...(judged.unjudged.length > 0 ? [`The first call on ${listed(judged.unjudged)} could not be bounded here.`] : []),
      ...(pasted ? ["Pasted lines make it again with a new record, at the end of the file: its row is new, and so is its address."] : []),
      ...(judged.need.triggersVersion > judged.fileVersion ? [`Stamps the file version ${judged.need.triggersVersion}: a host from before 5.0.0 ignores that and runs this automation's jobs wider, and a later host that reads less waits on every automation's jobs.`] : []),
      ...(gate.hosts === null ? [] : [gate.hosts.length > 0 ? `${hostsNamed(gate.hosts)} ${gate.hosts.length === 1 ? "reads" : "each read"} what this automation needs.` : "No host is live right now, so no host's release could be checked."]),
      "The services reading this file use it from their next reload. A host with its own copy of this file keeps what it has until that copy changes.",
      `Audited as trigger-add, with your name, and written to ${basename(paths.triggersPath)} on this host. Undo deletes it again.`,
    ];
    return {
      target: paths.triggersPath,
      expect: judged.expect,
      beforeText: judged.beforeText,
      afterText: judged.afterText,
      summary: [`Save ${automationNameProblem(entry.name) === null ? entry.name : `a new automation, row ${index + 1}`}`, ...lines],
      // Issue #1456: a new automation with a limit lifted is confirmed with the yellow Confirm, as a paid act is.
      ...(lifts.turns || lifts.dollars ? { widens: true } : {}),
      plan: { index, row, entry, pasted, undo: `Delete ${row} again`, inverse: { action: "automation-delete", body: { index, pageDigest: triggerEntryDigest(entry) } } },
      payload: { body: structuredClone(body) },
      beforeDigest: sha(judged.beforeText),
      afterDigest: sha(judged.afterText),
    };
  }

  async function applyAdd(stored, ctx) {
    if (!authority(ctx)) return { invalid: denied.refusal };
    if (!stored?.payload?.body) return { invalid: "This confirmation holds no automation; preview it again." };
    const judged = await judgeAdd(stored.payload.body);
    if (judged.refusal) return { invalid: judged.refusal };
    const gate = await versionGate(judged.need);
    if (gate.refusal) return { invalid: gate.refusal };
    // The preview's snapshot, not this judgement's: `expect` is what says nothing moved between the two.
    let row = null;
    const wrote = await writeTriggers({ triggersPath: paths.triggersPath, mutate: (list) => { row = list.length + 1; return [...list, judged.entry]; }, expect: Array.isArray(stored.expect) ? stored.expect : judged.expect, fs, now, ...triggersTables });
    // Issue #1724: the row it has now, so the page it opens on can be its own, which says how it starts.
    return wrote?.ok === true ? { ...wrote, automationRow: row } : wrote;
  }

  /** A refusal's words with this host's path to the file said as the file's name: a page never shows a host path. */
  function hostless(text) {
    const said = String(text);
    return typeof paths?.triggersPath === "string" && paths.triggersPath !== "" ? said.split(paths.triggersPath).join(basename(paths.triggersPath)) : said;
  }

  return { preview, apply, add: { preview: previewAdd, apply: applyAdd } };
}

/**
 * The `run` keys only a person sets that pasted lines may carry, each said as a widening on a line of its own: what a tool may never
 * set (`TRIGGER_RUN_PERSON_KEYS`), what the Edit tab changes (`CARD_FIELDS`) and the four the file keeps beside them. Not the skill,
 * the provider and the model, which a tool proposes too; not the dollar limits, each said on the cost line and as its own widening;
 * not `secretBundle`, which has a line of its own (`BUNDLE_WIDENS`).
 */
export const PERSON_GRANT_KEYS = Object.freeze([...new Set([...TRIGGER_RUN_PERSON_KEYS, ...CARD_FIELDS, "followUp", "quotaReserve", "planCredit", "egress", "logins", "onlyLogins"])].filter((key) => !["flow", "provider", "model", "maxCostUsd", "maxSubscriptionUsd", "secretBundle"].includes(key)));

/** The form's control for a field a refusal names in the file's words, where the two differ. */
const ADD_FIELD_OF = Object.freeze({ any: "labels", kind: "forge" });
/** The controls of New automation's form a refusal can stand under. */
const ADD_FIELDS = Object.freeze(["name", "flow", "backend", "maxTurns", "memory", "cpus", "maxCostUsd", "maxSubscriptionUsd", "labels", "phrase", "action", "reviewState", "number", "once", "id", "pattern", "folder", "task", "repository", "forge", "model", "provider", "progress", "statusComment", "steer", "recover", "rounds", "pauseHours", "locks", "giveBack"]);

/** The control a refusal of the add's planner or of the file's loader is about, by the field it names (`run.<field>`, `on.<field>` or the field's name first), else none. */
function fieldOfAdd(refusal) {
  const named = /\b(?:run|on)\.([A-Za-z]+)/.exec(refusal) ?? /^([a-z][A-Za-z]+) /.exec(refusal);
  const field = named?.[1] === undefined ? null : ADD_FIELD_OF[named[1]] ?? named[1];
  return field !== null && ADD_FIELDS.includes(field) ? field : null;
}

/** What starts an entry, in a few words, for the add's first line. */
function startsWords(entry) {
  const on = entry.on ?? {};
  const words = (list) => (Array.isArray(list) ? list.join(", ") : "");
  if (on.type === "label") return `an issue labelled ${words(on.any)} starts it`;
  if (on.type === "comment") return `a comment with ${on.phrase} starts it`;
  if (on.type === "pull_request") return `a pull request that is ${words(on.action)} starts it`;
  if (on.type === "issue") return `${on.number ? `#${on.number} closing` : "an issue closing"} starts it${on.once === true ? ", once" : ""}`;
  if (on.type === "cron") return `the schedule ${on.id} (${on.pattern}) starts it`;
  if (on.type === "after_merge") return `after a merge into the default branch of ${entry.run?.repository} that changes ${listed(on.paths ?? [])} it ${entry.run?.main?.proof === "checks" ? "reads the checks there" : "starts"}`;
  return `a ${on.type ?? "new"} event starts it`;
}
