import { makeEgressWiring } from "../src/egress-wiring.mjs";
import { parseTriggers, TRIGGERS_FILE_VERSION } from "../src/triggers.mjs";
import { makeReceiptPoster, RECEIPT_RETRY_DELAYS_MS } from "../src/receipt-post.mjs";
import { mergePolicyDigest } from "../src/merge-policy.mjs";
import { setDesired } from "../src/updates.mjs";
import { DOCTOR_RETRY_AFTER_KILL_MS } from "../src/doctor-spawner.mjs";
import assert from "node:assert/strict";
import { cpSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, symlinkSync, utimesSync, writeFileSync } from "node:fs";
import { createHash as hashNow } from "node:crypto";
import { EventEmitter } from "node:events";
import { basename, join } from "node:path";
import { test } from "node:test";
import { makeBackendRegistry as realRegistry } from "../src/backend-registry.mjs";
import { makePodmanBackend as realPodmanBackend } from "../src/backend-podman.mjs";
import { makeOpenshellBackend as realOpenshellBackend } from "../src/backend-openshell.mjs";
import { RUNNER_POLICY_REASONS, sanitizeJobId } from "../src/run-history.mjs";
import { tempDir } from "./helpers/temp-dir.mjs";
// Issue #1102: this file booted the worker on the real GitHub sign-in, which reaches api.github.com wherever `gh` is
// logged in, from every test that passed no makeAuth, and all of them passed. The import refuses any connection off
// this machine and fails the file on one, here and in CI alike.
import "./helpers/offline.mjs";
import { makeSandboxReaper as realSandboxReaper } from "../src/sandbox-store.mjs";
import { makeFollowUps as realFollowUps } from "../src/follow-up-start.mjs";
import { makeSweepFollowUps as realSweepFollowUps } from "../src/retention-sweep.mjs";
import { sandboxInventoryKey, SANDBOX_INVENTORY_HOSTS } from "../src/sandbox-inventory.mjs";
import { hookRunsKey, HOOK_HOSTS, HOOK_KINDS } from "../src/hook-runs.mjs";
import { makeTouchStore } from "../src/touch-state.mjs";
import { stageSecretFiles, sweepSecretFiles } from "../src/secret-files.mjs";
import { makeAnswerDraftRuntime } from "../src/answerer-runtime.mjs";
import { providerKeyCandidates } from "../src/env-allowlist.mjs";

// start.mjs imports index.mjs (bullmq), connection.mjs (ioredis), and the octokit-backed auth/host
// modules, so this skips below the node floor / without deps and runs in CI, where
// PI_DISPATCH_REQUIRE_WORKER_TESTS=1 turns a skip into a hard failure.
let mod;
let importError;
try {
	mod = await import("../src/start.mjs");
} catch (error) {
	importError = error;
}
if (!mod && process.env.PI_DISPATCH_REQUIRE_WORKER_TESTS === "1") {
	throw new Error(`start wiring tests are REQUIRED here but a dependency could not import.\n${importError}`);
}
// These tests need a REAL queue: `startWorker` connects for real (the fakes here stop at docker, not at
// the queue), and BullMQ's connections carry `maxRetriesPerRequest: null`, so a URL pointing at nothing does
// not fail, it HANGS forever. That makes "no Valkey" a state this file must DECLINE rather than attempt --
// a hang has no error, no output and no end, and it wedged both the required contract job and the release
// workflow, the latter of which has no Valkey service at all and would never have published.
const skip = !mod
	? `worker deps not installed (node ${process.version} < 22.19.0); CI runs these`
	: process.env.VALKEY_TEST_URL
		? false
		: "needs VALKEY_TEST_URL (startWorker connects for real; a dead URL hangs rather than fails)";
// The same rule, ENFORCED rather than only written (issue #813): `runStart` refuses to boot without VALKEY_TEST_URL, so
// a booting test gated only on the module (`skipNoModule`) fails at once with these words. Written only, the rule was
// missed by thirteen tests, and each run of the suite without a Valkey hung in them (the release workflow's, six hours
// a run, until the job limit cancelled it).
const NO_VALKEY_BOOT = "this test boots startWorker, which needs VALKEY_TEST_URL: gate it with { skip }, never skipNoModule alone (start-wiring.test.mjs's header, issue #813)";

// The Valkey these tests actually reach. `startWorker` connects for real here -- the fakes stop at docker,
// not at the queue -- so a URL pointing at nothing does not fail, it HANGS: BullMQ's connections carry
// `maxRetriesPerRequest: null`, which makes a command against an unreachable server queue forever rather
// than reject. A hardcoded local port therefore passes on a laptop that happens to run one there and wedges
// CI, where the service is published on a different port, with no error and no output. `VALKEY_TEST_URL` is
// what the rest of the suite reads and what CI sets; the literal is only the local fallback.
const VALKEY_URL = process.env.VALKEY_TEST_URL ?? "redis://127.0.0.1:6399";

// EVERY byte `startWorker`'s `write` seam emits, in order, for the life of the file.
//
// Nothing here reassigns `process.stdout.write`, and that is the whole point (issue #266). `node --test`
// runs each file in a child process that serialises its own results over that same stdout, so a helper
// holding a replacement across an `await` swallows the runner's result frames: three tests in this file
// were reported as never existing at all -- no name, no count, exit code 0. Reading the product's own
// injected writer cannot lose anything, because it never touches the channel the runner needs.
const bootLines = [];

/**
 * How many closers the start itself armed. Another machine's queue is opened on first use and adds its own then: a look in the background does that at any
 * moment where such a queue is in the Valkey, which other test files share.
 */
const armedClosers = (captured) => captured.extraClosers.filter((c) => c.otherHost === undefined).length;

/** Parse the raw chunks a slice of `bootLines` holds; a non-JSON chunk survives as `{ raw }`. */
async function sandboxControlClosers(captured) {
	const controls = captured.extraClosers.filter((c) => c.name === `pi-sandbox-prepare@${captured.name}`);
	assert.equal(controls.length, 1, "exactly one separate host control queue joins shutdown");
	assert.ok(controls[0].closing, "the control worker was actually closed");
	const inventories = captured.extraClosers.filter((c) => c !== captured.extraClosers[1] && typeof c.publish === "function");
	assert.equal(inventories.length, 1, "one durable publisher shares the retained telemetry projection");
	assert.deepEqual(await inventories[0].publish(), { closed: true }, "shutdown stopped publication, not only its timer");
	// Issue #1293: the host request consumer, a separate host-bound control queue too (none where PI_HOST_REQUESTS=0), and
	// the `.env` watch behind `restartNeeded`, each closed with the worker.
	const hostRequests = captured.extraClosers.filter((c) => c.name === `pi-host-requests@${captured.name}`);
	assert.ok(hostRequests.length <= 1, "at most one host request consumer");
	for (const c of hostRequests) assert.ok(c.closing, "the host request consumer was actually closed");
	const watches = captured.extraClosers.filter((c) => typeof c?.names === "function" && typeof c?.tick === "function");
	assert.equal(watches.length, 1, "one watch of the .env for restartNeeded");
	// Issue #1293 (PR 6c): with the consumer, a person's pi update and model canary, each the worker's bounded child behind
	// a spawner of its own that joins shutdown (it ends its child gracefully), and the stop's bounded wait for an upgrade's
	// install in flight, built only where requests are taken; and (issue #1322, PR 11) the minute publish of this host's
	// backups and its last backup or restore, whose timer stops with the worker; and (issue #1361) what a machine is asked to do
	// about itself, one closer for its two children and a rename's last step.
	return 2 + hostRequests.length * 6 + watches.length;
}

function parseLines(chunks) {
	return chunks.flatMap((l) =>
		String(l)
			.split("\n")
			.filter(Boolean)
			.map((one) => {
				try {
					return JSON.parse(one);
				} catch {
					return { raw: one };
				}
			}),
	);
}

function fakeHost(overrides = {}) {
	return {
		resolveDefaultBranchSha: async () => ({ branch: "main", sha: "abc" }),
		isDefaultBranchProtected: async () => true,
		postStatusComment: async () => {},
		...overrides,
	};
}

// Drive startWorker with injected fakes and capture the exact object handed to createWorker
// (deps are nested under `deps`). No real Redis: createWorkerFn is faked. The real ioredis client
// startWorker constructs via makeRedisClient is torn down so it leaves no dangling handle.
/** A host filesystem with none of the files the runtime-mounts observation reads. */
const enoent = (path) => Object.assign(new Error(`ENOENT: ${path}`), { code: "ENOENT" });
const NO_HOST_FILES = { statSync: (p) => { throw enoent(p); }, readFileSync: (p) => { throw enoent(p); }, readdirSync: (p) => { throw enoent(p); } };

/**
 * `podman info` as `makePodmanInfoReader` answers it (issue #354): a healthy rootless Podman on cgroup v2 with the three
 * controllers delegated, unless a test overrides a fact. `answer` replaces the whole answer (an unanswered read).
 */
function PODMAN_INFO(over = {}, { answer, calls } = {}) {
	return async () => {
		calls?.push("podman info");
		return answer ?? { answered: true, info: { rootless: true, serviceIsRemote: false, selinux: false, cgroupVersion: "v2", cgroupManager: "systemd", controllers: ["cpuset", "cpu", "io", "memory", "pids"], version: "5.8.1", runRoot: "/run/user/1234/containers", ...over } };
	};
}

/**
 * A venue other than `local` with the five required functions and NEITHER optional preflight (issue #354), so a job on it
 * gets the registry's absent answers. `spawned` records every call, which is how a test proves nothing here ran.
 */
function OTHER_VENUE(name, { spawned = [], reap = async () => ({ reaped: true }), ...extra } = {}) {
	return {
		name,
		neverStartedExits: [],
		containerName: (id) => `${name}-${id}`,
		runContainer: async () => (spawned.push(`${name}:runContainer`), { code: 0 }),
		imagePreflight: async () => (spawned.push(`${name}:imagePreflight`), { ok: true, imageDigest: `sha256:${name}`, piVersion: "0.0.0-test" }),
		egressPreflight: async () => (spawned.push(`${name}:egressPreflight`), { ok: true }),
		stopContainer: async () => spawned.push(`${name}:stopContainer`),
		reap,
		listJobContainers: async () => (spawned.push(`${name}:listJobContainers`), []),
		containerGone: async () => (spawned.push(`${name}:containerGone`), true),
		...extra,
	};
}

/** Issue #448: `systemctl show podman.service` for a loaded, idle service with no environment of note. */
const IDLE_PODMAN_SERVICE = async () => ({ read: true, loaded: true, running: false, startedAtMs: null, environment: {}, environmentFiles: [], unitPaths: [], modules: [], manager: { read: true, environment: {}, modules: [] }, listen: ["/test.sock"] });
/** A running service's answer for the default test socket, started at `startedAtMs`. */
const RUNNING_PODMAN_SERVICE = (startedAtMs) => async () => ({ read: true, loaded: true, running: true, startedAtMs, environment: {}, environmentFiles: [], unitPaths: [], modules: [], manager: { read: true, environment: {}, modules: [] }, listen: ["/test.sock"] });

/** One in-memory seal key for every boot this file makes (issue #1293 PR 5): the real loader would write a file in the working folder. */
const SEAL_KEY = await (async () => {
	const { generateKeyPairSync, createHash } = await import("node:crypto");
	const { privateKey, publicKey } = generateKeyPairSync("x25519");
	const publicRaw = Buffer.from(publicKey.export({ format: "jwk" }).x, "base64url");
	return { privateKey, publicRaw, sealKey: publicRaw.toString("base64url"), keyId: createHash("sha256").update(publicRaw).digest("hex").slice(0, 16) };
})();

async function runStart({ env = {}, agentSignIns, makeResidentAuditCopy, whileRunning, makeUpdatesRunner, makeDoctorSpawner, makeAuth, makeHost, makeGitLabAuth, makeGitLabHost, makeReaper, makeLogSink, makeRecordWriter, makeLogReaper, makeSandboxReaper, makeSandboxNetworkSweeper, makeRetentionSweep, makeSweepFollowUps, makeFollowUps, makeRunContainer, makeHostRegistry, makeScopeClaimSweeper, makeClaimSweeper, makeBackendRegistry, makeSignInWatch, extraBackends, order, stops, now, authResolveTimeoutMs, resolveDockerEndpoint, readDaemonFacts, jobUserIdentity, bootImage, observationFs, loadConfig, readPodmanInfo, makePodmanReaper, makePodmanBackend, readOpenshellVersions, makeOpenshellReaper, makeOpenshellBackend, listRunningSandboxes, ensureJobsDir, ensureUnderAccountRoot, ensureSandboxDir, judgeValkey, readPodmanService, sleep, watchFs, watchScopedLimits, watchProjects, readMirroredRecord, readCgroupFile, readProgressKey, readStepsKey, makeCpuReserve, makeDiskKeeping, execDockerBounded, listJobContainers, workerHostBudget, workerRunningJobs, makePrepareWorkspace, makeLiveTranscriptOpener, makeStatusCommenter, makeReceiptPoster: makeReceiptPosterOpt, makeRunMirror, makePortfolioSnapshot, finishModelAttempt, finishModelSelection, serveHistory, serveArtifacts, keepServing, makeLifecycleFeed, makeLifecycleFeedReaper, startLocalEventReconciler, startFinishedJobSweep, makeResidentSupervisor, makeResidentReapers, makeResidentRunner, makeImagePreflight, startHostRequestsWorker, makeHostLogins, makeResidentForgeReader, residentForgeFetch, makeCouncilRuntime, consumerSupervisor, durable = {} } = {}) {
	// Every real socket in this helper must use the injected test service, including callers that only override other settings.
	env = { VALKEY_URL, ...env };
	const secretsResolverCalls = [];
	const calls = [];
	const registered = {};
	const stopCalls = [];
	const createWorkerFn = (arg) => {
		if (order) order.push("createWorker");
		calls.push(arg);
		// Record every worker.on(...) registration so tests can drive the completed/failed handlers
		// (inspecting the emitted log line) and assert the scheduler stall guard's "stalled" listener.
		// `stop` records too (issue #299): a boot that refuses after this handoff must stop what it was
		// handed, and the recording is how a test tells the PRODUCT did it rather than this harness's own
		// teardown, which drains closers and disconnects but never calls stop. ASYNC deliberately -- the
		// wrap spells `Promise.resolve(worker?.stop?.())` precisely so a synchronous double cannot
		// TypeError over the boot's real error, and this double must not hide that spelling's job.
		return {
			// Issue #596: the budget the registry beat's thunks read, when a test hands one in.
			...(workerHostBudget ? { hostBudget: workerHostBudget } : {}),
			// Issue #599, phase 2: the running jobs the beat's `jobs` thunk reads.
			...(workerRunningJobs ? { runningJobs: workerRunningJobs } : {}),
			...(consumerSupervisor ? { consumerSupervisor } : {}),
			on(evt, fn) {
				registered[evt] = fn;
			},
			stop: async () => {
				stopCalls.push("stop");
				// Into the CALLER'S array too, like `order`: a refusing boot rejects, so its caller never
				// sees runStart's return value and this is the only wire out.
				stops?.push("stop");
			},
		};
	};

	// Default to a no-op reaper so the wiring tests never shell out to docker; ordering/throwing tests
	// inject their own.
	const reaper = makeReaper ?? (() => async () => {});

	// Never the real GitHub sign-in (issue #1102). Given none, the boot fell back to `makeGitHubAuth` on the default `gh`
	// source: it ran the real `gh auth token` and, wherever `gh` is logged in, sent this machine's own token to
	// api.github.com in `GET /user`. The default fails as an unreachable GitHub does: untagged, so transient, and the
	// boot's re-resolver asks this same fake again. Every test passes on it unchanged, as each did with that connect
	// refused, so none depends on the sign-in. A test's own makeAuth still wins.
	const auth =
		makeAuth ??
		(async () => {
			throw new Error("GitHub is not reachable from a wiring test (issue #1102): pass makeAuth to sign in");
		});

	// Default the run-history factories to inert fakes so the wiring tests never touch disk (the real
	// factories mkdirSync/readdirSync at construction). Each default records the args it was constructed
	// with so a test can assert config threading without a fs. A `logsDir`-only sentinel is fine here:
	// runContainer is never invoked, so the returned openJobLog is stored and never called.
	const openJobLogSentinel = () => ({ write() {}, close: async () => ({ turns: null }) });
	const logSinkCalls = [];
	const recordWriterCalls = [];
	const logReaperCalls = [];
	const logSink =
		makeLogSink ??
		((args) => {
			logSinkCalls.push(args);
			return openJobLogSentinel;
		});
	const recordWriter =
		makeRecordWriter ??
		((args) => {
			recordWriterCalls.push(args);
			return () => {};
		});
	const logReaper =
		makeLogReaper ??
		((args) => {
			logReaperCalls.push(args);
			return () => {};
		});
	// The sandbox reaper is faked for the SAME reason as makeReaper above, and it is the stronger case of
	// the two: this one asks docker which sandboxes are live before it sweeps, so a real one here would
	// shell out to `docker ps` on every wiring test -- and block for as long as an unreachable daemon takes
	// to answer. Ordering/threading tests inject their own.
	const sandboxReaperCalls = [];
	const sandboxReaper =
		makeSandboxReaper ??
		((args) => {
			sandboxReaperCalls.push(args);
			return async () => {};
		});

	// Its network sweeper is faked for exactly the same reason, and one more: the real one's default runner
	// is the docker CLI, so CALLING it in a wiring test would shell out. Tests assert what boot hands the
	// reaper, never a docker call.
	const sandboxSweeperCalls = [];
	const sandboxSweeper =
		makeSandboxNetworkSweeper ??
		(() => {
			const sweep = async (args) => {
				sandboxSweeperCalls.push(args);
				return { swept: [], notes: [] };
			};
			return sweep;
		});

	// The container factory is faked for the same reason as the run-history ones: the wiring tests assert
	// what boot HANDS it (image, overlay, staged packages), never a docker launch. It records its args and
	// returns an inert runContainer that is stored in deps and never invoked here.
	const runContainerCalls = [];
	const imagePreflightCalls = [];
	const runContainerFactory =
		makeRunContainer ??
		((args) => {
			runContainerCalls.push(args);
			return async () => ({ code: 0, aborted: false, turns: null, tokens: null });
		});

	// The boot log is collected through `startWorker`'s OWN `write` seam, never by reassigning
	// `process.stdout.write`. Under `node --test` the child process serialises its results over that same
	// stdout, so holding a replacement across this `await` swallowed the runner's result frames: three tests
	// in this file were reported as never existing -- no name, no count, exit 0 (issue #266).
	// Issue #354: the podman venue's bundle is the REAL one, so what the wiring hands it is what a job gets, with its two
	// spawning edges replaced: the image preflight answers like local's fake above, and every other podman spawn throws, so
	// a wiring test can never start one. `podmanBackendCalls` records the options boot handed it.
	const podmanBackendCalls = [];
	const podmanBackend =
		makePodmanBackend ??
		((opts) => {
			podmanBackendCalls.push(opts);
			return realPodmanBackend({
				...opts,
				makeImagePreflight: (args) => (imagePreflightCalls.push({ ...args, podman: true }), async () => bootImage ?? { ok: true }),
				spawnFn: () => {
					throw new Error("a wiring test must never spawn podman");
				},
			});
		});

	// Issue #684: the openshell venue's bundle is the REAL one too, every CLI and engine spawn replaced by a throw.
	const openshellBackendCalls = [];
	const openshellBackend =
		makeOpenshellBackend ??
		((opts) => {
			openshellBackendCalls.push(opts);
			const never = () => {
				throw new Error("a wiring test must never spawn openshell");
			};
			return realOpenshellBackend({ ...opts, spawnFn: never, exec: never });
		});

	const from = bootLines.length;
	let captured;
	let booted = false;
	try {
		await mod.startWorker(env, {
			write: (chunk) => {
				bootLines.push(String(chunk));
				return true;
			},
			// Issue #1293 (PR 5): the seal key is made in memory here, never as a file in the test's working folder.
			loadHostSealKey: () => ({ key: SEAL_KEY, created: false }),
			makeAuth: auth,
			makeHost,
			createWorkerFn,
			// Issue #1422: no daemon is asked and no file of a store measured in a wiring test; `disk-keeping.test.mjs` runs the real one.
			makeDiskKeeping: makeDiskKeeping ?? (() => ({
				guard: { first: async () => {}, attach: () => {}, sweep: async () => {}, cleanNow: () => true, running: () => false },
				outage: { note: async () => {}, candidate: () => false, adopt: async () => false, ended: () => {}, ran: () => {}, slotKept: async () => false },
				start: () => {}, close: async () => {}, survey: async () => ({ images: [], kept: [], sandboxes: [], usage: null, volumes: [], unread: [] }),
			})),
			// Issue #1416: no daemon is asked about a proxy; `egress-lists.test.mjs` runs what `start` begins.
			makeEgressWiring: (options) => ({ ...makeEgressWiring(options), start: () => ({ close: async () => {} }) }),
			...(makeCpuReserve ? { makeCpuReserve } : {}),
			...(serveHistory ? { serveHistory } : {}),
			...(serveArtifacts ? { serveArtifacts } : {}),
			...(keepServing ? { keepServing } : {}),
			...(execDockerBounded ? { execDockerBounded } : {}),
			makeReaper: reaper,
			makeLogSink: logSink,
			makeRecordWriter: recordWriter,
			makeLogReaper: logReaper,
			// Issue #1136: the lifecycle feed writes and reaps files in the logs folder, which here is the account's default
			// one unless a test names its own: inert unless a test hands its own.
			makeLifecycleFeed: makeLifecycleFeed ?? (() => ({ write: () => true })),
			makeLifecycleFeedReaper: makeLifecycleFeedReaper ?? (() => async () => {}),
			// Issue #1136: the residents' reapers walk the logs and residents folders; inert unless a test hands its own.
			makeResidentReapers: makeResidentReapers ?? (() => ({ records: async () => {}, audit: async () => {}, feeds: async () => {} })),
			makeResidentAuditCopy: makeResidentAuditCopy ?? (() => ({ start() {}, close: async () => {} })),
			...(makeResidentSupervisor ? { makeResidentSupervisor } : {}),
			// Issue #1136: the supervisor's boot sweep lists each blessed venue's resident containers and networks; a wiring
			// test's runner lists none and runs nothing, so no runtime CLI is spawned for a resident.
			makeResidentRunner: makeResidentRunner ?? (({ venue, bin, options }) => ({ venue, bin, options, check() {}, run: () => assert.fail("a wiring test runs no resident"), stop: async () => ({ stopped: true }), listContainers: async () => [], listNetworks: async () => [] })),
			...(startLocalEventReconciler ? { startLocalEventReconciler } : {}),
			...(startFinishedJobSweep ? { startFinishedJobSweep } : {}),
			makeSandboxReaper: sandboxReaper,
			listSandboxes: () => [],
			makeSandboxNetworkSweeper: sandboxSweeper,
			makeRunContainer: runContainerFactory,
			makeSecretsResolver: (args) => (secretsResolverCalls.push(args), async () => ({ ok: true, secrets: {} })),
			makeImagePreflight: (args) => (imagePreflightCalls.push(args), makeImagePreflight ? makeImagePreflight(args) : async () => bootImage ?? { ok: true }),
			// Issue #278: never the real CLI under test. A local socket unless a test says otherwise.
			resolveDockerEndpoint: resolveDockerEndpoint ?? (async () => ({ local: true, context: "test", endpoint: "unix:///test.sock", reason: null, transient: false })),
			// Issue #341: never the real daemon or this process's ids under test. A rootful Docker body and uid 1001, so the
			// job-user decision is `worker` with no --user (the shipped image's own uid) unless a test says otherwise.
			readDaemonFacts: readDaemonFacts ?? (async () => ({ answered: true, facts: { shape: "docker", podman: false, os: "Test Linux", rootless: false, userns: false, bounds: { pids: true, memory: true }, serviceIsRemote: null, remoteSocketPath: null } })),
			jobUserIdentity: jobUserIdentity ?? { platform: "linux", release: "6.8.0-test", euid: 1001, egid: 1001 },
			// Issue #345: never this machine's /etc. A host with none of Podman's files unless a test says otherwise.
			observationFs: observationFs ?? NO_HOST_FILES,
			// Issue #354: never the real `podman info` under test. A healthy rootless Podman unless a test says otherwise; only
			// a boot that blesses `podman` ever asks.
			readPodmanInfo: readPodmanInfo ?? PODMAN_INFO(),
			// Issue #448: never this machine's systemd. An idle podman.service unless a test says otherwise; only a local
			// daemon that is rootful Podman on this host ever asks.
			readPodmanService: readPodmanService ?? IDLE_PODMAN_SERVICE,
			// Issue #596, phase 2: never this machine's cgroup files. No user service limit unless a test says otherwise.
			readCgroupFile:
				readCgroupFile ??
				(() => {
					throw Object.assign(new Error("absent"), { code: "ENOENT" });
				}),
			makePodmanReaper: makePodmanReaper ?? (() => async () => ({ reaped: true })),
			// Issue #596, never this machine's containers. Nothing left from a previous worker unless a test says so.
			listJobContainers: listJobContainers ?? (() => async () => []),
			makePodmanBackend: podmanBackend,
			// Issue #684: never the real openshell CLI. The tested release on both ends unless a test says otherwise.
			readOpenshellVersions: readOpenshellVersions ?? (async () => ({})),
			makeOpenshellReaper: makeOpenshellReaper ?? (() => async () => ({ reaped: true })),
			makeOpenshellBackend: openshellBackend,
			...(makeBackendRegistry ? { makeBackendRegistry } : {}),
			...(makePrepareWorkspace ? { makePrepareWorkspace } : {}),
			...(makeLiveTranscriptOpener ? { makeLiveTranscriptOpener } : {}),
			...(makeStatusCommenter ? { makeStatusCommenter } : {}),
			...(makeReceiptPosterOpt ? { makeReceiptPoster: makeReceiptPosterOpt } : {}),
			...(readProgressKey ? { readProgressKey } : {}),
			...(readStepsKey ? { readStepsKey } : {}),
			...(finishModelAttempt ? { finishModelAttempt } : {}),
			...(finishModelSelection ? { finishModelSelection } : {}),
			...(makeRunMirror ? { makeRunMirror } : {}),
			...(makePortfolioSnapshot ? { makePortfolioSnapshot } : {}),
			// Issue #645: the durable-run seams (makeWorkspaceCheckpointer, loadRunCheckpoint, makeRunBudgetLedger,
			// makeRecoveryEnqueuer, sweepOrphanJobDirs), handed through whole.
			// A fake runtime reap cannot authorize removing this machine's real credential directories.
			sweepSecretFiles: async () => ({ removed: 0, kept: 0, failed: 0 }),
			...durable,
			// THE GATE, ENFORCED (issue #813). Here, because every refusal a refusal-only test drives comes before this
			// factory, and it is the first one after them that no try surrounds (the reapers between are caught and logged,
			// and the boot goes on). A boot without VALKEY_TEST_URL stops here, before any queue exists. The shared client is
			// built by then, so the guard disconnects it itself: nothing has reached `createWorkerFn` yet, and the teardown
			// below has no client to release. After `...durable`, so a test's own makeTouchStore is wrapped too.
			makeTouchStore: (options) => {
				if (!process.env.VALKEY_TEST_URL) {
					options.redis.disconnect();
					throw new Error(NO_VALKEY_BOOT);
				}
				return (durable.makeTouchStore ?? makeTouchStore)(options);
			},
			...(listRunningSandboxes ? { listRunningSandboxes } : {}),
			...(extraBackends ? { extraBackends } : {}),
			...(loadConfig ? { loadConfig } : {}),
			...(makeRetentionSweep ? { makeRetentionSweep } : {}),
			...(makeSweepFollowUps ? { makeSweepFollowUps } : {}),
			...(makeFollowUps ? { makeFollowUps } : {}),
			// Issue #712: never a real doctor child under test. A spawner that starts nothing unless a test hands its own.
			makeUpdatesRunner: makeUpdatesRunner ?? (() => ({ start() {}, runOnce: async () => {}, close: async () => {} })),
			makeDoctorSpawner: makeDoctorSpawner ?? (() => ({ start() {}, runOnce: async () => {}, close: async () => {} })),
			...(startHostRequestsWorker ? { startHostRequestsWorker } : {}),
			...(makeHostLogins ? { makeHostLogins } : {}),
			...(agentSignIns ? { agentSignIns } : {}),
			...(makeSignInWatch ? { makeSignInWatch } : {}),
			...(makeHostRegistry ? { makeHostRegistry } : {}),
			...(makeScopeClaimSweeper ? { makeScopeClaimSweeper } : {}),
			...(makeClaimSweeper ? { makeClaimSweeper } : {}),
			...(makeGitLabAuth ? { makeGitLabAuth } : {}),
			...(makeGitLabHost ? { makeGitLabHost } : {}),
			...(makeResidentForgeReader ? { makeResidentForgeReader } : {}),
			...(makeCouncilRuntime ? { makeCouncilRuntime } : {}),
			...(residentForgeFetch ? { residentForgeFetch } : {}),
			...(now ? { now } : {}),
			...(sleep ? { sleep } : {}),
			...(watchFs ? { watchFs } : {}),
			...(watchScopedLimits ? { watchScopedLimits } : {}),
			...(watchProjects ? { watchProjects } : {}),
			...(readMirroredRecord ? { readMirroredRecord } : {}),
			...(authResolveTimeoutMs ? { authResolveTimeoutMs } : {}),
			...(ensureJobsDir ? { ensureJobsDir } : {}),
			...(ensureUnderAccountRoot ? { ensureUnderAccountRoot } : {}),
			...(ensureSandboxDir ? { ensureSandboxDir } : {}),
			// Issue #464 (gate round 2): never this host's /proc, DNS or ports. The URL as given unless a test judges it.
			judgeValkey: judgeValkey ?? (async ({ url }) => ({ url, servername: null, pinned: null, notes: [] })),
		});
		booted = true;
		// Some integration assertions must run with the real Valkey client still open. The usual return path
		// intentionally tears it down first, so job-path tests opt into this awaited lifetime rather than leak a client.
		if (whileRunning) await whileRunning({ captured: calls[0], deps: calls[0]?.deps, handlers: registered });
	} finally {
		// TEARDOWN RUNS ON A REJECTING BOOT TOO (issue #295). A boot can refuse AFTER `createWorkerFn` has
		// already been handed the queue, the registry and the redis client -- `reconcileGated` awaits
		// `livePeers()` outside its own try, and the backend registry refuses on nine conditions -- and
		// without this `finally` every one of those paths skipped the disconnect, the closer drain and the
		// host-queue sweep. One unclosed ioredis connection holds the event loop open forever, which shows
		// up as the whole test FILE hanging rather than as a failure anyone can read.
		captured = calls[0];
		try {
			// The BACKSTOP for a faked createWorker, no longer the only closer anywhere (issue #300): the
			// real shutdown releases this client itself, sequenced after the closer drain, but that shutdown
			// lives inside the real createWorker and this file fakes createWorkerFn -- so the product's
			// release is unreachable here by construction and `wiring.test.mjs` is where it is pinned.
			// EVERY extraCloser, not just the first: since issue #57 a deployment that declares a worker name
			// also opens a host-queue handle, and since issue #295 the three live-edit file watchers ride the
			// same list -- so this loop is what proves, on every test in this file, that a watch does not
			// outlive the boot that armed it.
			for (const closer of captured?.extraClosers ?? []) await Promise.resolve(closer?.close?.()).catch(() => {});
			// The client LAST, after the closers, and with `quit` (issue #664), the order the real shutdown uses. Cut
			// first, with `disconnect`, a command a closer or a boot timer still had in flight was flushed with
			// "Connection is closed", and wherever nothing awaited it that surfaced as an unhandled rejection in
			// whichever test happened to be running (CI failed on it three times in a row on PR #663). `quit` lets the
			// pending replies land; `disconnect` stays the fallback for a client that cannot quit.
			await Promise.resolve(captured?.redis?.quit?.()).catch(() => captured?.redis?.disconnect?.());

		// DELETE THE HOST QUEUE THIS RUN CREATED (issue #262). A declared `PI_WORKER_NAME` makes `startWorker`
		// open `pi-jobs@<name>`, and BullMQ's meta key for it outlives the process: they accumulate across runs
		// and are exactly what `discoverHostQueues` reads to find host queues. Nothing in the suite reads the
		// live keyspace for them today, but the read they would pollute was added by the same slice that created
		// the residue, and it has already produced one false result: a live check of "a deployment that never had
		// a named worker opens exactly one queue" reported the claim FALSE against leftover keys. The claim was
		// true; the fixture was dirty.
		//
		// AFTER the closers and on its OWN client, both deliberately. Deleting before `queue.close()` does not
		// work -- BullMQ writes `:meta` back on the way out, so the keys reappear -- and the worker's own client
		// is disconnected by then. The MATCH is narrowed to this run's declared name, so it can only ever remove
		// what this file made.
		// Production deliberately keeps the durable inventory after shutdown. This fixture must remove only its
		// own publication, after its publisher closes, or repeated boots fill the bounded fleet's first 64 hosts.
		// The resolved name matters here: an undeclared worker still publishes under its default host name.
		// Only with VALKEY_TEST_URL: without it nothing reached a Valkey (the refusal above), and a sweep against a URL
		// nothing answers would hang the teardown the refusal exists to end.
		if (process.env.VALKEY_TEST_URL && (env.PI_WORKER_NAME || captured?.name)) {
			const { makeRedisClient } = await import("../src/connection.mjs");
			// Copy the judged client's pinned URL, connector and context, auth, database and TLS options. The
			// ambient name may intentionally not resolve: boot already replaced it with the verified endpoint.
			const sweeper = captured?.redis ? captured.redis.duplicate() : makeRedisClient(env.VALKEY_URL ?? VALKEY_URL);
			sweeper.on("error", () => {});
			try {
				if (env.PI_WORKER_NAME) {
					try {
						let cursor = "0";
						const keys = [];
						do {
							const [next, batch] = await sweeper.scan(cursor, "MATCH", `bull:pi-jobs@${env.PI_WORKER_NAME}:*`, "COUNT", 200);
							cursor = next;
							keys.push(...batch);
						} while (cursor !== "0");
						if (keys.length > 0) await sweeper.del(...keys);
					} catch {
						// Preserve the existing best-effort host-queue cleanup.
					}
				}
				if (captured?.name) {
					await sweeper.del(sandboxInventoryKey(captured.name));
					await sweeper.srem(SANDBOX_INVENTORY_HOSTS, captured.name);
					await sweeper.del(hookRunsKey(captured.name));
					await sweeper.srem(HOOK_HOSTS, captured.name);
					await sweeper.del(HOOK_KINDS.needs.key(captured.name));
					await sweeper.srem(HOOK_KINDS.needs.index, captured.name);
				}
			} finally {
				sweeper.disconnect();
			}
		}
		} catch (teardownError) {
			// SWALLOWED ONLY ON A REFUSED BOOT, where a throw here would surface instead of the configError the
			// caller's `assert.rejects` is matching on and the real failure would vanish. On a boot that
			// SUCCEEDED there is nothing to protect and everything to lose: a teardown that started failing used
			// to turn forty tests in this file red, and a blanket swallow would buy the refused-boot case by
			// making a leaked handle silent -- which is the trade this file exists downstream of.
			if (booted) throw teardownError;
		}
	}

	const logs = parseLines(bootLines.slice(from));
	// Expose the registration map under both names: `handlers` for the completed/failed handler tests,
	// `registered` for the scheduler stall-guard test. Same object, one capture path.
	// `logs` is the boot's lines; `logsNow()` re-reads, for a line a job-path call writes after the boot returned.
	return { captured, stopCalls, deps: captured?.deps, logs, logsNow: () => parseLines(bootLines.slice(from)), handlers: registered, registered, logSinkCalls, recordWriterCalls, logReaperCalls, sandboxReaperCalls, runContainerCalls, imagePreflightCalls, secretsResolverCalls, podmanBackendCalls, openshellBackendCalls };
}

// Capture the JSON log lines a synchronous fn emits through the injected writer.
function captureLogs(fn) {
	// Reads the slice of `bootLines` that `fn` produced, rather than stealing `process.stdout.write`.
	const from = bootLines.length;
	fn();
	return parseLines(bootLines.slice(from));
}

test("approval expiry: a host without gate declarations constructs no approval timer", { skip }, async () => {
	const dir = tempDir("approval-start-empty-");
	const triggersPath = join(dir, "triggers.json");
	writeFileSync(triggersPath, JSON.stringify({ triggers: [] }));
	const constructions = [];
	await runStart({
		env: { VALKEY_URL, PI_TRIGGERS_FILE: triggersPath, PI_SWEEP_INTERVAL_HOURS: "0" },
		makeRetentionSweep: (args) => { constructions.push(args); return { start() {}, close: async () => {} }; },
	});
	assert.equal(constructions.length, 0);
});

test("approval expiry: a boot declaration constructs and starts one periodic sweep and closes it", { skip }, async () => {
	const dir = tempDir("approval-start-declared-");
	const triggersPath = join(dir, "triggers.json");
	writeFileSync(triggersPath, JSON.stringify({ triggers: [{ on: { type: "comment", phrase: "@pi" }, run: { kind: "github", flow: "fix", resume: true, gates: ["deploy:staging"], gateTimeout: 1 } }] }));
	const constructions = [];
	let starts = 0;
	let closes = 0;
	await runStart({
		env: { VALKEY_URL, PI_TRIGGERS_FILE: triggersPath, PI_SESSIONS_DIR: join(dir, "sessions"), PI_SWEEP_INTERVAL_HOURS: "0" },
		makeRetentionSweep: (args) => { constructions.push(args); return { start() { starts++; }, close: async () => { closes++; } }; },
	});
	assert.equal(constructions.length, 1);
	assert.deepEqual(constructions[0].reapers.map((reaper) => reaper.name), ["approval"]);
	assert.equal(constructions[0].intervalMs, 60_000);
	assert.equal(starts, 1);
	assert.equal(closes, 1);
});

test("a dated run, a follow-up and an approval's deadline still find an automation that was switched off since (#1359)", { skip }, async () => {
	const dir = tempDir("pi-switched-off-");
	const triggersPath = join(dir, "triggers.json");
	const folder = join(dir, "docs");
	mkdirSync(folder);
	const entries = [
		{ on: { type: "label", any: ["pi:fix"] }, run: { kind: "github", flow: "fix", resume: true, gates: ["deploy:staging"], gateTimeout: 1 } },
		{ on: { type: "cron", id: `nightly-${process.pid}`, pattern: "0 3 * * *" }, run: { kind: "local", folder, flow: "docs", task: "Update the docs" } },
	];
	const seen = [];
	for (const off of [false, true]) {
		writeFileSync(triggersPath, JSON.stringify({ ...(off && { version: TRIGGERS_FILE_VERSION }), triggers: entries.map((t) => ({ ...t, ...(off && { off: true }) })) }));
		const at = { sweeps: [] };
		let followUps = null;
		await runStart({
			env: { PI_TRIGGERS_FILE: triggersPath, PI_SESSIONS_DIR: join(dir, "sessions"), PI_SWEEP_INTERVAL_HOURS: "0" },
			makeRetentionSweep: (args) => { at.sweeps.push(args.reapers.map((r) => r.name)); return { start() {}, close: async () => {} }; },
			makeFollowUps: (options) => { followUps = options; return realFollowUps(options); },
			whileRunning: async ({ deps }) => {
				at.dated = (await deps.freshSchedule(entries[1].on.id))?.task;
				at.followUps = followUps.entries();
				// A label job a receiver of an earlier release queued an hour after the file said so; asked of the booted worker's own read.
				at.late = await deps.checkSwitchedOff({ kind: "github", repo: "acme/web", flow: "fix", target: { type: "issue", number: 7 }, trigger: { matched: { index: 0, type: "label", label: "pi:fix" } } }, { queuedAt: Date.now() + 3_600_000 });
			},
		});
		seen.push(at);
	}
	assert.deepEqual([seen[0].sweeps, seen[0].dated, seen[0].followUps.map((t) => t.on.type)], [[["approval"]], "Update the docs", ["label", "cron"]]);
	assert.deepEqual([seen[0].late, seen[1].late], [{ ok: true }, { refused: true }], "a start made after the switch is not what it began");
	delete seen[0].late;
	delete seen[1].late;
	assert.deepEqual(seen[1], seen[0], "what it began is judged as it was while it was on");
	// BY SHAPE, the two that act on a clock of minutes and hours: a roadmap's keeper that is off, and a watch rule's.
	const source = readFileSync(new URL("../src/start.mjs", import.meta.url), "utf8");
	assert.match(source, /makeRoadmapCadence\(\{[^\n]*resting: makeRestingRoadmaps\(config\)/);
	assert.match(source, /makeWatchIssuePublisher\(\{[\s\S]{0,400}\.\.\.makeWatchClosePolicy\(\{ triggersPath: onceTriggersFile \}\)/);
});

test("a worker with no PI_TRIGGERS_FILE watches the triggers.json its gates read, and lets go of it when it stops (#1359)", { skip }, async () => {
	const armed = [];
	await runStart({ env: { PI_TRIGGERS_FILE: undefined }, watchFs: (dir) => { const w = { dir, closed: 0, unref() {}, on() {}, close() { w.closed += 1; } }; armed.push(w); return w; } });
	assert.deepEqual(armed.filter((w) => w.dir === process.cwd()).map((w) => w.closed), [1]);
});

test("a schedule switched off while its worker was stopped is taken away at the next start, though no schedule is left to install (#1359)", { skip }, async () => {
	const { makeQueue } = await import("../src/queue.mjs");
	const { parseConnection } = await import("../src/connection.mjs");
	const host = `off-${process.pid}`;
	const folder = tempDir("pi-off-at-boot-");
	const triggersPath = join(folder, "triggers.json");
	const nightly = { on: { type: "cron", id: "nightly", pattern: "0 3 * * *" }, run: { kind: "local", folder, flow: "docs", task: "Update the docs" } };
	const queue = makeQueue(parseConnection(VALKEY_URL), { name: `pi-jobs@${host}` });
	const keys = async () => (await queue.getJobSchedulers()).map((s) => s.key);
	const atStart = async (entry) => {
		writeFileSync(triggersPath, JSON.stringify({ ...(entry.off && { version: TRIGGERS_FILE_VERSION }), triggers: [entry] }));
		// What the last worker of this host left: its schedule, firing on.
		await queue.upsertJobScheduler("nightly", { pattern: "0 3 * * *" }, { name: "local", data: {} });
		let left = null;
		await runStart({ env: { PI_TRIGGERS_FILE: triggersPath, PI_WORKER_NAME: host }, whileRunning: async () => { left = await keys(); } });
		return left;
	};
	try {
		assert.deepEqual(await atStart(nightly), ["nightly"]);
		assert.deepEqual(await atStart({ ...nightly, off: true }), []);
	} finally {
		await queue.obliterate({ force: true });
		await queue.close();
	}
});

test("approval expiry: first successful park after a live declaration arms once; refused parks arm nothing", { skip }, async () => {
	const { approvalDueKey, approvalTargetKey } = await import("../src/approval-state.mjs");
	const dir = tempDir("approval-start-live-");
	const triggersPath = join(dir, "triggers.json");
	writeFileSync(triggersPath, JSON.stringify({ triggers: [] }));
	const constructions = [];
	let starts = 0;
	let closes = 0;
	const at = Date.parse("2026-10-28T10:00:00Z");
	await runStart({
		env: { VALKEY_URL, PI_TRIGGERS_FILE: triggersPath, PI_SESSIONS_DIR: join(dir, "sessions"), PI_SWEEP_INTERVAL_HOURS: "0" },
		now: () => at,
		makeRetentionSweep: (args) => { constructions.push(args); return { start() { starts++; }, close: async () => { closes++; } }; },
		whileRunning: async ({ deps, captured }) => {
			assert.equal(constructions.length, 0);
			const run = { kind: "github", flow: "fix", resume: true, gates: ["deploy:staging"], gateTimeout: 1 };
			writeFileSync(triggersPath, JSON.stringify({ triggers: [{ on: { type: "comment", phrase: "@pi" }, run }] }));
			const id = `approval-start-${process.pid}-${Math.random().toString(36).slice(2, 12)}`;
			const job = { ...run, id, repo: `org/${id}`, target: { type: "issue", number: 649 }, trigger: { matched: { index: 0, type: "comment", phrase: "@pi" } } };
			const options = { job, session: { key: "a".repeat(32), digest: "b".repeat(64) }, metadata: { action: "deploy:staging", toolCallId: "call-1" } };
			assert.equal((await deps.approvalRuntime.afterPark({ ...options, metadata: { ...options.metadata, action: "unknown" } })).ok, undefined);
			assert.equal(constructions.length, 0);
			let request;
			try {
				const published = await deps.approvalRuntime.afterPark(options);
				assert.equal(published.ok, true, JSON.stringify(published));
				request = published.request;
				assert.equal(starts, 1);
				assert.equal(constructions.length, 1);
				assert.equal((await deps.approvalRuntime.afterPark(options)).ok, true);
				assert.equal(starts, 1, "idempotent publication cannot construct another timer");
			} finally {
				if (request) {
					await captured.redis.del(`run:approval:request:${request.requestId}`, approvalTargetKey(job));
					await captured.redis.zrem("run:approval:due", request.requestId);
					await captured.redis.zrem("run:approval:open", request.requestId);
					await captured.redis.zrem(approvalDueKey(request.host), request.requestId);
				}
			}
		},
	});
	assert.equal(closes, 1);
});

test("approval expiry: restart finds retained future work after its declaration is removed and withdraws it when due", { skip }, async (t) => {
	const { makeRedisClient } = await import("../src/connection.mjs");
	const { approvalDueKey, approvalTargetKey, makeApprovalStore } = await import("../src/approval-state.mjs");
	const dir = tempDir("approval-start-revoked-");
	const triggersPath = join(dir, "triggers.json");
	writeFileSync(triggersPath, JSON.stringify({ triggers: [] }));
	const host = `approval-boot-${process.pid}-${Math.random().toString(36).slice(2, 10)}`;
	const redis = makeRedisClient(VALKEY_URL);
	redis.on("error", () => {});
	let at = Date.parse("2026-10-28T10:00:00Z");
	const store = makeApprovalStore({ redis, now: () => at });
	const request = {
		requestId: `${host}-request`, runId: `${host}-run`, kind: "github", repo: `org/${host}`, target: { type: "issue", number: 649 },
		action: "deploy:staging", toolCallId: "call-1", configDigest: "old-policy", sessionKey: "a".repeat(32), host,
		createdAt: at, expiresAt: at + 1000,
		resumeJob: { kind: "github", repo: `org/${host}`, target: { type: "issue", number: 649 }, gates: ["deploy:staging"], resume: true, trigger: { matched: { index: 0, type: "comment", phrase: "@pi" } } },
	};
	t.after(async () => {
		await redis.del(`run:approval:request:${request.requestId}`, approvalTargetKey(request), `run:approval:expiry-comment:${request.requestId}`);
		await redis.zrem("run:approval:due", request.requestId);
		await redis.zrem("run:approval:open", request.requestId);
		await redis.zrem(approvalDueKey(host), request.requestId);
		await redis.quit();
	});
	assert.equal((await store.publish(request)).ok, true);
	const constructions = [];
	let starts = 0;
	let closes = 0;
	await runStart({
		env: { VALKEY_URL, PI_WORKER_NAME: host, PI_TRIGGERS_FILE: triggersPath, PI_SESSIONS_DIR: join(dir, "sessions"), PI_SWEEP_INTERVAL_HOURS: "0" },
		now: () => at,
		makeRetentionSweep: (args) => { constructions.push(args); return { start() { starts++; }, close: async () => { closes++; } }; },
		whileRunning: async () => {
			assert.equal(constructions.length, 1, "retained work arms expiry even though no current trigger declares gates");
			assert.equal(starts, 1);
			assert.deepEqual(await store.due(100, host), { ok: true, requestIds: [] }, "the retained request's deadline is still in the future");
			at += 1000;
			await constructions[0].reapers[0].reap();
			assert.equal((await store.read(request.requestId)).request.state, "finished");
			assert.equal((await store.find(request)).request, null);
			assert.deepEqual(await store.hasPending(host), { ok: true, pending: false });
		},
	});
	assert.equal(closes, 1);
});

test("issue #1309: a worker that starts lists the open requests an earlier release asked, and takes out the ones it ended", { skip }, async (t) => {
	const { makeRedisClient } = await import("../src/connection.mjs");
	const { APPROVAL_OPEN_KEY, approvalTargetKey, makeApprovalStore } = await import("../src/approval-state.mjs");
	const host = `approval-list-${process.pid}-${Math.random().toString(36).slice(2, 10)}`;
	const redis = makeRedisClient(VALKEY_URL);
	redis.on("error", () => {});
	// Among the oldest the list holds, whatever another test left in it, so the one tidying a start does reaches it.
	const at = Date.parse("2020-01-01T10:00:00Z");
	const store = makeApprovalStore({ redis, now: () => at });
	const request = (n) => ({
		requestId: `${host}-${n}`, runId: `${host}-run-${n}`, kind: "github", repo: `org/${host}`, target: { type: "issue", number: n }, action: "deploy:staging", toolCallId: "call-1", configDigest: "policy",
		sessionKey: "a".repeat(32), host, createdAt: at + n, resumeJob: { kind: "github", repo: `org/${host}`, target: { type: "issue", number: n }, gates: ["deploy:staging"], resume: true },
	});
	const [waits, over] = [request(1), request(2)];
	t.after(async () => {
		for (const r of [waits, over]) { await redis.del(`run:approval:request:${r.requestId}`, approvalTargetKey(r)); await redis.zrem(APPROVAL_OPEN_KEY, r.requestId); }
		await redis.quit();
	});
	for (const r of [waits, over]) assert.equal((await store.publish(r)).ok, true);
	assert.equal((await store.cancel({ requestId: over.requestId, jobId: "owner" })).ok, true);
	await redis.zrem(APPROVAL_OPEN_KEY, waits.requestId);
	await redis.zadd(APPROVAL_OPEN_KEY, over.createdAt, over.requestId);
	const listed = async () => [await redis.zscore(APPROVAL_OPEN_KEY, waits.requestId), await redis.zscore(APPROVAL_OPEN_KEY, over.requestId)];
	const { logs } = await runStart({
		env: { VALKEY_URL, PI_WORKER_NAME: host, PI_SWEEP_INTERVAL_HOURS: "0" },
		whileRunning: async () => {
			const until = Date.now() + 10_000;
			while (Date.now() < until && JSON.stringify(await listed()) !== JSON.stringify([String(waits.createdAt), null])) await new Promise((resolve) => setTimeout(resolve, 20));
			assert.deepEqual(await listed(), [String(waits.createdAt), null]);
		},
	});
	const said = logs.filter((line) => line.msg === "approval_list_filled" || line.event === "approval_list_filled");
	assert.ok(said.length === 1 && said[0].listed >= 1 && said[0].whole === true, JSON.stringify(said));
});

test("issue #1762: a start puts the machines' own passwords back into Valkey, and its row says that it uses the shared one itself", { skip }, async (t) => {
	const dir = tempDir("own-passwords-"), triggers = join(dir, "triggers.json"), user = `machine-${Math.random().toString(36).slice(2, 10).padEnd(8, "0")}`, host = `pd-own-${process.pid}`;
	writeFileSync(triggers, JSON.stringify({ triggers: [] }));
	writeFileSync(join(dir, "valkey-machines.json"), JSON.stringify({ v: 1, machines: [{ user, hash: hashNow("sha256").update("x".repeat(43)).digest("hex"), name: "build4", at: 1, until: null, line: null }], gone: [] }), { mode: 0o600 });
	const { default: Redis } = await import("ioredis"), { hostKey } = await import("../src/host-registry.mjs"), redis = new Redis(VALKEY_URL);
	t.after(async () => {
		await redis.call("ACL", "DELUSER", user);
		await redis.quit();
	});
	assert.ok(!(await redis.call("ACL", "USERS")).includes(user));
	await runStart({
		env: { VALKEY_URL, PI_TRIGGERS_FILE: triggers, PI_WORKER_NAME: host },
		whileRunning: async () => {
			const until = Date.now() + 10_000, seen = async () => [(await redis.call("ACL", "USERS")).includes(user), await redis.hget(hostKey(host), "valkeyUser")];
			while (Date.now() < until && JSON.stringify(await seen()) !== JSON.stringify([true, ""])) await new Promise((resolve) => setTimeout(resolve, 20));
			assert.deepEqual(await seen(), [true, ""]);
		},
	});
});

test("issue #1361: what each try takes from the dollar windows is written into this worker's logs folder", { skip }, async () => {
	const logs = tempDir("taken-logs-");
	await runStart({
		env: { PI_LOGS_DIR: logs },
		whileRunning: async ({ deps }) => {
			assert.equal(deps.takenDollars.say({ id: "a", at: 1, counted: { moving: false, parts: [] } }), true);
			assert.equal(readdirSync(join(logs, "dollars")).length, 1);
		},
	});
});

test("issue #1357: the title note is wired to the worker's own store, with this host's secrets taken out of what it keeps", { skip }, async () => {
	const { workTitleKey } = await import("../src/work-record.mjs");
	const repo = `acme/title-${process.pid}-${Math.random().toString(36).slice(2, 12)}`;
	await runStart({
		// No token shape: only a redactor that knows this host's own values takes it out.
		env: { DEPLOY_PASSWORD: "correct-horse-battery" },
		whileRunning: async ({ deps, captured }) => {
			const key = workTitleKey(`github:${repo}#7`);
			try {
				await deps.noteWorkTitle({ kind: "github", repo, target: { type: "issue", number: 7, title: "Login fails with correct-horse-battery" } }, Date.now());
				assert.equal(await captured.redis.get(key), "Login fails with [redacted]");
			} finally {
				await captured.redis.del(key);
			}
		},
	});
});

test("github configured: real mintToken and the host's isDefaultBranchProtected are wired", { skip }, async () => {
	const host = fakeHost();
	const makeAuth = async () => ({ mintToken: async () => "tok", selfId: 123, source: "gh" });
	const { deps, logs } = await runStart({ makeAuth, makeHost: () => host });

	const ghJob = { kind: "github", repo: "o/r" };
	assert.equal(await deps.mintToken(ghJob), "tok", "mintToken must be the real one (not the throwing fallback)");
	// Both deps now resolve the forge from the JOB rather than being bound to one host at wiring time, so
	// the assertion is that they ROUTE to this host -- identity-equality would only prove the old binding.
	let asked = null;
	const routing = fakeHost({ isDefaultBranchProtected: async (ref) => ((asked = ref?.repo), true) });
	const { deps: d2 } = await runStart({ makeAuth, makeHost: () => routing });
	assert.equal(await d2.isDefaultBranchProtected(ghJob, "tok"), true);
	assert.equal(asked, "o/r", "the github host must be asked about the job's own repo");
	assert.equal(typeof deps.prepareWorkspace, "function");
	assert.equal(typeof deps.packageCanary?.check, "function", "issue #796: without it every canary is refused");
	assert.equal(typeof deps.packageCanary?.install, "function");
	assert.ok(
		logs.some((l) => l.event === "self_identity" && l.id === 123 && l.source === "gh"),
		"a self_identity log carrying { id, source } must be emitted",
	);
});

test("issue #1311: the worker revokes a GitHub App's token with GitHub, and never one that is the operator's own", { skip }, async (t) => {
	const asked = [];
	t.mock.method(globalThis, "fetch", async (url, init) => (asked.push([init.method, String(url), init.headers.authorization]), new Response(null, { status: 204 })));
	const ghJob = { kind: "github", repo: "o/r" };
	for (const source of ["gh", "pat"]) {
		const { deps } = await runStart({ makeAuth: async () => ({ mintToken: async () => "tok", selfId: 1, source }), makeHost: () => fakeHost() });
		asked.length = 0;
		assert.equal(await deps.revokeForgeToken(ghJob, "tok"), null, source);
		assert.equal(await deps.revokeForgeToken({ kind: "gitlab", repo: "g/r" }, "tok"), null);
		assert.deepEqual(asked, [], source);
	}
	const { deps } = await runStart({ makeAuth: async () => ({ mintToken: async () => "ghs_a", selfId: 1, source: "app" }), makeHost: () => fakeHost() });
	asked.length = 0;
	assert.deepEqual(await deps.revokeForgeToken(ghJob, "ghs_a"), { ok: true, status: 204 });
	assert.deepEqual(asked, [["DELETE", "https://api.github.com/installation/token", "Bearer ghs_a"]]);
});

test("the worker opts its GitHub auth into the installation check, and its line reaches the worker's log (issue #876)", { skip }, async () => {
	// Two halves, so that removing `checkPermissions: true` from start.mjs fails here: the deps the worker hands its
	// auth factory, and the line the REAL makeGitHubAuth then writes through the worker's own logger for an App
	// installation short of a permission.
	const { makeGitHubAuth } = await import("../src/get-token.mjs");
	const routes = {
		"GET /app": { slug: "pi-dispatch", id: 9001 },
		"GET /users/{username}": { id: 555123, login: "pi-dispatch[bot]" },
		"GET /app/installations/{installation_id}": { permissions: { contents: "write", pull_requests: "write", issues: "read", metadata: "read" } },
	};
	class FakeOctokit {
		async request(route) {
			if (!(route in routes)) throw new Error(`unexpected route: ${route}`);
			return { data: routes[route] };
		}
	}
	let handed = null;
	const makeAuth = (_cfg, deps) => {
		handed = deps;
		return makeGitHubAuth({ source: "app", appId: "1", installationId: "2", privateKey: "-----BEGIN RSA PRIVATE KEY-----\nx\n-----END RSA PRIVATE KEY-----\n" }, { ...deps, Octokit: FakeOctokit, createAppAuth: () => async () => ({ token: "ghs_x" }) });
	};
	const { logsNow } = await runStart({ makeAuth, makeHost: () => fakeHost() });
	assert.equal(handed?.checkPermissions, true, "start.mjs asks for the check");
	assert.equal(typeof handed?.log, "function", "and hands the worker's logger, so the line lands in its stream");
	await new Promise((resolve) => setImmediate(resolve));
	const missing = logsNow().filter((l) => l.event === "github_app_permission_missing");
	assert.equal(missing.length, 1, JSON.stringify(logsNow().map((l) => l.event)));
	assert.deepEqual(missing[0].missing, ["issues:write"]);
});

test("comment is best-effort: a rejecting postStatusComment does not reject the adapter", { skip }, async () => {
	const host = fakeHost({
		postStatusComment: async () => {
			throw new Error("comment API down");
		},
	});
	const makeAuth = async () => ({ mintToken: async () => "tok", selfId: 1, source: "gh" });
	const { deps } = await runStart({ makeAuth, makeHost: () => host });

	const ghJob = { kind: "github", repo: "o/r", issueNumber: 7, id: "j1" };
	await assert.doesNotReject(() => deps.comment(ghJob, "text"), "github comment must swallow the postStatusComment rejection");

	// A local job never touches GitHub -- the adapter just logs and resolves.
	await assert.doesNotReject(() => deps.comment({ kind: "local", id: "L1" }, "hi"));
});

test("auth unavailable: the worker still boots; mintToken fails github jobs closed with a configError", { skip }, async () => {
	// TAGGED, because that is what a determinate failure now has to be for this path to hold. The fixture
	// used to throw a bare Error and rely on every throw being treated alike; issue #316 made the tag the
	// discriminator, and a genuinely logged-out `gh` is exactly the determinate case.
	const makeAuth = async () => {
		throw Object.assign(new Error("gh CLI is logged out"), { piDispatchConfig: true });
	};
	const { deps, captured, logs } = await runStart({ makeAuth, makeHost: () => fakeHost() });

	assert.ok(captured, "startWorker must still construct the worker (a local-only deployment boots)");
	assert.ok(logs.some((l) => l.event === "github_auth_unavailable"), "a github_auth_unavailable log must be emitted");
	await assert.rejects(
		() => deps.mintToken({ kind: "github", repo: "o/r" }),
		(err) => err?.piDispatchConfig === true,
		"mintToken must reject with a .piDispatchConfig-tagged configError when auth is unavailable",
	);
});

test("a refused PAT at boot: the GitHub client's own output joins the worker's JSON log, never a plain line (#530)", { skip }, async () => {
	// The real auth and the real Octokit, with only its fetch replaced (Octokit's own `request.fetch` option, so no
	// global is touched). GitHub refuses the token, and that answer carries a deprecation header, so the client has
	// something of its own to say. The worker must hand its logger to the auth it builds: the warning then arrives in
	// this stream as an event with the worker's host on it, and the client's `GET /user - 401 ...` line never prints.
	const { makeGitHubAuth } = await import("../src/get-token.mjs");
	const { Octokit } = await import("@octokit/rest");
	const refused = async () =>
		new Response(JSON.stringify({ message: "Bad credentials" }), {
			status: 401,
			headers: { "content-type": "application/json", "x-github-request-id": "C0DE:530", deprecation: "true", sunset: "2027-01-01" },
		});
	class RefusingOctokit extends Octokit {
		constructor(options) {
			super({ ...options, request: { ...options.request, fetch: refused } });
		}
	}
	const makeAuth = (_cfg, deps) => makeGitHubAuth({ source: "pat" }, { ...deps, Octokit: RefusingOctokit, env: { GITHUB_PAT: "ghp_refused" } });
	const { logs } = await runStart({ makeAuth, makeHost: () => fakeHost() });

	assert.deepEqual(logs.filter((l) => "raw" in l), [], "every line the worker wrote is JSON");
	const unavailable = logs.find((l) => l.event === "github_auth_unavailable");
	assert.equal(unavailable?.transient, false, JSON.stringify(logs));
	// The request id Octokit's dropped line carried is on the worker's own failure line, with the status, and the
	// token the error holds is not.
	assert.equal(unavailable.status, 401);
	assert.equal(unavailable.requestId, "C0DE:530");
	assert.ok(!JSON.stringify(logs).includes("ghp_refused"), "the token never reaches the log");
	const warning = logs.find((l) => l.event === "github_client_warning");
	assert.ok(warning, "the client's warning reached the worker's own log");
	assert.match(warning.message, /"GET https:\/\/api\.github\.com\/user" is deprecated/);
	assert.equal(typeof warning.host, "string", "through the worker's logger, so it carries the host like every line");
	assert.ok(!logs.some((l) => JSON.stringify(l).includes("with id")), "the request line is never logged");
});

test("a TRANSIENT boot auth failure is re-resolved on the next job, not carried for the process lifetime", { skip }, async () => {
	// Issue #316, and the most expensive shape in it. Boot auth is best-effort inside a try/catch, and any
	// throw used to leave `auth` null forever. So a forge that was merely unreachable for the seconds this
	// loop ran stayed credential-less until somebody restarted the worker, and every job of that kind then
	// hit the configError fallback -- which, since #310, refunds the reserve and posts a public comment
	// telling the issue author the operator's deployment is misconfigured. A deployment `doctor` calls
	// healthy.
	let attempt = 0;
	const makeAuth = async () => {
		attempt += 1;
		if (attempt === 1) throw new Error("connect ETIMEDOUT api.github.com:443"); // untagged: transient
		return { mintToken: async () => "tok", selfId: 777, source: "gh" };
	};
	const { deps, logs } = await runStart({ makeAuth, makeHost: () => fakeHost() });

	assert.ok(
		logs.some((l) => l.event === "github_auth_unavailable" && l.transient === true),
		"the boot line must say the failure was transient, so the two cases are distinguishable in a log",
	);
	// `logs` is a SNAPSHOT taken when runStart returned, so the recovery line cannot be in it. Read the
	// slice the mint itself produces instead, which is also the only way to prove the line is emitted by
	// the re-resolve rather than by boot.
	const from = bootLines.length;
	assert.equal(await deps.mintToken({ kind: "github", repo: "o/r" }), "tok", "the next job re-resolves and mints");
	assert.equal(attempt, 2, "exactly one re-resolve, on demand");
	const afterMint = parseLines(bootLines.slice(from));
	assert.ok(
		afterMint.some((l) => l.event === "self_identity" && l.id === 777 && l.kind === "github"),
		"the recovered identity is logged like any other, so an operator can see the forge came back",
	);
});

test("a DETERMINATE boot auth failure is not retried -- the refusal stays immediate", { skip }, async () => {
	// The bound. Re-resolving a wrong credential is how a deployment pays to be told the same thing twice,
	// and the local-only case (no `gh` on PATH) is precisely this: it must boot and drain cron jobs with
	// one attempt and no further calls.
	let attempt = 0;
	const makeAuth = async () => {
		attempt += 1;
		throw Object.assign(new Error("`gh auth token` failed (ENOENT)"), { piDispatchConfig: true });
	};
	const { deps, logs } = await runStart({ makeAuth, makeHost: () => fakeHost() });

	assert.ok(logs.some((l) => l.event === "github_auth_unavailable" && l.transient === false));
	await assert.rejects(() => deps.mintToken({ kind: "github", repo: "o/r" }), (e) => e.piDispatchConfig === true);
	await assert.rejects(() => deps.mintToken({ kind: "github", repo: "o/r" }), (e) => e.piDispatchConfig === true);
	assert.equal(attempt, 1, "the determinate failure must not be retried, on this job or the next");
});

test("a re-resolve that fails transiently is retryable, never a public misconfiguration verdict", { skip }, async () => {
	// The forge is still down when the job arrives. That is an infrastructure failure and it must reach the
	// processor as one: the config classifier would refund the reserve, complete the job, and comment on
	// the issue that the operator's deployment is misconfigured.
	const makeAuth = async () => {
		throw new Error("connect ECONNREFUSED");
	};
	const { deps } = await runStart({ makeAuth, makeHost: () => fakeHost() });
	await assert.rejects(
		() => deps.mintToken({ kind: "github", repo: "o/r" }),
		(e) => e.piDispatchRetry === true && e.piDispatchConfig === undefined,
	);
});

test("a re-resolve that fails DETERMINATELY stops re-resolving -- the second job refuses immediately", { skip }, async () => {
	// Boot failed transiently, so a re-resolver was kept; by the time a job arrives the credential has
	// genuinely gone (revoked token, deleted app). That answer will not change, and asking again on every
	// delivery is one identity call per job against a credential that can never work. So the determinate
	// answer RETIRES the re-resolver, which is the same rule the boot arm applies one step earlier.
	let attempt = 0;
	const makeAuth = async () => {
		attempt += 1;
		if (attempt === 1) throw new Error("connect ETIMEDOUT");
		throw Object.assign(new Error("bad app credentials (401)"), { piDispatchConfig: true });
	};
	const { deps } = await runStart({ makeAuth, makeHost: () => fakeHost() });
	await assert.rejects(
		() => deps.mintToken({ kind: "github", repo: "o/r" }),
		// The REAL reason, not the generic "configure GITHUB_AUTH_SOURCE". `ensureAuth` used to turn a
		// determinate failure into null, which sent every such job to the fallback message while the
		// specific one was already in hand and went only to the log.
		(e) => e.piDispatchConfig === true && /bad app credentials/.test(e.message),
	);
	assert.equal(attempt, 2, "boot, then one re-resolve");
	await assert.rejects(() => deps.mintToken({ kind: "github", repo: "o/r" }), (e) => e.piDispatchConfig === true);
	assert.equal(attempt, 2, "the second job must not ask again -- the determinate answer retired the retry");
});

test("comment re-resolves a transiently-failed forge, and still falls back to stdout when it cannot", { skip }, async () => {
	// A comment is how a refusal reaches the person who asked for the job. A forge whose auth was merely
	// unreachable during boot used to degrade every later comment to a stdout line for the lifetime of the
	// process, which on a github deployment means the issue author is told nothing at all.
	let attempt = 0;
	const posted = [];
	const host = fakeHost({ postStatusComment: async (_job, _target, text) => void posted.push(text) });
	const makeAuth = async () => {
		attempt += 1;
		if (attempt === 1) throw new Error("connect ETIMEDOUT");
		return { mintToken: async () => "tok", selfId: 1, source: "gh" };
	};
	const { deps } = await runStart({ makeAuth, makeHost: () => host });
	await deps.comment({ kind: "github", repo: "o/r", id: "j1" }, "Refused: ...");
	assert.deepEqual(posted, ["Refused: ..."], "the re-resolved credential posts the comment for real");

	// And when the forge is still unreachable, the adapter must not throw AND must not swallow the text:
	// the stdout line is the only remaining signal, so it has to stay reachable.
	const downHost = fakeHost();
	const { deps: d2 } = await runStart({ makeAuth: async () => { throw new Error("connect ECONNREFUSED"); }, makeHost: () => downHost });
	const from = bootLines.length;
	await assert.doesNotReject(() => d2.comment({ kind: "github", repo: "o/r", id: "j2" }, "still needs saying"));
	const after = parseLines(bootLines.slice(from));
	assert.ok(
		after.some((l) => l.event === "comment" && l.text === "still needs saying"),
		"the text falls through to stdout rather than being replaced by a comment_failed line that omits it",
	);
});

test("a factory that throws SYNCHRONOUSLY does not leave the forge dead for the process lifetime", { skip }, async () => {
	// An async function runs synchronously up to its first await, so a factory that throws before any await
	// runs the whole re-resolve body -- cleanup included -- BEFORE the in-flight entry is stored. The
	// cleanup then finds an empty map, the rejected promise is installed, and every later job awaits that
	// same rejection: the forge is dead until someone restarts the worker, which is the exact defect #316
	// exists to remove, reintroduced by its own fix. Found by a mutation check, not by reading.
	let attempt = 0;
	const makeAuth = (cfg) => {
		attempt += 1;
		if (attempt === 1) return Promise.reject(new Error("connect ETIMEDOUT")); // boot: transient
		if (attempt === 2) throw new Error("sync boom"); // NOT a rejection: a synchronous throw
		return Promise.resolve({ mintToken: async () => "tok", selfId: 3, source: "gh" });
	};
	let clock = 1_000_000;
	const { deps } = await runStart({ makeAuth, makeHost: () => fakeHost(), now: () => clock });

	await assert.rejects(() => deps.mintToken({ kind: "github", repo: "o/r" }), (e) => e.piDispatchRetry === true);
	assert.equal(attempt, 2, "the sync throw was the re-resolve");

	clock += 30_000; // past the cooldown
	assert.equal(await deps.mintToken({ kind: "github", repo: "o/r" }), "tok", "the next job must be able to ask again");
	assert.equal(attempt, 3);
});

test("a forge that accepts the connection and never answers does not wedge the queue", { skip }, async () => {
	// The re-resolve put a live network call on the per-job path, and none of the four resolvers passes an
	// AbortSignal while undici's default header timeout is five minutes. A load balancer draining, or a
	// firewall that drops rather than rejects, would hold every job for that long with BullMQ renewing the
	// lock the whole time, so nothing ever stalls out: at PI_CONCURRENCY=1 that is the queue stopped, with
	// no error line anywhere.
	let released;
	const blackHole = new Promise((r) => {
		released = r;
	});
	let attempt = 0;
	const makeAuth = async () => {
		attempt += 1;
		if (attempt === 1) throw new Error("connect ETIMEDOUT");
		await blackHole; // accepts, and answers nothing
		return { mintToken: async () => "tok", selfId: 4, source: "gh" };
	};
	// The production bound is ten seconds. Injected down to 50ms here because the property is that a bound
	// EXISTS, and proving it by waiting ten real seconds would be paid for on every run for the life of
	// this file.
	const { deps } = await runStart({ makeAuth, makeHost: () => fakeHost(), authResolveTimeoutMs: 50 });

	// The assertion is that the mint SETTLES, not that it succeeds.
	const raced = await Promise.race([
		deps.mintToken({ kind: "github", repo: "o/r" }).then(() => "resolved", (e) => (e?.piDispatchRetry === true ? "refused" : "other")),
		new Promise((r) => setTimeout(() => r("still-pending"), 250)),
	]);
	released();
	assert.notEqual(raced, "still-pending", "a job must not sit on an unanswered identity call");

	// The comment adapter shares the bound, and it matters more there: it is how a refusal reaches the
	// person who asked, and it promises never to throw.
	const commented = await Promise.race([
		assert.doesNotReject(() => deps.comment({ kind: "github", repo: "o/r", id: "j1" }, "text")).then(() => "done"),
		new Promise((r) => setTimeout(() => r("still-pending"), 250)),
	]);
	assert.notEqual(commented, "still-pending", "the comment adapter must not hang either");
});

test("a SEQUENTIAL backlog against a forge that is still down is bounded by a cooldown", { skip }, async () => {
	// The in-flight promise dedupes CONCURRENT callers. It does nothing for sequential ones, which is the
	// shape a PI_CONCURRENCY=1 worker draining a backlog actually has: without a cooldown that is one live
	// identity round-trip per job, forever, each able to sit on undici's 300-second header timeout with the
	// queue waiting behind it.
	let attempt = 0;
	const makeAuth = async () => {
		attempt += 1;
		throw new Error("connect ETIMEDOUT");
	};
	let clock = 1_000_000;
	const { deps } = await runStart({ makeAuth, makeHost: () => fakeHost(), now: () => clock });
	assert.equal(attempt, 1, "boot tried once");

	for (let i = 0; i < 5; i++) {
		await assert.rejects(() => deps.mintToken({ kind: "github", repo: "o/r" }), (e) => e.piDispatchRetry === true);
	}
	assert.equal(attempt, 2, "five sequential jobs, one re-resolve: the rest were answered from the cooldown");

	// And the cooldown expires rather than latching: a forge that comes back is picked up within one job.
	clock += 30_000;
	await assert.rejects(() => deps.mintToken({ kind: "github", repo: "o/r" }), (e) => e.piDispatchRetry === true);
	assert.equal(attempt, 3, "past the window, exactly one more attempt");
});

test("the cooldown answers with the SAME verdict, not a vaguer one", { skip }, async () => {
	// A cooldown that reported something generic would trade one defect for another: the operator would see
	// a different message depending on which job in the backlog they looked at.
	const makeAuth = async () => { throw new Error("connect ETIMEDOUT api.github.com:443"); };
	const { deps } = await runStart({ makeAuth, makeHost: () => fakeHost(), now: () => 1_000_000 });
	const first = await deps.mintToken({ kind: "github", repo: "o/r" }).catch((e) => e);
	const second = await deps.mintToken({ kind: "github", repo: "o/r" }).catch((e) => e);
	assert.equal(second.piDispatchRetry, true);
	assert.equal(second.message, first.message, "the cached refusal reads exactly like the one that produced it");
});

test("concurrent jobs share ONE re-resolve, not one per job", { skip }, async () => {
	// A worker at PI_CONCURRENCY>1 draining a backlog after a forge outage would otherwise open an identity
	// call per job, against the forge that just came back.
	let attempt = 0;
	let release;
	const gate = new Promise((r) => { release = r; });
	const makeAuth = async () => {
		attempt += 1;
		if (attempt === 1) throw new Error("connect ETIMEDOUT");
		await gate;
		return { mintToken: async () => "tok", selfId: 5, source: "gh" };
	};
	const { deps } = await runStart({ makeAuth, makeHost: () => fakeHost() });
	const jobs = [deps.mintToken({ kind: "github", repo: "o/r" }), deps.mintToken({ kind: "github", repo: "o/r" }), deps.mintToken({ kind: "github", repo: "o/r" })];
	release();
	assert.deepEqual(await Promise.all(jobs), ["tok", "tok", "tok"]);
	assert.equal(attempt, 2, "one boot attempt and one shared re-resolve, for three concurrent jobs");
});

test("a local job still reaches github auth, because run.github borrows it", { skip }, async () => {
	// `mintToken` maps kind "local" onto github before asking, and the re-resolve must not have moved that
	// mapping: a cron trigger with run.github is the case.
	let attempt = 0;
	const makeAuth = async () => {
		attempt += 1;
		if (attempt === 1) throw new Error("connect ETIMEDOUT");
		return { mintToken: async () => "tok", selfId: 9, source: "gh" };
	};
	const { deps } = await runStart({ makeAuth, makeHost: () => fakeHost() });
	assert.equal(await deps.mintToken({ kind: "local", repo: "o/r" }), "tok");
});

test("resolveDefaultBranchSha is threaded into prepareWorkspace (C2)", { skip }, async () => {
	const host = fakeHost();
	const makeAuth = async () => ({ mintToken: async () => "tok", selfId: 5, source: "gh" });
	const { captured, deps } = await runStart({ makeAuth, makeHost: () => host });

	// makePrepareWorkspace receives resolveDefaultBranchSha and closes over it; the closure is what
	// the github prepare path calls. Threading is asserted at the boundary the wiring controls:
	// startWorker completed and a prepareWorkspace function was built from the host's resolver.
	assert.ok(captured, "startWorker completed");
	assert.equal(typeof deps.prepareWorkspace, "function", "a prepareWorkspace dep must be wired");
});

test("subscription store custody reaches both live pickup and final local preparation through host-only wiring (#781)", { skip }, async () => {
	const deployment = tempDir("pi-subscription-custody-boot-");
	const folder = join(deployment, "home-repository");
	const storeDir = join(folder, "private-auth");
	mkdirSync(storeDir, { recursive: true, mode: 0o700 });
	writeFileSync(join(storeDir, "connection.credential"), "REFRESH-CUSTODY-SENTINEL", { mode: 0o600 });
	const policyFile = join(deployment, "connections.json");
	writeFileSync(policyFile, JSON.stringify({ version: 1, connections: [{ id: "chatgpt", provider: "openai", adapter: "openai-chatgpt", ownerHost: "custody-worker" }], bindings: { openai: "chatgpt" } }), { mode: 0o600 });
	const prepareCalls = [];
	const { makePrepareWorkspace: realPrepare } = await import("../src/prepare.mjs");
	await runStart({
		env: { PI_WORKER_NAME: "custody-worker", PI_AUTH_CONNECTIONS_FILE: policyFile, PI_AUTH_STORE_DIR: storeDir, PI_SETTINGS_FILE: join(deployment, "settings.json"), PI_JOBS_DIR: join(deployment, "jobs"), PI_SWEEP_INTERVAL_HOURS: "0" },
		makeAuth: async () => ({ mintToken: async () => "tok", selfId: 5, source: "gh" }), makeHost: () => fakeHost(),
		makePrepareWorkspace: options => { prepareCalls.push(options); return realPrepare(options); },
		whileRunning: async ({ deps }) => {
			const job = { kind: "local", folder, provider: "unmanaged", model: "test-model", task: "work", github: true, repo: "org/repo" };
			assert.equal((await deps.subscriptionRuntime.check(job)).reason, "local-folder-holds-subscription-auth");
			const prepared = await deps.prepareWorkspace(job, "tok");
			assert.equal(prepared.reason, "local-folder-holds-subscription-auth", "the final preparer receives the private path without reading it from job data");
			assert.equal(Object.hasOwn(job, "authStoreDir"), false);
			assert.equal(JSON.stringify(prepared).includes(storeDir), false);
		},
	});
	assert.equal(prepareCalls[0].localPlacement.authStoreDir, storeDir);
	assert.equal(readFileSync(join(storeDir, "connection.credential"), "utf8"), "REFRESH-CUSTODY-SENTINEL");
});

test("the place of another agent's sign-in reaches the last check of a job's folder and a resident's, and a start where every job could read it is refused (#1843)", { skip }, async () => {
	const home = tempDir("pi-agent-auth-boot-"), elsewhere = tempDir("pi-agent-auth-config-"), triggers = join(elsewhere, "triggers.json"), store = join(home, "agent-auth");
	const env = { PI_WORKER_NAME: "mini1", PI_AUTH_FROM_PI: "0", PI_AUTH_STORE_DIR: join(home, "auth"), PI_SETTINGS_FILE: join(elsewhere, "settings.json"), PI_JOBS_DIR: join(elsewhere, "jobs"), PI_TRIGGERS_FILE: triggers, PI_SWEEP_INTERVAL_HOURS: "0" };
	const { makePrepareWorkspace } = await import("../src/prepare.mjs");
	const start = (more = {}) => runStart({ env: { ...env, ...more }, makeAuth: async () => ({ mintToken: async () => "tok", selfId: 5, source: "gh" }), makeHost: () => fakeHost(), makePrepareWorkspace, whileRunning: async ({ deps }) => { said = (await deps.prepareWorkspace({ kind: "local", folder: home, provider: "x", model: "m", task: "work" }, "tok").catch((error) => error)).reason; } });
	const write = (more) => writeFileSync(triggers, JSON.stringify({ version: 29, ...more, triggers: [{ on: { type: "label", any: ["pi"] }, run: { kind: "github", flow: "fix" } }] }));
	let said;
	write({});
	await start();
	assert.notEqual(said, "local-folder-holds-subscription-auth", "where nobody signed in or chose it, a job goes on as before");
	write({ modelAgents: { "google-ai-ultra": "antigravity" } });
	await start();
	assert.equal(said, "local-folder-holds-subscription-auth", "chosen, so somebody may sign in while the job runs");
	write({});
	mkdirSync(store, { mode: 0o700 });
	await start({ PI_GLOBAL_PI_DIR: home });
	assert.notEqual(said, "local-folder-holds-subscription-auth", "an empty one is what a command that was killed left");
	(await import("../src/agent-auth.mjs")).makeAgentAuth({ dir: store }).keep("antigravity", '{"token":"MADE-UP"}');
	await start();
	assert.equal(said, "local-folder-holds-subscription-auth");
	await assert.rejects(start({ PI_GLOBAL_PI_DIR: home }), { code: "auth-store-location" });
	assert.match(readFileSync(new URL("../src/start.mjs", import.meta.url), "utf8"), /\n\t\t\tagentAuthStore: jobPlacementStores\.agentAuthStore\(\),\n/, "a resident's folder is asked by the same list");
});

test("the boot reaper runs BEFORE the worker starts draining (strays cleared first)", { skip }, async () => {
	const order = [];
	const makeAuth = async () => ({ mintToken: async () => "tok", selfId: 1, source: "gh" });
	const makeReaper = () => async () => {
		order.push("reap");
	};
	await runStart({ makeAuth, makeHost: () => fakeHost(), makeReaper, order });
	assert.deepEqual(order, ["reap", "createWorker"], "reap must clear strays before the worker is created");
});

test("a reaper that throws does NOT reject startWorker (boot is best-effort)", { skip }, async () => {
	const makeAuth = async () => ({ mintToken: async () => "tok", selfId: 1, source: "gh" });
	const makeReaper = () => async () => {
		throw new Error("docker daemon down");
	};
	const { captured, logs } = await runStart({ makeAuth, makeHost: () => fakeHost(), makeReaper });
	assert.ok(captured, "startWorker must still construct the worker when the reaper throws");
	assert.ok(logs.some((l) => l.event === "reaper_skipped"), "a throwing reaper must be logged as reaper_skipped");
});

test("file-secret boot sweep follows successful venue reaping and precedes the consumer, without recovery keep lists (#919)", { skip }, async () => {
	const jobsDir = tempDir("secret-file-boot-");
	const order = [];
	const swept = [];
	await runStart({
		env: { PI_JOBS_DIR: jobsDir }, order,
		makeAuth: async () => ({ mintToken: async () => "tok", selfId: 1, source: "gh" }), makeHost: () => fakeHost(),
		makeReaper: () => async () => { order.push("reap"); return { reaped: true }; },
		durable: { sweepSecretFiles: async (args) => { order.push("secret-files"); swept.push(args); return { removed: 0, kept: 0, failed: 0 }; } },
	});
	assert.deepEqual(order, ["reap", "secret-files", "createWorker"]);
	assert.equal(swept.length, 1);
	assert.equal(swept[0].jobsDir, jobsDir);
	assert.deepEqual(swept[0].reapedBackends, ["local"]);
	assert.deepEqual(Object.keys(swept[0]).sort(), ["jobsDir", "log", "reapedBackends"]);
});

test("file-secret boot sweep receives no reap proof after an unsuccessful or throwing reaper (#919)", { skip }, async () => {
	for (const reap of [async () => ({ reaped: false }), async () => { throw new Error("enumeration unavailable"); }]) {
		const swept = [];
		await runStart({
			makeAuth: async () => ({ mintToken: async () => "tok", selfId: 1, source: "gh" }), makeHost: () => fakeHost(),
			makeReaper: () => reap,
			durable: { sweepSecretFiles: async (args) => { swept.push(args); return { removed: 0, kept: 0, failed: 0 }; } },
		});
		assert.equal(swept.length, 1);
		assert.deepEqual(swept[0].reapedBackends, []);
	}
});

test("a Podman-only boot can sweep its file secrets without Docker's whole-host proof (#919)", { skip }, async () => {
	const seen = [];
	const swept = [];
	await runStart({
		env: { PI_BACKENDS: "podman", PI_BACKEND_FLOOR: "isolation=enforced,mountSet=enforced,credentialTransit=enforced", PI_JOB_IMAGE: "pi-job:ci" },
		makeAuth: async () => ({ mintToken: async () => "tok", selfId: 1, source: "gh" }), makeHost: () => fakeHost(),
		jobUserIdentity: PODMAN_ID, observationFs: PODMAN_FILES, readPodmanInfo: PODMAN_INFO(),
		makePodmanReaper: () => async () => ({ reaped: true }),
		bootImage: { ok: true, image: "pi-job:ci", imageDigest: "sha256:pod", piVersion: "0.80.7", capabilities: ["anyUid"] },
		resolveDockerEndpoint: forbidden("resolveDockerEndpoint", seen), readDaemonFacts: forbidden("readDaemonFacts", seen), makeReaper: forbidden("makeReaper", seen),
		durable: { sweepSecretFiles: async (args) => { swept.push(args); return { removed: 0, kept: 0, failed: 0 }; } },
	});
	assert.deepEqual(seen, []);
	assert.equal(swept.length, 1);
	assert.deepEqual(swept[0].reapedBackends, ["podman"]);
});

test("an OpenShell mode switch sweeps both modes' dead file roots only after every boot reaper succeeds (#919)", { skip }, async () => {
	const nowMs = 1_800_000_000_000;
	for (const current of ["openshell", "openshell-bind"]) {
		for (const localReaped of [true, false]) {
			const previous = current === "openshell" ? "openshell-bind" : "openshell";
			const jobsDir = tempDir("secret-file-mode-switch-");
			const jobDir = join(jobsDir, "job-switch");
			mkdirSync(jobDir);
			// Boot also ages orphaned job directories. Keep that clock and the fixture together: the kernel's
			// mtime does not move with CI's shifted Date, so a fresh directory otherwise looks 399 days old.
			utimesSync(jobDir, new Date(nowMs), new Date(nowMs));
			const staged = stageSecretFiles(jobDir, { KEY: "mode-switch-secret" }, { backend: previous, owner: { pid: 424242, start: null } });
			let reaps = 0;
			const swept = [];
			await runStart({
				env: { PI_BACKENDS: `local,${current}`, PI_JOBS_DIR: jobsDir },
				now: () => nowMs,
				makeAuth: async () => ({ mintToken: async () => "tok", selfId: 1, source: "gh" }), makeHost: () => fakeHost(),
				makeReaper: () => async () => ({ reaped: localReaped }),
				makeOpenshellReaper: () => async () => { reaps++; return { reaped: true }; },
				durable: { sweepSecretFiles: async (args) => {
					swept.push(args.reapedBackends);
					return sweepSecretFiles({ ...args, identity: () => ({ alive: false, start: null }) });
				} },
			});
			assert.equal(reaps, 1);
			assert.deepEqual(swept.map((names) => [...names].sort()), localReaped ? [["local", "openshell", "openshell-bind"]] : [[]]);
			assert.equal(existsSync(staged), !localReaped, `${previous} to ${current}, every reaper succeeded: ${localReaped}`);
			assert.equal(existsSync(jobDir), true, "secret cleanup leaves the retained workspace alone");
		}
	}
});

test("job_completed carries reason when the result has one and omits it otherwise", { skip }, async () => {
	const makeAuth = async () => ({ mintToken: async () => "tok", selfId: 1, source: "gh" });
	const { handlers } = await runStart({ makeAuth, makeHost: () => fakeHost() });
	assert.equal(typeof handlers.completed, "function", "startWorker must register a completed handler");

	const withReason = captureLogs(() => handlers.completed({ id: "j1" }, { outcome: "policy", reason: "worker-abort" }));
	const wr = withReason.find((l) => l.event === "job_completed");
	assert.equal(wr?.outcome, "policy");
	assert.equal(wr?.reason, "worker-abort", "reason must be logged when the result carries one");

	const noReason = captureLogs(() => handlers.completed({ id: "j2" }, { outcome: "success" }));
	const nr = noReason.find((l) => l.event === "job_completed");
	assert.equal(nr?.outcome, "success");
	assert.ok(!("reason" in nr), "reason must be omitted from a clean success line");
});

test("chain wiring: the outbox collectChain is wired into deps as a function", { skip }, async () => {
	const makeAuth = async () => ({ mintToken: async () => "tok", selfId: 1, source: "gh" });
	const { deps } = await runStart({ makeAuth, makeHost: () => fakeHost() });
	assert.equal(typeof deps.collectChain, "function", "the outbox chain collector must be wired into deps.collectChain");
});

// Cron wiring. DEFAULT env => no PI_TRIGGERS_FILE => schedules=[] => reconcile is skipped, so these
// assert the wiring that runs even with cron disabled: no live Valkey required.
test("cron wiring: a stalled listener is registered and schedules_installed precedes worker_started", { skip }, async () => {
	const makeAuth = async () => ({ mintToken: async () => "tok", selfId: 9, source: "gh" });
	const { captured, logs, registered } = await runStart({ makeAuth, makeHost: () => fakeHost() });

	// (a) the money backstop is keyed on "stalled", and it is INVOKED here rather than merely counted.
	//
	// `typeof registered.stalled === "function"` was the whole assertion for the life of this feature, and it
	// could not fail: the registered arrow is a function whatever its body does. The body called
	// `guard.onStalled(jobId)` while `makeStallGuard` returns the listener ITSELF, so every stall threw
	// `TypeError: guard.onStalled is not a function` and the guard never counted one (issue #267). BullMQ
	// exempts scheduler jobs from `maxStalledCount`, so this listener is the only thing standing between a
	// wedged cron run and being re-paid forever -- CONST-RETRY-INFRA-ONLY's "BullMQ will never do this for
	// us". A backstop that is never called is worth nothing, and only calling it can tell you.
	assert.equal(typeof registered.stalled, "function", "a stalled listener (the scheduler stall guard) must be registered");
	await assert.doesNotReject(async () => {
		const out = registered.stalled("repeat:not-a-real-scheduler:1");
		await Promise.resolve(out);
	}, "the registered listener must actually RUN -- a listener that throws is a backstop that does not exist");

	// (c) the persistent runtimeQueue is handed to createWorker as an extraCloser so shutdown drains it.
	assert.equal(
		typeof captured.extraClosers?.[0]?.close,
		"function",
		"the runtimeQueue must be registered as extraClosers[0] with a close()",
	);

	// (d) empty schedule set still emits schedules_installed {0,0} so the operator sees cron is off.
	const installed = logs.find((l) => l.event === "schedules_installed");
	assert.ok(installed, "a schedules_installed log must be emitted even when cron is disabled");
	assert.deepEqual(
		{ installed: installed.installed, removed: installed.removed },
		{ installed: 0, removed: 0 },
		"an empty schedule set must log schedules_installed {installed:0, removed:0}",
	);

	// (b) schedules must be reconciled and logged before the worker announces itself.
	const installedIdx = logs.findIndex((l) => l.event === "schedules_installed");
	const startedIdx = logs.findIndex((l) => l.event === "worker_started");
	assert.ok(startedIdx !== -1, "a worker_started log must be emitted");
	assert.ok(installedIdx < startedIdx, "schedules_installed must be logged before worker_started");
});

// Run-history wiring (REQ-LOCAL-JOB-VISIBILITY). DEFAULT env => no live Valkey / disk required: the
// harness injects inert run-history factories, so these assert the wiring, not the I/O.
test("run-history: makeLogSink receives config.logsDir and the captureJobLogs gate (both polarities)", { skip }, async () => {
	const makeAuth = async () => ({ mintToken: async () => "tok", selfId: 1, source: "gh" });

	const on = await runStart({ env: { PI_LOGS_DIR: "/tmp/pi-logs", PI_CAPTURE_JOB_LOGS: "1" }, makeAuth, makeHost: () => fakeHost() });
	assert.equal(on.logSinkCalls.length, 1, "makeLogSink must be constructed exactly once");
	assert.equal(on.logSinkCalls[0].logsDir, "/tmp/pi-logs", "makeLogSink must receive the host-side config.logsDir");
	assert.equal(on.logSinkCalls[0].enabled, true, "enabled must mirror captureJobLogs when PI_CAPTURE_JOB_LOGS=1");

	// The record writer is always constructed against the same logsDir; the id-only record is not gated.
	assert.equal(on.recordWriterCalls[0]?.logsDir, "/tmp/pi-logs", "makeRecordWriter must receive config.logsDir");

	const off = await runStart({ env: { PI_LOGS_DIR: "/tmp/pi-logs" }, makeAuth, makeHost: () => fakeHost() });
	assert.equal(off.logSinkCalls[0].enabled, false, "enabled must be false when PI_CAPTURE_JOB_LOGS is unset");
});

test("issue #1778: the worker asks the agent its .env names, for a page that is open, and again while it runs", { skip }, async () => {
	const { chmodSync } = await import("node:fs");
	const { AGENT_USE_KEY } = await import("../src/agent-use.mjs");
	const { PLAN_USE_LOOKED_KEY } = await import("../src/plan-use.mjs");
	const dir = tempDir("pi-agent-use-"), bin = join(dir, "agy"), host = `agy-${process.pid}`;
	writeFileSync(bin, "#!/bin/sh\necho \"Error: not signed in\" >&2\nexit 1\n");
	chmodSync(bin, 0o755);
	let said = null;
	await runStart({
		env: { PI_WORKER_NAME: host, PI_ANTIGRAVITY_BIN: bin }, makeAuth: async () => ({ mintToken: async () => "tok", selfId: 1, source: "gh" }), makeHost: () => fakeHost(),
		whileRunning: async ({ captured: { redis } }) => {
			try {
				// It asked as it started where a page was open then; else its next look, which the closer below ends, does.
				await redis.set(PLAN_USE_LOOKED_KEY, "1", "PX", 60_000);
				for (const end = Date.now() + 20_000; said === null && Date.now() < end;) { said = await redis.hget(AGENT_USE_KEY, host); if (said === null || JSON.parse(said).antigravity.state !== "signed-out") { said = null; await new Promise((r) => { setTimeout(r, 200); }); } }
			} finally { await redis.hdel(AGENT_USE_KEY, host); await redis.del(PLAN_USE_LOOKED_KEY); }
		},
	});
	assert.equal(said === null ? null : JSON.parse(said).antigravity.state, "signed-out", "within its first look at 15 seconds");
	const src = readFileSync(new URL("../src/start.mjs", import.meta.url), "utf8");
	assert.match(src, /extraClosers\.push\(\{ close: \(\) => \{ clearInterval\(agentTick\); clearInterval\(agentJobsTick\); agentUse\.close\(\); return agentJobsUse\.close\(\); \} \}\);/, "a program still at work ends with the worker");
	// Issue #1896: the sign-in of the jobs is asked by the runtime that the jobs use, at once after a sign-in, and a stop waits for an answer that is out.
	assert.match(src, /makeAgentJobsUse\(\{ redis, host: config\.workerName, known: \(\) => agentRuntime\?\.known\("antigravity"\) \?\? null, limits: \(how\) => agentRuntime\.limits\("antigravity", how\)/);
	assert.match(src, /await registry\.publish\(\); void agentJobsUse\.tick\(\); \};/);
});

test("issue #1746: each record this worker writes of a run that ended is told to what counts a plan's runs", { skip }, () => {
	const src = readFileSync(new URL("../src/start.mjs", import.meta.url), "utf8");
	const written = src.match(/^\t+writeRecord\(\w+\);$/gm) ?? [];
	assert.ok(written.length >= 2);
	assert.equal((src.match(/^\t+writeRecord\((\w+)\);\n\t+planUse\?\.ran\(\1\);$/gm) ?? []).length, written.length, "a write without it leaves a run out of the plan's count until the worker starts again");
});

test("run-history: recordRun is passed to createWorker as a TOP-LEVEL arg, not nested under deps", { skip }, async () => {
	const makeAuth = async () => ({ mintToken: async () => "tok", selfId: 1, source: "gh" });
	const { captured } = await runStart({ makeAuth, makeHost: () => fakeHost() });
	assert.equal(typeof captured.recordRun, "function", "recordRun must be a top-level createWorker arg");
	assert.equal(captured.deps.recordRun, undefined, "recordRun must NOT be nested under deps");
});

// Runtime-settings overlay wiring (INT-CONFIG-OVERLAY-CONTRACT). PI_SETTINGS_FILE points at a path that
// cannot exist so readOverlay yields the normal empty overlay and getSettings resolves purely from
// env/default config -- no real settings.json on the host is consulted.
test("runtime settings: getSettings is a top-level createWorker arg resolving effective settings; the static cap arg is gone", { skip }, async () => {
	const makeAuth = async () => ({ mintToken: async () => "tok", selfId: 1, source: "gh" });
	const settingsFile = "/pi-dispatch-nonexistent/does-not-exist/settings.json";
	const { captured, logs } = await runStart({ env: { PI_SETTINGS_FILE: settingsFile }, makeAuth, makeHost: () => fakeHost() });

	assert.equal(typeof captured.getSettings, "function", "getSettings must be a top-level createWorker arg");
	assert.equal(captured.cap, undefined, "no static cap arg survives -- the overlay replaces the frozen daily cap");

	// Calling it with an empty overlay yields the fourteen effective keys from env/default config (env {} here);
	// the optional week/month ceilings, token controls, and the soft-hold band default to disabled (null).
	// `secretProfiles` (issue #225) rides ALONGSIDE those fourteen rather than inside effectiveSettings, which is
	// why it appears here and not in that function's own pins: it carries no `overlay > env` precedence, so
	// putting it there would have claimed one it deliberately does not have.
	assert.deepEqual(
		captured.getSettings(),
		{
			provider: "anthropic",
			model: "claude-sonnet-5-5",
			maxTurns: 30,
			dailyCap: 25,
			weeklyCap: null,
			monthlyCap: null,
			maxTokens: null,
			dailyTokenCap: null,
			secretProfiles: {},
			// Issue #704: the bundle profiles ride beside secretProfiles, for its reason.
			secretBundles: {},
			concurrency: 3,
			softHoldPct: null,
			// Issue #501: the four dollar keys, all unset by default.
			maxCostUsd: null,
			dailyCostUsd: null,
			weeklyCostUsd: null,
			monthlyCostUsd: null,
		},
		"getSettings resolves the fourteen effective keys from env/default config when the overlay is empty",
	);

	const started = logs.find((l) => l.event === "worker_started");
	assert.ok(started, "a worker_started log must be emitted");
	assert.equal(started.settingsFile, settingsFile, "worker_started must announce the settings overlay path");
});

test("runtime settings: a boot overlay sets the constructed concurrency, and worker_started reports that effective value (not the env default)", { skip }, async () => {
	const makeAuth = async () => ({ mintToken: async () => "tok", selfId: 1, source: "gh" });
	// A real settings.json whose concurrency (7) differs from the env default (3), so the boot-effective
	// value is distinguishable from config.concurrency in both the constructor arg and the log.
	const dir = tempDir("pi-settings-");
	const settingsFile = join(dir, "settings.json");
	writeFileSync(settingsFile, JSON.stringify({ concurrency: 7 }));
	try {
		const { captured, logs } = await runStart({ env: { PI_SETTINGS_FILE: settingsFile }, makeAuth, makeHost: () => fakeHost() });
		assert.equal(captured.concurrency, 7, "the Worker is constructed with the boot-effective concurrency, not the env default 3");
		const started = logs.find((l) => l.event === "worker_started");
		assert.equal(started.concurrency, 7, "worker_started must report the concurrency the Worker was actually constructed with");
	} finally {
		rmSync(dir, { recursive: true, force: true });
	}
});

test("run-history: the log reaper sweeps aged history BEFORE the worker starts draining", { skip }, async () => {
	const order = [];
	let reaperArgs;
	const makeAuth = async () => ({ mintToken: async () => "tok", selfId: 1, source: "gh" });
	const makeLogReaper = (args) => {
		reaperArgs = args;
		return () => {
			order.push("reapLogs");
		};
	};
	await runStart({
		env: { PI_LOGS_DIR: "/tmp/pi-logs", PI_LOG_RETENTION_DAYS: "7" },
		makeAuth,
		makeHost: () => fakeHost(),
		makeLogReaper,
		order,
	});
	assert.deepEqual(order, ["reapLogs", "createWorker"], "the log reaper must sweep before the worker is created");
	assert.equal(reaperArgs.logsDir, "/tmp/pi-logs", "the log reaper must receive config.logsDir");
	assert.equal(reaperArgs.retentionDays, 7, "the log reaper must receive config.logRetentionDays");
});

test("sandbox: the retention sweep runs BEFORE the worker drains, and is handed a way to ask docker", { skip }, async () => {
	const order = [];
	let reaperArgs;
	const makeAuth = async () => ({ mintToken: async () => "tok", selfId: 1, source: "gh" });
	const makeSandboxReaper = (args) => {
		reaperArgs = args;
		return async () => {
			order.push("reapSandboxes");
		};
	};
	let sweeperRan = 0;
	const madeSweeper = async () => (sweeperRan++, { swept: [], notes: [] });
	const { deps } = await runStart({
		env: { PI_SANDBOX_DIR: "/tmp/pi-sbx", PI_SANDBOX_RETENTION_HOURS: "6", PI_JOB_IMAGE: "pi-job:pinned" },
		makeAuth,
		makeHost: () => fakeHost(),
		makeSandboxReaper,
		makeSandboxNetworkSweeper: () => madeSweeper,
		order,
	});
	assert.deepEqual(order, ["reapSandboxes", "createWorker"], "retained directories are swept before the worker takes a job");
	assert.equal(reaperArgs.sandboxDir, "/tmp/pi-sbx");
	assert.equal(reaperArgs.retentionHours, 6);
	// The one thing this reaper needs that its siblings do not: without it the sweep is blind and can
	// delete a bind mount out from under a shell an operator is sitting in.
	assert.equal(typeof reaperArgs.listRunning, "function", "the sweep must be able to ask which sandboxes are live");
	// And the session networks beside them (issue #337). Assert the reaper got the factory's RESULT, not
	// merely something callable: `typeof` cannot tell the sweeper from the factory that makes it, and passing
	// the factory uncalled is a one-character slip that leaves the whole feature dead while the suite stays
	// green. At runtime it would surface only as a `sandbox_reaper_skipped` line reading "swept is not
	// iterable", which is the line a dozen ordinary faults also produce. The reaper defaults this dep to a
	// no-op as well, so an unwired one sweeps directories and is SILENT rather than broken.
	// Since issue #429 the reaper is handed the runtime watch's sweep, which builds one sweeper per runtime present and
	// runs it: so it is asked BEHAVIOURALLY that the factory's result is what runs, not merely that something callable
	// was handed over.
	assert.deepEqual(await reaperArgs.sweepNetworks({}), { swept: [], notes: [] }, "the reaper's sweep runs the factory's sweeper");
	assert.equal(sweeperRan, 1, "and it was the factory's own sweeper that ran");
	assert.equal(typeof deps.cleanup, "function", "teardown is the retention-aware closure, not the bare rm");
});

test("sandbox: retention off still wires a cleanup, and it is the delete-only one", { skip }, async () => {
	const makeAuth = async () => ({ mintToken: async () => "tok", selfId: 1, source: "gh" });
	const { deps, logs } = await runStart({
		env: { PI_SANDBOX_RETENTION_HOURS: "0" },
		makeAuth,
		makeHost: () => fakeHost(),
	});
	assert.equal(typeof deps.cleanup, "function");
	// Boot says which way it is configured, so "why was nothing retained" is answerable from the log alone.
	assert.equal(logs.find((l) => l.event === "worker_started")?.sandboxRetentionHours, 0);
});

// REQ-GLOBAL-PI-OVERLAY staged packages. The overlay dir EXISTS (config refuses a missing one at load)
// but holds no packages.json -- the shape of every deployment that never opted into staged packages.
test("staged packages: an overlay with no packages.json boots to packagePaths [] and logs it -- never a boot failure", { skip }, async () => {
	const makeAuth = async () => ({ mintToken: async () => "tok", selfId: 1, source: "gh" });
	const overlay = tempDir("pi-global-");
	try {
		const { captured, logs, runContainerCalls } = await runStart({ env: { PI_GLOBAL_PI_DIR: overlay }, makeAuth, makeHost: () => fakeHost() });

		assert.ok(captured, "an unreadable/absent manifest must not block boot -- doctor is what fails loud on the mismatch");
		assert.equal(runContainerCalls.length, 1, "the container factory is constructed exactly once, at boot");
		// A resolver since issue #102, so a re-stage lands on the next job without a restart. The factory is
		// still built once (asserted above); only the value it reads became a call.
		assert.equal(typeof runContainerCalls[0].packagePaths, "function", "the staged set reaches the factory as a per-job resolver");
		assert.deepEqual(runContainerCalls[0].packagePaths(), [], "an absent manifest resolves to the empty staged set, so every job stays unflagged");
		assert.equal(runContainerCalls[0].globalPiDir, overlay, "the overlay itself is still mounted -- only the staged packages are missing");

		const absent = logs.find((l) => l.event === "packages_manifest_absent");
		assert.ok(absent, "the absent manifest must leave one log line, so a silent [] is never the only trace");
		assert.equal(absent.overlay, overlay, "the line names the overlay it looked under (a deploy path is not PII)");
	} finally {
		rmSync(overlay, { recursive: true, force: true });
	}
});

test("staged packages: no overlay configured means no manifest read and no packages_manifest_absent noise", { skip }, async () => {
	const makeAuth = async () => ({ mintToken: async () => "tok", selfId: 1, source: "gh" });
	const { logs, runContainerCalls } = await runStart({ makeAuth, makeHost: () => fakeHost() });
	assert.deepEqual(runContainerCalls[0].packagePaths(), [], "no overlay -> the empty staged set");
	assert.ok(!logs.some((l) => l.event === "packages_manifest_absent"), "a deployment with no overlay at all has nothing to warn about");
});

/**
 * Run `fn` with stdout captured, returning its value and the parsed log lines. runStart's own capture ends
 * when it returns, and the per-job resolver is called AFTER that, so its lines need their own window.
 */
function whileCapturingLogs(fn) {
	// Same as `captureLogs`, but hands back the wrapped call's return value alongside its log lines.
	const from = bootLines.length;
	const value = fn();
	return { value, logs: parseLines(bootLines.slice(from)) };
}

// The reason the boot-time read became a per-job one (issue #102): `pi install` then `import-pi` is now a
// routine act, so a re-stage that only lands after a restart is a stale set nobody asked for.
test("staged packages: a re-stage after boot reaches the NEXT job, with no worker restart", { skip }, async () => {
	const makeAuth = async () => ({ mintToken: async () => "tok", selfId: 1, source: "gh" });
	const overlay = tempDir("pi-global-");
	try {
		const { captured, runContainerCalls } = await runStart({ env: { PI_GLOBAL_PI_DIR: overlay }, makeAuth, makeHost: () => fakeHost() });
		const resolve = runContainerCalls[0].packagePaths;
		assert.deepEqual(resolve(), [], "nothing staged at boot");
		assert.equal(captured.deps.packagesStaged(), false, "and no job needs an agent that runs any (issue #1320)");
		mkdirSync(join(overlay, "extensions"));
		writeFileSync(join(overlay, "extensions", "guard.ts"), "export default () => {};");
		assert.equal(captured.deps.packagesStaged(), true, "an extension of the overlay's own is one too (issue #1843)");
		rmSync(join(overlay, "extensions"), { recursive: true });

		mkdirSync(join(overlay, "packages"), { recursive: true });
		writeFileSync(join(overlay, "packages", "packages.json"), JSON.stringify({ stagedAt: null, packages: [{ name: "@a/b", version: "1.0.0", dir: "a__b" }] }));

		const first = whileCapturingLogs(() => resolve());
		assert.deepEqual(first.value, ["/opt/pi-global/packages/a__b"], "the next job sees what the stager just wrote");
		assert.equal(first.logs.filter((l) => l.event === "packages_stage_changed").length, 1, "the change is logged");
		assert.equal(captured.deps.packagesStaged(), true);
		const second = whileCapturingLogs(() => resolve());
		assert.deepEqual(second.value, ["/opt/pi-global/packages/a__b"]);
		assert.equal(second.logs.filter((l) => l.event === "packages_stage_changed").length, 0, "logged once per CHANGE, not once per job");
		// Issue #800: the name and version of each path, off the read that chose it, which is what names a run's rows.
		assert.deepEqual(resolve.rowOf("/opt/pi-global/packages/a__b"), { name: "@a/b", version: "1.0.0" });
		assert.equal(resolve.rowOf("/opt/pi-global/packages/other"), null);
		writeFileSync(join(overlay, "packages", "packages.json"), "not json");
		assert.deepEqual(resolve(), ["/opt/pi-global/packages/a__b"], "a failed read keeps last-known-good");
		assert.deepEqual(resolve.rowOf("/opt/pi-global/packages/a__b"), { name: "@a/b", version: "1.0.0" }, "and the rows of the paths it keeps");
	} finally {
		rmSync(overlay, { recursive: true, force: true });
	}
});

// The transient-fault hole this resolver could have opened, closed. Degrading to [] would emit no
// PI_PACKAGES at all, so the runner's assertPackagePathsExist would have nothing to refuse and the job
// would run WITHOUT its tools and still exit 0 -- the silent no-op, arrived at by a different road.
test("staged packages: a manifest that goes unreadable after boot keeps the last-known-good set and says so", { skip }, async () => {
	const makeAuth = async () => ({ mintToken: async () => "tok", selfId: 1, source: "gh" });
	const overlay = tempDir("pi-global-");
	try {
		mkdirSync(join(overlay, "packages"), { recursive: true });
		writeFileSync(join(overlay, "packages", "packages.json"), JSON.stringify({ stagedAt: null, packages: [{ name: "@a/b", version: "1.0.0", dir: "a__b" }] }));

		const { runContainerCalls } = await runStart({ env: { PI_GLOBAL_PI_DIR: overlay }, makeAuth, makeHost: () => fakeHost() });
		const resolve = runContainerCalls[0].packagePaths;
		assert.deepEqual(resolve(), ["/opt/pi-global/packages/a__b"]);

		writeFileSync(join(overlay, "packages", "packages.json"), "{ this is not json");
		const torn = whileCapturingLogs(() => resolve());
		assert.deepEqual(torn.value, ["/opt/pi-global/packages/a__b"], "a torn read keeps the last set rather than silently running toolless");
		assert.ok(torn.logs.some((l) => l.event === "packages_manifest_unreadable"), "and it is never silent");
		assert.equal(resolve.stageRead(), true, "and that set is what the record names against: a read chose those paths");
	} finally {
		rmSync(overlay, { recursive: true, force: true });
	}
});

// Issue #800: `[]` from a manifest that is not there and `[]` from one that does not read are different statements, and a run's record must not call a real package's name absent over the second.
test("staged packages: the resolver says whether it read a stage: no manifest is a stage with nothing in it, and one that does not read with nothing kept says nothing", { skip }, async () => {
	const makeAuth = async () => ({ mintToken: async () => "tok", selfId: 1, source: "gh" });
	const overlay = tempDir("pi-global-");
	try {
		mkdirSync(join(overlay, "packages"), { recursive: true });
		writeFileSync(join(overlay, "packages", "packages.json"), "{ this is not json");
		const { runContainerCalls } = await runStart({ env: { PI_GLOBAL_PI_DIR: overlay }, makeAuth, makeHost: () => fakeHost() });
		const resolve = runContainerCalls[0].packagePaths;
		assert.deepEqual(resolve(), [], "unreadable at boot, with nothing to keep");
		assert.equal(resolve.stageRead(), false);
		rmSync(join(overlay, "packages", "packages.json"));
		assert.deepEqual(resolve(), []);
		assert.equal(resolve.stageRead(), true, "no manifest: nothing is staged here, and that is an answer");
		writeFileSync(join(overlay, "packages", "packages.json"), "{ this is not json");
		resolve();
		assert.equal(resolve.stageRead(), false, "and it goes back with the file");
		writeFileSync(join(overlay, "packages", "packages.json"), JSON.stringify({ stagedAt: null, packages: [] }));
		assert.deepEqual(resolve(), []);
		assert.equal(resolve.stageRead(), true, "a manifest that reads and holds nothing");
		writeFileSync(join(overlay, "packages", "packages.json"), "{ this is not json");
		resolve();
		assert.equal(resolve.stageRead(), false, "an empty last read keeps nothing, so a torn one says nothing either");
		writeFileSync(join(overlay, "packages", "packages.json"), JSON.stringify({ stagedAt: null, packages: [{ name: "@a/b", version: "1.0.0", dir: "a__b" }] }));
		assert.deepEqual(resolve(), ["/opt/pi-global/packages/a__b"]);
		assert.equal(resolve.stageRead(), true);
	} finally {
		rmSync(overlay, { recursive: true, force: true });
	}
	// A manifest this host cannot even stat is no absent one: `packages` is a file here, so the path fails ENOTDIR.
	const blocked = tempDir("pi-global-");
	try {
		writeFileSync(join(blocked, "packages"), "not a folder");
		const { runContainerCalls } = await runStart({ env: { PI_GLOBAL_PI_DIR: blocked }, makeAuth, makeHost: () => fakeHost() });
		const resolve = runContainerCalls[0].packagePaths;
		assert.deepEqual(resolve(), []);
		assert.equal(resolve.stageRead(), false);
	} finally {
		rmSync(blocked, { recursive: true, force: true });
	}
});

test("the pickup's preflight options reach the venue's preflight through the wired registry (#1179)", { skip }, async () => {
	// The processor asks `imagePreflight(job, { subscriptionAuthRequired })`. The registry once passed the job alone, so the
	// venue's preflight always read false and the `subscriptionRoles` row never refused a job in production.
	const asked = [];
	const run = await runStart({
		makeImagePreflight: () => async (job, ...rest) => (asked.push([job?.kind, ...rest]), { ok: true, image: "pi-job:0.1.0", capabilities: [] }),
		makeAuth: async () => ({ mintToken: async () => "tok", selfId: 1, source: "gh" }),
		makeHost: () => fakeHost(),
	});
	asked.length = 0;
	await run.deps.imagePreflight({ kind: "github" }, { subscriptionAuthRequired: true });
	await run.deps.imagePreflight({ kind: "github" });
	assert.deepEqual(asked, [["github", { subscriptionAuthRequired: true }], ["github"]]);
});

test("the row publishes what a Put back of this host's triggers file would take, read on each beat (#1359 row 11)", { skip }, async () => {
	const { beforeCopyPath } = await import("../src/triggers-file.mjs");
	const { createHash } = await import("node:crypto");
	const sha = (text) => createHash("sha256").update(text).digest("hex");
	const dir = tempDir("put-back-start-");
	const triggersPath = join(dir, "triggers.json");
	const own = `${JSON.stringify({ triggers: [] }, null, 2)}\n`;
	const copy = `${JSON.stringify({ triggers: [{ on: { type: "label", any: ["pi"] }, run: { kind: "github", flow: "fix" } }] }, null, 2)}\n`;
	writeFileSync(triggersPath, copy);
	writeFileSync(beforeCopyPath(triggersPath, sha(own), sha(copy)), own);
	let fields = null;
	const makeHostRegistry = (args) => ({ self: () => args.name, publish: async () => {}, livePeers: async () => ({ hosts: [] }), start: async (f) => { fields = f; }, close: async () => {} });
	await runStart({ env: { PI_TRIGGERS_FILE: triggersPath, PI_SWEEP_INTERVAL_HOURS: "0" }, makeHostRegistry });
	assert.equal(fields.putBack(), `${sha(own)}:${sha(copy)}`, "the file is still the copy, its own kept");
	writeFileSync(triggersPath, own);
	assert.equal(fields.putBack(), "", "a file that is no longer the copy offers none");
});

test("issue #1632: a worker's row says the four plain settings it started with", { skip }, async () => {
	let fields = null;
	const makeHostRegistry = (args) => ({ self: () => args.name, publish: async () => {}, livePeers: async () => ({ hosts: [] }), start: async (f) => { fields = f; }, close: async () => {} });
	await runStart({ env: { PI_SWEEP_INTERVAL_HOURS: "0", PI_SANDBOX_IDLE_MINUTES: "45", PI_LOG_RETENTION_DAYS: "7", PI_GLOBAL_ALLOW_EXTENSIONS: "0" }, makeHostRegistry });
	const said = JSON.parse(fields.plainSettings);
	assert.deepEqual([said.PI_SANDBOX_IDLE_MINUTES, said.PI_LOG_RETENTION_DAYS, typeof said.PI_EGRESS, said.PI_GLOBAL_ALLOW_EXTENSIONS], [45, 7, "boolean", false]);
	assert.equal(Object.keys(said).length, 4);
});

test("the row says what this host's jobs can be placed by, its venues, labels and processor, and the pickup judges by the same (#1321)", { skip }, async () => {
	const dir = tempDir("machine-labels-start-");
	const settings = join(dir, "settings.json"), triggersPath = join(dir, "triggers.json");
	const write = (doc) => writeFileSync(settings, JSON.stringify(doc));
	write({ hostLabels: ["gpu"], hostDescription: "Under the stairs" });
	writeFileSync(triggersPath, JSON.stringify({ version: 24, triggers: [{ on: { type: "label", any: ["pi"] }, run: { kind: "github", flow: "fix", requires: ["gpu"] } }] }));
	let fields = null;
	const makeHostRegistry = (args) => ({ self: () => args.name, publish: async () => {}, livePeers: async () => ({ hosts: [] }), start: async (f) => { fields = f; }, close: async () => {} });
	const boot = (over = {}) => runStart({ env: { PI_SETTINGS_FILE: settings, PI_TRIGGERS_FILE: triggersPath, PI_SWEEP_INTERVAL_HOURS: "0" }, makeHostRegistry, makeAuth: async () => ({ mintToken: async () => "tok", selfId: 1, source: "gh" }), makeHost: () => fakeHost(), jobUserIdentity: LINUX_ID(1001), ...over });
	const { captured } = await boot({ readDaemonFacts: DOCKER_FACTS({ arch: "arm64" }) });
	assert.equal(fields.caps(), "b:local,l:arch:arm64,l:gpu", "the boot's own read says the processor from the first beat");
	assert.equal(fields.description(), "Under the stairs");
	assert.deepEqual(await captured.deps.machineLabels({ arch: true }), { labels: ["gpu", "arch:arm64"], archUnknown: false });
	assert.deepEqual(captured.deps.findRequires({ kind: "github", flow: "fix", trigger: { matched: { index: 0, type: "label", label: "pi" } } }), { requires: ["gpu"] });
	// A person's change is on the next beat and at the next pickup, with no restart.
	write({ hostLabels: ["big"] });
	assert.deepEqual([fields.caps(), fields.description()], ["b:local,l:arch:arm64,l:big", ""]);
	assert.deepEqual((await captured.deps.machineLabels({ arch: false })).labels, ["big", "arch:arm64"]);
	// A daemon that has not answered: the label is absent, never a guess, and the pickup is told it is not known.
	const dark = await boot({ readDaemonFacts: async () => ({ answered: false, reason: "daemon-unreachable", transient: true }) });
	assert.equal(fields.caps(), "b:local,l:big");
	assert.deepEqual(await dark.captured.deps.machineLabels({ arch: true }), { labels: ["big"], archUnknown: true });
});

test("the row publishes the default image's capability tokens and the providers this host holds a key for, names only (#1155)", { skip }, async () => {
	// Issue #1155: the console's model role edit preview asks these of each host. The image's tokens are the boot read's,
	// then any job's preflight on the default venue's own image; the providers are the pickup's own credential gate asked
	// as an ordinary job with no secret, at most once a minute, and a gate that cannot decide keeps the last answer.
	let fields = null;
	const makeHostRegistry = (args) => ({ self: () => args.name, publish: async () => {}, livePeers: async () => ({ hosts: [] }), start: async (f) => { fields = f; }, close: async () => {} });
	const image = { ok: true, imageDigest: "sha256:one", capabilities: ["steer", "modelRoles", "bad token"] };
	let clock = Date.now();
	const run = await runStart({
		env: { PI_AUTH_FROM_PI: "0", OPENROUTER_API_KEY: "sk-or-test-1155" },
		bootImage: image,
		now: () => clock,
		makeAuth: async () => ({ mintToken: async () => "tok", selfId: 1, source: "gh" }),
		makeHost: () => fakeHost(),
		makeHostRegistry,
	});
	assert.equal(fields.imageCaps(), '["modelRoles","steer"]', "the boot read's tokens, a name off the grammar left out");
	// A job's preflight reads a re-pulled image: the next beat says so.
	Object.assign(image, { imageDigest: "sha256:two", capabilities: ["steer"] });
	await run.deps.imagePreflight({ kind: "github" });
	assert.equal(fields.imageCaps(), '["steer"]');
	// A job on an image of its own says nothing of this host's.
	Object.assign(image, { fromJob: true, capabilities: ["other"] });
	await run.deps.imagePreflight({ kind: "github", image: "custom:1" });
	assert.equal(fields.imageCaps(), '["steer"]');
	// The tag moves to an older build the next job needs a token of: the refusal names what the image declares, and that is
	// the row's from now, so the preview judges against this image before any job passes on it.
	const refusal = (answer) => { for (const key of Object.keys(image)) delete image[key]; Object.assign(image, answer); };
	refusal({ modelRolesUnsupported: "pi-job:0.1.0", declared: ["commands"] });
	await run.deps.imagePreflight({ kind: "github", modelRoles: { editor: "openai/x" } });
	assert.equal(fields.imageCaps(), '["commands"]', "a capability refusal on this host's image reads its label too");
	// A forge refusal's `declared` is the forges label, and a refusal of a job's own image says nothing of this host's.
	refusal({ forgeUnsupported: "pi-job:0.1.0", kind: "azure", declared: ["github"] });
	await run.deps.imagePreflight({ kind: "azure" });
	refusal({ modelRolesUnsupported: "custom:1", declared: ["other"] });
	await run.deps.imagePreflight({ kind: "github", image: "custom:1", modelRoles: { editor: "openai/x" } });
	assert.equal(fields.imageCaps(), '["commands"]');
	// The boot's own ask has answered by the first beat after it; until then the row says nothing (unknown).
	for (let i = 0; i < 50 && fields.credProviders() === ""; i++) await new Promise((r) => setTimeout(r, 5));
	const held = JSON.parse(fields.credProviders());
	assert.ok(held.includes("openrouter"), "a key in this host's environment");
	assert.ok(!held.includes("anthropic") && !held.includes("openai"), "and no provider without one");
	assert.doesNotMatch(fields.credProviders(), /sk-or-test/, "never a value");
	// Asked again only once a minute has passed.
	run.runContainerCalls[0].hostEnv.ANTHROPIC_API_KEY = "sk-ant-test-1155";
	fields.credProviders();
	await new Promise((r) => setTimeout(r, 20));
	assert.ok(!JSON.parse(fields.credProviders()).includes("anthropic"), "inside the minute the last answer stands");
	clock += 60_000;
	fields.credProviders();
	for (let i = 0; i < 50 && !JSON.parse(fields.credProviders()).includes("anthropic"); i++) await new Promise((r) => setTimeout(r, 5));
	assert.ok(JSON.parse(fields.credProviders()).includes("anthropic"), "a minute on, a key added to the environment shows");
	// A gate that cannot decide keeps the last answer whole (`heldProviders` answers null, issue #1155's rule).
	assert.match(readFileSync(new URL("../src/start.mjs", import.meta.url), "utf8"), /const answer = await checkProviderCredential\(\{ provider \}, \{ modelEndpoints: snapshot \}\);[\s\S]{0,160}?if \(held !== null\) \[credProviders, managedProviders\] = \[held, managed\];/);
});

test("the free credential gate resolves against the SAME inputs buildContainerEnv will use", { skip }, async () => {
	// Issue #310. The gate is a probe of the same resolution the container builder performs, so a job it
	// admits is a job the builder can build. If the two read different env or a different authFromPi, the
	// gate would pass a job the container then refuses (with the budget reserved, which is the whole defect)
	// or refuse one that would have run. Driven rather than read: the gate is invoked and its verdict flips
	// with the env, against the SAME `hostEnv` object the container factory was handed.
	// PI_AUTH_FROM_PI=0 on BOTH runs. Without it the verdicts are decided by whether the developer's own
	// ~/.pi/agent/auth.json holds an anthropic login, which is exactly the "decided by the shell" failure
	// this repo has already been bitten by once.
	const makeAuth = async () => ({ mintToken: async () => "tok", selfId: 1, source: "gh" });
	const withKey = await runStart({ env: { PI_AUTH_FROM_PI: "0", ANTHROPIC_API_KEY: "sk-ant-x", PI_FORWARD_ENV: "MY_CUSTOM_KEY" }, makeAuth, makeHost: () => fakeHost() });
	const gate = withKey.deps.checkProviderCredential;
	assert.equal(typeof gate, "function", "the processor is wired with the gate at all");
	assert.deepEqual(gate({ provider: "anthropic" }), { ok: true }, "a configured provider is admitted");
	assert.equal(withKey.runContainerCalls[0].hostEnv.ANTHROPIC_API_KEY, "sk-ant-x", "and the builder reads the same env");
	// authFromPi and forwardEnv reach the builder too, and the gate must be built from the same two or it
	// answers a different question: forwardEnv is what decides the cred.env companion refusal on the
	// auth.json path, and authFromPi decides whether that path is taken at all.
	assert.equal(withKey.runContainerCalls[0].authFromPi, false, "PI_AUTH_FROM_PI=0 reaches the builder");
	assert.deepEqual(withKey.runContainerCalls[0].forwardEnv, ["MY_CUSTOM_KEY"]);

	// No env key and no fallback: refused, and the message is carried for the caller, never for the comment.
	const fallbackOff = await runStart({ env: { PI_AUTH_FROM_PI: "0" }, makeAuth, makeHost: () => fakeHost() });
	const verdict = fallbackOff.deps.checkProviderCredential({ provider: "anthropic" });
	assert.equal(verdict.ok, false);
	assert.match(verdict.message, /no configured credential/);
	// A different provider on the SAME wired gate: the verdict follows the job, not the boot.
	assert.equal(gate({ provider: "openai" }).ok, false, "the gate reads job.provider, not a captured one");

	// Issue #503: the wired gate takes the pickup's snapshot as its second argument, so a keyless custom provider passes
	// on it, and the same provider without it is refused with both ways in named.
	const snapshot = {
		endpoints: [{ id: "mac-ollama", host: "host.docker.internal", port: 11434, slots: 1, keyless: true }],
		models: { providers: { "local-ollama": { baseUrl: "http://host.docker.internal:11434/v1", apiKey: "$PI_DISPATCH_KEYLESS", models: [{ id: "qwen" }] } } },
		set: [],
	};
	assert.deepEqual(gate({ provider: "local-ollama" }, { modelEndpoints: snapshot }), { ok: true });
	const custom = gate({ provider: "local-ollama" });
	assert.equal(custom.ok, false);
	assert.match(custom.message, /"keyless": true/);
	// PR #520 round 1: a transient overlay read at pickup is `{ unavailable }` (the processor retries it), not a refusal.
	assert.deepEqual(gate({ provider: "local-ollama" }, { modelEndpoints: { ...snapshot, models: null, modelsUnreadable: { code: "EIO" } } }), { ok: false, unavailable: "EIO" });
});

test("issue #967: a run secret declaring the main provider's key is the credential at both wired gates, and the host is not asked", { skip }, async () => {
	// Driven through the wired gates rather than the helper: a deployment that keeps every provider key in its secret
	// store has no OPENROUTER_API_KEY in the worker env and no auth.json login (PI_AUTH_FROM_PI=0), and an openrouter job
	// whose trigger declares the key must pass the pickup gate and the candidate gate on the declaration alone.
	const makeAuth = async () => ({ mintToken: async () => "tok", selfId: 1, source: "gh" });
	const { deps } = await runStart({ env: { PI_AUTH_FROM_PI: "0", PI_EGRESS: "0", PI_FORWARD_ENV: "MY_CUSTOM_KEY" }, makeAuth, makeHost: () => fakeHost() });
	const gate = deps.checkProviderCredential;
	const declared = { kind: "local", provider: "openrouter", model: "deepseek/deepseek-chat", secrets: { OPENROUTER_API_KEY: "op://ci/or/key" } };
	assert.deepEqual(await gate(declared), { ok: true, declared: "OPENROUTER_API_KEY" }, "before the resolver the declared name is the answer");
	assert.deepEqual(await gate(declared, { secrets: { OPENROUTER_API_KEY: "sk-or-declared" } }), { ok: true, declared: "OPENROUTER_API_KEY" });
	assert.equal((await gate({ ...declared, secrets: undefined })).ok, false, "without the binding the host is asked, and has no key");
	assert.equal((await gate({ ...declared, secrets: {}, secretFiles: { OPENROUTER_API_KEY: "op://ci/or/key" } })).ok, false, "a file secret is no credential");
	assert.equal((await gate({ ...declared, provider: "anthropic", model: "m", secrets: { ANTHROPIC_OAUTH_TOKEN: "op://ci/a/oauth" } })).ok, false, "nor the OAuth variable");
	assert.deepEqual(await gate({ ...declared, watch: { findingId: "f" } }), { ok: true, declared: "OPENROUTER_API_KEY" }, "issue #997: a watch job declares a key like any trigger's job");
	// Issue #1013: and an answer draft and a question grouping, each with the secrets its answer rule or the zeroTouch block
	// declares, for its main model and for its decision or grouping model asked as the job on that provider.
	for (const decision of [{ answerDraft: { runId: "r" } }, { questionGrouping: { runId: "r" } }]) {
		assert.deepEqual(await gate({ ...declared, ...decision }), { ok: true, declared: "OPENROUTER_API_KEY" }, Object.keys(decision)[0]);
		assert.equal((await gate({ ...declared, ...decision }, { secrets: { OPENROUTER_API_KEY: "" } })).ok, false, "an empty value refuses, and the host is not asked");
		assert.equal((await gate({ ...declared, ...decision, secrets: undefined })).ok, false, "without the binding the host is asked, and has no key");
	}
	// The candidate gate of a random pool or a fallback: the candidate carries the job's secrets.
	const candidate = { ...declared, models: ["openrouter/deepseek/deepseek-chat"] };
	assert.equal(await deps.checkFailoverCandidate(candidate, { models: null, endpoints: [] }), null, "the declared key makes the candidate eligible");
	assert.equal(await deps.checkFailoverCandidate({ ...candidate, secrets: undefined }, { models: null, endpoints: [] }), "provider-unconfigured");

	// A subscription token in the API-key variable is refused after the resolver: pi would send it as a subscription
	// login. The same gate judges an auxiliary provider's declared key, so the job is refused for it there too.
	const anthropic = { ...declared, provider: "anthropic", model: "claude-sonnet-4-5", secrets: { ANTHROPIC_API_KEY: "op://ci/a/key" } };
	assert.deepEqual(await gate(anthropic), { ok: true, declared: "ANTHROPIC_API_KEY" });
	const token = await gate(anthropic, { secrets: { ANTHROPIC_API_KEY: "sk-ant-oat01-subscription-private" } });
	assert.equal(token.ok, false);
	assert.match(token.message, /ANTHROPIC_API_KEY holds a subscription token/);
	assert.equal(token.message.includes("sk-ant-oat01"), false, "the variable is named, never the value");
	assert.deepEqual(await gate(anthropic, { secrets: { ANTHROPIC_API_KEY: "sk-ant-api03-key" } }), { ok: true, declared: "ANTHROPIC_API_KEY" });

	// A PI_FORWARD_ENV name is the operator's host value: no declaration, so the gate reads the host as before, and a
	// candidate on that provider is not eligible on the binding either.
	const forwarded = await runStart({ env: { PI_AUTH_FROM_PI: "0", PI_EGRESS: "0", PI_FORWARD_ENV: "OPENROUTER_API_KEY" }, makeAuth, makeHost: () => fakeHost() });
	assert.equal((await forwarded.deps.checkProviderCredential(declared)).ok, false);
	assert.equal((await forwarded.deps.checkProviderCredential(declared)).declared, undefined);
	assert.equal(await forwarded.deps.checkFailoverCandidate(candidate, { models: null, endpoints: [] }), "provider-unconfigured");

	// Exclusive, with no fallback: after the resolver an empty value refuses even with the key in the host env.
	const hostKeyed = await runStart({ env: { PI_AUTH_FROM_PI: "0", OPENROUTER_API_KEY: "sk-or-host" }, makeAuth, makeHost: () => fakeHost() });
	const empty = await hostKeyed.deps.checkProviderCredential(declared, { secrets: { OPENROUTER_API_KEY: "" } });
	assert.equal(empty.ok, false);
	assert.equal(empty.declared, undefined);
	assert.equal(JSON.stringify(empty).includes("sk-or-host"), false);
	assert.equal((await hostKeyed.deps.checkProviderCredential(declared, { secrets: {} })).ok, false, "nor a missing one");
});

test("issue #967: a provider bound to a subscription answers with the subscription's row, never a declared key", { skip }, async () => {
	const deployment = tempDir("pi-declared-managed-");
	const storeDir = join(deployment, "private-auth");
	mkdirSync(storeDir, { recursive: true, mode: 0o700 });
	const policyFile = join(deployment, "connections.json");
	writeFileSync(policyFile, JSON.stringify({ version: 1, connections: [{ id: "chatgpt", provider: "openai", adapter: "openai-chatgpt", ownerHost: "declared-worker" }], bindings: { openai: "chatgpt" } }), { mode: 0o600 });
	const { deps } = await runStart({
		env: { PI_AUTH_FROM_PI: "0", PI_EGRESS: "0", PI_WORKER_NAME: "declared-worker", PI_AUTH_CONNECTIONS_FILE: policyFile, PI_AUTH_STORE_DIR: storeDir, PI_SETTINGS_FILE: join(deployment, "settings.json"), PI_JOBS_DIR: join(deployment, "jobs"), PI_SWEEP_INTERVAL_HOURS: "0" },
		makeAuth: async () => ({ mintToken: async () => "tok", selfId: 5, source: "gh" }), makeHost: () => fakeHost(),
	});
	// gpt-5.5: pi 1.11.0's catalog no longer has openai/gpt-5, and the candidate gate asks the catalog first.
	const job = { kind: "local", provider: "openai", model: "gpt-5.5", secrets: { OPENAI_API_KEY: "op://ci/openai/key" } };
	for (const options of [undefined, { secrets: { OPENAI_API_KEY: "sk-declared" } }]) {
		const verdict = await deps.checkProviderCredential(job, options);
		assert.equal(verdict.managed, true, "the managed branch runs first");
		assert.equal(verdict.declared, undefined);
	}
	// The candidate gate asks the subscription first too: this connection has no login yet, so its verdict refuses the
	// candidate, and the run secret beside it does not make it eligible.
	assert.equal(await deps.checkFailoverCandidate({ ...job, models: ["openai/gpt-5.5"] }, { models: null, endpoints: [] }), "provider-unconfigured");
});

test("issue #1605: every gate the boot wires judges a job by the job's own login, and never by the host's default or a key", { skip }, async () => {
	const deployment = tempDir("pi-job-logins-");
	const storeDir = join(deployment, "private-auth");
	mkdirSync(storeDir, { recursive: true, mode: 0o700 });
	const policyFile = join(deployment, "connections.json");
	const row = (id, ownerHost) => ({ id, provider: "openai", adapter: "openai-chatgpt", ownerHost });
	const saved = (id) => writeFileSync(join(storeDir, `${id}.json`), JSON.stringify({ version: 1, id, provider: "openai", adapter: "openai-chatgpt", generation: 1, accountGroup: "5f2b9f8e-6f0e-4b52-9a9e-3f3c6c1d2a10", state: "connected", credential: { access: "token-one", refresh: "refresh-one", expires: Date.now() + 8 * 3_600_000 }, registration: { hostId: "5f2b9f8e-6f0e-4b52-9a9e-3f3c6c1d2a11" }, lastRefreshAt: Date.now() }), { mode: 0o600 });
	const write = (bindings) => writeFileSync(policyFile, JSON.stringify({ version: 1, connections: [row("one", "logins-worker"), row("two", "logins-worker"), row("far", "another-worker")], bindings }), { mode: 0o600 });
	write({ openai: "one" });
	saved("one");
	const { deps } = await runStart({
		env: { PI_AUTH_FROM_PI: "0", PI_EGRESS: "0", PI_WORKER_NAME: "logins-worker", OPENAI_API_KEY: "sk-host-key", PI_AUTH_CONNECTIONS_FILE: policyFile, PI_AUTH_STORE_DIR: storeDir, PI_SETTINGS_FILE: join(deployment, "settings.json"), PI_JOBS_DIR: join(deployment, "jobs"), PI_SWEEP_INTERVAL_HOURS: "0" },
		makeAuth: async () => ({ mintToken: async () => "tok", selfId: 5, source: "gh" }), makeHost: () => fakeHost(),
	});
	const job = (login) => ({ kind: "local", provider: "openai", model: "gpt-5.5", models: ["openai/gpt-5.5"], ...(login === undefined ? {} : { logins: { openai: login } }) });
	const gates = async (login) => {
		const verdict = await deps.checkProviderCredential(job(login));
		return [verdict.managed ?? false, verdict.ok ? verdict.connectionId ?? "key" : verdict.reason, await deps.checkFailoverCandidate(job(login), { models: null, endpoints: [] }), await deps.subscriptionAuthRequired(job(login)), await deps.subscriptionProviders(job(login))];
	};
	assert.deepEqual(await gates(), [true, "one", null, true, ["openai"]]);
	assert.deepEqual(await gates("one"), [true, "one", null, true, ["openai"]]);
	assert.deepEqual(await gates("two"), [true, "auth-reauth-required", "provider-unconfigured", true, ["openai"]], "signed out, beside a default that is signed in");
	assert.deepEqual(await gates("far"), [true, "auth-owner-host", "provider-unconfigured", true, ["openai"]]);
	assert.deepEqual(await gates("gone"), [true, "auth-connection-missing", "provider-unconfigured", true, ["openai"]]);
	// No default: a job that names a login still never reaches the key this host holds.
	write({});
	assert.deepEqual(await gates(), [false, "key", null, false, []]);
	assert.deepEqual(await gates("one"), [true, "one", null, true, ["openai"]]);
	assert.deepEqual((await gates("gone")).slice(0, 2), [true, "auth-connection-missing"]);
});

test("a host's sign-ins to MCP servers are wired into the processor, and into the folders no job may hold (#1264)", { skip }, async () => {
	// Driven, for the MCP check's reason below: each of these has a default that answers no, so a wiring that dropped one would refuse
	// or strand every such job with nothing else failing.
	const { mcpSignInBinding, parseOverlayMcp } = await import("../src/mcp-config.mjs");
	const home = tempDir("pi-mcp-sign-in-boot-");
	const overlay = tempDir("pi-global-");
	const doc = JSON.stringify({ mcpServers: { notes: { url: "https://mcp.vendor.example/mcp", description: "Notes", signIn: { host: "mini1" } }, other: { url: "https://mcp.vendor.example/o", description: "O", signIn: { host: "mini2" } } } });
	writeFileSync(join(overlay, "mcp.json"), doc);
	const { deps } = await runStart({ env: { PI_GLOBAL_PI_DIR: overlay, PI_WORKER_NAME: "mini1", PI_AUTH_FROM_PI: "0", PI_AUTH_STORE_DIR: join(home, "auth"), PI_SETTINGS_FILE: join(home, "settings.json"), PI_JOBS_DIR: join(tempDir("pi-mcp-jobs-"), "jobs") }, makeAuth: async () => ({ mintToken: async () => "tok", selfId: 1, source: "gh" }), makeHost: () => fakeHost() });
	assert.deepEqual([deps.takesMcpToken({ mcp: ["notes"] }), deps.takesMcpToken({ mcp: ["other"] }), deps.takesMcpToken({})], [true, false, false], "asked of the image where this host hands the token over");
	assert.deepEqual([deps.keepsMcpSignIn("mini1"), deps.keepsMcpSignIn("mini2")], [true, false]);
	assert.deepEqual((await deps.mcpGrants(["notes"])).refused, "mcp-sign-in-needed");
	// A sign-in whose token has run out, with nothing to renew it: a read leaves the file as it is, a renewal writes that it ended.
	const file = join(home, "mcp-auth", "notes.json");
	const binding = mcpSignInBinding(parseOverlayMcp(doc).servers.notes);
	mkdirSync(join(home, "mcp-auth"), { recursive: true, mode: 0o700 });
	writeFileSync(file, JSON.stringify({ version: 1, id: "notes", generation: 1, state: "connected", binding, url: "https://mcp.vendor.example/mcp", signedInAt: 1000, lastRefreshAt: 1000, client: { id: "c", secret: null, own: false }, provider: { issuer: "https://login.vendor.example", tokenEndpoint: "https://login.vendor.example/token", revocationEndpoint: null, authMethods: [], resource: null }, credential: { access: "access-token-1", refresh: null, expires: 2000, lifetimeMs: 1000 } }), { mode: 0o600 });
	const state = () => JSON.parse(readFileSync(file, "utf8")).state;
	assert.equal(await deps.currentMcpGrant({ server: "notes", binding }, { renew: false }), null);
	assert.equal(state(), "connected");
	assert.equal(await deps.currentMcpGrant({ server: "notes", binding }, { renew: true }), null);
	assert.equal(state(), "reauth-required");
	const stop = deps.watchMcpGrant({ server: "notes" }, () => {});
	assert.equal(typeof stop, "function");
	stop();
});

test("the declared steps reader is wired into the processor with the boot's overlay and log (#1355)", { skip }, async () => {
	// Driven, for the MCP check's reason below: the processor's default reads no steps, so a wiring that dropped this would
	// show none on any run, with nothing else failing.
	const overlay = tempDir("pi-global-");
	mkdirSync(join(overlay, "skills", "fix"), { recursive: true });
	writeFileSync(join(overlay, "skills", "fix", "SKILL.md"), "---\nname: fix\ndescription: Fix a bug.\nsteps:\n  - id: read\n    name: Read\n---\n");
	let facts;
	const { logs } = await runStart({ env: { PI_GLOBAL_PI_DIR: overlay }, whileRunning: async ({ deps }) => { facts = await deps.skillStepsOf({ flow: "fix", progress: true }, { jobDir: tempDir("pi-steps-job-") }, { image: "pi-job:old", capabilities: [] }); } });
	assert.deepEqual(facts, { skill: "fix", source: "overlay", steps: [{ id: "read", name: "Read" }], reported: false, why: "image" });
	assert.ok(logs.some((l) => l.event === "skill_steps_not_reported" && l.reason === "image" && l.image === "pi-job:old"));
});

test("a completed run's step times are kept, and the next run of that skill is told them (#1603)", { skip }, async () => {
	const overlay = tempDir("pi-global-");
	mkdirSync(join(overlay, "skills", "fix"), { recursive: true });
	writeFileSync(join(overlay, "skills", "fix", "SKILL.md"), "---\nname: fix\ndescription: Fix a bug.\nsteps:\n  - id: read\n    name: Read\n---\n");
	const data = { kind: "github", repo: `acme/steps-${process.pid}`, flow: "fix", progress: true };
	const step = { id: "read", name: "Read" };
	let facts = null;
	await runStart({
		env: { PI_GLOBAL_PI_DIR: overlay },
		whileRunning: async ({ deps, captured }) => {
			captured.recordRun({ job: { id: "gh-steps", name: "github", data }, result: { outcome: "completed", skillSteps: { skill: "fix", source: "overlay", steps: [step], reported: true, reached: [0], last: 0, took: [240_000] } }, startedAt: DURABLE_NOW, endedAt: DURABLE_NOW });
			// The write is not waited for by the record.
			for (let i = 0; i < 40 && facts?.lastTook === undefined; i += 1) {
				await new Promise((r) => setTimeout(r, 25));
				facts = await deps.skillStepsOf(data, { jobDir: tempDir("pi-steps-job-") }, { image: "pi-job:now", capabilities: ["steps"] });
			}
			for (const key of await captured.redis.keys("run:step-times:*")) await captured.redis.del(key);
		},
	});
	assert.deepEqual([facts.steps, facts.lastTook], [[step], [240_000]]);
});

test("the MCP check is wired into the processor, reads the boot's overlay per job, and keeps the provider's key from a server (REQ-MCP-OPERATOR-SERVERS)", { skip }, async () => {
	// Driven rather than read: the processor's own default refuses every job that names a server, so a wiring that
	// dropped this dep (or put it on a backend bundle the processor never sees) would refuse each run.mcp job as
	// mcp-config-invalid with nothing else failing.
	const makeAuth = async () => ({ mintToken: async () => "tok", selfId: 1, source: "gh" });
	const overlay = tempDir("pi-global-");
	try {
		const { deps } = await runStart({ env: { PI_GLOBAL_PI_DIR: overlay, PI_AUTH_FROM_PI: "0" }, makeAuth, makeHost: () => fakeHost() });
		assert.equal(typeof deps.checkMcp, "function", "the processor is wired with the check at all");
		assert.equal(deps.checkMcp({ mcp: ["docs"], provider: "anthropic" }).refused, "mcp-config-invalid", "no mcp.json yet");
		// Written after boot: the file is read at each pickup, so a re-run of import-pi needs no restart.
		const servers = { docs: { url: "https://mcp.example.com/mcp", headers: { Authorization: "Bearer ${DOCS_TOKEN}" }, description: "Docs" }, keyed: { url: "https://mcp.example.com/k", headers: { Authorization: "Bearer ${ANTHROPIC_API_KEY}" }, description: "Keyed" } };
		writeFileSync(join(overlay, "mcp.json"), JSON.stringify({ mcpServers: servers }));
		const docs = { mcp: ["docs"], provider: "anthropic", secrets: { DOCS_TOKEN: "op://x" } };
		// The egress policy is on by default, and the allowlist read is the deployment's own file, which holds no such host.
		assert.equal(deps.checkMcp(docs).refused, "mcp-egress-unreachable");
		assert.equal(deps.checkMcp({ mcp: ["keyed"], provider: "anthropic", secrets: { ANTHROPIC_API_KEY: "op://x" } }).refused, "mcp-secret-reserved", "the provider's key is the job's own");
		assert.equal(deps.checkMcp({ mcp: ["keyed"], provider: "openai", models: ["openai/gpt-5.4", "anthropic/claude-haiku-4-5"], secrets: { ANTHROPIC_API_KEY: "op://x" } }).refused, "mcp-secret-reserved", "and so is every provider's on the job's model list, which pi reads on a model switch");
		assert.equal(deps.checkMcp({ mcp: ["keyed"], provider: "openai", models: ["openai/gpt-5.4"], secrets: { ANTHROPIC_API_KEY: "op://x" } }).refused, "mcp-egress-unreachable", "a provider the job's list keeps it from calling is the operator's to hand a server");
		assert.equal(deps.checkMcp({ mcp: ["keyed"], provider: "openai", secrets: { ANTHROPIC_API_KEY: "op://x" } }).refused, "mcp-secret-reserved", "with no list the job may call any provider, so every builtin key is its own");
		// The deployment's model list counts when the trigger names none: its providers' keys are the job's to spend with.
		const listed = await runStart({ env: { PI_GLOBAL_PI_DIR: overlay, PI_AUTH_FROM_PI: "0", PI_ALLOWED_MODELS: "openai/gpt-5.4,anthropic/claude-haiku-4-5" }, makeAuth, makeHost: () => fakeHost() });
		assert.equal(listed.deps.checkMcp({ mcp: ["keyed"], provider: "openai", secrets: { ANTHROPIC_API_KEY: "op://x" } }).refused, "mcp-secret-reserved");
		const off = await runStart({ env: { PI_GLOBAL_PI_DIR: overlay, PI_AUTH_FROM_PI: "0", PI_EGRESS: "0" }, makeAuth, makeHost: () => fakeHost() });
		const passed = off.deps.checkMcp(docs);
		assert.equal(passed.ok, true, JSON.stringify(passed));
		assert.deepEqual(Object.keys(passed.document.servers), ["docs"]);
	} finally {
		rmSync(overlay, { recursive: true, force: true });
	}
});

test("the secrets resolver and the container builder are handed the SAME host env and forward list", { skip }, async () => {
	// Issue #309. `hostEnv` is what the resolver SUBPROCESS runs in; the same `env` is what buildContainerEnv
	// reads to assemble the container. They were not the same object: makeSecretsResolver was constructed
	// without `hostEnv` and fell back to `process.env`, while makeRunContainer got startWorker's own `env`.
	// Identical on the shipped path, where both are process.env, and divergent under an injected one, which
	// is the hazard start.mjs already names for sessionsDir. One deployment value, one place.
	const makeAuth = async () => ({ mintToken: async () => "tok", selfId: 1, source: "gh" });
	const { runContainerCalls, secretsResolverCalls } = await runStart({
		env: { PI_FORWARD_ENV: "MY_CUSTOM_KEY", PI_SECRET_PROFILES: "default:/opt/pi/resolve.sh" },
		makeAuth,
		makeHost: () => fakeHost(),
	});
	assert.equal(secretsResolverCalls.length, 1, "constructed exactly once, at boot");
	assert.equal(secretsResolverCalls[0].hostEnv, runContainerCalls[0].hostEnv, "the SAME object, not two reads of process.env");
	assert.deepEqual(secretsResolverCalls[0].forwardEnv, runContainerCalls[0].forwardEnv, "one PI_FORWARD_ENV list, two consumers");
	assert.deepEqual(secretsResolverCalls[0].forwardEnv, ["MY_CUSTOM_KEY"]);
});

test("the image preflight and the container factory are wired from the SAME config.jobImage", { skip }, async () => {
	// If these two ever drifted, the worker would check one tag and run another -- the preflight would pass
	// on an image the container never uses, and the guarantee it exists to provide would be a lie.
	const makeAuth = async () => ({ mintToken: async () => "tok", selfId: 1, source: "gh" });
	const { runContainerCalls, imagePreflightCalls } = await runStart({ env: { PI_JOB_IMAGE: "pi-job:0.1.0" }, makeAuth, makeHost: () => fakeHost() });

	assert.equal(imagePreflightCalls.length, 1, "the preflight is constructed exactly once, at boot");
	assert.equal(imagePreflightCalls[0].image, "pi-job:0.1.0", "PI_JOB_IMAGE reaches the preflight, not only the runner");
	assert.equal(imagePreflightCalls[0].image, runContainerCalls[0].image, "one deployment default, two consumers");
});

test("run-history: worker_started announces logsDir, captureJobLogs and logRetentionDays (a path is not PII)", { skip }, async () => {
	const makeAuth = async () => ({ mintToken: async () => "tok", selfId: 1, source: "gh" });
	const { logs } = await runStart({
		env: { PI_LOGS_DIR: "/tmp/pi-logs", PI_CAPTURE_JOB_LOGS: "1", PI_LOG_RETENTION_DAYS: "7" },
		makeAuth,
		makeHost: () => fakeHost(),
	});
	const started = logs.find((l) => l.event === "worker_started");
	assert.ok(started, "a worker_started log must be emitted");
	assert.equal(started.logsDir, "/tmp/pi-logs", "worker_started must announce where records land");
	assert.equal(started.captureJobLogs, true, "worker_started must announce the raw-log capture gate");
	assert.equal(started.logRetentionDays, 7, "worker_started must announce the retention window");
});

test("a gitlab job routes to the gitlab forge's auth and host, never to github's", { skip }, async () => {
	// The whole point of the forges map: two forges configured at once, and each job reaching its own.
	const asked = { github: [], gitlab: [] };
	const ghHost = fakeHost({ isDefaultBranchProtected: async (ref) => (asked.github.push(ref?.repo), true) });
	const glHost = fakeHost({ isDefaultBranchProtected: async (ref) => (asked.gitlab.push(ref?.projectId), true) });
	const { deps } = await runStart({
		env: { GITLAB_TOKEN: "glpat-x" },
		makeAuth: async () => ({ mintToken: async () => "gh-tok", selfId: 1, source: "gh" }),
		makeHost: () => ghHost,
		makeGitLabAuth: async () => ({ mintToken: async () => "gl-tok", selfId: 2, source: "pat" }),
		makeGitLabHost: () => glHost,
	});

	const glJob = { kind: "gitlab", repo: "group/sub/proj", projectId: 42, target: { type: "issue", number: 5 } };
	const ghJob = { kind: "github", repo: "o/r", target: { type: "issue", number: 7 } };

	assert.equal(await deps.mintToken(glJob), "gl-tok", "a gitlab job must not be handed the github credential");
	assert.equal(await deps.mintToken(ghJob), "gh-tok");

	await deps.isDefaultBranchProtected(glJob, "gl-tok");
	await deps.isDefaultBranchProtected(ghJob, "gh-tok");
	assert.deepEqual(asked.gitlab, [42], "the gitlab host is keyed on the numeric project id");
	assert.deepEqual(asked.github, ["o/r"], "and the github host on the repo path -- neither saw the other's job");
});

test("with no GITLAB_TOKEN there is no gitlab forge, and a gitlab job refuses at mint", { skip }, async () => {
	const { deps } = await runStart({
		makeAuth: async () => ({ mintToken: async () => "gh-tok", selfId: 1, source: "gh" }),
		makeHost: () => fakeHost(),
	});
	await assert.rejects(
		() => deps.mintToken({ kind: "gitlab", repo: "g/p", projectId: 1 }),
		(e) => e.piDispatchConfig === true,
		"an unconfigured forge refuses with a message, rather than running the job anonymously",
	);
});

test("every session bound config reads is actually handed to the store", () => {
	// A bound that config parses and start.mjs forgets to pass is a knob an operator sets, doctor prints,
	// and nothing enforces -- silent in exactly the way this project keeps refusing to be. Asserted
	// against the SOURCE, the same tactic the checks above use: constructing the real wiring needs a
	// Valkey connection, and the makeSessionStore call is a literal either way.
	const src = readFileSync(new URL("../src/start.mjs", import.meta.url), "utf8");
	const call = src.match(/makeSessionStore\(\{[^}]*\}\)/s);
	assert.ok(call, "makeSessionStore must be called with an object literal");
	for (const [option, setting] of [
		["sessionsDir", "config.sessionsDir"],
		["ttlDays", "config.sessionsTtlDays"],
		["maxBytes", "config.sessionMaxBytes"],
		["maxAgeDays", "config.sessionMaxAgeDays"],
		["maxResumeChain", "config.sessionMaxResumeChain"],
		["maxContextPct", "config.sessionMaxContextPct"],
		// #277: the venue a transcript is stamped with and gated on, from the registry's own default.
		["defaultBackend", "config.defaultBackend"],
	]) {
		// Anchored to a whole line, so a commented-out wire or a longer name (`config.defaultBackends`) fails.
		assert.match(call[0], new RegExp(`^\\s*${option}:\\s*${setting.replace(".", "\\.")},\\s*$`, "m"), `${option} must be wired from ${setting}`);
	}
});

test("the sandbox stamp resolves its venue with the same default (#277)", () => {
	// A window of the source between the preparer's construction and its preparers argument, rather than a
	// regex over the whole object literal: that literal nests other calls' braces.
	const src = readFileSync(new URL("../src/start.mjs", import.meta.url), "utf8");
	// `makePrepareWorkspaceFn` since issue #643: the factory is a seam (startWorker's `makePrepareWorkspace` option).
	const from = src.indexOf("prepareWorkspace: makePrepareWorkspaceFn({");
	const to = src.indexOf("preparers: makeForgePreparers(", from);
	assert.ok(from >= 0 && to > from, "the preparer is constructed where this pin expects");
	// A whole line: a `//` comment or `config.defaultBackends` must not satisfy it.
	assert.match(src.slice(from, to), /^\s*defaultBackend:\s*config\.defaultBackend,\s*$/m, "the retained manifest records the venue the registry dispatches to");
});

test("the record's default venue and the registry's come from the one config value (#277)", () => {
	// Asserted against the SOURCE so it runs without Valkey. Two defaults read from two places would let the
	// record name a venue the registry never dispatched to, and nothing else would notice.
	const src = readFileSync(new URL("../src/start.mjs", import.meta.url), "utf8");
	assert.match(src, /buildRecord\(\{[^}]*defaultBackend:\s*config\.defaultBackend[,\s][^}]*\}\)/, "recordRun passes the default venue to buildRecord");
	assert.match(src, /defaultName:\s*config\.defaultBackend/, "and the registry is built with the same value");
});

test("the boot refusal's endpoint evidence goes through the one renderer, not the raw field (#360)", () => {
	// `dockerEndpointEvidence` is the FOURTH site that interpolates an endpoint into "resolves ..., which is
	// not shown to be on this host", and it was the one nothing covered: a review pass reverted it to
	// `endpoint.endpoint` and the whole 4045-test suite stayed green. It is private to `start.mjs` and its
	// output only reaches a refusal's `evidence`, which every existing test hands in by hand, so a source pin
	// is the honest instrument here rather than a behavioural test built to reach one string.
	//
	// What it buys: a context stored with a blank host renders "an empty endpoint" instead of a gap, and a
	// control byte in one cannot rewrite the operator's line (`endpointShown`, backend-local.mjs).
	const src = readFileSync(new URL("../src/start.mjs", import.meta.url), "utf8");
	assert.match(src, /function dockerEndpointEvidence\(endpoint\) \{[\s\S]*?endpointShown\(endpoint\)/, "the evidence line renders through endpointShown");
	assert.doesNotMatch(src, /to \$\{endpoint\.endpoint\}/, "and never the raw field");
});

// --- one-shot wiring (issue #231, DES-ONE-SHOT-DISARM-IN-THE-FILE): the file path, the deps entry,
// --- and the record-before-disarm order. startWorker exposes no factory seam for makeDisarmOnce /
// --- makeCheckOnceSpent, so these pins drive the REAL closures against a real temp triggers file.

const onceEntry = (number, disarmed) => ({ on: { type: "issue", action: ["closed"], number, once: true, ...(disarmed ? { disarmed } : {}) }, run: { kind: "github", flow: "deploy" } });
const onceEffectiveJob = (number) => ({ kind: "github", repo: "o/r", flow: "deploy", target: { type: "issue", number }, trigger: { matched: { index: 0, type: "issue", action: "closed", number, once: true } } });

test("once wiring: deps.checkOnceSpent reads PI_TRIGGERS_FILE when set, and excuses only this delivery's own id", { skip }, async () => {
	const dir = tempDir("pi-once-path-");
	try {
		const triggersPath = join(dir, "triggers.json");
		writeFileSync(triggersPath, JSON.stringify({ triggers: [onceEntry(40, { at: "2026-08-28T09:00:00.000Z", jobId: "gh-first" })] }));
		const makeAuth = async () => ({ mintToken: async () => "tok", selfId: 1, source: "gh" });
		const { deps } = await runStart({ env: { PI_TRIGGERS_FILE: triggersPath }, makeAuth, makeHost: () => fakeHost() });

		assert.equal(typeof deps.checkOnceSpent, "function", "the one-shot pre-spend check must be wired into deps");
		assert.deepEqual(
			await deps.checkOnceSpent(onceEffectiveJob(40), { queueJobId: "gh-other" }),
			{ refused: true, at: "2026-08-28T09:00:00.000Z", jobId: "gh-first" },
			"a FOREIGN mark refuses with its provenance -- and it can only have read the file PI_TRIGGERS_FILE names",
		);
		assert.deepEqual(
			await deps.checkOnceSpent(onceEffectiveJob(40), { queueJobId: "gh-first" }),
			{ ok: true },
			"the delivery that spent the trigger keeps its second attempt (attempts:2 stays attempts:2)",
		);
	} finally {
		rmSync(dir, { recursive: true, force: true });
	}
});

test("portfolio wiring: deps.checkPortfolioFlag reads the live PI_TRIGGERS_FILE by cron id, so removing the flag takes effect (#505)", { skip }, async () => {
	const dir = tempDir("pi-portfolio-path-");
	try {
		const triggersPath = join(dir, "triggers.json");
		const entry = (run) => ({ on: { type: "cron", id: "pm-weekly", pattern: "0 6 * * 1" }, run: { kind: "local", folder: dir, flow: "pm", task: "plan", ...run } });
		writeFileSync(triggersPath, JSON.stringify({ triggers: [entry({ portfolio: true })] }));
		const makeAuth = async () => ({ mintToken: async () => "tok", selfId: 1, source: "gh" });
		const { deps } = await runStart({ env: { PI_TRIGGERS_FILE: triggersPath }, makeAuth, makeHost: () => fakeHost() });
		const job = { kind: "local", folder: dir, flow: "pm", task: "plan", portfolio: true, trigger: { id: "pm-weekly", pattern: "0 6 * * 1" } };
		assert.equal(typeof deps.checkPortfolioFlag, "function", "the live-flag check must be wired into deps");
		assert.equal(await deps.checkPortfolioFlag(job), true);
		writeFileSync(triggersPath, JSON.stringify({ triggers: [entry({})] }));
		assert.equal(await deps.checkPortfolioFlag(job), false, "read live, never from the boot copy");
	} finally {
		rmSync(dir, { recursive: true, force: true });
	}
});

test("sandbox wiring: the worker's cleanup reads run.retainSandbox from its own live PI_TRIGGERS_FILE, so a flagged trigger's run keeps nothing (#1023)", { skip }, async () => {
	const dir = tempDir("pi-retain-path-");
	const triggersPath = join(dir, "triggers.json");
	const sandboxDir = join(dir, "sandboxes");
	const entry = (run) => ({ on: { type: "cron", id: "sync", pattern: "*/5 * * * *" }, run: { kind: "local", folder: dir, command: "sync now", ...run } });
	writeFileSync(triggersPath, JSON.stringify({ triggers: [entry({ retainSandbox: false })] }));
	const makeAuth = async () => ({ mintToken: async () => "tok", selfId: 1, source: "gh" });
	const { deps } = await runStart({ env: { PI_TRIGGERS_FILE: triggersPath, PI_SANDBOX_DIR: sandboxDir, PI_SANDBOX_RETENTION_HOURS: "24" }, makeAuth, makeHost: () => fakeHost() });
	const job = { kind: "local", folder: dir, command: "sync now", trigger: { id: "sync", pattern: "*/5 * * * *" } };
	const prepared = (jobId) => {
		const jobDir = join(dir, "jobs", jobId.replaceAll(":", "-"));
		mkdirSync(jobDir, { recursive: true });
		writeFileSync(join(jobDir, "prompt.md"), "/sync now\n");
		return { jobDir, workspace: dir, sandbox: { jobId, kind: "local", image: "pi-job:ci", backend: "local" } };
	};
	const kept = () => (existsSync(sandboxDir) ? readdirSync(sandboxDir) : []);
	const first = prepared("repeat:sync:1");
	const from = bootLines.length;
	await deps.cleanup(first, { job });
	assert.equal(existsSync(first.jobDir), false, "the job directory is gone");
	assert.deepEqual(kept(), [], "and nothing was kept: it can only have read the file PI_TRIGGERS_FILE names");
	assert.deepEqual(parseLines(bootLines.slice(from)).filter((l) => l.event === "sandbox_not_kept").map((l) => l.jobId), ["repeat:sync:1"], "said in the worker's own log");
	// Read live, never from a boot copy: with the flag taken off, the next run of the same trigger is kept.
	writeFileSync(triggersPath, JSON.stringify({ triggers: [entry({})] }, null, 1));
	await deps.cleanup(prepared("repeat:sync:2"), { job });
	assert.equal(kept().length, 1, "kept, as every run is by default");
	// And a job that is not this trigger's own run is kept whatever the file says.
	writeFileSync(triggersPath, JSON.stringify({ triggers: [entry({ retainSandbox: false })] }));
	await deps.cleanup(prepared("repeat:sync:3"), { job: { ...job, parentJobId: "repeat:sync:1", chainDepth: 1 } });
	assert.equal(kept().length, 2);
});

test("portfolio wiring: the plan collector is wired into deps beside collectChain, and a job with no plan file collects nothing (#505)", { skip }, async () => {
	const makeAuth = async () => ({ mintToken: async () => "tok", selfId: 1, source: "gh" });
	const { deps } = await runStart({ makeAuth, makeHost: () => fakeHost() });
	assert.equal(typeof deps.collectPlan, "function", "the plan collector must be wired into deps.collectPlan");
	const jobDir = tempDir("pi-portfolio-collect-");
	assert.equal(await deps.collectPlan({ job: { id: "j", data: { kind: "local" } }, prepared: { jobDir }, portfolio: false }), null);
	const start = readFileSync(new URL("../src/start.mjs", import.meta.url), "utf8");
	assert.match(start, /checkPortfolioFlag,\n/, "the gate's check is the one the collector and the snapshot share");
	assert.match(start, /\n\t\t\t\tportfolioSnapshot,\n/, "prepare is handed the snapshot builder");
	const index = readFileSync(new URL("../src/index.mjs", import.meta.url), "utf8");
	assert.match(index, /collectPlan: \(ctx\) => deps\.collectPlan\(\{ \.\.\.ctx, job \}\)/, "the collector gets the REAL job, for its id and its data as queued");
});

test("once wiring: with PI_TRIGGERS_FILE unset the fallback is <cwd>/triggers.json -- doctor's own default", { skip }, async () => {
	// Deliberately NOT config.triggersFile, whose null means "cron disabled" and must keep meaning that:
	// under that knob the DEFAULT single-host deployment would have a firing receiver and a worker that
	// can neither disarm nor pre-spend-check. No factory seam exists, so the pin is behavioural: chdir
	// into a temp dir whose ./triggers.json holds a foreign mark, boot with an env that never names the
	// file, and the wired check must still find the mark.
	const dir = tempDir("pi-once-cwd-");
	const prevCwd = process.cwd();
	try {
		writeFileSync(join(dir, "triggers.json"), JSON.stringify({ triggers: [onceEntry(40, { at: "2026-08-28T09:00:00.000Z", jobId: "gh-first" })] }));
		process.chdir(dir);
		const makeAuth = async () => ({ mintToken: async () => "tok", selfId: 1, source: "gh" });
		const { deps } = await runStart({ makeAuth, makeHost: () => fakeHost() }); // PI_TRIGGERS_FILE absent from env
		assert.deepEqual(
			await deps.checkOnceSpent(onceEffectiveJob(40), { queueJobId: "gh-other" }),
			{ refused: true, at: "2026-08-28T09:00:00.000Z", jobId: "gh-first" },
			"the check found the mark, so ./triggers.json resolved against the worker's own cwd",
		);
	} finally {
		process.chdir(prevCwd);
		rmSync(dir, { recursive: true, force: true });
	}
});

test("the model relay's gate is asked with this deployment's projects and its own count of the jobs that agreed (#1311)", { skip }, async () => {
	const { noteRelayAgreement, relayFolders, relayPlace, setRelayInstalled } = await import("../src/model-relay-files.mjs");
	const dir = tempDir("pi-relay-gate-");
	const prevCwd = process.cwd();
	const prevPath = process.env.PATH;
	try {
		writeFileSync(join(dir, "projects.json"), JSON.stringify({ version: 7, projects: [{ id: "ops", members: ["github:acme/ops"], optOut: ["model-relay"] }] }));
		process.chdir(dir);
		const cwd = process.cwd();
		setRelayInstalled(cwd, true);
		// What the proxy container answers when a job's way to the relay is asked for.
		mkdirSync(join(dir, "bin"));
		const said = JSON.stringify({ relay: "pi-dispatch", version: 1, place: relayPlace(relayFolders(cwd)) });
		writeFileSync(join(dir, "bin", "docker"), `#!/bin/sh\n[ "$1" = exec ] || exit 1\n[ "$2" = my-proxy ] || exit 1\nprintf 'HTTP/1.1 200 OK\\r\\n\\r\\n%s' '${said}'\n`, { mode: 0o755 });
		process.env.PATH = `${join(dir, "bin")}:${prevPath}`;
		await runStart({
			env: { PI_PROJECTS_FILE: join(dir, "projects.json"), ANTHROPIC_API_KEY: "sk-ant-api-x", PI_EGRESS_PROXY: "my-proxy", OPENAI_API_KEY: "sk-openai-x", TWIN: "sk-openai-x", PI_FORWARD_ENV: "TWIN" },
			whileRunning: async ({ deps }) => {
				const ask = (repo) => deps.modelRelay({ kind: "github", repo, provider: "anthropic", model: "claude-haiku-5-5", target: { type: "issue", number: 7 } }, {});
				assert.deepEqual(await ask("acme/web"), { relay: true, mode: "count" });
				assert.deepEqual(await ask("acme/ops"), { relay: false, why: "project" });
				// A council counts under the project of the run that asked, and a draft under the repository it reads.
				const job = { kind: "github", repo: "acme/web", provider: "anthropic", model: "claude-haiku-5-5", target: { type: "issue", number: 7 } };
				assert.deepEqual(await deps.modelRelay({ ...job, council: { project: "ops" } }, {}), { relay: false, why: "project" });
				assert.deepEqual(await deps.modelRelay({ kind: "local", purpose: "task-draft", folder: "/srv/x", provider: "anthropic", model: "claude-haiku-5-5", taskDraft: { input: { member: "github:acme/ops" } } }, {}), { relay: false, why: "project" });
				assert.deepEqual(await deps.modelRelay({ ...job, provider: "openai", model: "gpt-5.5" }, {}), { relay: false, why: "keys", stays: { openai: "given-twice" } }, "what PI_FORWARD_ENV hands over is looked at too");
				// The relay's folder is this deployment's own, so no local task gets it.
				const prepared = await deps.prepareWorkspace({ kind: "local", folder: cwd, provider: "anthropic", model: "claude-haiku-5-5", task: "work" }, null);
				assert.equal(prepared.reason, "local-folder-holds-model-keys");
				noteRelayAgreement(cwd, { agrees: true, relay: { calls: 1, meterCalls: 1, costMicros: 1, meterMicros: 1 }, wanted: 1, at: "2026-12-27T00:00:00.000Z" });
				assert.deepEqual(await ask("acme/web"), { relay: true, mode: "enforce" });
			},
		});
	} finally {
		process.env.PATH = prevPath;
		process.chdir(prevCwd);
	}
});

test("once wiring: writeRecord lands strictly BEFORE the disarm, for all three record shapes", { skip }, async () => {
	// The crash direction is the chosen one: an armed one-shot WITH a record, never a disarm without
	// one. The injected writeRecord reads the triggers file at the instant it runs -- its OWN job's mark
	// must not exist yet (record strictly before disarm), while every EARLIER job's must (the real
	// disarm completes inside the prior recordRun call, uncontended). Three shapes because makeProcessor
	// has three recordRun call sites -- success, catch, and the settings-overlay-invalid refusal -- and
	// all of them funnel through this one start.mjs closure; driving the closure with each shape proves
	// the ordering holds wherever it is invoked from.
	const dir = tempDir("pi-once-order-");
	try {
		const triggersPath = join(dir, "triggers.json");
		writeFileSync(triggersPath, JSON.stringify({ triggers: [onceEntry(40), onceEntry(41), onceEntry(42)] }));
		const observed = [];
		const makeRecordWriter = () => (record) => {
			const marks = JSON.parse(readFileSync(triggersPath, "utf8")).triggers.map((t) => t.on.disarmed?.jobId ?? null);
			observed.push({ jobId: record.jobId, outcome: record.outcome, marks });
		};
		const makeAuth = async () => ({ mintToken: async () => "tok", selfId: 1, source: "gh" });
		const { captured } = await runStart({ env: { PI_TRIGGERS_FILE: triggersPath }, makeAuth, makeHost: () => fakeHost(), makeRecordWriter });

		const at = "2026-08-28T09:00:00.000Z";
		const jobFor = (index, number, id) => ({
			id,
			attemptsMade: 0,
			name: "github",
			data: { kind: "github", repo: "o/r", flow: "deploy", target: { type: "issue", number }, trigger: { matched: { index, type: "issue", action: "closed", number, once: true } } },
		});
		// The three shapes the processor's call sites hand this closure (index.mjs).
		captured.recordRun({ job: jobFor(0, 40, "gh-success"), result: { outcome: "completed", exitCode: 0, turns: 1, tokens: null, budgetReserved: true }, startedAt: at, endedAt: at });
		captured.recordRun({ job: jobFor(1, 41, "gh-catch"), error: new Error("infra boom"), startedAt: at, endedAt: at });
		captured.recordRun({ job: jobFor(2, 42, "gh-overlay"), result: { outcome: "policy", reason: "settings-overlay-invalid", exitCode: null, turns: null, tokens: null, budgetReserved: false }, startedAt: at, endedAt: at });
		await new Promise((resolve) => setImmediate(resolve)); // let the fire-and-forget hooks' microtasks settle

		// The contract, exactly: each record was written while its OWN entry was still armed. (Earlier
		// jobs' marks may or may not be visible yet -- WHEN the fire-and-forget disarm settles is not
		// pinned, only that it never precedes its record.)
		assert.equal(observed.length, 3, "all three shapes reached the durable record");
		for (const [i, o] of observed.entries()) {
			assert.equal(o.marks[i], null, `record ${o.jobId}: its own entry must still be armed when writeRecord runs -- the disarm comes strictly after`);
		}
		assert.deepEqual(observed.map((o) => o.outcome), ["completed", "failed", "policy"], "the three call-site shapes all reached the durable record");
		const final = JSON.parse(readFileSync(triggersPath, "utf8")).triggers;
		assert.deepEqual(
			final.map((t) => t.on.disarmed),
			[
				{ at, jobId: "gh-success" },
				{ at, jobId: "gh-catch" },
				{ at, jobId: "gh-overlay" },
			],
			"every record shape disarms with the record's own endedAt -- 'fired' means 'produced a run record', per-attempt failures included",
		);
	} finally {
		rmSync(dir, { recursive: true, force: true });
	}
});

// ── scoped limits wiring (issue #242) ───────────────────────────────────────────────────────────────

test("scoped limits: a valid file boot-loads into a top-level closure, arms the watcher, and rides worker_started", { skip }, async () => {
	const dir = tempDir("pi-sl-");
	try {
		const file = join(dir, "scoped-limits.json");
		writeFileSync(file, `${JSON.stringify({ version: 1, limits: [{ scope: "acme/web", day: 3, concurrent: 1 }] })}\n`);
		const { captured, logs } = await runStart({ env: { PI_SCOPED_LIMITS_FILE: file } });
		assert.equal(typeof captured.scopedLimits, "function", "a closure, beside pauseUntil, at the TOP level (not in deps)");
		const rows = captured.scopedLimits();
		assert.equal(rows.length, 1);
		assert.equal(rows[0].day, 3);
		assert.ok(logs.some((l) => l.event === "scoped_limits_watching" && l.path === file), "the live-edit watcher armed");
		const started = logs.find((l) => l.event === "worker_started");
		assert.equal(started.scopedLimitsFile, file);
		assert.equal(started.scopedLimits, 1, "the row count -- money config gets boot visibility");
	} finally {
		rmSync(dir, { recursive: true, force: true });
	}
});

test("scoped limits: unset means [] from the closure, no watcher, and null in worker_started", { skip }, async () => {
	const { captured, logs } = await runStart({});
	assert.deepEqual(captured.scopedLimits(), []);
	assert.ok(!logs.some((l) => l.event === "scoped_limits_watching"), "no file, no watcher");
	const started = logs.find((l) => l.event === "worker_started");
	assert.equal(started.scopedLimitsFile, null);
	assert.equal(started.scopedLimits, 0);
});

test("scoped limits: an invalid file refuses BOOT fail-loud (configError), with the operator present", { skip }, async () => {
	const dir = tempDir("pi-sl-");
	try {
		const file = join(dir, "scoped-limits.json");
		writeFileSync(file, JSON.stringify({ version: 1, limits: [{ scope: "acme/web", day: 0 }] }));
		await assert.rejects(
			() => runStart({ env: { PI_SCOPED_LIMITS_FILE: file } }),
			(e) => e.piDispatchConfig === true && /day must be an integer >= 1/.test(e.message),
		);
	} finally {
		rmSync(dir, { recursive: true, force: true });
	}
});

// ── projects wiring (issue #499) ─────────────────────────────────────────────────────────────────────

/** `runStart` with a record writer that keeps every record, and the `recordRun` closure the worker was given. */
async function runStartWithRecords(opts) {
	const records = [];
	const out = await runStart({ ...opts, makeRecordWriter: () => (record) => records.push(record) });
	return { ...out, records, recordRun: out.captured.recordRun };
}

test("a follow-up's pickup is asked of the booted worker's own record, triggers file and projects (#1309)", { skip }, async () => {
	const { emptyWorkRecord, workFactsKey, workRecordKey } = await import("../src/work-record.mjs");
	const dir = tempDir("pi-follow-ups-");
	const triggers = join(dir, "triggers.json");
	const projects = join(dir, "projects.json");
	const item = `github:acme/follow-${process.pid}#12`;
	const repo = item.slice("github:".length, -"#12".length);
	const file = (run = {}) => writeFileSync(triggers, JSON.stringify({ triggers: [{ on: { type: "label", any: ["pi:fix"] }, run: { kind: "github", flow: "fix", resume: true, ...run } }] }));
	file({ followUp: { mode: "off" } });
	writeFileSync(projects, JSON.stringify({ version: 1, projects: [{ id: "web", members: [`github:${repo}`] }] }));
	const matched = { index: 0, type: "label", label: "pi:fix" };
	const job = { kind: "github", repo, flow: "fix", target: { type: "issue", number: 12 }, trigger: { matched }, followUp: {} };
	const claim = { sig: "s", cause: "checks", pr: 40, head: "a".repeat(40), try: 1, jobId: "gh-follow-up-1", at: 1, queued: true };
	const asked = [];
	await runStart({
		env: { PI_TRIGGERS_FILE: triggers, PI_PROJECTS_FILE: projects },
		whileRunning: async ({ deps, captured }) => {
			const { redis } = captured;
			try {
				asked.push(await deps.checkFollowUp(job, { jobId: claim.jobId, attemptsMade: 0 }));
				await redis.set(workRecordKey(item), JSON.stringify({ ...emptyWorkRecord(item, 1), gen: 1, type: "issue", followUps: { made: { repo, flow: "fix", matched }, pushed: null, sent: [claim] } }), "PX", 60_000);
				asked.push(await deps.checkFollowUp(job, { jobId: claim.jobId, attemptsMade: 0 }));
				asked.push(await deps.checkFollowUp(job, { jobId: "gh-follow-up-2", attemptsMade: 0 }));
			} finally {
				await redis.del(workRecordKey(item), workFactsKey(item));
			}
		},
	});
	assert.deepEqual(asked, [{ refused: "follow-up-stale" }, { refused: "follow-up-off" }, { refused: "follow-up-stale" }], "no record, the file's off, and an id nobody claimed");
});

test("the follow-ups are handed the project's own opt-out, and on Forgejo an author check that falls back on the jobs' account (#1309)", { skip }, async () => {
	const dir = tempDir("pi-follow-ups-wiring-");
	const projects = join(dir, "projects.json");
	writeFileSync(projects, JSON.stringify({ version: 3, projects: [{ id: "quiet", members: ["github:acme/quiet", "forgejo:acme/quiet"], followUps: false }, { id: "loud", members: ["github:acme/loud"] }] }));
	let given = null;
	const permissionOf = (permission) => {
		const asked = [];
		const request = async (_method, path) => {
			asked.push(path);
			if (!path.endsWith("/permission")) return { user: { login: "author" } };
			if (typeof permission === "number") throw Object.assign(new Error("refused"), { status: permission });
			return { permission };
		};
		return { asked, request };
	};
	const said = [];
	await runStart({
		env: { PI_PROJECTS_FILE: projects, FORGEJO_URL: "http://127.0.0.1:9", FORGEJO_TOKEN: "x", FORGEJO_WEBHOOK_SECRET: "y" },
		makeFollowUps: (options) => { given = options; return realFollowUps(options); },
		whileRunning: async () => {
			assert.deepEqual([["github", "acme/quiet"], ["forgejo", "Acme/Quiet"], ["github", "acme/loud"], ["github", "acme/none"]].map(([kind, repo]) => given.optedOut(kind, repo)), [true, true, false, false]);
			// No merge identity is set, so the gate's own check answers nothing; the jobs' account may be an admin of the repository.
			for (const permission of ["write", "admin", "read", 403]) {
				const { asked, request } = permissionOf(permission);
				said.push([permission, await given.authorCanWrite("forgejo", { request, repo: "acme/loud", number: 12 })]);
				assert.ok(asked.some((path) => path.endsWith("/collaborators/author/permission")), "asked of the jobs' own account");
			}
		},
	});
	assert.deepEqual(said, [["write", true], ["admin", true], ["read", false], [403, null]], "a refusal is not known, never a yes");
});

test("projects: a valid file boot-loads into a top-level closure, arms the watcher, rides worker_started by count, and recordRun stamps the id", { skip }, async () => {
	const dir = tempDir("pi-projects-");
	try {
		const file = join(dir, "projects.json");
		writeFileSync(file, `${JSON.stringify({ version: 1, projects: [{ id: "shop", name: "Secret Shop Name", members: ["github:acme/web", "/srv/shop-tools"] }] })}\n`);
		const { captured, logs, recordRun, records } = await runStartWithRecords({ env: { PI_PROJECTS_FILE: file } });
		assert.equal(typeof captured.projects, "function", "a closure beside scopedLimits, at the TOP level (not in deps)");
		assert.deepEqual(captured.projects().map((p) => p.id), ["shop"]);
		assert.ok(logs.some((l) => l.event === "projects_watching" && l.path === file), "the live-edit watcher armed");
		const started = logs.find((l) => l.event === "worker_started");
		assert.equal(started.projectsFile, file);
		assert.equal(started.projects, 1, "the project count, never a name");
		assert.ok(!JSON.stringify(logs).includes("Secret Shop Name"), "a project's name is in no log line");
		// The id the pickup gate resolved rides in as `project`, and wins over the live ref.
		recordRun({ job: { id: "j1", name: "github", data: { kind: "github", repo: "acme/web" } }, result: { outcome: "completed" }, project: null });
		assert.equal(records.at(-1).project, null, "an explicit pickup-time null is kept, never re-resolved at record time");
		recordRun({ job: { id: "j2", name: "github", data: { kind: "github", repo: "acme/other" } }, result: { outcome: "completed" }, project: "shop" });
		assert.equal(records.at(-1).project, "shop", "the pickup-time id is what the record carries");
		// A record path that ends BEFORE the pickup gate passes no project, and resolves from the live ref.
		recordRun({ job: { id: "j3", name: "github", data: { kind: "github", repo: "acme/web" } }, result: { outcome: "policy" } });
		assert.equal(records.at(-1).project, "shop");
		recordRun({ job: { id: "j4", name: "local", data: { kind: "local", folder: "/srv/shop-tools/" } }, result: { outcome: "policy" } });
		assert.equal(records.at(-1).project, "shop", "a local job resolves by its resolved folder");
		recordRun({ job: { id: "j5", name: "gitlab", data: { kind: "gitlab", repo: "acme/web" } }, result: { outcome: "policy" } });
		assert.equal(records.at(-1).project, null, "another forge's acme/web is not a member");
		assert.ok(!JSON.stringify(records).includes("Secret Shop Name"), "and no record carries the name");
	} finally {
		rmSync(dir, { recursive: true, force: true });
	}
});

test("projects: unset means [] from the closure, no watcher, null in worker_started, and a null project in every record", { skip }, async () => {
	const { captured, logs, recordRun, records } = await runStartWithRecords({});
	assert.deepEqual(captured.projects(), []);
	assert.ok(!logs.some((l) => l.event === "projects_watching"), "no file, no watcher");
	const started = logs.find((l) => l.event === "worker_started");
	assert.equal(started.projectsFile, null);
	assert.equal(started.projects, 0);
	recordRun({ job: { id: "j1", name: "github", data: { kind: "github", repo: "acme/web" } }, result: { outcome: "completed" } });
	assert.equal(records.at(-1).project, null);
});

test("projects: an invalid file refuses BOOT fail-loud (configError), and an empty value too", { skip }, async () => {
	const dir = tempDir("pi-projects-");
	try {
		const file = join(dir, "projects.json");
		writeFileSync(file, JSON.stringify({ version: 1, projects: [{ id: "a", members: ["github:acme/web"] }, { id: "b", members: ["github:acme/web"] }] }));
		await assert.rejects(
			() => runStart({ env: { PI_PROJECTS_FILE: file } }),
			(e) => e.piDispatchConfig === true && /claimed by both "a" and "b"/.test(e.message),
		);
		await assert.rejects(
			() => runStart({ env: { PI_PROJECTS_FILE: "" } }),
			(e) => e.piDispatchConfig === true && /projects file does not exist/.test(e.message),
		);
	} finally {
		rmSync(dir, { recursive: true, force: true });
	}
});

// ── the allocation envelope (issue #504 part B) ──────────────────────────────────────────────────────────

/** Clear the default `alloc:*` keys of the test Valkey around a boot that reconciles against them. */
async function withCleanAlloc(fn) {
	const { makeRedisClient } = await import("../src/connection.mjs");
	const redis = makeRedisClient(VALKEY_URL);
	const clear = async () => {
		const keys = await redis.keys("alloc:*");
		if (keys.length > 0) await redis.del(...keys);
	};
	try {
		await clear();
		return await fn(redis);
	} finally {
		await clear();
		redis.disconnect();
	}
}

function envelopeBoot() {
	const { realpathSync } = process.getBuiltinModule("node:fs");
	const dir = realpathSync.native(tempDir("pi-envelope-boot-"));
	const projects = join(dir, "projects.json");
	writeFileSync(projects, JSON.stringify({ version: 1, projects: [{ id: "shop", members: ["github:acme/web"] }] }));
	const envelope = join(dir, "conf", "envelope.json");
	mkdirSync(join(dir, "conf"));
	writeFileSync(envelope, JSON.stringify({ version: 1, window: "week", totalUsd: "100", floorsUsd: { shop: "10" }, delegation: { enabled: true, writers: ["operator-session"], maxStepPct: 25, minIntervalHours: 24, maxPlanDays: 14 } }));
	const logsDir = join(dir, "logs");
	// VALKEY_URL named: the worker's own default is 6379, which is not the test Valkey, and this boot writes `alloc:*`.
	return { dir, envelope, logsDir, env: { VALKEY_URL, PI_PROJECTS_FILE: projects, PI_ENVELOPE_FILE: envelope, PI_MAX_COST_USD: "2", PI_LOGS_DIR: logsDir } };
}

test("envelope: a valid file boot-loads with its containment check, seeds the neutral split, arms the watcher and the host row field", { skip }, async () => {
	await withCleanAlloc(async (redis) => {
		const b = envelopeBoot();
		const { captured, logs } = await runStart({ env: b.env });
		const loaded = logs.find((l) => l.event === "envelope_loaded");
		assert.match(loaded.digest, /^[0-9a-f]{16}$/);
		assert.equal(loaded.delegation, true);
		assert.ok(logs.some((l) => l.event === "envelope_watching" && l.path === b.envelope), "the live-edit watcher armed");
		assert.equal(logs.find((l) => l.event === "worker_started").envelopeDigest, loaded.digest);
		assert.deepEqual(logs.find((l) => l.event === "allocation_reconciled"), { event: "allocation_reconciled", why: "boot", mismatch: false, digest: loaded.digest, applied: loaded.digest, host: logs[0].host, time: logs.find((l) => l.event === "allocation_reconciled").time });
		assert.equal(JSON.parse(await redis.get("alloc:plan")).writer, "default", "the neutral split is persisted");
		assert.equal(typeof captured.allocation.reconcile, "function");
		assert.equal(captured.allocation.current().digest, loaded.digest);
		const { readdirSync } = process.getBuiltinModule("node:fs");
		assert.equal(readdirSync(join(b.logsDir, "allocations")).length, 1, "the seed's row is in the audit file");
	});
});

test("envelope: unset means no envelope to narrow by, no watcher and no Valkey key; inside a job path refuses BOOT (#504)", { skip }, async () => {
	await withCleanAlloc(async (redis) => {
		const { captured, logs } = await runStart({ env: { VALKEY_URL } });
		assert.equal(captured.allocation.current(), null, "no envelope, nothing to narrow");
		assert.equal(typeof captured.allocation.fleetGoverned, "function", "each pickup still asks whether the fleet is governed");
		assert.ok(!logs.some((l) => l.event === "envelope_absent_fleet_governed"));
		assert.ok(!logs.some((l) => l.event === "envelope_watching"));
		assert.equal(logs.find((l) => l.event === "worker_started").envelopeDigest, null);
		assert.equal(await redis.exists("alloc:plan"), 0);
		const b = envelopeBoot();
		await assert.rejects(
			() => runStart({ env: { ...b.env, PI_DISPATCH_RUN_ROOTS: b.dir } }),
			(e) => e.piDispatchConfig === true && /lies inside a job path \(run-root /.test(e.message),
		);
		await assert.rejects(() => runStart({ env: { VALKEY_URL, PI_ENVELOPE_FILE: "" } }), (e) => e.piDispatchConfig === true && /envelope file does not exist/.test(e.message));
	});
});

test("reloadEnvelope keeps LAST-GOOD on a bad edit, swaps on a good one and says so once, and re-runs the containment check every time (#504)", { skip }, async () => {
	const b = envelopeBoot();
	const config = { envelopeFile: b.envelope, projectsFile: b.env.PI_PROJECTS_FILE };
	const projects = { current: [{ id: "shop", name: null, members: ["github:acme/web"] }] };
	const limits = { current: [] };
	const { envelopeDigest, loadEnvelope } = await import("../src/envelope.mjs");
	const first = loadEnvelope(config, { projects: projects.current, maxCostMicros: 2_000_000 });
	const ref = { current: first, digest: envelopeDigest(first) };
	const logs = [];
	const log = (event, fields) => logs.push({ event, fields });
	let changes = 0;
	let jobPaths = { cronFolders: [], runRoots: [], skillsDirs: [], globalPiDir: null };
	const ctx = { projects, limits, maxCostMicros: () => 2_000_000, jobPaths: () => jobPaths, onChange: () => changes++ };
	// A bad edit: the last good envelope stands, the reason is logged.
	writeFileSync(b.envelope, "{ broken");
	mod.reloadEnvelope(config, ref, log, ctx);
	assert.equal(ref.current, first, "the SAME object: last-good untouched");
	assert.equal(logs.at(-1).event, "envelope_reload_invalid");
	// A good edit swaps, logs the digest and asks for the re-base once.
	writeFileSync(b.envelope, JSON.stringify({ version: 1, window: "week", totalUsd: "80", floorsUsd: { shop: "10" } }));
	mod.reloadEnvelope(config, ref, log, ctx);
	assert.equal(ref.current.totalMicros, 80_000_000);
	assert.equal(logs.at(-1).event, "envelope_reloaded");
	assert.equal(logs.at(-1).fields.digest, ref.digest);
	assert.equal(changes, 1);
	mod.reloadEnvelope(config, ref, log, ctx);
	assert.equal(changes, 1, "the same file again changes nothing and asks nothing");
	// The containment check runs WITH every reload: a job path that now holds the file keeps the last good envelope,
	// even though the edit itself parses.
	const before = ref.current;
	jobPaths = { cronFolders: [b.dir], runRoots: [], skillsDirs: [], globalPiDir: null };
	writeFileSync(b.envelope, JSON.stringify({ version: 1, window: "week", totalUsd: "999", floorsUsd: { shop: "10" } }));
	mod.reloadEnvelope(config, ref, log, ctx);
	assert.equal(ref.current, before, "a file a job could have written is never adopted");
	assert.equal(logs.at(-1).event, "envelope_reload_invalid");
	assert.match(logs.at(-1).fields.reason, /lies inside a job path \(cron-folder /);
	assert.equal(changes, 1);
});

test("the envelope reloads with the projects pair: a projects edit that commits re-judges it from disk, in either save order (#504)", { skip }, async () => {
	const b = envelopeBoot();
	const config = { envelopeFile: b.envelope, projectsFile: b.env.PI_PROJECTS_FILE, scopedLimitsFile: null };
	const projects = { current: [{ id: "shop", name: null, members: ["github:acme/web"] }] };
	const limits = { current: [] };
	const { envelopeDigest, loadEnvelope } = await import("../src/envelope.mjs");
	const first = loadEnvelope(config, { projects: projects.current, maxCostMicros: 2_000_000 });
	const ref = { current: first, digest: envelopeDigest(first) };
	const logs = [];
	const log = (event, fields) => logs.push({ event, fields });
	const ctx = { projects, limits, maxCostMicros: () => 2_000_000, jobPaths: () => ({ cronFolders: [], runRoots: [], skillsDirs: [], globalPiDir: null }) };
	const pair = mod.makeProjectPair(limits, projects);
	pair.afterCommit = () => mod.reloadEnvelope(config, ref, log, ctx);
	// The envelope saved FIRST with a floor for a project projects.json does not have yet: kept out.
	writeFileSync(b.envelope, JSON.stringify({ version: 1, window: "week", totalUsd: "100", floorsUsd: { shop: "10", tools: "5" } }));
	mod.reloadEnvelope(config, ref, log, ctx);
	assert.equal(ref.current, first);
	// Then projects.json gains the project: its commit re-judges the envelope from disk, which now applies.
	writeFileSync(b.env.PI_PROJECTS_FILE, JSON.stringify({ version: 1, projects: [{ id: "shop", members: ["github:acme/web"] }, { id: "tools", members: ["github:acme/tools"] }] }));
	mod.reloadProjects(config, projects, log, pair);
	assert.deepEqual(Object.keys(ref.current.floors).sort(), ["_other", "shop", "tools"]);
	assert.ok(logs.some((l) => l.event === "envelope_reloaded"));
});

test("reloadProjects keeps LAST-GOOD on a bad edit and hot-swaps on a good one, naming no project name", { skip }, async () => {
	const dir = tempDir("pi-projects-");
	try {
		const file = join(dir, "projects.json");
		const config = { projectsFile: file };
		const good = [{ id: "shop", name: null, members: ["github:acme/web"] }];
		const ref = { current: good };
		const logs = [];
		const log = (event, fields) => logs.push({ event, fields });
		// An unquoted name, so the JSON parser's own message would quote it.
		writeFileSync(file, '{ "version": 1, "projects": [ { "id": "x", "name": Private Name } ] }');
		mod.reloadProjects(config, ref, log);
		assert.equal(ref.current, good, "the SAME array object: last-good untouched");
		assert.equal(logs[0].event, "projects_reload_invalid");
		assert.ok(!JSON.stringify(logs).includes("Private"), "the reason never quotes file text that may be a name");
		writeFileSync(file, JSON.stringify({ version: 1, projects: [{ id: "web", members: ["forgejo:acme/web"] }] }));
		mod.reloadProjects(config, ref, log);
		assert.deepEqual(ref.current.map((p) => p.id), ["web"], "a good edit swaps the ref");
		assert.deepEqual(logs[1], { event: "projects_reloaded", fields: { count: 1 } });
	} finally {
		rmSync(dir, { recursive: true, force: true });
	}
});

test("issue #499 part B: a project row whose id is not in projects.json refuses BOOT, naming the row and the id", { skip }, async () => {
	const dir = tempDir("pi-projects-");
	try {
		const limits = join(dir, "scoped-limits.json");
		const projects = join(dir, "projects.json");
		writeFileSync(limits, JSON.stringify({ version: 2, limits: [{ scope: "acme/web", day: 1 }, { scope: "project:shop", day: 2 }] }));
		// No projects file at all: every project row dangles.
		await assert.rejects(
			() => runStart({ env: { PI_SCOPED_LIMITS_FILE: limits } }),
			(e) => e.piDispatchConfig === true && /index 1 \("project:shop"\)/.test(e.message) && /not in the projects file/.test(e.message),
		);
		writeFileSync(projects, JSON.stringify({ version: 1, projects: [{ id: "other", name: "Private Name", members: ["github:acme/web"] }] }));
		await assert.rejects(
			() => runStart({ env: { PI_SCOPED_LIMITS_FILE: limits, PI_PROJECTS_FILE: projects } }),
			(e) => e.piDispatchConfig === true && /project:shop/.test(e.message) && !/Private Name/.test(e.message),
		);
		writeFileSync(projects, JSON.stringify({ version: 1, projects: [{ id: "shop", members: ["github:acme/web"] }] }));
		const { captured } = await runStart({ env: { PI_SCOPED_LIMITS_FILE: limits, PI_PROJECTS_FILE: projects } });
		assert.deepEqual(captured.scopedLimits().map((l) => l.scope), ["acme/web", "project:shop"], "a row naming a project boots");
	} finally {
		rmSync(dir, { recursive: true, force: true });
	}
});

test("issue #499 part B: a live reload of EITHER file is judged as a pair: a dangling row keeps last-good, a correct pair applies in either save order", { skip }, async () => {
	const dir = tempDir("pi-projects-");
	try {
		const limitsFile = join(dir, "scoped-limits.json");
		const projectsFile = join(dir, "projects.json");
		const config = { scopedLimitsFile: limitsFile, projectsFile };
		writeFileSync(limitsFile, JSON.stringify({ version: 1, limits: [{ scope: "acme/web", day: 3 }] }));
		writeFileSync(projectsFile, JSON.stringify({ version: 1, projects: [{ id: "shop", members: ["github:acme/web"] }] }));
		const limits = { current: [{ scope: "acme/web", day: 3, week: null, month: null, concurrent: null }] };
		const projects = { current: [{ id: "shop", name: null, members: ["github:acme/web"] }] };
		const pair = mod.makeProjectPair(limits, projects);
		const logs = [];
		const log = (event, fields) => logs.push({ event, fields });

		// 1. The limits file gains a row for a project not defined anywhere: kept out, last-good stays, both files named.
		writeFileSync(limitsFile, JSON.stringify({ version: 2, limits: [{ scope: "project:tools", day: 2 }] }));
		const lastLimits = limits.current;
		mod.reloadScopedLimits(config, limits, log, null, pair);
		assert.equal(limits.current, lastLimits, "the SAME array object: last-good untouched");
		assert.equal(logs.at(-1).event, "scoped_limits_reload_invalid");
		assert.match(logs.at(-1).fields.reason, /index 0 \("project:tools"\)/);
		assert.ok(logs.at(-1).fields.reason.includes(limitsFile) && logs.at(-1).fields.reason.includes(projectsFile), "both files are named");

		// 2. The projects file then defines it: the projects reload sees the limits file on disk agree, and takes both.
		writeFileSync(projectsFile, JSON.stringify({ version: 1, projects: [{ id: "shop", members: ["github:acme/web"] }, { id: "tools", members: ["/srv/tools"] }] }));
		mod.reloadProjects(config, projects, log, pair);
		assert.deepEqual(projects.current.map((p) => p.id), ["shop", "tools"]);
		assert.deepEqual(limits.current.map((l) => l.scope), ["project:tools"], "the limits edit saved first applied with its project");
		assert.deepEqual(logs.slice(-2).map((l) => l.event), ["projects_reloaded", "scoped_limits_reloaded"]);

		// 3. A projects edit that drops a project a row still names (on disk too): kept out, last-good stays, and the
		//    message names the scoped-limits file, where the index is.
		writeFileSync(projectsFile, JSON.stringify({ version: 1, projects: [{ id: "shop", members: ["github:acme/web"] }] }));
		const lastProjects = projects.current;
		mod.reloadProjects(config, projects, log, pair);
		assert.equal(projects.current, lastProjects);
		assert.equal(logs.at(-1).event, "projects_reload_invalid");
		assert.match(logs.at(-1).fields.reason, /project:tools/);
		assert.ok(logs.at(-1).fields.reason.includes(limitsFile));

		// 4. The row is removed: the limits reload sees projects.json on disk agree, and takes both.
		writeFileSync(limitsFile, JSON.stringify({ version: 1, limits: [{ scope: "acme/web", day: 4 }] }));
		mod.reloadScopedLimits(config, limits, log, null, pair);
		assert.deepEqual(limits.current.map((l) => l.scope), ["acme/web"]);
		assert.deepEqual(projects.current.map((p) => p.id), ["shop"], "the projects edit kept out in step 3 applied with the row's removal");

		// 5. With the other file mid-edit (not loading), a side that agrees with the other's LIVE list still applies.
		writeFileSync(projectsFile, "{ broken");
		writeFileSync(limitsFile, JSON.stringify({ version: 2, limits: [{ scope: "project:shop", day: 1 }] }));
		mod.reloadScopedLimits(config, limits, log, null, pair);
		assert.deepEqual(limits.current.map((l) => l.scope), ["project:shop"]);
		assert.deepEqual(projects.current.map((p) => p.id), ["shop"]);
	} finally {
		rmSync(dir, { recursive: true, force: true });
	}
});

// The worker half of the admin's `pending` wording (admin read-model.test pins the other half): an edit of an unrelated
// row while projects.json on disk lacks a project a row names is taken LIVE, judged against the live projects, which
// still define it because the projects edit that dropped it was kept out.
for (const variant of ["projects.json drops shop", "projects.json missing", "projects.json mid-edit"]) {
	test(`issue #499 part B: an unrelated limits edit goes live while a dangling-on-disk row is still defined live (${variant})`, { skip }, async () => {
		const dir = tempDir("pi-projects-");
		try {
			const limitsFile = join(dir, "scoped-limits.json");
			const projectsFile = join(dir, "projects.json");
			const config = { scopedLimitsFile: limitsFile, projectsFile };
			writeFileSync(limitsFile, JSON.stringify({ version: 2, limits: [{ scope: "acme/web", day: 3 }, { scope: "project:shop", day: 2 }] }));
			writeFileSync(projectsFile, JSON.stringify({ version: 1, projects: [{ id: "shop", members: ["github:acme/web"] }] }));
			const limits = { current: [{ scope: "acme/web", day: 3, week: null, month: null, concurrent: null, dayUsd: null, weekUsd: null, monthUsd: null }, { scope: "project:shop", day: 2, week: null, month: null, concurrent: null, dayUsd: null, weekUsd: null, monthUsd: null }] };
			const projects = { current: [{ id: "shop", name: null, members: ["github:acme/web"] }] };
			const pair = mod.makeProjectPair(limits, projects);
			const logs = [];
			const log = (event, fields) => logs.push({ event, fields });
			if (variant === "projects.json drops shop") writeFileSync(projectsFile, JSON.stringify({ version: 1, projects: [] }));
			if (variant === "projects.json missing") rmSync(projectsFile);
			if (variant === "projects.json mid-edit") writeFileSync(projectsFile, '{ "version": 1, "proj');
			mod.reloadProjects(config, projects, log, pair);
			assert.equal(logs.at(-1).event, "projects_reload_invalid");
			assert.deepEqual(projects.current.map((p) => p.id), ["shop"], "the live projects keep shop");
			writeFileSync(limitsFile, JSON.stringify({ version: 2, limits: [{ scope: "acme/web", day: 4 }, { scope: "project:shop", day: 2 }] }));
			mod.reloadScopedLimits(config, limits, log, null, pair);
			assert.equal(logs.at(-1).event, "scoped_limits_reloaded");
			assert.equal(limits.current.find((r) => r.scope === "acme/web").day, 4, "the edit is live");
		} finally {
			rmSync(dir, { recursive: true, force: true });
		}
	});
}

for (const order of ["limits first", "projects first"]) {
	test(`issue #499 part B: a dollar row committed by EITHER file's reload is warned on when there is no per-job cap (${order})`, { skip }, async () => {
		const dir = tempDir("pi-projects-");
		try {
			const limitsFile = join(dir, "scoped-limits.json");
			const projectsFile = join(dir, "projects.json");
			const config = { scopedLimitsFile: limitsFile, projectsFile };
			writeFileSync(limitsFile, JSON.stringify({ version: 2, limits: [] }));
			writeFileSync(projectsFile, JSON.stringify({ version: 1, projects: [{ id: "shop", members: ["github:acme/web"] }] }));
			const limits = { current: [] };
			const projects = { current: [{ id: "shop", name: null, members: ["github:acme/web"] }] };
			const noCap = () => null;
			const pair = mod.makeProjectPair(limits, projects, noCap);
			const logs = [];
			const log = (event, fields) => logs.push({ event, fields });
			const saveLimits = () => {
				writeFileSync(limitsFile, JSON.stringify({ version: 2, limits: [{ scope: "project:tools", dayUsd: "5" }] }));
				mod.reloadScopedLimits(config, limits, log, noCap, pair);
			};
			const saveProjects = () => {
				writeFileSync(projectsFile, JSON.stringify({ version: 1, projects: [{ id: "shop", members: ["github:acme/web"] }, { id: "tools", members: ["/srv/tools"] }] }));
				mod.reloadProjects(config, projects, log, pair);
			};
			if (order === "limits first") (saveLimits(), saveProjects());
			else (saveProjects(), saveLimits());
			assert.deepEqual(limits.current.map((l) => l.scope), ["project:tools"]);
			assert.deepEqual(logs.find((l) => l.event === "scoped_limits_dollar_rows_without_cap")?.fields, { rows: [{ index: 0, kind: "project" }] });
		} finally {
			rmSync(dir, { recursive: true, force: true });
		}
	});
}

for (const order of ["limits first", "projects first"]) {
	test(`issue #499 part B: renaming a project in both files (shop to store) ends on the new pair, ${order}`, { skip }, async () => {
		const dir = tempDir("pi-projects-");
		try {
			const limitsFile = join(dir, "scoped-limits.json");
			const projectsFile = join(dir, "projects.json");
			const config = { scopedLimitsFile: limitsFile, projectsFile };
			writeFileSync(limitsFile, JSON.stringify({ version: 2, limits: [{ scope: "project:shop", day: 2 }] }));
			writeFileSync(projectsFile, JSON.stringify({ version: 1, projects: [{ id: "shop", members: ["github:acme/web"] }] }));
			const limits = { current: [{ scope: "project:shop", day: 2, week: null, month: null, concurrent: null, dayUsd: null, weekUsd: null, monthUsd: null }] };
			const projects = { current: [{ id: "shop", name: null, members: ["github:acme/web"] }] };
			const pair = mod.makeProjectPair(limits, projects);
			const logs = [];
			const log = (event, fields) => logs.push({ event, fields });
			const saveLimits = () => {
				writeFileSync(limitsFile, JSON.stringify({ version: 2, limits: [{ scope: "project:store", day: 2 }] }));
				mod.reloadScopedLimits(config, limits, log, null, pair);
			};
			const saveProjects = () => {
				writeFileSync(projectsFile, JSON.stringify({ version: 1, projects: [{ id: "store", members: ["github:acme/web"] }] }));
				mod.reloadProjects(config, projects, log, pair);
			};
			if (order === "limits first") {
				saveLimits();
				assert.deepEqual(limits.current.map((l) => l.scope), ["project:shop"], "half a rename is kept out");
				saveProjects();
			} else {
				saveProjects();
				assert.deepEqual(projects.current.map((p) => p.id), ["shop"], "half a rename is kept out");
				saveLimits();
			}
			assert.deepEqual(projects.current.map((p) => p.id), ["store"]);
			assert.deepEqual(limits.current.map((l) => l.scope), ["project:store"]);
		} finally {
			rmSync(dir, { recursive: true, force: true });
		}
	});
}

test("reloadScopedLimits keeps LAST-GOOD on a bad edit and hot-swaps on a good one", { skip }, async () => {
	const dir = tempDir("pi-sl-");
	try {
		const file = join(dir, "scoped-limits.json");
		const config = { scopedLimitsFile: file };
		const good = [{ scope: "acme/web", day: 3, week: null, month: null, concurrent: null }];
		const ref = { current: good };
		const logs = [];
		const log = (event, fields) => logs.push({ event, fields });

		writeFileSync(file, "{ not json");
		mod.reloadScopedLimits(config, ref, log);
		assert.equal(ref.current, good, "the SAME array object -- last-good untouched, not merely equal");
		assert.equal(logs[0].event, "scoped_limits_reload_invalid");

		writeFileSync(file, JSON.stringify({ version: 1, limits: [{ scope: "acme/web", day: 9 }] }));
		mod.reloadScopedLimits(config, ref, log);
		assert.equal(ref.current[0].day, 9, "a good edit swaps the ref");
		assert.deepEqual(logs[1], { event: "scoped_limits_reloaded", fields: { count: 1 } });
	} finally {
		rmSync(dir, { recursive: true, force: true });
	}
});

test("boot: a dollar row with no per-job cap WARNS, and an overlay-only maxCostUsd silences it; the watcher gets the merged cap thunk (PR #549's review)", { skip }, async () => {
	const dir = tempDir("pi-sl-usd-");
	try {
		const file = join(dir, "scoped-limits.json");
		const settingsFile = join(dir, "settings.json");
		writeFileSync(file, `${JSON.stringify({ version: 2, limits: [{ scope: "acme/web", dayUsd: "5" }] })}\n`);
		const armed = [];
		const watchScopedLimits = (...args) => (armed.push(args), { close() {} });
		const bare = await runStart({ env: { PI_SCOPED_LIMITS_FILE: file, PI_SETTINGS_FILE: settingsFile }, watchScopedLimits });
		assert.deepEqual(bare.logs.find((l) => l.event === "scoped_limits_dollar_rows_without_cap")?.rows, [{ index: 0, kind: "scope" }], "no cap anywhere: the boot warning");
		const thunk = armed[0][4];
		assert.equal(typeof thunk, "function", "the watcher receives the cap thunk");
		assert.equal(thunk(), null, "no cap yet");
		// The reload path the watcher drives: a no-cap dollar row warns.
		const reloadLogs = [];
		mod.reloadScopedLimits({ scopedLimitsFile: file }, { current: [] }, (event, fields) => reloadLogs.push({ event, fields }), thunk);
		assert.ok(reloadLogs.some((l) => l.event === "scoped_limits_dollar_rows_without_cap"), "the reload warns");
		// An OVERLAY-only cap: the thunk reads it (merged, not env only), and the boot warning is silent.
		writeFileSync(settingsFile, JSON.stringify({ maxCostUsd: "2" }));
		assert.equal(thunk(), "2", "the thunk re-reads the merged settings");
		armed.length = 0;
		const capped = await runStart({ env: { PI_SCOPED_LIMITS_FILE: file, PI_SETTINGS_FILE: settingsFile }, watchScopedLimits });
		assert.ok(!capped.logs.some((l) => l.event === "scoped_limits_dollar_rows_without_cap"), "the overlay's cap silences the boot warning");
		assert.equal(armed[0][4](), "2");
	} finally {
		rmSync(dir, { recursive: true, force: true });
	}
});

test("reloadScopedLimits WARNS (never refuses) on a dollar row when the deployment has no per-job cap (PR #549's review)", { skip }, async () => {
	const dir = tempDir("pi-sl-");
	try {
		const file = join(dir, "scoped-limits.json");
		const config = { scopedLimitsFile: file };
		const ref = { current: [] };
		const logs = [];
		const log = (event, fields) => logs.push({ event, fields });
		writeFileSync(file, JSON.stringify({ version: 2, limits: [{ scope: "/srv/secret-path", day: 2 }, { scope: "/srv/secret-path2", dayUsd: "5" }, { scope: "model:openai/gpt-x", weekUsd: "9" }] }));
		mod.reloadScopedLimits(config, ref, log, () => null);
		assert.equal(ref.current.length, 3, "loaded, not refused");
		assert.deepEqual(logs[1], { event: "scoped_limits_dollar_rows_without_cap", fields: { rows: [{ index: 1, kind: "scope" }, { index: 2, kind: "model" }] } });
		assert.ok(!JSON.stringify(logs).includes("secret-path"), "never a scope string");
		logs.length = 0;
		mod.reloadScopedLimits(config, ref, log, () => "2");
		assert.deepEqual(logs.map((l) => l.event), ["scoped_limits_reloaded"], "a per-job cap: no warning");
		logs.length = 0;
		mod.warnDollarRowsWithoutCap(ref.current, undefined, log);
		assert.equal(logs[0].event, "scoped_limits_dollar_rows_without_cap", "the boot call, same rule");
	} finally {
		rmSync(dir, { recursive: true, force: true });
	}
});

// ── model endpoints wiring (issue #503) ─────────────────────────────────────────────────────────────

const ENDPOINTS_FILE = (slots = 2) => `${JSON.stringify({ version: 1, endpoints: [{ id: "mac-ollama", host: "host.docker.internal", port: 11434, slots, keyless: true }] })}\n`;

test("model endpoints: a declared file boot-loads into the per-pickup closure, arms its watcher, and rides worker_started", { skip }, async () => {
	const dir = tempDir("pi-me-");
	try {
		const file = join(dir, "model-endpoints.json");
		writeFileSync(file, ENDPOINTS_FILE());
		const { captured, logs } = await runStart({ env: { PI_MODEL_ENDPOINTS_FILE: file } });
		assert.equal(typeof captured.modelEndpoints, "function");
		assert.deepEqual(captured.modelEndpoints().map((e) => [e.id, e.slots]), [["mac-ollama", 2]]);
		assert.equal(typeof captured.overlayModels, "function", "the overlay models.json is read per pickup too");
		assert.equal(captured.endpointLease, null, "no declared worker name: the in-process bound only, a named residual");
		assert.ok(logs.some((l) => l.event === "model_endpoints_watching" && l.path === file), "the live-edit watcher armed");
		assert.equal(logs.find((l) => l.event === "worker_started").modelEndpoints, 1);
	} finally {
		rmSync(dir, { recursive: true, force: true });
	}
});

test("model endpoints: no file means [] from the closure, no watcher, and 0 in worker_started", { skip }, async () => {
	const { captured, logs } = await runStart({});
	assert.deepEqual(captured.modelEndpoints(), []);
	assert.ok(!logs.some((l) => l.event === "model_endpoints_watching"), "no file, no watcher");
	assert.equal(logs.find((l) => l.event === "worker_started").modelEndpoints, 0);
});

test("model endpoints: an invalid file refuses BOOT fail-loud (configError)", { skip }, async () => {
	const dir = tempDir("pi-me-");
	try {
		const file = join(dir, "model-endpoints.json");
		writeFileSync(file, ENDPOINTS_FILE(0));
		await assert.rejects(
			() => runStart({ env: { PI_MODEL_ENDPOINTS_FILE: file } }),
			(e) => e.piDispatchConfig === true && /slots must be an integer from 1 to 64/.test(e.message),
		);
	} finally {
		rmSync(dir, { recursive: true, force: true });
	}
});

test("model endpoints: a declared worker name arms the fleet lease and sweeps this host's slot:m: claims at boot", { skip }, async () => {
	const dir = tempDir("pi-me-");
	try {
		const file = join(dir, "model-endpoints.json");
		writeFileSync(file, `${JSON.stringify({ version: 1, endpoints: [{ id: "mac-ollama", host: "host.docker.internal", port: 11434, slots: 2 }, { id: "gpu-box", host: "gpu.lan", port: 8000, slots: 4 }] })}\n`);
		const swept = [];
		const { captured } = await runStart({
			env: { PI_WORKER_NAME: "host-a1", VALKEY_URL, PI_MODEL_ENDPOINTS_FILE: file },
			makeAuth: async () => ({ mintToken: async () => "tok", selfId: 1, source: "gh" }),
			makeHost: () => fakeHost(),
			makeReaper: () => async () => ({ reaped: true }),
			makeScopeClaimSweeper: () => async () => ({ swept: 0, skipped: false }),
			makeClaimSweeper: (args) => async (opts) => (swept.push({ workerName: args.workerName, key: args.keyFor("h", 0), rows: args.rows, event: args.event, ...opts }), { swept: 0, skipped: false }),
		});
		assert.equal(typeof captured.endpointLease?.acquire, "function");
		const { hash16 } = await import("../src/fleet-lease.mjs");
		assert.deepEqual(swept, [{ workerName: "host-a1", key: "slot:m:h:0", rows: [{ hash: hash16("gpu-box"), count: 64 }], event: "endpoint_claims", reaped: true }], "every index up to the parse ceiling, since slots can be lowered live; a host alias takes no fleet claim, so it has none to sweep");
	} finally {
		rmSync(dir, { recursive: true, force: true });
	}
});

test("reloadModelEndpoints keeps LAST-GOOD on a bad edit and hot-swaps on a good one", { skip }, async () => {
	const dir = tempDir("pi-me-");
	try {
		const file = join(dir, "model-endpoints.json");
		const config = { modelEndpointsFile: file };
		const good = [{ id: "mac-ollama", host: "host.docker.internal", port: 11434, slots: 2, keyless: true }];
		const ref = { current: good };
		const logs = [];
		const log = (event, fields) => logs.push({ event, fields });
		writeFileSync(file, "{ not json");
		mod.reloadModelEndpoints(config, ref, log);
		assert.equal(ref.current, good, "the SAME array: last-good untouched");
		assert.equal(logs[0].event, "model_endpoints_reload_invalid");
		writeFileSync(file, ENDPOINTS_FILE(5));
		mod.reloadModelEndpoints(config, ref, log);
		assert.equal(ref.current[0].slots, 5, "a slots edit applies to the next pickup");
		assert.deepEqual(logs[1], { event: "model_endpoints_reloaded", fields: { count: 1 } });
	} finally {
		rmSync(dir, { recursive: true, force: true });
	}
});

test("reloadPrivateEndpoints keeps LAST-GOOD on a bad edit or one that names a model endpoint's server, and both reloads refuse the overlap (#918)", { skip }, async () => {
	const dir = tempDir("pi-pe-");
	const file = join(dir, "private-endpoints.json");
	const config = { privateEndpointsFile: file };
	const good = [{ id: "dev-board", host: "10.0.5.20", port: 22, slots: 1 }];
	const ref = { current: good };
	const modelRef = { current: [{ id: "mac-ollama", host: "host.docker.internal", port: 11434, slots: 2, keyless: true }] };
	const logs = [];
	const log = (event, fields) => logs.push({ event, fields });
	writeFileSync(file, "{ not json");
	mod.reloadPrivateEndpoints(config, ref, log, modelRef);
	assert.equal(ref.current, good, "the SAME array: last-good untouched");
	assert.equal(logs.at(-1).event, "private_endpoints_reload_invalid");
	writeFileSync(file, JSON.stringify({ version: 1, endpoints: [{ id: "lab", host: "host.docker.internal", port: 11434 }] }));
	mod.reloadPrivateEndpoints(config, ref, log, modelRef);
	assert.equal(ref.current, good, "a private endpoint on a model endpoint's server would not be private");
	assert.match(logs.at(-1).fields.reason, /model-endpoints and private-endpoints disagree/);
	writeFileSync(file, JSON.stringify({ version: 1, endpoints: [{ id: "dev-board", host: "10.0.5.20", port: 22, slots: 3 }] }));
	mod.reloadPrivateEndpoints(config, ref, log, modelRef);
	assert.equal(ref.current[0].slots, 3, "a slots edit applies to the next pickup");
	assert.deepEqual(logs.at(-1), { event: "private_endpoints_reloaded", fields: { count: 1 } });
	// And the model endpoints' reload refuses an edit that names a private endpoint's id.
	const modelFile = join(dir, "model-endpoints.json");
	writeFileSync(modelFile, JSON.stringify({ version: 1, endpoints: [{ id: "dev-board", host: "10.9.9.9", port: 11434, slots: 1 }] }));
	const before = modelRef.current;
	mod.reloadModelEndpoints({ modelEndpointsFile: modelFile }, modelRef, log, ref);
	assert.equal(modelRef.current, before);
	assert.equal(logs.at(-1).event, "model_endpoints_reload_invalid");
});

// ── live-edit watcher lifecycle (issue #295) ────────────────────────────────────────────────────────

test("the live-edit watchers are CLOSED with the worker that armed them", { skip }, async () => {
	// THE DEFECT THIS PINS. `watch(dir, cb).unref?.()` retained nothing, so no code path could close the
	// FSWatcher and `extraClosers` never carried one: the watch outlived its boot, and the debounce it later
	// fired logged through THAT boot's `log` -- that boot's injected `write`, stamped with that boot's host.
	// Every boot in this file writes into one never-reset `bootLines`, so a dead worker's line landed inside
	// a LATER test's window under a host that had shut down two tests earlier, and CI reported
	// `scoped_limits_reload_invalid` carrying `runnervmejwal` inside the test that asserts `host-a1`.
	//
	// The negative half below is only worth what its arming half is worth, so both are asserted. A plain
	// write is also the right provocation: it passes the basename filter on both platforms this runs on,
	// where removing the DIRECTORY does not -- Linux names the file in that event and macOS names the
	// directory, which is why every leak here was reachable in CI and unreachable on a laptop.
	const dir = tempDir("pi-watch-close-");
	try {
		const triggersPath = join(dir, "triggers.json");
		const pausePath = join(dir, "pause-windows.json");
		const limitsPath = join(dir, "scoped-limits.json");
		const projectsPath = join(dir, "projects.json");
		writeFileSync(triggersPath, JSON.stringify({ triggers: [] }));
		writeFileSync(pausePath, JSON.stringify({ windows: [] }));
		writeFileSync(limitsPath, JSON.stringify({ version: 1, limits: [] }));
		writeFileSync(projectsPath, JSON.stringify({ version: 1, projects: [] }));

		const { captured, logs } = await runStart({
			env: { VALKEY_URL, PI_TRIGGERS_FILE: triggersPath, PI_PAUSE_WINDOWS_FILE: pausePath, PI_SCOPED_LIMITS_FILE: limitsPath, PI_PROJECTS_FILE: projectsPath },
			makeAuth: async () => ({ mintToken: async () => "tok", selfId: 1, source: "gh" }),
			makeHost: () => fakeHost(),
		});

		// Armed, or the silence below proves nothing. `PI_PAUSE_WINDOWS_FILE` reaches `startWorker` from no
		// other test in this repo, so this is also the only place its watcher is exercised at all.
		for (const event of ["triggers_watching", "pause_windows_watching", "scoped_limits_watching", "projects_watching"]) {
			assert.ok(logs.some((l) => l.event === event), `${event}: the canary must ARM the watch it claims to close`);
		}
		// The runtime queue, the registry, one closer per armed watch, and the retention sweep. Not `>=`:
		// the count IS the claim. Before issue #295 this was 2 -- the watches were never registered at all,
		// so an eye passing over `extraClosers` looking for a broken `close()` would have found nothing
		// wrong. It became 6 with issue #292's periodic sweep, registered on #295's own finding that
		// UNREF'D IS NOT CLEANED UP: that handle holds an `rmSync`, and the shut-down canary below waits
		// 600ms, so a leaked DAILY timer would be invisible here and real in production.
		// 7 since issue #499's projects watch, registered by the same rule; 8 since issue #712's doctor runs; one more since
		// issue #978's sandbox follow-up passes, which hold deletion work too; and one more since issue #942's artifacts
		// channel, a subscription like the history reader's that must not outlive the worker.
		assert.equal(armedClosers(captured), 41 + await sandboxControlClosers(captured), "this machine's sign-ins to an agent of its jobs (issue #1870) + the machine's own look for a task that looks the same (issue #1698) + how long each task is worked on (issue #1699) + what keeps the machines' own passwords in Valkey (issue #1762) + how full an agent of this machine is (issue #1778) + its trials (issue #1843) + pi's own look at the goals and the look at how they stand (issue #1674) + the look at the parts of the projects (issue #1668) + what asks again for the fact that a run ended here (issue #1651) + the week's closer (issue #1572) + the hold for one fault (issue #1580) + runtimeQueue + registry + the look at main after a merge (issue #1581) + the finished jobs' sweep (issue #1594) + the egress refusals' reader (issue #1416) + history reader + artifacts channel + the receipt poster (issue #1522) + the skill asks (issue #1355) + a project's view files (issue #1328) + the new task asks and the folders' tasks and their channel (issue #1358) + watch recovery drainer + answer draft drainer + the health measurer (issue #1316) + the daily look at what answers rest on and the notes a resident proposes (issue #1317) + the updates reconcile + one closer per armed watch + the sandbox follow-ups + the retention sweep + the doctor runs + the resident supervisor (issue #1136) + the disk keeping (issue #1422) + the files a person gave a task (issue #1895)");

		// `runStart` has already drained every closer. An operator edit now reaches a worker that is gone.
		const before = bootLines.length;
		writeFileSync(triggersPath, `${JSON.stringify({ triggers: [] })}\n`);
		writeFileSync(pausePath, `${JSON.stringify({ windows: [{ scope: "acme/web", from: "01:00", to: "02:00" }] })}\n`);
		writeFileSync(limitsPath, `${JSON.stringify({ version: 1, limits: [{ scope: "acme/web", day: 3 }] })}\n`);
		writeFileSync(projectsPath, `${JSON.stringify({ version: 1, projects: [{ id: "shop", members: ["github:acme/web"] }] })}\n`);
		await new Promise((resolve) => setTimeout(resolve, 600));

		assert.deepEqual(
			parseLines(bootLines.slice(before)),
			[],
			"a shut-down worker must write NOTHING once its closers have run: whatever lands here would land in a later test's window carrying THIS worker's host. The watches are the expected culprit, not the only possible one -- read the event name before assuming which closer leaked",
		);
	} finally {
		rmSync(dir, { recursive: true, force: true });
	}
});

test("a watch closer closes once, cancels the debounce it armed, silences a reload already in flight, and never throws", { skip }, async () => {
	// The properties the shutdown rests on, none of which a real `fs.watch` can pin without racing the
	// filesystem -- which is why the closer is exported apart from its watchers, `reloadScopedLimits`'s own
	// reasoning applied to the other half of the same three functions.
	let closes = 0;
	let fired = 0;
	const handles = {
		watcher: {
			close() {
				closes += 1;
				throw new Error("a platform whose close fails");
			},
		},
		timer: setTimeout(() => (fired += 1), 20),
		closed: false,
	};
	const emitted = [];
	const closer = mod.makeWatchCloser(handles, (event, fields) => emitted.push({ event, fields }));

	// A reload that has ALREADY started cannot be recalled: `reloadSchedules` is async and awaits Valkey, so
	// the close can land mid-flight. What is gated is what it can still SAY, because a line written then
	// carries the host of a worker that has stopped.
	closer.reloadLog("schedules_reloaded", { installed: 1 });
	assert.deepEqual(emitted, [{ event: "schedules_reloaded", fields: { installed: 1 } }], "before close a reload logs normally");

	// MUST NOT THROW: `index.mjs` wraps each closer in `Promise.resolve(c?.close?.()).catch(...)`, which does
	// not catch a SYNCHRONOUS throw -- one escapes the `.map()` callback, rejects the whole shutdown and
	// skips the `process.exit(0)` after it, stranding every closer that had not run yet.
	assert.doesNotThrow(() => closer.close());
	assert.doesNotThrow(() => closer.close(), "a second close is a no-op, not a second throw");
	// Idempotence is the NULLING, not an early return: the second close finds no watcher to close. That is
	// the assertion below, and it is what a guard with nothing behind it would have hidden.
	assert.equal(closes, 1, "the watcher is closed exactly once -- an unclosed one outlives the worker that armed it");

	closer.reloadLog("schedules_reload_failed", { reason: "Connection is closed." });
	assert.equal(emitted.length, 1, "after close the in-flight reload is SILENT -- this is the line that used to reach a later test");

	await new Promise((resolve) => setTimeout(resolve, 120));
	assert.equal(fired, 0, "the ARMED debounce is cancelled: closing a watcher does not cancel a timer its callback already set");

	// The `fs.watch`-threw arm's HANDLES, not its registration: a bag that never received a watcher still
	// closes clean. That the three watch functions RETURN a closer on that arm regardless is structural --
	// they return from outside their try/catch -- and is not what this line proves.
	assert.doesNotThrow(() => mod.makeWatchCloser({ watcher: null, timer: null, closed: false }, () => {}).close());
});

test("a boot that refuses AFTER the handoff still drains what it opened", { skip }, async () => {
	// `reconcileGated` awaits `livePeers()` outside its own try, so a registry read that fails refuses the
	// boot with the queue, the registry and the redis client ALREADY handed to `createWorker`. Before the
	// teardown moved into a `finally`, every such path skipped the drain -- and one unclosed ioredis
	// connection does not fail this file, it HANGS it, which is the trap this whole file sits downstream of.
	//
	// This guards the issue #57 and #262 handles, NOT the live-edit watches: their closers are registered in
	// the last statements before `startWorker` returns, so no refused boot can leave one armed. Found while
	// closing #295 and fixed here because the drain it protects is the same drain.
	const { makeHostRegistry } = await import("../src/host-registry.mjs");
	const dir = tempDir("pi-boot-refuse-");
	const folder = tempDir("pi-boot-refuse-f-");
	try {
		const triggersPath = join(dir, "triggers.json");
		// A cron trigger, because the boot reconcile is what reads the peer list -- a triggers file with no
		// schedule in it never reaches `reconcileGated` and the boot would simply succeed.
		writeFileSync(
			triggersPath,
			JSON.stringify({ triggers: [{ on: { type: "cron", id: "nightly", pattern: "0 3 * * *" }, run: { kind: "local", folder, flow: "tidy", task: "t" } }] }),
		);
		let registryClosed = false;
		const stops = [];
		await assert.rejects(
			() =>
				runStart({
					env: { VALKEY_URL, PI_TRIGGERS_FILE: triggersPath },
					stops,
					makeAuth: async () => ({ mintToken: async () => "tok", selfId: 1, source: "gh" }),
					makeHost: () => fakeHost(),
					makeHostRegistry: (args) => {
						const real = makeHostRegistry(args);
						return {
							...real,
							livePeers: async () => {
								throw new Error("registry read blew up");
							},
							close: async () => {
								registryClosed = true;
								await real.close();
							},
						};
					},
				}),
			/registry read blew up/,
			"the boot refusal must still reach the caller -- the teardown may not replace it",
		);
		assert.equal(registryClosed, true, "what the refused boot had already opened is drained anyway");
		// The PRODUCT half (issue #299). The drain above is this harness's own finally; this is
		// `startWorker`'s catch calling stop() on the worker it built, which is what a real deployment
		// gets -- the harness never calls stop, so a recording here can only have come from the product.
		assert.deepEqual(stops, ["stop"], "the refusing boot must STOP the worker it built before the rejection surfaces: a live Worker keeps taking paid jobs behind a printed error");
	} finally {
		rmSync(dir, { recursive: true, force: true });
		rmSync(folder, { recursive: true, force: true });
	}
});

test("a refusal from a DIFFERENT post-handoff point stops the worker too -- the catch covers the region", { skip }, async () => {
	// The reconcile refusal above is the reachable one issue #299 reproduced; this one throws from the
	// retention sweep's arming at the far end of the region, so the pair pins the WRAP rather than one
	// call site. A guard that only covered the reconcile would go green above and red here.
	//
	// A pause-windows file rides along so a live-edit WATCHER is armed inside the region before the
	// refusal: armed-then-refused is the interaction neither test exercised, and this file's own
	// silence canaries watch what a leaked watch would write. The harness drains the closers either way.
	const dir = tempDir("pi-sweep-refuse-");
	const pausePath = join(dir, "pause-windows.json");
	writeFileSync(pausePath, `${JSON.stringify({ windows: [] })}\n`);
	const stops = [];
	try {
		await assert.rejects(
			() =>
				runStart({
					env: { VALKEY_URL, PI_PAUSE_WINDOWS_FILE: pausePath },
					stops,
					makeAuth: async () => ({ mintToken: async () => "tok", selfId: 1, source: "gh" }),
					makeHost: () => fakeHost(),
					makeRetentionSweep: () => ({
						start: () => {
							throw new Error("sweep arm blew up");
						},
						close: () => {},
					}),
				}),
			/sweep arm blew up/,
			"the region's own error must surface -- entryExitCode reads it, and a swallow would exit 0 on a refusal",
		);
		assert.deepEqual(stops, ["stop"], "stopped from this refusal point too");
	} finally {
		rmSync(dir, { recursive: true, force: true });
	}
});

// --- host identity (issue #57) --------------------------------------------------------------------------

test("every log line carries the host", { skip }, async () => {
	const { logs } = await runStart({
		env: { PI_WORKER_NAME: "host-a1", VALKEY_URL },
		makeAuth: async () => ({ mintToken: async () => "tok", selfId: 1, source: "gh" }),
	});
	const emitted = logs.filter((l) => l.event);
	assert.ok(emitted.length > 0);
	for (const line of emitted) assert.equal(line.host, "host-a1", `every line, including ${line.event}`);
});

test("a call site that passes its own host is OVERRIDDEN, never trusted", { skip }, async () => {
	const { deps } = await runStart({
		env: { PI_WORKER_NAME: "host-a1", VALKEY_URL },
		makeAuth: async () => ({ mintToken: async () => "tok", selfId: 1, source: "gh" }),
	});
	// The stamp sits AFTER the spread, so the closure's value wins: no call site knows better than this
	// one which process wrote a line, and one that passed `host` would be lying by construction.
	const { logs } = whileCapturingLogs(() => deps.log("forged", { host: "somewhere-else", jobId: "j1" }));
	const forged = logs.find((l) => l.event === "forged");
	assert.equal(forged.host, "host-a1");
	assert.equal(forged.jobId, "j1", "and every other field the caller passed survives");
});

// Issue #1040: a log with no time of its own (the macOS launchd service's file) could order the lines but never line
// them up against another clock. The closure stamps the line's time beside `host`, from the injected clock, under `time`,
// a key no worker event logs a field of its own under.
test("every log line carries `time`, the injected clock's time in ISO 8601 UTC with milliseconds, beside `host`, and a call site cannot override it (#1040)", { skip }, async () => {
	let clock = Date.parse("2026-11-22T21:07:03.042Z");
	const { logs, deps } = await runStart({
		env: { PI_WORKER_NAME: "host-a1", VALKEY_URL },
		makeAuth: async () => ({ mintToken: async () => "tok", selfId: 1, source: "gh" }),
		now: () => clock,
	});
	const emitted = logs.filter((l) => l.event);
	assert.ok(emitted.length > 0);
	for (const line of emitted) {
		assert.equal(line.time, "2026-11-22T21:07:03.042Z", `every line, including ${line.event}`);
		assert.equal(line.host, "host-a1", `beside the host, ${line.event}`);
		assert.equal(Object.keys(line).at(-1), "time", `the last key, so a line ends on its time, ${line.event}`);
	}
	// Read at the write, not at boot: a later line carries the clock's later time, and a caller's own `time` is replaced.
	clock += 1_500;
	const { logs: later } = whileCapturingLogs(() => deps.log("forged", { time: "2001-01-01T00:00:00.000Z", at: "probe", jobId: "j1" }));
	const forged = later.find((l) => l.event === "forged");
	assert.equal(forged.time, "2026-11-22T21:07:04.542Z");
	assert.equal(forged.jobId, "j1", "and every other field the caller passed survives");
	assert.equal(forged.at, "probe", "an `at` of the caller's own (two events log one, a word for where) is left as it is");
});

test("the worker is NAMED, the registry is closed on shutdown, and the boot line announces both host and digest", { skip }, async () => {
	const { captured, logs } = await runStart({
		env: { PI_WORKER_NAME: "host-a1", VALKEY_URL },
		makeAuth: async () => ({ mintToken: async () => "tok", selfId: 1, source: "gh" }),
	});

	// Naming the BullMQ Worker is what makes getWorkers() rows tell hosts apart, and it stamps
	// `processedBy` on every active job's hash for free.
	assert.equal(captured.name, "host-a1");

	// The registry joins the runtime queue as an extraCloser, so a clean shutdown DELETES the row rather
	// than leaving a ghost peer for the TTL.
	// The runtime queue, the registry, and -- because this deployment DECLARES a name -- the host queue the
	// cron watcher reloads through. The registry is the one that must leave rather than expire.
	assert.ok(captured.extraClosers.length >= 2);
	const registryCloser = captured.extraClosers[1];
	assert.equal(typeof registryCloser.close, "function");
	await registryCloser.close();

	const started = logs.find((l) => l.event === "worker_started");
	assert.equal(started.host, "host-a1");
	assert.ok("imageDigest" in started, "two hosts on two builds of one tag must not emit identical boot lines");
});

test("an unreachable Valkey cannot hang boot, and a HANG is what unreachable means here", { skip }, async () => {
	// `makeRedisClient` sets `maxRetriesPerRequest: null`, which BullMQ's blocking connections require and
	// which means a command against an unreachable server QUEUES rather than rejects. So the failure mode is
	// a hang, a try/catch around it catches nothing, and every registry await has to be BOUNDED instead.
	//
	// This drives the REAL registry over a redis whose every command never settles, rather than a fake whose
	// methods resolve instantly -- a fake would pass against the unbounded code this test exists to keep out.
	const { makeHostRegistry } = await import("../src/host-registry.mjs");
	const hanging = new Proxy({}, { get: () => () => new Promise(() => {}) });

	// A triggers file with a cron entry, so the boot RECONCILE runs too: `reconcileGated` awaits publish and
	// livePeers two hops below the deliberately un-awaited `start()`, and those were the second hang.
	const dir = tempDir("pi-boot-hang-");
	const folder = tempDir("pi-boot-folder-");
	const triggersFile = join(dir, "triggers.json");
	writeFileSync(triggersFile, JSON.stringify({ triggers: [{ on: { type: "cron", id: "nightly", pattern: "0 3 * * *" }, run: { kind: "local", folder, flow: "tidy", task: "tidy up" } }] }));

	try {
		const { captured, logs } = await Promise.race([
			runStart({
				env: { PI_WORKER_NAME: "host-a1", VALKEY_URL, PI_TRIGGERS_FILE: triggersFile },
				makeAuth: async () => ({ mintToken: async () => "tok", selfId: 1, source: "gh" }),
				makeHostRegistry: (args) => makeHostRegistry({ ...args, redis: hanging, timeoutMs: 50 }),
			}),
			// NOT unref'd: an unref'd rejection timer does not fire when the hang is the only thing left, so
			// the test would hang rather than fail -- which is the failure it is meant to report.
			new Promise((_r, reject) => setTimeout(() => reject(new Error("boot waited on the registry")), 15000)),
		]);

		assert.ok(captured, "the worker is constructed regardless");
		assert.ok(logs.some((l) => l.event === "worker_started"), "a worker whose row never appears still comes up");
		assert.ok(logs.some((l) => l.event === "host_registry_unreachable"), "and the outage is REPORTED -- a bound is what turns a hang into something the catch can see");
		// The gate proceeded rather than refusing: not knowing whether anyone disagrees is not knowing that
		// someone does, so absence never refuses.
		assert.ok(logs.some((l) => l.event === "schedules_installed"), "and cron still reconciled");
	} finally {
		rmSync(dir, { recursive: true, force: true });
		rmSync(folder, { recursive: true, force: true });
	}
});

test("the boot scope-claim sweep actually RUNS, and is told whether the reaper enumerated", { skip }, async () => {
	const makeAuth = async () => ({ mintToken: async () => "tok", selfId: 1, source: "gh" });

	// The headline defect this pins: `makeReaper` returned nothing at all, so `?.reaped === true` was
	// always false and the whole sweep was dead code that nobody noticed. Every reaper fake in this file
	// also returns undefined, so no wiring test exercised the sweep running -- which is exactly how a
	// silent no-op survives. This one drives it end to end.
	const swept = [];
	await runStart({
		env: { PI_WORKER_NAME: "host-a1", VALKEY_URL },
		makeAuth,
		makeHost: () => fakeHost(),
		makeReaper: () => async () => ({ reaped: true }),
		makeScopeClaimSweeper: (args) => async (opts) => (swept.push({ workerName: args.workerName, ...opts }), { swept: 0, skipped: false }),
	});
	assert.deepEqual(swept, [{ workerName: "host-a1", reaped: true }]);
});

test("a reaper that could not enumerate passes reaped:false, and the sweep declines", { skip }, async () => {
	const makeAuth = async () => ({ mintToken: async () => "tok", selfId: 1, source: "gh" });

	// The money finding: freeing a slot for a container that may still be running lets ANOTHER host start
	// one alongside it. The reaper's `docker ps` is inside its own try, so a daemon blip means this host
	// never established that it holds nothing -- and the sweep must be told that, not guess.
	const swept = [];
	await runStart({
		env: { PI_WORKER_NAME: "host-a1", VALKEY_URL },
		makeAuth,
		makeHost: () => fakeHost(),
		makeReaper: () => async () => ({ reaped: false }),
		makeScopeClaimSweeper: () => async (opts) => (swept.push(opts), { swept: 0, skipped: true }),
	});
	assert.deepEqual(swept, [{ reaped: false }]);
});

test("an UNDECLARED worker name never sweeps a shared keyspace it does not participate in", { skip }, async () => {
	const makeAuth = async () => ({ mintToken: async () => "tok", selfId: 1, source: "gh" });

	const swept = [];
	await runStart({
		env: { VALKEY_URL },
		makeAuth,
		makeHost: () => fakeHost(),
		makeReaper: () => async () => ({ reaped: true }),
		makeScopeClaimSweeper: () => async (opts) => (swept.push(opts), { swept: 0, skipped: false }),
	});
	assert.deepEqual(swept, [], "no name declared means no fleet claims to own");
});

test("a named run leaves NO host-queue keys behind in the test Valkey", { skip }, async () => {
	// The harness cleans up after itself (issue #262). This pins that, because the residue is invisible
	// until something reads the live keyspace for host queues -- and `discoverHostQueues`, which the kill
	// switch depends on, does exactly that. A future integration test for it would otherwise see queues no
	// test created and pass, or fail, for reasons unrelated to what it was checking.
	const makeAuth = async () => ({ mintToken: async () => "tok", selfId: 1, source: "gh" });
	const { makeRedisClient } = await import("../src/connection.mjs");
	const probe = makeRedisClient(VALKEY_URL);
	probe.on("error", () => {});
	const leftover = async () => {
		let cursor = "0";
		const keys = [];
		do {
			const [next, batch] = await probe.scan(cursor, "MATCH", "bull:pi-jobs@host-a1:*", "COUNT", 200);
			cursor = next;
			keys.push(...batch);
		} while (cursor !== "0");
		return keys;
	};

	// try/finally, because a FAILING assertion here would otherwise leak this client -- and an open ioredis
	// handle does not fail the file, it HANGS it, which is the trap this whole file exists downstream of.
	try {
		await probe.del(...(await leftover()).concat("__never__")); // start from a known-clean slate
		await runStart({ env: { PI_WORKER_NAME: "host-a1", VALKEY_URL }, makeAuth, makeHost: () => fakeHost() });
		assert.deepEqual(await leftover(), [], "the run's own host queue is gone when it ends");
	} finally {
		probe.disconnect();
	}
});

test("startWorker CONNECTS the registry to the processor, and to the abort (#227)", { skip }, async () => {
	// Six mutations reverting exactly this connection survived the whole suite: `wiring.test.mjs` pins that
	// the processor uses an INJECTED stop, `backend-registry.test.mjs` pins that the registry dispatches --
	// and nothing pinned that `startWorker` joins the two. Reverting one line put the abort path back on
	// hard-wired local docker, which is the condition the venue-resolution fix exists to prevent, and every
	// one of them is behaviourally neutral while a single venue is registered. That is the same shape as the
	// bug that shipped: invisible on a single-venue deployment, wrong the moment there are two.
	//
	// The proof is a SECOND registered venue. Each dep is then asked for a job naming it, and must answer
	// from that venue rather than from `local`.
	const seen = [];
	const far = {
		name: "far",
		declares: (await import("../src/backends.mjs")).BACKENDS.local.declares,
		neverStartedExits: [7],
		containerName: (id) => `far-${id}`,
		runContainer: async () => (seen.push("far:runContainer"), { code: 0 }),
		imagePreflight: async () => (seen.push("far:imagePreflight"), {}),
		egressPreflight: async () => (seen.push("far:egressPreflight"), { ok: true }),
		stopContainer: async () => seen.push("far:stopContainer"),
		reap: async () => ({ reaped: true }),
		listJobContainers: async () => (seen.push("far:listJobContainers"), []),
		containerGone: async (name) => (seen.push(`far:containerGone:${name}`), true),
	};
	let registryArgs = null;
	const { captured } = await runStart({
		makeAuth: async () => ({ mintToken: async () => "tok", selfId: 1, source: "gh" }),
		makeHost: () => fakeHost(),
		extraBackends: [far],
		makeBackendRegistry: (args) => {
			registryArgs = args;
			return realRegistry(args);
		},
	});

	// The registry is built from the deployment's own facts, not from literals: reverting either of these
	// disarms a boot cross-check silently.
	assert.deepEqual(registryArgs.blessed, ["local"], "PI_BACKENDS is what the registry cross-checks against");
	assert.ok(typeof registryArgs.reaps?.local === "function", "and the boot reaper map, or an unswept venue reads as proven");
	assert.deepEqual(registryArgs.bundles.map((b) => b.name), ["local", "far"], "the seam an adapter registers through");

	// Every per-job dep must route through the registry, or a job naming `far` would run on `local`.
	const job = { id: "j", backend: "far" };
	await captured.deps.imagePreflight(job);
	await captured.deps.egressPreflight(job);
	await captured.deps.runContainer({ job });
	await captured.stopContainer("far-j", job);
	assert.deepEqual(seen.sort(), ["far:egressPreflight", "far:imagePreflight", "far:runContainer", "far:stopContainer"].sort());
	assert.deepEqual(captured.deps.neverStartedExits(job), [7], "the exit set is the venue's too");
	assert.equal(captured.containerName(job), "far-j", "and the NAME the abort stops is built by that venue");
	// Issue #681: the host budget's gone-check is the registry's too. It used to send every venue but podman to docker.
	seen.length = 0;
	assert.equal(await captured.hostBudget.containerGone("pi-job-j", { ...job }), true);
	assert.deepEqual(seen, ["far:containerGone:pi-job-j"], "an orphan on far is asked of far, never of docker");
});

test("the run record resolves a venue with the SAME default the registry dispatches with (#277)", { skip }, async () => {
	let registryArgs = null;
	const records = [];
	const { captured } = await runStart({
		makeAuth: async () => ({ mintToken: async () => "tok", selfId: 1, source: "gh" }),
		makeHost: () => fakeHost(),
		makeBackendRegistry: (args) => {
			registryArgs = args;
			return realRegistry(args);
		},
		makeRecordWriter: () => (record) => records.push(record),
	});
	const at = "2026-09-14T09:00:00.000Z";
	const job = (id, extra = {}) => ({ id, attemptsMade: 0, name: "github", data: { kind: "github", repo: "o/r", flow: "fix", target: { type: "issue", number: 1 }, ...extra } });
	captured.recordRun({ job: job("gh-plain"), result: { outcome: "completed", exitCode: 0 }, startedAt: at, endedAt: at });
	captured.recordRun({ job: job("gh-far", { backend: "far" }), result: { outcome: "policy", reason: "backend-unblessed" }, startedAt: at, endedAt: at });

	assert.equal(records.length, 2);
	// Equal today partly by construction: this build's table holds only `local` and PI_BACKENDS must include
	// it, so both defaults are the same word however they are wired. The source-pin test on start.mjs is what catches the
	// two being wired from different places; this proves the live closure reaches a real record.
	assert.equal(records[0].backend, registryArgs.defaultName, "a job naming no venue records the registry's own default");
	assert.equal(records[0].backend, "local");
	assert.equal(records[1].backend, "far", "and a named venue is recorded as named");
});

// ── issue #292: the periodic retention sweep ────────────────────────────────────────────────────────

test("PI_SWEEP_INTERVAL_HOURS=0 does not CONSTRUCT the sweep, so nothing it could do is reachable", { skip }, async () => {
	// "0 is byte-identical to before" is proven by proving the OBJECT DOES NOT EXIST, not by counting
	// effects. With no construction there is no timer, no closer, and no reachable second call to any
	// reaper -- a stronger and much cheaper claim than asserting that a sweep did not happen.
	const constructions = [];
	const { captured, logs } = await runStart({
		env: { PI_SWEEP_INTERVAL_HOURS: "0" },
		makeRetentionSweep: (args) => {
			constructions.push(args);
			return { start() {}, sweepOnce: async () => {}, close: async () => {} };
		},
	});
	assert.equal(constructions.length, 0, "the factory is never called at all");
	// No watch files in this env, so the list is just the runtime queue and the registry. The point is
	// the DELTA against the twin test below: the sweep contributes exactly one closer, or none at 0.
	assert.equal(armedClosers(captured), 37 + await sandboxControlClosers(captured), "this machine's sign-ins to an agent of its jobs (issue #1870) + the machine's own look for a task that looks the same (issue #1698) + how long each task is worked on (issue #1699) + what keeps the machines' own passwords in Valkey (issue #1762) + how full an agent of this machine is (issue #1778) + its trials (issue #1843) + pi's own look at the goals and the look at how they stand (issue #1674) + the look at the parts of the projects (issue #1668) + what asks again for the fact that a run ended here (issue #1651) + the week's closer (issue #1572) + the hold for one fault (issue #1580) + runtimeQueue + registry + the look at main after a merge (issue #1581) + the finished jobs' sweep (issue #1594) + the egress refusals' reader (issue #1416) + the switches' watch, with no PI_TRIGGERS_FILE (issue #1359) + history reader + artifacts channel + the receipt poster (issue #1522) + the skill asks (issue #1355) + a project's view files (issue #1328) + the new task asks and the folders' tasks and their channel (issue #1358) + watch recovery drainer + answer draft drainer + the health measurer (issue #1316) + the daily look at what answers rest on and the notes a resident proposes (issue #1317) + the updates reconcile + the doctor runs (issue #712) + the sandbox follow-ups (issue #978, the boot sweep finishing) + the resident supervisor (issue #1136) + the disk keeping (issue #1422) + the files a person gave a task (issue #1895), and nothing from the sweep");
	assert.equal(logs.filter((l) => l.event === "retention_sweep").length, 0);
	const started = logs.find((l) => l.event === "worker_started");
	assert.equal(started.sweepIntervalHours, 0, "the boot line still SAYS the sweep is off, which is the one visible difference");
});

test("the default arms one daily sweep and registers it as a closer", { skip }, async () => {
	// The positive twin of the test above. Without it the count of 2 there could drift to mean anything.
	const constructions = [];
	const starts = [];
	const { captured, logs } = await runStart({
		makeRetentionSweep: (args) => {
			constructions.push(args);
			const handle = { start: () => starts.push(args), sweepOnce: async () => {}, close: async () => {} };
			return handle;
		},
	});
	assert.equal(constructions.length, 1);
	assert.equal(starts.length, 1, "constructed AND started");
	assert.equal(constructions[0].intervalMs, 24 * 3600000, "24h by default, in ms");
	// The allocation audit files (issue #504 part B) second: boot reaps them right after the logs, and a tick re-runs that
	// same closure in the same place.
	// Issue #645: the host-lost sweep on every host; the checkpoint store's retention only where there is a store.
	// Issue #1075: the held index's sweep after it, on the timer alone (boot runs no such pass).
	// Issue #1136: the lifecycle feed's day files right after the allocation files, where boot reaps them, then the
	// residents' records, audit files and feed copies.
	assert.deepEqual(constructions[0].reapers.map((r) => r.name), ["log", "allocation_log", "lifecycle_feed", "resident_records", "resident_audit", "resident_feed", "console_audit", "touch_outbox", "zero_touch_outcomes", "dollars_taken", "sandbox", "artifacts", "resident_pages", "week_pictures", "resident_pictures", "given_files", "disk", "session", "recovery_host_lost", "held_index"], "boot's own order (issue #920: the artifacts store beside the sandbox store; issue #1162: the residents' pages in that store right after it; issue #1668: the pictures of the weeks after them; issue #1704: those of the automations' questions; issue #1072: the zero touch outcome files beside the touch outbox), then the held index");
	assert.equal(armedClosers(captured), 38 + await sandboxControlClosers(captured), "this machine's sign-ins to an agent of its jobs (issue #1870) + the machine's own look for a task that looks the same (issue #1698) + how long each task is worked on (issue #1699) + what keeps the machines' own passwords in Valkey (issue #1762) + how full an agent of this machine is (issue #1778) + its trials (issue #1843) + pi's own look at the goals and the look at how they stand (issue #1674) + the look at the parts of the projects (issue #1668) + what asks again for the fact that a run ended here (issue #1651) + the week's closer (issue #1572) + the hold for one fault (issue #1580) + runtimeQueue + registry + the look at main after a merge (issue #1581) + the finished jobs' sweep (issue #1594) + the egress refusals' reader (issue #1416) + the switches' watch, with no PI_TRIGGERS_FILE (issue #1359) + history reader + artifacts channel + the receipt poster (issue #1522) + the skill asks (issue #1355) + a project's view files (issue #1328) + the new task asks and the folders' tasks and their channel (issue #1358) + watch recovery drainer + answer draft drainer + the health measurer (issue #1316) + the daily look at what answers rest on and the notes a resident proposes (issue #1317) + the updates reconcile + the sandbox follow-ups + the sweep + the doctor runs + the resident supervisor (issue #1136) + the disk keeping (issue #1422) + the files a person gave a task (issue #1895) (no watch files in this env)");
	assert.equal(logs.find((l) => l.event === "worker_started").sweepIntervalHours, 24);
});

test("the held index's reaper sweeps through the worker's own client and says what it did in counts alone (issue #1075)", { skip }, async () => {
	let handed;
	const out = await runStart({ makeRetentionSweep: (args) => ((handed = args), { start() {}, sweepOnce: async () => {}, close: async () => {} }) });
	// The harness has closed the boot's client by now, so its two commands are this test's: nothing reaches the shared
	// test Valkey's index, where other files plant stale members and count them.
	const sent = [];
	Object.assign(out.captured.redis, {
		sscan: async (...args) => (sent.push(["sscan", ...args]), ["0", ["gone-1", "live-1"]]),
		eval: async (_script, numKeys, ...args) => (sent.push(["eval", numKeys, ...args]), 1),
	});
	const from = out.logsNow().length;
	await handed.reapers.find((r) => r.name === "held_index").reap({ stopped: () => false });
	assert.deepEqual(sent, [["sscan", "wait:held", "0", "COUNT", 64], ["eval", 3, "wait:held", "wait:job:gone-1", "wait:job:live-1", "gone-1", "live-1"]]);
	const lines = out.logsNow().slice(from).filter((l) => l.event === "held_index_swept");
	assert.deepEqual(lines.map(({ event, host, time, ...fields }) => fields), [{ looked: 2, removed: 1, more: false }], "counts only: no member, no target");
});

// ── issue #978: the boot sweep in bounded passes ────────────────────────────────────────────────────

/** The follow-ups' one-shot timer, recorded for the test to fire; never the event loop's. */
const followUpTimers = (timers) => ({ setTimeoutFn: (fn, ms) => (timers.push({ fn, ms }), { unref() {} }), clearTimeoutFn: () => {} });

test("a boot with more than one pass of backlog takes jobs after the FIRST pass, and the follow-ups finish the rest (issue #978)", { skip }, async () => {
	// The REAL reaper on a real retention root of 55 expired runs, more than one pass holds (SANDBOX_PASS_MAX_REAPS is 50).
	// Its rests get a sleep that returns at once and the follow-ups a timer this test fires; everything else is the wiring.
	const root = tempDir("backlog-sbx-");
	const ids = Array.from({ length: 55 }, (_, i) => `run-${i}`);
	// Three days before whatever the clock says, against a one-hour window: true at any date, so no fuse.
	const createdAt = new Date(Date.now() - 3 * 86400000).toISOString();
	for (const id of ids) {
		mkdirSync(join(root, id));
		writeFileSync(join(root, id, "manifest.json"), JSON.stringify({ jobId: id, kind: "github", image: "pi-job:x", backend: "local", workspace: join(root, id), createdAt, keepUntil: null }));
	}
	const order = [];
	const passes = [];
	const timers = [];
	let secondPass;
	const second = new Promise((resolve) => (secondPass = resolve));
	await runStart({
		env: { PI_SANDBOX_DIR: root, PI_SANDBOX_RETENTION_HOURS: "1" },
		order,
		listRunningSandboxes: async () => [],
		makeSandboxNetworkSweeper: () => async () => ({ swept: [], notes: [] }),
		makeSandboxReaper: (args) => {
			const reap = realSandboxReaper({ ...args, sleep: async () => {} });
			return async (options) => {
				order.push("reapSandboxes");
				const result = await reap(options);
				// The boot pass ends a second late, so a boot that did not wait for it would be past the next step by then.
				if (passes.length === 0) await new Promise((resolve) => setTimeout(resolve, 1000));
				order.push("pass done");
				passes.push(result);
				if (passes.length === 2) secondPass();
				return result;
			};
		},
		makeSweepFollowUps: (args) => realSweepFollowUps({ ...args, ...followUpTimers(timers) }),
		// The boot's next step after the sandbox sweep, recorded: it must come after the pass is DONE, not after it began.
		durable: { makeTouchStore: (options) => (order.push("touch store"), makeTouchStore(options)) },
		whileRunning: async () => {
			assert.deepEqual(order, ["reapSandboxes", "pass done", "touch store", "createWorker"], "the boot waits for ONE pass, and the worker takes jobs after it");
			assert.deepEqual([passes[0].reaped, passes[0].more], [50, true]);
			assert.deepEqual(timers.map((t) => t.ms), [60_000], "one follow-up armed by the end of boot, a minute out");
			timers.shift().fn();
			await second;
			for (let i = 0; i < 5; i++) await new Promise((resolve) => setImmediate(resolve));
			assert.deepEqual([passes[1].reaped, passes[1].more], [5, false]);
			assert.deepEqual(timers, [], "the pass that finished arms nothing");
		},
	});
	assert.deepEqual(order, ["reapSandboxes", "pass done", "touch store", "createWorker", "reapSandboxes", "pass done"]);
	assert.deepEqual(readdirSync(root), [], "the whole backlog is gone");
});

test("PI_SWEEP_INTERVAL_HOURS=0 still finishes the boot sweep in follow-up passes, and still constructs no periodic sweep (issue #978)", { skip }, async () => {
	const constructions = [];
	const timers = [];
	const results = [{ more: true, reaped: 50, held: 0 }, { more: false, reaped: 3, held: 0 }];
	const handed = [];
	let followed;
	const done = new Promise((resolve) => (followed = resolve));
	await runStart({
		env: { PI_SWEEP_INTERVAL_HOURS: "0" },
		makeSandboxReaper: () => async (options) => {
			handed.push(options);
			const result = results.shift();
			if (handed.length === 2) followed();
			return result;
		},
		makeRetentionSweep: (args) => (constructions.push(args), { start() {}, sweepOnce: async () => {}, close: async () => {} }),
		makeSweepFollowUps: (args) => realSweepFollowUps({ ...args, ...followUpTimers(timers) }),
		whileRunning: async () => {
			assert.equal(handed.length, 1, "boot ran one pass");
			assert.equal(timers.length, 1, "and armed a follow-up for what it left");
			timers.shift().fn();
			await done;
			assert.equal(typeof handed[1]?.stopped, "function", "the follow-up pass can be told to stop");
		},
	});
	assert.equal(constructions.length, 0, "the periodic sweep is still never constructed at 0");
	assert.equal(handed.length, 2);
	assert.deepEqual(timers, [], "and nothing re-arms after a pass that left nothing");
});

test("the daily tick's sandbox entry hands its pass's result to the same follow-ups (issue #978)", { skip }, async () => {
	const results = [{ more: false, reaped: 0, held: 0 }, { more: true, reaped: 50, held: 0 }];
	const timers = [];
	let handed;
	await runStart({
		makeSandboxReaper: () => async () => results.shift(),
		makeRetentionSweep: (args) => ((handed = args), { start() {}, sweepOnce: async () => {}, close: async () => {} }),
		makeSweepFollowUps: (args) => realSweepFollowUps({ ...args, ...followUpTimers(timers) }),
		whileRunning: async () => {
			assert.deepEqual(timers, [], "a boot pass that left nothing arms nothing");
			await handed.reapers.find((r) => r.name === "sandbox").reap({ stopped: () => false });
			assert.deepEqual(timers.map((t) => t.ms), [60_000], "a tick's pass that left work arms the follow-up");
		},
	});
});

// ── issue #712: the worker's own doctor runs ─────────────────────────────────────────────────────────

test("the look stays off until PI_UPDATES_LOOK=1, and the reconcile asks a free question before it starts anything (issue #796)", { skip }, async () => {
	const seen = [];
	const runner = (args) => {
		const handle = { args, started: false, start() { handle.started = true; }, runOnce: async () => {}, close: async () => {} };
		seen.push(handle);
		return handle;
	};
	let reconcile = null;
	const off = await runStart({ makeUpdatesRunner: runner, whileRunning: async ({ captured }) => {
		assert.deepEqual(seen.map((h) => h.args.args), [["updates", "reconcile"]], "off by default: no look, and so no request to any registry");
		reconcile = seen[0];
		await captured.redis.hdel("updates:desired", "wiring-pkg");
		await captured.redis.del(`updates:applied:${captured.name}`);
		assert.equal(await reconcile.args.shouldRun(), false, "no child starts until a person has asked for something");
		await setDesired(captured.redis, { name: "wiring-pkg", version: "1.0.0", op: "adopt", by: "ops", at: 1 });
		try {
			assert.equal(await reconcile.args.shouldRun(), true, "and one does once a person has, asked of this worker's own Valkey");
		} finally {
			await captured.redis.hdel("updates:desired", "wiring-pkg");
		}
	} });
	assert.ok(reconcile.started && off.captured.extraClosers.includes(reconcile), "started, and closed with the worker");
	assert.match(reconcile.args.cliPath, /[\\/]worker[\\/]src[\\/]cli\.mjs$/);
	seen.length = 0;
	const on = await runStart({ env: { PI_UPDATES_LOOK: "1" }, makeUpdatesRunner: runner });
	assert.deepEqual(seen.map((h) => h.args.args), [["updates", "look"], ["updates", "reconcile"]]);
	assert.deepEqual(seen.map((h) => h.args.retryAfterKillMs), [undefined, undefined], "issue #1021: the retry after a kill is doctor's alone");
	assert.equal(seen[0].args.intervalMs, 24 * 3600000, "once a day");
	assert.equal(seen[0].args.shouldRun, undefined);
	assert.ok(on.captured.extraClosers.includes(seen[0]));
});

test("the default arms the doctor runs daily on the worker's own CLI and registers them as a closer; 0 constructs nothing", { skip }, async () => {
	const constructions = [];
	const starts = [];
	const handles = [];
	const spawner = (args) => {
		const handle = { start: () => starts.push(args), runOnce: async () => {}, close: async () => {} };
		// Issue #1293 PR 6c: a person's pi update and canary are built by the same factory, each naming its own events;
		// the doctor's names none.
		if (args.events !== undefined) return handle;
		constructions.push(args);
		handles.push(handle);
		return handle;
	};
	const { captured, logs } = await runStart({ makeDoctorSpawner: spawner });
	assert.equal(constructions.length, 1);
	assert.equal(starts.length, 1, "constructed AND started");
	assert.equal(constructions[0].intervalMs, 24 * 3600000);
	assert.equal(constructions[0].retryAfterKillMs, DOCTOR_RETRY_AFTER_KILL_MS, "issue #1021: a killed run is retried soon, not a whole interval later");
	assert.match(constructions[0].cliPath, /[\\/]worker[\\/]src[\\/]cli\.mjs$/, "the same entry an operator types");
	assert.equal(typeof constructions[0].log, "function");
	assert.ok(captured.extraClosers.includes(handles[0]), "the spawner itself is the closer, so a shutdown kills a run in flight");
	assert.equal(logs.find((l) => l.event === "worker_started").doctorIntervalHours, 24);
	const off = [];
	const second = await runStart({ env: { PI_DOCTOR_INTERVAL_HOURS: "0", PI_HOST_REQUESTS: "0" }, makeDoctorSpawner: (args) => (off.push(args), { start() {}, close: async () => {} }) });
	assert.equal(off.length, 0, "at 0, with host requests off, the factory is never called: no timer, no closer, no child");
	assert.equal(second.captured.extraClosers.filter((c) => c.name === `pi-host-requests@${second.captured.name}`).length, 0, "PI_HOST_REQUESTS=0 starts no consumer");
	assert.equal(armedClosers(second.captured), 36 + await sandboxControlClosers(second.captured), "the machine's own look for a task that looks the same (issue #1698) + how long each task is worked on (issue #1699) + what keeps the machines' own passwords in Valkey (issue #1762) + how full an agent of this machine is (issue #1778) + its trials (issue #1843) + pi's own look at the goals and the look at how they stand (issue #1674) + the look at the parts of the projects (issue #1668) + what asks again for the fact that a run ended here (issue #1651) + the week's closer (issue #1572) + the hold for one fault (issue #1580) + runtimeQueue + registry + the look at main after a merge (issue #1581) + the finished jobs' sweep (issue #1594) + the egress refusals' reader (issue #1416) + the switches' watch, with no PI_TRIGGERS_FILE (issue #1359) + history reader + artifacts channel + the receipt poster (issue #1522) + the skill asks (issue #1355) + a project's view files (issue #1328) + the new task asks and the folders' tasks and their channel (issue #1358) + watch recovery drainer + answer draft drainer + the health measurer (issue #1316) + the daily look at what answers rest on and the notes a resident proposes (issue #1317) + the updates reconcile + the sandbox follow-ups + the sweep + the resident supervisor (issue #1136) + the disk keeping (issue #1422) + the files a person gave a task (issue #1895)");
	assert.equal(second.logs.find((l) => l.event === "worker_started").doctorIntervalHours, 0);
	// Issue #1293: at 0 with host requests on, the spawner is built for a person's Run doctor alone: its interval is 0, so
	// its start arms nothing, and the child is told --by-worker=0.
	const onDemand = [];
	await runStart({ env: { PI_DOCTOR_INTERVAL_HOURS: "0" }, makeDoctorSpawner: (args) => (onDemand.push(args), { start() {}, runOnce: async () => {}, isRunning: () => false, close: async () => {} }) });
	// The doctor's own spawner names no events (it keeps doctor's); PR 6c's two children of a person's request name theirs.
	const doctors = onDemand.filter((a) => a.events === undefined);
	assert.equal(doctors.length, 1);
	assert.equal(doctors[0].intervalMs, 0);
});

test("issue #1293 PR 6: with an overlay folder, a person's import of the host's pi setup is the worker's own bounded child, on no schedule, and closed with the worker", { skip }, async () => {
	const overlay = tempDir("pi-global-");
	const made = [];
	const { captured } = await runStart({ env: { PI_GLOBAL_PI_DIR: overlay }, makeDoctorSpawner: (args) => { const handle = { args, start() {}, runOnce: async () => {}, isRunning: () => false, close: async () => {} }; made.push(handle); return handle; } });
	const imports = made.filter((h) => h.args.args?.[0] === "import-pi");
	assert.equal(imports.length, 1);
	assert.deepEqual(imports[0].args.args, ["import-pi", "--with-packages", "--to", overlay], "into the overlay the host's .env names, never a folder a request chose");
	assert.equal(imports[0].args.intervalMs, 0, "never on a schedule");
	assert.equal(imports[0].args.timeoutMs, 600_000, "bounded");
	assert.ok(captured.extraClosers.includes(imports[0]), "a shutdown kills an import in flight");
	const none = [];
	await runStart({ makeDoctorSpawner: (args) => (none.push(args), { start() {}, runOnce: async () => {}, isRunning: () => false, close: async () => {} }) });
	assert.equal(none.filter((a) => a.args?.[0] === "import-pi").length, 0, "no overlay folder, no import child");
});

test("issue #1293 PR 6b: a host with subscription connections signs one in as the worker's own bounded child, its frames published, closed with the worker; one with none answers auth-unconfigured", { skip }, async () => {
	const deployment = tempDir("pi-host-login-boot-");
	const policyFile = join(deployment, "connections.json");
	writeFileSync(policyFile, JSON.stringify({ version: 1, connections: [{ id: "chatgpt", provider: "openai", adapter: "openai-chatgpt", ownerHost: "login-worker" }], bindings: { openai: "chatgpt" } }), { mode: 0o600 });
	const { startHostRequestsWorker: real } = await import("../src/host-requests.mjs");
	const made = [];
	let operations = null;
	const { hostLoginKey, hostLoginNowKey } = await import("../src/host-auth.mjs");
	const left = "a".repeat(32), client = (await import("../src/connection.mjs")).makeRedisClient(VALKEY_URL);
	await client.set(hostLoginNowKey("login-worker"), left, "PX", 60_000);
	await client.set(hostLoginKey("login-worker", left), JSON.stringify({ v: 1, state: "running" }), "PX", 60_000);
	const watched = [];
	const handle = { busy: () => false, closed: 0, close() { handle.closed += 1; }, start: () => ({ refusal: "process-failed" }), openAsk: () => ({ refusal: "login-gone" }), stateOf: () => null, cancel: () => ({ refusal: "login-gone" }), answer: () => ({ refusal: "login-gone" }) };
	const { captured } = await runStart({
		env: { PI_WORKER_NAME: "login-worker", PI_AUTH_CONNECTIONS_FILE: policyFile, PI_AUTH_STORE_DIR: join(deployment, "store"), PI_SETTINGS_FILE: join(deployment, "settings.json"), PI_JOBS_DIR: join(deployment, "jobs"), PI_SWEEP_INTERVAL_HOURS: "0" },
		makeAuth: async () => ({ mintToken: async () => "tok", selfId: 5, source: "gh" }), makeHost: () => fakeHost(),
		makeHostLogins: (args) => (made.push(args), handle),
		startHostRequestsWorker: (args) => ((operations = args.operations), real(args)),
		makeSignInWatch: (args) => { const watch = { args, started: 0, closed: 0, start() { watch.started += 1; return watch; }, close() { watch.closed += 1; } }; watched.push(watch); return watch; },
	});
	// Issue #1756: the box of a sign-in that a killed worker left is taken back, and this machine's logins are watched as long as it runs.
	for (let n = 0; n < 50 && (await client.exists(hostLoginKey("login-worker", left))) === 1; n += 1) await new Promise((resolve) => setTimeout(resolve, 20));
	assert.equal(await client.exists(hostLoginKey("login-worker", left)), 0, "its record says no more that it runs");
	await client.quit();
	assert.deepEqual([watched.length, watched[0].started, typeof watched[0].args.auth.renewIdle, typeof watched[0].args.auth.signIns, typeof watched[0].args.now()], [1, 1, "function", "function", "number"]);
	assert.equal(made.length, 1);
	assert.equal(made[0].host, "login-worker");
	assert.match(made[0].cliPath, /[\\/]worker[\\/]src[\\/]cli\.mjs$/, "the worker's own CLI entry, never a path a request chose");
	assert.equal(typeof made[0].cwd, "string");
	assert.equal(typeof made[0].publish, "function");
	await Promise.all(captured.extraClosers.map((c) => c?.close?.()));
	assert.ok(handle.closed >= 1, "a shutdown ends a sign-in in flight");
	assert.ok(watched[0].closed >= 1, "and waits for a renewal under way");
	const plan = await operations.plan("auth-login", { connection: "chatgpt", step: "start" });
	assert.ok(!["unsupported", "auth-unconfigured"].includes(plan.reason), JSON.stringify(plan));
	assert.equal((await operations.plan("auth-usage", { connection: "nope" })).reason, "auth-connection-unknown");
	const none = [];
	let bare = null, tidied = 0;
	await runStart({ agentSignIns: () => null, makeHostLogins: (args) => (none.push(args), handle), startHostRequestsWorker: (args) => ((bare = args.operations), real(args)) });
	assert.equal(none.length, 0, "no connection and no job in Docker or Podman, no sign-in session");
	// A machine that runs jobs there can be signed in to an agent for them (issue #1870), and what a stopped sign-in left is looked for once more.
	await runStart({ agentSignIns: () => ({ tidy: () => { tidied += 1; } }), makeHostLogins: (args) => (none.push(args), handle) });
	assert.equal(none.length, 1);
	none[0].agentEnded();
	assert.equal(tidied, 1);
	assert.equal((await bare.plan("auth-login", { connection: "chatgpt", step: "start" })).reason, "auth-unconfigured");
});

test("issue #1293 PR 6c: a person's pi update and model canary are the worker's own bounded children, on no schedule, closed with the worker, the canary ended gracefully at its bound too", { skip }, async () => {
	const { canaryBoundMs } = await import("../src/host-operations.mjs");
	const made = [];
	let operations = null;
	const { startHostRequestsWorker: real } = await import("../src/host-requests.mjs");
	const { captured } = await runStart({
		makeDoctorSpawner: (args) => { const handle = { args, start() {}, runOnce: async () => {}, isRunning: () => false, close: async () => {} }; made.push(handle); return handle; },
		startHostRequestsWorker: (args) => ((operations = args.operations), real(args)),
	});
	const updates = made.filter((h) => h.args.events?.finished === "pi_update_finished");
	const canaries = made.filter((h) => h.args.events?.finished === "canary_finished");
	assert.deepEqual([updates.length, canaries.length], [1, 1]);
	assert.deepEqual([updates[0].args.intervalMs, updates[0].args.timeoutMs, updates[0].args.graceAtBound], [0, 600_000, undefined], "never on a schedule, ten minutes at most");
	assert.deepEqual([canaries[0].args.intervalMs, canaries[0].args.timeoutMs, canaries[0].args.graceAtBound], [0, canaryBoundMs(10), true], "its bound a SIGTERM and a grace, as a stop is");
	assert.match(canaries[0].args.cliPath, /[\\/]worker[\\/]src[\\/]cli\.mjs$/);
	assert.ok(captured.extraClosers.includes(updates[0]) && captured.extraClosers.includes(canaries[0]), "a stop ends each gracefully");
	// The operations answer both: the canary judged before anything runs (no run kept here to replay).
	const model = (await import("../src/model-catalog.mjs")).builtinChatModels("anthropic").find((m) => new URL(m.baseUrl).hostname === "api.anthropic.com").id;
	const plan = await operations.plan("canary", { role: "editor", model: `anthropic/${model}`, flow: "edit", count: 1, capUsd: "1" });
	assert.equal(plan.state, "refused");
	assert.ok(["canary-venue", "canary-no-sources"].includes(plan.reason), plan.reason);
	// Issue #1650: judged by the canary's own admission over this worker's files and queues, so a run whose job is gone is named beside a window.
	const dir = tempDir("canary-plan-");
	writeFileSync(join(dir, "windows.json"), JSON.stringify({ windows: [{ scope: "github:acme/web", from: "00:00", to: "00:01", tz: "UTC" }] }));
	const record = join(dir, "gone.json");
	writeFileSync(record, JSON.stringify({ jobId: `gone-${process.pid}`, flow: "edit", modelRole: "editor", provider: "anthropic", model, outcome: "completed", endedAt: new Date(Date.now() - 1000).toISOString() }));
	// The plan skips a file written over eight days ago, and the suite also runs with `Date` moved ahead and not the disk's clock.
	utimesSync(record, new Date(), new Date());
	// Issue #1662: by its sandbox first, which this worker looks for where it keeps them.
	const sandboxes = join(dir, "sandboxes"), kept = join(sandboxes, `gone-${process.pid}`);
	let beside = null, swept = null;
	await runStart({ env: { PI_LOGS_DIR: dir, PI_SANDBOX_DIR: sandboxes, PI_PAUSE_WINDOWS_FILE: join(dir, "windows.json") }, makeDoctorSpawner: (args) => ({ args, start() {}, runOnce: async () => {}, isRunning: () => false, close: async () => {} }), startHostRequestsWorker: (args) => ((operations = args.operations), real(args)), whileRunning: async () => {
		const ask = () => operations.plan("canary", { role: "editor", model: `anthropic/${model}`, flow: "edit", count: 1, capUsd: "1" });
		swept = await ask();
		mkdirSync(kept, { recursive: true });
		writeFileSync(join(kept, "manifest.json"), JSON.stringify({ jobId: `gone-${process.pid}`, createdAt: new Date().toISOString() }));
		beside = await ask();
	} });
	assert.equal(swept.reason, process.getuid?.() ? "canary-sandbox" : "canary-venue");
	assert.equal(beside.reason, process.getuid?.() ? "canary-scope" : "canary-venue");
	const none = [];
	await runStart({ env: { PI_HOST_REQUESTS: "0" }, makeDoctorSpawner: (args) => (none.push(args), { start() {}, runOnce: async () => {}, isRunning: () => false, close: async () => {} }) });
	assert.equal(none.filter((a) => a.events !== undefined).length, 0, "a host that takes no requests starts neither");
});

test("issue #1293 PR 6: a leftover is what the venue lists in the job namespace that no running pickup and no live budget hold carries; an orphan's is not held", { skip }, async () => {
	const { startHostRequestsWorker: real } = await import("../src/host-requests.mjs");
	let operations = null;
	await runStart({
		workerRunningJobs: { list: () => [{ id: "gh-live", at: 1 }] },
		workerHostBudget: { snapshot: () => ({ waiters: 0 }), current: () => ({ memMiB: null, cpuCenti: null }), entries: () => [{ id: "gh-admitted", name: "pi-job-gh-admitted", orphan: null }, { id: "gh-orphan", name: "pi-job-gh-orphan", orphan: { name: "pi-job-gh-orphan", venue: { backend: "local" }, since: 1 } }] },
		listJobContainers: () => async () => [{ name: "pi-job-gh-live" }, { name: "pi-job-gh-admitted" }, { name: "pi-job-gh-orphan" }, { name: "pi-job-old" }],
		startHostRequestsWorker: (args) => ((operations = args.operations), real(args)),
	});
	const plan = await operations.plan("leftover-remove", { all: true });
	assert.equal(plan.state, "planned");
	assert.deepEqual(plan.plan.leftovers, [{ name: "pi-job-gh-orphan", venue: "local" }, { name: "pi-job-old", venue: "local" }], "a running pickup's container and an admitted job's never; a job's orphaned hold and an old leftover are");
	assert.equal(plan.plan.held, 2);
	assert.equal((await operations.plan("leftover-remove", { name: "pi-job-gh-live" })).reason, "leftover-held");
});

test("issue #1040: the doctor runs' afterKill removes the killed child's CPU-reserve helper with one bounded rm -f through the reserve's runner, where the local venue is in use; the updates children get none", { skip }, async () => {
	const constructions = [];
	const runners = [];
	const docker = [];
	// Issue #1049: the worker's own reserve has no state yet (its facts read has not answered), which says nothing of
	// what the child read: the rm runs all the same.
	const states = [];
	let answer = { code: 0, stdout: "" };
	const reserveArgs = [];
	await runStart({
		env: { PI_WORKER_NAME: "box-1", PI_UPDATES_LOOK: "1" },
		makeDoctorSpawner: (args) => (args.events === undefined && constructions.push(args), { start() {}, runOnce: async () => {}, close: async () => {} }),
		makeUpdatesRunner: (args) => (runners.push(args), { start() {}, runOnce: async () => {}, close: async () => {} }),
		makeCpuReserve: (args) => (reserveArgs.push(args), { sync: async () => true, states: () => states }),
		execDockerBounded: async (args, opts) => (docker.push({ args, opts }), answer),
	});
	assert.equal(typeof constructions[0].afterKill, "function");
	assert.deepEqual(runners.map((r) => r.afterKill), [undefined, undefined], "the updates children start no runtime object");
	const said = [];
	const say = (event, data) => said.push([event, data]);
	// sha256("box-1") begins 96fb257c; the pid is the killed child's.
	await constructions[0].afterKill(4242, say);
	assert.deepEqual(docker.map((d) => d.args), [["rm", "-f", "pi-dispatch-cpu-reserve-doctor-96fb257c-4242"]]);
	assert.deepEqual([docker[0].opts.bin, docker[0].opts.timeoutMs], ["docker", 15_000], "bounded like every reserve step");
	assert.deepEqual(said, [], "a name removed, or not there (exit 0), is nothing to say");
	// The same runner the reserve's helper steps go through.
	await reserveArgs[0].run("docker", ["ps"], { timeoutMs: 1 });
	assert.deepEqual(docker.at(-1).opts.withStderr, true);
	docker.length = 0;
	// An rm that failed is said, by its token and the pid, never stderr.
	answer = { code: null, stdout: "", stderr: "secret words", error: { timedOut: true } };
	await constructions[0].afterKill(4243, say);
	assert.deepEqual(said, [["doctor_helper_not_removed", { pid: 4243, reason: "timeout" }]]);
});

test("issue #1049: an unnamed worker's afterKill removes the name its doctor child read under, the empty name's hash; it skips only where its own read of the local venue says no helper runs, or where local is not in use", { skip }, async () => {
	const constructions = [];
	const docker = [];
	let states = [];
	await runStart({
		makeDoctorSpawner: (args) => (args.events === undefined && constructions.push(args), { start() {}, runOnce: async () => {}, close: async () => {} }),
		makeCpuReserve: () => ({ sync: async () => true, states: () => states }),
		execDockerBounded: async (args, opts) => (docker.push({ args, opts }), { code: 0, stdout: "" }),
	});
	const said = [];
	// Doctor reads under `declaredWorkerName ?? ""`: with no PI_WORKER_NAME that is sha256("") = e3b0c442, never the
	// hostname the worker names itself after.
	await constructions[0].afterKill(4245, (event, data) => said.push([event, data]));
	assert.deepEqual(docker.map((d) => d.args), [["rm", "-f", "pi-dispatch-cpu-reserve-doctor-e3b0c442-4245"]]);
	assert.deepEqual(said, []);
	// The worker's own read of `local` says a helper runs there: removed, as with no read yet.
	docker.length = 0;
	states = [{ venue: "podman", method: "user-systemd", status: "held" }, { venue: "local", method: "helper", status: "held" }];
	await constructions[0].afterKill(4247, () => {});
	assert.deepEqual(docker.map((d) => d.args), [["rm", "-f", "pi-dispatch-cpu-reserve-doctor-e3b0c442-4247"]]);
	// It says another method (systemd's driver; rootless, for which `reservePlan` names none): the child reads the same daemon, so no
	// helper was made, and nothing is asked.
	for (const local of [{ venue: "local", method: "system-systemd", status: "held" }, { venue: "local", method: null, status: "unmanaged" }]) {
		docker.length = 0;
		states = [{ venue: "podman", method: "helper", status: "held" }, local];
		await constructions[0].afterKill(4248, () => {});
		assert.deepEqual(docker, [], `local ${local.method}`);
	}
	// `local` in use beside another venue, named after it, with no read of its own yet: removed.
	const mixed = [];
	const mixedDocker = [];
	await runStart({
		env: { PI_BACKENDS: "podman,local" },
		makeAuth: async () => ({ mintToken: async () => "tok", selfId: 1, source: "gh" }), makeHost: () => fakeHost(),
		readPodmanInfo: PODMAN_INFO(), jobUserIdentity: PODMAN_ID,
		makeDoctorSpawner: (args) => (args.events === undefined && mixed.push(args), { start() {}, runOnce: async () => {}, close: async () => {} }),
		makeCpuReserve: () => ({ sync: async () => true, states: () => [] }),
		execDockerBounded: async (args, opts) => (mixedDocker.push({ args, opts }), { code: 0, stdout: "" }),
	});
	await mixed[0].afterKill(4249, () => {});
	assert.deepEqual(mixedDocker.map((d) => d.args), [["rm", "-f", "pi-dispatch-cpu-reserve-doctor-e3b0c442-4249"]]);
	// Podman only: the child reads no docker reserve, so no helper was made and no docker CLI is asked.
	const podmanOnly = [];
	const podmanDocker = [];
	await runStart({
		env: { PI_BACKENDS: "podman", PI_BACKEND_FLOOR: "isolation=enforced,mountSet=enforced,credentialTransit=enforced", PI_JOB_IMAGE: "pi-job:ci" },
		makeAuth: async () => ({ mintToken: async () => "tok", selfId: 1, source: "gh" }), makeHost: () => fakeHost(),
		jobUserIdentity: PODMAN_ID, observationFs: PODMAN_FILES, readPodmanInfo: PODMAN_INFO(),
		makePodmanReaper: () => async () => ({ reaped: true }),
		bootImage: { ok: true, image: "pi-job:ci", imageDigest: "sha256:pod", piVersion: "0.80.7", capabilities: ["anyUid"] },
		makeDoctorSpawner: (args) => (args.events === undefined && podmanOnly.push(args), { start() {}, runOnce: async () => {}, close: async () => {} }),
		makeCpuReserve: () => ({ sync: async () => true, states: () => [{ venue: "local", method: "helper", status: "held" }] }),
		execDockerBounded: async (args, opts) => (podmanDocker.push({ args, opts }), { code: 0, stdout: "" }),
	});
	await podmanOnly[0].afterKill(4246, () => {});
	assert.deepEqual(podmanDocker, []);
});

test("the sweep re-runs the SAME closures boot already built, so one config read serves both", { skip }, async () => {
	// The claim that makes this safe: nothing is rebuilt on a tick, so a tick cannot read a different
	// logsDir or a different retention window than boot did.
	const logReaperCalls = [];
	const sandboxReaperCalls = [];
	let handed;
	await runStart({
		env: { PI_LOGS_DIR: "/x/logs", PI_LOG_RETENTION_DAYS: "9" },
		makeLogReaper: (args) => {
			logReaperCalls.push(args);
			return () => {};
		},
		makeSandboxReaper: (args) => {
			sandboxReaperCalls.push(args);
			return async () => {};
		},
		makeRetentionSweep: (args) => {
			handed = args;
			return { start() {}, sweepOnce: async () => {}, close: async () => {} };
		},
	});
	assert.equal(logReaperCalls.length, 1, "built once at boot, not once per tick");
	assert.equal(sandboxReaperCalls.length, 1);
	assert.equal(logReaperCalls[0].logsDir, "/x/logs");
	assert.equal(logReaperCalls[0].retentionDays, 9);

	// Driving the handed reapers must reach those same closures, which is what "no drift" means. The held index's reaper
	// (issue #1075) asks the boot's Valkey client, which the harness has closed by now: its rejection is what the
	// retention sweep logs as `held_index_reaper_skipped`, and it constructs nothing either.
	const before = logReaperCalls.length + sandboxReaperCalls.length;
	for (const r of handed.reapers) await Promise.resolve(r.reap()).catch((error) => assert.equal(r.name, "held_index", `${r.name} threw: ${error?.message}`));
	assert.equal(logReaperCalls.length + sandboxReaperCalls.length, before, "a sweep constructs nothing");
});

test("boot itself reaps the allocation and console audit month files past retention, keeping the console chain's head", { skip }, async () => {
	// The sweep is held inert so only boot's own calls can reap. The old mtime is fixed far in the past and the files are
	// judged against the subject's real clock: that only grows MORE true as the clock moves, so it is no fuse.
	const logsDir = tempDir("pi-boot-reap-");
	const old = 1_000_000_000;
	const seed = (sub, names) => {
		mkdirSync(join(logsDir, sub), { recursive: true });
		for (const name of names) {
			writeFileSync(join(logsDir, sub, name), "");
			utimesSync(join(logsDir, sub, name), old, old);
		}
	};
	seed("console-audit", ["2024-01.jsonl", "2024-02.jsonl"]);
	seed("allocations", ["2024-01.jsonl"]);
	const { logs } = await runStart({
		env: { PI_LOGS_DIR: logsDir, PI_LOG_RETENTION_DAYS: "30" },
		makeRetentionSweep: () => ({ start() {}, sweepOnce: async () => {}, close: async () => {} }),
	});
	assert.deepEqual(readdirSync(join(logsDir, "console-audit")), ["2024-02.jsonl"], "the old month goes; the newest holds the chain's head and stays, however old");
	assert.deepEqual(readdirSync(join(logsDir, "allocations")), []);
	assert.ok(logs.some((l) => l.event === "reaped_console_audit" && l.file === "2024-01.jsonl"));
});

test("the console audit trail is reaped on PI_CONSOLE_AUDIT_RETENTION_DAYS, not the run history's, in either direction (#761)", { skip }, async () => {
	// Two crossed deployments, each with an old audit month and an old allocation month (both on the run history's
	// retention before this), the sweep held inert so only boot's own calls reap. The old mtime is fixed far in the past
	// and judged against the subject's real clock, which only grows MORE true as the clock moves: no fuse.
	const old = 1_000_000_000;
	const seeded = () => {
		const logsDir = tempDir("pi-boot-audit-reap-");
		for (const [sub, names] of [["console-audit", ["2024-01.jsonl", "2024-02.jsonl"]], ["allocations", ["2024-01.jsonl"]]]) {
			mkdirSync(join(logsDir, sub), { recursive: true });
			for (const name of names) {
				writeFileSync(join(logsDir, sub, name), "");
				utimesSync(join(logsDir, sub, name), old, old);
			}
		}
		return logsDir;
	};
	const inert = () => ({ start() {}, sweepOnce: async () => {}, close: async () => {} });

	// The run history kept forever, the audit trail 30 days: the old audit month goes, the allocations stay.
	const trailShort = seeded();
	const first = await runStart({ env: { PI_LOGS_DIR: trailShort, PI_LOG_RETENTION_DAYS: "0", PI_CONSOLE_AUDIT_RETENTION_DAYS: "30" }, makeRetentionSweep: inert });
	assert.deepEqual(readdirSync(join(trailShort, "console-audit")), ["2024-02.jsonl"], "the audit trail's own 30 days reap the old month");
	assert.deepEqual(readdirSync(join(trailShort, "allocations")), ["2024-01.jsonl"], "the run history's keep-forever still holds the allocations");
	const started = first.logs.find((l) => l.event === "worker_started");
	assert.deepEqual([started.logRetentionDays, started.consoleAuditRetentionDays], [0, 30], "worker_started announces both");

	// The reverse: the run history 30 days, the audit trail kept forever.
	const trailKept = seeded();
	await runStart({ env: { PI_LOGS_DIR: trailKept, PI_LOG_RETENTION_DAYS: "30", PI_CONSOLE_AUDIT_RETENTION_DAYS: "0" }, makeRetentionSweep: inert });
	assert.deepEqual(readdirSync(join(trailKept, "console-audit")).sort(), ["2024-01.jsonl", "2024-02.jsonl"], "0 keeps the audit trail forever");
	assert.deepEqual(readdirSync(join(trailKept, "allocations")), [], "the run history's 30 days reap the allocations");
});

test("the sweep re-runs the audit reaper boot built on its own retention: a tick reaps what boot was told to (#761)", { skip }, async () => {
	// Boot keeps everything (the file is written after it), then the handed console_audit reaper runs as a tick would.
	const logsDir = tempDir("pi-sweep-audit-reap-");
	let handed;
	await runStart({
		env: { PI_LOGS_DIR: logsDir, PI_LOG_RETENTION_DAYS: "0", PI_CONSOLE_AUDIT_RETENTION_DAYS: "30" },
		makeRetentionSweep: (args) => {
			handed = args;
			return { start() {}, sweepOnce: async () => {}, close: async () => {} };
		},
	});
	mkdirSync(join(logsDir, "console-audit"), { recursive: true });
	for (const name of ["2024-01.jsonl", "2024-02.jsonl"]) {
		writeFileSync(join(logsDir, "console-audit", name), "");
		utimesSync(join(logsDir, "console-audit", name), 1_000_000_000, 1_000_000_000);
	}
	await handed.reapers.find((r) => r.name === "console_audit").reap();
	assert.deepEqual(readdirSync(join(logsDir, "console-audit")), ["2024-02.jsonl"]);
});

test("that a run ever ended here: asked before the start's sweep takes the last record, and noted for every record on a worker with no name too (#1651)", { skip }, async () => {
	const logsDir = tempDir("pd-1651-logs-");
	const old = join(logsDir, "gh-old.json");
	writeFileSync(old, JSON.stringify({ jobId: "gh-old", outcome: "completed", endedAt: "2026-01-02T03:04:05.000Z" }));
	utimesSync(old, 1_000_000_000, 1_000_000_000);
	const seeded = [], noted = [], started = [], stopped = [];
	const start = (whileRunning) => runStart({
		whileRunning,
		env: { PI_LOGS_DIR: logsDir, PI_LOG_RETENTION_DAYS: "30" },
		makeLogReaper: () => async () => rmSync(old, { force: true }),
		makeRunMirror: () => assert.fail("a worker with no name keeps no mirror"),
		durable: { makeRunsEver: () => ({ seed: async (got) => seeded.push(got), note: async (record) => noted.push(record.jobId), start: () => (started.push(1), { close: async () => stopped.push(1) }) }) },
	});
	await start(({ captured }) => captured.recordRun({ job: { id: "gh-new", name: "github", data: { kind: "github", repo: "acme/web", target: { type: "issue", number: 1 } } }, result: { outcome: "completed" }, startedAt: "2026-02-02T03:04:05.000Z", endedAt: "2026-02-02T03:05:05.000Z" }));
	assert.deepEqual([seeded.map((s) => s.onDisk), noted], [[true], ["gh-new"]]);
	// And a start over a folder that holds none says so.
	rmSync(join(logsDir, "gh-new.json"), { force: true });
	await start();
	assert.deepEqual(seeded.map((s) => s.onDisk), [true, false]);
	assert.deepEqual([started.length, stopped.length], [2, 2], "what failed is asked again until the worker stops");
});

test("the run mirror writer and the portfolio snapshot are handed this host's PI_RUN_MIRROR_MAX_RUNS as indexMax (#761)", { skip }, async () => {
	const mirrorCalls = [];
	const snapshotCalls = [];
	const { logs } = await runStart({
		env: { PI_WORKER_NAME: "w761-cap", PI_RUN_MIRROR_MAX_RUNS: "1500" },
		makeRunMirror: (args) => (mirrorCalls.push(args), { mirror: async () => true }),
		makePortfolioSnapshot: (args) => (snapshotCalls.push(args), async () => null),
	});
	assert.equal(mirrorCalls.length, 1);
	assert.equal(mirrorCalls[0].indexMax, 1500, "the writer trims the shared index to this host's cap");
	assert.equal(snapshotCalls.length, 1);
	assert.equal(snapshotCalls[0].indexMax, 1500, "the snapshot reads as many as this host keeps");
	assert.equal(snapshotCalls[0].mirror, true);
	assert.equal(logs.find((l) => l.event === "worker_started").runMirrorMaxRuns, 1500);

	// Unset: the default, the cap every writer before this setting trimmed to.
	const defaults = [];
	await runStart({ env: { PI_WORKER_NAME: "w761-cap" }, makeRunMirror: (args) => (defaults.push(args), { mirror: async () => true }) });
	assert.equal(defaults[0].indexMax, 5000);
});

test("settleWithin clears its fuse when the read wins, and still answers when it does not", async () => {
	// ISSUE #300, the timer half. The boot-image read races a five-second unref'd fuse, and when the read
	// won, the inline race left that fuse armed for its full term -- invisible to every census, because
	// `process.getActiveResourcesInfo()` does not report unref'd timers at all (measured), which is why
	// this pin counts through async_hooks, where `destroy` fires for a cleared timer and not for a merely
	// unref'd one. Ungated: no Valkey, no boot, one helper.
	const { createHook } = await import("node:async_hooks");
	// SELF-CONTAINED, deliberately: the second settleWithin call below awaits an unref'd fuse, and a
	// process running ONLY this test (a --test-name-pattern debug run) has nothing else holding the
	// loop -- node then abandons the pending await ("Promise resolution is still pending but the event
	// loop has already resolved"), which is the helper's own documented bare-context boundary biting the
	// test that pins it. This ref'd interval is the ambient loop the real boot provides.
	const keepAlive = setInterval(() => {}, 1000);
	const live = new Set();
	const hook = createHook({
		init(asyncId, type) {
			if (type === "Timeout") live.add(asyncId);
		},
		destroy(asyncId) {
			live.delete(asyncId);
		},
	});
	hook.enable();
	try {
		const before = new Set(live);
		const won = await mod.settleWithin(Promise.resolve({ imageDigest: "sha" }), 5000, {});
		assert.deepEqual(won, { imageDigest: "sha" }, "the read's own answer wins");
		// A cleared timer's destroy hook fires on a later tick; give it two.
		await new Promise((resolve) => setImmediate(resolve));
		await new Promise((resolve) => setImmediate(resolve));
		const leaked = [...live].filter((id) => !before.has(id));
		assert.deepEqual(leaked, [], "the losing fuse is CLEARED, not left armed: unref'd is not cleaned up");

		const fell = await mod.settleWithin(new Promise(() => {}), 5, { fellBack: true });
		assert.deepEqual(fell, { fellBack: true }, "a read that never answers still yields the fallback");
	} finally {
		clearInterval(keepAlive);
		hook.disable();
	}
});

test("the boot-image read goes THROUGH settleWithin (source pin)", () => {
	// The helper's guarantee only reaches production if the call site uses it. The property is not
	// observable through a full boot without racing every other timer the boot arms, so the call site is
	// pinned against the source, the `wiring.test.mjs` SIGBREAK precedent. NEGATIVE half included: the
	// inline race must not come back beside the helper.
	const src = readFileSync(new URL("../src/start.mjs", import.meta.url), "utf8");
	assert.match(src, /const bootImage = await settleWithin\(imagePreflight/, "the boot-image read must ride the fuse-clearing helper");
	assert.ok(!/setTimeout\(\(\) => resolve\({}\), BOOT_IMAGE_TIMEOUT_MS\)/.test(src), "the inline race that leaked its timer must stay gone");
});

// --- the paid terminals announce themselves (issue #288) ------------------------------------------------

/** Settle the void-fired comment/hook chains a listener starts (auth re-resolve + mint + post). */
async function settleListeners() {
	for (let i = 0; i < 6; i++) await new Promise((r) => setImmediate(r));
}

test("a TERMINAL failed attempt comments ONCE through the real adapter; a retried one comments nothing and job_failed stays byte-identical", { skip }, async () => {
	const posted = [];
	const host = fakeHost({ postStatusComment: async (_job, _target, text) => void posted.push(text) });
	const makeAuth = async () => ({ mintToken: async () => "tok", selfId: 1, source: "gh" });
	const { handlers } = await runStart({ makeAuth, makeHost: () => host });

	// finishedOn is BullMQ's own terminal decision: set on the non-retry branch alone, visible here
	// because the emit follows moveToFailed. The guard reads it rather than re-deriving attempts math.
	const from = bootLines.length;
	handlers.failed({ id: "j1", data: { kind: "github", repo: "o/r", target: { type: "issue", number: 7 } }, attemptsMade: 2, finishedOn: 123 }, new Error("boom"));
	await settleListeners();
	assert.deepEqual(posted, ["Failed: an error stopped this job and it will not be retried further. Ask the operator to check the worker log."], "one fixed sentence, never err.message");
	const terminal = parseLines(bootLines.slice(from));
	assert.deepEqual(Object.keys(terminal.find((l) => l.event === "job_failed")), ["event", "jobId", "attempt", "reason", "host", "time"], "the existing line's key set is untouched");

	// A RETRIED attempt (no finishedOn): the log line exactly as before, and no comment of any kind --
	// a flaky daemon must not post three comments for one recovery.
	posted.length = 0;
	const from2 = bootLines.length;
	handlers.failed({ id: "j2", data: { kind: "github", repo: "o/r" }, attemptsMade: 1 }, new Error("flake"));
	await settleListeners();
	assert.deepEqual(posted, [], "a retried attempt must not comment");
	const retried = parseLines(bootLines.slice(from2));
	assert.deepEqual(Object.keys(retried.find((l) => l.event === "job_failed")), ["event", "jobId", "attempt", "reason", "host", "time"]);
	assert.ok(!retried.some((l) => l.event === "comment" || l.event === "comment_failed"), "no adapter activity at all on a retried attempt");
});

test("a terminal container-infra-exit whose attempt signed a used-up quota posts the quota sentence; anything else posts what it did (issue #960)", { skip }, async () => {
	const posted = [];
	const host = fakeHost({ postStatusComment: async (_job, _target, text) => void posted.push(text) });
	const makeAuth = async () => ({ mintToken: async () => "tok", selfId: 1, source: "gh" });
	const { handlers } = await runStart({ makeAuth, makeHost: () => host });
	const { FAILED_COMMENT, FAILED_COMMENT_BY_PROVIDER_FAILURE, FAILED_COMMENT_BY_REASON } = await import("../src/comment-tables.mjs");
	const { NETNS_KEEPER_NOT_HOLDING } = await import("../src/processor.mjs");
	const quota = { kind: "quota-exhausted", subscriptionCode: "subscription_sharing_usage_limit_exceeded", subscriptionProvider: "openai" };
	let n = 0;
	for (const [label, fields, expected] of [
		["a signed quota stop", { reason: "container-infra-exit", providerFailure: quota }, FAILED_COMMENT_BY_PROVIDER_FAILURE["quota-exhausted"]],
		["a quota stop with no subscription code", { reason: "container-infra-exit", providerFailure: { kind: "quota-exhausted" } }, FAILED_COMMENT_BY_PROVIDER_FAILURE["quota-exhausted"]],
		["no provider failure", { reason: "container-infra-exit" }, FAILED_COMMENT],
		["an overload", { reason: "container-infra-exit", providerFailure: { kind: "overloaded" } }, FAILED_COMMENT],
		["a malformed failure", { reason: "container-infra-exit", providerFailure: { ...quota, subscriptionCode: "invented_code" } }, FAILED_COMMENT],
		["a kind that is not a table key", { reason: "container-infra-exit", providerFailure: { kind: "toString" } }, FAILED_COMMENT],
		["another reason", { reason: "container-exit-unknown", providerFailure: quota }, FAILED_COMMENT],
		["a reason with its own row", { reason: NETNS_KEEPER_NOT_HOLDING, providerFailure: quota }, FAILED_COMMENT_BY_REASON[NETNS_KEEPER_NOT_HOLDING]],
	]) {
		posted.length = 0;
		handlers.failed({ id: `q${++n}`, data: { kind: "github", repo: "o/r", target: { type: "issue", number: 7 } }, attemptsMade: 2, finishedOn: 123 }, Object.assign(new Error("provider prose never posted"), fields));
		await settleListeners();
		assert.deepEqual(posted, [expected], label);
	}
	assert.match(FAILED_COMMENT_BY_PROVIDER_FAILURE["quota-exhausted"], /^Failed: the AI provider refused this job's model because the account's usage limit or quota is used up/);
});

test("PI_ON_FAILURE fires for the paid terminals only: terminal-failed and policy worker-abort/runner-policy/provider-auth-refused, nothing else", { skip }, async () => {
	// An unresolvable command still proves the THREADING (the on_failure line is the hook's own), while
	// spawning nothing on a test machine.
	const makeAuth = async () => ({ mintToken: async () => "tok", selfId: 1, source: "gh" });
	const { handlers } = await runStart({ env: { PI_ON_FAILURE: "/nope/pi-notify-does-not-exist" }, makeAuth, makeHost: () => fakeHost() });

	const fired = async (drive) => {
		const from = bootLines.length;
		drive();
		await settleListeners();
		return parseLines(bootLines.slice(from)).filter((l) => l.event === "on_failure");
	};

	const terminal = await fired(() => handlers.failed({ id: "j1", data: { kind: "github", repo: "o/r" }, attemptsMade: 2, finishedOn: 9 }, new Error("x")));
	assert.equal(terminal.length, 1, "the final infra failure pages");
	assert.deepEqual(Object.keys(terminal[0]), ["event", "jobId", "code", "detail", "host", "time"], "the pinned key set, host stamped by the closure");
	assert.equal(terminal[0].detail, "unresolvable");

	assert.equal((await fired(() => handlers.completed({ id: "j2" }, { outcome: "policy", reason: "worker-abort" }))).length, 1, "the 30-minute kill pages");
	assert.equal((await fired(() => handlers.completed({ id: "j3" }, { outcome: "policy", reason: "runner-policy" }))).length, 1, "an in-container stop pages");
	// Issue #437: every named runner reason is an exit 2 that paged as runner-policy before it had a label,
	// so each still pages -- once. Iterated from the set itself, so a new member is covered here unasked.
	for (const reason of RUNNER_POLICY_REASONS) {
		const refused = await fired(() => handlers.completed({ id: `j3-${reason}` }, { outcome: "policy", reason }));
		assert.equal(refused.length, 1, `${reason} pages exactly once`);
		assert.equal(refused[0].jobId, `j3-${reason}`);
	}
	assert.ok(RUNNER_POLICY_REASONS.has("provider-auth-refused"));
	// mcp-config-invalid is both the runner's paid refusal and the pickup's free one of an overlay mcp.json it cannot read
	// whole; only the paid one pages, told apart by budgetReserved as model-not-allowed is.
	assert.equal((await fired(() => handlers.completed({ id: "j3-mcp-paid" }, { outcome: "policy", reason: "mcp-config-invalid", budgetReserved: true }))).length, 1, "the runner's MCP refusal pages");
	assert.equal((await fired(() => handlers.completed({ id: "j3-mcp-free" }, { outcome: "policy", reason: "mcp-config-invalid", budgetReserved: false }))).length, 0, "the pickup's free MCP refusal pages nobody");
	// Issue #596: a job killed for memory is a paid stop only the operator can fix (its memory size), so it pages.
	assert.equal((await fired(() => handlers.completed({ id: "j3-oom" }, { outcome: "policy", reason: "oom-killed", budgetReserved: true }))).length, 1, "a job killed for memory pages");
	assert.equal((await fired(() => handlers.completed({ id: "j4" }, { outcome: "completed" }))).length, 0, "a completion pages nobody");
	assert.equal((await fired(() => handlers.completed({ id: "j5" }, { outcome: "policy", reason: "over-budget" }))).length, 0, "a free pre-spend refusal already comments; a delivery storm must not page");
	assert.equal((await fired(() => handlers.completed({ id: "j6" }, { outcome: "policy", reason: "operator-cancel" }))).length, 0, "the operator initiated it; a push saying what they just did is noise");
	assert.equal((await fired(() => handlers.completed({ id: "j6-agent" }, { outcome: "policy", reason: "agent-cancel" }))).length, 0, "a delegated cancel uses the same no-pager stop policy");
	assert.equal((await fired(() => handlers.failed({ id: "j7", data: { kind: "github", repo: "o/r" }, attemptsMade: 1 }, new Error("x")))).length, 0, "a retried attempt pages nobody");
	// Issue #502: `model-not-allowed` is also the worker's FREE pre-spend refusal, and only the paid one pages.
	assert.equal((await fired(() => handlers.completed({ id: "j8" }, { outcome: "policy", reason: "model-not-allowed", budgetReserved: false }))).length, 0, "the free refusal of a main model off the list pages nobody");
	assert.equal((await fired(() => handlers.completed({ id: "j9" }, { outcome: "policy", reason: "model-not-allowed", budgetReserved: true }))).length, 1, "the runner's paid stop still pages");
});

test("issue #502: the model gates are wired: the real catalog, and PI_ALLOWED_MODELS from env into the processor's deps", { skip }, async () => {
	const makeAuth = async () => ({ mintToken: async () => "tok", selfId: 1, source: "gh" });
	const listed = await runStart({ env: { PI_ALLOWED_MODELS: "anthropic/claude-haiku-4-5,openai/gpt-x" }, makeAuth, makeHost: () => fakeHost() });
	assert.deepEqual(listed.deps.allowedModels, ["anthropic/claude-haiku-4-5", "openai/gpt-x"], "the env list reaches the processor through deps");
	assert.equal(typeof listed.deps.checkModelsKnown, "function", "the model-exists gate is wired, not left at its admit-everything default");
	assert.deepEqual(listed.deps.checkModelsKnown([{ provider: "anthropic", id: "claude-sonnet-9", main: true }]), { unknown: { provider: "anthropic", id: "claude-sonnet-9" }, why: "not-in-catalog" });
	assert.deepEqual(listed.deps.checkModelsKnown([{ provider: "anthropic", id: "claude-haiku-4-5", main: true }]), { ok: true });
	const plain = await runStart({ makeAuth, makeHost: () => fakeHost() });
	assert.equal(plain.deps.allowedModels, null, "unset is unrestricted");
});

test("with PI_ON_FAILURE unset, a terminal failure produces no on_failure line and the existing lines are unchanged", { skip }, async () => {
	const makeAuth = async () => ({ mintToken: async () => "tok", selfId: 1, source: "gh" });
	const { handlers } = await runStart({ makeAuth, makeHost: () => fakeHost() });
	const from = bootLines.length;
	handlers.failed({ id: "j1", data: { kind: "github", repo: "o/r" }, attemptsMade: 2, finishedOn: 9 }, new Error("x"));
	handlers.completed({ id: "j2" }, { outcome: "policy", reason: "worker-abort" });
	await settleListeners();
	const lines = parseLines(bootLines.slice(from));
	assert.ok(!lines.some((l) => l.event === "on_failure"), "unset means not constructed: no spawn, no line, byte-identical");
	assert.deepEqual(Object.keys(lines.find((l) => l.event === "job_failed")), ["event", "jobId", "attempt", "reason", "host", "time"]);
	assert.deepEqual(Object.keys(lines.find((l) => l.event === "job_completed")), ["event", "jobId", "outcome", "reason", "host", "time"]);
});

test("hook publication follows the worker's existing terminal rules; deleting history and leaving the hook unset changes no result (#775)", { skip }, async () => {
	for (const enabled of [false, true]) await runStart({
		env: enabled ? { PI_ON_FAILURE: "/nope/pi-notify-does-not-exist" } : {}, now: () => 1_800_000_000_000,
		whileRunning: async ({ captured, handlers }) => {
			const key = hookRunsKey(captured.name);
			await captured.redis.del(key);
			for (const id of ["first", "after-delete"]) {
				const result = { outcome: "policy", reason: "worker-abort", budgetReserved: true };
				handlers.completed({ id }, result);
				assert.deepEqual(result, { outcome: "policy", reason: "worker-abort", budgetReserved: true });
				for (let n = 0; n < 30 && enabled && await captured.redis.llen(key) === 0; n++) await new Promise((resolve) => setImmediate(resolve));
				if (enabled) {
					const record = JSON.parse((await captured.redis.lrange(key, 0, 0))[0]);
					assert.equal(record.jobId, id);
					assert.equal(record.detail, "unresolvable");
					assert.equal(record.reason, "worker-abort");
					assert.equal(record.outcome, "policy");
					assert.equal(record.at, 1_800_000_000_000);
				} else assert.equal(await captured.redis.exists(key), 0, "unset creates no hook record");
				await captured.redis.del(key);
				await captured.redis.srem(HOOK_HOSTS, captured.name);
			}
		},
	});
});

// --- a job that finished, then lost its lock (DES-TERMINAL-COMMENTS-AND-FAILURE-HOOK) ---------------------------------

/** The record the first run wrote before Valkey came back and BullMQ refused its completion. */
const LOST_LOCK_CREATED = Date.parse("2026-10-04T10:00:00.000Z");
const lostLockRecord = (id, over = {}) => ({ jobId: id, kind: "github", outcome: "completed", reason: null, exitCode: 0, budgetReserved: true, attempt: 1, startedAt: "2026-10-04T10:00:01.000Z", endedAt: "2026-10-04T10:04:00.000Z", ...over });
/** The job as BullMQ emits it after the stall check's deferred failure: `attemptsMade` already counts this attempt. */
const lostLockJob = (id, over = {}) => ({ id, data: { kind: "github", repo: "o/r", target: { type: "issue", number: 7 } }, attemptsMade: 1, finishedOn: 9, timestamp: LOST_LOCK_CREATED, ...over });
const stalledError = async () => {
	const { STALLED_FAILED_REASON } = await import("../src/index.mjs");
	return new Error(STALLED_FAILED_REASON);
};

async function lostLockBoot({ env = {}, readMirroredRecord, makeDiskKeeping } = {}) {
	const posted = [];
	const host = fakeHost({ postStatusComment: async (_job, _target, text) => void posted.push(text) });
	const makeAuth = async () => ({ mintToken: async () => "tok", selfId: 1, source: "gh" });
	const out = await runStart({ env: { PI_ON_FAILURE: "/nope/pi-notify-does-not-exist", ...env }, makeAuth, makeHost: () => host, makeDiskKeeping, ...(readMirroredRecord ? { readMirroredRecord } : {}) });
	const drive = async (job, err) => {
		const from = bootLines.length;
		out.handlers.failed(job, err);
		await settleListeners();
		return parseLines(bootLines.slice(from));
	};
	return { ...out, posted, drive };
}

test("a finished job's model attempt key gets its expiry in the listeners: completed, failed with finishedOn and the stall, never a retried failure (#812)", { skip }, async () => {
	const logsDir = tempDir("pi-model-attempt-");
	writeFileSync(join(logsDir, "gh-41.json"), `${JSON.stringify(lostLockRecord("gh-41"))}\n`);
	const finished = [], choices = [];
	let refuse = false;
	const makeAuth = async () => ({ mintToken: async () => "tok", selfId: 1, source: "gh" });
	const { handlers } = await runStart({
		env: { PI_LOGS_DIR: logsDir },
		makeAuth,
		makeHost: () => fakeHost(),
		finishModelSelection: async (_redis, _id, end) => void choices.push(end),
		finishModelAttempt: async (redis, id) => {
			assert.equal(typeof redis?.pexpire, "function", "the worker's own client");
			finished.push(id);
			if (refuse) throw new Error("ECONNRESET");
		},
	});
	const queueName = "pi-jobs@mini1";
	const data = { kind: "github", repo: "o/r", target: { type: "issue", number: 7 } };
	const drive = async (fn) => {
		finished.length = 0;
		const from = bootLines.length;
		fn();
		await settleListeners();
		return parseLines(bootLines.slice(from));
	};
	// The processor's id, `queueName:jobId`, for every outcome the queue settled.
	await drive(() => handlers.completed({ id: "j1", queueName }, { outcome: "completed" }));
	assert.deepEqual(finished, ["pi-jobs@mini1:j1"], "a completed job, whatever its outcome");
	await drive(() => handlers.completed({ id: "j1", queueName }, { outcome: "policy", reason: "worker-abort" }));
	assert.deepEqual(finished, ["pi-jobs@mini1:j1"], "a returned stop finished the job too");
	await drive(() => handlers.failed({ id: "j1", queueName, data, attemptsMade: 2, finishedOn: 9 }, new Error("x")));
	assert.deepEqual(finished, ["pi-jobs@mini1:j1"], "a terminal failure");
	// A job that draws from a pool has such a mark beside its choice (issue #1869), also where no choice was made.
	await drive(() => handlers.completed({ id: "j5", queueName, data: { ...data, modelSelection: { strategy: "random", candidates: ["openai/a", "openai/b"] } } }, { outcome: "completed" }));
	assert.deepEqual(finished, ["pi-jobs@mini1:j5"], "a pool's job");
	const { MODEL_SELECTION_FINISH } = await import("../src/model-selection-record.mjs");
	await drive(() => handlers.completed({ id: "j6", queueName, data: { ...data, modelSelection: { strategy: "random", candidates: ["openai/a", "openai/b"] } }, [MODEL_SELECTION_FINISH]: { attempt: 2, revision: 5 } }, { outcome: "completed" }));
	assert.deepEqual([finished, choices], [["pi-jobs@mini1:j6"], [{ attempt: 2, expectedRevision: 5 }]], "and its choice ends with it");
	// A failure the queue will retry keeps its key without expiry: the retry reads it.
	await drive(() => handlers.failed({ id: "j2", queueName, data, attemptsMade: 1 }, new Error("flake")));
	assert.deepEqual(finished, [], "a retried attempt");
	// The stall check's terminal failure, here of an attempt that completed and then lost its lock: the early return.
	const stall = await stalledError();
	const lost = await drive(() => handlers.failed(lostLockJob("gh-41", { queueName }), stall));
	assert.deepEqual(finished, ["pi-jobs@mini1:gh-41"]);
	assert.equal(lost.filter((l) => l.event === "job_lost_lock_after_completion").length, 1, "the lost-lock path ran as before");
	// An expiry that fails is one fixed line, the job id and nothing of the error.
	refuse = true;
	const failedLines = await drive(() => handlers.completed({ id: "j3", queueName }, { outcome: "completed" }));
	assert.deepEqual(failedLines.filter((l) => l.event === "model_attempt_finish_failed").map((l) => Object.keys(l)), [["event", "jobId", "host", "time"]]);
	assert.equal(failedLines.find((l) => l.event === "model_attempt_finish_failed").jobId, "j3");
	assert.ok(failedLines.some((l) => l.event === "job_completed"), "the terminal line is unchanged");
	// A job with no queue name to read (this harness's worker has none either) names no key, so nothing is sent.
	refuse = false;
	await drive(() => handlers.completed({ id: "j4" }, { outcome: "completed" }));
	assert.deepEqual(finished, []);
});

test("a terminal stall failure of a job whose record says this attempt completed: one lost-lock line, no failure comment, no page", { skip }, async () => {
	const logsDir = tempDir("pi-lost-lock-");
	writeFileSync(join(logsDir, "gh-41.json"), `${JSON.stringify(lostLockRecord("gh-41"))}\n`);
	const { drive, posted } = await lostLockBoot({ env: { PI_LOGS_DIR: logsDir } });
	const lines = await drive(lostLockJob("gh-41"), await stalledError());
	assert.deepEqual(posted, [], "the job completed: nobody is told it failed");
	assert.ok(!lines.some((l) => l.event === "on_failure"), "and nobody is paged");
	assert.ok(!lines.some((l) => l.event === "job_failed"), "job_failed is not the terminal line of a job that completed");
	const terminal = lines.filter((l) => l.event === "job_lost_lock_after_completion");
	assert.equal(terminal.length, 1, "exactly one terminal line (REQ-LOCAL-JOB-VISIBILITY)");
	assert.deepEqual(Object.keys(terminal[0]), ["event", "jobId", "outcome", "host", "time"]);
	assert.equal(terminal[0].jobId, "gh-41");
	assert.equal(terminal[0].outcome, "completed");
});

test("the lost-lock check keeps the failure comment and the page unless the record settles THIS attempt, for THIS reason", { skip }, async () => {
	const logsDir = tempDir("pi-lost-lock-");
	const write = (id, over) => writeFileSync(join(logsDir, `${id}.json`), `${JSON.stringify(lostLockRecord(id, over))}\n`);
	write("gh-a", { attempt: 1 });
	write("gh-f", { outcome: "failed" });
	write("gh-o");
	write("gh-old", { startedAt: "2026-10-04T09:00:00.000Z" });
	const { drive, posted } = await lostLockBoot({ env: { PI_LOGS_DIR: logsDir } });
	const rejected = [];
	const cases = [
		["a record of an earlier attempt", lostLockJob("gh-a", { attemptsMade: 2 }), await stalledError()],
		["a failed record", lostLockJob("gh-f"), await stalledError()],
		["any other failure reason", lostLockJob("gh-o"), new Error("boom")],
		["a record older than the job (a reused id)", lostLockJob("gh-old"), await stalledError()],
		["no record at all", lostLockJob("gh-none"), await stalledError()],
	];
	for (const [label, job, err] of cases) {
		posted.length = 0;
		const lines = await drive(job, err);
		assert.deepEqual(posted, ["Failed: an error stopped this job and it will not be retried further. Ask the operator to check the worker log."], `${label}: comments`);
		assert.equal(lines.filter((l) => l.event === "on_failure").length, 1, `${label}: pages`);
		assert.equal(lines.filter((l) => l.event === "job_failed").length, 1, `${label}: job_failed is the terminal line`);
		assert.ok(!lines.some((l) => l.event === "job_lost_lock_after_completion"), `${label}: no lost-lock line`);
		rejected.push(lines.filter((l) => l.event === "job_lost_lock_record_rejected").map((l) => [l.jobId, l.reason, l.source]));
	}
	// Why the record did not suppress the comment, said with a fixed token (never for a reason the check does not
	// apply to, and never for a record that is not there).
	assert.deepEqual(rejected, [[["gh-a", "other-attempt", "local"]], [["gh-f", "failed", "local"]], [], [["gh-old", "older-than-job", "local"]], []]);
});

test("a producer clock ahead of the worker's, within RECORD_CLOCK_SKEW_MS, still suppresses; an unreadable record is named", { skip }, async () => {
	const logsDir = tempDir("pi-lost-lock-");
	// The record started 4 minutes BEFORE the job's creation stamp: two hosts' clocks, not an older job.
	writeFileSync(join(logsDir, "gh-skew.json"), `${JSON.stringify(lostLockRecord("gh-skew", { startedAt: new Date(LOST_LOCK_CREATED - 4 * 60_000).toISOString() }))}\n`);
	writeFileSync(join(logsDir, "gh-bad.json"), "{not json");
	const { drive, posted } = await lostLockBoot({ env: { PI_LOGS_DIR: logsDir } });
	const skewed = await drive(lostLockJob("gh-skew"), await stalledError());
	assert.deepEqual(posted, []);
	assert.equal(skewed.filter((l) => l.event === "job_lost_lock_after_completion").length, 1);
	const bad = await drive(lostLockJob("gh-bad"), await stalledError());
	assert.equal(posted.length, 1, "an unreadable record keeps the failure path");
	assert.deepEqual(bad.filter((l) => l.event === "job_lost_lock_record_rejected").map((l) => [l.reason, l.source]), [["unreadable", "local"]]);
});

test("a lost-lock job whose record is a paid policy stop pages as that stop, once, and comments nothing more", { skip }, async () => {
	const logsDir = tempDir("pi-lost-lock-");
	writeFileSync(join(logsDir, "gh-p.json"), `${JSON.stringify(lostLockRecord("gh-p", { outcome: "policy", reason: "runner-policy", exitCode: 2 }))}\n`);
	writeFileSync(join(logsDir, "gh-q.json"), `${JSON.stringify(lostLockRecord("gh-q", { outcome: "policy", reason: "over-budget", budgetReserved: false }))}\n`);
	const { drive, posted } = await lostLockBoot({ env: { PI_LOGS_DIR: logsDir } });
	const paid = await drive(lostLockJob("gh-p"), await stalledError());
	assert.deepEqual(posted, [], "the processor already posted the stop's own sentence before it returned");
	const pages = paid.filter((l) => l.event === "on_failure");
	assert.equal(pages.length, 1, "the page the completed listener never got to send");
	assert.deepEqual(paid.find((l) => l.event === "job_lost_lock_after_completion"), { event: "job_lost_lock_after_completion", jobId: "gh-p", outcome: "policy", reason: "runner-policy", host: paid.find((l) => l.event === "job_lost_lock_after_completion").host, time: paid.find((l) => l.event === "job_lost_lock_after_completion").time });
	const free = await drive(lostLockJob("gh-q"), await stalledError());
	assert.ok(!free.some((l) => l.event === "on_failure"), "a free refusal pages nobody, exactly as the completed listener decides");
	assert.deepEqual(posted, []);
});

test("a lost-lock job whose record a newer pi-dispatch wrote is settled by its outcome alone: its reason is neither logged nor paged on (issue #761)", { skip }, async () => {
	const logsDir = tempDir("pi-lost-lock-");
	// The same paid policy stop as above, but `v: 2`: that release's `reason` may mean something else.
	writeFileSync(join(logsDir, "gh-n.json"), `${JSON.stringify({ ...lostLockRecord("gh-n", { outcome: "policy", reason: "runner-policy", exitCode: 2 }), v: 2 })}\n`);
	const { drive, posted } = await lostLockBoot({ env: { PI_LOGS_DIR: logsDir } });
	const lines = await drive(lostLockJob("gh-n"), await stalledError());
	assert.deepEqual(posted, [], "the record still settles this attempt: no failure comment");
	assert.ok(!lines.some((l) => l.event === "on_failure"), "and no page from a reason this build cannot read");
	const terminal = lines.filter((l) => l.event === "job_lost_lock_after_completion");
	assert.equal(terminal.length, 1);
	assert.deepEqual(Object.keys(terminal[0]), ["event", "jobId", "outcome", "host", "time"], "the outcome, without the reason");
	assert.equal(terminal[0].outcome, "policy");
});

test("on a fleet the lost-lock check falls back to the run mirror, and a single host never asks one", { skip }, async () => {
	const logsDir = tempDir("pi-lost-lock-");
	const asked = [];
	const fromMirror = async (_redis, sanitizedId) => (asked.push(sanitizedId), lostLockRecord("repeat:n:5"));
	const fleet = await lostLockBoot({ env: { PI_LOGS_DIR: logsDir, PI_WORKER_NAME: `ll-${process.pid}` }, readMirroredRecord: fromMirror });
	const lines = await fleet.drive(lostLockJob("repeat:n:5"), await stalledError());
	assert.deepEqual(asked, ["repeat_n_5"], "this host has no file for the job; the mirror is asked by the writer's own sanitized id");
	assert.deepEqual(fleet.posted, []);
	assert.equal(lines.filter((l) => l.event === "job_lost_lock_after_completion").length, 1);
	assert.ok(!lines.some((l) => l.event === "on_failure" || l.event === "job_failed"));

	asked.length = 0;
	const single = await lostLockBoot({ env: { PI_LOGS_DIR: logsDir }, readMirroredRecord: fromMirror });
	const alone = await single.drive(lostLockJob("repeat:n:5"), await stalledError());
	assert.deepEqual(asked, [], "no worker name, no mirror, no Valkey read");
	assert.equal(single.posted.length, 1, "and with no record anywhere the failure path stands");
	assert.equal(alone.filter((l) => l.event === "job_failed").length, 1);
});

test("a terminal stall waits only for its own local processor and a rejection still reports failure", { skip }, async () => {
	const { captured, drive, posted } = await lostLockBoot({ env: { PI_LOGS_DIR: tempDir("pi-stall-active-") } });
	const job = lostLockJob("gh-active", { queueName: "pi-jobs", timestamp: 123 });
	const stop = new AbortController();
	let release;
	const pending = new Promise((resolve) => { release = resolve; });
	const run = captured.liveProcessors.track(async (_job, token, signal) => {
		assert.equal(token, "token");
		assert.equal(signal.aborted, false);
		await pending;
		assert.equal(signal.reason, "operator-cancel");
		throw new Error("failed work");
	});
	assert.equal(run.length, 3);
	const original = { ...job, attemptsMade: 0 };
	const work = run(original, "token", stop.signal);
	const err = await stalledError();
	for (const change of [{ queueName: "other" }, { timestamp: 124 }, { attemptsMade: 2 }]) {
		const lines = await drive({ ...job, ...change }, err);
		assert.ok(lines.some((l) => l.event === "job_failed"));
	}
	const before = posted.length;
	const lines = await drive(job, err);
	assert.ok(lines.some((l) => l.event === "job_stall_processor_active"));
	assert.equal(posted.length, before);
	assert.equal(captured.liveProcessors.cancel(job, "wrong-object"), false);
	assert.equal(captured.liveProcessors.cancel(original, "operator-cancel"), true);
	release();
	await assert.rejects(work, /failed work/);
	assert.equal(captured.liveProcessors.cancel(original, "late"), false);
	assert.equal(captured.liveProcessors.settlement(job), null);
	await settleListeners();
	assert.equal(posted.length, before + 1);
});

test("cancellation survives a lost queue handle and preserves the first reason", { skip }, async () => {
	const { makeLiveProcessors } = await import("../src/index.mjs");
	const live = makeLiveProcessors();
	const signals = [];
	let release;
	const pending = new Promise((resolve) => { release = resolve; });
	const run = live.track(async (_job, _token, signal) => {
		signals.push(signal);
		await pending;
	});
	const stop = new AbortController();
	const jobs = [0, 1, 2].map((attemptsMade) => ({ id: "gh-2", queueName: "q", attemptsMade, timestamp: 123 }));
	const work = jobs.map((job, i) => run(job, "token", i ? new AbortController().signal : stop.signal));
	stop.abort("operator-cancel");
	assert.equal(live.cancel(jobs[1], "max-minutes"), true);
	assert.equal(signals[2].aborted, false);
	live.shutdown();
	assert.deepEqual(signals.map((s) => s.reason), ["operator-cancel", "max-minutes", "shutdown"]);
	release();
	await Promise.all(work);
});

test("LIVE: a job whose lock is lost while its processor runs is run once, neither commented failed nor paged, plain and scheduled", { skip }, async () => {
	const { Queue, Worker } = await import("bullmq");
	const { parseConnection, makeRedisClient } = await import("../src/connection.mjs");
	const { makeProcessor } = await import("../src/index.mjs");
	const { makeRecordWriter: realRecordWriter } = await import("../src/run-history.mjs");
	const logsDir = tempDir("pi-lost-lock-live-");
	const posted = [];
	const host = fakeHost({ postStatusComment: async (_job, _target, text) => void posted.push(text) });
	const makeAuth = async () => ({ mintToken: async () => "tok", selfId: 1, source: "gh" });
	// The REAL record writer and the REAL listeners and lookup, from a real boot; only the queue below is this test's.
	const { captured, handlers } = await runStart({ env: { PI_LOGS_DIR: logsDir, PI_ON_FAILURE: "/nope/pi-notify-does-not-exist" }, makeAuth, makeHost: () => host, makeRecordWriter: realRecordWriter });

	const name = `pi-jobs-lostlock-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
	const conn = parseConnection(VALKEY_URL);
	const redis = makeRedisClient(VALKEY_URL);
	const queue = new Queue(name, { connection: conn });
	const fixedNow = new Date(Date.UTC(2099, 0, 5, 12, 0, 0));
	const budgetKey = "budget:2099-01-05";
	const runs = [];
	const processorLogs = [];
	const events = [];
	let current = null;
	let worker;
	const waitFor = async (fn, ms = 15_000) => {
		const deadline = Date.now() + ms;
		for (;;) {
			const v = await fn();
			if (v) return v;
			if (Date.now() > deadline) throw new Error("waitFor timed out");
			await new Promise((r) => setTimeout(r, 50));
		}
	};
	try {
		await redis.del(budgetKey);
		const base = makeProcessor({
			cancelJob: () => {},
			stopContainer: () => {},
			redis,
			getSettings: () => ({ provider: "anthropic", model: "m", maxTurns: 30, dailyCap: 100, concurrency: 1 }),
			recordRun: captured.recordRun,
			settledRecord: captured.settledRecord,
			deps: {
				mintToken: async () => null,
				isDefaultBranchProtected: async () => true,
				prepareWorkspace: async () => ({ workspace: "/tmp/ws", jobDir: "/tmp/job" }),
				// The container "runs", and while it does the queue loses the job's lock: the state a Valkey outage
				// longer than the renewal window leaves (b1's repro), made deterministic by deleting the key.
				runContainer: async () => {
					const id = current;
					runs.push(id);
					// A second run of one id (the defect) returns at once, so it fails on the run count below, not on a timeout.
					if (runs.filter((r) => r === id).length > 1) return { code: 0, aborted: false };
					await redis.del(`bull:${name}:${id}:lock`);
					if (id === "manual:lostlock:2") {
						// Force the failure listener to run while this processor still owns the work.
						await waitFor(() => events.some(([event, key]) => event === "failed" && key === id));
						await settleListeners();
					}
					await waitFor(async () => !(await redis.lrange(`bull:${name}:active`, 0, -1)).includes(id));
					return { code: 0, aborted: false };
				},
				cleanup: async () => {},
				comment: async () => {},
				log: (event, fields) => processorLogs.push({ event, ...fields }),
				now: fixedNow,
			},
		});
		const processor = (job, token, signal) => ((current = job.id), base(job, token, signal));
		worker = new Worker(name, captured.liveProcessors.track(processor), { connection: { ...conn, maxRetriesPerRequest: null }, concurrency: 1, maxStalledCount: 0, stalledInterval: 250 });
		worker.on("error", () => {});
		const from = bootLines.length;
		worker.on("failed", (job, err) => (events.push(["failed", job.id]), handlers.failed(job, err)));
		worker.on("completed", (job, result) => (events.push(["completed", job.id]), handlers.completed(job, result)));

		// PLAIN: the stall check stores a deferred failure, and the next pickup fails the job without the processor.
		await queue.add("local", { kind: "local", folder: "/proj", flow: "tidy", provider: "anthropic", model: "m", maxTurns: 7 }, { jobId: "manual:lostlock:1" });
		await waitFor(() => events.some(([e, id]) => e === "failed" && id === "manual:lostlock:1"));
		// Either terminal line, so a regression fails on the assertion below rather than on a timeout.
		const plainEnd = await waitFor(() => parseLines(bootLines.slice(from)).find((l) => (l.event === "job_lost_lock_after_completion" || l.event === "job_failed") && l.jobId === "manual:lostlock:1"));
		assert.equal(plainEnd.event, "job_lost_lock_after_completion", "the plain job's terminal line says it completed and lost its lock");
		assert.deepEqual(runs, ["manual:lostlock:1"], "the plain job ran once");

		// SCHEDULED: the stall check skips the failure for a live scheduler and moves the job back to wait.
		await queue.upsertJobScheduler("lostlock", { every: 3_600_000 }, { name: "local", data: { kind: "local", folder: "/proj", flow: "tidy", provider: "anthropic", model: "m", maxTurns: 7, trigger: { id: "lostlock", pattern: "every" } } });
		await waitFor(() => events.some(([e, id]) => e === "completed" && id.startsWith("repeat:lostlock:")));
		const schedId = events.find(([e, id]) => e === "completed" && id.startsWith("repeat:lostlock:"))[1];
		assert.deepEqual(runs, ["manual:lostlock:1", schedId], "the scheduled job ran once: its re-delivery was returned, not run (CONST-RETRY-INFRA-ONLY)");
		assert.ok(processorLogs.some((l) => l.event === "job_lost_lock_after_completion" && l.jobId === schedId && l.outcome === "completed"));

		worker.concurrency = 2;
		await queue.add("local", { kind: "local", folder: "/proj", flow: "tidy", provider: "anthropic", model: "m", maxTurns: 7 }, { jobId: "manual:lostlock:2" });
		await waitFor(() => parseLines(bootLines.slice(from)).some((l) => l.event === "job_lost_lock_after_completion" && l.jobId === "manual:lostlock:2"));
		assert.deepEqual(runs, ["manual:lostlock:1", schedId, "manual:lostlock:2"]);
		await settleListeners();
		const lines = parseLines(bootLines.slice(from));
		assert.ok(lines.some((l) => l.event === "job_stall_processor_active" && l.jobId === "manual:lostlock:2"));
		assert.deepEqual(posted, [], "no failure comment for either job");
		assert.ok(!lines.some((l) => l.event === "comment"), "nothing through the local comment fallthrough either");
		assert.ok(!lines.some((l) => l.event === "on_failure"), "nobody paged");
		assert.ok(!lines.some((l) => l.event === "job_failed"), "no job_failed line");
		assert.deepEqual(lines.filter((l) => l.event === "job_completed").map((l) => [l.jobId, l.outcome]), [[schedId, "completed"]], "the scheduled job ends completed, as its record says");
		const record = JSON.parse(readFileSync(join(logsDir, `${schedId.replace(/[^A-Za-z0-9._-]/g, "_")}.json`), "utf8"));
		assert.equal(record.attempt, 1, "the first run's record stands, not a second run's");
	} finally {
		await queue.removeJobScheduler("lostlock").catch(() => {});
		await worker?.close(true).catch(() => {});
		await queue.obliterate({ force: true }).catch(() => {});
		await queue.close().catch(() => {});
		await redis.del(budgetKey).catch(() => {});
		redis.disconnect();
	}
});

test("a terminal LOCAL failure comments into the log fallthrough with the fixed sentence, and posts nothing to any forge (review finding)", { skip }, async () => {
	const forgeCalls = [];
	const host = fakeHost({ postStatusComment: async () => void forgeCalls.push(1) });
	const makeAuth = async () => ({ mintToken: async () => "tok", selfId: 1, source: "gh" });
	const { handlers } = await runStart({ makeAuth, makeHost: () => host });
	const from = bootLines.length;
	handlers.failed({ id: "L-1", data: { kind: "local", folder: "/Users/op/private-project" }, attemptsMade: 2, finishedOn: 9 }, new Error("x"));
	await settleListeners();
	const lines = parseLines(bootLines.slice(from));
	const line = lines.find((l) => l.event === "comment");
	assert.ok(line, "the local terminal comment is the stdout line -- the only signal a cron deployment has");
	assert.equal(line.text, "Failed: an error stopped this job and it will not be retried further. Ask the operator to check the worker log.");
	assert.ok(!line.text.includes("/Users"), "fixed and path-free: this text sits verbatim in a persistent service log");
	assert.deepEqual(forgeCalls, [], "a local job has no forge to post to");
});

test("a real err.reason token rides the hook's argv end to end, through a REAL script (review finding)", { skip }, async () => {
	// The unit suite pins the shape guard; this drives the whole seam -- listener -> fire -> spawn -- with
	// a real executable, so the token's verbatim passage is proven where it actually travels.
	const { writeFileSync, chmodSync, readFileSync, existsSync } = await import("node:fs");
	const { join } = await import("node:path");
	const dir = tempDir("on-failure-");
	const script = join(dir, "notify.sh");
	const out = join(dir, "args.txt");
	// The script also echoes an env marker: the hook must inherit the WORKER'S injected env, not the
	// ambient process.env (the #309 rule every spawner in start.mjs follows -- review finding).
	writeFileSync(script, `#!/bin/sh\necho "$@ marker=$INJECTED_ENV_MARKER" >> "${out}"\n`);
	chmodSync(script, 0o755);
	const makeAuth = async () => ({ mintToken: async () => "tok", selfId: 1, source: "gh" });
	const { handlers } = await runStart({ env: { PI_ON_FAILURE: script, INJECTED_ENV_MARKER: "threaded" }, makeAuth, makeHost: () => fakeHost() });
	handlers.failed({ id: "gh-9", data: { kind: "github", repo: "o/r" }, attemptsMade: 2, finishedOn: 9 }, Object.assign(new Error("the runtime could not start the container, exit 125"), { reason: "container-never-started" }));
	// A real child: poll for its write rather than guessing its scheduling, on a WALL CLOCK. The bound is a
	// ceiling on a hang, never a wait in the healthy case: the poll measures 146-292ms idle and 1642ms at its
	// worst under deliberate fork pressure (19 node processes on 14 cores), so the ceiling sits about 6x above
	// anything observed and the loop leaves on its first look once the complete line is there.
	//
	// NOT `i < n` (issue #369, and issue #221 is the same defect one file over -- see service.test.mjs's
	// waitForMarker, which this shape is copied from). A nominal count undercharges every iteration by the
	// existsSync plus the event-loop hop, so the bound it enforces is neither the number in the source nor
	// knowable, and the term it undercharges is exactly the one that grows under the full parallel suite --
	// which `contract-tests` runs. The old `i < 100` at 20ms read as 2s, was less, and
	// missed: the assertion below then failed wearing "the hook really spawned", which reads as a defect in
	// the failure hook and is not one.
	//
	// NOT lifted into test/helpers/ beside temp-dir.mjs, deliberately. This is the suite's only real-child
	// iteration-count poll, and service.test.mjs's sibling declines a shared ceiling for a reason of its own:
	// its bound is DERIVED from the signal stub's lifetime, so a shared constant would be a second place for
	// that relationship to be wrong. One caller and one standing opt-out is not a helper, it is a third thing
	// to keep in step.
	const deadline = Date.now() + 10_000;
	let written = "";
	// The shell creates the redirect before echo writes. Under full-suite pressure, existence alone can win that
	// interval and read an empty file; the newline proves the script finished the record whose argv we assert.
	while (Date.now() < deadline) {
		if (existsSync(out)) written = readFileSync(out, "utf8");
		if (written.endsWith("\n")) break;
		await new Promise((r) => setTimeout(r, 20));
	}
	assert.ok(written.endsWith("\n"), "the hook did not complete its output within the 10s ceiling");
	// The host cell is this machine's derived worker name, which varies -- pin the id-only trio exactly
	// and only the SHAPE of the fourth.
	const argv = written.trim().split(" ");
	assert.deepEqual(argv.slice(0, 3), ["gh-9", "failed", "container-never-started"], "a VALID token passes the guard verbatim; the message never rides");
	assert.equal(argv.length, 5, "host rides fourth, whatever this machine calls itself, then the marker cell");
	assert.equal(argv[4], "marker=threaded", "the hook runs with the worker's injected env, never the ambient one");
});

test("issue #1326: with PI_ON_NEEDS_PERSON set the worker runs that script once for a request, and unset it hands the job loop nothing", { skip }, async () => {
	const { writeFileSync, chmodSync, readFileSync, existsSync } = await import("node:fs");
	const { join } = await import("node:path");
	const { createHash, randomBytes } = await import("node:crypto");
	const { NEEDS_TOLD_PREFIX } = await import("../src/needs-person.mjs");
	const { requestKeyOf } = await import("../src/request-address.mjs");
	const dir = tempDir("on-needs-person-");
	const script = join(dir, "notify.sh");
	const out = join(dir, "args.txt");
	writeFileSync(script, `#!/bin/sh\necho "$# $@" >> "${out}"\n`);
	chmodSync(script, 0o755);
	const makeAuth = async () => ({ mintToken: async () => "tok", selfId: 1, source: "gh" });
	const off = await runStart({ makeAuth, makeHost: () => fakeHost() });
	assert.equal(off.captured.deps.needsPerson, undefined);
	const read = () => (existsSync(out) ? readFileSync(out, "utf8").split("\n").slice(0, -1) : []);
	const asked = { event: "question", cue: "decision", priority: "high", jobId: "gh-1326", id: randomBytes(32).toString("hex"), generation: 1, kind: "question" };
	const other = { ...asked, jobId: "gh-1327", id: randomBytes(32).toString("hex"), priority: null };
	await runStart({
		env: { PI_ON_NEEDS_PERSON: script, PI_WORKER_NAME: "needs-1326" }, makeAuth, makeHost: () => fakeHost(),
		whileRunning: async ({ deps, captured }) => {
			try {
				for (const one of [asked, asked, other]) deps.needsPerson(one, null);
				const deadline = Date.now() + 10_000;
				while (read().length < 2 && Date.now() < deadline) await new Promise((r) => setTimeout(r, 20));
				// The second telling of the first request has had its turn too: its claim is asked before the third one's.
				await new Promise((r) => setTimeout(r, 200));
			} finally {
				await captured.redis.del(...[asked, other].map(({ event, id, generation }) => NEEDS_TOLD_PREFIX + createHash("sha256").update(JSON.stringify([event, id, generation])).digest("hex")));
			}
		},
	});
	assert.deepEqual(read().sort(), [`11 gh-1326 question decision needs-1326 high    0 /parked?pick=${requestKeyOf(asked.id)}#need `, `11 gh-1327 question decision needs-1326     0 /parked?pick=${requestKeyOf(other.id)}#need `], "eleven arguments, the empty ones in their place");
});

test("issue #1856: a proposed change that the worker's own try gives back to its person runs PI_ON_NEEDS_PERSON once, as an approval of a change", { skip }, async (t) => {
	// The worker looks at the pull request on its own forge, which is not there.
	t.mock.method(globalThis, "fetch", async () => new Response("{}", { status: 404, headers: { "content-type": "application/json" } }));
	const { writeFileSync, chmodSync, readFileSync, existsSync } = await import("node:fs");
	const { join } = await import("node:path");
	const { createHash } = await import("node:crypto");
	const { NEEDS_TOLD_PREFIX } = await import("../src/needs-person.mjs");
	const { bytesGit } = await import("../src/protected-patch.mjs");
	const { protectedWorld } = await import("./helpers/protected-world.mjs");
	const { WORKFLOW } = await import("./helpers/protected-site.mjs");
	const dir = tempDir("change-back-"), script = join(dir, "notify.sh"), out = join(dir, "args.txt");
	writeFileSync(script, `#!/bin/sh\necho "$1 $2 $3 $4" >> "${out}"\n`);
	chmodSync(script, 0o755);
	const read = () => (existsSync(out) ? readFileSync(out, "utf8").split("\n").slice(0, -1) : []);
	await runStart({
		env: { PI_ON_NEEDS_PERSON: script, PI_WORKER_NAME: "back-1856" }, makeAuth: async () => ({ mintToken: async () => "tok", selfId: 1, source: "gh" }), makeHost: () => fakeHost(),
		whileRunning: async ({ deps, captured }) => {
			const w = await protectedWorld(captured.redis);
			let request = null;
			try {
				const { requestId } = await w.park(w.site.patchOf({ ".github/workflows/test.yml": WORKFLOW.replace("npm test", "npm run all") }));
				w.git = async (cwd, args, options) => { if (args.includes("push")) throw new Error("no answer"); return bytesGit(cwd, args, options); };
				await assert.rejects(w.approve(requestId));
				request = await w.request(requestId);
				// No trigger of this worker holds that gate, so its own try asks the person again.
				assert.equal((await deps.protectedChanges.carry(request)).step, "ask");
				await deps.protectedChanges.carry(await w.request(requestId));
				const deadline = Date.now() + 10_000;
				while (read().length < 1 && Date.now() < deadline) await new Promise((r) => setTimeout(r, 20));
				await new Promise((r) => setTimeout(r, 150));
				assert.deepEqual(read(), [`${request.runId} approval change back-1856`]);
			} finally {
				// The worker's own try keeps its branch on the list every worker shares, and the next boot here looks at it.
				await captured.redis.zrem("run:protected:open", JSON.stringify([w.at.kind, w.at.repo, w.at.branch]));
				if (request !== null) await captured.redis.del(NEEDS_TOLD_PREFIX + createHash("sha256").update(JSON.stringify(["approval", request.requestId, 1])).digest("hex"));
				await w.close();
			}
		},
	});
});

test("issue #1857: a job that completed in its queue opens what was asked behind the answer it took, and its person is told", { skip }, async () => {
	const { makeQuestionStore } = await import("../src/question-record.mjs");
	const asked = { kind: "github", repo: `acme/behind-${process.pid}-${Date.now()}`, target: { type: "issue", number: 3 }, flow: "fix", key: "limit", cue: "decision", options: "free-text", mode: "fresh", continueJob: { kind: "github" } };
	await runStart({
		makeAuth: async () => ({ mintToken: async () => "tok", selfId: 1, source: "gh" }), makeHost: () => fakeHost(),
		whileRunning: async ({ captured, handlers }) => {
			const at = Date.now();
			let now = at - 60_000;
			const store = makeQuestionStore({ redis: captured.redis, now: () => now });
			const { record } = await store.publish({ ...asked, text: "How many rows?", runId: "behind-1", at: now });
			const jobId = `behind-${at}-answer`, data = { questionContinuation: { id: record.id, generation: 1 } };
			try {
				now += 10_000;
				assert.equal((await store.answer({ id: record.id, generation: 1, decisionId: `behind-${at}-c`, actor: { kind: "forge", id: "h" }, text: "a thousand", continuation: jobId })).ok, true);
				now += 10_000;
				assert.equal((await store.publish({ ...asked, text: "Delete the old exports?", runId: "behind-2", at: now, startedAt: now - 5_000 })).role, "next");
				await store.claim({ id: record.id, generation: 1, jobId });
				await store.claim({ id: record.id, generation: 1, jobId, started: true });
				handlers.completed({ id: jobId, data }, { outcome: "completed" });
				const text = async () => (await store.read(record.id)).record;
				for (const deadline = Date.now() + 10_000; (await text()).state !== "open" && Date.now() < deadline;) await new Promise((r) => setTimeout(r, 20));
				assert.deepEqual([(await text()).text, (await text()).generation], ["Delete the old exports?", 2]);
			} finally {
				await store.withdraw({ id: record.id, cause: "operator", by: "ops" });
			}
		},
	});
});

test("issue #1734: each beat keeps when this machine was last seen, and the look at the others is started and counts what they left in the shared line", { skip }, async () => {
	const { seenKey, SEEN_SET, HEARD_KEY } = await import("../src/host-seen.mjs");
	const { makeQueue } = await import("../src/queue.mjs");
	const { parseConnection } = await import("../src/connection.mjs");
	const { STALLED_FAILED_REASON } = await import("../src/bullmq-internals.mjs");
	const { checkpointPointerKey } = await import("../src/run-checkpoint.mjs");
	const { randomBytes } = await import("node:crypto");
	const { join } = await import("node:path");
	const { writeFileSync, chmodSync } = await import("node:fs");
	const tail = randomBytes(4).toString("hex"), me = `seen-${tail}`, gone = `gone-${tail}`, run = `gh-lost-${tail}`;
	const script = join(tempDir("away-look-"), "notify.sh");
	writeFileSync(script, "#!/bin/sh\n");
	chmodSync(script, 0o755);
	const makeAuth = async () => ({ mintToken: async () => "tok", selfId: 1, source: "gh" });
	const looks = [];
	let registry = null;
	const makeHostRegistry = (args) => { registry = args; return { self: () => args.name, publish: async () => {}, livePeers: async () => ({ hosts: [] }), start: async () => {}, beat: async () => {}, close: async () => {} }; };
	const makeAwayLook = (args) => { const look = { args, started: 0, closed: 0, start() { look.started += 1; return look; }, close: async () => { look.closed += 1; } }; looks.push(look); return look; };
	await runStart({ makeAuth, makeHost: () => fakeHost(), makeHostRegistry, durable: { makeAwayLook } });
	assert.equal(looks.length, 0, "without the script there is nobody to tell");
	await runStart({
		env: { PI_ON_NEEDS_PERSON: script, PI_WORKER_NAME: me }, makeAuth, makeHost: () => fakeHost(), makeHostRegistry, durable: { makeAwayLook },
		whileRunning: async ({ captured }) => {
			const { redis } = captured;
			const queue = makeQueue(parseConnection(VALKEY_URL));
			try {
				await registry.seen(me, "[]");
				assert.ok(Number(await redis.hget(seenKey(me), "at")) > 0, "its beat keeps when it was seen");
				assert.deepEqual([looks.length, looks[0].started, looks[0].args.self, await looks[0].args.off()], [1, 1, me, false]);
				await redis.set(checkpointPointerKey(run), JSON.stringify({ v: 1, host: gone, hostQueue: null, seq: 1, attempt: 1, at: 1_000, jobDir: "job-abc" }), "PX", 60_000);
				// A job whose machine went away while it ran: BullMQ puts it back in line with this mark, for its next worker to fail.
				await queue.add("github", { kind: "github", repo: "o/r", recover: true }, { jobId: run });
				assert.equal(await looks[0].args.waitsFor(gone, [{ id: run }]), 0);
				await redis.hset(queue.toKey(run), "defa", STALLED_FAILED_REASON);
				assert.equal(await looks[0].args.waitsFor(gone, [{ id: run }]), 1);
				assert.equal(await looks[0].args.waitsFor(gone, []), 0);
			} finally {
				await queue.remove(run).catch(() => {});
				await queue.close();
				await redis.del(checkpointPointerKey(run), seenKey(me), HEARD_KEY);
				await redis.srem(SEEN_SET, me);
			}
		},
	});
	assert.equal(looks[0].closed, 1);
});

// ── issue #278: which daemon the job credentials travel to ─────────────────────────────────────────────────

const REMOTE_ENDPOINT = async () => ({ local: false, context: "remote", endpoint: "tcp://10.1.2.3:2375", reason: null, transient: false });
// These refuse BEFORE any Valkey contact, so they need the module, not a queue.
const skipNoModule = !mod ? `worker deps not installed (node ${process.version} < 22.19.0); CI runs these` : false;

test("a floor asking credentialTransit=enforced refuses to BOOT on a docker CLI that points off this host, tagged, before anything is built", { skip: skipNoModule }, async () => {
	const order = [];
	await assert.rejects(
		() => runStart({ env: { PI_BACKEND_FLOOR: "credentialTransit=enforced" }, resolveDockerEndpoint: REMOTE_ENDPOINT, order, makeReaper: () => (order.push("makeReaper"), async () => ({ reaped: true })) }),
		(err) => err.piDispatchConfig === true && /credentialTransit=enforced holds only while/.test(err.message) && /tcp:\/\/10\.1\.2\.3:2375, which is not shown to be on this host/.test(err.message),
	);
	assert.deepEqual(order, [], "no reaper and no worker: the refusal comes first");
});

test("an endpoint read that timed out refuses a floor UNTAGGED, so the supervisor retries; a determinate one is tagged", { skip: skipNoModule }, async () => {
	const env = { PI_BACKEND_FLOOR: "credentialTransit=enforced" };
	await assert.rejects(
		() => runStart({ env, resolveDockerEndpoint: async () => ({ local: null, context: null, endpoint: null, reason: "timeout", transient: true }) }),
		(err) => err.piDispatchConfig !== true && /did not say which endpoint it resolves \(timeout\)/.test(err.message),
	);
	await assert.rejects(
		() => runStart({ env, resolveDockerEndpoint: async () => ({ local: null, context: null, endpoint: null, reason: "docker-not-found", transient: false }) }),
		(err) => err.piDispatchConfig === true,
	);
});

test("without a floor a redirected docker CLI boots, logs it once without credentials, and gates each job only by the floor", { skip }, async () => {
	let answer = { local: false, context: "remote", endpoint: "ssh://remote", reason: null, transient: false };
	const { captured, logs } = await runStart({
		makeAuth: async () => ({ mintToken: async () => "tok", selfId: 1, source: "gh" }),
		makeHost: () => fakeHost(),
		resolveDockerEndpoint: async () => answer,
	});
	const notLocal = logs.filter((l) => l.event === "docker_endpoint_not_local");
	assert.equal(notLocal.length, 1);
	assert.equal(notLocal[0].endpoint, "ssh://remote");
	const started = logs.find((l) => l.event === "worker_started");
	assert.equal(started.dockerEndpointLocal, false);
	assert.equal(started.dockerContext, "remote");

	// Each job re-reads it; with no floor the answer never refuses, and an unchanged answer logs nothing more.
	// `logs` is a snapshot taken when boot returned, so later lines are read off the shared capture.
	const job = { kind: "github", repo: "o/r", target: { type: "issue", number: 1 } };
	const mark = bootLines.length;
	// The endpoint rides the ok answer (issue #341), so this job's user is decided against the same read.
	const okOf = async () => {
		const { ok, endpoint, jobUser } = await captured.deps.observationPreflight(job);
		assert.equal(typeof jobUser?.decision?.mode, "string", "the job user decided from the same read rides along (issue #345), so it is not read twice");
		return { ok, endpoint };
	};
	assert.deepEqual(await okOf(), { ok: true, endpoint: answer });
	assert.deepEqual(await okOf(), { ok: true, endpoint: answer });
	assert.equal(parseLines(bootLines.slice(mark)).filter((l) => l.event === "docker_endpoint_not_local").length, 0, "a standing redirect is one line at boot, not one per job");
	answer = { local: true, context: "desktop-linux", endpoint: "unix:///x.sock", reason: null, transient: false };
	await captured.deps.observationPreflight(job);
	assert.equal(parseLines(bootLines.slice(mark)).filter((l) => l.event === "docker_endpoint_local").length, 1, "a return to this host is logged once, as a change");
});

test("a floor asking only credentialTransit=asserted BOOTS on a redirected CLI and admits every job (#278)", { skip }, async () => {
	// The decision that keeps every existing floor working: `asserted` is exactly what a redirect degrades to, so
	// it is met, and only the operator's pointing the CLI elsewhere is being asserted.
	const { captured, logs } = await runStart({
		env: { PI_BACKEND_FLOOR: "credentialTransit=asserted" },
		makeAuth: async () => ({ mintToken: async () => "tok", selfId: 1, source: "gh" }),
		makeHost: () => fakeHost(),
		resolveDockerEndpoint: REMOTE_ENDPOINT,
	});
	assert.ok(logs.some((l) => l.event === "docker_endpoint_not_local"), "the redirect is still said");
	assert.equal(logs.find((l) => l.event === "worker_started").dockerEndpointLocal, false);
	const job = { kind: "github", repo: "o/r", target: { type: "issue", number: 1 } };
	const { ok, endpoint } = await captured.deps.observationPreflight(job);
	assert.deepEqual({ ok, endpoint }, { ok: true, endpoint: await REMOTE_ENDPOINT() });
});

test("with a floor, a context switched AFTER boot refuses the next job before it spends (#278)", { skip }, async () => {
	let answer = { local: true, context: "desktop-linux", endpoint: "unix:///x.sock", reason: null, transient: false };
	const { captured, logs } = await runStart({
		env: { PI_BACKEND_FLOOR: "credentialTransit=enforced" },
		makeAuth: async () => ({ mintToken: async () => "tok", selfId: 1, source: "gh" }),
		makeHost: () => fakeHost(),
		resolveDockerEndpoint: async () => answer,
	});
	const job = { kind: "github", repo: "o/r", target: { type: "issue", number: 1 } };
	const first = await captured.deps.observationPreflight(job);
	assert.deepEqual({ ok: first.ok, endpoint: first.endpoint }, { ok: true, endpoint: answer }, "booted on a local endpoint, so the first job runs");
	const mark = bootLines.length;
	answer = { local: false, context: "pd-remote", endpoint: "tcp://10.1.2.3:2375", reason: null, transient: false };
	const refused = await captured.deps.observationPreflight(job);
	assert.equal(refused.refused, true);
	assert.match(refused.message, /tcp:\/\/10\.1\.2\.3:2375/);
	assert.match(refused.message, /\blocal: credentialTransit=enforced holds only while/, "the refusal names the venue the job RESOLVED to, not its absent run.backend");
	assert.ok(parseLines(bootLines.slice(mark)).some((l) => l.event === "docker_endpoint_not_local" && l.context === "pd-remote"), "the change is logged when it happens");
	assert.ok(!logs.some((l) => l.event === "docker_endpoint_not_local"), "and not at boot, where it was local");
	answer = { local: null, context: null, endpoint: null, reason: "timeout", transient: true };
	assert.deepEqual(await captured.deps.observationPreflight(job), { unavailable: true, reason: "timeout" }, "a transient read retries rather than refusing");
	assert.deepEqual(refused.observations, ["dockerEndpointLocal"], "the refusal says which observation it missed, for the forge comment's fixed words");
});

// --- issue #341: which uid job containers run as ---------------------------------------------------------------

const DOCKER_FACTS = (over = {}) => async () => ({ answered: true, facts: { shape: "docker", podman: false, os: "Test Linux", rootless: false, userns: false, bounds: { pids: true, memory: true }, serviceIsRemote: null, remoteSocketPath: null, ...over } });
const LINUX_ID = (euid, egid = euid) => ({ platform: "linux", release: "6.8.0-test", euid, egid });

test("a rootless daemon or a root worker refuses to BOOT when local is the default venue, tagged, before anything is built", { skip }, async () => {
	for (const [label, readDaemonFacts, jobUserIdentity, pattern] of [
		["rootless", DOCKER_FACTS({ rootless: true }), LINUX_ID(1234), /runs rootless/],
		["userns-remap", DOCKER_FACTS({ userns: true }), LINUX_ID(1234), /userns-remap/],
		["worker-is-root", DOCKER_FACTS(), LINUX_ID(0), /the worker runs as root/],
		["desktop-linux", DOCKER_FACTS({ os: "Docker Desktop" }), LINUX_ID(1234), /Docker Desktop on Linux/],
	]) {
		const order = [];
		const makeAuth = async () => (order.push("makeAuth"), { mintToken: async () => "tok", selfId: 1, source: "gh" });
		await assert.rejects(
			() => runStart({ readDaemonFacts, jobUserIdentity, order, makeAuth, makeHost: () => fakeHost(), makeReaper: () => (order.push("makeReaper"), async () => ({ reaped: true })) }),
			(err) => err.piDispatchConfig === true && pattern.test(err.message),
			label,
		);
		assert.deepEqual(order, [], `${label}: the refusal comes before forge auth, the reaper and the worker`);
	}
	// Non-vacuous: the same recorders on a decidable daemon do see forge auth, so an empty array above means "before".
	const order = [];
	await runStart({ readDaemonFacts: DOCKER_FACTS(), jobUserIdentity: LINUX_ID(1234), order, makeAuth: async () => (order.push("makeAuth"), { mintToken: async () => "tok", selfId: 1, source: "gh" }), makeHost: () => fakeHost(), makeReaper: () => (order.push("makeReaper"), async () => ({ reaped: true })) });
	assert.ok(order.includes("makeAuth") && order.includes("makeReaper"), JSON.stringify(order));
});

test("only an identity verdict refuses at boot, and only while local is the default venue", { skip: skipNoModule }, async () => {
	// Pinned on the predicate, and end to end since issue #354 part 2 (a podman default beside a rootless docker boots:
	// see the podman boot-refusal test below).
	for (const cause of ["rootless", "userns-remap", "worker-is-root", "desktop-linux-userns"]) {
		assert.match(mod.jobUserBootRefusal({ mode: "unmappable", cause }, "local"), /^Refused: /, cause);
		assert.equal(mod.jobUserBootRefusal({ mode: "unmappable", cause }, "far"), null, `${cause}: local blessed but not default boots`);
	}
	for (const decision of [{ mode: "unmappable", cause: "runtime-unreadable" }, { mode: "unmappable", cause: "docker-group" }, { mode: "unknown", reason: "timeout" }, { mode: "worker", user: "1234:1234" }, { mode: "image", cause: "desktop-platform" }]) {
		assert.equal(mod.jobUserBootRefusal(decision, "local"), null, JSON.stringify(decision));
	}
});

test("an unanswered or unreadable daemon BOOTS, and says what it could not decide", { skip }, async () => {
	for (const [label, readDaemonFacts, mode] of [
		["transient", async () => ({ answered: false, reason: "timeout", transient: true }), "unknown"],
		["unparseable", async () => ({ answered: false, reason: "unparseable", transient: false }), "unmappable"],
	]) {
		const { logs } = await runStart({ makeAuth: async () => ({ mintToken: async () => "tok", selfId: 1, source: "gh" }), makeHost: () => fakeHost(), readDaemonFacts, jobUserIdentity: LINUX_ID(1234) });
		assert.equal(logs.find((l) => l.event === "job_user")?.mode, mode, label);
		assert.equal(logs.find((l) => l.event === "worker_started")?.jobUser?.mode, mode, `${label}: the boot line names it`);
	}
});

test("on macOS the job user is the image's whatever the daemon says, and its one facts read feeds the runtime observations (#345)", { skip }, async () => {
	let reads = 0;
	const { logs } = await runStart({ makeAuth: async () => ({ mintToken: async () => "tok", selfId: 1, source: "gh" }), makeHost: () => fakeHost(), readDaemonFacts: async () => (reads++, { answered: false, reason: "daemon-unreachable", transient: true }), jobUserIdentity: { platform: "darwin", release: "24.6.0", euid: 501, egid: 20 } });
	assert.equal(reads, 1, "read once, for the observations; the decision needs no fact");
	const started = logs.find((l) => l.event === "worker_started");
	assert.deepEqual(started.jobUser, { mode: "image", user: null, cause: "desktop-platform" });
	assert.deepEqual([started.daemonAppliesBounds, started.runtimeAddsNoMounts], [null, null], "a daemon still starting is not read, never false");
});

test("the per-job gate: --user with HOME for another uid on an anyUid image, refused without it, nothing for uid 1001", { skip }, async () => {
	const endpointReads = [];
	const endpoint = { local: true, context: "default", endpoint: "unix:///run/pd-test/docker.sock", reason: null, transient: false };
	const job = { kind: "github", repo: "o/r", target: { type: "issue", number: 1 } };
	// Never this machine's socket: the owner and group are the test's.
	const stat = () => ({ uid: 0, gid: 2375 });

	const other = await runStart({ makeAuth: async () => ({ mintToken: async () => "tok", selfId: 1, source: "gh" }), makeHost: () => fakeHost(), readDaemonFacts: DOCKER_FACTS(), jobUserIdentity: { ...LINUX_ID(1234), stat }, resolveDockerEndpoint: async () => (endpointReads.push(1), endpoint) });
	assert.ok(other.logs.some((l) => l.event === "job_image_any_uid_unsupported"), "the default image cannot run as this uid: said once at boot");
	const reads = endpointReads.length;
	assert.deepEqual(await other.captured.deps.jobUserPreflight(job, { capabilities: ["anyUid"], observed: { ok: true, endpoint } }), { user: "1234:1234", home: "/home/pi" });
	assert.equal(endpointReads.length, reads, "the endpoint the observation just read is reused, never read twice for one job");
	assert.deepEqual(await other.captured.deps.jobUserPreflight(job, { capabilities: [], observed: { ok: true, endpoint } }), { refused: "job-image-any-uid-unsupported", cause: "any-uid-unsupported" });

	const shipped = await runStart({ makeAuth: async () => ({ mintToken: async () => "tok", selfId: 1, source: "gh" }), makeHost: () => fakeHost(), readDaemonFacts: DOCKER_FACTS(), jobUserIdentity: { ...LINUX_ID(1001), stat } });
	assert.ok(!shipped.logs.some((l) => l.event === "job_image_any_uid_unsupported"), "uid 1001 needs no anyUid");
	assert.deepEqual(await shipped.captured.deps.jobUserPreflight(job, { capabilities: [], observed: { ok: true, endpoint } }), { user: null, home: null });
});

test("the per-job gate refuses a docker-group primary gid through the socket it statted, the endpoint the job observed", { skip }, async () => {
	const job = { kind: "github", repo: "o/r", target: { type: "issue", number: 1 } };
	const statted = [];
	const stat = (path) => (statted.push(path), { uid: 0, gid: 2375 });
	const bootEndpoint = { local: true, context: "default", endpoint: "unix:///run/pd-boot/docker.sock", reason: null, transient: false };
	const { captured, logs } = await runStart({
		makeAuth: async () => ({ mintToken: async () => "tok", selfId: 1, source: "gh" }),
		makeHost: () => fakeHost(),
		readDaemonFacts: DOCKER_FACTS(),
		jobUserIdentity: { ...LINUX_ID(1235, 2375), stat },
		resolveDockerEndpoint: async () => bootEndpoint,
		bootImage: { ok: true, capabilities: ["anyUid"] },
	});
	assert.equal(logs.find((l) => l.event === "job_user_group_refused")?.cause, "docker-group", "said once at boot for the default image");
	const observed = { local: true, context: "other", endpoint: "unix:///run/pd-job/docker.sock", reason: null, transient: false };
	statted.length = 0;
	assert.deepEqual(await captured.deps.jobUserPreflight(job, { capabilities: ["anyUid"], observed: { ok: true, endpoint: observed } }), { refused: "job-user-unmappable", cause: "docker-group" });
	assert.deepEqual(statted, ["/run/pd-job/docker.sock"], "the socket of the endpoint THIS job observed, never the boot one");
});

test("a job on another venue never reaches the job-user decision, and a changed decision is logged when a job meets it", { skip }, async () => {
	let answer = { answered: false, reason: "timeout", transient: true };
	let reads = 0;
	const endpoint = { local: true, context: "default", endpoint: "unix:///run/pd-test/docker.sock", reason: null, transient: false };
	const { captured, logs } = await runStart({
		makeAuth: async () => ({ mintToken: async () => "tok", selfId: 1, source: "gh" }),
		makeHost: () => fakeHost(),
		readDaemonFacts: async () => (reads++, answer),
		jobUserIdentity: { ...LINUX_ID(1234), stat: () => ({ uid: 0, gid: 2375 }) },
		resolveDockerEndpoint: async () => endpoint,
		// Issue #354: the other venue is REGISTERED, as every venue a job can reach past the blessed gate is. The job-user
		// decision is now the venue's own optional member, dispatched by the registry, and this one carries none.
		extraBackends: [OTHER_VENUE("far")],
	});
	assert.equal(logs.filter((l) => l.event === "job_user").length, 1);
	const mark = bootLines.length;
	const readsAtBoot = reads;
	assert.deepEqual(await captured.deps.jobUserPreflight({ kind: "github", repo: "o/r", backend: "far" }, { capabilities: [], observed: { ok: true, endpoint } }), { user: null, home: null });
	assert.equal(reads, readsAtBoot, "another venue's job asks this daemon nothing");

	const job = { kind: "github", repo: "o/r", target: { type: "issue", number: 1 } };
	assert.equal((await captured.deps.jobUserPreflight(job, { capabilities: ["anyUid"], observed: { ok: true, endpoint } })).unavailable, true);
	assert.ok(!parseLines(bootLines.slice(mark)).some((l) => l.event === "job_user"), "an unchanged unknown is not said again");
	answer = { answered: true, facts: (await DOCKER_FACTS({ rootless: true })()).facts };
	assert.deepEqual(await captured.deps.jobUserPreflight(job, { capabilities: ["anyUid"], observed: { ok: true, endpoint } }), { refused: "job-user-unmappable", cause: "rootless" });
	assert.deepEqual(await captured.deps.jobUserPreflight(job, { capabilities: ["anyUid"], observed: { ok: true, endpoint } }), { refused: "job-user-unmappable", cause: "rootless" });
	const said = parseLines(bootLines.slice(mark)).filter((l) => l.event === "job_user");
	assert.deepEqual(said.map((l) => [l.mode, l.cause]), [["unmappable", "rootless"]], "a boot that read unknown is not left as the last word, and the same answer twice is said once");
});

test("the per-job gate carries relabel: true from a local Podman daemon with SELinux, and nothing otherwise (issue #355)", { skip }, async () => {
	const endpoint = { local: true, context: "podman", endpoint: "unix:///run/pd-test/podman.sock", reason: null, transient: false };
	const job = { kind: "github", repo: "o/r", target: { type: "issue", number: 1 } };
	const stat = () => ({ uid: 0, gid: 2375 });
	const start = (over, identity = LINUX_ID(1234)) =>
		runStart({ makeAuth: async () => ({ mintToken: async () => "tok", selfId: 1, source: "gh" }), makeHost: () => fakeHost(), readDaemonFacts: DOCKER_FACTS(over), jobUserIdentity: { ...identity, stat }, resolveDockerEndpoint: async () => endpoint });
	const podman = await start({ podman: true, selinux: true, bounds: null });
	assert.deepEqual(await podman.captured.deps.jobUserPreflight(job, { capabilities: ["anyUid"], observed: { ok: true, endpoint } }), { user: "1234:1234", home: "/home/pi", relabel: true });
	// The image-mode path relabels too: uid 1001 needs no --user, and its mounts are denied just the same.
	const shipped = await start({ podman: true, selinux: true, bounds: null }, LINUX_ID(1001));
	assert.deepEqual(await shipped.captured.deps.jobUserPreflight(job, { capabilities: [], observed: { ok: true, endpoint } }), { user: null, home: null, relabel: true });
	// A refusal runs nothing, so it carries no relabel.
	assert.deepEqual(await podman.captured.deps.jobUserPreflight(job, { capabilities: [], observed: { ok: true, endpoint } }), { refused: "job-image-any-uid-unsupported", cause: "any-uid-unsupported" });
	// The endpoint THIS job observed decides: the same daemon behind an endpoint not on this host relabels nothing.
	const far = { ...endpoint, local: false, endpoint: "tcp://10.0.0.5:2376" };
	assert.deepEqual(await podman.captured.deps.jobUserPreflight(job, { capabilities: ["anyUid"], observed: { ok: true, endpoint: far } }), { user: null, home: null });
	for (const [label, over] of [
		["docker with selinux, out of scope", { selinux: true }],
		["podman without selinux", { podman: true, selinux: false, bounds: null }],
	]) {
		const other = await start(over);
		assert.deepEqual(await other.captured.deps.jobUserPreflight(job, { capabilities: ["anyUid"], observed: { ok: true, endpoint } }), { user: "1234:1234", home: "/home/pi" }, label);
	}
});

test("PI_FORWARD_ENV=HOME on a worker that runs jobs under --user is said at boot", { skip }, async () => {
	const { logs } = await runStart({
		env: { PI_FORWARD_ENV: "HOME" },
		makeAuth: async () => ({ mintToken: async () => "tok", selfId: 1, source: "gh" }),
		makeHost: () => fakeHost(),
		readDaemonFacts: DOCKER_FACTS(),
		jobUserIdentity: { ...LINUX_ID(1234), stat: () => ({ uid: 0, gid: 2375 }) },
		bootImage: { ok: true, capabilities: ["anyUid"] },
	});
	assert.ok(logs.some((l) => l.event === "forward_env_home_overridden"));
	assert.ok(!logs.some((l) => l.event === "job_user_group_refused" || l.event === "job_image_any_uid_unsupported"));
	// A uid-1001 worker runs jobs with no --user, so its forwarded HOME is really forwarded: nothing to say.
	const shipped = await runStart({
		env: { PI_FORWARD_ENV: "HOME" },
		makeAuth: async () => ({ mintToken: async () => "tok", selfId: 1, source: "gh" }),
		makeHost: () => fakeHost(),
		readDaemonFacts: DOCKER_FACTS(),
		jobUserIdentity: { ...LINUX_ID(1001), stat: () => ({ uid: 0, gid: 2375 }) },
		bootImage: { ok: true, capabilities: ["anyUid"] },
	});
	assert.ok(!shipped.logs.some((l) => l.event === "forward_env_home_overridden"));
});

// --- issue #345: the runtime observations ------------------------------------------------------------------------

const PODMAN_FACTS = (over = {}) => DOCKER_FACTS({ podman: true, bounds: null, ...over });
const hostFiles = (files) => ({
	statSync: (p) => {
		if (files[p] === undefined) throw enoent(p);
		return { size: Buffer.byteLength(files[p]) };
	},
	readFileSync: (p) => {
		if (files[p] === undefined) throw enoent(p);
		return files[p];
	},
	readdirSync: (p) => {
		throw enoent(p);
	},
});

test("a floor asking isolation=enforced refuses to BOOT on a daemon not observed applying the bounds, tagged, with its own remedy, before anything is built (#345)", { skip: skipNoModule }, async () => {
	const order = [];
	await assert.rejects(
		() => runStart({ env: { PI_BACKEND_FLOOR: "isolation=enforced" }, readDaemonFacts: PODMAN_FACTS(), order, makeReaper: () => (order.push("makeReaper"), async () => ({ reaped: true })) }),
		(err) => err.piDispatchConfig === true && /local: isolation=enforced holds only while the daemon reports that it applies/.test(err.message) && /the daemon is Podman/.test(err.message) && /doctor --live` reads pids\.max/.test(err.message) && !/Point the docker CLI back/.test(err.message),
	);
	assert.deepEqual(order, [], "no reaper and no worker");
	await assert.rejects(
		() => runStart({ env: { PI_BACKEND_FLOOR: "isolation=enforced" }, readDaemonFacts: async () => ({ answered: false, reason: "daemon-unreachable", transient: true }) }),
		(err) => err.piDispatchConfig !== true && /the daemon's info was not read \(daemon-unreachable\)/.test(err.message),
		"a daemon still starting is retried by the supervisor (exit 1), never a config error that strands the unit",
	);
	await assert.rejects(
		() => runStart({ env: { PI_BACKEND_FLOOR: "isolation=enforced" }, readDaemonFacts: async () => ({ answered: false, reason: "unparseable", transient: false }) }),
		(err) => err.piDispatchConfig === true && /answered in a shape nothing here reads \(unparseable\)/.test(err.message),
		"an answer nothing reads is determinate: exit 2, not a restart loop",
	);
});

test("a floor asking mountSet=enforced boots on Podman only with the empty mounts.conf override, and the observations reach worker_started (#345)", { skip }, async () => {
	await assert.rejects(
		() => runStart({ env: { PI_BACKEND_FLOOR: "mountSet=enforced" }, readDaemonFacts: PODMAN_FACTS(), makeAuth: async () => ({ mintToken: async () => "tok", selfId: 1, source: "gh" }), makeHost: () => fakeHost() }),
		(err) => err.piDispatchConfig === true && /mountSet=enforced/.test(err.message) && /mounts\.conf does not exist/.test(err.message) && /create an empty \/etc\/containers\/mounts\.conf/.test(err.message),
	);
	const { logs } = await runStart({ env: { PI_BACKEND_FLOOR: "mountSet=enforced" }, readDaemonFacts: PODMAN_FACTS(), observationFs: hostFiles({ "/etc/containers/mounts.conf": "" }), makeAuth: async () => ({ mintToken: async () => "tok", selfId: 1, source: "gh" }), makeHost: () => fakeHost() });
	const started = logs.find((l) => l.event === "worker_started");
	assert.deepEqual([started.daemonAppliesBounds, started.runtimeAddsNoMounts], [false, true], "Podman: bounds not credited, mounts credited with the override");
	const docker = await runStart({ makeAuth: async () => ({ mintToken: async () => "tok", selfId: 1, source: "gh" }), makeHost: () => fakeHost() });
	const dockerStarted = docker.logs.find((l) => l.event === "worker_started");
	assert.deepEqual([dockerStarted.daemonAppliesBounds, dockerStarted.runtimeAddsNoMounts], [true, true]);
});

test("per job: the runtime observations are read from the job user's cached facts, logged on change, and refuse under a floor with which observation missed (#345)", { skip }, async () => {
	let facts = DOCKER_FACTS();
	let reads = 0;
	const endpoint = { local: true, context: "default", endpoint: "unix:///run/pd-test/docker.sock", reason: null, transient: false };
	let current = endpoint;
	const { captured } = await runStart({
		env: { PI_BACKEND_FLOOR: "isolation=enforced" },
		makeAuth: async () => ({ mintToken: async () => "tok", selfId: 1, source: "gh" }),
		makeHost: () => fakeHost(),
		readDaemonFacts: async () => (reads++, facts()),
		resolveDockerEndpoint: async () => current,
	});
	const job = { kind: "github", repo: "o/r", target: { type: "issue", number: 1 } };
	const readsAtBoot = reads;
	const held = await captured.deps.observationPreflight(job);
	assert.equal(held.ok, true);
	assert.equal(reads, readsAtBoot, "the boot read is cached for the same endpoint: no second docker info");
	assert.deepEqual(await captured.deps.jobUserPreflight(job, { capabilities: [], observed: held }), { user: null, home: null });
	assert.equal(reads, readsAtBoot, "and the job-user gate reuses the observation's read");

	facts = PODMAN_FACTS();
	current = { ...endpoint, endpoint: "unix:///run/podman/podman.sock", context: "podman" };
	const mark = bootLines.length;
	const refused = await captured.deps.observationPreflight(job);
	assert.equal(refused.refused, true);
	assert.deepEqual(refused.observations, ["daemonAppliesBounds"]);
	assert.match(refused.message, /the daemon is Podman/);
	const changed = parseLines(bootLines.slice(mark)).filter((l) => l.event === "runtime_observed");
	assert.deepEqual(changed.map((l) => [l.daemonAppliesBounds, l.runtimeAddsNoMounts]), [[false, false]], "logged once, when it changed");
	await captured.deps.observationPreflight(job);
	assert.equal(parseLines(bootLines.slice(mark)).filter((l) => l.event === "runtime_observed").length, 1, "an unchanged answer logs nothing more");

	facts = async () => ({ answered: false, reason: "timeout", transient: true });
	current = { ...endpoint, context: "third" };
	assert.deepEqual(await captured.deps.observationPreflight(job), { unavailable: true, reason: "timeout" }, "an unanswered read retries");
});

test("per job without a floor: an unanswered facts read is not cached, and the job-user gate reuses the observation's read instead of asking again (#345)", { skip }, async () => {
	let reads = 0;
	const { captured } = await runStart({
		makeAuth: async () => ({ mintToken: async () => "tok", selfId: 1, source: "gh" }),
		makeHost: () => fakeHost(),
		readDaemonFacts: async () => (reads++, { answered: false, reason: "timeout", transient: true }),
		jobUserIdentity: LINUX_ID(1234),
	});
	const job = { kind: "github", repo: "o/r", target: { type: "issue", number: 1 } };
	const before = reads;
	const observed = await captured.deps.observationPreflight(job);
	assert.equal(observed.ok, true, "no floor: an unanswered read refuses nothing");
	assert.equal(reads, before + 1, "not cached, so the job asks once");
	assert.deepEqual(await captured.deps.jobUserPreflight(job, { capabilities: [], observed }), { unavailable: true, reason: "timeout" });
	assert.equal(reads, before + 1, "and the job-user gate decides from that same read, not a second docker info");
});

test("a floor that needs a daemon observation waits the facts read's own bound at boot, so a slow but healthy docker info still boots (#345)", { skip, timeout: 30_000 }, async () => {
	const slow = async () => {
		await new Promise((resolve) => setTimeout(resolve, 5_600));
		return DOCKER_FACTS()();
	};
	const { logs } = await runStart({ env: { PI_BACKEND_FLOOR: "isolation=enforced" }, readDaemonFacts: slow, makeAuth: async () => ({ mintToken: async () => "tok", selfId: 1, source: "gh" }), makeHost: () => fakeHost() });
	assert.equal(logs.find((l) => l.event === "worker_started")?.daemonAppliesBounds, true, "past the 5 s image bound, and still credited");
});

test("per job, a floor on the endpoint refuses a redirected CLI BEFORE any daemon read (#345)", { skip }, async () => {
	let reads = 0;
	let current = { local: true, context: "default", endpoint: "unix:///x.sock", reason: null, transient: false };
	const { captured } = await runStart({
		env: { PI_BACKEND_FLOOR: "credentialTransit=enforced,isolation=enforced" },
		makeAuth: async () => ({ mintToken: async () => "tok", selfId: 1, source: "gh" }),
		makeHost: () => fakeHost(),
		readDaemonFacts: async () => (reads++, DOCKER_FACTS()()),
		resolveDockerEndpoint: async () => current,
	});
	const job = { kind: "github", repo: "o/r", target: { type: "issue", number: 1 } };
	current = { local: false, context: "remote", endpoint: "tcp://10.1.2.3:2375", reason: null, transient: false };
	const before = reads;
	const refused = await captured.deps.observationPreflight(job);
	assert.deepEqual([refused.refused, refused.observations], [true, ["dockerEndpointLocal"]]);
	assert.equal(reads, before, "the distrusted daemon is never asked");
});

test("the boot facts bound: the facts read's own 15 s plus 2 only for a floor that a daemon observation decides (#345)", { skip: skipNoModule }, () => {
	const bound = (floor) => mod.bootFactsBoundMs({ backends: ["local"], backendFloor: floor });
	assert.equal(bound({}), 5_000);
	for (const floor of [{ credentialTransit: "enforced" }, { nonRoot: "asserted" }, { egress: "enforced" }, { isolation: "asserted" }, { mountSet: "absent" }]) {
		assert.equal(bound(floor), 5_000, JSON.stringify(floor));
	}
	for (const floor of [{ isolation: "enforced" }, { mountSet: "enforced" }, { credentialTransit: "enforced", mountSet: "enforced" }]) {
		assert.equal(bound(floor), 17_000, JSON.stringify(floor));
	}
});

// --- issue #386: the boot race, as a rule the four watches share

test("the boot-race rule fires only on a change, only with a live watch, and never on an unreadable read", async () => {
	// The three watches in the worker and the one in the receiver all read their file at boot and arm
	// afterwards, so an edit in that gap waits for the NEXT edit or a restart. The repair is one read after
	// arming compared against one before it, and each of these arms is a way it would otherwise misfire.
	const mod = await import("../src/watch-closer.mjs");
	const armed = () => ({ watcher: {}, timer: null, closed: false });

	const changed = armed();
	mod.readBeforeArming(changed, () => "a");
	assert.equal(mod.changedWhileArming(changed, () => "b"), true, "a file that moved between the two reads is the race being LOST");

	const quiet = armed();
	mod.readBeforeArming(quiet, () => "a");
	assert.equal(mod.changedWhileArming(quiet, () => "a"), false, "an unchanged file costs a read and nothing else -- no reload, no line");

	// NO WATCHER means the arming THREW and the service already logged that it runs without live reload.
	// Re-reading there would paper over that with one lucky read and no watch behind it.
	const unarmed = { watcher: null, timer: null, closed: false };
	mod.readBeforeArming(unarmed, () => "a");
	assert.equal(mod.changedWhileArming(unarmed, () => "b"), false, "a watch that never armed gets no consolation read");

	// An unreadable file on EITHER side is not a change. Every reload path keeps last-good on a bad read, so
	// firing one here would spend a reload to arrive at the value already in memory.
	const boom = () => {
		throw Object.assign(new Error("ENOENT"), { code: "ENOENT" });
	};
	const goneAfter = armed();
	mod.readBeforeArming(goneAfter, () => "a");
	assert.equal(mod.changedWhileArming(goneAfter, boom), false, "unreadable after");
	const goneBefore = armed();
	mod.readBeforeArming(goneBefore, boom);
	assert.equal(mod.changedWhileArming(goneBefore, () => "a"), false, "unreadable before");
});

test("one debounce, shared: the 150ms literal is written once (issue #386)", async () => {
	// It was written four times, which is the shape AGENTS.md warns about: four copies agree until one of
	// them does not. The value itself is pinned because it is a contract with the panel's atomic writer --
	// a tmp+rename delivers more than one event for one edit, and the window only has to outlast that burst.
	const mod = await import("../src/watch-closer.mjs");
	assert.equal(mod.WATCH_DEBOUNCE_MS, 150);
	for (const file of ["../src/start.mjs", "../../receiver/src/start.mjs"]) {
		const src = readFileSync(new URL(file, import.meta.url), "utf8");
		assert.doesNotMatch(src, /setTimeout\([^)]*,\s*150\)/, `${file} still spells the debounce inline`);
		assert.match(src, /WATCH_DEBOUNCE_MS/, `${file} uses the shared one`);
	}
});

test("all EIGHT live-edit watches apply the boot-race rule, not just the one with an end-to-end test (#386, #503, #499, #504, #918)", () => {
	// BY SHAPE, and the limit is the point rather than an apology. The rule itself is pinned behaviourally
	// above, and the receiver's watch is driven end to end through its read seam. The worker's three are
	// private functions armed from deep inside `startWorker`, so driving each would mean three full worker
	// boots with a Valkey behind them to prove one `if`. What is cheap and exact instead is that every watch
	// in this project reads before arming and compares after it -- which is the thing a fifth watch added
	// tomorrow would forget.
	//
	// It sees a CALL, not an effect: a site that calls both and ignores the answer passes. That is the same
	// trade `temp-dir-check` makes, and the same reason its oracle exists beside it.
	const sources = {
		"worker/src/start.mjs": readFileSync(new URL("../src/start.mjs", import.meta.url), "utf8"),
		"receiver/src/start.mjs": readFileSync(new URL("../../receiver/src/start.mjs", import.meta.url), "utf8"),
	};
	// One watch per `watch(dir, ...)` arming, which is how all four are written (two through the `watchFs` seam).
	const armings = Object.entries(sources).map(([name, src]) => [name, (src.match(/handles\.watcher = watch(?:Fn)?\(/g) ?? []).length]);
	// Five since issue #503 added the model-endpoints watch, which reads before arming and compares after like the rest
	// (read again, as the message below asks, and its caller is checked at the end).
	// Six since issue #499 added the projects watch, read again: it reads before arming and compares after, and its caller
	// is checked at the end with the scoped-limits one.
	// Seven since issue #504 part B added the envelope watch, read again: it reads before arming and compares after, its
	// seam defaults to the real watcher, and its caller hands it the envelope's own boot baseline (checked at the end).
	// Eight since issue #918 added the private-endpoints watch, read again: it reads before arming and compares after, the
	// model-endpoints watch's shape, and its caller hands it its own boot baseline (checked at the end).
	assert.deepEqual(armings, [["worker/src/start.mjs", 7], ["receiver/src/start.mjs", 1]], "eight watches, and if that count moves this test must be read again rather than updated");
	for (const [name, src] of Object.entries(sources)) {
		const arms = (src.match(/handles\.watcher = watch(?:Fn)?\(/g) ?? []).length;
		assert.equal((src.match(/readBeforeArming\(/g) ?? []).length, arms, `${name}: every watch reads before it arms`);
		assert.equal((src.match(/changedWhileArming\(/g) ?? []).length, arms, `${name}: and compares after`);
		// THE THIRD ARGUMENT IS THE WHOLE POINT, and its absence is the design error a review pass caught in
		// the first version of this change: with no boot baseline the helper reads the file where the watch
		// ARMS, which measures a fraction of a millisecond around the arming while the window the race lives
		// in -- boot load to arming, holding identity resolution and its retries -- stays open.
		assert.equal(
			(src.match(/readBeforeArming\([^)]*,[^)]*,[^)]*\)/g) ?? []).length,
			arms,
			`${name}: every watch's baseline is handed in, not taken at the arming`,
		);
	}

	// AND AT THE CALLER, which is where it can actually go missing. The check above reads the line INSIDE
	// the watch function, where the third argument is a parameter name that never changes -- so dropping
	// `atBoot.triggers` at the `startWorker` call site left it green while reinstating the whole defect,
	// measured end to end by a review pass. Three of the four sites were unguarded against the very error
	// under repair. The receiver's caller is covered behaviourally, by an edit made during identity
	// resolution; the worker's three are armed a thousand lines into `startWorker`, behind a live Valkey,
	// so they are covered here.
	const worker = sources["worker/src/start.mjs"];
	// The scoped-limits watcher is armed through its injectable seam (PR #549's review), which defaults to the real one.
	assert.match(worker, /watchFs = watch,/, "the fs.watch seam defaults to the real one");
	assert.match(worker, /watchScopedLimits: watchScopedLimitsFn = watchScopedLimitsFile,/, "the seam defaults to the real watcher");
	assert.match(worker, /watchProjects: watchProjectsFn = watchProjectsFile,/, "the projects seam defaults to the real watcher");
	assert.match(worker, /watchEnvelope: watchEnvelopeFn = watchEnvelopeFile,/, "the envelope seam defaults to the real watcher");
	for (const [fn, key] of [["watchTriggersFile", "triggers"], ["watchPauseWindowsFile", "pauseWindows"], ["watchScopedLimitsFn", "scopedLimits"], ["watchProjectsFn", "projects"], ["watchEnvelopeFn", "envelope"]]) {
		const call = worker.match(new RegExp(`extraClosers\\.push\\(${fn}\\(([^;]*)\\)\\);`));
		assert.ok(call, `${fn} is armed from startWorker`);
		assert.match(call[1], new RegExp(`atBoot\\.${key}\\b`), `${fn} is handed the boot baseline of ITS OWN file, not another's`);
		// The capture that fills it must name the same file, or the baseline is another file's bytes and
		// every boot reloads: measured, a mismatched pair logs a reload and a Valkey reconcile on EVERY start.
		assert.match(worker, new RegExp(`recording\\("${key}", config\\.${key === "triggers" ? "triggersFile" : key + "File"}\\)`), `${key}'s baseline is captured from its own file`);
	}
	// The model-endpoints file has no config key of its own (its default path is the deployment folder), so its
	// baseline is captured from the RESOLVED path the loader reads.
	const endpoints = worker.match(/extraClosers\.push\(watchModelEndpointsFile\(([^;]*)\)\);/);
	assert.ok(endpoints, "watchModelEndpointsFile is armed from startWorker");
	assert.match(endpoints[1], /atBoot\.modelEndpoints\b/);
	assert.match(worker, /recording\("modelEndpoints", modelEndpointsAt\.path\)/);
	// Issue #918: the private-endpoints file, by the same rule.
	const privateWatch = worker.match(/extraClosers\.push\(watchPrivateEndpointsFile\(([^;]*)\)\);/);
	assert.ok(privateWatch, "watchPrivateEndpointsFile is armed from startWorker");
	assert.match(privateWatch[1], /atBoot\.privateEndpoints\b/);
	assert.match(worker, /recording\("privateEndpoints", privateEndpointsAt\.path\)/);
});

// ── issue #354: `local` is no longer mandatory ─────────────────────────────────────────────────────────

/** The real loader with its backend facts replaced: `local` is the table's one entry, so no env can omit it yet. */
async function configWith(overrides) {
	const { loadConfig } = await import("../src/config.mjs");
	return (env) => ({ ...loadConfig(env), ...overrides });
}

/** A seam that FAILS the test if called: the proof that a boot without `local` asks this host's docker CLI nothing. */
const forbidden = (what, seen) => (...args) => {
	seen.push(what);
	throw new Error(`${what} must not be called with local unblessed (${JSON.stringify(args).slice(0, 80)})`);
};

test("a registry that refuses at boot releases every handle boot opened, so the refusing worker can exit (#354)", { skip }, async () => {
	// The refusal arrives after boot opened the Redis client, the runtime queue, the host's own cron queue (a declared name)
	// and the host registry. Any one left open keeps the event loop alive, and the CLI waits for it to empty, so a worker
	// that refused to boot never exited (measured against a real Valkey).
	const { makeHostRegistry } = await import("../src/host-registry.mjs");
	const sockets = () => process.getActiveResourcesInfo().filter((r) => r === "TCPSocketWrap").length;
	const before = sockets();
	let closed = 0;
	await assert.rejects(
		() =>
			runStart({
				env: { PI_WORKER_NAME: "refuses-at-registry", VALKEY_URL },
				makeAuth: async () => ({ mintToken: async () => "tok", selfId: 1, source: "gh" }),
				makeHost: () => fakeHost(),
				makeHostRegistry: (args) => {
					const real = makeHostRegistry(args);
					return {
						...real,
						close: async (...rest) => {
							closed++;
							return real.close(...rest);
						},
					};
				},
				makeBackendRegistry: () => {
					throw new Error("refused by the registry (test)");
				},
			}),
		/refused by the registry \(test\)/,
	);
	assert.equal(closed, 1, "the host registry is closed");
	// Sockets close asynchronously after quit/disconnect; give them a moment, then nothing boot opened may remain.
	for (let i = 0; i < 40 && sockets() > before; i++) await new Promise((r) => setTimeout(r, 50));
	assert.ok(sockets() <= before, `no socket boot opened is left: ${sockets()} now, ${before} before`);
});

test("a deployment WITHOUT local boots on its own venue, and asks this host's docker CLI nothing (#354)", { skip }, async () => {
	const seen = [];
	const spawned = [];
	let registryArgs = null;
	const swept = [];
	const { captured, logs, imagePreflightCalls, runContainerCalls, sandboxReaperCalls } = await runStart({
		env: { PI_WORKER_NAME: "no-docker-1", VALKEY_URL, PI_SANDBOX_DIR: tempDir("no-docker-sbx-") },
		listRunningSandboxes: forbidden("listRunningSandboxes", seen),
		makeAuth: async () => ({ mintToken: async () => "tok", selfId: 1, source: "gh" }),
		makeHost: () => fakeHost(),
		// A floor naming an observation only `local` makes. With `local` blessed and unobserved this is the unanswered,
		// transient arm, exit 1 forever; without it there is nothing of local's to observe.
		loadConfig: await configWith({ backends: ["far"], defaultBackend: "far", backendFloor: { isolation: "enforced", mountSet: "enforced", credentialTransit: "enforced" } }),
		extraBackends: [OTHER_VENUE("far", { spawned })],
		resolveDockerEndpoint: forbidden("resolveDockerEndpoint", seen),
		readDaemonFacts: forbidden("readDaemonFacts", seen),
		makeReaper: forbidden("makeReaper", seen),
		makeScopeClaimSweeper: () => async (opts) => (swept.push(opts), { swept: 0, skipped: !opts.reaped }),
		makeBackendRegistry: (args) => {
			registryArgs = args;
			return realRegistry(args);
		},
	});
	assert.deepEqual(seen, [], "no endpoint read, no daemon facts, no local reaper");
	assert.equal(imagePreflightCalls.length, 0, "local's image preflight is not even constructed");
	assert.equal(runContainerCalls.length, 0, "nor its runContainer");
	assert.deepEqual(registryArgs.bundles.map((b) => b.name), ["far"], "no local bundle is registered");
	assert.deepEqual(Object.keys(registryArgs.reaps), ["far"], "and no local boot reaper, which the registry would refuse");
	assert.equal(registryArgs.defaultName, "far");

	// The boot image read asks the DEFAULT venue's own preflight, the one its jobs are gated on.
	assert.deepEqual(spawned, ["far:imagePreflight"]);
	const started = logs.find((l) => l.event === "worker_started");
	assert.equal(started.imageDigest, "sha256:far");
	for (const key of ["dockerContext", "dockerEndpointLocal", "jobUser", "daemonAppliesBounds", "runtimeAddsNoMounts"]) {
		assert.equal(started[key], null, `${key} is null: this host's docker CLI was not asked`);
	}
	assert.ok(!logs.some((l) => l.event === "job_user"), "no job-user decision is said about a daemon nobody asked");

	// The sandbox reaper is built, and with nothing retained it asks no runtime (issue #429: it asks, per retained run,
	// the runtime that run recorded), and its network sweep visits none, since neither runtime is blessed or recorded.
	assert.equal(sandboxReaperCalls.length, 1);
	assert.deepEqual(await sandboxReaperCalls[0].listRunning(), []);
	assert.deepEqual(await sandboxReaperCalls[0].sweepNetworks({}), { swept: [], notes: [] });
	assert.deepEqual(seen, [], "no runtime was asked which sandboxes are open");

	// Every reaper answered, and the host is still not proven: Docker containers from before may remain.
	assert.deepEqual(swept, [{ reaped: false }]);
	assert.equal(logs.find((l) => l.event === "host_reap_unproven")?.reason, "local is not blessed, so no reaper lists this host's docker containers");

	// Per job: the venue carries neither optional preflight, so it gets the processor's own defaults, dispatched.
	const job = { kind: "github", repo: "o/r", target: { type: "issue", number: 1 } };
	assert.deepEqual(await captured.deps.observationPreflight(job), { ok: true });
	assert.deepEqual(await captured.deps.jobUserPreflight(job, { capabilities: [], observed: { ok: true } }), { user: null, home: null });
	assert.deepEqual(seen, [], "and still nothing of local's is asked");
});

test("with local blessed, a blessed venue with NO boot reaper never lets the scope sweep run (#354)", { skip }, async () => {
	// The registry refuses a blessed-but-unbuilt venue, but only AFTER the scope sweep has acted on the reap: `reapAll`
	// is conservative over the reapers it is HANDED, and a venue that handed none was proven by nobody. The registry's
	// own cross-check is switched off here so the boot completes and the sweep's input can be read.
	const swept = [];
	const { logs } = await runStart({
		env: { PI_WORKER_NAME: "host-a1", VALKEY_URL },
		makeAuth: async () => ({ mintToken: async () => "tok", selfId: 1, source: "gh" }),
		makeHost: () => fakeHost(),
		loadConfig: await configWith({ backends: ["local", "ghost"], defaultBackend: "local" }),
		makeReaper: () => async () => ({ reaped: true }),
		makeScopeClaimSweeper: () => async (opts) => (swept.push(opts), { swept: 0, skipped: !opts.reaped }),
		makeBackendRegistry: (args) => realRegistry({ ...args, blessed: null }),
	});
	assert.deepEqual(swept, [{ reaped: false }], "every reaper handed over enumerated, and the host is still unproven");
	assert.equal(logs.find((l) => l.event === "host_reap_unproven")?.reason, "a blessed backend has no boot reaper");
});

test("a blessed third venue seeds the host budget from its OWN lister and settles orphans through its OWN gone-check (#681)", { skip }, async () => {
	// The wiring used to name local and podman only: a third venue was never seeded, so its leftover containers were never
	// counted, and its orphans were asked of docker. Each now comes from the venue's bundle, and nothing asks docker.
	let farList = async () => [{ name: "pi-job-old", memMiB: 512, cpuCenti: 100 }];
	const spawned = [];
	const { captured } = await runStart({
		makeAuth: async () => ({ mintToken: async () => "tok", selfId: 1, source: "gh" }),
		makeHost: () => fakeHost(),
		loadConfig: await configWith({ backends: ["far"], defaultBackend: "far" }),
		listJobContainers: (bin) => async () => assert.fail(`the ${bin} lister ran for a venue that is not blessed`),
		extraBackends: [OTHER_VENUE("far", { spawned, listJobContainers: () => farList(), containerGone: async (name) => (spawned.push(`far:gone:${name}`), false) })],
	});
	const opts = captured.hostBudget;
	assert.deepEqual(Object.keys(opts.survivors), ["far"], "the blessed venue, and only it");
	assert.deepEqual(await opts.survivors.far(), [{ name: "pi-job-old", memMiB: 512, cpuCenti: 100, venue: { backend: "far" } }]);
	farList = async () => {
		throw Object.assign(new Error("spawn far ENOENT"), { code: "ENOENT" });
	};
	assert.deepEqual(await opts.survivors.far(), [], "an absent runtime holds no container");
	farList = async () => {
		throw new Error("far does not answer");
	};
	await assert.rejects(() => opts.survivors.far(), /far does not answer/, "any other failure leaves it unread");
	spawned.length = 0; // the boot image read asked far's imagePreflight
	assert.equal(await opts.containerGone("pi-job-old", { backend: "far" }), false, "far's own answer, not docker's");
	assert.deepEqual(spawned, ["far:gone:pi-job-old"]);
	assert.equal(await opts.containerGone("pi-job-old", { backend: "ghost" }), null, "a venue nobody answers for keeps its hold");
});

test("a third venue never borrows local's boot tolerance, and a registered but unblessed one is never listed (#681)", { skip }, async () => {
	// Local beside far, local not the default, its daemon rootless: local's boot decision is unmappable for a boot-refusing
	// cause, so local's own failed listing holds none. far has no boot decision, so its failed listing stays unread; and
	// `near` is built but not blessed, so the boot spawns nothing of it.
	const failing = (venue) => async () => {
		throw Object.assign(new Error(`${venue} does not answer`), { code: 125 });
	};
	const { captured } = await runStart({
		makeAuth: async () => ({ mintToken: async () => "tok", selfId: 1, source: "gh" }),
		makeHost: () => fakeHost(),
		loadConfig: await configWith({ backends: ["far", "local"], defaultBackend: "far" }),
		readDaemonFacts: DOCKER_FACTS({ rootless: true }),
		jobUserIdentity: LINUX_ID(1234),
		listJobContainers: failing,
		extraBackends: [OTHER_VENUE("far", { listJobContainers: failing("far") }), OTHER_VENUE("near", { listJobContainers: async () => assert.fail("near is not blessed") })],
	});
	const opts = captured.hostBudget;
	assert.deepEqual(Object.keys(opts.survivors).sort(), ["far", "local"], "the blessed venues only");
	assert.deepEqual(await opts.survivors.local(), [], "local's unmappable boot decision: none");
	await assert.rejects(() => opts.survivors.far(), /far does not answer/, "far keeps its own rule: unread");
});

test("a venue whose words are observation-gated must carry an observationPreflight, or boot refuses (#354)", { skip }, async () => {
	// `local`'s table entry names `observedBy`. A bundle claiming that name with no preflight would have those words hold
	// with nothing observing them; the absent answer admits every job.
	const base = {
		makeAuth: async () => ({ mintToken: async () => "tok", selfId: 1, source: "gh" }),
		makeHost: () => fakeHost(),
		loadConfig: await configWith({ backends: ["far"], defaultBackend: "far" }),
	};
	await assert.rejects(
		() => runStart({ ...base, extraBackends: [OTHER_VENUE("far"), OTHER_VENUE("local")] }),
		/backend "local" declares isolation, mountSet, credentialTransit as held only while observed, and carries no observationPreflight/,
	);
	// Carrying one, it boots, and a job on it is dispatched to that member.
	const asked = [];
	const { captured } = await runStart({
		...base,
		extraBackends: [OTHER_VENUE("far"), OTHER_VENUE("local", { observationPreflight: async (job) => (asked.push(job.backend), { ok: true, mine: true }) })],
	});
	assert.deepEqual(await captured.deps.observationPreflight({ backend: "local" }), { ok: true, mine: true });
	assert.deepEqual(asked, ["local"]);
});

test("with local blessed, the preflights are local's own members and a job naming another venue gets that venue's answer (#354)", { skip }, async () => {
	let reads = 0;
	const { captured } = await runStart({
		makeAuth: async () => ({ mintToken: async () => "tok", selfId: 1, source: "gh" }),
		makeHost: () => fakeHost(),
		readDaemonFacts: async () => (reads++, { answered: true, facts: { shape: "docker", podman: false, os: "Test Linux", rootless: false, userns: false, bounds: { pids: true, memory: true }, serviceIsRemote: null, remoteSocketPath: null } }),
		extraBackends: [OTHER_VENUE("far", { jobUserPreflight: async () => ({ user: "4242:4242", home: "/far" }) })],
		makeBackendRegistry: (args) => {
			const bundle = args.bundles.find((b) => b.name === "local");
			assert.equal(typeof bundle.observationPreflight, "function", "local carries its observation preflight");
			assert.equal(typeof bundle.jobUserPreflight, "function", "and its job-user preflight");
			return realRegistry(args);
		},
	});
	const atBoot = reads;
	assert.deepEqual(await captured.deps.jobUserPreflight({ backend: "far" }, { capabilities: [] }), { user: "4242:4242", home: "/far" }, "a venue's own member answers for its jobs");
	assert.deepEqual(await captured.deps.observationPreflight({ backend: "far" }), { ok: true }, "and one it does not carry is the absent answer");
	assert.equal(reads, atBoot, "neither asked this host's daemon anything");
});

// ── issue #354 part 2: the native podman venue at boot ─────────────────────────────────────────────────────

const PODMAN_ID = { platform: "linux", release: "6.8.0-test", euid: 1234, egid: 1234, home: "/home/pdjob" };
/** The one file that earns `podmanAddsNoMounts`: this account's own mounts.conf override, empty. */
// The account's user manager running with the controllers delegated (issue #453): user@1234.service's cgroup.
const PODMAN_USER_MANAGER = "/sys/fs/cgroup/user.slice/user-1234.slice/user@1234.service/cgroup.controllers";
const PODMAN_FILES = hostFiles({ "/home/pdjob/.config/containers/mounts.conf": "", [PODMAN_USER_MANAGER]: "cpuset cpu io memory pids\n" });
const PODMAN_KEYS = ["podmanVersion", "podmanRootless", "podmanJobUser", "podmanBoundsDelegated", "podmanAddsNoMounts", "podmanServiceLocal"];

test("podman unblessed: no podman info, no podman reaper, no podman bundle, and the boot line's podman keys are null (#354)", { skip }, async () => {
	const seen = [];
	let registryArgs = null;
	const { logs, podmanBackendCalls } = await runStart({
		makeAuth: async () => ({ mintToken: async () => "tok", selfId: 1, source: "gh" }),
		makeHost: () => fakeHost(),
		readPodmanInfo: forbidden("readPodmanInfo", seen),
		makePodmanReaper: forbidden("makePodmanReaper", seen),
		makeBackendRegistry: (args) => ((registryArgs = args), realRegistry(args)),
	});
	assert.deepEqual(seen, []);
	assert.equal(podmanBackendCalls.length, 0);
	assert.deepEqual(registryArgs.bundles.map((b) => b.name), ["local"]);
	const started = logs.find((l) => l.event === "worker_started");
	for (const key of PODMAN_KEYS) assert.equal(started[key], null, key);
});

test("openshell blessed (#684): its versions read once with the gateway, its reaper and bundle registered from the deployment's settings", { skip }, async () => {
	let registryArgs = null;
	const versionCalls = [];
	const reap = async () => ({ reaped: true });
	const { openshellBackendCalls, runContainerCalls } = await runStart({
		env: { PI_BACKENDS: "local,openshell", PI_OPENSHELL_ENGINE: "podman", PI_OPENSHELL_GATEWAY: "lab", PI_JOB_IMAGE: "pi-job:ci" },
		makeAuth: async () => ({ mintToken: async () => "tok", selfId: 1, source: "gh" }),
		makeHost: () => fakeHost(),
		readOpenshellVersions: async (args) => (versionCalls.push(args), {}),
		makeOpenshellReaper: (args) => (assert.equal(args.gateway, "lab"), reap),
		makeBackendRegistry: (args) => ((registryArgs = args), realRegistry(args)),
	});
	assert.deepEqual(versionCalls, [{ gateway: "lab" }]);
	assert.deepEqual(registryArgs.bundles.map((b) => b.name), ["local", "openshell"]);
	assert.equal(registryArgs.reaps.openshell, reap);
	assert.equal(openshellBackendCalls.length, 1);
	const opts = openshellBackendCalls[0];
	assert.equal(opts.engine, "podman");
	assert.equal(opts.gateway, "lab");
	assert.equal(opts.image, "pi-job:ci");
	assert.equal(opts.reap, reap, "the boot sweep's reaper, not one of its own");
	assert.equal(typeof opts.readAllowlist, "function");
	assert.deepEqual(opts.readEndpoints(), [], "no model-endpoints.json declares none");
	// Issue #686: the live transcript opener, the very one local's runContainer is handed, fed there from the exec's
	// stderr records; and since part 2 the very inbox relay opener local's is handed, whose relay writes frames on the
	// exec's stdin there.
	assert.equal(typeof opts.openLiveTranscript, "function");
	assert.equal(opts.openLiveTranscript, runContainerCalls[0].openLiveTranscript, "one opener for every venue");
	assert.equal(typeof opts.openInboxRelay, "function", "the steer relay opener, with Valkey");
	assert.equal(opts.openInboxRelay, runContainerCalls[0].openInboxRelay, "one relay opener for every venue");
	assert.equal(typeof opts.openRunSpent, "function", "and issue #1603's teller of what a run spends");
	assert.equal(opts.openRunSpent, runContainerCalls[0].openRunSpent);
});

test("openshell-bind blessed (#686 part 3): beside openshell, one version read and ONE reaper for both, each mode its own bundle from one option set", { skip }, async () => {
	let registryArgs = null;
	const versionCalls = [];
	const reaperCalls = [];
	let reapRuns = 0;
	const reap = async () => ((reapRuns += 1), { reaped: true });
	const { openshellBackendCalls, logs } = await runStart({
		env: { PI_BACKENDS: "local,openshell,openshell-bind", PI_OPENSHELL_GATEWAY: "lab", PI_JOB_IMAGE: "pi-job:ci" },
		makeAuth: async () => ({ mintToken: async () => "tok", selfId: 1, source: "gh" }),
		makeHost: () => fakeHost(),
		readOpenshellVersions: async (args) => (versionCalls.push(args), {}),
		makeOpenshellReaper: (args) => (reaperCalls.push(args), reap),
		makeBackendRegistry: (args) => ((registryArgs = args), realRegistry(args)),
	});
	assert.deepEqual(versionCalls, [{ gateway: "lab" }], "the gateway's releases read once for both modes");
	assert.equal(reaperCalls.length, 1, "one reaper: the owner label is shared");
	assert.equal(reapRuns, 1, "and the boot sweep RUNS it once, though both names hold it");
	assert.deepEqual(registryArgs.bundles.map((b) => b.name), ["local", "openshell", "openshell-bind"]);
	assert.equal(registryArgs.reaps.openshell, reap);
	assert.equal(registryArgs.reaps["openshell-bind"], reap);
	assert.deepEqual(openshellBackendCalls.map((o) => o.mode), ["copy", "bind"]);
	const [copy, bind] = openshellBackendCalls;
	assert.deepEqual(Object.keys(bind), Object.keys(copy));
	for (const key of Object.keys(copy)) if (key !== "mode") (typeof copy[key] === "function" ? assert.equal : assert.deepEqual)(bind[key], copy[key], `${key}: the same option for both modes`);
	assert.equal(bind.reap, reap);
	assert.equal(bind.gateway, "lab");
	assert.equal(bind.engine, "docker");
	assert.equal(typeof bind.jobsDir, "string", "the bind probe's source goes under the jobs dir");
	assert.ok(!logs.some((l) => l.event === "host_reap_unproven" && /no boot reaper/.test(l.reason ?? "")), "every blessed venue has its reaper");
});

test("openshell-bind alone (#686 part 3): no copy bundle, the bind bundle and its reaper", { skip }, async () => {
	let registryArgs = null;
	const reap = async () => ({ reaped: true });
	const { openshellBackendCalls } = await runStart({
		env: { PI_BACKENDS: "local,openshell-bind" },
		makeAuth: async () => ({ mintToken: async () => "tok", selfId: 1, source: "gh" }),
		makeHost: () => fakeHost(),
		makeOpenshellReaper: () => reap,
		makeBackendRegistry: (args) => ((registryArgs = args), realRegistry(args)),
	});
	assert.deepEqual(openshellBackendCalls.map((o) => o.mode), ["bind"]);
	assert.deepEqual(registryArgs.bundles.map((b) => b.name), ["local", "openshell-bind"]);
	assert.deepEqual(Object.keys(registryArgs.reaps).sort(), ["local", "openshell-bind"]);
});

test("openshell unblessed: no version read, no reaper, no bundle (#684)", { skip }, async () => {
	const seen = [];
	const { openshellBackendCalls } = await runStart({
		makeAuth: async () => ({ mintToken: async () => "tok", selfId: 1, source: "gh" }),
		makeHost: () => fakeHost(),
		readOpenshellVersions: forbidden("readOpenshellVersions", seen),
		makeOpenshellReaper: forbidden("makeOpenshellReaper", seen),
	});
	assert.deepEqual(seen, []);
	assert.equal(openshellBackendCalls.length, 0);
});

test("openshell's boot releases (#684): another release refuses (exit 2), a silent CLI is restarted into (exit 1), a gateway down is said and boots", { skip }, async () => {
	const base = { env: { PI_BACKENDS: "local,openshell" }, makeAuth: async () => ({ mintToken: async () => "tok", selfId: 1, source: "gh" }), makeHost: () => fakeHost() };
	await assert.rejects(runStart({ ...base, readOpenshellVersions: async () => ({ refusal: "the CLI is 0.1.5", transient: false }) }), (e) => e.piDispatchConfig === true && /0\.1\.5/.test(e.message));
	await assert.rejects(runStart({ ...base, readOpenshellVersions: async () => ({ refusal: "the CLI did not answer", transient: true }) }), (e) => e.piDispatchConfig !== true && /did not answer/.test(e.message));
	const { logs } = await runStart({ ...base, readOpenshellVersions: async () => ({ gatewayDown: true }) });
	assert.ok(logs.some((l) => l.event === "openshell_gateway_down_at_boot"));
});

test("the registry row's backends field (#712): the blessed venues in order, the floor, and the openshell engine with the boot's gateway word", { skip }, async () => {
	const { makeHostRegistry } = await import("../src/host-registry.mjs");
	const { parseHostBackends } = await import("../src/backends.mjs");
	const rowOf = async (env, versions) => {
		let published = null;
		await runStart({
			env,
			makeAuth: async () => ({ mintToken: async () => "tok", selfId: 1, source: "gh" }),
			makeHost: () => fakeHost(),
			...(versions ? { readOpenshellVersions: async () => versions } : {}),
			makeHostRegistry: (args) => {
				const real = makeHostRegistry(args);
				return { ...real, start: (fields, opts) => ((published = fields), real.start(fields, opts)) };
			},
		});
		return published.backends;
	};
	const remote = await rowOf({ PI_BACKENDS: "local,openshell-bind", PI_BACKEND_FLOOR: "nonRoot=asserted", PI_OPENSHELL_GATEWAY: "lab" }, { gatewayLocal: false });
	assert.equal(typeof remote, "string", "a value: every part is boot configuration");
	assert.equal(remote, "blessed=local,openshell-bind;floor=nonRoot:asserted;os=docker:remote");
	assert.doesNotMatch(remote, /lab/, "the gateway's name is not the row's to carry, only whether it is on this host");
	assert.deepEqual(parseHostBackends(remote), { blessed: ["local", "openshell-bind"], default: "local", floor: { nonRoot: "asserted" }, openshell: { engine: "docker", gateway: "remote", modes: ["bind"] } });
	assert.equal(await rowOf({ PI_BACKENDS: "openshell", PI_OPENSHELL_ENGINE: "podman" }, { gatewayLocal: true }), "blessed=openshell;os=podman:local");
	assert.equal(await rowOf({ PI_BACKENDS: "local,openshell" }, { gatewayDown: true }), "blessed=local,openshell;os=docker:unknown", "a gateway down at boot is not read");
	assert.equal(await rowOf({}), "blessed=local", "the unset default, with no openshell part");
});

test("openshell with PI_EGRESS=0 refuses the boot by name (#684, the operator's decision)", { skip }, async () => {
	await assert.rejects(runStart({ env: { PI_BACKENDS: "local,openshell", PI_EGRESS: "0" }, makeAuth: async () => ({ mintToken: async () => "tok", selfId: 1, source: "gh" }), makeHost: () => fakeHost() }), (e) => e.piDispatchConfig === true && /^PI_EGRESS=0 cannot run openshell/.test(e.message));
});

test("podman as the only venue: one podman info at boot shared with the first job, its reaper and bundle registered, its facts on the boot line (#354)", { skip }, async () => {
	const calls = [];
	const seen = [];
	let registryArgs = null;
	const podmanReap = async () => ({ reaped: true });
	const { captured, logs, podmanBackendCalls, imagePreflightCalls } = await runStart({
		env: { PI_BACKENDS: "podman", PI_BACKEND_FLOOR: "isolation=enforced,mountSet=enforced,credentialTransit=enforced", PI_JOB_IMAGE: "pi-job:ci" },
		makeAuth: async () => ({ mintToken: async () => "tok", selfId: 1, source: "gh" }),
		makeHost: () => fakeHost(),
		jobUserIdentity: PODMAN_ID,
		observationFs: PODMAN_FILES,
		readPodmanInfo: PODMAN_INFO({}, { calls }),
		makePodmanReaper: () => podmanReap,
		bootImage: { ok: true, image: "pi-job:ci", imageDigest: "sha256:pod", piVersion: "0.80.7", capabilities: ["anyUid"] },
		resolveDockerEndpoint: forbidden("resolveDockerEndpoint", seen),
		readDaemonFacts: forbidden("readDaemonFacts", seen),
		makeReaper: forbidden("makeReaper", seen),
		makeBackendRegistry: (args) => ((registryArgs = args), realRegistry(args)),
	});
	assert.deepEqual(seen, [], "nothing of local's is asked");
	assert.deepEqual(registryArgs.bundles.map((b) => b.name), ["podman"]);
	assert.equal(registryArgs.defaultName, "podman");
	assert.deepEqual(Object.keys(registryArgs.reaps), ["podman"]);
	assert.equal(registryArgs.reaps.podman, podmanReap, "the boot-built podman reaper is the one the registry holds");
	assert.equal(registryArgs.bundles[0].reap, podmanReap, "and the one the bundle carries");

	// What boot handed the bundle: the deployment's own inputs, the floor, and the podman identity and files.
	assert.equal(podmanBackendCalls.length, 1);
	const opts = podmanBackendCalls[0];
	assert.equal(opts.image, "pi-job:ci");
	assert.deepEqual(opts.backendFloor, { isolation: "enforced", mountSet: "enforced", credentialTransit: "enforced" });
	assert.deepEqual([opts.platform, opts.euid, opts.egid, opts.home], ["linux", 1234, 1234, "/home/pdjob"]);
	assert.equal(opts.fs, PODMAN_FILES);
	assert.equal(typeof opts.packagePaths, "function", "a resolver, as local's runContainer gets");

	// The boot image read asked podman's own preflight, the one podman jobs are gated on.
	assert.deepEqual(imagePreflightCalls.map((c) => [c.image, c.bin, c.podman]), [["pi-job:ci", "podman", true]]);
	const started = logs.find((l) => l.event === "worker_started");
	assert.equal(started.imageDigest, "sha256:pod");
	assert.equal(started.podmanVersion, "5.8.1");
	assert.equal(started.podmanRootless, true);
	assert.deepEqual(started.podmanJobUser, { mode: "worker", user: "1234:1234", cause: null, reason: null });
	assert.deepEqual([started.podmanBoundsDelegated, started.podmanAddsNoMounts, started.podmanServiceLocal], [true, true, true]);
	for (const key of ["dockerContext", "dockerEndpointLocal", "jobUser", "daemonAppliesBounds", "runtimeAddsNoMounts"]) assert.equal(started[key], null, key);
	assert.ok(!logs.some((l) => l.event === "job_image_any_uid_unsupported"), "the image declares anyUid");

	// Per job, through the registry: the floor holds on the SAME cached read, and the job runs as the worker's uid.
	const job = { kind: "github", repo: "o/r", target: { type: "issue", number: 1 } };
	const observed = await captured.deps.observationPreflight(job);
	assert.equal(observed.ok, true, JSON.stringify(observed));
	assert.deepEqual(await captured.deps.jobUserPreflight(job, { capabilities: ["anyUid"], observed }), { user: "1234:1234", home: "/home/pi", relabel: false });
	assert.deepEqual(calls, ["podman info"], "one podman info for the boot and the job together");
});

test("a podman default whose image lacks anyUid is said at boot, with the venue named (#354)", { skip }, async () => {
	const { logs } = await runStart({
		env: { PI_BACKENDS: "podman", PI_FORWARD_ENV: "HOME" },
		makeAuth: async () => ({ mintToken: async () => "tok", selfId: 1, source: "gh" }),
		makeHost: () => fakeHost(),
		jobUserIdentity: PODMAN_ID,
		bootImage: { ok: true, image: "pi-job:latest", capabilities: [] },
	});
	assert.deepEqual(logs.find((l) => l.event === "job_image_any_uid_unsupported"), { event: "job_image_any_uid_unsupported", image: "pi-job:latest", backend: "podman", host: logs[0].host, time: logs.find((l) => l.event === "job_image_any_uid_unsupported").time });
	// uid 1001 is the image's own: no anyUid needed, so nothing is said, and HOME beside --user is.
	const own = await runStart({ env: { PI_BACKENDS: "podman", PI_FORWARD_ENV: "HOME" }, makeAuth: async () => ({ mintToken: async () => "tok", selfId: 1, source: "gh" }), makeHost: () => fakeHost(), jobUserIdentity: { ...PODMAN_ID, euid: 1001, egid: 1001 }, bootImage: { ok: true, capabilities: [] } });
	assert.ok(!own.logs.some((l) => l.event === "job_image_any_uid_unsupported"));
	assert.equal(own.logs.find((l) => l.event === "forward_env_home_overridden")?.backend, "podman");
	// With local the default, docker's copy of the tag says nothing about the podman store: not said.
	const localDefault = await runStart({ env: { PI_BACKENDS: "local,podman" }, makeAuth: async () => ({ mintToken: async () => "tok", selfId: 1, source: "gh" }), makeHost: () => fakeHost(), jobUserIdentity: PODMAN_ID, bootImage: { ok: true, capabilities: [] } });
	assert.ok(!localDefault.logs.some((l) => l.event === "job_image_any_uid_unsupported" && l.backend === "podman"));
});

test("a podman default refuses to BOOT on every identity cause, tagged, before anything is built; merely blessed it boots (#354)", { skip }, async () => {
	for (const [label, readPodmanInfo, jobUserIdentity, pattern] of [
		["rootful", PODMAN_INFO({ rootless: false }), PODMAN_ID, /podman is not rootless for this account/],
		["remote", PODMAN_INFO({ serviceIsRemote: true }), PODMAN_ID, /through a remote service/],
		["not-found", PODMAN_INFO({}, { answer: { answered: false, reason: "podman-not-found", transient: false } }), PODMAN_ID, /no podman CLI was found/],
		["root", PODMAN_INFO(), { ...PODMAN_ID, euid: 0, egid: 0 }, /the worker runs as root/],
		["platform", PODMAN_INFO(), { ...PODMAN_ID, platform: "darwin" }, /runs only on Linux/],
	]) {
		const order = [];
		const makeAuth = async () => (order.push("makeAuth"), { mintToken: async () => "tok", selfId: 1, source: "gh" });
		await assert.rejects(
			() => runStart({ env: { PI_BACKENDS: "podman" }, readPodmanInfo, jobUserIdentity, order, makeAuth, makeHost: () => fakeHost(), makePodmanReaper: () => (order.push("makePodmanReaper"), async () => ({ reaped: true })) }),
			(err) => err.piDispatchConfig === true && pattern.test(err.message) && /\(issue #354\)/.test(err.message),
			label,
		);
		assert.deepEqual(order, [], `${label}: before forge auth, the reaper and the worker`);
	}
	// The identity verdict comes BEFORE the observations: a rootful Podman fails the mounts observation too, and a floor
	// refusal naming mounts.conf would send the operator after the wrong fix.
	await assert.rejects(
		() => runStart({ env: { PI_BACKENDS: "podman", PI_BACKEND_FLOOR: "mountSet=enforced" }, readPodmanInfo: PODMAN_INFO({ rootless: false }), jobUserIdentity: PODMAN_ID, observationFs: PODMAN_FILES }),
		(err) => err.piDispatchConfig === true && /podman is not rootless for this account/.test(err.message) && !/mountSet/.test(err.message),
	);
	// Blessed beside a default `local`, a rootful Podman boots: its jobs are refused one by one, local's still run.
	const { logs } = await runStart({ env: { PI_BACKENDS: "local,podman" }, readPodmanInfo: PODMAN_INFO({ rootless: false }), jobUserIdentity: PODMAN_ID, makeAuth: async () => ({ mintToken: async () => "tok", selfId: 1, source: "gh" }), makeHost: () => fakeHost() });
	assert.deepEqual(logs.find((l) => l.event === "worker_started").podmanJobUser, { mode: "unmappable", user: null, cause: "podman-rootful", reason: null });
	// Even under a floor the rootful Podman's observations cannot meet: its identity refusal is what its jobs get, and the
	// worker is not stopped with a mounts.conf fix that is not the one.
	// Each row under the floor its own venue misses: a remote service fails credentialTransit's observation.
	for (const [info, floor, cause] of [[{ rootless: false }, "mountSet=enforced", "podman-rootful"], [{ serviceIsRemote: true }, "credentialTransit=enforced", "podman-remote"]]) {
		const floored = await runStart({ env: { PI_BACKENDS: "local,podman", PI_BACKEND_FLOOR: floor }, readPodmanInfo: PODMAN_INFO(info), jobUserIdentity: PODMAN_ID, observationFs: PODMAN_FILES, makeAuth: async () => ({ mintToken: async () => "tok", selfId: 1, source: "gh" }), makeHost: () => fakeHost() });
		assert.equal(floored.logs.find((l) => l.event === "worker_started").podmanJobUser.cause, cause);
	}
	// And the reverse: with podman the default, local's identity causes do not refuse the boot (local's rule, end to end).
	const localRootless = await runStart({ env: { PI_BACKENDS: "podman,local" }, readDaemonFacts: DOCKER_FACTS({ rootless: true }), jobUserIdentity: PODMAN_ID, makeAuth: async () => ({ mintToken: async () => "tok", selfId: 1, source: "gh" }), makeHost: () => fakeHost() });
	assert.equal(localRootless.logs.find((l) => l.event === "worker_started").jobUser.cause, "rootless");
	// A transient unanswered read is `unknown`, never a boot exit, even as the default.
	const slow = await runStart({ env: { PI_BACKENDS: "podman" }, readPodmanInfo: PODMAN_INFO({}, { answer: { answered: false, reason: "timeout", transient: true } }), jobUserIdentity: PODMAN_ID, makeAuth: async () => ({ mintToken: async () => "tok", selfId: 1, source: "gh" }), makeHost: () => fakeHost() });
	const slowStarted = slow.logs.find((l) => l.event === "worker_started");
	assert.deepEqual(slowStarted.podmanJobUser, { mode: "unknown", user: null, cause: null, reason: "timeout" });
	assert.deepEqual([slowStarted.podmanVersion, slowStarted.podmanRootless, slowStarted.podmanBoundsDelegated], [null, null, null]);
});

test("a podman default whose account's containers.conf widens a job refuses to BOOT, tagged, before anything is built; merely blessed it boots (#428)", { skip }, async () => {
	const widened = (_key, text) => hostFiles({ "/home/pdjob/.config/containers/mounts.conf": "", "/home/pdjob/.config/containers/containers.conf": text });
	const auth = { makeAuth: async () => ({ mintToken: async () => "tok", selfId: 1, source: "gh" }), makeHost: () => fakeHost() };
	for (const [key, text] of [
		["pasta_options", '[network]\npasta_options = ["-T", "6379"]\n'],
		["network_cmd_options", '[engine]\nnetwork_cmd_options = ["allow_host_loopback=true"]\n'],
		["annotations", '[containers]\nannotations = ["run.oci.keep_original_groups=1"]\n'],
	]) {
		const order = [];
		const makeAuth = async () => (order.push("makeAuth"), { mintToken: async () => "tok", selfId: 1, source: "gh" });
		await assert.rejects(
			// No floor at all: this is the venue's own refusal, not a floor's.
			() => runStart({ env: { PI_BACKENDS: "podman" }, readPodmanInfo: PODMAN_INFO(), jobUserIdentity: PODMAN_ID, observationFs: widened(key, text), order, makeAuth, makeHost: () => fakeHost(), makePodmanReaper: () => (order.push("makePodmanReaper"), async () => ({ reaped: true })) }),
			(err) => err.piDispatchConfig === true && err.message.startsWith(`Refused: /home/pdjob/.config/containers/containers.conf sets ${key}, which `) && /remove that key from that file/.test(err.message) && /\(issue #428\)\.$/.test(err.message),
			key,
		);
		assert.deepEqual(order, [], `${key}: before forge auth, the reaper and the worker`);
	}
	// A podman info that has not answered yet does not delay it: the files are read with no daemon, so it is still tagged.
	await assert.rejects(
		() => runStart({ env: { PI_BACKENDS: "podman" }, readPodmanInfo: PODMAN_INFO({}, { answer: { answered: false, reason: "timeout", transient: true } }), jobUserIdentity: PODMAN_ID, observationFs: widened("annotations", "annotations = []\n"), ...auth }),
		(err) => err.piDispatchConfig === true && /sets annotations/.test(err.message),
	);
	// The identity refusal names its fix first.
	await assert.rejects(
		() => runStart({ env: { PI_BACKENDS: "podman" }, readPodmanInfo: PODMAN_INFO({ rootless: false }), jobUserIdentity: PODMAN_ID, observationFs: widened("annotations", "annotations = []\n"), ...auth }),
		(err) => err.piDispatchConfig === true && /podman is not rootless/.test(err.message) && !/annotations/.test(err.message),
	);
	// Merely blessed beside a default local, the worker boots, and the podman bundle refuses each podman job.
	const { logs, captured } = await runStart({ env: { PI_BACKENDS: "local,podman" }, readPodmanInfo: PODMAN_INFO(), jobUserIdentity: PODMAN_ID, observationFs: widened("pasta_options", "pasta_options = []\n"), ...auth });
	assert.ok(logs.some((l) => l.event === "worker_started"));
	const observed = await captured.deps.observationPreflight({ id: "j1", kind: "local", backend: "podman" });
	assert.equal(observed.podmanConfRefused?.reason, "podman-conf-widens-job");
	assert.match(observed.podmanConfRefused.message, /^Refused: \/home\/pdjob\/\.config\/containers\/containers\.conf sets pasta_options/);
	// A conf read that failed for a moment is the supervisor's retry (untagged, exit 1), never a config error (exit 2)
	// that strands the unit; one the account cannot read is a config error.
	const failing = (code) => ({ ...PODMAN_FILES, readFileSync: (p) => (p === "/etc/containers/containers.conf" ? (() => { throw Object.assign(new Error(code), { code }); })() : PODMAN_FILES.readFileSync(p)) });
	for (const code of ["EMFILE", "EIO"]) {
		await assert.rejects(
			() => runStart({ env: { PI_BACKENDS: "podman" }, readPodmanInfo: PODMAN_INFO(), jobUserIdentity: PODMAN_ID, observationFs: failing(code), ...auth }),
			(err) => err.piDispatchConfig !== true && err.message.startsWith("Not read yet: /etc/containers/containers.conf could not be read"),
			code,
		);
	}
	await assert.rejects(
		() => runStart({ env: { PI_BACKENDS: "podman" }, readPodmanInfo: PODMAN_INFO(), jobUserIdentity: PODMAN_ID, observationFs: failing("EACCES"), ...auth }),
		(err) => err.piDispatchConfig === true && /could not be read \(EACCES\)/.test(err.message),
	);
	// A clean conf boots as the default.
	const clean = await runStart({ env: { PI_BACKENDS: "podman" }, readPodmanInfo: PODMAN_INFO(), jobUserIdentity: PODMAN_ID, observationFs: PODMAN_FILES, ...auth });
	assert.ok(clean.logs.some((l) => l.event === "worker_started"));
});

// Issue #450: the account's rootless network still running with an option a removed key gave it, as Podman 4.9.3's
// slirp4netns was measured after `allow_host_loopback=true` was removed (no --disable-host-loopback), read from /proc.
const LIVE_WIDE = ["/usr/bin/slirp4netns", "--mtu=65520", "--enable-sandbox", "--enable-seccomp", "--enable-ipv6", "-c", "-r", "3", "--netns-type=path", "/run/user/1234/netns/rootless-netns-95a67c32c4d4ea4d7b39", "tap0"];
const withLiveNetns = (argv) => {
	// NSpid with one field: 4.9.3's slirp4netns runs in the worker's own pid namespace (measured).
	const proc = { "/proc/4887/status": "Name:\tslirp4netns\nUid:\t1234\t1234\t1234\t1234\nNSpid:\t4887\n", "/proc/4887/cmdline": `${argv.join("\0")}\0` };
	return { ...PODMAN_FILES, readFileSync: (p) => (Object.hasOwn(proc, p) ? proc[p] : PODMAN_FILES.readFileSync(p)), readdirSync: (p) => (p === "/proc" ? ["self", "4887"] : PODMAN_FILES.readdirSync(p)) };
};

test("a podman default whose rootless network still carries a removed key's option refuses to BOOT, tagged; merely blessed each job is refused (#450)", { skip }, async () => {
	const auth = { makeAuth: async () => ({ mintToken: async () => "tok", selfId: 1, source: "gh" }), makeHost: () => fakeHost() };
	const order = [];
	await assert.rejects(
		() => runStart({ env: { PI_BACKENDS: "podman" }, readPodmanInfo: PODMAN_INFO(), jobUserIdentity: PODMAN_ID, observationFs: withLiveNetns(LIVE_WIDE), order, makeAuth: async () => (order.push("makeAuth"), { mintToken: async () => "tok", selfId: 1, source: "gh" }), makeHost: () => fakeHost() }),
		(err) => err.piDispatchConfig === true && err.message.startsWith("Refused: this account's running rootless network (slirp4netns, pid 4887), ") && /still lacks Podman's own --disable-host-loopback/.test(err.message) && /systemctl --user stop [^;]*pi-dispatch-netns-keeper\.service/.test(err.message) && /\(issue #450\)\.$/.test(err.message),
	);
	assert.deepEqual(order, [], "before forge auth and the worker");
	// Merely blessed, it boots, and the bundle refuses each podman job pre-spend on the same finding.
	const { logs, captured } = await runStart({ env: { PI_BACKENDS: "local,podman" }, readPodmanInfo: PODMAN_INFO(), jobUserIdentity: PODMAN_ID, observationFs: withLiveNetns(LIVE_WIDE), ...auth });
	assert.ok(logs.some((l) => l.event === "worker_started"));
	const observed = await captured.deps.observationPreflight({ id: "j1", kind: "local", backend: "podman" });
	assert.deepEqual([observed.podmanConfRefused?.reason, observed.podmanConfRefused?.key], ["podman-conf-widens-job", "network_cmd_options"]);
	// The boot reads runRoot from its own info read: one that reports none refuses, tagged and named; one that has not
	// answered boots, and each job is retried until it has.
	await assert.rejects(
		() => runStart({ env: { PI_BACKENDS: "podman" }, readPodmanInfo: PODMAN_INFO({ runRoot: null }), jobUserIdentity: PODMAN_ID, observationFs: PODMAN_FILES, ...auth }),
		(err) => err.piDispatchConfig === true && err.message.startsWith("Refused: podman info reports no store.runRoot, so where Podman records this account's running rootless network is not known;"),
	);
	const slowInfo = await runStart({ env: { PI_BACKENDS: "podman" }, readPodmanInfo: PODMAN_INFO({}, { answer: { answered: false, reason: "timeout", transient: true } }), jobUserIdentity: PODMAN_ID, observationFs: withLiveNetns(LIVE_WIDE), ...auth });
	assert.ok(slowInfo.logs.some((l) => l.event === "worker_started"));
	// The same helper narrow again (every bridge container stopped and started) boots as the default.
	const narrow = await runStart({ env: { PI_BACKENDS: "podman" }, readPodmanInfo: PODMAN_INFO(), jobUserIdentity: PODMAN_ID, observationFs: withLiveNetns([LIVE_WIDE[0], "--disable-host-loopback", ...LIVE_WIDE.slice(1)]), ...auth });
	assert.ok(narrow.logs.some((l) => l.event === "worker_started"));
});

test("podmanConfBootRefusal: only while podman is the default venue and its identity is not already refused (#428)", { skip: skipNoModule }, () => {
	const files = { fs: hostFiles({ "/home/pdjob/.config/containers/containers.conf": "pasta_options = []\n" }), home: "/home/pdjob", env: {}, euid: 1234 };
	const worker = { mode: "worker", user: "1234:1234" };
	assert.match(mod.podmanConfBootRefusal(worker, "podman", files).message, /^Refused: .* sets pasta_options, .*\(issue #428\)\.$/);
	assert.equal(mod.podmanConfBootRefusal(worker, "podman", files).transient, false);
	assert.match(mod.podmanConfBootRefusal({ mode: "unknown", reason: "timeout" }, "podman", files).message, /sets pasta_options/, "an unanswered info read does not wave it through");
	assert.equal(mod.podmanConfBootRefusal(worker, "local", files), null, "blessed but not default boots");
	assert.equal(mod.podmanConfBootRefusal({ mode: "unmappable", cause: "podman-rootful" }, "podman", files), null, "the identity's own refusal comes first");
	assert.equal(mod.podmanConfBootRefusal(null, "podman", files), null, "podman not blessed: nothing read");
	assert.equal(mod.podmanConfBootRefusal(worker, "podman", { ...files, fs: NO_HOST_FILES }), null, "a clean account boots");
});

test("local's observation preflight retries a host file read that failed for a moment, naming the file (#428)", { skip }, async () => {
	// Boots clean, then the hooks directory starts failing with EMFILE, as a host running out of descriptors would.
	let failing = false;
	const base = hostFiles({ "/etc/containers/mounts.conf": "" });
	const fs = {
		...base,
		readdirSync: (p) => {
			if (failing && p === "/etc/containers/oci/hooks.d") throw Object.assign(new Error("EMFILE"), { code: "EMFILE" });
			return base.readdirSync(p);
		},
	};
	const { captured } = await runStart({ env: { PI_BACKEND_FLOOR: "mountSet=enforced" }, readDaemonFacts: PODMAN_FACTS(), observationFs: fs, makeAuth: async () => ({ mintToken: async () => "tok", selfId: 1, source: "gh" }), makeHost: () => fakeHost() });
	failing = true;
	assert.deepEqual(await captured.deps.observationPreflight({ id: "j1", kind: "local" }), { unavailable: true, reason: "file-unread", message: "/etc/containers/oci/hooks.d could not be read (EMFILE)" });
});

test("podmanBootRefusal: only a boot-refusing cause, and only while podman is the default venue (#354)", { skip: skipNoModule }, () => {
	for (const cause of ["podman-platform", "podman-not-found", "podman-remote", "podman-rootful", "worker-is-root"]) {
		assert.match(mod.podmanBootRefusal({ mode: "unmappable", cause }, "podman"), /^Refused: .*\(issue #354\)\.$/, cause);
		assert.equal(mod.podmanBootRefusal({ mode: "unmappable", cause }, "local"), null, `${cause}: podman blessed but not default boots`);
	}
	for (const decision of [{ mode: "unmappable", cause: "podman-unreadable" }, { mode: "unmappable", cause: "root-group" }, { mode: "unknown", reason: "timeout" }, { mode: "worker", user: "1234:1234" }, null]) {
		assert.equal(mod.podmanBootRefusal(decision, "podman"), null, JSON.stringify(decision));
	}
	// Local's rule does not answer for podman's causes, and podman's does not for local's.
	assert.equal(mod.jobUserBootRefusal({ mode: "unmappable", cause: "podman-rootful" }, "podman"), null);
	assert.equal(mod.podmanBootRefusal({ mode: "unmappable", cause: "rootless" }, "podman"), null);
});

test("a floor naming a podman observation refuses to BOOT on a missed one, tagged when answered, untagged when the read did not answer (#354)", { skip: skipNoModule }, async () => {
	const base = { jobUserIdentity: PODMAN_ID, observationFs: PODMAN_FILES, makeAuth: async () => ({ mintToken: async () => "tok", selfId: 1, source: "gh" }), makeHost: () => fakeHost() };
	const order = [];
	await assert.rejects(
		() => runStart({ ...base, env: { PI_BACKENDS: "podman", PI_BACKEND_FLOOR: "isolation=enforced" }, readPodmanInfo: PODMAN_INFO(), observationFs: hostFiles({ "/home/pdjob/.config/containers/mounts.conf": "", [PODMAN_USER_MANAGER]: "memory pids\n" }), order, makePodmanReaper: () => (order.push("makePodmanReaper"), async () => ({ reaped: true })) }),
		(err) => err.piDispatchConfig === true && /podman: isolation=enforced/.test(err.message) && /cpu cgroup controller is not delegated to this account's systemd user manager/.test(err.message),
	);
	assert.deepEqual(order, [], "before the reaper and the worker");
	// Issue #453: an account with no systemd user manager running, podman info still listing every controller (measured
	// E1), is refused at boot under an isolation floor, tagged (exit 2), with the missing manager named.
	await assert.rejects(
		() => runStart({ ...base, env: { PI_BACKENDS: "podman", PI_BACKEND_FLOOR: "isolation=enforced" }, readPodmanInfo: PODMAN_INFO(), observationFs: hostFiles({ "/home/pdjob/.config/containers/mounts.conf": "" }), order }),
		(err) => err.piDispatchConfig === true && /podman: isolation=enforced/.test(err.message) && /no systemd user manager is running for this account \(\/sys\/fs\/cgroup\/user\.slice\/user-1234\.slice\/user@1234\.service\/cgroup\.controllers does not exist\)/.test(err.message),
	);
	assert.deepEqual(order, [], "before the reaper and the worker");
	// Blessed but NOT the default, it is still judged: the floor is over every blessed venue.
	await assert.rejects(
		() => runStart({ ...base, env: { PI_BACKENDS: "local,podman", PI_BACKEND_FLOOR: "mountSet=enforced" }, observationFs: NO_HOST_FILES, readPodmanInfo: PODMAN_INFO() }),
		(err) => err.piDispatchConfig === true && /podman: mountSet=enforced/.test(err.message),
	);
	// A read that did not answer is the supervisor's retry, never a config error that strands the unit. (Blessed beside
	// local, so the identity verdict cannot refuse first: `unknown` is never a boot exit anyway.)
	await assert.rejects(
		() => runStart({ ...base, env: { PI_BACKENDS: "local,podman", PI_BACKEND_FLOOR: "credentialTransit=enforced" }, readPodmanInfo: PODMAN_INFO({}, { answer: { answered: false, reason: "timeout", transient: true } }) }),
		(err) => err.piDispatchConfig !== true && /podman info was not read \(timeout\)/.test(err.message),
	);
});

test("each venue's boot observations are judged for that venue alone, so local and podman blessed together boot under a full floor (#354, M14)", { skip }, async () => {
	// PR #425's surviving mutant: judging local's observations over EVERY blessed venue reads podman's observedBy names
	// as unanswered in local's map, the transient arm, exit 1 on every restart. And the reverse for podman's.
	const floor = "isolation=enforced,mountSet=enforced,credentialTransit=enforced";
	const { logs } = await runStart({
		env: { PI_BACKENDS: "local,podman", PI_BACKEND_FLOOR: floor },
		jobUserIdentity: PODMAN_ID,
		observationFs: PODMAN_FILES,
		makeAuth: async () => ({ mintToken: async () => "tok", selfId: 1, source: "gh" }),
		makeHost: () => fakeHost(),
	});
	const started = logs.find((l) => l.event === "worker_started");
	assert.deepEqual([started.daemonAppliesBounds, started.runtimeAddsNoMounts, started.dockerEndpointLocal], [true, true, true], "local's own observations hold");
	assert.deepEqual([started.podmanBoundsDelegated, started.podmanAddsNoMounts, started.podmanServiceLocal], [true, true, true], "and podman's");
});

test("the boot line carries each podman observation under its own key (#354)", { skip }, async () => {
	// Three different answers, so a key reading another observation's value cannot pass: bounds withheld (no cpu
	// controller delegated to the user manager, issue #453), mounts credited (the empty override), service local. No
	// floor, so nothing refuses.
	const { logs } = await runStart({
		env: { PI_BACKENDS: "local,podman" },
		jobUserIdentity: PODMAN_ID,
		observationFs: hostFiles({ "/home/pdjob/.config/containers/mounts.conf": "", [PODMAN_USER_MANAGER]: "memory pids\n" }),
		readPodmanInfo: PODMAN_INFO(),
		makeAuth: async () => ({ mintToken: async () => "tok", selfId: 1, source: "gh" }),
		makeHost: () => fakeHost(),
	});
	const started = logs.find((l) => l.event === "worker_started");
	assert.deepEqual([started.podmanBoundsDelegated, started.podmanAddsNoMounts, started.podmanServiceLocal], [false, true, true]);
	const noOverride = await runStart({ env: { PI_BACKENDS: "local,podman" }, jobUserIdentity: PODMAN_ID, observationFs: hostFiles({ [PODMAN_USER_MANAGER]: "cpuset cpu io memory pids\n" }), makeAuth: async () => ({ mintToken: async () => "tok", selfId: 1, source: "gh" }), makeHost: () => fakeHost() });
	const s2 = noOverride.logs.find((l) => l.event === "worker_started");
	assert.deepEqual([s2.podmanBoundsDelegated, s2.podmanAddsNoMounts, s2.podmanServiceLocal], [true, false, true]);
});

test("a backend registry refusal releases every handle boot opened before it, not only the raw client (#354)", { skip }, async () => {
	// The registry refuses AFTER the job queue, the host queue and the host registry's heartbeat exist, and createWorker
	// has not been handed them, so neither the product's shutdown nor this harness's teardown can reach them. Before this
	// fix only `redis` was released: the refusal surfaced and the FILE hung (a mutant dropping podman's boot reaper
	// found it). The registry's close is pinned here; the queues' is this file ending at all.
	const { makeHostRegistry } = await import("../src/host-registry.mjs");
	let registryClosed = false;
	await assert.rejects(
		() =>
			runStart({
				env: { PI_BACKENDS: "podman", PI_WORKER_NAME: "refused-1", VALKEY_URL },
				jobUserIdentity: PODMAN_ID,
				makeAuth: async () => ({ mintToken: async () => "tok", selfId: 1, source: "gh" }),
				makeHost: () => fakeHost(),
				makeBackendRegistry: () => {
					throw new Error("registry refused this boot");
				},
				makeHostRegistry: (args) => {
					const real = makeHostRegistry(args);
					return {
						...real,
						close: async () => {
							registryClosed = true;
							await real.close();
						},
					};
				},
			}),
		/registry refused this boot/,
		"the refusal travels, not a teardown error",
	);
	assert.equal(registryClosed, true);
});

test("backend registry refusal settles both queue starts before closing and observes a failed-start disconnect", { skip }, async () => {
	const refusal = new Error("registry refused before the queues became ready");
	const failedStart = new Error("Connection is closed.");
	const queues = [];
	let bothWaiting;
	const waiting = new Promise((resolve) => { bothWaiting = resolve; });
	const events = [];
	const pending = runStart({
		env: { VALKEY_URL, PI_WORKER_NAME: "refused-before-queue-ready", PI_SWEEP_INTERVAL_HOURS: "0" },
		makeAuth: async () => ({ mintToken: async () => "tok", selfId: 1, source: "gh" }),
		makeHost: () => fakeHost(),
		makeBackendRegistry: () => { throw refusal; },
		durable: { makeRuntimeQueue: (_connection, options) => {
			const name = options?.name ?? "pi-jobs";
			let resolve, reject;
			const ready = new Promise((yes, no) => { resolve = yes; reject = no; });
			const queue = { name, resolve, reject,
				waitUntilReady: () => { events.push([name, "waiting"]); if (events.filter(([, phase]) => phase === "waiting").length === 2) bothWaiting(); return ready; },
				close: async () => { events.push([name, "close"]); },
				disconnect: async () => { events.push([name, "disconnect"]); await ready; },
			};
			queues.push(queue);
			return queue;
		} },
	});
	const rejected = assert.rejects(pending, (error) => error === refusal, "cleanup preserves the actual registry refusal");
	await waiting;
	assert.equal(queues.length, 2, "the shared and this host's queue each started");
	assert.deepEqual(events, [["pi-jobs", "waiting"], ["pi-jobs@refused-before-queue-ready", "waiting"]], "neither queue can close while its own start is pending");
	queues[0].resolve();
	queues[1].reject(failedStart);
	await rejected;
	await new Promise((resolve) => setImmediate(resolve));
	for (const queue of queues) assert.deepEqual(events.filter(([name]) => name === queue.name).map(([, phase]) => phase), ["waiting", "close", "disconnect"], "failed readiness still closes, and an async disconnect rejection cannot become unhandled");
});

test("the sandbox reaper holds a directory its OWN runtime reports open, whatever the worker blesses (#429 review)", { skip }, async () => {
	// THE REPRODUCTION, driven through the real wiring and the real `makeSandboxReaper` on a real retention root: a
	// worker blessing podman alone, a local run retained earlier and reopened under docker from a shell with no
	// PI_BACKENDS. Every directory here is past its window, so only the runtime answers keep one.
	const base = { makeAuth: async () => ({ mintToken: async () => "tok", selfId: 1, source: "gh" }), makeHost: () => fakeHost(), jobUserIdentity: PODMAN_ID, observationFs: PODMAN_FILES, readPodmanInfo: PODMAN_INFO({}), bootImage: { ok: true, capabilities: ["anyUid"] }, makeSandboxReaper: realSandboxReaper };
	const seed = (podmanStore) => {
		const root = tempDir("wired-sbx-");
		const old = "2020-01-01T00:00:00.000Z";
		for (const [id, backend] of [["d-live", "local"], ["d-idle", "local"], ["p-live", "podman"], ["p-idle", "podman"]]) {
			mkdirSync(join(root, id), { recursive: true });
			const store = backend === "podman" && podmanStore ? { podmanStore } : {};
			writeFileSync(join(root, id, "manifest.json"), JSON.stringify({ jobId: id, kind: "github", image: "pi-job:x", backend, ...store, workspace: join(root, id), createdAt: old, keepUntil: null }));
		}
		return root;
	};
	const left = (root) => ["d-live", "d-idle", "p-live", "p-idle"].filter((id) => { try { return readFileSync(join(root, id, "manifest.json")) && true; } catch { return false; } });
	const sweeper = () => async () => ({ swept: [], notes: [] });
	const run = async (backends, answers, { podmanStore, graphRoot = "/home/op/.local/share/containers/storage" } = {}) => {
		const root = seed(podmanStore);
		const asked = [];
		const { logs } = await runStart({
			...base,
			readPodmanInfo: PODMAN_INFO({ graphRoot }),
			env: { PI_BACKENDS: backends, PI_SANDBOX_DIR: root, PI_SANDBOX_RETENTION_HOURS: "1" },
			makeSandboxNetworkSweeper: sweeper,
			listRunningSandboxes: async ({ bin }) => {
				asked.push(bin);
				const a = answers[bin];
				if (a instanceof Error) throw a;
				return a;
			},
		});
		return { left: left(root), asked, skipped: logs.filter((l) => l.event === "sandbox_reaper_skipped").map(({ event, host, time, ...f }) => f) };
	};

	for (const backends of ["podman", "local", "local,podman"]) {
		// Both runtimes answer: each live directory is held by ITS runtime, and each idle one is swept.
		const both = await run(backends, { docker: ["d-live"], podman: ["p-live"] });
		assert.deepEqual(both.left, ["d-live", "p-live"], `${backends}: live kept, idle swept`);
		// Issue #446, gate round 1: and each run about to be deleted is asked of ITS runtime once more, right before the
		// rename (d-idle of docker, p-idle of podman), which is the wiring of the sweep's `isOpen`.
		assert.deepEqual(both.asked, ["docker", "podman", "docker", "podman"], `${backends}: each run's own runtime is asked, and asked again before a delete`);
		// Docker down (a stale CLI, no daemon): its runs are held, and podman's idle one is still swept.
		const dockerDown = await run(backends, { docker: new Error("Cannot connect to the Docker daemon"), podman: ["p-live"] });
		assert.deepEqual(dockerDown.left, ["d-live", "d-idle", "p-live"], `${backends}: docker down holds docker's runs only`);
		// And the worker's own log says which runtime held what (through start.mjs's own `log`).
		assert.deepEqual(dockerDown.skipped, [{ reason: "runtime-unanswered", runtime: "docker", held: 2 }], `${backends}: the hold is said`);
		// Podman absent: the reverse.
		const podmanGone = await run(backends, { docker: ["d-live"], podman: Object.assign(new Error("spawn podman ENOENT"), { code: "ENOENT" }) });
		assert.deepEqual(podmanGone.left, ["d-live", "p-live", "p-idle"], `${backends}: podman absent holds podman's runs only`);
		// A podman run whose recorded store is not this worker's podman store: held and said (review round 2, measured:
		// that podman's `ps` answers empty for another store), while the one in the same store sweeps as usual.
		const moved = await run(backends, { docker: ["d-live"], podman: [] }, { podmanStore: "/home/op/.local/share/containers/storage", graphRoot: "/home/other/.local/share/containers/storage" });
		assert.deepEqual(moved.left, ["d-live", "p-live", "p-idle"], `${backends}: another store holds the podman runs`);
		assert.deepEqual(moved.skipped.map((f) => f.reason), ["podman-store-mismatch", "podman-store-mismatch"]);
		const same = await run(backends, { docker: ["d-live"], podman: ["p-live"] }, { podmanStore: "/home/op/.local/share/containers/storage" });
		assert.deepEqual(same.left, ["d-live", "p-live"], `${backends}: the same store sweeps as before`);
	}
});

test("the sandbox network sweep visits each runtime present, built through the seam (#429)", { skip }, async () => {
	const base = { makeAuth: async () => ({ mintToken: async () => "tok", selfId: 1, source: "gh" }), makeHost: () => fakeHost(), jobUserIdentity: PODMAN_ID, observationFs: PODMAN_FILES, readPodmanInfo: PODMAN_INFO({}), bootImage: { ok: true, capabilities: ["anyUid"] } };
	const factory = (made) => (opts) => {
		made.push(opts?.bin);
		return async () => ({ swept: [{ network: `pi-sandbox-${opts?.bin}-net`, detached: [] }], notes: [] });
	};
	const sweepOf = async (backends) => {
		const made = [];
		let args;
		await runStart({ ...base, env: { PI_BACKENDS: backends, PI_SANDBOX_DIR: tempDir("net-sbx-") }, makeSandboxNetworkSweeper: factory(made), makeSandboxReaper: (a) => ((args = a), async () => {}) });
		const swept = (await args.sweepNetworks({})).swept.map((s) => s.network);
		return { made, swept };
	};
	assert.deepEqual(await sweepOf("podman"), { made: ["podman"], swept: ["pi-sandbox-podman-net"] });
	assert.deepEqual(await sweepOf("local,podman"), { made: ["docker", "podman"], swept: ["pi-sandbox-docker-net", "pi-sandbox-podman-net"] });
	assert.deepEqual(await sweepOf("local"), { made: ["docker"], swept: ["pi-sandbox-docker-net"] });
	// The configured proxy reaches every sweeper (issue #452 gate round 1): the sweep detaches a STOPPED one by that name.
	const proxies = [];
	let args;
	await runStart({ ...base, env: { PI_BACKENDS: "local,podman", PI_EGRESS_PROXY: "my-proxy", PI_SANDBOX_DIR: tempDir("net-sbx-") }, makeSandboxNetworkSweeper: (opts) => (proxies.push(opts?.proxy), async () => ({ swept: [], notes: [] })), makeSandboxReaper: (a) => ((args = a), async () => {}) });
	await args.sweepNetworks({});
	assert.deepEqual(proxies, ["my-proxy", "my-proxy"]);
});

test("one count of the worker's job containers reaches the sandbox sweep and every venue's run function (issue #1023)", { skip }, async () => {
	// The sweep waits for a starting job container and takes small passes beside a running one, by a count every run
	// reports through. A venue built without it would start containers the sweep reads as nothing starting, so every
	// venue this boot blesses must be handed the SAME object the sweep reads.
	const { sandboxReaperCalls, runContainerCalls, podmanBackendCalls, openshellBackendCalls } = await runStart({
		env: { PI_BACKENDS: "local,podman,openshell,openshell-bind", PI_OPENSHELL_GATEWAY: "lab", PI_JOB_IMAGE: "pi-job:ci", PI_SANDBOX_DIR: tempDir("count-sbx-") },
		makeAuth: async () => ({ mintToken: async () => "tok", selfId: 1, source: "gh" }),
		makeHost: () => fakeHost(),
		jobUserIdentity: PODMAN_ID,
		observationFs: PODMAN_FILES,
		readPodmanInfo: PODMAN_INFO({}),
		bootImage: { ok: true, capabilities: ["anyUid"] },
	});
	assert.equal(sandboxReaperCalls.length, 1);
	const count = sandboxReaperCalls[0].activity;
	for (const fn of ["enter", "starting", "running"]) assert.equal(typeof count?.[fn], "function", `the sweep is handed a count with ${fn}()`);
	assert.deepEqual([count.starting(), count.running()], [0, 0], "which counts nothing at the boot pass");
	assert.equal(runContainerCalls.length, 1);
	assert.equal(runContainerCalls[0].containerActivity, count, "local's run function");
	assert.equal(podmanBackendCalls.length, 1);
	assert.equal(podmanBackendCalls[0].containerActivity, count, "podman's bundle");
	assert.deepEqual(openshellBackendCalls.map((o) => o.mode), ["copy", "bind"]);
	for (const opts of openshellBackendCalls) assert.equal(opts.containerActivity, count, `openshell's ${opts.mode} bundle`);
	// What a run reports there is what the sweep reads.
	const run = count.enter();
	assert.deepEqual([sandboxReaperCalls[0].activity.starting(), sandboxReaperCalls[0].activity.running()], [1, 0]);
	run.ended();
});

// Issue #458 (PR #463 round 2): on Podman 4.x with egress armed, the keeper is read ONCE at boot through the bundle's own
// egress preflight, and a keeper that does not hold is said as its own event with the WHOLE sentence, since a
// deployment that upgraded without re-running `service install` would otherwise learn it only from retried jobs. Never
// a refusal: the per-job preflight is the gate.
test("a podman worker says at boot, whole, that its rootless network keeper does not hold (#458)", { skip }, async () => {
	const SENTENCE = `the rootless network keeper pi-dispatch-netns-keeper is not under this account's Podman, and on Podman 4.9.3 ... To fix it, start it as the worker's account: ${"x".repeat(200)}`;
	const withPreflight = (answer, seen) => (opts) => ({ ...realPodmanBackend({ ...opts, spawnFn: () => { throw new Error("no spawn"); } }), egressPreflight: async () => (seen.push("egress"), answer) });
	const seen = [];
	const { logs } = await runStart({ env: { PI_BACKENDS: "podman" }, makeAuth: async () => ({ mintToken: async () => "tok", selfId: 1, source: "gh" }), makeHost: () => fakeHost(), jobUserIdentity: PODMAN_ID, makePodmanBackend: withPreflight({ unavailable: "pi-dispatch-egress-proxy", keeper: SENTENCE }, seen) });
	assert.equal(logs.find((l) => l.event === "netns_keeper_not_holding_at_boot")?.reason, SENTENCE, "the whole sentence, never cut");
	// PR #463 round 3: the boot line takes the preflight's own no-job sentence where it gives one.
	const bootSeen = [];
	const AT_BOOT = "the rootless network keeper pi-dispatch-netns-keeper is exited, so every egress job is retried rather than started until this is fixed";
	const withBoot = await runStart({ env: { PI_BACKENDS: "podman" }, makeAuth: async () => ({ mintToken: async () => "tok", selfId: 1, source: "gh" }), makeHost: () => fakeHost(), jobUserIdentity: PODMAN_ID, makePodmanBackend: withPreflight({ unavailable: "pi-dispatch-egress-proxy", keeper: `${SENTENCE} so this job is retried`, keeperAtBoot: AT_BOOT }, bootSeen) });
	assert.equal(withBoot.logs.find((l) => l.event === "netns_keeper_not_holding_at_boot")?.reason, AT_BOOT);
	assert.equal(seen.length, 1, "read once at boot");
	const heldSeen = [];
	const held = await runStart({ env: { PI_BACKENDS: "podman" }, makeAuth: async () => ({ mintToken: async () => "tok", selfId: 1, source: "gh" }), makeHost: () => fakeHost(), jobUserIdentity: PODMAN_ID, makePodmanBackend: withPreflight({ ok: true }, heldSeen) });
	assert.ok(!held.logs.some((l) => l.event === "netns_keeper_not_holding_at_boot"));
	const offSeen = [];
	const off = await runStart({ env: { PI_BACKENDS: "podman", PI_EGRESS: "0" }, makeAuth: async () => ({ mintToken: async () => "tok", selfId: 1, source: "gh" }), makeHost: () => fakeHost(), jobUserIdentity: PODMAN_ID, makePodmanBackend: withPreflight({ unavailable: "x", keeper: SENTENCE }, offSeen) });
	assert.equal(offSeen.length, 0, "egress off: nothing is read");
	assert.ok(!off.logs.some((l) => l.event === "netns_keeper_not_holding_at_boot"));
});

// Issue #458 (PR #463 round 2): a job that ran out of retries on the podman venue's rootless network keeper gets a
// terminal comment that names the keeper, keyed by the error's fixed reason token (never its message, which a host read
// produced), and the whole sentence is logged beside the cut `job_failed` line. Any other reason keeps the one sentence.
test("a TERMINAL netns-keeper-not-holding failure comments the keeper's fixed sentence and logs the reason whole (#458)", { skip }, async () => {
	const posted = [];
	const host = fakeHost({ postStatusComment: async (_job, _target, text) => void posted.push(text) });
	const { handlers } = await runStart({ makeAuth: async () => ({ mintToken: async () => "tok", selfId: 1, source: "gh" }), makeHost: () => host });
	const SENTENCE = `the rootless network keeper pi-dispatch-netns-keeper is not under this account's Podman ${"y".repeat(300)}`;
	const err = Object.assign(new Error(SENTENCE), { reason: "netns-keeper-not-holding" });
	const from = bootLines.length;
	handlers.failed({ id: "k1", data: { kind: "github", repo: "o/r", target: { type: "issue", number: 7 } }, attemptsMade: 2, finishedOn: 123 }, err);
	await settleListeners();
	assert.equal(posted.length, 1);
	// Neutral on the cause (PR #463 round 3): a keeper not running and a proxy to restart after it both land here.
	assert.equal(posted[0], "Failed before it started: this worker's rootless Podman egress proxy did not pass its pre-start check (its rootless network keeper, pi-dispatch-netns-keeper), so the job was retried and never run. Nothing was spent. Ask the operator to run `pi-dispatch doctor` on the worker for the exact fix.");
	assert.ok(!posted[0].includes("yyy"), "never the error's own words");
	const lines = parseLines(bootLines.slice(from));
	assert.equal(lines.find((l) => l.event === "job_failed")?.reason.length, 120, "the existing line stays cut");
	assert.equal(lines.find((l) => l.event === "job_failed_netns_keeper")?.reason, SENTENCE, "the whole sentence, beside it");
	// A retried attempt of the same: the whole sentence is logged, and nothing is posted.
	posted.length = 0;
	handlers.failed({ id: "k2", data: { kind: "github", repo: "o/r" }, attemptsMade: 1 }, err);
	await settleListeners();
	assert.deepEqual(posted, []);
});

// Issue #476: a keeper whose only fault is its age is waited out at boot, once and bounded, then judged again. The
// measured joint start read it at 0.5 to 0.8 s and warned every time; a keeper that passes after the wait is not said.
test("a podman worker waits out a young keeper at boot, once and bounded, and warns only if it still does not hold (#476)", { skip }, async () => {
	const boot = async (answers) => {
		const reads = [];
		const slept = [];
		const withPreflight = (opts) => ({ ...realPodmanBackend({ ...opts, spawnFn: () => { throw new Error("no spawn"); } }), egressPreflight: async () => answers[Math.min(reads.push("egress") - 1, answers.length - 1)] });
		const { logs } = await runStart({ env: { PI_BACKENDS: "podman" }, makeAuth: async () => ({ mintToken: async () => "tok", selfId: 1, source: "gh" }), makeHost: () => fakeHost(), jobUserIdentity: PODMAN_ID, makePodmanBackend: withPreflight, sleep: async (ms) => void slept.push(ms) });
		return { reads: reads.length, slept, warned: logs.filter((l) => l.event === "netns_keeper_not_holding_at_boot").map((l) => l.reason), waited: logs.filter((l) => l.event === "netns_keeper_young_at_boot").map((l) => [l.keeperAgeMs, l.waitMs]) };
	};
	const YOUNG = { unavailable: "pi-dispatch-egress-proxy", keeper: "k", keeperAtBoot: "the rootless network keeper pi-dispatch-netns-keeper has been running for only 0.6 s", young: { startedMs: 1, ageMs: 600, waitMs: 3_400 } };
	assert.deepEqual(await boot([YOUNG, { ok: true }]), { reads: 2, slept: [3_400], warned: [], waited: [[600, 3_400]] }, "young, then holds: no warning, the wait said as information");
	assert.deepEqual(await boot([YOUNG, YOUNG]), { reads: 2, slept: [3_400], warned: [YOUNG.keeperAtBoot], waited: [[600, 3_400]] }, "still young after the wait (it restarted): said, once");
	const GONE = { unavailable: "pi-dispatch-egress-proxy", keeper: "k", keeperAtBoot: "the rootless network keeper pi-dispatch-netns-keeper is not under this account's Podman" };
	assert.deepEqual(await boot([GONE]), { reads: 1, slept: [], warned: [GONE.keeperAtBoot], waited: [] }, "not young: said at once, no wait");
	assert.deepEqual(await boot([{ ...YOUNG, young: { ...YOUNG.young, waitMs: 60_000 } }, { ok: true }]), { reads: 2, slept: [4_000], warned: [], waited: [[600, 4_000]] }, "the wait is capped at the minimum age plus the margin");
});

test("a TERMINAL netns-keeper-crash-loop failure comments its own fixed sentence and logs the reason whole (#476)", { skip }, async () => {
	const posted = [];
	const host = fakeHost({ postStatusComment: async (_job, _target, text) => void posted.push(text) });
	const { handlers } = await runStart({ makeAuth: async () => ({ mintToken: async () => "tok", selfId: 1, source: "gh" }), makeHost: () => host });
	const SENTENCE = `the rootless network keeper pi-dispatch-netns-keeper keeps restarting (a crash loop): ${"z".repeat(300)}`;
	const from = bootLines.length;
	handlers.failed({ id: "c1", data: { kind: "github", repo: "o/r", target: { type: "issue", number: 7 } }, attemptsMade: 2, finishedOn: 123 }, Object.assign(new Error(SENTENCE), { reason: "netns-keeper-crash-loop" }));
	await settleListeners();
	assert.deepEqual(posted, ["Failed before it started: this worker's rootless network keeper (pi-dispatch-netns-keeper), which its Podman egress proxy needs, kept restarting while the job waited for it, so the job was retried and never run. Nothing was spent. Ask the operator to run `pi-dispatch doctor` on the worker and read the keeper's log (`journalctl --user -u pi-dispatch-netns-keeper.service`)."]);
	assert.equal(parseLines(bootLines.slice(from)).find((l) => l.event === "job_failed_netns_keeper")?.reason, SENTENCE, "the whole sentence, beside the cut line");
});

test("a hold on podman.service's restart that ran out comments its own fixed sentence, never the error's words (#448)", { skip }, async () => {
	const posted = [];
	const host = fakeHost({ postStatusComment: async (_job, _target, text) => void posted.push(text) });
	const { handlers } = await runStart({ makeAuth: async () => ({ mintToken: async () => "tok", selfId: 1, source: "gh" }), makeHost: () => host });
	const err = Object.assign(new Error("held 60 min for rootful Podman's service to restart, and it did not: /etc/containers/containers.conf.d/zz.conf was removed"), { reason: "podman-service-restart-hold-expired" });
	handlers.failed({ id: "h1", data: { kind: "github", repo: "o/r", target: { type: "issue", number: 7 } }, attemptsMade: 0, finishedOn: 123 }, err);
	await settleListeners();
	assert.deepEqual(posted, ["Failed before it started: rootful Podman's service on this worker kept running with a containers.conf older than its files (or a file's change time stayed ahead of the host's clock) for an hour, so the job was held and never run. Nothing was spent. Ask the operator to restart it while no local job runs (`sudo systemctl restart podman.service`), then run the job again."]);
	assert.ok(!posted[0].includes("/etc"), "no host path in a forge comment");
});

test("local's job teardown uses the runtime THAT job was admitted on, recorded per job, even after the endpoint's answer changes mid-job (#452 gate round 5)", { skip }, async () => {
	const { runContainerCalls, captured } = await runStart({ makeAuth: async () => ({ mintToken: async () => "tok", selfId: 1, source: "gh" }), makeHost: () => fakeHost() });
	const opts = runContainerCalls[0];
	const endpoint = { local: true, context: "default", endpoint: "unix:///test.sock", reason: null, transient: false };
	const admittedOn = (daemonFacts) => ({ ok: true, endpoint, jobUser: { decision: { mode: "image", user: null, cause: "desktop-platform", reason: null }, socket: null, facts: daemonFacts, daemon: { answered: true, facts: daemonFacts } } });
	const engine = { shape: "docker", podman: false, rootless: false, serverVersion: "27.4.0" };
	const podman49 = { shape: "docker", podman: true, rootless: true, serverVersion: "4.9.3" };
	// Job A admitted on Docker Engine; then `docker context use` moves the endpoint, and job B is admitted on a rootless
	// Podman 4.9 behind it, which is now the resolver's cached answer. A's teardown must still be judged as A's.
	await captured.deps.jobUserPreflight({ id: "a", kind: "local" }, { capabilities: [], observed: admittedOn(engine) });
	await captured.deps.jobUserPreflight({ id: "b", kind: "local" }, { capabilities: [], observed: admittedOn(podman49) });
	assert.deepEqual(opts.teardownRuntime({ id: "a" }), { podman: false, rootless: false, version: "27.4.0" });
	assert.deepEqual(opts.teardownRuntime({ id: "b" }), { podman: true, rootless: true, version: "4.9.3" });
	assert.equal(opts.teardownRuntime({ id: "a" }), undefined, "taken once, then forgotten: a second teardown reads for itself");
	assert.equal(opts.teardownRuntime({ id: "never-admitted" }), undefined);
	// The worker's own log, not the default no-op: a refused teardown is said on the worker's stream.
	assert.equal(typeof opts.log, "function");
	assert.notEqual(opts.log.toString(), "() => {}");
});

test("boot makes the jobs dir this account's before it builds anything, and another account's refuses boot as a configError (#464)", { skip }, async () => {
	const asked = [];
	const order = [];
	await runStart({ env: { PI_JOBS_DIR: "/srv/pd-jobs" }, order, ensureJobsDir: (dir, opts) => asked.push([dir, opts.env.PI_JOBS_DIR]) });
	assert.deepEqual(asked, [["/srv/pd-jobs", "/srv/pd-jobs"], ["/srv/pd-jobs", "/srv/pd-jobs"]], "once at boot, before anything is built, and once by the job preparer it hands the worker, both against the boot's own env");
	const refusal = Object.assign(new Error("/tmp/pi-dispatch-501 is owned by uid 1270, not by this account (uid 501)"), { piDispatchConfig: true });
	const refusedOrder = [];
	await assert.rejects(
		runStart({ order: refusedOrder, ensureJobsDir: () => {
			throw refusal;
		} }),
		(err) => err === refusal,
	);
	assert.deepEqual(refusedOrder, [], "no worker was created, nothing was connected");
});

// Gate round 1: an explicit PI_SANDBOX_DIR another account owned (0777) was used, and that account swapped a retained
// workspace for its own. Refused at boot like the jobs dir, before anything is built.
test("boot asks the sandbox dir's owner too, and another account's refuses boot as a configError before anything is built (#464)", { skip }, async () => {
	const asked = [];
	await runStart({ env: { PI_SANDBOX_DIR: "/srv/pd-sb" }, ensureJobsDir: () => {}, ensureSandboxDir: (dir, opts) => asked.push([dir, opts.env.PI_SANDBOX_DIR]) });
	assert.deepEqual(asked, [["/srv/pd-sb", "/srv/pd-sb"]]);
	const refusal = Object.assign(new Error("the sandbox dir /srv/pd-sb is owned by uid 1270"), { piDispatchConfig: true });
	const order = [];
	await assert.rejects(runStart({ order, env: { PI_SANDBOX_DIR: "/srv/pd-sb" }, ensureJobsDir: () => {}, ensureSandboxDir: () => {
		throw refusal;
	} }), (err) => err === refusal);
	assert.deepEqual(order, [], "no worker was created");
});

// Gate round 2: the owner rule runs where the connection is made. A VALKEY_URL edited after install refused it, a
// 0.0.0.0 URL, or a ::1 squat after install each reached another account's queue through an unjudged worker.
test("boot judges VALKEY_URL's owner before any Valkey contact, refuses as a configError, and every client connects to the pinned address (#464)", { skip }, async () => {
	const asked = [];
	const refusal = Object.assign(new Error("the Valkey VALKEY_URL reaches is refused: 127.0.0.1:6379 is held by op2 (uid 1235)"), { piDispatchConfig: true });
	const order = [];
	await assert.rejects(
		runStart({ order, env: { PI_BACKENDS: "podman" }, judgeValkey: async (args) => {
			asked.push([args.url, args.venues]);
			throw refusal;
		} }),
		(err) => err === refusal,
	);
	assert.deepEqual(order, [], "no worker was created, nothing was connected");
	assert.deepEqual(asked[0][1], { localUsed: false, podmanUsed: true, openshellUsed: false }, "judged for the venues the deployment blesses");
	// Issue #707 (review round 2 of #715): an openshell venue on Podman reaches the rule, which then refuses root's listener.
	const openshellAsked = [];
	await assert.rejects(runStart({ order: [], env: { PI_BACKENDS: "openshell", PI_OPENSHELL_ENGINE: "podman" }, judgeValkey: async (args) => {
		openshellAsked.push(args);
		throw refusal;
	} }), (err) => err === refusal);
	assert.deepEqual(openshellAsked[0].venues, { localUsed: false, podmanUsed: false, openshellUsed: true });
	assert.equal(openshellAsked[0].env.PI_OPENSHELL_ENGINE, "podman");
	const { openshellSetupOf } = await import("../src/backends.mjs");
	assert.equal(openshellSetupOf(openshellAsked[0].venues, openshellAsked[0].env).valkeyEngine, "podman", "so resolveWorkerValkey refuses root there");
	// Pinned: the worker's clients use the judged literal, not VALKEY_URL's name. VALKEY_URL here names a host that does not
	// resolve, so the boot can only succeed if every client took the pinned URL instead.
	const pinnedUrl = process.env.VALKEY_TEST_URL;
	const r = await runStart({ env: { VALKEY_URL: "redis://valkey-name-never-resolves.invalid:1" }, judgeValkey: async () => ({ url: pinnedUrl, servername: null, pinned: { address: "127.0.0.1", port: 6399, heldBy: "this account" }, notes: ["another account also listens on [::1]:6399"] }) });
	assert.equal(r.captured.connection.host, new URL(pinnedUrl).hostname, "BullMQ's worker connection");
	const { makeRedisClient } = await import("../src/connection.mjs");
	const inventoryProbe = makeRedisClient(pinnedUrl);
	try {
		assert.equal(await inventoryProbe.get(sandboxInventoryKey(r.captured.name)), null, "fixture cleanup used the judged server despite the unresolvable ambient URL");
		assert.equal(await inventoryProbe.sismember(SANDBOX_INVENTORY_HOSTS, r.captured.name), 0);
	} finally { await inventoryProbe.quit(); }
	assert.ok(r.logs.some((l) => l.event === "valkey_pinned" && l.address === "127.0.0.1" && l.heldBy === "this account"), JSON.stringify(r.logs.slice(0, 5)));
	assert.ok(r.logs.some((l) => l.event === "valkey_note" && /\[::1\]:6399/.test(l.note)));
	// The boot line carries the pinned address beside the URL as written (gate round 2 follow-up).
	const started = r.logs.find((l) => l.event === "worker_started");
	assert.deepEqual([started.valkey, started.valkeyPinned], ["redis://valkey-name-never-resolves.invalid:1", "127.0.0.1:6399"]);
});

// Issue #468: the boot says whether this worker sends a Valkey password, and never the password; and a worker that has
// one still runs against a Valkey that has none (an older deployment mid-upgrade): ioredis takes the server's "no password
// configured" answer as a warning.
test("boot logs whether it sends a Valkey password, never the value, and one it sends to a Valkey without a password still works (#468)", { skip }, async () => {
	const pinnedUrl = process.env.VALKEY_TEST_URL;
	const judged = async () => ({ url: pinnedUrl, servername: null, pinned: { address: "127.0.0.1", port: 6399, heldBy: "this account" }, notes: [] });
	const none = await runStart({ env: {}, judgeValkey: judged });
	const line = none.logs.find((l) => l.event === "valkey_password");
	assert.deepEqual(Object.keys(line).sort(), ["event", "host", "set", "time"], "whether one is set, and nothing else");
	assert.equal(line.set, false);
	const pw = "c0ffee00".repeat(8);
	const withPw = await runStart({ env: { VALKEY_PASSWORD: pw }, judgeValkey: judged });
	assert.equal(withPw.logs.find((l) => l.event === "valkey_password").set, true);
	assert.ok(withPw.logs.some((l) => l.event === "worker_started"), "booted against a Valkey that has no password");
	assert.ok(!JSON.stringify(withPw.logs).includes(pw), "the password is in no log line");
});

test("boot secures the account root for the two durable stores too, and a refusal there stops it before anything is built (#464)", { skip }, async () => {
	const asked = [];
	await runStart({ env: { PI_LOGS_DIR: "/t/pi-dispatch-501/logs", PI_SETTINGS_FILE: "/t/pi-dispatch-501/settings.json" }, ensureJobsDir: () => {}, ensureUnderAccountRoot: (p) => asked.push(p) });
	assert.deepEqual(asked, ["/t/pi-dispatch-501/logs", "/t/pi-dispatch-501"], "the run history and the overlay's directory");
	const refusal = Object.assign(new Error("/t/pi-dispatch-501 is owned by uid 1270"), { piDispatchConfig: true });
	const order = [];
	await assert.rejects(runStart({ order, ensureJobsDir: () => {}, ensureUnderAccountRoot: () => {
		throw refusal;
	} }), (err) => err === refusal);
	assert.deepEqual(order, [], "no worker was created");
});

// --- issue #448: rootful Podman's containers.conf keys that reach a `local` job ---------------------------------------

/** The real docker CLI against rootful Podman's compat API on this host: Docker's shape, Podman's licence. */
const ROOTFUL_FACTS = DOCKER_FACTS({ podman: true, bounds: null, os: "fedora" });
const rootfulHost = (files, errors = {}) => ({
	statSync: (p) => {
		if (errors[p]) throw Object.assign(new Error(errors[p]), { code: errors[p] });
		if (files[p] === undefined) throw enoent(p);
		return { size: Buffer.byteLength(files[p]), ctimeMs: 1_000 };
	},
	readFileSync: (p) => {
		if (errors[p]) throw Object.assign(new Error(errors[p]), { code: errors[p] });
		if (files[p] === undefined) throw enoent(p);
		return files[p];
	},
	readdirSync: (p) => {
		if (errors[p]) throw Object.assign(new Error(errors[p]), { code: errors[p] });
		throw enoent(p);
	},
});
const ROOTFUL_AUTH = { makeAuth: async () => ({ mintToken: async () => "tok", selfId: 1, source: "gh" }), makeHost: () => fakeHost() };

test("a local default on rootful Podman whose containers.conf sets a refused key refuses to BOOT, tagged, before anything is built (#448)", { skip }, async () => {
	for (const [key, text] of [
		["annotations", '[containers]\nannotations = ["run.oci.keep_original_groups=1"]\n'],
		["env", '[containers]\nenv = ["PD_X=1"]\n'],
		["helper_binaries_dir", '[engine]\nhelper_binaries_dir = ["/opt/hb"]\n'],
	]) {
		const order = [];
		const makeAuth = async () => (order.push("makeAuth"), { mintToken: async () => "tok", selfId: 1, source: "gh" });
		await assert.rejects(
			() => runStart({ readDaemonFacts: ROOTFUL_FACTS, jobUserIdentity: LINUX_ID(1234), observationFs: rootfulHost({ "/etc/containers/containers.conf": text }), order, makeAuth, makeHost: () => fakeHost() }),
			(err) => err.piDispatchConfig === true && err.message.startsWith(`Refused: /etc/containers/containers.conf sets ${key}, which `) && /sudo systemctl restart podman\.service/.test(err.message) && /\(issue #448\)\.$/.test(err.message),
			key,
		);
		assert.deepEqual(order, [], `${key}: before forge auth and the worker`);
	}
	// Measured inert on this route: not refused, the worker boots.
	for (const text of ['[network]\npasta_options = ["--map-gw"]\n', '[engine]\nnetwork_cmd_options = ["allow_host_loopback=true"]\n', '[engine]\nnetwork_cmd_path = "/opt/slirp"\n']) {
		const { logs } = await runStart({ readDaemonFacts: ROOTFUL_FACTS, jobUserIdentity: LINUX_ID(1234), observationFs: rootfulHost({ "/etc/containers/containers.conf": text }), ...ROOTFUL_AUTH });
		assert.ok(logs.some((l) => l.event === "worker_started"), text);
	}
	// The running service older than its conf is the same refusal with the restart as its fix.
	const running = RUNNING_PODMAN_SERVICE(500);
	await assert.rejects(
		() => runStart({ readDaemonFacts: ROOTFUL_FACTS, jobUserIdentity: LINUX_ID(1234), observationFs: rootfulHost({ "/etc/containers/containers.conf": "[containers]\n" }), readPodmanService: running, ...ROOTFUL_AUTH }),
		// Gate round 1 of PR #473: it heals by itself (the service restarts or idles out), so exit 1, never a tagged exit 2.
		(err) => err.piDispatchConfig !== true && err.message.startsWith("Not run yet: /etc/containers/containers.conf changed after the running podman.service started"),
	);
	// A read that failed for a moment is the supervisor's retry (untagged), never exit 2.
	await assert.rejects(
		() => runStart({ readDaemonFacts: ROOTFUL_FACTS, jobUserIdentity: LINUX_ID(1234), observationFs: rootfulHost({}, { "/etc/containers/containers.conf": "EMFILE" }), ...ROOTFUL_AUTH }),
		(err) => err.piDispatchConfig !== true && err.message.startsWith("Not read yet: /etc/containers/containers.conf could not be read (EMFILE)"),
	);
	// The identity refusal names its fix first.
	await assert.rejects(
		() => runStart({ readDaemonFacts: ROOTFUL_FACTS, jobUserIdentity: LINUX_ID(0), observationFs: rootfulHost({ "/etc/containers/containers.conf": "env = []\n" }), ...ROOTFUL_AUTH }),
		(err) => err.piDispatchConfig === true && /the worker runs as root/.test(err.message) && !/sets env/.test(err.message),
	);
});

test("rootful Podman merely blessed: the worker boots, and each local job is refused pre-spend as podman-conf-widens-job, rootful (#448)", { skip }, async () => {
	// Root's own conf, which the rootless podman venue's account does not read, so only local's check sees it.
	const files = rootfulHost({ "/home/pdjob/.config/containers/mounts.conf": "", [PODMAN_USER_MANAGER]: "cpuset cpu io memory pids\n", "/root/.config/containers/containers.conf": '[containers]\nenv = ["PD_X=rootuser"]\n' });
	const { logs, captured } = await runStart({ env: { PI_BACKENDS: "podman,local" }, readPodmanInfo: PODMAN_INFO(), readDaemonFacts: ROOTFUL_FACTS, jobUserIdentity: PODMAN_ID, observationFs: files, ...ROOTFUL_AUTH });
	assert.ok(logs.some((l) => l.event === "worker_started"));
	const observed = await captured.deps.observationPreflight({ id: "j1", kind: "local", backend: "local" });
	assert.deepEqual([observed.ok, observed.podmanConfRefused?.reason, observed.podmanConfRefused?.key, observed.podmanConfRefused?.rootful], [true, "podman-conf-widens-job", "env", true]);
	assert.match(observed.podmanConfRefused.message, /^Refused: \/root\/\.config\/containers\/containers\.conf sets env, which /);
	// The podman venue's own jobs are not judged by it.
	const podmanJob = await captured.deps.observationPreflight({ id: "j2", kind: "local", backend: "podman" });
	assert.equal(podmanJob.podmanConfRefused, undefined);
});

test("what the worker cannot read of rootful Podman's chain is logged by name at boot and never refused (#448)", { skip }, async () => {
	const errors = { "/root/.config/containers/containers.conf": "EACCES", "/root/.config/containers/containers.conf.d": "EACCES" };
	const files = rootfulHost({}, errors);
	const { logs, captured } = await runStart({ readDaemonFacts: ROOTFUL_FACTS, jobUserIdentity: LINUX_ID(1234), observationFs: files, ...ROOTFUL_AUTH });
	assert.ok(logs.some((l) => l.event === "worker_started"));
	const said = logs.filter((l) => l.event === "local_podman_conf_unread");
	assert.deepEqual(said.map((l) => l.unread), ["/root/.config/containers/containers.conf (EACCES), /root/.config/containers/containers.conf.d (EACCES)"]);
	// Per job: never refused on it, and said again only when the list changes (the log after boot is read off the stream).
	const before = bootLines.length;
	for (const id of ["j1", "j2"]) assert.equal((await captured.deps.observationPreflight({ id, kind: "local" })).podmanConfRefused, undefined);
	assert.deepEqual(parseLines(bootLines.slice(before)).filter((l) => l.event === "local_podman_conf_unread"), [], "not said per job while it does not change");
	delete errors["/root/.config/containers/containers.conf.d"];
	await captured.deps.observationPreflight({ id: "j3", kind: "local" });
	assert.deepEqual(parseLines(bootLines.slice(before)).filter((l) => l.event === "local_podman_conf_unread").map((l) => l.unread), ["/root/.config/containers/containers.conf (EACCES)"], "said again once it changes");
});

test("Docker, a remote endpoint and rootless Podman read no rootful file and never ask systemctl: byte-unchanged (#448)", { skip }, async () => {
	const asked = [];
	const readPodmanService = async () => (asked.push("systemctl"), { read: true, loaded: true, running: true, startedAtMs: 0, environment: {}, environmentFiles: [], unitPaths: [] });
	const reads = [];
	const loud = { statSync: (p) => (reads.push(p), NO_HOST_FILES.statSync(p)), readFileSync: (p) => (reads.push(p), NO_HOST_FILES.readFileSync(p)), readdirSync: (p) => (reads.push(p), NO_HOST_FILES.readdirSync(p)) };
	for (const [label, over] of [
		["docker", { readDaemonFacts: DOCKER_FACTS() }],
		["remote rootful Podman", { readDaemonFacts: ROOTFUL_FACTS, resolveDockerEndpoint: async () => ({ local: false, context: "far", endpoint: "tcp://10.0.0.9:2376", reason: null, transient: false }) }],
		["rootless Podman", { readDaemonFacts: DOCKER_FACTS({ podman: true, bounds: null, rootless: true }), env: { PI_BACKENDS: "podman,local" }, readPodmanInfo: PODMAN_INFO(), jobUserIdentity: PODMAN_ID }],
	]) {
		asked.length = 0;
		reads.length = 0;
		const { logs, captured } = await runStart({ jobUserIdentity: LINUX_ID(1234), observationFs: loud, readPodmanService, ...ROOTFUL_AUTH, ...over });
		assert.ok(logs.some((l) => l.event === "worker_started"), label);
		const observed = await captured.deps.observationPreflight({ id: "j1", kind: "local", backend: "local" });
		assert.equal(observed.podmanConfRefused, undefined, label);
		assert.deepEqual(asked, [], `${label}: systemctl is never asked`);
		assert.ok(!reads.some((p) => p.startsWith("/root/") || p === "/etc/passwd"), `${label}: ${reads.join(" ")}`);
		assert.ok(!logs.some((l) => l.event === "local_podman_conf_unread"), label);
	}
});

test("podman.service is read once per boot and once per job, and that one answer judges both mountSet and the refusal (#448)", { skip }, async () => {
	let reads = 0;
	// Running since t=500; /etc/containers/containers.conf changed at t=1000 (rootfulHost's change time): stale.
	const readPodmanService = async () => (reads++, await RUNNING_PODMAN_SERVICE(500)());
	const files = rootfulHost({ "/etc/containers/mounts.conf": "", "/etc/containers/containers.conf": "" });
	const { logs, captured } = await runStart({ env: { PI_BACKENDS: "podman,local" }, readPodmanInfo: PODMAN_INFO(), readDaemonFacts: ROOTFUL_FACTS, jobUserIdentity: PODMAN_ID, observationFs: files, readPodmanService, ...ROOTFUL_AUTH });
	assert.ok(logs.some((l) => l.event === "worker_started"));
	assert.equal(reads, 1, "one read at boot");
	assert.equal(logs.find((l) => l.event === "worker_started").runtimeAddsNoMounts, false, "the stale service withholds mountSet at boot");
	const before = bootLines.length;
	const observed = await captured.deps.observationPreflight({ id: "j1", kind: "local", backend: "local" });
	assert.equal(reads, 2, "one read per job");
	assert.deepEqual([observed.podmanConfRefused?.restart, observed.podmanConfRefused?.rootful], [true, true]);
	assert.equal(parseLines(bootLines.slice(before)).find((l) => l.event === "runtime_observed"), undefined, "and per job, the same answer, so nothing changed to say");
});

test("per job, the two rootful checks read each host path once, and the next job reads it afresh (#448)", { skip }, async () => {
	// Gate round 3 of PR #473: with 1000 drop-ins each path was stat-ed about eight times a job (onceFs, one per job).
	const counts = new Map();
	const base = rootfulHost({ "/etc/containers/mounts.conf": "", "/etc/containers/containers.conf": "[containers]\n" });
	const counted = (name) => (...args) => (counts.set(`${name} ${args[0]}`, (counts.get(`${name} ${args[0]}`) ?? 0) + 1), base[name](...args));
	const host = { statSync: counted("statSync"), readFileSync: counted("readFileSync"), readdirSync: counted("readdirSync") };
	const { captured } = await runStart({ readDaemonFacts: ROOTFUL_FACTS, jobUserIdentity: LINUX_ID(1234), observationFs: host, readPodmanService: RUNNING_PODMAN_SERVICE(5_000), ...ROOTFUL_AUTH });
	counts.clear();
	await captured.deps.observationPreflight({ id: "j1", kind: "local" });
	const twice = [...counts].filter(([, n]) => n > 1);
	assert.deepEqual(twice, [], "no path is read twice in one job");
	assert.equal(counts.get("statSync /etc/containers/containers.conf"), 1);
	assert.equal(counts.get("readFileSync /etc/containers/containers.conf"), 1, "and it IS read");
	counts.clear();
	await captured.deps.observationPreflight({ id: "j2", kind: "local" });
	assert.equal(counts.get("readFileSync /etc/containers/containers.conf"), 1, "the next job reads it afresh");
});

test("per job: a service older than its conf, and a chain file deleted under the running service, are retries; a 0600 drop-in refuses (#448)", { skip }, async () => {
	const files = { "/etc/containers/containers.conf": "[containers]\n" };
	const host = {
		statSync: (p) => (Object.hasOwn(files, p) ? { size: 0, ctimeMs: 100 } : (() => { throw enoent(p); })()),
		readFileSync: (p) => (Object.hasOwn(files, p) ? (typeof files[p] === "object" ? (() => { throw Object.assign(new Error(p), { code: files[p].error }); })() : files[p]) : (() => { throw enoent(p); })()),
		readdirSync: (p) => (p === "/etc/containers/containers.conf.d" && files["/etc/containers/containers.conf.d/zz.conf"] ? ["zz.conf"] : (() => { throw enoent(p); })()),
	};
	const { logs, captured } = await runStart({ readDaemonFacts: ROOTFUL_FACTS, jobUserIdentity: LINUX_ID(1234), observationFs: host, readPodmanService: RUNNING_PODMAN_SERVICE(500), ...ROOTFUL_AUTH });
	assert.ok(logs.some((l) => l.event === "worker_started"));
	assert.equal((await captured.deps.observationPreflight({ id: "j1", kind: "local" })).podmanConfRefused, undefined, "seen, unchanged");
	delete files["/etc/containers/containers.conf"];
	const gone = (await captured.deps.observationPreflight({ id: "j2", kind: "local" })).podmanConfRefused;
	assert.deepEqual([gone?.retry, gone?.restart, gone?.rootful], [true, true, true]);
	assert.match(gone.evidence, /^\/etc\/containers\/containers\.conf was removed after the running podman\.service started/);
	files["/etc/containers/containers.conf.d/zz.conf"] = { error: "EACCES" };
	const refused = (await captured.deps.observationPreflight({ id: "j3", kind: "local" })).podmanConfRefused;
	assert.deepEqual([refused?.key, refused?.retry], [null, undefined]);
	assert.match(refused.message, /^Refused: \/etc\/containers\/containers\.conf\.d\/zz\.conf could not be read \(EACCES\)/);
});

test("the host row's fpProjects follows the LIVE projects ref through a reload (#499 part C)", { skip }, async () => {
	const { makeHostRegistry } = await import("../src/host-registry.mjs");
	const { projectsFingerprint, parseProjects } = await import("../src/projects.mjs");
	const dir = tempDir("pi-fp-projects-wiring-");
	const projectsFile = join(dir, "projects.json");
	writeFileSync(projectsFile, JSON.stringify({ version: 1, projects: [{ id: "shop", name: "Name", members: ["github:acme/web"] }] }));
	let fields = null;
	// The watcher is faked so the test holds the ref it would reload, and reloads it the way the watcher does.
	let armed = null;
	const watchProjects = (config, ref, log, atBoot, pair) => ((armed = { config, ref, log, pair }), { close() {} });
	await runStart({
		watchProjects,
		env: { VALKEY_URL, PI_WORKER_NAME: "fp-projects-1", PI_PROJECTS_FILE: projectsFile },
		makeAuth: async () => ({ mintToken: async () => "tok", selfId: 1, source: "gh" }),
		makeHost: () => fakeHost(),
		makeHostRegistry: (args) => {
			const real = makeHostRegistry(args);
			return { ...real, start: async (f, opts) => ((fields = f), real.start(f, opts)) };
		},
	});
	assert.equal(typeof fields?.fpProjects, "function", "a thunk, so a peer compares against what this host believes now");
	const first = projectsFingerprint(parseProjects(readFileSync(projectsFile, "utf8"), projectsFile));
	assert.equal(fields.fpProjects(), first, "the booted projects");
	assert.notEqual(first, projectsFingerprint([]), "and not the empty one");
	// LIVE, not captured at boot (PR #569's review): an edit the watcher reloads shows in the next value.
	writeFileSync(projectsFile, JSON.stringify({ version: 1, projects: [{ id: "shop", members: ["github:acme/web", "/srv/new"] }] }));
	const second = projectsFingerprint(parseProjects(readFileSync(projectsFile, "utf8"), projectsFile));
	const { reloadProjects } = await import("../src/start.mjs");
	assert.ok(armed, "the projects watcher was armed with the live ref");
	reloadProjects(armed.config, armed.ref, () => {}, armed.pair);
	assert.equal(fields.fpProjects(), second, "the reloaded projects, on the next beat's read");
});

test("the host row's fpUsd is the dollar fingerprint of the live settings and scoped-limits rows, re-read on every beat (#501 part 6)", { skip }, async () => {
	const { makeHostRegistry } = await import("../src/host-registry.mjs");
	const { usdFingerprint } = await import("../src/dollar-fingerprint.mjs");
	const { parseScopedLimits } = await import("../src/scoped-limits.mjs");
	const dir = tempDir("pi-fp-usd-wiring-");
	const settingsFile = join(dir, "settings.json");
	const limitsFile = join(dir, "scoped-limits.json");
	writeFileSync(limitsFile, JSON.stringify({ version: 2, limits: [{ scope: "acme/web", dayUsd: "5" }, { scope: "model:openai/gpt-4o", weekUsd: "9" }] }));
	let fields = null;
	await runStart({
		env: { VALKEY_URL, PI_WORKER_NAME: "fp-usd-1", PI_MAX_COST_USD: "2", PI_DAILY_COST_USD: "20", PI_SETTINGS_FILE: settingsFile, PI_SCOPED_LIMITS_FILE: limitsFile, PI_ALLOWED_MODELS: "anthropic/claude-sonnet-5-5" },
		makeAuth: async () => ({ mintToken: async () => "tok", selfId: 1, source: "gh" }),
		makeHost: () => fakeHost(),
		makeHostRegistry: (args) => {
			const real = makeHostRegistry(args);
			return { ...real, start: async (f, opts) => ((fields = f), real.start(f, opts)) };
		},
	});
	assert.equal(typeof fields?.fpUsd, "function", "a thunk, so a peer compares against what this host believes now");
	const rows = parseScopedLimits(readFileSync(limitsFile, "utf8"), limitsFile);
	const LIST = ["anthropic/claude-sonnet-5-5"];
	assert.equal(fields.fpUsd(), usdFingerprint({ maxCostUsd: "2", dailyCostUsd: "20" }, rows, LIST), "env settings and the dollar rows");
	assert.notEqual(fields.fpUsd(), usdFingerprint({ maxCostUsd: "2", dailyCostUsd: "20" }, []), "the rows are in it");
	assert.notEqual(fields.fpUsd(), usdFingerprint({ maxCostUsd: "2", dailyCostUsd: "20" }, rows, null), "and the env list: with it, a job without its own list reserves in no model row here");
	writeFileSync(settingsFile, JSON.stringify({ weeklyCostUsd: "40" }));
	assert.equal(fields.fpUsd(), usdFingerprint({ maxCostUsd: "2", dailyCostUsd: "20", weeklyCostUsd: "40" }, rows, LIST), "an overlay edit shows on the next beat, merged over env");
	writeFileSync(settingsFile, "{ not json");
	assert.equal(fields.fpUsd(), usdFingerprint({ maxCostUsd: "2", dailyCostUsd: "20" }, rows, LIST), "an invalid overlay falls back to env, as the slot count does");
});

test("the per-job gate carries the daemon's CPU count beside the user, from the same facts read, for the --cpus ceiling (issue #596)", { skip }, async () => {
	const endpoint = { local: true, context: "default", endpoint: "unix:///run/pd-test/docker.sock", reason: null, transient: false };
	const job = { kind: "github", repo: "o/r", target: { type: "issue", number: 1 } };
	const stat = () => ({ uid: 0, gid: 2375 });
	const start = (over, identity = LINUX_ID(1234)) =>
		runStart({ makeAuth: async () => ({ mintToken: async () => "tok", selfId: 1, source: "gh" }), makeHost: () => fakeHost(), readDaemonFacts: DOCKER_FACTS(over), jobUserIdentity: { ...identity, stat }, resolveDockerEndpoint: async () => endpoint });
	const counted = await start({ hostCpus: 4 });
	assert.deepEqual(await counted.captured.deps.jobUserPreflight(job, { capabilities: ["anyUid"], observed: { ok: true, endpoint } }), { user: "1234:1234", home: "/home/pi", hostCpus: 4 });
	const shipped = await start({ hostCpus: 4 }, LINUX_ID(1001));
	assert.deepEqual(await shipped.captured.deps.jobUserPreflight(job, { capabilities: [], observed: { ok: true, endpoint } }), { user: null, home: null, hostCpus: 4 });
	// A refusal runs nothing, so it carries none; a daemon that gave no count gives none.
	assert.deepEqual(await counted.captured.deps.jobUserPreflight(job, { capabilities: [], observed: { ok: true, endpoint } }), { refused: "job-image-any-uid-unsupported", cause: "any-uid-unsupported" });
	const silent = await start({});
	assert.deepEqual(await silent.captured.deps.jobUserPreflight(job, { capabilities: ["anyUid"], observed: { ok: true, endpoint } }), { user: "1234:1234", home: "/home/pi" });
});

test("job sizes: the worker hands createWorker the size settings at the TOP level, and recordRun stamps the pickup's size (issue #596)", { skip }, async () => {
	const { captured, recordRun, records } = await runStartWithRecords({ env: { PI_JOB_MEMORY: "2g", PI_JOB_CPUS: "0.5" } });
	assert.deepEqual(captured.jobSizeEnv, { PI_JOB_MEMORY: "2g", PI_JOB_CPUS: "0.5" }, "the settings loadConfig judged, beside scopedLimits, never in deps");
	assert.equal(captured.deps.jobSizeEnv, undefined);
	recordRun({ job: { id: "j1", name: "github", data: { kind: "github", repo: "acme/web" } }, result: { outcome: "completed" }, project: null, size: { memMiB: 2048, cpuCenti: 50, source: "env" } });
	assert.deepEqual(records.at(-1).size, { memMiB: 2048, cpuCenti: 50, source: "env" });
	recordRun({ job: { id: "j2", name: "github", data: { kind: "github", repo: "acme/web", size: { memMiB: 9999, cpuCenti: 50, source: "project" } } }, result: { outcome: "policy" } });
	assert.equal(records.at(-1).size, null, "a record from before the pickup gate carries none, and never the job data's");
});

test("job sizes: the pickup reads a trigger's own size from this host's live PI_TRIGGERS_FILE, handed over beside the size settings (#1610)", { skip }, async () => {
	const triggersPath = join(tempDir("trigger-size-start-"), "triggers.json");
	const write = (run, at) => (writeFileSync(triggersPath, JSON.stringify({ version: 24, triggers: [{ on: { type: "label", any: ["pi"] }, run: { kind: "github", flow: "fix", ...run } }] })), utimesSync(triggersPath, at, at));
	write({ memory: "6g" }, 1_700_000_000);
	const { captured } = await runStart({ env: { PI_TRIGGERS_FILE: triggersPath, PI_SWEEP_INTERVAL_HOURS: "0" }, makeAuth: async () => ({ mintToken: async () => "tok", selfId: 1, source: "gh" }), makeHost: () => fakeHost() });
	const job = { kind: "github", flow: "fix", trigger: { matched: { index: 0, type: "label", label: "pi" } } };
	assert.deepEqual(captured.findTriggerSize(job), { memory: "6g" });
	write({ memory: "6g", cpus: 1 }, 1_700_000_001);
	assert.deepEqual(captured.findTriggerSize(job), { memory: "6g", cpus: 1 }, "an edit, with no restart");
	assert.deepEqual(await captured.findTriggerSize({ ...job, approvalRequestId: "r-1" }), { skipped: "approval-unread" }, "a decision's asker is read from the approval store, which has no such request here");
	assert.equal(captured.deps.findTriggerSize, undefined);
	// createWorker hands it to every processor it builds.
	const src = readFileSync(new URL("../src/index.mjs", import.meta.url), "utf8");
	assert.ok(src.slice(src.indexOf("export function createWorker(")).includes("...(findTriggerSize ? { findTriggerSize } : {}),"));
});

test("which agent runs a model, and which automation stays with pi, are read from this host's live PI_TRIGGERS_FILE and reach the pickup (#1778)", { skip }, async () => {
	const triggersPath = join(tempDir("model-agents-start-"), "triggers.json");
	writeFileSync(triggersPath, JSON.stringify({ version: 29, modelAgents: { "google-ai-ultra": "antigravity" }, triggers: [{ on: { type: "label", any: ["pi"] }, run: { kind: "github", flow: "fix", agent: "pi" } }] }));
	const { captured } = await runStart({ env: { PI_TRIGGERS_FILE: triggersPath, PI_SWEEP_INTERVAL_HOURS: "0" }, makeAuth: async () => ({ mintToken: async () => "tok", selfId: 1, source: "gh" }), makeHost: () => fakeHost() });
	assert.deepEqual([captured.readModelAgents(), captured.findAgent({ kind: "github", flow: "fix", trigger: { matched: { index: 0, type: "label", label: "pi" } } })], [{ "google-ai-ultra": "antigravity" }, "pi"]);
	// `createWorker` names what it takes, so one it passes on and does not take is a worker that never starts.
	const src = readFileSync(new URL("../src/index.mjs", import.meta.url), "utf8"), create = src.slice(src.indexOf("export function createWorker(")), takes = create.slice(0, create.indexOf("\n"));
	for (const name of ["readModelAgents", "findAgent"]) assert.ok(new RegExp(`\\b${name}\\b`).test(takes) && create.includes(`...(${name} ? { ${name} } : {}),`), name);
});

test("issue #596 (gate round 1): a size flag the daemon drops rides beside the user, a stale --cpus refusal re-reads the daemon, and the registry says which limits version this build reads", { skip }, async () => {
	const endpoint = { local: true, context: "default", endpoint: "unix:///run/pd-test/docker.sock", reason: null, transient: false };
	const job = { kind: "github", repo: "o/r", target: { type: "issue", number: 1 } };
	let reads = 0;
	let over = { hostCpus: 14, swapLimit: false, cpuShares: false };
	const facts = DOCKER_FACTS();
	const { makeHostRegistry } = await import("../src/host-registry.mjs");
	let published = null;
	const { deps, runContainerCalls } = await runStart({
		makeAuth: async () => ({ mintToken: async () => "tok", selfId: 1, source: "gh" }),
		makeHost: () => fakeHost(),
		readDaemonFacts: async () => {
			reads++;
			const answer = await facts();
			return { ...answer, facts: { ...answer.facts, ...over } };
		},
		jobUserIdentity: { ...LINUX_ID(1001), stat: () => ({ uid: 0, gid: 2375 }) },
		resolveDockerEndpoint: async () => endpoint,
		makeHostRegistry: (args) => {
			const real = makeHostRegistry(args);
			return { ...real, start: (fields, opts) => ((published = fields), real.start(fields, opts)) };
		},
	});
	const first = await deps.jobUserPreflight(job, { capabilities: [], observed: { ok: true, endpoint } });
	assert.deepEqual(first, { user: null, home: null, hostCpus: 14, unenforced: ["--memory-swap", "--cpu-shares"] });
	const readsBefore = reads;
	over = { hostCpus: 4, swapLimit: true, cpuShares: true };
	assert.equal((await deps.jobUserPreflight(job, { capabilities: [] })).hostCpus, 14, "cached until told");
	const hook = runContainerCalls.at(-1).onCpuCeilingStale;
	assert.equal(typeof hook, "function", "the local launcher is handed the invalidation");
	hook();
	assert.deepEqual(await deps.jobUserPreflight(job, { capabilities: [] }), { user: null, home: null, hostCpus: 4 }, "the next pickup reads the resized daemon, and an enforcing one adds nothing");
	assert.equal(reads, readsBefore + 1);
	assert.equal(published?.limitsVersion, 3, "the highest scoped-limits version this build reads, for doctor's fleet line");
	// Issue #761: beside it, the highest version this build reads of each store with a version, for doctor's
	// `fleet.store-versions` line, from the stores' own constants, never a copy.
	const { SETTINGS_VERSION } = await import("../src/runtime-settings.mjs");
	const { PAUSE_WINDOWS_VERSION } = await import("../src/pause-windows.mjs");
	const { TRIGGERS_FILE_VERSION } = await import("../src/triggers.mjs");
	const { JOB_DATA_VERSION } = await import("../src/job-data-version.mjs");
	const { STORE_FLEET_LINES } = await import("../src/doctor.mjs");
	assert.deepEqual({ settingsVersion: published?.settingsVersion, pauseWindowsVersion: published?.pauseWindowsVersion, triggersVersion: published?.triggersVersion, jobDataVersion: published?.jobDataVersion }, { settingsVersion: SETTINGS_VERSION, pauseWindowsVersion: PAUSE_WINDOWS_VERSION, triggersVersion: TRIGGERS_FILE_VERSION, jobDataVersion: JOB_DATA_VERSION });
	assert.deepEqual(Object.keys(STORE_FLEET_LINES).sort(), ["jobDataVersion", "pauseWindowsVersion", "settingsVersion", "triggersVersion"], "doctor reads exactly the fields this row publishes");
	for (const field of Object.keys(STORE_FLEET_LINES)) assert.ok(Number.isSafeInteger(published?.[field]) && published[field] >= 1, field);
});

// Issue #761: a store written by a newer pi-dispatch, through the boot and the live paths.
test("issue #761: a newer settings overlay reaches the processor as { invalid, newer } with its own log line, and a broken one as before", { skip }, async () => {
	const dir = tempDir("pi-761-settings-");
	const settingsFile = join(dir, "settings.json");
	writeFileSync(settingsFile, `${JSON.stringify({ version: 3, maxTurns: 5 }, null, 2)}\n`);
	const { captured, logs } = await runStart({ env: { PI_SETTINGS_FILE: settingsFile }, makeAuth: async () => ({ mintToken: async () => "tok", selfId: 1, source: "gh" }), makeHost: () => fakeHost() });
	const read = captured.getSettings();
	assert.equal(read.newer, true, "the processor defers on this (newer-release), never refuses");
	assert.match(read.invalid, /written by a newer pi-dispatch \(version 3; this build understands 2\)/);
	assert.ok(logs.some((l) => l.event === "settings_overlay_newer"), "its own line, not settings_overlay_invalid");
	writeFileSync(settingsFile, '{"maxTurns": "five"}');
	const broken = captured.getSettings();
	assert.equal(broken.newer, undefined);
	assert.ok(broken.invalid);
	assert.equal(typeof captured.pauseWindowsNewer, "function", "wired beside pauseUntil");
	assert.equal(captured.pauseWindowsNewer(), false, "no pause windows file: never newer");
	assert.equal(typeof captured.triggersNewer, "function", "and the triggers file's state beside it");
	assert.equal(captured.triggersNewer(), false, "a boot that loaded starts not newer");
});

test("issue #761: a triggers reload that meets a newer file keeps the running schedules and sets the newer state, which only a load clears", { skip }, async () => {
	const lines = [];
	const log = (event, fields) => lines.push([event, fields]);
	const state = { newer: false };
	const ref = { current: [{ schedulerId: "kept" }] };
	const newerError = Object.assign(new Error("triggers file written by a newer pi-dispatch (version 3; this build understands 2): /t.json"), { piDispatchConfig: true, newer: true });
	// The real cron reload, with the loader and the reconcile replaced: what it keeps on a refused load is its own rule.
	const reconciled = [];
	const reconcileFn = async (_queue, served) => (reconciled.push(served), { installed: served.length, removed: 0 });
	const opts = (load) => ({ log, ref, registry: null, tz: "UTC", fleet: false, load, reload: (config, queue, o) => cronReload(config, queue, { ...o, reconcileFn, authoredFn: () => null }) });
	const { reloadSchedules: cronReload } = await import("../src/cron.mjs");
	const refused = await mod.reloadTriggersFile({}, null, state, opts(() => { throw newerError; }));
	assert.ok(refused.invalid);
	assert.equal(state.newer, true);
	assert.deepEqual(ref.current, [{ schedulerId: "kept" }], "the last good schedules keep running (and the head gate holds their jobs)");
	assert.deepEqual(reconciled, []);
	assert.deepEqual(lines.filter(([event]) => event === "triggers_reload_newer"), [["triggers_reload_newer", { reason: newerError.message }]]);
	await mod.reloadTriggersFile({}, null, state, opts(() => { throw Object.assign(new Error("triggers file is not valid JSON: /t.json"), { piDispatchConfig: true }); }));
	assert.equal(state.newer, true, "a broken edit says nothing about what the newer file held");
	assert.equal(lines.filter(([event]) => event === "triggers_reload_newer").length, 1);
	const next = [{ schedulerId: "next", name: "local", pattern: "0 3 * * *", data: {}, opts: {} }];
	const loaded = await mod.reloadTriggersFile({}, null, state, opts(() => next));
	assert.equal(loaded.ok, true);
	assert.equal(state.newer, false, "the next load clears it");
	assert.equal(ref.current, next);
	// A load whose reconcile then refuses still cleared it: the state is about the file, which loaded.
	state.newer = true;
	await mod.reloadTriggersFile({}, null, state, { ...opts(() => next), reload: async (config, queue, o) => (o.loadFn(config, {}), { refused: "fleet" }) });
	assert.equal(state.newer, false);
});

test("issue #761: a pause windows or triggers file a newer pi-dispatch wrote refuses the boot with the loader's own sentence", { skip }, async () => {
	const dir = tempDir("pi-761-boot-");
	const pausePath = join(dir, "pause-windows.json");
	writeFileSync(pausePath, `${JSON.stringify({ version: 2, windows: [] }, null, 2)}\n`);
	await assert.rejects(() => runStart({ env: { VALKEY_URL, PI_PAUSE_WINDOWS_FILE: pausePath } }), (e) => e.piDispatchConfig === true && e.newer === true && e.message === `pause-windows file written by a newer pi-dispatch (version 2; this build understands 1): ${pausePath}`);
	const triggersPath = join(dir, "triggers.json");
	writeFileSync(triggersPath, `${JSON.stringify({ version: TRIGGERS_FILE_VERSION + 1, triggers: [] }, null, 2)}\n`);
	await assert.rejects(() => runStart({ env: { VALKEY_URL, PI_TRIGGERS_FILE: triggersPath } }), (e) => e.piDispatchConfig === true && e.newer === true && e.message === `triggers file written by a newer pi-dispatch (version ${TRIGGERS_FILE_VERSION + 1}; this build understands ${TRIGGERS_FILE_VERSION}): ${triggersPath}`);
});

test("issue #761: a pause windows reload that meets a newer file keeps the last good windows and sets the newer state, which only a good reload clears", { skip }, () => {
	const lines = [];
	const log = (event, fields) => lines.push([event, fields]);
	const good = [{ scope: "acme/web" }];
	const ref = { current: good, newer: false };
	const newerError = Object.assign(new Error("pause-windows file written by a newer pi-dispatch (version 2; this build understands 1): /p.json"), { piDispatchConfig: true, newer: true });
	mod.reloadPauseWindows({}, ref, log, { load: () => { throw newerError; } });
	assert.equal(ref.current, good, "the last good windows stay");
	assert.equal(ref.newer, true);
	assert.deepEqual(lines.at(-1), ["pause_windows_reload_newer", { reason: newerError.message }]);
	mod.reloadPauseWindows({}, ref, log, { load: () => { throw Object.assign(new Error("pause-windows file is not valid JSON: /p.json"), { piDispatchConfig: true }); } });
	assert.equal(ref.newer, true, "a broken edit says nothing about what the newer file paused");
	assert.equal(lines.at(-1)[0], "pause_windows_reload_invalid");
	const next = [];
	mod.reloadPauseWindows({}, ref, log, { load: () => next });
	assert.equal(ref.current, next);
	assert.equal(ref.newer, false, "a good reload clears it");
	assert.deepEqual(lines.at(-1), ["pause_windows_reloaded", { count: 0 }]);
});

test("issue #846: a live edit that writes a key twice keeps the last good windows and says why, through the real loader", { skip }, () => {
	const dir = tempDir("pi-846-reload-");
	const path = join(dir, "pause-windows.json");
	const config = { pauseWindowsFile: path };
	const lines = [];
	const log = (event, fields) => lines.push([event, fields]);
	writeFileSync(path, JSON.stringify({ windows: [{ scope: "*", from: "01:00", to: "02:00" }, { scope: "*", from: "03:00", to: "04:00" }] }));
	const ref = { current: [], newer: false };
	mod.reloadPauseWindows(config, ref, log);
	assert.equal(ref.current.length, 2);
	const kept = ref.current;
	// What JSON.parse alone made of this edit: no window at all, while a person reading the file sees two.
	writeFileSync(path, '{"windows":[{"scope":"*","from":"01:00","to":"02:00"},{"scope":"*","from":"03:00","to":"04:00"}],"windows":[]}');
	mod.reloadPauseWindows(config, ref, log);
	assert.equal(ref.current, kept, "the two windows stay in force");
	assert.equal(ref.newer, false, "a broken file, never a newer one");
	assert.equal(lines.at(-1)[0], "pause_windows_reload_invalid");
	assert.match(lines.at(-1)[1].reason, /^pause-windows file has a duplicate key "windows" at windows: /);
});

test("issue #761: a running worker's watchers carry a newer pause windows or triggers file to the processor's head gates, and a good file clears them", { skip }, async () => {
	const dir = tempDir("pi-761-live-");
	const pausePath = join(dir, "pause-windows.json");
	const triggersPath = join(dir, "triggers.json");
	const today = (doc) => `${JSON.stringify(doc, null, 2)}\n`;
	writeFileSync(pausePath, today({ windows: [] }));
	writeFileSync(triggersPath, today({ triggers: [] }));
	// The change is delivered through the seam, not by `fs.watch`. What this test is about is what a reload hands the
	// processor. On macOS a real event can be lost outright (libuv's one FSEvents stream, rebuilt from "now" for every watch
	// armed, watch-closer.mjs, issue #386), and re-writing until one arrived still reddened this test on a busy machine.
	// `changes` is every callback the boot armed; each ignores a name that is not its own file, as it does for real.
	const changes = [];
	const watchFs = (_dir, onChange) => {
		changes.push(onChange);
		return { close() {}, unref() {} };
	};
	const until = async (what, predicate, files) => {
		for (const [path, text] of files) {
			writeFileSync(path, text);
			for (const onChange of changes) onChange("change", basename(path));
		}
		const deadline = Date.now() + 10_000;
		while (!predicate()) {
			if (Date.now() > deadline) assert.fail(`timed out waiting for ${what}`);
			await new Promise((resolve) => setTimeout(resolve, 50));
		}
	};
	let seen = null;
	await runStart({
		env: { PI_PAUSE_WINDOWS_FILE: pausePath, PI_TRIGGERS_FILE: triggersPath },
		watchFs,
		makeAuth: async () => ({ mintToken: async () => "tok", selfId: 1, source: "gh" }),
		makeHost: () => fakeHost(),
		whileRunning: async ({ captured }) => {
			assert.equal(captured.pauseWindowsNewer(), false, "a boot that loaded both starts not newer");
			assert.equal(captured.triggersNewer(), false);
			await until("the pause windows reload", () => captured.pauseWindowsNewer() === true, [[pausePath, today({ version: 2, windows: [] })]]);
			// The triggers watcher was handed the state the processor reads; with its own default the gate never moves.
			await until("the triggers reload", () => captured.triggersNewer() === true, [[triggersPath, today({ version: TRIGGERS_FILE_VERSION + 1, triggers: [] })]]);
			await until("both good reloads", () => captured.pauseWindowsNewer() === false && captured.triggersNewer() === false, [[pausePath, today({ windows: [] })], [triggersPath, today({ triggers: [] })]]);
			seen = "cleared";
		},
	});
	assert.equal(seen, "cleared");
	const lines = parseLines(bootLines);
	assert.ok(lines.some((l) => l.event === "pause_windows_reload_newer"), "the pause windows reload said why");
	assert.ok(lines.some((l) => l.event === "triggers_reload_newer"), "and the triggers reload");
});

test("issue #596 (gate round 2): the boot's clock and log reach the podman info cache the bundle is handed, so a re-read past the age that fails serves the last answer and says so", { skip }, async () => {
	let t = 2_000_000;
	let fail = false;
	const answer = PODMAN_INFO({ hostCpus: 6 });
	const { podmanBackendCalls, logsNow } = await runStart({
		env: { PI_BACKENDS: "podman", PI_JOB_IMAGE: "pi-job:ci" },
		makeAuth: async () => ({ mintToken: async () => "tok", selfId: 1, source: "gh" }),
		makeHost: () => fakeHost(),
		now: () => t,
		jobUserIdentity: PODMAN_ID,
		observationFs: PODMAN_FILES,
		readPodmanInfo: async () => (fail ? { answered: false, reason: "timeout", transient: true } : answer()),
		makePodmanReaper: () => async () => ({ reaped: true }),
		bootImage: { ok: true, image: "pi-job:ci", imageDigest: "sha256:pod", piVersion: "0.80.7", capabilities: ["anyUid"] },
	});
	const readInfo = podmanBackendCalls[0].readInfo;
	fail = true;
	t += 10 * 60_000;
	const read = await readInfo();
	assert.equal(read.answered, true, "the last answer, not a failed read");
	assert.equal(read.info.hostCpus, 6);
	assert.deepEqual(logsNow().filter((l) => l.event === "podman_info_stale").map((l) => [l.reason, l.ageMs]), [["timeout", 10 * 60_000]], "the boot's log, the boot's clock");
});

test("issue #596 (gate round 2): the boot's clock and log reach the job-user resolver, so a re-read past the age that fails serves the last answer and says so", { skip }, async () => {
	const endpoint = { local: true, context: "default", endpoint: "unix:///run/pd-test/docker.sock", reason: null, transient: false };
	const job = { kind: "github", repo: "o/r", target: { type: "issue", number: 1 } };
	let t = 1_000_000;
	let fail = false;
	const facts = DOCKER_FACTS();
	const { deps, logsNow } = await runStart({
		makeAuth: async () => ({ mintToken: async () => "tok", selfId: 1, source: "gh" }),
		makeHost: () => fakeHost(),
		now: () => t,
		readDaemonFacts: async () => (fail ? { answered: false, reason: "timeout", transient: true } : { ...(await facts()), facts: { ...(await facts()).facts, hostCpus: 14 } }),
		jobUserIdentity: { ...LINUX_ID(1001), stat: () => ({ uid: 0, gid: 2375 }) },
		resolveDockerEndpoint: async () => endpoint,
	});
	assert.equal((await deps.jobUserPreflight(job, { capabilities: [], observed: { ok: true, endpoint } })).hostCpus, 14);
	fail = true;
	t += 10 * 60_000;
	const stale = await deps.jobUserPreflight(job, { capabilities: [] });
	assert.equal(stale.hostCpus, 14, "the last answer, not an unavailable pickup");
	assert.equal(stale.unavailable, undefined);
	assert.deepEqual(logsNow().filter((l) => l.event === "job_user_facts_stale").map((l) => [l.reason, l.ageMs]), [["timeout", 10 * 60_000]], "the boot's log, the boot's clock");
});

test("issue #596, phase 2: createWorker is handed the host budget's inputs and the fleet read, and the registry beat publishes the budget", { skip }, async () => {
	const endpoint = { local: true, context: "default", endpoint: "unix:///run/pd-test/docker.sock", reason: null, transient: false };
	const { makeHostRegistry } = await import("../src/host-registry.mjs");
	let published = null;
	const listed = [];
	let listAnswer = () => [{ name: "pi-job-left", memMiB: 1024, cpuCenti: 50 }];
	const snap = { seeded: false, unseeded: ["local"] };
	const detail = { memMode: "auto", cpuMode: "value", memTotalMiB: 16384, memReserveMiB: 1638, memFloored: false, cpuTotalCenti: null, cpuReserveCenti: null, cpuFloored: false };
	const { captured } = await runStart({
		workerHostBudget: { snapshot: () => ({ ...snap }), current: () => ({ memMiB: null, cpuCenti: null }), detail: () => detail },
		env: { PI_HOST_MEMORY_BUDGET: "auto", PI_HOST_CPU_BUDGET: "6", PI_JOB_MEMORY: "2g" },
		makeAuth: async () => ({ mintToken: async () => "tok", selfId: 1, source: "gh" }),
		makeHost: () => fakeHost(),
		readDaemonFacts: DOCKER_FACTS({ hostCpus: 8, memTotalMiB: 16384 }),
		jobUserIdentity: { ...LINUX_ID(1001), stat: () => ({ uid: 0, gid: 2375 }) },
		resolveDockerEndpoint: async () => endpoint,
		listJobContainers: (bin) => async () => (listed.push(bin), listAnswer()),
		makeHostRegistry: (args) => {
			const real = makeHostRegistry(args);
			return { ...real, start: (fields, opts) => ((published = fields), real.start(fields, opts)) };
		},
	});
	const opts = captured.hostBudget;
	assert.deepEqual(opts.settings, { memory: { mode: "auto" }, cpus: { mode: "value", cpuCenti: 600 }, reserveMemory: { mode: "auto" }, reserveCpus: { mode: "auto" } });
	assert.deepEqual(opts.jobDefault, { memMiB: 2048, cpuCenti: 200 }, "auto never falls below one job of the DEPLOYMENT's default size");
	const facts = await opts.readFacts();
	assert.deepEqual({ ...facts, reserveVenues: undefined }, { memTotalMiB: 16384, hostCpus: 8, reserveVenues: undefined }, "the local venue's cached facts read");
	// Issue #596, phase 2: the same read names the venue for the CPU reserve, with the endpoint's observed locality.
	assert.deepEqual(facts.reserveVenues.map((v) => [v.venue, v.endpointLocal, v.facts.hostCpus]), [["local", endpoint.local === true, 8]]);
	assert.equal(typeof opts.onRefresh, "function");
	assert.equal(typeof opts.containerGone, "function");
	assert.equal("fleetHosts" in captured, false, "no registry read decides a job's size any more");
	// The boot listing of every blessed venue's remaining job containers, each named with its venue, has one lister per
	// blessed venue and names the default venue, so an unread venue stops only its own jobs.
	assert.deepEqual(Object.keys(opts.survivors), ["local"], "local is the only blessed venue here");
	assert.equal(opts.defaultVenue, "local");
	assert.deepEqual(await opts.survivors.local(), [{ name: "pi-job-left", memMiB: 1024, cpuCenti: 50, venue: { backend: "local" } }]);
	assert.deepEqual(listed, ["docker"]);
	// A venue whose binary is absent holds no container: none, not unread. Any other failure is unread (it throws).
	listAnswer = () => {
		throw Object.assign(new Error("spawn docker ENOENT"), { code: "ENOENT" });
	};
	assert.deepEqual(await opts.survivors.local(), []);
	listAnswer = () => {
		throw Object.assign(new Error("Cannot connect to the Docker daemon"), { code: 1 });
	};
	await assert.rejects(() => opts.survivors.local(), /Cannot connect/);
	assert.equal(captured.deps.hostBudget, undefined, "beside the other worker-wide inputs, never in deps");
	for (const key of ["budgetMemMiB", "budgetCpuCenti", "usedMemMiB", "usedCpuCenti", "heldMemMiB", "heldCpuCenti", "budgetRunning", "budgetHolds", "budgetOrphans", "budgetSeed", "sandboxes", "sandboxesMore", "sandboxRetentionHours", "budgetFrom", "cpuReserve"]) {
		assert.equal(typeof published[key], "function", `${key} is a thunk, re-read every beat`);
	}
	assert.deepEqual(JSON.parse(published.budgetFrom()), detail, "provenance comes from the budget itself");
	assert.ok(Array.isArray(JSON.parse(published.cpuReserve())));
	assert.equal(published.sandboxRetentionHours(), "24");
	assert.ok(Array.isArray(JSON.parse(published.sandboxes())));
	assert.equal(published.sandboxesMore(), "0");
	// the boot listing's state, read at every beat.
	assert.equal(published.budgetSeed(), "unlisted:local", "the unread venues, named");
	snap.seeded = true;
	assert.equal(published.budgetSeed(), "listed");
});

test("issue #1136: the registry beat publishes what this host's residents reserve, as integers re-read every beat, and nothing before the worker", { skip }, async () => {
	const { makeHostRegistry } = await import("../src/host-registry.mjs");
	let published = null;
	let residents = { memMiB: 1536, cpuCenti: 75, count: 2 };
	await runStart({
		workerHostBudget: { snapshot: () => ({ waiters: 0, residents }), current: () => ({ memMiB: 8192, cpuCenti: 400 }), entries: () => [] },
		makeAuth: async () => ({ mintToken: async () => "tok", selfId: 1, source: "gh" }),
		makeHost: () => fakeHost(),
		makeHostRegistry: (args) => {
			const real = makeHostRegistry(args);
			return { ...real, start: (fields, opts) => ((published = fields), real.start(fields, opts)) };
		},
	});
	for (const key of ["residentMemMiB", "residentCpuCenti", "residentCount"]) assert.equal(typeof published[key], "function", `${key} is a thunk, re-read every beat`);
	assert.deepEqual([published.residentMemMiB(), published.residentCpuCenti(), published.residentCount()], ["1536", "75", "2"]);
	residents = { memMiB: 0, cpuCenti: 0, count: 0 };
	assert.deepEqual([published.residentMemMiB(), published.residentCpuCenti(), published.residentCount()], ["0", "0", "0"], "none reserved is 0, said");
	residents = undefined;
	assert.deepEqual([published.residentMemMiB(), published.residentCpuCenti(), published.residentCount()], ["", "", ""], "a budget that says nothing of residents publishes nothing, never 0");
});

test("issue #599, phase 2: the registry beat publishes the jobs running now and the budget's orphans, oldest first, and its waiters", { skip }, async () => {
	const { makeHostRegistry } = await import("../src/host-registry.mjs");
	let published = null;
	let running = [
		{ id: "repeat:nightly:1760000000000", project: "web", memMiB: 2048, cpuCenti: 100, at: 3000 },
		{ id: "gh-3f2a\"x/y", project: "Not A Project", memMiB: 4096, cpuCenti: 200, at: 1000 },
	];
	let entries = [
		{ id: "repeat:nightly:1760000000000", project: "web", memMiB: 2048, cpuCenti: 100, at: 3000, orphan: null },
		{ id: "container:pi-job-left", project: null, memMiB: 1024, cpuCenti: 50, at: 2000, orphan: { name: "pi-job-left" } },
	];
	await runStart({
		workerHostBudget: { snapshot: () => ({ waiters: 2 }), current: () => ({ memMiB: 8192, cpuCenti: 400 }), entries: () => entries },
		workerRunningJobs: { list: () => running },
		makeAuth: async () => ({ mintToken: async () => "tok", selfId: 1, source: "gh" }),
		makeHost: () => fakeHost(),
		makeHostRegistry: (args) => {
			const real = makeHostRegistry(args);
			return { ...real, start: (fields, opts) => ((published = fields), real.start(fields, opts)) };
		},
	});
	for (const key of ["waiters", "jobs", "jobsMore"]) assert.equal(typeof published[key], "function", `${key} is a thunk, re-read every beat`);
	assert.equal(published.waiters(), "2");
	const jobs = JSON.parse(published.jobs());
	// The id outside the charset is its digest; the project that is not an id is null; the orphan is flagged.
	assert.match(jobs[0].id, /^sha256:[0-9a-f]{16}$/);
	assert.deepEqual(jobs.map((j) => [j.p, j.at, j.o ?? 0]), [[null, 1000, 0], [null, 2000, 1], ["web", 3000, 0]]);
	assert.deepEqual(jobs[1], { id: "container:pi-job-left", p: null, m: 1024, c: 50, at: 2000, o: 1 });
	assert.equal(published.jobsMore(), "0");
	assert.doesNotMatch(published.jobs(), /\\|^[/]/, "nothing the writer's path-shape check would refuse");
	// Forty running jobs: the oldest 32 are listed, the rest counted.
	running = Array.from({ length: 40 }, (_, i) => ({ id: `chain-${String(i).padStart(16, "0")}`, project: null, memMiB: 1, cpuCenti: 1, at: 10_000 + i }));
	entries = [];
	assert.equal(JSON.parse(published.jobs()).length, 32);
	assert.equal(JSON.parse(published.jobs())[0].at, 10_000);
	assert.equal(published.jobsMore(), "8");
	// A worker with no budget: the in-flight map alone, and no waiters.
	running = [{ id: "local-0123456789abcdef", project: null, memMiB: 2048, cpuCenti: 200, at: 5 }];
	const plain = await (async () => {
		let fields = null;
		await runStart({ workerRunningJobs: { list: () => running }, makeAuth: async () => ({ mintToken: async () => "tok", selfId: 1, source: "gh" }), makeHost: () => fakeHost(), makeHostRegistry: (args) => ({ ...makeHostRegistry(args), start: async (f) => void (fields = f) }) });
		return fields;
	})();
	assert.deepEqual([plain.waiters(), JSON.parse(plain.jobs()), plain.jobsMore()], ["", [{ id: "local-0123456789abcdef", p: null, m: 2048, c: 200, at: 5 }], "0"]);
});

test("issue #596, each blessed venue is listed on its own, and a venue whose job user is unmappable counts as holding none", { skip }, async () => {
	const failing = (bin) => async () => {
		throw Object.assign(new Error(`${bin} does not answer`), { code: 125 });
	};
	// Rootful podman beside local: every podman job is refused before a container (podman-rootful), so its listing
	// failing is no unread venue; local's failing still is.
	const { captured } = await runStart({ env: { PI_BACKENDS: "local,podman" }, readPodmanInfo: PODMAN_INFO({ rootless: false }), jobUserIdentity: PODMAN_ID, makeAuth: async () => ({ mintToken: async () => "tok", selfId: 1, source: "gh" }), makeHost: () => fakeHost(), listJobContainers: failing });
	const opts = captured.hostBudget;
	assert.deepEqual(Object.keys(opts.survivors).sort(), ["local", "podman"]);
	assert.deepEqual(await opts.survivors.podman(), [], "unmappable: none");
	await assert.rejects(() => opts.survivors.local(), /docker does not answer/, "local's decision maps a user: unread");
	// An unmappable cause decided from one unreadable answer is re-decided per job and can clear, so the venue stays
	// unread: podman's info that no rule reads, and local's daemon facts that no rule reads.
	const unreadable = await runStart({ env: { PI_BACKENDS: "local,podman" }, readPodmanInfo: PODMAN_INFO({}, { answer: { answered: false, reason: "unparseable", transient: false } }), readDaemonFacts: async () => ({ answered: false, reason: "unparseable", transient: false }), jobUserIdentity: PODMAN_ID, makeAuth: async () => ({ mintToken: async () => "tok", selfId: 1, source: "gh" }), makeHost: () => fakeHost(), listJobContainers: failing });
	await assert.rejects(() => unreadable.captured.hostBudget.survivors.podman(), /podman does not answer/, "podman-unreadable: unread");
	await assert.rejects(() => unreadable.captured.hostBudget.survivors.local(), /docker does not answer/, "runtime-unreadable: unread");
});

test("issue #596, phase 2: the CPU reserve plan reads a systemd daemon's slice only where the endpoint is observed on this host", { skip }, async () => {
	for (const [local, method] of [[true, "system-systemd"], [false, null]]) {
		const endpoint = { local, context: "x", endpoint: local ? "unix:///run/pd-test/docker.sock" : "tcp://10.1.2.3:2375", reason: null, transient: false };
		const syncs = [];
		const { captured } = await runStart({
			makeAuth: async () => ({ mintToken: async () => "tok", selfId: 1, source: "gh" }),
			makeHost: () => fakeHost(),
			readDaemonFacts: DOCKER_FACTS({ hostCpus: 8, memTotalMiB: 16384, cgroupDriver: "systemd", cgroupVersion: "v2" }),
			jobUserIdentity: { ...LINUX_ID(1001), stat: () => ({ uid: 0, gid: 2375 }) },
			resolveDockerEndpoint: async () => endpoint,
			makeCpuReserve: () => ({ sync: async (x) => (syncs.push(x), true), states: () => [] }),
		});
		await captured.hostBudget.onRefresh({ memMiB: 1, cpuCenti: 700 }, await captured.hostBudget.readFacts());
		assert.deepEqual(syncs[0].plans.map((p) => [p.venue, p.method]), [["local", method]], String(local));
	}
});

test("issue #596, phase 2: on rootless Podman the budget's facts carry the user service's own memory.max and cpu.max, the smaller over both cgroup levels", { skip }, async () => {
	const files = {
		"/sys/fs/cgroup/user.slice/user-1234.slice/memory.max": "max\n",
		"/sys/fs/cgroup/user.slice/user-1234.slice/cpu.max": "max 100000\n",
		"/sys/fs/cgroup/user.slice/user-1234.slice/user@1234.service/memory.max": "8589934592\n",
		"/sys/fs/cgroup/user.slice/user-1234.slice/user@1234.service/cpu.max": "250000 100000\n",
	};
	const { captured } = await runStart({
		env: { PI_BACKENDS: "podman", PI_JOB_IMAGE: "pi-job:ci" },
		makeAuth: async () => ({ mintToken: async () => "tok", selfId: 1, source: "gh" }),
		makeHost: () => fakeHost(),
		jobUserIdentity: PODMAN_ID,
		observationFs: PODMAN_FILES,
		makePodmanReaper: () => async () => ({ reaped: true }),
		bootImage: { ok: true, image: "pi-job:ci", imageDigest: "sha256:pod", piVersion: "0.80.7", capabilities: ["anyUid"] },
		readPodmanInfo: PODMAN_INFO({ hostCpus: 4, memTotalMiB: 16384 }),
		readCgroupFile: (path) => {
			if (!(path in files)) throw Object.assign(new Error("absent"), { code: "ENOENT" });
			return files[path];
		},
	});
	const facts = await captured.hostBudget.readFacts();
	assert.deepEqual({ ...facts, reserveVenues: undefined }, { memTotalMiB: 16384, hostCpus: 4, userMemMiB: 8192, userCpuCenti: 250, reserveVenues: undefined });
	assert.deepEqual(facts.reserveVenues.map((v) => [v.venue, v.endpointLocal]), [["podman", true]]);
});

test("issue #596, phase 2: every budget refresh keeps the jobs' parent cgroup's quota through the worker's one CPU reserve, with each venue's plan and the job image as the helper", { skip }, async () => {
	const made = [];
	const syncs = [];
	const { captured } = await runStart({
		env: { PI_BACKENDS: "podman", PI_JOB_IMAGE: "pi-job:ci" },
		makeAuth: async () => ({ mintToken: async () => "tok", selfId: 1, source: "gh" }),
		makeHost: () => fakeHost(),
		jobUserIdentity: PODMAN_ID,
		observationFs: PODMAN_FILES,
		makePodmanReaper: () => async () => ({ reaped: true }),
		bootImage: { ok: true, image: "pi-job:ci", imageDigest: "sha256:pod", piVersion: "0.80.7", capabilities: ["anyUid"] },
		readPodmanInfo: PODMAN_INFO({ hostCpus: 4, memTotalMiB: 16384 }),
		readCgroupFile: () => {
			throw Object.assign(new Error("absent"), { code: "ENOENT" });
		},
		makeCpuReserve: (args) => {
			made.push(args);
			return { sync: async (x) => (syncs.push(x), true), states: () => [] };
		},
	});
	assert.equal(made.length, 1, "one reserve per worker");
	assert.equal(made[0].image, "pi-job:ci");
	assert.equal(typeof made[0].run, "function");
	// Issue #978: the helper's one fixed name, from the DECLARED worker name, empty here (sha256("") begins e3b0c442).
	assert.equal(made[0].name, "pi-dispatch-cpu-reserve-e3b0c442");
	await captured.hostBudget.onRefresh({ memMiB: 14746, cpuCenti: 300 }, await captured.hostBudget.readFacts());
	assert.equal(syncs.length, 1);
	assert.equal(syncs[0].cpuCenti, 300);
	assert.deepEqual(syncs[0].plans, [{ venue: "podman", parent: true, method: "user-systemd", why: null }]);
	// No facts (the runtime did not answer): no venue, nothing to keep.
	await captured.hostBudget.onRefresh({ memMiB: null, cpuCenti: null }, {});
	assert.deepEqual(syncs[1], { cpuCenti: null, plans: [] });
});

test("issue #978: a named worker's CPU reserve helper is named from PI_WORKER_NAME, and its runner passes the leftover listing's output bound on and hands stderr back", { skip }, async () => {
	const made = [];
	await runStart({
		env: { PI_BACKENDS: "podman", PI_JOB_IMAGE: "pi-job:ci", PI_WORKER_NAME: "cpu-reserve-978" },
		makeAuth: async () => ({ mintToken: async () => "tok", selfId: 1, source: "gh" }),
		makeHost: () => fakeHost(),
		jobUserIdentity: PODMAN_ID,
		observationFs: PODMAN_FILES,
		makePodmanReaper: () => async () => ({ reaped: true }),
		bootImage: { ok: true, image: "pi-job:ci", imageDigest: "sha256:pod", piVersion: "0.80.7", capabilities: ["anyUid"] },
		readPodmanInfo: PODMAN_INFO({ hostCpus: 4, memTotalMiB: 16384 }),
		readCgroupFile: () => {
			throw Object.assign(new Error("absent"), { code: "ENOENT" });
		},
		makeCpuReserve: (args) => {
			made.push(args);
			return { sync: async () => true, states: () => [] };
		},
	});
	// sha256("cpu-reserve-978") begins c3ad5e1e: stable across restarts, distinct from any other named worker's.
	assert.equal(made[0].name, "pi-dispatch-cpu-reserve-c3ad5e1e");
	// The runner hands the caller's output bound on: 100 KiB of output is past the default 64 KiB, and arrives whole.
	const emit = ["-e", "process.stdout.write('x'.repeat(100 * 1024))"];
	const roomy = await made[0].run(process.execPath, emit, { timeoutMs: 30_000, maxBuffer: 4 * 1024 * 1024 });
	assert.deepEqual([roomy.code, roomy.stdout.length], [0, 100 * 1024]);
	const bounded = await made[0].run(process.execPath, emit, { timeoutMs: 30_000 });
	assert.equal(bounded.code, null, "without one, the default bound still applies");
	// Issue #1021: it hands stderr back, so the helper's guard can tell a create refused for its name from any other 125.
	const refused = await made[0].run(process.execPath, ["-e", "process.stderr.write('the container name is already in use'); process.exit(125)"], { timeoutMs: 30_000 });
	assert.deepEqual([refused.code, refused.stderr], [125, "the container name is already in use"]);
});

// Issue #643: the off switch reaches BOTH venues and the preparer. With PI_LIVE_TRANSCRIPTS=0 neither venue's runContainer
// is handed an opener and the preparer stages no live file; a resume job, which always has a transcript file, then
// publishes nothing either, because publishing needs the opener, not just the file. With it on, both venues get the
// same opener, and a resume job run through the options local was handed does open the publisher.
test("PI_LIVE_TRANSCRIPTS=0 hands neither venue an opener and the preparer no live file; on, both get one, resume jobs included (#643)", { skip }, async () => {
	const { EventEmitter } = await import("node:events");
	const rc = await import("../src/run-container.mjs");
	const { makePrepareWorkspace: realPrepare } = await import("../src/prepare.mjs");
	const auth = { makeAuth: async () => ({ mintToken: async () => "tok", selfId: 1, source: "gh" }), makeHost: () => fakeHost() };
	const boot = async (env) => {
		const prepareCalls = [];
		const podmanRcCalls = [];
		const out = await runStart({
			env: { PI_BACKENDS: "local,podman", ...env },
			readPodmanInfo: PODMAN_INFO(),
			jobUserIdentity: PODMAN_ID,
			bootImage: { ok: true, capabilities: [] },
			makePrepareWorkspace: (opts) => (prepareCalls.push(opts), realPrepare(opts)),
			makePodmanBackend: (opts) =>
				realPodmanBackend({
					...opts,
					makeImagePreflight: () => async () => ({ ok: true }),
					makeRunContainer: (o) => (podmanRcCalls.push(o), async () => ({ code: 0 })),
					spawnFn: () => {
						throw new Error("a wiring test must never spawn podman");
					},
				}),
			...auth,
		});
		return { ...out, prepareCalls, podmanRcCalls };
	};
	// A resume job through the REAL runContainer built from the options the wiring handed local's factory.
	const runResume = async (opts, spy) => {
		const child = () => {
			const c = new EventEmitter();
			c.stdout = new EventEmitter();
			c.stderr = new EventEmitter();
			c.stdin = { on() {}, end() {} };
			setImmediate(() => c.emit("close", 0));
			return c;
		};
		// The REAL opener decides whether this job is read at all (issue #646: with both switches off it is built for steer
		// alone, and answers null for a job that hands no steer consumer); the spy records only an opener that said yes.
		const opener =
			typeof opts.openLiveTranscript === "function"
				? (o) => {
						if (opts.openLiveTranscript(o) === null) return null;
						spy.push(o.jobId);
						return { start() {}, finish: async () => {} };
					}
				: opts.openLiveTranscript;
		const session = { key: "k", hostDir: "/host/jobs/r1/session", resume: true, reason: "resumed" };
		await rc.makeRunContainer({ ...opts, hostEnv: { ANTHROPIC_API_KEY: "sk-ant-wiring-0001" }, packagePaths: [], openJobLog: undefined, openLiveTranscript: opener, spawnFn: child })({ job: { kind: "github", repo: "o/n", provider: "anthropic", model: "m", maxTurns: 5, resume: true }, prepared: { workspace: "/w", jobDir: "/host/jobs/r1", session }, name: "pi-job-r1", signal: new AbortController().signal, jobId: "r1" });
	};

	// Issue #644: the file has a second reader, run progress, so "off" is both switches off.
	const off = await boot({ PI_LIVE_TRANSCRIPTS: "0", PI_RUN_PROGRESS: "0" });
	assert.equal(off.runContainerCalls.length, 1, "local's factory was built");
	// Issue #646: an opener still, for steer-armed jobs alone; it reads nothing for any other job (the resume job below).
	assert.equal(typeof off.runContainerCalls[0].openLiveTranscript, "function", "local: an opener, for steer alone");
	assert.equal(off.podmanRcCalls.length, 1, "podman's factory was built");
	assert.equal(off.podmanRcCalls[0].openLiveTranscript, off.runContainerCalls[0].openLiveTranscript, "podman: the same opener");
	assert.equal(typeof off.runContainerCalls[0].openInboxRelay, "function", "local: the steer inbox relay");
	assert.equal(off.podmanRcCalls[0].openInboxRelay, off.runContainerCalls[0].openInboxRelay, "podman: the same relay opener");
	assert.equal(off.podmanRcCalls[0].openRunSpent, off.runContainerCalls[0].openRunSpent, "and the same teller of what a run spends");
	assert.equal(off.prepareCalls[0].stageLive, null, "the preparer stages no live file");
	const offSpy = [];
	await runResume(off.runContainerCalls[0], offSpy);
	assert.deepEqual(offSpy, [], "a resume job publishes nothing with the switch off");

	const on = await boot({});
	const opener = on.runContainerCalls[0].openLiveTranscript;
	assert.equal(typeof opener, "function", "local: the opener");
	assert.equal(on.podmanRcCalls[0].openLiveTranscript, opener, "podman: the same opener");
	assert.equal("stageLive" in on.prepareCalls[0], false, "the preparer's own default stages the live file");
	const onSpy = [];
	await runResume(on.runContainerCalls[0], onSpy);
	assert.deepEqual(onSpy, ["r1"], "a resume job opens the publisher");

	// Issue #644: transcripts off and progress on still builds the opener (stream off, progress on) and stages the file.
	const mid = await boot({ PI_LIVE_TRANSCRIPTS: "0" });
	assert.equal(typeof mid.runContainerCalls[0].openLiveTranscript, "function", "progress alone builds the opener");
	assert.equal("stageLive" in mid.prepareCalls[0], false, "and the preparer stages the live file");
});

// Issue #644: the opener is built with both switches as config read them, and handed the commenter factory, which builds a
// commenter only for a forge job with a target and a host that can edit, over the wrappers: a post answers `{ id }`, an edit
// that the forge refuses with 403, 404 or 429 answers `{ stop }`, any other failure `{ ok: false }`, and neither ever throws.
test("the opener gets both switches and a commenter factory over never-throwing post and edit wrappers (#644)", { skip }, async () => {
	const openers = [];
	const commenters = [];
	const calls = [];
	let editError = null;
	const host = fakeHost({
		postStatusComment: async (job, target, text, token) => (calls.push(["post", target, text, token]), { id: "77" }),
		editStatusComment: async (job, target, id, text, token) => {
			calls.push(["edit", id, text, token]);
			if (editError) throw editError;
		},
	});
	const boot = (env) =>
		runStart({
			env,
			makeAuth: async () => ({ mintToken: async () => "tok-1", selfId: 1, source: "gh" }),
			makeHost: () => host,
			makeLiveTranscriptOpener: (args) => (openers.push(args), () => ({ start() {}, finish: async () => {} })),
			makeStatusCommenter: (args) => (commenters.push(args), { start() {}, update() {}, finish: async () => {}, commentId: () => null }),
		});
	await boot({ PI_LIVE_TRANSCRIPTS: "0" });
	assert.equal(openers.length, 1);
	assert.equal(openers[0].transcripts, false);
	assert.equal(openers[0].progress, true);
	const make = openers[0].makeCommenter;
	assert.equal(typeof make, "function");
	const job = { id: "j1", kind: "github", repo: "o/n", target: { type: "issue", number: 3 } };
	assert.equal(make({ job: { ...job, kind: "local", target: undefined }, jobId: "j1", commentId: null, onId() {} }), null, "a local job gets no commenter");
	assert.equal(make({ job: { ...job, target: undefined }, jobId: "j1", commentId: null, onId() {} }), null, "a forge job with no target gets none");
	const ids = [];
	const commenter = make({ job, jobId: "j1", commentId: "5", onId: (v) => ids.push(v), finalTimeoutMs: 4000 });
	assert.notEqual(commenter, null);
	const args = commenters.at(-1);
	assert.equal(args.jobId, "j1");
	assert.equal(args.commentId, "5", "the earlier attempt's comment id is handed on");
	assert.equal(args.finalTimeoutMs, 4000);
	assert.deepEqual(await args.post("hello"), { id: "77" });
	assert.deepEqual(calls.at(-1), ["post", job.target, "hello", "tok-1"], "a token minted per call, the job's own target");
	assert.deepEqual(await args.edit("77", "t2"), { ok: true });
	for (const status of [403, 404, 429]) {
		editError = Object.assign(new Error("refused"), { status });
		assert.deepEqual(await args.edit("77", "t3"), { stop: `http-${status}` }, `HTTP ${status} stops editing`);
	}
	editError = Object.assign(new Error("boom"), { status: 500 });
	assert.deepEqual(await args.edit("77", "t4"), { ok: false }, "any other failure is retried on the next edit");
	host.postStatusComment = async () => {
		throw new Error("down");
	};
	assert.equal(await args.post("x"), null, "a failed post answers null, never a throw");

	// A comment job whose phrase the status text could contain gets no commenter, said once; another phrase does.
	const before = commenters.length;
	assert.equal(make({ job: { ...job, trigger: { matched: { type: "comment", phrase: "pi-dispatch" } } }, jobId: "j1", commentId: null, onId() {} }), null, "the text starts with pi-dispatch");
	assert.equal(make({ job: { ...job, trigger: { matched: { type: "comment", phrase: "Turn 3" } } }, jobId: "j1", commentId: null, onId() {} }), null, "any number in the text");
	assert.equal(commenters.length, before, "neither was built");
	assert.notEqual(make({ job: { ...job, trigger: { matched: { type: "comment", phrase: "@pi fix" } } }, jobId: "j1", commentId: null, onId() {} }), null);

	openers.length = 0;
	await boot({ PI_LIVE_TRANSCRIPTS: "0", PI_RUN_PROGRESS: "0" });
	// Issue #646: a steer-armed job's acks are read off the file, so with a Valkey client the opener is still built, for
	// steer alone: both switches off, and `steer: true`. A job that is not armed hands it no consumer and gets nothing.
	assert.equal(openers.length, 1, "both off: the opener exists for steer-armed jobs alone");
	assert.equal(openers[0].transcripts, false);
	assert.equal(openers[0].progress, false);
	assert.equal(openers[0].steer, true);
});

test("completed draft provenance also guards late status, comment and label callbacks after source identity changed", { skip }, async () => {
	const calls = [], openers = [], commenters = [], digest = "a".repeat(64);
	const host = fakeHost({ postStatusComment: async () => (calls.push("post"), { id: "77" }), editStatusComment: async () => calls.push("edit"), setParkedLabel: async () => calls.push("label") });
	const { deps, recordRun } = await runStartWithRecords({
		makeAuth: async () => ({ mintToken: async () => (calls.push("mint"), "tok"), selfId: 1, source: "gh" }), makeHost: () => host,
		makeLiveTranscriptOpener: args => (openers.push(args), () => ({ start() {}, finish: async () => {} })),
		makeStatusCommenter: args => (commenters.push(args), { start() {}, update() {}, finish: async () => {}, commentId: () => null }),
		readProgressKey: async () => ({ commentId: "77", snapshot: { turn: 1, steps: 1 } }),
	});
	const job = { kind: "github", repo: "o/n", target: { type: "issue", number: 3 }, parkedReply: true, statusComment: true, console: { by: "rob", draftRunId: "draft", draftDigest: digest, draftSourceRunId: "source" } };
	deps.answerDraftStore.readMeta = async () => ({ status: "sent", draftRunId: "draft", draftDigest: digest });
	deps.answerDraftStore.privateInput = async () => ({ source: { kind: "github", repo: "o/n", target: job.target, apiUrl: "https://api.github.com", selfId: 1 } });
	let current = true; deps.answerDraftRuntime.checkSource = async () => current;
	openers[0].makeCommenter({ job, jobId: "status-tap", commentId: null, onId() {} });
	const adapter = commenters.at(-1); assert.deepEqual(await adapter.post("safe status"), { id: "77" }); assert.deepEqual(calls, ["mint", "post"], "positive control reaches the actual injected forge adapter");
	calls.length = 0; current = false;
	assert.equal(await adapter.post("must not post"), null); assert.deepEqual(await adapter.edit("77", "must not edit"), { stop: "answer-source-changed" });
	await deps.comment(job, "must not post an answer/refusal"); await deps.parkedLabel(job, true);
	recordRun({ job: { id: "reply-after-restart", name: "github", data: job }, result: { outcome: "policy", reason: "answer-draft-config-changed", budgetReserved: false }, startedAt: "a", endedAt: "b" });
	for (let i = 0; i < 20; i++) await new Promise(resolve => setImmediate(resolve));
	assert.deepEqual(calls, [], "an unregistered previous-attempt status edit, label and every comment callback refuses before mint");
});

// Issue #1508: the working marker as the booted worker wires it, over its real queues: on by name, and off once no other
// job of the issue is active (the read of the running jobs answered, so the removal is not its failure path).
test("the issue's working marker is wired: pi-working on, then off once no other job of the issue runs (#1508)", { skip }, async () => {
	const calls = [];
	let logs = [];
	const host = fakeHost({ setParkedLabel: async (_job, target, on, token, label) => calls.push([target.number, on, token, label]) });
	const job = { kind: "github", repo: `acme/working-${process.pid}`, target: { type: "issue", number: 12 } };
	await runStart({
		makeAuth: async () => ({ mintToken: async () => "tok", selfId: 1, source: "gh" }),
		makeHost: () => host,
		whileRunning: async ({ deps }) => {
			const from = bootLines.length;
			await deps.workingLabel(job, true, { queueJobId: "w-1" });
			await deps.workingLabel(job, false, { queueJobId: "w-1" });
			await deps.workingLabel({ ...job, target: { type: "pull_request", number: 3 } }, true, { queueJobId: "w-2" });
			logs = parseLines(bootLines.slice(from));
		},
	});
	assert.deepEqual(calls, [[12, true, "tok", "pi-working"], [12, false, "tok", "pi-working"]]);
	assert.equal(logs.some((line) => String(line?.event).startsWith("working_label")), false, "no read failure, no write failure");
});

// Issue #644: the comment's final edit comes from the run record, not the exit code: an OOM kill exits 137 (the exit's
// reading is `unknown`) and is recorded `policy`; an infrastructure failure with attempts left says retrying; one on the
// last attempt says failed. The opener's commenter is the registry's wrapper, whose `ended` keeps the final snapshot.
test("the status comment's final edit is the record's outcome, or retrying for an infrastructure retry (#644)", { skip }, async () => {
	const { InfraRetry } = await import("../src/processor.mjs");
	const openers = [];
	const finishes = [];
	const host = fakeHost({ postStatusComment: async () => ({ id: "7" }), editStatusComment: async () => {} });
	const { recordRun, records } = await runStartWithRecords({
		env: { PI_LIVE_TRANSCRIPTS: "0" },
		makeAuth: async () => ({ mintToken: async () => "tok-1", selfId: 1, source: "gh" }),
		makeHost: () => host,
		makeLiveTranscriptOpener: (args) => (openers.push(args), () => ({ start() {}, finish: async () => {} })),
		makeStatusCommenter: ({ jobId }) => ({ start() {}, update() {}, commentId: () => "7", finish: async (s, outcome) => void finishes.push([jobId, s?.turn ?? null, outcome]) }),
	});
	const make = openers[0].makeCommenter;
	const data = { kind: "github", repo: "o/n", target: { type: "issue", number: 3 } };
	const run = (id, attemptsMade, end) => {
		const c = make({ job: { ...data, id }, jobId: id, commentId: null, onId() {} });
		c.ended({ turn: 4 }, "unknown");
		recordRun({ job: { id, name: "github", attemptsMade, opts: { attempts: 2 }, data }, ...end, startedAt: "a", endedAt: "b" });
	};
	run("j-oom", 0, { result: { outcome: "policy", reason: "oom-killed", exitCode: 137 } });
	run("j-infra", 0, { error: new InfraRetry("never started", { reason: "container-never-started" }) });
	run("j-last", 1, { error: new InfraRetry("never started", { reason: "container-never-started" }) });
	run("j-bug", 0, { error: new Error("a bug in the worker") });
	assert.deepEqual(finishes, [
		["j-oom", 4, "policy"],
		["j-infra", 4, "retrying"],
		["j-last", 4, "failed"],
		["j-bug", 4, "failed"],
	]);
	assert.equal(records.length, 4, "the record is written either way");
	recordRun({ job: { id: "j-none", name: "github", data }, result: { outcome: "completed" }, startedAt: "a", endedAt: "b" });
	assert.equal(finishes.length, 4, "a job with no commenter settles nothing");
});

// Issue #644: an attempt refused before its container registers no commenter, so the comment the earlier attempt left
// saying "attempt ended, retrying" was never edited again. recordRun makes that edit itself, from the key's comment id.
test("a record with no commenter edits the comment an earlier attempt posted, once, from the progress key (#644)", { skip }, async () => {
	const edits = [];
	const reads = [];
	let key = { commentId: "7", snapshot: { turn: 4, steps: 3 } };
	const host = fakeHost({ postStatusComment: async () => ({ id: "7" }), editStatusComment: async (job, target, id, text) => void edits.push([id, text, target]) });
	const { recordRun } = await runStartWithRecords({
		env: { PI_LIVE_TRANSCRIPTS: "0" },
		makeAuth: async () => ({ mintToken: async () => "tok-1", selfId: 1, source: "gh" }),
		makeHost: () => host,
		readProgressKey: async ({ jobId }) => (reads.push(jobId), key),
	});
	const data = { kind: "github", repo: "o/n", target: { type: "issue", number: 3 }, statusComment: true };
	const settled = async () => {
		for (let i = 0; i < 20; i++) await new Promise((r) => setImmediate(r));
	};
	// Attempt 2 refused by a policy gate before any container: no commenter was registered for it.
	recordRun({ job: { id: "j-2", name: "github", attemptsMade: 1, opts: { attempts: 2 }, data }, result: { outcome: "policy", reason: "cost-cap" }, startedAt: "a", endedAt: "b" });
	await settled();
	assert.deepEqual(edits, [["7", "pi-dispatch job `j-2`: finished: policy. Turn 4, 3 steps.", data.target]]);
	// Nothing posted yet (an attempt 1 refused before its container): the key holds no id, and nothing is edited.
	key = null;
	recordRun({ job: { id: "j-1", name: "github", attemptsMade: 0, opts: { attempts: 2 }, data }, result: { outcome: "policy" }, startedAt: "a", endedAt: "b" });
	await settled();
	assert.equal(edits.length, 1);
	// A job that asked for no comment never reads the key; a phrase the text could hold is skipped before the read.
	key = { commentId: "7", snapshot: {} };
	const before = reads.length;
	recordRun({ job: { id: "j-3", name: "github", data: { ...data, statusComment: undefined } }, result: { outcome: "policy" }, startedAt: "a", endedAt: "b" });
	recordRun({ job: { id: "j-4", name: "github", data: { ...data, trigger: { matched: { type: "comment", phrase: "finished" } } } }, result: { outcome: "policy" }, startedAt: "a", endedAt: "b" });
	await settled();
	assert.equal(reads.length, before);
	assert.equal(edits.length, 1);
});

// Issue #644: the phrase check against the status text's every word form, with the integers collapsed.
test("statusTextMayMatch: a phrase the status comment could contain is caught, numbers and plurals included (#644)", { skip }, async () => {
	const { statusTextMayMatch } = await import("../src/start.mjs");
	for (const phrase of ["pi-dispatch", "job", "running", "finished: policy", "Turn 41", "1 step", "12 steps", "failed", "interrupted", "Phase 9 of 9", "(3/10)", "done", "`abc-7`", "retrying", "attempt ended"]) {
		assert.equal(statusTextMayMatch(phrase, "abc-7"), true, phrase);
	}
	for (const phrase of ["@pi", "/pi fix", "please fix", "Pi-Dispatch", ""]) assert.equal(statusTextMayMatch(phrase, "abc-7"), false, JSON.stringify(phrase));
	assert.equal(statusTextMayMatch(undefined, "abc-7"), false);
	assert.equal(statusTextMayMatch("my-job-id", "my-job-id"), true, "the job id is in the text");
});

// --- issue #645: durable runs ---------------------------------------------------------------------------------------

/** A clock for the durable-run tests: every window here (the recovery deadline, the orphan age) is judged on it. */
const DURABLE_NOW = Date.parse("2026-10-17T10:00:00.000Z");

/** Enough turns of the loop for the stall listener's chain: the record lookup, the pointer read, the enqueue, the record. */
async function settleDurable() {
	for (let i = 0; i < 40; i++) await new Promise((r) => setImmediate(r));
}

/**
 * The run-checkpoint module and the enqueuer as doubles: what the boot hands each is recorded, the pointer read answers
 * `pointer`, and the enqueue answers `enqueue(args)` (enqueued, by default).
 */
function durableDoubles({ pointer = null, enqueue = null } = {}) {
	const t = { opened: [], checkpointerArgs: [], pointerReads: [], enqueuerArgs: [], enqueued: [] };
	t.runCheckpointer = { open: (args) => (t.opened.push(args), { consume() {}, exit: async () => ({ skipped: "test" }), close: async () => ({ written: 0, failed: 0, skipped: 0, lastSeq: null }) }) };
	t.durable = {
		loadRunCheckpoint: async () => ({
			makeRunCheckpointer: (args) => (t.checkpointerArgs.push(args), t.runCheckpointer),
			readCheckpointPointer: async ({ runId }) => (t.pointerReads.push(runId), pointer),
		}),
		makeRecoveryEnqueuer: (args) => {
			t.enqueuerArgs.push(args);
			return async (a) => (t.enqueued.push(a), enqueue ? enqueue(a) : { enqueued: true, jobId: `${a.job.id}.r1`, n: 1, queue: "pi-jobs" });
		},
	};
	return t;
}

const ARMED_DATA = { kind: "github", repo: "o/r", target: { type: "issue", number: 7 }, flow: "fix", recover: true };
const stalledArmed = (id, over = {}) => ({ id, name: "github", data: ARMED_DATA, opts: { attempts: 2 }, attemptsMade: 1, finishedOn: 9, timestamp: DURABLE_NOW - 60_000, processedOn: DURABLE_NOW - 30_000, ...over });
const FAILED_SENTENCE = "Failed: an error stopped this job and it will not be retried further. Ask the operator to check the worker log.";

test("issue #645: with a store, the boot builds every durable dep and hands it to the processor and the opener", { skip }, async () => {
	const store = tempDir("pi-ckpt-store-");
	const t = durableDoubles({ pointer: { v: 1, host: "h" } });
	const openers = [];
	const { captured, deps, logs } = await runStart({
		// Both switches off: the checkpointer alone still builds the opener, since it reads the same file.
		env: { PI_CHECKPOINTS_DIR: store, PI_LIVE_TRANSCRIPTS: "0", PI_RUN_PROGRESS: "0" },
		makeLiveTranscriptOpener: (args) => (openers.push(args), () => ({ start() {}, finish: async () => {} })),
		durable: t.durable,
	});
	const started = logs.find((l) => l.event === "worker_started");
	assert.equal(typeof deps.workspaceCheckpointer?.snapshot, "function", "the real workspace checkpointer, over the store");
	assert.equal(deps.runCheckpointer, t.runCheckpointer, "the run checkpointer the module built");
	assert.equal(t.checkpointerArgs.length, 1, "one per worker process: its semaphore is the host-wide bound");
	const ck = t.checkpointerArgs[0];
	assert.equal(ck.checkpointer, deps.workspaceCheckpointer, "over the same store the processor restores from");
	assert.equal(ck.redis, captured.redis, "the pointer goes through the shared client");
	assert.equal(ck.hostName, started.host, "the host the manifest and the pointer name is this worker's");
	assert.equal(ck.hostQueue, null, "no declared name, no host queue: a recovery goes to the shared queue");
	assert.equal(typeof deps.runBudgetLedger?.claimSlot, "function", "the per-run ledger");
	assert.deepEqual(await deps.readCheckpointPointer({ runId: "gh-1" }), { v: 1, host: "h" });
	assert.deepEqual(t.pointerReads, ["gh-1"]);
	assert.equal(t.enqueuerArgs.length, 1);
	assert.equal(t.enqueuerArgs[0].redis, captured.redis);
	assert.equal(t.enqueuerArgs[0].queues.shared(), captured.extraClosers[0], "the shared queue is the runtime queue handle");
	assert.equal(typeof t.enqueuerArgs[0].hostQueueName, "function");
	assert.equal(typeof deps.enqueueRecovery, "function");
	await deps.enqueueRecovery({ job: { id: "gh-1", data: ARMED_DATA }, cause: "infra", pointer: {} });
	assert.equal(t.enqueued.length, 1, "the processor's enqueue IS the enqueuer the boot built");
	assert.equal(typeof deps.salvageCheckpoint, "function");
	assert.equal(deps.hostName, started.host);
	assert.equal(openers.length, 1, "built with both switches off");
	assert.equal(openers[0].transcripts, false);
	assert.equal(openers[0].progress, false);
	assert.equal(typeof openers[0].checkpoint, "function", "the opener gets the checkpoint factory");
	openers[0].checkpoint({ runId: "gh-1", attempt: 1 });
	assert.deepEqual(t.opened, [{ runId: "gh-1", attempt: 1 }], "which opens the run checkpointer per attempt");
	assert.equal(started.checkpointsDir, store, "doctor-visible: where checkpoints go");
	assert.equal(started.durableRuns, true);
	assert.deepEqual(logs.find((l) => l.event === "durable_runs"), { event: "durable_runs", checkpointsDir: store, checkpointer: true, pointerReads: true, host: started.host, time: logs.find((l) => l.event === "durable_runs").time });

	// Without a store: nothing pretends to checkpoint; the pointer read and the enqueue still exist (a stall is noticed on
	// any host), and the opener is exactly what it was.
	const plain = durableDoubles();
	const openers2 = [];
	const off = await runStart({ makeLiveTranscriptOpener: (args) => (openers2.push(args), () => ({ start() {}, finish: async () => {} })), durable: plain.durable });
	assert.equal(off.deps.workspaceCheckpointer, null);
	assert.equal(off.deps.runCheckpointer, null);
	assert.equal(plain.checkpointerArgs.length, 0);
	assert.equal(typeof off.deps.enqueueRecovery, "function");
	assert.equal("checkpoint" in openers2[0], false);
	assert.equal(off.logs.find((l) => l.event === "worker_started").durableRuns, false);
});

test("issue #645: a run-checkpoint module that cannot load is said at boot, and every armed job keeps today's path", { skip }, async () => {
	const { deps, logs } = await runStart({ env: { PI_CHECKPOINTS_DIR: tempDir("pi-ckpt-store-") }, durable: { loadRunCheckpoint: async () => { throw new Error("Cannot find module './run-checkpoint.mjs'"); } } });
	assert.ok(logs.some((l) => l.event === "run_checkpoint_unavailable"));
	assert.equal(deps.runCheckpointer, null);
	assert.equal(await deps.readCheckpointPointer({ runId: "gh-1" }), null);
});

async function durableStallBoot(t) {
	const posted = [];
	const host = fakeHost({ postStatusComment: async (_job, _target, text) => void posted.push(text) });
	const out = await runStartWithRecords({
		env: { PI_LOGS_DIR: tempDir("pi-stall-"), PI_ON_FAILURE: "/nope/pi-notify-does-not-exist" },
		makeAuth: async () => ({ mintToken: async () => "tok", selfId: 1, source: "gh" }),
		makeHost: () => host,
		now: () => DURABLE_NOW,
		durable: t.durable,
		// The progress read is ALWAYS a double here, never the boot's real one. The real one reads through the boot's
		// ioredis client, which the harness has already quit, and `quit` resolves on Valkey's OK while `status` stays
		// "ready" until the socket's close event, a later macrotask. Where a Valkey answers on the worker's default URL
		// (CI's service on 6379) the stall's read then went out on that closing socket and settled only when it closed,
		// which on a loaded runner was after `settleDurable`'s turns: `drive` returned before the enqueue, and the
		// refused case read `enqueued.length` 0 (PR #675's rerun). A test that wants a key passes its own.
		readProgressKey: t.readProgressKey ?? (async () => null),
		readStepsKey: t.readStepsKey ?? (async () => null),
	});
	const drive = async (job, err) => {
		const from = bootLines.length;
		out.handlers.failed(job, err);
		await settleDurable();
		return parseLines(bootLines.slice(from));
	};
	return { ...out, posted, drive };
}

test("issue #645: a terminal stall of an armed job with a pointer enqueues its recovery, records the crash, and comments and pages nothing", { skip }, async () => {
	const pointer = { v: 1, host: "h1", hostQueue: null, seq: 2, attempt: 1, at: DURABLE_NOW, jobDir: "job-ab12cd" };
	const t = durableDoubles({ pointer });
	const { drive, posted, records, captured } = await durableStallBoot(t);
	const kept = [];
	const chain = { pexpire: (key, ms) => (kept.push([key, ms]), chain), exec: async () => kept.map(() => [null, 1]) };
	captured.redis.multi = () => chain;
	const armed = stalledArmed("gh-s1");
	armed.data = { ...armed.data, steer: true };
	const lines = await drive(armed, await stalledError());
	assert.deepEqual(t.pointerReads, ["gh-s1"]);
	assert.equal(t.enqueued.length, 1);
	assert.deepEqual(kept, ["run:inbox:gh-s1", "run:inbox:state:gh-s1", "run:inbox:fallback:gh-s1"].map((key) => [key, 3 * 86_400_000]), "its messages wait for the recovery (#1603)");
	assert.equal(t.enqueued[0].cause, "stall");
	assert.equal(t.enqueued[0].job.id, "gh-s1", "the real queue job, whose data the recovery copies");
	assert.equal(t.enqueued[0].pointer, pointer);
	assert.deepEqual(posted, [], "the run is continuing: no failure comment");
	assert.ok(!lines.some((l) => l.event === "on_failure"), "and no page");
	assert.equal(records.length, 1, "the crashed attempt's record, which its dead processor never wrote");
	assert.equal(records[0].jobId, "gh-s1");
	assert.equal(records[0].outcome, "failed");
	assert.equal(records[0].reason, "recovery-enqueued");
	assert.equal(records[0].attempt, 1, "the attempt that crashed, not one past it");
	assert.equal(records[0].startedAt, null, "no progress key: unknown, never the re-pick's processedOn (#662)");
	assert.equal(Object.hasOwn(records[0], "progress"), false);
	assert.deepEqual(lines.filter((l) => l.event === "job_failed").map((l) => [l.jobId, l.reason]), [["gh-s1", "recovery-enqueued"]], "one terminal line, saying why");

	// A recovery's own stall goes through the same path, keyed by its RUN.
	t.enqueued.length = 0;
	t.pointerReads.length = 0;
	await drive(stalledArmed("gh-s1.r1", { data: { ...ARMED_DATA, recoveryOf: "gh-s1", recovery: 1 } }), await stalledError());
	assert.deepEqual(t.pointerReads, ["gh-s1"], "the pointer is the run's");
	assert.equal(t.enqueued.length, 1);
});

test("issue #662: the crashed attempt's record takes its start and progress from the run's progress key, read before the enqueue", { skip }, async () => {
	const pointer = { v: 1, host: "h1", hostQueue: null, seq: 2, attempt: 1, at: DURABLE_NOW, jobDir: "job-ab12cd" };
	const order = [];
	let key = null;
	const t = durableDoubles({ pointer, enqueue: async () => (order.push("enqueue"), { enqueued: true, jobId: "x.r1", n: 1, queue: "pi-jobs" }) });
	t.readProgressKey = async ({ jobId }) => (order.push(`read:${jobId}`), key);
	// Issue #1355: the steps key its writer paired with that one, by the attempt's start.
	const crashedSteps = { skill: "fix", source: "repository", commit: "a".repeat(40), steps: [{ id: "read", name: "Read" }, { id: "change", name: "Change" }], reported: true, reached: [0], last: 0 };
	t.readStepsKey = async () => ({ startedAt: DURABLE_NOW - 50_000, skillSteps: crashedSteps });
	const { drive, records } = await durableStallBoot(t);
	// The job was enqueued at DURABLE_NOW - 60 s (`stalledArmed`); its attempt started 50 s ago and ran until the stall.
	const snapshot = (over = {}) => ({ v: 1, turn: 4, steps: 7, failed: 1, interrupted: 2, running: [], recent: [], phase: null, phases: [], note: null, prior: null, startedAt: DURABLE_NOW - 50_000, updatedAt: DURABLE_NOW - 5_000, ended: false, outcome: null, ...over });

	// A live key (the attempt crashed, so it never wrote its final snapshot): its startedAt and counts.
	key = { commentId: null, snapshot: snapshot() };
	await drive(stalledArmed("gh-p1"), await stalledError());
	assert.deepEqual(order, ["read:gh-p1", "enqueue"], "read BEFORE the recovery can replace the key");
	assert.equal(records.at(-1).startedAt, new Date(DURABLE_NOW - 50_000).toISOString(), "the attempt's own start, not processedOn");
	assert.deepEqual(records.at(-1).progress, { turns: 4, steps: 7, failed: 1, interrupted: 2 });
	assert.deepEqual(records.at(-1).skillSteps, crashedSteps, "and the steps it had reached");
	// A start exactly at the enqueue time is this job's.
	key = { commentId: null, snapshot: snapshot({ startedAt: DURABLE_NOW - 60_000 }) };
	await drive(stalledArmed("gh-p1"), await stalledError());
	assert.equal(records.at(-1).startedAt, new Date(DURABLE_NOW - 60_000).toISOString());
	assert.equal(Object.hasOwn(records.at(-1), "skillSteps"), false, "a steps key of another attempt is not this one's");

	// A recovery's own stall reads the RUN's key, and takes it when its recovery wrote it (started after r1 was enqueued).
	order.length = 0;
	key = { commentId: null, snapshot: snapshot({ startedAt: DURABLE_NOW - 20_000 }) };
	await drive(stalledArmed("gh-p1.r1", { data: { ...ARMED_DATA, recoveryOf: "gh-p1", recovery: 1 }, timestamp: DURABLE_NOW - 30_000 }), await stalledError());
	assert.deepEqual(order, ["read:gh-p1", "enqueue"]);
	assert.equal(records.at(-1).startedAt, new Date(DURABLE_NOW - 20_000).toISOString());
	// r1 died before its own first write (or ran with PI_RUN_PROGRESS=0): the key is still the BASE attempt's, unended,
	// started before r1 existed. Not r1's start, not r1's counts.
	key = { commentId: null, snapshot: snapshot({ startedAt: DURABLE_NOW - 120_000 }) };
	await drive(stalledArmed("gh-p1.r1", { data: { ...ARMED_DATA, recoveryOf: "gh-p1", recovery: 1 }, timestamp: DURABLE_NOW - 30_000 }), await stalledError());
	assert.equal(records.at(-1).jobId, "gh-p1.r1");
	assert.equal(records.at(-1).startedAt, null, "the base's key is not r1's");
	assert.equal(Object.hasOwn(records.at(-1), "progress"), false);

	// An ended key (an earlier attempt's final write), no `ended` field, a start after now, before the job, zero, negative
	// or not a number, a job with no timestamp, or no key: null and no progress.
	const { ended: _e, ...noEnded } = snapshot();
	for (const k of [{ commentId: null, snapshot: snapshot({ ended: true, outcome: "failed" }) }, { commentId: null, snapshot: noEnded }, { commentId: null, snapshot: snapshot({ startedAt: DURABLE_NOW + 1 }) }, { commentId: null, snapshot: snapshot({ startedAt: DURABLE_NOW - 60_001 }) }, { commentId: null, snapshot: snapshot({ startedAt: 0 }) }, { commentId: null, snapshot: snapshot({ startedAt: -5 }) }, { commentId: null, snapshot: snapshot({ startedAt: "yesterday" }) }, null]) {
		key = k;
		await drive(stalledArmed("gh-p2"), await stalledError());
		assert.equal(records.at(-1).jobId, "gh-p2");
		assert.equal(records.at(-1).startedAt, null, JSON.stringify(k));
		assert.equal(Object.hasOwn(records.at(-1), "progress"), false, JSON.stringify(k));
	}

	key = { commentId: null, snapshot: snapshot() };
	await drive(stalledArmed("gh-p2", { timestamp: undefined }), await stalledError());
	assert.equal(records.at(-1).startedAt, null, "no enqueue time: the key cannot be tied to this job");

	// A read that rejects is no key, never a lost recovery.
	t.readProgressKey = async () => { throw new Error("boom"); };
	const b = await durableStallBoot(t);
	await b.drive(stalledArmed("gh-p3"), await stalledError());
	assert.equal(b.records.at(-1).reason, "recovery-enqueued");
	assert.equal(b.records.at(-1).startedAt, null);
});

test("issue #645: no pointer, an unarmed job, or a recovery that was not enqueued keeps today's failure comment and page", { skip }, async () => {
	const none = durableDoubles({ pointer: null });
	const a = await durableStallBoot(none);
	const lines = await a.drive(stalledArmed("gh-n1"), await stalledError());
	assert.deepEqual(a.posted, [FAILED_SENTENCE]);
	assert.equal(lines.filter((l) => l.event === "on_failure").length, 1);
	assert.deepEqual(lines.find((l) => l.event === "job_recovery_skipped"), { event: "job_recovery_skipped", jobId: "gh-n1", reason: "no-checkpoint", host: lines.find((l) => l.event === "job_recovery_skipped").host, time: new Date(DURABLE_NOW).toISOString() });
	assert.equal(none.enqueued.length, 0);
	assert.equal(a.records.length, 0, "no recovery record: the job_failed line and the comment are today's");

	// Unarmed: the pointer is never even read.
	a.posted.length = 0;
	await a.drive(stalledArmed("gh-n2", { data: { ...ARMED_DATA, recover: undefined } }), await stalledError());
	assert.deepEqual(none.pointerReads, ["gh-n1"]);
	assert.deepEqual(a.posted, [FAILED_SENTENCE]);

	// A pointer, but the enqueue says no (the cap, a Valkey fault): today's path, loudly.
	const refused = durableDoubles({ pointer: { v: 1, host: "h1" }, enqueue: async () => ({ enqueued: false, reason: "enqueue-failed" }) });
	const b = await durableStallBoot(refused);
	const bl = await b.drive(stalledArmed("gh-n3"), await stalledError());
	assert.equal(refused.enqueued.length, 1);
	assert.deepEqual(b.posted, [FAILED_SENTENCE]);
	assert.equal(bl.filter((l) => l.event === "on_failure").length, 1);
	assert.equal(b.records.length, 0);

	// An enqueue that throws (it must not, and if it does the run is still not dropped in silence).
	const throwing = durableDoubles({ pointer: { v: 1, host: "h1" }, enqueue: async () => { throw new Error("boom"); } });
	const c = await durableStallBoot(throwing);
	const cl = await c.drive(stalledArmed("gh-n4"), await stalledError());
	assert.deepEqual(c.posted, [FAILED_SENTENCE]);
	assert.ok(cl.some((l) => l.event === "job_recovery_enqueue_failed"));

	// A failure that is not a stall never asks: the processor owns that path.
	const d = durableDoubles({ pointer: { v: 1, host: "h1" } });
	const e = await durableStallBoot(d);
	await e.drive(stalledArmed("gh-n5"), new Error("boom"));
	assert.equal(d.pointerReads.length, 0);
	assert.deepEqual(e.posted, [FAILED_SENTENCE]);
});

test("issue #645: the host-lost sweep is built over the recovery queues and the shared client, runs as a reaper, and tells a lost run", { skip }, async () => {
	// The sweep's own decisions (the deadline on an injected clock, the ZREM claim, waiting vs started) are driven against a
	// real queue in recovery-queue.test.mjs; here, what the boot hands it and what its `onLost` does. The harness closes the
	// boot's clients when the boot returns, so the factory is a seam rather than a live sweep.
	const posted = [];
	const built = [];
	let swept = 0;
	let handed = null;
	const out = await runStartWithRecords({
		env: { PI_ON_FAILURE: "/nope/pi-notify-does-not-exist" },
		makeAuth: async () => ({ mintToken: async () => "tok", selfId: 1, source: "gh" }),
		makeHost: () => fakeHost({ postStatusComment: async (_job, _target, text) => void posted.push(text) }),
		now: () => DURABLE_NOW,
		makeRetentionSweep: (args) => ((handed = args), { start() {}, sweepOnce: async () => {}, close: async () => {} }),
		durable: { makeHostLostSweep: (args) => (built.push(args), async () => (swept++, { claimed: 0, removed: 0, settled: 0 })) },
	});
	assert.equal(built.length, 1);
	assert.equal(built[0].redis, out.captured.redis);
	assert.equal(built[0].queues.shared(), out.captured.extraClosers[0], "routed through the same queue handles the enqueue uses");
	assert.equal(built[0].now(), DURABLE_NOW, "on the boot's clock");
	// The registry read that tells a delayed recovery from a lost one. The harness has closed the boot's client by now, so
	// the read cannot be answered: null, which extends a deadline, never an empty fleet, which would fail the run.
	assert.equal(typeof built[0].liveHosts, "function");
	assert.equal(await built[0].liveHosts(), null);
	// Issue #1062: a registry read in part is not known either. h2's row does not answer within the read's bound, and h2
	// may be the recovery's host, still beating: null extends its deadline, where a fleet of h1 alone would fail the run.
	const registry = out.captured.redis;
	const row = (name) => ({ name, beatAt: String(DURABLE_NOW) });
	Object.assign(registry, { smembers: async () => ["h1", "h2"], hgetall: (key) => (key === "host:h:h2" ? new Promise(() => {}) : Promise.resolve(row("h1"))), pttl: async () => 60_000 });
	assert.equal(await built[0].liveHosts(), null, "a listing that is not whole is never a fleet without the host it could not read");
	registry.hgetall = async (key) => row(key.slice("host:h:".length));
	assert.deepEqual([...(await built[0].liveHosts())].sort(), ["h1", "h2"], "a whole listing names its hosts");
	// Issue #1036: h2's row is a key of the wrong type, which anyone with the Valkey's URL can write. Valkey answered, and
	// answers the same every time: h2 counts as live and the listing still says who is gone, where null extended every
	// recovery's deadline for as long as that key existed.
	registry.hgetall = (key) => (key === "host:h:h2" ? Promise.reject(Object.assign(new Error("WRONGTYPE Operation against a key holding the wrong kind of value"), { name: "ReplyError" })) : Promise.resolve(row("h1")));
	assert.deepEqual([...(await built[0].liveHosts())].sort(), ["h1", "h2"], "a row answered with an error is a live host's, and the listing is known");
	await settleDurable();
	assert.equal(swept, 1, "run once at boot");
	await handed.reapers.find((r) => r.name === "recovery_host_lost").reap();
	assert.equal(swept, 2, "and on every retention tick");
	const id = "gh-hl.r1";
	const from = bootLines.length;
	await built[0].onLost({ id, name: "github", data: { ...ARMED_DATA, recoveryOf: "gh-hl", recovery: 1 }, opts: { attempts: 1 }, timestamp: DURABLE_NOW - 1 });
	await settleDurable();
	const lines = parseLines(bootLines.slice(from));
	assert.equal(posted.length, 1);
	assert.match(posted[0], /^Failed: this run stopped, and the worker that holds its checkpoint did not continue it in time/);
	assert.deepEqual(lines.filter((l) => l.event === "on_failure").map((l) => l.jobId), [id], "the operator is paged");
	assert.deepEqual(out.records.map((r) => [r.jobId, r.outcome, r.reason, r.endedAt]), [[id, "failed", "recovery-host-lost", new Date(DURABLE_NOW).toISOString()]], "and the history says the run ended");
});

test("issue #645: the boot sweeps orphaned job dirs older than the job timeout, keeps what a pointer of this host names, and salvage takes that one", { skip }, async () => {
	const { makeRedisClient } = await import("../src/connection.mjs");
	const { checkpointPointerKey } = await import("../src/run-checkpoint.mjs");
	const name = `rqsv-${process.pid}`;
	const jobsDir = tempDir("pi-jobs-orphans-");
	const outside = tempDir("pi-jobs-outside-");
	writeFileSync(join(outside, "keep.txt"), "mine");
	const mk = (dir, ageMs) => {
		mkdirSync(join(jobsDir, dir, "workspace"), { recursive: true });
		mkdirSync(join(jobsDir, dir, "session"), { recursive: true });
		writeFileSync(join(jobsDir, dir, "session", "current.jsonl"), "{\"a\":1}\n");
		const at = new Date(DURABLE_NOW - ageMs);
		utimesSync(join(jobsDir, dir), at, at);
	};
	mk("job-old001", 2 * 3600 * 1000);
	mk("job-young1", 60 * 1000);
	mk("job-point1", 2 * 3600 * 1000);
	symlinkSync(outside, join(jobsDir, "job-link01"));
	const redis = makeRedisClient(VALKEY_URL);
	redis.on("error", () => {});
	const runId = `gh-salv-${process.pid}`;
	await redis.set(checkpointPointerKey(runId), JSON.stringify({ v: 1, host: name, hostQueue: `pi-jobs@${name}`, seq: 3, attempt: 1, at: DURABLE_NOW, jobDir: "job-point1" }), "PX", 60_000);
	const snaps = [];
	const manifest = { seq: 3, transcript: { bytes: 2 }, workspace: { baseSha: "b".repeat(40), git: { branch: null } }, piVersion: "1.2.0", imageDigest: null, venue: "local", provider: "anthropic", model: "m" };
	try {
		const { deps, logs } = await runStart({
			env: { VALKEY_URL, PI_WORKER_NAME: name, PI_JOBS_DIR: jobsDir, PI_CHECKPOINTS_DIR: tempDir("pi-ckpt-store-") },
			now: () => DURABLE_NOW,
			durable: { makeWorkspaceCheckpointer: () => ({ readManifest: async () => ({ ok: true, manifest }), snapshot: async (a) => (snaps.push(a), { ok: true, seq: a.seq }), sweep: async () => ({ removed: 0, kept: 0 }) }) },
		});
		assert.equal(existsSync(join(jobsDir, "job-old001")), false, "an orphan past the job timeout is gone");
		assert.equal(existsSync(join(jobsDir, "job-young1")), true, "a young one could be another process's running job");
		assert.equal(existsSync(join(jobsDir, "job-point1")), true, "the dir a pointer of this host names is kept for its salvage");
		assert.equal(existsSync(join(jobsDir, "job-link01")), true, "a link is never removed through");
		assert.equal(existsSync(join(outside, "keep.txt")), true, "nor followed");
		assert.deepEqual(logs.find((l) => l.event === "job_dirs_swept"), { event: "job_dirs_swept", removed: 1, kept: 3, failed: 0, host: name, time: new Date(DURABLE_NOW).toISOString() });
		// The recovery, landing here, salvages it: one checkpoint of kind salvage past the pointer's seq, then the dir goes.
		const pointer = JSON.parse(await redis.get(checkpointPointerKey(runId)));
		assert.deepEqual(await deps.salvageCheckpoint({ runId, pointer, attempt: 2 }), { salvaged: true, seq: 4 });
		assert.equal(snaps[0].kind, "salvage");
		assert.equal(snaps[0].workspace, join(jobsDir, "job-point1", "workspace"));
		assert.equal(existsSync(join(jobsDir, "job-point1")), false);
	} finally {
		await redis.del(checkpointPointerKey(runId)).catch(() => {});
		redis.disconnect();
	}
});

test("issue #645: a `.rN` job's record settles its RUN's status comment as retrying, and reads the run's progress key", { skip }, async () => {
	const openers = [];
	const finishes = [];
	const reads = [];
	const edits = [];
	const host = fakeHost({ postStatusComment: async () => ({ id: "7" }), editStatusComment: async (job, target, id, text) => void edits.push([id, text]) });
	const { recordRun } = await runStartWithRecords({
		env: { PI_LIVE_TRANSCRIPTS: "0" },
		makeAuth: async () => ({ mintToken: async () => "tok-1", selfId: 1, source: "gh" }),
		makeHost: () => host,
		makeLiveTranscriptOpener: (args) => (openers.push(args), () => ({ start() {}, finish: async () => {} })),
		makeStatusCommenter: ({ jobId }) => ({ start() {}, update() {}, commentId: () => "7", finish: async (s, outcome) => void finishes.push([jobId, outcome]) }),
		readProgressKey: async ({ jobId }) => (reads.push(jobId), { commentId: "7", snapshot: { turn: 2, steps: 1 } }),
	});
	const data = { kind: "github", repo: "o/n", target: { type: "issue", number: 3 }, statusComment: true };
	// The opener registers the commenter under the id runContainer hands it: the RUN id (index.mjs `runIdOf`).
	const c = openers[0].makeCommenter({ job: { ...data, id: "gh-r" }, jobId: "gh-r", commentId: null, onId() {} });
	c.ended({ turn: 4 }, "unknown");
	// The crashed attempt's record (the processor's infra exit, or the stall listener): the run is retrying, not failed.
	recordRun({ job: { id: "gh-r", name: "github", attemptsMade: 0, opts: { attempts: 2 }, data }, result: { outcome: "failed", reason: "recovery-enqueued" }, startedAt: "a", endedAt: "b" });
	assert.deepEqual(finishes, [["gh-r", "retrying"]]);
	// The recovery's own record: the same comment, found through the run's key, with the record's outcome.
	recordRun({ job: { id: "gh-r.r1", name: "github", attemptsMade: 0, opts: { attempts: 1 }, data: { ...data, recoveryOf: "gh-r", recovery: 1 } }, result: { outcome: "completed" }, startedAt: "a", endedAt: "b" });
	await settleDurable();
	assert.deepEqual(reads, ["gh-r"], "the run's progress key, never `gh-r.r1`'s");
	assert.equal(edits.length, 1);
	assert.match(edits[0][1], /`gh-r`/, "the comment names the run");
});

test("issue #645: the processor gets the run-record reader (local file first), so a recovery sees its base run's settled record", { skip }, async () => {
	const logsDir = tempDir("pi-readrecord-");
	writeFileSync(join(logsDir, "gh-base.json"), `${JSON.stringify(lostLockRecord("gh-base"))}\n`);
	writeFileSync(join(logsDir, "gh-bad.json"), "{not json");
	const { deps } = await runStart({ env: { PI_LOGS_DIR: logsDir } });
	assert.equal(typeof deps.readRecord, "function");
	assert.deepEqual(await deps.readRecord("gh-base"), lostLockRecord("gh-base"));
	assert.equal(await deps.readRecord("gh-none"), null);
	assert.equal(await deps.readRecord("gh-bad"), null, "an unreadable record is no answer, never a settled run");
	// On a fleet the base attempt may have run elsewhere: the mirror answers what this host's files cannot.
	const asked = [];
	const fleet = await runStart({ env: { PI_LOGS_DIR: logsDir, PI_WORKER_NAME: `rr-${process.pid}` }, readMirroredRecord: async (_r, id) => (asked.push(id), lostLockRecord("repeat:a:1")) });
	assert.deepEqual(await fleet.deps.readRecord("repeat:a:1"), lostLockRecord("repeat:a:1"));
	assert.deepEqual(asked, ["repeat_a_1"]);
});

test("issue #811: the run-record reader holds each side to the caller's rule, so a stale record on this host hides nothing in the fleet's copy", { skip }, async () => {
	const logsDir = tempDir("pi-readrecord-keep-");
	const stale = lostLockRecord("gh-again", { startedAt: "2026-09-01T10:00:00.000Z", endedAt: "2026-09-01T10:04:00.000Z" });
	const own = lostLockRecord("gh-again");
	writeFileSync(join(logsDir, "gh-again.json"), `${JSON.stringify(stale)}\n`);
	const asked = [];
	const fleet = await runStart({ env: { PI_LOGS_DIR: logsDir, PI_WORKER_NAME: `rk-${process.pid}` }, readMirroredRecord: async (_r, id) => (asked.push(id), own) });
	const recent = (record) => Date.parse(record.startedAt) >= Date.parse("2026-10-01T00:00:00.000Z");
	assert.deepEqual(await fleet.deps.readRecord("gh-again", { keep: recent }), own, "this host's stale record fails the rule, so the fleet's copy answers");
	assert.deepEqual(asked, ["gh-again"]);
	assert.deepEqual(await fleet.deps.readRecord("gh-again"), stale, "without a rule this host's record answers, as before");
	assert.deepEqual(asked, ["gh-again"], "and the fleet's copy is not asked");
	assert.equal(await fleet.deps.readRecord("gh-again", { keep: () => false }), null, "a record no side passes is none");
});

test("issue #645: a returned recovery-failed pages once and comments nothing more; lost after returning, it still pages once and never comments", { skip }, async () => {
	const logsDir = tempDir("pi-recfailed-");
	const { handlers, drive, posted } = await lostLockBoot({ env: { PI_LOGS_DIR: logsDir } });
	const fired = async (fn) => {
		const from = bootLines.length;
		fn();
		await settleDurable();
		return parseLines(bootLines.slice(from)).filter((l) => l.event === "on_failure");
	};
	const paid = await fired(() => handlers.completed({ id: "gh-r.r1" }, { outcome: "failed", reason: "recovery-failed", budgetReserved: true }));
	assert.deepEqual(paid.map((l) => l.jobId), ["gh-r.r1"], "a paid terminal: the operator is paged");
	assert.deepEqual(posted, [], "the processor posted its own sentence; the listener adds none");
	assert.equal((await fired(() => handlers.completed({ id: "gh-q" }, { outcome: "failed", reason: "something-else" }))).length, 0, "no other returned failure pages");
	// Issue #1592: a job its subscription's limit ended after its tools ran is returned too, and lost after returning it is still
	// one page and no second comment.
	assert.deepEqual((await fired(() => handlers.completed({ id: "gh-t" }, { outcome: "failed", reason: "subscription-limit-after-tools", budgetReserved: true }))).map((l) => l.jobId), ["gh-t"]);
	writeFileSync(join(logsDir, "gh-tl.json"), `${JSON.stringify(lostLockRecord("gh-tl", { outcome: "failed", reason: "subscription-limit-after-tools" }))}\n`);
	const limited = await drive(lostLockJob("gh-tl"), await stalledError());
	assert.deepEqual([limited.filter((l) => l.event === "on_failure").length, limited.some((l) => l.event === "job_failed")], [1, false]);
	assert.deepEqual(posted, []);
	// The same result, then the lock lost (Valkey away as it finished): one page, no failure comment on top.
	writeFileSync(join(logsDir, "gh-l.r1.json"), `${JSON.stringify(lostLockRecord("gh-l.r1", { outcome: "failed", reason: "recovery-failed" }))}\n`);
	const lost = await drive(lostLockJob("gh-l.r1", { data: { ...ARMED_DATA, recoveryOf: "gh-l", recovery: 1 } }), await stalledError());
	assert.deepEqual(posted, []);
	assert.equal(lost.filter((l) => l.event === "on_failure").length, 1);
	assert.ok(!lost.some((l) => l.event === "job_failed"));
	assert.equal(lost.filter((l) => l.event === "job_lost_lock_after_completion" && l.reason === "recovery-failed").length, 1);
	// A crashed attempt already handed to a recovery (its record says recovery-enqueued): nothing is owed at all.
	writeFileSync(join(logsDir, "gh-e.json"), `${JSON.stringify(lostLockRecord("gh-e", { outcome: "failed", reason: "recovery-enqueued" }))}\n`);
	const handed = await drive(lostLockJob("gh-e", { data: ARMED_DATA }), await stalledError());
	assert.deepEqual(posted, []);
	assert.ok(!handed.some((l) => l.event === "on_failure" || l.event === "job_failed"));
	// A failed record of another reason keeps the failure path: the comment and the page.
	writeFileSync(join(logsDir, "gh-f.json"), `${JSON.stringify(lostLockRecord("gh-f", { outcome: "failed", reason: "infra" }))}\n`);
	const other = await drive(lostLockJob("gh-f"), await stalledError());
	assert.deepEqual(posted, [FAILED_SENTENCE]);
	assert.equal(other.filter((l) => l.event === "on_failure").length, 1);
});

// Issue #1416: the last wire of everyone's lists. Each piece has its own test; without this one a boot that forgot to hand the
// preflight the lists would start every job past a block nobody holds.
test("issue #1416: a job is refused where the proxy does not hold a host everyone blocks, on Docker and on Podman", { skip }, async () => {
	const dir = tempDir("pi-lists-boot-");
	writeFileSync(join(dir, "egress-allowlist.conf"), "api.example.com\n");
	const { makeEgressPreflight } = await import("../src/egress.mjs");
	const spawnFn = (_bin, args) => {
		const child = Object.assign(new EventEmitter(), { stdout: new EventEmitter(), stderr: new EventEmitter(), kill() {} });
		setImmediate(() => { if (args[0] === "inspect") child.stdout.emit("data", "running\n"); child.emit("close", 0); });
		return child;
	};
	let holds = false;
	const names = [];
	const lists = (o) => (names.push(o.host), { ...makeEgressWiring({ ...o, dir, log: () => {}, held: async () => (holds ? { held: true } : { held: false, why: "blocklist" }) }), start: () => ({ close: async () => {} }) });
	const { deps } = await runStart({
		env: { PI_BACKENDS: "local,podman", PI_WORKER_NAME: "mini1" }, makeAuth: async () => ({ source: "env", getToken: async () => "t" }), makeHost: () => fakeHost(),
		makePodmanBackend: (o) => realPodmanBackend({ ...o, makeImagePreflight: () => async () => ({ ok: true }), spawnFn }),
		durable: { makeEgressWiring: lists, makeEgressPreflight: (o) => makeEgressPreflight({ ...o, spawnFn }) },
	});
	assert.deepEqual(names, ["mini1"], "what is refused here is counted under this machine's name");
	for (const backend of ["local", "podman"]) {
		const ask = () => deps.egressPreflight({ kind: "github", repo: "acme/web", backend });
		writeFileSync(join(dir, "egress-blocklist.conf"), "");
		assert.equal((await ask()).listsUnheld, undefined, `${backend}: nothing is blocked, so nothing has to hold`);
		writeFileSync(join(dir, "egress-blocklist.conf"), "ads.example.com\n");
		assert.equal((await ask()).listsUnheld, "blocklist", backend);
		holds = true;
		assert.equal((await ask()).listsUnheld, undefined, `${backend}: the proxy holds it`);
		holds = false;
	}
});

// Issue #1361: a retirement that was cut short goes on at the next start, and its worker must take no job meanwhile.
test("issue #1361: a machine that is being retired starts and takes no job", { skip }, async () => {
	const { RETIRE_HOLD } = await import("../src/consumer-supervision.mjs");
	for (const [said, held] of [["hold", [RETIRE_HOLD]], ["go", []]]) {
		const holds = [];
		await runStart({
			makeAuth: async () => ({ source: "env", getToken: async () => "t" }), makeHost: () => fakeHost(),
			consumerSupervisor: { attach: () => {}, hold: (why) => void holds.push(why), snapshot: () => "" }, durable: { machineBeforeWorker: async () => said },
		});
		assert.deepEqual(holds, held, said);
	}
});

// Issue #1422: what the listeners do with a job its machine lost. The decision is host-outage.test.mjs's; here it is told.
test("issue #1422: a job that waits for its machine is not said to have ended; one given up on fails once, as any other", { skip }, async () => {
	const logsDir = tempDir("pi-hostfault-");
	const asked = [];
	let waits = true, keeping = null;
	const makeDiskKeeping = (opts) => {
		keeping = opts;
		return {
			guard: { first: async () => void asked.push("first look"), attach: () => void asked.push("held worker"), sweep: async () => {} },
			outage: { note: async (job, error) => void asked.push(["note", job.id, error.reason]), candidate: (job, err) => err?.reason === "container-exit-unknown", adopt: async (job, err, o = {}) => (asked.push(["adopt", job.id, err?.reason ?? null, o.stalled === true, ...(o.asked === undefined ? [] : [o.asked])]), waits), ended: () => {}, ran: (job, held) => void asked.push(["slot", job.id, held]), slotKept: async () => true },
			start: () => {}, close: async () => {},
		};
	};
	const { handlers, deps, captured, drive, posted } = await lostLockBoot({ env: { PI_LOGS_DIR: logsDir }, makeDiskKeeping });
	assert.deepEqual(asked.splice(0), ["first look", "held worker"], "a machine that starts full takes no first job");
	const failed = async (job, err) => {
		const from = bootLines.length;
		handlers.failed(job, err);
		await settleDurable();
		return parseLines(bootLines.slice(from)).filter((l) => ["job_failed", "on_failure"].includes(l.event)).map((l) => l.event);
	};
	const infra = () => Object.assign(new Error("gone"), { reason: "container-exit-unknown", budgetReserved: true });
	assert.deepEqual(await failed(lostLockJob("gh-1"), infra()), [], "no failure line and no page while it waits");
	assert.deepEqual(posted, []);
	assert.deepEqual(asked.splice(0), [["adopt", "gh-1", "container-exit-unknown", false, false]], "one the processor never judged failed before a container was asked for");
	// The day is over: the ordinary end, once.
	const from = bootLines.length;
	keeping.giveUp(lostLockJob("gh-1"), {}, "host-wait-expired");
	await settleDurable();
	assert.deepEqual(parseLines(bootLines.slice(from)).filter((l) => ["job_failed", "on_failure"].includes(l.event)).map((l) => l.event).sort(), ["job_failed", "on_failure"]);
	assert.match(posted.splice(0).join(), /^Failed: the machine this job ran on was not well again within a day/);
	// One that goes back in line keeps the mark of its last try, and its pool's choice, for as long as it waits (issue #1869).
	const { modelAttemptIdOf, modelAttemptKey } = await import("../src/model-attempts.mjs"), { identityForModelSelection, modelSelectionKey } = await import("../src/model-selection-state.mjs");
	const back = { id: "gh-5", queueName: "pi-jobs", timestamp: 1, data: { kind: "github", repo: "o/r", modelSelection: { strategy: "random", candidates: ["openai/a", "openai/b"] }, modelSelectionGeneration: "12345678-1234-4234-8234-123456789abc" } };
	const { persist, get } = captured.redis, looked = [];
	captured.redis.persist = async (key) => void looked.push(key);
	captured.redis.get = async (key) => (looked.push(key), null);
	await keeping.afterRetry(back);
	Object.assign(captured.redis, { persist, get });
	assert.ok(looked.includes(modelAttemptKey(modelAttemptIdOf("pi-jobs", "gh-5"))), "its mark");
	assert.ok(looked.includes(modelSelectionKey(identityForModelSelection(back, { queueName: "pi-jobs" }))), "its choice");
	// A stall with no record, and an infrastructure failure of this attempt whose lock was lost: both are asked.
	await drive(lostLockJob("gh-2"), await stalledError());
	writeFileSync(join(logsDir, "gh-3.json"), `${JSON.stringify(lostLockRecord("gh-3", { outcome: "failed", reason: "container-exit-unknown", hostWait: "disk-full" }))}\n`);
	await drive(lostLockJob("gh-3"), await stalledError());
	assert.deepEqual(asked.splice(0), [["adopt", "gh-2", null, true], ["adopt", "gh-3", "container-exit-unknown", false]]);
	assert.deepEqual(posted, []);
	// One whose record does not say that it waits has ended, and all that its end does was done.
	writeFileSync(join(logsDir, "gh-3b.json"), `${JSON.stringify(lostLockRecord("gh-3b", { outcome: "failed", reason: "container-exit-unknown" }))}\n`);
	await drive(lostLockJob("gh-3b"), await stalledError());
	assert.deepEqual([asked.splice(0), posted.splice(0)], [[], [FAILED_SENTENCE]]);
	// One the machine did not lose fails at once, and is told.
	waits = false;
	assert.deepEqual((await failed(lostLockJob("gh-4"), infra())).sort(), ["job_failed", "on_failure"]);
	assert.deepEqual(posted.splice(0), [FAILED_SENTENCE]);
	asked.length = 0;
	captured.recordRun({ job: { id: "gh-5", name: "github", attemptsMade: 0, opts: { attempts: 2 }, data: { kind: "github" } }, error: infra(), startedAt: "a", endedAt: "b" });
	deps.noteRunSlot({ id: "gh-5" }, true);
	assert.deepEqual(asked, [["note", "gh-5", "container-exit-unknown"], ["slot", "gh-5", true]]);
	assert.equal(await deps.hostRetrySlot({ id: "gh-5" }), true);
	await keeping.tell(lostLockJob("gh-6"));
	assert.equal(posted.length, 1);
	assert.match(posted[0], /^Interrupted by the machine it ran on, not by this task/);
});

// The last attempt of a lost job is not its end: what an end does cannot be taken back, so none of it is done before the job is
// given up on, and then all of it, once, also by a worker that started since.
test("issue #1422: nothing that a job's end does happens while it waits for its machine, and all of it once it runs no more", { skip }, async () => {
	const { InfraRetry } = await import("../src/processor.mjs");
	const { makeWorkStore } = await import("../src/work-record.mjs");
	const { FOLDER_TASKS_KEY, folderTaskCountKey, makeFolderTasks, queuedStep } = await import("../src/folder-tasks.mjs");
	const { hostRetryKey, lostClaimKey, lostField } = await import("../src/host-lost.mjs");
	const { makeRecordWriter: realRecordWriter } = await import("../src/run-history.mjs");
	const logsDir = tempDir("pi-lostend-");
	const feed = feedRecorder();
	const posted = [], edits = [];
	let keeping = null, waits = true;
	const makeDiskKeeping = (opts) => {
		keeping = opts;
		return { guard: { first: async () => {}, attach: () => {}, sweep: async () => {} }, start: () => {}, close: async () => {},
			outage: { note: async () => {}, candidate: (_job, err) => err?.name === "InfraRetry", adopt: async (_job, err) => Boolean(err?.hostWait) && waits, judge: async () => null, ended: () => {}, ran: () => {}, slotKept: async () => false } };
	};
	const host = fakeHost({ postStatusComment: async (_job, _target, text) => (posted.push(text), { id: "7" }), editStatusComment: async (_job, _target, _id, text) => void edits.push(text) });
	const repo = `acme/lost-${process.pid}`;
	await runStart({
		env: { PI_LOGS_DIR: logsDir, PI_LIVE_TRANSCRIPTS: "0", PI_LIFECYCLE_FEED: "1", PI_ON_FAILURE: "/nope/pi-notify-does-not-exist" },
		makeAuth: async () => ({ mintToken: async () => "tok", selfId: 1, source: "gh" }), makeHost: () => host, makeRecordWriter: realRecordWriter,
		makeLifecycleFeed: feed.makeLifecycleFeed, makeDiskKeeping,
		readProgressKey: async () => ({ commentId: "7", snapshot: { turn: 4, steps: 3 } }),
		whileRunning: async ({ captured, handlers }) => {
			const { redis } = captured;
			const work = makeWorkStore({ redis }), tasks = makeFolderTasks({ redis });
			const { item } = await tasks.add({ project: `lost${process.pid}`, folder: "/srv/site", by: "ops", title: "Shrink it", flow: "tidy" });
			const queued = await tasks.step(item, (t, at) => queuedStep(t, { host: "mini1", jobId: "ft-1", at }));
			const lost = (reason = "container-exit-unknown") => Object.assign(new InfraRetry("gone", { reason, budgetReserved: true }), { hostWait: { cause: "runtime-not-answering" } });
			const jobs = [
				{ id: "gh-lost", queueName: "pi-jobs", data: { kind: "github", repo, flow: "fix", target: { type: "issue", number: 7 }, statusComment: true } },
				{ id: "ft-1", queueName: "pi-jobs", data: { kind: "local", folder: "/srv/site", flow: "tidy", folderTask: { item, n: queued.run.n } } },
			];
			const ran = (job) => ({ ...job, name: job.data.kind, attemptsMade: 1, timestamp: LOST_LOCK_CREATED, opts: { attempts: 2 } });
			const failed = (job) => ({ ...ran(job), attemptsMade: 2, finishedOn: 9 });
			const ends = () => feed.lines.filter(([event]) => event === "ended").map(([, f]) => [f.jobId, f.outcome, f.reason]);
			const workRun = async () => (await work.read(`github:${repo}#7`)).record?.runs?.[0];
			const at = new Date(LOST_LOCK_CREATED + 60_000).toISOString();
			try {
				for (const job of jobs) {
					captured.recordRun({ job: ran(job), error: lost(), startedAt: at, endedAt: at });
					handlers.failed(failed(job), lost());
				}
				await settleDurable();
				for (let i = 0; i < 50 && !(await workRun()); i++) await new Promise((r) => setTimeout(r, 20));
				assert.deepEqual(ends(), []);
				assert.equal((await workRun()).final, false);
				assert.equal((await tasks.read(item)).run.state, "queued", "or the folder would refuse its second run");
				assert.match(edits.join(), /retr/i);
				assert.equal(JSON.parse(readFileSync(join(logsDir, "gh-lost.json"), "utf8")).hostWait, "runtime-not-answering");
				// A person cancels the first; nothing shows that the second was cut short.
				keeping.giveUp(failed(jobs[0]), {}, "operator-cancel");
				keeping.giveUp(failed(jobs[1]), {}, "host-cut-unproven");
				for (let i = 0; i < 50 && ((await tasks.read(item)).run.state !== "ended" || !(await workRun()).final); i++) await new Promise((r) => setTimeout(r, 20));
				await settleDurable();
				assert.deepEqual(ends().sort(), [["ft-1", "failed", "container-exit-unknown"], ["gh-lost", "policy", "operator-cancel"]], "once each");
				const run = await workRun();
				assert.deepEqual([run.final, run.outcome, run.reason, run.attempts.length], [true, "policy", "operator-cancel", 1]);
				assert.equal((await tasks.read(item)).run.state, "ended");
				const kept = JSON.parse(readFileSync(join(logsDir, "gh-lost.json"), "utf8"));
				assert.deepEqual([kept.outcome, kept.reason, "hostWait" in kept], ["policy", "operator-cancel", false]);
				assert.equal(posted.filter((t) => /^Cancelled while it waited for its machine/.test(t)).length, 1);
				// One that could not be put in line ends at once, whole.
				waits = false; feed.lines.length = 0;
				const third = { ...jobs[0], id: "gh-third" };
				captured.recordRun({ job: ran(third), error: lost(), startedAt: at, endedAt: at });
				handlers.failed(failed(third), lost());
				await settleDurable();
				for (let i = 0; i < 50 && ends().length === 0; i++) await new Promise((r) => setTimeout(r, 20));
				assert.deepEqual(ends(), [["gh-third", "failed", "container-exit-unknown"]]);
				// The same of one whose lock was lost as it failed: its own record says that it waits, and it does not.
				feed.lines.length = 0;
				const fourth = { ...jobs[0], id: "gh-fourth" };
				captured.recordRun({ job: ran(fourth), error: lost(), startedAt: at, endedAt: at });
				await settleDurable();
				assert.deepEqual(ends(), []);
				handlers.failed(failed(fourth), await stalledError());
				for (let i = 0; i < 50 && ends().length === 0; i++) await new Promise((r) => setTimeout(r, 20));
				await settleDurable();
				assert.deepEqual(ends(), [["gh-fourth", "failed", "container-exit-unknown"]]);
				assert.equal("hostWait" in JSON.parse(readFileSync(join(logsDir, "gh-fourth.json"), "utf8")), false, "nor does its page say so for ever");
				// And while a job waits, whoever asks after it is not told that it failed.
				const job = { ...failed(jobs[0]), getState: async () => "failed" };
				const row = JSON.stringify({ v: 1, host: "mini1", queue: "pi-jobs", id: "gh-lost", born: LOST_LOCK_CREATED, attemptsMade: 2, at: 1, began: 1, cause: "disk-full", container: "c", venue: "local" });
				const { jobStateNow } = await import("../src/host-lost.mjs");
				const queue = { name: "pi-jobs", client: Promise.resolve(redis) };
				assert.equal(await jobStateNow(queue, job), "failed");
				await redis.set(lostClaimKey(job), row, "PX", 60_000);
				await redis.hset(hostRetryKey("mini1"), lostField("pi-jobs", job), row);
				assert.equal(await jobStateNow(queue, job), "waiting");
			} finally {
				await redis.hdel(hostRetryKey("mini1"), lostField("pi-jobs", failed(jobs[0])));
				await redis.hdel(FOLDER_TASKS_KEY, item);
				await redis.del(folderTaskCountKey(FOLDER_TASKS_KEY));
			}
		},
	});
});

// Issue #761: a newer pi-dispatch's `failed` record of THIS attempt. Its reason is not core, so this build cannot tell a
// run handed to a recovery from one that failed; the attempt ended on that host, which decided what came next. The job
// takes the terminal failure path without its comment: what the job held is closed and the operator is paged once.
const NEWER_POINTER = { v: 1, host: "h1", hostQueue: null, seq: 2, attempt: 1, at: DURABLE_NOW, jobDir: "job-ab12cd" };
/** A run record of `id` as its file holds it: a newer release's (`v` 2) unless `v` says otherwise, null for none (a v1 record). */
const newerRecordText = (id, fields = {}, v = 2) => `${JSON.stringify({ ...lostLockRecord(id, { outcome: "failed", reason: "infra", startedAt: new Date(DURABLE_NOW - 50_000).toISOString(), endedAt: new Date(DURABLE_NOW - 40_000).toISOString(), ...fields }), futureField: { kept: "by that release" }, ...(v === null ? {} : { v }) })}\n`;

/**
 * A boot whose failure hook is a REAL script appending its argv, one line per page (as the end-to-end hook test above),
 * whose record writer is the real one (so a record written over the newer one shows on disk), with a checkpoint pointer
 * for every run unless `pointer` says otherwise (so a fall-through to the stall recovery enqueues one), driven WHILE
 * the boot's Valkey client is live, so the run's inbox and held replies really close or stay open. `body` gets the
 * drive and what it observes.
 */
async function newerFailedBoot({ env = {}, readMirroredRecord, pointer = NEWER_POINTER, body }) {
	const { chmodSync } = await import("node:fs");
	const { makeRecordWriter: realRecordWriter } = await import("../src/run-history.mjs");
	const logsDir = tempDir("pi-lost-newer-");
	const hookDir = tempDir("on-failure-");
	const script = join(hookDir, "notify.sh");
	const out = join(hookDir, "argv.txt");
	writeFileSync(script, `#!/bin/sh\necho "$@" >> "${out}"\n`);
	chmodSync(script, 0o755);
	const t = durableDoubles({ pointer });
	const posted = [];
	const finished = [];
	const draftsRefused = [];
	const host = fakeHost({ postStatusComment: async (_job, _target, text) => void posted.push(text) });
	const pages = () => (existsSync(out) ? readFileSync(out, "utf8").split("\n").filter(Boolean).map((line) => line.split(" ")) : []);
	// A real child: poll on a wall clock for its line, with the end-to-end hook test's ceiling and for its reasons.
	const pagesWhen = async (n) => {
		const deadline = Date.now() + 10_000;
		while (pages().length < n && Date.now() < deadline) await new Promise((r) => setTimeout(r, 20));
		return pages();
	};
	await runStart({
		env: { PI_LOGS_DIR: logsDir, PI_ON_FAILURE: script, ...env },
		makeAuth: async () => ({ mintToken: async () => "tok", selfId: 1, source: "gh" }),
		makeHost: () => host,
		makeRecordWriter: realRecordWriter,
		now: () => DURABLE_NOW,
		durable: t.durable,
		readProgressKey: async () => null,
		makeRetentionSweep: () => ({ start() {}, close() {} }),
		...(readMirroredRecord ? { readMirroredRecord } : {}),
		whileRunning: async ({ deps, handlers, captured }) => {
			// The approval close is counted here; the store's own transition is driven by the approval test below.
			deps.approvalRuntime.finish = async (args) => (finished.push(args), { ok: true });
			// So is an answer draft's refusal: the job's data and what it was told.
			deps.answerDraftRuntime.refused = async (data, args) => void draftsRefused.push([data, args]);
			const drive = async (job, text) => {
				const file = join(logsDir, `${sanitizeJobId(job.id)}.json`);
				if (text !== undefined) writeFileSync(file, text);
				posted.length = 0;
				finished.length = 0;
				draftsRefused.length = 0;
				t.pointerReads.length = 0;
				t.enqueued.length = 0;
				const from = bootLines.length;
				handlers.failed(job, await stalledError());
				await settleDurable();
				// Issue #1567: a job that may ask is looked up in Valkey first, for a sandbox that waited paused. A round trip on that client is behind that read.
				await captured.redis.ping();
				await settleDurable();
				const lines = parseLines(bootLines.slice(from));
				return { lines, after: existsSync(file) ? readFileSync(file, "utf8") : null };
			};
			await body({ drive, t, posted, finished, draftsRefused, pagesWhen, pages, redis: captured.redis });
		},
	});
}

/** What the settled-elsewhere path owes and leaves, for one drive: one terminal line, nothing posted, recovered or written. */
function assertSettledElsewhere({ lines, after }, { id, text, t, posted, label }) {
	assert.deepEqual(posted, [], `${label}: nothing is posted`);
	assert.deepEqual(t.pointerReads, [], `${label}: no stall recovery is tried`);
	assert.deepEqual(t.enqueued, [], `${label}: nothing is enqueued`);
	assert.equal(after, text, `${label}: no record is written, the newer one on disk is byte-unchanged`);
	assert.ok(!lines.some((l) => l.event === "job_failed" || l.event === "job_recovery_skipped"), `${label}: not the failure line`);
	const terminal = lines.filter((l) => l.event === "job_lost_lock_after_completion");
	assert.equal(terminal.length, 1, `${label}: exactly one terminal line (REQ-LOCAL-JOB-VISIBILITY)`);
	assert.deepEqual(Object.keys(terminal[0]), ["event", "jobId", "outcome", "host", "time"], `${label}: the outcome, without the reason`);
	assert.deepEqual([terminal[0].jobId, terminal[0].outcome], [id, "failed"], label);
	return terminal[0].host;
}

test("issue #761: a lost-lock job whose own failed record a newer pi-dispatch wrote takes the failure path without its comment: one page reading infra, nothing recovered, written or posted", { skip }, async () => {
	await newerFailedBoot({
		body: async ({ drive, t, posted, finished, draftsRefused, pagesWhen, pages }) => {
			const paged = [];
			for (const [id, reason, data] of [["gh-ne", "recovery-enqueued", ARMED_DATA], ["gh-nf.r1", "recovery-failed", { ...ARMED_DATA, recoveryOf: "gh-nf", recovery: 1 }], ["gh-ni", "infra", ARMED_DATA]]) {
				const text = newerRecordText(id, { reason });
				const host = assertSettledElsewhere(await drive(stalledArmed(id, { data }), text), { id, text, t, posted, label: reason });
				paged.push([id, "failed", "infra", host]);
				assert.deepEqual(await pagesWhen(paged.length), paged, `${reason}: one page, and the hook's argv carries infra, never the newer release's reason`);
			}
			assert.deepEqual(finished, [], "no approval was claimed");
			// The approval the job claimed is closed, as for any terminal failure: the processor never closes a failed
			// attempt's claim, and an open one keeps its target refusing new requests.
			const approval = { kind: "github", repo: "o/r", target: { type: "issue", number: 7 }, flow: "fix", approvalRequestId: "req-761" };
			const text = newerRecordText("gh-na");
			const host = assertSettledElsewhere(await drive(stalledArmed("gh-na", { data: approval }), text), { id: "gh-na", text, t, posted, label: "approval" });
			assert.deepEqual(finished, [{ requestId: "req-761", jobId: "gh-na" }], "the claim is closed once");
			paged.push(["gh-na", "failed", "infra", host]);
			assert.deepEqual(await pagesWhen(paged.length), paged);
			// An answer draft is refused as failed, as for any terminal failure, so the draft does not wait on a run that ended.
			const draft = { kind: "github", repo: "o/r", target: { type: "issue", number: 7 }, purpose: "answer-draft", answerDraft: { runId: "gh-ndp", ruleId: "faq" } };
			const draftText = newerRecordText("gh-nd");
			const draftHost = assertSettledElsewhere(await drive(stalledArmed("gh-nd", { data: draft }), draftText), { id: "gh-nd", text: draftText, t, posted, label: "answer draft" });
			assert.deepEqual(draftsRefused, [[draft, { reason: "failed" }]], "the draft is refused once, as failed");
			paged.push(["gh-nd", "failed", "infra", draftHost]);
			assert.deepEqual(await pagesWhen(paged.length), paged);
			// The same for an ordinary terminal failure: a stall that left no record at all.
			const ordinary = await drive(stalledArmed("gh-nd0", { data: draft }));
			assert.deepEqual(draftsRefused, [[draft, { reason: "failed" }]], "an ordinary terminal failure refuses the draft once, as failed");
			const failedLines = ordinary.lines.filter((l) => l.event === "job_failed");
			assert.deepEqual(failedLines.map((l) => l.jobId), ["gh-nd0"], "the ordinary terminal line");
			paged.push(["gh-nd0", "failed", "infra", failedLines[0].host]);
			assert.deepEqual(await pagesWhen(paged.length), paged);
			// What must take today's path, here the stall recovery (an armed job, a pointer): a record of the attempt before,
			// a completed record older than the job, and a stale failed record of either release an older job left under the
			// same id. None of them is this attempt's.
			const stale = { startedAt: new Date(DURABLE_NOW - 20 * 86_400_000).toISOString(), endedAt: new Date(DURABLE_NOW - 20 * 86_400_000 + 60_000).toISOString() };
			for (const [label, id, text, job] of [
				["the previous attempt's failed record", "gh-np", newerRecordText("gh-np", { attempt: 1 }), { attemptsMade: 2 }],
				["a completed record older than the job", "gh-nc", newerRecordText("gh-nc", { outcome: "completed", reason: null, ...stale }), {}],
				["a stale failed record under a reused id", "gh-ns", newerRecordText("gh-ns", stale), {}],
				["a stale readable recovery-enqueued record under a reused id", "gh-n645", newerRecordText("gh-n645", { reason: "recovery-enqueued", ...stale }, null), {}],
				["another job's record under the same file name", "gh:nx:1", newerRecordText("gh_nx_1"), {}],
				["a record of this attempt with no outcome", "gh-nu", newerRecordText("gh-nu", { outcome: undefined }), {}],
			]) {
				const { lines, after } = await drive(stalledArmed(id, job), text);
				assert.equal(t.enqueued.length, 1, `${label}: the attempt that died running is recovered`);
				assert.notEqual(after, text, `${label}: and this build's record of the crash replaces it`);
				assert.deepEqual(posted, [], `${label}: the run continues, nothing is posted`);
				assert.deepEqual(lines.filter((l) => l.event === "job_failed").map((l) => l.reason), ["recovery-enqueued"], label);
				assert.ok(!lines.some((l) => l.event === "job_lost_lock_after_completion"), label);
			}
			// The same record, readable, keeps the stall path too: it is this build's to judge by its reason.
			const readable = newerRecordText("gh-oi", {}, null);
			const today = await drive(stalledArmed("gh-oi"), readable);
			assert.equal(t.enqueued.length, 1, "a readable failure with a pointer is recovered");
			assert.notEqual(today.after, readable);
			// None of the recovered runs paged anyone. A page from any of them would have spawned a child by now.
			await new Promise((r) => setTimeout(r, 300));
			assert.deepEqual(pages(), paged, "exactly the pages above");
		},
	});
});

test("issue #761: settled elsewhere, a run that no recovery can continue has its inbox and held replies closed; one a recovery may continue keeps them open", { skip }, async () => {
	const { inboxKeys, steerOpenKey } = await import("../src/steer-inbox.mjs");
	const { awaitOpenKey, heldKeys } = await import("../src/held-replies.mjs");
	const steered = { kind: "github", repo: "o/r", target: { type: "issue", number: 7 }, flow: "fix", steer: true, awaitInput: true };
	const ended = `gh-nend-${process.pid}`;
	const continuing = `gh-ncont-${process.pid}`;
	const ordinary = `gh-nord-${process.pid}`;
	const keysOf = (id) => [inboxKeys(id).closed, inboxKeys(id).list, inboxKeys(id).state, steerOpenKey(id), heldKeys(id).closed, heldKeys(id).list, awaitOpenKey(id)];
	try {
		await newerFailedBoot({
			body: async ({ drive, t, posted, pagesWhen, redis }) => {
				const closed = async (id) => [await redis.exists(inboxKeys(id).closed), await redis.exists(heldKeys(id).closed)];
				// Not recovery-armed: the run was the job, and it ended.
				const a = newerRecordText(ended);
				assertSettledElsewhere(await drive(stalledArmed(ended, { data: steered }), a), { id: ended, text: a, t, posted, label: "unarmed" });
				assert.deepEqual(await closed(ended), [1, 1], "its inbox and its held replies are closed, as for any terminal failure");
				// Recovery-armed: the newer host may have handed the run to a recovery, which keeps the run id and must find both
				// open. Closing them would answer its waiting messages as late, on the forge, about a run that goes on.
				const b = newerRecordText(continuing);
				assertSettledElsewhere(await drive(stalledArmed(continuing, { data: { ...steered, recover: true } }), b), { id: continuing, text: b, t, posted, label: "armed" });
				assert.deepEqual(await closed(continuing), [0, 0], "neither is closed");
				assert.equal((await pagesWhen(2)).length, 2, "both are paged");
			},
		});
		// Recovery-armed, but an ordinary terminal failure: no record and no checkpoint, so no recovery can continue the run
		// and it ended here. Only a run settled elsewhere keeps them open for a recovery.
		await newerFailedBoot({
			pointer: null,
			body: async ({ drive, posted, redis }) => {
				const { lines } = await drive(stalledArmed(ordinary, { data: { ...steered, recover: true } }));
				assert.deepEqual(lines.filter((l) => l.event === "job_recovery_skipped" || l.event === "job_failed").map((l) => l.event), ["job_recovery_skipped", "job_failed"], "the ordinary failure path");
				assert.deepEqual(posted, [FAILED_SENTENCE]);
				// The closes are not awaited by the listener: poll for them on a wall clock, bounded.
				const deadline = Date.now() + 5_000;
				const closed = async () => [await redis.exists(inboxKeys(ordinary).closed), await redis.exists(heldKeys(ordinary).closed)];
				let state = await closed();
				while (state.join() !== "1,1" && Date.now() < deadline) {
					await new Promise((r) => setTimeout(r, 20));
					state = await closed();
				}
				assert.deepEqual(state, [1, 1], "its inbox and its held replies are closed");
			},
		});
	} finally {
		const { makeRedisClient } = await import("../src/connection.mjs");
		const redis = makeRedisClient(VALKEY_URL);
		redis.on("error", () => {});
		await redis.del(...keysOf(ended), ...keysOf(continuing), ...keysOf(ordinary)).catch(() => {});
		await redis.quit().catch(() => redis.disconnect());
	}
});

test("issue #761: on a fleet the lost-lock check reads the mirror too: this host's earlier attempt does not hide a newer host's failed record of THIS attempt", { skip }, async () => {
	const asked = [];
	const id = `gh-nfl-${process.pid}`;
	const mirrored = JSON.parse(newerRecordText(id, { attempt: 2 }));
	await newerFailedBoot({
		env: { PI_WORKER_NAME: `nfl-${process.pid}` },
		readMirroredRecord: async (_redis, sanitizedId) => (asked.push(sanitizedId), sanitizedId === id ? mirrored : null),
		body: async ({ drive, t, posted, pagesWhen }) => {
			// This host ran attempt 1 (a readable failure, retried); another host, on a newer release, ran attempt 2.
			const local = newerRecordText(id, { attempt: 1 }, null);
			const host = assertSettledElsewhere(await drive(stalledArmed(id, { attemptsMade: 2 }), local), { id, text: local, t, posted, label: "fleet" });
			assert.ok(asked.includes(id), "the mirror was asked, though this host has a file");
			assert.deepEqual(await pagesWhen(1), [[id, "failed", "infra", host]]);
		},
	});
});

// Issue #761: a job id is used again while the record an older job left under it lives on at a HIGHER attempt on one
// side (this host's file or the fleet's copy), and THIS attempt's own record is on the other. Each side is held to the
// rule (`recordOfThisJob`) before the higher attempt is kept, so the stale record hides nothing: this attempt's record
// decides, exactly as it does when it is alone.
const STALE_AT = DURABLE_NOW - 20 * 86_400_000;
/** The record an older job left under `id` twenty days ago at attempt 3: a failure this build reads, never this attempt's. */
const staleHigherRecord = (id) => lostLockRecord(id, { outcome: "failed", reason: "infra", attempt: 3, startedAt: new Date(STALE_AT).toISOString(), endedAt: new Date(STALE_AT + 60_000).toISOString() });

/**
 * `newerFailedBoot` on a fleet (a declared name arms the mirror) whose mirror answers from `mirrored` by job id. The
 * run-mirror keys of `ids` are deleted after, since a fall-through to the stall recovery writes this build's record there.
 */
async function reusedIdBoot({ ids, mirrored, pointer, body }) {
	try {
		await newerFailedBoot({
			env: { PI_WORKER_NAME: `nreuse-${process.pid}` },
			readMirroredRecord: async (_redis, sanitizedId) => mirrored.get(sanitizedId) ?? null,
			pointer,
			body,
		});
	} finally {
		const { makeRedisClient } = await import("../src/connection.mjs");
		const { RUNS_INDEX, runRecordKey } = await import("../src/run-mirror.mjs");
		const redis = makeRedisClient(VALKEY_URL);
		redis.on("error", () => {});
		await redis.del(...ids.map(runRecordKey)).catch(() => {});
		await redis.zrem(RUNS_INDEX, ...ids).catch(() => {});
		await redis.quit().catch(() => redis.disconnect());
	}
}

test("issue #761: a stale record at a higher attempt in the fleet's copy hides no returned failure of this attempt on this host: a run handed to a recovery is not handed on again, and a failed recovery pages once (#645)", { skip }, async () => {
	const a = `gh-nra-${process.pid}`;
	const b = `gh-nrb-${process.pid}`;
	const c = `gh-nrc-${process.pid}.r1`;
	const mirrored = new Map([a, b, c].map((id) => [id, staleHigherRecord(id)]));
	/** #645's ending: one terminal line with the record's reason; nothing posted, no recovery tried, the record unchanged. */
	const endsThere = ({ lines, after }, { id, text, t, posted, reason, label }) => {
		assert.deepEqual(posted, [], `${label}: nothing is posted`);
		assert.deepEqual(t.pointerReads, [], `${label}: no stall recovery is tried`);
		assert.deepEqual(t.enqueued, [], `${label}: nothing is enqueued`);
		assert.equal(after, text, `${label}: this attempt's record is byte-unchanged`);
		assert.ok(!lines.some((l) => l.event === "job_failed" || l.event === "job_recovery_skipped"), `${label}: not the failure line`);
		const terminal = lines.filter((l) => l.event === "job_lost_lock_after_completion");
		assert.deepEqual(terminal.map((l) => [l.jobId, l.outcome, l.reason]), [[id, "failed", reason]], `${label}: exactly one terminal line, with the reason`);
		return terminal[0].host;
	};
	// With a pointer: the run was handed to a recovery already. Handing it on again would write this build's crash record
	// over this attempt's, which carries its start and its reservation.
	await reusedIdBoot({
		ids: [a],
		mirrored,
		pointer: NEWER_POINTER,
		body: async ({ drive, t, posted, pages }) => {
			const text = newerRecordText(a, { reason: "recovery-enqueued" }, null);
			endsThere(await drive(stalledArmed(a), text), { id: a, text, t, posted, reason: "recovery-enqueued", label: "handed on, a pointer" });
			await new Promise((r) => setTimeout(r, 300));
			assert.deepEqual(pages(), [], "nothing is owed: no page");
		},
	});
	// Without a pointer: the failure comment would say "will not be retried further" of a run a recovery continues, and
	// a failed recovery's comment was posted when it returned.
	await reusedIdBoot({
		ids: [b, c],
		mirrored,
		pointer: null,
		body: async ({ drive, t, posted, pagesWhen, pages }) => {
			const handed = newerRecordText(b, { reason: "recovery-enqueued" }, null);
			endsThere(await drive(stalledArmed(b), handed), { id: b, text: handed, t, posted, reason: "recovery-enqueued", label: "handed on, no pointer" });
			const failed = newerRecordText(c, { reason: "recovery-failed" }, null);
			const host = endsThere(await drive(stalledArmed(c, { data: { ...ARMED_DATA, recoveryOf: `gh-nrc-${process.pid}`, recovery: 1 } }), failed), { id: c, text: failed, t, posted, reason: "recovery-failed", label: "a failed recovery" });
			assert.deepEqual(await pagesWhen(1), [[c, "failed", "recovery-failed", host]], "the failed recovery's page, once");
			await new Promise((r) => setTimeout(r, 300));
			assert.equal(pages().length, 1, "and none for the run handed on");
		},
	});
});

test("issue #761: a stale record at a higher attempt on either side hides no failed record a newer pi-dispatch wrote of this attempt on the other: settled elsewhere, never recovered again or written over", { skip }, async () => {
	const d = `gh-nrd-${process.pid}`;
	const g = `gh-nrg-${process.pid}`;
	// d: this host ran the attempt on the newer release, while the fleet's copy is still the older job's.
	// g: this host's file is the older job's, and the host that ran this attempt wrote its record to the fleet's copy.
	const mirrored = new Map([[d, staleHigherRecord(d)], [g, JSON.parse(newerRecordText(g))]]);
	await reusedIdBoot({
		ids: [d, g],
		mirrored,
		pointer: NEWER_POINTER,
		body: async ({ drive, t, posted, pagesWhen }) => {
			const own = newerRecordText(d);
			const hostD = assertSettledElsewhere(await drive(stalledArmed(d), own), { id: d, text: own, t, posted, label: "stale in the fleet's copy" });
			// Each page awaited before the next drive: the hook's children are not ordered between them.
			assert.deepEqual(await pagesWhen(1), [[d, "failed", "infra", hostD]], "one page, reading infra");
			const stale = `${JSON.stringify(staleHigherRecord(g))}\n`;
			const hostG = assertSettledElsewhere(await drive(stalledArmed(g), stale), { id: g, text: stale, t, posted, label: "stale in this host's file" });
			assert.deepEqual(await pagesWhen(2), [[d, "failed", "infra", hostD], [g, "failed", "infra", hostG]], "one page each, reading infra");
		},
	});
});

// Issue #645's PR: a BullMQ queue closed while its connection's INFO is pending rejected unhandled inside BullMQ (CI,
// the boot that refuses right after making the reconcile queue). The close now waits for the start to settle first.
test("closeQueueSettled waits for the queue's start before closing, and never throws", { skip: skipNoModule }, async () => {
	const { closeQueueSettled } = await import("../src/start.mjs");
	const order = [];
	await closeQueueSettled({ waitUntilReady: async () => void order.push("ready"), close: async () => void order.push("close") });
	assert.deepEqual(order, ["ready", "close"]);
	order.length = 0;
	await closeQueueSettled({
		waitUntilReady: async () => {
			order.push("ready");
			throw new Error("Stream isn't writeable and enableOfflineQueue options is false");
		},
		close: async () => {
			order.push("close");
			throw new Error("closed twice");
		},
	});
	assert.deepEqual(order, ["ready", "close"], "a failed start still closes, and neither failure escapes");
	await closeQueueSettled(null);
	await closeQueueSettled({});
});

// Issue #664: the long-lived queues' own close waits for their start to settle, in place (the closer list names them).
test("settleCloseOf routes a queue's close through its start, in place and once", { skip: skipNoModule }, async () => {
	const { settleCloseOf } = await import("../src/start.mjs");
	const order = [];
	const q = { waitUntilReady: async () => void order.push("ready"), close: async () => void order.push("close") };
	assert.equal(settleCloseOf(q), q, "the same object");
	const once = q.close;
	settleCloseOf(q);
	assert.equal(q.close, once, "settling twice wraps once");
	await q.close();
	assert.deepEqual(order, ["ready", "close"]);
	order.length = 0;
	const failing = settleCloseOf({ waitUntilReady: async () => { order.push("ready"); throw new Error("Connection is closed."); }, close: async () => void order.push("close") });
	await failing.close();
	assert.deepEqual(order, ["ready", "close"], "a failed start still closes");
	assert.equal(settleCloseOf(null), null);
});

// Issue #813: both waits are bounded. A long-lived queue's start never settles when nothing answers VALKEY_URL (BullMQ's
// waitUntilReady resolves on `ready` and rejects only on `end`), and the unbounded wait hung release.yml's suite for six
// hours in this file's teardown. The two closes, each as its callers reach it.
const QUEUE_CLOSES = [
	["closeQueueSettled", (queue, options) => mod.closeQueueSettled(queue, options)],
	["settleCloseOf", (queue, options) => mod.settleCloseOf(queue, options).close()],
];
/** One turn of the event loop: every microtask the last timer released has run. `setImmediate` is not mocked here. */
const loopTurn = () => new Promise((resolve) => setImmediate(resolve));

test("a queue whose start never settles is closed once QUEUE_CLOSE_BOUND_MS has passed, not before and not never (issue #813)", { skip: skipNoModule }, async (t) => {
	assert.equal(mod.QUEUE_CLOSE_BOUND_MS, 5_000, "the backend registry refusal's own bound for the same handles");
	t.mock.timers.enable({ apis: ["setTimeout"] });
	for (const [label, closeOf] of QUEUE_CLOSES) {
		const order = [];
		const queue = { waitUntilReady: () => new Promise(() => {}), close: async () => void order.push("close"), disconnect: () => order.push("disconnect") };
		void closeOf(queue).then(() => order.push("returned"));
		await loopTurn();
		t.mock.timers.tick(mod.QUEUE_CLOSE_BOUND_MS - 1);
		await loopTurn();
		assert.deepEqual(order, [], `${label}: still waiting for the start a millisecond before the bound`);
		t.mock.timers.tick(1);
		await loopTurn();
		// BullMQ's close of a connection still starting is what disconnects it, so a close that ended needs no disconnect.
		assert.deepEqual(order, ["close", "returned"], `${label}: closed once the bound passed, and the close returned`);
	}
});

test("a start that settles inside the bound is closed after it, and neither bound's timer outlives its wait (#664's order, issue #813)", { skip: skipNoModule }, async () => {
	// The timers are REF'D (a close may be awaited where nothing else holds the loop), so a leftover one would hold the
	// process for the full bound after every close. Counted through async_hooks, as the settleWithin test above counts,
	// and only timers of this test's own bound, so another test's leftover activity cannot be counted against it.
	const { createHook } = await import("node:async_hooks");
	const boundMs = 4_321;
	const seen = new Set();
	const live = new Set();
	const hook = createHook({
		init(asyncId, type, _trigger, resource) {
			if (type !== "Timeout" || resource?._idleTimeout !== boundMs) return;
			seen.add(asyncId);
			live.add(asyncId);
		},
		destroy(asyncId) {
			live.delete(asyncId);
		},
	});
	hook.enable();
	try {
		for (const [label, closeOf] of QUEUE_CLOSES) {
			const order = [];
			const queue = {
				waitUntilReady: () => new Promise((resolve) => setImmediate(() => (order.push("ready"), resolve()))),
				close: async () => (order.push("close"), "closed"),
				disconnect: () => order.push("disconnect"),
			};
			const answer = await closeOf(queue, { boundMs });
			assert.deepEqual(order, ["ready", "close"], `${label}: the close waits for the start, then runs, and nothing is disconnected`);
			if (label === "settleCloseOf") assert.equal(answer, "closed", "the queue's own close answers, as it did before the bound");
		}
		const rejecting = mod.settleCloseOf({ waitUntilReady: async () => {}, close: async () => { throw new Error("close refused"); } }, { boundMs });
		await assert.rejects(rejecting.close(), /close refused/, "settleCloseOf keeps a close's own rejection when it settles in time");
		await loopTurn();
		await loopTurn();
		assert.ok(seen.size >= 6, `each close armed a timer of its bound for each step (${seen.size} seen)`);
		assert.deepEqual([...live], [], "every one of them was cleared when its wait settled");
	} finally {
		hook.disable();
	}
});

test("the bound's timer holds a process that nothing else holds, so a close awaited there still happens (issue #813)", { skip: skipNoModule }, async () => {
	// A refused boot drains to its exit code with nothing else holding the loop, and so does a test's teardown. An
	// unref'd timer, as `settleWithin` arms, never fires there: node abandons the pending await (exit 13 for a module's
	// top-level await) and the queue is never closed. A bare child process is the only place that shows the difference.
	const { spawnSync } = await import("node:child_process");
	const start = new URL("../src/start.mjs", import.meta.url).href;
	const code = `const { closeQueueSettled } = await import(${JSON.stringify(start)}); await closeQueueSettled({ waitUntilReady: () => new Promise(() => {}), close: async () => console.log("closed") }, { boundMs: 20 }); console.log("returned");`;
	const child = spawnSync(process.execPath, ["--input-type=module", "-e", code], { encoding: "utf8", timeout: 30_000 });
	assert.equal(child.stdout, "closed\nreturned\n", child.stderr);
	assert.equal(child.status, 0, child.stderr);
});

test("a close that never settles ends in the queue's disconnect once the bound has passed, its rejection observed (issue #813)", { skip: skipNoModule }, async (t) => {
	// A queue whose connection came up closes by sending QUIT and awaiting the reply, which a server that stopped
	// answering never sends (measured through a stalling proxy, the backend registry refusal's comment). BullMQ's
	// disconnect awaits the start, so it is not awaited, and its rejection must not surface as an unhandled one.
	t.mock.timers.enable({ apis: ["setTimeout"] });
	for (const [label, closeOf] of QUEUE_CLOSES) {
		const order = [];
		const queue = {
			waitUntilReady: async () => void order.push("ready"),
			close: () => (order.push("close"), new Promise(() => {})),
			disconnect: () => (order.push("disconnect"), Promise.reject(new Error("Connection is closed."))),
		};
		void closeOf(queue).then(() => order.push("returned"));
		await loopTurn();
		assert.deepEqual(order, ["ready", "close"], `${label}: the start settled at once, so the close runs at once`);
		t.mock.timers.tick(mod.QUEUE_CLOSE_BOUND_MS - 1);
		await loopTurn();
		assert.deepEqual(order, ["ready", "close"], `${label}: still waiting for the close a millisecond before the bound`);
		t.mock.timers.tick(1);
		await loopTurn();
		assert.deepEqual(order, ["ready", "close", "disconnect", "returned"], `${label}: disconnected once the bound passed, and returned`);
	}
});

test("a worker's stop() finishes when a queue it closes never starts and never closes (issue #813)", { skip: skipNoModule }, async () => {
	// The real createWorker, against a port nothing listens on, as wiring.test.mjs drives it: its own Workers close at
	// once (a connection still starting is disconnected), and the closer is a queue whose start and close never settle,
	// through the same settled close start.mjs installs on the runtime queue. Unbounded, this stop never returned, and a
	// worker told to stop with nothing answering VALKEY_URL waited for its supervisor's kill.
	const { createWorker } = await import("../src/index.mjs");
	const { parseConnection } = await import("../src/connection.mjs");
	const beforeTerm = new Set(process.listeners("SIGTERM"));
	const beforeInt = new Set(process.listeners("SIGINT"));
	const order = [];
	const queue = mod.settleCloseOf(
		{ waitUntilReady: () => new Promise(() => {}), close: () => (order.push("queue.close"), new Promise(() => {})), disconnect: () => order.push("queue.disconnect") },
		{ boundMs: 20 },
	);
	let worker;
	let fuse;
	try {
		worker = createWorker({
			connection: parseConnection("redis://127.0.0.1:1"),
			concurrency: 1,
			getSettings: () => ({ provider: "anthropic", model: "m", maxTurns: 30, dailyCap: 10, concurrency: 3 }),
			redis: { disconnect: () => order.push("redis") },
			deps: {},
			stopContainer: async () => {},
			extraClosers: [queue],
		});
		worker.on("error", () => {});
		// Raced against a generous ref'd fuse, so an unbounded close FAILS here rather than leaving the file pending.
		const stopped = await Promise.race([worker.stop().then(() => true), new Promise((resolve) => (fuse = setTimeout(resolve, 10_000, false)))]);
		assert.equal(stopped, true, "stop() returned");
		assert.deepEqual(order, ["queue.close", "queue.disconnect", "redis"], "the queue was closed, then disconnected at its bound, and the shared client released last");
	} finally {
		clearTimeout(fuse);
		for (const l of process.listeners("SIGTERM")) if (!beforeTerm.has(l)) process.removeListener("SIGTERM", l);
		for (const l of process.listeners("SIGINT")) if (!beforeInt.has(l)) process.removeListener("SIGINT", l);
	}
});

test("a close step given its own longer bound outlasts QUEUE_CLOSE_BOUND_MS, and the start still waits only that (issue #813)", { skip: skipNoModule }, async (t) => {
	// A Worker's close waits for the job it is running. The sandbox control Worker's preparation is aborted by nothing
	// first, so its close step gets SANDBOX_CONTROL_CLOSE_BOUND_MS, and the two waits together stay inside the 30 s
	// systemd and launchd give a stop (service.mjs: TimeoutStopSec=30, ExitTimeOut 30).
	assert.equal(mod.SANDBOX_CONTROL_CLOSE_BOUND_MS, 20_000);
	assert.ok(mod.QUEUE_CLOSE_BOUND_MS + mod.SANDBOX_CONTROL_CLOSE_BOUND_MS < 30_000, "the start's wait and the close's wait fit a 30 s stop");
	t.mock.timers.enable({ apis: ["setTimeout"] });
	const options = { closeBoundMs: mod.SANDBOX_CONTROL_CLOSE_BOUND_MS };
	const order = [];
	let finish;
	const running = mod.settleCloseOf({ waitUntilReady: async () => {}, close: () => (order.push("close"), new Promise((resolve) => (finish = resolve))), disconnect: () => order.push("disconnect") }, options);
	void running.close().then((answer) => order.push(`returned ${answer}`));
	await loopTurn();
	t.mock.timers.tick(mod.QUEUE_CLOSE_BOUND_MS + 3_000);
	await loopTurn();
	assert.deepEqual(order, ["close"], "past the queues' bound the job still runs, and nothing is disconnected");
	finish("closed");
	await loopTurn();
	assert.deepEqual(order, ["close", "returned closed"], "the job finished inside the longer bound, and the close answered with its own value");
	const cut = [];
	const stuck = mod.settleCloseOf({ waitUntilReady: async () => {}, close: () => (cut.push("close"), new Promise(() => {})), disconnect: () => cut.push("disconnect") }, options);
	void stuck.close().then(() => cut.push("returned"));
	await loopTurn();
	t.mock.timers.tick(mod.SANDBOX_CONTROL_CLOSE_BOUND_MS - 1);
	await loopTurn();
	assert.deepEqual(cut, ["close"], "still waiting a millisecond before its own bound");
	t.mock.timers.tick(1);
	await loopTurn();
	assert.deepEqual(cut, ["close", "disconnect", "returned"], "disconnected at its own bound, as a queue is at the shorter one");
	const started = [];
	const unready = mod.settleCloseOf({ waitUntilReady: () => new Promise(() => {}), close: async () => void started.push("close") }, options);
	void unready.close();
	await loopTurn();
	t.mock.timers.tick(mod.QUEUE_CLOSE_BOUND_MS);
	await loopTurn();
	assert.deepEqual(started, ["close"], "a start that never settles is still waited for QUEUE_CLOSE_BOUND_MS, no longer");
});

test("the sandbox control Worker's close waits past QUEUE_CLOSE_BOUND_MS for the preparation it is running (issue #813)", { skip }, async (t) => {
	// Measured against a real Valkey under the queues' bound: an 8 s preparation's close returned at 5 s with its job
	// still `active`. The fake stands in for the Worker startSandboxPrepareWorker returns, and its first close is that
	// running job; the teardown's close after it returns at once.
	const order = [];
	let finish;
	let closes = 0;
	const control = {
		waitUntilReady: async () => {},
		close: () => (order.push("close"), ++closes === 1 ? new Promise((resolve) => (finish = resolve)) : Promise.resolve()),
		disconnect: () => order.push("disconnect"),
	};
	await runStart({
		env: { VALKEY_URL, PI_SWEEP_INTERVAL_HOURS: "0" },
		durable: { startSandboxPrepareWorker: () => control },
		whileRunning: async () => {
			// setTimeout alone, and only for these few turns: the booted worker's own intervals keep running on real time.
			t.mock.timers.enable({ apis: ["setTimeout"] });
			try {
				void control.close().then(() => order.push("returned"));
				await loopTurn();
				t.mock.timers.tick(mod.QUEUE_CLOSE_BOUND_MS + 3_000);
				await loopTurn();
				assert.deepEqual(order, ["close"], "past the queues' bound the preparation still runs, and nothing is disconnected");
				finish();
				await loopTurn();
				assert.deepEqual(order, ["close", "returned"], "the close returned once the preparation finished");
			} finally {
				t.mock.timers.reset();
			}
		},
	});
	assert.equal(control.close.settled, true, "boot routed the control Worker's close through the settled close");
	assert.deepEqual(order, ["close", "returned", "close"], "and the teardown closed it through the same close");
});

test("the sandbox control Worker is made anew under the same supervisor when its connection is lost, and the stop closes the last one (issue #1595)", { skip }, async () => {
	const made = [], closed = [];
	await runStart({
		env: { VALKEY_URL, PI_SWEEP_INTERVAL_HOURS: "0" },
		durable: { startSandboxPrepareWorker: (options) => { const n = made.push(options); return { name: `control-${n}`, waitUntilReady: async () => {}, close: async () => void closed.push(n), disconnect: () => {} }; } },
		whileRunning: async () => {
			assert.equal(made.length, 1);
			made[0].replace();
			assert.equal(made.length, 2);
			for (const key of ["host", "config", "prepare", "supervisor", "replace"]) assert.equal(made[1][key], made[0][key], key);
			assert.notEqual(made[1].connection, made[0].connection, "with connection options of its own");
		},
	});
	assert.deepEqual([...new Set(closed)], [2], "the supervisor closed the first one as it died; the stop closes the one that runs");
});

test("an error a queue's connection emits after its close has settled is not an unhandled rejection (issue #813)", { skip: skipNoModule }, async () => {
	// BullMQ's RedisConnection in the two lines that matter: its constructor re-emits the start's rejection as an `error`
	// on itself, and its close strips every listener first. A close that lands during a connect attempt after a failed
	// one, on a connection that never became ready, makes the start reject after the close has returned (measured
	// against a refused port and against a host that drops packets), and the emit found no listener.
	const { EventEmitter } = await import("node:events");
	class Connection extends EventEmitter {
		constructor() {
			super();
			this.initializing = new Promise((_resolve, reject) => (this.fail = reject));
			this.initializing.catch((error) => this.emit("error", error));
			this.on("error", () => {});
		}
		close() {
			this.removeAllListeners();
		}
	}
	const unhandled = [];
	const onUnhandled = (reason) => unhandled.push(reason?.message ?? String(reason));
	process.on("unhandledRejection", onUnhandled);
	try {
		for (const [label, closeOf] of QUEUE_CLOSES) {
			const connection = new Connection();
			const blockingConnection = new Connection();
			const queue = { connection, blockingConnection, waitUntilReady: async () => {}, close: async () => (connection.close(), blockingConnection.close()) };
			await closeOf(queue);
			connection.fail(new Error(`${label}: connect ETIMEDOUT`));
			blockingConnection.fail(new Error(`${label}: blocking connect ETIMEDOUT`));
			await loopTurn();
			await loopTurn();
		}
		assert.deepEqual(unhandled, [], "each start's late rejection met the listener the close left on its connection");
	} finally {
		process.removeListener("unhandledRejection", onUnhandled);
	}
});

test("runStart refuses a boot without VALKEY_TEST_URL with the rule's own words, before any queue exists (issue #813)", { skip }, async () => {
	// No lane runs this file without VALKEY_TEST_URL any more, so the guard is driven here by taking the variable away
	// for one boot. The boot still dials this file's Valkey: VALKEY_URL was read when the file loaded.
	const { makeQueue } = await import("../src/queue.mjs");
	const saved = process.env.VALKEY_TEST_URL;
	const order = [];
	try {
		delete process.env.VALKEY_TEST_URL;
		await assert.rejects(
			runStart({
				env: { VALKEY_URL, PI_SWEEP_INTERVAL_HOURS: "0" },
				order,
				durable: { makeRuntimeQueue: (...args) => (order.push("queue"), makeQueue(...args)) },
			}),
			(error) => error.message === NO_VALKEY_BOOT,
		);
		assert.deepEqual(order, [], "refused before the runtime queue and the worker were made");
	} finally {
		process.env.VALKEY_TEST_URL = saved;
	}
});

test("the registry's caps thunk advertises the profiles this host would resolve, overlay included (#704)", () => {
	// Asserted against the SOURCE, the precedent above: the thunk runs on the beat of a booted worker. The
	// pure half (servableSecretProfiles) is pinned against the resolver in secrets.test.mjs; this pins that
	// the beat reads the LIVE overlay and the env-only roots, not the boot config's env table alone.
	const src = readFileSync(new URL("../src/start.mjs", import.meta.url), "utf8");
	const from = src.indexOf("caps: () => {");
	const to = src.indexOf("tz: hostTz,", from);
	assert.ok(from >= 0 && to > from, "the caps thunk is where this pin expects");
	const body = src.slice(from, to);
	assert.match(body, /const read = readOverlay\(settingsFile\);\n\s*const settings = resolveSettings\(config, read\);/, "the overlay is read each beat, judged by the job path's own rule");
	assert.match(body, /servableSecretProfiles\(\{ envProfiles: config\.secretProfiles, overlayProfiles: settings\.invalid \? \{\} : \(settings\.secretProfiles \?\? \{\}\), roots: config\.secretResolverRoots, realExecutablePath: realExecutable \}\)/, "the resolver's own probe, so the row and the job agree");
	assert.match(body, /served\.ambiguous \? \{\} : served\.profiles/, "an ambiguous name advertises no secret profile");
	assert.doesNotMatch(src, /capabilityTokens\(config\)/, "the env-only advertisement is gone");
});

test("terminal approval failure closes only the exhausted job's claim; an intermediate retry retains authority", { skip }, async () => {
	const { makeRedisClient } = await import("../src/connection.mjs");
	const { makeApprovalStore, approvalTargetKey, approvalDueKey } = await import("../src/approval-state.mjs");
	const dir = tempDir("approval-terminal-failure-");
	const triggersPath = join(dir, "triggers.json");
	const run = { kind: "github", flow: "fix", resume: true, gates: ["deploy:staging"] };
	writeFileSync(triggersPath, JSON.stringify({ triggers: [{ on: { type: "comment", phrase: "@pi" }, run }] }));
	const redis = makeRedisClient(VALKEY_URL);
	redis.on("error", () => {});
	const now = () => Date.parse("2026-10-28T12:00:00Z");
	const store = makeApprovalStore({ redis, now });
	const unique = `approval-final-${process.pid}-${Math.random().toString(36).slice(2, 10)}`;
	let request;
	let finish;
	let runtime;
	const finishCalls = [];
	try {
		const boot = await runStart({
			env: { VALKEY_URL, PI_TRIGGERS_FILE: triggersPath, PI_WORKER_NAME: unique },
			now,
			makeRetentionSweep: () => ({ start() {}, close() {} }),
			whileRunning: async ({ deps }) => {
				runtime = deps.approvalRuntime;
				const job = { ...run, id: `${unique}-source`, repo: `org/${unique}`, target: { type: "issue", number: 649 }, trigger: { matched: { index: 0, type: "comment", phrase: "@pi" } } };
				const published = await runtime.afterPark({ job, session: { key: "a".repeat(32), digest: "b".repeat(64) }, metadata: { action: "deploy:staging", toolCallId: "call-1" } });
				assert.equal(published.ok, true, JSON.stringify(published));
				request = published.request;
				assert.equal((await store.decide({ requestId: request.requestId, decisionId: `${unique}-reply`, decision: "approved", actor: { kind: "forge", id: "123" } })).ok, true);
				assert.equal((await store.claim({ requestId: request.requestId, jobId: `${unique}-reply` })).ok, true);
				// The listener stays the real startup closure. Give its existing runtime a live independent store
				// after this harness closes the boot's client, so the persisted transition itself is still exercised.
				runtime.finish = (args) => { finishCalls.push(args); finish = store.finish(args); return finish; };
			},
		});
		const job = { id: `${unique}-reply`, attemptsMade: 1, data: { kind: "github", repo: request.repo, target: request.target, approvalRequestId: request.requestId } };
		boot.handlers.failed(job, new Error("first infrastructure failure"));
		await settleListeners();
		assert.equal(finishCalls.length, 0);
		assert.equal((await store.read(request.requestId)).request.state, "claimed");
		boot.handlers.failed({ ...job, attemptsMade: 2, finishedOn: now() }, new Error("last infrastructure failure"));
		await settleListeners();
		await finish;
		assert.deepEqual(finishCalls, [{ requestId: request.requestId, jobId: job.id }]);
		assert.equal((await store.read(request.requestId)).request.state, "finished");
		assert.equal((await store.find(request)).request, null, "exhausted retries no longer lock the target");
		assert.equal((await store.claim({ requestId: request.requestId, jobId: job.id })).ok, undefined, "even retrying the old failed job cannot reuse finished authority");
		assert.equal((await store.publish({ ...request, requestId: `${unique}-fresh`, runId: `${unique}-fresh-run` })).ok, true);
		assert.equal((await store.find(request)).request.requestId, `${unique}-fresh`, "a new authorized run may request fresh approval");
		// Shutdown joins the bounded listener task before its Redis client is closed.
		let release;
		runtime.finish = () => new Promise((resolve) => { release = resolve; });
		boot.handlers.failed({ ...job, finishedOn: now() }, new Error("infra"));
		await settleListeners();
		let drained = false;
		const draining = boot.captured.extraClosers.at(-1).close().then(() => { drained = true; });
		await settleListeners();
		assert.equal(drained, false, "the shutdown closer waits for the in-flight authority transition");
		release({ ok: true });
		await draining;
		assert.equal(drained, true);
		// A cleanup failure is named without the private error or decision text, and never becomes an unhandled reject.
		runtime.finish = async () => { throw new Error("private human text"); };
		boot.handlers.failed({ ...job, finishedOn: now() }, new Error("infra"));
		await settleListeners();
		const failure = boot.logsNow().find((line) => line.event === "approval_terminal_finish_failed");
		assert.equal(failure.reason, "approval-finish-unavailable");
		assert.equal(JSON.stringify(failure).includes("private human text"), false);
	} finally {
		if (request) {
			await redis.del(`run:approval:request:${request.requestId}`, `run:approval:request:${unique}-fresh`, approvalTargetKey(request));
			await redis.zrem("run:approval:due", request.requestId, `${unique}-fresh`);
			await redis.zrem(approvalDueKey(request.host), request.requestId, `${unique}-fresh`);
		}
		await redis.quit();
	}
});

test("Zero touch boot shares tracking and private grouping dependencies, rereads capture opt-in and stamps analysis history", { skip }, async () => {
	const dir = tempDir("zero-touch-start-");
	const triggersPath = join(dir, "triggers.json");
	const grouping = { capture: true, model: "openrouter/typesafe/jev-1.13", maxCostUsd: "0.05", names: {} };
	writeFileSync(triggersPath, JSON.stringify({ triggers: [], zeroTouch: grouping }));
	const nowMs = Date.UTC(2026, 9, 30, 12);
	const calls = [], written = [];
	const touchStore = { initialize: async () => (calls.push("initialize"), { ok: true }) };
	const outbox = { repair: async () => (calls.push("repair"), { repaired: 0, pending: 0, invalid: 0 }) };
	const groupStore = { sentinel: "private grouping store" };
	const groupRuntime = { sentinel: "grouping runtime" };
	let storeOptions, runtimeOptions, outboxOptions, answerOptions;
	const boot = await runStart({
		env: { VALKEY_URL, PI_TRIGGERS_FILE: triggersPath, PI_LOGS_DIR: join(dir, "logs"), PI_SWEEP_INTERVAL_HOURS: "0" },
		now: () => nowMs,
		makeRecordWriter: () => (record) => written.push(record),
		durable: {
			makeTouchStore: (options) => (storeOptions = options, touchStore),
			makeTouchOutbox: (options) => (outboxOptions = options, outbox),
			makeQuestionGroupStore: (options) => { assert.equal(options.redis, storeOptions.redis); assert.equal(options.now(), nowMs); return groupStore; },
			makeQuestionGroupRuntime: (options) => (runtimeOptions = options, groupRuntime),
			makeAnswerDraftRuntime: (options) => (answerOptions = options, makeAnswerDraftRuntime(options)),
		},
		whileRunning: async ({ captured, deps }) => {
			assert.deepEqual(calls, ["initialize", "repair"], "tracking starts and repairs before work is handed off");
			assert.equal(deps.touchStore, touchStore);
			assert.equal(deps.touchOutbox, outbox);
			assert.equal(deps.questionGroupStore, groupStore);
			assert.equal(deps.questionGroupRuntime, groupRuntime);
			assert.equal(deps.touchNow(), nowMs);
			assert.equal(typeof deps.readParkedInfo, "function");
			assert.equal(deps.questionCaptureEnabled(), true);
			writeFileSync(triggersPath, JSON.stringify({ triggers: [], zeroTouch: { ...grouping, capture: false } }));
			assert.equal(deps.questionCaptureEnabled(), false, "capture opt-out does not wait for a worker restart");
			captured.recordRun({ job: { id: "grouping-boot", data: { kind: "question-grouping", questionGrouping: { runId: "source", digest: "a".repeat(64), configDigest: "b".repeat(64) } } }, result: { outcome: "policy", reason: "question-group-refused", budgetReserved: false }, startedAt: new Date(nowMs).toISOString(), endedAt: new Date(nowMs).toISOString() });
		},
	});
	assert.equal(storeOptions.now(), nowMs);
	assert.equal(outboxOptions.store, touchStore);
	assert.equal(outboxOptions.dir, join(dir, "logs", "touch-outbox"));
	assert.equal(runtimeOptions.store, groupStore);
	assert.equal(runtimeOptions.getSettings().provider, boot.captured.getSettings().provider);
	const classifier = runtimeOptions.resolveClassifier({ provider: "openrouter", id: "typesafe/jev-1.13" });
	assert.equal(classifier.type, "classifier", "the real pinned catalog, not a text-model-only lookup, reaches grouping preflight");
	// openai/gpt-6-luna names a chat model and a decision model; grouping resolves the decision model (builtinClassifier).
	assert.equal(runtimeOptions.resolveClassifier({ provider: "openai", id: "gpt-6-luna" })?.api, "openai-decisions");
	// Issue #1097: the answer draft pickup resolves its decision model with the very resolver the grouping pickup uses.
	assert.equal(answerOptions.resolveClassifier, runtimeOptions.resolveClassifier);
	// Issue #1013: both builders keep a block's declared keys by pi's own variable list, the one the credential gate reads.
	for (const options of [runtimeOptions, answerOptions]) {
		assert.equal(options.providerKeyNames, providerKeyCandidates);
		assert.equal(typeof options.log, "function");
	}
	assert.equal(written.at(-1).purpose, "zero-touch-grouping");
	assert.equal(written.at(-1).touchTrackingVersion, 1);
});

test("a failing paid-worker constructor starts no sandbox control worker or inventory publisher (#771)", { skip }, async () => {
	const dir = tempDir("sandbox-before-worker-");
	const failure = new Error("paid worker constructor refused (test)");
	const made = [];
	let captured;
	try {
		await assert.rejects(() => runStart({
			env: { VALKEY_URL, PI_WORKER_NAME: "sandbox-constructor-refusal", PI_SANDBOX_DIR: join(dir, "sandboxes"), PI_SWEEP_INTERVAL_HOURS: "0" },
			makeAuth: async () => ({ mintToken: async () => "tok", selfId: 1, source: "gh" }),
			makeHost: () => fakeHost(),
			durable: {
				createWorkerFn: (args) => { captured = args; throw failure; },
				createSandboxPreparer: () => { made.push("preparer"); throw new Error("sandbox preparer ran too early"); },
				startSandboxPrepareWorker: () => { made.push("control"); throw new Error("sandbox control ran too early"); },
				makeSandboxInventory: () => { made.push("inventory"); throw new Error("sandbox publisher ran too early"); },
			},
		}), (error) => error === failure);
		assert.ok(captured, "the intended constructor failure was reached");
		assert.deepEqual(made, [], "sandbox startup is below successful construction of the paid worker");
	} finally {
		// This double throws before runStart's ordinary capture. Its earlier runtime handles still need a harness drain.
		for (const closer of captured?.extraClosers ?? []) await Promise.resolve(closer?.close?.()).catch(() => {});
		await Promise.resolve(captured?.redis?.quit?.()).catch(() => captured?.redis?.disconnect?.());
	}
});

test("runStart removes only its own durable inventory after the publisher closes, including a default worker name", { skip }, async (t) => {
	const { makeRedisClient } = await import("../src/connection.mjs");
	const redis = makeRedisClient(VALKEY_URL);
	const nonce = `${process.pid}-${Math.random().toString(16).slice(2)}`;
	const unrelated = `inventory-unrelated-${nonce}`;
	const owned = [];
	const now = () => 1_800_000_000_000;
	const otherRecord = JSON.stringify({ version: 1, host: unrelated, at: now(), rows: [], more: 0, retentionHours: 24, settings: null });
	t.after(async () => {
		await redis.del(...[unrelated, ...owned].map(sandboxInventoryKey));
		await redis.srem(SANDBOX_INVENTORY_HOSTS, unrelated, ...owned);
		await redis.quit();
	});
	await redis.set(sandboxInventoryKey(unrelated), otherRecord);
	await redis.sadd(SANDBOX_INVENTORY_HOSTS, unrelated);
	for (const declared of [false, true]) {
		let name;
		await runStart({
			env: { VALKEY_URL, PI_SWEEP_INTERVAL_HOURS: "0", ...(declared ? { PI_WORKER_NAME: `inventory-owned-${nonce}` } : {}) },
			now,
			makeAuth: async () => ({ mintToken: async () => "tok", selfId: 1, source: "gh" }),
			makeHost: () => fakeHost(),
			whileRunning: async ({ captured }) => {
				name = captured.name;
				owned.push(name);
				assert.notEqual(name, unrelated);
				const publisher = captured.extraClosers.find((closer) => closer !== captured.extraClosers[1] && typeof closer.publish === "function");
				assert.ok(publisher);
				assert.deepEqual(await publisher.publish(), { published: true });
				assert.notEqual(await redis.get(sandboxInventoryKey(name)), null, "the real fixture publication exists before teardown");
				assert.equal(await redis.sismember(SANDBOX_INVENTORY_HOSTS, name), 1);
			},
		});
		assert.equal(await redis.get(sandboxInventoryKey(name)), null, "the closed publisher cannot leave a durable fixture record");
		assert.equal(await redis.sismember(SANDBOX_INVENTORY_HOSTS, name), 0);
		assert.equal(await redis.get(sandboxInventoryKey(unrelated)), otherRecord, "another host's durable evidence stays byte-identical");
		assert.equal(await redis.sismember(SANDBOX_INVENTORY_HOSTS, unrelated), 1);
	}
});

test("endpoint heartbeat thunks share startWorker's admission map and follow a live file reload", { skip }, async () => {
	const file = join(tempDir("endpoint-beat-"), "model-endpoints.json");
	const write = (slots) => writeFileSync(file, JSON.stringify({ version: 1, endpoints: [{ id: "model", host: "host.docker.internal", port: 11434, slots }] }));
	write(2);
	let fields;
	// Issue #1901: this wrote each edit once. On macOS an edit made in the moments after a watch is armed can be lost
	// (`DES-WATCHERS-CLOSE-WITH-THE-WORKER`, "What ARMING cannot do"), or come seconds late, so no wait was long enough, and the fixed pause
	// after the invalid edit proved nothing about its read. Each edit is now written again until the line its own reload
	// logs is there. Spaced well past the watch's 150 ms debounce, which a write inside it would only push out.
	const edit = async (write, event) => {
		const from = bootLines.length;
		const until = Date.now() + 60_000;
		for (let again = 0; !parseLines(bootLines.slice(from)).some((line) => line.event === event); ) {
			assert.ok(Date.now() < until, `no ${event} within 60 s of the edit`);
			if (Date.now() >= again) {
				write();
				again = Date.now() + 1_000;
			}
			await new Promise((resolve) => setTimeout(resolve, 20));
		}
	};
	await runStart({
		env: { PI_MODEL_ENDPOINTS_FILE: file },
		makeHostRegistry: () => ({ start: async (value) => { fields = value; }, close: async () => {}, self: () => "mini1", livePeers: async () => ({ hosts: [] }), publish: async () => {} }),
		whileRunning: async ({ captured }) => {
			assert.equal(fields.endpointsVersion, 1);
			assert.equal(typeof fields.endpoints, "function");
			captured.endpointSlots.tryAcquire("model", 2);
			captured.endpointSlots.tryAcquire("model", 2);
			assert.deepEqual(JSON.parse(fields.endpoints()), [{ id: "model", slots: 2, used: 2, fleet: 0 }]);
			await edit(() => write(1), "model_endpoints_reloaded");
			assert.deepEqual(JSON.parse(fields.endpoints()), [{ id: "model", slots: 1, used: 2, fleet: 0 }], "the declaration reload cannot invent a release of held slots");
			captured.endpointSlots.release("model");
			assert.equal(JSON.parse(fields.endpoints())[0].used, 1);
			await edit(() => writeFileSync(file, '{"invalid":true}'), "model_endpoints_reload_invalid");
			assert.equal(JSON.parse(fields.endpoints())[0].slots, 1, "invalid reload keeps the same last good file as admission");
		},
	});
});


test("issue #908: the wired merge policy gate reads the configured file on every pickup and never upgrades an unflagged job", { skip }, async () => {
	const path = join(tempDir("pi-908-policy-"), "triggers.json");
	const raw = { version: TRIGGERS_FILE_VERSION, triggers: [{ on: { type: "label", any: ["pi"] }, run: { kind: "github", flow: "fix", mayMerge: true } }] };
	const text = JSON.stringify(raw);
	writeFileSync(path, text);
	const job = { kind: "github", flow: "fix", trigger: { matched: { type: "label", index: 0, label: "pi" } }, mayMerge: true, mayMergePolicy: mergePolicyDigest(parseTriggers(text, path)[0]) };
	const { captured } = await runStart({ env: { PI_TRIGGERS_FILE: path }, makeAuth: async () => ({ mintToken: async () => "tok", selfId: 1, source: "gh" }), makeHost: () => fakeHost() });
	assert.equal(typeof captured.deps.checkMergePolicy, "function");
	assert.deepEqual(await captured.deps.checkMergePolicy(job), { ok: true });
	const { mayMerge, mayMergePolicy, ...unflagged } = job;
	assert.deepEqual(await captured.deps.checkMergePolicy(unflagged), { ok: true });
	assert.equal(unflagged.mayMerge, undefined, "the enabled current trigger does not grant a legacy job permission");
	raw.triggers[0].run.mayMerge = false;
	writeFileSync(path, JSON.stringify(raw));
	assert.deepEqual(await captured.deps.checkMergePolicy(job), { refused: "merge-policy-changed" });
	assert.deepEqual(await captured.deps.checkMergePolicy(unflagged), { ok: true });
});

test("issue #1745: the wired look at a site's name asks the forge who opened the issue, and one of pi's own vouches for nothing", { skip }, async (t) => {
	// No token to read the files with, so nothing here goes out to clone a repository.
	const reads = [], mintToken = async (ask) => { reads.push(ask); if (ask?.permissions?.issues === undefined) throw new Error("no token"); return "tok"; };
	const { captured } = await runStart({ makeAuth: async () => ({ mintToken, selfId: 9, source: "gh" }), makeHost: () => fakeHost() });
	const real = globalThis.fetch;
	t.after(() => { globalThis.fetch = real; });
	const from = async (id) => {
		globalThis.fetch = async (url) => {
			const { pathname } = new URL(typeof url === "string" ? url : url.url);
			const body = pathname.includes("/collaborators/") ? { permission: "write", role_name: "write", user: { id, login: "rob" } } : { number: 7, title: "Parcels", body: "See https://parcels.example/days", user: { id, login: "rob" }, author_association: "COLLABORATOR" };
			return new Response(JSON.stringify(body), { status: 200, headers: { "content-type": "application/json" } });
		};
		return (await captured.deps.closedSites({ item: "github:acme/web#7", named: ["parcels.example"] }))?.[0].from;
	};
	assert.deepEqual([await from(7), await from(9)], [{ kind: "issue", by: "rob", writes: true }, { kind: "issue", by: "rob", writes: null, self: true }]);
	assert.equal(reads.at(-1)?.permissions?.issues, undefined, "the files were looked at last, and had no token");
});

test("each runtime's container start gets its own grant folder, and the boot sweep reads both after the reaper (#918)", () => {
	const src = readFileSync(new URL("../src/start.mjs", import.meta.url), "utf8");
	assert.equal((src.match(/grantsDir: grantsDirOf\(process\.cwd\(\), "podman"\)/g) ?? []).length, 1, "the rootless Podman venue's");
	assert.equal((src.match(/grantsDir: grantsDirOf\(process\.cwd\(\), "docker"\)/g) ?? []).length, 1, "the Docker CLI's");
	const sweep = src.indexOf("sweepGrants({ dir: grantsDirOf(process.cwd(), bin), live: listed })");
	assert.ok(sweep > 0, "the boot sweep");
	assert.ok(src.lastIndexOf("endpoint_claims", sweep) > 0, "after the reaper and the claim sweep");
	assert.match(src, /checkPrivateEndpoints: makeCheckPrivateEndpoints\(\{ triggersPath: onceTriggersFile \}\)/, "the live recheck reads the file the other free gates read");
});

// Issue #920, part 3: the artifacts comment, posted by recordRun once a forge run's outcome is final.
test("zero-artifact label receipts wait for queue completion, not the record write or a retried/recovered attempt", { skip }, async () => {
	const { InfraRetry } = await import("../src/processor.mjs");
	const posted = [];
	const { recordRun, handlers, records } = await runStartWithRecords({
		makeAuth: async () => ({ mintToken: async () => "tok", selfId: 1, source: "gh" }),
		makeHost: () => fakeHost({ postStatusComment: async (_job, target, text) => { posted.push({ target, text }); } }),
	});
	const job = { id: "gh-poll-e1234", name: "github", attemptsMade: 0, opts: { attempts: 2 }, data: { kind: "github", repo: "o/r", flow: "fix", target: { type: "pull_request", number: 12 }, trigger: { event: "pull_request", action: "labeled", deliveryId: "poll-e1234", matched: { type: "pull_request", action: "labeled" } } } };
	const result = { outcome: "completed", exitCode: 0 };
	const settle = async () => { for (let i = 0; i < 20; i++) await new Promise((resolve) => setImmediate(resolve)); };
	recordRun({ job, error: new InfraRetry("container-infra-exit", { reason: "container-infra-exit" }), startedAt: "a", endedAt: "b" });
	handlers.failed(job, new Error("retryable"));
	recordRun({ job, result: { outcome: "failed", reason: "recovery-enqueued" }, startedAt: "a", endedAt: "b" });
	recordRun({ job, result, startedAt: "a", endedAt: "b" });
	await settle();
	assert.equal(records.length, 3);
	assert.deepEqual(posted, [], "neither the record nor an infrastructure retry proves queue completion");
	handlers.completed({ ...job, finishedOn: 123, data: { ...job.data, recoveryOf: job.id, recovery: 1 } }, result);
	handlers.completed(job, result);
	await settle();
	assert.deepEqual(posted, [], "recovery and a missing queue completion timestamp are refused");
	handlers.completed({ ...job, finishedOn: 123 }, result);
	await settle();
	assert.deepEqual(posted, [{ target: job.data.target, text: "<!-- pi-dispatch-terminal:v1 job=gh-poll-e1234 -->\npi-dispatch finished this job. This receipt records scheduling completion only; it does not verify the work." }]);
});

// Issue #1522: a refused receipt POST is tried again on the receipt poster's clock (the poster's own tests hold the delays,
// the give-up and the shutdown). Here, with the worker still up: the completed listener hands the receipt over, a try
// asks the job's own queue first, a job gone from it gets its receipt, one that is there in another state (an operator
// ran it again) does not, and the completed job is unchanged.
test("a refused terminal-receipt POST is tried again while the job stands, and never changes the completed job", { skip }, async () => {
	const { Queue } = await import("bullmq");
	const { parseConnection } = await import("../src/connection.mjs");
	const { QUEUE } = await import("../src/queue.mjs");
	let calls = 0;
	let fail = true;
	let closes = 0;
	const timers = [];
	const result = Object.freeze({ outcome: "completed", exitCode: 0 });
	const settle = async () => { for (let i = 0; i < 20; i++) await new Promise((resolve) => setImmediate(resolve)); };
	const labelJob = (n) => ({ id: `gh-poll-e${n}`, queueName: QUEUE, finishedOn: 123, data: { kind: "github", repo: "o/r", target: { type: "issue", number: 12 }, trigger: { event: "issues", action: "labeled", deliveryId: `poll-e${n}`, matched: { type: "label" } } } });
	const shared = new Queue(QUEUE, { connection: parseConnection(VALKEY_URL) });
	try {
		const { logsNow } = await runStart({
			makeAuth: async () => ({ mintToken: async () => "tok", selfId: 1, source: "gh" }),
			makeHost: () => fakeHost({ postStatusComment: async () => { calls++; if (fail) throw new Error("unavailable"); } }),
			// The worker's stop closes the poster (its own tests hold what a close drops): counted here and kept from this
			// poster, so a try can still be driven by hand.
			makeReceiptPoster: (deps) => ({ ...makeReceiptPoster({ ...deps, setTimer: (fn, ms) => (timers.push({ fn, ms }), { unref() {} }), clearTimer: () => {} }), close: () => { closes++; } }),
			whileRunning: async ({ handlers }) => {
				// Gone from the queue: nothing can run it again, so its receipt stands.
				handlers.completed(labelJob(9152201), result);
				await settle();
				assert.equal(calls, 1);
				assert.deepEqual(timers.map((t) => t.ms), [RECEIPT_RETRY_DELAYS_MS[0]]);
				fail = false;
				await timers[0].fn();
				assert.equal(calls, 2, "the try asked the queue, found no such job, and posted");
				// In the shared queue, waiting: an operator ran it again, so the old receipt is dropped unsent.
				await shared.add("github", {}, { jobId: "gh-poll-e9152202", delay: 3_600_000 });
				fail = true;
				handlers.completed(labelJob(9152202), result);
				await settle();
				assert.equal(calls, 3);
				fail = false;
				await timers[1].fn();
				assert.equal(calls, 3, "a job in another state than the receipt's gets no late receipt");
			},
		});
		assert.equal(closes, 1, "the worker's stop closes the receipt poster");
		assert.ok(logsNow().some((line) => line.event === "comment_failed"));
		assert.ok(logsNow().some((line) => line.event === "receipt_posted" && line.jobId === "gh-poll-e9152201" && line.attempt === 1));
		assert.ok(logsNow().some((line) => line.event === "receipt_lost" && line.jobId === "gh-poll-e9152202" && line.why === "superseded"));
		assert.deepEqual(result, { outcome: "completed", exitCode: 0 });
	} finally {
		await (await shared.getJob("gh-poll-e9152202"))?.remove();
		await shared.close();
	}
	// Which end each listener's receipt is held to, by shape: the completed listener's to completed, the failed one's to
	// failed (a swap would drop every try as superseded, back to posting once).
	const source = readFileSync(new URL("../src/start.mjs", import.meta.url), "utf8");
	assert.match(source, /void postReceipt\(job, job\.data, receipt, "completed"\)/);
	assert.match(source, /postReceipt\(job, \{ \.\.\.job\.data, id: job\.id \}, ended, "failed"\)/);
	assert.match(source, /stands: \(\) => receiptStands\(queueNamed\(job\?\.queueName\), job, state\)/);
});

// Issue #971: the ended receipt, from the same two listeners, after the comment that says why.
test("a label job that returned a refusal or a stop gets the ended receipt after the queue completed it; a completion gets v1", { skip }, async () => {
	const posted = [], feed = feedRecorder();
	const { handlers } = await runStart({
		env: { PI_LIFECYCLE_RECEIPTS: "1" }, makeLifecycleFeed: feed.makeLifecycleFeed,
		makeAuth: async () => ({ mintToken: async () => "tok", selfId: 1, source: "gh" }),
		makeHost: () => fakeHost({ postStatusComment: async (_job, _target, text) => { posted.push(text); } }),
	});
	const job = { id: "gh-poll-e1234", name: "github", attemptsMade: 0, opts: { attempts: 2 }, data: { kind: "github", repo: "o/r", flow: "review", target: { type: "pull_request", number: 12 }, trigger: { event: "pull_request", action: "labeled", deliveryId: "poll-e1234", matched: { type: "pull_request", action: "labeled" } } } };
	const settle = async () => { for (let i = 0; i < 20; i++) await new Promise((resolve) => setImmediate(resolve)); };
	handlers.completed(job, { outcome: "policy", reason: "auth-mixed-billing", budgetReserved: false });
	await settle();
	assert.deepEqual(posted, [], "no queue completion timestamp, no receipt");
	handlers.completed({ ...job, finishedOn: 123 }, { outcome: "policy", reason: "auth-mixed-billing", budgetReserved: false });
	handlers.completed({ ...job, finishedOn: 124 }, { outcome: "policy", reason: "cost-cap", budgetReserved: true, exitCode: 2 });
	handlers.completed({ ...job, finishedOn: 125 }, { outcome: "completed", exitCode: 0 });
	handlers.completed({ ...job, finishedOn: 126, data: { ...job.data, trigger: { ...job.data.trigger, deliveryId: "a-webhook-guid" } } }, { outcome: "policy", reason: "auth-mixed-billing", budgetReserved: false });
	await settle();
	assert.deepEqual(posted.map((text) => text.split("\n")[0]), [
		"<!-- pi-dispatch-ended:v1 job=gh-poll-e1234 end=refused reason=auth-mixed-billing -->",
		"<!-- pi-dispatch-ended:v1 job=gh-poll-e1234 end=stopped reason=cost-cap -->",
		"<!-- pi-dispatch-terminal:v1 job=gh-poll-e1234 -->",
	]);
	assert.deepEqual(feed.lines.filter(([e]) => e === "receipt").map(([, r]) => [r.end, r.reason, r.finishedAt, r.target.repo]), [
		["refused", "auth-mixed-billing", new Date(123).toISOString(), "github:o/r"],
		["stopped", "cost-cap", new Date(124).toISOString(), "github:o/r"],
		["completed", null, new Date(125).toISOString(), "github:o/r"],
	]);
});

test("a label job's final failure posts its failure comment, then the ended receipt; a retried attempt posts neither", { skip }, async () => {
	const { InfraRetry } = await import("../src/processor.mjs");
	const posted = [], feed = feedRecorder();
	const { handlers } = await runStart({
		env: { PI_LIFECYCLE_RECEIPTS: "1" }, makeLifecycleFeed: feed.makeLifecycleFeed,
		makeAuth: async () => ({ mintToken: async () => "tok", selfId: 1, source: "gh" }),
		makeHost: () => fakeHost({ postStatusComment: async (_job, _target, text) => { await new Promise((resolve) => setImmediate(resolve)); posted.push(text); } }),
	});
	const job = { id: "gh-poll-e1234", name: "github", attemptsMade: 1, opts: { attempts: 2 }, data: { kind: "github", repo: "o/r", flow: "fix", target: { type: "issue", number: 12 }, trigger: { event: "issues", action: "labeled", deliveryId: "poll-e1234", matched: { type: "label" } } } };
	const settle = async () => { for (let i = 0; i < 40; i++) await new Promise((resolve) => setImmediate(resolve)); };
	const err = new InfraRetry("container-infra-exit", { reason: "container-infra-exit" });
	handlers.failed(job, err);
	await settle();
	assert.deepEqual(posted, [], "an attempt the queue retries posts nothing");
	handlers.failed({ ...job, finishedOn: 123 }, err);
	await settle();
	assert.equal(posted.length, 2);
	assert.match(posted[0], /^Failed: /, "the explanation first");
	assert.equal(posted[1].split("\n")[0], "<!-- pi-dispatch-ended:v1 job=gh-poll-e1234 end=failed reason=container-infra-exit -->");
	assert.deepEqual(feed.lines.filter(([e]) => e === "receipt").map(([, r]) => [r.end, r.reason, r.target.type]), [
		["failed", "container-infra-exit", "issue"],
	]);
});

// Issue #1522: the failed listener hands the ended receipt to the poster too, and only the receipt: the failure comment that
// went before it is not tried again. A forge whose auth did not come up is a post that did not happen, not a stdout line.
test("a final failure's ended receipt whose post fails is tried again, and its failure comment is not", { skip }, async () => {
	const { InfraRetry } = await import("../src/processor.mjs");
	const ENDED = "<!-- pi-dispatch-ended:v1 job=gh-poll-e1234 end=failed reason=container-infra-exit -->";
	for (const down of ["post", "auth"]) {
		const tried = [];
		const timers = [];
		const handed = [];
		const { handlers, logsNow } = await runStart({
			makeAuth: async () => (down === "auth" ? null : { mintToken: async () => "tok", selfId: 1, source: "gh" }),
			makeHost: () => fakeHost({ postStatusComment: async (_job, _target, text) => { tried.push(text.split("\n")[0]); throw new Error("unavailable"); } }),
			makeReceiptPoster: (deps) => {
				const poster = makeReceiptPoster({ ...deps, setTimer: (fn, ms) => (timers.push({ fn, ms }), { unref() {} }), clearTimer: () => {} });
				return { ...poster, post: (handoff) => (handed.push(handoff), poster.post(handoff)), close: () => {} };
			},
		});
		const job = { id: "gh-poll-e1234", name: "github", queueName: "pi-jobs", attemptsMade: 1, opts: { attempts: 2 }, finishedOn: 123, data: { kind: "github", repo: "o/r", flow: "fix", target: { type: "issue", number: 12 }, trigger: { event: "issues", action: "labeled", deliveryId: "poll-e1234", matched: { type: "label" } } } };
		handlers.failed(job, new InfraRetry("container-infra-exit", { reason: "container-infra-exit" }));
		for (let i = 0; i < 40; i++) await new Promise((resolve) => setImmediate(resolve));
		if (down === "post") assert.deepEqual(tried.map((line) => line.startsWith("Failed: ") ? "failed" : line), ["failed", ENDED], down);
		assert.deepEqual(timers.map((t) => t.ms), [RECEIPT_RETRY_DELAYS_MS[0]], `${down}: one receipt waits for a try, the failure comment none`);
		// The one hand-off is the receipt's: what its send posts is the ended receipt, never the failure comment.
		assert.deepEqual(handed.map((h) => h.jobId), ["gh-poll-e1234"], down);
		assert.equal(await handed[0].send(), false, `${down}: the forge is still down`);
		const last = down === "post" ? tried.at(-1) : logsNow().filter((line) => line.event === "comment").at(-1)?.text.split("\n")[0];
		assert.equal(last, ENDED, down);
	}
});

test("the worker serves its artifacts store on its own channel from boot, under its name, and shutdown closes it (#942)", { skip }, async () => {
	const { readHostArtifactsManifest } = await import("../src/artifacts-channel.mjs");
	const { makeRedisClient } = await import("../src/connection.mjs");
	const store = tempDir("pi-artifacts-channel-wiring-");
	mkdirSync(join(store, "gh-chan"), { recursive: true });
	writeFileSync(join(store, "gh-chan", "manifest.json"), JSON.stringify({ v: 1, jobId: "gh-chan", createdAt: "2026-11-18T09:00:00.000Z", keepUntil: null, files: [{ name: "after.png", size: 2048, sha256: "a".repeat(64), type: "image/png", scrubbed: false }], dropped: {} }));
	let served = null;
	let missing = null;
	await runStart({
		// Retention 0, as in the comment's test below: the boot sweep must not take the fixed-date manifest.
		env: { PI_LIVE_TRANSCRIPTS: "0", PI_ARTIFACTS_DIR: store, PI_ARTIFACTS_RETENTION_DAYS: "0", PI_WORKER_NAME: "art-chan-942" },
		whileRunning: async ({ captured }) => {
			// Started without being awaited, so boot never waits on it: ask until it has subscribed.
			for (let i = 0; i < 20 && (served === null || served.error === "host-unavailable"); i++) {
				served = await readHostArtifactsManifest({ redis: captured.redis, host: "art-chan-942", jobId: "gh-chan", timeoutMs: 500 });
			}
			missing = await readHostArtifactsManifest({ redis: captured.redis, host: "art-chan-942", jobId: "gh-none", timeoutMs: 2000 });
		},
	});
	assert.deepEqual(served?.manifest?.files.map((f) => f.name), ["after.png"], "PI_ARTIFACTS_DIR's manifest, served on the channel of PI_WORKER_NAME");
	assert.deepEqual(missing, { missing: true });
	const redis = makeRedisClient(VALKEY_URL);
	redis.on("error", () => {});
	try {
		assert.deepEqual(await readHostArtifactsManifest({ redis, host: "art-chan-942", jobId: "gh-chan", timeoutMs: 300 }), { error: "host-unavailable" }, "the shutdown's closers ended the subscription");
	} finally {
		redis.disconnect();
	}
});

test("the worker answers a console's ask for a repository of its own projects.json with a token that only reads it, and for its own overlay (#1355)", { skip }, async () => {
	const { makeSkillReads } = await import("../src/skill-asks.mjs");
	const dir = tempDir("pi-skill-asks-wiring-");
	const member = "github:acme/skill-asks-wiring";
	writeFileSync(join(dir, "projects.json"), JSON.stringify({ version: 1, projects: [{ id: "web", members: [member] }] }));
	mkdirSync(join(dir, "overlay/skills/lint-fix"), { recursive: true });
	writeFileSync(join(dir, "overlay/skills/lint-fix/SKILL.md"), "---\ndescription: d\n---\n");
	const minted = [];
	const asked = [];
	let got = null;
	await runStart({
		env: { PI_PROJECTS_FILE: join(dir, "projects.json"), PI_GLOBAL_PI_DIR: join(dir, "overlay"), PI_WORKER_NAME: "skill-asks-1355" },
		makeAuth: async () => ({ mintToken: async (ask) => { minted.push(ask); return "read-tok"; }, selfId: 1, source: "app" }),
		durable: { readRepositorySkills: async ({ signal, env, ...ask }) => { asked.push(ask); return { state: "read", commit: "c".repeat(40), branch: "main", skills: [], more: 0, unnamed: 0 }; } },
		whileRunning: async ({ captured }) => {
			const page = makeSkillReads({ redis: captured.redis });
			const keys = async () => captured.redis.del(...(await captured.redis.keys("skills:*")), "skills:none");
			await keys();
			const until = Date.now() + 10_000;
			do {
				await new Promise((resolve) => setTimeout(resolve, 200));
				got = await page.read({ members: [member], hosts: ["skill-asks-1355"], ask: true });
			} while (Date.now() < until && (got.repositories.get(member) === null || got.hosts.get("skill-asks-1355") === null));
			await keys();
		},
	});
	assert.deepEqual(asked, [{ remoteUrl: "https://github.com/acme/skill-asks-wiring.git", token: "read-tok", known: null }]);
	assert.deepEqual(minted, [{ kind: "github", repo: "acme/skill-asks-wiring", permissions: { contents: "read", metadata: "read" } }]);
	assert.equal(got.repositories.get(member)?.host, "skill-asks-1355");
	assert.deepEqual(got.hosts.get("skill-asks-1355")?.places.map((p) => [p.source, p.skills.map((s) => s.name)]), [["overlay", ["lint-fix"]]]);
});

test("a final forge record with artifacts posts one harness comment with the kept names and the run page's link (#920)", { skip }, async () => {
	const { InfraRetry } = await import("../src/processor.mjs");
	const store = tempDir("pi-artifacts-wiring-");
	mkdirSync(join(store, "gh-art"), { recursive: true });
	writeFileSync(join(store, "gh-art", "manifest.json"), JSON.stringify({ v: 1, jobId: "gh-art", createdAt: "2026-11-18T09:00:00.000Z", keepUntil: null, files: [{ name: "after.png", size: 2048, sha256: "a".repeat(64), type: "image/png", scrubbed: false }], dropped: {} }));
	const posted = [];
	const host = fakeHost({ postStatusComment: async (job, target, text) => void posted.push({ target, text }) });
	const { recordRun } = await runStartWithRecords({
		// Retention 0 keeps the store's runs forever: the boot sweep runs on the real clock, and judged against it the
		// manifest's fixed `createdAt` expires once the clock drifts past 14 days (issue #284's class).
		env: { PI_LIVE_TRANSCRIPTS: "0", PI_ARTIFACTS_DIR: store, PI_ARTIFACTS_RETENTION_DAYS: "0", PI_CONSOLE_PUBLIC_URL: "https://console.example.org", PI_WORKER_NAME: "art-worker" },
		makeAuth: async () => ({ mintToken: async () => "tok-1", selfId: 1, source: "gh" }),
		makeHost: () => host,
	});
	const data = { kind: "github", repo: "o/n", target: { type: "issue", number: 3 }, flow: "fix" };
	const settled = async () => {
		for (let i = 0; i < 20; i++) await new Promise((r) => setImmediate(r));
	};
	const artifacts = { kept: 1, bytes: 2048, dropped: {} };
	// An attempt the queue will retry says nothing: the next attempt replaces its files.
	recordRun({ job: { id: "gh-art", name: "github", attemptsMade: 0, opts: { attempts: 2 }, data }, error: Object.assign(new InfraRetry("container-infra-exit", { reason: "container-infra-exit" }), { artifacts }), startedAt: "a", endedAt: "b" });
	await settled();
	assert.deepEqual(posted, []);
	recordRun({ job: { id: "gh-art", name: "github", attemptsMade: 1, opts: { attempts: 2 }, data }, result: { outcome: "completed", artifacts }, startedAt: "a", endedAt: "b" });
	await settled();
	assert.equal(posted.length, 1);
	assert.deepEqual(posted[0].target, data.target);
	// The link names this worker (issue #942), so the one console address finds the run on the host that kept its files.
	assert.equal(posted[0].text, "pi-dispatch kept 1 file from job `gh-art` for its reviewer:\n- `after.png` (2 KB)\nOpen them on the run page: https://console.example.org/run?id=gh-art&historyHost=art-worker#p-artifacts");
	// A record without artifacts, and a local job, post nothing.
	recordRun({ job: { id: "gh-none", name: "github", data }, result: { outcome: "completed" }, startedAt: "a", endedAt: "b" });
	recordRun({ job: { id: "local-1", name: "local", data: { kind: "local", folder: "/f", flow: "tidy" } }, result: { outcome: "completed", artifacts }, startedAt: "a", endedAt: "b" });
	await settled();
	assert.equal(posted.length, 1);
});

test("the history channel's subscription that fails at boot is tried again while the worker runs, boot never waits on it, and its one closer closes what held, once (#1096)", { skip }, async () => {
	const { keepServing: realKeepServing } = await import("../src/keep-serving.mjs");
	const tries = [];
	const closes = [];
	let failFirst;
	const firstAnswer = new Promise((resolve) => { failFirst = resolve; });
	// The real serveHistory's contract: a failed try has closed its own reader, and a held one closes its reader on close.
	const serveHistory = async ({ host, reader }) => {
		tries.push(host);
		if (tries.length === 1) {
			await firstAnswer;
			await reader.close();
			throw new Error("history subscription timed out");
		}
		return { close: async () => { closes.push(host); await reader.close(); } };
	};
	const waits = [];
	const keepServing = (options) => realKeepServing({ ...options, sleep: async (ms) => { waits.push(ms); return true; } });
	let closers;
	const out = await runStart({
		env: { PI_WORKER_NAME: "history-retry-worker", PI_SWEEP_INTERVAL_HOURS: "0" },
		serveHistory,
		keepServing,
		whileRunning: async ({ captured }) => {
			assert.equal(tries.length, 1, "boot went on while its first subscription was still pending");
			closers = armedClosers(captured);
			failFirst();
			for (let turn = 0; turn < 100 && tries.length < 2; turn++) await new Promise((resolve) => setImmediate(resolve));
			await new Promise((resolve) => setImmediate(resolve));
			assert.equal(tries.length, 2, "tried again, without a restart");
			assert.equal(armedClosers(captured), closers, "no closer added for the retry");
		},
	});
	assert.deepEqual(tries, ["history-retry-worker", "history-retry-worker"]);
	assert.deepEqual(waits, [5_000], "the first wait of the backoff");
	const lines = out.logsNow().filter((line) => line.event?.startsWith("history_reader_")).map(({ event, failedAttempts, waitedSeconds }) => [event, failedAttempts, waitedSeconds]);
	assert.equal(lines.length, 2, JSON.stringify(lines));
	assert.deepEqual(lines[0], ["history_reader_unavailable", undefined, undefined]);
	assert.equal(lines[1][0], "history_reader_recovered");
	assert.equal(lines[1][1], 1);
	assert.ok(Number.isSafeInteger(lines[1][2]) && lines[1][2] >= 0);
	assert.deepEqual(closes, ["history-retry-worker"], "the harness's shutdown closed what held, once");
});

test("the artifacts channel's subscription that fails at boot is tried again while the worker runs, beside the history channel's, and its one closer closes what held, once (#1096)", { skip }, async () => {
	const { keepServing: realKeepServing } = await import("../src/keep-serving.mjs");
	const store = tempDir("pi-artifacts-retry-wiring-");
	const tries = [];
	const closes = [];
	let failFirst;
	const firstAnswer = new Promise((resolve) => { failFirst = resolve; });
	const serveArtifacts = async ({ host, storeDir }) => {
		tries.push([host, storeDir]);
		if (tries.length === 1) {
			await firstAnswer;
			throw new Error("artifacts subscription timed out");
		}
		return { close: async () => { closes.push(host); } };
	};
	const waits = [];
	const keepServing = (options) => realKeepServing({ ...options, sleep: async (ms) => { waits.push(ms); return true; } });
	let closers;
	const out = await runStart({
		env: { PI_WORKER_NAME: "artifacts-retry-worker", PI_ARTIFACTS_DIR: store, PI_ARTIFACTS_RETENTION_DAYS: "0", PI_SWEEP_INTERVAL_HOURS: "0" },
		serveArtifacts,
		keepServing,
		whileRunning: async ({ captured }) => {
			assert.equal(tries.length, 1, "boot went on while its first subscription was still pending");
			closers = armedClosers(captured);
			failFirst();
			for (let turn = 0; turn < 100 && tries.length < 2; turn++) await new Promise((resolve) => setImmediate(resolve));
			await new Promise((resolve) => setImmediate(resolve));
			assert.equal(tries.length, 2, "tried again, without a restart");
			assert.equal(armedClosers(captured), closers, "no closer added for the retry");
		},
	});
	assert.deepEqual(tries, [["artifacts-retry-worker", store], ["artifacts-retry-worker", store]], "each try serves the store under the worker's name");
	assert.deepEqual(waits, [5_000], "the first wait of the backoff, and the history channel, which held, waited for nothing");
	const lines = out.logsNow().filter((line) => line.event?.startsWith("artifacts_channel_")).map(({ event, failedAttempts, waitedSeconds }) => [event, failedAttempts, waitedSeconds]);
	assert.equal(lines.length, 2, JSON.stringify(lines));
	assert.deepEqual(lines[0], ["artifacts_channel_unavailable", undefined, undefined]);
	assert.equal(lines[1][0], "artifacts_channel_recovered");
	assert.equal(lines[1][1], 1);
	assert.ok(Number.isSafeInteger(lines[1][2]) && lines[1][2] >= 0);
	assert.deepEqual(out.logsNow().filter((line) => line.event?.startsWith("history_reader_")), [], "the history channel says nothing of the other's failure");
	assert.deepEqual(closes, ["artifacts-retry-worker"], "the harness's shutdown closed what held, once");
});

// --- the job lifecycle feed's ended lines (issue #1136) -------------------------------------------------------------------

/** A feed factory that keeps every line and the options the boot built it with. */
function feedRecorder() {
	const lines = [];
	const built = [];
	return { lines, built, makeLifecycleFeed: (opts) => (built.push(opts), { write: (event, fields) => (lines.push([event, fields]), true) }) };
}

test("issue #1136: the boot builds one worker feed under its name, and recordRun writes ended for a record that ends the job, never for a retried attempt or a recovery's", { skip }, async () => {
	const { InfraRetry } = await import("../src/processor.mjs");
	const feed = feedRecorder();
	const { recordRun } = await runStartWithRecords({ env: { PI_WORKER_NAME: "mini1", PI_LIFECYCLE_FEED: "1" }, makeLifecycleFeed: feed.makeLifecycleFeed });
	assert.equal(feed.built.length, 1);
	assert.deepEqual([feed.built[0].writer, feed.built[0].host, feed.built[0].enabled, typeof feed.built[0].logsDir], ["worker", "mini1", true, "string"]);
	const data = { kind: "github", repo: "acme/web", target: { type: "issue", number: 7 }, trigger: { matched: { index: 2, type: "label" }, deliveryId: "d1" }, flow: "fix" };
	const job = (attemptsMade) => ({ id: "gh-d1", name: "github", data, opts: { attempts: 2 }, attemptsMade });
	recordRun({ job: job(0), result: { outcome: "completed", reason: null, budgetReserved: true, tokens: { input: 1, output: 1, total: 2, cost: 0.0123 }, dollars: { reservedMicros: 500000, settledMicros: 12300, basis: "metered" } } });
	recordRun({ job: job(0), error: new InfraRetry("never started", { reason: "container-never-started" }) });
	recordRun({ job: job(1), error: new InfraRetry("never started", { reason: "container-never-started" }) });
	recordRun({ job: { id: "gh-d2", name: "github", data, opts: { attempts: 2 }, attemptsMade: 0 }, result: { outcome: "failed", reason: "recovery-enqueued" } });
	recordRun({ job: { id: "repeat:nightly:1", name: "local", data: { kind: "local", folder: "/srv/app", trigger: { id: "nightly" } }, attemptsMade: 0 }, result: { outcome: "policy", reason: "dollar-cap", budgetReserved: false } });
	const target = { repo: "github:acme/web", type: "issue", number: 7 };
	assert.deepEqual(feed.lines, [
		["ended", { jobId: "gh-d1", outcome: "completed", reason: null, budgetReservedMicros: 500000, costMicros: 12300, settledMicros: 12300, trigger: 2, target, recoveryOf: null }],
		["ended", { jobId: "gh-d1", outcome: "failed", reason: "container-never-started", budgetReservedMicros: null, costMicros: null, settledMicros: null, trigger: 2, target, recoveryOf: null }],
		["ended", { jobId: "repeat:nightly:1", outcome: "policy", reason: "dollar-cap", budgetReservedMicros: null, costMicros: null, settledMicros: null, trigger: "nightly", target: { folder: "/srv/app" }, recoveryOf: null }],
	]);
});

test("issue #1136: the processor is handed the feed and this worker's default venue, and PI_LIFECYCLE_FEED=0 builds it off", { skip }, async () => {
	const feed = feedRecorder();
	const { captured } = await runStart({ env: { PI_LIFECYCLE_FEED: "0" }, makeLifecycleFeed: feed.makeLifecycleFeed });
	assert.equal(feed.built[0].enabled, false);
	assert.equal(typeof captured.deps.lifecycleFeed?.write, "function", "the processor's deps carry the one feed");
	assert.equal(captured.deps.defaultVenue, "local");
	await assert.rejects(() => runStart({ env: { PI_LIFECYCLE_FEED: "yes" } }), (e) => e.piDispatchConfig === true && /PI_LIFECYCLE_FEED/.test(e.message));
});

test("issue #1136: a terminal stall failure with no record and no recovery writes its ended line, failed with no reason; a lost lock after completion writes none", { skip }, async () => {
	const feed = feedRecorder();
	const logsDir = tempDir("pi-lifecycle-stall-");
	writeFileSync(join(logsDir, "gh-41.json"), `${JSON.stringify(lostLockRecord("gh-41"))}\n`);
	const makeAuth = async () => ({ mintToken: async () => "tok", selfId: 1, source: "gh" });
	const out = await runStart({ env: { PI_LOGS_DIR: logsDir, PI_ON_FAILURE: "/nope/pi-notify-does-not-exist" }, makeAuth, makeHost: () => fakeHost(), makeLifecycleFeed: feed.makeLifecycleFeed });
	const stall = await stalledError();
	out.handlers.failed(lostLockJob("gh-42", { data: { kind: "github", repo: "o/r", target: { type: "issue", number: 7 }, trigger: { matched: { index: 0 } } } }), stall);
	await settleListeners();
	out.handlers.failed(lostLockJob("gh-41"), stall);
	await settleListeners();
	assert.deepEqual(feed.lines, [["ended", { jobId: "gh-42", outcome: "failed", reason: null, budgetReservedMicros: null, costMicros: null, settledMicros: null, trigger: 0, target: { repo: "github:o/r", type: "issue", number: 7 }, recoveryOf: null }]]);
});

test("issue #1136: a terminal stall failure whose attempt has its own failed record writes no second ended line; that record's recordRun wrote it", { skip }, async () => {
	const feed = feedRecorder();
	const logsDir = tempDir("pi-lifecycle-stall-own-");
	writeFileSync(join(logsDir, "gh-43.json"), `${JSON.stringify(lostLockRecord("gh-43", { outcome: "failed", reason: "infra" }))}\n`);
	const makeAuth = async () => ({ mintToken: async () => "tok", selfId: 1, source: "gh" });
	const out = await runStart({ env: { PI_LOGS_DIR: logsDir, PI_ON_FAILURE: "/nope/pi-notify-does-not-exist" }, makeAuth, makeHost: () => fakeHost(), makeLifecycleFeed: feed.makeLifecycleFeed });
	out.handlers.failed(lostLockJob("gh-43"), await stalledError());
	await settleListeners();
	assert.ok(out.logsNow().some((l) => l.event === "job_failed" && l.jobId === "gh-43"), "the failure path ran (not vacuous)");
	assert.deepEqual(feed.lines, []);
});

test("issue #1136: a job the queue failed for good with no record writes ended from the failed listener, once; a retry writes deferred, a recorded end and a wake write nothing there", { skip }, async () => {
	const feed = feedRecorder();
	const out = await runStartWithRecords({ makeLifecycleFeed: feed.makeLifecycleFeed });
	const data = { kind: "local", folder: "/srv/app", trigger: { id: "nightly" } };
	// A throw before any record (an unreadable local event authority): BullMQ fails it for good, with nothing recorded.
	out.handlers.failed({ id: "local-a", data, attemptsMade: 2, finishedOn: 9, timestamp: 1 }, new Error("local event authority could not be read"));
	// A retried attempt: no finishedOn, so not the job's end.
	out.handlers.failed({ id: "local-b", data, attemptsMade: 1, timestamp: 2 }, new Error("retry me"));
	// A terminal failure whose record ended the job: recordRun wrote the line, the listener writes none.
	const recorded = { id: "local-c", name: "local", data, opts: { attempts: 1 }, attemptsMade: 0, timestamp: 3 };
	out.recordRun({ job: recorded, result: { outcome: "failed", reason: "worker-error" } });
	out.handlers.failed({ ...recorded, attemptsMade: 1, finishedOn: 9 }, new Error("worker error"));
	// A wake notice is no request: admitted by nobody, it never ends either.
	out.handlers.failed({ id: "gh-x:wake", data: { kind: "github", deferredStartWake: { v: 1 } }, attemptsMade: 2, finishedOn: 9, timestamp: 4 }, new Error("x"));
	await settleListeners();
	assert.deepEqual(feed.lines.map(([event, f]) => [event, f.jobId, f.outcome, f.reason]), [
		["ended", "local-a", "failed", null],
		["deferred", "local-b", undefined, undefined],
		["ended", "local-c", "failed", "worker-error"],
	]);
	assert.deepEqual(feed.lines[0][1], { jobId: "local-a", outcome: "failed", reason: null, budgetReservedMicros: null, costMicros: null, settledMicros: null, trigger: "nightly", target: { folder: "/srv/app" }, recoveryOf: null });
});

test("issue #1136: a job that returned without a record writes ended from the completed listener with its outcome; a recorded one and a lost-lock replay write none there", { skip }, async () => {
	const feed = feedRecorder();
	const out = await runStartWithRecords({ makeLifecycleFeed: feed.makeLifecycleFeed });
	// An answer draft with no runtime returns a policy outcome and writes no record.
	out.handlers.completed({ id: "draft-1", data: { kind: "answer-draft", answerDraft: { runId: "r", ruleId: "q" } }, timestamp: 1 }, { outcome: "policy", reason: "answer-draft-unavailable", budgetReserved: false });
	const data = { kind: "local", folder: "/srv/app", trigger: { id: "nightly" } };
	const recorded = { id: "local-c", name: "local", data, opts: { attempts: 1 }, attemptsMade: 0, timestamp: 3 };
	out.recordRun({ job: recorded, result: { outcome: "completed", reason: null } });
	out.handlers.completed(recorded, { outcome: "completed", reason: null });
	// A lost-lock replay: the processor tells the wiring the record it replays wrote the line.
	const replayed = { id: "local-r", name: "local", data, timestamp: 5 };
	out.captured.deps.lifecycleEnded(replayed);
	out.handlers.completed(replayed, { outcome: "completed", reason: null });
	await settleListeners();
	assert.deepEqual(feed.lines.map(([event, f]) => [event, f.jobId, f.outcome, f.reason]), [
		["ended", "draft-1", "policy", "answer-draft-unavailable"],
		["ended", "local-c", "completed", null],
	]);
});

test("issue #1136: a cancelled local event the reconciler removes ends in this worker's feed: admitted when no worker took it, then ended removed", { skip }, async () => {
	const feed = feedRecorder();
	const started = [];
	await runStart({ env: { PI_WORKER_NAME: "mini3" }, makeLifecycleFeed: feed.makeLifecycleFeed, startLocalEventReconciler: (opts) => (started.push(opts), { close: async () => {} }) });
	assert.equal(started.length, 1, "a named worker runs the reconciler");
	assert.equal(started[0].worker, "mini3");
	const data = { kind: "local", folder: "/srv/app", trigger: { id: "on-close" }, localEvent: { v: 1 } };
	started[0].onRemoved({ id: "local-event-abc", name: "local", attemptsMade: 0, attemptsStarted: 0, data });
	started[0].onRemoved({ id: "local-event-def", name: "local", attemptsMade: 0, attemptsStarted: 1, data });
	assert.deepEqual(feed.lines.map(([event, f]) => [event, f.jobId, f.outcome ?? null]), [
		["admitted", "local-event-abc", null],
		["ended", "local-event-abc", "removed"],
		["ended", "local-event-def", "removed"],
	]);
});

test("issue #1594: every worker sweeps the finished jobs of the queues it serves, and ends the sweep as it stops, whatever PI_SWEEP_INTERVAL_HOURS says", { skip }, async () => {
	for (const [env, names] of [[{ PI_SWEEP_INTERVAL_HOURS: "0" }, ["pi-jobs"]], [{ PI_WORKER_NAME: "mini3" }, ["pi-jobs", "pi-jobs@mini3"]]]) {
		const started = [];
		const sweep = { close: async () => {} };
		const out = await runStart({ env, startFinishedJobSweep: (opts) => (started.push(opts), sweep) });
		assert.deepEqual(started.map((opts) => opts.names), [names]);
		assert.equal(typeof started[0].redis?.eval, "function");
		assert.ok(out.captured.extraClosers.includes(sweep));
	}
});

test("issue #1136: the feed's reaper runs at boot on the run history's retention, and in the retention sweep beside the allocation files", { skip }, async () => {
	const built = [];
	const passes = [];
	const sweeps = [];
	await runStart({
		env: { PI_LOG_RETENTION_DAYS: "9" },
		makeLifecycleFeedReaper: (opts) => (built.push(opts), async (options) => void passes.push(options ?? null)),
		makeRetentionSweep: (opts) => (sweeps.push(opts), { start() {}, close: async () => {} }),
	});
	assert.equal(built.length, 1);
	assert.equal(built[0].retentionDays, 9);
	assert.equal(typeof built[0].now, "function");
	assert.deepEqual(passes, [null], "one boot pass");
	const names = sweeps[0].reapers.map((r) => r.name);
	assert.equal(names[names.indexOf("allocation_log") + 1], "lifecycle_feed");
	await sweeps[0].reapers.find((r) => r.name === "lifecycle_feed").reap({ stopped: () => false });
	assert.equal(passes.length, 2, "the sweep's pass is the same reaper");
});

test("issue #1136: the resident supervisor is built from the worker's own triggers file and name, feeds the host budget its reservations, boots after the worker exists and joins the closers", { skip }, async () => {
	const dir = tempDir("pi-residents-wiring-");
	const triggersPath = join(dir, "triggers.json");
	// Its folder apart from the triggers file's: a folder inside it would be refused as an overlap.
	const state = process.getBuiltinModule("node:fs").realpathSync.native(tempDir("pi-residents-state-"));
	writeFileSync(triggersPath, JSON.stringify({ version: 14, triggers: [], residents: { triage: { purpose: "triage", image: `ghcr.io/acme/triage@sha256:${"a".repeat(64)}`, command: "/triage", folder: state, worker: "mini3", venue: "local" } } }));
	const handed = [];
	const booted = [];
	const order = [];
	const copies = [];
	const fake = { reservations: () => ({ memMiB: 1024, cpuCenti: 50, count: 1 }), boot: async () => void booted.push("boot"), close: async () => void order.push("residents stopped") };
	const reaped = [];
	const sweeps = [];
	const { captured } = await runStart({
		env: { PI_TRIGGERS_FILE: triggersPath, PI_WORKER_NAME: "mini3", PI_RESIDENTS_DIR: join(dir, "residents") },
		makeResidentSupervisor: (args) => (handed.push(args), fake),
		makeResidentAuditCopy: (args) => (copies.push(args), { start: () => void order.push("copy starts"), close: async () => void order.push("copy closed") }),
		makeResidentReapers: (opts) => (reaped.push(opts), { records: async () => void reaped.push("records"), audit: async () => void reaped.push("audit"), feeds: async () => void reaped.push("feeds") }),
		makeRetentionSweep: (opts) => (sweeps.push(opts), { start() {}, close: async () => {} }),
	});
	assert.equal(handed.length, 1);
	const args = handed[0];
	assert.equal(args.workerName, "mini3");
	assert.equal(args.residentsDir, join(dir, "residents"));
	assert.equal(args.entries().triage.worker, "mini3", "the block of the worker's own triggers file, read through the loader");
	assert.deepEqual(Object.keys(args.venues), ["local"], "one runner per blessed venue");
	assert.equal(typeof args.isPaused, "function");
	assert.equal(typeof args.preStart, "function");
	assert.deepEqual(await args.preStart(args.entries().triage), null, "nothing in this entry or its folder refuses it");
	assert.deepEqual(captured.hostBudget.residentReservations(), { memMiB: 1024, cpuCenti: 50, count: 1 }, "the host budget reads the supervisor's reservations");
	assert.deepEqual(booted, ["boot"]);
	// Issue #1382: every worker copies its audit rows from its boot on, and the last pass follows the stops of its residents.
	assert.deepEqual([copies.length, copies[0].host, copies[0].logsDir, typeof copies[0].redis], [1, "mini3", reaped[0].logsDir, "object"]);
	assert.deepEqual(order, ["copy starts", "residents stopped", "copy closed"], "its stop joins the closers");
	assert.deepEqual(reaped.slice(1), ["records", "audit", "feeds"], "one boot pass of each reaper");
	const names = sweeps[0].reapers.map((r) => r.name);
	assert.deepEqual(names.slice(names.indexOf("lifecycle_feed") + 1, names.indexOf("lifecycle_feed") + 4), ["resident_records", "resident_audit", "resident_feed"]);
	// Both sides are built: an entry with models passes the first refusal and is held to the catalog (a Radius decision
	// model is unknown to it), and a writer's forge field passes it too, its token resolved at its start.
	const withModels = { ...args.entries().triage, models: ["openrouter/nace-ai/drex-max-v2"], dayHoldMicros: 1_000_000, dayHoldUsd: "1.00", side: "model" };
	assert.deepEqual(await args.preStart(withModels), null);
	assert.deepEqual(await args.preStart({ ...withModels, models: ["radius/pi-decision"] }), { reason: "model-unknown", field: "models" });
	assert.deepEqual(await args.preStart({ ...args.entries().triage, forge: { profile: "app", host: "github.com" }, side: "writer" }), null, "credentials-not-built is lifted for the writer side");
	// Issue #1266: this worker carries a resident's messages, so an entry with them starts (the seam is wired true), and its
	// flow is wired; issue #1263: and reads items for it, so an entry with forgeRead starts too.
	assert.deepEqual(await args.preStart({ ...args.entries().triage, pages: { maxFiles: null, maxFileMb: null }, messages: { people: true } }), null);
	assert.deepEqual(await args.preStart({ ...args.entries().triage, pages: { maxFiles: null, maxFileMb: null }, reads: { triggers: [], repos: ["github:acme/api"], folders: [] }, forgeRead: true }), null, "forge-read-not-built is lifted");
	for (const method of ["deliver", "outbox", "forget"]) assert.equal(typeof args.messages?.[method], "function", `and the messages seam: ${method}`);
	assert.equal(typeof args.spend?.open, "function", "the segments are wired");
	assert.equal(typeof args.models?.prepare, "function", "and the model seam");
	for (const method of ["prepare", "arm", "withdraw", "remove"]) assert.equal(typeof args.credentials?.[method], "function", `and the writer's credentials seam: ${method}`);
	assert.equal(args.withdraw, undefined, "the stop's withdrawal is the credentials seam's own");
	// A writer whose profile this deployment does not declare is refused at its start, before any resolver runs.
	assert.deepEqual(await args.credentials.prepare({ ...args.entries().triage, forge: { profile: "undeclared", host: "github.com" }, side: "writer" }), { refused: "forge-profile-unknown" });
	assert.equal(typeof args.readLease, "function", "the boot sweep reads who holds a lease");
});

test("issue #1263: an item read counts a forge as configured only while this worker holds its sign-in (or a re-resolve is pending), and every request the read's hosts make carries the read's signal", { skip }, async () => {
	const { makeResidentForgeReader: real } = await import("../src/resident-forge-read.mjs");
	const seen = [];
	const capture = (args) => (seen.push(args), real(args));
	// No GitHub credential, for good (a determinate failure): not configured, so a github: read is refused before the hour.
	await runStart({ makeAuth: async () => { throw Object.assign(new Error("no GitHub credential"), { piDispatchConfig: true }); }, makeResidentForgeReader: capture });
	assert.equal(seen[0].configured("github"), false, "no sign-in held and none pending");
	assert.equal(seen[0].configured("gitlab"), false, "a forge with no configuration");
	// A transient failure leaves a re-resolve behind: configured, and the read asks the sign-in again.
	await runStart({ makeResidentForgeReader: capture });
	assert.equal(seen[1].configured("github"), true, "a re-resolve is pending");
	// Both signed in: configured, and each request of each host the read builds carries the read's signal.
	const requests = [];
	const residentForgeFetch = async (url, init = {}) => {
		requests.push({ url: String(url), signal: init.signal });
		const path = new URL(String(url)).pathname;
		const body = /\/(comments|notes|reviews)$/.test(path) ? [] : { title: "t", body: "b", description: "b", state: "open", labels: [] };
		return new Response(JSON.stringify(body), { status: 200, headers: { "content-type": "application/json" } });
	};
	await runStart({
		env: { GITLAB_TOKEN: "glpat-x" },
		makeAuth: async () => ({ mintToken: async () => "gh-tok", selfId: 1, source: "gh" }),
		makeGitLabAuth: async () => ({ mintToken: async () => "gl-tok", selfId: 2, source: "pat" }),
		makeResidentForgeReader: capture,
		residentForgeFetch,
	});
	const args = seen[2];
	assert.deepEqual(["github", "gitlab", "forgejo", "azure"].map((kind) => args.configured(kind)), [true, true, false, false]);
	const controller = new AbortController();
	const github = args.hostFor("github", { signal: controller.signal });
	await github.readItem("acme/api", { type: "issue", number: 3 }, "gh-tok");
	assert.deepEqual(await github.readComments("acme/api", { type: "issue", number: 3 }, "gh-tok"), { comments: [], older: 0 });
	const gitlab = args.hostFor("gitlab", { signal: controller.signal });
	await gitlab.readItem({ repo: "group/proj", byPath: true }, { type: "pull_request", number: 4 }, "gl-tok");
	await gitlab.readComments({ repo: "group/proj", byPath: true }, { type: "pull_request", number: 4 }, "gl-tok");
	assert.equal(args.hostFor("forgejo", { signal: controller.signal }), null, "no host for a forge this worker has not");
	assert.deepEqual(requests.map((r) => new URL(r.url).host), ["api.github.com", "api.github.com", "gitlab.com", "gitlab.com"]);
	assert.ok(requests.every((r) => r.signal === controller.signal), "every request carries the read's signal");
	// Through the reader: a read's own deadline signal reaches the forge's requests.
	requests.length = 0;
	const reader = real({ ensureAuth: async () => ({ mintToken: async () => "gh-tok" }), hostFor: args.hostFor, configured: args.configured });
	const deadline = new AbortController();
	await reader.read({ repo: "github:acme/api", type: "pull_request", number: 5, signal: deadline.signal });
	assert.deepEqual(requests.map((r) => new URL(r.url).pathname.split("/").at(-1)).sort(), ["5", "comments", "comments", "reviews"], "the item, its conversation, its comments on code and its reviews");
	assert.ok(requests.every((r) => r.signal === deadline.signal));
});

test("issue #1240: the council runtime reads the live projects, the standing answers and the trigger a request was asked under, with a read-only token, and a job that failed above the processor is told to it", { skip }, async () => {
	const { makeCouncilRuntime: real } = await import("../src/council-runtime.mjs");
	const { enqueueCouncilJob } = await import("../src/queue.mjs");
	assert.equal(typeof enqueueCouncilJob, "function");
	const dir = tempDir("pi-council-start-");
	const [projects, triggers] = [join(dir, "projects.json"), join(dir, "triggers.json")];
	const council = { mode: "shadow", members: [{ role: "risk", model: "anthropic/claude-opus-5-5" }, { role: "cost", model: "openai/gpt-5.2" }] };
	writeFileSync(projects, JSON.stringify({ version: 5, projects: [{ id: "web", members: ["github:acme/web", "azure:acme/web/web"], council }] }));
	const standing = { id: "limits", title: "Limits", text: "Per key.", projects: ["web"], repo: "github:acme/web" };
	writeFileSync(triggers, JSON.stringify({ version: 1, triggers: [], standingAnswers: [standing] }));
	const asked = [];
	const refused = [];
	let options = null;
	let drafts = null;
	const owned = [];
	let supervisor = null;
	let noted = null;
	let state = null;
	let preparer = null;
	const { captured, registered } = await runStart({
		env: { PI_PROJECTS_FILE: projects, PI_TRIGGERS_FILE: triggers, GITLAB_TOKEN: "glpat-x", FORGEJO_URL: "https://forge.example", FORGEJO_TOKEN: "x", FORGEJO_WEBHOOK_SECRET: "y" },
		makeAuth: async () => ({ mintToken: async (ask) => (asked.push(ask), "gh-tok"), selfId: 1, source: "gh" }),
		whileRunning: async () => {
			state = await options.jobState("council-none");
			// And a note a resident proposes is judged with this host's projects and forges, and kept in its Valkey.
			const file = { digest: "d".repeat(64), notes: [{ title: "Who?", text: "Us.", about: "github:acme/web", sources: [] }, { title: "Where?", text: "There.", about: "azure:acme/web/web", sources: ["a.md"] }] };
			noted = await supervisor.notes.sync({ name: "wiring-desk", project: "web", file, inbox: dir });
			const redis = (await import("../src/connection.mjs")).makeRedisClient(VALKEY_URL, {});
			await redis.del("resident:notes:wiring-desk", "knowledge:notes:web", ...await redis.keys("knowledge:note:web:*"));
			redis.disconnect();
			for (const repo of ["github:acme/web", "github:acme/other"]) owned.push((await drafts.fresh([{ ...standing, sources: [{ repo, path: "a.md", sha: "a".repeat(40) }] }])).length);
		},
		makePrepareWorkspace: (given) => { preparer = given; return async () => { throw new Error("never run here"); }; },
		durable: { makeAnswerDraftRuntime: (given) => (drafts = given, makeAnswerDraftRuntime(given)) },
		makeResidentSupervisor: (given) => (supervisor = given, { reservations: () => ({ memMiB: 0, cpuCenti: 0, count: 0 }), boot: async () => {}, close: async () => {} }),
		makeCouncilRuntime: (given) => { options = given; const runtime = real(given); return { ...runtime, refused: async (data, result) => refused.push([data, result]) }; },
	});
	assert.deepEqual(options.projects().map((p) => [p.id, p.council.mode]), [["web", "shadow"]]);
	assert.deepEqual((await options.standingAnswers()).map((a) => a.id), ["limits"]);
	// Issue #1317: the answers nothing holds back, for a council and for a draft: by its words here, which needs no look.
	writeFileSync(triggers, JSON.stringify({ version: 1, triggers: [], standingAnswers: [standing, { ...standing, id: "unseen", text: "Per key.\u{e0041}" }] }));
	assert.deepEqual((await options.standingAnswers()).map((a) => a.id), ["limits"], "none that is held back");
	assert.deepEqual((await drafts.fresh([standing, { ...standing, id: "unseen", text: "Per key.\u{e0041}" }])).map((a) => a.id), ["limits"], "nor for a draft");
	assert.deepEqual((await drafts.fresh([{ ...standing, reviewAfterDays: 7, adoptedAt: "2020-01-01T00:00:00.000Z" }])), []);
	// And by the projects as this host has them: a file of a repository that is the project's, and one that is not.
	assert.deepEqual(owned, [1, 0]);
	assert.deepEqual(noted, { results: [{ kept: true }, { why: "not-here" }] });
	assert.ok(captured.extraClosers.includes(supervisor.notes), "its read ends with the worker");
	writeFileSync(triggers, JSON.stringify({ version: 999, triggers: [] }));
	assert.throws(() => options.standingAnswers(), (error) => error.newer === true, "a later release's file is said as one");
	assert.deepEqual(await options.approvalPolicy({ kind: "github", trigger: { matched: { index: 0 } } }, { action: "budget-raise" }), { newer: true });
	assert.deepEqual(await options.questionPolicy({ triggerIndex: 0, configDigest: "a".repeat(64) }), { newer: true });
	writeFileSync(triggers, JSON.stringify({ version: 1, triggers: [] }));
	assert.deepEqual(await options.questionPolicy({ triggerIndex: 0, configDigest: "a".repeat(64) }), { refused: "question-policy-changed" });
	assert.deepEqual([options.selfId("github"), options.selfId("azure"), options.selfId("nowhere")], [1, null, null], "its own account, on a forge it has one");
	assert.match(readFileSync(new URL("../src/start.mjs", import.meta.url), "utf8"), /selfId: \(kind\) => \(kind === "azure" \? forges\.azure\?\.auth\?\.selfId\?\.id : forges\[kind\]\?\.auth\?\.selfId\) \?\? null,/, "Azure DevOps' is an object");
	assert.equal((await options.approvalPolicy({ kind: "github", trigger: { matched: { index: 0 } } }, { action: "budget-raise" })).refused, "approval-policy-changed");
	assert.equal(await options.mint({ kind: "github", repo: "acme/web" }), "gh-tok");
	assert.deepEqual(asked.at(-1), { kind: "github", repo: "acme/web", permissions: { contents: "read", metadata: "read" } }, "one repository, read only");
	assert.equal(options.remoteUrlFor({ kind: "github", repo: "acme/web" }), "https://github.com/acme/web.git");
	assert.equal(options.remoteUrlFor({ kind: "gitlab", repo: "acme/web" }), "https://gitlab.com/acme/web.git");
	assert.equal(options.remoteUrlFor({ kind: "forgejo", repo: "acme/web" }), "https://forge.example/acme/web.git");
	assert.equal(typeof options.readItem, "function");
	assert.equal(typeof options.resolveClassifier, "function");
	// Issue #1568: how a task ends is read off its work record, and what a person says of a settled request joins what is settled there.
	await assert.rejects(options.taskEnds({ kind: "github", repo: "acme/web", target: { type: "issue", number: 1 } }), /work record could not be read/, "a store that does not answer is not a no");
	assert.equal(options.settledAnswers, captured.deps.settled, "the one its runs read");
	assert.equal(state, "missing", "a job nobody queued");
	assert.equal(typeof captured.deps.councilRuntime.resolve, "function", "handed to the pickup and the processor");
	assert.equal(preparer.councilRuntime, captured.deps.councilRuntime, "and the same one to the preparer");
	const data = { kind: "council", council: { id: "a".repeat(64) } };
	registered.failed({ id: "council-x", data, attemptsMade: 1, finishedOn: 5, opts: {} }, new Error("stalled"));
	registered.failed({ id: "council-x", data, attemptsMade: 1, opts: {} }, new Error("stalled"));
	assert.deepEqual(refused, [[data, null]], "the last failure alone");
});

test("issue #1241: a council that decides is handed the projects file as it is on disk, every live host or none, the item's other jobs, and one queue and one comment for the run that goes on", { skip }, async () => {
	const { makeCouncilRuntime: real } = await import("../src/council-runtime.mjs");
	const dir = tempDir("pi-council-decide-");
	const projects = join(dir, "projects.json");
	const council = (mode) => ({ version: 5, projects: [{ id: "web", members: ["github:acme/web"], council: { mode, members: [{ role: "risk", model: "anthropic/claude-opus-5-5" }, { role: "cost", model: "openai/gpt-5.2" }] } }] });
	writeFileSync(projects, JSON.stringify(council("decide")));
	const triggers = join(dir, "triggers.json");
	const asks = (run) => writeFileSync(triggers, JSON.stringify({ triggers: run === null ? [] : [{ on: { type: "label", any: ["pi-triage"] }, run: { kind: "github", flow: "triage", awaitInput: true, resume: true, provider: "anthropic", model: "m", ...run } }] }));
	asks(null);
	const added = [];
	const posted = [];
	const overruled = [];
	const runEnded = [];
	let jobs = [];
	let options = null;
	const queue = { name: "pi-jobs", add: async (...args) => (added.push(args), { id: args[2]?.jobId }), getJobs: async ([state], from, to) => (state === "wait" ? jobs.slice(from, to + 1) : []), getJob: async () => undefined, waitUntilReady: async () => {}, close: async () => {}, disconnect: async () => {}, on: () => {}, off: () => {}, removeListener: () => {} };
	const item = { kind: "github", repo: "acme/web", target: { type: "issue", number: 7 } };
	await runStartWithRecords({
		env: { PI_PROJECTS_FILE: projects, PI_TRIGGERS_FILE: triggers },
		makeAuth: async () => ({ mintToken: async () => "gh-tok", selfId: 1, source: "gh" }),
		makeHost: () => fakeHost({ postStatusComment: async (...args) => { posted.push(args); } }),
		durable: { makeRuntimeQueue: () => queue },
		makeCouncilRuntime: (given) => { options = given; const runtime = real(given); return { ...runtime, overruled: async (args) => (overruled.push(args), true), runEnded: async (args) => (runEnded.push(args), false) }; },
		whileRunning: async ({ captured }) => {
			const { settling } = options;
			assert.equal(typeof options.switches.settleSwitch, "function");
			// The file, not the copy the worker holds: a Confirm a moment ago binds this very settle, and a file half written settles nothing.
			assert.equal(settling.projectsNow()[0].council.mode, "decide");
			writeFileSync(projects, JSON.stringify(council("shadow")));
			assert.equal(settling.projectsNow()[0].council.mode, "shadow");
			writeFileSync(projects, "{");
			assert.throws(() => settling.projectsNow());
			// Every live host with what it reads, or null where one of them did not answer.
			const { redis } = captured;
			const row = (name) => ({ name, beatAt: String(Date.now()), jobDataVersion: "22" });
			const was = { smembers: redis.smembers, hgetall: redis.hgetall, pttl: redis.pttl };
			Object.assign(redis, { smembers: async () => ["h1", "h2"], hgetall: async (key) => row(key.slice("host:h:".length)), pttl: async () => 60_000 });
			assert.deepEqual((await settling.hosts()).map((host) => [host.name, host.jobDataVersion]), [["h1", "22"], ["h2", "22"]]);
			redis.hgetall = async (key) => { if (key.endsWith("h2")) throw new Error("gone"); return row("h1"); };
			assert.equal(await settling.hosts(), null);
			redis.smembers = async () => { throw new Error("gone"); };
			assert.equal(await settling.hosts(), null);
			// Any other job on the item, and a queue nobody could read whole.
			redis.smembers = async () => [];
			const source = { ...item, runId: "gh-asked" };
			const on = (id, over = {}) => ({ id, data: { ...item, ...over } });
			for (const [waiting, want] of [[[], false], [[on("gh-asked"), on("gh-else", { target: { type: "issue", number: 8 } }), { id: "council-1", data: { kind: "council", council: { id: "a".repeat(64) } } }], false], [[on("gh-answer", { console: { by: "ops" } })], true], [Array.from({ length: 501 }, (_, i) => on(`gh-${i}`, { repo: "acme/else" })), true]]) {
				jobs = waiting;
				assert.equal(await settling.answerWaits(source), want, String(waiting.length));
			}
			Object.assign(redis, was);
			// The run that goes on, under its own id, with nothing in it that says who decided.
			const request = { requestId: "e".repeat(64), ...item, state: "decided", decision: { decision: "approved", actor: { kind: "council", id: "c".repeat(64) } }, resumeJob: { ...item, flow: "fix", gates: ["budget-raise"], trigger: { deliveryId: "d-1", matched: { type: "label", index: 0 } } } };
			await settling.enqueue("approval", request);
			const [kind, data, opts] = added.at(-1);
			assert.deepEqual([kind, data.approvalRequestId, data.flow, data.trigger.deliveryId, data.trigger.comment, opts.jobId], ["github", request.requestId, "fix", "council-eeeeeeeeeeee", { body: "/approve" }, "gh-council-eeeeeeeeeeee"]);
			assert.ok(!JSON.stringify([data, opts]).includes("c".repeat(64)));
			const asked = { id: "f".repeat(64), generation: 2, ...item, queue: "pi-jobs", continueJob: { ...item, flow: "triage", provider: "anthropic", model: "m", maxTurns: 5, trigger: { deliveryId: "d-2", event: "issues", action: "labeled", matched: { type: "label", index: 0 }, sender: { id: 7 } } } };
			await settling.enqueue("question", asked);
			assert.deepEqual([added.at(-1)[1].questionContinuation, added.at(-1)[2].jobId], [{ id: asked.id, generation: 2 }, "gh-question-ffffffffffff-2"]);
			// Under its trigger as the file has it now, as a person's answer is; a file that cannot be read starts nothing, and the next look asks again.
			const live = { ...asked, triggerIndex: 0, continueJob: { ...asked.continueJob, awaitInput: true, resume: true } };
			asks({ maxTurns: 9 });
			await settling.enqueue("question", live);
			assert.equal(added.at(-1)[1].maxTurns, 9);
			asks(null);
			await settling.enqueue("question", live);
			assert.equal(added.at(-1)[1].maxTurns, 5);
			writeFileSync(triggers, "{");
			const before = added.length;
			await assert.rejects(async () => settling.enqueue("question", live), /the triggers file could not be read/);
			assert.equal(added.length, before);
			// What a reply on the item comes to: the run as it was queued, beside the comment trigger the file has now. A file nobody can read throws.
			const way = (comment, over = {}) => {
				writeFileSync(triggers, JSON.stringify({ version: TRIGGERS_FILE_VERSION, triggers: comment === null ? [] : [{ on: { type: "comment", phrase: "@pi" }, run: { kind: "github", flow: "fix", ...comment } }] }));
				return ["question", "approval"].map((kind) => settling.replyWay(kind, kind === "question" ? { ...asked, continueJob: { ...asked.continueJob, ...over } } : { ...request, resumeJob: { ...request.resumeJob, ...over } }));
			};
			assert.deepEqual([way(null, { steer: true }), way({}, { steer: true }), way({ steer: true }), way({ steer: true }, { steer: true }), way({ kind: "gitlab", steer: true }, { steer: true })], [[null, null], ["reply", "reply"], ["reply", "reply"], ["steer", "steer"], [null, null]]);
			writeFileSync(triggers, "{");
			assert.throws(() => settling.replyWay("approval", request));
			await settling.comment("approval", request, "The one sentence.");
			await settling.comment("question", asked, "The other.");
			assert.deepEqual(posted.map((args) => args.find((arg) => typeof arg === "string" && arg.startsWith("The "))), ["The one sentence.", "The other."]);
			// A person who cancels a run a council settled, and no other, overrules it.
			const at = new Date().toISOString();
			const approval = { requestId: request.requestId, action: "budget-raise", decision: "approved", actorKind: "council", actorId: "c".repeat(64), decidedAt: 5 };
			for (const [id, reason, over] of [["gh-1", "operator-cancel", { approval }], ["gh-2", "agent-cancel", { approval }], ["gh-3", "operator-cancel", { approval: { ...approval, actorKind: "operator" } }], ["gh-4", "max-minutes", { approval }], ["gh-5", "item-closed", { approval }], ["gh-6", "item-closed", {}]]) captured.recordRun({ job: { id, name: "github", data: item }, result: { outcome: "policy", reason, ...over }, startedAt: at, endedAt: at });
			assert.deepEqual(overruled, [{ runId: "gh-1", ended: "cancelled" }, { runId: "gh-5", ended: "closed" }]);
			// Any other end of such a run is looked at for whether its issue closed while it worked.
			assert.deepEqual(runEnded, ["gh-2", "gh-4"].map((runId) => ({ runId, startedAt: Date.parse(at) })));
			// The cap is the one the run would start under: its trigger's now where the file still has it, else the one the question was asked under.
			const cap = (at, run) => { asks(run); return settling.capped({ ...live, continueJob: { ...live.continueJob, maxCostUsd: at } }); };
			assert.deepEqual([cap("1.00", null), cap(undefined, null), cap(undefined, { maxCostUsd: "2.00" })], [true, false, true]);
			assert.deepEqual([typeof settling.stop, typeof settling.seen.read, typeof settling.feed], ["function", "function", "function"]);
		},
	});
	assert.deepEqual([overruled.length, posted.length, added.length], [2, 2, 4], "all of it ran");
	assert.match(readFileSync(new URL("../src/start.mjs", import.meta.url), "utf8"), /await councilOverruled\?\.\(\{ runId, ended: "steered" \}\);/, "and so does one whose words reached it while it ran");
});

test("issue #1136: a resident's folder is refused inside the stores a local job's folder is (the kept sandboxes), and inside a trigger's skills, through the worker's own wiring", { skip }, async () => {
	const dir = tempDir("pi-residents-stores-");
	const triggersPath = join(dir, "triggers.json");
	const real = process.getBuiltinModule("node:fs").realpathSync.native;
	const sandboxes = real(tempDir("pi-residents-sandboxes-"));
	const skills = real(tempDir("pi-residents-skills-"));
	const IMAGE = `ghcr.io/acme/triage@sha256:${"a".repeat(64)}`;
	const entry = (folder) => ({ purpose: "triage", image: IMAGE, command: "/triage", folder, worker: "mini3", venue: "local" });
	writeFileSync(triggersPath, JSON.stringify({ version: 14, triggers: [{ on: { type: "cron", id: "nightly", pattern: "0 3 * * *" }, run: { kind: "local", folder: real(tempDir("pi-residents-site-")), flow: "fix", task: "t", skillsDir: skills } }], residents: { kept: entry(join(sandboxes, "state")), skill: entry(join(skills, "state")) } }));
	const handed = [];
	await runStart({
		env: { PI_TRIGGERS_FILE: triggersPath, PI_WORKER_NAME: "mini3", PI_RESIDENTS_DIR: join(dir, "residents"), PI_SANDBOX_DIR: sandboxes },
		makeResidentSupervisor: (args) => (handed.push(args), { reservations: () => ({ memMiB: 0, cpuCenti: 0, count: 0 }), boot: async () => {}, close: async () => {} }),
	});
	const args = handed[0];
	assert.deepEqual(await args.preStart(args.entries().kept), { reason: "folder-overlap", field: "folder", with: "sandboxes" });
	assert.deepEqual(await args.preStart(args.entries().skill), { reason: "folder-overlap", field: "folder", with: "skills" });
});

test("issue #1456: a worker whose turns are lifted boots, and its residents keep a number of turns", { skip }, async () => {
	for (const [PI_MAX_TURNS, want] of [["none", 30], ["45", 45]]) {
		const handed = [];
		const { captured } = await runStart({ env: { PI_MAX_TURNS }, makeResidentSupervisor: (args) => (handed.push(args), { reservations: () => ({ memMiB: 0, cpuCenti: 0, count: 0 }), boot: async () => {}, close: async () => {} }) });
		assert.equal(handed[0].maxTurns, want, PI_MAX_TURNS);
		assert.equal(captured.getSettings().maxTurns, PI_MAX_TURNS === "none" ? "none" : 45, "and a job of this host takes what the operator wrote");
	}
});

test("issue #1309: the closed item check asks this worker's own work records first, then the job's forge through a status comment's credential", { skip }, async () => {
	const at = Date.parse("2026-12-13T12:00:00.000Z");
	const asked = [];
	const host = fakeHost({ readItem: async (job, target, token) => (asked.push([job.repo, target.number, token]), { labels: [], title: "", body: "", state: "closed", closedAt: at - 60_000 }) });
	const repo = `acme/wiring-${process.pid}`;
	const job = (number) => ({ kind: "github", repo, target: { type: "issue", number }, flow: "fix", trigger: { deliveryId: "d", matched: { index: 0, type: "label", label: "pi-fix" } } });
	await runStart({
		makeAuth: async () => ({ mintToken: async () => "worker-tok", selfId: 1, source: "gh" }),
		makeHost: () => host,
		now: () => at,
		whileRunning: async ({ deps, captured }) => {
			const queued = { askedAt: at - 600_000, attemptsMade: 0, jobId: `gh-wiring-${process.pid}` };
			if (process.env.VALKEY_TEST_URL) {
				const { emptyWorkRecord, workRecordKey } = await import("../src/work-record.mjs");
				const item = `github:${repo}#12`;
				await captured.redis.set(workRecordKey(item), JSON.stringify({ ...emptyWorkRecord(item, at - 900_000), type: "issue", itemState: "open", lookedAt: at - 60_000, etags: { item: "x" } }), "PX", 60_000);
				try {
					assert.deepEqual(await deps.checkItemClosed(job(12), queued), { ok: true });
					assert.deepEqual(asked, [], "the record a look wrote a minute ago answers");
				} finally {
					await captured.redis.del(workRecordKey(item));
				}
				const { askedKey } = await import("../src/ask-time.mjs");
				try {
					// A request that joined the job after the close, as the receiver leaves it, keeps the job.
					await captured.redis.set(askedKey(queued.jobId), String(at), "PX", 60_000);
					assert.deepEqual(await deps.checkItemClosed(job(13), queued), { ok: true });
					await captured.redis.del(askedKey(queued.jobId));
					assert.deepEqual(await deps.checkItemClosed(job(13), queued), { closed: "closed" });
					assert.equal(await captured.redis.get(askedKey(queued.jobId)), "ended");
				} finally {
					await captured.redis.del(askedKey(queued.jobId));
				}
				assert.deepEqual(asked, [[repo, 13, "worker-tok"], [repo, 13, "worker-tok"]], "no record: one read of the item each time");
			}
			assert.equal((await deps.readItem(job(14))).state, "closed", "the dated request's read is the same one");
		},
	});
});

test("issue #1358: a booted worker takes a new task for a repository of its own projects on a forge it can reach: the issue, the job on the shared queue, the label, and its own label's event, its own run and the merge of its pull request each told by its own record", { skip }, async () => {
	if (!process.env.VALKEY_TEST_URL) return;
	const { createServer } = await import("node:http");
	const { NEW_TASKS_KEY, automationDigest, makeNewTasks, newTaskDeliveryId, newTaskSameKey } = await import("../src/new-task.mjs");
	const { workFactsKey, workRecordKey, workTitleKey, workTitlesKey } = await import("../src/work-record.mjs");
	const { gateSubjectOf } = await import("../src/merge-gate.mjs");
	const dir = tempDir("pi-new-task-");
	const runId = `fj-later-${process.pid}`;
	const name = `task-${process.pid}`;
	const [triggers, projects] = [join(dir, "triggers.json"), join(dir, "projects.json")];
	const file = { triggers: [{ on: { type: "label", any: ["go"] }, run: { kind: "forgejo", flow: "fix", maxTurns: 9, mergeGrant: { from: ["label"], paths: ["docs/**"], maxFiles: 5, maxLines: 50, review: { flow: "review" } } } }] };
	writeFileSync(triggers, JSON.stringify(file));
	writeFileSync(projects, JSON.stringify({ version: 1, projects: [{ id: "web", members: [`forgejo:acme/${name}`] }] }));
	const calls = [];
	const server = createServer((req, res) => {
		let body = "";
		req.on("data", (c) => { body += c; });
		req.on("end", () => {
			const path = req.url.replace("/api/v1", "");
			if (req.method === "POST") calls.push([path, JSON.parse(body), req.headers.authorization]);
			const answer = path === "/user" ? { id: 2, login: "pibot" } : path.endsWith("/issues") ? { number: 5, user: { id: 2 } } : path.includes("/labels?") && path.endsWith("page=1") ? [{ id: 8, name: "go" }] : [];
			res.writeHead(200, { "content-type": "application/json" });
			res.end(JSON.stringify(answer));
		});
	});
	await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
	const item = `forgejo:acme/${name}#5`;
	// The forge's own auth reads its token from the process, never from what a boot was handed.
	const token = process.env.FORGEJO_TOKEN;
	process.env.FORGEJO_TOKEN = "fj-tok";
	try {
		await runStart({
			env: { PI_TRIGGERS_FILE: triggers, PI_PROJECTS_FILE: projects, FORGEJO_URL: `http://127.0.0.1:${server.address().port}`, FORGEJO_TOKEN: "fj-tok", FORGEJO_WEBHOOK_SECRET: "y" },
			whileRunning: async ({ deps, captured }) => {
				const { redis } = captured;
				const queue = captured.extraClosers[0];
				const tasks = makeNewTasks({ redis });
				const { ask } = await tasks.add({ project: "web", member: `forgejo:acme/${name}`, by: "ops", mode: "start", automation: { index: 0, digest: automationDigest(parseTriggers(JSON.stringify(file), triggers)[0]), flow: "fix", labels: ["go"] }, options: { maxTurns: 5 }, title: "T", body: "B" });
				const jobId = `fj-${newTaskDeliveryId(ask.id)}`;
				try {
					let got = ask;
					for (let i = 0; i < 100 && got.state !== "started"; i += 1) { await new Promise((r) => setTimeout(r, 100)); got = await tasks.read(ask.id); }
					assert.deepEqual([got.state, got.ref, got.jobId, got.why], ["started", item, jobId, undefined]);
					assert.deepEqual(calls, [[`/repos/acme/${name}/issues`, { title: "T", body: "B" }, "token fj-tok"], [`/repos/acme/${name}/issues/5/labels`, { labels: [8] }, "token fj-tok"]]);
					const job = await queue.getJob(jobId);
					assert.deepEqual([job.queueName, job.data.flow, job.data.maxTurns, job.data.newTask], ["pi-jobs", "fix", 5, { project: "web", by: "ops", options: ["maxTurns"] }]);
					const label = (id) => ({ ...job.data, startedBy: undefined, newTask: undefined, trigger: { matched: { index: 0, type: "label", label: "go" }, sender: { id } } });
					assert.deepEqual([await deps.checkOwnLabel(label(2)), await deps.checkOwnLabel(label(3)), await deps.checkOwnLabel(job.data), await deps.checkOwnLabel({ ...label(2), target: { type: "issue", number: 6 } })], [true, false, false, false]);
					// The gate of a later run on this issue, and the review it would pay for, ask the same record.
					const later = { data: { ...label(3), kind: "forgejo" } };
					const subject = gateSubjectOf(later, { jobId: runId, endedAt: new Date().toISOString() });
					await deps.mergeGate.check(subject);
					const decided = JSON.parse(await redis.get(`merge-gate:run:${runId}`));
					assert.deepEqual([decided.outcome, decided.facts.options], ["left", "own"]);
					const review = { kind: "merge-review", mergeReview: { subject: { ...subject, runId: `${runId}-r`, head: "c".repeat(40) }, head: "c".repeat(40), base: "b".repeat(40), pullRequest: 5 } };
					assert.equal((await deps.mergeReview.resolve(review)).result?.reason, "merge-review-not-needed");
					// The run starts while the record says it is the one, and not once the task was given up, nor where that is not known.
					assert.equal(await deps.checkTaskStart(job.data), true);
					const record = JSON.parse(await redis.get(workRecordKey(item)));
					await redis.set(workRecordKey(item), JSON.stringify({ ...record, openedFor: { ...record.openedFor, jobId: undefined } }), "PX", 60_000);
					assert.equal(await deps.checkTaskStart(job.data), false);
					await redis.set(workRecordKey(item), JSON.stringify({ v: 99, item }), "PX", 60_000);
					assert.equal(await deps.checkOwnLabel(label(2)), false, "a newer release's record names no one here");
					await assert.rejects(deps.checkTaskStart(job.data), /was not written/);
				} finally {
					await (await queue.getJob(jobId))?.remove();
					await queue.removeDeduplicationKey(`acme/${name}#5:fix`);
					await redis.hdel(NEW_TASKS_KEY, ask.id);
					await redis.del(newTaskSameKey(ask.same), workRecordKey(item), workFactsKey(item), workTitleKey(item), workTitlesKey(`forgejo:acme/${name}`), `merge-gate:run:${runId}`, `merge-gate:review:${runId}-r`, `wait:asked:${jobId}`);
					await redis.zrem("merge-gate:trigger:rule:0", runId);
				}
			},
		});
	} finally {
		if (token === undefined) delete process.env.FORGEJO_TOKEN; else process.env.FORGEJO_TOKEN = token;
		server.close();
	}
});

test("issue #1698: a booted worker adds words to an issue of its own projects: the comment with pi-dispatch's own account, and the run its comment automation starts, on the shared queue", { skip }, async () => {
	if (!process.env.VALKEY_TEST_URL) return;
	const { createServer } = await import("node:http");
	const { NEW_TASKS_KEY, automationDigest, itemStartDeliveryId, makeNewTasks, newTaskSameKey } = await import("../src/new-task.mjs");
	const { workFactsKey, workRecordKey, workTitleKey, workTitlesKey } = await import("../src/work-record.mjs");
	const dir = tempDir("pi-task-add-");
	const name = `add-${process.pid}`;
	const [triggers, projects] = [join(dir, "triggers.json"), join(dir, "projects.json")];
	const file = { triggers: [{ on: { type: "comment", phrase: "@pi" }, run: { kind: "forgejo", flow: "fix", maxTurns: 9 } }] };
	writeFileSync(triggers, JSON.stringify(file));
	writeFileSync(projects, JSON.stringify({ version: 1, projects: [{ id: "web", members: [`forgejo:acme/${name}`] }] }));
	const calls = [];
	const server = createServer((req, res) => {
		let body = "";
		req.on("data", (c) => { body += c; });
		req.on("end", () => {
			const path = req.url.replace("/api/v1", "");
			if (req.method !== "GET") calls.push([req.method, path, JSON.parse(body), req.headers.authorization]);
			const answer = path === "/user" ? { id: 2, login: "pibot" } : path === `/repos/acme/${name}/issues/5` ? { number: 5, title: "Export", body: "Theirs", state: "open", user: { id: 3 }, labels: [] } : req.method === "POST" ? { id: 9 } : [];
			res.writeHead(200, { "content-type": "application/json" });
			res.end(JSON.stringify(answer));
		});
	});
	await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
	const item = `forgejo:acme/${name}#5`;
	const token = process.env.FORGEJO_TOKEN;
	process.env.FORGEJO_TOKEN = "fj-tok";
	try {
		await runStart({
			env: { PI_TRIGGERS_FILE: triggers, PI_PROJECTS_FILE: projects, FORGEJO_URL: `http://127.0.0.1:${server.address().port}`, FORGEJO_TOKEN: "fj-tok", FORGEJO_WEBHOOK_SECRET: "y" },
			whileRunning: async ({ captured }) => {
				const { redis } = captured;
				const queue = captured.extraClosers[0];
				const tasks = makeNewTasks({ redis });
				const { ask } = await tasks.add({ project: "web", member: `forgejo:acme/${name}`, by: "ops", mode: "add", ref: item, automation: { index: 0, digest: automationDigest(parseTriggers(JSON.stringify(file), triggers)[0]), flow: "fix" }, body: "It also does this on a phone." });
				const jobId = `fj-${itemStartDeliveryId(ask.id)}`;
				try {
					let got = ask;
					for (let i = 0; i < 100 && !["started", "unstarted", "refused", "unknown"].includes(got.state); i += 1) { await new Promise((r) => setTimeout(r, 100)); got = await tasks.read(ask.id); }
					assert.deepEqual([got.state, got.jobId, got.why], ["started", jobId, undefined]);
					assert.equal(calls.length, 1, "one comment, and no phrase or label put on it");
					const [method, path, sent, auth] = calls[0];
					assert.deepEqual([method, path, auth], ["POST", `/repos/acme/${name}/issues/5/comments`, "token fj-tok"]);
					assert.ok(sent.body.includes("It also does this on a phone."), sent.body);
					const job = await queue.getJob(jobId);
					assert.deepEqual([job.queueName, job.data.flow, job.data.maxTurns, job.data.trigger.matched.type, job.data.trigger.comment, job.data.target.body.startsWith("Theirs\n\n")], ["pi-jobs", "fix", 9, "comment", undefined, true]);
				} finally {
					await (await queue.getJob(jobId))?.remove();
					await queue.removeDeduplicationKey(`acme/${name}#5:fix`);
					await redis.hdel(NEW_TASKS_KEY, ask.id);
					await redis.del(newTaskSameKey(ask.same), workRecordKey(item), workFactsKey(item), workTitleKey(item), workTitlesKey(`forgejo:acme/${name}`), `wait:asked:${jobId}`);
				}
			},
		});
	} finally {
		if (token === undefined) delete process.env.FORGEJO_TOKEN; else process.env.FORGEJO_TOKEN = token;
		server.close();
	}
});

test("issue #1698: a booted worker takes a goal whose task goes to an issue that is there, and one that came back: a comment by its own account, one issue, and what was tried kept for it", { skip }, async () => {
	if (!process.env.VALKEY_TEST_URL) return;
	const { createServer } = await import("node:http");
	const { askedPlan, makePlans } = await import("../src/goal-plan.mjs");
	const { cameBackKey } = await import("../src/came-back.mjs");
	const { roadmapKeys } = await import("../src/roadmap-store.mjs");
	const { workFactsKey, workRecordKey, workTitleKey, workTitlesKey } = await import("../src/work-record.mjs");
	const dir = tempDir("pi-goal-use-");
	const name = `goal-${process.pid}`;
	const [triggers, projects] = [join(dir, "triggers.json"), join(dir, "projects.json")];
	const folder = join(dir, "site");
	mkdirSync(folder);
	writeFileSync(triggers, JSON.stringify({ triggers: [{ on: { type: "cron", id: `${name}-map`, pattern: "0 6 1 1 *" }, run: { kind: "local", folder, flow: "roadmap", task: "t", roadmap: { project: name } } }] }));
	writeFileSync(projects, JSON.stringify({ version: 2, projects: [{ id: name, members: [`forgejo:acme/${name}`], roadmap: { mode: "keep", nowLimit: 2 } }] }));
	const calls = [];
	const server = createServer((req, res) => {
		let body = "";
		req.on("data", (c) => { body += c; });
		req.on("end", () => {
			const path = req.url.replace("/api/v1", "");
			if (req.method !== "GET") calls.push([req.method, path, JSON.parse(body), req.headers.authorization]);
			const answer = path === "/user" ? { id: 2, login: "pibot" } : path === `/repos/acme/${name}/issues/5` ? { id: 55, number: 5, title: "Export", body: "Theirs", state: "open", user: { id: 3 }, labels: [] } : req.method === "POST" && path.endsWith("/issues") ? { id: 66, number: 6, user: { id: 2, login: "pibot" } } : req.method === "POST" ? { id: 9 } : [];
			res.writeHead(200, { "content-type": "application/json" });
			res.end(JSON.stringify(answer));
		});
	});
	await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
	const [used, made] = [`forgejo:acme/${name}#5`, `forgejo:acme/${name}#6`];
	const tried = [{ ref: `forgejo:acme/${name}#3`, title: "Export twice", at: Date.now() - 86_400_000, pr: 4 }];
	const token = process.env.FORGEJO_TOKEN;
	process.env.FORGEJO_TOKEN = "fj-tok";
	// The look runs once a minute. The test presses it instead of waiting for it.
	const { setInterval: real } = globalThis;
	let look = null;
	globalThis.setInterval = (fn, ms, ...rest) => {
		if (String(fn).includes("roadmapCadence.tick")) look = fn;
		return real(fn, ms, ...rest);
	};
	try {
		await runStart({
			env: { PI_TRIGGERS_FILE: triggers, PI_PROJECTS_FILE: projects, FORGEJO_URL: `http://127.0.0.1:${server.address().port}`, FORGEJO_TOKEN: "fj-tok", FORGEJO_WEBHOOK_SECRET: "y" },
			whileRunning: async ({ captured }) => {
				const { redis } = captured;
				const plans = makePlans({ redis });
				const task = (n, title, more) => ({ n, member: `forgejo:acme/${name}`, needs: [], title, text: "In words.", ...more });
				const plan = askedPlan({ id: "ab".repeat(8), project: name, goal: "Exports work", by: null, tasks: [task(1, "Mail a link", { use: used }), task(2, "Send it once", { needs: [1], back: tried })], who: { by: "ops" }, at: Date.now() });
				try {
					assert.equal((await plans.add(name, plan)).outcome, "added");
					assert.equal(typeof look, "function");
					look();
					let got = null;
					for (let i = 0; i < 100 && got?.state !== "open"; i += 1) { await new Promise((r) => setTimeout(r, 100)); got = (await plans.one(name, plan.id))?.plan ?? null; }
					assert.deepEqual(got.tasks.map((t) => [t.state, t.ref, t.lane, t.why, t.unsaid]), [["made", used, "now", undefined, undefined], ["made", made, "now", undefined, undefined]]);
					const at = (path) => calls.filter(([, p]) => p === `/repos/acme/${name}${path}`);
					assert.deepEqual(at("/issues/5/comments").map(([, , sent, auth]) => [sent.body, auth]), [["**Mail a link**\n\nIn words.", "token fj-tok"]]);
					assert.deepEqual(at("/issues").map(([, , sent]) => sent.title), ["Send it once"]);
					assert.equal(at("/issues/6/dependencies").length, 1, "and it waits for the one that is there");
					assert.deepEqual(JSON.parse(await redis.get(cameBackKey(made))), { v: 1, tried });
				} finally {
					await redis.del(...Object.values(roadmapKeys(name)).filter((k) => typeof k === "string"), cameBackKey(made), workTitlesKey(`forgejo:acme/${name}`), ...[used, made].flatMap((i) => [workRecordKey(i), workFactsKey(i), workTitleKey(i)]));
				}
			},
		});
	} finally {
		globalThis.setInterval = real;
		if (token === undefined) delete process.env.FORGEJO_TOKEN; else process.env.FORGEJO_TOKEN = token;
		server.close();
	}
});

test("issue #1698: a booted worker looks for a task that looks the same in a repository of its own projects, and answers with the title alone", { skip }, async () => {
	if (!process.env.VALKEY_TEST_URL) return;
	const { createServer } = await import("node:http");
	const { makeSameAsks } = await import("../src/same-task-asks.mjs");
	const { taskSaid } = await import("../src/same-task.mjs");
	const dir = tempDir("pi-same-task-");
	const name = `same-${process.pid}`;
	const projects = join(dir, "projects.json");
	writeFileSync(projects, JSON.stringify({ version: 1, projects: [{ id: "web", members: [`forgejo:acme/${name}`, `gitlab:acme/${name}`] }] }));
	const calls = [];
	const opened = new Date(Date.now() - 90 * 86_400_000);
	const server = createServer((req, res) => {
		const path = req.url.replace("/api/v1", "");
		if (path.startsWith("/repos/")) calls.push([req.method, path, req.headers.authorization]);
		const row = { number: 4, title: "Export button dead in Safari fj-tok-secret", body: "Their words", state: "open", created_at: opened.toISOString() };
		res.writeHead(200, { "content-type": "application/json" });
		res.end(JSON.stringify(path === "/user" ? { id: 2, login: "pibot" } : path.includes("/issues?type=issues") ? [row] : []));
	});
	await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
	const token = process.env.FORGEJO_TOKEN;
	process.env.FORGEJO_TOKEN = "fj-tok-secret";
	try {
		await runStart({
			env: { PI_PROJECTS_FILE: projects, FORGEJO_URL: `http://127.0.0.1:${server.address().port}`, FORGEJO_TOKEN: "fj-tok-secret", FORGEJO_WEBHOOK_SECRET: "y" },
			whileRunning: async ({ captured }) => {
				const said = taskSaid({ body: "The export button does nothing in Safari." });
				const got = await makeSameAsks({ redis: captured.redis }).ask({ project: "web", members: [`forgejo:acme/${name}`, `gitlab:acme/${name}`], said });
				assert.deepEqual(got.unread, [{ member: `gitlab:acme/${name}`, why: "no-host" }], "a forge it has no credential for is left to a machine that has");
				assert.deepEqual(got.found.map(({ both, ...f }) => ({ ...f, words: both.words })), [{ ref: `forgejo:acme/${name}#4`, title: "Export button dead in Safari [redacted]", state: "open", at: opened.getTime(), words: ["export", "button", "safari"] }]);
				assert.ok(calls.length >= 1 && calls.every(([method, path, auth]) => method === "GET" && path.startsWith(`/repos/acme/${name}/issues?type=issues&state=all&q=`) && auth === "token fj-tok-secret"), JSON.stringify(calls));
			},
		});
	} finally {
		if (token === undefined) delete process.env.FORGEJO_TOKEN; else process.env.FORGEJO_TOKEN = token;
		server.close();
	}
});

test("issue #1358: a booted worker resolves pi's draft of a task by its own cap, projects and triggers, and prepares it by reading the repository, once its record lets it", { skip }, async () => {
	if (!process.env.VALKEY_TEST_URL) return;
	const { makeTaskDrafts, draftSameKey, draftDayKey } = await import("../src/task-draft.mjs");
	const dir = tempDir("pi-task-draft-");
	const [triggers, projects] = [join(dir, "triggers.json"), join(dir, "projects.json")];
	writeFileSync(triggers, JSON.stringify({ triggers: [{ on: { type: "label", any: ["go"] }, run: { kind: "forgejo", flow: "fix" } }] }));
	writeFileSync(projects, JSON.stringify({ version: 1, projects: [{ id: "web", members: ["forgejo:acme/web"] }] }));
	const token = process.env.FORGEJO_TOKEN;
	process.env.FORGEJO_TOKEN = "fj-tok";
	try {
		await runStart({
			env: { PI_TRIGGERS_FILE: triggers, PI_PROJECTS_FILE: projects, PI_JOBS_DIR: join(dir, "jobs"), PI_TASK_DRAFT_COST_USD: "0.02", FORGEJO_URL: "http://127.0.0.1:1", FORGEJO_TOKEN: "fj-tok", FORGEJO_WEBHOOK_SECRET: "y" },
			whileRunning: async ({ deps, captured }) => {
				const { redis } = captured;
				const drafts = makeTaskDrafts({ redis });
				const { draft } = await drafts.add({ project: "web", member: "forgejo:acme/web", by: "ops", provider: "anthropic", model: "claude-haiku-4-5", capMicros: 50_000, words: `words of ${process.pid}` });
				try {
					const { data } = await deps.taskDrafts.resolve({ kind: "task-draft", taskDraft: { id: draft.id } });
					assert.deepEqual([data.kind, data.purpose, data.maxCostUsd, data.model, data.taskDraft.input.automations.map((a) => a.flow)], ["local", "task-draft", "0.02", "claude-haiku-4-5", ["fix"]]);
					// Nothing answers at that address, so the fetch fails: the preparer asked this runtime, with a token of its own.
					const prepared = await deps.prepareWorkspace({ id: `task-draft-${draft.id}`, ...data, taskDraft: data.taskDraft }, null, {});
					assert.deepEqual([prepared.outcome, prepared.reason], ["policy", "task-draft-repository-unread"]);
					await deps.taskDrafts.refused(data, prepared);
					const ended = await drafts.read(draft.id);
					assert.deepEqual([ended.state, ended.why, ended.costMicros], ["failed", "repository", 0]);
				} finally {
					await redis.hdel("tasks:drafts", draft.id);
					await redis.del(draftSameKey(draft.same), draftDayKey(Date.parse(draft.at)));
				}
			},
		});
	} finally {
		if (token === undefined) delete process.env.FORGEJO_TOKEN; else process.env.FORGEJO_TOKEN = token;
	}
});

test("issue #1358: a booted worker puts pi's draft on one of its folders in its own line, and prepares it from the last commit", { skip }, async () => {
	if (!process.env.VALKEY_TEST_URL) return;
	const { makeTaskDrafts, draftSameKey, draftDayKey, taskDraftJobId } = await import("../src/task-draft.mjs");
	const { folderSite } = await import("./helpers/folder-site.mjs");
	const { makeQueue } = await import("../src/queue.mjs");
	const { parseConnection } = await import("../src/connection.mjs");
	const site = folderSite({ "index.html": "<h1>Home</h1>\n", ".pi/skills/tidy/SKILL.md": "---\nname: tidy\ndescription: d\nai-trigger: allow\n---\nTidy.\n" });
	const project = `fd${process.pid}`;
	const host = `fd-host-${process.pid}`;
	const projects = join(site.root, "projects.json");
	writeFileSync(projects, JSON.stringify({ version: 1, projects: [{ id: project, members: [site.folder] }] }));
	writeFileSync(join(site.folder, "index.html"), "<h1>Mine, not committed</h1>\n");
	await runStart({
		env: { PI_PROJECTS_FILE: projects, PI_JOBS_DIR: join(site.root, "jobs"), PI_ARTIFACTS_DIR: join(site.root, "artifacts"), PI_WORKER_NAME: host, PI_DISPATCH_RUN_ROOTS: site.root, PI_DISPATCH_RUN_PER_HOUR: "1000", GITHUB_WEBHOOK_SECRET: "x" },
		whileRunning: async ({ deps, captured }) => {
			const { redis } = captured;
			const drafts = makeTaskDrafts({ redis });
			const queue = makeQueue(parseConnection(process.env.VALKEY_TEST_URL), { name: `pi-jobs@${host}` });
			const { draft } = await drafts.add({ project, member: site.folder, by: "ops", provider: "anthropic", model: "claude-haiku-4-5", capMicros: 50_000, words: `words of ${host}` });
			const jobId = taskDraftJobId(draft.id);
			try {
				let job;
				for (let i = 0; i < 150 && !job; i += 1) {
					await new Promise((r) => setTimeout(r, 100));
					job = await queue.getJob(jobId);
				}
				assert.deepEqual(job?.data.taskDraft, { id: draft.id }, "on the queue of the host that has the folder, and no other");
				const { data } = await deps.taskDrafts.resolve(job.data);
				assert.deepEqual(data.taskDraft.input.automations.map((a) => a.flow), ["tidy"]);
				const prepared = await deps.prepareWorkspace({ id: jobId, ...data, taskDraft: data.taskDraft }, null, {});
				assert.deepEqual([prepared.sha, readFileSync(join(prepared.workspace, "index.html"), "utf8"), existsSync(join(prepared.workspace, ".git"))], [site.sha, "<h1>Home</h1>\n", false]);
			} finally {
				await (await queue.getJob(jobId))?.remove();
				await queue.close();
				await redis.hdel("tasks:drafts", draft.id);
				await redis.del(draftSameKey(draft.same), draftDayKey(Date.parse(draft.at)));
			}
		},
	});
});

test("issue #1358: a booted worker takes a folder's task by its own roots and projects, runs it on a copy, shows its change and applies it once a person says so", { skip }, async () => {
	if (!process.env.VALKEY_TEST_URL) return;
	const { FOLDER_TASKS_KEY, askApplyStep, askPutBackStep, folderTaskCountKey, makeFolderTasks } = await import("../src/folder-tasks.mjs");
	const { readFolderChange, readFolderKept, readFolderLook } = await import("../src/folder-apply-operation.mjs");
	const { readLocalWorkspaceIdentity } = await import("../src/local-workspace.mjs");
	const { folderSite } = await import("./helpers/folder-site.mjs");
	const { makeQueue } = await import("../src/queue.mjs");
	const { parseConnection } = await import("../src/connection.mjs");
	const site = folderSite({ "index.html": "<h1>Home</h1>\n", ".pi/skills/tidy/SKILL.md": "---\nname: tidy\ndescription: d\nai-trigger: allow\n---\nTidy.\n" });
	const project = `ft${process.pid}`;
	const host = `ft-host-${process.pid}`;
	const projects = join(site.root, "projects.json");
	writeFileSync(projects, JSON.stringify({ version: 1, projects: [{ id: project, members: [site.folder] }] }));
	await runStart({
		env: { PI_PROJECTS_FILE: projects, PI_JOBS_DIR: join(site.root, "jobs"), PI_ARTIFACTS_DIR: join(site.root, "artifacts"), PI_WORKER_NAME: host, PI_DISPATCH_RUN_ROOTS: site.root, PI_DISPATCH_RUN_PER_HOUR: "1000", GITHUB_WEBHOOK_SECRET: "x" },
		whileRunning: async ({ deps, captured }) => {
			const { redis } = captured;
			const tasks = makeFolderTasks({ redis });
			writeFileSync(join(site.folder, "index.html"), "<h1>Mine, not committed</h1>\n");
			// The worker answers on its channel a moment after it is up. A look runs git a few times: one given up on too soon goes on in the worker,
			// and a few of those make it answer that it is busy.
			let work;
			for (let i = 0; i < 100 && work === undefined; i += 1) {
				if (i > 0) await new Promise((r) => setTimeout(r, 100));
				({ work } = await readFolderLook({ redis, hosts: [host], folder: site.folder, exact: true, timeoutMs: 5_000 }));
			}
			const { item } = await tasks.add({ project, folder: site.folder, by: "ops", title: "Shrink it", flow: "tidy", uncommitted: true, work: work.digest });
			const queue = makeQueue(parseConnection(process.env.VALKEY_TEST_URL), { name: `pi-jobs@${host}` });
			const until = async (ready) => {
				for (let i = 0; i < 150; i += 1) {
					const task = await tasks.read(item);
					if (ready(task)) return task;
					await new Promise((r) => setTimeout(r, 100));
				}
				return assert.fail(`the task stays ${JSON.stringify(await tasks.read(item))}`);
			};
			let jobId = null;
			try {
				const taken = await until((task) => task.run.state !== "asked");
				jobId = taken.run.jobId;
				assert.deepEqual([taken.run.state, taken.host, taken.run.queue, taken.run.why], ["queued", host, `pi-jobs@${host}`, undefined]);
				// The task is written before its job is added, so a read between the two finds no job yet.
				let job;
				for (let i = 0; i < 100 && !job; i += 1) job = (await queue.getJob(jobId)) ?? void (await new Promise((r) => setTimeout(r, 50)));
				assert.equal(await deps.folderTasks.stands(job.data), true);
				const prepared = await deps.prepareWorkspace(job.data, null, { queueJobId: jobId });
				assert.equal(prepared.workspace, join(prepared.jobDir, "workspace"));
				writeFileSync(join(prepared.workspace, "index.html"), "<h1>Small</h1>\n");
				await deps.folderTasks.collect({ job: job.data, prepared, containerRan: true, completed: true });
				await deps.folderTasks.ended({ job, record: { outcome: "completed", reason: "stop", exitCode: 0 }, final: true });
				const { change } = await readFolderChange({ redis, host, item });
				assert.deepEqual([change.files.map((f) => f.path), change.misfits], [["index.html"], []]);
				const press = () => tasks.step(item, (task, at) => askApplyStep(task, { digest: change.digest, expected: change.expected, by: "ops", at }));
				const refused = async (why) => {
					await press();
					assert.equal((await until((task) => task.change.state === "waiting")).change.undone.why, why);
					assert.equal(readFileSync(join(site.folder, "index.html"), "utf8"), "<h1>Mine, not committed</h1>\n");
				};
				// A job at work in the folder itself holds the one slot both go by, the processor's own.
				const { key } = readLocalWorkspaceIdentity(site.folder);
				assert.equal(captured.inFlight.tryAcquire(key, 1), true);
				await refused("in-use");
				captured.inFlight.release(key);
				// And a record that names a folder none of this host's projects has says nothing of where a change goes.
				const other = join(site.root, "other");
				cpSync(site.folder, other, { recursive: true });
				await tasks.step(item, (task) => ({ ...task, folder: other }));
				await refused("folder-gone");
				assert.equal(readFileSync(join(other, "index.html"), "utf8"), "<h1>Mine, not committed</h1>\n");
				await tasks.step(item, (task) => ({ ...task, folder: site.folder }));
				await press();
				const done = await until((task) => task.closed !== null);
				assert.deepEqual([done.closed.how, done.kept.files, readFileSync(join(site.folder, "index.html"), "utf8")], ["applied", 1, "<h1>Small</h1>\n"]);
				const { kept } = await readFolderKept({ redis, host, item });
				await tasks.step(item, (task, at) => askPutBackStep(task, { expected: kept.expected, by: "ops", at }));
				await until((task) => task.kept.state === "back");
				assert.equal(readFileSync(join(site.folder, "index.html"), "utf8"), "<h1>Mine, not committed</h1>\n");
				assert.equal(existsSync(join(site.root, "artifacts", ".folder-changes")), true);
			} finally {
				if (jobId !== null) await (await queue.getJob(jobId))?.remove();
				await queue.close();
				await redis.hdel(FOLDER_TASKS_KEY, item);
				await redis.hdel(folderTaskCountKey(), project);
			}
		},
	});
});

test("issue #1363: a roadmap's collector reads what is being worked whole, pull requests too, from the queues and the questions drive reads", () => {
	// BY SHAPE: a collector given no reader leaves every item where it is, so a wire that fell off would look like a quiet flow.
	const source = readFileSync(new URL("../src/start.mjs", import.meta.url), "utf8");
	assert.match(source, /const everyJobQueue = makeEveryJobQueue\(\{ redis, queueOf: queueNamed \}\);/);
	assert.match(source, /const workReads = \{ queues: everyJobQueue, questions: \(\) => questionStore \};/, "every host's queue, not this one's alone");
	assert.match(source, /const busyRefs = makeWorkReader\(workReads\);/);
	assert.match(source, /const workingRefs = makeWorkReader\(\{ \.\.\.workReads, refOf: jobItemRefOf \}\);/);
	assert.match(source, /makeCollectRoadmap\(\{[^\n]*\bbusyRefs, workingRefs,/);
});

test("#1308: a booted worker follows what became of every forge run whose outcome is final, however it ended, and the run's record is the same with it and without", { skip }, async () => {
	if (!process.env.VALKEY_TEST_URL) return;
	const { outcomeBeforeKey, outcomeKey } = await import("../src/outcome-store.mjs");
	const at = new Date().toISOString();
	const id = (name) => `outcome-${process.pid}-${name}`;
	const runs = [
		["completed", { result: { outcome: "completed", exitCode: 0, turns: 1, tokens: null, budgetReserved: true } }],
		["policy", { result: { outcome: "policy", reason: "agent-refused", exitCode: 2, turns: 1, tokens: null, budgetReserved: true } }],
		["failed", { error: new Error("boom") }],
		["refused", { result: { outcome: "policy", reason: "budget-exhausted", exitCode: null, turns: null, tokens: null, budgetReserved: false } }],
	];
	// A forge on this machine that knows nothing: each read is a 404, and the record is kept all the same.
	const { createServer } = await import("node:http");
	const asked = [];
	const server = createServer((req, res) => { asked.push(req.method); res.writeHead(404, { "content-type": "application/json" }); res.end("{}"); });
	await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
	const token = process.env.FORGEJO_TOKEN;
	process.env.FORGEJO_TOKEN = "fj-tok";
	const boot = async (env, body) => {
		const records = [];
		await runStart({
			env: { FORGEJO_URL: `http://127.0.0.1:${server.address().port}`, FORGEJO_TOKEN: "fj-tok", FORGEJO_WEBHOOK_SECRET: "y", ...env }, makeRecordWriter: () => (record) => records.push(record),
			whileRunning: async ({ captured }) => {
				for (const [name, ended] of runs) {
					const job = { id: id(name), name: "forgejo", data: { kind: "forgejo", repo: "acme/web", target: { type: "issue", number: 5 }, trigger: { matched: { type: "label", index: 0 } } }, opts: { attempts: 1 }, attemptsMade: 0 };
					if (name !== "refused") await captured.deps.outcomes.noteStart(job);
					captured.recordRun({ job, ...ended, startedAt: at, endedAt: at });
				}
				await body(captured.redis);
			},
		});
		return JSON.stringify(records);
	};
	const kept = async (redis, name) => { for (let i = 0; i < 80; i += 1) { const raw = await redis.get(outcomeKey(id(name))); if (raw !== null) return JSON.parse(raw); await new Promise((r) => setTimeout(r, 25)); } return null; };
	try {
		const off = await boot({ PI_OUTCOMES: "0" }, async (redis) => {
			await new Promise((r) => setTimeout(r, 200));
			assert.deepEqual(await redis.mget(...runs.map(([name]) => outcomeKey(id(name)))), [null, null, null, null]);
		});
		const on = await boot({}, async (redis) => {
			try {
				for (const name of ["completed", "policy", "failed"]) assert.deepEqual([name, (await kept(redis, name))?.repo], [name, "forgejo:acme/web"]);
				assert.equal(await redis.get(outcomeKey(id("refused"))), null, "one that never started did nothing to follow");
			} finally {
				for (const [name] of runs) await redis.del(outcomeKey(id(name)), outcomeBeforeKey(id(name)));
				await redis.zrem("outcome:index", ...runs.map(([name]) => id(name)));
				for (const member of await redis.zrange("outcome:due", 0, -1)) if (member.includes(`outcome-${process.pid}-`)) await redis.zrem("outcome:due", member);
			}
		});
		assert.equal(on, off, "byte for byte");
		assert.ok(asked.every((method) => method === "GET"));
	} finally {
		if (token === undefined) delete process.env.FORGEJO_TOKEN; else process.env.FORGEJO_TOKEN = token;
		server.close();
	}
});

test("issue #1422, BY SHAPE: every read of the jobs in line that decides whether work is under way counts those that wait for their machine", () => {
	const src = readFileSync(new URL("../src/start.mjs", import.meta.url), "utf8");
	const part = (from, to) => { const i = src.indexOf(from); assert.ok(i !== -1, from); return src.slice(i, src.indexOf(to, i)); };
	for (const [from, to] of [["const roadmapRunPending = async (schedule) => {", "\n\t};"], ["already: async (id) =>", "latch:"]]) assert.match(part(from, to), /lostJobsOf\)?\(?/, from);
	assert.match(part("isJobLive: async (id, queueName) => {", "\n\t\t\t},"), /return jobIsLiveById\(/);
	assert.match(readFileSync(new URL("../src/roadmap-drive.mjs", import.meta.url), "utf8"), /const lists = await Promise\.all\([^\n]*lostJobsOf\(q\)\]\)\);/, "the one reader of drive, a repair and an update (issue #1363)");
});

// Issue #1580: what the worker hands the hold, and what its listeners leave undone for a run that goes back in line.
test("issue #1580: a run that a fault stopped sets off nothing that an end does, and the failure command runs once for the fault", { skip }, async () => {
	const { InfraRetry } = await import("../src/processor.mjs");
	const { makeWorkStore } = await import("../src/work-record.mjs");
	const { FAULT_GOES_ON_COMMENT, FAULT_HELD_COMMENT, FAULT_LATER_RUN_COMMENT, FAULT_OVER_COMMENT } = await import("../src/comment-tables.mjs");
	const feed = feedRecorder();
	const posted = [], edits = [];
	const host = fakeHost({ postStatusComment: async (_job, _target, text) => (posted.push(text), { id: "7" }), editStatusComment: async (_job, _target, id, text) => {
		if (id === "gone") throw Object.assign(new Error("no such comment"), { status: 404 });
		edits.push([id, text]);
	} });
	const repo = `acme/fault-${process.pid}`, secret = "sk-verysecretvalue-123456";
	let hold = null, sweeps = 0;
	const makeFaultHold = (opts) => {
		hold = opts;
		return { facts: () => null, start: () => {}, close: async () => {}, sweep: async () => void (sweeps += 1) };
	};
	await runStart({
		env: { PI_LOGS_DIR: tempDir("pi-fault-"), PI_ON_FAILURE: "/nope/pi-notify-does-not-exist", PI_WORKER_NAME: "mini1", OPENROUTER_API_KEY: secret, PI_FAULT_RUNS: "4", PI_FAULT_FIRST_TRY_MINUTES: "5" },
		makeAuth: async () => ({ mintToken: async () => "tok", selfId: 1, source: "gh" }), makeHost: () => host, makeLifecycleFeed: feed.makeLifecycleFeed, durable: { makeFaultHold },
		whileRunning: async ({ captured, handlers, deps }) => {
			const work = makeWorkStore({ redis: captured.redis });
			const back = (opened) => ({ faultWait: { id: "0123456789abcdef", opened } });
			const at = new Date(LOST_LOCK_CREATED + 60_000).toISOString();
			const job = (id) => ({ id, name: "github", queueName: "pi-jobs", timestamp: LOST_LOCK_CREATED, attemptsMade: 2, opts: { attempts: 2 }, finishedOn: 9, data: { kind: "github", repo, flow: "fix", target: { type: "issue", number: 7 } } });
			const lines = async (act) => {
				const from = bootLines.length;
				await act();
				await settleDurable();
				// The failure command asks its switch in Valkey first (issue #1717): an answer to a later question is after the one to that.
				await captured.redis.ping();
				await settleDurable();
				return parseLines(bootLines.slice(from)).map((l) => l.event).filter((event) => ["job_failed", "job_completed", "on_failure", "job_stopped_by_fault"].includes(event)).sort();
			};
			const gone = (opened) => Object.assign(new InfraRetry("gone", { reason: "container-exit-unknown", budgetReserved: true }), back(opened));
			assert.deepEqual([deps.faults.sweep !== undefined, hold.host, hold.settings()], [true, "mini1", { runs: 4, firstMs: 300_000, everyMs: 3_600_000 }]);

			captured.recordRun({ job: { ...job("f-1"), attemptsMade: 1 }, error: gone(true), startedAt: at, endedAt: at });
			assert.deepEqual(await lines(() => handlers.failed(job("f-1"), gone(true))), ["job_stopped_by_fault"]);
			assert.deepEqual(await lines(() => hold.page(job("f-1"), "container-exit-unknown")), ["on_failure"], "once, for the fault");
			assert.deepEqual(await lines(() => handlers.failed(job("f-2"), gone(false))), ["job_stopped_by_fault"]);
			assert.deepEqual(await lines(() => handlers.completed(job("f-3"), { outcome: "policy", reason: "job-image-missing", ...back(false) })), ["job_stopped_by_fault"]);
			assert.equal(sweeps, 3, "each goes back in line at once");
			const run = async () => (await work.read(`github:${repo}#7`)).record?.runs?.[0];
			for (let i = 0; i < 50 && !(await run()); i++) await new Promise((r) => setTimeout(r, 20));
			assert.equal((await run()).final, false, "its work goes on");
			assert.deepEqual([posted, edits, feed.lines.filter(([event]) => event === "ended")], [[], [], []]);
			assert.deepEqual(await lines(() => handlers.failed(job("f-4"), Object.assign(new InfraRetry("gone", { reason: "container-exit-unknown" }), { hostWait: null }))), ["job_failed", "on_failure"], "one that no fault stopped ends as ever");

			posted.length = 0;
			assert.equal(await hold.tellHeld(job("f-1"), { reason: "container-exit-unknown" }), "7");
			await hold.tellAgain(job("f-1"), { comment: "7" }, { closedBy: { why: "run" } });
			await hold.tellAgain(job("f-1"), { comment: "7" }, { closedBy: { why: "person" } });
			assert.deepEqual([posted, edits], [[FAULT_HELD_COMMENT], [["7", FAULT_OVER_COMMENT], ["7", FAULT_GOES_ON_COMMENT]]], "that it is over, only where a run showed it");
			assert.equal(await hold.tellHeld(job("f-1"), { comment: "7" }), "7");
			assert.deepEqual([posted.length, edits.at(-1)], [1, ["7", FAULT_HELD_COMMENT]], "it came back: the same comment says so");
			assert.equal(await hold.tellHeld(job("f-1"), { comment: "gone" }), "7");
			assert.equal(posted.length, 2, "one that somebody deleted is written anew");
			assert.equal(await hold.tellHeld({ ...job("f-5"), data: { kind: "local", folder: "/srv/x" } }, {}), null, "a folder has no item to tell");
			const label = { ...job("gh-poll-e41"), data: { ...job("x").data, trigger: { event: "issues", action: "labeled", deliveryId: "poll-e41", matched: { type: "label", label: "fix" } } } };
			await hold.tellHeld(label, { reason: "container-exit-unknown" });
			await settleDurable();
			assert.match(posted.at(-1), /^<!-- pi-dispatch-ended:v1 job=gh-poll-e41 end=held reason=container-exit-unknown -->/);

			// It does not go again after all: all that its end left out is done now, but for the operator's command.
			posted.length = 0;
			assert.deepEqual(await lines(() => hold.stays(job("f-1"), { reason: "container-exit-unknown" })), ["job_failed"]);
			assert.deepEqual([posted, feed.lines.filter(([event]) => event === "ended").map(([, line]) => [line.jobId, line.outcome]).at(-1)], [[FAULT_LATER_RUN_COMMENT], ["f-1", "failed"]]);
			for (let i = 0; i < 50 && (await run()).final !== true; i++) await new Promise((r) => setTimeout(r, 20));
			assert.equal((await run()).final, true);
			posted.length = 0;
			assert.deepEqual(await lines(() => hold.stays({ ...label, returnvalue: { outcome: "policy", reason: "job-image-missing", budgetReserved: false, ...back(false) } }, { reason: "job-image-missing" })), ["job_completed"]);
			for (let i = 0; i < 50 && posted.length < 2; i++) await new Promise((r) => setTimeout(r, 20));
			assert.deepEqual([posted[0], /end=(\w+)/.exec(posted[1])?.[1]], [FAULT_LATER_RUN_COMMENT, "refused"]);

			const said = hold.saidOf(Object.assign(new Error(`refused ${secret}\n at https://u:pw@example.com/x`), { cause: new Error("y".repeat(900)) }));
			assert.equal(said.length, 500);
			assert.doesNotMatch(said, /verysecret|pw@|\n/);
			assert.equal(hold.saidOf(null, `401: key ${secret} was revoked`), hold.saidOf(new Error(`401: key ${secret} was revoked`)), "a provider's own words are cleaned as any");
			assert.match(hold.saidOf(new Error("the container exited 1"), "401: this key was revoked"), /^401: this key was revoked$/, "and are said in place of what this worker made of them");
			assert.equal(hold.saidOf({ outcome: "policy" }, null), null);
		},
	});
});

test("issue #1580: the hold sees this machine's own doctor of now, reopens a run's inbox, gives a round back and sees that a person was first", { skip }, async () => {
	const { DOCTOR_RECORD_VERSION, doctorKey } = await import("../src/doctor-results.mjs");
	const { HOST_SET, hostKey } = await import("../src/host-registry.mjs");
	const { inboxKeys } = await import("../src/steer-inbox.mjs");
	const { modelAttemptIdOf, modelAttemptKey } = await import("../src/model-attempts.mjs");
	const { loginPinKey } = await import("../src/login-pins.mjs");
	const { makeQueue } = await import("../src/queue.mjs");
	const { parseConnection } = await import("../src/connection.mjs");
	const { emptyWorkRecord, workFactsKey, workRecordKey } = await import("../src/work-record.mjs");
	const host = `fault-${process.pid}`, repo = `acme/hold-${process.pid}`, item = `github:${repo}#12`;
	let hold = null, publish = async () => {};
	const makeFaultHold = (opts) => {
		hold = opts;
		return { facts: () => null, start: () => {}, close: async () => {}, sweep: async () => {} };
	};
	await runStart({
		env: { PI_WORKER_NAME: host }, makeAuth: async () => ({ mintToken: async () => "tok", selfId: 1, source: "gh" }), makeHost: () => fakeHost(), durable: { makeFaultHold },
		makeDoctorSpawner: () => ({ start() {}, isRunning: () => false, close: async () => {}, runOnce: async ({ onEnd }) => { await publish(); onEnd({}); } }),
		whileRunning: async ({ captured }) => {
			const { redis } = captured;
			const record = (at) => redis.set(doctorKey(host), JSON.stringify({ v: DOCTOR_RECORD_VERSION, at, counts: { ok: 0, warn: 0, fail: 1 }, checks: [{ id: "docker.answers", level: "fail", label: "no answer" }] }), "PX", 60_000);
			const job = { id: `gh-hold-${process.pid}`, timestamp: 5, attemptsMade: 1, queueName: "pi-jobs", data: { kind: "github", repo, flow: "fix", target: { type: "issue", number: 12 }, steer: true, followUp: {} } };
			const closed = inboxKeys(job.id).closed, attempt = modelAttemptKey(modelAttemptIdOf("pi-jobs", job.id)), pin = loginPinKey(job.id);
			const shared = makeQueue(parseConnection(VALKEY_URL), { name: "pi-jobs" });
			try {
				await record(1);
				assert.equal(await hold.doctor(), null, "a look that wrote nothing says nothing, whatever an earlier one found");
				publish = () => record(Date.now() + 5);
				assert.deepEqual((await hold.doctor()).map((check) => check.id), ["docker.answers"]);

				// The registry as it is, and one more machine in it.
				await redis.sadd(HOST_SET, `${host}-b`);
				await redis.hset(hostKey(`${host}-b`), { name: `${host}-b`, beatAt: String(Date.now()) });
				await redis.pexpire(hostKey(`${host}-b`), 60_000);
				assert.equal(await hold.otherMachines(), true, "another machine that is live takes what this one holds");
				const { smembers } = redis;
				redis.smembers = async () => { throw new Error("no answer"); };
				await assert.rejects(hold.otherMachines(), /could not be read/, "unread is not none");
				redis.smembers = smembers;

				await redis.set(closed, "1", "PX", 60_000);
				await redis.set(attempt, "{}", "PX", 60_000);
				await redis.set(pin, "{}", "PX", 60_000);
				await redis.set(workRecordKey(item), JSON.stringify({ ...emptyWorkRecord(item, 1), gen: 1, type: "issue", followUps: { made: { repo, flow: "fix" }, pushed: null, sent: [{ sig: "s", cause: "checks", pr: 40, head: "a".repeat(40), try: 1, jobId: job.id, at: 1, queued: true, passed: true }] } }), "PX", 60_000);
				await hold.beforeRetry(job);
				assert.equal(await redis.exists(closed), 0);
				assert.equal(await redis.pttl(attempt), -1, "nor does the model it chose run out while it waits");
				assert.ok(await redis.pttl(pin) > 60_000, "nor the note of the login that pays for it (issue #1605)");
				assert.equal(JSON.parse(await redis.get(workRecordKey(item))).followUps.sent[0].fault, true);

				const is = (data) => data.target?.number === 12 || data.trigger?.id === "nightly";
				assert.equal(await hold.startedAgain(is, job), false);
				await shared.add("local", { kind: "local", folder: "/srv/x", flow: "docs", task: "t", trigger: { id: "nightly", pattern: "0 3 * * *" } }, { jobId: `${job.id}-cron`, delay: 60_000 });
				assert.equal(await hold.startedAgain(is, job), false, "a schedule's next run is no run yet");
				await shared.add("github", { ...job.data, steer: undefined }, { jobId: `${job.id}-2`, delay: 60_000 });
				assert.deepEqual([await hold.startedAgain(is, job), await hold.startedAgain(() => false, job)], [true, false], "one of the same work, and no other");
			} finally {
				for (const id of [`${job.id}-2`, `${job.id}-cron`]) await shared.remove(id);
				await shared.close();
				await redis.srem(HOST_SET, `${host}-b`);
				await redis.del(hostKey(`${host}-b`), closed, attempt, pin, doctorKey(host), workRecordKey(item), workFactsKey(item));
			}
		},
	});
});
