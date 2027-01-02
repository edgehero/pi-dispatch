import { spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import { mkdirSync, readdirSync, readFileSync, rmSync, statSync } from "node:fs";
import { join } from "node:path";
import { DOCKER_NEVER_STARTED_EXITS } from "./backends.mjs";
import { folderTaskOfJob } from "./local-item.mjs";
import { CONTAINER_GLOBAL_PI_DIR, CONTAINER_HOME, memoryBytesOfArgs } from "./container-spec.mjs";
import { layoutFor } from "./job-layout.mjs";
import { cpuCeilingCenti, cpuRangeRefusal, DEFAULT_JOB_SIZE } from "./job-size.mjs";
import { assertJobEnvArgv, buildDockerRunArgs, CONTAINER_SESSION_FILE, insideDir, jobClientEnv, jobEnvArgs } from "./docker-run.mjs";
import { configError } from "./config.mjs";
import { DEFAULT_EGRESS_PROXY, boundedSpawn, createJobNetwork, detachProxy, egressEnv, networkNameFor, removeJobNetwork } from "./egress.mjs";
import { NO_LISTS, hasAnySite, hasLists, sameLists, withoutAnySite, withoutRelayed } from "./egress-lists.mjs";
import { REATTACH_STEP_MS, changeGrant, detachStayed, grantOnAttach, grantsHoldAt, reattachProxy, removeGrantsOf, runWithInput, wantedGrant } from "./endpoint-grants.mjs";
import { buildContainerEnvAndSource } from "./env-allowlist.mjs";
import { roleModelOf } from "./job-providers.mjs";
import { AGENT_TOLD_MS, holderOfJob, signInSecrets, startHolder } from "./agent-holder.mjs";
import { jobCredentials } from "./job-credentials.mjs";
import { requestForgeOf } from "./request-fields.mjs";
import { spentLine, spentOf } from "./run-spent.mjs";
import { answeredWait, authenticExitLines, providerMessageOf, waitingLine } from "./run-history.mjs";
import { extensionsNotHere, leavesOut, leftOutOf, rebuildLoaded } from "./loaded-record.mjs";
import { withCanaryPath } from "./package-canary.mjs";
import { parsePackageCanary } from "./package-canary-record.mjs";
import { EXCLUDABLE_TOOL_NAMES } from "./triggers.mjs";
import { asksWithNoSession, resolveJobImage } from "./image-preflight.mjs";
import { LIVE_FILE_NAME, stageLiveFile } from "./live-transcript.mjs";
import { steerTargetOf } from "./inbox-relay.mjs";
import { InfraRetry } from "./processor.mjs";
import { makeRedactor, secretValuesOf, secretFileRedactionValues, makeOutputRedactor, redactCutEnd } from "./redact-secrets.mjs";
import { makeSteerAck } from "./steer-ack.mjs";
import { keyFrame } from "./steer-framing.mjs";
import { makeStderrTranscript } from "./stderr-transcript.mjs";
import { ACTIVITY_POLL_MS, makeActivityBackstop, parseActivityCounters, readActivityFile } from "./job-limits.mjs";
import { CREDENTIAL_STOP_BEFORE_MS, makeCredentialRefresher, makeCredentialsDir, removeCredentialsDir } from "./credential-refresh.mjs";
import { makeAnswerDir, removeAnswerDir, writeAnswerFile } from "./question-pause-files.mjs";
import { stageSecretFiles, removeSecretFiles, SECRET_FILES_SUBDIR, SECRET_FILES_DIR_SUFFIX } from "./secret-files.mjs";
import { checkSecretFileSources } from "./secret-files-placement.mjs";
import { AUTH_RENEWABLE_MIN_RUNWAY_MS } from "./auth-connections.mjs";
import { mcpGrantEnds } from "./mcp-grants.mjs";
import { RELAY_PROVIDERS } from "./model-relay-contract.mjs";
import { forwardedInto, openRelayGrant, relayPlan } from "./model-relay-job.mjs";
import { PROTECTED_CHANGE_GATE } from "./protected-paths.mjs";
import { loginPackagesOf, needsLogin } from "./job-logins.mjs";

/** A run nothing counts (issue #1023): what an attempt reports through when no `containerActivity` was handed in. */
const NOT_COUNTED = Object.freeze({ started() {}, ended() {} });

/**
 * How long the CLI child (`docker run`, `podman run`, a sandbox's exec) may stay after the job's abort before this side
 * kills it with SIGKILL (issue #1104). The abort's stop is `docker stop -t 5`, SIGTERM then SIGKILL five seconds later,
 * so a runtime that answers ends the container and with it the child inside this; the 5 s on top is for a runtime that
 * is slow, not for a container that is stubborn. A child still there after it is waiting on a runtime that stopped
 * answering (issue #1104: a `docker run` lived 28 hours on a wedged daemon), and only killing it ends the attempt
 * inside the worker: the credential renewals, the activity backstop, the relay and the live publisher all stop at the
 * child's `close`. THE ORDER OF THE BOUNDS, pinned by a test: this, plus the close path's live finish (3 s plus 5 s at
 * most) and the two bounded teardown steps below, ends before index.mjs's `ABORT_GRACE_MS`, so the result that says the
 * child was killed is the one the processor classifies; and that grace ends 5 s before the worker's shutdown bound
 * (`CONSUMER_SHUTDOWN_MS`, the units' `TimeoutStopSec=30` and `ExitTimeOut` 30), so a shutdown during a wedge ends
 * through this path before the service manager's SIGKILL.
 *
 * Killing the client does not stop the container: a runtime that answers again later may still start it. So a killed
 * client is never a container known to be gone, and the processor keeps the job's host budget hold as an orphan, which
 * the budget's sweep removes once the runtime answers (host-budget.mjs `sweep`).
 */
export const RUN_CLIENT_KILL_MS = 10_000;
/** The most of an unfinished stdout line that is held for a wait's signed line (issue #1567); the runner writes none near it. */
const WAITING_LINE_MAX = 256 * 1024;
/** The runner's own lines a run's start is read by (issue #1864), up to the word each event is told by. Its writer puts `event` first. */
const METER_LINE = '{"event":"usage_meter"', ASKED_LINE = '{"event":"model_asked"', WATCH_LINE = '{"event":"activity_watch"', EXIT_LINE = '{"event":"exit"';
/** How much of a start is held to find them in. Nothing a start writes comes near it, and more is taken for a run that works. */
const START_TEXT_MAX = 256 * 1024;

/**
 * The bound on each runtime step of the teardown after a killed client (issue #1104): the job network's detach and
 * removal. The runtime that did not stop the container will not answer those either, and an unbounded step would hold
 * the attempt in its `finally` for as long as it is wedged. A step killed by this bound leaves the network, which the
 * boot reaper removes, as a failed teardown always has.
 */
export const TEARDOWN_STEP_AFTER_KILL_MS = 2_500;

/**
 * The real `runContainer` the processor injects. Launches one job container and returns
 * `{ code, aborted, turns, tokens, session, usage, context, exitReason, resources?, exitOomKilled?, memoryLimit?, progress? }`, where `aborted` records whether the WORKER initiated the stop (docker stop on
 * the 30-min timeout or graceful shutdown), which the processor classifies as POLICY (no retry) per
 * INT-RUNNER-EXIT-CODE-PROTOCOL. The numeric `code` alone cannot say this: a worker SIGKILL and a
 * kernel OOM both surface as 137, so the abort FLAG -- not the code -- is the discriminator.
 *
 * `spawn` (not execFile) because a non-zero exit is NORMAL here: exit 1 (infra) and 2 (policy) are
 * expected outcomes, not errors to reject on. The exit code comes from the `close` event.
 *
 * The container is stopped on abort by the worker wiring (index.mjs onAbort -> docker stop), which
 * causes `docker run` to exit and this promise to resolve. Here: if the signal is ALREADY aborted at entry
 * (the 30-min timeout fired during a slow prepare), do not start a container at all; and once it has
 * aborted, a CLI child still there after `clientKillMs` is killed (issue #1104, `RUN_CLIENT_KILL_MS`), and the
 * result says so with `clientKilled: true` and `started` (`true`, `false` or `null`, at the close handler).
 * `egressProxy` (issue #1147, `watchJobEgress`): `{ reattached, lost?, unread? }` when the job's egress check put the
 * proxy back or granted it again, found it off and could not put it back, or could not read it; absent otherwise.
 *
 * Output is streamed to `onOutput` (default: the worker's stdout) so the operator watches the agent
 * work on their own machine -- the natural local UX. When raw capture is enabled
 * (`PI_CAPTURE_JOB_LOGS`), the same output is tee'd to a host-only, gitignored `logs/<jobId>.log`
 * that is never mounted into the container and may contain agent-echoed issue text (PII). The
 * worker's event log and the `.json` status record stay id-only.
 */
/** The floor as it can be read now, none where it cannot. */
const floorOf = (read) => {
	try { return read(); } catch { return []; }
};

export function makeRunContainer({
	image, // the DEPLOYMENT default (PI_JOB_IMAGE); a trigger's own run.image overrides it per job
	hostEnv = process.env,
	onOutput = (c) => process.stdout.write(c),
	openJobLog = () => ({ write() {}, close: async () => ({ turns: null, tokens: null, session: null, usage: null, context: null, exitReason: null }) }),
	spawnFn = spawn,
	globalPiDir = null, // REQ-GLOBAL-PI-OVERLAY: operator's global pi overlay dir, mounted :ro; null = off
	allowGlobalExtensions = true, // REQ-GLOBAL-PI-OVERLAY: the staged overlay's extensions load unless PI_GLOBAL_ALLOW_EXTENSIONS=0
	// REQ-GLOBAL-PI-OVERLAY: container paths of the operator-staged packages. An array, or a RESOLVER called
	// once per job (issue #102): the wired worker passes a resolver so a re-stage lands on the next job with
	// no restart, while the array form stays valid for every caller that has a fixed set.
	// Issue #800: a resolver may carry `rowOf(path)`, the `{ name, version }` its last read holds for a path, which names
	// the runner's positional rows, and `stageRead()`, false when this read could not say what is staged. On the resolver,
	// not a second option, because every venue passes this one function through untouched, and a second option could reach a
	// venue without it and record a job's packages with no names.
	packagePaths = [],
	// Issue #800: the names in `<overlay>/extensions`, which an overlay name on the exit line has to be one of. A seam for
	// the tests. A folder that cannot be read holds nothing the worker can vouch for, so a name then reads as invalid.
	readOverlayExtensions = (dir) => readdirSync(dir),
	// Issue #1311: where this worker keeps the model relay's folders and the port the relay answers on, `{ cwd, port }`. The call's own
	// `modelRelay`, `{ mode }`, says whether this attempt uses it: the processor's answer, asked before anything was spent.
	modelRelayHost = null,
	openRelay = openRelayGrant, // a seam for the tests
	forwardEnv = [],
	authFromPi = false, // fall back to ~/.pi/agent/auth.json for the provider key when the env has none
	forgeHosts = {}, // per-forge self-hosted instance URLs, so a forge CLI in the container talks to the right one
	egress = false, // REQ-EGRESS-ALLOWLIST: put this job on its own --internal network behind the allowlist proxy
	egressProxy, // the proxy component attached to that network; undefined = egress.mjs's default name
	// Issue #918: THIS runtime's grant folder in the deployment folder (`egress-grants/local` or `.../podman`), mounted
	// read-only into its proxy. Null leaves private endpoints out: no grant is written, no stale one cleared.
	grantsDir = null,
	grantFs, // a seam for the tests; endpoint-grants.mjs's own fs by default
	// Issue #1416: what the wiring knows of this job's own egress lists and of the proxy that holds them (job-egress.mjs
	// `makeJobEgress`): `{ listsOf(job, before), held({ spawnFn, bin, proxy }), opened({ ... }) }`. Null: a job has everyone's
	// lists and nothing it was refused is tied to it, as before.
	jobEgress = null,
	// Issue #1315: the deployment's own protected paths (`mergeFloor`) as the triggers file holds them, for a job that may propose a change
	// to a protected file. Unread is none: the runner then takes no patch of one, and the worker judges every patch by its own read.
	mergeFloor = () => [],
	// Issue #345: the exits this runtime spells "never started", after which the cidfile says whether a container was
	// created anyway; and the host fs the cidfile is read and removed through. Seams for the tests.
	neverStartedExits = DOCKER_NEVER_STARTED_EXITS,
	// Issue #1021: `statSync` too, the create's time read off the same file (`watchCreated`).
	fs = { readFileSync, rmSync, statSync },
	detachedCheck = {}, // the clock and bounds `stopDetached` takes, a seam so a test does not wait out a real 10 s
	createdCheck = {}, // issue #1021: the clock, timers and step `watchCreated` takes (the clock times the first output too)
	egressCheck = {}, // issue #1147: the clock, timers and interval `watchJobEgress` takes, a seam so a test fires its checks by hand
	// Issue #354: the runtime's CLI and its argv builder, a PAIR. Every spawn below names `bin` -- the run, the job
	// network's create and teardown, the detached check -- so a podman venue cannot run its container under one binary
	// and look for it (or remove its network) under another. The defaults are the local venue's, byte-identical.
	bin = "docker",
	buildArgs = buildDockerRunArgs,
	// Issue #1114: the third of the set, `(env) => spawn env`, the environment the run's CLI child is spawned with, which
	// holds each credential's value for the bare `-e NAME` the builder emitted (`jobClientEnv`). The local and podman
	// venues use it; null (openshell, whose exec carries no bare name) spawns exactly as before, with no `env`, and is what
	// any venue whose argv is not a `docker run` or `podman run` one passes: with a client env set, the argv's env flags
	// must be the job's exactly (`assertJobEnvArgv`), so an argv with none is refused. Its base
	// is this PROCESS's environment, which the child inherited whole before, and not `hostEnv`: that is what the job's env
	// is built from, and a caller may narrow it to a credential (the canary replay does), which must not take PATH or
	// DOCKER_HOST away from the CLI.
	clientEnv = jobClientEnv,
	// Issue #452, gate round 4: `(job) => runtime | undefined`, the runtime THIS job was ADMITTED on (recorded per job),
	// handed to the teardown's detach gate so the teardown never reads the daemon again; `undefined` falls back to a read.
	// `log` names a teardown the gate refused, which leaves the job's network for the boot reaper.
	teardownRuntime = null,
	log = () => {},
	// Issue #545: the per-job exit-line key, 32 random bytes as hex. A seam so a test can name the key it verifies with.
	mintExitKey = () => randomBytes(32).toString("hex"),
	// Issue #596: called when the runtime refused this job's `--cpus` as above its CPU count (`cpu_ceiling_stale`), so
	// the wiring drops the cached runtime facts the ceiling came from and the next pickup reads them again. The local
	// venue's is the job-user resolver's `invalidate`; a no-op elsewhere (Podman accepts any `--cpus`, measured).
	onCpuCeilingStale = () => {},
	// Issue #643: `({ file, jobId, redact, job }) => { start, finish, progressSummary? } | null`, the live transcript
	// publisher's opener (live-transcript.mjs `makeLiveTranscriptOpener`), which since issue #644 also reads run progress.
	// Null publishes nothing: a deployment with PI_LIVE_TRANSCRIPTS=0 and PI_RUN_PROGRESS=0, one without a Valkey client,
	// and every caller that predates the feature.
	openLiveTranscript = null,
	// Issue #645: stages the live transcript file for a `run.recover` job the preparer staged none for (both live switches
	// off). A seam so a test can refuse it.
	stageLive = stageLiveFile,
	// Issue #645: the bound on each step of stopping a container whose unpause never took.
	checkpointStopTimeoutMs = 15_000,
	// Issue #1104: how long after the abort the CLI child may stay before it is killed (`RUN_CLIENT_KILL_MS`), and the
	// bound on each runtime step of the teardown after that kill. Seams so a test does not wait out the real bounds.
	clientKillMs = RUN_CLIENT_KILL_MS,
	// Issue #1567: how long a container whose thaw nobody confirmed has to say that it read its answer. It looks every quarter of a second.
	answerReadMs = 5_000,
	teardownStepMs = TEARDOWN_STEP_AFTER_KILL_MS,
	// Issue #646: `({ runId, jobId, inboxDir, targetKey, ref, forge }) => relay`, the inbox relay's opener (inbox-relay.mjs
	// `makeInboxRelay`, bound in start.mjs to the worker's Valkey client and host name). Null arms no job: a steer job is
	// then run without steering and its record says `steerSkipped: "no-transcript"`, never a silent no-op. Issue #686: a
	// stdin-steered attempt opens it with `inboxDir: null` and `frames: { exitKey, macRunId }`, then `attach`es the pipe.
	openInboxRelay = null,
	// Issue #1603: opens the teller of what this attempt spends (run-spent.mjs), or null where no page would read it.
	openRunSpent = null,
	// Issue #646: the host fs the inbox directory is made and removed through. A seam for the tests.
	inboxFs = { mkdirSync, rmSync },
	// Issue #683: the venue's file layout (job-layout.mjs). `mounts` for every binding venue, byte-identical to before;
	// `sandbox` for a copying one (`openshell`), which moves the session file and the staged packages' container paths
	// under /sandbox and writes PI_JOB_LAYOUT.
	layout = "mounts",
	// Issue #683: the container's memory bound in bytes, given the argv and the options it was built from. Both binding
	// builders spell it `--memory=`, so the default reads the argv; a venue whose argv carries no such flag (an `exec`
	// into a sandbox sized at create) says it from the job's size instead.
	memoryLimitOf = (args) => memoryBytesOfArgs(args),
	// Issue #683: a copying venue's own steps around the CLI child, each awaited. `stageRun({ args, opts })` runs after the
	// argv is built and before the spawn (the venue's create, policy read-back and upload); a throw there is
	// `container-never-started`, refunded and retried, since nothing ran. `collectRun(result)` runs once the child has
	// closed (the download), and returns the result to resolve with. `teardownRun()` runs in the `finally`, on every
	// path a `stageRun` was begun on (the delete). Each is handed THIS attempt's build options (`opts`, the name among
	// them), so a venue running several jobs at once acts on its own sandbox only. Absent, a binding venue's run is
	// exactly what it was.
	stageRun = null,
	collectRun = null,
	teardownRun = null,
	// Issue #686: how this venue's session file reaches the host while the job runs. `file` for every binding venue (the
	// live tail reads the bind-mounted file, byte-identical to before); `stdio` for a copying one (`openshell`), whose
	// runner mirrors the file's lines over the CLI's stderr as records signed with the exit key, which this side
	// verifies and pushes into the same publisher (stderr-transcript.mjs). A CONSTRUCTION option, the venue's own
	// statement beside `layout`, rather than read off the call bag's `binds`: `binds` reaches a steer job only (the
	// registry adds it for that one question), while every job of a copying venue needs this answer, and a venue that
	// copies but cannot mirror (none today) is then named for what it is (`venue-copies`) instead of guessed from a flag.
	transcript = "file",
	// Issue #686: the stderr demux's factory (stderr-transcript.mjs). A seam so a test can make it fail.
	makeDemux = makeStderrTranscript,
	// Issue #888: the activity backstop's seams. Its clock is this worker's (the counters carry no time), its timer reads
	// the counters every ACTIVITY_POLL_MS, and `readActivity(dir)` is the file channel's guarded read.
	activityClock = () => Date.now(),
	activityTimers = { setInterval, clearInterval },
	activityPollMs = ACTIVITY_POLL_MS,
	readActivity = readActivityFile,
	// A failed drop must never silently downgrade a short subscription lease to the legacy wall clock.
	makeCredentialDirectory = makeCredentialsDir,
	// Review round 1, M1: how long a stdin-steered attempt's pipe stays open after an exit-shaped line that does not verify.
	stdinExitGraceMs = 5_000,
	// Issue #686 part 3, review round 2 of #714: `({ opts, aborted }) => boolean`, a binding venue whose box OUTLIVES its CLI
	// child (`openshell-bind`: the sandbox stays after the exec, and a process the agent left behind can still write the
	// bound host tree). Awaited once the child has closed and BEFORE the transcript's final read and the sink's close, so
	// the last lines and the processor's reads both see a tree nothing writes any more. `false` (not confirmed gone) puts
	// `lingering: true` on the result, which the processor reads (no exit checkpoint; the named result where a retry
	// would be wrong). Absent, every venue's run is exactly what it was.
	settleRun = null,
	// Issue #704 part 3: this venue hands a project secret bundle's plain variables to the runner by FILE (the job
	// directory's bundle-env.json, which its `stageRun` writes), so an attempt with plain bundle variables gets
	// PI_BUNDLE_ENV=1. A construction option, the venue's own statement like `transcript`: every binding venue passes
	// them as env and leaves it off, so its env is byte-identical.
	bundleEnvFile = false,
	secretFilesBackend = null,
	stageFiles = stageSecretFiles,
	removeFiles = removeSecretFiles,
	// Issue #730: this venue's connections are mediated by a broker that must read the caller's memory (OpenShell), so
	// every attempt gets PI_RUNNER_OBSERVABLE=1 and its key holders start from the readable node. Every other venue
	// leaves it off and its env is byte-identical.
	observableRunner = false,
	// Issue #1023: the worker's one count of the job containers it is starting and running (container-activity.mjs),
	// which the sandbox retention sweep reads so that it waits for a start and takes small passes beside a run. Every
	// venue's run function is handed the SAME object (start.mjs), and each run reports through it: it enters as the run
	// begins, says started at the container's first output or at its CLI child's end, and ends on every exit. Null (every
	// caller that predates it, every test that passes none) counts nothing, and the function returned is the attempt
	// itself, unwrapped. Named apart from the `activity*` seams above, which are a job's own activity counters (issue #888).
	containerActivity = null,
}) {
	// Refused at construction rather than written into a job's env: a guessed layout reads nothing.
	const paths = layoutFor(layout);
	// async so a synchronous throw (e.g. buildContainerEnv on an unconfigured provider) surfaces as
	// a rejection, uniformly awaitable by the processor and by tests.
	// `relabel` (issue #355) is the processor's, off the same job-user answer as `user`: true where the daemon confines
	// containers with SELinux, so the worker's own per-job mounts carry `:Z`. Defaults off, so a caller that predates it
	// builds exactly the argv it always did.
	// `modelEndpoints` (issue #503) is the pickup's endpoint snapshot, the one the free credential gate decided on, so a
	// keyless provider's PI_DISPATCH_KEYLESS is written from the same declaration and never from a second read.
	// `exitAuth` (issue #545) is the processor's, off the image preflight: true when the job image declares `exitAuth`, so
	// its runner reads a key from stdin and signs its exit line with it. Defaults off, so a caller that predates it, and
	// every image that does not declare it, runs exactly as before and is read exactly as before.
	// `size` (issue #596) is the job's `{ memMiB, cpuCenti, source }`, resolved at pickup from the limits snapshot and
	// handed here as an argument, never through `job.data`; absent, the built-in 4g and 2. `hostCpus` is the runtime's own
	// CPU count from the job user's facts read, which sets the `--cpus` ceiling; null leaves `--cpus` off (fails open, and
	// says so in `cpu_ceiling_unknown`). `cpuBudgetCenti` (phase 2) is the host's CPU budget at pickup, which replaces that
	// ceiling while it is in force (`cpuCeilingCenti`).
	// `unenforced` (issue #596) is the size flags this runtime said it drops (`unenforcedSizeFlags`: `--memory-swap` where
	// Docker reports SwapLimit false, `--cpu-shares` where it reports CPUShares false), logged per job as
	// `size_bound_unenforced` so a run past its size's bound is named where it happens. The flags stay on the argv.
	// `jobId` (issue #643) is the queue's job id, which names the live transcript stream as it names the run record
	// (`run:live:` and `runs:rec:`, both through `sanitizeJobId`); absent, no stream is published.
	// `onLive(finish)` (issue #644) hears this attempt's bounded, idempotent publisher finish once the publisher is open, so
	// the processor can end it when it stops waiting for a container whose stop did not take (index.mjs
	// `boundAfterAbort`). Without it the publisher ends only on the CLI child's `close` or `error`, which never comes
	// for that container: the progress key's heartbeat rewrote it as running for its whole 7-day window.
	// `checkpoint` (issue #645) is the processor's open args for the run checkpointer (`{ runId, attempt, baseSha, branch,
	// secretValues, meta }`), honoured only beside `recover: true`; `pause`/`unpause` are this job's venue's freezer verbs,
	// which the backend registry puts on the call bag (absent for a venue that cannot freeze: no live checkpoints then).
	// `binds` (issue #646) is the venue's own statement that it bind-mounts (the backend bundle's `binds`, which the registry
	// puts on the call bag of a steer job only): a copying venue would upload `/inbox` once, at the start, so no message
	// written later would ever arrive. Absent is false: a job is steer-armed only on a venue that SAYS it binds.
	// `transcriptStderr` (issue #686) is the processor's, off the image preflight like `exitAuth`: true when the job image
	// declares `transcriptStderr`, so its runner can mirror the session file over stderr. Read only on a `stdio` venue.
	// `steerStdin` (issue #686, part 2) is the processor's too: true when the job image declares `steerStdin`, so its
	// runner reads steer messages as MAC'd frames on stdin. Read only for a steer job on a venue that copies (`binds` not
	// true); a binding venue keeps the read-only mount whatever the image declares.
	// `bundleKeys` (issue #704 part 3) is the processor's `{ endpoints, plain }` split of a project secret bundle's received
	// variables: handed on in the build options for a venue whose own layer holds credentials (openshell), which binds the
	// first kind to their hosts and passes the second as values. Every other venue ignores it: the values are in `secrets`.
	// `mainCredential` (issue #967) is the processor's: the name of the run secret it admitted as the main provider's
	// credential, so buildContainerEnv writes that value as the credential and reads no host key for the provider. Off the
	// call bag, never off `job`, for `secrets`' reason. Null (every job that declares none) builds the env as before.
	// `skillSteps` (issue #1355) is the processor's: the steps the job's skill declares, as it read them before the container
	// (skill-steps.mjs's shape), for the progress reader to look a reported step up in. Null for a job whose skill declares
	// none, whose run is then exactly what it was.
	// `secondaryCredential` (issue #997) is the same for the role model's provider (a watch rule's `decide` model and, since
	// issue #1013, an answer draft's decision model or a grouping job's classifier).
	// `agentStart` (issue #1843, `DES-AGENT-JOB`) is index.mjs's for a job of another agent than pi: `{ agent, image, signIn, talk, onSignIn }`. Its container runs that agent's image, and the agent stands beside it as a user of its
	// own, started here once the runner asks (agent-holder.mjs). So its sign-in is in no variable, file or argument of the job. `talk` is an earlier run's to go on in; this run's comes back as `agentTalk`.
	const attempt = async function runContainer({ job, token, prepared, agentStart = null, checkSecretFilesPlacement = null, secrets = {}, mainCredential = null, planCredit = null, secondaryCredential = null, secretFiles = {}, bundleKeys = null, skillSteps = null, mcpGrants = [], modelRelay = null, forgeTokenSource = null, name, signal, user = null, home = null, relabel = false, modelEndpoints = null, exitAuth = false, transcriptStderr = false, steerStdin = false, privateEndpoints = [], size = DEFAULT_JOB_SIZE, hostCpus = null, cpuBudgetCenti = null, unenforced = [], jobId = null, onLive = null, recover = false, recovering = false, checkpoint = null, pause = null, unpause = null, binds = false, subscriptionAuth = [], activityWatch = null, onActivityArmed = null, requestStop = null, noteActivity = null, noteNoStep = null, credentialRefresh = null, timeLimit = null, pausing = null, waking = null }, counted = NOT_COUNTED, opened = []) {
		// Issue #1023: this run's report that its container is up. Never a throw: it runs inside the child's listeners.
		const containerUp = () => {
			try {
				counted.started();
			} catch {}
		};
		if (signal?.aborted) return { code: 137, aborted: true, started: false, turns: null, tokens: null, session: null, usage: null, context: null, exitReason: null }; // killed before it could start
		// A host source may have moved after preparation. Check even an ungranted job, which must not see another attempt's files.
		// Bare callers also keep the exact sibling private. Only the wired worker knows the configured jobs root,
		// so its callback additionally protects every other attempt without inferring a store from a fixture's parent.
		const actualPlacement = checkSecretFileSources([prepared.workspace, globalPiDir], `${prepared.jobDir}${SECRET_FILES_DIR_SUFFIX}`);
		if (actualPlacement || await checkSecretFilesPlacement?.()) throw new InfraRetry("the file secret placement boundary changed before container start", { reason: "container-never-started" });
		// Issue #1843: nor a folder that holds a sign-in by now. The job's next try is refused for it by name, and so is the run that an answer goes to where this one slept.
		// Asked before its network is made, and once more as it starts (below): a proxy may take longer than a person who signs in.
		const noStoreInFolder = () => {
			let held;
			try { held = prepared.storeHeld?.(prepared.workspace) ?? null; } catch { held = "unreadable"; }
			if (held !== null) throw new InfraRetry("the folder holds a private store of this machine since it was prepared", { reason: "container-never-started" });
		};
		noStoreInFolder();
		const renewableAuth = subscriptionAuth.filter((snapshot) => snapshot.renewable === true);
		// Minted per attempt, held in this closure and the sink's, and handed to the container on its stdin only: never in
		// the argv (a host `ps` shows it), never in the env (the container's /proc/1/environ shows it), never logged.
		const exitKey = exitAuth === true ? mintExitKey() : null;
		// The pickup asked all three before anything was spent. Asked again where it counts: without a signed line nobody can tell who asks for the agent, and elsewhere nobody can start it.
		if (agentStart !== null && (exitKey === null || layout !== "mounts" || typeof agentStart.image !== "string" || typeof agentStart.signIn !== "string")) throw configError(`a job of ${agentStart.agent} needs its own image, its own sign-in and a container on this machine`);
		// Issue #341. `user` and `home` travel as a PAIR: a uid with no passwd entry in the image gets `HOME=/` from
		// Docker and `HOME=/workspace` from Podman (measured), so a `--user` without this HOME is refused here rather
		// than started. The builder does not insist, because `doctor --live`'s probes run `--user` with no environment.
		if (user !== null && home !== CONTAINER_HOME) {
			throw new Error(`runContainer: a job user (${user}) must be paired with HOME=${CONTAINER_HOME}`);
		}

		// Issue #643: the directory holding this job's transcript file, mounted at /session. A resume job's is its staged
		// transcript, exactly as before; every other job's is the empty live file the preparer staged beside it
		// (`prepared.live`, live-transcript.mjs `stageLiveFile`). Resume itself stays keyed on `prepared.session` alone:
		// `awaitInput` below, the promotion and the record's `session` read nothing else.
		let transcriptDir = prepared.session?.hostDir ?? prepared.live?.hostDir ?? null;
		// Issue #645: an armed job keeps its transcript on the host whatever the live switches say. The checkpoints copy it,
		// a salvage reads it from a crashed attempt's job dir, and the live checkpoints are driven by its lines, so with
		// PI_LIVE_TRANSCRIPTS=0 and PI_RUN_PROGRESS=0 (no file staged by the preparer) it is staged here. Not for a resume
		// job, whose staged transcript already is the file.
		const armed = recover === true && checkpoint !== null && typeof checkpoint === "object";

		// Issue #686 (DES-OPENSHELL-VENUE): whether this attempt's transcript comes over the CLI's stderr. Decided BEFORE
		// steering, because a stdin-steered attempt's acks come back through it. Asked only where
		// something would read it (an opener and a job id) on a venue whose session file is not on the host while it runs,
		// and armed only when every part exists: the venue mirrors (`transcript: "stdio"`), the image's runner can
		// (`transcriptStderr`), and there is an exit key to verify the records with. A missing part is a NAMED skip
		// (`live_transcript_skipped`); the job still runs, with no live transcript and no progress, as before this issue.
		// Never for a draft of a task (issue #1358): what it reads and writes is the operator's own page's alone.
		const liveReadable = typeof openLiveTranscript === "function" && jobId !== null && jobId !== undefined && !job?.taskDraft && !job?.fixDraft;
		let liveSkipped = null;
		if (liveReadable && (transcript === "stdio" || layout !== "mounts")) {
			if (transcript !== "stdio") liveSkipped = "venue-copies";
			else if (transcriptStderr !== true) liveSkipped = "no-capability";
			else if (exitKey === null) liveSkipped = "no-exit-key";
		}
		const stdioArmed = liveReadable && transcript === "stdio" && liveSkipped === null;
		if (liveSkipped !== null) log("live_transcript_skipped", { container: name, reason: liveSkipped });

		// Issue #646 (DES-STEER-VIA-READONLY-INBOX-MOUNT): whether this attempt is steer-ARMED. Asked by the job's data
		// (`steer: true`, which the trigger's `run.steer` puts there and the image preflight already checked the image for),
		// and armed only when every part of the channel exists: a venue that binds mounts, an exit key to verify the
		// delivery acks with, and something to read those acks (a transcript tail) and to write the files (the relay).
		// Each missing part is a NAMED skip on the record (`steerSkipped`); the job still runs, as it would without
		// `run.steer`, and a message for it is refused at push because nothing ever registers it as open.
		//
		// Issue #686 (INT-STEER-INBOX-CONTRACT's second transport): on a venue that COPIES (`binds` not true) the inbox part
		// is the exec's stdin instead of the mount, when the image's runner reads frames (`steerStdin`). Its parts are the
		// same key, a relay, and the stdio transcript (`stdioArmed`, above), which is where the acks come back; without that
		// the attempt is `no-transcript`, as a binding venue without a tail is. An image without `steerStdin` there is
		// skipped exactly as before, `venue-copies`. A binding venue never takes this path, whatever the image declares.
		const steerAsked = job?.steer === true;
		const viaStdin = binds !== true && steerStdin === true;
		let steerSkipped = null;
		if (steerAsked) {
			if (binds !== true && steerStdin !== true) steerSkipped = "venue-copies";
			else if (exitKey === null) steerSkipped = "no-exit-key";
			else if (typeof openInboxRelay !== "function" || typeof openLiveTranscript !== "function" || jobId === null || jobId === undefined) steerSkipped = "no-transcript";
			else if (viaStdin && !stdioArmed) steerSkipped = "no-transcript";
		}
		// Issue #888: the activity watch wants the counters' channel. On a venue whose transcript is a host file, that is
		// the transcript's own directory (the runner writes `activity.json` beside the session file), so it is staged here
		// for a watched job as for an armed one; on a copying venue it is the stderr records (`stdioArmed`).
		const activityWanted = activityWatch !== null && typeof activityWatch === "object" && Number.isSafeInteger(activityWatch.idleMs) && activityWatch.idleMs > 0;
		const activityByFile = activityWanted && !stdioArmed && transcript !== "stdio" && layout === "mounts";
		// Issue #1254: a job the processor armed to move its project's roadmap items is offered the roadmap tools only where
		// its calls can be read: the stdio transcript on a copying venue, or a host file on a binding one (staged here, as
		// for steering). Anywhere else the tool is never offered, so no agent is told its moves apply when none would.
		let roadmapEditOn = job?.roadmapEdit === true && liveReadable && (stdioArmed || (liveSkipped === null && transcript !== "stdio" && layout === "mounts"));
		if (transcriptDir === null && (recover === true || (steerAsked && steerSkipped === null) || activityByFile || (roadmapEditOn && !stdioArmed)) && typeof stageLive === "function") {
			try {
				transcriptDir = stageLive(prepared.jobDir)?.hostDir ?? null;
			} catch {
				transcriptDir = null;
			}
		}
		if (steerAsked && steerSkipped === null && transcriptDir === null) steerSkipped = "no-transcript";
		if (roadmapEditOn && !stdioArmed && transcriptDir === null) roadmapEditOn = false;
		if (job?.roadmapEdit === true && !roadmapEditOn) log("roadmap_edit_skipped", { container: name, reason: liveReadable ? "no-transcript" : "no-reader" });
		// Issue #917: a fresh-mode question (`run.awaitInput` without `run.resume`) hands the worker its file beside the session
		// file, in the per-job session folder, the one writable folder every venue brings back (a bind on docker, podman and
		// openshell-bind; an in-out transfer on openshell, which downloads it after the exec). Staged here with the module's own
		// `stageLiveFile` when no live file was, never the venue's `stageLive` seam: a copying venue nulls that seam because no
		// host tail can read the file while the job runs, and nothing tails this one; it is read after the run. A folder that
		// cannot be staged leaves the job unarmed, said in the log, rather than armed into the runner's refusal.
		const freshAsk = job.awaitInput === true && job.resume !== true && !job.answerDraft;
		// Issue #1568: the finish line a job is asked to write down comes back in the same folder, on the same terms, and so does what a
		// test of main says of its commit (issue #1581).
		if ((freshAsk || prepared.doneMeansAsked === true || typeof prepared.mainCheck === "string") && transcriptDir === null) {
			try {
				transcriptDir = stageLiveFile(prepared.jobDir)?.hostDir ?? null;
			} catch {
				transcriptDir = null;
			}
			if (transcriptDir === null) log("question_folder_unstaged", { container: name });
		}
		// Issue #888: which channel the counters come back on, or null, and why not. Without one the watch is not asked for
		// at all: the job keeps the processor's 30-minute wall clock (index.mjs), and the record says why (`limits.why`).
		const activityChannel = !activityWanted ? null : stdioArmed ? "stdio" : activityByFile && transcriptDir ? "file" : null;
		const activityUnavailable = activityWanted && activityChannel === null ? (transcript === "stdio" || layout !== "mounts" ? liveSkipped ?? "venue-copies" : "no-transcript") : null;
		if (activityUnavailable !== null) log("idle_watch_unavailable", { container: name, reason: activityUnavailable });
		// Issue #888, part 3: the folder a watched job's expiring credentials are renewed through, on a venue that binds it
		// (the counters' file channel says it does). Without one the job keeps the wall clock, as the processor's
		// `keepWallClock` says, and the line names why.
		let secretFilesDir = null;
		let credentialsDir = null;
		// Issue #1311: a sandbox that waits loses its token for the model relay and is handed another as it goes on, through this folder too.
		const relayMayWait = modelRelay !== null && pausing !== null;
		const refreshes = credentialRefresh !== null && typeof credentialRefresh === "object";
		if (activityChannel !== null && (refreshes || relayMayWait)) {
			if (activityChannel !== "file") log("credential_refresh_unavailable", { container: name, reason: "venue-copies" });
			else {
				credentialsDir = makeCredentialDirectory(prepared.jobDir);
				if (credentialsDir === null) log("credential_refresh_unavailable", { container: name, reason: "no-folder" });
			}
		}
		// Issue #1567: whether a question of this attempt may wait paused, and the read-only folder its answer comes in. `pausing` is
		// `{ expiring, onWaiting(line, box), skipped(reason) }`, off the call bag like `recover`: the processor offers it only to a job
		// that may wait. Each part it needs that is missing here is said, and the question then ends the run as it always did. A
		// credential nothing renews is one of them: it would run out during the wait.
		let answerDir = null;
		if (pausing !== null) {
			const missing = layout !== "mounts" || typeof pause !== "function" || typeof unpause !== "function" ? "venue" : exitKey === null || transcriptDir === null ? "image" : (relayMayWait && credentialsDir === null) || (pausing.expiring === true && (credentialsDir === null || !refreshes)) ? "credential" : null;
			answerDir = missing === null ? makeAnswerDir(prepared.jobDir) : null;
			if (answerDir === null) {
				log("question_pause_unavailable", { container: name, reason: missing ?? "no-folder" });
				pausing.skipped?.(missing ?? "no-folder");
			}
		}
		if (waking !== null && answerDir === null) {
			removeCredentialsDir(credentialsDir);
			throw new InfraRetry("the answer could not be handed over", { reason: "container-never-started" });
		}
		let relayGrant = null;
		const removeCredentials = () => {
			relayGrant?.end();
			removeCredentialsDir(credentialsDir);
			removeAnswerDir(answerDir);
			if (secretFilesDir !== null) removeFiles(secretFilesDir, { log });
		};
		if (renewableAuth.length > 0 && (credentialsDir === null || typeof credentialRefresh?.extend !== "function" || typeof requestStop !== "function")) {
			removeCredentials();
			throw new InfraRetry("subscription credential renewal could not be armed", { fault: "provider", reason: "container-never-started" });
		}
		// Issue #1264: the same for an MCP server's token, which serves for minutes at the least: without the drop the job would pay to stop.
		if (mcpGrants.some(mcpGrantEnds) && (credentialsDir === null || !refreshes || typeof requestStop !== "function")) {
			removeCredentials();
			throw new InfraRetry("the renewal of an MCP server's token could not be armed", { reason: "container-never-started" });
		}
		const keepWallClock = activityWatch?.keepWallClock === true && (credentialsDir === null || !refreshes);
		let refresher = null;
		// The inbox: `<jobDir>.inbox`, BESIDE the job directory (`/job` is merge-gated input only, and the processor removes
		// the job directory itself), mode 0700, made fresh per attempt (a retry's messages are written again into its own),
		// removed in this function's `finally`. Then the relay, built now (it starts with the container) because the env
		// and the argv below depend on whether the attempt is armed.
		const inboxDir = `${prepared.jobDir}.inbox`;
		let inboxMade = false;
		let relay = null;
		// The stdin transport has no directory: its messages go down the pipe.
		if (steerAsked && steerSkipped === null && !viaStdin) {
			try {
				inboxFs.rmSync(inboxDir, { recursive: true, force: true });
				inboxFs.mkdirSync(inboxDir, { mode: 0o700 });
				inboxMade = true;
			} catch {
				steerSkipped = "no-inbox";
			}
		}
		if (steerAsked && steerSkipped === null) {
			try {
				// `runId` is the RUN's id (`jobId` here is `runIdOf(job)`, index.mjs), so a #645 recovery writes the same inbox.
				// Issue #686: the stdin transport's relay MACs each frame under this attempt's key and the container's PI_JOB_ID
				// (`name`, as the ack's `ackRunId`); a binding venue's relay is opened with exactly the arguments it always was.
				relay = openInboxRelay({ runId: jobId, jobId, inboxDir: viaStdin ? null : inboxDir, ...steerTargetOf(job), ...(viaStdin ? { frames: { exitKey, macRunId: name } } : {}) }) ?? null;
			} catch {
				relay = null;
			}
			if (relay === null) steerSkipped = "no-transcript";
		}
		const steerArmed = steerAsked && steerSkipped === null;
		// Issue #686: this attempt's key goes down stdin as frame 1 and the pipe stays OPEN for the relay's frames.
		const stdinSteered = steerArmed && viaStdin;
		if (steerSkipped !== null) log("steer_skipped", { container: name, reason: steerSkipped });
		// The ack consumer, handed to the live tail below. It verifies under THIS attempt's exit key, against the very string
		// put in the container's PI_JOB_ID (`jobId: name` in the env below), which is what the runner MACs: one value on both
		// sides by construction. The per-attempt key is the domain separation between attempts; the string only has to match.
		const steerAck = steerArmed ? makeSteerAck({ exitKey, ackRunId: name, relay, jobId, log }) : null;

		const removeInbox = () => {
			if (!inboxMade) return;
			try {
				inboxFs.rmSync(inboxDir, { recursive: true, force: true });
			} catch {
				// best effort: a leftover directory holds framed text the worker wrote, beside the job dir the sweep removes
			}
		};

		// Closed env allowlist: only the provider key + the declared PI_* vars. Throws (config) if
		// the provider is unconfigured, which the processor turns into a policy refusal that refunds the
		// reserve. That sentence was aspirational until issue #310: the processor did not read the
		// `piDispatchConfig` tag at all, so the throw fell through to a bare rethrow with the budget kept.
		// The common case no longer reaches here either, because the processor probes the same resolution
		// among its free gates, ahead of the mint and the clone.
		// Issue #646: a throw from here to the spawn (an unconfigured provider, a refused argv, a network that would not build)
		// happens before the `finally` below exists, so the inbox directory made above is removed on the way out.
		const beforeSpawn = (fn) => {
			try {
				return fn();
			} catch (error) {
				removeInbox();
				removeCredentials();
				throw error;
			}
		};
		// Issue #796: a canary's candidate in place of the staged copy, by this layout's own `/job` path, so that it means the same on every venue.
		const canaryPlan = prepared.packageCanary ?? null;
		const withCanary = (list) => (canaryPlan ? withCanaryPath(list, canaryPlan, paths.job).paths : list);
		const canaryPathOf = () => (canaryPlan ? withCanaryPath([], canaryPlan, paths.job).candidate : undefined);
		// The staged set, read once for this job (issue #102), so the rows that name a package below are the read that chose
		// its path. `!== false`, because staged packages LOAD unless a trigger explicitly opts out
		// (INT-TRIGGERS-FILE-CONTRACT). The strictness that used to live in this `=== true` did not disappear, it moved:
		// parseTriggers refuses any non-boolean run.packages fail-loud at load, so a hand-edited string "false" never becomes
		// job data this comparison could misread as an opt-out. The opt-out short-circuits BEFORE the resolver runs: a trigger
		// that withheld the staged set has no reason to make the worker read the manifest on its behalf.
		// Issue #1840: such a job still gets the package its login signs in with, off the verified snapshot and never off the manifest, and that alone.
		const readStaged = () => (typeof packagePaths === "function" ? packagePaths() : packagePaths);
		const everyStaged = beforeSpawn(() => {
			// Issue #1843: they are made for pi. A job that needs them was refused at its pickup.
			if (agentStart !== null) return [];
			if (job.packages !== false) return readStaged();
			const own = loginPackagesOf(subscriptionAuth);
			// Read then for its name and version alone, which the record's row takes from this same read.
			if (own.length > 0) readStaged();
			return own;
		});
		// Issue #800: run.excludeExtensions, by the manifest name of the read that chose these paths. Here and not in the resolver, which has
		// no job. A path this cannot name is refused rather than loaded: a resolver with no `rowOf` is no wired worker, and loading what the
		// file takes away is the one answer this must never give. The processor reads the tag as a free refusal.
		const excludedNames = Array.isArray(job.excludeExtensions) ? job.excludeExtensions : [];
		const stagedRowOf = (p) => (typeof packagePaths === "function" ? (packagePaths.rowOf?.(p) ?? null) : null);
		const stagedPaths = excludedNames.length === 0 ? everyStaged : beforeSpawn(() => everyStaged.filter((p) => {
			const row = stagedRowOf(p);
			if (row === null) throw configError("run.excludeExtensions names extensions, and this worker cannot tell which staged package a path is");
			return !excludedNames.includes(row.name);
		}));
		// Issue #683: the staged packages' container paths are the overlay's, so on the sandbox layout their prefix moves with
		// it (`/opt/pi-global` to `/sandbox/pi-global`). A path not under the overlay is passed as it was.
		const movedPath = (p) => (layout !== "mounts" && typeof p === "string" && p.startsWith(`${CONTAINER_GLOBAL_PI_DIR}/`) ? `${paths.global}${p.slice(CONTAINER_GLOBAL_PI_DIR.length)}` : p);
		const jobPackagePaths = withCanary(stagedPaths.map(movedPath));
		// Issue #800: what the runner's `loaded` is checked against (loaded-record.mjs), from what this attempt hands the job.
		const stagedRows = new Map(stagedPaths.map((p) => [movedPath(p), stagedRowOf(p)]));
		let overlayExtensions = [];
		let overlayListed = true;
		try {
			overlayExtensions = globalPiDir ? readOverlayExtensions(join(globalPiDir, "extensions")) : [];
		} catch (error) {
			overlayExtensions = [];
			// No folder is no extensions, as `readOverlayExtensionRows` reads it: an overlay of packages alone holds none, so a typo there is a name this host does
			// not hold, and reading it as could-not-say would record it as left out. Only a read that failed some other way holds nothing to vouch for.
			overlayListed = error?.code === "ENOENT";
		}
		// Issue #800: which of those names this host holds neither way, for the record. Only where both sides were read: a job with its packages
		// withheld never reads the stage, a manifest that did not read says nothing is staged only by accident, and a folder that could not be listed
		// holds nothing this can vouch for, so none of them says a name is absent. `=== false`, so an array of paths or a resolver with no such word stands as read.
		const stageRead = typeof packagePaths !== "function" || packagePaths.stageRead?.() !== false;
		const excludedNotHere = job.packages !== false && overlayListed && stageRead ? extensionsNotHere(excludedNames, { packages: everyStaged.map(stagedRowOf), overlay: overlayExtensions }) : [];
		const excludedTools = Array.isArray(job.excludeExtensionTools) ? job.excludeExtensionTools : [];
		// Whether a name in run.excludeExtensionTools that no staged package or overlay extension brought stops this job (`exclude-tool-not-loaded`): only one that should have
		// held every extension it could. A trigger withholding packages or leaving one out, a host with the overlay shut, a chained child (its
		// parent's list, for a job that may load less) and a restricted run may each lack the tool with the name right, so there it is only said.
		const excludeToolsStrict = excludedTools.length > 0 && job.packages !== false && excludedNames.length === 0 && allowGlobalExtensions !== false && job.parentJobId === undefined && !(job.watch || job.answerDraft || job.questionGrouping || job.modelPoolCheck || job.dispatcherDecision || job.council || job.taskDraft || job.fixDraft);
		const loadedKnown = {
			packages: jobPackagePaths.map((p) => (p === canaryPathOf() ? parsePackageCanary(job.packageCanary) : (stagedRows.get(p) ?? null))),
			overlayExtensions,
			servers: Array.isArray(job.mcp) ? job.mcp : [],
			ownTools: EXCLUDABLE_TOOL_NAMES,
			// The closure's value, not the job's below: this worker's switch (the host's, or a canary replay's) and a restricted
			// job's forced one are different statements.
			leftOut: leftOutOf(job, { allowGlobalExtensions, excludedNotHere }),
			// What the line's `unmatched` positions index: PI_EXCLUDE_EXTENSION_TOOLS, as this attempt hands it over.
			excludeExtensionTools: excludedTools,
			// A word from a closed list, never line text: the line is what is not trusted here.
			onViolation: (why) => log("loaded_invalid", { container: name, why }),
			// How many and no name: the record says only that a name was left out, and this says why.
			onWithheld: (count) => log("loaded_names_withheld", { container: name, count }),
		};
		const fileNames = Object.keys(secretFiles);
		if (fileNames.length > 0) {
			secretFilesDir = beforeSpawn(() => {
				try { return stageFiles(prepared.jobDir, secretFiles, { backend: secretFilesBackend ?? (bin === "podman" ? "podman" : "local"), workspace: prepared.workspace, globalPiDir, log }); }
				catch { throw new InfraRetry("secret files could not be staged", { reason: "container-never-started" }); }
			});
		}
		const secretFilePaths = Object.fromEntries(fileNames.map((name) => [name, `${paths.secretFiles}/${name}`]));
		// Issue #1055: the job's ceiling and what is left of it NOW, as the environment is built, for the runner's warning at
		// 70% of it: both durations, so no clock crosses into the container. A reader that throws or answers nothing usable
		// hands nothing (buildContainerEnv omits both), and the timer still stops the job.
		const timeLeftMs = (() => {
			if (timeLimit === null || typeof timeLimit?.left !== "function") return null;
			try {
				const left = timeLimit.left();
				return Number.isFinite(left) ? Math.floor(left) : null;
			} catch {
				return null;
			}
		})();
		// Issue #1238: the forge a request's fields are judged against, the same one the processor judges the handed-over
		// files by (`prepared.requestForge`, below), so the runner and the worker hold the agent to one forge.
		const requestForge = requestForgeOf(job, forgeHosts);
		const forwardedNames = forwardedInto(job, forwardEnv);
		// Issue #998: `mainCredentialSource` is where the main model's credential came from, as the builder wrote it, for the
		// run record: it rides on every answer of a container that was spawned (below), never on one stopped before.
		const { env, mainCredentialSource } = beforeSpawn(() => buildContainerEnvAndSource({
			size,
			needsLogin: (provider) => needsLogin(job, provider),
			provider: job.provider,
			secondaryProvider: roleModelOf(job)?.provider ?? null,
			model: job.model,
			fork: job.fork ?? null,
			// A fork's chosen level (strict), or a trigger's (issue #1409, clamped per model): which, by the fork's presence.
			thinkingLevel: job.fork !== undefined ? job.thinkingLevel ?? null : null,
			runThinkingLevel: job.fork === undefined ? job.thinkingLevel ?? null : null,
			maxTurns: job.maxTurns,
			maxTokens: job.maxTokens, // optional per-job token budget (issue #25); undefined => runner meter only
			maxCostMicros: job.maxCostMicros ?? null, // issue #501: effectiveJobOf's min of trigger and deployment; null => no cap
			subscriptionAllowanceMicros: job.maxSubscriptionMicros ?? null, // issue #1008: the trigger's allowance, effectiveJobOf's; null => none
			jobId: name,
			githubToken: token ?? undefined,
			// Which forge minted it, so the token lands in that forge's own variable names and no other.
			forgeKind: job?.kind,
			forgeHosts,
			hostEnv,
			egress, // REQ-EGRESS-ALLOWLIST: emits HTTPS_PROXY/HTTP_PROXY/NO_PROXY/NODE_USE_ENV_PROXY, or nothing
			egressProxy,
			allowGlobalExtensions: job.answerDraft || job.watch || job.questionGrouping || job.modelPoolCheck || job.dispatcherDecision || job.council || job.purpose === "merge-review" || job.taskDraft || job.fixDraft || agentStart !== null ? false : allowGlobalExtensions,
			// REQ-GLOBAL-PI-OVERLAY: the per-job value comes off `job` (like maxTurns), the staged set off
			// the closure (like allowGlobalExtensions) -- so a trigger can withhold what the operator staged.
			packagePaths: jobPackagePaths,
			packageCanaryPath: canaryPathOf(),
			forwardEnv: forwardedNames,
			// REQ-RESUMABLE-SESSION: the fixed container path, emitted only when this job HAS a transcript file, which
			// since issue #643 is every prepared job (the live file), resume or not. The constant is imported rather than
			// re-typed so the mount below and this variable name one path -- two literals is how they drift with both
			// suites green. On an empty file the runner opens a fresh session there (image/runner/src/session.mjs), the
			// same path a cold-starting resume job takes, so the image needs no change.
			// Issue #683: under the layout's session directory, which on `mounts` is CONTAINER_SESSION_FILE exactly.
			sessionFile: transcriptDir ? (layout === "mounts" ? CONTAINER_SESSION_FILE : `${paths.session}/current.jsonl`) : undefined,
			layout,
			// Issue #189: the flow name, structurally, so the runner can verify it against the loaded
			// skill set. Off `job` like maxTurns; absent (a bare run.task cron job) emits no variable.
			flow: typeof job.flow === "string" && job.flow.trim() !== "" ? job.flow : undefined,
			// Issue #189: the command name, structurally, so the runner can refuse an unregistered one
			// before any spend (command-unregistered). Same guard shape as `flow` directly above, and
			// mutually exclusive with it by parse -- a job carries one or the other, never both.
			command: typeof job.command === "string" && job.command.trim() !== "" ? job.command : undefined,
			// Issue #291: the trigger's tool denylist, off `job` like command/flow. The loader guarantees a
			// non-empty validated array; the guard is the same defensive shape `flow` above wears, so a
			// hand-built job with junk in the field emits no variable rather than an empty one.
			excludeTools: Array.isArray(job.excludeTools) && job.excludeTools.length > 0 ? job.excludeTools : undefined,
			excludeExtensions: excludedNames.length > 0 ? excludedNames : undefined,
			excludeExtensionTools: excludedTools.length > 0 ? excludedTools : undefined,
			excludeToolsStrict,
			// REQ-MCP-OPERATOR-SERVERS: the trigger's MCP server names, off `job` like excludeTools.
			mcpServers: Array.isArray(job.mcp) && job.mcp.length > 0 ? job.mcp : undefined,
			// Issue #625: whether the runner offers the tool a parked run ends on. Only beside a staged transcript: the
			// runner refuses the flag without one (await-input-without-session), so a job whose resume degraded to no
			// mount is not armed into that refusal.
			// Issue #917: a trigger without run.resume asks in fresh mode, which needs only the session folder its question file
			// goes in (staged above for every such job), never a transcript.
			awaitInput: job.awaitInput === true && prepared.session ? true : freshAsk && transcriptDir ? "fresh" : undefined,
			// Issue #1238: the forge a request's fields are judged against (PI_REQUEST_FIELDS, written beside awaitInput only).
			requestForge,
			// Issue #1876: whether its project reaches any site here, as the proxy last said: a job whose proxy cannot hold that asks for a site as ever.
			anySite: egress === true && jobEgress?.anySite?.(job) === true,
			approvalGates: job.gates ?? null,
			protectedFloor: Array.isArray(job.gates) && job.gates.includes(PROTECTED_CHANGE_GATE) ? floorOf(mergeFloor) : null,
			approvalDecision: job.approvalDecision ?? null,
			// Issue #644: whether the runner offers `report_progress`, off `job` like awaitInput (env-allowlist.mjs maps it to
			// PI_REPORT_PROGRESS=1). The worker reads the phases it reports only for the same job (`job.progress` below).
			reportProgress: job.progress === true ? true : undefined,
			// Issue #1317: whether the runner offers `note_propose`, off `job` as the processor set it from the live trigger.
			proposeNotes: job.proposeNotes === true ? (job.kind === "local" ? "1" : "only") : undefined,
			// Issue #1328: whether the runner offers `view_propose`: the trigger's opt-in and the processor's word (`viewsOf`) that the
			// job is of a project and may leave a proposal. The worker reads `/outbox/view.json` for the same job alone.
			proposeViews: job.proposeViews === true && typeof job.viewsOf === "string" && prepared.outboxDir ? (job.kind === "local" ? "1" : "only") : undefined,
			// Issue #1568: whether the runner offers `done_means`: the preparer's answer, which read whether the task has a finish line.
			// Only beside the session folder its file goes in, and where the line that names the file is signed.
			doneMeans: prepared.doneMeansAsked === true && transcriptDir && exitKey !== null ? true : undefined,
			// Issue #1581: the commit a test of main is on, for which the runner offers `main_verdict`, on the same terms.
			mainCheck: typeof prepared.mainCheck === "string" && transcriptDir && exitKey !== null ? prepared.mainCheck : undefined,
			mainParts: prepared.mainParts ?? [],
			// Issue #1254: whether the runner offers the roadmap tools, the processor's decision on `job` (`roadmapEdit`), and
			// their `list` argument where a central list names the job's project (`roadmapLists`), only beside them.
			roadmapEdit: roadmapEditOn ? true : undefined,
			roadmapLists: roadmapEditOn && job?.roadmapLists === true ? true : undefined,
			// Issue #645, durable runs: off the call bag, NOT off `job`. Whether this attempt keeps checkpoints and whether it
			// is the continuation of a lost one are the processor's decisions, made against the checkpoint store and the
			// image's `recover` capability; a `job.recover` read here would arm a container the processor never cleared.
			// Strict `=== true` both ways, so a truthy non-boolean arms nothing.
			recover: recover === true,
			recovering: recovering === true,
			// Issue #646: PI_STEER=1, only for an ARMED attempt (above), never off `job.steer` alone: the runner refuses the
			// flag without a readable /inbox and a key, and a job the worker could not arm must not be refused for it.
			steer: steerArmed,
			// Issue #502: the effective allowed-model list, off `job` like excludeTools. index.mjs `effectiveJobOf` folds
			// the deployment's PI_ALLOWED_MODELS in under the trigger's own, so `job.models` is already the one list.
			// Issue #1843: pi's runner holds pi to the list, call by call. Another agent takes the one model the pickup checked against it, and its runner stops one that takes another.
			allowedModels: agentStart === null && Array.isArray(job.models) && job.models.length > 0 ? job.models : null,
			auxiliaryModels: job.auxiliaryModels ?? null,
			optionalHelpers: agentStart === null ? job.mayMiss ?? null : null,
			subscriptionAuth,
			// Issue #888: the activity watch's limits, only with a channel for its counters (above). Without one the runner is
			// asked for nothing and the job keeps the wall clock, so a counter no one reads is never written.
			idleMs: activityChannel !== null ? activityWatch.idleMs : null,
			credentialRefresh: credentialsDir !== null,
			questionPause: answerDir !== null,
			waking: waking !== null,
			agent: agentStart?.agent ?? null,
			stallMs: activityChannel !== null && Number.isSafeInteger(activityWatch.stallMs) && activityWatch.stallMs > 0 ? activityWatch.stallMs : null,
			timeLimitMs: timeLeftMs !== null ? timeLimit.limitMs : null,
			timeLeftMs,
			authFromPi, // source the provider key from pi's auth.json when the env has none
			// REQ-TRIGGER-SECRETS: this trigger's resolved secrets, fetched by the processor BEFORE anything
			// spent. Off the call bag rather than off `job` or the closure: it is neither a per-job fact the
			// record may carry nor a deployment setting, it is a live credential, and `token` is its precedent.
			secrets,
			...(planCredit !== null ? { planCredit: true } : {}),
			mainCredential, // issue #967: the declared main credential's name, off the call bag like `secrets`
			secondaryCredential, // issue #997: the declared role credential's name, the same way
			secretFilePaths,
			home: user !== null ? home : null, // issue #341: HOME only beside --user, assigned after the forward loops
			modelEndpoints, // issue #503: the keyless branch of the credential, from the gate's own snapshot
			mcpGrants, // issue #1264: the access tokens of the MCP servers this job's host is signed in to
			privateEndpoints, // issue #918: the private endpoints this job is granted, their host and port in its env
			exitAuth: exitKey !== null, // issue #545: PI_EXIT_AUTH=stdin, only when a key is actually handed over below
			// Issue #686: PI_TRANSCRIPT=stderr, only for an attempt armed above, never off the image's label alone: the
			// worker must be reading the records, or they would reach the job log as noise.
			transcriptStderr: stdioArmed,
			// Issue #686: PI_EXIT_AUTH=stdin-frames, only for an attempt armed above for stdin steering (beside PI_STEER=1).
			steerStdin: stdinSteered,
			bundleEnvFile: bundleEnvFile === true && Array.isArray(bundleKeys?.plain) && bundleKeys.plain.length > 0,
			observableRunner: observableRunner === true,
		}));
		// Issue #800: a tool name is the one string on the line nothing here can compare with anything, so at least it must
		// not hold this job's own secrets. Built off THIS job's env, as the transcript's is below. If it cannot be built, nothing
		// can be judged: every name reads as one it would change and is withheld, and a `pi` reads as invalid, rather than as fine.
		// The redactors and checkpoint scanner keep ALL credentials this attempt has held. A renewal changes
		// what later tools use, while earlier output can still contain the old token. Register a replacement
		// before publishing its drop; pattern matching alone cannot recognize an opaque OAuth bearer.
		const retainedSecrets = Array.isArray(checkpoint?.secretValues) ? checkpoint.secretValues : waking !== null && Array.isArray(prepared.credentialSecretValues) ? [...prepared.credentialSecretValues] : []; // issue #1567: and what it held before it slept
		// Issue #1843: the job never has the agent's sign-in, and whatever shows it all the same is cleared of it.
		retainedSecrets.push(...signInSecrets(agentStart?.signIn));
		for (const value of secretValuesOf(Object.fromEntries(Object.entries(env).filter(([name]) => !fileNames.includes(name))), [token, exitKey, ...secretFileRedactionValues(secretFiles)], { workerSet: egressEnv({ proxy: egressProxy, armed: egress }) })) {
			if (!retainedSecrets.includes(value)) retainedSecrets.push(value);
		}
		// Issue #1311: the job's model keys go to the relay's grant and a token takes their place, here, after the redactors know the keys (they
		// must still be cleared from anything the job prints) and before any argv is made of this environment.
		if (modelRelay !== null && modelRelayHost !== null) {
			relayGrant = beforeSpawn(() => {
				try {
					return openRelay({ ...modelRelayHost, bin, env, plan: relayPlan({ env, job, subscriptionAuth, overlayModels: modelEndpoints?.models ?? null }), job: String(jobId ?? name).slice(0, 200), mode: modelRelay.mode, capMicros: job.maxCostMicros ?? null, leftMs: () => (typeof timeLimit?.left === "function" ? timeLimit.left() : null), log: (event, fields) => log(event, { container: name, ...fields }) });
				} catch (cause) {
					throw new InfraRetry("the model relay's grant could not be written", { reason: "container-never-started", cause });
				}
			});
			if (relayGrant !== null) opened.push(relayGrant);
			retainedSecrets.push(...(relayGrant?.tokens() ?? []));
			if (relayGrant !== null && !(await relayGrant.known())) beforeSpawn(() => {
				throw new InfraRetry("the model relay does not know the grant this worker wrote", { reason: "container-never-started" });
			});
		}
		// Issue #1311: what this container was handed, in closed words and names, for the record. It rides with the credential's source above.
		// The key of a plan's credit came in as a secret and is none of the automation's.
		const ofItsOwn = planCredit === null ? secrets : Object.fromEntries(Object.entries(secrets).filter(([name]) => name !== mainCredential));
		const credentials = jobCredentials({ env, job, relayed: relayGrant?.providers ?? [], subscriptionAuth, secrets: ofItsOwn, forge: token ? forgeTokenSource : null, forwardEnv: forwardedNames, mcpGrants, agent: agentStart?.agent ?? null });
		// Completed fork snapshots are taken by the processor after this function returns, even without
		// a live checkpointer. Keep the same collection available privately through that final boundary.
		beforeSpawn(() => Object.defineProperty(prepared, "credentialSecretValues", { value: retainedSecrets, configurable: true }));
		let currentRedactor = beforeSpawn(() => makeRedactor({ values: retainedSecrets }));
		const redact = (text) => currentRedactor(text);
		// Issue #1843: and of a sign-in that is a person's whole account, which no job should ever be able to show.
		const cleared = fileNames.length > 0 || agentStart !== null;
		const outputRedactor = cleared ? makeOutputRedactor({ values: retainedSecrets, redact }) : null;
		const captureRedactor = cleared ? makeOutputRedactor({ values: retainedSecrets, redact }) : null;
		const displayOutput = (chunk, channel) => {
			if (job.watch || job.answerDraft || job.taskDraft || job.fixDraft) return;
			const safe = outputRedactor ? outputRedactor.write(chunk, channel) : chunk;
			if (safe.length > 0) onOutput(safe);
		};
		const finishOutput = () => {
			const safe = outputRedactor?.end() ?? "";
			if (safe && !job.watch && !job.answerDraft && !job.taskDraft && !job.fixDraft) onOutput(safe);
		};
		const registerCredentials = (payload) => {
			for (const value of [payload.forge?.token, ...payload.subscriptions.map((row) => row.token), ...(payload.mcp ?? []).map((row) => row.token), payload.relay?.token]) {
				if (typeof value === "string" && value !== "" && !retainedSecrets.includes(value)) retainedSecrets.push(value);
			}
			currentRedactor = makeRedactor({ values: retainedSecrets });
		};
		loadedKnown.redact = redact;

		// `-net` on this container's own name (egress.mjs). null when no policy is armed, and docker-run's
		// guard then omits the flag entirely, so the argv is byte-identical to one built before this feature.
		const network = egress ? networkNameFor(name) : null;

		// Issue #345: BESIDE the job directory, never inside the `/job:ro` mount. Removed first because the docker CLI refuses
		// to start with an existing cidfile; every attempt's job dir is a fresh mkdtemp, so a leftover is not expected, and
		// this keeps one from turning into a start failure if a caller ever reuses a directory.
		// env-internal PI_MODEL_ROLES_FILE: closed read-only job input, set by the worker.
		// env-internal PI_AGENTS_FILE: base-commit agent snapshot beside the role map.
		if (job.modelRoles) { env.PI_MODEL_ROLES_FILE = `${paths.job}/model-roles.json`; env.PI_AGENTS_FILE = `${paths.job}/agents.json`; }
		const cidFile = `${prepared.jobDir}.cid`;
		try {
			fs.rmSync(cidFile, { force: true });
		} catch {
			// an unremovable stale file makes the run itself fail to start, which is reported as that
		}

		if (layout !== "mounts" && typeof prepared.artifactsDir === "string") log("artifacts_skipped", { container: name, reason: "venue-copies" });
		const buildOpts = {
			// Same split as packagePaths above: the per-job value off `job`, the deployment value off the closure,
			// so a trigger can name its own toolchain (INT-TRIGGERS-FILE-CONTRACT). Resolved through the SAME
			// function the pre-spend preflight uses (image-preflight.mjs), so the tag that was checked is the tag
			// that runs -- one answer by construction, not two call sites that happen to agree.
			// Issue #1843: another agent's own is that same image with the agent in it, which its runtime built (agent-runtime.mjs).
			image: agentStart?.image ?? resolveJobImage(job, image),
			env,
			jobDir: prepared.jobDir,
			workspace: prepared.workspace,
			outboxDir: prepared.outboxDir, // undefined for github jobs -> docker-run's guard skips the /outbox mount
			// Issue #920: a forge job's artifacts folder (index.mjs stages it), mounted at /artifacts on a venue that BINDS. A
			// copying venue's runner writes only where pi-landlock's list allows, and a path on that list must exist, so the
			// folder is left off there and said once rather than offered to a job that could not write it.
			artifactsDir: layout === "mounts" ? prepared.artifactsDir : undefined,
			// The job's OWN copy, under jobDir -- never the shared store. Undefined only when no transcript file was staged
			// (a caller that predates issue #643, or a staging that failed), and docker-run's guard then skips the mount.
			sessionDir: transcriptDir ?? undefined,
			// Issue #646: the inbox, read-only at /inbox, for an armed attempt only; undefined leaves the argv byte-identical.
			steerInboxDir: steerArmed && !stdinSteered ? inboxDir : undefined,
			// Issue #888, part 3: the renewed credentials' folder, read-only at /run/pi-dispatch/credentials; undefined when not armed.
			credentialsDir: credentialsDir ?? undefined,
			answerDir: answerDir ?? undefined, // issue #1567: read-only at /run/pi-dispatch/answer; undefined when it may not wait
			...(secretFilesDir !== null ? { secretFilesDir: join(secretFilesDir, SECRET_FILES_SUBDIR), secretFileNames: fileNames } : {}),
			globalPiDir, // undefined/null -> docker-run's guard skips the /opt/pi-global mount
			name,
			size, // issue #596: memory, swap equal to it, the CPU weight and /dev/shm, through containerSpec's one function
			hostCpus, // issue #596: the `--cpus` ceiling every job shares; null leaves the flag off
			cpuBudgetCenti, // issue #596, phase 2: the host's CPU budget, the ceiling while it is in force
			network, // REQ-EGRESS-ALLOWLIST: null when no policy is armed, and the flag is then absent
			user, // issue #341: the worker's own "<uid>:<gid>" on a daemon that enforces bind-mount ownership, else null
			cidFile, // issue #345: where the CLI writes this attempt's container ID, read below when the run exits "never started"
			// Issue #355. `=== true`, so only the processor's boolean re-owns anything. The workspace is relabelled only when the
			// worker made it: a forge job's is its own clone under the job dir, a local job's IS the operator's folder, which a
			// private label would take from every other container and from the operator's own labelling.
			relabel: relabel === true,
			// Both facts, the kind the preparers branch on AND containment in this job's own directory, so a kind added later
			// that works on a folder in place fails closed rather than relabelling it. A folder's task (issue #1358) runs on a copy.
			workspaceOwned: (job?.kind !== "local" || folderTaskOfJob(job) !== null) && insideDir(prepared.jobDir, prepared.workspace),
			// Issue #834: a merge review reads the pull request's head and writes only its verdict to the outbox.
			workspaceReadOnly: Boolean(job.answerDraft || job.watch || job.questionGrouping || job.modelPoolCheck || job.dispatcherDecision || job.council || job.purpose === "merge-review" || job.taskDraft || job.fixDraft),
			// Issue #545: `-i`, so the container's stdin is the pipe the key is written to. Absent otherwise, and the argv is
			// byte-identical to one built before the signed exit line.
			...(exitKey !== null ? { extraFlags: ["-i"] } : {}),
			// Issue #704 part 3: absent without a bundle, so every other build is byte-identical.
			...(bundleKeys !== null && typeof bundleKeys === "object" ? { bundleKeys } : {}),
		};
		const args = beforeSpawn(() => buildArgs(buildOpts));
		// Issue #1114: the CLI child's environment, built from the job's env and this worker's own, then held against the
		// argv before anything spawns: env flags that are not exactly `jobEnvArgs`'s (a credential's value on the argv, one
		// dropped, an entry the map does not hold, a wrong value), or a bare name whose value is not this job's, are refused
		// here, on the path a refused argv already takes (a plain throw, so nothing is spawned and the processor treats it as
		// any builder refusal). Null for a venue that passes none (openshell), whose spawn is unchanged.
		const spawnEnv = clientEnv === null ? null : beforeSpawn(() => {
			const built = clientEnv(buildOpts.env);
			assertJobEnvArgv(args, buildOpts.env, built);
			return built;
		});
		// Issue #1114: a credential the rule kept on the argv (a name the client acts on, a case twin of another name, a name
		// no shell can spell, a proxy variable the worker did not write), said by name, never value, so the operator can
		// rename it. Not a `run.secretFiles` variable: its value is the file's path, never the secret (the redactor leaves
		// those names out above for the same reason, and so does doctor).
		if (spawnEnv !== null) {
			const kept = jobEnvArgs(buildOpts.env, { workerSet: egressEnv({ proxy: egressProxy, armed: egress }) }).kept.filter((n) => !fileNames.includes(n));
			if (kept.length > 0) log("secret_env_on_argv", { container: name, names: kept });
		}

		// Issue #596: the memory bound this container actually got, in bytes, read off the argv the runtime is handed (both
		// builders spell it `--memory=`, from the job's size), never re-derived from the environment or the size. The
		// processor confirms an OOM only when the run's peak reached 90% of it. null when the argv names none.
		const memoryLimit = memoryLimitOf(args, buildOpts);
		if (!args.some((a) => typeof a === "string" && a.startsWith("--cpus="))) log("cpu_ceiling_unknown", { container: name });
		if (Array.isArray(unenforced) && unenforced.length > 0) log("size_bound_unenforced", { container: name, flags: unenforced.filter((f) => typeof f === "string" && /^--[a-z-]{1,32}$/.test(f)) });

		// REQ-EGRESS-ALLOWLIST. This job's own --internal network, created here rather than at boot because
		// it holds exactly two endpoints -- this container and the proxy -- and that is what makes job-to-job
		// traffic structurally impossible rather than merely discouraged. A shared network could not do it:
		// `enable_icc=false` would block job-to-job AND job-to-proxy, since ICC governs every container pair
		// on the bridge and the proxy is a container.
		//
		// A failure to build it is INFRA, not policy: nothing has been spent, a retry may well succeed, and
		// `container-never-started` is literally true, so the reservation is given back (processor.mjs).
		if (network && !(await createJobNetwork(spawnFn, { network, proxy: egressProxy, bin }))) {
			removeInbox();
			removeCredentials();
			throw new InfraRetry("container-never-started", { reason: "container-never-started" });
		}

		// Issue #918 (DES-PRIVATE-ENDPOINT-GRANTS): the proxy has just joined this job's network, so its address there is one
		// no other live network has. Any grant left in that subnet by a network that is gone is cleared FIRST (the guarantee:
		// a job never inherits another's grant), then a job granted private endpoints gets its own, read back through the
		// helper inside the proxy as squid's user, before anything runs. A failure is INFRA and spent nothing: the network
		// goes, and the job is retried, never started without the grant it was given or with one it was not.
		const grantIds = Array.isArray(privateEndpoints) ? privateEndpoints.map((e) => e.id) : [];
		let granted = false;
		let granteeAddresses = [];
		// Issue #1416: the job's own hosts, from the files as they are now, in the same grant. The processor refused the job free
		// when the proxy does not hold such lists; asked again here, since a list may have come since, and a job is never started
		// as if a block held that does not.
		let ownLists = network && grantsDir && jobEgress ? jobEgress.listsOf(job) : NO_LISTS;
		let relayed = network && grantsDir && jobEgress && relayGrant?.mode === "enforce" ? relayGrant.providers.map((name) => new URL(RELAY_PROVIDERS[name].origin).hostname) : [];
		const proof = hasLists(ownLists) || hasAnySite(ownLists) || relayed.length > 0 ? await jobEgress.held({ spawnFn, bin, proxy: egressProxy ?? DEFAULT_EGRESS_PROXY }) : null;
		const listsHeld = proof?.held === true;
		if (hasAnySite(ownLists) && !(listsHeld && proof.anySite === true)) {
			// Issue #1876: a proxy that cannot hold the job to the public internet opens nothing more. The job has the lists, as before.
			log("any_site_unheld", { container: name, why: proof.why ?? (listsHeld ? "older-proxy" : "unread") });
			ownLists = withoutAnySite(ownLists);
		}
		if (relayed.length > 0 && !listsHeld) {
			// Issue #1311: the job has no key to use there, so a proxy that cannot close it for one job is no reason to hold the job.
			log("model_relay_hosts_open", { container: name });
			relayed = [];
		}
		const lists = withoutRelayed(ownLists, relayed);
		if (network && grantsDir) {
			const holds = !hasLists(lists) || listsHeld;
			const answer = holds
				? await grantOnAttach({ spawnFn, bin, proxy: egressProxy ?? DEFAULT_EGRESS_PROXY, network, dir: grantsDir, ids: grantIds, lists, ...(grantFs ? { fs: grantFs } : {}) })
				: { ok: false, why: "lists-unheld" };
			if (!answer.ok) {
				log("endpoint_grant_failed", { network, why: answer.why });
				try {
					removeGrantsOf({ dir: grantsDir, network, ...(grantFs ? { fs: grantFs } : {}) });
				} catch {
					// the next attach on this subnet clears it
				}
				removeInbox();
				removeCredentials();
				await removeJobNetwork(spawnFn, { network, proxy: egressProxy, bin });
				throw new InfraRetry("container-never-started", { reason: "container-never-started" });
			}
			granted = grantIds.length > 0 || hasLists(lists) || hasAnySite(lists);
			granteeAddresses = answer.addresses;
		} else if (grantIds.length > 0 && egress) {
			// A job the processor granted endpoints to, on a runtime this worker gave no grant folder: refused rather than run
			// without what its trigger says it may reach. Not reachable in a wired worker (both armed runtimes get one).
			removeInbox();
			removeCredentials();
			if (network) await removeJobNetwork(spawnFn, { network, proxy: egressProxy, bin });
			throw new InfraRetry("container-never-started", { reason: "container-never-started" });
		}
		// Issue #1416: what the proxy refuses at this address is this job's from here on, with the secrets this run has held by then.
		const refusals = network && jobEgress ? jobEgress.opened({ spawnFn, bin, proxy: egressProxy ?? DEFAULT_EGRESS_PROXY, network, job, jobId: jobId ?? name, secrets: () => retainedSecrets, addresses: granteeAddresses, ...(relayed.length > 0 ? { relayed } : {}), ...(hasAnySite(lists) ? { anySite: true } : {}) }) : null;
		// Before every removal of this network below: a grant goes before its network, so the subnet the network frees can
		// never meet a grant that still names one of its addresses. A grant that cannot be removed is said; the next attach
		// on its subnet clears it.
		const dropGrant = () => {
			refusals?.close();
			if (!granted) return;
			try {
				removeGrantsOf({ dir: grantsDir, network, ...(grantFs ? { fs: grantFs } : {}) });
			} catch (err) {
				log("endpoint_grant_unremovable", { network, code: typeof err?.code === "string" ? err.code : null });
			}
			granted = false;
		};

		// Issue #683: a copying venue's create and upload, before anything spawns the job. Its teardown is owed from the
		// moment it begins, so a stage that fails half way (a sandbox made, an upload refused) is still deleted.
		let staged = false;
		const teardown = async () => {
			if (!staged || typeof teardownRun !== "function") return;
			try {
				await teardownRun({ opts: buildOpts });
			} catch {
				// best effort: the reaper deletes what this left, by the job's label
			}
		};
		if (waking !== null) {
			try {
				writeAnswerFile(answerDir, waking);
			} catch (cause) {
				removeInbox();
				removeCredentials();
				dropGrant();
				if (network) await removeJobNetwork(spawnFn, { network, proxy: egressProxy, bin });
				throw new InfraRetry("container-never-started", { cause, reason: "container-never-started" });
			}
		}
		if (typeof stageRun === "function") {
			staged = true;
			try {
				// Issue #684: the job and the pickup's endpoint snapshot ride with it, for the venue's per-job network policy.
				await stageRun({ args, opts: buildOpts, signal, job, modelEndpoints });
			} catch (cause) {
				await teardown();
				removeInbox();
				removeCredentials();
				dropGrant();
				if (network) await removeJobNetwork(spawnFn, { network, proxy: egressProxy, bin });
				if (cause instanceof InfraRetry) throw cause;
				throw new InfraRetry("container-never-started", { cause, reason: "container-never-started" });
			}
			// A stop that landed while the venue was still creating or uploading (the job's timeout, a shutdown): its own
			// stop found nothing to delete yet, so nothing would stop the exec. The run ends here, as stopped, and the
			// teardown deletes what the stage made.
			if (signal?.aborted) {
				await teardown();
				removeInbox();
				removeCredentials();
				dropGrant();
				if (network) await removeJobNetwork(spawnFn, { network, proxy: egressProxy, bin });
				return { code: 137, aborted: true, started: false, turns: null, tokens: null, session: null, usage: null, context: null, exitReason: null };
			}
		}
		// Clone, network setup or venue preparation can consume the initial lease. The last check is on
		// the host clock immediately before spawn, never a fresh wall-clock assumption after preparation.
		if (renewableAuth.some((snapshot) => !Number.isSafeInteger(snapshot.deadlineAt) || snapshot.deadlineAt - activityClock() <= AUTH_RENEWABLE_MIN_RUNWAY_MS) || mcpGrants.some((grant) => mcpGrantEnds(grant) && grant.expiresAt - activityClock() <= CREDENTIAL_STOP_BEFORE_MS)) {
			await teardown();
			removeInbox();
			removeCredentials();
			dropGrant();
			if (network) await removeJobNetwork(spawnFn, { network, proxy: egressProxy, bin });
			throw new InfraRetry("a renewable credential ran short before container start", { fault: "provider", reason: "container-never-started" });
		}

		// Issue #643: the live transcript publisher, opened only beside a transcript file, an opener and a job id. Its
		// redactor is built from THIS job's env (the secret-bearing keys, redact-secrets.mjs) plus the two credentials that
		// are not in it by name or at all: the minted token and the exit-line key. An opener that throws costs the stream,
		// never the run.
		let live = null;
		// Question grouping reads the canonical (raw) transcript after promotion. Keep the exact job-env
		// redactor available even when live streaming is disabled: token shapes alone miss forwarded values.
		try { Object.defineProperty(prepared, "questionRedact", { value: redact, configurable: true }); }
		catch { log("question_redactor_unavailable", {}); }
		try { Object.defineProperty(prepared, "requestForge", { value: requestForge, configurable: true }); }
		catch { log("request_forge_unavailable", {}); }
		if (job.watch || job.workflowStep) Object.defineProperty(prepared, "watchRedact", { value: redact, configurable: true });
		// Issue #645: a container whose unpause failed UNPAUSE_TRIES times never runs again, and the worker would wait on it
		// for the whole job timeout. It is killed (SIGKILL reaches a frozen container: the runtime thaws it to deliver it),
		// then removed if the kill was refused, and the run ends as an infrastructure exit (`checkpointStopped`).
		let checkpointStopped = false;
		const stopFrozen = async () => {
			checkpointStopped = true;
			log("checkpoint_container_stopped", { container: name });
			const killed = await dockerStep(spawnFn, ["kill", name], checkpointStopTimeoutMs, bin);
			if (killed.code !== 0) await dockerStep(spawnFn, ["rm", "-f", name], checkpointStopTimeoutMs, bin);
		};
		// Issue #686: on a copying venue the host file is the upload's copy, never written while the job runs, so it is not
		// tailed: the transcript is the stderr records' (`stdioArmed`) or there is none (`liveSkipped`).
		if (liveReadable && liveSkipped === null && (stdioArmed || transcriptDir)) {
			try {
				// `workerSet`: the proxy variables count as structural only with the values this worker wrote for this job's
				// egress; a proxy URL an operator forwarded with PI_EGRESS=0 is redacted like any other forwarded value.
				// `job` (issue #644) for its two switches, `progress` (read phases) and `statusComment` (the forge comment).
				// `checkpoint` (issue #645): the open args this side adds to the processor's, the container's name and venue
				// verbs, the workspace and job dir, and `onStop` for an unpause that never took. Only for an armed job.
				const checkpointArgs = armed
					? {
							...checkpoint,
							secretValues: retainedSecrets,
							containerName: name,
							pause: typeof pause === "function" ? pause : null,
							unpause: typeof unpause === "function" ? unpause : null,
							workspace: prepared.workspace ?? null,
							jobDir: prepared.jobDir ?? null,
							onStop: () => stopFrozen(),
						}
					: null;
				// The stdio source has no file; a checkpoint copies a host file, so none is opened on it (a copying venue refuses
				// `run.recover` before spend). The steer acks ride it as they ride a tailed file (issue #686): the records are
				// the session's lines, so a delivered message's `custom_message` reaches the ack consumer the same way.
				const source = stdioArmed ? { source: "stdio", file: null } : { file: join(transcriptDir, LIVE_FILE_NAME) };
				// Issue #1713: whose the lines before this attempt are, where they are not simply an earlier run's: a recovered or woken run's own, or
				// also those of the session it went on from. A woken run's preparation knows whether one was found; a recovery's staged file does not say.
				const wentOn = recovering === true ? job.resume === true || job.fork !== undefined : prepared.session?.resume === true;
				const priorOf = recovering === true || waking !== null ? (wentOn ? "either" : "own") : null;
				live = openLiveTranscript({ ...source, jobId, redact, job, ...(skillSteps !== null ? { skillSteps, carrySteps: recovering === true || waking !== null } : {}), ...(priorOf === null ? {} : { priorOf }), ...(checkpointArgs && !stdioArmed ? { checkpoint: checkpointArgs } : {}), ...(steerAck ? { steer: steerAck } : {}) }) ?? null;
			} catch {
				live = null;
			}
		}
		// Issue #644: no publisher means no progress, so a trigger's `run.statusComment` cannot be honoured. Said once, by
		// reason: both switches off (no opener), or no transcript file or job id to read progress from. Issue #686: a
		// copying venue's skipped transcript is `no-transcript` too (its own reason is on `live_transcript_skipped`); before
		// the openshell bundle was handed the opener it read `progress-off` there, which named the wrong switch.
		if (job?.statusComment === true && live === null) log("status_comment_skipped", { jobId: jobId ?? null, reason: typeof openLiveTranscript === "function" ? "no-transcript" : "progress-off" });
		// Bounded and never throwing (live-transcript.mjs); called at most once, and always BEFORE this function resolves,
		// so before the processor's `finally` removes the job directory the file lives in.
		const finishLive = async (outcome) => {
			try {
				await live?.finish(outcome);
			} catch {}
		};
		// Issue #646: an armed attempt whose tail could not be opened can deliver messages that no ack will ever count; they
		// settle as late. Said, never silent.
		if (steerArmed && live === null) log("steer_acks_unread", { container: name });
		// Issue #646: the relay's end, AFTER the tail's final read (`finishLive`), so a last-moment ack is handed to the relay
		// and marked before the liveness keys go; the settle step's close (index.mjs) then sees it as delivered. Once.
		let relayStopping = null;
		const stopRelay = () => {
			relayStopping ??= (async () => {
				try {
					await steerAck?.drain();
				} catch {}
				try {
					await relay?.stop();
				} catch {}
			})();
			return relayStopping;
		};
		// Issue #645: the checkpoint handle the opener built for an armed job, or null. Never throws (run-checkpoint.mjs).
		const ckpt = live?.checkpoint && typeof live.checkpoint.close === "function" ? live.checkpoint : null;
		const closeCheckpoint = async () => {
			try {
				return await ckpt?.close();
			} catch {
				return null;
			}
		};
		// What the processor is handed: `exit()` once the container is dead (an infra exit of an armed job), `close()`
		// before its cleanup, `stats()` for the record's counts. Spread only when there is a handle, so every other run
		// resolves the very object it always did.
		const checkpointResult = ckpt
			? {
					checkpoint: {
						exit: (opts) => ckpt.exit(opts),
						close: () => closeCheckpoint(),
						stats: () => ckpt.stats(),
					},
				}
			: {};
		if (live !== null && typeof onLive === "function") {
			try {
				onLive(finishLive);
			} catch {}
		}

		// Host-side per-job log sink, teed off `onOutput`. `name` is `pi-job-<jobId>`; the sink
		// sanitizes internally. No container mount, no env var -- the sink lives on this side only.
		// Issue #683: a staged venue's teardown is owed from here, so a synchronous throw before the `try` below still
		// deletes what the stage made.
		let sink;
		try {
			sink = openJobLog(name, { exitKey, ...(captureRedactor ? { captureRedactor } : {}), ...(job.watch || job.answerDraft || job.taskDraft || job.fixDraft ? { suppressCapture: true } : {}) });
		} catch (error) {
			await teardown();
			// Issue #918: this path never removed the job's network (the boot reaper takes it); the grant goes now, so it
			// does not wait for the reaper.
			dropGrant();
			removeInbox();
			removeCredentials();
			throw error;
		}
		// Issue #596: the head of the CLI's stderr, kept only to recognise the runtime's refusal of a stale `--cpus`
		// (`cpuRangeRefusal`). Bounded, and never logged: only the count it names leaves this function.
		let stderrHead = "";
		const STDERR_HEAD_MAX = 4096;
		// Issue #686: an armed attempt's stderr goes through the record demux first. Records are verified under THIS
		// attempt's exit key against the string in the container's PI_JOB_ID (`name`, as the steer ack's `ackRunId`), and
		// their lines pushed into the publisher; every other byte is passed on unchanged to the tee and the head below.
		// Demuxed even when the opener returned no publisher, so the records never reach the job log or the terminal.
		// Issue #888: the worker's activity backstop, for a runner too wedged to stop its own job. Built here so the stderr
		// demux below can hand it the counters; its clocks start at the spawn (`armActivity`), and a stop it asks for goes
		// through the processor's own abort (`requestStop`), the path every worker-initiated stop takes.
		let backstop = null;
		let backstopTimer = null;
		const noStep = (facts) => {
			try {
				noteNoStep?.(facts);
			} catch {}
		};
		const stopBackstop = () => {
			if (backstopTimer !== null) activityTimers.clearInterval(backstopTimer);
			backstopTimer = null;
			// Issue #1634: a run that ended, or whose container is frozen on a question, is not one without a step.
			noStep(null);
		};
		const startBackstop = () => {
			backstop = makeActivityBackstop({
				idleMs: activityWatch.idleMs,
				stallMs: Number.isSafeInteger(activityWatch.stallMs) ? activityWatch.stallMs : null,
				now: activityClock,
				onStop: (reason) => {
					log("activity_backstop_stop", { container: name, reason });
					try {
						requestStop?.(reason);
					} catch {}
				},
			});
			backstopTimer = activityTimers.setInterval(() => {
				if (activityChannel === "file") backstop.observe(readActivity(transcriptDir));
				backstop.check();
				noStep({ lastStepAt: backstop.state.lastStepAt, by: backstop.state.by });
			}, activityPollMs);
			backstopTimer?.unref?.();
		};
		const armActivity = () => {
			if (activityChannel === null || backstop !== null) return;
			startBackstop();
			// The wall clock this job carried until now is handed over to the watch (index.mjs clears it), unless the job keeps
			// it: a credential that expires while it runs and that nothing renews (`keepWallClock`) still bounds it, and the
			// record says which.
			if (!keepWallClock) {
				try {
					onActivityArmed?.();
				} catch {}
			} else {
				try {
					noteActivity?.({ basis: "wall-clock", why: activityWatch.why ?? null });
				} catch {}
			}
			// Issue #888, part 3: the renewals, from the spawn, for as long as the container runs. A credential that cannot be
			// renewed before it runs out stops the job through the processor's own abort (`credential-expired`).
			if (credentialsDir !== null) {
				refresher = makeCredentialRefresher({
					dir: credentialsDir,
					forge: credentialRefresh?.forge ?? null,
					subscriptions: credentialRefresh?.subscriptions ?? [],
					extend: credentialRefresh?.extend,
					current: credentialRefresh?.current,
					watch: credentialRefresh?.watch,
					relay: relayGrant,
					...(mcpGrants.length > 0 ? { mcp: mcpGrants, mcpCurrent: credentialRefresh.mcpCurrent, mcpWatch: credentialRefresh.mcpWatch } : {}),
					now: activityClock,
					timers: activityTimers,
					onCredentials: registerCredentials,
					log: (event, fields) => log(event, { container: name, ...fields }),
					onExpired: () => {
						try {
							requestStop?.("credential-expired");
						} catch {}
					},
					onHelperEnded: credentialRefresh?.onHelperEnded,
				});
				refresher.start();
			}
		};
		// Ends the reads, once, and hands the record what the backstop saw (this worker's clock): through `noteActivity`, so
		// the result this function resolves stays exactly what it always was. Only for an attempt the watch was wanted for.
		let activityNoted = false;
		const disarmActivity = () => {
			stopBackstop();
			refresher?.stop();
			removeCredentials();
			if (activityNoted || !activityWanted) return;
			activityNoted = true;
			try {
				noteActivity?.(backstop !== null ? { channel: activityChannel, lastStepAt: new Date(backstop.state.lastStepAt).toISOString(), lastActivityAt: new Date(backstop.state.lastActivityAt).toISOString(), ...(backstop.state.by === null ? {} : { keptAliveBy: backstop.state.by }) } : { channel: null, unavailable: activityUnavailable });
			} catch {}
		};
		// Issue #1567: what the wait does to this container (question-pause.mjs decides when). `closing` is the signed line it is closed on:
		// the container is then killed, and this attempt answers as the run that line describes, one that ended on its question.
		let closing = null;
		// The line a container waits on, from its freeze until it says that it read its answer: one that ends before that ended the same way, its question open.
		let frozenOn = null;
		const readWaits = new Set();
		const answerRead = async (wait) => {
			for (const end = Date.now() + answerReadMs; !readWaits.has(wait) && Date.now() < end; ) await new Promise((resolve) => setTimeout(resolve, 100));
			return readWaits.has(wait);
		};
		const boxOf = (line) => ({
			// Everything that counts a silent container's time stops first, and a checkpoint in flight ends, since its own freeze
			// would be undone by this one's thaw or undo it.
			async freeze() {
				stopBackstop();
				refresher?.suspend();
				try {
					await ckpt?.pending?.();
				} catch {}
				const froze = await pause(name);
				if (froze?.ok !== true) {
					// A runtime that will not (rootless Podman under cgroup v1): the run ends on its question as ever, and the page says why.
					log("question_pause_failed", { container: name, reason: froze?.reason ?? "unknown" });
					pausing.skipped?.("venue");
				}
				if (froze?.ok === true) {
					// Issue #1311: nothing in it calls a model now, so a token copied out of it is worth nothing while it waits.
					relayGrant?.withdraw();
					frozenOn = line;
					// Issue #1622: before the question is published, so that no reply to it, however quick, goes to a run that reads nothing.
					// A run that takes no messages says it too: another run on its item may (`pausing.asks`).
					await relay?.pause?.();
					await pausing.asks?.(true);
				}
				return froze?.ok === true;
			},
			// Its fresh credentials and then the answer are in place before anything in it runs again.
			async thaw({ waitedMs, text, settled, last = async () => true }) {
				if (refresher !== null && !(await refresher.resume())) return "credential";
				try {
					writeAnswerFile(answerDir, { wait: line.wait, waitedMs, text, settled });
				} catch (error) {
					log("question_answer_unwritten", { container: name, code: typeof error?.code === "string" ? error.code : "error" });
					return "answer-unwritten";
				}
				if (!(await last())) return "failed";
				let thawed = await unpause(name);
				if (thawed?.ok !== true) thawed = await unpause(name);
				// Neither try may have been told of a thaw that took: a second one of a container that runs fails too. The container says it itself, by the
				// line that it read its answer, which is there well inside this bound.
				if (thawed?.ok !== true && !(await answerRead(line.wait))) {
					log("question_thaw_failed", { container: name, reason: thawed?.reason ?? "unknown" });
					return "thaw-failed";
				}
				if (backstop !== null) startBackstop();
				void relay?.resume?.();
				void pausing.asks?.(false);
				return null;
			},
			// SIGKILL, never a stop: a stop's SIGTERM would wait in the frozen container and be the first thing a thaw runs.
			async kill({ asleep = false } = {}) {
				closing = { ...line, asleep };
				const killed = await dockerStep(spawnFn, ["kill", name], checkpointStopTimeoutMs, bin);
				const gone = killed.code === 0 || (await dockerStep(spawnFn, ["rm", "-f", name], checkpointStopTimeoutMs, bin)).code === 0;
				// A runtime that answers neither leaves this attempt's client waiting for good, as an abort's own bound says (issue #1104).
				if (!gone) armClientKill();
			},
		});
		// Issue #1104: the evidence that this attempt's container ran, for a result whose CLI child had to be killed
		// (`started` in the close handler): any stdout byte (nothing but the container's own output reaches the CLI's
		// stdout), any record that verified under this attempt's key, or any activity reading. Set by the listeners below.
		let sawOutput = false;
		// Issue #1864: a byte shows that the container ran, not that its runner got as far as a model. The runner writes
		// `usage_meter` while it loads, and one that hung there ended as `idle` with no second try. It says `activity_watch` last,
		// before its first prompt, and `model_asked` at a call an extension makes while it loads. So where its meter line promises
		// that one (`firstCall`), only those two, or the exit line of a runner that ended by itself, are the evidence. An image
		// that promises nothing keeps the old rule, and so does a run that asks its model with no watch line: a mode with no pi
		// session, a watch (its deciding model is asked before one) and another agent's job. A paid call may be behind any byte there.
		let sawWorkLine = false, sawExitLine = false, saysFirstCall = false;
		const saysWatchFirst = agentStart === null && !job.watch && !asksWithNoSession(job);
		let sawRecord = false;
		const recorded = (fn) => (...args) => {
			sawRecord = true;
			return fn(...args);
		};
		const demux = stdioArmed
			? makeDemux({
					key: exitKey,
					runId: name,
					onBaseline: recorded((size) => live?.setBaseline?.(size)),
					onLine: recorded((line, end) => live?.push?.(line, end)),
					onGap: recorded((missing) => live?.skip?.(missing)),
					onReset: recorded((size) => live?.reset?.(size)),
					// Issue #888: the activity counters, as the file on a binding venue holds them.
					onActivity: recorded((bytes) => backstop?.observe(parseActivityCounters(Buffer.from(bytes).toString("utf8")))),
				})
			: null;
		let demuxEnded = false;
		// A demux that threw is not asked again for this attempt (none is known to throw). Its error carries what that chunk
		// had already passed on and the part of it not yet read, so the output is exactly: those passed bytes, then what it
		// held (`end()`), then the unread rest, then every later chunk as it comes. No byte twice, and no completed
		// record's bytes. A throw that carries neither (not the demux's own) passes the chunk on whole.
		let demuxFailed = false;
		const endDemux = () => {
			if (demux === null || demuxEnded) return Buffer.alloc(0);
			demuxEnded = true;
			const counts = demux.stats();
			// Counts only, never a payload: a forged record is the agent's text.
			if (counts.unverified > 0) log("transcript_record_unverified", { container: name, count: counts.unverified });
			if (counts.replayed > 0 || counts.gaps > 0 || counts.oversize > 0) log("transcript_record_dropped", { container: name, replayed: counts.replayed, gaps: counts.gaps, oversize: counts.oversize });
			return demux.end();
		};

		// Issue #1021: how long this container took to start, as two numbers from one instant taken just before the spawn, on
		// a run whose argv carries the cidfile (a binding venue's run, which creates and starts in the one call). An exec into
		// a sandbox made at create (openshell) carries none and times nothing: its spawn starts no container, so a number
		// from it would mean something else under the same name. `container_created` is the create (`watchCreated`).
		// `container_first_output` is the first stdout bytes the child hands over: an UPPER bound on the whole start (the
		// create, the start, node's boot, the runner's imports and its session setup), because nothing reaches the CLI's
		// stdout but the container's own: the docker and Podman CLIs print their warnings and errors on stderr (the
		// `cpuRangeRefusal` read of stderr relies on it), and the image's supervisor and entrypoint print nothing there
		// before the runner does. The runner's first line comes before its first model call on every job whose idle watch
		// is armed (`activity_watch`: an image that honours `idleWatch`, and the idle limit is never off), earlier with
		// staged packages (`packages_loaded`). Without such a line the bound is whatever writes first, a job's own tool or
		// at the latest the exit line, so it can be the whole run: an upper bound, never the start itself. A small create
		// and a large first output is a slow start or anything after it before the container's first line reached the CLI,
		// its boot or the output's way back (issue #1040: with containerd stopped right after a container had started,
		// docker's `StartedAt` 21 ms, the first output came at 8086 ms). Two events, each said when it happens, rather than
		// one field: while a container is slow to its first line, a create line with no first output after it is the
		// evidence, and a container that never writes still has its create. Nothing is said for one that writes no stdout.
		// Each line carries its wall time (`time`, from the worker's log closure, issue #1040), so the spawn is `ms` before
		// the first output line's `time`.
		let stopCreated = () => {};
		// Issue #1147: the running job's egress check (`watchJobEgress`), from the spawn until it is stopped after the run and
		// BEFORE the grant and the network go below; a job with no network of its own (egress off, a venue with its own layer)
		// has none.
		let stopEgress = async () => null;
		// Issue #1104: whether this attempt's CLI child had to be killed after the abort (`RUN_CLIENT_KILL_MS`). Read by the
		// close handler for the result and by the `finally` below, whose runtime steps are then bounded.
		let clientKilled = false;
		let armClientKill = () => {};
		// Issue #1843: the agent's own user, once the runner asked for it, and the talk it handed over.
		let holder = null;
		let agentTalk = null;
		const startAgent = (asked) => {
			log("agent_started", { container: name, agent: agentStart.agent });
			holder = startHolder({ bin, name, agent: agentStart.agent, asked, signIn: agentStart.signIn, talk: agentStart.talk ?? null, spawnFn, onTold: ({ signIn, talk }) => {
				if (talk !== undefined) { agentTalk = talk; return; }
				retainedSecrets.push(...signInSecrets(signIn));
				currentRedactor = makeRedactor({ values: retainedSecrets });
				// One that could not be kept is not this run's fault: the next one asks for a new sign-in.
				try { agentStart.onSignIn?.(signIn); } catch { log("agent_sign_in_not_kept", { container: name, agent: agentStart.agent }); }
			} });
		};
		const run = new Promise((resolve, reject) => {
			noStoreInFolder();
			const timed = args.includes(`--cidfile=${cidFile}`);
			const startClock = createdCheck.now ?? (() => Date.now());
			const spawnedAt = startClock();
			if (timed) stopCreated = watchCreated({ cidFile, fs, onCreated: (ms) => log("container_created", { container: name, ms }), ...createdCheck, since: spawnedAt });
			if (network) stopEgress = watchJobEgress({ spawnFn, bin, proxy: egressProxy ?? DEFAULT_EGRESS_PROXY, network, grantsDir, ids: grantIds, grantFs, log, ...(jobEgress && grantsDir ? { lists, listsOf: (before) => withoutRelayed(jobEgress.listsOf(job, before), relayed), held: () => jobEgress.held({ spawnFn, bin, proxy: egressProxy ?? DEFAULT_EGRESS_PROXY }), onGrant: () => (granted = true) } : {}), ...(refusals ? { onAddresses: (held) => refusals.at(held), onAnySite: (on) => refusals.anySite?.(on) } : {}), ...(typeof teardownRuntime === "function" ? { readRuntime: async () => teardownRuntime(job) } : {}), ...egressCheck }).stop;
			// Issue #1114: `env` only beside a client env; without one (openshell) the options are exactly what they were.
			const child = spawnFn(bin, args, { stdio: [exitKey !== null ? "pipe" : "ignore", "pipe", "pipe"], ...(spawnEnv !== null ? { env: spawnEnv } : {}) });
			if (timed) child.stdout?.once?.("data", () => log("container_first_output", { container: name, ms: Math.max(0, Math.round(startClock() - spawnedAt)) }));
			// Issue #888: the container exists from here, so the backstop's clocks start now.
			armActivity();
			// Issue #1104: the client's bound, armed once the job's signal has aborted (at once when it already had: the abort
			// landed between this function's entry and the spawn, while its stop found no container). The stop the abort sent
			// (index.mjs `onAbort`) ends the container and so this child well inside the bound on a runtime that answers;
			// past it the child is waiting on a runtime that does not, and is killed, so the `close` below ends the attempt.
			// Cleared at the child's `close` or `error`, so a child that ended in time is never signalled.
			let childEnded = false;
			let killTimer = null;
			armClientKill = () => {
				if (childEnded || killTimer !== null) return;
				killTimer = setTimeout(() => {
					killTimer = null;
					if (childEnded) return;
					clientKilled = true;
					log("run_client_killed", { container: name, afterMs: clientKillMs });
					try {
						child.kill?.("SIGKILL");
					} catch {
						// already gone: its `close` comes anyway
					}
				}, clientKillMs);
			};
			const disarmClientKill = () => {
				childEnded = true;
				if (killTimer !== null) clearTimeout(killTimer);
				killTimer = null;
				signal?.removeEventListener?.("abort", armClientKill);
			};
			if (signal?.aborted) armClientKill();
			else signal?.addEventListener?.("abort", armClientKill, { once: true });
			// Issue #686: a stdin-steered attempt's key is frame 1, written at the spawn, and the pipe is NOT closed: it is
			// handed to the relay, which writes each message as a frame after it and closes the pipe at its stop. The relay
			// writes nothing before the publisher's baseline (the runner's signed baseline record and the lines up to it, so a
			// resumed transcript's acks are known first). The runner reads exactly frame 1 before pi loads, so the key is out
			// of the pipe before any tool exists, as on every other attempt.
			if (stdinSteered) {
				child.stdin?.on("error", () => {});
				const first = keyFrame(exitKey);
				try {
					child.stdin?.write(first);
				} catch {}
				relay?.attach?.(child.stdin, { written: first.length });
				// The baseline, when this side already knows it: a job with no staged session (not a resume, not a recovery)
				// uploads the empty live file the preparer made, so its transcript has no prior line and nothing to
				// re-baseline against. Released here, at the spawn, rather than when the runner's baseline record comes back
				// over stderr (about 600 ms in, measured on Docker): a message queued before the start then reaches the runner
				// before its first agent_start, where pi polls its steering queue once before the first model call, instead
				// of racing the run. A staged transcript waits for the record as before (the ack's `onBaseline` is once only).
				if (!prepared.session && recover !== true) {
					try {
						steerAck?.onBaseline();
					} catch {}
				}
			}
			try {
				live?.start();
			} catch {}
			// Issue #646: registered live with the container, so a push is accepted only while there is a run to read it.
			void relay?.start();
			if (exitKey !== null && !stdinSteered) {
				// Written and closed at once: the runner drains stdin to EOF before anything else runs, so the key is out of
				// the pipe before any tool exists. A CLI that died first makes this EPIPE, which is the run failing, reported
				// by `error` or `close` below; the listener only keeps the write's own error from crashing the worker.
				child.stdin?.on("error", () => {});
				child.stdin?.end(`${exitKey}\n`);
			}
			// A throwing sink.write is swallowed so a misbehaving sink cannot break the tee or hang the run.
			const tee = (chunk, channel = "stdout") => {
				displayOutput(chunk, channel);
				try {
					sink.write(chunk, channel);
				} catch {}
			};
			child.stdout?.on("data", tee);
			// Issue #1023: the container is up at its first output (or at the child's end, below), which is when this run
			// stops being a start the retention sweep waits for. On every chunk, since the report is idempotent and a
			// spawn seam need not have `once`.
			child.stdout?.on("data", containerUp);
			// Issue #1104: a stdout byte is the container's own (`sawOutput` says why), so its evidence that it ran.
			let startText = "";
			child.stdout?.on("data", (chunk) => {
				if (chunk?.length > 0) sawOutput = true;
				if (sawWorkLine || !saysWatchFirst) return;
				// Read from the start, since a chunk can end inside a word. Glued to another write these words count too.
				startText += String(chunk);
				sawWorkLine = startText.length > START_TEXT_MAX || startText.includes(WATCH_LINE) || startText.includes(ASKED_LINE);
				sawExitLine = startText.includes(EXIT_LINE);
				// The first meter line is the runner's own: no extension is loaded before it, so none can write one that promises more.
				const meterAt = startText.indexOf(METER_LINE), meterEnd = meterAt < 0 ? -1 : startText.indexOf("\n", meterAt);
				if (meterEnd > 0) saysFirstCall = startText.slice(meterAt, meterEnd).includes('"firstCall":"said"');
				if (sawWorkLine) startText = "";
			});
			// Issue #1843: the one line that asks for the agent's own user. The first that carries this attempt's signature counts, and none after it.
			if (agentStart !== null) {
				let held = "";
				const listen = (chunk) => {
					held += String(chunk);
					const cut = held.lastIndexOf("\n");
					if (cut === -1) { if (held.length > WAITING_LINE_MAX) held = ""; return; }
					const asked = holderOfJob(held.slice(0, cut), exitKey, agentStart.agent);
					held = held.slice(cut + 1);
					if (asked === null) return;
					child.stdout.off("data", listen);
					startAgent(asked);
				};
				child.stdout?.on("data", listen);
			}
			// Issue #1567: the signed line a wait begins with, and the one that says its answer was read, each handed over once per wait, whole lines only and off a bounded buffer. What does
			// not carry this attempt's signature is a tool's own output and hands over nothing.
			// Issue #1603: and what the run has spent so far, said the same way (image/runner/src/spent.mjs): the amount for its page alone, and that it was said as a sign of a start (#1864).
			const spent = exitKey !== null && exitKey !== undefined && typeof openRunSpent === "function" && jobId !== null && jobId !== undefined ? openRunSpent({ runId: jobId, goesOn: recovering === true || waking !== null, capMicros: job.maxCostMicros ?? null, ...(planCredit !== null ? { credit: true } : {}) }) : null;
			if (answerDir !== null || spent !== null) {
				let held = "";
				const heard = new Set();
				child.stdout?.on("data", (chunk) => {
					held += String(chunk);
					const cut = held.lastIndexOf("\n");
					if (cut === -1) {
						if (held.length > WAITING_LINE_MAX) held = "";
						return;
					}
					const lines = held.slice(0, cut);
					held = held.slice(cut + 1);
					for (const text of lines.split("\n")) {
						const amounts = spent === null ? null : spentLine(text, exitKey);
						if (amounts !== null) {
							sawWorkLine = true; // issue #1864: an amount is a call that was made
							spent.said(amounts);
						}
						if (answerDir === null) continue;
						const read = text.includes('{"event":"answered"') ? answeredWait(text, exitKey) : null;
						if (read !== null && !readWaits.has(read)) {
							readWaits.add(read);
							if (frozenOn?.wait === read) frozenOn = null;
							log("question_answer_read", { container: name });
							pausing.onAnswered?.(read);
						}
						const line = text.includes('{"event":"waiting"') ? waitingLine(text, exitKey) : null;
						if (line === null || heard.has(line.wait)) continue;
						heard.add(line.wait);
						// The container may sleep on this, and the next one goes on from what the page was told last.
						const upToHere = spent === null ? null : spentOf(line.facts.tokens);
						if (upToHere !== null) spent.said(upToHere);
						log("question_waiting", { container: name });
						pausing.onWaiting(line, boxOf(line));
					}
				});
			}
			// Review round 1, M1: a stdin-steered attempt's pipe is ended as soon as the runner's exit line is out, so a CLI
			// that waited for EOF before it exits could never wait on the relay (OpenShell 0.1.4 does not wait, measured on
			// the real gateway; this is the defence, and the close at the relay's stop stays). A line that VERIFIES under the
			// attempt's key ends it at once; an exit-shaped line that does not (the supervisor's unkeyed one, a forgery) ends
			// it after `stdinExitGraceMs`, so a forged line can only cut steering short, never hold the pipe open. Lines are
			// cut on newlines from a bounded buffer; a line past the bound is skipped.
			if (stdinSteered) {
				let held = "";
				let graceTimer = null;
				const STDIN_LINE_MAX = 256 * 1024;
				let stdinClosed = false;
				// Said once, by which line ended it: a pipe ended early is steering cut short for the rest of the attempt, and
				// every message accepted after it settles `late` (the relay writes nothing more).
				const closeNow = (reason) => {
					if (graceTimer) clearTimeout(graceTimer);
					graceTimer = null;
					if (stdinClosed) return;
					stdinClosed = true;
					log("steer_stdin_closed", { container: name, reason });
					try {
						relay?.closeStdin?.();
					} catch {}
				};
				child.stdout?.on("data", (chunk) => {
					held += String(chunk);
					let nl = held.indexOf("\n");
					while (nl !== -1) {
						const line = held.slice(0, nl);
						held = held.slice(nl + 1);
						if (line.includes('{"event":"exit"')) {
							if (authenticExitLines(line, exitKey) !== "") closeNow("exit-verified");
							else if (graceTimer === null && !stdinClosed) {
								graceTimer = setTimeout(() => closeNow("exit-unverified"), stdinExitGraceMs);
								graceTimer.unref?.();
							}
						}
						nl = held.indexOf("\n");
					}
					if (held.length > STDIN_LINE_MAX) held = "";
				});
				child.on("close", () => {
					if (graceTimer) clearTimeout(graceTimer);
				});
			}
			const stderrOut = (chunk) => {
				if (chunk.length === 0) return;
				if (stderrHead.length < STDERR_HEAD_MAX) stderrHead = (stderrHead + String(chunk)).slice(0, STDERR_HEAD_MAX);
				tee(chunk, "stderr");
			};
			child.stderr?.on("data", (chunk) => {
				if (demux === null || demuxFailed) {
					if (stderrHead.length < STDERR_HEAD_MAX) stderrHead = (stderrHead + String(chunk)).slice(0, STDERR_HEAD_MAX);
					tee(chunk, "stderr");
					return;
				}
				let out;
				try {
					out = demux.push(chunk);
				} catch (error) {
					demuxFailed = true;
					log("transcript_demux_failed", { container: name });
					const carried = Buffer.isBuffer(error?.passed) && Buffer.isBuffer(error?.rest);
					out = carried ? Buffer.concat([error.passed, endDemux(), error.rest]) : Buffer.concat([endDemux(), Buffer.from(chunk)]);
				}
				stderrOut(out);
			});
			// docker not found / daemon down -- a transient infra fault, so tag it retryable
			// (CONST-RETRY-INFRA-ONLY). `reason` also cues the processor to release the budget slot,
			// since a container that never started spent nothing.
			child.on("error", (err) => {
				holder?.stop();
				disarmClientKill();
				containerUp();
				disarmActivity();
				stderrOut(endDemux());
				finishOutput();
				void closeCheckpoint();
				void finishLive("failed").then(stopRelay);
				sink.close().catch(() => {}); // best-effort teardown; a rejecting close cannot leak an unhandled rejection
				reject(new InfraRetry("container-never-started", { cause: err, reason: "container-never-started" }));
			});
			child.on("close", async (exitCode) => {
				// Issue #1567: closed while it waited, so the kill's own exit says nothing: the run ended on its question.
				if (closing === null) closing = frozenOn;
				const code = closing !== null ? 0 : exitCode;
				const aborted = closing === null && signal?.aborted === true; // capture BEFORE the await
				disarmClientKill();
				containerUp();
				disarmActivity();
				// Issue #686: the demux's held tail (a last line with no newline) goes out before anything closes, and every
				// record it completed is in the publisher before the final flush below.
				stderrOut(endDemux());
				finishOutput();
				// Issue #1104: a killed client's result says so, and whether its container ran: `true` on any evidence
				// (`sawOutput`), `false` when the activity watch was armed and nothing came back (an image that honours the watch
				// writes its first line before its first model call, so its runner never reached one), and `null` without the
				// watch, where silence proves nothing. Spread only for a killed client, so every other run resolves the object it
				// always did.
				// Issue #1864: where the run says that it asks a model, what it wrote without saying so is no evidence. Nothing written is none anywhere.
				const worked = sawRecord || (backstop?.state?.readings ?? 0) > 0 || sawWorkLine;
				const ranEvidence = sawOutput || sawRecord || (backstop?.state?.readings ?? 0) > 0;
				const startSaid = backstop !== null && saysWatchFirst && (saysFirstCall || !sawOutput);
				const evidence = startSaid ? worked || sawExitLine : ranEvidence;
				// And a stopped run that never got that far has no partial work, whether its client was killed or not.
				const unbegun = aborted && startSaid && !worked ? { unbegun: true } : {};
				// Issue #1422: the same evidence against an exit code that says "never started", which is also what a client answers
				// whose daemon died under a running container (measured: 125, "unexpected EOF").
				const killed = clientKilled ? { clientKilled: true, started: evidence ? true : backstop !== null ? false : null } : {};
				const startedAnyway = ranEvidence && (neverStartedExits ?? []).includes(code) ? { wrote: true } : {};
				// Issue #686 part 3, review round 2: the venue's box ended and confirmed gone first (see `settleRun`).
				let settled = null;
				if (typeof settleRun === "function") {
					try {
						settled = (await settleRun({ opts: buildOpts, aborted })) === true;
					} catch {
						settled = false;
					}
				}
				const lingered = settled === false ? { lingering: true } : {};
				// Issue #645: no live checkpoint starts once the container is gone (a quiet point in the final read would
				// pause a dead container). Closing first, and awaiting it after the final read, lets a live one in flight
				// finish, its pointer included, before this promise resolves and the processor's cleanup can run.
				const ckptClosed = closeCheckpoint();
				// Issue #643, ORDER LOAD-BEARING: the transcript's last lines are read and published HERE, before the sink
				// closes and before this promise resolves, because the processor removes the job directory (and the file in
				// it) as soon as it has the result. The outcome is the exit's own reading, the most this side knows.
				await finishLive(liveOutcomeOf(code, aborted, neverStartedExits));
				// Issue #644: the run record's `progress`, read once the final snapshot was taken. Only when the opener ran the
				// progress reducer for this job; absent otherwise, so every other run resolves the object it always did.
				let progress = null;
				try {
					progress = live?.progressSummary?.() ?? null;
				} catch {
					progress = null;
				}
				const ranProgress = progress !== null && typeof progress === "object" ? { progress } : {};
				// Issue #1355: the declared steps with what this run reported of them, from the same reader and under its rule.
				let ranSteps = {};
				if (skillSteps !== null) {
					try {
						const read = live?.skillSteps?.() ?? null;
						if (read !== null) ranSteps = { skillSteps: read };
					} catch {
						ranSteps = {};
					}
				}
				// Issue #1254: what the job asked with the roadmap tools, read once the final lines were; the processor applies
				// them on a completed exit alone. Absent for every other job, so its result is the object it always was.
				let movesAsked = null;
				try {
					movesAsked = roadmapEditOn ? (live?.roadmapMoves?.() ?? null) : null;
				} catch {
					movesAsked = null;
				}
				const roadmapMovesResult = Array.isArray(movesAsked) && movesAsked.length > 0 ? { roadmapMoves: movesAsked } : {};
				await ckptClosed;
				// Issue #1843: what the agent's own user said last may still be on its way when the container is gone. A bound, because a client that hangs must not hold a job that ended.
				if (holder !== null) {
					let late;
					holder.stop();
					await Promise.race([holder.ended, new Promise((end) => { late = setTimeout(end, AGENT_TOLD_MS); })]);
					clearTimeout(late);
				}
				const talkResult = agentTalk === null ? {} : { agentTalk };
				const stoppedForCheckpoint = checkpointStopped ? { checkpointStopped: true } : {};
				// A rejecting sink.close is swallowed so a misbehaving sink cannot hang the run; turns/tokens/session/usage/context/exitReason fall back to null.
				let turns = null;
				let tokens = null;
				let session = null;
				let usage = null;
				let context = null;
				// Issue #437: the runner's exit-2 reason, already filtered by parseExitReason to the closed
				// RUNNER_POLICY_REASONS set and to a line that itself said code 2. The processor still decides
				// the retry class from `code` alone; this only picks the label inside exit 2.
				let exitReason = null;
				let approval = null;
				let answerDraftDigest = null;
				let questionRefDigest = null;
				let councilDigest = null;
				// Issue #917: the question file's digest, off a signed completed line only; the processor reads the file with it.
				let askDigest = null;
				let approvalDigest = null;
				let doneMeansDigest = null;
				let mainVerdictDigest = null;
				// Issue #789: a workflow step's wait file digest, off a verified line only, as the question's is.
				let waitDigest = null;
				// Issue #501 (PR #542's review, round 3): the decisive exit line's own `code` (decisiveExitLine), which the
				// dollar settlement compares with the container's real exit code before it trusts that line's cost.
				let exitLineCode = null;
				// Issue #507: the cost guard's rule on a `cost-cap` line, already filtered by parseExitWhy to COST_CAP_WHYS.
				let exitWhy = null;
				// Issue #985: that refusal's numbers, beside it, already rebuilt by parseExitCostRefusal.
				let exitCostRefusal = null;
				let providerFailure = null;
				let providerRefusal = null;
				let refusedCalls = null;
				// Issue #1106: the exit line's message beside a provider error, raw off the signed line until `why` below.
				let providerMessage = null;
				let modelRoles = null;
				let toolsStarted = null;
				let replaySafe = null;
				// Issue #545: null (no key issued), "verified" or "unverified" (a key, and no exit line carried it).
				let exitAuthResult = null;
				// Issue #596: what the container used, off its exit line (parseExitResources), or null.
				let resources = null;
				// Issue #596: the image's supervisor reported the runner killed for memory (parseExitOomKilled).
				let exitOomKilled = false;
				// Issue #645: a recovered run's runner counts (parseExitRecovery), `{ orphans, replayed, interrupted, notStarted }`
				// each an integer or null, or null when the line carried none.
				let recovery = null;
				// Issue #646: a steer-armed runner's inbox counts (parseExitSteer), `{ delivered, pending }`, or null.
				let steerCounts = null;
				// Issue #796: what the runner said of a canary's candidate (parseExitCanaryLoad), or null.
				let canaryLoad = null;
				// Issue #800: the runner's `loaded` as it wrote it, off a verified line only, for `rebuildLoaded` below.
				let lineLoaded = null;
				// Issue #1409: the thinking level the session started at (parseExitThinkingLevel), a closed word, or null.
				let ranThinking = null;
				let pauseSkipped = null;
				// Issue #1850: what a run its idle or stall limit ended was waiting on, closed words off a verified line.
				let hung = null;
				// And of the one call that was ended so that the run could go on.
				let ended = null;
				let refusedTools = null;
				try {
					// `context = null` is a DEFAULT rather than a plain destructure: an injected sink that
					// predates the field returns no such key, and `undefined` would then reach the record's
					// shape where every other absence is spelled `null`.
					// `exitReason` defaults the same way, for the same reason.
					({ canaryLoad = null, loaded: lineLoaded = null, turns, tokens, session, usage, context = null, exitReason = null, exitLineCode = null, exitWhy = null, exitCostRefusal = null, refusedTools = null, modelRoles = null, providerFailure = null, providerRefusal = null, refusedCalls = null, providerMessage = null, toolsStarted = null, replaySafe = null, exitAuth: exitAuthResult = null, resources = null, exitOomKilled = false, recovery = null, steer: steerCounts = null, approval = null, answerDraftDigest = null, questionRefDigest = null, councilDigest = null, askDigest = null, approvalDigest = null, doneMeansDigest = null, mainVerdictDigest = null, waitDigest = null, thinkingLevel: ranThinking = null, pauseSkipped = null, hung = null, ended = null } = await sink.close().then((read) => closing?.facts ?? read));
				} catch {
					turns = null;
					tokens = null;
					session = null;
					usage = null;
					context = null;
					exitReason = null;
					approval = null;
					askDigest = null;
					approvalDigest = null;
					doneMeansDigest = null;
					mainVerdictDigest = null;
					councilDigest = null;
					waitDigest = null;
					exitLineCode = null;
					exitWhy = null;
					exitCostRefusal = null;
					providerFailure = null;
					providerRefusal = null;
					refusedCalls = null;
					providerMessage = null;
					modelRoles = null;
					toolsStarted = null;
					replaySafe = null;
					hung = null;
					ended = null;
					resources = null;
					exitOomKilled = false;
					recovery = null;
					steerCounts = null;
					canaryLoad = null;
					lineLoaded = null;
					ranThinking = null;
					// The sink could not say, and a key was issued: nothing it returned was verified.
					exitAuthResult = exitKey !== null ? "unverified" : null;
				}
				// A sink that predates the field returned none; with a key issued, that is still nothing verified.
				if (exitKey !== null && exitAuthResult !== "verified") {
					exitAuthResult = "unverified";
					turns = null;
					tokens = null;
					session = null;
					usage = null;
					context = null;
					exitReason = null;
					approval = null;
					askDigest = null;
					approvalDigest = null;
					doneMeansDigest = null;
					mainVerdictDigest = null;
					waitDigest = null;
					exitLineCode = null;
					exitWhy = null;
					exitCostRefusal = null;
					providerFailure = null;
					providerRefusal = null;
					refusedCalls = null;
					providerMessage = null;
					modelRoles = null;
					toolsStarted = null;
					replaySafe = null;
					hung = null;
					ended = null;
					resources = null;
					exitOomKilled = false;
					recovery = null;
					steerCounts = null;
					canaryLoad = null;
					lineLoaded = null;
					ranThinking = null;
				}
				// Spread only when a key was issued, so a run without one resolves the very object it always did.
				const auth = exitKey !== null ? { exitAuth: exitAuthResult } : {};
				// Issue #1358: a task draft's file is taken by the same signed digest.
				if ((job.answerDraft || job.taskDraft || job.fixDraft) && code === 0 && exitKey !== null && exitAuthResult === "verified" && /^[a-f0-9]{64}$/.test(answerDraftDigest ?? "")) Object.defineProperty(prepared, "answerDraftDigest", { value: answerDraftDigest, configurable: true });
				if (job.awaitInput && code === 0 && exitReason === "awaiting-input" && exitKey !== null && exitAuthResult === "verified" && /^[a-f0-9]{64}$/.test(questionRefDigest ?? "")) Object.defineProperty(prepared, "questionRefDigest", { value: questionRefDigest, configurable: true });
				// Issue #1240: a council's votes, on any ending of its container that wrote a signed line, since a stopped one keeps them.
				if (job.council && exitKey !== null && exitAuthResult === "verified") {
					if (/^[a-f0-9]{64}$/.test(councilDigest ?? "")) Object.defineProperty(prepared, "councilDigest", { value: councilDigest, configurable: true });
					// Why its runner ended, the closed word alone: a cap with no room for one vote is told apart from a vote that failed.
					Object.defineProperty(prepared, "councilReason", { value: exitReason, configurable: true });
				}
				// Issue #917: the question file's digest rides the result only off a verified completed line of a job armed to ask,
				// so a line from a runner the worker did not arm, or an unsigned one, hands over nothing. The file is read by the
				// processor once a copying venue has brought the session folder back (question-runtime.mjs readQuestionHandoff).
				const asked = job.awaitInput === true && code === 0 && exitKey !== null && exitAuthResult === "verified" && /^[a-f0-9]{64}$/.test(askDigest ?? "") ? { askDigest } : {};
				// Issue #1238: a parked approval's file digest, on the same terms: a verified completed `awaiting-approval` line
				// of a job that declared gates. The processor reads the file with the approval it parked on.
				const approved = Array.isArray(job.gates) && job.gates.length > 0 && code === 0 && exitReason === "awaiting-approval" && exitKey !== null && exitAuthResult === "verified" && /^[a-f0-9]{64}$/.test(approvalDigest ?? "") ? { approvalDigest } : {};
				// Issue #1568: and the finish line's, of a job that was offered the tool.
				const lined = prepared.doneMeansAsked === true && code === 0 && exitKey !== null && exitAuthResult === "verified" && /^[a-f0-9]{64}$/.test(doneMeansDigest ?? "") ? { doneMeansDigest } : {};
				const said = typeof prepared.mainCheck === "string" && code === 0 && exitKey !== null && exitAuthResult === "verified" && /^[a-f0-9]{64}$/.test(mainVerdictDigest ?? "") ? { mainVerdictDigest } : {};
				const waited = job.workflowStep && exitKey !== null && exitAuthResult === "verified" && /^[a-f0-9]{64}$/.test(waitDigest ?? "") ? { waitDigest } : {};
				// `exitWhy` only when the line named one, so every other run resolves the object it always did, and its numbers
				// (`exitCostRefusal`, issue #985) the same.
				// Issue #1106: the provider's message only off a verified line, with every secret this attempt held taken out by its
				// own redactor (`retainedSecrets`, renewals included) and cut to the record's bound, before it leaves this function.
				const providerSaid = exitKey !== null && exitAuthResult === "verified" ? providerMessageOf(providerMessage, { redact, redactEnd: (text) => redactCutEnd(text, retainedSecrets) }) : null;
				const why = { ...(exitKey !== null && exitAuthResult === "verified" && modelRoles ? { modelRoles } : {}), ...(exitWhy !== null ? { exitWhy } : {}), ...(exitCostRefusal !== null ? { exitCostRefusal } : {}), ...(exitKey !== null && exitAuthResult === "verified" && providerFailure ? { providerFailure } : {}), ...(exitKey !== null && exitAuthResult === "verified" && providerRefusal ? { providerRefusal } : {}), ...(exitKey !== null && exitAuthResult === "verified" && refusedCalls !== null ? { refusedCalls } : {}), ...(providerSaid !== null ? { providerMessage: providerSaid } : {}), ...(exitKey !== null && exitAuthResult === "verified" && typeof toolsStarted === "boolean" ? { toolsStarted } : {}), ...(exitKey !== null && exitAuthResult === "verified" && typeof replaySafe === "boolean" ? { replaySafe } : {}), ...(exitKey !== null && exitAuthResult === "verified" && hung !== null ? { hung } : {}), ...(exitKey !== null && exitAuthResult === "verified" && ended !== null ? { ended } : {}) };
				// `resources` (issue #596) only when the exit line carried a block, so every other run resolves the object it always did.
				// `memoryLimit` only beside the OOM report, the one place it is read, for the same reason.
				const used = { ...(resources !== null && resources !== undefined ? { resources } : {}), ...(exitOomKilled === true ? { exitOomKilled: true, memoryLimit } : {}) };
				// `recovery` (issue #645) only when the exit line carried the block, so every other run resolves the object it always did.
				const recovered = recovery !== null && typeof recovery === "object" ? { recovery } : {};
				// Issue #646, review finding F3: the deliveries the runner's SIGNED exit line names are marked before the relay
				// stops. The transcript is the agent's to break (a symlink swapped in makes the tail refuse it), so the acks
				// it carries are not the only witness: the exit line is signed with the key the agent never sees, and with a
				// key issued every field above is nulled unless it verified. The tail's acks are drained first, so these marks
				// only add what the transcript could not say. Then the relay stops, after which the settle step closes.
				if (steerArmed && exitAuthResult === "verified" && Array.isArray(steerCounts?.deliveredIds)) {
					try {
						await steerAck?.drain();
					} catch {}
					for (const id of steerCounts.deliveredIds) {
						try {
							await relay?.delivered(id, { seen: false });
						} catch {}
					}
				}
				await stopRelay();
				// Issue #646: only for a job that asked for steering, so every other run resolves the object it always did.
				// `steer` is the runner's own count (advisory, like `recovery`), without the ids; `steerSkipped` the verdict.
				const steerShown = steerCounts !== null && typeof steerCounts === "object" ? { delivered: steerCounts.delivered ?? null, pending: steerCounts.pending ?? null } : null;
				const steered = steerAsked ? { ...(steerArmed && steerShown !== null ? { steer: steerShown } : {}), ...(steerSkipped !== null ? { steerSkipped } : {}) } : {};
				// Issue #712: the named live-transcript skip, for the record's `liveSkipped`, only when there was one.
				// Issue #800: what the job loaded, when the line said or the worker has something of its own to say; otherwise the run
				// resolves the object it always did, and the processor's image-only value stands.
				const loadedShown = lineLoaded !== null || leavesOut(loadedKnown.leftOut) ? { loaded: rebuildLoaded(lineLoaded, loadedKnown) } : {};
				// Issue #1409: the level the session ran at, only when the line said one, so every other run resolves the object it always did.
				const liveShown = { ...(liveSkipped !== null ? { liveSkipped } : {}), ...(canaryLoad !== null ? { canaryLoad } : {}), ...loadedShown, ...(ranThinking !== null ? { thinkingLevel: ranThinking } : {}), ...(refusedTools !== null ? { refusedTools } : {}), ...(pauseSkipped !== null ? { pauseSkipped } : {}), ...(closing !== null ? { asleep: closing.asleep === true } : {}) };
				resolve(aborted ? { code: code ?? 137, aborted: true, turns, tokens, session, usage, context, exitReason, exitLineCode, ...(approval ? { approval } : {}), ...why, ...used, ...auth, ...ranProgress, ...ranSteps, ...talkResult, ...roadmapMovesResult, ...recovered, ...steered, ...liveShown, ...checkpointResult, ...stoppedForCheckpoint, ...lingered, ...killed, ...unbegun } : { code: code ?? 1, aborted: false, turns, tokens, session, usage, context, exitReason, exitLineCode, ...(approval ? { approval } : {}), ...asked, ...approved, ...lined, ...said, ...waited, ...why, ...used, ...auth, ...ranProgress, ...ranSteps, ...talkResult, ...roadmapMovesResult, ...recovered, ...steered, ...liveShown, ...checkpointResult, ...stoppedForCheckpoint, ...lingered, ...startedAnyway });
			});
		});

		// The network outlives the container by exactly this `finally`. Best-effort and never throwing: the
		// container has already exited, its code is the job's answer, and a teardown fault must not rewrite
		// that answer. What a failure leaves behind is a memberless network, which the boot reaper sweeps.
		try {
			const { wrote = false, ...ran } = await run;
			// Issue #1147: the egress check ends with the run, a check in flight waited for, before anything below acts on the
			// network; what it did rides on the answer for the record (`egressProxy`), only where it did something.
			const egressProxy = await stopEgress();
			// An exit that says the container never started (`neverStartedExits`), and the worker did not abort it.
			const neverStarted = !ran.aborted && (neverStartedExits ?? []).includes(ran.code);
			// Issue #998: where the main credential came from rides on the answer of a container that started, and on no
			// other: one that never started spent nothing on any key, so its record names none (the detached one below
			// did start, and keeps it).
			const credential = neverStarted ? {} : { mainCredentialSource, credentials };
			// Issue #1311: the token ends with the container, and what the relay counted for it goes on the record.
			const relayed = relayGrant === null ? null : { mode: relayGrant.mode, providers: relayGrant.providers, stays: relayGrant.stays, counts: await relayGrant.close() };
			relayGrant = null;
			const result = { ...ran, ...credential, ...(relayed !== null && !neverStarted ? { modelRelay: relayed } : {}), ...(egressProxy !== null ? { egressProxy } : {}) };
			// Issue #596: the runtime refused the ceiling as above its CPU count. The count it was computed from is stale
			// (Docker Desktop's VM given fewer CPUs since the facts were read), and every later job would fail the same
			// way until a restart, so the facts are dropped and the next pickup reads them again. This attempt stays a
			// never-started one (refunded and retried as infrastructure), and the line names both counts.
			const runtimeCpus = neverStarted && Number.isSafeInteger(hostCpus) ? cpuRangeRefusal(stderrHead) : null;
			if (runtimeCpus !== null) {
				log("cpu_ceiling_stale", { container: name, cpus: (cpuCeilingCenti(hostCpus, cpuBudgetCenti) ?? 0) / 100, hostCpus, runtimeCpus });
				try {
					onCpuCeilingStale();
				} catch {
					// a wiring fault must not rewrite this attempt's answer; the facts age out on their own (`maxAgeMs`)
				}
			}
			// Issue #345: an exit that says "never started" is checked against the cidfile BEFORE the network goes, so a
			// container found running is stopped while its network still exists. Only when the worker did not abort it.
			// One that wrote anything did start, whatever is left of it: a daemon back within the check has removed it already.
			let cutShort = false;
			if (neverStarted && ((await stopDetached({ spawnFn, cidFile, fs, bin, onCut: () => { cutShort = true; }, ...detachedCheck })) || wrote)) {
				return { ...result, mainCredentialSource, credentials, ...(relayed !== null ? { modelRelay: relayed } : {}), detached: true, ...(cutShort ? { cutShort } : {}) };
			}
			// Issue #683: a copying venue brings its outputs back before the processor reads them. Its own throw stands, with the
			// credential's source on it (issue #998) when that container ran.
			if (typeof collectRun === "function") {
				try {
					return { ...(await collectRun(result, { opts: buildOpts })), ...credential, ...(result.modelRelay ? { modelRelay: result.modelRelay } : {}) };
				} catch (error) {
					if (!neverStarted && error !== null && typeof error === "object" && error.mainCredentialSource === undefined) {
						try {
							error.mainCredentialSource = mainCredentialSource;
							error.credentials = credentials;
							if (result.modelRelay) error.modelRelay = result.modelRelay;
						} catch {
							// a frozen error keeps its own fields
						}
					}
					throw error;
				}
			}
			return result;
		} finally {
			// Issue #1021: the poll ends here, on every path, after one last look while docker's cidfile is still there (it
			// is removed below), so a container shorter than one poll step is still timed.
			stopCreated();
			// Issue #1147: on every path, a run that threw included, and before the grant and the network go: a second call
			// only waits for what the first already ended.
			await stopEgress();
			await teardown();
			dropGrant();
			if (network) {
				// Issue #1104: after a killed client each step is bounded (`TEARDOWN_STEP_AFTER_KILL_MS` says why); otherwise the
				// teardown runs as it always did.
				await removeJobNetwork(clientKilled ? boundedSpawn(spawnFn, teardownStepMs) : spawnFn, {
					network,
					proxy: egressProxy,
					bin,
					...(typeof teardownRuntime === "function" ? { readRuntime: async () => teardownRuntime(job) } : {}),
					onRefused: (reason) => log("job_network_not_removed", { network, reason }),
				});
			}
			try {
				fs.rmSync(cidFile, { force: true });
			} catch {
				// best effort: a leftover file is removed before this job's next attempt starts
			}
			// Issue #646: the relay is stopped on every path (a throw before the spawn included), then its directory goes.
			await stopRelay();
			removeInbox();
			removeCredentials();
		}
	};
	// Issue #1311: a model relay's grant holds a provider's key, so it ends with the attempt whatever way that ends: the steps between
	// the grant and the container are many, and one that throws would otherwise leave the key there for as long as this worker runs.
	const closed = async (bag, counted) => {
		const opened = [];
		try {
			return await attempt(bag, counted, opened);
		} finally {
			for (const grant of opened) await grant.close();
		}
	};
	// A run with no relay is the attempt itself, as it was.
	const closing = (bag, counted) => (bag.modelRelay ? closed(bag, counted) : attempt(bag, counted));
	if (containerActivity === null) return closing;
	// Issue #1023: counted from here, around the WHOLE attempt, so every exit ends the count by construction: the early
	// returns (a job stopped before it began, a stage the stop cut short), every throw before the spawn (a network that
	// would not build, a grant, a stage), the child's error and its close, the teardown after it. The attempt has many
	// exits and gains more; a call at each would be the one that is forgotten. It enters before anything else, so
	// before the attempt's first daemon call (the job network's create, the venue's stage, or the run itself), with only
	// the attempt's own file work in between. The count is the sweep's courtesy, never the job's business: a fault in
	// it neither stops a run nor replaces its answer.
	return async function runContainer(bag) {
		let counted = NOT_COUNTED;
		try {
			counted = containerActivity.enter();
		} catch {}
		try {
			return await closing(bag, counted);
		} finally {
			try {
				counted.ended();
			} catch {}
		}
	};
}

/**
 * The `end` entry's outcome from what `runContainer` knows when the container exits (issue #643): a worker stop and
 * the runner's exit 2 are policy, exit 0 completed, exit 1 failed, and anything else (an OOM kill, a runtime's own
 * code) `unknown`, since only the processor's classification can say more. One exception to `unknown`: an exit this
 * runtime spells "never started" (`neverStartedExits`, 125 to 127 on Docker) is `failed`, the same word the spawn
 * error path uses, because the container never ran: the attempt is over and did nothing, and the processor retries it
 * as infrastructure under the same job id, whose first write then replaces this stream.
 */
export function liveOutcomeOf(code, aborted, neverStartedExits = []) {
	if (aborted) return "policy";
	if (code === 0) return "completed";
	if (code === 2) return "policy";
	if (code === 1) return "failed";
	if (Array.isArray(neverStartedExits) && neverStartedExits.includes(code)) return "failed";
	return "unknown";
}

/** Issue #1021: how often a running attempt's cidfile is looked at, until the runtime has written the container's ID in it. */
export const CREATED_POLL_MS = 250;

/**
 * How long the runtime took to CREATE this attempt's container (issue #1021): from the spawn of the run to the moment the
 * CLI wrote the container's ID into the run's cidfile, handed to `onCreated(ms)` once. Logged as `container_created`.
 * `since` is the caller's instant from just before the spawn, the one `container_first_output` is timed from too.
 *
 * The create, because the start cannot be seen from here. A binding venue's run is ONE attached call that creates the
 * container, attaches to it, starts it and waits, and the image writes nothing when it begins, so no moment on this side
 * marks the start. The cidfile marks the create: the docker CLI opens it empty before its create call and writes the ID
 * right after the daemon accepted the create, then attaches and starts (the write `stopDetached` reads); Podman writes it
 * whole at the same point and deletes it when `--rm` removes the container. The time is the file's own mtime, set by the
 * CLI on this host, so both ends are this host's clock and the poll's step is not in the number. The start call that
 * follows is not in it either: a daemon slow to start what it created reads fast here.
 * REJECTED: `docker inspect` for `State.StartedAt` while the container runs. Nothing says when the start has happened, so
 * it would be asked again until it had: daemon calls for every job, the load a slow daemon is least able to take. And a
 * line the runner writes when it begins: an image change, read off a stdout the job's own tools write to as well.
 *
 * Polled rather than read once at the end, because Podman's file is gone by the time its CLI exits. Returns `stop()`, which
 * looks once more (docker's file stays until the run removes it, after its CLI closed, so a container shorter than one
 * step is still timed) and ends the poll; idempotent. A host fs without `statSync` (a test's) times nothing.
 */
export function watchCreated({ cidFile, fs, onCreated, now = () => Date.now(), since = now(), pollMs = CREATED_POLL_MS, timers = { setInterval, clearInterval } }) {
	if (typeof fs?.statSync !== "function") return () => {};
	let done = false;
	let timer = null;
	const end = () => {
		done = true;
		if (timer !== null) timers.clearInterval(timer);
		timer = null;
	};
	const look = () => {
		if (done) return;
		let stat;
		try {
			stat = fs.statSync(cidFile);
		} catch {
			return; // not written yet, or Podman's, removed with its container
		}
		// Shorter than an ID: docker's file before its create returned.
		if (!(stat?.size >= 64) || !Number.isFinite(stat.mtimeMs)) return;
		end();
		try {
			// A filesystem with a coarse mtime can put the write a little before the spawn.
			onCreated(Math.max(0, Math.round(stat.mtimeMs - since)));
		} catch {
			// a logging fault must not reach the run
		}
	};
	timer = timers.setInterval(look, pollMs);
	timer?.unref?.();
	return () => {
		look();
		end();
	};
}

/** How often a running job's egress is checked (issue #1147): the residents' own 30 seconds. */
export const JOB_EGRESS_CHECK_MS = 30_000;
/** How often a running job's own lists are read again (issue #1416), so that a change reaches it well inside 30 seconds. */
export const JOB_LISTS_CHECK_MS = 10_000;
/** How often a proxy that could not hold any site (issue #1876) is asked again for one job. */
export const ANY_SITE_ASK_MS = 60_000;

/**
 * A running job's egress, checked every `intervalMs` (issue #1147, REQ-EGRESS-ALLOWLIST, DES-PRIVATE-ENDPOINT-GRANTS): its
 * network was built once at the start, with the proxy on it and the job's grant at the proxy's address, and a proxy
 * recreated while the job runs comes back on no job network, so the job reached nothing for the rest of its run, its
 * private endpoints included, and its network errors read as the agent's own. Each check is the residents'
 * (`reattachProxy`): the proxy connected again where it left, the grant (`grantText` of `ids`, or none for a job granted
 * nothing, whose new address is cleared of any grant left there) written and read back where it now sits, and on a grant
 * that does not hold the grant removed and the proxy taken off again through the detach gate (`detach`, egress.mjs
 * `detachProxy` by default, each step bounded), so the job never reaches more than its grant. With no grant folder
 * (`grantsDir` null) only the proxy is put back.
 *
 * Said and kept for the record, three facts that are each true as said:
 *   - a check that put the proxy back, or wrote its grant again where it sat, logs `job_egress_reattached` (the network,
 *     and how many addresses the proxy holds there where the grant step read them) and counts (`reattached`);
 *   - one that found the proxy off the network and could not put it back, or whose grant did not hold, logs
 *     `job_egress_lost` with `why` and keeps `lost: { at, why }`, `at` the first such instant; where the proxy could not
 *     be taken off again it logs `job_egress_detach_blocked` with the gate's token (or `disconnect-failed`) and `lost`
 *     says `detach: "blocked" | "failed"`: the grant is gone, so the job keeps the allowlist's reach and no more;
 *   - one that could not read the proxy at all (`proxy-unread`: removed, or not answering) cannot say whether it left,
 *     so it logs `job_egress_unread` and keeps `unread: { at }`, the first such instant, never `lost`.
 * THE JOB'S OWN LISTS (issue #1416) are read again every `listsMs` with `listsOf(before)`, from files this worker already holds,
 * so a look costs no command until something changed. A change is written over the job's grant and read back (`changeGrant`),
 * which a request made after it obeys, and logs `job_egress_lists_changed` with the two counts, never a host. A job that gets its
 * first list is given it only where `held()` says the proxy holds lists: `job_egress_lists_unheld` with why, once per why,
 * where it does not, and the job goes on with what it had. A connection that is already open stays open until it ends.
 * ANY SITE (issue #1876) is one of them: turned off, it binds at the next look; turned on, it is given only where `held()` says
 * `anySite`, asked again every `ANY_SITE_ASK_MS` while it says no (`job_any_site_unheld`), and the lists go on without it.
 *
 * A later check that finds the proxy holding, or puts it back, clears both. One check at a time: a tick while one is in
 * flight is skipped. Returns `{ stop }`: `stop()` ends the ticks, waits for a check in flight, and answers
 * `{ reattached, lost?, unread? }`, or null when nothing happened. The caller stops it before its teardown removes the
 * grant and the network, so no check ever acts on a job that ended.
 */
export function watchJobEgress({ spawnFn, bin, proxy, network, grantsDir = null, ids = [], lists = NO_LISTS, listsOf = null, held = async () => ({ held: true }), onGrant = () => {}, onAddresses = () => {}, onAnySite = () => {}, listsMs = JOB_LISTS_CHECK_MS, grantFs, log = () => {}, now = () => Date.now(), intervalMs = JOB_EGRESS_CHECK_MS, timers = { setInterval, clearInterval }, readRuntime = null, detach = () => detachProxy(boundedSpawn(spawnFn, REATTACH_STEP_MS), { network, proxy, bin, ...(readRuntime ? { readRuntime } : {}) }) }) {
	const fsArg = grantFs ? { fs: grantFs } : {};
	let reattached = 0;
	let lost = null;
	let unread = null;
	let stopped = false;
	let inFlight = null;
	// How many addresses the proxy holds on the network after a reattach, as the grant step read them; null where it read
	// none (no grant folder, or an empty one and nothing to grant).
	let addresses = null;
	let own = lists;
	let want = wantedGrant(network, ids, own);
	// Whether the proxy was proved to hold lists: a job that started with some, or with any site, was, just before. Without the second, a look that
	// closes any site while its first list arrives would wait for a proof, and leave any site open until it came.
	let proved = hasLists(own) || hasAnySite(own);
	let owed = false; // a change that was not written, or not read back: tried again at the next look
	let unheld = null;
	let anyProved = hasAnySite(own);
	let anyAskedAt = null;
	let anyUnheld = false;
	// What the job is to have now: its lists, without any site where this proxy cannot hold that.
	const wanted = async () => {
		const lists = listsOf(own);
		if (!hasAnySite(lists) || anyProved) return lists;
		if (anyAskedAt === null || now() - anyAskedAt >= ANY_SITE_ASK_MS || now() < anyAskedAt) {
			anyAskedAt = now();
			const answer = await held();
			proved ||= answer.held === true;
			anyProved = answer.held === true && answer.anySite === true;
		}
		if (!anyProved && !anyUnheld) log("job_any_site_unheld", { network });
		anyUnheld = !anyProved;
		return anyProved ? lists : withoutAnySite(lists);
	};
	const lookAtLists = async () => {
		const next = await wanted();
		if (!owed && sameLists(next, own)) return;
		if (hasLists(next) && !proved) {
			const answer = await held();
			if (answer.held !== true) {
				const why = answer.why ?? "unread";
				if (unheld !== why) log("job_egress_lists_unheld", { network, why });
				unheld = why;
				return;
			}
			proved = true;
			unheld = null;
		}
		const any = hasAnySite(next);
		if (any !== hasAnySite(own)) onAnySite(any);
		own = next;
		want = wantedGrant(network, ids, own);
		if (want !== null) onGrant();
		const answer = await changeGrant({ spawnFn, bin, proxy, network, dir: grantsDir, ids, lists: own, run: (fn, cmd, args, input) => runWithInput(fn, cmd, args, input, { timeoutMs: REATTACH_STEP_MS }), ...fsArg });
		owed = !answer.ok;
		if (answer.ok) log("job_egress_lists_changed", { network, allow: own.allow.length, block: own.block.length, ...(any && { anySite: true }) });
		else log("job_egress_lists_failed", { network, why: answer.why });
	};
	const check = async () => {
		addresses = null;
		const answer = await reattachProxy({
			spawnFn,
			bin,
			proxy,
			network,
			holds: (at) => (onAddresses(at), grantsDir === null) || grantsHoldAt({ dir: grantsDir, addresses: at, want, ...fsArg }),
			grant: async () => {
				if (grantsDir === null) return { ok: true };
				// Issue #1416: a proxy that came back may be one from before the lists. A job with lists is not put behind it.
				const answer = hasLists(own) || hasAnySite(own) ? await held() : { held: true };
				if (hasAnySite(own) && !(answer.held === true && answer.anySite === true)) {
					// Issue #1876: nor is any site opened behind one that cannot hold it. Its lists go on.
					anyProved = false;
					anyAskedAt = now();
					onAnySite(false);
					own = withoutAnySite(own);
					want = wantedGrant(network, ids, own);
				}
				if (hasLists(own) && answer.held !== true) return { ok: false, why: "grant-unreadable" };
				const granted = await grantOnAttach({ spawnFn, bin, proxy, network, dir: grantsDir, ids, lists: own, ...fsArg });
				if (granted.ok && granted.addresses.length > 0) {
					addresses = granted.addresses.length;
					onAddresses(granted.addresses);
				}
				return granted;
			},
			removeGrant: () => {
				if (grantsDir === null) return;
				try {
					removeGrantsOf({ dir: grantsDir, network, ...fsArg });
				} catch (err) {
					log("endpoint_grant_unremovable", { network, code: typeof err?.code === "string" ? err.code : null });
				}
			},
			detach,
		});
		if (answer.ok) {
			lost = null;
			unread = null;
			if (answer.reattached) {
				reattached += 1;
				log("job_egress_reattached", { network, addresses });
			}
		} else if (answer.why === "proxy-unread") {
			unread = { at: unread?.at ?? now() };
			log("job_egress_unread", { network });
		} else {
			// The detach's outcome, where the grant failed: the gate's token, or a disconnect that did not exit 0.
			const stayed = detachStayed(answer.detach, proxy);
			lost = { at: lost?.at ?? now(), why: answer.why, ...(stayed !== null ? { detach: stayed.state } : {}) };
			unread = null;
			log("job_egress_lost", { network, why: answer.why });
			if (stayed !== null) log("job_egress_detach_blocked", { network, reason: stayed.reason });
		}
	};
	const start = (work) => {
		if (stopped || inFlight !== null) return inFlight;
		inFlight = work()
			.catch(() => {
				// a check that threw changed nothing it could say; the next one asks again
			})
			.finally(() => {
				inFlight = null;
			});
		return inFlight;
	};
	// The lists' own look goes first where the two fall together, or it would be skipped for a whole step.
	const looks = listsOf !== null && grantsDir !== null;
	const both = async () => {
		if (looks) await lookAtLists().catch(() => {});
		await check();
	};
	const timer = timers.setInterval(() => start(both), intervalMs);
	timer?.unref?.();
	const listsTimer = looks ? timers.setInterval(() => start(lookAtLists), listsMs) : null;
	listsTimer?.unref?.();
	return {
		async stop() {
			if (!stopped) {
				timers.clearInterval(timer);
				if (listsTimer !== null) timers.clearInterval(listsTimer);
			}
			stopped = true;
			await inFlight;
			return reattached > 0 || lost !== null || unread !== null ? { reattached, ...(lost !== null ? { lost } : {}), ...(unread !== null ? { unread } : {}) } : null;
		},
	};
}

/** The detached check's whole bound, retries included, so a daemon that stopped answering cannot hold the slot for long. */
export const DETACHED_CHECK_TIMEOUT_MS = 10_000;
/** The least time any single step of it is given, so the last one tried at the deadline is not killed before it is sent. */
export const DETACHED_MIN_STEP_MS = 5_000;

/**
 * Whether THIS attempt created a container that is still there after `docker run` exited "never started" (issue #345), and
 * if so stop and remove it by ID. Measured on rootful Podman 5.8.2: killing the API service mid-job made the docker CLI
 * exit 125 while the container kept running, outside every abort and every refund.
 *
 * The cidfile is the evidence it was THIS attempt's: the docker CLI writes the ID right after a successful create and
 * removes the file when nothing was created, so a plain name conflict (another attempt's live container) leaves no ID and
 * is never touched. On Podman the service also deletes the file when it removes the container (measured), which reads
 * as nothing to check, the same as a container already gone. With an ID, `ps -a --no-trunc --filter id=` answers
 * (`--no-trunc`, because `{{.ID}}` prints 12 characters and the cidfile holds 64):
 *   - nothing at all: nothing runs on, so never started, as before;
 *   - this ID listed `created`: created and never started, so it is removed and still counts as never started;
 *   - this ID in any other state, any other output (a daemon that ignored `--no-trunc`), or `ps` failing or timing out:
 *     this attempt's container may be running, so it is stopped and removed best effort, and the run is DETACHED (it
 *     did start, so its slot is not refunded).
 *
 * A `ps`, `stop` or `rm` that fails is ASKED AGAIN until `timeoutMs` has passed since the check began: measured with
 * Podman's service SIGKILLed, the CLI exits 125 within tens of milliseconds and a single `ps` meets a refused connection,
 * so a restarting service would never be asked to stop the container. Each try is bounded by what is left of the deadline,
 * but never below `minStepMs`, so the step that runs at the deadline (a `stop` that waited out its grace period, then the
 * `rm -f`) still has time to reach the daemon. Worst case: the deadline plus two of those.
 */
export async function stopDetached({ spawnFn, cidFile, fs, timeoutMs = DETACHED_CHECK_TIMEOUT_MS, minStepMs = DETACHED_MIN_STEP_MS, now = () => Date.now(), delay = (ms) => new Promise((resolve) => setTimeout(resolve, ms)), retryMs = 500, run = dockerStep, bin = "docker", onCut = () => {} }) {
	let id;
	try {
		id = String(fs.readFileSync(cidFile, "utf8")).trim();
	} catch {
		return false;
	}
	if (!/^[0-9a-f]{64}$/.test(id)) return false;
	const deadline = now() + timeoutMs;
	// One step, asked again while it fails and the check's own deadline has not passed; each try is bounded by what is left.
	const step = async (args) => {
		for (;;) {
			const result = await run(spawnFn, args, Math.max(minStepMs, deadline - now()), bin);
			if (result.code === 0 || now() + retryMs >= deadline) return result;
			await delay(retryMs);
		}
	};
	const listed = await step(["ps", "-a", "--no-trunc", "--filter", `id=${id}`, "--format", "{{.ID}} {{.State}}"]);
	const lines = listed.stdout.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
	if (listed.code === 0 && lines.length === 0) return false;
	const line = lines.find((l) => l.startsWith(`${id} `));
	if (listed.code === 0 && lines.length === 1 && line && /^created$/i.test(line.slice(id.length + 1).trim())) {
		await step(["rm", "-f", id]);
		return false;
	}
	const stopped = await step(["stop", id]);
	// Issue #1422: what still ran was cut short by this, which Podman, with no word of a container that is gone, cannot say later.
	if (stopped.code === 0 && line && /^(running|paused)$/i.test(line.slice(id.length + 1).trim())) onCut();
	await step(["rm", "-f", id]);
	return true;
}

/** One bounded CLI step under `bin`: `{ code, stdout }`, `code: null` when it could not run or overran. Never throws. */
function dockerStep(spawnFn, args, timeoutMs, bin = "docker") {
	return new Promise((resolve) => {
		let child;
		try {
			child = spawnFn(bin, args, { stdio: ["ignore", "pipe", "ignore"] });
		} catch {
			resolve({ code: null, stdout: "" });
			return;
		}
		let stdout = "";
		let done = false;
		const finish = (code) => {
			if (done) return;
			done = true;
			clearTimeout(timer);
			resolve({ code, stdout });
		};
		const timer = setTimeout(() => {
			try {
				child.kill("SIGKILL");
			} catch {}
			finish(null);
		}, timeoutMs);
		child.stdout?.on("data", (d) => (stdout += d));
		child.on("error", () => finish(null));
		child.on("close", (code) => finish(code));
	});
}
