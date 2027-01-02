/**
 * `pi-dispatch-console`, the operator console's command (issue #640). Bundled to `admin/dist/console.mjs`.
 *
 *   serve                                   run the console (prints its URL and an ssh -L hint, never a token)
 *   token add --name N --role operator|viewer
 *   token list | token revoke --name N | token rotate --name N
 *   sessions end-all                        sign every browser out (bumps the tokens file's generation)
 *   link [--name N] [--port P]              a one-time sign-in link for token N, valid 60 seconds, and a code to
 *                                           type, valid 5 minutes (P: an ssh -L tunnel's local port, which the
 *                                           console cannot know); N may be left out when there is exactly one operator
 *   open [--name N] [--port P]              sign in the person at this terminal: opens the browser here, or waits for
 *                                           their tunnel over SSH (`open-command.mjs`)
 *   audit verify                            walk the audit log's hash chain
 *
 * Every subcommand takes `--deployment <dir>`. Exit codes: 0 done, 2 refused (a configuration or input problem, with a
 * sentence saying what to change), 1 unexpected.
 *
 * ONLY `token add` AND `token rotate` PRINT A TOKEN, on one line of its own, so a terminal log or a pasted transcript
 * holds a token only where the operator asked for one. `link` prints a one-time code inside a URL, which is its
 * purpose; the code is not the token and dies in 60 seconds or at first use. Since issue #882 it prints a short code to
 * type as well, on stderr beside the words that say how to use it (stdout stays the link alone), which dies in 5
 * minutes or at first use. `open` prints a link only where there is no local browser to hand it to, or when the person
 * presses Enter for one.
 *
 * The real collaborators (tokens, sessions, codes, tickets, audit, the pause-windows writer, for #641 the server
 * with its pages, the fleet reader, the insights assembler and its pricing, and the live hub, and for #642 the write
 * planners and the action deps) are loaded here and nowhere else, by `loadModules`; `runCli` takes them injected, so its tests run on fakes, and `--help` loads none.
 */
import { overlayHasExtensions } from "@edgehero/pi-dispatch/host-loads";
import { packagesNeedPi } from "@edgehero/pi-dispatch/sign-in-packages";
import { publishRedactor } from "@edgehero/pi-dispatch/doctor-results";
import * as nodeFs from "node:fs";
import { randomBytes } from "node:crypto";
import { realpathSync } from "node:fs";
import { hostname } from "node:os";
import { basename, isAbsolute, join, resolve as resolvePath } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { deploymentServiceEnv } from "@edgehero/pi-dispatch/service-env";
import { sandboxHostsPath } from "@edgehero/pi-dispatch/sandbox-hosts";
import { CONSOLE_ENV_KEYS, consoleConfig, consoleEnv, deploymentDirOf } from "./config.mjs";
import { makeLoginLimiter } from "./guards.mjs";
import { CONSOLE_HOSTNAME, isLoopbackAddress, listenOn, listenUrl } from "./listen.mjs";
import { acquireConsoleLock } from "./lock.mjs";
import { makeWritesInFlight } from "./writes-in-flight.mjs";
import { codePending, keptTokenLinkRefusal, operatorNames, showShortCode, soleOperatorName } from "./login-codes.mjs";
import { enterReader, runOpenCommand } from "./open-command.mjs";
import { openLinkViaFile } from "./open-link.mjs";
import { RESTART_TITLE, envProblemOf, makeRestartWatch, thrownProblem } from "./restart-notice.mjs";
import { isLocalBrowserSession, openBrowser } from "@edgehero/pi-dispatch/open-browser";
import { shellWord } from "./link.mjs";
import { makeAnswererService } from "../answerer-data.mjs";
import { makeKnowledgeService } from "../knowledge-data.mjs";
import { readAgentWritesToday } from "../agent-write-count.mjs";
import { readSandboxGateways } from "../sandbox-gateways.mjs";
import { operatorLifecycleFeed } from "./lifecycle-api.mjs";
import { readRunLog, runLogRedactor, runLogSecrets, runLogState } from "../run-log.mjs";
import { residentsDirPath } from "@edgehero/pi-dispatch/config";
import { lookAtPlans } from "@edgehero/pi-dispatch/plan-use";
import { makeResidentsService, readResidentLocal } from "../residents-view.mjs";
import { poolOfJob, poolReader } from "../pool-names.mjs";
import { automationName, projectsRead, readTaskTriggers, taskPlaces, withFolderLook } from "../new-task-view.mjs";
import { memberIssueOf } from "../same-task-view.mjs";
import { plannedOf, startKey, startsOf } from "../task-start-view.mjs";
import { workedOn } from "@edgehero/pi-dispatch/new-task";
import { startModels } from "./task-start-actions.mjs";
import { chainProjectOf, goalPlaces, plansWithin } from "../goal-view.mjs";
import { TASK_DRAFT_TYPICAL_WORDS } from "@edgehero/pi-dispatch/task-draft-cost";
import { partsDraftNot, partsDraftWeighed } from "../parts-draft-view.mjs";
import { planDraftWeighed } from "../plan-draft-view.mjs";
import { goalsDraftWeighed } from "../goals-draft-view.mjs";
import { stepsTermsOf } from "../steps-draft-view.mjs";
import { draftTermsOf, draftTermsSeen, goalsTermsOf, makeDraftNeeds, makeDraftSees } from "../task-draft-view.mjs";
import { makePassedService } from "../needs-passed.mjs";
import { makeSitesOpened } from "../sites-opened.mjs";
import { makeTaskTimes } from "../task-times.mjs";
import { makeDoneAsks } from "@edgehero/pi-dispatch/needs-done";
import { makeAutomationChanged } from "../automation-changed.mjs";
import { makeLastHere } from "../last-here.mjs";
import { makePinsService } from "../pins-view.mjs";
import { makePinChecks } from "./pin-checks.mjs";
import { makeGatewayBroker } from "./gateway-broker.mjs";
import { dialogRunnerFor, makeApprovals } from "./approve-dialog.mjs";
import { LAN_HOSTNAME, announceCommandFor, lanAddressOf, lanBindsFor, lanUrlOf, superviseAnnouncer } from "./lan.mjs";
import { metricsFileState } from "../metrics-file.mjs";
import { DELIVERED_DAYS } from "../project-outcomes.mjs";
import { fleetChatState, makeChatService, readOperateSkill } from "../chat-service.mjs";

export const USAGE = `usage: pi-dispatch-console <command> [--deployment <dir>]

  serve                                    run the console on PI_CONSOLE_LISTEN (default 127.0.0.1:4790)
  token add --name <name> --role <role>    add a token (operator, viewer or agent); prints it once
  token list                               names and roles, never a token
  token revoke --name <name>               remove a token; its sessions end at their next request
  token rotate --name <name>               a new secret for a name; prints it once
  sessions end-all                         sign every browser out, remembered devices included
  device list                              the browsers that stay signed in, by id, never a secret
  device revoke --id <id> | --name <name>  stop remembering one browser, or every browser of a token
  open [--name <name>] [--port <n>] [--next /setup]  sign in here: opens your browser, or waits for your ssh tunnel
  link [--name <name>] [--port <n>] [--next /setup]  a one-time sign-in link (60 seconds) and a code to type (5 minutes)
  serve --host-setup                       explicitly allow local person-only setup actions
  audit verify                             check the audit log's hash chain

The deployment is --deployment, else the one the setup wizard recorded, else the current directory.`;

/** The CLI's audit actor: whoever holds the deployment account's shell. */
const SHELL = Object.freeze({ name: "shell", role: "shell", session: null });

class Refusal extends Error {}

/** Load the real collaborators. Dynamic so `--help` and the tests never need them; static strings so esbuild inlines them. */
export async function loadModules() {
  const [agentStarts, updatesView, updates, tokens, audit, sessions, loginCodes, confirm, readModel, connection, server, live, pages, insights, pricing, serviceEnv, forges, writePlans, jobData, workerConfig, modelEndpoints, modelCatalog, whatif, sandboxVerdict, triggerList, triggerCheck, scheduleZones, secretsView, connectionsView, projectView, zeroTouchData, sandboxData, hostLoadsView, modelsView, modelRolePlans, modelPoolPlans, modelAgentPlans, subscriptionAuthView, residentPlans, starterPlans, triggerEnvironmentPlans, mergeGrantModePlans, mergeFloorPlans, mergePersonPlans, weekView, fileFormPlans, setupActions, setupHostClient, consoleActions] = await Promise.all([
    import("../agent-starts.mjs"),
    import("../updates-view.mjs"),
    import("@edgehero/pi-dispatch/updates"),
    import("@edgehero/pi-dispatch/console-tokens"),
    import("@edgehero/pi-dispatch/console-audit"),
    import("./sessions.mjs"),
    import("./login-codes.mjs"),
    import("./confirm.mjs"),
    import("../read-model.mjs"),
    import("@edgehero/pi-dispatch/connection"),
    import("./server.mjs"),
    import("./live.mjs"),
    import("./pages.mjs"),
    import("../insights-assembly.mjs"),
    import("@edgehero/pi-dispatch/pricing"),
    import("@edgehero/pi-dispatch/service-env"),
    import("@edgehero/pi-dispatch/forges"),
    import("../write-plans.mjs"),
    import("./job-data.mjs"),
    import("@edgehero/pi-dispatch/config"),
    import("@edgehero/pi-dispatch/model-endpoints"),
    import("@edgehero/pi-dispatch/model-catalog"),
    import("./whatif.mjs"),
    import("../sandbox-verdict.mjs"),
    import("../trigger-list.mjs"),
    import("../trigger-check.mjs"),
    import("../trigger-schedule-zones.mjs"),
    import("../secrets-view.mjs"),
    import("../connections-view.mjs"),
    import("../project-view.mjs"),
    import("../zero-touch-data.mjs"),
    import("../sandbox-data.mjs"),
    import("../host-loads-view.mjs"),
    import("../models-view.mjs"),
    import("../model-role-plans.mjs"),
    import("../model-pool-plans.mjs"),
    import("../model-agent-plans.mjs"),
    import("../subscription-auth-view.mjs"),
    import("../resident-plans.mjs"),
    import("../starter-apply.mjs"),
    import("../trigger-environment-plans.mjs"),
    import("../merge-grant-mode.mjs"),
    import("../merge-floor.mjs"),
    import("../merge-person.mjs"),
    import("../week-view.mjs"),
    import("../file-forms.mjs"),
    import("../setup-actions.mjs"),
    import("../setup-host-client.mjs"),
    import("./actions.mjs"),
  ]);
  const deviceTrust = await import("./device-trust.mjs");
  // Issue #1293: the console's side of host requests (INT-HOST-REQUESTS).
  const hostRequestsClient = await import("../host-requests-client.mjs");
  const privateInputs = await import("../private-inputs.mjs");
  const hostSecrets = await import("./host-secrets.mjs");
  // Issue #1293 (PR 6b): a subscription connection's sign-in on the host that owns it, and the seal key pins on disk.
  const hostAuth = await import("./host-auth.mjs");
  const sealPins = await import("../seal-pins.mjs");
  // Issue #1265: the GitHub App made from the browser (setup-github-app.mjs, github-app-actions.mjs).
  const githubApps = await import("../setup-github-app.mjs");
  const githubAppActions = await import("./github-app-actions.mjs");
  // Issue #1325: what applies to a trigger's jobs, and what can never take effect.
  const appliesView = await import("../applies-view.mjs");
  // Issue #1359: Check a whole triggers file, by `pi-dispatch triggers check`'s own judge, and the page's words for its answer.
  const triggersCli = await import("@edgehero/pi-dispatch/triggers-cli");
  const eventCheck = await import("./panels/event-check.mjs");
  // Issue #1361: the fleet upgrade this console drives, and a gone machine it retires itself.
  const fleetUpgrade = await import("../fleet-upgrade.mjs");
  const machineRead = await import("./machine-read.mjs");
  const goneMachines = await import("../gone-machines.mjs");
  // Issue #1328: a project's own view drawn small, beside the lines of the preview that makes or adopts it.
  const projectViewPages = await import("./project-view-page.mjs");
  const viewPageFile = await import("../project-view-page-file.mjs");
  const chatProposedView = await import("./chat-proposed-view.mjs");
  // Issue #1363: what the Projects list and a project's Overview read of every project at once.
  const projectOverviewReads = await import("../project-overview-reads.mjs");
  const fleetChangesRead = await import("./fleet-changes-read.mjs");
  // Issue #1361: a spend counter that was lost, raised from the machines' own runs.
  const counterRestore = await import("../counter-restore.mjs");
  const portfolioManager = await import("../portfolio-manager.mjs");
  const modelChecksFile = await import("../model-checks-file.mjs");
  const machineManage = await import("@edgehero/pi-dispatch/machine-manage");
  return { machineManage, agentStarts, machineRead, fleetChangesRead, counterRestore, modelChecksFile, portfolioManager, fleetUpgrade, goneMachines, projectViewPages, viewPageFile, chatProposedView, projectOverviewReads, triggersCli, eventCheck, appliesView, deviceTrust, hostRequestsClient, privateInputs, hostSecrets, hostAuth, sealPins, githubApps, githubAppActions, updatesView, updates, tokens, audit, sessions, loginCodes, confirm, readModel, connection, server, live, pages, insights, pricing, serviceEnv, forges, writePlans, jobData, workerConfig, modelEndpoints, modelCatalog, whatif, sandboxVerdict, triggerList, triggerCheck, scheduleZones, secretsView, connectionsView, projectView, zeroTouchData, sandboxData, hostLoadsView, modelsView, modelRolePlans, modelPoolPlans, modelAgentPlans, subscriptionAuthView, residentPlans, starterPlans, triggerEnvironmentPlans, mergeGrantModePlans, mergeFloorPlans, mergePersonPlans, weekView, fileFormPlans, setupActions, setupHostClient, consoleActions };
}

/**
 * Check a whole triggers file (issue #1359): `(text, { role })` judges `text` as `pi-dispatch triggers check` judges a file, the text
 * in hand and never written, against this deployment's settings as its services read them (this process's, else the deployment
 * folder's `.env`, a disagreement not judged), as if it stood where the deployment's own file stands, which it would replace. The
 * folders it names are judged on this machine for an operator alone: for anyone else what is there tells the host's layout. So
 * is whether a secret is set, and a setting that could not be told named: a watch source's secret is a name the file chooses,
 * so anyone else could ask it of any variable. The answer is the role's (`fileCheckAnswer`), every known path of the
 * deployment cut to its last name.
 */
export function makeTriggersFileCheck({ triggersCli, eventCheck, env, dir, platform, fs, now }) {
  return async (text, { role } = {}) => {
    const operator = role === "operator";
    const files = { env, cwd: dir, platform, readEnv: (p) => fs.readFileSync(p), readText: (p) => fs.readFileSync(p, "utf8"), existsSync: (p) => fs.existsSync(p), now };
    const judged = await triggersCli.judgeDeploymentTriggers({ text, folders: operator, secretsJudged: operator, ...files });
    const never = judged.result ? triggersCli.triggersNeverOf(judged, { ...files, ruleOf: eventCheck.neverRuleOf, placeOf: eventCheck.neverPlaceOf, settingsNamed: operator }) : null;
    const known = [dir, join(dir, ".env"), ...(typeof judged.path === "string" ? [judged.path] : [])];
    return eventCheck.fileCheckAnswer({ path: judged.path ?? null, result: judged.result ?? null, problem: judged.problem ?? null, never }, { role, known });
  };
}

/** How long one insights assembly is reused per window: it walks every run record, far too much for each request. */
export const INSIGHTS_CACHE_MS = 30_000;

/** How long the trigger page's Fire now check may take on a page load (issue #961): a page's read, the funnels' 2.5 s. */
export const TRIGGER_FIRE_CHECK_TIMEOUT_MS = 2_500;

/** How long the Valkey reads behind the Updates page's and the package actions' facts may take in all (issue #961): two of their waves. */
export const UPDATES_FACTS_TIMEOUT_MS = 6_000;

/** How long one command of the console's own Valkey client may wait for its answer, as the fleet reader's raw client does. */
const READS_COMMAND_TIMEOUT_MS = 5_000;

/**
 * Two readers' own bounds, named here because a page load hands each its bound or what is left of the page's deadline,
 * whichever is sooner (issue #988, `pageDeps`' `within`): the schedule zones' read (`readTriggerScheduleZones`) and the
 * capacity report's (`readCapacity`).
 */
export const SCHEDULE_ZONES_TIMEOUT_MS = 2_000;
export const HOST_CAPACITY_TIMEOUT_MS = 2_000;
/** Issue #1308: the most the outcomes' read may take of a page: a fold of the whole history, as the spend's is. */
export const OUTCOMES_READ_MS = 2_500;

/**
 * `reading`'s answer, or `late()` once `ms` have passed without it: the wait ends, the read goes on (a cached read's
 * answer is then there for the next caller), and its later rejection is caught. `ms` that is no finite time waits
 * for the read itself.
 */
export function waitedFor(reading, ms, late) {
  if (!Number.isFinite(ms)) return reading;
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => resolve(late()), ms);
    timer.unref?.();
    Promise.resolve(reading).then(resolve, reject).finally(() => clearTimeout(timer));
  });
}

/**
 * How long one audit-chain verification is reused (issue #737). `verifyConsoleAudit` re-hashes every row of every
 * month the log keeps, which is far too much for each load of the audit page; the page says when it was checked.
 */
export const AUDIT_VERIFY_CACHE_MS = 30_000;

/**
 * The short floor of the two caches below (issue #1073, the reader's `FAILED_READ_KEEP_MS`): an answer `failed` says
 * failed (a read that did not answer, or one a page's deadline cut) is kept `failedMs` from when it came, never past
 * the window a good answer has (`entry.until`). A `failed` that throws counts the answer as failed. Kept at all, and
 * not dropped at once, so an outage runs the read at most once per floor rather than once per page load. A cache given
 * `failed` with no `failedMs` is refused: it would keep every failure for the whole window, the fault this exists for.
 */
function floorOfFailed({ failed, failedMs }) {
  if (failed === null || failed === undefined) return null;
  if (typeof failed !== "function" || !Number.isFinite(failedMs) || failedMs < 0) throw new TypeError("a cache that tells a failed answer needs failedMs, how long to keep one");
  return (entry, now) => {
    entry.promise.then((got) => {
      let bad;
      try {
        bad = failed(got) === true;
      } catch {
        bad = true;
      }
      if (bad) entry.until = Math.min(entry.until, now() + failedMs);
    }, () => {});
  };
}

/**
 * `fn(window, opts)` memoised per key for `ttlMs` on `now`; a rejection is not kept, so the next call tries again, and
 * an answer `failed` says failed is kept `failedMs` (`floorOfFailed`). The key includes view, window, project, role and
 * path permission. An operator's reasons and full paths must never reach a viewer's request. Project ids are
 * user-selected, so the cache drops its oldest entry past 128 keys. What else `opts` carries (a page's `within`)
 * reaches `fn` and is no part of the key: an assembly a load started under its deadline is shared with the loads that
 * follow inside its window. `clear()` drops every answer, one still on its way too (issue #1361): what was read before a
 * write says the state before it, so the next load reads again.
 */
export function cachedPerWindow(fn, { now = () => Date.now(), ttlMs = INSIGHTS_CACHE_MS, failed = null, failedMs } = {}) {
  const held = new Map();
  const floor = floorOfFailed({ failed, failedMs });
  const read = (window, opts) => {
    const fullPaths = opts?.fullPaths === true;
    const key = JSON.stringify([String(window), opts?.view ?? "spend", opts?.project ?? null, opts?.role === "operator" ? "operator" : opts?.role === "agent" ? "agent" : "viewer", fullPaths]);
    const t = now();
    const hit = held.get(key);
    if (hit && t >= hit.at && t < hit.until) return hit.promise;
    const promise = Promise.resolve().then(() => (opts ? fn(window, { ...opts, fullPaths }) : fn(window)));
    const entry = { at: t, until: t + ttlMs, promise };
    held.delete(key);
    held.set(key, entry);
    while (held.size > 128) held.delete(held.keys().next().value);
    floor?.(entry, now);
    promise.catch(() => {
      if (held.get(key)?.promise === promise) held.delete(key);
    });
    return promise;
  };
  read.clear = () => held.clear();
  return read;
}

/**
 * `fn()` memoised for `ttlMs` on `now`: `cachedPerWindow`'s rule for a call with no key. A rejection is not kept (the
 * next call tries again, rather than serving a failure for 30 s), an answer `failed` says failed is kept `failedMs`
 * (`floorOfFailed`), and a clock that went backwards is a miss.
 */
export function cachedFor(fn, { now = () => Date.now(), ttlMs, failed = null, failedMs } = {}) {
  let held = null;
  const floor = floorOfFailed({ failed, failedMs });
  return () => {
    const t = now();
    if (held && t >= held.at && t < held.until) return held.promise;
    const entry = { at: t, until: t + ttlMs, promise: Promise.resolve().then(() => fn()) };
    held = entry;
    floor?.(entry, now);
    entry.promise.catch(() => {
      if (held === entry) held = null;
    });
    return entry.promise;
  };
}

/** `fn()` computed once, on first use (the priced catalog is the pinned pi-ai's and cannot change while serving). */
function memoOnce(fn) {
  let held = null;
  return () => (held ??= fn());
}

/** The most active jobs one console snapshot reads (issue #641); the TUI's reader keeps its own default. */
export const CONSOLE_ACTIVE_LIMIT = 50;

// The path fields `resolvePaths` hands back that a deployment's `.env` (or its default) may leave relative: relative to
// the deployment folder, the service's working directory, never to wherever this command was started.
const RELATIVE_PATH_FIELDS = Object.freeze(["logsDir", "settingsFile", "triggersPath", "pauseWindowsPath", "scopedLimitsPath", "projectsPath", "projectsFile", "envelopeFile", "subscriptionsPath", "globalPiDir"]);

/** The env keys a reserve estimate reads beyond the panel's own (issue #642): `estimateReserve`'s and the endpoint loader's. */
export const RESERVE_ENV_KEYS = Object.freeze(["PI_ALLOWED_MODELS", "PI_PROVIDER", "PI_MODEL", "PI_MAX_COST_USD", "PI_MODEL_ENDPOINTS_FILE"]);

/** Safe metadata follows the child's host-wired source precedence, without loading provider SDKs. */
export function setupProviderOf({ m, env, dir, fs = nodeFs, platform = process.platform, uid = process.geteuid?.() }) {
  try {
    const keys = ["PI_PROVIDER", "PI_SETTINGS_FILE"];
    const declared = m.serviceEnv.deploymentServiceEnv({ env: {}, dir, keys, fs, platform, uid });
    if (declared.untrusted || declared.unreadable || declared.hazardSkipped?.length || declared.unread?.length) return null;
    const configured = { ...Object.fromEntries(keys.filter(key => typeof env?.[key] === "string").map(key => [key, env[key]])), ...declared.env };
    const settingsFile = resolvePath(dir, m.workerConfig.settingsFilePath(configured));
    const loaded = m.readModel.readSettingsView({ settingsFile, fs });
    if (loaded.invalid) return null;
    return loaded.overlay?.provider ?? m.workerConfig.providerFrom(configured);
  } catch { return null; }
}

/** A start preview cannot price fresh host configuration with a console's stale reserve inputs. */
export function makeSetupExposureReader({ initial, readSide, readExposure, keys = RESERVE_ENV_KEYS }) {
  const signature = side => JSON.stringify({ env: [...new Set(keys)].sort().map(key => [key, side.env?.[key] ?? null]), paths: Object.entries(side.paths ?? {}).sort(([a], [b]) => a.localeCompare(b)) });
  const expected = signature(initial);
  return async () => {
    try {
      if (signature(readSide()) !== expected) return { complete: false, reason: "configuration-drift" };
      return await readExposure();
    } catch { return { complete: false }; }
  };
}

/**
 * The model-endpoint snapshot a reserve estimate is judged against (issue #642), read the way the worker reads it at
 * each pickup (`start.mjs`/`index.mjs`): the declared endpoints (`loadModelEndpoints`, PI_MODEL_ENDPOINTS_FILE or
 * `model-endpoints.json` in the deployment folder, the worker's working directory) and, only when one is declared, the
 * overlay's `models.json` (`readOverlayModels`). Returns `() => { endpoints, models }`, or null when the loader is not
 * loaded. A declaration that does not load throws (the estimate then judges without one: never zero-rated, the larger
 * figure); an overlay that cannot be read is `models: null`, the worker's own fail-open, which also judges not zero-rated.
 */
export function endpointSnapshotFn({ m, env, paths, dir, fs }) {
  const me = m.modelEndpoints;
  if (!me || typeof me.loadModelEndpoints !== "function") return null;
  return () => {
    const modelEndpointsFile = typeof m.workerConfig?.modelEndpointsFilePath === "function" ? m.workerConfig.modelEndpointsFilePath(env) : (env.PI_MODEL_ENDPOINTS_FILE ?? null);
    const endpoints = me.loadModelEndpoints({ modelEndpointsFile, valkeyUrl: paths.valkeyUrl }, { readFileSync: fs.readFileSync, existsSync: fs.existsSync, cwd: dir });
    if (endpoints.length === 0) return { endpoints, models: null };
    let models = null;
    try {
      models = me.readOverlayModels(paths.globalPiDir ?? null, { readFileSync: fs.readFileSync, lstatSync: fs.lstatSync });
    } catch {
      models = null;
    }
    return { endpoints, models };
  };
}

/**
 * The keys `readSideOf` takes from the deployment's `.env` beside the panel's own (`PANEL_SERVICE_KEYS`, through
 * `panelEnv`). The deployment's own forge URL variables (GITLAB_URL, FORGEJO_URL, AZURE_ORG_URL) are what a `.env` sets;
 * the job-container names after them only exist where the worker derived them. Issue #642: the keys a reserve estimate
 * reads as the worker does (the allowed-model list, the default provider and model, and where the model-endpoint
 * declaration lives), so a console preview judges a job by the service's settings. One list, so the restart watch
 * (issue #845) compares exactly the keys the read side read.
 */
function readSideExtraKeys(m) {
  return [...Object.values(m.readModel.FORGE_HOST_ENV ?? {}).flat(), ...(m.forges?.FORGE_HOST_VARS ?? []), "PI_SESSIONS_DIR", ...RESERVE_ENV_KEYS];
}

/**
 * Every key the console takes from the deployment's `.env` at start and keeps for its life (issue #845): its own
 * (`CONSOLE_ENV_KEYS`, `consoleEnv`) and the read side's (`PANEL_SERVICE_KEYS` and `readSideExtraKeys`, `readSideOf`).
 * VALKEY_PASSWORD is in none of them: the console's clients read it again at each connect.
 */
export function restartKeysOf(m) {
  return [...new Set([...CONSOLE_ENV_KEYS, ...(m.readModel.PANEL_SERVICE_KEYS ?? []), ...readSideExtraKeys(m)])].sort();
}

/**
 * The keys whose `.env` lines the restart watch judges for a problem (issue #845): every key it compares, and the keys a
 * Valkey client's context reads (`VALKEY_CONTEXT_KEYS`, from the connection module, VALKEY_PASSWORD among them). Those
 * are never compared, since the clients read them again at each connect, but a line for one that cannot be read now keeps
 * the clients on what they had while a restart would start without it, so it is said.
 */
export function restartProblemKeysOf(m) {
  return [...new Set([...restartKeysOf(m), ...(m.connection?.VALKEY_CONTEXT_KEYS ?? [])])].sort();
}

/** A key that names a file or a folder, by the deployment's own naming (`PI_LOGS_DIR`, `PI_SANDBOX_HOSTS_FILE`). */
const PATH_KEY_RE = /_(?:FILE|DIR)$/;

/**
 * The path keys every console reader of which takes a blank line as no line (review of PR #878), so a blank one is
 * compared as unset: `resolvePaths` reads PI_LOGS_DIR, PI_SETTINGS_FILE, PI_GLOBAL_PI_DIR and PI_SANDBOX_DIR with `||`;
 * `consoleConfig` reads PI_SANDBOX_GATEWAYS_FILE with `||`; `tokensFilePath` trims PI_CONSOLE_TOKENS_FILE and
 * `readSideOf` PI_SESSIONS_DIR, which a run page's `readForkPoints` reads for whether it is set; PI_AUTH_CONNECTIONS_FILE and PI_AUTH_STORE_DIR are read for whether they are set. Every
 * other path key keeps a blank as its own value, since some reader of it does: `resolvePaths` reads PI_TRIGGERS_FILE,
 * PI_PAUSE_WINDOWS_FILE, PI_SCOPED_LIMITS_FILE, PI_PROJECTS_FILE and PI_ENVELOPE_FILE with `??`, so `PI_TRIGGERS_FILE=`
 * names no triggers file where no line names `triggers.json`, and `loadModelEndpoints` refuses an empty
 * PI_MODEL_ENDPOINTS_FILE. Held to those readers, key by key, by `admin/test/console-restart-notice.test.mjs`, which
 * fails for a path key it has no reader for, so a new one is judged before it is compared. `.env.example` ships several
 * of these as blank lines, which an operator uncommenting one must not see as a change.
 */
export const RESTART_BLANK_IS_UNSET = Object.freeze(["PI_ARTIFACTS_DIR", "PI_AUTH_CONNECTIONS_FILE", "PI_AUTH_STORE_DIR", "PI_CONSOLE_TOKENS_FILE", "PI_GLOBAL_PI_DIR", "PI_LOGS_DIR", "PI_SANDBOX_DIR", "PI_SANDBOX_GATEWAYS_FILE", "PI_SESSIONS_DIR", "PI_SETTINGS_FILE"]);

/**
 * What the restart watch compares (issue #845, `restart-notice.mjs`): each key of `restartKeysOf` as the console's own
 * read (`consoleEnv`'s `env`) and the read side's (`readSideOf`'s `env`) have it, as one comparable string per key. A
 * value is only ever compared, never said. A path-named key is compared by what it names in `dir`: some reach this raw
 * (the read side's extra keys), and `models.json` becoming `./models.json` changes no file the console reads. A blank
 * one is unset for `RESTART_BLANK_IS_UNSET` and its own value for every other. PI_SANDBOX_HOSTS_FILE reaches the console
 * raw to be read by `sandboxHostsPath`, which trims it, takes a blank as unset and names a default, so it is compared by
 * that function's answer.
 */
export function restartValuesOf(m, consoleValues, sideValues, dir) {
  const effective = (key, value) => {
    if (typeof dir !== "string" || !PATH_KEY_RE.test(key)) return value ?? null;
    if (key === "PI_SANDBOX_HOSTS_FILE") return sandboxHostsPath({ PI_SANDBOX_HOSTS_FILE: value }, dir);
    if (typeof value !== "string") return value ?? null;
    if (RESTART_BLANK_IS_UNSET.includes(key)) return value.trim() === "" ? null : resolvePath(dir, value);
    return value === "" ? "" : resolvePath(dir, value);
  };
  const values = {};
  for (const key of restartKeysOf(m)) values[key] = JSON.stringify([effective(key, consoleValues?.[key]), effective(key, sideValues?.[key])]);
  return values;
}

/**
 * The console's reading of its deployment as it would be now, for the restart watch: the same reads serve made at start
 * (`consoleEnv`, `readSideOf`) with the same shell environment, and what keeps the `.env` from being read
 * (`envProblemOf` over the service's own reader, for every key in `restartProblemKeysOf`). Synchronous file reads only.
 */
export function restartReadingOf({ m, env, dir, fs, platform, uid }) {
  const layered = consoleEnv({ env, dir, fs, platform, uid });
  const side = readSideOf({ m, env, dir, fs, platform, uid });
  return { values: restartValuesOf(m, layered.env, side.env, dir), problem: envProblemOf(deploymentServiceEnv({ env, dir, keys: restartProblemKeysOf(m), platform, fs, uid })) };
}

/**
 * The environment and paths the read side runs on (issue #641): this shell's environment with the deployment `.env`
 * filling the panel's keys (`panelEnv`, the TUI's own resolver, so the console reads the queue, logs and files the
 * service does), plus the forge host variables `forgeLinkOf` builds links from and `PI_SESSIONS_DIR`, which turns on
 * the parked runs' chain counts. Returns `{env, paths, notice}`.
 *
 * Precedence, the TUI's own (`panelEnv`): a key this shell's environment sets WINS over the deployment `.env`, which
 * only fills what the shell leaves unset; the forge host variables and `PI_SESSIONS_DIR` follow the same rule. A panel
 * key the two set differently is named in `notice` (never its value), so the operator who started the console from a
 * shell exporting another deployment's VALKEY_URL or PI_LOGS_DIR is told the console reads the shell's, not the
 * service's.
 */
export function readSideOf({ m, env, dir, fs, platform, uid }) {
  const panel = m.readModel.panelEnv({ env, pointerDir: dir, owned: [], fs, platform, uid });
  const extraKeys = readSideExtraKeys(m);
  const extra = m.serviceEnv ? m.serviceEnv.deploymentServiceEnv({ env, dir, keys: extraKeys, platform, fs, uid }).env : {};
  const merged = { ...panel.env };
  for (const key of extraKeys) if (extra?.[key] !== undefined && merged[key] === undefined) merged[key] = extra[key];
  const paths = { ...m.readModel.resolvePaths(merged) };
  for (const field of RELATIVE_PATH_FIELDS) {
    if (typeof paths[field] === "string" && paths[field] !== "" && !isAbsolute(paths[field])) paths[field] = resolvePath(dir, paths[field]);
  }
  const sessions = typeof merged.PI_SESSIONS_DIR === "string" ? merged.PI_SESSIONS_DIR.trim() : "";
  if (sessions !== "") paths.sessionsDir = isAbsolute(sessions) ? sessions : resolvePath(dir, sessions);
  return { env: merged, paths, notice: panel.notice };
}

/**
 * The deployment the pages name (issue #737: the first run's steps), from the folder serve was given: its last folder
 * alone, never the path, since every page (a viewer's too) is drawn from the same data and a page carries no host path.
 */
/**
 * Issue #1293, PR 8: this console's own release, the target a host's Upgrade offers. Read from the admin package's own
 * `package.json`, beside the bundle (`dist/console.mjs`) or two folders up from this source file, never from a flag or
 * the environment. Null where neither reads as the admin's: a page then offers no Upgrade by default.
 */
export function consoleOwnVersion({ fs = nodeFs, here = import.meta.url } = {}) {
  for (const rel of ["../package.json", "../../package.json"]) {
    try {
      const pkg = JSON.parse(fs.readFileSync(fileURLToPath(new URL(rel, here)), "utf8"));
      if (pkg?.name === "@edgehero/pi-dispatch-admin" && typeof pkg.version === "string" && /^[0-9]{1,4}\.[0-9]{1,4}\.[0-9]{1,4}(?:-[0-9A-Za-z.]{1,32})?$/.test(pkg.version)) return pkg.version;
    } catch { /* the next layout */ }
  }
  return null;
}

export function deploymentOf(dir) {
  return { folder: basename(dir) };
}

/** The pricing facade `assembleInsights` takes, from the worker's pricing module. */
function pricingOf(pricing) {
  const { listPricedModels, getPricedModel, isZeroRated, reprice, piAiVersion } = pricing;
  return { listPricedModels, getPricedModel, isZeroRated, reprice, piAiVersion };
}

function parse(argv) {
  try {
    return parseArgs({
      args: argv,
      allowPositionals: true,
      options: { deployment: { type: "string" }, id: { type: "string" }, name: { type: "string" }, role: { type: "string" }, port: { type: "string" }, next: { type: "string" }, "host-setup": { type: "boolean" }, help: { type: "boolean", short: "h" } },
    });
  } catch (e) {
    throw new Refusal(`${e?.message ?? "the arguments could not be read"}; run pi-dispatch-console --help`);
  }
}

function needName(values) {
  if (typeof values.name !== "string" || values.name === "") throw new Refusal("this command needs --name <name>");
  return values.name;
}

/**
 * `link --port`'s value as a port number, refused unless it is 1 to 5 digits from 1 to 65535. The console cannot know
 * the local end of an operator's `ssh -L` tunnel (a unix socket has no port at all, and a tunnel may map 4790 to any
 * free one), so the operator says it and the link is printed for `pi-dispatch.localhost` there (`CONSOLE_HOSTNAME`), a
 * loopback name the tunnel's local end answers on, as `localhost` is (issue #882).
 */
function linkPortOf(text) {
  if (typeof text !== "string" || !/^[0-9]{1,5}$/.test(text) || Number(text) < 1 || Number(text) > 65535) {
    throw new Refusal("--port must be a port number (1 to 65535): the local port of your ssh -L tunnel");
  }
  return Number(text);
}

/**
 * Issue #1293 (PR 4): the exit code of a console that stops to be restarted, the worker's own (`EXIT_WORKER_RESTART`, 75,
 * sysexits' EX_TEMPFAIL): non-zero, so the unit's `Restart=on-failure` starts it again, and not 2, which it never restarts.
 * The stop begins this long after the confirm's answer, so the page that asked reads it.
 */
export const EXIT_CONSOLE_RESTART = 75;
export const CONSOLE_RESTART_DELAY_MS = 500;

/**
 * Wait for SIGINT or SIGTERM: how `serve` is stopped when no test hands it a promise. The listeners are `process.on`
 * and stay (issue #1465): one removed before it runs, or by itself, leaves a later signal-exit counting itself alone,
 * and it then sends the signal again and cuts the stop short (`DES-STOP-HANDLERS-STAY-ARMED`). A second resolve does
 * nothing.
 */
function untilSignal() {
  return new Promise((resolve) => {
    process.on("SIGINT", resolve);
    process.on("SIGTERM", resolve);
  });
}

/**
 * Run one command. `io`: `{env, cwd, fs, now, random, uid, platform, out(line), err(line), modules, until}`; every
 * field defaults to the process's own. Resolves the exit code.
 */
export async function runCli(argv, io = {}) {
  const out = io.out ?? ((line) => process.stdout.write(`${line}\n`));
  const err = io.err ?? ((line) => process.stderr.write(`${line}\n`));
  try {
    return await run(argv, { ...io, out, err });
  } catch (e) {
    if (e instanceof Refusal) {
      err(`pi-dispatch-console: ${e.message}`);
      return 2;
    }
    err(`pi-dispatch-console: unexpected failure (${e?.code ?? e?.name ?? "error"}): ${e?.message ?? String(e)}`);
    return 1;
  }
}

async function run(argv, io) {
  const { values, positionals } = parse(argv);
  if (values.help || positionals[0] === "help") {
    io.out(USAGE);
    return 0;
  }
  if (positionals.length === 0) throw new Refusal(`no command given\n${USAGE}`);
  const env = io.env ?? process.env;
  const fs = io.fs ?? nodeFs;
  const cwd = io.cwd ?? process.cwd();
  const now = io.now ?? (() => Date.now());
  const uid = "uid" in io ? io.uid : process.geteuid?.();
  const platform = io.platform ?? process.platform;
  const command = positionals.join(" ");
  const known = ["serve", "token add", "token list", "token revoke", "token rotate", "sessions end-all", "device list", "device revoke", "link", "open", "audit verify"];
  if (!known.includes(command)) throw new Refusal(`unknown command "${command.slice(0, 40)}"; run pi-dispatch-console --help`);
  // Refused before anything is read or written, so a `--port` that would be silently ignored never runs its command.
  if (values.port !== undefined && command !== "link" && command !== "open") throw new Refusal("--port is for link and open only");
  if (values.next !== undefined && ((command !== "link" && command !== "open") || values.next !== "/setup")) throw new Refusal("--next is for link and open only and must be /setup");
  if (values["host-setup"] && command !== "serve") throw new Refusal("--host-setup is an explicit serve grant only");

  const m = io.modules ?? (await loadModules());
  const where = deploymentDirOf({ arg: values.deployment ?? null, env, fs, cwd });
  if (where.notice) io.err(`pi-dispatch-console: ${where.notice}`);
  const layered = consoleEnv({ env, dir: where.dir, fs, platform, uid });
  if (layered.notice) io.err(`pi-dispatch-console: ${layered.notice}`);
  const config = { ...consoleConfig({ env: layered.env, dir: where.dir, platform, tokensFilePath: m.tokens.tokensFilePath }), hostSetup: values["host-setup"] === true };
  if (config.refusal) throw new Refusal(config.refusal);
  const random = io.random;
  const withRandom = (args) => (random ? { ...args, random } : args);
  const audit = m.audit.makeConsoleAudit({ logsDir: config.logsDir, fs, now });

  // A CLI change has already happened when its row is appended; a failed append is said loudly and exits 1.
  const record = (row) => {
    try {
      audit.append({ actor: SHELL, outcome: "ok", ...row });
      return true;
    } catch (e) {
      io.err(`pi-dispatch-console: the change was made, but its audit row could not be written (${e?.code ?? "error"}: ${e?.message ?? ""}); run pi-dispatch-console audit verify`);
      return false;
    }
  };
  const invalid = (res) => {
    if (res?.invalid) throw new Refusal(res.invalid);
  };

  /**
   * The console's enrolled origin, or null (issue #882, review): where `sandbox-gateways.json` enrolls one, the write guard accepts that exact
   * Origin alone, so every address this command prints is that one. Read when it is needed, as `serve` reads it, never cached.
   */
  const enrolledOrigin = () => {
    if (!config.sandboxGatewaysFile) return null;
    const read = readSandboxGateways(config.sandboxGatewaysFile, { fs, uid, platform: io.platform ?? process.platform });
    return typeof read.config?.consoleOrigin === "string" ? read.config.consoleOrigin : null;
  };

  /** What to type for a command of this deployment: its own binary when one is installed here, because a local install puts nothing on PATH. */
  const localCommand = (name) => {
    const local = `node_modules/.bin/${name}`;
    try {
      if (!fs.existsSync(resolvePath(config.dir, local))) return name;
      return resolvePath(cwd) === resolvePath(config.dir) ? `./${local}` : shellWord(resolvePath(config.dir, local));
    } catch { return name; }
  };

  /**
   * The token a sign-in link is for: `--name`, or the only operator. Refuses a name this console cannot sign in, before
   * any code exists, because a kept entry's code would be refused at sign-in (issue #761).
   */
  const signInName = () => {
    const read = m.tokens.readTokensFile({ path: config.tokensPath, fs, uid });
    if (read.refusal) throw new Refusal(read.refusal);
    if (values.name === "") throw new Refusal("--name needs a name");
    if (values.name === undefined) {
      const sole = soleOperatorName(read.file);
      if (sole !== null) return sole;
      const operators = operatorNames(read.file);
      throw new Refusal(operators.length === 0 ? `there is no operator token yet; run ${localCommand("pi-dispatch")} up --console, or ${localCommand("pi-dispatch-console")} token add --name <name> --role operator` : `there are ${operators.length} operator tokens, so name one with --name <name>; see ${localCommand("pi-dispatch-console")} token list`);
    }
    const name = values.name;
    if (read.file.tokens.some((t) => t.name === name)) return name;
    const kept = m.tokens.keptTokens(read.file).find((t) => t.name === name);
    if (kept) throw new Refusal(keptTokenLinkRefusal(kept));
    throw new Refusal(`there is no token named "${name}"; see ${localCommand("pi-dispatch-console")} token list`);
  };

  /**
   * Audit, then mint, then build the URL: `{url, code, base}`, and with `short` (issue #882) the short code to type as well (`short`), or `{exit}`
   * once the failure has been said. Refusals throw. One row for what one command made, its `kind` saying a short code was made beside the link.
   */
  const mintSignIn = (name, port, { short = false } = {}) => {
    // Bootstrap composes this command, so its audit intent must exist before a code file can be created.
    const row = { actor: SHELL, action: "login-code", ...(short ? { kind: "link-and-short-code" } : {}), target: name, ticket: (random ?? randomBytes)(6).toString("hex") };
    try { audit.append({ ...row, outcome: "ok" }); }
    catch (e) { io.err(`pi-dispatch-console: no sign-in code was minted because its audit row could not be written (${e?.code ?? "error"}); check PI_LOGS_DIR and run audit verify`); return { exit: 1 }; }
    const failed = () => {
      try { audit.append({ ...row, outcome: "failed", reason: "login-code-mint-failed" }); }
      catch (e) { io.err(`pi-dispatch-console: the sign-in code was not minted, but its failed audit row could not be written (${e?.code ?? "error"}); run audit verify`); }
    };
    let minted;
    try { minted = m.loginCodes.mintLoginCode(withRandom({ dir: m.loginCodes.loginCodesDir(config.tokensPath), name, fs, now, short })); }
    catch (e) { failed(); throw e; }
    if (minted.refusal) { failed(); throw new Refusal(minted.refusal); }
    // `--port` is the person's own tunnel; else the enrolled origin, the one a sign-in is accepted from; else the listen address.
    const origin = port === null ? enrolledOrigin() : null;
    const base = port !== null ? `http://${CONSOLE_HOSTNAME}:${port}/` : origin !== null ? `${origin}/` : (listenUrl(config.listen) ?? `http://${CONSOLE_HOSTNAME}:<the local port of your ssh -L tunnel>/`);
    return { url: `${base}login/code#${minted.code}${values.next === "/setup" ? "&next=/setup" : ""}`, code: minted.code, base, ...(short ? { short: minted.short } : {}) };
  };

  /** The device store, for the commands that act on it. Real path, as `serve` uses it, so both name one cookie. */
  const deviceTrustOf = () => {
    const tokensReal = (() => { try { return realpathSync(config.tokensPath); } catch { return config.tokensPath; } })();
    return m.deviceTrust.makeDeviceTrust(withRandom({ tokensPath: tokensReal, fs, uid, now, log: (line) => io.err(line), platform }));
  };

  switch (command) {
    case "token add": {
      const name = needName(values);
      const role = values.role ?? "";
      if (!m.tokens.TOKEN_ROLES.includes(role)) throw new Refusal(`--role must be one of ${m.tokens.TOKEN_ROLES.join(", ")}`);
      const res = m.tokens.addToken(withRandom({ path: config.tokensPath, name, role, fs, now, uid }));
      invalid(res);
      io.err(`added ${role} token "${name}" to ${config.tokensPath}. It is shown once, on the next line; store it now.`);
      io.out(res.token);
      return record({ action: "token-added", target: name }) ? 0 : 1;
    }
    case "token rotate": {
      const name = needName(values);
      const res = m.tokens.rotateToken(withRandom({ path: config.tokensPath, name, fs, now, uid }));
      invalid(res);
      io.err(`rotated token "${name}"; its old secret no longer works and its sessions end. The new one is on the next line, shown once.`);
      io.out(res.token);
      return record({ action: "token-rotated", target: name }) ? 0 : 1;
    }
    case "token revoke": {
      const name = needName(values);
      invalid(m.tokens.revokeToken(withRandom({ path: config.tokensPath, name, fs, uid })));
      io.out(`revoked token "${name}"; its sessions end at their next request`);
      return record({ action: "token-revoked", target: name }) ? 0 : 1;
    }
    case "token list": {
      const read = m.tokens.readTokensFile({ path: config.tokensPath, fs, uid });
      if (read.refusal) throw new Refusal(read.refusal);
      // Issue #761: an entry a newer release wrote for a role this one does not know is kept in the file and listed, so
      // it can be revoked, and said to sign in nowhere here.
      const kept = m.tokens.keptTokens(read.file);
      if (read.file.tokens.length === 0 && kept.length === 0) io.out(`no tokens in ${config.tokensPath}; add one with pi-dispatch-console token add --name <name> --role operator`);
      for (const t of read.file.tokens) io.out(`${t.name}\t${t.role}\t${t.createdAt}`);
      // Issue #1191: the fleet chat's token, which its worker makes and withdraws, said as such.
      for (const t of kept) io.out(`${t.name}\t${t.role} (${(m.tokens.WORKER_TOKEN_ROLES ?? []).includes(t.role) ? "the Assistant's, made and withdrawn by its worker" : "not known to this pi-dispatch-console: signs in nowhere here"})\t${t.createdAt}`);
      return 0;
    }
    case "sessions end-all": {
      const res = m.tokens.endAllSessions(withRandom({ path: config.tokensPath, fs, uid }));
      invalid(res);
      io.out("every console session ends at its next request");
      return record({ action: "sessions-ended" }) ? 0 : 1;
    }
    case "device list": {
      const listed = deviceTrustOf().list();
      if (listed.problem) throw new Refusal(listed.problem);
      for (const d of listed.devices) io.out(`${d.id}  ${d.name}  ${d.role}  ${d.label}  remembered ${d.createdAt}  last used ${d.lastUsedAt}${d.ended ? `  ended (${d.ended.reason})` : ""}`);
      if (listed.devices.length === 0) io.err("no device is remembered");
      if (listed.unreadable > 0) io.err(`${listed.unreadable} record${listed.unreadable === 1 ? "" : "s"} could not be read: run pi-dispatch doctor`);
      return 0;
    }
    case "device revoke": {
      const trust = deviceTrustOf();
      if ((values.id === undefined) === (values.name === undefined)) throw new Refusal("device revoke needs exactly one of --id <id> or --name <name>");
      const listed = trust.list();
      if (listed.problem) throw new Refusal(listed.problem);
      const live = listed.devices.filter((d) => d.ended === undefined && (values.id !== undefined ? d.id === values.id : d.name === values.name));
      if (live.length === 0) throw new Refusal(values.id !== undefined ? `no remembered device has the id "${values.id}"; see pi-dispatch-console device list` : `no device is remembered for "${values.name}"; see pi-dispatch-console device list`);
      let failed = 0;
      for (const d of live) {
        const done = trust.end(d.hash, "removed");
        if (done.unerased) failed += 1;
        if (!record({ action: "device-ended", target: d.id, ...(done.unerased ? { outcome: "failed", reason: "the store could not be written" } : {}) })) return 1;
      }
      if (failed > 0) throw new Refusal(`${failed} device${failed === 1 ? "" : "s"} could not be ended: the remembered-device store could not be written; run pi-dispatch doctor`);
      io.out(`stopped remembering ${live.length} device${live.length === 1 ? "" : "s"}; ${live.length === 1 ? "it signs" : "they sign"} out at the next request`);
      return 0;
    }
    case "link": {
      // Judged before the code is minted, so a mistyped port costs no code and no audit row.
      const port = values.port === undefined ? null : linkPortOf(values.port);
      const made = mintSignIn(signInName(), port, { short: true });
      if (made.exit !== undefined) return made.exit;
      // The link alone on stdout, as it always was, for whatever reads it; the code is for the person, beside the words that say how to use it.
      io.out(made.url);
      io.err("open it within 60 seconds; it works once");
      io.err(`or type this sign-in code at ${made.base}login${values.next === "/setup" ? "?next=/setup" : ""} within 5 minutes; it works once too: ${showShortCode(made.short)}`);
      return 0;
    }
    case "open": {
      const listen = config.listen;
      // A unix socket has no port of its own: 4790 is the local end of the tunnel the line below sets up.
      const port = values.port !== undefined ? linkPortOf(values.port) : listen.kind === "unix" ? 4790 : null;
      const say = (text) => io.err(`pi-dispatch-console: ${text}`);
      const windows = platform === "win32";
      // Windows opens the page and mints nothing, so it needs no name. Judged first here for the refusal, and again at each mint below.
      if (!windows) signInName();
      const isTTY = io.isTTY ?? (Boolean(process.stdin.isTTY) && Boolean(process.stdout.isTTY));
      const enter = isTTY && !windows ? (io.enter ?? (await enterReader(process.stdin))) : null;
      const bracketed = listen.host?.includes(":") ? `[${listen.host}]` : listen.host;
      const tunnelLine = listen.kind === "unix" ? `ssh -L ${port}:${shellWord(listen.path)} <this host>` : isLoopbackAddress(listen.host) ? `ssh -L ${port ?? listen.port}:${bracketed}:${listen.port} <this host>` : null;
      try {
        return await runOpenCommand({
          windows, isTTY, enter, say, tunnelLine,
          // A socket console answers nothing a browser here could open without a tunnel, so it is the tunnel path, whoever is at the keyboard.
          local: listen.kind !== "unix" && (io.isLocal ?? isLocalBrowserSession)({ env, platform }),
          consoleCommand: localCommand("pi-dispatch-console"),
          plainUrl: ((origin) => (origin !== null ? `${origin}/` : listenUrl(listen)))(enrolledOrigin()),
          snapHint: platform !== "darwin",
          print: (text) => io.out(text),
          // The name again at each mint: a token revoked during a long wait must not get a code.
          mint: () => mintSignIn(signInName(), port),
          pending: (code) => (m.loginCodes.codePending ?? codePending)({ dir: m.loginCodes.loginCodesDir(config.tokensPath), code, fs }),
          openLink: (url) => (io.openLink ?? ((u) => openLinkViaFile(u, { open: openBrowser })))(url),
          openPlain: (url) => (io.openPlain ?? openBrowser)(url),
          ...(io.sleep ? { sleep: io.sleep } : {}),
          now,
        });
      } finally {
        enter?.close?.();
      }
    }
    case "audit verify": {
      // `withLast` (opt-in, so the result doctor reads is untouched) names the last row the chain vouches for and, when
      // the line at the break shows no `prev` that matches the row before it, that row, which the chain walked but
      // cannot vouch for: an edit to it leaves its own line well formed and only the NEXT line's `prev` would show it,
      // so whatever else is wrong with that line, nothing says whether the row was changed. Counting the rows read before
      // the break as intact, as this sentence did, vouched for exactly the row an edited outcome sits in.
      const res = m.audit.verifyConsoleAudit({ logsDir: config.logsDir, fs, withLast: true });
      if (res.ok) {
        const from = res.startsAt ? ` (starts at ${res.startsAt.file} row ${res.startsAt.seq}: older files were removed by retention)` : "";
        // Issue #761: a row with a shaped action or outcome this console does not know links like any other; such rows
        // are counted, and the chain is still intact. The sentence claims only what the check knows: the word is unknown
        // here and shaped, which is what a newer release writes.
        const n = res.unknown;
        const newer = n > 0 ? `, and ${n} of them ${n === 1 ? "names" : "name"} an action or outcome this pi-dispatch-console does not know (a newer release writes such rows)` : "";
        io.out(`the console audit log holds ${res.rows} rows and its chain is intact${from}${newer}`);
        return 0;
      }
      const { broken, last, suspect } = res;
      if (broken.file === null) throw new Refusal(`the console audit log cannot be checked: ${broken.reason}`);
      const either = suspect ? ` Row ${suspect.seq} before it (${suspect.file} line ${suspect.line}) is not vouched for either: the link between the two does not hold, so the chain cannot tell whether row ${suspect.seq} was changed.` : "";
      const intact = last ? `Rows through row ${last.seq} are intact` : "No row before it is vouched for";
      throw new Refusal(`the console audit log's chain breaks at ${broken.file} line ${broken.line}: ${broken.reason}.${either} ${intact}; keep the file for inspection`);
    }
    case "serve":
      return serve({ io, m, config, layered, audit, fs, now, uid, random });
    default:
      throw new Refusal(`unknown command "${command}"`);
  }
}

/**
 * The zero touch service's log as one console line per event (issue #987): the event's name and, where the service
 * gave one, its cause. Every event read "Zero touch accounting needs repair" and no more, so the log could not tell
 * a Valkey that did not answer from a fault of the code, for a failure the operator is told nothing else about.
 * Names only: the service words a cause without values (`causeOf`), and it is kept to one bounded plain line here.
 */
export const zeroTouchLog = (log) => (event, detail) => {
  const name = typeof event === "string" && /^[a-z_]{1,60}$/.test(event) ? event : "event";
  const cause = typeof detail?.cause === "string" && detail.cause !== "" ? `: ${detail.cause.replace(/[^\x20-\x7e]+/g, " ").slice(0, 220)}` : "";
  log(`console: Zero touch accounting needs repair (${name}${cause})`);
};

/** Startup refusals in order (tokens file, an operator, the lock, the bind), then serve until stopped. */
async function serve({ io, m, config, layered, audit, fs, now, uid, random }) {
  const readTokens = () => m.tokens.readTokensFile({ path: config.tokensPath, fs, uid });
  const first = readTokens();
  if (first.refusal) throw new Refusal(first.refusal);
  if (m.tokens.operatorCount(first.file) === 0) {
    throw new Refusal(`${config.tokensPath} holds no operator token, so nobody could change anything; add one with pi-dispatch-console token add --name <name> --role operator`);
  }
  const lock = acquireConsoleLock({ logsDir: config.logsDir, fs });
  if (lock.refusal) throw new Refusal(lock.refusal);
  let server = null;
  let redis = null;
  let fleet = null;
  let stopZone = null;
  let hub = null;
  let setup = null;
  let privateInputs = null;
  let setupBroker = null;
  let gateway = null;
  // Issue #882: the opt-in listener on the local network, the port it bound, and the child that announces its name.
  let lanServer = null;
  let lanBound = null;
  // Issue #1265: the LAN address the second listener answers on, for the GitHub App's form there.
  let lanAddressBound = null;
  let announcer = null;
  let restart = null;
  let fleetUpgrade = null;
  let joinLines = null;
  // Issue #842: the confirms in flight, which a stop waits for before it closes what they write through.
  const writes = makeWritesInFlight();
  try {
    // Every Valkey client of this process (the audit copy's, the fleet reader's) takes its password and its facts
    // about the deployment's Valkey from THIS deployment's `.env`, through the panel's one reader, as the pi extension
    // does for the pointer's deployment (`installPanelValkeyContext`); the console names its deployment itself.
    const shellEnv = io.env ?? process.env;
    // Issue #1293 (PR 4): a restart a person asked for (`console-restart`, or a console key's change): the serve stops as a
    // signal stops it, a beat after the answer, and returns 75 (`EXIT_CONSOLE_RESTART`), which the unit restarts.
    let restartAsked = null;
    const restartRequested = new Promise((resolve) => { restartAsked = resolve; });
    // env-internal PI_SERVICE_MANAGED: the shipped console unit sets it to say a service manager runs this process and
    // starts it again after exit 75; never a deployment key, so a console a person started by hand refuses a restart.
    const processStartedAt = Date.now() - Math.round(process.uptime() * 1000);
    const consoleRestart = { managed: () => { const env = io.env ?? process.env; return env.PI_SERVICE_MANAGED === "1"; }, schedule: () => { const t = setTimeout(() => restartAsked(true), CONSOLE_RESTART_DELAY_MS); t.unref?.(); return true; } };
    m.connection?.useValkeyContext?.(() => m.readModel.panelValkeyContext({ env: shellEnv, pointerDir: config.dir, owned: [], fs, uid }));
    // The Valkey copy of the audit log (`console:audit`, INT-CONSOLE-AUDIT-LOG) is a view for a console elsewhere, never
    // the record: each row serve writes is pushed after the file holds it, a down or refusing Valkey costs nothing but
    // the copy, and no Valkey error reaches the log or refuses a request. This client lives as long as the console, so it
    // keeps reconnecting: a `failFast` one ended for good at the first Valkey restart, and the copy silently stopped there.
    // `noOfflineQueue` keeps the other half of that bound: a row is refused while nothing is connected, not held for later.
    // `commandTimeoutMs` is for the pages that read through this client too (`hostLoads`, the updates page): on a Valkey
    // that is connected and stopped answering, a read would otherwise wait for as long as it does not. A row already on
    // that socket arrives when Valkey wakes, which costs nothing: it is a copy of what the file holds.
    try {
      redis = m.connection?.makeRedisClient(config.valkeyUrl, { noOfflineQueue: true, disconnectTimeoutMs: 0, freshContext: true, commandTimeoutMs: READS_COMMAND_TIMEOUT_MS }) ?? null;
      redis?.on?.("error", () => {});
    } catch {
      redis = null;
    }
    const fileAudit = audit;
    audit = redis
      ? {
          ...fileAudit,
          append(row) {
            const stored = fileAudit.append(row);
            m.audit.mirrorRow(redis, stored);
            return stored;
          },
        }
      : audit;
    const withRandom = (args) => (random ? { ...args, random } : args);
    const codesDir = m.loginCodes.loginCodesDir(config.tokensPath);
    const log = io.log ?? ((line) => io.err(line));
    // Issue #849. `realpath` so one deployment has one cookie name however its path was spelled; a folder that is not there yet is taken as written.
    const tokensReal = (() => { try { return realpathSync(config.tokensPath); } catch { return config.tokensPath; } })();
    const devices = m.deviceTrust?.makeDeviceTrust(withRandom({ tokensPath: tokensReal, fs, uid, now, log: (line) => io.err(line), platform: io.platform ?? process.platform }));
    devices?.reap();
    const sessions = m.sessions.makeSessionStore(withRandom({ now, idleMs: config.idleMs, maxMs: config.maxMs, maxStreams: config.maxStreams, ...(devices ? { deviceVerdict: (hash) => devices.verdictOf(hash) } : {}) }));

    // The read side (issue #641): one fleet reader for every page, stream and /api/state, held for serve's life.
    const side = readSideOf({ m, env: shellEnv, dir: config.dir, fs, platform: io.platform ?? process.platform, uid });
    // Issue #1361: the machines that are gone, for their page and their button: none without a Valkey client.
    const agentLimits = m.agentStarts?.makeAgentLimits({ env: shellEnv, dir: () => config.dir, fs, platform: io.platform ?? process.platform, uid }) ?? (() => shellEnv);
    const makeGone = () => (redis && m.goneMachines ? m.goneMachines.makeGoneMachines({ redis, url: side.paths.valkeyUrl, triggersPath: side.paths.triggersPath, fs, now, moved: (host) => { pageDeps.fleetChanges?.forget(host); hub?.forget?.(); }, valkeyAt: () => m.fleetChangesRead.valkeyAtOf({ readEnv: readHostEnv, self: () => m.readModel.doctorSelfName?.(side.env) ?? null }) }) : null);
    if (side.notice) io.err(`pi-dispatch-console: ${side.notice}`);
    // Read-only (the console never writes through its reader) and at most CONSOLE_ACTIVE_LIMIT active rows per
    // snapshot: a browser is told "and N more", never handed the whole active list. The TUI keeps the defaults.
    //
    // Issue #642: the same reader carries the console's kill switch (`pause`/`resume`) and the cancel request. Its pause
    // goes through `killSwitchPlan` over THIS deployment's folder (`killSwitchPlanFn`), so the two-Valkey refusal of a
    // resume holds here exactly as it does for the tools and the TUI. `readOnly` covers `snapshot()` alone.
    //
    // Issue #737: the waiting jobs and why each waits are NOT turned on here: the reader serves every page and
    // `/api/state`, so the overview's load asks for them per call (`pages.mjs` `PAGE_READS`), and a page that draws no
    // waiting job pays no read for one.
    const killSwitchPlanFn = ({ paused }) => m.readModel.killSwitchPlan({ paused, env: shellEnv, stateFn: () => ({ deploymentDir: config.dir, owned: [] }), fs, uid });
    // Issue #964: this host's own queue for the kill switch, from the deployment's `.env` alone at each press (the worker
    // service reads that file; a PI_WORKER_NAME this shell sets otherwise names no queue), as its VALKEY_URL is, and why
    // it is left out where it is (`ownQueueProblemFn`, for the switch's preview).
    const ownQueueOf = () => m.readModel.deploymentOwnQueue?.({ env: shellEnv, dir: config.dir, fs, platform: io.platform ?? process.platform, uid }) ?? { names: [], problem: null };
    const ownQueueNamesFn = () => ownQueueOf().names;
    const ownQueueProblemFn = () => ownQueueOf().problem;
    // What the worker's pickup check reads on this host: the deployment's file alone, each key by the service's own rule. The
    // console's shell is not the service's, so a value only it holds would pass a job the worker refuses, and a value it
    // overrides would refuse one the worker runs. A line the reader cannot vouch for comes back by name, never as absent, and
    // a file another account can change gives nothing: the check then says it could not run. A line the service's loader reads
    // differently stops the reader taking any value the file spells, so `hazardLine` says which line it was: those keys were not on it.
    // A line a sourcing shell runs is said whatever was asked for: `. ./more.env` spells no key and can set every one.
    // One reader for a person's trigger change and for the trigger skew read's allowed-model list (issue #1078).
    const readHostEnv = (keys) => {
      const read = m.serviceEnv.deploymentServiceEnv({ env: {}, dir: config.dir, keys, fs, platform: io.platform ?? process.platform, uid });
      if (read.unreadable || read.untrusted) throw new Error("the deployment's .env cannot be read");
      return { env: read.env, unread: [...read.unread.map((row) => row.key), ...read.hazardSkipped], hazardLine: read.shellRunsLine ?? (read.hazardSkipped.length > 0 ? read.hazard?.line ?? null : null) };
    };
    // Whether outcomes are followed here is the worker's line in this `.env`, which Models' own form changes (issue #1361): read again
    // for each page, so the one after a Confirm says what now holds. A value this shell exports stands, as at start.
    const outcomesEnv = (env = shellEnv) => {
      if (env.PI_OUTCOMES !== undefined) return side.env;
      try { return { ...side.env, PI_OUTCOMES: readHostEnv(["PI_OUTCOMES"]).env.PI_OUTCOMES }; } catch { return side.env; }
    };
    fleet = m.readModel.createFleetReader({ ...side.paths, deploymentDir: config.dir }, { pricing: pricingOf(m.pricing), dollarEnvFn: () => side.env, probeEnvFn: () => readSideOf({ m, env: shellEnv, dir: config.dir, fs, platform: io.platform ?? process.platform, uid }).env, nowFn: now, countNeedsFn: m.pages.countNeeds, fs, readOnly: true, activeLimit: CONSOLE_ACTIVE_LIMIT, killSwitchPlanFn, ownQueueNamesFn, ...(m.sandboxData?.SANDBOX_READ_DEPS ?? {}), makeHostRequestsQueueFn: m.hostRequestsClient?.makeHostRequestsQueue ?? null, sandboxRetentionFn: m.sandboxVerdict?.sandboxRetentionOf ?? null, allowedModelsFn: () => m.readModel.workerAllowedModelsOf?.(readHostEnv) });
    // Issue #845: what this console read at start and keeps for its life (its settings and the read side's, `layered` and
    // `side` above) against what the same reads give now, the databases its two held clients were refused, and whether
    // either declined a changed password. Every page
    // draws the answer as a banner and the log says each change of it once (`restart-notice.mjs`). The reading's shell
    // environment is this one's, as at start, so a key this shell sets is never called changed by an edit to the file.
    const restartReading = () => restartReadingOf({ m, env: shellEnv, dir: config.dir, fs, platform: io.platform ?? process.platform, uid });
    // A start reading that throws is the problem every later one meets too, so it is the start's, not a change.
    const startProblem = (() => { try { return restartReading().problem; } catch (e) { return thrownProblem(e); } })();
    restart = makeRestartWatch({
      start: { values: restartValuesOf(m, layered?.env, side.env, config.dir), problem: startProblem },
      readNow: restartReading,
      refused: () => [m.connection?.refusedDatabaseOf?.(redis) ?? null, fleet.refusedDatabase?.() ?? null],
      declined: () => [m.connection?.passwordDeclinedOf?.(redis) === true, fleet.passwordDeclined?.() === true],
      now,
      timers: io.timers,
      log,
    });
    // Issue #1325: what applies to a trigger's jobs and what can never take effect, over a page's own snapshot.
    const applies = m.appliesView?.makeAppliesReader({ triggersPath: side.paths.triggersPath, readEnv: readHostEnv, readNow: (needs) => fleet.appliesNow(needs), endpoints: endpointSnapshotFn({ m, env: side.env, paths: side.paths, dir: config.dir, fs }), overlay: () => m.modelEndpoints?.readOverlayModels?.(side.paths.globalPiDir ?? null, { readFileSync: fs.readFileSync, lstatSync: fs.lstatSync }) ?? null, builtinModel: m.modelCatalog?.builtinModel, fs, now }) ?? null;
    const zeroTouch = m.zeroTouchData?.makeZeroTouchService({ paths: side.paths, env: side.env, trialEnv: () => m.zeroTouchData.trialEnvOf({ env: shellEnv, readEnv: readHostEnv }), fs, now, log: zeroTouchLog(log) });
    // The console's hosts file, always a path: the read side's environment takes PI_SANDBOX_HOSTS_FILE from this shell
    // only, so a value set only in the deployment .env reaches the service through the console's configuration.
    const sandboxes = m.sandboxData?.makeSandboxService({ paths: side.paths, env: { ...side.env, PI_SANDBOX_HOSTS_FILE: config.sandboxHostsFile }, deploymentDir: config.dir, fleet, fs, now });
    const gatewayRegistry = () => config.sandboxGatewaysFile ? readSandboxGateways(config.sandboxGatewaysFile, { fs, uid, platform: io.platform ?? process.platform }) : { disabled: true };
    const gatewayEnrollment = gatewayRegistry();
    if (gatewayEnrollment.refusal) io.err(`pi-dispatch-console: ${gatewayEnrollment.refusal}`);
    if (redis) gateway = makeGatewayBroker({ redis, sessions, readTokens, findToken: m.tokens.findToken, readRegistry: gatewayRegistry, audit, readOnly: () => config.readOnly, now, ...(random ? { random } : {}), readSessions: () => fleet.sandboxSessions(), readRun: (id) => fleet.runById(id) });
    const answerer = makeAnswererService({ paths: side.paths, env: side.env, fs, now });
    // Issue #1317: what each project knows: `read` for a page, and the four acts of a person.
    const knowledge = makeKnowledgeService({ paths: side.paths, env: side.env, fs, now });
    const pricing = pricingOf(m.pricing);
    // The page's snapshot passes through as it is: null (the page could not read it) is not read a second time, and a
    // caller with none (undefined) has the view read its own (issue #962). `within` is a page load's deadline (issue
    // #988), which this view and the ones below pass to their own bounded reads; a caller with none (a tool, an
    // action) leaves each read the bound it has.
    const modelsView = m.modelsView ? (snapshot, { within, files = null, comparisonDays = null, history = true } = {}) => m.modelsView.readModelsView({ history, paths: side.paths, env: outcomesEnv(), deploymentDir: config.dir, now: now(), snapshot, files, fleet, fs, redis, within, comparisonDays }) : null;
    const modelRoles = m.modelRolePlans?.createModelRoleActions({
      paths: side.paths, env: side.env, fs, now,
      checkModelsKnown: m.modelCatalog?.checkModelsKnown,
      canarySample: async ({ role, candidate, flow }) => (await modelsView?.())?.canaries?.find((sample) => sample.role === role && sample.candidate === candidate && sample.flow === flow) ?? null,
      // Issue #1313: the advice an edit was opened from, compared again from what is stored now.
      comparisonAdvice: async ({ days, digest }) => (await modelsView?.(undefined, { comparisonDays: days }))?.comparison?.advice?.find((advice) => advice.digest === digest) ?? null,
      // Issue #1145: the jobs in line the edit refuses, off the reader's waiting jobs, as the trigger edit preview reads its own.
      readRoleSkew: async (judge) => fleet.modelRoleSkew(await fleet.waiting(), judge),
    });
    // Issue #1683: the shared pools. Its preview asks the worker's own functions of each job in line, and of one that drew a model already its
    // stored choice. Which providers a plan pays for comes from the machines' own word, and is not known where none gave it.
    // Issue #1843: what each machine says of the agents it can run, what the deployment sets for a job, and whether pi packages are staged.
    const readHostsNow = () => m.readModel.readHosts({ url: side.paths.valkeyUrl, now, prune: false }), settingHere = (key) => m.readModel.settingUnder(key, side.env, { deploymentDir: config.dir, fs });
    const packagesHere = () => packagesNeedPi(m.readModel.readStagedPackages({ globalPiDir: side.paths.globalPiDir, fs }).packages) || overlayHasExtensions(side.paths.globalPiDir, { allowed: side.env.PI_GLOBAL_ALLOW_EXTENSIONS !== "0", fs });
    const modelPools = m.modelPoolPlans?.createModelPoolActions({
      paths: side.paths, env: side.env, fs, now, readHosts: readHostsNow, settingUnder: settingHere, packagesStaged: packagesHere,
      checkModelsKnown: m.modelCatalog?.checkModelsKnown,
      readLine: async (judge) => fleet.modelRoleSkew(await fleet.waiting(), judge),
      redis: () => redis ?? null,
      planProviders: async () => {
        const status = await m.readModel.readSubscriptionStatusOf({ url: side.paths.valkeyUrl, now });
        return status?.state === "ready" ? m.subscriptionAuthView.notionalBoundProviders(status, { now: now() }) : null;
      },
    });
    // Issue #1778: which agent runs a provider's models. What an agent can't do comes from its kept trials.
    const modelAgents = m.modelAgentPlans?.createModelAgentActions({
      paths: side.paths, env: side.env, fs, now,
      trials: async () => { const read = await m.updatesView.readAgentTrials(redis); if (read === null) throw new Error("the trials could not be read"); return read; },
      settingUnder: settingHere,
      packagesStaged: packagesHere,
      planProviders: async () => m.subscriptionAuthView.planProvidersOf(await m.readModel.readSubscriptionStatusOf({ url: side.paths.valkeyUrl, now }), { now: now() }),
      readHosts: readHostsNow,
      readLine: async (judge) => fleet.modelRoleSkew(await fleet.waiting(), judge),
    });
    let actionDeps;
    const setupPlatform = ["linux", "darwin"].includes(io.platform ?? process.platform);
    const setupEntry = config.hostSetup && setupPlatform ? m.setupHostClient?.setupWorkerEntry(config.dir) : null;
    const setupEnabled = config.hostSetup && setupPlatform && !config.readOnly && typeof setupEntry?.entry === "string";
    const setupReason = !config.hostSetup ? "host-setup-disabled" : !setupPlatform ? "unsupported" : config.readOnly ? "read-only" : setupEntry?.refusal ?? null;
    if (setupEnabled) setupBroker = m.setupHostClient.makeSetupBroker({ cliPath: setupEntry.entry, deployment: config.dir, env: shellEnv });
    // Issue #1361: a change of Valkey's listen address this console was cut short in may have left Valkey down. Not waited for. How it
    // ended stands on the machine's Settings too, beside the address.
    let valkeyFinished = null;
    void setupBroker?.finish?.().then((word) => { valkeyFinished = word; if (word !== null) log(`a change of Valkey's listen address was cut short; looked at again: ${word === "unguarded" ? "Valkey listens on 127.0.0.1 alone, since VALKEY_PASSWORD in .env is no good password. Run pi-dispatch up here, then choose the address again" : word}`); }, () => {});
    let setupBackends = null;
    const setupProvider = () => setupProviderOf({ m, env: shellEnv, dir: config.dir, fs, platform: io.platform ?? process.platform, uid });
    if (config.hostSetup && typeof m.serviceEnv?.deploymentServiceEnv === "function") {
      try {
        const declared = m.serviceEnv.deploymentServiceEnv({ env: {}, dir: config.dir, keys: ["PI_BACKENDS", "PI_PROVIDER"], fs, platform: io.platform ?? process.platform, uid }).env;
        setupBackends = declared.PI_BACKENDS ?? "local";
      } catch { /* unknown provider metadata leaves the key form unavailable; the terminal can repair it */ }
    }
    const gatewayOnly = typeof setupBackends === "string" && setupBackends.split(",").every(name => ["openshell", "openshell-bind"].includes(name.trim()));
    // Issue #1293 (PR 4): with the child's two `.env` operations, which a host's settings actions use for a `local` key.
    const setupOperations = (m.setupActions?.SETUP_CHILD_NAMES ?? m.setupActions?.SETUP_ACTION_NAMES ?? []).filter(name => !gatewayOnly || name !== "setup-egress-start");
    // Issue #1293 (PR 5): the console's one private input store, shared by the setup child's provider keys and a host's
    // sealed secrets, so one key per session and 32 per process hold across both (`INT-CONSOLE-SETUP-HOST`).
    privateInputs = m.privateInputs?.makePrivateInputs({ now }) ?? null;
    setup = m.setupActions?.makeSetupActions({
      broker: setupBroker, enabled: setupEnabled, reason: setupReason, entryLoose: setupReason === "unsafe-entry" ? setupEntry?.loose ?? null : null, tokensPath: config.tokensPath, deployment: config.dir,
      provider: setupProvider, sessions, readTokens, now, fs, ...(privateInputs ? { privateInputs } : {}),
      operations: setupOperations,
      readPausedClose: async () => (await import("./paused-close.mjs")).pausedCloseOf({ a: actionDeps }, m.readModel.doctorSelfName?.(side.env) ?? null),
      readExposure: makeSetupExposureReader({
        initial: side,
        keys: [...(m.readModel.PANEL_SERVICE_KEYS ?? []), ...RESERVE_ENV_KEYS],
        readSide: () => readSideOf({ m, env: {}, dir: config.dir, fs, platform: io.platform ?? process.platform, uid }),
        readExposure: () => m.consoleActions.readSetupExposure({ a: actionDeps, fs, now }),
      }),
    }) ?? null;
    // Issue #1293 (INT-HOST-REQUESTS): a host's operations asked of its worker, by capability: its queue where its registry row
    // says it answers, else on this console's own host the setup child above for what it supports, else a closed refusal.
    const ownVersion = consoleOwnVersion();
    const hostRequests = m.hostRequestsClient?.makeHostRequestsClient({
      queueFor: (host) => fleet.hostRequestsQueue(host),
      // A read that was not whole and does not hold the host is unread, never absent (`rowOfRead`).
      readRow: async (host) => m.hostRequestsClient.rowOfRead(await m.readModel.readHosts({ url: side.paths.valkeyUrl, now, prune: false }), host),
      // Issue #1422: a machine's own disk record, for whether it holds its jobs back now. No client reads nothing, which is not known.
      readDisk: async (host) => { if (!redis) throw new Error("no client"); return (await import("@edgehero/pi-dispatch/disk-doctor")).readDiskRecord(redis, host); },
      selfHost: () => m.readModel.doctorSelfName?.(side.env) ?? null,
      child: setup ? { granted: () => setup.granted?.() === true, operations: () => setupOperations } : null,
      now,
      ...(random ? { random } : {}),
    }) ?? null;
    // The session is still the operator it was: the setup grant's own check, without the grant.
    const operatorStill = (session) => {
      try {
        const file = readTokens()?.file;
        const current = file && sessions?.peek?.(session.id, file);
        return current?.role === "operator" && current.name === session.name;
      } catch { return false; }
    };
    // Issue #1265: the GitHub App's setup child, on a console with the host setup grant alone (the worker's checked entry).
    const githubAppRelay = setupEnabled && m.githubApps ? m.githubApps.makeSetupGithubApps({ cliPath: setupEntry.entry, deployment: config.dir, env: shellEnv, now, isAuthorized: operatorStill }) : null;
    // A read that failed is kept the reader's short floor, never the whole window (issue #1073, `FAILED_READ_KEEP_MS`):
    // this host's scan that could not list the run files, a side of the fleet's records not read (a mirror cut at its
    // bound is no failure, and is kept), and the hosts' doctor runs not read.
    const failedMs = m.readModel.FAILED_READ_KEEP_MS;
    // Issue #1308: the one report by its days, what it is narrowed to and whether this machine follows its runs, so the page after a
    // Confirm of that setting reads again. The automations' names are of the same read, every Confirm drops it (`forgetInsights`), and so
    // does a triggers file changed by hand (`triggersStamp`): a page draws an automation's name from the file as it is.
    // One that could not be read is kept the floor.
    const triggersStamp = () => { try { const st = fs.statSync(side.paths.triggersPath); return `${st.ino}:${st.size}:${st.mtimeMs}`; } catch { return null; } };
    const outcomesOf = cachedPerWindow((asked, { env, within }) => {
      const [windowDays, filters] = JSON.parse(asked);
      return m.readModel.readDeliveredByName({ url: side.paths.valkeyUrl, env, windowDays, filters, weeks: true, triggersPath: side.paths.triggersPath, now, fs, ...(within ? { timeoutMs: within(OUTCOMES_READ_MS) } : {}) });
    }, { now, failed: ({ report }) => report === null || report.state === "unavailable", failedMs });
    const deliveredIn = (days, filters = {}, within = undefined) => { const env = outcomesEnv(); return outcomesOf(JSON.stringify([days, filters, env.PI_OUTCOMES ?? null, triggersStamp()]), { env, within }); };
    const triggerHistory = cachedFor(() => m.readModel.scanRunRecords({ logsDir: side.paths.logsDir, sinceMs: now() - 30 * 86400_000, nowMs: now(), fs }), { now, ttlMs: INSIGHTS_CACHE_MS, failed: (got) => !Array.isArray(got), failedMs });
    // The fleet's records and not this host's: a canary runs on whichever host took the job, and Adopt's gate reads its record.
    const updatesHistory = cachedFor(() => m.readModel.scanFleetRunRecords({ redis, logsDir: side.paths.logsDir, sinceMs: now() - 30 * 86400_000, nowMs: now(), fs }), { now, ttlMs: INSIGHTS_CACHE_MS, failed: (got) => got?.unread === true, failedMs });
    // The page's and the actions' one read, so an Adopt's gate reads what the page drew.
    // One end for the Valkey part of the read (issue #961): its reads go out in waves of one bound each, and past
    // `UPDATES_FACTS_TIMEOUT_MS` the facts are the files' and the run records' alone, as a console without a Valkey
    // reads them, every gate then saying what Valkey holds could not be read. The run history is read before the
    // timer starts: a slow scan of this host's records is no Valkey that did not answer. One that could not be read
    // at all is partial, so a gate says a canary's result is not known rather than that none ran. An audit log that could
    // not be read is null and not an empty list (issue #962): the page says so, where no row is a log with none.
    // Under a page's deadline (`within`, issue #988) the Valkey part ends at the deadline when that is sooner than its
    // own end, and the wait for the fleet's run records ends there too: that read is cached and goes on, so the next
    // load has its answer, and this one says the records are partial. That wait covers the scan of this host's
    // records as well, so a scan longer than what the deadline has left is partial for this load, as a mirror that
    // did not answer is. An action's read has no deadline and waits for the records as before.
    const readUpdatesFacts = async ({ within } = {}) => {
      const factsMs = io.updatesFactsTimeoutMs ?? UPDATES_FACTS_TIMEOUT_MS;
      const history = await waitedFor(updatesHistory().catch(() => ({ records: [], partial: true })), within ? within(Infinity) : Infinity, () => ({ records: [], partial: true }));
      const audit = await Promise.resolve().then(() => m.audit.readConsoleAudit({ logsDir: config.logsDir, fs, limit: 200 })).then((read) => (read?.unreadable ? null : read?.rows ?? [])).catch(() => null);
      const LATE = Symbol("late");
      let timer;
      const late = new Promise((resolve) => {
        timer = setTimeout(resolve, within ? within(factsMs) : factsMs, LATE);
        timer.unref?.();
      });
      const reading = m.updatesView.readDeploymentUpdates({
        redis, now: now(), pinned: m.pricing.piAiVersion?.() ?? null, paths: side.paths, fs, deploymentDir: config.dir,
        records: history.records, recordsPartial: history.partial,
        audit,
      });
      try {
        const got = await Promise.race([reading, late]);
        if (got !== LATE) return got;
        Promise.resolve(reading).catch(() => {});
        return await m.updatesView.readDeploymentUpdates({ redis: null, now: now(), pinned: m.pricing.piAiVersion?.() ?? null, paths: side.paths, fs, records: history.records, recordsPartial: history.partial, audit });
      } finally {
        clearTimeout(timer);
      }
    };
    // Issue #1358: what a draft by pi needs on the deployment's model, from this host's overlay and the catalog, for the page and the press.
    const draftFrom = {
      readOverlay: () => m.modelEndpoints?.readOverlayModels?.(side.paths.globalPiDir ?? null, { readFileSync: fs.readFileSync, lstatSync: fs.lstatSync }) ?? null,
      builtinModel: m.modelCatalog?.builtinModel, builtinChatModels: m.modelCatalog?.builtinChatModels,
    };
    const draftNeeds = makeDraftNeeds(draftFrom);
    // And whether that model can look at a picture (issue #1697).
    const draftSees = makeDraftSees(draftFrom);
    const draftSettings = () => ({ env: side.env ?? {}, overlay: m.readModel.readSettingsView({ settingsFile: side.paths.settingsFile, fs }).overlay ?? {} });
    const draftTerms = () => { const terms = draftTermsOf(draftSettings()); return draftTermsSeen(terms, draftSees(terms)); };
    const goalsTerms = () => goalsTermsOf(draftSettings());
    const overviewReads = m.projectOverviewReads?.makeOverviewReads({ now }) ?? null; // Issue #1363.
    // Issue #1736: the ids of the projects a grant can name, or null where the file could not be read.
    const grantProjects = () => { try { const list = projectsRead(m.readModel.readProjects({ projectsPath: side.paths.projectsFile, fs })); return Array.isArray(list) ? list.map((p) => p?.id).filter((id) => typeof id === "string") : null; } catch { return null; } };
    const projectNamed = (id) => projectsRead(m.readModel.readProjects({ projectsPath: side.paths.projectsFile, fs }))?.find((p) => p?.id === id) ?? null;
    const pageDeps = {
      fleet,
      sandboxes,
      // Doctor publishes these once a run, usually daily, and a run page reads them every tick: `doctorResults`' reason.
      intake: cachedFor(() => m.readModel.readIntake?.({ url: side.paths.valkeyUrl }) ?? null, { now, ttlMs: INSIGHTS_CACHE_MS, failed: (got) => !got?.receivers && !got?.pollers, failedMs }),
      hostLoads: cachedFor(() => m.hostLoadsView?.readHostLoadsView(redis, { now }) ?? null, { now, ttlMs: INSIGHTS_CACHE_MS, failed: (got) => got?.unreachable === true, failedMs }),
      gatewayView: async () => {
        if (gateway) return gateway.view();
        const read = gatewayRegistry();
        if (!read.config) return { enabledHosts: [], sessions: [], ...(read.refusal ? { problem: read.refusal } : {}) };
        const shells = await fleet.sandboxSessions();
        return { enabledHosts: Object.keys(read.config.hosts), sessions: shells?.sessions ?? [], partial: Boolean(shells?.unreachable || shells?.more || shells?.unreadable), unread: Boolean(shells?.unreachable), more: shells?.more ?? 0, unreadable: shells?.unreadable ?? 0 };
      },
      answerer,
      knowledge,
      modelsView,
      // Issue #1361: the file of what doctor asks about models, for Models > Change.
      modelChecks: () => m.modelChecksFile?.readModelChecks({ dir: config.dir, fs }),
      // Issue #849: the grant alone, for the overview, fleet and host pages (`data.setupGranted`), without the provider and allowlist reads `setup` makes.
      setupGranted: () => setup?.granted?.() === true,
      // Issue #1293: the host requests this console saw applied in the last ten minutes, for a page's "asked" line.
      hostAsks: () => hostRequests?.recent?.() ?? [],
      // Issue #1362: what a machine answered of its settings, for Settings: kept in this console's memory for ten minutes.
      machineAnswer: (op, host, bundle) => hostRequests?.answer?.(op, host, bundle) ?? null,
      // This console's own machine, by the same reader its worker answers with; what waits for a restart is only that worker's to say.
      ownSettings: () => {
        const shapes = publishRedactor([]), own = runLogRedactor(runLogSecrets({ dir: config.dir, env: { ...shellEnv, ...side.env }, fs }).values);
        return m.machineManage?.settingsShown({ dir: config.dir, fs, platform: io.platform ?? process.platform, uid, overlay: () => m.readModel.readSettingsView({ settingsFile: side.paths.settingsFile, fs }), redact: (text) => own(shapes(text)) }) ?? null;
      },
      // Issue #1361: what a machine's own page and its Settings read beside the snapshot.
      machine: m.machineRead?.makeMachineReads({
        redis, hostRequests, paths: { ...side.paths, jobsDir: side.env?.PI_JOBS_DIR || null }, dir: config.dir, version: ownVersion, startedAt: processStartedAt,
        self: () => m.readModel.doctorSelfName?.(side.env) ?? null, readEnv: readHostEnv, managed: consoleRestart.managed, hostSetup: () => setup?.granted?.() === true, finished: () => valkeyFinished,
      }) ?? null,
      // Issue #1361: what the pages that change the fleet itself read: who leaves or is renamed, what is bound, the upgrade.
      fleetChanges: m.fleetChangesRead?.makeFleetChangeReads({
        redis, gone: makeGone(), upgrade: () => fleetUpgrade, self: () => m.readModel.doctorSelfName?.(side.env) ?? null, readEnv: readHostEnv, hostSetup: () => setup?.granted?.() === true, finished: () => valkeyFinished, now,
      }) ?? null,
      // Issue #1359 (row 11): the requests of work on other machines this console sent, each read again until it is answered.
      elsewhereAsks: async () => (await hostRequests?.elsewhere?.()) ?? [],
      // PR 8: this console's release, the default target of a host's Upgrade.
      consoleVersion: ownVersion,
      // Issue #1192: the pins, for Overview's Pinned row and a file's Pin or Pinned, over the console's held client.
      pins: makePinsService({ redis, now }),
      // Issue #1724: when each person was last here.
      ...(redis && { lastHere: makeLastHere({ redis, now }), automationChanged: makeAutomationChanged({ redis, now, log }) }),
      // Issue #1706: who a request was passed to, and who it can go to, for an operator's pages.
      passed: redis ? makePassedService({ redis, readTokens, now }) : null,
    sitesOpened: redis ? makeSitesOpened({ redis, now }) : null,
      doneAsks: redis ? makeDoneAsks({ redis, now }) : null,
      // Issue #1699: how long the tasks at work take, of what a worker measured.
      taskTimes: redis ? makeTaskTimes({ redis }) : null,
      // Issue #1192: how this console opens a kept HTML page, for the `/runs/kept` page's strip (the routes read the config).
      artifactSettings: () => ({ renderHtml: config.renderHtml === true, scripts: config.scripts === true, customViews: config.customViews === true }),
      // This console's own host, by the worker's name rule over the deployment's env, as the fleet reader names it (`doctorSelf`): a run page's fix button only for a run refused here.
      selfHost: () => m.readModel.doctorSelfName?.(side.env) ?? null,
      // Issue #1360: a run's captured raw log on this machine: whether there is one, for its page, and its last lines, for the
      // one route that serves them (run-log-api.mjs). What the redactor takes out is read from the deployment then: this console
      // holds none of its provider keys.
      runLog: {
        state: (record) => runLogState({ logsDir: config.logsDir, record, self: m.readModel.doctorSelfName?.(side.env) ?? null, fs }),
        read: (record) => {
          const { values, known } = runLogSecrets({ dir: config.dir, env: { ...shellEnv, ...side.env }, fs });
          return { ...readRunLog({ logsDir: config.logsDir, jobId: record?.jobId, redact: runLogRedactor(values), fs }), keysKnown: known };
        },
      },
      // Issue #1136: a resident's page's own reads: the triggers file's block, and on the resident's own host its feed copy
      // and audit rows (files alone; `readResidentLocal` says which host has them when this is not it).
      residentLocal: (name, { operator = false, now: at = now(), logs = false, logSegment = null, items = false } = {}) => readResidentLocal({ name, triggersPath: side.paths.triggersPath, logsDir: config.logsDir, residentsDir: residentsDirPath(side.env), artifactsDir: side.paths.artifactsDir ?? null, selfHost: m.readModel.doctorSelfName?.(side.env) ?? null, operator, logs, logSegment, items, fs, now: at }),
      setup: async ({ role, snapshot, within } = {}) => {
        const state = setup?.state(role ?? "operator", snapshot) ?? { enabled: false, reason: "host-setup-disabled", actions: [], providerKey: null, progress: [], allowlistCount: null };
        // Issue #1265: the GitHub App's setup as every operator may read it (never its form's door), and whether one can start.
        state.githubApp = { available: githubAppRelay?.available?.() === true, flow: githubAppRelay?.view?.() ?? null };
        // Issue #1365: this console's own row in Setup's services.
        state.console = { version: ownVersion ?? null, managed: consoleRestart.managed() === true };
        // Connections owns the allowlist reader; setup copies only its count, never a sample or secret.
        if (typeof m.connectionsView?.readConnections === "function") {
          try {
            const connection = await m.connectionsView.readConnections({ publications: false, snapshot, env: shellEnv, deploymentDir: config.dir, paths: side.paths, fs, now: now(), redis, platform: io.platform ?? process.platform, uid, within });
            if (Array.isArray(connection?.egress?.allowlist)) state.allowlistCount = connection.egress.allowlist.length + connection.egress.more;
            if (connection?.providerKeys) state.providerKeys = connection.providerKeys;
          } catch { /* unknown remains unknown */ }
        }
        return state;
      },
      agentWrites: () => readAgentWritesToday({ read: (opts) => m.audit.readConsoleAudit({ logsDir: config.logsDir, ...opts, positions: true, fs }), verify: () => m.audit.verifyConsoleAudit({ logsDir: config.logsDir, fs, withLast: true }), now, host: side.env.PI_WORKER_NAME ?? "console" }),
      paths: side.paths,
      configLocations: () => m.readModel.configLocationsOf({ paths: side.paths, deploymentDir: config.dir }),
      secretsView: (snapshot, files = null) => m.secretsView.secretsView({ snapshot, files, env: side.env, fs }),
      updates: ({ within } = {}) => readUpdatesFacts({ within }),
      // Issue #1320: what the trials of agents that are not pi saw, for Venues on Fleet.
      agentTrials: () => m.updatesView.readAgentTrials(redis),
      // Issue #1605: the hosts' logins with the names and plans a person gave them, for an operator's page alone.
      loginText: () => m.readModel.readSubscriptionStatusOf({ url: side.paths.valkeyUrl, now, text: true }),
      // Issue #1746: a person looks at a page with a plan's bar on it, so the machines that keep the logins read a new number.
      planLook: () => (redis ? lookAtPlans(redis, now()) : undefined),
      // Issue #849: the remembered browsers, for their page. The listing carries each record's hash for the actions; the page needs none of them.
      // Issue #1362: who has a token here, by name and role, for an operator's Settings > Access. Never a digest.
      people: () => {
        const read = m.tokens.readTokensFile({ path: config.tokensPath, fs, uid });
        if (read.refusal) return { problem: "The tokens file could not be read. Run pi-dispatch doctor on this console's machine" };
        // Issue #1736: with what each agent's session may do with requests, where a person said so. `false` is one this release can't read.
        const grantFacts = (t) => { const g = t.role === "agent" ? m.tokens.requestGrantOf(read.file, t.name) : null; return g !== null ? { grant: { ...g, ended: m.tokens.requestGrantEnded(g, now()) } } : read.file.carry?.extras?.[t.name]?.requestGrant !== undefined ? { grant: false } : {}; };
        const row = (known) => (t) => ({ name: t.name, role: t.role, createdAt: t.createdAt, known, ...(known ? grantFacts(t) : {}) });
        // Issue #1734: who was invited and has not come in yet, and until when their link works. Never the link: it is on no disk.
        return { projects: grantProjects(), invited: m.loginCodes.pendingInvitations({ dir: codesDir, fs, now, file: read.file }), people: [...read.file.tokens.map(row(true)), ...m.tokens.keptTokens(read.file).map((t) => ({ ...row((m.tokens.WORKER_TOKEN_ROLES ?? []).includes(t.role))(t) }))] };
      },
      // Issue #1734: who can answer, by name, and who invited each person who looks along: all that a viewer's page says of the people here.
      answerers: () => {
        const read = m.tokens.readTokensFile({ path: config.tokensPath, fs, uid });
        if (read.refusal) return null;
        const seen = read.file.tokens.filter((t) => t.role === "viewer").map((t) => [t.name, { by: m.tokens.invitedByOf(read.file, t.name), at: Date.parse(t.createdAt) }]);
        return { answer: read.file.tokens.filter((t) => t.role === "operator").map((t) => t.name), by: Object.fromEntries(seen.filter(([, { by }]) => by !== null)) };
      },
      devices: devices ? () => { const listed = devices.list(); return listed.problem ? listed : { ...listed, devices: listed.devices.map(({ hash, ...rest }) => rest) }; } : null,
      connections: (snapshot, { within, files = null } = {}) => m.connectionsView.readConnections({ snapshot, files, env: shellEnv, deploymentDir: config.dir, paths: side.paths, fs, now: now(), redis, platform: io.platform ?? process.platform, uid, within }),
      // Issue #1292: `reads`, the reads several projects share (`sharedProjectReads`), handed on by the fleet chat's Projects read.
      projectView: (id, snapshot, { within, reads } = {}) => m.projectView.readProjectView({ id, snapshot, paths: side.paths, env: side.env, deploymentDir: config.dir, pricing, fleet, fs, now: now(), platform: io.platform ?? process.platform, uid, within, ...(reads ? { reads } : {}) }),
      // Issue #1325: the matched rule's What it would meet, and what never takes effect, over one snapshot. A snapshot that
      // fails leaves its rows unknown; the match itself is the files'.
      triggerCheck: async (input, { role } = {}) => {
        const { result, event } = m.triggerCheck.matchTriggerEvent({ input, triggersPath: side.paths.triggersPath, fs });
        if (result.refusal || applies === null) return result;
        const snapshot = await fleet.snapshot().catch(() => null);
        return { ...result, never: applies.never(snapshot, role), ...(event !== null ? { meets: await applies.of(event.matched.index, snapshot, { role, event }) } : {}) };
      },
      applies,
      // Issue #1359: a whole triggers file (`makeTriggersFileCheck`).
      triggersFileCheck: makeTriggersFileCheck({ triggersCli: m.triggersCli, eventCheck: m.eventCheck, env: shellEnv, dir: config.dir, platform: io.platform ?? process.platform, fs, now }),
      // Issue #1359: which machines serve a schedule, for an automation's Overview (the zones read the Triggers list makes).
      scheduleZones: (triggers, { within } = {}) => m.scheduleZones.readTriggerScheduleZones({ url: side.paths.valkeyUrl, triggers, now, ...(within ? { timeoutMs: within(SCHEDULE_ZONES_TIMEOUT_MS) } : {}) }),
      triggerList: async (snapshot, { within } = {}) => {
        const [history, zones] = await Promise.all([
          triggerHistory(),
          // A snapshot of the files alone (issue #844) says the fleet's Valkey was not read: no second wait on it for zones.
          snapshot?.schedulersUnread === true ? {} : m.scheduleZones.readTriggerScheduleZones({ url: side.paths.valkeyUrl, triggers: snapshot?.triggers?.triggers ?? [], now, ...(within ? { timeoutMs: within(SCHEDULE_ZONES_TIMEOUT_MS) } : {}) }),
        ]);
        // The fleet's side is the snapshot's wide window (issue #988). Its newest 50 runs stand in only where the
        // window's fold failed, and then nothing says the list is whole.
        const wide = snapshot?.recordDetails instanceof Map ? [...snapshot.recordDetails.values()] : null;
        const mirrored = wide ?? (Array.isArray(snapshot?.runs) ? snapshot.runs : null);
        const records = Array.isArray(history) ? [...history, ...(mirrored ?? [])] : mirrored;
        return m.triggerList.triggerListOf({
          snapshot, records, now: now(), pricing, scheduleZones: zones,
          subscriptions: m.readModel.readSubscriptions({ subscriptionsPath: side.paths.subscriptionsPath, fs }).subscriptions ?? [],
          // A count is bare only over a list read whole: this host's scan answered, and the window says of itself
          // that it holds every run both sides have (`recordsWhole`). A side that did not answer is `partial`.
          coverage: {
            partial: !Array.isArray(history) ? "this host's run records could not be read" : snapshot?.parkedUnreachable ? "a side of the fleet's run records could not be read" : false,
            whole: Array.isArray(history) && wide !== null && snapshot.recordsWhole === true,
            cut: m.readModel.WIDE_RUNS_CUT_TEXT,
          },
        });
      },
      triggerEditor: () => m.readModel.readTriggerEditor({ paths: side.paths, env: side.env, deploymentDir: config.dir, fs, platform: io.platform ?? process.platform, uid }),
      triggerFireCheck: (index, { fs: reading = fs } = {}) => m.readModel.planTriggerFire({
        index, triggersPath: side.paths.triggersPath, url: side.paths.valkeyUrl,
        env: side.env, grantsEnv: agentLimits(),
        overlay: m.readModel.readSettingsView({ settingsFile: side.paths.settingsFile, fs }).overlay ?? {},
        modelEndpoints: endpointSnapshotFn({ m, env: side.env, paths: side.paths, dir: config.dir, fs })?.(),
        // `reading`: the page load's one reading of the triggers file (issue #988), where the page hands one.
        builtinModel: m.modelCatalog?.builtinModel, fs: reading, now,
        // A page load, not a preview (issue #961): past this the panel says Fire now could not be checked and draws no form.
        planTimeoutMs: TRIGGER_FIRE_CHECK_TIMEOUT_MS,
      }),
      killSwitchPlan: killSwitchPlanFn,
      // The report is this host's files and the fleet's: under a page's deadline the fleet's part ends at it, and the
      // files' part is still drawn (`readCapacity` builds from what it could read and says what it could not).
      hostCapacity: (host, { within } = {}) => m.insights.assembleHostCapacity(side.paths, host, now(), { envFn: () => side.env, ...(within ? { readCapacityFn: (opts) => m.readModel.readCapacity({ ...opts, timeoutMs: within(HOST_CAPACITY_TIMEOUT_MS) }) } : {}) }),
      watch: fleet.watch,
      // Issue #1097: the Dispatchers tab (dispatchers-view.mjs).
      dispatchers: fleet.dispatchers,
      // Issue #834: a run's merge gate decision and a trigger's (merge-gate-view.mjs).
      mergeGate: fleet.mergeGate,
      // Issue #1581: whether main works after a merge (main-check-view.mjs).
      mainCheck: fleet.mainCheck,
      // Issue #1319: the changes that span repositories (work-set-view.mjs).
      workSets: fleet.workSets,
      // Issue #1309: an item's work record, for a run page's This work (work-view.mjs).
      work: fleet.work,
      // Issue #1254: a project\'s Roadmap tab (roadmap-view.mjs).
      roadmap: fleet.roadmap,
      // Issue #1674: the goals (goals-service.mjs).
      goals: fleet.goals,
      // Issue #1328: a project's own views (project-views.mjs), and its spend as the Spend page folds it.
      projectViews: fleet.projectViews,
      projectSpend: m.insights.makeProjectSpendReader?.({ paths: side.paths, pricing, now }),
      // Issue #1363: what every project's work delivered, the one report Outcomes' page of the same days draws; the budget's split as its own counters
      // have it; and a project's Overview, over one scan of the runs that every Overview shares.
      projectOutcomes: async () => (await deliveredIn(DELIVERED_DAYS)).report,
      // Issue #1572: a project's week; and epic #1327: what the runs of the same 30 days taught, beside the triggers file as it reads now.
      weeks: fleet.weeks,
      // Issue #1668: what works in a project, week by week (progress-view.mjs).
      projectProgress: fleet.projectProgress,
      // And pi's proposal of its parts, with what one is made with here (parts-draft-view.mjs).
      partsDrafts: { latest: (project) => fleet.partsDrafts.latest(project), terms: (project) => { const terms = draftTerms(); return { ...terms, needsMicros: partsDraftNot(project) === "forge" ? null : draftNeeds(terms, partsDraftWeighed(project)) }; } },
      // Issue #1743: where pi's new steps of a To do stand, with what they may cost here (steps-draft-view.mjs).
      stepsDrafts: { latest: (at) => fleet.stepsDrafts.latest(at), terms: () => stepsTermsOf(draftSettings()) },
      // Issue #1674: pi's look at the goals, with what one is made with here (goals-draft-view.mjs).
      goalsDrafts: { page: () => fleet.goalsDrafts.page(), terms: () => { const terms = goalsTerms(); return { ...terms, needsMicros: draftNeeds(terms, goalsDraftWeighed()) }; } },
      // Issue #1912: and the new goals a person's session proposed (goals-asked.mjs).
      goalsAsked: { page: () => fleet.goalsAsked.page() },
      learned: async ({ project = null } = {}) => {
        let doc = null;
        try { doc = JSON.parse(fs.readFileSync(side.paths.triggersPath, "utf8")); } catch { /* each pattern then says its automation is not there */ }
        return fleet.weeks.learned({ got: await deliveredIn(DELIVERED_DAYS), doc, project });
      },
      projectsSpend: (ids, snapshot, { within } = {}) => m.projectView.readProjectsSpend({ ids, snapshot, paths: side.paths, env: side.env, pricing, fleet, fs, now: now(), within, reads: overviewReads ? { scan: overviewReads.scan } : {} }),
      ...(overviewReads ? { projectOverview: (id, snapshot, { within } = {}) => m.projectView.readProjectView({ id, snapshot, paths: side.paths, env: side.env, deploymentDir: config.dir, pricing, fleet, fs, now: now(), platform: io.platform ?? process.platform, uid, within, reads: overviewReads }) } : {}),
      // Issue #1363: a roadmap item's page reads its project's measured item cost, what the last portfolio snapshot kept
      // (`alloc:snapshot`, the reader Budget split's goes through), over the console's held client.
      portfolioEvidence: () => m.readModel.readPortfolioEvidence({ redis }),
      // Issue #1358: where a new task may go and what may pick it up, from this host's projects and triggers files as they are
      // now (new-task-view.mjs).
      newTask: async (query = {}, pools = poolReader({ triggersPath: side.paths.triggersPath, projectsFile: side.paths.projectsFile ?? null, fs })) => ({ drafter: { ...draftTerms(), needsMicros: draftNeeds(draftTerms(), { words: TASK_DRAFT_TYPICAL_WORDS }) }, ...await withFolderLook(taskPlaces({
        projects: projectsRead(m.readModel.readProjects({ projectsPath: side.paths.projectsFile, fs })),
        triggers: readTaskTriggers({ path: side.paths.triggersPath, fs }),
        query,
        poolOf: (run) => poolOfJob(run, pools),
        reserveOf: (run) => m.readModel.estimateReserve?.(run, { pools, overlay: m.readModel.readSettingsView({ settingsFile: side.paths.settingsFile, fs }).overlay ?? {}, env: side.env ?? {}, modelEndpoints: endpointSnapshotFn({ m, env: side.env, paths: side.paths, dir: config.dir, fs })?.() ?? null, ...(m.modelCatalog?.builtinModel ? { builtinModel: m.modelCatalog.builtinModel } : {}) }),
      }), { projects: projectsRead(m.readModel.readProjects({ projectsPath: side.paths.projectsFile, fs })), look: (path) => fleet.folderTasks.look(path) }) }),
      // Issue #1698: the tasks that look like the one a person is writing, as the part New task shows (same-task-view.mjs).
      sameTasks: async ({ project, repository, ...asked }, { signal = null } = {}) => {
        const its = projectNamed(project);
        return its === null ? null : fleet.sameTasks.look({ project: its, repository, ...asked, signal, lanes: async () => (await fleet.snapshot({ work: true }))?.work?.byItem ?? null });
      },
      // One of them that was fixed and came back: what was tried, oldest first.
      cameBack: async ({ project, back }) => {
        const its = projectNamed(project);
        return its === null ? null : fleet.sameTasks.cameBack(its, back);
      },
      // An issue that takes the place of a task of a goal: `{ member, ref }`, or null where it is none of that task's repository.
      usedTask: async ({ project, repository, use }) => {
        const at = memberIssueOf(use, projectNamed(project));
        return at?.member === repository ? at : null;
      },
      // Issue #1724: a task that nothing started yet, and what may take it (task-start-view.mjs).
      taskStart: async (item, { offers = false } = {}) => {
        const projects = projectsRead(m.readModel.readProjects({ projectsPath: side.paths.projectsFile, fs }));
        const triggers = readTaskTriggers({ path: side.paths.triggersPath, fs });
        const got = startsOf(item, { projects, triggers });
        if (got === null) return null;
        // An Azure work item's run is kept under its repository, which this page's own name does not say.
        for (const name of got.names.filter((n) => n !== item)) {
          const work = await fleet.work.ofItem(name);
          if (work?.unread || work?.newer) return { unread: true };
          if (workedOn(work?.record)) return { ran: name };
        }
        const settings = projects.find((p) => p.id === got.project)?.roadmap ?? null;
        const [read, last] = await Promise.all([settings === null || settings.mode === "off" ? null : fleet.roadmap.read(got.project), offers ? fleet.newTask.startOf(item) : null]);
        return { project: got.project, ...plannedOf(item, read, settings?.nowLimit ?? null), able: got.unread ? null : got.offers.length > 0, ...(offers && { triggersUnread: got.unread, off: got.off, offers: got.offers.map(({ automation }) => ({ key: startKey(automation), name: automationName(automation), models: startModels(automation.entry.run, side.env ?? {}, null, { roles: triggers.modelRoles, project: got.project }), labels: automation.labels })), last }) };
      },
      // Issue #1310: an automation's chain's Plan, the plans of the project whose goals it works on (goal-view.mjs).
      chainPlans: async (index) => {
        const project = chainProjectOf({ projects: projectsRead(m.readModel.readProjects({ projectsPath: side.paths.projectsFile, fs })), entries: readTaskTriggers({ path: side.paths.triggersPath, fs }).entries ?? null, index });
        if (project === null) return null;
        const got = await fleet.roadmap.plansOf(project);
        return got.unreadable ? { project, unread: true } : { project, plans: plansWithin(got.plans, now()) };
      },
      // Issue #1310: where a goal may go, from this host's projects and triggers files as they are now (goal-view.mjs).
      goal: (query = {}) => {
        const places = goalPlaces({ projects: projectsRead(m.readModel.readProjects({ projectsPath: side.paths.projectsFile, fs })), entries: readTaskTriggers({ path: side.paths.triggersPath, fs }).entries ?? null, env: side.env ?? {}, query });
        // Issue #1707: what pi's draft of its tasks is made with here (plan-draft-view.mjs).
        const terms = draftTerms();
        return !places?.members?.length ? places : { ...places, drafter: { ...terms, needsMicros: draftNeeds(terms, planDraftWeighed({ ...places.project, members: places.members })) } };
      },
      // And a task pi-dispatch keeps itself, whole, for an operator's own page of it (folder-task-view.mjs).
      folderTasks: fleet.folderTasks,
      // Issue #1355: a project folder's committed skills, off this machine's disk (the repositories' come from the workers).
      folderSkills: m.readModel.makeFolderSkills({ now }),
      // Issue #1308: what the runs of some days delivered, and what the triggers file called each automation at that read.
      outcomes: async ({ days, filters = {}, within } = {}) => {
        return deliveredIn(days, filters, within);
      },
      zeroTouch: zeroTouch ? (query) => zeroTouch.read(query) : undefined,
      projects: () => m.readModel.readProjects({ projectsPath: side.paths.projectsFile, fs }),
      // The page load's one log line (issue #962): a Zero touch read that threw, by its code, since the page says only that it failed.
      log,
      zeroTouchRuns: zeroTouch ? (query) => zeroTouch.runs(query) : undefined,
      // An assembly with a part not read, or one a page's deadline cut (`partsUnread`, issue #1073), is kept the floor.
      insights: cachedPerWindow((window, opts) => (m.insights.assembleInsightsView ?? m.insights.assembleInsights)(side.paths, window, {
        ...opts, pricing, nowMs: now(), envFn: () => side.env,
        // Issue #1361: every machine's runs and what they delivered, not this one's files alone.
        reads: {
          records: ({ sinceMs, timeoutMs }) => m.readModel.readFleetRecords({ url: side.paths.valkeyUrl, env: side.env, sinceMs, now, fs, ...(timeoutMs ? { timeoutMs } : {}) }),
          delivered: ({ timeoutMs }) => m.readModel.readDelivered({ url: side.paths.valkeyUrl, env: outcomesEnv(), now, fs, ...(timeoutMs ? { timeoutMs } : {}) }),
        },
      }), { now, failed: (got) => got?.partsUnread === true, failedMs }),
      // Issue #1312: whether this machine writes the metrics file, off its own disk.
      metricsFile: () => metricsFileState({ dir: config.dir, env: side.env, fs, now }),
      // The what-if (REQ-COST-ANALYTICS): one shared record scan at the scan's 92-day ceiling per 30 s, the answers
      // bounded and cached per (model, flow, scan window) (`whatif.mjs`).
      ...(m.whatif ? { whatIf: m.whatif.makeWhatIfReader({ pricing, scan: () => m.readModel.scanRunRecords({ logsDir: side.paths.logsDir, nowMs: now(), fs }), subscriptions: () => m.readModel.readSubscriptions({ subscriptionsPath: side.paths.subscriptionsPath, fs })?.subscriptions ?? [], now }), pricedModels: memoOnce(() => m.whatif.pricedModelIds(pricing)) } : {}),
      // The audit page (issue #737) asks for each row's position (`positions`), so a row's chain state can be told by
      // where it sits against the verification's last good row and its first damaged one.
      audit: ({ limit, before, positions } = {}) => m.audit.readConsoleAudit({ logsDir: config.logsDir, limit, before, fs, positions: positions === true }),
      // `withOutcomes` (issue #1072): the write intents the walk found nothing after, which the page calls outcome unknown.
      auditVerify: cachedFor(async () => ({ ...(await m.audit.verifyConsoleAudit({ logsDir: config.logsDir, fs, withLast: true, withOutcomes: true })), checkedAt: now() }), { now, ttlMs: AUDIT_VERIFY_CACHE_MS }),
      // The subscriptions file, for a run's cost class (a plan-covered run is not a dollar run).
      subscriptions: () => m.readModel.readSubscriptions({ subscriptionsPath: side.paths.subscriptionsPath, fs }),
      env: side.env,
      // Issue #737: the deployment the first run's steps name, by its last folder alone (`deploymentOf`).
      deployment: deploymentOf(config.dir),
      now,
    };
    // Issue #1356: whether a pinned file is still kept, by the kept-file page's own read, as a viewer: a file of an operator's is there, and says no more.
    pageDeps.pinChecks = makePinChecks({ entryOf: async (query) => (await m.pages.loadPageData("artifact", query, pageDeps, { role: "viewer" })).artifactEntry, now });
    hub = m.live.makeLiveHub({
      loadPageData: (page, query, who) => m.pages.loadPageData(page, query, pageDeps, who),
      pagePanels: (page, ctx) => m.pages.pagePanels(page, ctx),
      queryKeyOf: (page, query) => m.pages.pageQueryString(page, query),
      // Issue #737: one load per page whatever its query's view-only parameters (pages.mjs's `dataQueryOf`: the
      // overview's grouping and zoom regroup one snapshot), keyed by the canonical text of what it returns. A pages
      // module without it loads once per distinct query, as before.
      ...(typeof m.pages.dataQueryOf === "function" ? { dataQueryOf: (page, query) => m.pages.dataQueryOf(page, query) } : {}),
      peekSession: (id, file) => sessions.peek(id, file),
      sessionHeld: (id, file) => sessions.verdict(id, file).unjudged === true,
      // Issue #737: why a stream's session ended, from the store's pure verdict (never `get`, which would delete it).
      endedReason: (id, file) => sessions.verdict(id, file).ended ?? null,
      // Issue #643: the operator's live transcript streams read through the same reader (non-blocking XRANGE).
      transcriptSince: (jobId, after, opts) => fleet.transcriptSince(jobId, after, opts),
      readTokens,
      readOnly: config.readOnly,
      now,
      log,
    });
    // Here and nowhere a tool's context is built, so a person's page is the only way to it (DES-ADMIN-VIA-PI-EXTENSION).
    const triggerEnvironment = m.triggerEnvironmentPlans?.createTriggerEnvironmentActions({
      paths: side.paths, env: side.env, fs, now,
      readHosts: readHostsNow, packagesStaged: packagesHere,
      readHostLoads: () => pageDeps.hostLoads(),
      readSkew: async (index, proposedFs) => fleet.triggerSkew(index, await fleet.waiting(), { fs: proposedFs }),
      // Issue #1140: the open questions the trigger asked under the digest the change moves, read off the question store.
      readQuestionsAsked: (index, configDigest) => fleet.openQuestionsOf(index, configDigest),
      // Issue #1141: the parked approvals of the trigger that the proposed file cancels, off the parked runs and the approval store.
      readParkedApprovals: (index, proposedFs) => fleet.parkedApprovalsOf(index, { fs: proposedFs }),
      readRunRecords: async (index) => m.readModel.triggerDetailOf(await fleet.snapshot(), index)?.history,
      deploymentDir: config.dir,
      readHostEnv,
      readEndpoints: () => endpointSnapshotFn({ m, env: side.env, paths: side.paths, dir: config.dir, fs })?.()?.endpoints ?? [],
      // Issue #1008: which providers the live hosts bind to a subscription, so a cap is not judged against their models.
      readSubscriptionStatus: () => m.readModel.readSubscriptionStatusOf({ url: side.paths.valkeyUrl, now }),
    });
    // Issue #834: a merge grant's mode, a person's; built here alone, as the trigger environment's actions are.
    const mergeGrantMode = m.mergeGrantModePlans?.createMergeGrantModeActions({ paths: side.paths, bars: fleet.mergeGate, fs, now });
    const mergeFloor = m.mergeFloorPlans?.createMergeFloorActions({ paths: side.paths, fs, now });
    const mergePerson = m.mergePersonPlans?.createMergePersonActions({ paths: side.paths, fs, now });
    // Issue #1293 (PR 7): the triggers file's person-only forms, built here alone, as the merge grant's are.
    const fileForms = m.fileFormPlans?.createFileFormActions({ paths: side.paths, fs, now }) ?? null;
    // Issue #1293 (PR 5, PR 6b): the seal key id this console saw first per host, shared by a secret's write and a sign-in,
    // kept on disk beside the tokens file so a restart forgets none (`seal-pins.mjs`, `INT-HOST-SEAL-KEY`).
    const sealPins = m.sealPins ? m.sealPins.makeSealPins({ path: m.sealPins.sealPinsPath(tokensReal), fs, uid, platform: io.platform ?? process.platform, ...(random ? { random } : {}), log }) : new Map();
    const { makeAgentRequests } = await import("../agent-requests.mjs");
    const { makeHandledRequests } = await import("../handled-requests.mjs");
    const { makeRequestLimits } = await import("../request-limits.mjs");
    const { readRequestsToday } = await import("./requests-today.mjs");
    const requestLimits = redis ? makeRequestLimits({ redis, now }) : null;
    const handledRequests = redis ? makeHandledRequests({ redis, now }) : null;
    pageDeps.handledRequests = handledRequests;
    pageDeps.requestLimits = requestLimits;
    // Issue #1736: what agents' sessions sent for a person today, for Home and for Settings > Access.
    pageDeps.requestsToday = () => readRequestsToday({ people: pageDeps.people(), limits: requestLimits });
    const { makeAgentGoals } = await import("../agent-goals.mjs");
    const agentRequests = redis ? makeAgentRequests({ loadPageData: m.pages.loadPageData, pageDeps, readTokens, readOnly: () => Boolean(config.readOnly), handled: handledRequests, limits: requestLimits, projects: grantProjects, now, log }) : null;
    actionDeps = {
      // Issue #1736: a person's grant for an agent's session, judged off the tokens file as it is at each call, and its two actions' store.
      agentRequests,
      // Issue #1912: and the same grant for the goals a session proposes.
      agentGoals: redis ? makeAgentGoals({ redis, grantOf: agentRequests.grantOf, projects: grantProjects, now }) : null,
      requestGrants: {
        snapshot: () => m.tokens.readTokensSnapshot({ path: config.tokensPath, fs, uid }),
        projects: grantProjects,
        set: (ask) => m.tokens.setRequestGrant({ path: config.tokensPath, fs, uid, ...(random ? { random } : {}), ...ask }),
      },
      // Issue #1724: what an automation was before a change a person makes here (`confirmOne`).
      automationChanged: pageDeps.automationChanged ?? null,
      // Issue #1361: what the Spend pages, the split and the capacity read said before a change made here (`appliedBy`), and what
      // Outcomes, Runs and an automation's page did: a row of the triggers file may be another automation's now, or have a new name.
      forgetInsights: () => { pageDeps.insights.clear(); outcomesOf.clear(); },
      // `timeoutMs: null` (issue #843): the client's command bound decides alone, so a write that reached a Valkey which then
      // stopped answering fails with that client's error and its `valkeyMayStillRun`, not with a shorter timer's error that
      // read as "nothing was changed". `readDesired` is the confirm's own look, one command under one bound: the whole read
      // behind `read` is many, and on a Valkey that stopped answering each of them waits out its own.
      updates: { read: readUpdatesFacts, readDesired: () => m.updates.readDesired(redis), setDesired: (row) => m.updates.setDesired(redis, row, { timeoutMs: null }) },
      // Issue #849: "sign everyone out" stops every link not opened yet, host-minted and invitations alike.
      loginCodes: { clear: () => m.loginCodes.clearLoginCodes({ dir: codesDir, fs }) },
    modelRoles,
    modelPools,
    modelAgents,
    // Issue #1193: a resident's entry and the fleet chat's switch, a person's Confirm, the chat's card at most.
    residentEntries: m.residentPlans?.createResidentEntryActions({ paths: side.paths, fs, now, readHosts: () => m.readModel.readHosts({ url: side.paths.valkeyUrl, now, prune: false }), workerName: side.env?.PI_WORKER_NAME ?? null }) ?? null,
    // Issue #1193: starters, applied and undone by a person's Confirm; the fleet chat's card at most.
    starters: m.starterPlans?.createStarterActions({ paths: side.paths, env: side.env ?? {}, fs, now, readHosts: () => m.readModel.readHosts({ url: side.paths.valkeyUrl, now, prune: false }), workerName: side.env?.PI_WORKER_NAME ?? null }) ?? null,
    triggerEnvironment,
    mergeGrantMode,
    mergeFloor,
    mergePerson,
    weeks: fleet.weeks,
    fileForms,
    watch: fleet.watch,
    // Issue #1097: a dispatcher's pause and resume (dispatcher-actions.mjs).
    dispatchers: fleet.dispatchers,
    // Issue #1228: the stop every worker reads (merge-gate-actions.mjs).
    mergeGate: fleet.mergeGate,
    mainCheck: fleet.mainCheck,
    // Issue #1254: a person\'s changes to a roadmap (roadmap-actions.mjs).
    roadmap: fleet.roadmap,
    // Issue #1674: a person's changes to the goals (goals-actions.mjs).
    goals: fleet.goals,
    // Issue #1328: a project's views changed (project-view-actions.mjs), and one drawn small in the preview that makes it.
    projectViews: fleet.projectViews,
    // Issue #1329: the page a custom view names, read as anyone may open it, and what this console draws of one.
    readViewPage: (page, of) => m.viewPageFile.readViewPage(fleet, page, of),
    artifactSettings: pageDeps.artifactSettings,
    drawProjectView: (project, entry, { words, kept } = {}) => m.projectViewPages.drawProjectViewPreview(pageDeps, project, entry, { pages: m.pages.PAGES, words, kept }),
    // The same for a view the Assistant proposed, in its answer (chat-proposed-view.mjs), with the project's own proposals read.
    drawProposedView: (ask, { readOnly }) => m.chatProposedView.drawProposedView(pageDeps, ask, { pages: m.pages.PAGES, readOnly, projects: m.readModel.readProjects({ projectsPath: side.paths.projectsFile, fs })?.projects?.map((p) => p.id) ?? null }),
    // Issue #1358: a new task's ask, kept for a worker that serves its repository (new-task-actions.mjs), and what worked on an issue before (task-start-actions.mjs).
    newTask: fleet.newTask,
    work: fleet.work,
    taskDrafts: fleet.taskDrafts,
    taskPictures: fleet.taskPictures,
    sameTasks: fleet.sameTasks,
    todoTasks: fleet.todoTasks,
    partsDrafts: fleet.partsDrafts,
    planDrafts: fleet.planDrafts,
    stepsDrafts: { ...fleet.stepsDrafts, terms: () => stepsTermsOf(draftSettings()) },
    goalsDrafts: fleet.goalsDrafts,
    goalsAsked: fleet.goalsAsked,
    folderTasks: fleet.folderTasks,
    zeroTouch,
    sandboxes,
    answerer,
    knowledge,
    rm: m.readModel,
    plans: m.writePlans ?? null,
    paths: side.paths,
    env: side.env,
    // Issue #1876: a line of the deployment's `.env` that `env` leaves out, as the worker reads it.
    readHostEnv,
    // Issue #1605: the models a job runs on that names none, from the `.env` as it is now; null where that could not be read.
    modelsEnv: () => m.readModel.readModelsEnv({ env: side.env, deploymentDir: config.dir, platform: io.platform ?? process.platform, uid, fs }),
    // Issue #1136: where a job this console removes before it ran writes its job lifecycle feed lines (`writer` console):
    // this host's logs folder, the one `/api/lifecycle-feed` reads.
    lifecycleFeed: operatorLifecycleFeed({ logsDir: config.logsDir, env: side.env, writer: "console", now }),
    // Issue #1136: a resident's pause and resume, and the residents a fleet switch names: the triggers file's block, and the
    // worker's own reads and writes of the pause hash over the console's held client.
    residents: makeResidentsService({ triggersPath: side.paths.triggersPath, redis, fs, now }),
    // Issue #1192: the pins Overview shows, over the same held client.
    pins: makePinsService({ redis, now }),
    passed: redis ? makePassedService({ redis, readTokens, now }) : null,
    sitesOpened: redis ? makeSitesOpened({ redis, now }) : null,
    doneAsks: redis ? makeDoneAsks({ redis, now }) : null,
    // Issue #1699: how long the tasks at work take, of what a worker measured.
    taskTimes: redis ? makeTaskTimes({ redis }) : null,
    // Issue #1362: read again wherever an action asks, so a person's change of the limits counts at once.
    get grantsEnv() { return agentLimits(); },
    fleet,
    killSwitchPlanFn,
    ownQueueProblemFn,
    urlShown: m.connection?.urlShown,
    envelopeProblem: m.insights?.envelopeProblem,
    host: hostname(),
    // A retry's reserve reads the failed job's queue data (read-only); only the reserve reaches a page.
    readJobsData: m.jobData?.readJobsData,
    readCreditLogins: m.jobData?.readCreditLogins,
    // Every reserve estimate's zero-rated inputs, the worker's: the endpoint snapshot and the builtin catalog's costs.
    modelEndpoints: endpointSnapshotFn({ m, env: side.env, paths: side.paths, dir: config.dir, fs }),
    builtinModel: m.modelCatalog?.builtinModel,
    draftNeeds,
    draftSees,
    // Issue #1008: the hosts' published subscription status, so a reserve estimate can say a job on subscriptions alone holds nothing.
    readSubscriptionStatus: () => m.readModel.readSubscriptionStatusOf({ url: side.paths.valkeyUrl, now }),
      setup,
      // Issue #1293: the host operations (host-actions.mjs).
      hostRequests,
      // Issue #1293 (PR 5, INT-HOST-SEAL-KEY): a host's secret values, sealed to its key at the confirm, their private input
      // held in the one store above for the one session that typed it.
      privateInputs,
      // Issue #1362: what a person writes for every job of a machine is judged here with this console's own secrets too.
      redactSecrets: (text) => runLogRedactor(runLogSecrets({ dir: config.dir, env: { ...shellEnv, ...side.env }, fs }).values)(text),
      hostSecrets: hostRequests && privateInputs && m.hostSecrets ? m.hostSecrets.makeHostSecrets({
        hostRequests, privateInputs, now, pins: sealPins,
        readOnly: () => Boolean(config.readOnly),
        // The live receivers' published status, for the GitHub App's one webhook secret: null (not known) without Valkey.
        readReceivers: async () => (redis ? (await import("@edgehero/pi-dispatch/receiver-status")).readReceiverStatus(redis, { now, timeoutMs: 2_000 }) : null),
        // The session is still the operator it was: the setup grant's own check, without the grant.
        isAuthorized: (session) => {
          try {
            const file = readTokens()?.file;
            const current = file && sessions?.peek?.(session.id, file);
            return current?.role === "operator" && current.name === session.name;
          } catch { return false; }
        },
      }) : null,
      // Issue #1293 (PR 6b): a subscription connection's sign-in, sign-out, usage and trial on the host that owns it, and
      // which person started which sign-in session. Its seal key pins are the secrets' own, one per host for this process.
      hostAuth: hostRequests && m.hostAuth ? m.hostAuth.makeHostAuth({ hostRequests, now, pins: sealPins }) : null,
      // Issue #1265 (closes OQ-054): the GitHub App made from the browser, through `setup github --frames` on this host
      // under the setup grant, its key sealed to another host's key by the child that holds it (never by this process).
      githubAppRelay,
      githubApp: m.githubAppActions?.makeGithubAppActions({
        apps: githubAppRelay, hostRequests, privateInputs, now, isAuthorized: operatorStill,
        readOnly: () => Boolean(config.readOnly),
        selfHost: () => m.readModel.doctorSelfName?.(side.env) ?? null,
        // The console's own address on its local network, where it listens there: the form is served there too.
        lanAddress: () => lanAddressBound,
        // The seal key pins on disk, the secrets' and the sign-ins' own (`seal-pins.mjs`).
        pins: sealPins,
      }) ?? null,
      // Issue #1293 (PR 4): this console's own restart, where a service manager runs it (`PI_SERVICE_MANAGED=1`, set by
      // the shipped units): the serve below stops as a signal stops it and exits 75, which the unit restarts.
      consoleRestart,
      // Issue #1293 (PR 4): a console key's new value judged with this console's other settings, as the next start would
      // read them (`consoleConfig`): null where it would start, else a refusal that names no value.
      consoleEnvCheck: (key, value) => {
        const read = consoleEnv({ env: { ...shellEnv, [key]: undefined }, dir: config.dir, fs, platform: io.platform ?? process.platform, uid });
        const next = { ...read.env };
        if (value === null) delete next[key];
        else next[key] = value;
        const got = consoleConfig({ env: next, dir: config.dir, platform: io.platform ?? process.platform, tokensFilePath: m.tokens.tokensFilePath });
        return got?.refusal ? "with this console's other settings it would not start" : null;
      },
      // Issue #1361: the machines that are gone, and the fleet upgrade with its driver.
      goneMachines: makeGone(),
      counterRestore: redis && hostRequests && m.counterRestore ? m.counterRestore.makeCounterRestore({
        rm: m.readModel, paths: side.paths, env: side.env, hostRequests, now, triggersPath: side.paths.triggersPath, fs,
      }) : null,
      portfolioManager: redis && m.portfolioManager ? m.portfolioManager.makePortfolioManager({ rm: m.readModel, plans: m.writePlans, paths: side.paths, env: side.env, fs, now }) : null,
      fleetUpgrade: fleetUpgrade = redis && hostRequests && m.fleetUpgrade ? m.fleetUpgrade.makeFleetUpgradeService({
        redis, fleet, hostRequests, paths: side.paths, dir: config.dir, version: ownVersion, consoleRestart, readOnly: Boolean(config.readOnly), fs, now, log: (event, facts) => log(`console: ${event} ${JSON.stringify(facts)}`),
        self: () => m.readModel.doctorSelfName?.(side.env) ?? null,
        readRows: async () => { const read = await m.readModel.readHosts({ url: side.paths.valkeyUrl, now, prune: false }); return Array.isArray(read?.hosts) && !read.incomplete && !read.unreachable ? m.readModel.hostRowsOf(read.hosts) : null; },
        doctorOf: async (name) => { const read = await (await import("@edgehero/pi-dispatch/doctor-results")).readDoctorResults(redis, { names: [name], prune: false, now }); return read.hosts?.find((h) => h.name === name && h.unreadable !== true) ?? null; },
      }) : null,
      // PR 8: an Upgrade's words, this console's release and the versions the live hosts publish.
      upgradeFacts: async () => {
        const read = await m.readModel.readHosts({ url: side.paths.valkeyUrl, now, prune: false });
        return { consoleVersion: ownVersion, hosts: Array.isArray(read?.hosts) ? read.hosts.map((h) => ({ name: h?.name, version: h?.version })) : null };
      },
    };
    // Issue #1191: the console's side of the fleet chat, for its routes and its page: none without a Valkey client.
    // Issue #1292: with the pages' own reads and renderers (`pages`, `pageDeps`), so its section reads and the page in view
    // read what each page reads for the person's role, never a read of their own.
    const chat = redis ? makeChatService({ redis, fleetChat: () => fleetChatState({ residents: actionDeps.residents, now: now() }), deps: { rm: m.readModel, paths: side.paths, env: side.env, agentLimits, residents: actionDeps.residents, applies, pins: actionDeps.pins, lifecycleFeed: actionDeps.lifecycleFeed, audit, fleet, readOnly: () => Boolean(config.readOnly), starters: actionDeps.starters, plan: (action, body, { person, role, conv }) => m.consoleActions.planForCard({ actionDeps, config, now, fs, log, pageDeps, writePauseWindows: m.readModel.writePauseWindows }, action, body, { id: null, name: person, role }, { text: `fleet-chat:${conv}`, chat: conv }), heldModels: async () => (await import("../held-models.mjs")).readHeldModels({ deploymentDir: config.dir, env: shellEnv, paths: side.paths, fs }), pages: m.pages, pageDeps }, skill: () => readOperateSkill({ fs }), now, log }) : null;
    pageDeps.fleetChat = chat;
    // Issue #1762: the lines of Add a machine, and each machine's own password for Valkey.
    const { makeJoinLines } = await import("../join-lines.mjs");
    const { PROVIDER_KEY_NAMES } = await import("@edgehero/pi-dispatch/provider-key-names");
    joinLines = redis && typeof side.paths?.triggersPath === "string" ? makeJoinLines({
      redis, paths: side.paths, at: () => m.fleetChangesRead.valkeyAtOf({ readEnv: readHostEnv, self: () => m.readModel.doctorSelfName?.(side.env) ?? null }), hostSetup: () => setup?.granted?.() === true, readOnly: () => Boolean(config.readOnly),
      readEnv: readHostEnv, providers: () => Object.keys(PROVIDER_KEY_NAMES), hostRequests, pins: sealPins, fs, uid, now, ...(random ? { random } : {}), log: (event, facts) => log(`console: ${event} ${JSON.stringify(facts)}`),
    }) : null;
    actionDeps.joinLines = pageDeps.joinLines = joinLines;
    // Issue #1360: what a paid preview's reserve is judged against, so a run's page names the figure its preview will.
    if (typeof m.consoleActions?.reserveInputsLive === "function") pageDeps.reserveInputs = () => m.consoleActions.reserveInputsLive({ a: actionDeps, fs, now });
    // Issue #1193: a subscription's sign-in from the browser, on a console with host setup, by the worker's own entry.
    const setupLogins = setupEnabled ? (await import("../setup-login.mjs")).makeSetupLogins({
      cliPath: setupEntry.entry, deployment: config.dir, env: shellEnv,
      // Doctor there again, as its button asks it. Where the worker is not up yet, its own first run after its start says the same.
      signedIn: ({ person }) => void (async () => {
        const host = m.readModel.doctorSelfName?.(side.env) ?? null, by = person;
        if (host === null || !hostRequests) return;
        const plan = await hostRequests.askHost({ host, op: "doctor", phase: "plan", input: {}, by });
        if (plan?.state === "planned" && plan.digest) await hostRequests.askHost({ host, op: "doctor", phase: "apply", input: {}, expected: plan.digest, by });
      })().catch(() => log("doctor was not asked for after the sign-in")),
    }) : null;
    pageDeps.browserLogin = () => (setupLogins ? { host: side.env?.PI_WORKER_NAME ?? null } : null);
    // Issue #1762: the setup talk, its answers beside the triggers file, and what it has this machine do. A read-only console draws neither.
    if (!config.readOnly && typeof side.paths?.triggersPath === "string") {
      const { createSetupTalk, hearingHere } = await import("../setup-talk.mjs");
      const { makeTalkHost } = await import("../setup-talk-host.mjs");
      const { withRepositories } = await import("./setup-talk-actions.mjs");
      const { readSetupListen } = await import("@edgehero/pi-dispatch/setup-files");
      const { readHeldModels } = await import("../held-models.mjs");
      const talk = createSetupTalk({
        paths: side.paths, env: side.env ?? {}, fs, now, uid, log, ...(random ? { random } : {}),
        models: () => readHeldModels({ deploymentDir: config.dir, env: shellEnv, paths: side.paths, fs }),
        readHosts: () => m.readModel.readHosts({ url: side.paths.valkeyUrl, now, prune: false }), workerName: side.env?.PI_WORKER_NAME ?? null,
        hearing: () => hearingHere(readHostEnv, () => readSetupListen(config.dir, { fs })),
      });
      const talkHost = makeTalkHost({ hears: () => talk.hears(), made: (app, by) => { const said = talk.save(by, (t) => ({ ...t, place: { ...t.place, forge: "github", app } })); if (said.refusal) log(said.refusal); }, broker: setupBroker, apps: githubAppRelay, dir: config.dir, now, fs, log, renew: () => { if (restart.current()?.title === RESTART_TITLE && consoleRestart.managed()) consoleRestart.schedule(); }, connected: (forge, got, by) => { const said = talk.save(by, (t) => withRepositories(t, forge, got)); if (said.refusal) log(said.refusal); } });
      const hostName = () => m.readModel.doctorSelfName?.(side.env) ?? "this machine";
      actionDeps.setupTalk = { talk, host: talkHost, hostName };
      pageDeps.setupTalk = actionDeps.setupTalk;
    }
    // Issue #1193: the Starters pages read the starters the console's own starter actions know.
    // Issue #1324: each applied starter's state against the machines' published copies, and one applied starter's upgrade and
    // roll back as its own page draws them (a built-in one's reads no network).
    pageDeps.starters = async ({ name = null, hosts = [], role = null } = {}) => {
      const view = actionDeps.starters?.galleryView?.({ hosts }) ?? null;
      if (view === null || typeof name !== "string" || !view.applied.some((a) => a.name === name)) return view;
      return { ...view, appliedView: (await actionDeps.starters.appliedView?.(name, { hosts, role })) ?? null };
    };
    server = m.server.createConsoleServer({
      writes,
      config,
      fs,
      now,
      random,
      audit,
      sessions,
      devices,
      cookies: m.sessions.readDeviceCookie ? { ...m.sessions, readDeviceCookie: (name, header) => m.sessions.readDeviceCookie(name, header), readDeviceCookies: (name, header) => m.sessions.readDeviceCookies(name, header) } : m.sessions,
      tickets: m.confirm.makeConfirmTickets(withRandom({ now })),
      limiter: makeLoginLimiter({ now }),
      log,
      readTokens,
      findToken: m.tokens.findToken,
      // Issue #1191: the fleet chat's own token (a worker-written entry) and its service: none without a Valkey client.
      findWorkerToken: m.tokens.findWorkerToken,
      chat,
      setupLogins,
      keptTokens: m.tokens.keptTokens,
      cameIn: (name) => m.loginCodes.forgetEndedInvitations?.({ dir: codesDir, name, fs, now }),
      consumeLoginCode: (code) => m.loginCodes.consumeLoginCode({ dir: codesDir, code, fs, now }),
      lookAtInvitation: (code) => m.loginCodes.lookAtInvitation({ dir: codesDir, code, fs, now }),
      writePauseWindows: m.readModel.writePauseWindows,
      // What the action table writes with (issue #642, `actions.mjs`): the read model's funnels and the pi-free planners
      // the tools use, over the paths and env the read side resolved, so a console write lands in the files and queues
      // the service reads, refused in the tools' own words.
      actionDeps,
      pages: m.pages,
      pageDeps,
      hub,
      stateOf: m.live.stateOf,
      gateway,
      consoleOrigin: () => { const read = gatewayRegistry(); return read.refusal ? false : read.config?.consoleOrigin ?? null; },
      // Issue #845: the banner every page draws when this console needs a restart, for every role.
      // Issue #1293 (PR 4): with whether this console can restart itself, for the banner's button.
      restartNotice: () => { const notice = restart.current(); return notice ? { ...notice, managed: consoleRestart.managed() } : notice; },
      // Issue #882: sign in by approving a window on this host's desktop, where it can show one (approve-dialog.mjs). `io.dialogRunner` is the
      // test seam: a test never shows a real window.
      approvals: makeApprovals({ runner: io.dialogRunner ?? dialogRunnerFor({ platform: io.platform ?? process.platform, env: shellEnv }), now, onSettle: m.server.approvalSettled(audit, log) }),
    });
    const bound = await listenOn(server, config.listen, { fs, uid });
    if (bound.refusal) throw new Refusal(bound.refusal);
    // The start is audited like any other event; a log that cannot be written refuses the start, since every write
    // the console could then make would be refused anyway.
    try {
      audit.append({ actor: { name: "shell", role: "shell", session: null }, action: "serve-started", target: config.listen.kind === "unix" ? config.listen.path : `${config.listen.host}:${bound.address.port}`, outcome: "ok" });
    } catch (e) {
      throw new Refusal(`the console audit log cannot be written (${e?.code ?? "error"}: ${e?.message ?? ""}); fix it before serving`);
    }
    // Issue #882 (review): an enrolled origin is the one address a browser may sign in from, so it is the one printed.
    const enrolled = gatewayEnrollment.config?.consoleOrigin ?? null;
    if (enrolled !== null) {
      io.out(`pi-dispatch console on ${enrolled}/ (its address in sandbox-gateways.json; it listens on ${config.listen.kind === "tcp" ? `${config.listen.host.includes(":") ? `[${config.listen.host}]` : config.listen.host}:${bound.address.port}` : `unix socket ${config.listen.path}`})`);
    } else if (config.listen.kind === "tcp") {
      const port = bound.address.port;
      io.out(`pi-dispatch console on ${listenUrl(config.listen, port)}`);
      io.out(`from another machine: ssh -L ${port}:${config.listen.host.includes(":") ? `[${config.listen.host}]` : config.listen.host}:${port} <this host>, then open http://${CONSOLE_HOSTNAME}:${port}/`);
    } else {
      io.out(`pi-dispatch console on unix socket ${config.listen.path}`);
      io.out(`from another machine: ssh -L 4790:${config.listen.path} <this host>, then open http://${CONSOLE_HOSTNAME}:4790/`);
    }
    // How to get in, never a token: the commands that make one (issue #737). A unix socket's link needs the tunnel's
    // local port, which only the operator knows. Issue #882: `link` prints a code to type as well, so it leads.
    io.out(`sign in: pi-dispatch-console link --name <you>${config.listen.kind === "tcp" ? "" : " --port <your tunnel's local port>"} prints a one-time link and a code to type; or paste a token (pi-dispatch-console token add --name <you> --role operator makes one)`);
    if (config.readOnly) io.out("read-only: every change is refused (PI_CONSOLE_READ_ONLY=1)");
    // Issue #882: the opt-in listener on the local network, as pi-dispatch.local (lan.mjs). The loopback listener above is unchanged. Each step
    // that cannot happen is said and the console carries on without it: no address, no port, no tool to announce the name.
    if (config.lan?.on) {
      const platform = io.platform ?? process.platform;
      const address = (io.lanAddress ?? lanAddressOf)();
      if (address === null) {
        io.err("pi-dispatch-console: PI_CONSOLE_LAN=1, but this host has no address on a local network, so the console answers on this host only");
      } else {
        const loopbackPort = config.listen.kind === "tcp" ? bound.address.port : 4790;
        for (const at of lanBindsFor({ platform, address, port: config.lan.port, loopbackPort })) {
          const candidate = server.lanListener();
          const ok = await new Promise((resolve) => {
            candidate.once("error", () => resolve(false));
            candidate.listen(at.port, at.host, () => resolve(true));
          });
          if (ok) {
            lanServer = candidate;
            lanBound = at;
            lanAddressBound = address;
            break;
          }
        }
        if (lanServer === null) {
          io.err(`pi-dispatch-console: PI_CONSOLE_LAN=1, but no port could be bound on ${address}; the console answers on this host only`);
        } else {
          // Its own names on that listener: the announced one and the address a person may type instead. Nothing else is added.
          config.allowedHosts.push(LAN_HOSTNAME, address);
          io.out(`on your local network: ${lanUrlOf(lanBound.port)} (plain HTTP: every device on the network reaches the sign-in page, and no browser is remembered there)`);
          const command = announceCommandFor({ platform, env: shellEnv, address, port: lanBound.port });
          if (command.refusal) io.err(`pi-dispatch-console: ${command.refusal}; on the network, open http://${address}${lanBound.port === 80 ? "" : `:${lanBound.port}`}/ instead`);
          else announcer = (io.superviseAnnouncer ?? superviseAnnouncer)({ command, log: (line) => io.err(line) });
        }
      }
    }
    // Issue #1572: a week starts and ends in this console's time zone, which the worker that closes one reads. A read-only console says none.
    if (!config.readOnly && typeof fleet.weeks?.sayZone === "function") stopZone = m.weekView?.sayZoneOnce(fleet.weeks) ?? stopZone;
    if (io.onListening) io.onListening(server);
    const restarting = await Promise.race([(io.until ?? untilSignal()).then(() => false), restartRequested]);
    servedUntilStopped = true;
    return restarting === true ? EXIT_CONSOLE_RESTART : 0;
  } finally {
    // The streams first, so closing the server is not held open by them; then the listener, the reader, the copy.
    const stop = async () => {
      // The confirms in flight FIRST, before anything they answer or write through is closed: on a Valkey that answers
      // none of them is cut, and on one that does not each ends by its own bound. No confirm joins them while this
      // waits or after it: one that arrives from here on is refused before it sends anything (`writes.stop`).
      writes.stop();
      await writes.idle();
      announcer?.stop();
      stopZone?.();
      if (lanServer?.listening) {
        await new Promise((resolve) => {
          lanServer.close(() => resolve());
          lanServer.closeAllConnections?.();
        });
      }
      await fleetUpgrade?.close();
      joinLines?.close();
      restart?.close();
      setup?.close();
      privateInputs?.close();
      setupBroker?.close();
      await gateway?.close();
      hub?.close();
      if (server?.listening) {
        await new Promise((resolve) => {
          server.close(() => resolve());
          server.closeAllConnections?.();
        });
      }
      try {
        await fleet?.dispose();
      } catch {
        // best-effort teardown
      }
      try {
        redis?.disconnect?.();
      } catch {
        // the copy is best effort, its client too
      }
    };
    // ON A DEADLINE (issue #842), and the lock released whatever became of the rest. Two of these steps wait on Valkey
    // (the gateway's revokes, the reader's queues), and on one that stopped answering the stop waited until it woke or
    // the service manager killed the process, which left the lock behind: the next start takes over a lock whose pid
    // is dead, and is refused when that pid has been reused since (lock.mjs). The reader's close has a bound of its
    // own now; this one is over all the steps, the wait for the confirms in flight included, for one that has none or
    // outlives its own. Shorter than every stop
    // window the service managers give (Windows 15 s, systemd and launchd 30 s), so the lock is gone before any kills.
    const deadlineMs = Number.isSafeInteger(io.stopDeadlineMs) && io.stopDeadlineMs > 0 ? io.stopDeadlineMs : STOP_DEADLINE_MS;
    let timer;
    try {
      const finished = await Promise.race([
        stop().then(() => true, (e) => {
          io.err(`pi-dispatch-console: the stop met an error (${e?.code ?? e?.name ?? "error"}); stopping anyway`);
          return true;
        }),
        new Promise((resolve) => {
          timer = setTimeout(resolve, deadlineMs, false);
        }),
      ]);
      if (!finished) io.err(`pi-dispatch-console: the stop did not finish within ${deadlineMs / 1000} seconds (something it closes did not answer); stopping anyway`);
    } finally {
      clearTimeout(timer);
      // A confirm still open now is about to be cut: its audit row says so (a file append, which waits for nobody).
      const cut = writes.abandon();
      if (cut > 0) io.err(`pi-dispatch-console: stopped with ${cut} ${cut === 1 ? "change" : "changes"} still unanswered; the audit log says each may or may not have been made`);
      m.connection?.useValkeyContext?.(null);
      lock.release();
    }
  }
}

/**
 * How long a stop of `serve` may take in all (issue #842) before the lock is released and the process is let go.
 */
export const STOP_DEADLINE_MS = 10_000;

/**
 * Whether `serve` ran until it was told to stop, for the program's last lines below: a module's own state, since the
 * exit code alone does not say which command ran.
 */
let servedUntilStopped = false;

/** True when this module is the program being run (directly, or through the npm bin symlink). */
function isMain() {
  if (!process.argv[1]) return false;
  try {
    return realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url));
  } catch {
    return false;
  }
}

if (isMain()) {
  runCli(process.argv.slice(2)).then((code) => {
    process.exitCode = code;
    // A console that served and was stopped EXITS (issue #842), as the gateway and the receiver do: what may still be
    // open by then is a page in flight's one-shot queue or a close Valkey never answered, and neither may hold the
    // process past its stop until the service manager kills it. No confirm is cut by it: `serve` returns only once
    // every confirm in flight has answered, or has its outcome row at the stop's deadline. Here and not in `runCli`, which tests call in their own
    // process; and only after `serve`, since every other command ends by itself once its output is written.
    if (servedUntilStopped) process.exit(code);
  });
}
