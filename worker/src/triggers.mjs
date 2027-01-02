import { LOCAL_EVENT_ID_RE } from "./local-event-identity.mjs";
import { SELECTOR_NAME_MAX, SELECTOR_NAMES_MAX, selectorNameReadable } from "./deferred-start.mjs";
import { secretFileNameAllowed, secretFileNamesDistinct } from "./secret-file-names.mjs";
import { MODEL_ENDPOINT_ID_RE } from "./model-endpoints.mjs";
import { ARCH_LABELS, REQUIRES_MAX, isRequirableLabel } from "./capabilities.mjs";
import { TRIGGER_SIZE_FIELDS, triggerSizeOf } from "./trigger-size.mjs";
import { LOCKS_MAX, LOCK_NAME_RE } from "./named-locks.mjs";
import { FORK_THINKING_LEVELS } from "./fork-job.mjs";
import { validateAnswerRules, validateStandingAnswers } from "./answerer.mjs";
import { KNOWLEDGE_FIELDS } from "./knowledge.mjs";
import { validateZeroTouchConfig } from "./question-groups.mjs";
// Issue #1136: the residents block's own shape, from its module; the keys it declares are judged here, by `run.secrets`' code.
import { isResidentsNearMiss, residentsBlockVersion, validateResidents } from "./residents.mjs";
// Issue #1097: the dispatchers block, its shape in its own module.
import { dispatchersBlockVersion, isDispatchersNearMiss, validateDispatchers } from "./dispatcher-contract.mjs";
import { globProblem, isMergeFloorNearMiss, validateMergeFloor, validateMergeGrant } from "./merge-grant.mjs";
import { validateFollowUp } from "./follow-up.mjs";
import { validateOnlyWhenOff } from "./only-when-off.mjs";
import { validateReview } from "./review-stage.mjs";
// Issue #1359: an automation's own name, its rule in a module the console's pages import without this one.
import { automationNameProblem } from "./automation-name.mjs";
// Re-exported for the console's tool guard (`wideningFieldRefusal`), which refuses the block at any depth of a call.
export { isResidentsNearMiss };
/**
 * Shared trigger-file schema + validator (issue #20). One `triggers.json` of `{ on, run }` entries is
 * the single reviewed source of standing triggers for BOTH services: the worker owns `on.type:"cron"`
 * (local jobs), the receiver owns the webhook types (`label|comment|pull_request|issue` -> a forge job). Each
 * service validates the WHOLE file, then selects the `on.type` it owns, so a malformed file fails both
 * identically and the two cannot drift.
 *
 * The on x run MATRIX is the trust boundary (DES-TRIGGERS-UNIFIED-FILE): a cron trigger carries no
 * webhook delivery id, issue/PR number, title, or body, so it can only produce a `local` run; a webhook
 * flow still produces a forge run. An explicit event-local command (#911) carries no event text and names
 * its source forge and owning worker separately. Every other off-matrix pairing is refused at load.
 *
 * Which forge is `run.kind` (issue #42): the `on.type` vocabulary is shared, because a label is a label
 * and a comment is a comment on every forge, while the ACTION vocabulary is not -- GitHub says
 * `opened`/`synchronize`, GitLab says `open`/`update`. So actions are validated against the vocabulary of
 * whichever forge the entry names. That refusal matters more than it looks: an action word from the wrong
 * forge does not crash anything downstream, it simply never matches an event, and the trigger silently
 * never fires. Refusing it at load is what turns a silent no-op into a message.
 *
 * Pure and fs-free (mirrors job-id.mjs): takes the file TEXT, returns a normalized array, throws
 * `configError` on any problem. Folder existence (fs-dependent) is layered on by the worker, not here.
 *
 * Custom: triggers validated inline per config.mjs/schedules.mjs precedent; zod not in deps
 */

import { RUN_AGENT_NAMES } from "./agents.mjs";
import { BACKEND_NAMES, backendFor, servesOf } from "./backends.mjs";
import { SCHEDULER_JOB_ID_OVERHEAD, SLOT_DIGITS_MAX } from "./bullmq-internals.mjs";
import { EGRESS_ENV_VARS, WORKER_ONLY_SECRET_VARS, configError } from "./config.mjs";
import { isEgressNearMiss, parseEgressBlock } from "./egress-names.mjs";
import { isLoginsNearMiss, parseLogins } from "./login-choice.mjs";
import { isLoginGroupsNearMiss, isMisplacedLimit, isOnlyLoginsNearMiss, parseOnlyLogins, validateLoginGroups } from "./login-limits.mjs";
import { imageRefProblem } from "./image-ref.mjs";
import { LEFT_OUT_NAMES_MAX, LOADED_JOB_TOOLS, LOADED_OVERLAY_NAME_RE, LOADED_TOOL_NAME_RE } from "./loaded-record.mjs";
// SKILL_NAME_RE is the single-sourced skill charset (flow-gate exports it for exactly this reason:
// materialize.mjs and the admin already import it, and a keep-in-sync copy would drift where a
// traversal guard cannot). flow-gate's module body is import-inert, so this keeps parseTriggers pure.
import { SKILL_NAME_RE } from "./flow-gate.mjs";
import { FORGE_HOST_VARS, FORGE_KINDS, MINTED_TOKEN_VARS, RECEIVER_ONLY_VARS, RUN_KINDS, forgeSpec, isForgeKind } from "./forges.mjs";
import { findDuplicateKey } from "./json-duplicates.mjs";
// The server-name rule, from the one module that parses the overlay's list (its body is import-inert).
import { FORGE_MCP_KINDS, FORGE_MCP_SERVER_NAME, MCP_SERVER_NAME_RE } from "./mcp-config.mjs";
import { isModelRolesField, validateModelRoles } from "./model-roles.mjs";
import { isPackageName } from "./package-names.mjs";
import { validateModelRef } from "./model-ref.mjs";
import { optionalModelsProblem } from "./optional-helpers.mjs";
import { isModelPoolsNearMiss, validateModelPools } from "./model-pools.mjs";
import { isModelAgentsNearMiss, validateModelAgents } from "./model-agents.mjs";
import { parseUsdMicros } from "./money.mjs";
import { isNoLimit, noLimitRefusal } from "./no-limit.mjs";
import { validateApprovalConfig } from "./approval-policy.mjs";
import { PROTECTED_CHANGE_GATE } from "./protected-paths.mjs";
// The project id rule, from its import-free module, so a bundle's `project` is held to the one rule projects.json is.
import { PROJECT_ID_RE } from "./project-id.mjs";
import { PROVIDER_STEERING_VARS } from "./provider-steering.mjs";
// The rules for which provider variable is an API key, from their import-free module, and pi's provider key variables as
// a generated data-only table (issue #1013), so a declared key is judged at load with no provider SDK loaded.
import { apiKeyVariable, needsHostAuthentication, nonApiKeyKind } from "./provider-key.mjs";
import { PROVIDER_KEY_NAMES } from "./provider-key-names.mjs";
import { namesVendorFormat, normalizeWatchSources, normalizeWatchRule, watchDurationMs } from "./watch-contract.mjs";
import { validateWatchDecision } from "./watch-decision.mjs";
import { builtinClassifier } from "./model-catalog.mjs";
import { runnerPricesApi } from "./model-status.mjs";
import { CONTAINER_ENV_NAMES, RUNNER_ENV_NAMES, isWorkerPrefixedEnvName } from "./reserved-env.mjs";
import { neededVersion, underDeclared, valueNeededVersion, valueUnderDeclared, versionProblem } from "./store-version.mjs";
// The wait grammar's two shared halves (issue #230). `afterInstantMs` is imported rather than restated so
// the loader and the pickup gate cannot disagree about what a legal instant is: a second spelling here is
// how a file that loads clean starts holding for an instant nobody wrote. wait-for.mjs is pure and
// fs-free, so importing it keeps parseTriggers pure.
import { WAIT_CONDITION_KEYS, WAIT_CONDITION_MAX, afterInstantMs } from "./wait-for.mjs";
import { INSTRUCTIONS_MAX } from "./instructions-max.mjs";
import { JOB_LIMIT_FIELDS, validateJobLimits } from "./job-limit-rules.mjs";
import { WORKER_NAME_RE } from "./worker-name.mjs";

// Re-exported so the console checks a provider or model it is about to write with the loader's own
// grammar, through the subpath it already imports, rather than a copy that could drift.
export { validateModelRef, isModelRolesField };

// EXPORTED for the same reason as PR_ACTIONS: the admin re-states this vocabulary to a MODEL.
export const ON_TYPES = new Set(["cron", "label", "comment", "pull_request", "issue", "watch", "after_merge"]);

/**
 * The starts the worker makes by itself on a repository or a folder, with no event of a forge: a schedule, and a test of main after a
 * merge (issue #1581). Their ids share one namespace, and a job of either is known again by its id (`trigger-identity.mjs`).
 */
export const OWN_START_TYPES = Object.freeze(["cron", "after_merge"]);
export const AFTER_MERGE_TYPE = "after_merge";
/** The forges a test of main is offered on: those whose reads the merge gate has measured, and where a grant can merge. */
export const AFTER_MERGE_FORGES = Object.freeze(["github", "forgejo"]);
/** What proves that main works: a skill's run, or the repository's own checks on that commit. */
export const MAIN_PROOFS = Object.freeze(["skill", "checks"]);
export const MAIN_PATHS_MAX = 32;
export const MAIN_FIX_LABEL_MAX = 100;

/**
 * The `on.type` a DISARMED one-shot normalizes to (issue #231). Producible only by this validator:
 * `ON_TYPES` excludes it, so an authored `on.type: "disarmed"` refuses like any unknown type. The
 * sentinel keeps the entry's raw array position (deleting it would shift `triggerIndex` attribution
 * for every later entry) while making it unmatchable BY CONSTRUCTION -- it carries no selectors, no
 * actions, no run.kind and no flow, so no receiver group, no schedule and no flow allowlist can ever
 * pick it up. A marker flag on the original type was rejected: one consumer forgetting to check it
 * is a spent one-shot firing again, and this shape makes that bug unwritable.
 */
export const DISARMED_TYPE = "disarmed";

/**
 * The `on.type` an automation that is switched OFF normalizes to (issue #1359, `DES-AUTOMATION-OFF-BESIDE-AS-WRITTEN`):
 * `off: true` beside `on` and `run`. Producible only by this validator, as `DISARMED_TYPE` is, so what is off is matched,
 * scheduled and offered by nothing, by construction, whichever reader forgets to ask.
 *
 * NOT the disarmed sentinel, which empties `run` for good: a spent one-shot has nothing left to do, while a job of an
 * automation that was just switched off is still in line, its question still waits for an answer and its pull request may
 * still get a follow-up, and each of those is judged by the entry it came from. So the normalized entry keeps the one the
 * file holds beside the sentinel, as `written`, whole and validated, and the readers that judge work already begun ask for
 * it by name (`asWritten`). REJECTED: the real entry with a flag, which starts a run wherever one consumer forgets to look;
 * and the sentinel alone, under which every policy check would refuse or withdraw the work that was promised to go on.
 */
export const OFF_TYPE = "off";

/**
 * Where an entry stands in the file, as a refusal names one with no id of its own (issue #1359). A person counts rows from 1, as
 * every page does, and reads `triggers[1]` in the file or sends `index` to a tool, so both numbers are said: "index 1" alone
 * was the second entry, and read as the first.
 */
export const triggerAt = (index) => `trigger row ${index + 1} (index ${index})`;

/** Whether a normalized entry is of an automation that is switched off. A raw entry of the file says it itself (`off: true`). */
export function isOff(entry) {
	return entry?.on?.type === OFF_TYPE;
}

/**
 * A normalized entry as the file has it, on or off (issue #1359): what every check of work ALREADY BEGUN reads, so switching
 * an automation off changes nothing for a job in line, an open question or approval, a resumed or recovered run, a follow-up
 * or a merge grant's next look. Never what decides whether something new starts. A spent one-shot is still the sentinel.
 */
export function asWritten(entry) {
	return isOff(entry) ? entry.written : entry;
}

const files = new WeakMap();
/** The file an entry was loaded from, `{ entries, index }`: all its entries and its own row, or null for one no load made (issue #1542). */
export const fileOfEntry = (entry) => files.get(entry) ?? null;

/** `asWritten` for a whole list, each entry at its own place, so a matched index finds the same automation. */
export function entriesAsWritten(entries) {
	return Array.isArray(entries) ? entries.map(asWritten) : entries;
}

// `RUN_KINDS` and `FORGE_KINDS` come from the forge table (forges.mjs) rather than being written out
// here. They differ by exactly `local`, and that difference IS the on x run matrix below: a webhook
// flow produces a forge job; local commands name their source explicitly. Re-exported because the receiver's
// config builds one trigger group per forge and a group it forgot would throw inside a reload that keeps
// the previous rules -- so the two have to be derived from one list, and a test asserts they are.
export { FORGE_KINDS };

/** Source authentication follows the event forge; a local command's workspace never changes it. */
export function sourceForgeOf(trigger) {
	if (!["label", "comment", "pull_request", "issue"].includes(trigger?.on?.type)) return null;
	return trigger.run?.kind === "local" ? trigger.on.forge : trigger.run?.kind;
}

export { LOCAL_EVENT_ID_RE } from "./local-event-identity.mjs";
export const REVIEW_AUTHOR_LOGIN_RE = /^[a-z0-9](?:[a-z0-9-]{0,38})(?:\[bot\])?$/;
export const REVIEW_AUTHORS_MAX = 32;
export const LOCAL_EVENT_DEBOUNCE_DEFAULT = 10;
export const LOCAL_EVENT_DEBOUNCE_MAX = 300;

function validateWorker(run, at, path, required = false) {
	if (run.worker === undefined && !required) return undefined;
	if (typeof run.worker !== "string" || !WORKER_NAME_RE.test(run.worker) || /\.(json|log)$/i.test(run.worker)) {
		throw configError(`${at}: run.worker must name one worker (1 to 64 letters, digits, dot, underscore or dash, starting with a letter or digit, and no .json or .log suffix): ${path}`);
	}
	return run.worker;
}

/**
 * The `pull_request` action vocabulary, per forge, in each forge's OWN words -- so an operator writes
 * what their forge's documentation says and can grep for it there.
 *
 * GitLab has no `labeled`: adding a label to a merge request arrives as `update` carrying a
 * `changes.labels` diff, and `open`/`reopen` are its spellings of `opened`/`reopened`.
 *
 * The close words (issue #231) carry a distinction the old "nothing left to act on" wording folded
 * flat. A job ABOUT the closed thing still has nothing left to act on, and `run.replicas`' neighbour
 * refusal still stands; what a close CAN do is release separately-armed work -- an operator wrote
 * "when this closes, run that" into this file, and the close is the starting gun, not the subject.
 * So `closed`/`close` are close-ONLY action lists (mixing them with other actions is refused below:
 * the two families gate on different actors), while `merge` stays omitted everywhere -- GitHub and
 * Forgejo emit `closed` for a merged PR so close rules cover merges there, and GitLab's `merge` is
 * its own action no rule takes (an explicit close is what fires a GitLab close rule; the spec names
 * the gap).
 *
 * `review_submitted` (issue #66) is github's fifth and the one compound word here. It names the
 * `pull_request_review` event's `submitted` action, so both halves are greppable in GitHub's own docs, the
 * same reason Forgejo's `label_updated` is spelled Forgejo's way. It is also the first case where ONE
 * `on.type` covers TWO GitHub event names: a review is an event about a pull request, and GitLab's
 * analogue `approved` already rides `on.type: "pull_request"`, so making GitHub's a fifth `on.type` would
 * have made one forge's review a type and the other's an action. The gate on it is the REVIEWER's
 * `author_association`, never the PR author's -- see filter.mjs and CONST-TRIGGER-AUTHOR-GATE.
 */
// EXPORTED for the receiver's four route gates, which each carry this vocabulary MINUS their own named
// exclusions and must be able to prove that relation rather than restate it (issue #286's sweep).
export const PR_ACTIONS = {
	github: new Set(["labeled", "opened", "synchronize", "reopened", "review_submitted", "closed"]),
	// GitLab's `approved` is its review gate (a member approved the MR). It is NOT github's
	// `review_submitted` renamed: `approved` is one verdict, `review_submitted` is every verdict, which is
	// what `on.reviewState` below exists to narrow. `close` is GitLab's own spelling of the close action.
	gitlab: new Set(["open", "update", "reopen", "approved", "close"]),
	// Forgejo's own spellings. `label_updated` is its `labeled` and `synchronized` its `synchronize` -- a
	// one-letter difference that an operator would otherwise discover as a trigger that loads clean and
	// never fires. `label_cleared` is deliberately ABSENT and always will be: REMOVING a label must never
	// start a paid run, and it has no GitHub counterpart to inherit that rule from.
	forgejo: new Set(["label_updated", "opened", "synchronized", "reopened", "closed"]),
	// Azure's Service Hook events reduced to the two that leave something to act on. `git.pullrequest.merged`
	// is omitted for the reason the close words' own comment above records, and there is no close word here at
	// all: an abandon arrives as `git.pullrequest.updated` with nothing in the projected subset to tell it from
	// any other update, so an azure close rule could only ever fire on the wrong events or never. Widening
	// INT-AZURE-PAYLOAD-SUBSET (a PR status field) is the gap to close before this set can grow. There is no
	// label action either -- Azure attaches tags to WORK ITEMS, never to pull requests -- which is why azure's
	// `prLabelAction` is null and a predicated PR rule is refused below.
	azure: new Set(["created", "updated"]),
};

/**
 * The one action per forge that closes a pull request, in that forge's own words (issue #231). Spelled
 * once because three places turn on it: the close-only refusal in `normalizePullRequest` (a close rule
 * gates on the CLOSER's write access, every other PR rule gates on the author's association or a
 * collaborator's label, and one rule cannot gate on two different actors), the `capable` switch that
 * admits `on.number`/`on.once` there, and the queue's semantic-key discriminant. Azure is absent for
 * the subset reason the table above records, so `PR_ACTIONS.azure` simply never grows the word and the
 * existing vocabulary refusal names azure on its own.
 *
 * EXPORTED for the two consumers that must never re-derive it: the receiver's grouping (a close-only
 * rule routes through the close gate, every other PR rule through the author gate, and the split must
 * be THIS table's) and the queue's semantic-key discriminant (a matched close action word is what
 * marks a close job).
 */
export const PR_CLOSE_ACTIONS = { github: "closed", gitlab: "close", forgejo: "closed" };

/**
 * The `issue` action vocabulary, per forge, in each forge's own words (issue #231). One word each so
 * far: the type exists for "when issue #40 closes, run deploy", and every other issue event already
 * has a home (`label` for label predicates, `comment` for phrases). GitLab's word is `close` (its
 * `object_attributes.action`), GitHub's and Forgejo's is `closed`.
 *
 * Azure is REFUSED rather than absent-and-unhandled, with its own message: a work item's close is a
 * `System.State` transition whose terminal names vary by process template (Agile "Closed", Scrum
 * "Done", plus "Resolved"), and the projected subset carries only `System.Tags` -- so matching a
 * close needs both an INT-AZURE-PAYLOAD-SUBSET widening and a state vocabulary this version does not
 * guess at. Not yet covered, not impossible -- validateResumeFlag's distinction, kept for the same
 * reason.
 */
// EXPORTED beside PR_ACTIONS: the admin's ISSUE_CLOSE_WORD is derived from THIS table and not from
// PR_CLOSE_ACTIONS. The two hold identical values today and are separately justified, so deriving the
// issue word from the pull-request one would be a coincidence dressed as a derivation.
export const ISSUE_ACTIONS = {
	github: new Set(["closed"]),
	gitlab: new Set(["close"]),
	forgejo: new Set(["closed"]),
};

/**
 * The row of a per-forge action table (`PR_ACTIONS`, `ISSUE_ACTIONS`) for the entry's forge, or a configError naming
 * the trigger, its type and the forge. `run.kind` is a known forge by the time a normalizer asks, so only a forge
 * added to FORGES without a row reaches the refusal; a plain index would hand the caller's spread `undefined`, a bare
 * "allowed is not iterable" that names nothing. An own key, so no name finds a value on the prototype. Azure has no
 * issue row and is refused by name before the issue normalizer asks, which says why; this says only that a row is
 * missing.
 *
 * EXPORTED so a test can show the refusal for a table missing a row, which no shipped table is.
 */
export function forgeActions(table, kind, at, type, path) {
	if (typeof kind === "string" && Object.hasOwn(table, kind)) return table[kind];
	throw configError(`${at}: a ${type} trigger has no action list for ${kind}, so this build cannot check its on.action: ${path}`);
}

/**
 * The verdicts a submitted GitHub review can carry, in the webhook's own (lower-case) spelling, and the
 * vocabulary of the optional `on.reviewState` narrowing (issue #66).
 *
 * The narrowing exists because `review_submitted` is a WIDER paid surface than any other GitHub trigger:
 * an approve, a request-changes and a drive-by "lgtm thanks" all submit a review, and unlike a comment
 * trigger there is no phrase in the way and unlike a label trigger there is no label. `["changes_requested"]`
 * is the arming most operators actually want. Omitted means all three, so the default is the issue's own
 * shape and the narrowing only ever subtracts.
 *
 * `dismissed` is absent because it is an ACTION on the `pull_request_review` event, not a state a
 * submitted review carries.
 */
// EXPORTED so the admin's tool description can state the vocabulary rather than retype it.
export const REVIEW_STATES = new Set(["approved", "changes_requested", "commented"]);

/** The one action `on.reviewState` can narrow. Spelled once, read by the validator and named in its error. */
export const REVIEW_ACTION = "review_submitted";

/**
 * The pi tool names a trigger may exclude (issue #291) -- the built-in set of the PINNED pi (the version
 * image/runner/package.json pins), in pi's own `allToolNames` order. `powershell` joined it at the 0.99.1 bump (issue #509): pi registers it as a
 * built-in but does not activate it by default (`DEFAULT_TOOL_NAMES` is read, bash, edit, write), so a
 * trigger that means "no shell" names it beside `bash`.
 * A literal because this validator is pure and pi-free (the worker does not depend on the agent
 * package). The line is GENERATED from the pinned pi by .github/scripts/pi-derived.mjs (issue #587; a pi bump
 * reruns it), held to that generation by worker/test/pi-derived.test.mjs, and BOLTED twice to the artifact it
 * restates: `worker/test/exclude-tools.pinned.test.mjs`
 * and `image/runner/test/pinned-api.test.mjs` both derive the set from the pinned package and fail with a
 * grow-these-together message when a pin bump moves it. Extension and custom tool names are deliberately
 * NOT here: they register at container start (a staged package, a serviced repo's own `.pi/extensions`),
 * so the loader cannot know them, and admitting free strings would re-open the silent no-op this field's
 * validation exists to close -- pi ignores unknown names in `excludeTools` without a diagnostic.
 */
// EXPORTED for the two pinned-set bolts and for the admin, which states the vocabulary to an operator.
export const EXCLUDABLE_TOOL_NAMES = new Set(["read", "bash", "powershell", "edit", "write", "grep", "find", "ls"]);
/**
 * The built-in tools a job has when nothing narrows them: the pinned pi's `DEFAULT_TOOL_NAMES`, a subset of the set above. The rest
 * stay off unless an extension turns them on, so taking one of those out of `run.excludeTools` hands a job nothing by itself.
 * Bolted to the artifact in `worker/test/exclude-tools.pinned.test.mjs`.
 */
export const DEFAULT_ON_TOOL_NAMES = new Set(["read", "bash", "edit", "write"]);
/**
 * The tools a job's MCP brings (REQ-MCP-OPERATOR-SERVERS, image/runner/src/mcp.mjs), excludable only by a trigger that
 * names servers: codemode, tool_search and pi's three resource tools. One server's tools are excluded as a whole by
 * `mcpServerToolPattern(name)`; a single tool of a server is not, since its name (pi's sanitized `mcp__<server>__<tool>`)
 * is unknown until the server lists it, and a misspelled one would exclude nothing. That is the overlay's
 * `toolExposure: "hidden"`, the operator's.
 */
export const MCP_EXCLUDABLE_TOOL_NAMES = new Set(["codemode", "tool_search", "list_mcp_resources", "list_mcp_resource_templates", "read_mcp_resource"]);
/**
 * `excludeTools` without the entries that name the job's MCP tools, or undefined when nothing is left: what a job that
 * connects no MCP server carries (a chained child, which never inherits `run.mcp`). Its runner knows none of those
 * names, and with no MCP there is nothing for them to remove, so dropping them narrows nothing.
 */
export function withoutMcpExclusions(excludeTools) {
	if (!Array.isArray(excludeTools)) return excludeTools;
	const kept = excludeTools.filter((name) => !MCP_EXCLUDABLE_TOOL_NAMES.has(name) && !String(name).startsWith("mcp__"));
	return kept.length > 0 ? kept : undefined;
}

/** The excludeTools entry that removes every tool of one named server: pi's namespace, `-` written as `_`. */
export function mcpServerToolPattern(name) {
	return `mcp__${String(name).replace(/-/g, "_")}__*`;
}

// A cron id flows into BullMQ's deterministic `repeat:<id>:<nextMillis>` jobId, so a `:` corrupts that
// parse; the charset also excludes `:` and the dedicated check names the reason.
const ID_CHARSET = /^[A-Za-z0-9._-]+$/;

/**
 * The longest cron `on.id` (issue #737). The id is its scheduler's key, which every admin surface reads back from
 * Valkey (the panel, the console, the status tool) and bounds there, since anything holding the Valkey's URL can plant
 * a scheduler and a surface prints the key in running text; and each run the scheduler mints is the job
 * `repeat:<id>:<slot>`, the slot the run's instant in ms (at most 16 digits), which every reader of a job id takes at
 * most 200 characters long (`DEFER_ID_RE`, the console's `RUN_ID_RE`). So the id is at most 200 less the run id's
 * frame (`SCHEDULER_JOB_ID_OVERHEAD`, bullmq-internals.mjs): every run of every legal id is a job id the readers take,
 * and a longer id, a schedule whose runs no surface could name, is refused here. A surface's bound on a scheduler key
 * is the wider `SCHEDULER_ID_MAX` (200), so a scheduler an earlier release made for a longer id is still named there.
 */
export const CRON_ID_MAX = 200 - SCHEDULER_JOB_ID_OVERHEAD;
// The 200 characters the readers of a run id take, which the refusal of a longer cron id names: the bound above, read back.
const RUN_ID_READ_MAX = CRON_ID_MAX + SCHEDULER_JOB_ID_OVERHEAD;

/**
 * The ceiling on `run.replicas` (REQ-REPLICA-RUNS). Three, because `PI_CONCURRENCY` defaults to 3
 * (config.mjs) and replicas above the default concurrency would queue rather than race -- a cap that
 * promised a comparison the deployment could not deliver. A literal here rather than a read of the
 * concurrency setting: this validator is pure and fs-free, and the operator who raises concurrency to 10
 * is the operator who can raise this line too, in a reviewed commit.
 */
export const REPLICAS_MAX = 3;

/**
 * The ceiling on how many references one trigger may name (issue #225). Not tidiness: the worker resolves
 * them SEQUENTIALLY, before the container, each with its own timeout, so N references hold a
 * `PI_CONCURRENCY` slot for up to N x PI_SECRET_RESOLVE_TIMEOUT_MS inside the job's own 30-minute kill
 * timer. A cap at load turns an unbounded slot occupancy into a bounded one for free, before anything
 * runs. It bounds the runtime client's environment too: every resolved value rides it under a bare `-e NAME`
 * (docker-run.mjs, issue #1114), or the argv as `-e NAME=VALUE` for a name the client guard keeps inline.
 *
 * Sixteen rather than three: unlike `REPLICAS_MAX` this multiplies no spend, and a deploy job legitimately
 * wants a handful of credentials. A literal for REPLICAS_MAX's reason -- this validator is pure and fs-free.
 */
const SECRETS_MAX = 16;

/**
 * A POSIX environment variable name. Nothing in this repo validated one before `run.secrets` (checked), so
 * this is the definition rather than a copy of one. Deliberately stricter than what `execve` would accept:
 * a name is `-e NAME=VALUE` or a bare `-e NAME` in the docker argv, so `=` would split in the wrong place, and
 * the leading digit is excluded because a shell cannot expand `$1FOO` as that variable. docker-run.mjs's
 * `BARE_ENV_NAME` is the same pattern: only a name it admits goes bare.
 */
export const ENV_NAME = /^[A-Za-z_][A-Za-z0-9_]*$/;

/**
 * The env variable names a trigger may NOT bind, and why each set is here.
 *
 * These are the STATICALLY KNOWABLE half. `parseTriggers` is pure, fs-free and env-free, so it cannot see
 * the resolved provider's credential variable names (they depend on which provider the job runs on, which
 * is settings state) or the deployment's `PI_FORWARD_ENV` list. Those two are refused PRE-SPEND in the processor, where both are
 * in hand -- the same load-time / deployment-state split `run.resume` already makes against
 * `PI_SESSIONS_DIR`. Refusing here what can be answered here keeps the file's own mistakes in the file's
 * own error.
 *
 * Every set is IMPORTED, never retyped, which is the rule `sandbox.test.mjs` keeps for the same reason: a
 * forge added to the table later must not need a second edit here to stay covered.
 */
/**
 * Whether `name` is reserved: one of `RESERVED_ENV_NAMES`, or a variable under a prefix whose names the operator's own
 * ids decide (`isWorkerPrefixedEnvName`: a private endpoint's, issue #918, or an MCP server's access token, issue #1264). Every check that refuses a reserved name asks
 * this, never the set alone, so the prefix is refused wherever a single name is.
 */
export function isReservedEnvName(name) {
	return RESERVED_ENV_NAMES.has(name) || isWorkerPrefixedEnvName(name);
}

export const RESERVED_ENV_NAMES = new Set([...MINTED_TOKEN_VARS, ...FORGE_HOST_VARS, ...RECEIVER_ONLY_VARS, ...WORKER_ONLY_SECRET_VARS, ...EGRESS_ENV_VARS, ...CONTAINER_ENV_NAMES, ...RUNNER_ENV_NAMES, ...PROVIDER_STEERING_VARS]);

function isNonEmptyString(value) {
	return typeof value === "string" && value.trim() !== "";
}

/**
 * The highest triggers file version this build reads (issue #761, `DES-STORE-VERSION-WHEN-NEEDED`): a top-level
 * `version`, absent meaning 1, which `writeTriggers` owns and writes only when the content needs more than 1, so every
 * file of today's fields stays byte-identical.
 */
// Version 23 leaves room for deployments already using a different version 22.
// An earlier reader must never silently discard the selector and enqueue an unlocked job.
export const TRIGGERS_FILE_VERSION = 29;

/**
 * Each `run` key whose ABSENCE an older build would misread, with the version that introduced it. The raw `run` keys
 * of an entry are carried by every writer, and an older loader DROPS a key it does not know: harmless for most, a
 * widened job for a key that narrows one. Every row of `AUTHORED_NARROWING_FIELDS` added after issue #761 must appear
 * here (and in `JOB_DATA_FIELD_VERSIONS`) at 2 or above; a test holds that.
 *
 * `excludeExtensions` and `excludeExtensionTools` (issue #800): an older loader drops either and runs the job with the
 * extension or the tool the file takes away, on a clean record.
 *
 * `mayMerge` (issue #908), at 4: an older loader drops the explicit permission and starts a paid job with contradictory standing rules.
 * `privateEndpoints` (issue #918), at 7: an older loader drops the list and starts a paid job that cannot reach the device its
 * flow was written against, on a run that records as clean.
 * `idleTimeoutMinutes`, `stallTimeoutMinutes` and `maxMinutes` (issue #888): an older loader drops each and runs the job
 * under the deployment's limits, which for a ceiling the trigger set is a longer run than the file allows.
 * `maxSubscriptionUsd` (issue #1008), at 11: an older loader drops the list-price allowance and runs a subscription job
 * with no dollar limit at all, on a clean record.
 *
 * Version 12 is a value rule's, not a row here (issue #1013): `secrets` and `secretsProfile` on an answer rule or on the
 * `zeroTouch` block (`TRIGGERS_BLOCK_VALUE_VERSIONS`). So is version 13 (issue #917): an entry's `run` that arms fresh
 * mode, `run.awaitInput: true` without `run.resume` (`TRIGGER_VALUE_VERSIONS.run`). And version 15 (issue #1163): a
 * resident entry listing more than four models (`TRIGGERS_BLOCK_VALUE_VERSIONS.residents`). And version 16 (issue #1191): a
 * resident entry with `console`, the fleet chat (the same rule). And version 17: a cron trigger on a repository (issue
 * #834, `TRIGGER_VALUE_VERSIONS.run`), a model role listing `candidates` (issue #1193,
 * `TRIGGERS_BLOCK_VALUE_VERSIONS.modelRoles`), and the other values issue #1193 adds; neither is released apart. And
 * version 18 (issues #1266 and #1263): a resident entry with `messages` or `forgeRead` (the residents rule again).
 *
 * `locks` (issue #1394), at 19: an older loader drops the list and runs the job beside the jobs it was meant to wait for,
 * on a run that records as clean. Stamped, every older worker holds every job and an older receiver keeps its last good
 * file, so the fleet is upgraded before the first lock is named.
 *
 * Version 21 is two value rules' of one release: `maxTurns` or `maxCostUsd` at `"none"`, no limit (issue #1456,
 * `TRIGGER_RUN_VALUE_VERSIONS`), and an automation switched off, `off: true` on an entry (issue #1359, `TRIGGER_VALUE_VERSIONS`).
 *
 * `thinkingLevel` (issue #1409), at 20: an older loader drops the level and runs every job of the trigger at pi's default,
 * `medium`, on a run that records as clean. Stamped, every older worker holds every job, an older receiver keeps its last
 * good file (whose jobs take the level at a current worker's pickup), and the level is never lost on the way.
 *
 * `egress` (issue #1416), at 24: an older loader drops the list, and every job of the automation is refused at the hosts a
 * person opened for it, on a run that says nothing of the list. Stamped, an older worker holds the job for an upgrade.
 *
 * `requires` (issue #1321), at 24: an older loader drops the list, so its receiver places the trigger's jobs on any machine
 * and an older worker runs them there, on a machine without what they were written for, on a run that records as clean.
 * `healthRepair` (issue #1316), at 24: an older loader drops it and records nothing, while the file reads as a repair being
 * compared, and the record a person decides on would have holes nobody could see.
 *
 * `knowledge` and `proposeNotes` (issue #1317), at 24: an older loader drops either, and its jobs start without what the file
 * says they are told, or propose nothing, on a run that records as clean.
 *
 * `memory` and `cpus` (issue #1610), at 24: an older loader drops either, and its worker runs the trigger's jobs at their
 * project's size: a build meant for 10g is killed at 4g, or a small job asked down to 1g holds four times the room. Stamped,
 * an older worker holds the job for an upgrade. Neither is carried on a job, so no job data version moves with them.
 *
 * `logins` (issue #1605), at 24: an older loader drops which login pays, and every job of the automation runs on its host's
 * default, on another person's plan, on a run that records as clean.
 *
 * `onlyLogins` (issue #1778), at 28: an older loader drops which logins the work is held to, and a full plan moves its jobs on to another
 * person's, on a run that records as clean. `loginGroups` beside it needs none of its own: only a job held to a group reads it.
 *
 * NOT here: `followUp` (issue #1309 part 3). Every older loader drops it and has no follow-ups to send, so the absence it
 * reads is the truth for it, and every writer carries an entry's raw `run` keys whole. What an older worker must not touch
 * is the JOB a follow-up queues, and that one is stamped (`JOB_DATA_FIELD_VERSIONS`). Nor `council` (issue #1242): an older
 * worker has no council to leave out, and the worker that has one asks the file itself (`makeCheckCouncilOff`), so a receiver
 * of any age drops nothing that counts.
 *
 * `proposeViews` (issue #1328), at 24: an older receiver would queue the job without the tool its trigger offers.
 *
 * `onlyWhenOff` (issue #1626), at 26: an older worker drops it and runs the schedule every day, paid, while the file reads as
 * leaving out the days nothing is wrong. Stamped, it holds the job for an upgrade.
 */
export const TRIGGER_RUN_FIELD_VERSIONS = Object.freeze({ onlyLogins: 28, onlyWhenOff: 26, proposeViews: 24, excludeExtensions: 2, excludeExtensionTools: 2, idleTimeoutMinutes: 3, stallTimeoutMinutes: 3, maxMinutes: 3, mayMerge: 4, worker: 5, modelSelection: 6, privateEndpoints: 7, secretFiles: 8, auxiliaryModels: 9, maxSubscriptionUsd: 11, locks: 19, thinkingLevel: 20, repositoryLock: 23, egress: 24, requires: 24, memory: 24, cpus: 24, healthRepair: 24, knowledge: 24, proposeNotes: 24, logins: 24 });

/**
 * Each top-level block (beside `triggers`) whose absence an older build would misread, as above.
 *
 * `residents` (issue #1136, `INT-RESIDENTS-BLOCK`), at 14, the first row: an older worker IGNORES an unknown top-level
 * block, so after a rollback it would admit jobs beside `pi-resident-*` containers its reaper never matches, with
 * nothing supervising them and their memory in no budget. Stamped, every older worker holds every job instead
 * (`newer_release_hold`), an older receiver keeps its last good file, and an older console writes nothing. A file that
 * holds the block, even an empty one, is stamped; a file without it keeps the version it has.
 *
 * `mergeFloor` (issue #1315), at 25: an older loader ignores the list, so its merge gate would merge a file the deployment keeps for a
 * person. Stamped, an older worker holds every job and merges nothing.
 *
 * `modelAgents` (issue #1778), at 29: an older loader ignores it and runs those models with pi, which draws from another limit than the one a person chose.
 */
export const TRIGGERS_BLOCK_VERSIONS = Object.freeze({ residents: 14, mergeFloor: 25, modelAgents: 29 });

/**
 * Each EXISTING field of a trigger entry whose range a later release widens, as `field -> (value) => version` (the
 * shared rule, `valueNeededVersion`): a new `on.type`, say, or a new field inside `on`. A key-name table cannot say
 * this, and an older loader meeting the wider value refuses the whole file as broken (its schedules keep running, and
 * its next start fails) where a stamp makes it defer. Empty until a value needs one.
 */
export const TRIGGER_VALUE_VERSIONS = Object.freeze({
	// Issue #1359, at 21: an older loader ignores an entry's keys but `on` and `run`, so it would go on starting runs of an
	// automation a person switched off. Only `true` needs it: `off: false` is what every older build does anyway. `name` has no
	// rule here, since a build that does not know it shows the skill and the row, which is what it showed before.
	off: (off) => (off === true ? 21 : 1),
	// Issue #1581, at 25: a test of main after a merge. An older loader refuses the type, and the whole file with it.
	on: (on) => on && on.type === AFTER_MERGE_TYPE ? 25 : on && Object.hasOwn(on, "closeActors") ? 10 : on && ["forge", "debounceSeconds", "reviewAuthors"].some((key) => Object.hasOwn(on, key)) ? 5 : 1,
	// Issue #917: `run.awaitInput: true` without `run.resume: true` (fresh mode). Read off the whole `run`, since the
	// value alone cannot say which mode it is. An older loader refuses that pairing as broken; stamped, it defers instead.
	// A file with no fresh-mode trigger keeps the version it had.
	// Issue #834: a cron run on a repository, the only `run` of a forge kind holding both `run.repository` and `run.task`
	// (an event trigger never takes a task, and only an Azure one a repository). An older loader refuses a cron trigger of
	// a forge kind as broken; stamped, it defers instead. A file without one keeps the version it had.
	// Issue #1569: `run.followUp` without `run.resume: true`, at 25, read off the whole `run` for the same reason. An older loader refuses
	// the pairing as broken, and the whole file with it.
	run: (run) => run !== null && typeof run === "object" && Object.hasOwn(run, "followUp") && run.resume !== true ? 25 : run !== null && typeof run === "object" && CRON_FORGE_KINDS.includes(run.kind) && Object.hasOwn(run, "repository") && Object.hasOwn(run, "task") ? 17 : isFreshAskRun(run) ? 13 : 1,
});

/** Whether a pool splits a model between its agents (issue #1778), which an older loader refuses as an unknown field, and the whole file with it. */
const splitsAgents = (pool) => pool !== null && typeof pool === "object" && Object.hasOwn(pool, "agents");
/** Whether a random selection or a review names a shared pool (issue #1683). */
const namesPool = (value) => value !== null && typeof value === "object" && Object.hasOwn(value, "pool");

/**
 * Each EXISTING `run` key whose range a later release widens (a new `run.waitFor` condition kind, or a new `run.kind`,
 * say), as above.
 *
 * `modelSelection` (issue #996), at 12 when it holds `weights`: an older loader refuses the unknown field, so the whole
 * file, as broken. Stamped, it defers instead. A pool without weights needs nothing new, so no existing file moves.
 *
 * `maxTurns` and `maxCostUsd` (issue #1456), at 21 when the value is `"none"`: an older loader refuses the word as a
 * malformed number, and with it the whole file, so its worker does not start and its receiver keeps the file it had.
 * Stamped, the one waits for an upgrade and the other says so. A file of numbers keeps its version.
 *
 * `followUp` (issue #1568), at 24 when `maxTries` allows a task more than the three rounds an older loader knows, which refuses the
 * number and with it the whole file. A file with 1 to 3 keeps its version.
 *
 * `gates` (issue #1571), at 24 when it names `protected-change`: to an older loader that is one more approval in words, so its runs
 * would ask a person for a change nothing then applies. Any other list keeps its version.
 *
 * `mergeGrant` (issue #1315), at 25 when it holds `classes`, `together` (issue #1319) or a mode for each class: an older loader refuses either as broken, and with it
 * the whole file. Stamped, its worker waits and its receiver keeps the file it had. A grant with neither keeps its version.
 *
 * `modelSelection`, `review` and `mergeGrant` (issue #1683), at 27 when one names a shared pool: an older loader refuses the field, and
 * the whole file with it. Stamped, its worker holds every job and its receiver keeps the file it had. `modelPools` alone needs no
 * version: an older loader ignores the block, and no automation draws from it yet.
 */
export const TRIGGER_RUN_VALUE_VERSIONS = Object.freeze({
	modelSelection: (selection) => splitsAgents(selection) ? 29 : namesPool(selection) ? 27 : selection !== null && typeof selection === "object" && Object.hasOwn(selection, "weights") ? 12 : 1,
	review: (review) => namesPool(review) ? 27 : 1,
	maxTurns: (turns) => isNoLimit(turns) ? 21 : 1,
	maxCostUsd: (usd) => isNoLimit(usd) ? 21 : 1,
	followUp: (followUp) => followUp !== null && typeof followUp === "object" && followUp.maxTries > 3 ? 24 : 1,
	gates: (gates) => Array.isArray(gates) && gates.includes(PROTECTED_CHANGE_GATE) ? 24 : 1,
	mergeGrant: (grant) => namesPool(grant?.review) ? 27 : grant !== null && typeof grant === "object" && (Object.hasOwn(grant, "classes") || Object.hasOwn(grant, "together") || (grant.mode !== null && typeof grant.mode === "object")) ? 25 : 1,
	// Issue #1567: a lock written as an object, `{ "name": ..., "whilePaused": ... }`, at 24. An older loader takes names alone and
	// refuses the whole file as broken; stamped, its worker waits and its receiver keeps the file it had. A list of names keeps its version.
	locks: (locks) => Array.isArray(locks) && locks.some((lock) => lock !== null && typeof lock === "object") ? 24 : 1,
});

/** Whether an answer rule or the zeroTouch block declares a provider key (issue #1013), either of its two fields. */
const declaresKey = (holder) => holder !== null && typeof holder === "object" && (Object.hasOwn(holder, "secrets") || Object.hasOwn(holder, "secretsProfile"));

/**
 * Each EXISTING top-level block whose range a later release widens, keyed by the block's name (`secretBundles`,
 * `modelRoles`, `answerRules`, ...), as above: a new field in a bundle, say, which this loader refuses by name. The rule
 * is handed the whole block. Empty until a value needs one.
 */
export const TRIGGERS_BLOCK_VALUE_VERSIONS = Object.freeze({
	// Issue #1778: a shared pool that splits a model between its agents.
	modelPools: (pools) => pools !== null && typeof pools === "object" && Object.values(pools).some((row) => row !== null && typeof row === "object" && Object.values(row).some(splitsAgents)) ? 29 : 1,
	// An older loader refuses this nested field as broken; the version makes it wait for an upgrade instead.
	secretBundles: (bundles) => bundles && typeof bundles === "object" && Object.values(bundles).some((bundle) => bundle && typeof bundle === "object" && Object.hasOwn(bundle, "files")) ? 8 : 1,
	// Issue #1013: a declared provider key on an answer rule or on the zeroTouch block. An older loader refuses either
	// field as undeclared, the whole file with it; the version makes it keep what it had and wait for an upgrade instead.
	answerRules: (rules) => Array.isArray(rules) && rules.some(declaresKey) ? 12 : 1,
	// Issue #1314: and `fixDraft`, what a drafted fix is made with, at 24.
	zeroTouch: (block) => block !== null && typeof block === "object" && Object.hasOwn(block, "fixDraft") ? 24 : declaresKey(block) ? 12 : 1,
	// Issue #1163: an entry listing more than four models, which a loader of issue #1136 refuses as broken (its count was
	// four), so the whole file with it; stamped 15, that loader holds and waits for an upgrade instead. Issue #1162: an
	// entry with `pages`, a field that loader refuses by name, the same way. Later fields the same way again: `console`
	// at 16, `starter` at 17, `messages` and `forgeRead` at 18, `proposeNotes` at 24 (`residentsBlockVersion`). A block with none of them keeps
	// the 14 its row above gives it.
	residents: (block) => residentsBlockVersion(block),
	// Issue #789: a workflow dispatcher, which a loader of #1097 refuses by its mode.
	dispatchers: (block) => dispatchersBlockVersion(block),
	// Issue #1323: a source that takes a vendor's own alerts (`format`), which an older loader refuses as an unknown field, the
	// whole file with it; stamped 24, that receiver keeps the file it had and waits for an upgrade instead.
	// Issue #1316: a source this deployment measures itself, which a loader before it refuses as a source with no secret, the
	// whole file with it; stamped 24, that loader keeps what it had and says it waits for an upgrade. A file of signed
	// sources keeps its version.
	watchSources: (sources) => namesVendorFormat(sources) || (sources !== null && typeof sources === "object" && Object.values(sources).some((source) => source !== null && typeof source === "object" && Object.hasOwn(source, "health"))) ? 24 : 1,
	// Issue #1317: an answer with a source, an adopter, a review age or a folder, each of which a loader before it refuses, the
	// whole file with it; stamped 24, that loader keeps what it had. A file of answers without one keeps its version.
	standingAnswers: (answers) => Array.isArray(answers) && answers.some((answer) => answer !== null && typeof answer === "object" && KNOWLEDGE_FIELDS.some((field) => Object.hasOwn(answer, field))) ? 24 : 1,
	// Issue #1193: a role listing `candidates`, which a loader before it refuses as a role it cannot read, so the whole file
	// with it; stamped 17, that loader holds and waits for an upgrade instead. A role map without one keeps its version.
	modelRoles: (roles) => roles !== null && typeof roles === "object" && Object.values(roles).some((scope) => scope !== null && typeof scope === "object" && Object.values(scope).some((entry) => entry !== null && typeof entry === "object" && Object.hasOwn(entry, "candidates"))) ? 17 : 1,
});

/**
 * The lowest version a parsed triggers document needs: the raw `run` keys of every entry, the values of every entry's
 * fields and of its `run` keys, and every top-level key and its value (`version` itself aside). 1 while nothing in it
 * needs more.
 */
export function triggersFileVersionFor(doc, { runTable = TRIGGER_RUN_FIELD_VERSIONS, blockTable = TRIGGERS_BLOCK_VERSIONS, entryValueTable = TRIGGER_VALUE_VERSIONS, runValueTable = TRIGGER_RUN_VALUE_VERSIONS, blockValueTable = TRIGGERS_BLOCK_VALUE_VERSIONS } = {}) {
	if (doc === null || typeof doc !== "object" || Array.isArray(doc)) return 1;
	const { version: _version, ...blocks } = doc;
	let needed = Math.max(neededVersion(Object.keys(blocks), blockTable), valueNeededVersion(blocks, blockValueTable));
	for (const entry of Array.isArray(doc.triggers) ? doc.triggers : []) {
		if (entry === null || typeof entry !== "object") continue;
		const byEntry = valueNeededVersion(entry, entryValueTable);
		if (byEntry > needed) needed = byEntry;
		const run = entry.run;
		if (run === null || typeof run !== "object") continue;
		const needs = Math.max(neededVersion(Object.keys(run), runTable), valueNeededVersion(run, runValueTable));
		if (needs > needed) needed = needs;
	}
	return needed;
}

/**
 * The problem with a parsed triggers document's RAW `version`, or null: `{ newer: true, message }` above this build,
 * `{ newer: false, message }` when it is not an integer of 1 or more. The one rule every reader of the file asks
 * through, the loader, the writers and the worker's per-job reads alike.
 */
export function triggersFileVersionProblem(doc, { supported = TRIGGERS_FILE_VERSION } = {}) {
	if (doc === null || typeof doc !== "object" || Array.isArray(doc) || !Object.hasOwn(doc, "version")) return null;
	return versionProblem(doc.version, { supported, what: "triggers file" });
}

/**
 * Whether a triggers file (its text, or the parsed document) was written by a newer pi-dispatch. A text that does not
 * parse is not newer: it is broken, and each caller keeps its own answer for a broken file. For the worker's per-job
 * reads, which must DEFER on a newer file rather than fail open: a one-shot's disarm may be written in a shape this
 * build cannot see, and a narrowing field this build does not know cannot be checked at all.
 *
 * A text with a duplicate key is broken too, never newer, the loader's order (`parseTriggersDocument` refuses the
 * duplicate before it reads `version`): `JSON.parse` keeps the LAST value, so `{"version": 1, "version": 2}` would read
 * as newer here while the loader calls it broken, and the jobs that read it would wait for an upgrade that changes
 * nothing. Only the TEXT can show a duplicate, so the per-job readers pass the text; a parsed document is judged on its
 * `version` alone.
 */
export function triggersFileNewer(textOrDoc, { supported = TRIGGERS_FILE_VERSION } = {}) {
	let doc = textOrDoc;
	if (typeof textOrDoc === "string") {
		try {
			doc = JSON.parse(textOrDoc);
		} catch {
			return false;
		}
		if (findDuplicateKey(textOrDoc)) return false;
	}
	return triggersFileVersionProblem(doc, { supported })?.newer === true;
}

/**
 * Parse, validate, and normalize the unified triggers file text. Returns an array of normalized
 * `{ on, run }` entries (unknown fields dropped, so consumers only ever read validated fields). Throws
 * `configError` (fail-loud) on any malformed entry. The `path` is for error messages only. `versions` is
 * `parseTriggersDocument`'s, for tests.
 */
export function parseTriggers(text, path, versions = {}) {
	return parseTriggersDocument(text, path, versions).triggers;
}

/**
 * `parseTriggers`, plus the file's other validated top-level key: `{ triggers, secretBundles }` (issue #704).
 * `secretBundles` is `{}` when the file has none. One function rather than a second parser, so the worker's
 * bundle read and every loader judge the file by ONE rule: a file whose `secretBundles` is malformed is
 * refused WHOLE, by the receiver, the worker's cron loader, doctor and every writer alike, exactly as a
 * malformed trigger is (see `validateSecretBundles` for why that is the right blast radius).
 *
 * The file's `version` (issue #761) is judged right after the duplicate-key check and BEFORE the `triggers` array: a
 * newer file may have reshaped anything below it, and its true message is "upgrade", not a complaint about a shape.
 * A newer file throws a configError with `.newer === true`; a broken `version`, or a `run` key, a top-level block or a
 * block, entry or `run` value that needs a higher version than the file declares, throws the ordinary configError.
 * `supported`, `runTable`, `blockTable`, `entryValueTable`, `runValueTable` and `blockValueTable` default to this
 * build's and are injectable for tests.
 */
export function parseTriggersDocument(text, path, { supported = TRIGGERS_FILE_VERSION, runTable = TRIGGER_RUN_FIELD_VERSIONS, blockTable = TRIGGERS_BLOCK_VERSIONS, entryValueTable = TRIGGER_VALUE_VERSIONS, runValueTable = TRIGGER_RUN_VALUE_VERSIONS, blockValueTable = TRIGGERS_BLOCK_VALUE_VERSIONS } = {}) {
	let parsed;
	try {
		parsed = JSON.parse(text);
	} catch (error) {
		throw configError(`triggers file is not valid JSON: ${path} (${error.message})`);
	}

	// AFTER the parse, never before (issue #313). The scanner's whole safety argument is that it only ever
	// sees text `JSON.parse` has already accepted, so it never has to decide whether malformed input is
	// malformed; and this order keeps "not valid JSON" the first thing an operator is told, unchanged.
	//
	// REFUSED, not repaired, and the whole file rather than the entry. `JSON.parse` keeps the LAST value
	// for a duplicated key, so the reviewed file and the running file differ with nothing to say so, and
	// the reach is the whole schema rather than one field. This file's posture everywhere else is that
	// something which does not say one thing is not something to run half of, and the closest precedent is
	// its own refusal of an unknown key inside a CONDITION: elsewhere a dropped key is a field that does
	// nothing, there and here it is a term of a gate that does nothing while the job still runs.
	const duplicate = findDuplicateKey(text);
	if (duplicate) {
		throw configError(
			`triggers file has a duplicate key ${JSON.stringify(duplicate.key)} at ${duplicate.at}: JSON keeps the LAST value, so the file that was reviewed and the file that runs are not the same file: ${path}`,
		);
	}

	const versionTrouble = triggersFileVersionProblem(parsed, { supported });
	if (versionTrouble) {
		const error = configError(`${versionTrouble.message}: ${path}`);
		if (versionTrouble.newer) error.newer = true;
		throw error;
	}

	const entries = parsed?.triggers;
	if (!Array.isArray(entries)) {
		throw configError(`triggers file must have a "triggers" array: ${path}`);
	}

	const watchSources = normalizeWatchSources(parsed.watchSources);
	const state = { seenCronIds: new Set(), seenLocalEventIds: new Set(), seenWatchIds: new Set(), watchSources, commentCounts: {} };
	const triggers = entries.map((entry, index) => normalizeTrigger(entry, index, path, state));
	oneMainEach(triggers, path);
	// AFTER the triggers, so a file broken in both places names the trigger first, the message every operator
	// of an older file already knows.
	// A misspelt top-level block (`secret_bundles`, `SecretBundles`, `secretBundle`) would be ignored as an unknown key,
	// granting nothing while the file reads as granting a project its environment: refused, the sweep's rule.
	for (const key of Object.keys(parsed)) {
		if (isSecretFilesNearMiss(key)) throw configError(`triggers file: ${key} is not a top-level field -- use run.secretFiles: ${path}`);
		if (key !== "secretBundles" && isSecretBundleNearMiss(key)) {
			throw configError(`triggers file: top-level ${JSON.stringify(key)} is not a key -- did you mean "secretBundles"? A bundle block the loader ignores grants nothing while the file reads as granting it, so a near miss is refused rather than dropped: ${path}`);
		}
		// Issue #1097: likewise a misspelt dispatchers block, which would decide nothing.
		if (isDispatchersNearMiss(key)) throw configError(`triggers file: top-level ${JSON.stringify(key)} is not a key -- did you mean "dispatchers"? A dispatchers block the loader ignores decides nothing while the file reads as declaring a dispatcher, so a near miss is refused rather than dropped: ${path}`);
		// Issue #1315: a misspelt floor the loader ignored would let a grant merge files the file reads as keeping for a person.
		if (isMergeFloorNearMiss(key)) throw configError(`triggers file: top-level ${JSON.stringify(key)} is not a key -- did you mean "mergeFloor"? A floor the loader ignores keeps no file for a person while the file reads as keeping them, so a near miss is refused rather than dropped: ${path}`);
		// Issue #1136: a misspelt residents block the loader ignored would run nothing while the file reads as declaring one.
		if (key !== "residents" && isResidentsNearMiss(key)) {
			throw configError(`triggers file: top-level ${JSON.stringify(key)} is not a key -- did you mean "residents"? A residents block the loader ignores runs nothing while the file reads as declaring a resident, so a near miss is refused rather than dropped: ${path}`);
		}
	}
	for (const key of Object.keys(parsed)) {
		const shape = key.toLowerCase().replace(/[_ .-]/g, "");
		if ((shape.startsWith("answerrule") && key !== "answerRules") || (shape.startsWith("standinganswer") && key !== "standingAnswers")) throw configError("triggers file: use answerRules and standingAnswers exactly");
	}
	let answerRules, standingAnswers;
	try { answerRules = validateAnswerRules(parsed.answerRules); standingAnswers = validateStandingAnswers(parsed.standingAnswers); } catch (error) { throw configError(error.message); }
	// Issue #1013: each rule's declared provider keys, judged by the code that judges `run.secrets`.
	for (const rule of answerRules) validateDeclaredKeys(rule, `answer rule ${JSON.stringify(rule.id)}`, path);
	const secretBundles = validateSecretBundles(parsed.secretBundles, path);
	const modelRoles = validateModelRoles(parsed.modelRoles);
	let modelPools;
	try { modelPools = validateModelPools(parsed.modelPools); } catch (error) { throw configError(`triggers file: ${error.message}: ${path}`); }
	// Issue #1778: which agent runs a provider's models.
	let modelAgents;
	try { modelAgents = validateModelAgents(parsed.modelAgents); } catch (error) { throw configError(`triggers file: ${error.message}: ${path}`); }
	for (const key of Object.keys(parsed)) if (isModelAgentsNearMiss(key)) throw configError(`triggers file: top-level ${JSON.stringify(key)} is not a key -- did you mean "modelAgents"? A block the loader ignores leaves every model with pi while the file reads as though it chose: ${path}`);
	for (const key of Object.keys(parsed)) if (isModelPoolsNearMiss(key)) throw configError(`triggers file: top-level ${JSON.stringify(key)} is not a key -- did you mean "modelPools"? A block the loader ignores leaves every automation that names one of its pools without a model, so a near miss is refused rather than dropped: ${path}`);
	// Issue #1778: a group alone needs no version. An older build drops the block, and only a `run.onlyLogins` that names one needs it.
	let loginGroups;
	try { loginGroups = validateLoginGroups(parsed.loginGroups); } catch (error) { throw configError(`triggers file: ${error.message}: ${path}`); }
	const misplaced = (at, value, but) => { for (const key of value !== null && typeof value === "object" ? Object.keys(value) : []) if (key !== but && isMisplacedLimit(key)) throw configError(`triggers file: ${at}${JSON.stringify(key)} has no place there: onlyLogins goes inside an automation's run, and loginGroups at the top of this file. A limit the loader drops lets another login pay: ${path}`); };
	for (const key of Object.keys(parsed)) if (isLoginGroupsNearMiss(key)) throw configError(`triggers file: top-level ${JSON.stringify(key)} is not a key -- did you mean "loginGroups"? A block the loader ignores leaves all work that is held to one of its groups refused: ${path}`);
	misplaced("top-level ", parsed, "loginGroups");
	for (const [index, entry] of (Array.isArray(parsed.triggers) ? parsed.triggers : []).entries()) misplaced(`trigger at index ${index}: `, entry, null);
	let mergeFloor;
	try { mergeFloor = validateMergeFloor(parsed.mergeFloor); } catch (error) { throw configError(`triggers file: ${error.message}: ${path}`); }
	for (const key of Object.keys(parsed)) if (key !== "modelRoles" && isModelRolesField(key)) throw configError("triggers file: use modelRoles");
	let zeroTouch;
	try { zeroTouch = validateZeroTouchConfig(parsed.zeroTouch); } catch (error) { throw configError(error.message); }
	// Issue #1013: the block's declared provider keys, the same way, on the file's own value (the normalized copy keeps them).
	if (zeroTouch !== null) validateDeclaredKeys(parsed.zeroTouch, "zeroTouch", path);
	// Issue #1136: the residents block, its shape in its own module, then each entry's declared provider keys and file
	// secrets by the code that judges `run.secrets` and `run.secretFiles`, an answer rule's precedent: one rule for a
	// declared key wherever the file declares one. The shape check has already refused a key on the wrong side.
	const residents = validateResidents(parsed.residents, path);
	for (const name of Object.keys(residents ?? {})) {
		const entry = parsed.residents[name];
		if (entry.secrets !== undefined || entry.secretsProfile !== undefined) validateDeclaredKeys(entry, `resident ${JSON.stringify(name)}`, path);
		if (entry.secretFiles !== undefined) validateSecretFiles(entry, `resident ${JSON.stringify(name)}`, path, "");
	}
	// Issue #1097: the dispatchers block, after the triggers, since each input names one of the file's watch rules, and with
	// the watch rule's own decision model admission. No version row: an older build ignores the block, so after a rollback
	// it decides nothing and spends nothing, and a queued decision is refused as a job kind that build does not know.
	// Issue #1542: a one-shot counts among the others as it was before it fired, since firing changes no automation.
	const unspent = triggers.map((entry, index) => {
		if (entry.on.type !== DISARMED_TYPE) return entry;
		const { disarmed: _spent, ...on } = entries[index].on;
		return normalizeTrigger({ ...entries[index], on }, index, path, { seenCronIds: new Set(), seenLocalEventIds: new Set(), seenWatchIds: new Set(), watchSources, commentCounts: {} });
	});
	for (const [index, entry] of triggers.entries()) for (const one of new Set([entry, asWritten(entry)])) files.set(one, { entries: unspent, index });
	const dispatchers = validateDispatchers(parsed.dispatchers, path, { watchRules: new Set(entriesAsWritten(triggers).filter((t) => t.on.type === "watch").map((t) => t.on.id)), triggers: entriesAsWritten(triggers), resolveModel: admittedDecisionModel });
	// Issue #761: a block, a `run` key or a value that needs a higher version than the file declares, after every other
	// check so a broken file names its first broken entry as it always did. Such a file was hand-edited or written by a
	// writer that dropped the stamp, and an older loader would read it without the key, or refuse the value as broken
	// rather than newer: refused like any malformed entry. A key the field table names is refused first, and its sentence
	// names the larger of what the key and its value need (issue #996): naming the key's alone sent a person who wrote that
	// version straight to a second refusal, for the value.
	const { version: _version, ...blocks } = parsed;
	const needOf = (short, record, valueTable) => Math.max(short.needs, valueNeededVersion({ [short.field]: record[short.field] }, valueTable));
	const shortBlock = underDeclared(Object.keys(blocks), blockTable, parsed.version);
	if (shortBlock) throw configError(`triggers file: top-level ${JSON.stringify(shortBlock.field)} needs triggers file version ${needOf(shortBlock, blocks, blockValueTable)}, and the file declares ${parsed.version ?? 1}: ${path}`);
	const shortBlockValue = valueUnderDeclared(blocks, blockValueTable, parsed.version);
	if (shortBlockValue) throw configError(`triggers file: top-level ${JSON.stringify(shortBlockValue.field)} holds a value that needs triggers file version ${shortBlockValue.needs}, and the file declares ${parsed.version ?? 1}: ${path}`);
	entries.forEach((entry, index) => {
		const declared = parsed.version ?? 1;
		const short = underDeclared(Object.keys(entry.run), runTable, parsed.version);
		if (short) throw configError(`${triggerAt(index)}: run.${short.field} needs triggers file version ${needOf(short, entry.run, runValueTable)}, and the file declares ${declared}: ${path}`);
		const shortEntry = valueUnderDeclared(entry, entryValueTable, parsed.version);
		if (shortEntry) throw configError(`${triggerAt(index)}: ${shortEntry.field} holds a value that needs triggers file version ${shortEntry.needs}, and the file declares ${declared}: ${path}`);
		const shortRun = valueUnderDeclared(entry.run, runValueTable, parsed.version);
		if (shortRun) throw configError(`${triggerAt(index)}: run.${shortRun.field} holds a value that needs triggers file version ${shortRun.needs}, and the file declares ${declared}: ${path}`);
	});
	return { triggers, secretBundles, modelRoles, modelPools, modelAgents, loginGroups, ...(mergeFloor !== undefined ? { mergeFloor } : {}), ...(parsed.answerRules !== undefined ? { answerRules } : {}), ...(parsed.standingAnswers !== undefined ? { standingAnswers } : {}), ...(parsed.zeroTouch !== undefined ? { zeroTouch } : {}), ...(parsed.watchSources !== undefined ? { watchSources } : {}), ...(residents !== undefined ? { residents } : {}), ...(dispatchers !== undefined ? { dispatchers } : {}) };
}

/**
 * One entry, its own two fields judged here and the rest by its kind (`normalizeKind`): `name`, which the entry keeps
 * whatever it normalizes to, and `off`. An entry that is off is validated in full first, as a disarmed one is, so it keeps
 * its place, its id stays taken, an off comment rule keeps its forge's one place, and switching it on again can only bring
 * back what the loader already took. A one-shot that is off is not spent: `written` is the armed entry.
 */
function normalizeTrigger(entry, index, path, state) {
	const at = triggerAt(index);

	if (entry === null || typeof entry !== "object") {
		throw configError(`${at}: must be an object: ${path}`);
	}
	const name = validateAutomationName(entry, at, path);
	const off = validateOff(entry, at, path);
	const repositoryLock = validateRepositoryLock(entry, at, path);
	const normalized = normalizeKind(entry, index, path, state);
	if (repositoryLock !== undefined) normalized.run.repositoryLock = repositoryLock;
	const written = name === undefined ? normalized : { ...normalized, name };
	return off ? { on: { type: OFF_TYPE }, run: {}, ...(name !== undefined && { name }), written } : written;
}

/**
 * The entry's `name` (issue #1359), or undefined: what a person calls the automation, 1 to 60 characters on one line with
 * nothing in it a reader does not see (`automationNameProblem`). The refusal never repeats it: free text, and this message
 * reaches a log line. Surrounding blanks are left out, as a project's name is read.
 */
function validateAutomationName(entry, at, path) {
	if (entry.name === undefined) return undefined;
	const problem = automationNameProblem(entry.name);
	if (problem !== null) throw configError(`${at}: name ${problem}: ${path}`);
	return entry.name.trim();
}

/**
 * The words a person may write for the switch (issue #1359), as their letters alone: `disabled`, `enabled`, `isOff`, `OFF`.
 * The loader ignores an entry's other keys, so an automation its author believes is off would go on starting paid runs.
 */
const OFF_NEAR_MISSES = Object.freeze(["off", "isoff", "turnoff", "turnedoff", "switchoff", "switchedoff", "disable", "disabled", "isdisabled", "enable", "enabled", "isenabled", "active", "isactive", "inactive", "pause", "paused"]);

/** Whether `key` is a spelling of the switch that is not the field itself. */
export function isOffNearMiss(key) {
	return key !== "off" && OFF_NEAR_MISSES.includes(String(key).toLowerCase().replace(/[^a-z]/g, ""));
}

/** The entry's `off` (issue #1359): strictly boolean, beside `on` and `run` and nowhere else, and false when absent. */
function validateOff(entry, at, path) {
	for (const [label, source] of [["", entry], ["on.", entry.on], ["run.", entry.run]]) {
		for (const key of source !== null && typeof source === "object" ? Object.keys(source) : []) {
			if (isOffNearMiss(key) || (label !== "" && key === "off")) throw configError(`${at}: ${label}${key} is not a field -- did you mean "off": true, beside "on" and "run"? An automation is on unless that field is true, so a near miss is refused rather than dropped: ${path}`);
		}
	}
	if (entry.off === undefined) return false;
	if (typeof entry.off !== "boolean") throw configError(`${at}: off must be true or false (got ${JSON.stringify(entry.off)}): ${path}`);
	return entry.off;
}

/** An entry by its kind, whether it is on or off: `on` and `run`, validated whole. */
function normalizeKind(entry, index, path, state) {
	const at = triggerAt(index);

	const { on, run } = entry;
	if (on === null || typeof on !== "object") {
		throw configError(`${at}: "on" must be an object: ${path}`);
	}
	if (run === null || typeof run !== "object") {
		throw configError(`${at}: "run" must be an object: ${path}`);
	}
	for (const [label, source] of [["on", on], ["trigger", entry]]) {
		for (const key of Object.keys(source)) if (isSecretFilesNearMiss(key)) throw configError(`${at}: ${label}.${key} is not a field -- did you mean run.secretFiles?: ${path}`);
	}
	try { validateApprovalConfig(run); } catch (error) { throw configError(`${at}: ${error.message}: ${path}`); }
	// Joined from the set for the joined-vocabulary rule stated over the run.kind check below -- a type
	// added to the vocabulary can never be
	// refused by a message that does not mention it. This is also what keeps `DISARMED_TYPE` refused
	// when authored: it is deliberately not in ON_TYPES, so it reads here as any other unknown type.
	if (!ON_TYPES.has(on.type)) {
		throw configError(`${at}: on.type must be one of ${[...ON_TYPES].join("|")} (got ${JSON.stringify(on.type)}): ${path}`);
	}
	// The legal-values half of every message below is JOINED from the table rather than typed out, so a
	// forge added to the table can never be refused by a message that does not mention it -- which reads
	// to an operator as a bug in their file rather than in ours.
	if (!RUN_KINDS.includes(run.kind)) {
		throw configError(`${at}: run.kind must be one of ${RUN_KINDS.join("|")} (got ${JSON.stringify(run.kind)}): ${path}`);
	}

	validateMayMerge(run, on.type, at, path);
	// Issue #834: the merge grant, judged here once for every type, so a type it refuses hears why. Each normalizer that
	// accepts it (a cron run on a repository, label, issue) carries it in its run literal.
	try { validateMergeGrant(run, on.type); } catch (error) { throw configError(`${at}: ${error.message}: ${path}`); }
	// Issue #1309 part 3: the follow-up settings, judged here once for every type as the grant is, so a type that can have
	// none (an issue's close, a comment, a pull request, a cron or a watch rule, a local command) hears why instead of losing
	// the field.
	try { validateFollowUp(run, on.type); } catch (error) { throw configError(`${at}: ${error.message}: ${path}`); }
	// Issue #1310: a review after the checks, on an automation with no grant, judged here once for every type as the grant is.
	try { validateReview(run, on.type); } catch (error) { throw configError(`${at}: ${error.message}: ${path}`); }
	validateQuotaReserve(run, on.type, at, path);
	validatePlanCredit(run, on, at, path);
	validateOptionalModels(run, on.type, at, path);
	validateRetainSandbox(run, on.type, at, path);
	validateCouncilSwitch(run, on.type, at, path);
	validatePauseHours(run, on.type, at, path);
	validateTriggerSize(on, run, at, path);
	// Issue #1626: judged here once for every type, so a type it means nothing on hears why.
	const onlyWhenOff = validateOnlyWhenOff(run, on.type, state.watchSources, (why) => { throw configError(`${at}: ${why}: ${path}`); });
	const conditioned = (cron) => (onlyWhenOff === undefined ? cron : { ...cron, run: { ...cron.run, onlyWhenOff } });
	if (run.main !== undefined && on.type !== AFTER_MERGE_TYPE) throw configError(`${at}: run.main is only available on an after_merge trigger, which says whether main still works: ${path}`);
	const localEvent = run.kind === "local" && !["cron", "watch", AFTER_MERGE_TYPE].includes(on.type);
	if (!localEvent) {
		for (const key of ["forge", "debounceSeconds", "reviewAuthors", "closeActors"]) {
			if (on[key] !== undefined) throw configError(`${at}: on.${key} is only available on a forge event starting a local command: ${path}`);
		}
		if (run.worker !== undefined && !OWN_START_TYPES.includes(on.type)) throw configError(`${at}: run.worker is only available on local command events, cron and after_merge triggers: ${path}`);
	}
	if (localEvent) return normalizeLocalEvent(on, run, index, path, state);

	// The on x run matrix -- the trust boundary, fail-loud (mirrors the old schedules kind:github refusal).
	// Issue #1254: a roadmap's drive starts an issue's job as a label on that issue would, so only a label trigger may opt
	// in to it; every other type refuses the field, whatever its value.
	if (run?.roadmapDrive !== undefined && on.type !== "label") throw configError(`${at}: run.roadmapDrive is only available on a label trigger: a roadmap's drive starts an issue's job as its label would: ${path}`);
	// Issue #1316: likewise the record of a health target's repair, which is of runs a label starts on its issue.
	if (run?.healthRepair !== undefined && on.type !== "label") throw configError(`${at}: run.healthRepair is only available on a label trigger: it records what would be started on a health target's issue as its label starts it: ${path}`);
	if (on.type === "watch") return normalizeWatch(entry, index, path, state);
	if (on.type === AFTER_MERGE_TYPE) return normalizeAfterMerge(on, run, index, path, state);
	if (on.type === "cron") {
		// Issue #834: a cron trigger may name a repository on any forge instead of a folder. It still carries no webhook
		// delivery, number, title or body: its task is the file's, and its job opens one pull or merge request on
		// pi/issue-cron-<id>.
		if (CRON_FORGE_KINDS.includes(run.kind)) return conditioned(normalizeCronForge(on, run, index, path, state));
		if (run.kind !== "local") {
			throw configError(`${at}: a cron trigger has no webhook delivery, issue/PR number, title, or body; run.kind must be "local", or a forge (${FORGE_KINDS.join("|")}) with run.repository (got ${JSON.stringify(run.kind)}): ${path}`);
		}
		return conditioned(normalizeCron(on, run, index, path, state));
	}
	if (!isForgeKind(run.kind)) {
		throw configError(`${at}: a ${on.type} trigger is webhook-driven and produces a forge job; run.kind must be one of ${FORGE_KINDS.join("|")} (got ${JSON.stringify(run.kind)}): ${path}`);
	}
	// Issue #505: `run.portfolio` is cron-only, refused here for every webhook type at once (and before the disarmed
	// sentinel below, so a disarmed entry carrying it still refuses the file). A forge job is driven by text an issue or
	// pull request author chose, and it has no `/outbox`, so a plan channel there would hand budget authority to whoever
	// can open an issue. Any value is refused, `false` included: on a webhook kind the field has no meaning to state.
	// Issue #1254: a roadmap plan the same, for the same reason: what a project works on next is the operator's schedule's
	// to ask, never a forge user's text.
	if (run.roadmap !== undefined) throw configError(`${at}: run.roadmap is only available on a cron trigger: a ${on.type} trigger runs on text a forge user wrote, and a roadmap plan must come from a schedule the operator reviewed: ${path}`);
	if (run.portfolio !== undefined) {
		throw configError(`${at}: run.portfolio is only available on a cron trigger: a ${on.type} trigger runs on text a forge user wrote, and a budget plan must come from a schedule the operator reviewed: ${path}`);
	}
	let normalized;
	if (on.type === "label") normalized = normalizeLabel(on, run, index, path);
	else if (on.type === "comment") normalized = normalizeComment(on, run, index, path, state);
	else if (on.type === "issue") normalized = normalizeIssue(on, run, index, path);
	else normalized = normalizePullRequest(on, run, index, path);

	// A disarmed one-shot has validated IN FULL above (a disarmed entry with a malformed run still
	// refuses the file -- writeTriggers' fail-closed contract needs the whole file valid, and the
	// worker's disarm only ever ADDS one key to an entry that already passed). Only then does it
	// normalize to the sentinel, so its raw index survives and nothing downstream can match it.
	if (on.disarmed !== undefined) return { on: { type: DISARMED_TYPE }, run: {} };
	return normalized;
}

/**
 * Separate admission from execution: existing event validators judge only source selectors, while the local
 * normalizer keeps every local-workspace restriction. Neither half sees a fabricated event or executes code.
 */
function normalizeLocalEvent(on, run, index, path, state) {
	const at = triggerAt(index);
	if (!isForgeKind(on.forge)) throw configError(`${at}: a local event command requires on.forge (${FORGE_KINDS.join("|")}): ${path}`);
	if (typeof on.id !== "string" || !LOCAL_EVENT_ID_RE.test(on.id)) throw configError(`${at}: a local event command requires on.id (1 to 64 letters, digits, dot, underscore or dash, starting with a letter or digit): ${path}`);
	if (state.seenLocalEventIds.has(on.id)) throw configError(`${at}: duplicate local event on.id: ${path}`);
	state.seenLocalEventIds.add(on.id);
	const worker = validateWorker(run, at, path, true);
	if (run.command === undefined) throw configError(`${at}: a forge event may start a local run.command only, not a local flow: ${path}`);
	for (const key of ["portfolio", "roadmap", "roadmapDrive", "healthRepair", "repository"]) {
		if (run[key] !== undefined) throw configError(`${at}: run.${key} is not available on a local event command: ${path}`);
	}
	const debounceSeconds = on.debounceSeconds === undefined ? LOCAL_EVENT_DEBOUNCE_DEFAULT : on.debounceSeconds;
	if (!Number.isInteger(debounceSeconds) || debounceSeconds < 0 || debounceSeconds > LOCAL_EVENT_DEBOUNCE_MAX) throw configError(`${at}: on.debounceSeconds must be an integer from 0 to ${LOCAL_EVENT_DEBOUNCE_MAX}: ${path}`);
	let reviewAuthors;
	if (on.reviewAuthors !== undefined) {
		if (on.forge !== "github" || on.type !== "pull_request" || !Array.isArray(on.action) || !on.action.includes(REVIEW_ACTION)) throw configError(`${at}: on.reviewAuthors requires a GitHub local command on review_submitted: ${path}`);
		if (!Array.isArray(on.reviewAuthors) || on.reviewAuthors.length === 0 || on.reviewAuthors.length > REVIEW_AUTHORS_MAX || on.reviewAuthors.some((name) => typeof name !== "string" || !REVIEW_AUTHOR_LOGIN_RE.test(name)) || new Set(on.reviewAuthors).size !== on.reviewAuthors.length) throw configError(`${at}: on.reviewAuthors must contain 1 to ${REVIEW_AUTHORS_MAX} distinct exact lowercase GitHub logins (an App may end in [bot]): ${path}`);
		reviewAuthors = [...on.reviewAuthors];
	}
	let closeActors;
	if (on.closeActors !== undefined) {
		if (on.forge !== "github" || !["issue", "pull_request"].includes(on.type) || !Array.isArray(on.action) || on.action.length !== 1 || on.action[0] !== "closed") throw configError(`${at}: on.closeActors requires a GitHub local command on closed: ${path}`);
		if (!Array.isArray(on.closeActors) || on.closeActors.length === 0 || on.closeActors.length > REVIEW_AUTHORS_MAX || on.closeActors.some((name) => typeof name !== "string" || !REVIEW_AUTHOR_LOGIN_RE.test(name)) || new Set(on.closeActors).size !== on.closeActors.length) throw configError(`${at}: on.closeActors must contain 1 to ${REVIEW_AUTHORS_MAX} distinct exact lowercase GitHub logins (an App may end in [bot]): ${path}`);
		closeActors = [...on.closeActors];
	}
	// Azure's source validators require a clone repository for work items. A local command clones none;
	// this private placeholder satisfies only that execution check and is never returned or queued.
	const sourceRun = { kind: on.forge, command: run.command, ...(on.forge === "azure" && ["label", "comment"].includes(on.type) ? { repository: "local-command" } : {}) };
	let event;
	if (on.type === "label") event = normalizeLabel(on, sourceRun, index, path);
	else if (on.type === "comment") event = normalizeComment(on, sourceRun, index, path, { commentCounts: {} });
	else if (on.type === "issue") event = normalizeIssue(on, sourceRun, index, path);
	else event = normalizePullRequest(on, sourceRun, index, path);
	const local = normalizeCron({ type: "cron", id: on.id, pattern: "0 0 * * *" }, run, index, path, { seenCronIds: new Set() });
	if (on.disarmed !== undefined) return { on: { type: DISARMED_TYPE }, run: {} };
	return { on: { ...event.on, forge: on.forge, id: on.id, debounceSeconds, ...(reviewAuthors !== undefined ? { reviewAuthors } : {}), ...(closeActors !== undefined ? { closeActors } : {}) }, run: { ...local.run, worker } };
}

function normalizeWatch(entry, index, path, state) {
	const on = normalizeWatchRule(entry.on, state.watchSources);
	if (state.seenWatchIds.has(on.id)) throw configError("watch: duplicate trigger id");
	state.seenWatchIds.add(on.id);
	const raw = entry.run;
	const mode = raw.mode ?? "investigate";
	if (!["investigate", "issue"].includes(mode)) throw configError("watch: mode must be investigate or issue; direct fixes need a human approval");
	const allowed = new Set(["kind", "mode", "folder", "flow", "task", "excludeTools", "maxCostUsd", "provider", "model", "maxTurns", "models", "image", "backend", "secrets", "secretFiles", "secretBundle", "skillsDir", "issue", "queryLogs", "agent"]);
	for (const key of Object.keys(raw)) if (!allowed.has(key)) throw configError("watch: unsupported run field");
	if (raw.kind !== "local") throw configError("watch: run.kind must be local");
	let issue;
	if (raw.issue !== undefined) {
		const target = raw.issue;
		if (!target || typeof target !== "object" || Array.isArray(target) || Object.keys(target).some(k => !["kind", "repo", "closeAfter"].includes(k)) || !FORGE_KINDS.includes(target.kind) || typeof target.repo !== "string" || !/^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(target.repo)) throw configError("watch: issue requires a reviewed forge kind and owner/repository target");
		if (target.closeAfter !== undefined) watchDurationMs(target.closeAfter);
		issue = { kind: target.kind, repo: target.repo, ...(target.closeAfter !== undefined ? { closeAfter: target.closeAfter } : {}) };
		if (target.kind === "azure") throw configError("watch: Azure issue mode needs a reviewed project and work-item contract; use github, gitlab or forgejo");
		if (target.repo.split("/").some(part => part === "." || part === "..")) throw configError("watch: invalid issue repository");
	}
	if (mode === "issue") {
		if (!issue) throw configError("watch: issue mode requires run.issue");
		if (Object.keys(raw).some(k => !["kind", "mode", "issue"].includes(k))) throw configError("watch: issue mode cannot carry agent execution settings");
		if (entry.decide !== undefined) throw configError("watch: decide is configured on investigate rules with an issue fallback");
		return { on, run: { kind: "local", mode, issue } };
	}
	// Issue #1456: an investigation's turns may be lifted as any automation's may. Its dollar cap may not: it is required here, and
	// a word that lifts it is not the amount this asks for.
	const lifted = noLimitRefusal(raw.maxCostUsd, "watch: run.maxCostUsd", "an event starts each investigation with nobody asking, so it keeps a dollar cap");
	if (lifted !== null) throw configError(`${lifted}: ${path}`);
	if (raw.maxCostUsd === undefined || parseUsdMicros(raw.maxCostUsd, "watch: run.maxCostUsd") === null) throw configError("watch: investigate requires maxCostUsd");
	// Reuse the local execution validators with a synthetic schedule that is never returned or installed.
	// Every admitted field is projected above; webhook-only authority cannot enter through this path.
	const local = normalizeCron({ type: "cron", id: on.id, pattern: "0 0 * * *" }, { ...raw, packages: false, github: false }, index, path, { seenCronIds: new Set() });
	if (local.run.model?.startsWith("role:")) throw configError("watch: investigate requires an explicit chat model or the deployment default");
	if (local.run.backend && !["local", "podman"].includes(local.run.backend)) throw configError("watch: investigate requires a venue with read-only local bind mounts");
	const excludeTools = [...new Set([...(local.run.excludeTools ?? []), "edit", "write", "bash", "powershell"])];
	const queryLogs = raw.queryLogs !== undefined ? normalizeWatchQueries(raw.queryLogs) : undefined;
	if (Object.values(queryLogs ?? {}).some(query => query.credentialEnv && Object.hasOwn(raw.secretFiles ?? {}, query.credentialEnv))) {
		throw configError("watch: queryLogs credentialEnv requires an environment secret, not a file secret");
	}
	return { on, run: { ...local.run, mode, excludeTools, ...(issue ? { issue } : {}), ...(queryLogs !== undefined ? { queryLogs } : {}) }, ...(entry.decide !== undefined ? { decide: normalizeWatchDecisionConfig(entry.decide, issue, `${triggerAt(index)}, watch rule ${JSON.stringify(on.id)}`, path) } : {}) };
}

function normalizeWatchQueries(value) {
	if (!value || typeof value !== "object" || Array.isArray(value) || Object.keys(value).length > 16) throw configError("watch: queryLogs must name at most sixteen reviewed queries");
	const out = {};
	for (const [id, q] of Object.entries(value)) {
		if (!/^[a-z][a-z0-9_-]{0,63}$/.test(id) || !q || typeof q !== "object" || Object.keys(q).some(k => !["endpoint", "query", "credentialEnv"].includes(k)) || typeof q.query !== "string" || Buffer.byteLength(q.query) > 4096 || typeof q.endpoint !== "string" || (q.credentialEnv !== undefined && (typeof q.credentialEnv !== "string" || !ENV_NAME.test(q.credentialEnv)))) throw configError("watch: invalid reviewed log query");
		let url;
		try { url = new URL(q.endpoint); } catch { throw configError("watch: invalid log query endpoint"); }
		if (url.protocol !== "https:" || url.username || url.password || url.hash) throw configError("watch: log queries require HTTPS without URL credentials");
		out[id] = { endpoint: url.href, query: q.query, ...(q.credentialEnv ? { credentialEnv: q.credentialEnv } : {}) };
	}
	return out;
}

/**
 * A decision model reference as a watch rule's `decide` and a dispatcher admit one at load: the catalog's classifier of
 * that id (by its type, `builtinClassifier`), when the runner's bound prices its api, else null.
 */
function admittedDecisionModel(ref) {
	const i = ref.indexOf("/");
	const model = builtinClassifier(ref.slice(0, i), ref.slice(i + 1));
	return model && runnerPricesApi(model.api) ? model : null;
}

function normalizeWatchDecisionConfig(value, issue, at, path) {
	if (!issue) throw configError("watch: decide requires a reviewed run.issue fallback");
	if (!value || typeof value !== "object" || Array.isArray(value) || Object.keys(value).some(k => !["model", "maxCostUsd", "questions", "act", "fields", "shadow"].includes(k))) throw configError("watch: invalid decide block");
	if (typeof value.model !== "string" || !/^[A-Za-z0-9_.-]+\/[A-Za-z0-9_./:@~-]+$/.test(value.model) || value.maxCostUsd === undefined) throw configError("watch: decide requires a model and cost cap");
	parseUsdMicros(value.maxCostUsd, "watch: decide.maxCostUsd");
	if (value.shadow !== undefined && typeof value.shadow !== "boolean") throw configError("watch: decide.shadow must be boolean");
	const { shadow = true, ...policy } = value;
	// A classifier on an api the runner's bound does not price would be refused inside its container under the decision's
	// cap, after a container started: refused here instead (runnerPricesApi).
	const checked = validateWatchDecision({ ...policy, maxCostUsd: String(policy.maxCostUsd) }, { resolveModel: admittedDecisionModel });
	// The refusal names the rule and its model, as a dispatcher's names the dispatcher, so `triggers check` says which rule to
	// fix (#1563: a pi bump that drops a decision model refuses the whole file here). The model passed the reference shape
	// above, so it holds nothing a line could not show.
	if (!checked.ok) {
		const why = admittedDecisionModel(value.model) === null ? `its model ${JSON.stringify(value.model)} is not a catalog classifier priced on its input alone whose api the cost bound prices` : `its model ${JSON.stringify(value.model)} is admitted, so its questions or act are what is refused`;
		throw configError(`${at}: watch: decide-refused; ${why}; require a known input-only classifier whose api the cost bound prices, and bounded questions: ${path}`);
	}
	return { ...checked.config, shadow };
}

/** The id of a start the worker makes by itself, a schedule's or a test's of main, unique among both. */
function ownStartId(on, index, path, state, word = "cron") {
	const at = triggerAt(index);

	const id = on.id;
	if (!isNonEmptyString(id)) {
		throw configError(`${at}: ${word} on.id must be a non-empty string: ${path}`);
	}
	if (id.includes(":")) {
		throw configError(`${word} trigger "${id}": on.id must not contain ":" -- it corrupts the repeat:<id>:<millis> jobId parsing in the stall guard: ${path}`);
	}
	if (!ID_CHARSET.test(id)) {
		throw configError(`${word} trigger "${id}": on.id must match [A-Za-z0-9._-]+: ${path}`);
	}
	if (id.length > CRON_ID_MAX) {
		throw configError(`${at}: ${word} on.id is ${id.length} characters, more than ${CRON_ID_MAX}: each run's job id is repeat:<id>:<up to ${SLOT_DIGITS_MAX} digits> and must stay within the ${RUN_ID_READ_MAX} characters the readers take, so a longer id would run with no surface naming it: ${path}`);
	}
	if (state.seenCronIds.has(id)) {
		throw configError(`${word} trigger "${id}": duplicate on.id (cron ids must be unique): ${path}`);
	}
	state.seenCronIds.add(id);
	return id;
}

/**
 * A cron trigger's `on.id` and `on.pattern`, the checks every cron entry makes, local or on a repository. Records the id
 * as seen, so a duplicate is refused whichever kind either entry is.
 */
function cronIdentity(on, index, path, state) {
	const id = ownStartId(on, index, path, state);
	const pattern = on.pattern;
	if (!isNonEmptyString(pattern)) {
		throw configError(`cron trigger "${id}": on.pattern must be a non-empty string: ${path}`);
	}
	const fieldCount = pattern.trim().split(/\s+/).length;
	if (fieldCount !== 5 && fieldCount !== 6) {
		throw configError(`cron trigger "${id}": on.pattern must have 5 or 6 space-separated fields, got ${fieldCount}: ${path}`);
	}
	return { id, pattern };
}

/** The forges a cron trigger may run on (issue #834): every forge a job can run against. */
export const CRON_FORGE_KINDS = FORGE_KINDS;

/**
 * A cron run on a repository works on the branch `pi/issue-cron-<on.id>`, so its id is held to what a branch name can carry
 * whole: no dot (`..`, a trailing `.` and `.lock` are refused by git), 1 to 64 characters, letters, digits, dash and
 * underscore, starting and ending with a letter or digit.
 */
export const CRON_FORGE_ID_RE = /^[A-Za-z0-9](?:[A-Za-z0-9_-]{0,62}[A-Za-z0-9])?$/;

/** A GitHub `owner/name`: an owner of letters, digits and single inner dashes, at most 39, and a name that is not `.`, `..` or one ending `.git`. */
const GITHUB_REPOSITORY_RE = /^[A-Za-z0-9](?:-?[A-Za-z0-9]){0,38}\/(?!\.\.?$)(?![A-Za-z0-9._-]*\.git$)[A-Za-z0-9._-]{1,100}$/;
/** One GitLab path segment, a Forgejo owner or name: letters, digits, `_`, `.` and `-`, never `.` or `..` alone, never ending `.git`. */
const PATH_SEGMENT_RE = /^(?!\.\.?$)(?![A-Za-z0-9._-]*\.git$)[A-Za-z0-9_.][A-Za-z0-9_.-]{0,254}$/;
/** An Azure DevOps project or repository name: no control character, slash or backslash, no surrounding space. */
const AZURE_NAME_RE = /^(?! )[^\x00-\x1f\x7f/\\]{1,128}(?<! )$/;

/**
 * Each forge's repository as a cron entry names it, and what the refusal calls that shape (issue #834): a GitHub or
 * Forgejo `owner/name`, a GitLab project's whole path (`group/sub/project`, every segment kept, which the worker sends
 * to GitLab's API URL-encoded and clones whole), and an Azure DevOps `Project/repository`.
 */
const CRON_REPOSITORY = Object.freeze({
	github: Object.freeze({ shape: "owner/name", ok: (r) => GITHUB_REPOSITORY_RE.test(r) }),
	forgejo: Object.freeze({ shape: "owner/name", ok: (r) => r.split("/").length === 2 && r.split("/").every((x) => PATH_SEGMENT_RE.test(x)) }),
	gitlab: Object.freeze({ shape: "the project's path, group/project or group/subgroup/project", ok: (r) => r.length <= 1024 && r.split("/").length >= 2 && r.split("/").every((x) => PATH_SEGMENT_RE.test(x)) }),
	azure: Object.freeze({ shape: "Project/repository", ok: (r) => r.split("/").length === 2 && r.split("/").every((x) => AZURE_NAME_RE.test(x)) }),
});

/**
 * The `run` keys a cron run on a repository refuses by name (issue #834), each with no meaning there: a folder, the local
 * token flag and a budget plan are the local run's; a command, resume, questions, approval gates, a status comment,
 * recovery, replicas, waiting and standing instructions need an issue, a lineage or a second prompt the run does not
 * have. `run.task` is its whole prompt, as on a local cron run, so standing instructions go at its top.
 */
const CRON_FORGE_REFUSED = Object.freeze(["folder", "github", "command", "portfolio", "roadmap", "resume", "awaitInput", "statusComment", "recover", "replicas", "waitFor", "instructions", "gates", "gateTimeout", "gateBudgetRaiseUsd"]);

/**
 * A cron trigger on a repository (issue #834): `run.kind` a forge of `CRON_FORGE_KINDS`, `run.repository` its
 * `owner/name`, `run.flow` and `run.task` from this reviewed file. No event text exists for it, so nothing a forge user
 * wrote reaches its prompt. It normalizes to a forge run with the cron entry's `on`; the worker owns it like any cron
 * entry and queues a forge job (`schedules.mjs`).
 */
function normalizeCronForge(on, run, index, path, state) {
	const { id, pattern } = cronIdentity(on, index, path, state);
	if (!CRON_FORGE_ID_RE.test(id)) {
		const at = `cron trigger "${id}"`;
		throw configError(`${at}: a cron run on a repository works on the branch pi/issue-cron-<on.id>, so on.id must be 1 to 64 letters, digits, dash or underscore, starting and ending with a letter or digit: ${path}`);
	}
	const { mergeGrant, review } = { mergeGrant: validateMergeGrant(run, "cron"), review: validateReview(run, "cron") };
	return { on: { type: "cron", id, pattern }, run: repositoryRun(on, run, id, path, { mergeGrant, review }) };
}

/**
 * The `run` of a start the worker makes by itself on a repository, a schedule's or a test's of main (`word`, `what`): its forge, its
 * repository, its skill and its task from this reviewed file, and what every forge run may set beside them.
 */
function repositoryRun(on, run, id, path, { mergeGrant, review, word = "cron", what = "a cron run on a repository" } = {}) {
	const at = `${word} trigger "${id}"`;
	for (const key of CRON_FORGE_REFUSED) {
		if (run[key] !== undefined) throw configError(`${at}: run.${key} is not available on ${what}: ${path}`);
	}
	const raw = run.repository;
	const repositoryRule = CRON_REPOSITORY[run.kind];
	if (typeof raw !== "string" || !repositoryRule.ok(raw)) {
		throw configError(`${at}: ${what} must set run.repository to the repository's ${repositoryRule.shape} (got ${JSON.stringify(raw)}): ${path}`);
	}
	if (!isNonEmptyString(run.flow)) throw configError(`${at}: run.flow must be a non-empty string: ${path}`);
	validateFlowName(run, at, path);
	if (!isNonEmptyString(run.task)) throw configError(`${at}: run.task must be a non-empty string: ${path}`);
	const worker = validateWorker(run, at, path);
	const packages = validatePackagesFlag(run, at, path);
	const image = validateImageRef(run, at, path);
	const skillsDir = validateSkillsDir(run, at, path);
	const { progress, proposeViews } = validateProgressFlags(run, at, path, { onType: "cron" });
	const steer = validateSteerFlag(run, at, path);
	validateNumber(on, at, path, { onType: "cron" });
	validateOnce(on, run, at, path, { onType: "cron" });
	validateDisarmed(on, at, path, { onType: "cron" });
	const secrets = validateSecrets(run, at, path);
	const secretFiles = validateSecretFiles(run, at, path);
	const secretsProfile = validateSecretsProfile(run, at, path);
	const secretBundle = validateSecretBundleFlag(on, run, at, path);
	const backend = validateBackend(on, run, at, path, { localWorkspace: false });
	const excludeTools = validateExcludeTools(on, run, at, path);
	const excludeExtensions = validateExcludeExtensions(on, run, at, path);
	const excludeExtensionTools = validateExcludeExtensionTools(on, run, at, path);
	const mcp = validateMcp(on, run, at, path, { kind: run.kind });
	const privateEndpoints = validatePrivateEndpoints(on, run, at, path);
	const egress = validateEgress(on, run, at, path);
	const logins = validateLogins(on, run, at, path);
	const onlyLogins = validateOnlyLogins(on, run, at, path);
	const locks = validateLocks(on, run, at, path);
	const thinkingLevel = validateThinkingLevel(on, run, at, path);
	const requires = validateRequires(on, run, at, path);
	const ref = validateRunModel(on, run, at, path);
	return { kind: run.kind, repository: raw, ...(mergeGrant !== undefined && { mergeGrant }), ...(review !== undefined && { review }), ...(worker !== undefined && { worker }), flow: run.flow, task: run.task, provider: ref.provider, model: ref.model, maxTurns: ref.maxTurns, packages, image, ...(skillsDir !== undefined && { skillsDir }), ...(secrets !== undefined && { secrets }), ...(secretFiles !== undefined && { secretFiles }), ...(secretsProfile !== undefined && { secretsProfile }), ...(secretBundle !== undefined && { secretBundle }), ...(backend !== undefined && { backend }), ...(excludeTools !== undefined && { excludeTools }), ...(excludeExtensions !== undefined && { excludeExtensions }), ...(excludeExtensionTools !== undefined && { excludeExtensionTools }), ...(mcp !== undefined && { mcp }), ...(privateEndpoints !== undefined && { privateEndpoints }), ...(egress !== undefined && { egress }), ...(logins !== undefined && { logins }), ...(onlyLogins !== undefined && { onlyLogins }), ...(locks !== undefined && { locks }), ...(thinkingLevel !== undefined && { thinkingLevel }), ...validateKnowledgeFlags(run, at, path), ...validateAgent(on, run, at, path), ...(requires !== undefined && { requires }), ...(ref.models !== undefined && { models: ref.models }), ...(ref.fallbackModels !== undefined && { fallbackModels: ref.fallbackModels }), ...(ref.modelSelection !== undefined && { modelSelection: ref.modelSelection }), ...(ref.auxiliaryModels !== undefined && { auxiliaryModels: ref.auxiliaryModels }), ...(ref.maxCostUsd !== undefined && { maxCostUsd: ref.maxCostUsd }), ...(ref.maxSubscriptionUsd !== undefined && { maxSubscriptionUsd: ref.maxSubscriptionUsd }), ...(ref.idleTimeoutMinutes !== undefined && { idleTimeoutMinutes: ref.idleTimeoutMinutes }), ...(ref.stallTimeoutMinutes !== undefined && { stallTimeoutMinutes: ref.stallTimeoutMinutes }), ...(ref.maxMinutes !== undefined && { maxMinutes: ref.maxMinutes }), ...(progress !== undefined && { progress }), ...(proposeViews !== undefined && { proposeViews }), ...(steer !== undefined && { steer }) };
}

/** The `run` keys an after_merge trigger that reads the repository's own checks holds: it starts no run, so nothing of a run is set. */
const MAIN_CHECKS_KEYS = Object.freeze(["kind", "repository", "main"]);
const MAIN_KEYS = Object.freeze(["proof", "hold", "fix", "status"]);

/** One After a merge automation that is on for each repository: two would hold each other's fix back and open a task each for one failure. */
function oneMainEach(triggers, path) {
	const seen = new Map();
	for (const { on, run } of triggers) {
		if (on.type !== AFTER_MERGE_TYPE) continue;
		const repository = `${run.kind}:${run.repository.toLowerCase()}`;
		const other = seen.get(repository);
		if (other !== undefined) throw configError(`${AFTER_MERGE_TYPE} trigger "${on.id}": "${other}" tests ${run.repository} already, and a repository has one test of main: name all paths in one on.paths, or switch one off: ${path}`);
		seen.set(repository, on.id);
	}
}

/**
 * A test of main after a merge (issue #1581, `REQ-MAIN-AFTER-MERGE`): `on.paths` the files whose change asks for one, `run.main` what
 * proves that main works and what follows where it does not. With `proof: "skill"`, the default, `run` is a run on that repository as a
 * schedule's is; with `"checks"` it starts none and reads the forge's own result.
 */
function normalizeAfterMerge(on, run, index, path, state) {
	const id = ownStartId(on, index, path, state, AFTER_MERGE_TYPE);
	const at = `${AFTER_MERGE_TYPE} trigger "${id}"`;
	const fail = (message) => configError(`${at}: ${message}: ${path}`);
	if (!CRON_FORGE_ID_RE.test(id)) throw fail("on.id must be 1 to 64 letters, digits, dash or underscore, starting and ending with a letter or digit");
	for (const key of Object.keys(on)) if (!["type", "id", "paths"].includes(key)) throw fail(`on.${key} is not a field of an after_merge trigger (it takes id and paths)`);
	if (!Array.isArray(on.paths) || on.paths.length === 0 || on.paths.length > MAIN_PATHS_MAX) throw fail(`on.paths must list 1 to ${MAIN_PATHS_MAX} paths: a merge that changes one of them asks for a test ("**" for every merge)`);
	for (const glob of on.paths) {
		const problem = globProblem(glob);
		if (problem !== null) throw fail(`on.paths: ${problem}`);
	}
	if (!AFTER_MERGE_FORGES.includes(run.kind)) throw fail(`run.kind must be one of ${AFTER_MERGE_FORGES.join("|")}: main is not tested on another forge yet (got ${JSON.stringify(run.kind)})`);
	const raw = run.main ?? {};
	if (raw === null || typeof raw !== "object" || Array.isArray(raw)) throw fail("run.main must be an object");
	for (const key of Object.keys(raw)) if (!MAIN_KEYS.includes(key)) throw fail(`run.main.${key} is not a field (it takes ${MAIN_KEYS.join(", ")})`);
	const proof = raw.proof ?? "skill";
	if (!MAIN_PROOFS.includes(proof)) throw fail(`run.main.proof must be one of ${MAIN_PROOFS.join("|")} (got ${JSON.stringify(proof)})`);
	for (const key of ["hold", "status"]) if (raw[key] !== undefined && typeof raw[key] !== "boolean") throw fail(`run.main.${key} must be true or false`);
	if (raw.fix !== undefined && (!isNonEmptyString(raw.fix) || raw.fix.length > MAIN_FIX_LABEL_MAX || /[\u0000-\u001f\u007f]/.test(raw.fix))) throw fail(`run.main.fix must be the label that starts the automation that fixes main, 1 to ${MAIN_FIX_LABEL_MAX} characters`);
	const main = { proof, hold: raw.hold !== false, ...(raw.fix !== undefined && { fix: raw.fix }), status: raw.status === true };
	const own = { type: AFTER_MERGE_TYPE, id, paths: [...on.paths] };
	if (proof === "checks") {
		for (const key of Object.keys(run)) if (!MAIN_CHECKS_KEYS.includes(key)) throw fail(`run.${key} is not available where the checks on main are the proof: nothing runs`);
		if (typeof run.repository !== "string" || !CRON_REPOSITORY[run.kind].ok(run.repository)) throw fail(`run.repository must be the repository's ${CRON_REPOSITORY[run.kind].shape} (got ${JSON.stringify(run.repository)})`);
		return { on: own, run: { kind: run.kind, repository: run.repository, main } };
	}
	return { on: own, run: { ...repositoryRun(on, run, id, path, { word: AFTER_MERGE_TYPE, what: "a test of main after a merge" }), main } };
}

/** Whether a normalized or raw trigger entry is a cron run on a repository (issue #834). */
export function isCronForgeEntry(entry) {
	return entry?.on?.type === "cron" && CRON_FORGE_KINDS.includes(entry?.run?.kind);
}

function normalizeCron(on, run, index, path, state) {
	const { id, pattern } = cronIdentity(on, index, path, state);

	// FIRST among the run checks (all four normalizers do this), so a command-only entry is never told to
	// add the flow it deliberately does not have, and a flow+command entry gets the exclusion message
	// rather than whichever single-field check happens to run first.
	const command = validateCommand(run, `cron trigger "${id}"`, path, { onType: "cron" });
	const worker = validateWorker(run, `cron trigger "${id}"`, path);

	if (!isNonEmptyString(run.folder)) {
		throw configError(`cron trigger "${id}": run.folder must be a non-empty string: ${path}`);
	}
	if (command === undefined && !isNonEmptyString(run.flow)) {
		throw configError(`cron trigger "${id}": run.flow must be a non-empty string (or use run.command): ${path}`);
	}
	// Gated on the flow path only: a command job's prompt IS the command line, and validateCommand has
	// already refused any run.task written beside one.
	if (command === undefined && !isNonEmptyString(run.task)) {
		throw configError(`cron trigger "${id}": run.task must be a non-empty string: ${path}`);
	}

	// Cron jobs are the zero-GitHub path by default; `run.github: true` is the per-trigger opt-in that
	// makes the worker mint the same scoped per-job token the github path mints, so the container can use
	// the gh CLI (INT-TRIGGERS-FILE-CONTRACT). Strictly boolean, fail-loud: a truthy string like "true"
	// silently opting a trigger into a credential is exactly the drift this validator exists to refuse.
	if (run.github !== undefined && typeof run.github !== "boolean") {
		throw configError(`cron trigger "${id}": run.github must be true or false when present: ${path}`);
	}

	const packages = validatePackagesFlag(run, `cron trigger "${id}"`, path);
	const image = validateImageRef(run, `cron trigger "${id}"`, path);
	const skillsDir = validateSkillsDir(run, `cron trigger "${id}"`, path);
	validateInstructions(run, `cron trigger "${id}"`, path, { cron: true });
	// RETURNED, not discarded like validateReplicas below, because `resume` still has a legal value on a
	// cron entry: only `true` is refused (the local path has nothing to resume with), so what survives is
	// `false` or absent. Both must keep reaching the job payload unchanged -- an operator who wrote down
	// today's default must not get a `data` that disagrees with the file they reviewed.
	const resume = validateResumeFlag(run, `cron trigger "${id}"`, path);
	// Called for its refusal only (issues #625, #917): a cron run is local, and a local run has no issue or pull request
	// to ask on, so `true` is refused in either mode and the returned `run` grows no `awaitInput` key, exactly as it grows
	// no `replicas` one.
	validateAwaitInputFlag(run, `cron trigger "${id}"`, path);
	// Returned: run.progress is legal on cron, and run.statusComment survives only as `false` (issue #644).
	const { progress, statusComment, proposeViews } = validateProgressFlags(run, `cron trigger "${id}"`, path, { onType: "cron" });
	// Returned, statusComment's posture (issue #645): `true` is refused on cron, so run.recover survives only as `false`.
	const recover = validateRecoverFlag(run, `cron trigger "${id}"`, path, { onType: "cron" });
	// Returned, run.progress's posture (issue #646): steering is legal on cron, an operator can steer a folder job too.
	const steer = validateSteerFlag(run, `cron trigger "${id}"`, path);
	// Called and DISCARDED: on a cron trigger this can only refuse, and the refusal is the point. The
	// returned `run` below deliberately grows no `replicas` key -- a cron entry can never carry one.
	validateReplicas(run, `cron trigger "${id}"`, path);
	// Same posture for the close-trigger fields (issue #231): none has a legal value on cron.
	validateNumber(on, `cron trigger "${id}"`, path, { onType: "cron" });
	validateOnce(on, run, `cron trigger "${id}"`, path, { onType: "cron" });
	validateDisarmed(on, `cron trigger "${id}"`, path, { onType: "cron" });
	const secrets = validateSecrets(run, `cron trigger "${id}"`, path);
	const secretFiles = validateSecretFiles(run, `cron trigger "${id}"`, path);
	const secretsProfile = validateSecretsProfile(run, `cron trigger "${id}"`, path);
	const secretBundle = validateSecretBundleFlag(on, run, `cron trigger "${id}"`, path);
	const backend = validateBackend(on, run, `cron trigger "${id}"`, path, { localWorkspace: true });
	// Called for its refusal only: the returned `run` below deliberately grows no `waitFor` key, exactly as
	// it grows no `replicas` one, because a cron entry can never carry either (issue #230).
	validateWaitFor(on, run, `cron trigger "${id}"`, path, { onType: "cron" });
	// A cron job's session narrows like any other: the field selects what the container's agent can do,
	// which is orthogonal to what triggered it (issue #291).
	const excludeTools = validateExcludeTools(on, run, `cron trigger "${id}"`, path);
	const excludeExtensions = validateExcludeExtensions(on, run, `cron trigger "${id}"`, path);
	const excludeExtensionTools = validateExcludeExtensionTools(on, run, `cron trigger "${id}"`, path);
	const mcp = validateMcp(on, run, `cron trigger "${id}"`, path, { kind: "local" });
	const privateEndpoints = validatePrivateEndpoints(on, run, `cron trigger "${id}"`, path);
	const egress = validateEgress(on, run, `cron trigger "${id}"`, path);
	const logins = validateLogins(on, run, `cron trigger "${id}"`, path);
	const onlyLogins = validateOnlyLogins(on, run, `cron trigger "${id}"`, path);
	const locks = validateLocks(on, run, `cron trigger "${id}"`, path);
	const thinkingLevel = validateThinkingLevel(on, run, `cron trigger "${id}"`, path);
	const requires = validateRequires(on, run, `cron trigger "${id}"`, path);
	// Validated since #502; before it these three were copied untouched, so `run.provider: 7` loaded.
	const ref = validateRunModel(on, run, `cron trigger "${id}"`, path);
	// Issue #505: the portfolio flag. Strictly boolean, the house rule (`run.github`'s reason: a truthy string must not
	// quietly arm budget authority). `true` beside `run.command` is refused: a plan is written by a flow's judgement,
	// and a command has no committed skill to review. `false` is today's default and is carried, `run.resume`'s rule.
	const portfolio = validatePortfolio(run, command, `cron trigger "${id}"`, path);
	// Issue #1254: the roadmap flag, `{ project }`: the job may send its project's roadmap back through
	// `/outbox/roadmap.json`. Beside a command or the portfolio flag it is refused: one flow's judgement writes one plan.
	const roadmap = validateRoadmap(run, command, portfolio, `cron trigger "${id}"`, path);

	// provider/model/maxTurns stay absent when omitted so the value resolves at job start against the
	// settings overlay/env, not a default frozen here (INT-CONFIG-OVERLAY-CONTRACT). github/packages/image stay
	// absent the same way -- and that matters more for `packages` now that absent means LOAD: writing a
	// `true` in here would make the schedule payload claim an opt-in the operator never wrote, and would
	// freeze today's default into every stored repeatable.
	return {
		on: { type: "cron", id, pattern },
		run: { kind: "local", folder: run.folder, ...(worker !== undefined && { worker }), flow: run.flow, task: run.task, provider: ref.provider, model: ref.model, maxTurns: ref.maxTurns, github: run.github, packages, image, resume, ...(command !== undefined && { command }), ...(skillsDir !== undefined && { skillsDir }), ...(secrets !== undefined && { secrets }), ...(secretFiles !== undefined && { secretFiles }), ...(secretsProfile !== undefined && { secretsProfile }), ...(secretBundle !== undefined && { secretBundle }), ...(backend !== undefined && { backend }), ...(excludeTools !== undefined && { excludeTools }), ...(excludeExtensions !== undefined && { excludeExtensions }), ...(excludeExtensionTools !== undefined && { excludeExtensionTools }), ...(mcp !== undefined && { mcp }), ...(privateEndpoints !== undefined && { privateEndpoints }), ...(egress !== undefined && { egress }), ...(logins !== undefined && { logins }), ...(onlyLogins !== undefined && { onlyLogins }), ...(locks !== undefined && { locks }), ...(thinkingLevel !== undefined && { thinkingLevel }), ...validateKnowledgeFlags(run, `cron trigger "${id}"`, path), ...validateAgent(on, run, `cron trigger "${id}"`, path), ...(requires !== undefined && { requires }), ...(ref.models !== undefined && { models: ref.models }), ...(ref.fallbackModels !== undefined && { fallbackModels: ref.fallbackModels }), ...(ref.modelSelection !== undefined && { modelSelection: ref.modelSelection }), ...(ref.auxiliaryModels !== undefined && { auxiliaryModels: ref.auxiliaryModels }), ...(ref.maxCostUsd !== undefined && { maxCostUsd: ref.maxCostUsd }), ...(ref.maxSubscriptionUsd !== undefined && { maxSubscriptionUsd: ref.maxSubscriptionUsd }), ...(ref.idleTimeoutMinutes !== undefined && { idleTimeoutMinutes: ref.idleTimeoutMinutes }), ...(ref.stallTimeoutMinutes !== undefined && { stallTimeoutMinutes: ref.stallTimeoutMinutes }), ...(ref.maxMinutes !== undefined && { maxMinutes: ref.maxMinutes }), ...(portfolio !== undefined && { portfolio }), ...(roadmap !== undefined && { roadmap }), ...(progress !== undefined && { progress }), ...(proposeViews !== undefined && { proposeViews }), ...(statusComment !== undefined && { statusComment }), ...(recover !== undefined && { recover }), ...(steer !== undefined && { steer }) },
	};
}

/**
 * `run.roadmapDrive` on a label trigger (issue #1254, drive): `{ project }`, the project whose roadmap's drive
 * may start this trigger's job for an item in Now, or undefined. Refused beside `run.command` (drive starts a flow) and
 * beside `run.mergeGrant`: a run drive starts never merges on its own, whatever its trigger grants others.
 */
function validateRoadmapDrive(run, command, mergeGrant, at, path) {
	const drive = run.roadmapDrive;
	if (drive === undefined) return undefined;
	if (drive === null || typeof drive !== "object" || Array.isArray(drive) || Object.keys(drive).some((k) => k !== "project")) throw configError(`${at}: run.roadmapDrive must be { "project": "<id>" }: ${path}`);
	if (typeof drive.project !== "string" || !PROJECT_ID_RE.test(drive.project)) throw configError(`${at}: run.roadmapDrive.project must be a project id (lowercase letters, digits and '-', at most 32 characters): ${path}`);
	if (command !== undefined) throw configError(`${at}: run.roadmapDrive cannot be set beside run.command: drive starts a flow's job: ${path}`);
	if (run.replicas !== undefined && run.replicas !== 1) throw configError(`${at}: run.roadmapDrive cannot be set beside run.replicas: drive starts one run for one item: ${path}`);
	return { project: drive.project };
}

/**
 * `run.healthRepair` on a label trigger (issue #1316): `{ project }`, the project whose health targets' issues this trigger's
 * job would repair, or undefined. A record only (`health-repair.mjs`): nothing reads it to start a run. The shape and the
 * refusals are `run.roadmapDrive`'s, so what is compared now is what a later release could start.
 */
function validateHealthRepair(run, command, at, path) {
	const repair = run.healthRepair;
	if (repair === undefined) return undefined;
	if (repair === null || typeof repair !== "object" || Array.isArray(repair) || Object.keys(repair).some((k) => k !== "project")) throw configError(`${at}: run.healthRepair must be { "project": "<id>" }: ${path}`);
	if (typeof repair.project !== "string" || !PROJECT_ID_RE.test(repair.project)) throw configError(`${at}: run.healthRepair.project must be a project id (lowercase letters, digits and '-', at most 32 characters): ${path}`);
	if (command !== undefined) throw configError(`${at}: run.healthRepair cannot be set beside run.command: a repair is a flow's job: ${path}`);
	if (run.replicas !== undefined && run.replicas !== 1) throw configError(`${at}: run.healthRepair cannot be set beside run.replicas: a repair is one run for one issue: ${path}`);
	return { project: repair.project };
}

/**
 * `run.roadmap` on a cron trigger (issue #1254): `{ project }`, the project whose roadmap the job keeps, or undefined.
 * Any other shape, a project id that is not one, or the flag beside `run.command` or `run.portfolio: true` refuses the
 * file: a roadmap is written by a flow's judgement, and one job writes one plan.
 */
function validateRoadmap(run, command, portfolio, at, path) {
	const roadmap = run.roadmap;
	if (roadmap === undefined) return undefined;
	if (roadmap === null || typeof roadmap !== "object" || Array.isArray(roadmap) || Object.keys(roadmap).some((k) => k !== "project")) throw configError(`${at}: run.roadmap must be { "project": "<id>" }: ${path}`);
	if (typeof roadmap.project !== "string" || !PROJECT_ID_RE.test(roadmap.project)) throw configError(`${at}: run.roadmap.project must be a project id (lowercase letters, digits and '-', at most 32 characters): ${path}`);
	if (command !== undefined) throw configError(`${at}: run.roadmap cannot be set beside run.command: a roadmap is written by a flow's judgement, and a command has no committed skill to review: ${path}`);
	if (portfolio === true) throw configError(`${at}: run.roadmap cannot be set beside run.portfolio: one job writes one plan: ${path}`);
	return { project: roadmap.project };
}

/**
 * `run.portfolio` on a cron trigger (issue #505): the job may send a priorities plan back through
 * `/outbox/priorities.json`. Returns the flag, or undefined when absent, so an unflagged entry normalizes
 * byte-identically. Reviewed-file-only, like `run.secrets`: no tool and no panel key writes it.
 */
function validatePortfolio(run, command, at, path) {
	const portfolio = run.portfolio;
	if (portfolio === undefined) return undefined;
	if (typeof portfolio !== "boolean") {
		throw configError(`${at}: run.portfolio must be true or false when present: ${path}`);
	}
	if (portfolio === true && command !== undefined) {
		throw configError(`${at}: run.portfolio cannot be set beside run.command: a budget plan is written by a flow's judgement, and a command has no committed skill to review: ${path}`);
	}
	return portfolio;
}

/**
 * Validate the per-trigger `run.packages` flag, shared by all four normalizers. It is an opt-OUT: the pi
 * packages an operator pinned into the global overlay load for every job, and `run.packages: false` is how a
 * single trigger withholds them (INT-TRIGGERS-FILE-CONTRACT, REQ-GLOBAL-PI-OVERLAY). Absent and `true` both
 * mean load; the default is resolved by the worker (run-container.mjs), never frozen into the file here.
 *
 * Still strictly boolean and still fail-loud, because the failure mode a loose parse produces has flipped
 * rather than gone away: `"false"` as a string is a trigger whose operator believes it runs no third-party
 * code while it loads all of it. A validator that accepted the string would make that belief undetectable.
 *
 * `at` is the caller's message prefix -- cron names its id, the webhook normalizers name their file index --
 * so every rejection still points at the entry the operator actually wrote. Returns the flag, undefined
 * when absent, so an unflagged trigger normalizes byte-identically to today's.
 */
function validatePackagesFlag(run, at, path) {
	if (run.packages !== undefined && typeof run.packages !== "boolean") {
		throw configError(`${at}: run.packages must be true or false when present: ${path}`);
	}
	return run.packages;
}

/**
 * Validate the per-trigger `run.resume` flag, shared by all four normalizers (REQ-RESUMABLE-SESSION).
 *
 * An opt-IN, and the POLARITY IS THE OPPOSITE of `run.packages` above -- deliberately, because the two
 * flags gate different kinds of thing. Staging a pi package is an operator act already performed, so the
 * set they staged is the set their jobs get and a trigger opts out. Persisting a session transcript is a
 * DISCLOSURE: the agent's full working history -- tool output, file contents, its own reasoning -- written
 * to host disk and replayed into a later job on the same key. Disclosures default off. Absent and `false`
 * both mean today's behaviour, with not one byte written to disk and no /session mount in the argv.
 *
 * REFUSED on a CRON trigger, and the refusal is the honest half of this validator rather than a limit of
 * the feature. `resolveSession` is handed to the FORGE preparers only (prepare.mjs); the local branch
 * returns before it is ever in scope, and prepare-local.mjs contains no session code at all -- so an armed
 * cron trigger stages no transcript, mounts no /session, promotes nothing, and then exits 0 as though it
 * had. `validateReplicas` states the argument in one line and it applies verbatim here: a field accepted
 * where it does nothing is how an operator comes to trust one that does nothing.
 *
 * "NOT YET COVERED", not impossible -- a distinction this file keeps because the two are different facts
 * and an operator planning work needs the right one. `run.replicas` carried the same wording for the same
 * reason until #187 closed its gap; this one is still open, which is why the phrasing outlived it. The local key already exists and is
 * the strongest key in this feature: session-key.mjs keys a cron job on its scheduler id, which is
 * operator-authored, unique across the file, stable across fires, and chosen by nobody untrusted. Nothing
 * reaches it. Wiring `resolveSession` into the local path is a feature, and this line is what stops the
 * flag from pretending that feature landed in the meantime.
 *
 * Only `true` is refused, and the asymmetry with validateReplicas -- which refuses ANY value on cron -- is
 * deliberate. `run.replicas: 1` is refused because a one-member replica set is a flag that does nothing,
 * so the field has no legal no-op value; `run.resume: false` IS the documented default, so refusing it
 * would refuse an operator for writing down the behaviour they already have, and would change a normalized
 * shape that has to stay byte-identical.
 *
 * Strictly boolean and fail-loud, the house rule -- and here the damaging misreading is a truthy `"false"`
 * string, which reads to an operator as an opt-out and would arm the disclosure instead. That is the exact
 * inversion validatePackagesFlag's own comment describes, arriving from the other direction.
 *
 * Type here, reality at job start, exactly as `run.image` splits it: this cannot know whether
 * PI_SESSIONS_DIR is set, whether a key resolves, or whether a transcript exists. Those are the worker's
 * to answer, and all but the first degrade to a cold start rather than refusing -- the first is the one
 * pre-spend policy refusal, `sessions-dir-unset` in processor.mjs (REQ-RESUMABLE-SESSION fails CLOSED
 * there and only there).
 *
 * `at` is the caller's message prefix. Returns the flag, undefined when absent, so an unflagged trigger
 * normalizes byte-identically to today's.
 */
function validateResumeFlag(run, at, path) {
	if (run.resume !== undefined && typeof run.resume !== "boolean") {
		throw configError(`${at}: run.resume must be true or false when present: ${path}`);
	}
	// `run.kind === "local"` IS "this is a cron trigger": normalizeTrigger has already refused every other
	// pairing of on.type and run.kind, so the matrix makes the two synonyms. The same test validateReplicas
	// keys its first refusal on, for the same reason -- neither wants to be re-taught the matrix.
	if (run.resume === true && run.kind === "local") {
		throw configError(
			`${at}: run.resume is not yet covered for cron triggers (forge triggers only in this version) -- resolveSession is handed to the forge preparers only, so a local job would stage no transcript, mount no /session and promote nothing, then exit 0 as though it had; the local session key exists in session-key.mjs and nothing reaches it, so this is a gap to close, not a limit: ${path}`,
		);
	}
	return run.resume;
}

/**
 * Validate the per-trigger `run.awaitInput` flag (REQ-AWAIT-INPUT, issue #625): whether the job is offered the tool
 * that ends a run to wait for a person's answer. Strictly boolean, validateResumeFlag's rule and for its reason: a
 * truthy `"false"` would arm what the operator meant to leave off.
 *
 * Two modes (issue #917, REQ-QUESTION-LIFECYCLE), decided by `run.resume` beside it:
 *   - with `run.resume: true`, RESUME mode, the issue #625 park: the next run on the item continues the saved
 *     transcript with the reply. `run.resume` already carries every refusal that mode needs (cron, `run.command`,
 *     `run.replicas`, `run.secrets`), so it adds no list of its own;
 *   - without it, FRESH mode: the run ends completed and the answer starts a new job of this same trigger with the
 *     question and the answer as its input and no transcript. Nothing is kept on host disk, so it stands beside
 *     `run.secrets`, `run.secretFiles` and a project bundle (the reason `run.resume` cannot). It needs an issue or pull
 *     request to ask on (so never cron), an agent to ask and a flow to start again (so never `run.command`), and one
 *     asker per item (so never `run.replicas`).
 * A file with a fresh-mode trigger is stamped version 13 (`TRIGGER_VALUE_VERSIONS.run`), since an older loader refuses
 * `run.awaitInput` without `run.resume` as broken.
 *
 * Returns the flag, undefined when absent, so an unflagged trigger normalizes byte-identically to today's.
 */
function validateAwaitInputFlag(run, at, path) {
	if (run.awaitInput !== undefined && typeof run.awaitInput !== "boolean") {
		throw configError(`${at}: run.awaitInput must be true or false when present: ${path}`);
	}
	if (run.awaitInput === true && run.resume !== true) {
		if (run.kind === "local") throw configError(`${at}: run.awaitInput needs a task to ask its question on: an issue, a pull request, or a task a person adds on a folder. A run that a schedule or a local event starts on a folder has none. Take it out here, and where pi should ask, add a task on that folder in the console's New task instead: ${path}`);
		if (run.command !== undefined) throw configError(`${at}: run.awaitInput without run.resume cannot be combined with run.command: a command job runs an extension handler, not the agent, so there is nothing to ask the question and no flow for the answer to start again: ${path}`);
		if (run.replicas !== undefined) throw configError(`${at}: run.awaitInput without run.resume cannot be combined with run.replicas: every replica would ask the same question on the same item, and one answer would start one new job of a set meant to run several: ${path}`);
	}
	return run.gates !== undefined ? true : run.awaitInput;
}

/** Whether a trigger's raw `run` arms fresh mode (issue #917): `run.awaitInput: true` without `run.resume: true`. */
export function isFreshAskRun(run) {
	return run !== null && typeof run === "object" && run.awaitInput === true && run.resume !== true;
}

/**
 * Validate the per-trigger progress flags (issue #644). Strictly boolean, validateAwaitInputFlag's rule and for its
 * reason: a truthy `"false"` would arm what the operator meant to leave off.
 *
 * - `run.progress`: the job is offered the report_progress tool, and the worker reads the phases it reports. Legal on
 *   every kind: the tool and the reducer need no forge, and a cron job's progress shows in the console like any other.
 * - `run.statusComment`: the worker posts one comment on the issue or pull request and edits it as the run goes. Only
 *   where the job has one to post on: a cron trigger has no issue or pull request (`run.github` mints a token, it
 *   names no target), so `true` there is refused rather than accepted to do nothing. `false` is today's default and
 *   is carried, `run.resume`'s rule.
 *
 * - `run.proposeViews` (issue #1328): the job is offered the view_propose tool, and the one view it asks for waits for a person on
 *   the job's project. Legal on every kind; a job of no project is offered nothing.
 *
 * None needs another: a status comment without run.progress shows turns and steps and no phase.
 * Returns all three, each undefined when absent, so an unflagged trigger normalizes byte-identically to today's.
 * Exported for the admin's trigger tools, which judge the two before the operator's confirm with this message.
 */
export function validateProgressFlags(run, at, path, { onType }) {
	for (const key of ["progress", "statusComment", "proposeViews"]) {
		if (run[key] !== undefined && typeof run[key] !== "boolean") {
			throw configError(`${at}: run.${key} must be true or false when present: ${path}`);
		}
	}
	if (onType === "cron" && run.statusComment === true) {
		throw configError(`${at}: run.statusComment is only available on a forge trigger: a cron job has no issue or pull request to post its status on: ${path}`);
	}
	return { progress: run.progress, statusComment: run.statusComment, proposeViews: run.proposeViews };
}

/**
 * `run.knowledge` and `run.proposeNotes` (issue #1317, `REQ-PROJECT-KNOWLEDGE`): whether this trigger's jobs are given what their
 * project knows, and whether they may propose notes for a person to adopt. Strictly boolean, as `run.progress` is: a truthy
 * `"false"` would hand a job what the operator meant to keep from it. Neither goes on a job: a worker reads both in the live file
 * as it picks the job up (`makeFindKnowledge`), so what a file no longer says no queued job still has.
 *
 * Refused beside `run.command`, whose prompt is one `/name args` line with nowhere to name a file and no model to propose. A near
 * miss of either is refused, since the loader drops an unknown key and the file would read as though the switch were on; and so is
 * one of `run.proposeViews` (issue #1328), `run.healthRepair` (issue #1316) and `run.onlyWhenOff` (issue #1626), here because every kind of trigger passes here.
 */
const KNOWN_SLIPS = Object.freeze({
	...Object.fromEntries(["proposenotes", "proposenote", "notepropose", "notespropose", "proposesnotes"].map((slip) => [slip, "proposeNotes"])),
	...Object.fromEntries(["proposeviews", "proposeview", "viewpropose", "viewspropose", "proposesviews"].map((slip) => [slip, "proposeViews"])),
	...Object.fromEntries(["healthrepair", "healthrepairs", "repairhealth", "repairshealth"].map((slip) => [slip, "healthRepair"])),
	...Object.fromEntries(["onlywhenoff", "onlyifoff", "onlyoff", "onlywhen", "onlyif", "whenoff", "runwhenoff", "runonlywhenoff", "onlywhenhealthoff", "onlywhentargetoff", "skipwhenmet", "unlessmet"].map((slip) => [slip, "onlyWhenOff"])),
});
function validateKnowledgeFlags(run, at, path) {
	for (const key of Object.keys(run)) {
		const folded = key.replace(/[^a-z]/gi, "").toLowerCase();
		const meant = ["knowledge", "projectknowledge", "readknowledge"].includes(folded) ? "knowledge" : Object.hasOwn(KNOWN_SLIPS, folded) ? KNOWN_SLIPS[folded] : null;
		if (meant !== null && key !== meant) throw configError(`${at}: run.${key} is not a field -- did you mean run.${meant}?: ${path}`);
	}
	const out = {};
	for (const key of ["knowledge", "proposeNotes"]) {
		if (run[key] === undefined) continue;
		if (typeof run[key] !== "boolean") throw configError(`${at}: run.${key} must be true or false when present: ${path}`);
		if (run[key] === true && run.command !== undefined) throw configError(`${at}: run.${key} cannot be set beside run.command: a command's prompt is its own line, with no place to name a file and nobody to write a note: ${path}`);
		out[key] = run[key];
	}
	return out;
}

/**
 * `run.agent` (issue #1320, `REQ-AGENT-GUARANTEES`): what runs this trigger's jobs, one of the agent table's names, which is pi alone
 * until a trial has measured another. Leaving it out is pi too, so `"pi"` changes no job today and needs no version of the file:
 * an older loader drops the key and runs pi. It holds a trigger to pi once a login's models can bring another agent.
 *
 * Any other name is refused, and a near miss too, since the loader drops an unknown key and the file would read as though it chose.
 * What the agent can and can't do is not asked here: a job's needs are only whole at its start, with its deployment's own limits.
 */
function validateAgent(on, run, at, path) {
	for (const [label, source] of [["run", run], ["on", on]]) {
		for (const key of Object.keys(source ?? {})) {
			if (!["agent", "agents", "agentname", "runagent", "runwith"].includes(key.replace(/[^a-z]/gi, "").toLowerCase()) || (label === "run" && key === "agent")) continue;
			throw configError(`${at}: ${label}.${key} is not a field -- did you mean run.agent?: ${path}`);
		}
	}
	if (run.agent === undefined) return {};
	if (!RUN_AGENT_NAMES.includes(run.agent)) throw configError(`${at}: run.agent must be ${RUN_AGENT_NAMES.map((name) => JSON.stringify(name)).join(" or ")}, which holds this automation to pi (got ${JSON.stringify(run.agent)}); another agent is chosen for its models, on Models or in a pool: ${path}`);
	return { agent: run.agent };
}

/**
 * Validate the per-trigger `run.recover` flag (issue #645, durable runs): whether a run the worker loses mid-flight (a
 * crash, a restart, a host that went away) is continued from its last checkpoint instead of failing. Strictly boolean,
 * validateAwaitInputFlag's rule and for its reason: a truthy `"false"` would arm what the operator meant to leave off.
 *
 * Two refusals, each a combination that cannot do what it says rather than one that is merely unusual:
 * - on cron. The checkpoint is a forge job's session, keyed by its issue or pull request; a cron job's /workspace IS
 *   the operator's folder, edited in place, so a recovery would replay a transcript over a working tree the lost run
 *   already changed, with nothing to put it back. `run.resume` is refused there for the same missing key.
 * - beside `run.command`. A recovering run continues the transcript; a command job's prompt is one `/name args` line,
 *   and replaying it would dispatch the command a second time, which is exactly the side effect a checkpoint exists
 *   to avoid repeating.
 *
 * Deliberately NOT tied to `run.resume`: resume carries a transcript from one run to the NEXT, recovery carries one
 * run's own checkpoint into its own continuation, and either is useful without the other.
 *
 * Returns the flag, undefined when absent, so an unflagged trigger normalizes byte-identically to today's. Exported
 * for the admin's trigger tools, which judge it before the operator's confirm with this message.
 */
export function validateRecoverFlag(run, at, path, { onType }) {
	if (run.recover !== undefined && typeof run.recover !== "boolean") {
		throw configError(`${at}: run.recover must be true or false when present: ${path}`);
	}
	if (run.recover === true && onType === "cron") {
		throw configError(`${at}: run.recover is only available on a forge trigger: a cron job's /workspace is the operator's folder, edited in place, so a recovered run would replay over a tree the lost run already changed: ${path}`);
	}
	if (run.recover === true && run.command !== undefined) {
		throw configError(`${at}: run.recover cannot be set beside run.command: a recovering run continues its transcript, and a command job's prompt is the one /name args line, so recovering it would dispatch the command a second time: ${path}`);
	}
	return run.recover;
}

/**
 * Validate the per-trigger `run.steer` flag (issue #646, steering a running job): whether an operator (and, once comment
 * routing lands, a collaborator using the trigger phrase) may send messages into the job while it runs. Strictly
 * boolean, validateRecoverFlag's rule and for its reason: a truthy `"false"` would arm what the operator meant to leave
 * off.
 *
 * Legal on every trigger type, cron included, unlike run.recover: a steering message is delivered into the live
 * session and needs no issue or pull request to key anything by, so a folder job can be steered by its operator as
 * well as a forge job can. The one refusal is beside `run.command`: a command job's prompt is one `/name args` line
 * that dispatches a workflow, and a message pushed into that session would be read by whatever the command started,
 * not by an agent the operator asked to listen. Refusing the pair says so before anything spends.
 *
 * Returns the flag, undefined when absent, so an unflagged trigger normalizes byte-identically to today's. Exported
 * for the admin's trigger tools, which judge it before the operator's confirm with this message.
 */
export function validateSteerFlag(run, at, path) {
	if (run.steer !== undefined && typeof run.steer !== "boolean") {
		throw configError(`${at}: run.steer must be true or false when present: ${path}`);
	}
	if (run.steer === true && run.command !== undefined) {
		throw configError(`${at}: run.steer cannot be set beside run.command: a command job's prompt is the one /name args line that dispatches a workflow, so a steering message would reach whatever the command started rather than an agent listening for it: ${path}`);
	}
	return run.steer;
}

/**
 * Validate the per-trigger `run.image` reference, shared by all four normalizers. It selects the Docker image
 * this trigger's job containers run in, overriding the deployment-wide `PI_JOB_IMAGE` for this trigger only;
 * absent means the deployment default, resolved by the worker (image-preflight.mjs) and never frozen into the
 * file here. Carried on all four kinds rather than cron only, for the same reason `run.packages` is: a
 * toolchain is a capability of the FLOW, and a label/comment/PR trigger runs the flows a cron trigger runs.
 *
 * Deliberately NOT a shape check. `run.folder` -- also an operator-authored host reference -- is validated
 * here as a non-empty string only, with existence deferred to the one place that can actually know; run.image
 * gets exactly that split: type here, reality at job start via a pre-spend `docker image inspect`. A regex
 * over the OCI reference grammar would refuse the rarer half of the problem (a malformed name) while missing
 * the common half (a well-formed name for an image nobody built), and an over-strict one would refuse a
 * legitimate `registry.internal:5000/team/img:1.2@sha256:...` and take the whole worker down at boot for a
 * valid deployment. Docker validates its own grammar; we do not.
 *
 * A floating tag is likewise accepted, not warned. CONST-PI-VERSION-PINNED fears UNATTENDED drift, and that
 * mechanism does not exist here: with `--pull=never` a local tag can only move when a human runs `docker
 * pull` or `docker build` on this host, which is the explicit act the constraint asks for. Refusing `:latest`
 * would also make `run.image: "pi-job:latest"` illegal while `PI_JOB_IMAGE=pi-job:latest` is the shipped
 * default -- an incoherence an operator would rightly file as a bug.
 *
 * The three refusals below are not grammar. Each names a value that would corrupt something on OUR side: a
 * non-string reaches `args.push(image)` and becomes a garbage argv token; an empty string is falsy and throws
 * inside buildDockerRunArgs AFTER the budget slot is reserved; and a leading `-` lands in the image positional
 * where docker's flag parser reads it as a flag, which is the one value that stops docker-run.mjs's
 * explicit-array argv from being injection-free by inspection. Whitespace is refused rather than trimmed
 * because the file is the reviewed artifact: it must not disagree with what runs.
 *
 * `at` is the caller's message prefix, exactly as validatePackagesFlag's is. Returns the reference, undefined
 * when absent, so an unflagged trigger normalizes byte-identically to today's.
 */
function validateImageRef(run, at, path) {
	const image = run.image;
	if (image === undefined) return undefined;
	// The shared rule (`image-ref.mjs`, issue #471), so PI_JOB_IMAGE at boot and doctor refuse exactly what this does.
	const problem = imageRefProblem(image);
	if (problem?.code === "blank") {
		throw configError(`${at}: run.image must be a non-empty string when present: ${path}`);
	}
	if (problem?.code === "padded") {
		throw configError(`${at}: run.image must not have leading or trailing whitespace (got ${JSON.stringify(image)}): ${path}`);
	}
	if (problem?.code === "dash") {
		throw configError(`${at}: run.image must not start with "-" -- it is passed as the image positional in the docker argv, where a leading dash parses as a flag (got ${JSON.stringify(image)}): ${path}`);
	}
	if (problem) throw configError(`${at}: run.image ${problem.reason} (got ${JSON.stringify(image)}): ${path}`);
	return image;
}

/**
 * `run.skillsDir` (issue #60): a directory of operator-authored skills on the WORKER host, copied into
 * this trigger's jobs and layered between the repo's own `.pi/skills` and the global overlay.
 *
 * Accepted on all four run kinds, for `run.image`'s reason restated: a skill set is a capability of the
 * FLOW, and a label/comment/PR trigger runs the flows a cron trigger runs. The copy site in prepare.mjs
 * is shared by every kind, so accepting it everywhere accepts it where it works.
 *
 * TWO checks are deliberately NOT here, and both would be bugs if they were.
 *
 * EXISTENCE is not checked, because BOTH services parse this file and the receiver may run on a
 * different host entirely, where a worker-side path means nothing. That is `run.folder`'s split
 * exactly: type here, reality where it can be known -- at worker boot for cron (schedules.mjs) and
 * pre-spend per job for every kind (processor.mjs).
 *
 * ABSOLUTENESS is not checked either, and this one is subtler. `path.isAbsolute` is OS-DEPENDENT:
 * `"C:\\skills"` is absolute on win32 and relative on posix. This worker is cross-platform (see
 * materialize.mjs's safeJoin, written with path.relative for that reason), so enforcing it in the
 * SHARED validator would let a Windows worker and a Linux receiver disagree about whether the same
 * reviewed file is valid -- a file that loads on one service and refuses on the other is worse than a
 * late refusal. The worker enforces it where the answer is knowable.
 *
 * No charset either: this is an absolute host path chosen by an operator who can already name any path
 * in `run.folder`, so traversal is not a threat model here. Containment is enforced where it can be, on
 * the DESTINATION side, by copy-tree.mjs's validated-segment rebuild and safeJoin.
 */
function validateSkillsDir(run, at, path) {
	const dir = run.skillsDir;
	if (dir === undefined) return undefined;
	if (typeof dir !== "string" || dir.trim() === "") {
		throw configError(`${at}: run.skillsDir must be a non-empty string when present: ${path}`);
	}
	// Whitespace is refused rather than trimmed, for validateImageRef's reason: the file is the reviewed
	// artifact and must not disagree with what runs.
	if (dir !== dir.trim()) {
		throw configError(`${at}: run.skillsDir must not have leading or trailing whitespace (got ${JSON.stringify(dir)}): ${path}`);
	}
	return dir;
}

/**
 * The ceiling on `run.instructions` (REQ-PER-TRIGGER-INSTRUCTION, issue #60).
 *
 * NOT a caching bound, and the entry says so rather than letting a reader assume it. The text is written
 * once into /job/prompt.md and `session.prompt()` is called once, so the pattern
 * CONST-PERSONA-IN-CACHED-PREFIX names -- injecting a persistent user message on every prompt -- is not
 * what this is; and at the pin, pi-ai attaches cache_control to the LAST USER MESSAGE as well as the
 * system prompt, so after turn one this sits in the cached prefix at roughly the persona's rate anyway.
 *
 * What the cap is actually for is two other things. A field with no bound invites a 200 KB style guide
 * pasted in, which overflows context inside a PAID container on every delivery of that trigger, with no
 * pre-spend signal -- a cap turns that into a free load-time refusal in both services. And it keeps the
 * field in its lane: a standing instruction is a sentence or two, and anything longer belongs in the
 * flow's own SKILL.md (versioned, reviewed) or in the overlay persona (deploy-time, system prompt). The
 * refusal message names both destinations, so the cap teaches rather than merely blocks.
 */

/** Explicit operator permission only on forge flow envelopes; false has the legacy meaning. */
function validateMayMerge(run, onType, at, path) {
	if (run.mayMerge === undefined) return;
	if (typeof run.mayMerge !== "boolean") throw configError(`${at}: run.mayMerge must be a boolean: ${path}`);
	if (!isForgeKind(run.kind) || onType === "cron" || onType === "watch" || run.command !== undefined) {
		throw configError(`${at}: run.mayMerge is accepted only on a forge flow trigger, not local, watch or command jobs: ${path}`);
	}
}

/**
 * `run.quotaReserve` (issue #1008, optional boolean): `true` lets this trigger's jobs start while their Claude subscription
 * account stands at or above the deployment's quota reserve (`PI_QUOTA_RESERVE_PERCENT`, subscription-runtime.mjs), where
 * every other job waits. Strictly boolean, `run.github`'s rule, so a truthy `"false"` cannot spend the reserve.
 *
 * NOT CARRIED, AND NOT NORMALIZED: the owner host's worker reads it from its own triggers file when the reserve would hold
 * a job (triggers-file.mjs `makeCheckQuotaReserve`), so no receiver, poller or job builder needs it and none can drop
 * it. No version row (`TRIGGER_RUN_FIELD_VERSIONS`): every older loader DROPS an unknown `run` key on these kinds
 * (measured at 5.4.2), and an older worker has no reserve to hold a job with, so the absence it reads is the truth for
 * it. A watch rule refuses it: `normalizeWatch` takes a closed set of `run` keys, as every older loader does, so the
 * field there would make an older loader refuse the whole file. A watch rule's jobs wait above the reserve.
 */
function validateQuotaReserve(run, onType, at, path) {
	if (run.quotaReserve === undefined) return;
	if (typeof run.quotaReserve !== "boolean") throw configError(`${at}: run.quotaReserve must be true or false: ${path}`);
	if (onType === "watch") throw configError(`${at}: run.quotaReserve is not available on a watch rule: ${path}`);
}

/**
 * `run.optionalModels` (issue #1847, optional list): the entries of `run.auxiliaryModels` this automation's jobs may go without while their plan has no
 * room or their sign-in ended (optional-helpers.mjs). An empty list needs every helper, also one the machine's `PI_OPTIONAL_MODELS` names.
 *
 * NOT CARRIED, AND NOT NORMALIZED, `run.quotaReserve`'s way: the worker reads it from its own triggers file at each pickup (triggers-file.mjs
 * `makeFindOptionalModels`), so a change counts for the jobs in line too. No version row: a worker from before it drops it and waits for every
 * helper, which spends nothing and is what it always did.
 */
const OPTIONAL_MODELS_NEAR = new Set(["optionalmodels", "optionalmodel", "optionalhelpers", "optionalhelper", "optionalauxiliarymodels", "optionalauxiliarymodel"]);
export const isOptionalModelsNearMiss = (key) => key !== "optionalModels" && OPTIONAL_MODELS_NEAR.has(mcpKeySkeleton(key));
function validateOptionalModels(run, onType, at, path) {
	for (const key of Object.keys(run)) if (isOptionalModelsNearMiss(key)) throw configError(`${at}: run.${key} is not a field; did you mean run.optionalModels?: ${path}`);
	if (run.optionalModels === undefined) return;
	if (onType === "watch") throw configError(`${at}: run.optionalModels is not available on a watch rule: ${path}`);
	const problem = optionalModelsProblem(run.optionalModels, run.auxiliaryModels);
	if (problem !== null) throw configError(`${at}: run.optionalModels ${problem}: ${path}`);
}

/**
 * `run.planCredit` (issue #1606, optional boolean): `true` lets this automation's jobs go on with the API credit that comes with their
 * login's plan while the plan is full, where that login has one (plan-credit.mjs). It spends money, so a person alone writes it
 * (`wideningFieldRefusal`) and a near miss is refused. It needs the automation's own `run.maxCostUsd` as an amount: a run sets that
 * much of the credit aside, and one with no limit could take all of it.
 *
 * NOT CARRIED, AND NOT NORMALIZED, `run.quotaReserve`'s way: the login's host reads it from its own triggers file when the plan is full
 * (triggers-file.mjs `makeFindPlanCredit`), and again before anything is set aside, so a mark a person takes away holds a job in line. No
 * version row: a worker from before it drops it and has no credit to spend, so the absence it reads is the truth for it.
 */
export const PLAN_CREDIT_NEAR = new Set(["plancredit", "plancredits", "useplancredit", "useplancredits", "includedcredit", "includedcredits", "plansincludedcredit", "apicredit", "apicredits"]);
export const isPlanCreditNearMiss = (key) => key !== "planCredit" && PLAN_CREDIT_NEAR.has(mcpKeySkeleton(key));
function validatePlanCredit(run, on, at, path) {
	for (const [label, source] of [["run", run], ["on", on]]) {
		for (const key of Object.keys(source ?? {})) {
			if (isPlanCreditNearMiss(key) || (label === "on" && key === "planCredit")) throw configError(`${at}: ${label}.${key} is not a field -- did you mean run.planCredit, true or false? A mark the loader drops says something the file does not do: ${path}`);
		}
	}
	if (run.planCredit === undefined) return;
	if (typeof run.planCredit !== "boolean") throw configError(`${at}: run.planCredit must be true or false: ${path}`);
	if (on.type === "watch") throw configError(`${at}: run.planCredit is not available on a watch rule: ${path}`);
	if (!run.planCredit) return;
	if (run.maxCostUsd === undefined || run.maxCostUsd === null || isNoLimit(run.maxCostUsd)) throw configError(`${at}: run.planCredit needs run.maxCostUsd as an amount: that is what each run sets aside of the credit: ${path}`);
}

/**
 * `run.retainSandbox` (issue #1023, optional boolean): `false` says this trigger's runs keep no sandbox. The worker
 * then removes a run's job directory when the run ends, whatever its outcome, where it otherwise keeps it for
 * `PI_SANDBOX_RETENTION_HOURS` so the run can be reopened. `true` and absent are the same thing, the default. Strictly
 * boolean, `run.github`'s rule: a string `"false"` is truthy, and read loosely it would be a trigger whose operator
 * believes nothing is kept while everything is.
 *
 * ONLY ON A LOCAL COMMAND TRIGGER: `run.kind: "local"` with `run.command`, which is a cron trigger that runs a command
 * or a forge event that starts one (`normalizeLocalEvent`). Refused, by key, everywhere else. A kept sandbox is what
 * lets a run be reopened and looked at, and a flow's run is the kind a person comes back to; for a forge job it is
 * also the only place the run's clone lives. A local command run has none of
 * that to lose. Its folder is the operator's own and is never in the job directory, it cannot be resumed, recovered,
 * parked for an answer or held for an approval (`run.resume`, `run.recover`, `run.awaitInput` and `run.gates` are each
 * refused on it by their own rules), and a host that runs one every few minutes keeps hundreds of directories nobody
 * opens, which the retention sweep must then remove beside the jobs (the issue's host: about 640 a day).
 *
 * NOT CARRIED, AND NOT NORMALIZED, `run.quotaReserve`'s way: the worker that ran the job reads the flag from its own
 * triggers file when the run ends (triggers-file.mjs `makeCheckRetainSandbox`), so an edit takes effect for every run
 * that ends after it and no receiver, poller or job builder needs the field. No version row
 * (`TRIGGER_RUN_FIELD_VERSIONS`), so the field never raises the file's `version`: every older loader DROPS an unknown
 * `run` key on a cron trigger and on a local event (measured at 5.4.2, and held on this loader by a test), so an older
 * worker or receiver reads a file with the field exactly when it reads that file without it, and the older worker keeps
 * the sandbox, which is the default. A file whose `version` is above what a release reads is refused by it whole,
 * whatever it holds (5.4.2 reads up to 10). A watch rule is the one place an older loader refuses an unknown `run` key
 * (`normalizeWatch` takes a closed set), and the field is refused there by this loader too, with every other kind that
 * is not a local command.
 */
function validateRetainSandbox(run, onType, at, path) {
	if (run.retainSandbox === undefined) return;
	if (typeof run.retainSandbox !== "boolean") throw configError(`${at}: run.retainSandbox must be true or false: ${path}`);
	if (onType === "watch") throw configError(`${at}: run.retainSandbox is not available on a watch rule: ${path}`);
	if (run.kind !== "local" || run.command === undefined) {
		throw configError(`${at}: run.retainSandbox is only available on a local command trigger (run.kind "local" with run.command, on a cron trigger or a forge event): a kept sandbox is what lets a flow's run or a forge job be reopened and continued, and only a local command run has nothing there to come back to: ${path}`);
	}
}

/**
 * `run.council` (issue #1242, optional boolean): `false` leaves the project's council out of this trigger's runs, so each of their
 * requests goes straight to a person. `true` and absent are the same thing: the project's settings say whether there is a
 * council, and no trigger starts one. Strictly boolean, `run.github`'s rule: a truthy `"false"` would send what a person kept from
 * the members' providers to them.
 *
 * NOT CARRIED, AND NOT NORMALIZED, `run.quotaReserve`'s way: the worker asks its own triggers file when a run parks and again
 * before the council starts (triggers-file.mjs `makeCheckCouncilOff`), so no receiver, poller or job builder needs the field and
 * none can drop it. No version row (`TRIGGER_RUN_FIELD_VERSIONS`): an older loader drops the key, and an older worker has no
 * council to hold, so the absence it reads is the truth for it. A watch rule refuses it, as every older loader does (a closed
 * set of `run` keys), and so does a command, whose run asks no person anything.
 */
function validateCouncilSwitch(run, onType, at, path) {
	if (run.council === undefined) return;
	if (typeof run.council !== "boolean") throw configError(`${at}: run.council must be true or false: ${path}`);
	if (onType === "watch") throw configError(`${at}: run.council is not available on a watch rule: ${path}`);
	if (run.command !== undefined) throw configError(`${at}: run.council is not available with run.command: a command asks no person anything, so no council has a request of its to look at: ${path}`);
}

/** The longest a sandbox waits paused for an answer (issue #1567), in whole hours: `run.pauseHours`' range is 1 to this. */
export const PAUSE_HOURS_MAX = 24;

/**
 * `run.pauseHours` (issue #1567, `REQ-QUESTION-PAUSE`): how many hours the sandbox of a run that asked waits paused for the answer,
 * a whole number from 1 to `PAUSE_HOURS_MAX`. Absent, nothing waits: the run ends when it asks, as before. Beside
 * `run.awaitInput: true` alone, in either mode, since a run that cannot ask has nothing to wait for. Refused with
 * `run.command` and `run.replicas`, which ask nobody, and on a watch rule, whose closed set of `run` keys refuses it in every loader.
 *
 * NOT CARRIED, AND NOT NORMALIZED, `run.quotaReserve`'s way: the worker that runs the job reads it from its own triggers file at
 * pickup, by the entry the job's question will be checked against (triggers-file.mjs `makeFindQuestionPause`), so no receiver,
 * poller or job builder needs it and none can drop it. No version row: an older loader drops the key, and an older worker ends the
 * run at its question, which is what the absence it reads means.
 */
function validatePauseHours(run, onType, at, path) {
	for (const key of Object.keys(run)) {
		if (key !== "pauseHours" && ["pausehours", "pausehour", "hourspaused", "pausefor", "keeppaused"].includes(mcpKeySkeleton(key))) throw configError(`${at}: run.${key} is not a field -- did you mean run.pauseHours? A near miss is refused rather than dropped, since the run would end at its question while the file reads as though it waits: ${path}`);
	}
	if (run.pauseHours === undefined) return;
	if (!Number.isSafeInteger(run.pauseHours) || run.pauseHours < 1 || run.pauseHours > PAUSE_HOURS_MAX) throw configError(`${at}: run.pauseHours must be a whole number of hours from 1 to ${PAUSE_HOURS_MAX} (got ${JSON.stringify(run.pauseHours)}); leave it out to end the run at its question: ${path}`);
	if (onType === "watch") throw configError(`${at}: run.pauseHours is not available on a watch rule: ${path}`);
	if (run.command !== undefined || run.replicas !== undefined) throw configError(`${at}: run.pauseHours cannot be combined with ${run.command !== undefined ? "run.command" : "run.replicas"}, whose runs ask nobody a question: ${path}`);
	if (run.awaitInput !== true) throw configError(`${at}: run.pauseHours needs run.awaitInput: true, since only a run that may ask a question waits for its answer: ${path}`);
}

/**
 * `run.instructions` (issue #60): one line of operator standing text, rendered into the USER prompt's
 * envelope above the fenced data region.
 *
 * REFUSED on cron, and it is a DIFFERENT refusal from the "not yet covered" shape (run.resume's, since
 * #187 retired run.replicas'): cron already has an operator-authored free-text field landing in the same
 * region of the same file. A local job's prompt
 * is `flow hint + pointer + run.task` with no envelope, no data heading and no fence (prepare.mjs), so
 * there is no "standing" region distinct from the task for a second field to occupy. Two fields writing
 * one region with an undefined combination order is worse than a field that does nothing, because both
 * would appear to work.
 *
 * Whitespace is NOT refused here, unlike run.image, and the divergence is deliberate: that rule exists
 * because whitespace changes what an image REFERENCE means, and it does not change what prose means. A
 * trailing newline in a multi-line JSON string is a papercut, not a hazard. A whitespace-ONLY value is
 * refused, because that is a field the operator believes they set.
 *
 * Refused rather than truncated at the cap, for validateImageRef's reason: the file is the reviewed
 * artifact and must not disagree with what runs.
 */
function validateInstructions(run, at, path, { cron = false } = {}) {
	const text = run.instructions;
	if (text === undefined) return undefined;
	if (cron) {
		throw configError(`${at}: run.instructions is not accepted on a cron trigger -- a local job's prompt IS run.task, the same operator-authored text in the same place. Put the standing instruction at the top of run.task: ${path}`);
	}
	if (typeof text !== "string" || text.trim() === "") {
		throw configError(`${at}: run.instructions must be a non-empty string when present: ${path}`);
	}
	if (text.length > INSTRUCTIONS_MAX) {
		throw configError(`${at}: run.instructions is ${text.length} characters, over the ${INSTRUCTIONS_MAX} cap -- a standing instruction is a sentence or two. Anything longer belongs in the flow's own SKILL.md, or in the global overlay's APPEND_SYSTEM.md if it applies to every job: ${path}`);
	}
	return text;
}

/**
 * `run.command` (issue #189): dispatch a REGISTERED pi extension command headlessly, instead of a flow.
 * The runner half is already merged: it exports the name via PI_COMMAND, refuses pre-spend when
 * `getCommand` does not know it, and prompts with the exact `/name args` line and nothing else, so the
 * arguments reach the command handler precisely as written here. Shared by all four normalizers so both
 * services refuse the same file identically; the runner re-validates at the paid boundary regardless.
 *
 * EXACTLY ONE of run.flow / run.command, and the exclusion is checked BEFORE every normalizer's
 * flow-required check on purpose: the two mistakes need their own messages. A flow+command entry no
 * longer says which one runs and must hear that, not whichever single-field complaint fires first; a
 * command-only entry must never be told to add the flow it deliberately does not have.
 *
 * The value rules each refuse something specific:
 *   - no leading "/": the runner PREPENDS the slash when it builds the prompt, so a written one would
 *     dispatch "//name" -- a command no registry holds, refused only after review already passed it.
 *   - surrounding whitespace is REFUSED, never trimmed (validateImageRef's rule): the arguments pass to
 *     the handler verbatim, so a silent trim is the reviewed file disagreeing with what runs.
 *   - no control characters. A newline would smuggle a SECOND line into what the operator reviewed as
 *     one command line, and the whole class is refused rather than the newline alone because every
 *     member is invisible in review, which is the hazard. The regex is spelled in \u escapes for the
 *     same reason: a literal ESC in this source would be exactly the unreviewable byte it refuses.
 *
 * Cross-field refusals, validateReplicas' posture (a field accepted where it does nothing is one an
 * operator sets and then trusts):
 *   - run.task on cron: a command job's prompt IS the `/name args` line, so there is no task text for
 *     the runner to render -- two prompts written for one job, with only one ever sent.
 *   - run.instructions on the webhook kinds: instructions land in the prompt ENVELOPE, which a command
 *     job bypasses entirely, so nothing would render them. (Cron refuses instructions already, with its
 *     own run.task message, and that refusal stays the one a cron entry gets.)
 *   - run.resume: true on any kind: what a resumed session should do with a re-dispatched command is
 *     UNDESIGNED -- "not yet covered", validateResumeFlag's own vocabulary, because it is a gap to
 *     close and not a limit. Only `true` is refused; `false` is the documented default and refusing it
 *     would refuse an operator for writing down the behaviour they already have.
 *
 * Everything else stays orthogonal on purpose -- replicas, image, packages, skillsDir, repository,
 * github. Those gate the CONTAINER a job runs in, and a command job runs in the same container a flow
 * job does.
 *
 * A COMMENT command trigger has no default flow, which leaves the receiver's `<phrase> <flow>` comment
 * override with nothing to override. That token is made inert by the receiver's FILTER, not refused
 * here: the override lives in adversarial comment text, which this file-shape validator never sees.
 *
 * `at` is the caller's message prefix, `onType` selects the cross-field set. Returns the command,
 * undefined when absent, and the callers spread it conditionally: a flow trigger must not grow the key
 * at all, so an unflagged file normalizes byte-identically to today's (deepEqual pins depend on it).
 */
function validateCommand(run, at, path, { onType }) {
	const raw = run.command;
	if (run.flow !== undefined && raw !== undefined) {
		throw configError(`${at}: exactly one of run.flow or run.command must be set -- a trigger dispatches either a flow or a registered command, and with both present the file does not say which one runs: ${path}`);
	}
	if (raw === undefined) return undefined;
	if (!isNonEmptyString(raw)) {
		throw configError(`${at}: run.command must be a non-empty string -- the registered command name, optionally followed by its arguments: ${path}`);
	}
	if (raw !== raw.trim()) {
		throw configError(`${at}: run.command must not have leading or trailing whitespace -- the arguments reach the command handler verbatim, so trimming here would make the reviewed file disagree with what runs (got ${JSON.stringify(raw)}): ${path}`);
	}
	if (raw.startsWith("/")) {
		throw configError(`${at}: run.command must not start with "/" -- the runner prepends the slash when it builds the /name args prompt, so a written one would dispatch "//name" (got ${JSON.stringify(raw)}): ${path}`);
	}
	// The class is the RUNNER's (parseCommand, image/runner/src/config.mjs), DEL included: the two
	// must refuse identically, or a value that loads here refuses in-container with the budget
	// slot already burned -- the drift INT-TRIGGERS-FILE-CONTRACT promises cannot happen.
	if (/[\u0000-\u001F\u007F]/.test(raw)) {
		throw configError(`${at}: run.command must not contain control characters -- a newline would smuggle a second line into what the operator reviewed as one command line (got ${JSON.stringify(raw)}): ${path}`);
	}
	if (onType === "cron" && run.task !== undefined) {
		throw configError(`${at}: run.command and run.task cannot be combined -- a command job's prompt IS the /name args line, so there is no task text for the runner to render; put the arguments in run.command: ${path}`);
	}
	if (onType !== "cron" && run.instructions !== undefined) {
		throw configError(`${at}: run.command and run.instructions cannot be combined -- instructions render into the prompt envelope, and a command job's prompt is the exact /name args line with no envelope, so nothing would render them: ${path}`);
	}
	if (run.resume === true) {
		throw configError(`${at}: combining run.command and run.resume is not yet covered -- what a resumed session should do with a re-dispatched command is undesigned, so this is a gap to close, not a limit: ${path}`);
	}
	return raw;
}

/**
 * Validate an `{any, all, none}` label predicate. Selectors are validated as arrays of non-empty strings
 * BEFORE the positive-selector count, because `.length` is truthy on a string too -- a string selector
 * that reached the pure `matchesRule` in the receiver would throw there, breaking the gate's never-throw
 * invariant. Returns the normalized `{any, all, none}`.
 */
function validatePredicate(on, index, path, requirePositive) {
	const at = triggerAt(index);
	for (const key of ["any", "all", "none"]) {
		const selector = on[key];
		if (selector === undefined) continue;
		if (!Array.isArray(selector) || selector.some((s) => typeof s !== "string" || s.trim() === "")) {
			throw configError(`${at}: on.${key} must be an array of non-empty strings: ${path}`);
		}
		// Issue #1126: the bounds a dated job's copy of this predicate (`deferredStart.requires`) is read against, so a
		// rule admitted here never makes its dated jobs invalid. No supported forge has a longer label name.
		if (selector.length > SELECTOR_NAMES_MAX) {
			throw configError(`${at}: on.${key} lists ${selector.length} labels, more than the ${SELECTOR_NAMES_MAX} a selector may list: ${path}`);
		}
		const unreadable = selector.findIndex((s) => !selectorNameReadable(s));
		if (unreadable >= 0) {
			throw configError(`${at}: on.${key}[${unreadable}] must be at most ${SELECTOR_NAME_MAX} characters with no control character, the longest label any supported forge allows: ${path}`);
		}
	}
	// A `none`-only rule matches every event lacking the excluded labels -- wider than a single-label
	// allowlist, which would weaken CONST-TRIGGER-AUTHOR-GATE. Require a positive selector where the
	// predicate IS the approval gate (label triggers, and `labeled` PR triggers).
	if (requirePositive && (on.any?.length ?? 0) + (on.all?.length ?? 0) === 0) {
		throw configError(`${at}: needs at least one positive selector (on.any or on.all): ${path}`);
	}
	return { any: on.any, all: on.all, none: on.none };
}

/**
 * `on.number` -- narrow a close-capable trigger to ONE item, by the number the forge itself assigns
 * (issue #231). Legal with or without `on.once`: a standing "every close of #40" rule is coherent
 * narrowing, exactly as `on.reviewState` narrows without changing what the rule is. Called from ALL
 * normalizers, `validateReplicas`' posture -- where it cannot apply it refuses, never ignores.
 * `capable` is passed only by the close-capable paths (the `issue` normalizer, and a `pull_request`
 * rule whose only action is the forge's close word).
 */
function validateNumber(on, at, path, { capable = false, onType } = {}) {
	const number = on.number;
	if (number === undefined) return undefined;
	if (!capable) {
		if (onType === "cron") {
			throw configError(`${at}: on.number is not available on a cron trigger -- a schedule fires on time, not on an item, so there is no delivery for a number to narrow: ${path}`);
		}
		throw configError(`${at}: on.number is not yet covered for ${onType} triggers here -- only the close routes read it, so on a rule they never serve it would sit in the file looking configured; narrowing labels, comments or non-close pull_request rules is a gap to close, not a limit: ${path}`);
	}
	if (!Number.isInteger(number) || number < 1) {
		throw configError(`${at}: on.number must be an integer >= 1 when present -- the item number the forge itself assigns (on GitLab, the iid) (got ${JSON.stringify(number)}): ${path}`);
	}
	return number;
}

/**
 * `on.once` -- a one-shot: the trigger fires, produces a run record, and the worker disarms it by
 * adding `on.disarmed` to this entry (issue #231, DES-ONE-SHOT-DISARM-IN-THE-FILE). Strictly boolean
 * and fail-loud, the house rule; `false` is legal and carried, validateResumeFlag's argument -- an
 * operator who wrote down today's default must not be refused for stating present behaviour.
 *
 * `once: true` REQUIRES `on.number`, and the requirement is a race analysis, not taste: a numberless
 * one-shot matched by two different items' closes inside one dedup window enqueues both before either
 * disarm lands, and which item "spent" the trigger is a coin flip. With a number, concurrent
 * duplicates are duplicates of the SAME item, which is what the delivery GUID and the semantic window
 * actually bound -- and the number is the identity the disarm re-checks before it writes, so a file
 * edited between enqueue and disarm refuses loudly instead of disarming a stranger.
 *
 * `once: true` is refused beside `run.replicas` (`false`, the written-down default, is not): "exactly
 * one run" and "N sandboxes race" contradict on their face,
 * and with N run records the disarm no longer says which one spent the trigger.
 */
function validateOnce(on, run, at, path, { capable = false, onType } = {}) {
	const once = on.once;
	if (once === undefined) return undefined;
	if (!capable) {
		if (onType === "cron") {
			throw configError(`${at}: on.once is not available on a cron trigger -- a one-shot that can re-arm is a schedule, and a cron job carries no matched delivery for the disarm to name; delete the entry when the work is done: ${path}`);
		}
		// The close-word hint is JOINED from the table (the same rule the vocabulary messages follow), so a
		// forge gaining a close word later can never be pointed away from it by a stale sentence here.
		const closeWords = Object.entries(PR_CLOSE_ACTIONS).map(([k, w]) => `${k} has ${JSON.stringify(w)}`).join(", ");
		throw configError(`${at}: on.once is not yet covered here -- the disarm writes back to the one entry a delivery matched, and only a close delivery names the single item that spends it; use on.type "issue", or a pull_request rule whose only action is the close word (${closeWords}; azure has no close trigger yet): ${path}`);
	}
	if (typeof once !== "boolean") {
		throw configError(`${at}: on.once must be true or false when present -- a truthy string arming a one-shot is exactly the drift this validator exists to refuse (got ${JSON.stringify(once)}): ${path}`);
	}
	if (once === true && on.number === undefined) {
		throw configError(`${at}: on.once requires on.number -- a one-shot without a named item is spent by whichever close arrives first, and two different items closing inside one dedup window would race for it; the number is also the identity the disarm re-checks before it writes: ${path}`);
	}
	if (once === true && run.replicas !== undefined) {
		throw configError(`${at}: on.once and run.replicas cannot be combined -- "exactly one run" and "N sandboxes race" contradict, and with N run records the disarm no longer says which one spent the trigger: ${path}`);
	}
	return once;
}

/**
 * `on.disarmed` -- the mark the worker writes when a one-shot fires: `{ at, jobId? }`, provenance an
 * operator can read a year later when the run record is long reaped (issue #231). Hand-writable too
 * (jobId optional), which is how an operator disarms deliberately; deleting the key is how they
 * re-arm. The entry it sits on normalizes to the DISARMED_TYPE sentinel -- see normalizeTrigger --
 * but only AFTER this shape check and the full entry validation pass, so a corrupted disarm mark is
 * a load refusal, never a silently-still-armed rule.
 */
function validateDisarmed(on, at, path, { capable = false, onType } = {}) {
	const disarmed = on.disarmed;
	if (disarmed === undefined) return undefined;
	if (!capable) {
		throw configError(`${at}: on.disarmed marks a spent one-shot, and on.once is not ${onType === "cron" ? "available on a cron trigger" : "yet covered here"}, so there is nothing this entry could have spent: ${path}`);
	}
	if (disarmed === null || typeof disarmed !== "object" || Array.isArray(disarmed)) {
		throw configError(`${at}: on.disarmed must be an object with a non-empty string "at" (and optionally a non-empty string "jobId") -- the worker writes it when the one-shot fires, and a hand-written one disarms the entry deliberately (got ${JSON.stringify(disarmed)}): ${path}`);
	}
	for (const key of Object.keys(disarmed)) {
		if (key !== "at" && key !== "jobId") {
			throw configError(`${at}: on.disarmed has an unsupported key ${JSON.stringify(key)} (expected at|jobId): ${path}`);
		}
	}
	if (!isNonEmptyString(disarmed.at)) {
		throw configError(`${at}: on.disarmed.at must be a non-empty string (the time the one-shot fired): ${path}`);
	}
	if (disarmed.jobId !== undefined && !isNonEmptyString(disarmed.jobId)) {
		throw configError(`${at}: on.disarmed.jobId must be a non-empty string when present (the run record it joins to): ${path}`);
	}
	if (on.once !== true) {
		throw configError(`${at}: on.disarmed is only meaningful beside on.once: true -- an entry that was never a one-shot has nothing to spend: ${path}`);
	}
	return disarmed;
}

/**
 * `run.flow` charset for the WEBHOOK kinds (issue #231). materialize.mjs refuses a name outside
 * SKILL_NAME_RE at job start, AFTER the budget slot is reserved -- so until now a charset-invalid
 * forge flow loaded clean and could only ever fail in-container (graph-model already renders it as
 * the `charset-invalid` defect). Refusing at load turns that paid failure into a free one, and it is
 * also what keeps `:` out of the flow slot of the queue's semantic dedup key, where the command jobs'
 * `cmd:` prefix lives and the close jobs' discriminant sits beside it once close routing lands.
 * Deliberately NOT called on cron:
 * a local flow resolves inside the operator's own folder by pi itself, and the semantic key does not
 * apply to repeat jobs -- narrowing there would refuse deployments this hazard cannot reach.
 */
function validateFlowName(run, at, path) {
	if (run.flow === undefined) return;
	if (!SKILL_NAME_RE.test(run.flow)) {
		throw configError(`${at}: run.flow ${JSON.stringify(run.flow)} fails the skill-name charset (lowercase letters, digits, dash and underscore, 1-64 chars, starting and ending alphanumeric) -- a name outside it can never materialise, so this trigger could only ever fail after the budget slot was reserved: ${path}`);
	}
}


/**
 * `run.repository` -- WHICH repository a job clones, for a forge whose trigger subject does not name one.
 *
 * Azure DevOps is the only such forge so far, and the gap is real rather than cosmetic: a work item belongs
 * to a PROJECT, and a project may hold many repositories, so `workitem.updated` says nothing about where
 * the agent should work. A pull request names its own repository and needs none.
 *
 * REQUIRED on exactly the azure trigger types a work item can fire (`label`, `comment`) and REFUSED on the
 * others, rather than accepted-and-ignored. A field that is silently unused is a field an operator will set
 * and then trust; refusing it is how they find out it does nothing here.
 */
function validateRepository(run, onType, at, path) {
	const needed = run.kind === "azure" && (onType === "label" || onType === "comment");
	const raw = run.repository;
	if (raw === undefined) {
		if (!needed) return undefined;
		throw configError(`${at}: an azure ${onType} trigger must set run.repository -- a work item belongs to a project, not a repository, so nothing in the delivery says where to clone: ${path}`);
	}
	if (!needed) {
		throw configError(`${at}: run.repository is only meaningful on an azure label or comment trigger (a pull request names its own repository): ${path}`);
	}
	if (!isNonEmptyString(raw) || raw !== raw.trim() || raw.includes("/")) {
		throw configError(`${at}: run.repository must be a non-empty repository NAME within the project, with no slashes and no surrounding whitespace (got ${JSON.stringify(raw)}): ${path}`);
	}
	return raw;
}

/**
 * `run.replicas` -- how many independent sandboxes race this trigger's flow (REQ-REPLICA-RUNS).
 *
 * The one field in this file that MULTIPLIES SPEND, so every refusal below is deliberate and none of them
 * is accepted-and-ignored. It is the second kind-conditional field, after `run.repository`, and it takes
 * that one's posture: a field that is silently unused is a field an operator will set and then trust.
 *
 * WHY EACH REFUSAL:
 *   - a LOCAL (cron) trigger: its `/workspace` IS the operator's folder, bind-mounted read-write and edited
 *     in place, so two replicas would stomp each other's working tree with no gate and no undo. A forge
 *     job gets its own `mkdtemp`'d clone, which is the entire reason this is safe there and not here.
 *     Checked FIRST, and since #187 that ordering carries the whole kind gate rather than merely picking
 *     which reason a cron trigger hears. Every forge mints its branch through the same `issueBranch`, so
 *     anything that is not `local` is now allowed; move this below the range check and a cron entry
 *     carrying `replicas: 2` would be ACCEPTED, not refused with a different message.
 *   - a non-integer, `< 2`, or `> REPLICAS_MAX`. `1` is REFUSED rather than accepted: a one-member replica
 *     set is a field that does nothing, and this validator's whole job is to make sure nothing does nothing.
 *   - `run.resume: true`. A resumed run continues ONE lineage; replicas exist to fork it. This is the
 *     refusal `session-key.mjs` depends on to keep calling `issueBranch` with a single argument -- without
 *     it every replica of an issue resolves the same session key, shares one transcript, and fights the
 *     store's one-writer lock. Stated in all three files, because the coupling is invisible from any one.
 *
 * Called from ALL FOUR normalizers -- including `normalizeCron`, which discards the result because there it
 * can only ever refuse. That is `validateRepository`'s idiom and it exists for the same reason: a field
 * accepted where it does nothing is how an operator comes to trust one that does nothing. Deliberately NOT
 * `run.github`'s by-placement asymmetry, which lets a webhook trigger drop the field in silence.
 *
 * `at` is the caller's message prefix. Returns the count, undefined when absent, so an unflagged trigger
 * normalizes byte-identically to today's.
 */
function validateReplicas(run, at, path) {
	const replicas = run.replicas;
	if (replicas === undefined) return undefined;
	if (run.kind === "local") {
		throw configError(`${at}: run.replicas is not available on a cron trigger -- a local job's /workspace IS the operator's folder, bind-mounted read-write, so two replicas would edit one working tree with no gate and no undo: ${path}`);
	}
	if (!Number.isInteger(replicas) || replicas < 2 || replicas > REPLICAS_MAX) {
		throw configError(`${at}: run.replicas must be an integer between 2 and ${REPLICAS_MAX} when present -- ${REPLICAS_MAX} is the ceiling because PI_CONCURRENCY defaults to 3, so a further replica would queue instead of racing, and 1 is refused because a one-member replica set is a flag that does nothing (got ${JSON.stringify(replicas)}): ${path}`);
	}
	if (run.resume === true) {
		throw configError(`${at}: run.replicas and run.resume cannot be combined -- a resumed run continues one lineage and replicas exist to fork it, so every replica would resolve the same session key and share one transcript: ${path}`);
	}
	return replicas;
}

/**
 * `run.secrets` -- the env variables this trigger's job receives, and the opaque references an operator's
 * own resolver turns into values (REQ-TRIGGER-SECRETS, issue #225).
 *
 * THE GRAMMAR OF THE VALUES IS NOT OURS. `op://vault/item/field`, `secret/data/ci#stripe` and a bare name
 * are all valid here, because what parses them is a script the operator wrote and named in
 * `PI_SECRET_PROFILES`. This file validates the SHAPE of the map and never the meaning of a reference --
 * the posture #206 and #209 already set ("the seam is a command"), and the same one
 * `DES-SERVICE-ENV-SETUP-SEAM` implements one layer up. A regex over `op://` here would bless a vendor.
 *
 * WHY EACH REFUSAL:
 *   - not a plain object, or a value that is not a non-empty string. An array or a nested object is an
 *     operator writing a different feature than the one that exists.
 *   - more than SECRETS_MAX entries -- see that constant: it bounds a worker slot, not a preference.
 *   - a key that is not an environment variable name. There is no downstream refusal: the name goes into the
 *     docker argv as written (`-e NAME=VALUE`, or a bare `-e NAME` since issue #1114), so a key with an `=` in it
 *     silently binds a different variable.
 *   - a key in RESERVED_ENV_NAMES. The mint, the egress policy and the closed map all write AFTER this
 *     feature does, so such a key would be accepted, overwritten, and the job would run without the value
 *     it named on a clean exit 0. Ordering is the backstop; this is the refusal, which is the same
 *     division of labour `PI_FORWARD_ENV` already keeps (config.mjs refuses the names, env-allowlist.mjs
 *     orders the assignments so a slip cannot matter).
 *   - a reference starting with `-`. It is passed as `argv[1]` of the resolver, where a leading dash
 *     parses as a flag -- exactly `validateImageRef`'s reason for the same refusal on `run.image`. We do
 *     NOT pass `--` before it instead: that would be a claim about the resolver's option parser, and the
 *     option parser is the operator's.
 *   - `run.resume: true`. `assertResumeAllowedOnGhSource` (get-token.mjs) already refuses the `gh` token
 *     source for a resumed job, and states the argument this inherits whole: every property
 *     CONST-TOKEN-SCOPED-PER-JOB relies on assumes the credential is an ENV VALUE that dies with the
 *     container, while a persisted transcript is a FILE on host disk, replayed into the next job on that
 *     key. A resolved vault value is an env value the agent can echo, and nothing here redacts a
 *     transcript. Refused with NO escape hatch, unlike that one's PI_SESSIONS_ALLOW_GH_SOURCE: a pure
 *     validator cannot read an env var to find one, and the reason is stronger anyway, since that refusal
 *     complains a `gh` login is "full-scope and NON-EXPIRING" and a vault password does not expire either.
 *
 * Called from ALL FOUR normalizers, cron included. Unlike `run.replicas` this is NOT refused on a local
 * job: nothing about resolving a secret is forge-specific, and a nightly deploy is the obvious user. The
 * replica refusal turns on a local `/workspace` being the operator's own folder with no clone, which is a
 * fact about two agents sharing a working tree, not about a credential. That folder does bring its own
 * hazard (an agent that writes a credential into `.env` writes it into the operator's real repository),
 * and `doctor` warns about exactly that rather than this validator refusing the use case outright.
 *
 * Issue #1013: also an answer rule's and the zeroTouch block's own `secrets` (`validateDeclaredKeys`), where `prefix` is
 * empty, so each sentence names the field where the file holds it rather than a `run` it does not have.
 *
 * Returns the map, undefined when absent, so an unflagged trigger normalizes byte-identically.
 */
function validateSecrets(run, at, path, field = "secrets", prefix = "run.") {
	const secrets = run[field];
	if (secrets === undefined) return undefined;
	if (secrets === null || typeof secrets !== "object" || Array.isArray(secrets)) {
		throw configError(`${at}: ${prefix}${field} must be an object mapping environment variable names to references when present ${field === "secrets" ? `(got ${JSON.stringify(secrets)})` : ""}: ${path}`);
	}
	const names = Object.keys(secrets);
	if (names.length === 0) {
		throw configError(`${at}: ${prefix}${field} is empty -- an empty map is a field that does nothing, and ${prefix === "run." ? "this trigger" : at} reads as though it binds a secret: ${path}`);
	}
	if (names.length > SECRETS_MAX) {
		throw configError(`${at}: ${prefix}${field} names ${names.length} variables, over the ${SECRETS_MAX} cap -- each one is resolved before the container starts, holding a concurrency slot while it runs: ${path}`);
	}
	for (const name of names) {
		if (!ENV_NAME.test(name)) {
			throw configError(`${at}: ${prefix}${field} key ${JSON.stringify(name)} is not an environment variable name (letters, digits and underscore, not starting with a digit): ${path}`);
		}
		// `__proto__` passes ENV_NAME and is in no reserved set, and it is the one name that cannot survive the
		// journey: `JSON.parse` gives it as an own property and the spread below preserves it, but every later
		// hop assigns with `=` into a plain object (`secrets[name]` in secrets.mjs, `env[name]` in
		// env-allowlist.mjs), where it hits `Object.prototype`'s setter and does nothing at all. The resolver
		// still runs, so the operator's vault is read for a value the container never receives, and the job
		// proceeds to a clean exit with the variable unset: the silent no-op this whole feature refuses
		// everywhere else. Refused here rather than repaired downstream, because a name that cannot be carried
		// is a fact about the file, and the file is the reviewed artifact.
		if (name === "__proto__") {
			throw configError(`${at}: ${prefix}${field} key "__proto__" cannot be carried into a container -- it is swallowed by the prototype setter on every object between here and the job, so the resolver would run and the variable would still be unset: ${path}`);
		}
		if (isReservedEnvName(name)) {
			// TWO reasons a name can be in here, opposite in direction, and the message asserts NEITHER,
			// because asserting the wrong one is worse than asserting neither: that is the mistake issue
			// #309 corrected in the pre-spend gate's message, and #314 widened the set far enough that a
			// disjunction would be false in both branches for some members. The worker writes some of
			// these; pi or a provider SDK reads others; a few belong to a provider this deployment does not
			// even use, and a few (`OPENAI_LOG`, `PI_CACHE_RETENTION`) steer nothing dangerous at all and
			// are reserved only because the set is a derivation rather than a judgement. The one thing
			// true of every member is that the runtime already owns the name.
			throw configError(`${at}: ${prefix}${field} key ${JSON.stringify(name)} is reserved: this deployment's own runtime reads or writes it, so a value bound here would not do what ${prefix === "run." ? "the trigger" : "the file"} intends: ${path}`);
		}
		const reference = secrets[name];
		if (!isNonEmptyString(reference)) {
			throw configError(`${at}: ${prefix}${field}.${name} must be a non-empty string reference for your resolver to read ${field === "secrets" ? `(got ${JSON.stringify(reference)})` : ""}: ${path}`);
		}
		if (reference !== reference.trim()) {
			throw configError(`${at}: ${prefix}${field}.${name} must not have leading or trailing whitespace -- the file is the reviewed artifact and silently trimming it would make the file disagree with what the resolver is asked for: ${path}`);
		}
		if (field === "secretFiles" && reference.includes("\0")) throw configError(`${at}: ${prefix}secretFiles.${name} reference must not contain a NUL: ${path}`);
		if (reference.startsWith("-")) {
			throw configError(`${at}: ${prefix}${field}.${name} must not start with "-" -- it is passed as the resolver's first argument, where a leading dash parses as a flag: ${path}`);
		}
	}
	if (run.resume === true) {
		throw configError(`${at}: ${prefix}${field} and run.resume cannot be combined -- a resumed job replays a transcript kept on host disk, and any command the agent ran that echoed a resolved value wrote it into that transcript, which is then prefilled into every later job on the same key: ${path}`);
	}
	return { ...secrets };
}


/** The loader and tool boundary share the exact spelling and its common formatting mistakes. */
export function isSecretFilesNearMiss(key) {
	if (typeof key !== "string") return false;
	const folded = key.normalize("NFKC").replace(/[^a-zA-Z]/g, "").toLowerCase();
	const targets = ["secretfile", "secretfiles"];
	if (/^[\x20-\x7e]*$/.test(key)) return targets.includes(folded);
	return folded.length >= 7 && targets.some((target) => {
		let i = 0;
		for (const ch of target) if (folded[i] === ch) i++;
		return i === folded.length;
	});
}

/**
 * File names become host filesystem entries, so reject aliases on case-insensitive staging volumes too. `prefix` as
 * `validateSecrets`' (issue #1136): empty for a resident's own `secretFiles`, which has no `run`.
 */
function validateSecretFiles(run, at, path, prefix = "run.") {
	for (const key of Object.keys(run)) {
		if (key !== "secretFiles" && isSecretFilesNearMiss(key)) {
			throw configError(`${at}: ${prefix}${key} is not a field -- did you mean ${prefix}secretFiles?: ${path}`);
		}
	}
	const files = validateSecrets(run, at, path, "secretFiles", prefix);
	if (files === undefined) return undefined;
	const names = Object.keys(files);
	if (names.some((name) => !secretFileNameAllowed(name))) throw configError(`${at}: ${prefix}secretFiles names must be at most 128 characters and portable file names (not Windows device names): ${path}`);
	if (!secretFileNamesDistinct(names)) throw configError(`${at}: ${prefix}secretFiles names must be distinct ignoring case: ${path}`);
	const env = run.secrets && typeof run.secrets === "object" && !Array.isArray(run.secrets) ? Object.keys(run.secrets) : [];
	if (names.some((name) => env.includes(name))) throw configError(`${at}: run.secrets and run.secretFiles must not name the same variable: ${path}`);
	if (names.length + env.length > SECRETS_MAX) throw configError(`${at}: run.secrets and run.secretFiles together exceed the ${SECRETS_MAX} variable cap: ${path}`);
	return files;
}

/**
 * `run.secretsProfile` -- WHICH of the operator's declared resolvers reads this trigger's references.
 *
 * A NAME, never a path, and that distinction is the whole reason this field is allowed to exist.
 * `DES-SERVICE-ENV-SETUP-SEAM` rejected "making this reachable from configuration, which would turn a
 * boot-time root-adjacent exec into something a trigger file could name". A profile name selects among
 * execs the operator already declared in `PI_SECRET_PROFILES`; it cannot introduce one, cannot name a
 * path, and cannot reach a script nobody wired. The rejected thing is a trigger file NAMING an exec.
 *
 * The charset is `ID_CHARSET`, shared with cron ids, for two reasons that both bite: the name is echoed in
 * a refusal that `comment` posts PUBLICLY on the issue, and `PI_SECRET_PROFILES` is a `,`-separated list
 * of `name:path` pairs, so a name containing either separator could not round-trip through the very
 * variable that declares it.
 *
 * WHETHER the named profile exists is NOT checked here and cannot be: which profiles a deployment declares
 * is env and overlay state, and this validator is pure and fs-free. That is refused pre-spend, per
 * delivery, as `secret-profile-unknown` -- the same split `run.resume` makes against `PI_SESSIONS_DIR`,
 * where the file answers what the file knows and `doctor` plus a per-delivery refusal carry the rest.
 *
 * Absent selects the profile named `default`, so a single-manager deployment never writes the field.
 *
 * `prefix` as `validateSecrets`' (issue #1013): empty for an answer rule's and the zeroTouch block's own field, which
 * have no `secretFiles` beside it.
 */
function validateSecretsProfile(run, at, path, prefix = "run.") {
	const profile = run.secretsProfile;
	if (profile === undefined) return undefined;
	if (!isNonEmptyString(profile)) {
		throw configError(`${at}: ${prefix}secretsProfile must be a non-empty string naming one of the resolver profiles this deployment declares (got ${JSON.stringify(profile)}): ${path}`);
	}
	if (!ID_CHARSET.test(profile)) {
		throw configError(`${at}: ${prefix}secretsProfile ${JSON.stringify(profile)} may use letters, digits, dot, dash and underscore only -- PI_SECRET_PROFILES is a comma-separated list of name:path pairs, so a name carrying either separator cannot be declared: ${path}`);
	}
	if (run.secrets === undefined && run.secretFiles === undefined) {
		throw configError(`${at}: ${prefix}secretsProfile is set but ${prefix}secrets names nothing${prefix === "run." ? " and run.secretFiles names nothing" : ""} -- a profile that resolves no references is a field that does nothing: ${path}`);
	}
	return profile;
}

/**
 * The declared provider keys of an answer rule or of the top-level `zeroTouch` block (issue #1013): `secrets`, and
 * `secretsProfile` beside it, the two `run` fields a trigger declares its main model's key with. Neither block has a
 * `run`, and their jobs are internal decision jobs built at pickup, so the fields sit on the rule and on the block.
 *
 * The SAME code as `run.secrets` (`validateSecrets`, `validateSecretsProfile`): the same map shape, cap, names,
 * reserved set and references, so a name refused there is refused here in the same words. One rule narrower: each
 * name must be a provider's API-key variable, the only name the worker admits as a declared credential
 * (`declaredProviderKey`, env-allowlist.mjs). These fields exist for nothing else, so an OAuth or a bearer variable
 * (`nonApiKeyKind`, provider-key.mjs, the suffix rule the worker keeps them reserved by) is refused here by name rather
 * than at every job: a declared key is exclusive, and those two carry a subscription login or a credential pi sends in
 * another header.
 *
 * And each name must be a variable the worker can admit as some provider's declared key (`DECLARABLE_PROVIDER_KEYS`,
 * from pi's generated table, data only, so this validator stays pure and SDK-free for the receiver and the console): a
 * typo (`OPENAI_APIKEY`) or an unrelated variable (`DATABASE_URL`) is no key any model could take, and its jobs would
 * spend this host's key on a file that reads as though they did not. Which of the jobs' providers a name belongs to is
 * left to pickup: a grouping job's main model is the settings file's, not this file's, so the job builders keep only
 * the names a provider of that job reads (answerer-runtime.mjs, question-group-runtime.mjs), and doctor names the rest.
 */
function validateDeclaredKeys(holder, at, path) {
	const secrets = validateSecrets(holder, at, path, "secrets", "");
	for (const name of Object.keys(secrets ?? {})) {
		const kind = nonApiKeyKind(name);
		if (kind !== null) throw configError(`${at}: secrets key ${JSON.stringify(name)} is ${kind === "oauth" ? "a subscription login (an OAuth token variable)" : "a bearer token variable"}, not a provider's API key -- these secrets declare only the API-key variable of a provider the jobs run on, and the worker keeps every other provider variable reserved: ${path}`);
		if (!DECLARABLE_PROVIDER_KEYS.includes(name)) throw configError(`${at}: secrets key ${JSON.stringify(name)} ${undeclarableReason(name)} -- these secrets declare only a provider's API-key variable, the one name the worker admits as a model's own key: ${path}`);
	}
	validateSecretsProfile(holder, at, path, "");
}

/**
 * Each variable the worker can admit as a declared provider key (issue #1013), the static half of `declaredProviderKey`
 * (env-allowlist.mjs): the API-key variable of a provider that needs no host authentication, never an OAuth or bearer
 * variable, over pi's generated table (`PROVIDER_KEY_NAMES`, from the pinned pi by .github/scripts/provider-key-names.mjs,
 * held to `providerKeyCandidates` by worker/test/provider-key-names.test.mjs). A custom provider has none: pi reads no key
 * variable for it, and an endpoint it serves is keyless. So an answer rule or the zeroTouch block that names anything
 * else names a key no model of it could take, and its jobs would run on this host's key while the file reads as though
 * they did not: refused at load, where the file is the reviewed artifact.
 */
export const DECLARABLE_PROVIDER_KEYS = Object.freeze([...new Set(Object.entries(PROVIDER_KEY_NAMES).filter(([provider]) => !needsHostAuthentication(provider)).map(([, names]) => apiKeyVariable(names)).filter((name) => name !== null && nonApiKeyKind(name) === null))].sort());

/** Why `name` is not in `DECLARABLE_PROVIDER_KEYS`, as the end of a sentence, from the table alone: never a guess. */
function undeclarableReason(name) {
	const listed = (items) => (items.length < 2 ? items.join("") : `${items.slice(0, -1).join(", ")} and ${items.at(-1)}`);
	const readers = Object.keys(PROVIDER_KEY_NAMES).filter((provider) => PROVIDER_KEY_NAMES[provider].includes(name));
	const own = readers.filter((provider) => !needsHostAuthentication(provider));
	if (readers.length > 0 && own.length === 0) return `is the key variable of ${listed(readers)}, which ${readers.length === 1 ? "needs" : "need"} host authentication, so it is never a declared key`;
	if (own.length > 0) return `is a variable pi reads for ${listed(own)}, not the one ${own.length === 1 ? "its API key is" : "their API keys are"} written under (${listed([...new Set(own.map((provider) => apiKeyVariable(PROVIDER_KEY_NAMES[provider])))])})`;
	// A near miss by case or underscores alone (`OPENAI_APIKEY`), named only when exactly one declarable name fits.
	const folded = (text) => text.toUpperCase().replace(/_/g, "");
	const meant = DECLARABLE_PROVIDER_KEYS.filter((key) => folded(key) === folded(name));
	return `is no provider's API-key variable${meant.length === 1 ? ` (did you mean ${JSON.stringify(meant[0])}?)` : ""}`;
}

/**
 * The most variables one bundle may carry (issue #704), and so the most `endpoints` it may name. Sixty-four, four
 * times `SECRETS_MAX`, and the justification is the one that cap gives, re-measured for one call: a bundle is ONE
 * resolver call with ONE timeout, so the count multiplies no slot time; what it multiplies is the runtime client's
 * environment (a bare `-e NAME` per variable on local and podman since issue #1114, OQ-028) and the redaction set, and 64 x 64 KiB is bounded
 * anyway by the 256 KiB total the resolver's output may have (`secret-bundles.mjs`). A project with more than 64
 * variables in one environment is one whose blast radius this feature should not make one grant.
 */
export const SECRET_BUNDLE_VARS_MAX = 64;

/** An endpoint's auth scheme: a bearer token, HTTP Basic, or a named header (`header:X-Api-Key`). */
const BUNDLE_ENDPOINT_AUTH = /^(?:bearer|basic|header:[A-Za-z0-9-]{1,64})$/;

/** A DNS host name, no scheme, no port, no path: the shape a policy endpoint names. */
const BUNDLE_ENDPOINT_HOST = /^(?=.{1,253}$)[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?(?:\.[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?)*$/;

/** The fields a bundle may carry. Closed: an unknown field refuses the file (see below). */
const BUNDLE_FIELDS = new Set(["profile", "ref", "project", "forkReviews", "endpoints", "files"]);

/**
 * The file's top-level `secretBundles` (issue #704, INT-TRIGGERS-FILE-CONTRACT): a project's whole environment,
 * granted ONCE. `{ "<id>": { profile, ref, project, forkReviews?, endpoints? } }`. Returns a frozen normalized
 * copy, `{}` when absent. Throws `configError` on anything malformed.
 *
 * STRICT, unlike the trigger entries' drop-unknown posture, and on the condition rule's reasoning (an unknown key
 * inside a condition is refused because it would be a term of a gate that does nothing while the job runs): a
 * misspelt `forkreviews` or `project_id` here is a narrowing or a binding the operator reads as written and the
 * worker never applies. This block grants credentials, so a field the code does not read is refused by name.
 *
 * REFUSING THE WHOLE FILE is the blast radius, deliberately, rather than dropping the one bad bundle. A dropped
 * bundle is the silent no-op this project refuses: the project's jobs would run without their environment and
 * the file would read as granting it. Refusing it is the posture every malformed trigger already has, and each
 * reader's existing reaction to an invalid file is the right one here too: the receiver keeps its running set
 * and logs `triggers_reload_invalid` on a reload (and refuses to boot on one), every writer refuses to write it,
 * doctor fails, and the worker keeps answering from its last good read (and retries a project's jobs while it has
 * never had one, triggers-file.mjs `makeFindSecretBundle`). An
 * OLDER receiver ignores the key entirely, which is safe for the same reason it is safe for the worker to be the
 * only reader that acts on it: the binding is read by the worker from its own file at pickup, never carried on
 * the job, so a receiver of any version can neither drop nor forge it.
 *
 * What this cannot check, because it is pure and fs-free: whether `profile` is declared (PI_SECRET_BUNDLES and
 * the overlay are host state, refused per job as `secret-bundle-profile-unknown`), whether `project` exists in
 * projects.json (doctor fails on it), and whether an `endpoints` name is a variable the bundle actually holds
 * (only knowable once it is read; the openshell venue refuses that at use).
 */
function validateSecretBundles(value, path) {
	if (value === undefined) return Object.freeze({});
	if (value === null || typeof value !== "object" || Array.isArray(value)) {
		throw configError(`secretBundles must be an object mapping bundle ids to { profile, ref, project } (got ${JSON.stringify(value)}): ${path}`);
	}
	const out = {};
	const projects = new Map();
	for (const id of Object.keys(value)) {
		const at = `secretBundles ${JSON.stringify(id)}`;
		// The cron-id charset, for its reasons: the id is named in log lines and the run record, and `__proto__` and
		// friends pass it, so every write below defines an own property rather than assigning one.
		// 1 to 128 characters: the run record's `bundle.id` holds at most that (run-history.mjs `recordedBundle`), so a
		// longer id would load here and then void the record's key on every run of the project.
		if (!ID_CHARSET.test(id) || id.length > 128 || id === "__proto__") {
			throw configError(`${at}: a bundle id is 1 to 128 letters, digits, dots, dashes and underscores: ${path}`);
		}
		const bundle = value[id];
		if (bundle === null || typeof bundle !== "object" || Array.isArray(bundle)) {
			throw configError(`${at}: must be an object { profile, ref, project }: ${path}`);
		}
		const unknown = Object.keys(bundle).find((k) => !BUNDLE_FIELDS.has(k));
		if (unknown !== undefined) {
			throw configError(`${at}: unknown field ${JSON.stringify(unknown)} (a bundle reads only ${[...BUNDLE_FIELDS].join(", ")}): a field the worker does not read is a grant or a narrowing that is not applied: ${path}`);
		}
		const { profile, ref, project } = bundle;
		if (!isNonEmptyString(profile) || !ID_CHARSET.test(profile)) {
			throw configError(`${at}: profile must name one of the bundle resolvers this deployment declares (PI_SECRET_BUNDLES or the panel), letters, digits, dot, dash and underscore: ${path}`);
		}
		// `ref` takes run.secrets' reference rules verbatim, for their reasons: it is the resolver's first argument.
		if (!isNonEmptyString(ref)) {
			throw configError(`${at}: ref must be a non-empty string reference for the bundle's resolver to read (got ${JSON.stringify(ref)}): ${path}`);
		}
		if (ref !== ref.trim()) {
			throw configError(`${at}: ref must not have leading or trailing whitespace -- the file is the reviewed artifact and silently trimming it would make the file disagree with what the resolver is asked for: ${path}`);
		}
		if (ref.startsWith("-")) {
			throw configError(`${at}: ref must not start with "-" -- it is passed as the resolver's first argument, where a leading dash parses as a flag: ${path}`);
		}
		if (typeof project !== "string" || !PROJECT_ID_RE.test(project)) {
			throw configError(`${at}: project must be a projects.json id (lowercase letters, digits and "-", 1 to 32 characters): ${path}`);
		}
		// ONE bundle per project. Two would need a merge rule, and every merge rule is a variable silently won by one
		// grant over another; the operator who wants two sources writes one resolver that prints both.
		if (projects.has(project)) {
			throw configError(`${at}: project ${JSON.stringify(project)} is already bound by bundle ${JSON.stringify(projects.get(project))} -- a project has at most one bundle: ${path}`);
		}
		projects.set(project, id);
		if (bundle.forkReviews !== undefined && typeof bundle.forkReviews !== "boolean") {
			throw configError(`${at}: forkReviews must be true or false when present -- a truthy string must not quietly hand a stranger's pull request every project secret: ${path}`);
		}
		const endpoints = validateBundleEndpoints(bundle.endpoints, at, path);
		const files = validateBundleFiles(bundle.files, endpoints, at, path);
		Object.defineProperty(out, id, {
			value: Object.freeze({ profile, ref, project, ...(bundle.forkReviews !== undefined && { forkReviews: bundle.forkReviews }), ...(endpoints !== undefined && { endpoints }), ...(files !== undefined && { files }) }),
			enumerable: true,
		});
	}
	return Object.freeze(out);
}

/** File delivery is selected in the reviewed binding, never inferred from a resolver's values. */
function validateBundleFiles(value, endpoints, at, path) {
	if (value === undefined) return undefined;
	if (!Array.isArray(value) || value.length === 0 || value.length > SECRET_BUNDLE_VARS_MAX) throw configError(`${at}: files must contain 1 to ${SECRET_BUNDLE_VARS_MAX} variable names: ${path}`);
	const seen = new Set();
	const endpointNames = new Set(Object.keys(endpoints ?? {}).map((name) => name.toLowerCase()));
	for (const name of value) {
		if (!secretFileNameAllowed(name) || isReservedEnvName(name)) throw configError(`${at}: files contains an invalid or reserved variable name: ${path}`);
		const folded = name.toLowerCase();
		if (seen.has(folded)) throw configError(`${at}: files names must be distinct ignoring case: ${path}`);
		if (endpointNames.has(folded)) throw configError(`${at}: files and endpoints must not name the same variable: ${path}`);
		seen.add(folded);
	}
	return Object.freeze([...value]);
}

/**
 * A bundle's `endpoints` (issue #704): `{ NAME: { host, auth } }`, the variables the openshell venue may hold as a
 * per-job provider key bound to that one host. Shape-checked here on every venue so the file is one file; USED
 * only on openshell, and on every other venue a named variable goes in plain like the rest (a bare `-e NAME`, its
 * value in the client's environment, issue #1114), which is what it would be without the field (OQ-028 says so).
 */
function validateBundleEndpoints(endpoints, at, path) {
	if (endpoints === undefined) return undefined;
	if (endpoints === null || typeof endpoints !== "object" || Array.isArray(endpoints)) {
		throw configError(`${at}: endpoints must be an object mapping variable names to { host, auth }: ${path}`);
	}
	const names = Object.keys(endpoints);
	if (names.length > SECRET_BUNDLE_VARS_MAX) {
		throw configError(`${at}: endpoints names ${names.length} variables, over the ${SECRET_BUNDLE_VARS_MAX} a bundle may carry: ${path}`);
	}
	const out = {};
	for (const name of names) {
		if (!ENV_NAME.test(name) || name === "__proto__") {
			throw configError(`${at}: endpoints key ${JSON.stringify(name)} is not an environment variable name (letters, digits and underscore, not starting with a digit): ${path}`);
		}
		if (isReservedEnvName(name)) {
			throw configError(`${at}: endpoints key ${JSON.stringify(name)} is reserved: this deployment's own runtime reads or writes it, so a bundle can never carry it: ${path}`);
		}
		const entry = endpoints[name];
		if (entry === null || typeof entry !== "object" || Array.isArray(entry)) {
			throw configError(`${at}: endpoints.${name} must be an object { host, auth }: ${path}`);
		}
		const extra = Object.keys(entry).find((k) => k !== "host" && k !== "auth");
		if (extra !== undefined) {
			throw configError(`${at}: endpoints.${name} has an unknown field ${JSON.stringify(extra)} (only host and auth are read): ${path}`);
		}
		if (typeof entry.host !== "string" || !BUNDLE_ENDPOINT_HOST.test(entry.host)) {
			throw configError(`${at}: endpoints.${name}.host must be a host name with no scheme, port or path (e.g. "api.example.com"): ${path}`);
		}
		if (typeof entry.auth !== "string" || !BUNDLE_ENDPOINT_AUTH.test(entry.auth)) {
			throw configError(`${at}: endpoints.${name}.auth must be "bearer", "basic" or "header:<Name>": ${path}`);
		}
		Object.defineProperty(out, name, { value: Object.freeze({ host: entry.host.toLowerCase(), auth: entry.auth }), enumerable: true });
	}
	return Object.freeze(out);
}

/**
 * Whether `key` is a spelling of `secretBundle` / `secretBundles` (issue #704 review round 2): every case and
 * separator variant of either, singular or plural, and a non-ASCII key whose surviving letters are an in-order subset
 * of either (a homoglyph), `validateBackend`'s rule. The caller skips the exact spelling where it is legal.
 */
export function isSecretBundleNearMiss(key) {
	const normalized = String(key).replace(/[^a-z0-9]/gi, "").toLowerCase();
	const targets = ["secretbundle", "secretbundles"];
	if (/^[\x20-\x7E]*$/.test(String(key))) return targets.includes(normalized);
	const isSubsequence = (needle, hay) => {
		let i = 0;
		for (const ch of hay) if (i < needle.length && needle[i] === ch) i++;
		return i === needle.length;
	};
	return normalized.length >= 6 && targets.some((t) => isSubsequence(normalized, t));
}

/**
 * `run.secretBundle` (issue #704): `false` keeps this trigger's jobs out of their project's bundle. Strictly
 * boolean, `run.github`'s rule: a truthy `"false"` must not quietly leave a job holding a project's every secret.
 * `true` is the default and changes nothing. Returned when present, so an unflagged entry normalizes
 * byte-identically.
 *
 * The WORKER reads this from its own triggers file at pickup (triggers-file.mjs `makeFindSecretBundle`), never
 * from the job data, so no receiver carries it and a receiver older than this field cannot drop it: the
 * opt-out is a narrowing whose absence would WIDEN the job, the `AUTHORED_NARROWING_FIELDS` class, and reading
 * it where the binding is read closes that skew without a version floor.
 */
function validateSecretBundleFlag(on, run, at, path) {
	// The near-miss sweep `run.backend` and `run.excludeTools` keep, for the sharpest version of their reason: the
	// opt-out is a NARROWING, so a misspelt `secret_bundle: false` dropped as an unknown key would hand the trigger's
	// jobs their project's whole environment while the file reads as keeping them out. On `run` the exact spelling is
	// the field; on `on` every spelling is wrong, the exact one included.
	for (const [label, source, exactIsLegal] of [
		["run", run, true],
		["on", on, false],
	]) {
		for (const key of Object.keys(source ?? {})) {
			if (exactIsLegal && key === "secretBundle") continue;
			if (!isSecretBundleNearMiss(key)) continue;
			throw configError(`${at}: ${label}.${key} is not a field -- did you mean run.secretBundle? An opt-out the loader drops gives the trigger's jobs their project's secret bundle while the file reads as keeping them out, so a near miss is refused rather than dropped: ${path}`);
		}
	}
	if (run.secretBundle === undefined) return undefined;
	if (typeof run.secretBundle !== "boolean") {
		throw configError(`${at}: run.secretBundle must be true or false when present (false keeps this trigger's jobs out of their project's secret bundle): ${path}`);
	}
	return run.secretBundle;
}

/**
 * Would running a folder-bound job in this venue be impossible? Exported ONLY so it can be driven.
 *
 * The refusal it answers cannot be reached through `parseTriggers` today: the table holds one entry and it
 * is local, so no trigger can name a remote venue and the branch below is unreachable. A mutation pass duly
 * deleted that branch and the whole suite stayed green. A rule nothing can exercise is a rule that will be
 * wrong on the day it finally matters, which is the day a second backend lands -- so the decision lives
 * here, as one line over an explicit entry, and a test drives it against a synthetic remote one.
 *
 * `!== false` and not `=== true`: `remote` is a plain field on the table entry rather than a member of the
 * closed PROPERTIES list, so an entry that simply omits it would otherwise read as local and be admitted
 * onto a folder-bound trigger. That is the fail-open direction `backends.mjs`'s own rule forbids ("a backend
 * that omits one is not admitted for it"), and it would defeat with an absent key a refusal this file calls
 * physics. A test pins that every entry declares it, so both halves have to fail together.
 */
export function refusesLocalWorkspace(entry, localWorkspace) {
	// Issue #683: a venue that is on this host and still cannot edit a folder in place, because it COPIES the job's files
	// (`openshell`): it declares `localFolders` absent, and is refused for the same physics in different words.
	return Boolean(localWorkspace) && (entry?.remote !== false || entry?.declares?.localFolders === "absent");
}

/**
 * `run.backend` -- WHICH venue this trigger's container is built in (issue #227).
 *
 * A NAME, never a configuration. `validateSecretsProfile` above is the template end to end, and the reason
 * is the same: a trigger SELECTS among what the deployment already blessed, and never configures a posture.
 * `run.network` was rejected outright for that reason, and this field must not become a way back to it --
 * naming `remote-vendor` cannot turn egress off, because what egress a venue can provide is the backend
 * table's answer and the deployment's floor bounds which venues are reachable at all.
 *
 * WHAT IS CHECKED HERE AND WHAT IS NOT. This file answers what the FILE knows: that the name is a name, and
 * that the venue could ever run this kind of job. Whether the DEPLOYMENT blessed it is `PI_BACKENDS`, which
 * lives in the environment, and a loader that read it would refuse a reviewed file on a per-host setting --
 * so the processor refuses that pre-spend instead. Same split `secretsProfile` already draws between the
 * charset check here and `secret-profile-unknown` there.
 *
 * A NEAR-MISS SPELLING IS REFUSED, which puts this in `waitFor`'s class rather than `run.imgae`'s. A
 * misspelled image gives you the default image and a job that ran; a misspelled `backend` gives you the
 * DEFAULT VENUE and a job that ran, while the operator reads the file as though it chose. Since #277 the run
 * record and RUN_DETAIL name the venue the job fell back to, but only AFTER it ran and spent: a record is an
 * audit, not a guard. That is the destructive absence `validateWaitFor` refuses near-misses for, one field
 * over.
 */
function validateBackend(on, run, at, path, { localWorkspace }) {
	// The near-miss sweep, exactly `validateWaitFor`'s: on `run` the exact spelling is the field, on `on`
	// every spelling is wrong including the correct one, because a venue is a property of the run.
	for (const [label, source, exactIsLegal] of [
		["run", run, true],
		["on", on, false],
	]) {
		for (const key of Object.keys(source ?? {})) {
			if (exactIsLegal && key === "backend") continue;
			// The PLURAL is included, and it is the likeliest miss of all: the deployment-side variable is
			// `PI_BACKENDS`, so `run.backends` is what an operator writes from memory. Nothing else in this
			// file needs that, which is why the comparison is against a small set rather than `waitFor`'s
			// single normalized string.
			// A HOMOGLYPH is caught too. `replace(/[^a-z0-9]/gi, "")` DELETES a non-ASCII character rather
			// than failing on it, so a Cyrillic "a" in `b<U+0430>ckend` normalizes to `bckend` and an
			// Armenian "n" in `backe<U+0578>d` to `backed` -- both miss an equality test and are dropped in
			// exactly the silence this sweep exists to prevent. Such a key arrives by paste from a rendered
			// doc or a chat client, the same route homoglyphs take into package names.
			//
			// So a key carrying non-ASCII is compared as a SUBSEQUENCE: whatever ASCII letters survive must
			// still be obtainable from `backend`/`backends` in order. That catches any number of substituted
			// glyphs without guessing which ones, and a genuinely unrelated non-ASCII key (`fl<U+00F6>w`)
			// keeps falling through to this file's documented tolerance of unknown `run` keys.
			const normalized = key.replace(/[^a-z0-9]/gi, "").toLowerCase();
			const targets = ["backend", "backends"];
			const isSubsequence = (needle, hay) => {
				let i = 0;
				for (const ch of hay) if (i < needle.length && needle[i] === ch) i++;
				return i === needle.length;
			};
			// The floor is 4 rather than 5 so a key with three substituted glyphs is still caught. Only a
			// non-ASCII key reaches this branch, so the false-positive surface is a non-ASCII key whose
			// surviving letters happen to be an in-order subset of "backend", which no field here is.
			const suspicious = /^[\x20-\x7E]*$/.test(key)
				? targets.includes(normalized)
				: normalized.length >= 4 && targets.some((t) => isSubsequence(normalized, t));
			if (!suspicious) continue;
			throw configError(`${at}: ${label}.${key} is not a field -- did you mean run.backend? A venue the loader drops runs the job somewhere else while the file reads as though it chose, so a near miss is refused rather than dropped: ${path}`);
		}
	}

	const backend = run.backend;
	if (backend === undefined) return undefined;

	if (!isNonEmptyString(backend)) {
		throw configError(`${at}: run.backend must be a non-empty string naming one of the backends this deployment can run jobs in (got ${JSON.stringify(backend)}): ${path}`);
	}
	if (!ID_CHARSET.test(backend)) {
		throw configError(`${at}: run.backend ${JSON.stringify(backend)} may use letters, digits, dot, dash and underscore only -- PI_BACKENDS is a comma-separated list, so a name carrying that separator could not be blessed: ${path}`);
	}
	const entry = backendFor(backend);
	if (!entry) {
		throw configError(`${at}: run.backend ${JSON.stringify(backend)} is not a backend this build knows (known: ${BACKEND_NAMES.join(", ")}) -- whether your deployment BLESSES it is PI_BACKENDS, checked before the job spends: ${path}`);
	}

	// A LOCAL job cannot run in a remote venue, and this is physics rather than policy. `DES-WORKER-ON-HOST`
	// finding (2): "the operator's own folder must be bind-mounted as /workspace, edited in place. There is
	// no volume to hide behind." A cron trigger normalizes to a local run for the same reason. Refused at
	// LOAD and permanently, because no amount of deployment configuration can make a folder on this machine
	// appear inside someone else's daemon -- so this is not a bound an operator could widen, it is one the
	// world imposes, and discovering it per job would burn a pickup for an answer the file already had.
	// The decision itself is `refusesLocalWorkspace` above, so it can be driven; see its comment.
	if (refusesLocalWorkspace(entry, localWorkspace)) {
		const why = entry?.remote !== false ? "is remote" : "copies a job's files into its sandbox instead of mounting them (DES-OPENSHELL-VENUE)";
		throw configError(`${at}: run.backend ${JSON.stringify(backend)} ${why}, and this trigger runs against a folder on THIS machine that has to be bind-mounted and edited in place -- there is no volume to hide behind (DES-WORKER-ON-HOST): ${path}`);
	}

	// Issue #712: `run.recover` on a venue that does not serve recovery (`serves.recovery: "no"`, the `openshell` copy
	// mode) is refused before spend on EVERY delivery (`openshell-recover-unsupported`), so the file already knows the
	// answer and is refused at load and write, refusesLocalWorkspace's reasoning. Only for an EXPLICIT venue: a trigger
	// that names none runs on PI_BACKENDS[0], which is the deployment's and not the file's, so that pairing stays the
	// processor's pre-spend refusal (the admin's trigger tools also judge it against PI_BACKENDS[0] before the confirm).
	const recoverRefused = run.recover === true ? recoverVenueProblem(backend) : null;
	if (recoverRefused !== null) throw configError(`${at}: ${recoverRefused}: ${path}`);

	return backend;
}

/**
 * Why `run.recover` cannot be armed on a trigger whose jobs run in `venue`, or null (issue #712): the venue's
 * `serves.recovery` is `no`. One sentence, so the loader (`validateBackend`, explicit venues) and the admin's trigger tools
 * (which also judge a trigger naming no venue against PI_BACKENDS[0]) refuse in the same words. A name the table does not
 * hold is null here: the loader's own unknown-venue refusal says that.
 */
export function recoverVenueProblem(venue) {
	if (servesOf(venue)?.recovery !== "no") return null;
	// The venues that do serve it come from the same table, so a new venue changes this sentence without an edit here.
	const serving = BACKEND_NAMES.filter((name) => servesOf(name)?.recovery === "yes");
	return `run.recover cannot be armed on a trigger whose jobs run in the ${venue} venue: that venue does not serve recovery, so every delivery would be refused before it spends. Remove run.recover, or name a venue that serves it (${serving.join(", ")})`;
}

/**
 * The `run` field a key spells or nearly spells (`run.provider`, `run.model`, `run.models`, `run.maxTurns`,
 * `run.maxCostUsd`, `run.maxSubscriptionUsd`), or null. The exact field names match too: the CALLER decides whether an exact name is legal
 * where it found it (the loader allows them under `run`, never under `on`; the console's trigger tools refuse
 * `run.models` and `run.maxCostUsd` in any spelling, issue #501 part 7). One sweep, so the two cannot disagree on
 * what a near miss is.
 */
export function runModelFieldNearMiss(key) {
	// What the sweep compares against, case and separators removed. `providerid` and `modelid` are what an
	// operator copies from a provider's own API docs; `allowedmodels` is the issue's own name for the list.
	// Deliberately NOT a synonym hunt (`llm`, `engine`): that is the general unknown-key sweep this file's
	// forward-compatibility posture rejects.
	// Singular and plural of each, excludeTools' rule: `maxTurn` and `providers` are one grammatical step
	// from the field, and `modelName` is how several provider SDKs spell the id.
	const targets = RUN_MODEL_NEAR_MISS_TARGETS;
	const isSubsequence = (needle, hay) => {
		let i = 0;
		for (const ch of hay) if (i < needle.length && needle[i] === ch) i++;
		return i === needle.length;
	};
	const normalized = String(key).replace(/[^a-z0-9]/gi, "").toLowerCase();
	// The homoglyph branch is validateBackend's (its comment carries the rationale), floor 4 included:
	// `m<U+043E>del` normalizes to `mdel`, and a floor of 5 would let the shortest target's likeliest
	// homoglyph through. Only a non-ASCII key reaches this branch, so no ASCII field is at risk.
	// The suggestion names the target that actually MATCHED, so a homoglyph key is pointed at the field
	// its surviving letters spell rather than at whatever a prefix test would guess.
	const hit = /^[\x20-\x7E]*$/.test(key)
		? (Object.hasOwn(targets, normalized) ? normalized : undefined)
		: normalized.length >= 4 ? Object.keys(targets).find((t) => isSubsequence(normalized, t)) : undefined;
	return hit === undefined ? null : targets[hit];
}

const RUN_MODEL_NEAR_MISS_TARGETS = Object.freeze({
	provider: "run.provider", providers: "run.provider", providerid: "run.provider", providerids: "run.provider", providername: "run.provider",
	model: "run.model", modelid: "run.model", modelname: "run.model",
	models: "run.models", modelids: "run.models", modelnames: "run.models", allowedmodels: "run.models", allowedmodel: "run.models",
	fallbackmodels: "run.fallbackModels", fallbackmodel: "run.fallbackModels", fallbackmodelid: "run.fallbackModels", fallbackmodelids: "run.fallbackModels", fallbackmodelname: "run.fallbackModels", fallbackmodelnames: "run.fallbackModels",
	auxiliarymodels: "run.auxiliaryModels", auxiliarymodel: "run.auxiliaryModels", auxiliarymodelid: "run.auxiliaryModels", auxiliarymodelids: "run.auxiliaryModels",
	modelselection: "run.modelSelection", modelselections: "run.modelSelection", modelselectiongeneration: "run.modelSelection",
	// Issue #996: a pool's weights belong inside `run.modelSelection`. Written beside it they would be dropped, and the pool
	// would draw at equal shares while the file reads as weighted.
	weights: "run.modelSelection.weights", weight: "run.modelSelection.weights", modelweights: "run.modelSelection.weights", modelweight: "run.modelSelection.weights", candidateweights: "run.modelSelection.weights", candidateweight: "run.modelSelection.weights", modelselectionweights: "run.modelSelection.weights", modelselectionweight: "run.modelSelection.weights", poolweights: "run.modelSelection.weights", poolweight: "run.modelSelection.weights",
	maxturns: "run.maxTurns", maxturn: "run.maxTurns",
	maxcostusd: "run.maxCostUsd", maxcost: "run.maxCostUsd",
	// Issue #1008: the list-price allowance for subscription calls. Its own name, the dollar-less and plural steps, and the
	// words its docs and its refusal use for it ("subscription allowance"), never `maxcost`'s: that one already means the cap.
	maxsubscriptionusd: "run.maxSubscriptionUsd", maxsubscription: "run.maxSubscriptionUsd", maxsubscriptionsusd: "run.maxSubscriptionUsd", maxsubscriptions: "run.maxSubscriptionUsd", maxsubscriptioncost: "run.maxSubscriptionUsd", maxsubscriptioncostusd: "run.maxSubscriptionUsd", subscriptionallowance: "run.maxSubscriptionUsd", subscriptionallowanceusd: "run.maxSubscriptionUsd", maxsubscriptionallowance: "run.maxSubscriptionUsd",
});

/**
 * `run.provider`, `run.model` and `run.maxTurns` (issue #502): which model this trigger's job runs on, and
 * its turn limit. Every kind carries them; before #502 only cron did, and unchecked.
 *
 * The value grammar is `model-ref.mjs`'s, shared with the console. This wrapper adds the KEY sweep, in
 * `validateExcludeTools`' shape and for its reason: a misspelled `run.modelId` loads clean and the job runs
 * on the deployment default model while the file reads as though it chose one. That is a destructive
 * absence once a model is policy, and the price difference between two models is the whole point of
 * naming one.
 *
 * `run.maxCostUsd` (issue #501) is validated here too, since the sweep below already owns its near misses:
 * the per-job dollar cap, a plain decimal string or number (`parseUsdMicros`: above 0, at most 1,000,000,
 * at most 6 decimals), carried AS WRITTEN and emitted only when present (`null` is absent, the model keys'
 * rule), or `"none"` (issue #1456): the trigger's own cap lifted by a person's word, with the deployment's still applied
 * where it is set. It can only NARROW: the worker runs the job under the smaller of it and the deployment's cap, and
 * refuses a file with one above the env cap when it loads it (`loadSchedules`, at boot and on a live reload;
 * this loader stays pure, so it cannot read env).
 *
 * `run.models` (the allowed-model list) is validated with them since #502's second part, and its misspellings
 * were refused here before it was.
 *
 * `run.maxSubscriptionUsd` (issue #1008) beside the cap, by the cap's grammar: the list-price allowance for the job's
 * subscription calls (validateMaxSubscriptionUsd).
 */
function validateRunModel(on, run, at, path) {
	const exact = new Set(["provider", "model", "maxTurns", "models", "fallbackModels", "auxiliaryModels", "modelSelection", "maxCostUsd", "maxSubscriptionUsd"]);
	for (const [label, source, exactIsLegal] of [
		["run", run, true],
		["on", on, false],
	]) {
		for (const key of Object.keys(source ?? {})) {
			if (exactIsLegal && exact.has(key)) continue;
			const meant = runModelFieldNearMiss(key);
			if (meant === null) continue;
			if (meant === "run.modelSelection.weights") throw configError(`${at}: ${label}.${key} is not a field -- did you mean ${meant}? Weights the loader drops leave every candidate an equal share while the file reads as weighted, so a near miss is refused rather than dropped: ${path}`);
			throw configError(`${at}: ${label}.${key} is not a field -- did you mean ${meant}? A model choice the loader drops runs the job on the deployment default while the file reads as though it chose, so a near miss is refused rather than dropped: ${path}`);
		}
	}
	return { ...validateModelRef(run, at, path), ...validateMaxCostUsd(run, at, path), ...validateMaxSubscriptionUsd(run, at, path), ...validateRunLimits(on, run, at, path) };
}

/**
 * The spellings of the three limits (issue #888) the loader refuses rather than drops, case and separators removed, each
 * with the field it means. A dropped limit runs the job under the deployment's while the file reads as though it set
 * one, which for a ceiling is a wider job: the destructive absence the model fields' sweep refuses. New keys, so no file
 * that loaded yesterday holds one. Deliberately NOT a synonym hunt (`timeout`, `deadline`): those mean nothing exact.
 */
const RUN_LIMIT_NEAR_MISS_TARGETS = Object.freeze({
	idletimeoutminutes: "run.idleTimeoutMinutes", idletimeoutminute: "run.idleTimeoutMinutes", idletimeout: "run.idleTimeoutMinutes", idletimeoutmins: "run.idleTimeoutMinutes", idleminutes: "run.idleTimeoutMinutes", idlemins: "run.idleTimeoutMinutes", idlelimitminutes: "run.idleTimeoutMinutes",
	stalltimeoutminutes: "run.stallTimeoutMinutes", stalltimeoutminute: "run.stallTimeoutMinutes", stalltimeout: "run.stallTimeoutMinutes", stalltimeoutmins: "run.stallTimeoutMinutes", stallminutes: "run.stallTimeoutMinutes", stallmins: "run.stallTimeoutMinutes",
	maxminutes: "run.maxMinutes", maxminute: "run.maxMinutes", maxmins: "run.maxMinutes", maxruntimeminutes: "run.maxMinutes",
});

/**
 * `run.idleTimeoutMinutes`, `run.stallTimeoutMinutes` and `run.maxMinutes` (issue #888, `REQ-JOB-ACTIVITY-LIMITS`): how long a
 * job of this trigger may go with nothing happening, with no step by the agent, and at all. Whole minutes, each optional,
 * the rule job-limit-rules.mjs `validateJobLimits` holds (the leaf the worker's own effective limits use, so a value the
 * loader admits is one the worker reads). Carried as written and emitted only when present. A near miss of a name, under
 * `run` or `on`, is refused (RUN_LIMIT_NEAR_MISS_TARGETS), and the exact names under `on` too.
 */
function validateRunLimits(on, run, at, path) {
	for (const [label, source, exactIsLegal] of [
		["run", run, true],
		["on", on, false],
	]) {
		for (const key of Object.keys(source ?? {})) {
			if (exactIsLegal && JOB_LIMIT_FIELDS.includes(key)) continue;
			const normalized = key.replace(/[^a-z0-9]/gi, "").toLowerCase();
			const meant = Object.hasOwn(RUN_LIMIT_NEAR_MISS_TARGETS, normalized) ? RUN_LIMIT_NEAR_MISS_TARGETS[normalized] : null;
			if (meant === null) continue;
			throw configError(`${at}: ${label}.${key} is not a field -- did you mean ${meant}? A limit the loader drops runs the job under the deployment's limit while the file reads as though it set one, so a near miss is refused rather than ignored: ${path}`);
		}
	}
	return validateJobLimits(run, (message) => {
		throw configError(`${at}: ${message}: ${path}`);
	});
}

// `run.maxCostUsd` (issue #501): `{ maxCostUsd }` when present and valid, `{}` when absent or null. The
// refusal names the trigger and the key and never the value, `parseUsdMicros`' rule. `"none"` (issue #1456) is carried as
// written, never turned into an absent field: absent refuses a random pool that mixes billing classes
// (model-selection.mjs `triggerCapped`), and the word is what says a person lifted the cap.
function validateMaxCostUsd(run, at, path) {
	if (run?.maxCostUsd === null || run?.maxCostUsd === undefined) return {};
	if (isNoLimit(run.maxCostUsd)) return { maxCostUsd: run.maxCostUsd };
	try {
		parseUsdMicros(run.maxCostUsd, "run.maxCostUsd");
	} catch (error) {
		throw configError(`${at}: ${error.message}: ${path}`);
	}
	return { maxCostUsd: run.maxCostUsd };
}

/**
 * `run.maxSubscriptionUsd` (issue #1008, `REQ-TOKEN-ACCOUNTING-AND-CAPS` (d)): the LIST-PRICE allowance for the job's
 * subscription calls, the ones that leave the cost cap because a subscription with no paid extra usage bills nothing per
 * call. `{ maxSubscriptionUsd }` when present and valid, `{}` when absent or null, by `validateMaxCostUsd`'s rule and
 * grammar (`parseUsdMicros`: above 0, at most 1,000,000, at most 6 decimals), carried AS WRITTEN. No deployment value
 * stands behind it: absent means no allowance, so such a job's subscription calls have no dollar limit (its quota and its
 * turn and time limits still apply). The refusal names the trigger and the key, never the value.
 */
function validateMaxSubscriptionUsd(run, at, path) {
	if (run?.maxSubscriptionUsd === null || run?.maxSubscriptionUsd === undefined) return {};
	try {
		parseUsdMicros(run.maxSubscriptionUsd, "run.maxSubscriptionUsd");
	} catch (error) {
		throw configError(`${at}: ${error.message}: ${path}`);
	}
	return { maxSubscriptionUsd: run.maxSubscriptionUsd };
}

/**
 * Whether `key` spells `run.excludeTools` or nearly does, the exact name included: the CALLER decides whether an exact name
 * is legal where it found it, `runModelFieldNearMiss`'s rule (the loader allows it under `run`, never under `on`; the
 * console's trigger tools refuse it in any spelling, issue #800). One sweep, so the two cannot disagree on what a near miss is.
 *
 * Three targets. The first catches every case and separator variant (exclude_tools, exclude-tools, EXCLUDETOOLS). The
 * SINGULAR is the likeliest miss of all: an operator removing one tool writes `excludeTool` the way English does, and unlike
 * `backend` there is no env-var mnemonic anchoring the right form. The past participle is how the field reads back in prose
 * ("the excluded tools"), one grammatical step with no other plausible meaning. Deliberately NOT a synonym hunt (denyTools,
 * toolsOff): that is the general unknown-key sweep this file's forward-compatibility posture rejects.
 */
export function excludeToolsNearMiss(key) {
	return nearMissOf(["excludetools", "excludetool", "excludedtools"], key);
}

/** Whether `a` becomes `b` in at most `limit` single edits. */
function withinEdits(a, b, limit) {
	let previous = Array.from({ length: b.length + 1 }, (_, j) => j);
	for (let i = 1; i <= a.length; i++) {
		const row = [i];
		for (let j = 1; j <= b.length; j++) row[j] = Math.min(previous[j] + 1, row[j - 1] + 1, previous[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
		previous = row;
	}
	return previous[b.length] <= limit;
}

/**
 * The one body of every exclusion key's sweep: a case or separator variant of a target, or a key outside plain ASCII whose letters
 * are a target's in order, which can be drawn exactly like it. `slips` adds a key that many edits from a target. Only on a key new enough
 * that no file holds one: `excludeToolz` stays a key the loader ignores, as it was, since refusing it now would stop a service on a
 * file it read yesterday.
 */
function nearMissOf(targets, key, { slips = 0 } = {}) {
	const normalized = key.replace(/[^a-z0-9]/gi, "").toLowerCase();
	const isSubsequence = (needle, hay) => {
		let i = 0;
		for (const ch of hay) if (i < needle.length && needle[i] === ch) i++;
		return i === needle.length;
	};
	if (!/^[\x20-\x7E]*$/.test(key)) return normalized.length >= 4 && targets.some((t) => isSubsequence(normalized, t));
	return targets.some((t) => t === normalized || (slips > 0 && withinEdits(normalized, t, slips)));
}

/**
 * How far a spelling of these two keys may be from the name and still mean it. Two: a key this long holds a slip in each of its words
 * (`exludeExtentions`), and a participle comes with a plural (`excludedExtension`, `excludeExtensionsTools`), where a list of each word's forms
 * would be a list of misspellings. Nothing else the loader reads comes within two; a test holds every key against that.
 */
const EXTENSION_KEY_SLIPS = 2;

/** Whether `key` spells `run.excludeExtensions` or nearly does, the exact name and the word cut short (`excludeExt`) included: the caller decides where an exact name is legal, `excludeToolsNearMiss`'s rule. */
export function excludeExtensionsNearMiss(key) {
	return nearMissOf(["excludeextensions", "excludeext"], key, { slips: EXTENSION_KEY_SLIPS });
}

/** Whether `key` spells `run.excludeExtensionTools` or nearly does, the exact name and the word cut short (`excludeExtTools`) included: the caller decides where an exact name is legal, `excludeToolsNearMiss`'s rule. */
export function excludeExtensionToolsNearMiss(key) {
	return nearMissOf(["excludeextensiontools", "excludeexttools"], key, { slips: EXTENSION_KEY_SLIPS });
}

/**
 * Refuses a near miss of a list key under `run` or `on` (an exact spelling is the field under `run` and wrong under `on`), and
 * the list's own shape: a non-empty array of distinct strings, each passing `check`, which names what is wrong with one or says
 * nothing. A dropped or empty exclusion runs the job WITH what the file reads as gone, so none of this is left to drop silently.
 */
function validateNameList({ field, nearMiss, check, what }, on, run, at, path) {
	for (const [label, source, exactIsLegal] of [
		["run", run, true],
		["on", on, false],
	]) {
		for (const key of Object.keys(source ?? {})) {
			if (exactIsLegal && key === field) continue;
			if (!nearMiss(key)) continue;
			throw configError(`${at}: ${label}.${key} is not a field -- did you mean run.${field}? An exclusion the loader drops runs the job WITH what the file reads as gone, so a near miss is refused rather than dropped: ${path}`);
		}
	}
	const list = run?.[field];
	if (list === undefined) return undefined;
	if (!Array.isArray(list) || list.length === 0) throw configError(`${at}: run.${field} must be a non-empty array of ${what} when present (got ${JSON.stringify(list)}): ${path}`);
	if (list.length > LEFT_OUT_NAMES_MAX) throw configError(`${at}: run.${field} names ${list.length}, and it takes at most ${LEFT_OUT_NAMES_MAX}, what a run's record holds: ${path}`);
	const seen = new Set();
	for (let i = 0; i < list.length; i++) {
		const name = list[i];
		if (typeof name !== "string") throw configError(`${at}: run.${field}[${i}] must be a string naming ${what} (got ${JSON.stringify(name)}): ${path}`);
		const wrong = check(name);
		if (wrong) throw configError(`${at}: run.${field}[${i}] ${JSON.stringify(name)} ${wrong}: ${path}`);
		if (seen.has(name)) throw configError(`${at}: run.${field} names ${JSON.stringify(name)} twice -- the entries are a removal set, so the second can never change the answer: ${path}`);
		seen.add(name);
	}
	return list;
}

/**
 * `run.excludeExtensions` (issue #800): extensions this trigger's jobs do not load, each named by what a person reads on a host:
 * a staged package's manifest name, or an overlay entry's file stem or folder name. A name means every extension of that name,
 * so one that is both takes out both. The worker omits a package's path and the runner filters the overlay's entries before any
 * factory runs (`DES-PER-TRIGGER-LOAD-EXCLUSIONS`). Excluding a package also removes its skills, prompts and themes.
 *
 * NOT MEMBERSHIP-CHECKED, the one thing `run.excludeTools` is for: what a host holds is that host's, and the file is shared, so a
 * name no host here holds is not knowable at load. A name not on a host is no refusal there: its record says so and doctor warns.
 * A shape, so the list stays comma-safe in the container's environment and a record can hold it.
 */
export function validateExcludeExtensions(on, run, at, path) {
	return validateNameList({
		field: "excludeExtensions",
		nearMiss: excludeExtensionsNearMiss,
		what: "extension names",
		check: (name) => (isPackageName(name) || LOADED_OVERLAY_NAME_RE.test(name) ? null : "is neither a package's manifest name nor an overlay extension's file stem or folder name"),
	}, on, run, at, path);
}

/**
 * `run.excludeExtensionTools` (issue #800): tools an extension brings, which this trigger's sessions must not have. Its own key, and
 * `run.excludeTools` stays closed: that list is checked against the pinned pi, which is what makes a typo in it a refusal at load,
 * and this one cannot be, since an extension's tools are known only once it runs. The runner stops a job on a name no staged package
 * or overlay extension registered, where it can tell (`exclude-tool-not-loaded`). Refused here is a name this key would mistake: pi's own
 * tools and a server's are `run.excludeTools`', and a tool pi-dispatch gives some jobs (`LOADED_JOB_TOOLS`) is theirs: a run field arms some, a role map or a label trigger's draft
 * others, and taking one away could leave `run.progress` or `run.awaitInput` armed with nothing to call. Each compared with the name's case folded:
 * `run.excludeTools` refuses `Bash` by membership, and here it would load, match nothing and read as though the shell were gone. A staged
 * package's or an overlay extension's real tool that differs from one of those only in case is reached by excluding it; a repository extension's is not. REJECTED: a `*` pattern,
 * which pi takes and which would match tools no person named.
 */
const EXTENSION_TOOL_WAY_OUT = "to remove a staged package's or an overlay extension's tool of that name, put that package's or extension's name in run.excludeExtensions";
export function validateExcludeExtensionTools(on, run, at, path) {
	return validateNameList({
		field: "excludeExtensionTools",
		nearMiss: excludeExtensionToolsNearMiss,
		what: "tool names",
		check: (name) => {
			if (!LOADED_TOOL_NAME_RE.test(name)) return "is not a tool's name (a letter, then letters, digits, _ or -, at most 48, and no pattern)";
			const folded = name.toLowerCase();
			// The spelling that list takes: it holds names by exact membership, so sending `BASH` there as written is a second refusal. That list removes pi's `bash` and leaves an overlay's `BASH`, so each refusal also names the way out for an extension's.
			if (EXCLUDABLE_TOOL_NAMES.has(folded)) return `matches, ignoring case, one of pi's own tools, which this key does not take: run.excludeTools removes pi's, spelled ${JSON.stringify(folded)}; ${EXTENSION_TOOL_WAY_OUT}`;
			// REJECTED: "is not an extension's tool", since an overlay extension can register any of these names, and a bare "it belongs on run.excludeTools", which refuses these on a trigger with no run.mcp.
			if (MCP_EXCLUDABLE_TOOL_NAMES.has(folded)) return `matches, ignoring case, one of the MCP tools, which this key does not take: on a trigger with run.mcp, run.excludeTools removes those, spelled ${JSON.stringify(folded)}; ${EXTENSION_TOOL_WAY_OUT}`;
			// REJECTED: "is a server's tool", false of `MCP__X__Y`, which no server can bring, since a server's name is lower case.
			if (folded.startsWith("mcp__")) return `starts, ignoring case, like a server's tool, which this key does not take: on a trigger whose run.mcp names that server, run.excludeTools removes its tools all at once, as mcp__<server>__*; ${EXTENSION_TOOL_WAY_OUT}`;
			// REJECTED: "another run field arms it; turn that field off", which is false of `subagent` (a role map arms it) and of `decide` and `read_repository` on a label trigger. REJECTED: "a tool the job itself offers", false of a plain job, which offers none of these and does offer an overlay extension's tool of such a name.
			if (LOADED_JOB_TOOLS.includes(folded)) return `matches, ignoring case, the name of a tool pi-dispatch gives some jobs, which this key does not take; ${EXTENSION_TOOL_WAY_OUT}`;
			return null;
		},
	}, on, run, at, path);
}

/**
 * `run.excludeTools` -- pi tool names this trigger's session must NOT have (issue #291).
 *
 * The first field here that changes what the agent CAN DO inside the container rather than what the
 * container holds: the runner passes it to `createAgentSession`, which filters the tool registry itself,
 * so a "read-only" trigger stops being prompt text. NARROWING ONLY, by decision: the allowlist form
 * (`run.tools`) inverts the question to "which tools exist", which is the pinned package's answer and
 * drifts with every pin bump -- a bump that adds a tool would silently grant it to every allowlisted
 * trigger, while naming what to take away cannot widen on a bump.
 *
 * MEMBERSHIP IS VALIDATED against `EXCLUDABLE_TOOL_NAMES` because pi ignores unknown names in
 * `excludeTools` silently (verified at the pin: pi matches entries by exact name or `*` pattern, so an
 * unknown exact name matches nothing, silently), which puts
 * a misspelled exclusion in `run.backend`'s destructive-absence class -- the job runs WITH the tool
 * while the file reads as though it was off. The near-miss sweep covers the KEY for the same reason.
 * No charset check: membership subsumes it, and no known name carries the comma the container env
 * encoding uses. No cap: membership plus the duplicate refusal bound any accepted array at the set's
 * own size. Excluding every builtin is legal -- extension and custom tools still load, which is a
 * documented bound of the field, not a gap.
 */
function validateExcludeTools(on, run, at, path) {
	// The near-miss sweep, validateBackend's shape (its comment carries the homoglyph rationale): on
	// `run` the exact spelling is the field, on `on` every spelling is wrong including the correct one,
	// because what the session can do is a property of the run.
	for (const [label, source, exactIsLegal] of [
		["run", run, true],
		["on", on, false],
	]) {
		for (const key of Object.keys(source ?? {})) {
			if (exactIsLegal && key === "excludeTools") continue;
			if (!excludeToolsNearMiss(key)) continue;
			throw configError(`${at}: ${label}.${key} is not a field -- did you mean run.excludeTools? An exclusion the loader drops runs the job WITH the tool while the file reads as though it was off, so a near miss is refused rather than dropped: ${path}`);
		}
	}

	// pi's OWN option names are refused by name, before the absent-field return, so a file carrying only
	// the wrong field still hears why. `tools` because the allowlist inversion above is a decision, not
	// an oversight; `noTools` because it is the other tool switch on the same options object and
	// "notools" shares no subsequence with "excludetools", so the sweep above can never catch it -- and
	// a dropped tool switch is the exact destructive absence this validator refuses.
	if ("tools" in (run ?? {})) {
		throw configError(`${at}: run.tools is not a field -- pi-dispatch narrows only. An allowlist inverts the question to "which tools exist", which is the pinned pi's answer, not this file's: a pin bump that adds a tool would silently grant it to every allowlisted trigger. Name what to take away in run.excludeTools: ${path}`);
	}
	if ("noTools" in (run ?? {})) {
		throw configError(`${at}: run.noTools is not a field -- it is pi's own session option, and here it would be dropped silently, which for a tool switch is the destructive absence this validator refuses; spell the removal in run.excludeTools: ${path}`);
	}

	const excludeTools = run?.excludeTools;
	if (excludeTools === undefined) return undefined;

	if (!Array.isArray(excludeTools) || excludeTools.length === 0) {
		throw configError(`${at}: run.excludeTools must be a non-empty array of tool names when present (got ${JSON.stringify(excludeTools)}) -- an empty exclusion is a field that does nothing, and accepted-and-ignored is how an operator comes to trust one that does: ${path}`);
	}
	// With run.mcp, the tools the job's MCP brings are known too (its shape is the next validator's to judge; here a
	// name that is not a valid server name simply adds no pattern).
	const known = new Set(EXCLUDABLE_TOOL_NAMES);
	if (Array.isArray(run?.mcp) && run.mcp.length > 0) {
		for (const name of MCP_EXCLUDABLE_TOOL_NAMES) known.add(name);
		for (const name of run.mcp) if (typeof name === "string" && MCP_SERVER_NAME_RE.test(name)) known.add(mcpServerToolPattern(name));
	}
	const seen = new Set();
	for (let i = 0; i < excludeTools.length; i++) {
		const name = excludeTools[i];
		if (!isNonEmptyString(name)) {
			throw configError(`${at}: run.excludeTools[${i}] must be a non-empty string naming a pi tool (got ${JSON.stringify(name)}): ${path}`);
		}
		if (!known.has(name)) {
			const mcpHint = MCP_EXCLUDABLE_TOOL_NAMES.has(name) || name.startsWith("mcp__") ? " (an MCP tool is excludable only by a trigger whose run.mcp names its server, and a server's tools only all at once, as mcp__<server>__*)" : "";
			throw configError(`${at}: run.excludeTools[${i}] ${JSON.stringify(name)} is not a tool the pinned pi knows (known: ${[...known].join(", ")})${mcpHint} -- pi ignores unknown names silently, so a misspelled exclusion would exclude nothing while the file reads as though it did: ${path}`);
		}
		if (seen.has(name)) {
			throw configError(`${at}: run.excludeTools names ${JSON.stringify(name)} twice -- the entries are a removal set, so the second can never change the answer: ${path}`);
		}
		seen.add(name);
	}
	// A freshly built array, validateWaitFor's rule: nothing unvalidated rides through.
	return [...excludeTools];
}

/** The most MCP servers one trigger may name. A bound, not a budget: each one is a connection the job opens at start. */
export const MCP_SERVERS_MAX = 8;

/** The spellings of `run.mcp` a key is refused for, compared after `mcpKeySkeleton`. */
const MCP_NEAR_MISSES = Object.freeze(["mcp", "mcps", "mcpserver", "mcpservers"]);

/** An ASCII key reduced to its letters and digits, lowercased: `MCP_Servers` and `mcp-servers` both read `mcpservers`. */
export function mcpKeySkeleton(key) {
	return String(key).toLowerCase().replace(/[^a-z0-9]/g, "");
}

/**
 * Whether `key` (not the field itself) is refused as a spelling of `run.mcp` rather than dropped: an ASCII key whose
 * skeleton is one of the field's spellings, or a key that is not plain ASCII and whose plain letters are all letters
 * of `mcpservers`. A key in another script can be drawn exactly like this one (Greek, Cyrillic, Cherokee, small
 * capitals, fullwidth forms), which no table of lookalikes keeps up with, but any such key keeps at most the field's
 * own letters in ASCII. An unrelated non-ASCII key (`fl\u00f6w`) keeps others and still loads, and a lookalike of
 * another field (`m\u043edels`) is left to that field's sweep.
 */
export function isMcpNearMiss(key) {
	if (key === "mcp") return false;
	if (/^[\x20-\x7E]*$/.test(key)) return MCP_NEAR_MISSES.includes(mcpKeySkeleton(key));
	return [...key.matchAll(/[a-z]/gi)].every(([letter]) => "mcpservers".includes(letter.toLowerCase()));
}

/**
 * `run.mcp` -- the overlay MCP servers this trigger's jobs connect (REQ-MCP-OPERATOR-SERVERS), by name.
 *
 * NAMES ONLY. A server's definition is the operator's, in the overlay's `mcp.json` (INT-OVERLAY-MCP-CONFIG), so a
 * trigger edit can choose among the servers the deployment offers and never point a credential at a new host. The
 * loader is fs-free, so whether a name is in the overlay is checked where the file is read: at the job's pickup,
 * before anything is spent, and by doctor. Absent means none: a job connects no MCP server unless its trigger says
 * so. The near-miss sweep is excludeTools': a dropped `run.mcp` runs the job without the servers its flow was written
 * against, while the file reads as though it named them.
 *
 * One name is not the overlay's: `forge` (DES-FORGE-MCP) is the job's own forge, through that forge's MCP server and
 * the job's own token, and the worker writes its entry. Accepted on a github or gitlab trigger only, and refused here
 * on the rest, since whether it can ever work is a fact about the kind: a cron job holds no forge token of its own, and
 * forgejo and azure have no forge MCP server this repository has verified.
 */
function validateMcp(on, run, at, path, { kind }) {
	for (const [label, source, exactIsLegal] of [
		["run", run, true],
		["on", on, false],
	]) {
		for (const key of Object.keys(source ?? {})) {
			if (exactIsLegal ? isMcpNearMiss(key) : key === "mcp" || isMcpNearMiss(key)) {
				if (!/^[\x20-\x7E]*$/.test(key)) {
					throw configError(`${at}: ${label}.${JSON.stringify(key)} is not a field: a key outside plain ASCII with no plain letter other than run.mcp's can be drawn exactly like run.mcp, which the loader would drop while the file reads as though it named servers. Write field names in plain ASCII: ${path}`);
				}
				throw configError(`${at}: ${label}.${key} is not a field -- did you mean run.mcp? A list of MCP servers the loader drops runs the job without them while the file reads as though it named them, so a near miss is refused rather than dropped: ${path}`);
			}
		}
	}
	const mcp = run?.mcp;
	if (mcp === undefined) return undefined;
	if (!Array.isArray(mcp) || mcp.length === 0) {
		throw configError(`${at}: run.mcp must be a non-empty array of server names from the overlay's mcp.json when present (got ${JSON.stringify(mcp)}); leave it out for none: ${path}`);
	}
	if (mcp.length > MCP_SERVERS_MAX) {
		throw configError(`${at}: run.mcp names ${mcp.length} servers, more than ${MCP_SERVERS_MAX}: ${path}`);
	}
	const seen = new Set();
	for (let i = 0; i < mcp.length; i++) {
		const name = mcp[i];
		if (typeof name !== "string" || !MCP_SERVER_NAME_RE.test(name)) {
			throw configError(`${at}: run.mcp[${i}] must name a server of the overlay's mcp.json: lowercase letters and digits, words joined by single -, up to 32 (got ${JSON.stringify(name)}): ${path}`);
		}
		if (seen.has(name)) throw configError(`${at}: run.mcp names ${JSON.stringify(name)} twice: ${path}`);
		seen.add(name);
		if (name === FORGE_MCP_SERVER_NAME && !FORGE_MCP_KINDS.includes(kind)) {
			const why = kind === "local" ? "a cron job holds no forge token of its own for the server to use" : `${kind} has no forge MCP server this deployment has verified yet`;
			throw configError(`${at}: run.mcp names "forge", the job's own forge server, which a ${FORGE_MCP_KINDS.join(" or ")} trigger may name and this one may not: ${why}: ${path}`);
		}
	}
	return [...mcp];
}

/** The most private endpoints one trigger may name (issue #918). Each is a grant and, with `slots`, a lease at pickup. */
export const PRIVATE_ENDPOINTS_MAX = 8;

/** The spellings of `run.privateEndpoints` a key is refused for, compared after `mcpKeySkeleton`. `endpoints` is the issue's own. */
const PRIVATE_ENDPOINTS_NEAR_MISSES = Object.freeze(["privateendpoints", "privateendpoint", "endpoints", "endpoint", "privateendpointids"]);

/**
 * Whether `key` is refused as a spelling of `run.privateEndpoints` rather than dropped. In plain ASCII, by
 * `isMcpNearMiss`'s skeleton. Outside it, by position, not by `isMcpNearMiss`'s letter set: a lookalike swaps a letter
 * for one drawn the same and keeps the length, so a key is one when its letters and digits of any script (everything
 * else dropped, as the skeleton drops it: a separator, and a zero-width, soft-hyphen or other invisible character that
 * would otherwise change the length while the key reads the same) have a spelling's length, and every plain letter or
 * digit sits where that spelling has it. `privateendpoints` holds so many
 * letters that the letter-set rule would claim a lookalike of another field (`prоvider`, a Cyrillic о, which the model
 * keys' own rule must name) or a short word in another script (`été`).
 */
export function isPrivateEndpointsNearMiss(key) {
	if (key === "privateEndpoints") return false;
	if (/^[\x20-\x7E]*$/.test(key)) return PRIVATE_ENDPOINTS_NEAR_MISSES.includes(mcpKeySkeleton(key));
	const chars = [...key.toLowerCase()].filter((ch) => /[\p{L}\p{N}]/u.test(ch));
	return PRIVATE_ENDPOINTS_NEAR_MISSES.some((spelling) => spelling.length === chars.length && chars.every((ch, i) => !/[a-z0-9]/.test(ch) || ch === spelling[i]));
}

/**
 * `run.privateEndpoints` -- the declared private endpoints this trigger's jobs may reach (issue #918,
 * `INT-PRIVATE-ENDPOINTS-FILE-CONTRACT`), by id: one host and one TCP port on the operator's network each, a test
 * device's SSH say, reached through the egress proxy only by a job the worker granted it to.
 *
 * IDS ONLY. Where an endpoint is lives in `private-endpoints.json`, the operator's, on each host; this loader is
 * fs-free, so whether an id is declared is checked at pickup, before anything is spent, where a host that does not
 * declare it hands the job to one that does, or refuses it. Absent means none: a job reaches no private endpoint unless
 * its trigger names it. A near miss is refused, `run.mcp`'s sweep and its reason: a dropped list runs the job without
 * the device its flow was written against while the file reads as though it named it.
 *
 * A GRANT, unlike the narrowing fields: what it adds a job can reach. So the worker checks the live file again before
 * each attempt (a trigger that stops naming an id withdraws it at the next start), and no model-callable tool may write
 * it (`wideningFieldRefusal`).
 */
function validatePrivateEndpoints(on, run, at, path) {
	for (const [label, source, exactIsLegal] of [
		["run", run, true],
		["on", on, false],
	]) {
		for (const key of Object.keys(source ?? {})) {
			if (exactIsLegal ? isPrivateEndpointsNearMiss(key) : key === "privateEndpoints" || isPrivateEndpointsNearMiss(key)) {
				if (!/^[\x20-\x7E]*$/.test(key)) {
					throw configError(`${at}: ${label}.${JSON.stringify(key)} is not a field: a key outside plain ASCII with no plain letter other than run.privateEndpoints' can be drawn exactly like it, which the loader would drop while the file reads as though it named endpoints. Write field names in plain ASCII: ${path}`);
				}
				throw configError(`${at}: ${label}.${key} is not a field -- did you mean run.privateEndpoints? A list of private endpoints the loader drops runs the job without them while the file reads as though it named them, so a near miss is refused rather than dropped: ${path}`);
			}
		}
	}
	const ids = run?.privateEndpoints;
	if (ids === undefined) return undefined;
	if (!Array.isArray(ids) || ids.length === 0) {
		throw configError(`${at}: run.privateEndpoints must be a non-empty array of ids from private-endpoints.json when present (got ${JSON.stringify(ids)}); leave it out for none: ${path}`);
	}
	if (ids.length > PRIVATE_ENDPOINTS_MAX) throw configError(`${at}: run.privateEndpoints names ${ids.length} endpoints, more than ${PRIVATE_ENDPOINTS_MAX}: ${path}`);
	const seen = new Set();
	for (let i = 0; i < ids.length; i++) {
		const id = ids[i];
		if (typeof id !== "string" || !MODEL_ENDPOINT_ID_RE.test(id)) {
			throw configError(`${at}: run.privateEndpoints[${i}] must be the id of an endpoint in private-endpoints.json: 1 to 32 of a-z, 0-9 and - (got ${JSON.stringify(id)}): ${path}`);
		}
		if (seen.has(id)) throw configError(`${at}: run.privateEndpoints names ${JSON.stringify(id)} twice: ${path}`);
		seen.add(id);
	}
	return [...ids];
}

/**
 * `run.egress` -- the hosts this automation's jobs may reach beside everyone's (issue #1416, `INT-EGRESS-POLICY-CONTRACT`):
 * `{ allow: [...] }`, 1 to 32 host names (egress-names.mjs), or undefined. It only adds: what an automation may not reach is its
 * project's or everyone's to say, and a block at either wins over this list. A GRANT like `run.privateEndpoints`, so a person
 * alone writes it (`wideningFieldRefusal`), and a near miss is refused for the same reason: a dropped list runs the job without
 * the host its flow was written against while the file reads as though it were open.
 *
 * Not in the job's data: the worker reads it from the live file for as long as the job runs (`makeTriggerEgress`), so a host a
 * person adds or takes away reaches the jobs that already run.
 */
function validateEgress(on, run, at, path) {
	for (const [label, source] of [["run", run], ["on", on]]) {
		for (const key of Object.keys(source ?? {})) {
			if (isEgressNearMiss(key) || (label === "on" && key === "egress")) throw configError(`${at}: ${label}.${key} is not a field -- did you mean run.egress, with "allow" in it? A list the loader drops runs the job without its hosts while the file reads as though it named them, so a near miss is refused rather than dropped: ${path}`);
		}
	}
	return run?.egress === undefined ? undefined : parseEgressBlock(run.egress, `${at}: run.egress`, path, { lists: ["allow"] });
}

/**
 * `run.logins` -- the logins this automation's jobs run on (issue #1605, login-choice.mjs), a provider and the id of its login, or
 * undefined, and then its project's and the host's default. Who pays is a person's to say, so a person alone writes it
 * (`wideningFieldRefusal`), and a near miss is refused: a dropped choice has another person's plan pay while the file reads as
 * though it did not. The worker reads it from the live file when a job starts (login-source.mjs), so a job in line takes a change.
 */
function validateLogins(on, run, at, path) {
	for (const [label, source] of [["run", run], ["on", on]]) {
		for (const key of Object.keys(source ?? {})) {
			if (isLoginsNearMiss(key) || (label === "on" && key === "logins")) throw configError(`${at}: ${label}.${key} is not a field -- did you mean run.logins, with a provider and the id of its login in it? A choice the loader drops has another login pay for every job, so a near miss is refused rather than dropped: ${path}`);
		}
	}
	return run?.logins === undefined ? undefined : parseLogins(run.logins, `${at}: run.logins`, path);
}

/**
 * `run.onlyLogins` (issue #1778, login-limits.mjs): the logins this automation's jobs are held to, or undefined for no limit but its
 * project's. A near miss is refused: dropped, a job would move to a login the file reads as though it could not.
 */
function validateOnlyLogins(on, run, at, path) {
	for (const [label, source] of [["run", run], ["on", on]]) {
		for (const key of Object.keys(source ?? {})) {
			if (isOnlyLoginsNearMiss(key) || key === "loginGroups" || (label === "on" && key === "onlyLogins")) throw configError(`${at}: ${label}.${key} is not a field -- did you mean run.onlyLogins, with a provider and true or the name of a group in it? A limit the loader drops lets another login pay, so a near miss is refused rather than dropped: ${path}`);
		}
	}
	return run?.onlyLogins === undefined ? undefined : parseOnlyLogins(run.onlyLogins, run.logins, `${at}: run.onlyLogins`, path);
}

// Only operator-chosen names may become fleet keys. Use the same repository grammar for
// configuration and delivery, and the same case folding on the receiver and every worker.
function githubLockKey(repo) {
	if (typeof repo !== "string" || !GITHUB_REPOSITORY_RE.test(repo) || !GITHUB_REPOSITORY_RE.test(repo.toLowerCase())) return null;
	return `github:${repo.toLowerCase()}`;
}

function validateRepositoryLock({ on, run, ...entry }, at, path) {
	const fail = (why) => { throw configError(`${at}: run.repositoryLock ${why}: ${path}`); };
	for (const source of [entry, on, run]) {
		for (const key of Object.keys(source ?? {})) {
			if (source === run && key === "repositoryLock") continue;
			if (["repositorylock", "repositorylocks", "repolock", "repolocks", "locksbyrepo", "lockbyrepo"].includes(mcpKeySkeleton(key))) fail("must be spelled exactly and set inside run");
		}
	}
	const rule = run?.repositoryLock;
	if (rule === undefined) return undefined;
	if (on?.type !== "label" || run.kind !== "github") fail("requires a GitHub issue label trigger");
	if (run.locks !== undefined || run.replicas !== undefined) fail("cannot be combined with run.locks or run.replicas");
	const object = (v) => v !== null && typeof v === "object" && !Array.isArray(v);
	const valid = (name) => typeof name === "string" && LOCK_NAME_RE.test(name);
	if (!object(rule) || Object.keys(rule).length !== 2 || !valid(rule.default) || !object(rule.byRepo) || Object.keys(rule.byRepo).length === 0) fail("requires only a default lock name and a non-empty byRepo object");
	const byRepo = {};
	for (const [key, name] of Object.entries(rule.byRepo)) {
		const canonical = key.startsWith("github:") && githubLockKey(key.slice(7));
		if (!canonical || !valid(name)) fail("byRepo must map github:owner/name to a valid lock name");
		if (Object.hasOwn(byRepo, canonical)) fail("byRepo names the same repository twice");
		byRepo[canonical] = name;
	}
	return { default: rule.default, byRepo };
}

/** What a paused sandbox does with a lock (issue #1567): `keep` it for a while and then end, or `give-back` it at once. */
export const LOCK_WHILE_PAUSED = Object.freeze(["keep", "give-back"]);

/** The names of a `run.locks` list, whose entries are names or, as the file writes them (issue #1567), `{ name, whilePaused? }`. */
export function lockNames(locks) {
	return Array.isArray(locks) ? locks.map((lock) => (lock !== null && typeof lock === "object" ? lock.name : lock)) : locks;
}

/**
 * What each lock a job of `run` takes on `repo` does while its sandbox waits paused (issue #1567), as `{ name: "keep" | "give-back" }`.
 * A lock of `run.locks` guards something its holder may have left half changed (a test stack, a device), so it is kept unless its
 * entry says `"whilePaused": "give-back"`. A lock of `run.repositoryLock` only makes runs take turns, so it is given back. Read off
 * the entry as the file writes it: the list a job carries is names alone.
 */
export function lockPauseRules(run, repo) {
	const names = selectedLocks(run, repo);
	if (!Array.isArray(names)) return {};
	if (run.repositoryLock) return Object.fromEntries(names.map((name) => [name, "give-back"]));
	return Object.fromEntries(run.locks.map((lock, i) => [names[i], lock?.whilePaused === "give-back" ? "give-back" : "keep"]));
}

/** All possible names for inventory and stale-claim cleanup. A mapped job takes only one. */
export function declaredRunLocks(run) {
	const rule = run?.repositoryLock;
	return rule ? [...new Set([rule.default, ...Object.values(rule.byRepo)])] : (lockNames(run?.locks) ?? []);
}

/** The console also draws files that failed validation. Never project raw entries from a bad map. */
export function repositoryLockDisplay(entry) {
	if (entry?.run?.repositoryLock === undefined) return {};
	try {
		const repositoryLock = validateRepositoryLock(entry, "trigger", "display");
		return { locks: declaredRunLocks({ repositoryLock }), lockByRepository: true };
	} catch {
		return {};
	}
}

/** The list to carry or take live. Undefined for no lock, null for a missing or invalid mapped target. */
export function selectedLocks(run, repo) {
	const rule = run?.repositoryLock;
	if (!rule) return lockNames(run?.locks);
	const key = githubLockKey(repo);
	return key === null ? null : [rule.byRepo[key] ?? rule.default];
}

/** No internal job builder may treat an unresolved selector as permission to run unlocked. */
export function jobLockFields(run, repo) {
	const locks = selectedLocks(run, repo);
	if (locks === null) throw configError("run.repositoryLock requires a valid GitHub owner/name target");
	return locks === undefined ? {} : { locks };
}

/** The spellings of `run.locks` a key is refused for, compared after `mcpKeySkeleton` (issue #1394). */
const LOCKS_NEAR_MISSES = Object.freeze(["locks", "lock", "lockname", "locknames", "mutex", "mutexes"]);

/**
 * Whether `key` is refused as a spelling of `run.locks` rather than dropped (issue #1394): `isPrivateEndpointsNearMiss`'s
 * two rules, plain ASCII by its skeleton and any other script by position, over this field's spellings.
 */
export function isLocksNearMiss(key) {
	if (key === "locks") return false;
	if (/^[\x20-\x7E]*$/.test(key)) return LOCKS_NEAR_MISSES.includes(mcpKeySkeleton(key));
	const chars = [...key.toLowerCase()].filter((ch) => /[\p{L}\p{N}]/u.test(ch));
	return LOCKS_NEAR_MISSES.some((spelling) => spelling.length === chars.length && chars.every((ch, i) => !/[a-z0-9]/.test(ch) || ch === spelling[i]));
}

/**
 * `run.locks` -- the named locks this trigger's jobs hold while they run (issue #1394, `REQ-NAMED-LOCKS`): every job of every
 * trigger that names the same lock runs one at a time, whichever repository, item or host it is for, oldest first.
 *
 * Up to `LOCKS_MAX`, each a name (`LOCK_NAME_RE`) or, since issue #1567, `{ "name": ..., "whilePaused": "keep" | "give-back" }`,
 * which says what a paused sandbox does with it (`lockPauseRules`). The normalized list is the names alone, which is what a job
 * carries: the worker that pauses reads the rule from its own file, by the entry it checks before it wakes. A lock needs no declaration elsewhere: naming it on two triggers is
 * what makes their jobs wait for each other. A near miss is refused, `run.privateEndpoints`' sweep and its reason: a
 * dropped list runs the job beside the job it was meant to wait for, while the file reads as though it named the lock.
 *
 * Refused beside `run.replicas` (Q9): a replica set races N sandboxes on one item by design, and a lock would run them
 * one at a time, so the two contradict. A watch rule takes none: its own allowlist refuses any key it does not know.
 *
 * Carried on the job as well (the owner's decision A): the worker takes the union of the list the job was queued with
 * and the one its own live file names for the job's trigger, so a host whose triggers file differs still holds the lock.
 */
function validateLocks(on, run, at, path, { replicas } = {}) {
	for (const [label, source, exactIsLegal] of [
		["run", run, true],
		["on", on, false],
	]) {
		for (const key of Object.keys(source ?? {})) {
			if (exactIsLegal ? isLocksNearMiss(key) : key === "locks" || isLocksNearMiss(key)) {
				if (!/^[\x20-\x7E]*$/.test(key)) {
					throw configError(`${at}: ${label}.${JSON.stringify(key)} is not a field: a key outside plain ASCII with no plain letter other than run.locks' can be drawn exactly like it, which the loader would drop while the file reads as though it named a lock. Write field names in plain ASCII: ${path}`);
				}
				throw configError(`${at}: ${label}.${key} is not a field -- did you mean run.locks? A lock list the loader drops runs the job beside the jobs it was meant to wait for, while the file reads as though it named the lock, so a near miss is refused rather than dropped: ${path}`);
			}
		}
	}
	const locks = run?.locks;
	if (locks === undefined) return undefined;
	if (!Array.isArray(locks) || locks.length === 0) {
		throw configError(`${at}: run.locks must be a non-empty array of lock names when present (got ${JSON.stringify(locks)}); leave it out for none: ${path}`);
	}
	if (locks.length > LOCKS_MAX) throw configError(`${at}: run.locks names ${locks.length} locks, more than ${LOCKS_MAX}: ${path}`);
	const seen = new Set();
	for (let i = 0; i < locks.length; i++) {
		const written = locks[i];
		const object = written !== null && typeof written === "object" && !Array.isArray(written);
		if (object) {
			for (const key of Object.keys(written)) if (key !== "name" && key !== "whilePaused") throw configError(`${at}: run.locks[${i}].${key} is not a field of a lock, which has a name and a whilePaused: ${path}`);
			if (written.whilePaused !== undefined && !LOCK_WHILE_PAUSED.includes(written.whilePaused)) throw configError(`${at}: run.locks[${i}].whilePaused must be "keep" or "give-back" (got ${JSON.stringify(written.whilePaused)}): ${path}`);
		}
		const name = object ? written.name : written;
		if (typeof name !== "string" || !LOCK_NAME_RE.test(name)) {
			throw configError(`${at}: run.locks[${i}] must be a lock name: 1 to 32 of a-z, 0-9 and - (got ${JSON.stringify(name)}): ${path}`);
		}
		if (seen.has(name)) throw configError(`${at}: run.locks names ${JSON.stringify(name)} twice: ${path}`);
		seen.add(name);
	}
	if (replicas !== undefined) {
		throw configError(`${at}: run.locks cannot be combined with run.replicas: replicas race several sandboxes on one item at once, and a lock runs the jobs that name it one at a time: ${path}`);
	}
	return lockNames(locks);
}

/** The spellings of `run.thinkingLevel` a key is refused for, compared after `mcpKeySkeleton` (issue #1409). */
const THINKING_LEVEL_NEAR_MISSES = Object.freeze(["thinkinglevel", "thinkinglevels", "thinking", "thinklevel", "thinkingeffort", "reasoning", "reasoninglevel", "reasoningeffort", "effort"]);

/**
 * Whether `key` is refused as a spelling of `run.thinkingLevel` rather than dropped (issue #1409): `isLocksNearMiss`'s two
 * rules, plain ASCII by its skeleton and any other script by position, over this field's spellings.
 */
export function isThinkingLevelNearMiss(key) {
	if (key === "thinkingLevel") return false;
	if (/^[\x20-\x7E]*$/.test(key)) return THINKING_LEVEL_NEAR_MISSES.includes(mcpKeySkeleton(key));
	const chars = [...key.toLowerCase()].filter((ch) => /[\p{L}\p{N}]/u.test(ch));
	return THINKING_LEVEL_NEAR_MISSES.some((spelling) => spelling.length === chars.length && chars.every((ch, i) => !/[a-z0-9]/.test(ch) || ch === spelling[i]));
}

/**
 * `run.thinkingLevel` -- the reasoning level every job of this trigger asks pi for (issue #1409, `REQ-TRIGGER-THINKING-LEVEL`):
 * one of `FORK_THINKING_LEVELS`, pi's own seven. Absent, the job runs at pi's default (`medium`) as before, and its data
 * carries no key.
 *
 * A REQUEST, never a refusal: each model a job actually runs on (its primary, or a fallback on a later attempt) runs at
 * pi's `clampThinkingLevel(model, level)`, the nearest level that model has, searching up first; the run record states
 * both. So a fallback without `xhigh` never refuses a job its primary could have run. A managed fork's own chosen level
 * keeps its strict check (`INT-MANAGED-FORK-CONTRACT`): a person picked that one for one frozen model.
 *
 * A value outside the list refuses the file, naming the key and the list and never echoing the value. A near miss is
 * refused too, `run.locks`' sweep and its reason: a dropped level runs every job at `medium` while the file reads as
 * though it asked for more. A watch rule takes none: its own allowlist refuses any key it does not know.
 */
function validateThinkingLevel(on, run, at, path) {
	for (const [label, source, exactIsLegal] of [
		["run", run, true],
		["on", on, false],
	]) {
		for (const key of Object.keys(source ?? {})) {
			if (exactIsLegal ? isThinkingLevelNearMiss(key) : key === "thinkingLevel" || isThinkingLevelNearMiss(key)) {
				if (!/^[\x20-\x7E]*$/.test(key)) {
					throw configError(`${at}: ${label}.${JSON.stringify(key)} is not a field: a key outside plain ASCII with no plain letter other than run.thinkingLevel's can be drawn exactly like it, which the loader would drop while the file reads as though it set a thinking level. Write field names in plain ASCII: ${path}`);
				}
				throw configError(`${at}: ${label}.${key} is not a field -- did you mean run.thinkingLevel? A thinking level the loader drops runs every job at pi's default while the file reads as though it set one, so a near miss is refused rather than dropped: ${path}`);
			}
		}
	}
	const level = run?.thinkingLevel;
	if (level === undefined) return undefined;
	if (typeof level !== "string" || !FORK_THINKING_LEVELS.includes(level)) {
		throw configError(`${at}: run.thinkingLevel must be one of ${FORK_THINKING_LEVELS.join(", ")}; leave it out for pi's default: ${path}`);
	}
	return level;
}

/** The spellings of `run.requires` a key is refused for, compared after `mcpKeySkeleton` (issue #1321). */
const REQUIRES_NEAR_MISSES = Object.freeze(["requires", "require", "required", "requirement", "requirements", "hostlabel", "hostlabels", "machinelabel", "machinelabels", "requirelabels", "requireslabels", "runson"]);

/**
 * Whether `key` is refused as a spelling of `run.requires` rather than dropped (issue #1321): `isLocksNearMiss`'s two
 * rules, plain ASCII by its skeleton and any other script by position, over this field's spellings.
 */
export function isRequiresNearMiss(key) {
	if (key === "requires") return false;
	if (/^[\x20-\x7E]*$/.test(key)) return REQUIRES_NEAR_MISSES.includes(mcpKeySkeleton(key));
	const chars = [...key.toLowerCase()].filter((ch) => /[\p{L}\p{N}]/u.test(ch));
	return REQUIRES_NEAR_MISSES.some((spelling) => spelling.length === chars.length && chars.every((ch, i) => !/[a-z0-9]/.test(ch) || ch === spelling[i]));
}

/**
 * `run.requires` -- the labels a machine must hold to run this trigger's jobs (issue #1321, `REQ-MACHINE-LABELS`): 1 to
 * `REQUIRES_MAX`, and ALL of them. Each is a label a person gave a machine (`MACHINE_LABEL`), or `arch:arm64` or
 * `arch:amd64`, which a machine has by itself.
 *
 * Whether any machine holds them is not asked here, `run.backend`'s rule: the labels are each host's own setting, and a
 * reviewed file must not be refused over one. Doctor and the automation's page say when no live host does, and a worker
 * without one refuses the job before it spends (`host-requirement-unmet`).
 *
 * Another `arch:` value is refused by name: no machine will ever say it. A near miss is refused, `run.locks`' sweep and
 * its reason: a dropped list runs the job on a machine without what it was written for, while the file reads as though it
 * asked. A watch rule takes none: its own allowlist refuses any key it does not know.
 */
function validateRequires(on, run, at, path) {
	for (const [label, source, exactIsLegal] of [
		["run", run, true],
		["on", on, false],
	]) {
		for (const key of Object.keys(source ?? {})) {
			if (exactIsLegal ? isRequiresNearMiss(key) : key === "requires" || isRequiresNearMiss(key)) {
				if (!/^[\x20-\x7E]*$/.test(key)) {
					throw configError(`${at}: ${label}.${JSON.stringify(key)} is not a field: a key outside plain ASCII with no plain letter other than run.requires' can be drawn exactly like it, which the loader would drop while the file reads as though it required a label. Write field names in plain ASCII: ${path}`);
				}
				throw configError(`${at}: ${label}.${key} is not a field -- did you mean run.requires? A requirement the loader drops runs the job on a machine without the label, while the file reads as though it asked for it, so a near miss is refused rather than dropped: ${path}`);
			}
		}
	}
	const requires = run?.requires;
	if (requires === undefined) return undefined;
	if (!Array.isArray(requires) || requires.length === 0) {
		throw configError(`${at}: run.requires must be a non-empty array of machine labels when present (got ${JSON.stringify(requires)}); leave it out for any machine: ${path}`);
	}
	if (requires.length > REQUIRES_MAX) throw configError(`${at}: run.requires names ${requires.length} labels, more than ${REQUIRES_MAX}: ${path}`);
	const seen = new Set();
	for (let i = 0; i < requires.length; i++) {
		const name = requires[i];
		if (!isRequirableLabel(name)) {
			throw configError(`${at}: run.requires[${i}] must be a machine label: 1 to 32 of a-z, 0-9, dot, dash and underscore, starting with a letter or digit, or ${ARCH_LABELS.join(" or ")} (got ${JSON.stringify(name)}): ${path}`);
		}
		if (seen.has(name)) throw configError(`${at}: run.requires names ${JSON.stringify(name)} twice: ${path}`);
		seen.add(name);
	}
	return [...requires];
}

/** The spellings of `run.memory` and `run.cpus` a key is refused for, compared after `mcpKeySkeleton` (issue #1610). */
const TRIGGER_SIZE_NEAR_MISSES = Object.freeze({
	memory: Object.freeze(["memory", "memories", "mem", "ram", "memorylimit", "memlimit", "maxmemory", "maxmem", "jobmemory", "pijobmemory", "memorymb", "memorygb", "memorymib", "memorygib", "memmib"]),
	cpus: Object.freeze(["cpus", "cpu", "cpucount", "cpulimit", "cpuslimit", "maxcpus", "maxcpu", "jobcpus", "jobcpu", "pijobcpus", "cpucenti", "cores", "vcpus", "vcpu"]),
	both: Object.freeze(["size", "jobsize", "containersize", "resources"]),
});

/**
 * Which size field `key` is a spelling of rather than the field itself (issue #1610): `"memory"`, `"cpus"`, `"both"` for a
 * word that means the pair, or null. `isLocksNearMiss`'s two rules, plain ASCII by its skeleton and any other script by
 * position, over these fields' spellings.
 */
export function triggerSizeNearMiss(key) {
	if (TRIGGER_SIZE_FIELDS.includes(key)) return null;
	const ascii = /^[\x20-\x7E]*$/.test(key);
	const skeleton = mcpKeySkeleton(key);
	const chars = [...key.toLowerCase()].filter((ch) => /[\p{L}\p{N}]/u.test(ch));
	const drawn = (spelling) => spelling.length === chars.length && chars.every((ch, i) => !/[a-z0-9]/.test(ch) || ch === spelling[i]);
	for (const [field, spellings] of Object.entries(TRIGGER_SIZE_NEAR_MISSES)) {
		if (ascii ? spellings.includes(skeleton) : spellings.some(drawn)) return field;
	}
	return null;
}

/**
 * `run.memory` and `run.cpus` -- the size of this trigger's job containers (issue #1610, `REQ-TRIGGER-JOB-SIZE`), in the
 * forms and bounds of a project's row (`trigger-size.mjs` `triggerSizeOf`). Each on its own: a trigger that sets one takes
 * the other from the job's project.
 *
 * On every trigger that starts a container job. REFUSED ON A WATCH RULE, by name: its jobs run at their project's size, as
 * they take no lock, so the field there would do nothing. Whether a size fits a machine is not asked here, `run.requires`'
 * rule: the budget is each host's own, and a reviewed file must not be refused over one. Doctor says where it cannot, and
 * the worker refuses the job before it spends (`job-size-exceeds-host`, `job-size-exceeds-share`).
 *
 * NOT CARRIED, AND NOT NORMALIZED, `run.quotaReserve`'s way: the worker that runs the job reads it from its own triggers
 * file at pickup (triggers-file.mjs `makeFindTriggerSize`), so an edit reaches the jobs already in line and nothing queued
 * can choose its own size. Unlike that field it has a version row, because an older worker does not merely lack the
 * feature: it runs the job, at a size the file says is wrong for it.
 *
 * A near miss is refused, `run.locks`' sweep and its reason: a dropped size runs every job at the project's while the file
 * reads as though it asked for another.
 */
function validateTriggerSize(on, run, at, path) {
	for (const [label, source, exactIsLegal] of [
		["run", run, true],
		["on", on, false],
	]) {
		for (const key of Object.keys(source ?? {})) {
			const field = !exactIsLegal && TRIGGER_SIZE_FIELDS.includes(key) ? key : triggerSizeNearMiss(key);
			if (field === null) continue;
			const meant = field === "both" ? "run.memory and run.cpus" : `run.${field}`;
			if (!/^[\x20-\x7E]*$/.test(key)) {
				throw configError(`${at}: ${label}.${JSON.stringify(key)} is not a field: a key outside plain ASCII with no plain letter other than ${meant}'s can be drawn exactly like it, which the loader would drop while the file reads as though it set a size. Write field names in plain ASCII: ${path}`);
			}
			throw configError(`${at}: ${label}.${key} is not a field -- did you mean ${meant}? A size the loader drops runs every job at its project's size while the file reads as though it set another, so a near miss is refused rather than dropped: ${path}`);
		}
	}
	const set = TRIGGER_SIZE_FIELDS.filter((key) => run[key] !== undefined);
	if (set.length === 0) return;
	if (on.type === "watch") throw configError(`${at}: ${set.map((key) => `run.${key}`).join(" and ")} ${set.length > 1 ? "are" : "is"} not available on a watch rule: a job it starts runs at its project's size (memory and cpus on the project:<id> row of scoped-limits.json): ${path}`);
	try {
		triggerSizeOf(run);
	} catch (error) {
		throw configError(`${at}: ${error.message}: ${path}`);
	}
}

/** Whether a job's `requires` is a list the loader would accept, for a worker reading job data it did not write. */
export function isRequiresList(value) {
	return Array.isArray(value) && value.length > 0 && value.length <= REQUIRES_MAX && value.every(isRequirableLabel) && new Set(value).size === value.length;
}

/**
 * `run.waitFor` -- the conditions that must all clear before this trigger's job starts (issue #230).
 *
 * A CONJUNCTION of one-key objects: `{ "after": "<ISO instant>" }` is answered from the clock, and
 * `{ "profile": "<name>" }` is answered by an operator-declared executable. The tiers are evaluated
 * cheapest-first at the gate rather than in the operator's writing order, which is a deliberate divergence
 * from the sequential rule `run.secrets` keeps: that rule exists so a broken reference always blames the
 * same variable, and a conjunction has no such ambiguity to protect.
 *
 * Like `run.secretsProfile`, a `profile` names a NAME and never a path, and WHETHER the deployment declares
 * it cannot be answered here (this validator is pure and fs-free). That refuses pre-spend, per delivery, as
 * `wait-profile-unknown`.
 *
 * UNKNOWN KEYS INSIDE A CONDITION ARE REFUSED, not dropped, which inverts this file's own posture for a
 * reason `validateDisarmed` already established: everywhere else an unknown key is a field that does
 * nothing, while here it is a CONDITION that does nothing, and a gate silently missing one of its terms
 * runs a paid job the operator believed was held.
 *
 * Three combination refusals, checked BEFORE any shape check so the message names the combination rather
 * than the array (`validateReplicas`' ordering lesson, where moving the local gate below the range check
 * would have answered a cron entry with the wrong complaint):
 *
 *   - ON CRON. Two mechanisms, either of which is enough. The scheduler advances at PICKUP, so a held
 *     occurrence carries an older `repeat:<id>:<millis>` than the one the scheduler stores; teardown
 *     (`removeJobScheduler`, and therefore both a trigger delete and the stall guard's money backstop)
 *     deletes only the STORED one, so the held job survives its own scheduler and still pays. And a held
 *     occurrence's hash outliving the next `upsertJobScheduler` is a `SchedulerJobIdCollision`, which
 *     `cron.mjs` turns into a config error that FAILS WORKER BOOT. Closing it needs teardown that
 *     enumerates the delayed set, which is a gap to close, not a limit.
 *   - BESIDE `on.once`. The one-shot disarm fires for EVERY run record, outcome-blind ("fired" means
 *     "produced a run record"), so a wait that timed out would permanently spend a one-shot whose
 *     container never started, and `checkOnceSpent` would then refuse every retry until the operator
 *     hand-edited this file. Exempting the wait reasons instead would redefine "fired" for every other
 *     refusal too, which is a gap to close, not a limit.
 *   - BESIDE `run.replicas`. Fanout happens at enqueue, so N replicas are N independent holds: N times the
 *     subprocesses and N times the check contention for ONE external condition. `REPLICAS_MAX` was chosen
 *     against `PI_CONCURRENCY` on the premise that replicas RACE, and a hold inverts it.
 *
 * Returns a freshly built array, so nothing unvalidated rides through, and `undefined` when absent so an
 * unflagged trigger normalizes byte-identically.
 */
function validateWaitFor(on, run, at, path, { onType }) {
	// A NEAR-MISS SPELLING IS REFUSED, and this is the one place in this file that looks at a key nobody
	// wrote. Unknown keys drop here by design, which is harmless for every other field: a misspelled
	// `run.imgae` gives you the default image and a job that ran. `waitFor` is the first field whose
	// ABSENCE is destructive -- `waitfor` loads clean, normalizes clean, enqueues clean, and produces a
	// paid run that is byte-identical in the record, the panel and the log to one that correctly waited.
	// That is precisely the argument this validator already makes one level down about an unknown key
	// INSIDE a condition ("a term of the gate that would silently do nothing"), and the gate as a whole is
	// the bigger casualty. Bounded deliberately to near-misses rather than a general unknown-key sweep:
	// tolerating unknown `run` keys is this file's documented forward-compatibility posture, and a sweep
	// would refuse files that load today.
	// On `run` only a NEAR-MISS is wrong (the exact spelling is the field itself); on `on` every spelling is,
	// including the correct one, since a wait is a property of the run and `on.waitFor` would be dropped just
	// as silently as a typo.
	for (const [label, source, exactIsLegal] of [
		["run", run, true],
		["on", on, false],
	]) {
		for (const key of Object.keys(source ?? {})) {
			if (exactIsLegal && key === "waitFor") continue;
			if (key.replace(/[^a-z0-9]/gi, "").toLowerCase() !== "waitfor") continue;
			throw configError(`${at}: ${label}.${key} is not a field -- did you mean run.waitFor? A wait condition the loader drops holds nothing while the file reads as though it does, so a near miss is refused rather than dropped: ${path}`);
		}
	}

	const waitFor = run.waitFor;
	if (waitFor === undefined) return undefined;

	if (onType === "cron") {
		throw configError(`${at}: run.waitFor is not yet covered on a cron trigger -- the scheduler advances at pickup, so a held occurrence outlives the teardown that would delete it and still pays, and its surviving job hash can fail worker boot with a scheduler id collision; bounding that needs delayed-set-aware teardown, which is a gap to close, not a limit: ${path}`);
	}
	if (on?.once === true) {
		throw configError(`${at}: run.waitFor and on.once cannot be combined -- the one-shot disarms on every run record, so a wait that never cleared would spend the one-shot with no container ever started and no way to re-arm it but editing this file: ${path}`);
	}
	if (run.replicas !== undefined) {
		throw configError(`${at}: run.waitFor and run.replicas cannot be combined -- replicas fan out at enqueue, so each one would hold and poll the same external condition independently, multiplying the checks by ${run.replicas} for one answer: ${path}`);
	}

	if (!Array.isArray(waitFor) || waitFor.length === 0) {
		throw configError(`${at}: run.waitFor must be a non-empty array of conditions when present (got ${JSON.stringify(waitFor)}): ${path}`);
	}
	if (waitFor.length > WAIT_CONDITION_MAX) {
		throw configError(`${at}: run.waitFor names ${waitFor.length} conditions, over the ${WAIT_CONDITION_MAX} cap -- each profile condition is a subprocess run before the container, holding a concurrency slot while it runs: ${path}`);
	}

	const expected = WAIT_CONDITION_KEYS.join("|");
	const normalized = [];
	const profiles = new Set();
	let seenAfter = false;
	for (let i = 0; i < waitFor.length; i += 1) {
		const condition = waitFor[i];
		const where = `${at}: run.waitFor[${i}]`;
		if (condition === null || typeof condition !== "object" || Array.isArray(condition)) {
			throw configError(`${where} must be an object naming exactly one condition (got ${JSON.stringify(condition)}): ${path}`);
		}
		const keys = Object.keys(condition);
		if (keys.length !== 1) {
			throw configError(`${where} must name exactly one condition (expected ${expected}), got ${keys.length === 0 ? "an empty object" : JSON.stringify(keys)}: ${path}`);
		}
		const key = keys[0];
		if (key === "exclusive") {
			throw configError(`${where}: exclusive is no longer a condition you write -- the worker already holds at most one local job per folder, always on, with no configuration and no off switch, and scoped-limits.json bounds any scope further: ${path}`);
		}
		if (!WAIT_CONDITION_KEYS.includes(key)) {
			throw configError(`${where} has an unsupported condition ${JSON.stringify(key)} (expected ${expected}) -- an unknown condition here is a term of the gate that would silently do nothing, so it is refused rather than dropped: ${path}`);
		}
		if (key === "after") {
			if (seenAfter) {
				throw configError(`${where}: run.waitFor names a second "after" -- the conditions are a conjunction, so two instants mean the later one and the file would read as though both mattered: ${path}`);
			}
			if (afterInstantMs(condition.after) === null) {
				throw configError(`${where}: after must be an ISO-8601 instant carrying its own zone, like "2026-09-01T09:00:00Z" or "2026-09-01T11:00:00+02:00" (got ${JSON.stringify(condition.after)}) -- without a zone the same file would hold for a different instant on a worker in a different timezone: ${path}`);
			}
			seenAfter = true;
			normalized.push({ after: condition.after });
			continue;
		}
		const profile = condition.profile;
		if (!isNonEmptyString(profile)) {
			throw configError(`${where}: profile must be a non-empty string naming one of the wait profiles this deployment declares (got ${JSON.stringify(profile)}): ${path}`);
		}
		if (!ID_CHARSET.test(profile)) {
			throw configError(`${where}: profile ${JSON.stringify(profile)} may use letters, digits, dot, dash and underscore only -- PI_WAIT_PROFILES is a comma-separated list of name:path pairs, so a name carrying either separator cannot be declared: ${path}`);
		}
		if (profiles.has(profile)) {
			throw configError(`${where}: run.waitFor names the profile ${JSON.stringify(profile)} twice -- the conditions are a conjunction, so the second one can never change the answer while it doubles the subprocesses: ${path}`);
		}
		profiles.add(profile);
		normalized.push({ profile });
	}
	return normalized;
}

function normalizeLabel(on, run, index, path) {
	const at = triggerAt(index);
	const predicate = validatePredicate(on, index, path, true);
	validateNumber(on, at, path, { onType: "label" });
	validateOnce(on, run, at, path, { onType: "label" });
	validateDisarmed(on, at, path, { onType: "label" });
	// First among the run checks, before the flow-required check -- validateCommand says why.
	const command = validateCommand(run, at, path, { onType: "label" });
	if (command === undefined && !isNonEmptyString(run.flow)) {
		throw configError(`${at}: label trigger run.flow must be a non-empty string (or use run.command): ${path}`);
	}
	validateFlowName(run, at, path);
	const packages = validatePackagesFlag(run, at, path);
	const image = validateImageRef(run, at, path);
	const skillsDir = validateSkillsDir(run, at, path);
	const instructions = validateInstructions(run, at, path);
	const resume = validateResumeFlag(run, at, path);
	const awaitInput = validateAwaitInputFlag(run, at, path);
	const { progress, statusComment, proposeViews } = validateProgressFlags(run, at, path, { onType: on.type });
	const recover = validateRecoverFlag(run, at, path, { onType: on.type });
	const steer = validateSteerFlag(run, at, path);
	const repository = validateRepository(run, "label", at, path);
	const replicas = validateReplicas(run, at, path);
	const secrets = validateSecrets(run, at, path);
	const secretFiles = validateSecretFiles(run, at, path);
	const secretsProfile = validateSecretsProfile(run, at, path);
	const secretBundle = validateSecretBundleFlag(on, run, at, path);
	const backend = validateBackend(on, run, at, path, { localWorkspace: false });
	const waitFor = validateWaitFor(on, run, at, path, { onType: on.type });
	const excludeTools = validateExcludeTools(on, run, at, path);
	const excludeExtensions = validateExcludeExtensions(on, run, at, path);
	const excludeExtensionTools = validateExcludeExtensionTools(on, run, at, path);
	const mcp = validateMcp(on, run, at, path, { kind: run.kind });
	const privateEndpoints = validatePrivateEndpoints(on, run, at, path);
	const egress = validateEgress(on, run, at, path);
	const logins = validateLogins(on, run, at, path);
	const onlyLogins = validateOnlyLogins(on, run, at, path);
	const locks = validateLocks(on, run, at, path, { replicas });
	const thinkingLevel = validateThinkingLevel(on, run, at, path);
	const requires = validateRequires(on, run, at, path);
	const ref = validateRunModel(on, run, at, path);
	const mergeGrant = validateMergeGrant(run, "label");
	const followUp = validateFollowUp(run, "label");
	const review = validateReview(run, "label");
	const roadmapDrive = validateRoadmapDrive(run, command, mergeGrant, at, path);
	const healthRepair = validateHealthRepair(run, command, at, path);
	return {
		on: { type: "label", any: predicate.any, all: predicate.all, none: predicate.none },
		run: { kind: run.kind, flow: run.flow, ...(mergeGrant !== undefined && { mergeGrant }), ...(review !== undefined && { review }), ...(followUp !== undefined && { followUp }), ...(roadmapDrive !== undefined && { roadmapDrive }), ...(healthRepair !== undefined && { healthRepair }), packages, image, resume, replicas, ...(awaitInput !== undefined && { awaitInput }), ...validateApprovalConfig(run), ...(progress !== undefined && { progress }), ...(proposeViews !== undefined && { proposeViews }), ...(statusComment !== undefined && { statusComment }), ...(recover !== undefined && { recover }), ...(steer !== undefined && { steer }), ...(command !== undefined && { command }), ...(skillsDir !== undefined && { skillsDir }), ...(instructions !== undefined && { instructions }), ...(run.mayMerge === true && { mayMerge: true }), ...(repository !== undefined && { repository }), ...(secrets !== undefined && { secrets }), ...(secretFiles !== undefined && { secretFiles }), ...(secretsProfile !== undefined && { secretsProfile }), ...(secretBundle !== undefined && { secretBundle }), ...(waitFor !== undefined && { waitFor }), ...(backend !== undefined && { backend }), ...(excludeTools !== undefined && { excludeTools }), ...(excludeExtensions !== undefined && { excludeExtensions }), ...(excludeExtensionTools !== undefined && { excludeExtensionTools }), ...(mcp !== undefined && { mcp }), ...(privateEndpoints !== undefined && { privateEndpoints }), ...(egress !== undefined && { egress }), ...(logins !== undefined && { logins }), ...(onlyLogins !== undefined && { onlyLogins }), ...(locks !== undefined && { locks }), ...(thinkingLevel !== undefined && { thinkingLevel }), ...validateKnowledgeFlags(run, at, path), ...validateAgent(on, run, at, path), ...(requires !== undefined && { requires }), ...ref },
	};
}

function normalizeComment(on, run, index, path, state) {
	const at = triggerAt(index);
	if (!isNonEmptyString(on.phrase)) {
		throw configError(`${at}: comment trigger on.phrase must be a non-empty string: ${path}`);
	}
	validateNumber(on, at, path, { onType: "comment" });
	validateOnce(on, run, at, path, { onType: "comment" });
	validateDisarmed(on, at, path, { onType: "comment" });
	// First among the run checks, before the flow-required check -- validateCommand says why. A command
	// trigger has NO default flow for the `<phrase> <flow>` comment override to replace; making that
	// token inert is the receiver filter's job, not a shape this validator can see.
	const command = validateCommand(run, at, path, { onType: "comment" });
	if (command === undefined && !isNonEmptyString(run.flow)) {
		throw configError(`${at}: comment trigger run.flow (the default flow) must be a non-empty string (or use run.command): ${path}`);
	}
	validateFlowName(run, at, path);
	// At most one comment trigger PER FORGE. The cap exists because the receiver holds one comment rule
	// per forge and a second would be silently unreachable -- so it is a cap on ambiguity, not on count,
	// and a deployment serving GitHub and GitLab is entitled to the same `@pi` phrase on each.
	state.commentCounts[run.kind] = (state.commentCounts[run.kind] ?? 0) + 1;
	if (state.commentCounts[run.kind] > 1) {
		throw configError(`${at}: at most one ${run.kind} comment trigger is allowed: ${path}`);
	}
	const packages = validatePackagesFlag(run, at, path);
	const image = validateImageRef(run, at, path);
	const skillsDir = validateSkillsDir(run, at, path);
	const instructions = validateInstructions(run, at, path);
	const resume = validateResumeFlag(run, at, path);
	const awaitInput = validateAwaitInputFlag(run, at, path);
	const { progress, statusComment, proposeViews } = validateProgressFlags(run, at, path, { onType: on.type });
	const recover = validateRecoverFlag(run, at, path, { onType: on.type });
	const steer = validateSteerFlag(run, at, path);
	const repository = validateRepository(run, "comment", at, path);
	const replicas = validateReplicas(run, at, path);
	const secrets = validateSecrets(run, at, path);
	const secretFiles = validateSecretFiles(run, at, path);
	const secretsProfile = validateSecretsProfile(run, at, path);
	const secretBundle = validateSecretBundleFlag(on, run, at, path);
	const backend = validateBackend(on, run, at, path, { localWorkspace: false });
	const waitFor = validateWaitFor(on, run, at, path, { onType: on.type });
	const excludeTools = validateExcludeTools(on, run, at, path);
	const excludeExtensions = validateExcludeExtensions(on, run, at, path);
	const excludeExtensionTools = validateExcludeExtensionTools(on, run, at, path);
	const mcp = validateMcp(on, run, at, path, { kind: run.kind });
	const privateEndpoints = validatePrivateEndpoints(on, run, at, path);
	const egress = validateEgress(on, run, at, path);
	const logins = validateLogins(on, run, at, path);
	const onlyLogins = validateOnlyLogins(on, run, at, path);
	const locks = validateLocks(on, run, at, path, { replicas });
	const thinkingLevel = validateThinkingLevel(on, run, at, path);
	const requires = validateRequires(on, run, at, path);
	const ref = validateRunModel(on, run, at, path);
	return {
		on: { type: "comment", phrase: on.phrase },
		run: { kind: run.kind, flow: run.flow, packages, image, resume, replicas, ...(awaitInput !== undefined && { awaitInput }), ...validateApprovalConfig(run), ...(progress !== undefined && { progress }), ...(proposeViews !== undefined && { proposeViews }), ...(statusComment !== undefined && { statusComment }), ...(recover !== undefined && { recover }), ...(steer !== undefined && { steer }), ...(command !== undefined && { command }), ...(skillsDir !== undefined && { skillsDir }), ...(instructions !== undefined && { instructions }), ...(run.mayMerge === true && { mayMerge: true }), ...(repository !== undefined && { repository }), ...(secrets !== undefined && { secrets }), ...(secretFiles !== undefined && { secretFiles }), ...(secretsProfile !== undefined && { secretsProfile }), ...(secretBundle !== undefined && { secretBundle }), ...(waitFor !== undefined && { waitFor }), ...(backend !== undefined && { backend }), ...(excludeTools !== undefined && { excludeTools }), ...(excludeExtensions !== undefined && { excludeExtensions }), ...(excludeExtensionTools !== undefined && { excludeExtensionTools }), ...(mcp !== undefined && { mcp }), ...(privateEndpoints !== undefined && { privateEndpoints }), ...(egress !== undefined && { egress }), ...(logins !== undefined && { logins }), ...(onlyLogins !== undefined && { onlyLogins }), ...(locks !== undefined && { locks }), ...(thinkingLevel !== undefined && { thinkingLevel }), ...validateKnowledgeFlags(run, at, path), ...validateAgent(on, run, at, path), ...(requires !== undefined && { requires }), ...ref },
	};
}

/**
 * `on.type: "issue"` (issue #231): fire when an ISSUE's lifecycle action happens -- one word so far,
 * the close. The type exists because every other issue event already has a home (`label` for label
 * predicates, `comment` for phrases) and neither of those shapes fits a close: there is no label diff
 * to match and no phrase to read, only an action, an item number, and the actor who performed it.
 * A PULL REQUEST's close is deliberately NOT this type -- it rides `on.type: "pull_request"` as an
 * action, the #66 rule (one forge's PR lifecycle must not be a type while another's is an action),
 * and because GitLab and Azure number issues and merge/pull requests from SEPARATE sequences, a
 * both-kinds type narrowed by `on.number` would be ambiguous exactly where a one-shot spending
 * itself on the wrong #5 hurts most. Under the split, the type IS the discriminator.
 */
function normalizeIssue(on, run, index, path) {
	const at = triggerAt(index);

	// Kind first: on azure the whole TYPE is unsupported, and hearing that beats hearing that one
	// action word is. See ISSUE_ACTIONS for why, and validateResumeFlag for the "not yet covered"
	// vocabulary this reuses.
	if (run.kind === "azure") {
		throw configError(`${at}: an issue trigger is not yet covered for azure -- a work item's close is a System.State transition whose terminal names vary by process template (Agile "Closed", Scrum "Done"), and the projected subset carries only System.Tags, so nothing in the delivery says the item closed; widening the payload subset is the gap to close, not a limit: ${path}`);
	}

	const actions = on.action;
	if (!Array.isArray(actions) || actions.length === 0) {
		throw configError(`${at}: issue on.action must be a non-empty array: ${path}`);
	}
	// Validated against THIS entry's forge, in that forge's own words -- normalizePullRequest's rule.
	const allowed = forgeActions(ISSUE_ACTIONS, run.kind, at, "issue", path);
	const expected = [...allowed].join("|");
	for (const a of actions) {
		if (!allowed.has(a)) {
			throw configError(`${at}: issue on.action has an unsupported ${run.kind} action ${JSON.stringify(a)} (expected ${expected}): ${path}`);
		}
	}

	// The close route matches action and number alone, so a predicate here would be accepted-and-
	// ignored -- the exact thing validateRepository's posture forbids. Refused, not dropped.
	if (on.any !== undefined || on.all !== undefined || on.none !== undefined) {
		throw configError(`${at}: an issue trigger cannot carry a label predicate -- it fires on a lifecycle action, not a label diff, so any/all/none could never match; a label-predicated rule is on.type "label": ${path}`);
	}

	const number = validateNumber(on, at, path, { capable: true, onType: "issue" });
	const once = validateOnce(on, run, at, path, { capable: true, onType: "issue" });
	validateDisarmed(on, at, path, { capable: true, onType: "issue" });

	// First among the run checks, before the flow-required check -- validateCommand says why.
	const command = validateCommand(run, at, path, { onType: "issue" });
	if (command === undefined && !isNonEmptyString(run.flow)) {
		throw configError(`${at}: issue trigger run.flow must be a non-empty string (or use run.command): ${path}`);
	}
	validateFlowName(run, at, path);
	const packages = validatePackagesFlag(run, at, path);
	const image = validateImageRef(run, at, path);
	const skillsDir = validateSkillsDir(run, at, path);
	const instructions = validateInstructions(run, at, path);
	const resume = validateResumeFlag(run, at, path);
	const awaitInput = validateAwaitInputFlag(run, at, path);
	const { progress, statusComment, proposeViews } = validateProgressFlags(run, at, path, { onType: on.type });
	const recover = validateRecoverFlag(run, at, path, { onType: on.type });
	const steer = validateSteerFlag(run, at, path);
	validateRepository(run, "issue", at, path);
	const replicas = validateReplicas(run, at, path);
	const secrets = validateSecrets(run, at, path);
	const secretFiles = validateSecretFiles(run, at, path);
	const secretsProfile = validateSecretsProfile(run, at, path);
	const secretBundle = validateSecretBundleFlag(on, run, at, path);
	const backend = validateBackend(on, run, at, path, { localWorkspace: false });
	const waitFor = validateWaitFor(on, run, at, path, { onType: on.type });
	const excludeTools = validateExcludeTools(on, run, at, path);
	const excludeExtensions = validateExcludeExtensions(on, run, at, path);
	const excludeExtensionTools = validateExcludeExtensionTools(on, run, at, path);
	const mcp = validateMcp(on, run, at, path, { kind: run.kind });
	const privateEndpoints = validatePrivateEndpoints(on, run, at, path);
	const egress = validateEgress(on, run, at, path);
	const logins = validateLogins(on, run, at, path);
	const onlyLogins = validateOnlyLogins(on, run, at, path);
	const locks = validateLocks(on, run, at, path, { replicas });
	const thinkingLevel = validateThinkingLevel(on, run, at, path);
	const requires = validateRequires(on, run, at, path);
	const ref = validateRunModel(on, run, at, path);
	const mergeGrant = validateMergeGrant(run, "issue");
	const review = validateReview(run, "issue");
	return {
		on: {
			type: "issue",
			action: [...actions],
			// Absent rather than present-and-undefined, reviewState's rule below: an unnarrowed rule's
			// normalized shape must not grow keys.
			...(number !== undefined && { number }),
			...(once !== undefined && { once }),
		},
		run: { kind: run.kind, flow: run.flow, ...(mergeGrant !== undefined && { mergeGrant }), ...(review !== undefined && { review }), packages, image, resume, replicas, ...(awaitInput !== undefined && { awaitInput }), ...validateApprovalConfig(run), ...(progress !== undefined && { progress }), ...(proposeViews !== undefined && { proposeViews }), ...(statusComment !== undefined && { statusComment }), ...(recover !== undefined && { recover }), ...(steer !== undefined && { steer }), ...(command !== undefined && { command }), ...(skillsDir !== undefined && { skillsDir }), ...(instructions !== undefined && { instructions }), ...(run.mayMerge === true && { mayMerge: true }), ...(secrets !== undefined && { secrets }), ...(secretFiles !== undefined && { secretFiles }), ...(secretsProfile !== undefined && { secretsProfile }), ...(secretBundle !== undefined && { secretBundle }), ...(waitFor !== undefined && { waitFor }), ...(backend !== undefined && { backend }), ...(excludeTools !== undefined && { excludeTools }), ...(excludeExtensions !== undefined && { excludeExtensions }), ...(excludeExtensionTools !== undefined && { excludeExtensionTools }), ...(mcp !== undefined && { mcp }), ...(privateEndpoints !== undefined && { privateEndpoints }), ...(egress !== undefined && { egress }), ...(logins !== undefined && { logins }), ...(onlyLogins !== undefined && { onlyLogins }), ...(locks !== undefined && { locks }), ...(thinkingLevel !== undefined && { thinkingLevel }), ...validateKnowledgeFlags(run, at, path), ...validateAgent(on, run, at, path), ...(requires !== undefined && { requires }), ...ref },
	};
}

function normalizePullRequest(on, run, index, path) {
	const at = triggerAt(index);

	const actions = on.action;
	if (!Array.isArray(actions) || actions.length === 0) {
		throw configError(`${at}: pull_request on.action must be a non-empty array: ${path}`);
	}
	// Validated against THIS entry's forge, in that forge's own words. A GitHub word on a GitLab trigger
	// (or the reverse) is refused here rather than left to never match at run time.
	const allowed = forgeActions(PR_ACTIONS, run.kind, at, "pull_request", path);
	const expected = [...allowed].join("|");
	for (const a of actions) {
		if (!allowed.has(a)) {
			throw configError(`${at}: pull_request on.action has an unsupported ${run.kind} action ${JSON.stringify(a)} (expected ${expected}): ${path}`);
		}
	}

	// The close-only split (issue #231). A close rule gates on the CLOSER's write access; every other
	// PR action gates on the author's association or a collaborator-applied label. One rule cannot
	// gate on two different actors, so a list mixing the close word with anything else is refused --
	// which is also what lets the receiver group close rules separately without re-deriving this.
	const closeWord = PR_CLOSE_ACTIONS[run.kind];
	const isClose = closeWord !== undefined && actions.includes(closeWord);
	if (isClose && actions.some((a) => a !== closeWord)) {
		throw configError(`${at}: pull_request on.action cannot mix ${JSON.stringify(closeWord)} with other actions -- a close rule is gated on the closer's write access and every other action on the author's, and one rule cannot gate on two different actors; split it into two entries: ${path}`);
	}

	const reviewState = validateReviewState(on, actions, run, at, path);

	// A `labeled` PR trigger is gated by its label predicate (the collaborator-applied label is the
	// approval), so it MUST carry a positive selector -- exactly as a label trigger does. Auto actions
	// (opened/synchronize/reopened) are gated by author_association in the filter, so a predicate is
	// optional there and only narrows scope when present.
	//
	// WHICH word that is, and whether the forge has one at all, lives in the forge table rather than being
	// tested by name here. GitLab's is null: a label added to a merge request arrives as a plain `update`,
	// so there is no action for the rule to attach to. Forgejo's is `label_updated`.
	const labelAction = forgeSpec(run.kind)?.prLabelAction;
	const requirePositive = typeof labelAction === "string" && actions.includes(labelAction);

	// Azure attaches tags to WORK ITEMS and never to pull requests, so a predicate on an azure pull_request
	// rule cannot match anything. Refusing it is the same fail-loud call the action vocabulary gets: a rule
	// that loads clean and can never fire reads to an operator as a harness that is broken.
	if (run.kind === "azure" && (on.any !== undefined || on.all !== undefined || on.none !== undefined)) {
		throw configError(`${at}: an azure pull_request trigger cannot carry a label predicate -- Azure DevOps attaches tags to work items, never to pull requests, so any/all/none could never match: ${path}`);
	}
	// A close-only rule reads no label diff either -- its route matches action and number alone -- so
	// a predicate on it is normalizeIssue's refusal arriving on the PR side.
	if (isClose && (on.any !== undefined || on.all !== undefined || on.none !== undefined)) {
		throw configError(`${at}: a close pull_request rule cannot carry a label predicate -- the close route matches the action and on.number alone, so any/all/none would sit in the file looking configured and never match anything: ${path}`);
	}
	const predicate = validatePredicate(on, index, path, requirePositive);
	const number = validateNumber(on, at, path, { capable: isClose, onType: "pull_request" });
	const once = validateOnce(on, run, at, path, { capable: isClose, onType: "pull_request" });
	validateDisarmed(on, at, path, { capable: isClose, onType: "pull_request" });
	// First among the run checks, before the flow-required check -- validateCommand says why.
	const command = validateCommand(run, at, path, { onType: "pull_request" });
	if (command === undefined && !isNonEmptyString(run.flow)) {
		throw configError(`${at}: pull_request trigger run.flow must be a non-empty string (or use run.command): ${path}`);
	}
	validateFlowName(run, at, path);
	const packages = validatePackagesFlag(run, at, path);
	const image = validateImageRef(run, at, path);
	const skillsDir = validateSkillsDir(run, at, path);
	const instructions = validateInstructions(run, at, path);
	const resume = validateResumeFlag(run, at, path);
	const awaitInput = validateAwaitInputFlag(run, at, path);
	const { progress, statusComment, proposeViews } = validateProgressFlags(run, at, path, { onType: on.type });
	const recover = validateRecoverFlag(run, at, path, { onType: on.type });
	const steer = validateSteerFlag(run, at, path);
	validateRepository(run, "pull_request", at, path);
	const replicas = validateReplicas(run, at, path);
	const secrets = validateSecrets(run, at, path);
	const secretFiles = validateSecretFiles(run, at, path);
	const secretsProfile = validateSecretsProfile(run, at, path);
	const secretBundle = validateSecretBundleFlag(on, run, at, path);
	const backend = validateBackend(on, run, at, path, { localWorkspace: false });
	const waitFor = validateWaitFor(on, run, at, path, { onType: on.type });
	const excludeTools = validateExcludeTools(on, run, at, path);
	const excludeExtensions = validateExcludeExtensions(on, run, at, path);
	const excludeExtensionTools = validateExcludeExtensionTools(on, run, at, path);
	const mcp = validateMcp(on, run, at, path, { kind: run.kind });
	const privateEndpoints = validatePrivateEndpoints(on, run, at, path);
	const egress = validateEgress(on, run, at, path);
	const logins = validateLogins(on, run, at, path);
	const onlyLogins = validateOnlyLogins(on, run, at, path);
	const locks = validateLocks(on, run, at, path, { replicas });
	const thinkingLevel = validateThinkingLevel(on, run, at, path);
	const requires = validateRequires(on, run, at, path);
	const ref = validateRunModel(on, run, at, path);
	return {
		on: {
			type: "pull_request",
			action: [...actions],
			// Absent rather than present-and-undefined: an unnarrowed rule's normalized shape must stay
			// byte-identical to the one every pre-#66 trigger file produces.
			...(reviewState !== undefined && { reviewState }),
			any: predicate.any,
			all: predicate.all,
			none: predicate.none,
			// Same rule for the close-narrowing pair (issue #231): only a close-only rule can carry them.
			...(number !== undefined && { number }),
			...(once !== undefined && { once }),
		},
		run: { kind: run.kind, flow: run.flow, packages, image, resume, replicas, ...(awaitInput !== undefined && { awaitInput }), ...validateApprovalConfig(run), ...(progress !== undefined && { progress }), ...(proposeViews !== undefined && { proposeViews }), ...(statusComment !== undefined && { statusComment }), ...(recover !== undefined && { recover }), ...(steer !== undefined && { steer }), ...(command !== undefined && { command }), ...(skillsDir !== undefined && { skillsDir }), ...(instructions !== undefined && { instructions }), ...(run.mayMerge === true && { mayMerge: true }), ...(secrets !== undefined && { secrets }), ...(secretFiles !== undefined && { secretFiles }), ...(secretsProfile !== undefined && { secretsProfile }), ...(secretBundle !== undefined && { secretBundle }), ...(waitFor !== undefined && { waitFor }), ...(backend !== undefined && { backend }), ...(excludeTools !== undefined && { excludeTools }), ...(excludeExtensions !== undefined && { excludeExtensions }), ...(excludeExtensionTools !== undefined && { excludeExtensionTools }), ...(mcp !== undefined && { mcp }), ...(privateEndpoints !== undefined && { privateEndpoints }), ...(egress !== undefined && { egress }), ...(logins !== undefined && { logins }), ...(onlyLogins !== undefined && { onlyLogins }), ...(locks !== undefined && { locks }), ...(thinkingLevel !== undefined && { thinkingLevel }), ...validateKnowledgeFlags(run, at, path), ...validateAgent(on, run, at, path), ...(requires !== undefined && { requires }), ...ref },
	};
}

/**
 * The optional `on.reviewState` narrowing (issue #66). Returns the normalized array, or `undefined` when
 * unset, which means every verdict fires.
 *
 * All four refusals are the same call the action vocabulary makes at the top of `normalizePullRequest`: a
 * narrowing that can never apply does not crash anything downstream, it simply sits in the file looking
 * configured while the trigger either fires on everything or on nothing. Refusing at load is what turns
 * that into a message. The `review_submitted` requirement is the sharpest of the four -- a `reviewState`
 * beside `["opened","synchronize"]` reads as "only run for these verdicts" and does the exact opposite.
 */
function validateReviewState(on, actions, run, at, path) {
	if (on.reviewState === undefined) return undefined;
	if (run.kind !== "github") {
		throw configError(`${at}: on.reviewState is github-only (got ${run.kind}), no other forge reports a review verdict: ${path}`);
	}
	if (!actions.includes(REVIEW_ACTION)) {
		throw configError(`${at}: on.reviewState requires on.action to include ${JSON.stringify(REVIEW_ACTION)}, otherwise it narrows nothing: ${path}`);
	}
	if (!Array.isArray(on.reviewState) || on.reviewState.length === 0) {
		throw configError(`${at}: on.reviewState must be a non-empty array: ${path}`);
	}
	const expected = [...REVIEW_STATES].join("|");
	for (const s of on.reviewState) {
		if (!REVIEW_STATES.has(s)) {
			throw configError(`${at}: on.reviewState has an unsupported review state ${JSON.stringify(s)} (expected ${expected}): ${path}`);
		}
	}
	return [...on.reviewState];
}
