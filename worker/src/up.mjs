/**
 * `pi-dispatch up` — the quickstart as ONE consented pass (issue #80). The README's five hand-typed
 * chores (pull the job image, remember the re-tag, start Valkey, init, doctor) become a sequence, but
 * every host mutation keeps a human in front of it: the EXACT command is printed, then a y/N prompt
 * that defaults to No (`--yes` accepts them all, and the commands are still printed — consent is
 * skippable, visibility is not).
 *
 * Doctrine this module must never drift from:
 *   - init's never-clobber is contractual: up always calls runInit, and it always leaves existing
 *     files (and an existing WEBHOOK_SECRET value) untouched — see env-file.mjs.
 *   - up only ever pulls the image the worker will run as its deployment default, and only when it is
 *     absent (issue #523): the repo's own ghcr.io/edgehero/pi-job:latest, re-tagged pi-job:latest, when
 *     PI_JOB_IMAGE is unset, and otherwise exactly the image PI_JOB_IMAGE names, with no tag.
 *     NEVER a trigger-named run.image: those are operator-declared and doctor's
 *     presence check covers them — a setup convenience must not become "pull whatever the triggers
 *     file happens to name" (the same reasoning as jobs running with --pull=never).
 *   - no secrets printed: the generated WEBHOOK_SECRET is announced, never echoed.
 *
 * The native rootless `podman` venue (issue #430): when PI_BACKENDS lists podman, `up` also gates on the venue's own
 * `podman info` rule, pulls the default image into this account's Podman store, and installs Valkey and the egress
 * proxy as Quadlet units through the installer `service install` uses (podman-stack.mjs), after init. When the list
 * does not name `local`, nothing here runs docker at all. The docker path of a deployment that blesses `local` is
 * unchanged, with one correction: the egress step looks for the proxy PI_EGRESS_PROXY names rather than the shipped
 * name, and starts nothing in place of an overriding one. The venue keys (PI_BACKENDS, PI_EGRESS, PI_EGRESS_PROXY)
 * come from this shell when it sets them and otherwise from the deployment's `.env`, the file `service install`
 * reads, so the two entry points decide the venue from the same place (`deploymentVenueEnv`).
 *
 * The openshell venues (issue #707): when PI_BACKENDS lists `openshell` or `openshell-bind`, `up` first checks the
 * OpenShell CLI and its gateway (read-only), offers to START a gateway that is installed but not answering and to
 * REGISTER one that answers unregistered, each asked like every other step, and never installs OpenShell (it prints the
 * pinned release instead). Then the job image goes into the gateway's engine (PI_OPENSHELL_ENGINE, docker by default)
 * and, where no `local` or `podman` venue already decides it, Valkey runs on that engine (`openshellSetupOf`). No egress
 * proxy is ever started for it: the gateway's policy layer is that venue's egress control.
 *
 * Converge-style, not transactional: a declined or failed step is reported and the pass continues, so
 * one flaky pull does not hide the doctor report that says what else is missing. Exit code mirrors
 * doctor's: 0 unless the docker daemon was unreachable up front (nothing else can be probed, so up
 * stops there with 1) or doctor itself returned nonzero (its code is returned verbatim). An image read an engine left
 * unanswered (issue #1040) either stops up there with 1 or skips that venue's steps alone, as its gate's refusal would,
 * by the rule written beside `DOCKER_STEP_TIMEOUT_MS`.
 */
import { randomBytes } from "node:crypto";
import { spawn as nodeSpawn } from "node:child_process";
import { existsSync, lstatSync, readFileSync, realpathSync, renameSync, statSync, unlinkSync, writeFileSync } from "node:fs";
import { mkdirSync, readFileSync as readPackageFile } from "node:fs";
import { connect as netConnect } from "node:net";
import { lookup as dnsLookup } from "node:dns/promises";
import { homedir, networkInterfaces, userInfo } from "node:os";
import { dirname, join, posix, resolve, win32 } from "node:path";
import { fileURLToPath } from "node:url";
import { PODMAN_BOOT_REFUSING_CAUSES, makePodmanInfoReader, decidePodmanJobUser, podmanJobUserRefusal } from "./backend-podman.mjs";
import { openshellSetupOf, venuesOf } from "./backends.mjs";
import { GATEWAY_TOML_WHERE, OPENSHELL_BREW_INSTALL, OPENSHELL_DEFAULT_GATEWAY_NAME, OPENSHELL_GATEWAY_UNIT, OPENSHELL_LOCAL_GATEWAY_HOST, OPENSHELL_LOCAL_GATEWAY_PORT, OPENSHELL_LOCAL_GATEWAY_URL, OPENSHELL_NO_WINDOWS, OPENSHELL_RELEASE_URL, OPENSHELL_TESTED_VERSION, gatewayTomlFor, judgeGatewayStatus } from "./openshell-cli.mjs";
import { jobImageFrom, logsDirPath, settingsFilePath } from "./config.mjs";
import { recordPull } from "./disk-docker.mjs";
import { jobImageFix, pullOffered, registryQualified } from "./image-ref.mjs";
import { DEFAULT_EGRESS_PROXY, egressArmed as egressArmedFn, egressProxyName } from "./egress.mjs";
import { ENV_WRITER_FS, ENV_VALUE_UNWRITABLE, envKeyIsBlank, envValueShown, readEnvAssignments, updateEnvFile } from "./env-file.mjs";
import { finishValkeyListen, finishedListenWords } from "./valkey-listen.mjs";
import { VALKEY_LISTEN_KEY, listenClosedWords, listenProblem, COMPOSE_FILE, COMPOSE_VALKEY_OVERRIDE, OWNER_MARKER_KEY, VALKEY_PASSWORD_KEY, VALKEY_PORT_KEY, OWNER_CHECK_CONTAINER, OWNER_CHECK_EXEC, VALKEY_IMAGE, VALKEY_VOLUME_RECORD, adoptVolumeQuestion, composeArgs, ownerCheckAnswer, readVolumeRecord, valkeyOwnerCheckArgs, volumeRecordMatches, volumeRecordText, composeProjectName, foreignContainerSentence, foreignMarkerRefusal, foreignVolumeLabelRefusal, foreignVolumeRefusal, foreignVolumeUsers, isLoopbackHost, newValkeyPassword, unadoptedVolumeRefusal, valkeyContainerOwner, valkeyDockerRunArgs, valkeyPasswordDecision, valkeyPortEnvDecision, valkeyVolumeCreateArgs, valkeyVolumeOwner } from "./valkey-auth.mjs";
import { olderValkeyContainerFinding } from "./older-state.mjs";
import { deploymentValkeyEnv, deploymentVenueEnv } from "./deployment-venue.mjs";
import { resolveServiceEnv, serviceEnvFileOf, serviceEnvLoader } from "./service-env.mjs";
import { operatorCount, readTokensFile } from "./console-tokens.mjs";
import { consoleTokensPathFor, installedConsoleUnitPath, modelRelayOffer } from "./service.mjs";
import { PACKAGED_EGRESS_PROXY_CONF, judgeProxyConfCopy, packageCopyName, readPackagedGrantHelper, readPackagedProxyConf, replaceProxyConfCopy } from "./egress-conf-copy.mjs";
import { BLOCKLIST_NAME, BLOCKLIST_TARGET, EGRESS_PROXY_IMAGE, GRANT_HELPER_NAME, GRANTS_DIR_NAME, GRANTS_TARGET, MODEL_ENDPOINTS_TARGET, PRIVATE_DIR_NAME, PRIVATE_DIR_TARGET, PROXY_STATE_FORMAT, jobNetworksOf, parseProxyState, residentNetworksOf, rulesIncludeEndpoints, rulesIncludePrivate, shippedProxyDrift, REFUSAL_LOG_TMPFS, rulesReadBlocklist } from "./egress-proxy-state.mjs";
import { endpointsDeclaredIn, rulesFileIncludes, rulesPredateEndpointsLine } from "./egress-cli.mjs";
import { MODEL_ENDPOINTS_INCLUDE_NAME } from "./model-endpoints.mjs";
import { DEFAULT_VALKEY_PORT, PROXY_RULES_PATH, proxyConfCopyPath, proxyFolderProblem, NETNS_KEEPER, NETNS_KEEPER_FORMAT, QUADLET_FILES, STACK_KEYS, applyStack, decideValkey, describeRollBack, passwdNameFrom, readSubuidRanges, rollBackWrites, valkeySharedOn, VALKEY_SHARED_KEY, readValkeyKeys, valkeyTarget, judgeNetnsKeeper, keeperUnderRunningProxyHint, managerEnvRefusal, describeAction, foreignContainerRefusal, foreignContainers, lingerNote, planStack, readLinger, readStackKeys, stackComponents, unknownContainerRefusal, userBusRefusal } from "./podman-stack.mjs";

/** This command's default fs seam: its own calls, and every call the `.env` writer makes (`ENV_WRITER_FS`, issue #522). */
export const UP_FS = { existsSync, lstatSync, ...ENV_WRITER_FS };

// The shipped Quadlet templates, module-relative like service.mjs's: worker/deploy in a checkout, <pkg>/deploy under npm.
const TEMPLATES_DIR = resolve(dirname(fileURLToPath(import.meta.url)), "..", "deploy");

// The default image up fetches, and the local name jobs run under when PI_JOB_IMAGE is unset: the worker's own default
// (`jobImageFrom`, `PI_JOB_IMAGE || "pi-job:latest"`) is a local-only tag with no registry behind it, so the re-tag is
// what makes the pulled image the one the worker runs. It is load-bearing for that default ONLY. Issue #523: up used to
// check and pull these two whatever PI_JOB_IMAGE said, so a deployment running ghcr.io/edgehero/pi-job:2.1.0, present
// on the host, was handed a 3 GB pull of an image its worker never runs. An image PI_JOB_IMAGE names is now checked
// under that name and, when absent, pulled under that name (`overrideImageStep`), and these two are never touched.
const UPSTREAM_IMAGE = "ghcr.io/edgehero/pi-job:latest";
const LOCAL_IMAGE = "pi-job:latest";
const PULL_ARGS = ["pull", UPSTREAM_IMAGE];
const TAG_ARGS = ["tag", UPSTREAM_IMAGE, LOCAL_IMAGE];
// The same two, into THIS account's rootless store (issue #430): a rootless Podman sees neither root's images nor
// docker's. Podman's CLI takes the same argv, and `podman tag` of the short name makes `localhost/pi-job:latest`, which
// `--pull=never` resolves `pi-job:latest` to with no registry lookup (measured, docs/podman.md step 5).
const PODMAN_EXISTS_ARGS = ["image", "exists", LOCAL_IMAGE];

// deploy/docker-compose.yml's Valkey service, reproduced as one docker run: same image, AOF on
// (REQ-QUEUE-BURST-NO-DROP), bound to localhost only (the queue is not a public surface), same
// healthcheck, restart unless-stopped, and a named volume standing in for the compose volume. Issue #468: its password
// travels as `-e VALKEY_PASSWORD` with the value in the docker CLI's own environment, never on an argv, and reaches
// valkey-server as configuration on stdin (valkey-auth.mjs holds the one copy of this argv; doctor's fix runs it too).
// The upgrade (issue #468): a pi-dispatch-valkey container that answers without a password is stopped (SIGTERM, so
// Valkey writes its AOF out), removed, and run again from the argv above. The volume, and the queue in it, is kept.
const VALKEY_STOP_ARGS = ["stop", "pi-dispatch-valkey"];
const VALKEY_RM_ARGS = ["rm", "pi-dispatch-valkey"];

// Issue #1021: the bounds of the docker steps a daemon that stops answering held `up` at, each for as long as it stayed
// silent. `DOCKER_STEP_TIMEOUT_MS`, thirty seconds, for these daemon calls before a Valkey starts (not for every one of
// them: the unbounded ones are listed below): `docker version`, the job image's presence read on each engine a venue
// pulls it into (`docker image inspect`, `podman image exists`, of the image the worker runs, the default or
// PI_JOB_IMAGE's) and the openshell venues' image capability read on the gateway's engine (both since issue #1040), the
// ownership reads (`query`: the container inspect, `ps -a --filter volume=`, the volume inspect) and the Valkey owner
// check's exec, stop (its own 10 s grace inside it) and rm. An image read that overran is said with the engine named as
// not answering and the command. It stops `up` there, nothing started, where that engine's gate refusal would (the
// docker venue's read; the podman venue's with no docker venue beside it), and an openshell venue's read where
// openshell is the only venue or another venue runs on the engine that did not answer, whose every later step asks it
// again. Otherwise only the venue that read it is skipped, as after its refused gate, and an openshell venue skipped so
// makes `up` exit non-zero at the end.
// `OWNER_CHECK_RUN_TIMEOUT_MS`, two minutes, for the owner check's `docker run`, which creates and starts a Valkey, and
// on a host that has not got `VALKEY_IMAGE` pulls it first: nothing else in `up` pulls that image, so that pull falls
// inside this bound (a few megabytes; not measured). The run's refusal names the `docker pull` that takes it out. The
// marker's wait is `OWNER_CHECK_WAIT_MS` of the clock in all. The openshell gate's own reads (its engine's `version`
// among them) have that gate's 15 s read bound instead, and `podmanGate`'s `podman info` its reader's own 15 s
// (`PODMAN_INFO_TIMEOUT_MS`). Unbounded still: the job image's pull and tag on either engine, compose, the Valkey
// volume's create, and the Valkey and egress proxy containers' runs, stops and removals, all long by nature or streamed
// for the operator to watch; the egress step's own reads (the proxy's inspect, the network inspect), which come after
// the Valkey step; and on podman every command of the stack step (its `ps` and `inspect` reads, systemctl and
// loginctl), which runs after a gate saw podman answer (`podmanGate`'s `podman info`, or the openshell gate's bounded
// `podman version`) and after the bounded image read. An engine that stops answering at one of these holds `up` there
// with nothing more said than what came before it (issue #1049).
const OWNER_CHECK_RUN_TIMEOUT_MS = 120_000;
const DOCKER_STEP_TIMEOUT_MS = 30_000;
const OWNER_CHECK_WAIT_MS = 20_000;

// deploy/docker-compose.yml's `egress` profile, reproduced as one docker run (REQ-EGRESS-ALLOWLIST):
// same digest-pinned image, same mounts, same host entry, same explicit container name, same restart
// policy, on the same upstream network. Written out here for the same reason VALKEY_RUN_ARGS is -- an operator who runs
// `up` and one who runs compose must end up with the same component, and two ways of starting one thing
// is two places for it to drift.
//
// The per-job networks are NOT here: the worker creates one per job and attaches this container to it for
// the life of that run. This is only the proxy and its way out.
export const EGRESS_NETWORK_ARGS = ["network", "create", "pi-dispatch-egress-out"];
// A stopped CURRENT shipped proxy is started (a paused one unpaused) as it is; a STALE one is removed and run again from
// the argv below (issue #453; the reasons are at step e2).
const EGRESS_START_ARGS = ["start", "pi-dispatch-egress-proxy"];
const EGRESS_UNPAUSE_ARGS = ["unpause", "pi-dispatch-egress-proxy"];
// `-v` (issue #503's review): a replaced proxy would otherwise leave the image's two anonymous squid volumes behind, one
// pair per replace. They hold squid's logs and an unused cache, nothing a later proxy reads.
const EGRESS_RM_ARGS = ["rm", "-f", "-v", "pi-dispatch-egress-proxy"];
// Issue #484: how a running proxy reads refreshed rules (see the refresh step in `runUp` for why a restart).
const EGRESS_RESTART_ARGS = ["restart", "pi-dispatch-egress-proxy"];
// The deployment folder's files and folders the shipped proxy mounts, each checked before a start or a recreate:
// `proxyFolderProblem` (podman-stack.mjs, which `service install` asks too).
export const EGRESS_RUN_ARGS = [
	"run",
	"-d",
	"--name",
	"pi-dispatch-egress-proxy",
	"--restart",
	"unless-stopped",
	"--network",
	"pi-dispatch-egress-out",
	// `z` for the same measured reason as the compose file's mounts (issue #355): on an SELinux-enforcing host squid
	// cannot read an unlabelled config and crash-loops; `z` (shared, never `Z`) relabels the one file so any container
	// may read it, and is a no-op where SELinux is off.
	"-v",
	"./deploy/egress-proxy.conf:/etc/squid/squid.conf:ro,z",
	"-v",
	"./egress-allowlist.conf:/etc/pi-dispatch/allowlist.conf:ro,z",
	// Issue #1416: the blocklist beside it, which the rules read; `init` scaffolds it with no entry.
	"-v",
	`./${BLOCKLIST_NAME}:${BLOCKLIST_TARGET}:ro,z`,
	// Issue #503: the declared model endpoints' rules, which the rules `include`. `init` scaffolds the file, and squid
	// will not start without it. `egress render` rewrites it in place and prints the reload.
	"-v",
	`./${MODEL_ENDPOINTS_INCLUDE_NAME}:/etc/pi-dispatch/model-endpoints.conf:ro,z`,
	// Issue #918: the private endpoints' folder (their rendered rules, which the rules include, and the grant helper they
	// run) and the Docker proxy's own grant folder, both read-only. Folders, not files: the include is written by rename
	// and a grant must appear the moment the worker writes it (DES-PRIVATE-ENDPOINT-GRANTS).
	"-v",
	`./${PRIVATE_DIR_NAME}:${PRIVATE_DIR_TARGET}:ro,z`,
	"-v",
	`./${GRANTS_DIR_NAME}/local:${GRANTS_TARGET}:ro,z`,
	// Issue #1416: what the proxy refused, in memory, capped, in this container only.
	"--tmpfs",
	REFUSAL_LOG_TMPFS,
	// How the proxy reaches a model server on this host (issue #503): on Docker Engine the name does not exist without
	// it, and host-gateway is the bridge gateway. Docker Desktop resolves the name already and host-gateway there is the
	// same host address, so it is on both, as in the compose file. The PROXY only: no job gets it.
	"--add-host",
	"host.docker.internal:host-gateway",
	EGRESS_PROXY_IMAGE,
];

/**
 * Whether `p` is `folder` itself or sits inside it, compared on the separator rather than on a prefix so
 * `/srv/deploy-old` is not read as being inside `/srv/deploy`.
 */
function underFolder(p, folder, platform) {
	const norm = (x) => {
		const slashed = String(x).replace(/\\/g, "/").replace(/\/+$/, "");
		// Windows paths are case-insensitive and accept either separator, and `nssm-install.cmd` is a
		// supported deployment: a byte compare there misses `c:\pi\deploy\logs` against `C:/pi/deploy`
		// and writes exactly the value this guard exists to refuse. POSIX is case-SENSITIVE, so folding
		// there would refuse a different directory that merely looks alike.
		return platform === "win32" ? slashed.toLowerCase() : slashed;
	};
	const a = norm(p);
	const b = norm(folder);
	return a === b || a.startsWith(`${b}/`);
}

/**
 * The operator tokens the console SERVICE of the deployment in `dir` would find (issue #708): the file
 * `service install --console` judges (`consoleTokensPathFor`: the deployment `.env`'s PI_CONSOLE_TOKENS_FILE, else
 * console-tokens.json in `dir`), read and judged as `serve` reads it. 0 for a file the console could not use, which is
 * also no reason to offer the service. One helper with the install, so the line never offers an install that refuses.
 */
function defaultConsoleOperators(dir, platform) {
	const read = readTokensFile({ path: consoleTokensPathFor(dir, platform) });
	return read.refusal ? 0 : operatorCount(read.file);
}

export async function runUp(argv = [], deps = {}) {
	if (argv.includes("--console")) {
		const { runConsoleUp } = await import("./console-bootstrap.mjs");
		return runConsoleUp(argv, { ...deps, runUpFn: deps.runUpFn ?? runUp });
	}
	const {
		env = process.env,
		spawn = nodeSpawn,
		out = (s) => process.stdout.write(s),
		prompt = defaultPrompt,
		// `realpathSync` is in this list for a reason worth keeping: `updateEnvFile` resolves the path so a
		// `.env` symlinked at a shared env file is edited THROUGH the link rather than replaced by a
		// regular file. It calls it optionally, so leaving it out here made that repair dead code in the
		// only production caller, and the test that covered it attached the method to its own fake.
		// `lstatSync` for the rules refresh (issue #484), which follows no symlink.
		fs = UP_FS,
		probeTcp = defaultProbeTcp,
		// Issue #468: whether the Valkey on 127.0.0.1:6379 answers a client that sends NO password ("ok" when it does),
		// through the project's one connection function. Real only where the TCP probe is: a test that stands in for the
		// host's listener answers this too, or gets "unknown".
		probeValkeyAuth = deps.probeTcp === undefined ? (url) => defaultProbeValkeyAuth(url, { env, cwd: deps.cwd ?? process.cwd() }) : async () => "unknown",
		// PR #475's review (the volume gap): record, then read back, the `pi-dispatch:owner` marker in a Valkey this pass
		// started (connection.mjs' `claimValkeyOwner`). Real only where the TCP probe is, like the one above: a test that
		// stands in for the host's listener answers this too, or gets "this folder".
		claimValkeyOwner = deps.probeTcp === undefined ? (url, folder) => defaultClaimValkeyOwner(url, folder, { env, cwd: deps.cwd ?? process.cwd() }) : async (_url, folder) => ({ owner: folder, claimed: false }),
		// Issue #464: VALKEY_URL's host resolved as the worker's client resolves it (every address), and which addresses
		// are this host's, for the Valkey owner rule on the podman venue.
		lookup = (host, opts) => dnsLookup(host, opts),
		interfaces = networkInterfaces,
		// Issue #464 (gate round 2): how `getsubids` is run for this account's subordinate ranges (null: not installed).
		runSync = undefined,
		// PR #463: how a path resolves through symlinks, for the manager-environment rule (a symlinked home).
		realpath = (p) => realpathSync(p),
		cwd = process.cwd(),
		// Injected so tests can assert the secret never reaches output without fishing it back out of
		// the written file. 32 bytes hex, matching doctor's `openssl rand -hex 32` fix line.
		// The owner check's wait while its Valkey loads the queue (PR #475's round-cap re-review); a seam for its test.
		sleep = (ms) => new Promise((r) => setTimeout(r, ms)),
		randomHex = () => randomBytes(32).toString("hex"),
		// Issue #468: the Valkey password, made the same way (valkey-auth.mjs), injected so a test can hold it never
		// reaches the output.
		newPassword = newValkeyPassword,
		// Injected for the path compare below, which has to fold case on Windows and must not on POSIX.
		platform = process.platform,
		// The two resolved defaults `up` pins, injected for the same reason the clock is elsewhere: they
		// read the real `homedir()`, so a test asserting the written `.env` byte for byte would otherwise
		// assert whichever account ran it.
		logsDirPathFn = logsDirPath,
		settingsFilePathFn = settingsFilePath,
		// The podman venue's seams (issue #430). The info read is the venue's own bounded reader, so `up` asks exactly
		// the question the worker asks at boot; the ids are the ones the job-user rule judges.
		readPodmanInfo = makePodmanInfoReader(),
		euid = typeof process.geteuid === "function" ? process.geteuid() : null,
		egid = typeof process.getegid === "function" ? process.getegid() : null,
		home = homedir(),
		// Whose linger `up` reads after starting the podman stack: the login already running it, as service.mjs reads
		// it. Resolved LAZILY (`userName` below), never as a default here: `userInfo()` throws for a uid with no passwd
		// entry, and the docker path, which never asks, must not die of it.
		user,
		userInfoFn = userInfo,
		templatesDir = TEMPLATES_DIR,
		// The shipped Quadlet templates are the package's files, read for real even where `fs` is a test's fake of the
		// deployment folder; injectable so a test can hand in its own.
		readTemplate = (name) => readPackageFile(join(templatesDir, name), "utf8"),
		mkdir = mkdirSync,
		// Issue #484: the installed package's rules, which a differing folder copy is compared with and refreshed from, and
		// the clock the backup's name is stamped with.
		readPackagedConf = readPackagedProxyConf,
		// Issue #918: the package's grant helper, which `up` puts back when this folder's copy differs.
		readPackagedHelper = readPackagedGrantHelper,
		now = Date.now,
		// Issue #1361: what finishes a change of Valkey's listen address that was cut short (valkey-listen.mjs).
		finishListen = finishValkeyListen,
		// Issue #707: how long `up` waits for a gateway it just started to answer, polled every second (`sleep` above).
		gatewayWaitMs = 30_000,
		// How long one read of the openshell CLI may take before it is killed (review round 1 of #715).
		openshellReadTimeoutMs = 15_000,
		// Issue #1021: how long the Valkey owner check's `docker run`, and each short docker step before a Valkey starts, may
		// take before it is killed (`OWNER_CHECK_RUN_TIMEOUT_MS`, `DOCKER_STEP_TIMEOUT_MS`). Seams for the tests.
		ownerCheckRunTimeoutMs = OWNER_CHECK_RUN_TIMEOUT_MS,
		dockerStepTimeoutMs = DOCKER_STEP_TIMEOUT_MS,
		// Issue #708: how many operator tokens the console's tokens file holds (0 when it cannot be used), for the closing
		// "Next:" line that offers the console as a service. A seam so a test need not make an owner-only file.
		consoleOperators = (dir) => defaultConsoleOperators(dir, platform),
		// Issue #708 (round 1 review): whether a console unit is already installed for this folder (service.mjs' own
		// lookup), so the line is not offered twice. On win32 the service is nssm's and is not asked here (no spawn for a
		// hint), so the line follows the tokens alone there.
		// Issue #1311: whether the model relay fits here and is not set up yet, and whether the worker is a service already.
		relayOffer = (dir, seen) => modelRelayOffer({ env: seen, platform, home, deployDir: dir }),
		consoleUnitInstalled = (dir) => platform !== "win32" && installedConsoleUnitPath({ platform, home, cwd: dir }) !== null,
	} = deps;
	let { runInitFn, runDoctorFn } = deps;
	// Issue #1762: what this pass leaves for a later one (`image`, `proxy`, `doctor`). `up --console` leaves all three, so its page
	// opens before the job image is there, and `setup ready` (setup-ready.mjs) does them behind it.
	const later = new Set(deps.later ?? []);
	const yes = argv.includes("--yes");
	const adoptVolume = argv.includes("--adopt-volume");
	const restartProxy = argv.includes("--restart-proxy");
	const refreshProxyRules = argv.includes("--refresh-proxy-rules");
	const summary = [];
	// env-internal USER: the login running `up`, only ever read on the podman path (see the `user` seam above).
	const userName = () => user ?? (env.USER || userInfoFn().username);

	// Issue #1361: a change of Valkey's listen address that was cut short left it down, and its `.env` line half made. A person
	// confirmed that change, so it is finished before anything here reads either.
	const listenSaid = finishedListenWords(await finishListen({ dir: cwd, fs, uid: euid, platform, env, home }));
	if (listenSaid) { out(listenSaid); summary.push(["valkey", listenSaid.slice(2).trimEnd()]); }

	// The venue keys, from the same place `service install` reads them (issue #430 review, D2). Nothing loads `.env`
	// into a process, so `up` used to decide the venue from this shell alone: an operator who followed the docs and put
	// PI_BACKENDS=podman in `.env` got the docker pass, and the service they installed next got podman. A key the shell
	// sets and the file does not is taken from the shell (what the wizard relies on when it runs `up` with
	// PI_BACKENDS=podman before init has written `.env`); `.env` fills the keys the shell leaves unset; a key BOTH set
	// differently stops `up` (round 2, E5), because the service will run the file's value. A `.env` line touching one
	// of these keys that the loaders read differently stops `up` before anything runs, as `service install` refuses.
	const venue = deploymentVenueEnv({ env, fs, envPath: join(cwd, ".env"), platform, command: "up" });
	if (venue.error) {
		out(`✗ ${venue.error}\n\nup: cannot tell which venue this deployment runs: fix the above, then re-run \`pi-dispatch up\`.\n`);
		return 1;
	}
	for (const line of venue.notes) out(`⚠ ${line}\n`);
	const venueEnv = venue.env;

	// Which runtimes this pass drives (issue #430). With `local` blessed (which the unset default is) everything below
	// is exactly what it always was, and a list that also names podman adds the podman steps after the docker ones. A
	// list WITHOUT `local` never touches docker at all: such a host may have no docker, and asking it would only fail.
	const venues = venuesOf(venueEnv);
	const dockerUsed = venues.localUsed;
	// Issue #707: the openshell venues' setup, by the one rule `service install`, `init` and doctor follow: the engine the
	// image goes into, and the engine Valkey runs on where no `local` or `podman` venue decides it. `dockerUsed` stays the
	// `local` venue's: every squid step keeps that gate, so an openshell-on-docker host starts no proxy.
	const openshell = openshellSetupOf(venues, venueEnv);
	const dockerValkeyUsed = dockerUsed || openshell.valkeyEngine === "docker";
	// Issue #464: which Valkey the SERVICE's worker will use, and whether PI_VALKEY_SHARED lets it be one another uid
	// holds, read from `.env` where `service install` reads them, with this shell's value only where the file sets none.
	// Asked only where the podman stack decides its Valkey (docker's Valkey is the queue wherever `local` is blessed),
	// and before anything runs, as the venue keys are.
	let valkeyKeys = { env: {}, fromFile: {}, notes: [] };
	if ((venues.podmanUsed && !venues.localUsed) || openshell.valkeyEngine === "podman") {
		valkeyKeys = deploymentValkeyEnv({ env, fs, envPath: join(cwd, ".env"), platform });
		if (valkeyKeys.error) {
			out(`✗ ${valkeyKeys.error}\n\nup: cannot tell which Valkey this deployment's worker uses: fix the above, then re-run \`pi-dispatch up\`.\n`);
			return 1;
		}
		for (const line of valkeyKeys.notes) out(`⚠ ${line}\n`);
	}
	//
	// The docker lines below keep their original text and indentation, the `else` and the unbraced block included, so
	// that the diff of issue #430 shows the docker path as the byte-identical thing its tests pin it to be.
	if (openshell.used) out(`pi-dispatch up: one pass over the quickstart for ${venueWords(venues, openshell)}; every ${toolWords(venues, openshell, platform)} action asks first (--yes accepts)\n\n`);
	else if (!dockerUsed) out("pi-dispatch up: one pass over the quickstart for the podman venue; every podman and systemctl action asks first (--yes accepts)\n\n");
	else
	out("pi-dispatch up — one pass over the quickstart; every docker action asks first (--yes accepts)\n\n");

	// Issue #523: the image the worker will run as its deployment default, resolved as the worker resolves it, from where
	// the service reads it. Both image steps below check (and offer to pull) this image and no other.
	const jobImage = deploymentJobImage({ env, fs, envPath: join(cwd, ".env"), platform });
	// Issue #1422: an official image `up` itself pulls into Docker is one a later cleaning may remove, once nothing names it.
	const recorded = (ref) => recordPull({ spawn, dir: cwd, ref, fs });
	if (jobImage.skip) out(`⚠ ${jobImage.skip}\n`);
	if (jobImage.note) out(`⚠ ${jobImage.note}\n`);

	// (a0) the openshell venues' gateway (issue #707), before anything is pulled or started: read-only unless the operator
	// accepts an offer. A deployment with no other venue stops here when it is not usable, as the docker gate below does;
	// beside another venue the other venue's steps still run, and `up` exits non-zero at the end.
	let openshellReady = false;
	let openshellFailed = false;
	if (openshell.used) {
		const gate = await openshellGatewayStep({ openshell, venues, spawn, out, yes, prompt, platform, probeTcp, sleep, now, waitMs: gatewayWaitMs, readTimeoutMs: openshellReadTimeoutMs });
		if (gate.ok) openshellReady = true;
		else {
			openshellFailed = true;
			summary.push(["openshell", `NOT ready: ${gate.why}`]);
			if (!dockerUsed && !venues.podmanUsed) {
				out("\nup: cannot continue without a usable OpenShell gateway: fix the above, then re-run `pi-dispatch up`.\n");
				return 1;
			}
			out("  the other venues' steps below are unaffected; the openshell steps are skipped\n");
		}
	}

	if (dockerUsed) {
	// (a) docker binary + daemon, before anything is offered: every mutation below runs through the
	// docker CLI, so with the daemon down the prompts would only collect consent for failures.
	// Distinguishes not-on-PATH from daemon-down exactly as doctor does (spawn error vs nonzero exit).
	// Issue #1021: bounded, so a daemon that stops answering is said here rather than holding `up` with nothing printed.
	const dockerVersion = await runCmdQuery(spawn, "docker", ["version"], { timeoutMs: dockerStepTimeoutMs });
	const dockerCode = dockerVersion.code;
	if (dockerVersion.timedOut) {
		out(`✗ Docker daemon not answering\n    → \`docker version\` did not finish within ${Math.round(dockerStepTimeoutMs / 1000)} s: check that the daemon answers, then re-run\n`);
		out("\nup: cannot continue without Docker: fix the above, then re-run `pi-dispatch up`.\n");
		return 1;
	}
	if (dockerCode !== 0) {
		out(dockerCode === null ? "✗ Docker not found\n    → install Docker — `docker` was not found on PATH\n" : "✗ Docker daemon not responding\n    → start Docker (the daemon is not responding)\n");
		out("\nup: cannot continue without Docker — fix the above, then re-run `pi-dispatch up`.\n");
		return 1;
	}
	out("✓ Docker daemon reachable\n");

	// (b) the default job image. Presence first, so the happy path re-run prompts for nothing. Issue #1040: that read is
	// bounded too, and a daemon that stopped answering it stops `up` here, as the `docker version` gate above does.
	if (!later.has("image") && (await dockerImageStep({ jobImage, spawn, out, yes, prompt, summary, timeoutMs: dockerStepTimeoutMs, recorded }))?.unanswered) return cannotContinue(out, "docker");

	}

	// (a2)(b2) the podman venue: its gate and its job image, in this account's own store (issue #430). `podmanReady`
	// is what lets the stack step below run at all.
	let podmanReady = false;
	let valkeyRefused = false;
	if (venues.podmanUsed) {
		const gate = await podmanGate({ readPodmanInfo, platform, euid, egid, out });
		if (!gate.ok) {
			summary.push(["podman", `NOT ready: ${gate.why}`]);
			if (!dockerUsed) {
				out("\nup: cannot continue without a usable rootless Podman: fix the above, then re-run `pi-dispatch up`.\n");
				return 1;
			}
			out("  the docker steps above are unaffected; the podman steps below are skipped\n");
		} else {
			podmanReady = true;
			// Issue #1040: its presence read is bounded, and podman not answering it is met as the gate's refusal is: the
			// docker steps still run beside it, and alone `up` stops here.
			const read = later.has("image") ? null : await podmanImageStep({ jobImage, spawn, out, yes, prompt, summary, timeoutMs: dockerStepTimeoutMs });
			if (read?.unanswered) {
				podmanReady = false;
				summary.push(["podman", `NOT ready: ${read.unanswered}`]);
				if (!dockerUsed) return cannotContinue(out, "podman");
				out("  the docker steps above are unaffected; the podman steps below are skipped\n");
			}
		}
	}

	// (b3) the openshell venues' job image (issue #707), into the store the gateway runs sandboxes from: the engine
	// PI_OPENSHELL_ENGINE names. The docker and podman steps above are reused as they are, without `podmanGate`, whose
	// rootless job-user rule is the podman venue's and not this one's; where `local` or `podman` already put the image into
	// that same store (`imageEngine` null) nothing is pulled twice. Then what the image declares, as doctor reads it.
	// Issue #1040: each of these reads is bounded. One that overran is met as a refused openshell gate is (a0) when another
	// venue runs on the OTHER engine (`local` beside openshell on podman, `podman` beside openshell on docker): the openshell
	// steps are skipped, the other venue's still run, and `up` exits non-zero at the end. It stops `up` at once when
	// openshell is the only venue, or when another venue runs on the very engine that did not answer, whose every step
	// after this asks that engine again: going on there would only meet its next read, and the next with no bound of its
	// own (the egress step's on docker, the stack step's on podman) would hang where this one was bounded.
	if (openshellReady && !later.has("image")) {
		const step = { jobImage, spawn, out, yes, prompt, summary, timeoutMs: dockerStepTimeoutMs, recorded };
		const pulled = openshell.imageEngine === "docker" ? await dockerImageStep(step) : openshell.imageEngine === "podman" ? await podmanImageStep(step) : undefined;
		const read = pulled?.unanswered ? pulled : await openshellImageCapsStep({ engine: openshell.engine, venues, jobImage, spawn, out, summary, timeoutMs: dockerStepTimeoutMs });
		if (read?.unanswered) {
			const sameEngine = openshell.engine === "docker" ? dockerUsed : podmanReady;
			if (sameEngine || !(dockerUsed || podmanReady)) return cannotContinue(out, openshell.engine);
			openshellReady = false;
			openshellFailed = true;
			summary.push(["openshell", `NOT ready: ${read.unanswered}`]);
			out("  the other venues' steps below are unaffected; the openshell steps are skipped\n");
		}
	}

	// (d) init — always, and unconditionally safe to re-run: its never-clobber is contractual, so an
	// existing file is only ever reported, never overwritten. No consent gate for the same reason —
	// nothing the operator wrote can be lost here.
	out("\ninit (never overwrites — an existing file is reported and kept):\n");
	runInitFn ??= (await import("./init.mjs")).runInit;
	// The venues THIS pass decided (issue #453), so init decides nothing of its own here. And no "Next:" from init (issue
	// #480): that ladder is this pass, so printing it here told a reader to pull the image and start Valkey by hand while
	// `up` was doing both; the created and kept lines stay, and `up` closes with its own next steps below.
	// A throw here (a folder init cannot write, PR #488's review) is said and the pass goes on: the steps below and doctor
	// still say what else is missing, and an aborted `up` said nothing after the image pull.
	let initCode;
	try {
		initCode = runInitFn(cwd, { out, venues, steps: false });
	} catch (err) {
		initCode = null;
		out(`✗ init could not finish: ${err?.message ?? err}\n`);
	}
	if (initCode === 1) summary.push(["init", "ran, and REFUSED a file (said above); the others were kept or scaffolded"]);
	else if (initCode === null) summary.push(["init", "FAILED (said above); the steps below still ran"]);
	else summary.push(["init", "ran: existing files were kept untouched, missing ones scaffolded"]);

	// (e) WEBHOOK_SECRET, only into a .env that exists (init just scaffolded one unless the operator
	// keeps env elsewhere — a service-manager deployment gets no file invented for it). Same
	// never-clobber contract at key granularity: a value the operator set survives. The value itself
	// is NEVER printed — a webhook secret in a scrollback is a webhook secret in a pastebin.
	const envPath = join(cwd, ".env");
	// WHAT AN EMPTY VALUE COSTS IS PER KEY, and the first version of this said one thing for all five.
	// `config.mjs` reads these two with `??`, so an empty string survives, and `start.mjs` calls
	// `loadPauseWindows`/`loadScopedLimits` unconditionally at boot, which throw on a path that does not
	// exist: the worker does not ignore the feature, it refuses to start. `PI_LOGS_DIR` and
	// `PI_SETTINGS_FILE` use `||` and fall back to the account default; `WEBHOOK_SECRET` reads as absent.
	// Issue #504 part B: PI_ENVELOPE_FILE refuses the boot on an empty value too, and joins this set ONLY: up never writes
	// it (unset means no delegation, the safe default), so it is said below only when the operator's line is blank.
	const EMPTY_REFUSES_BOOT = new Set(["PI_PAUSE_WINDOWS_FILE", "PI_SCOPED_LIMITS_FILE", "PI_PROJECTS_FILE", "PI_ENVELOPE_FILE"]);
	const emptyNote = (key) =>
		EMPTY_REFUSES_BOOT.has(key)
			? `left untouched: the line is there and its value is EMPTY, which is not the same as no line -- a shell that sources this file exports it as "", the worker keeps it and REFUSES TO BOOT. up never clobbers a key an operator wrote, so fill it in or delete the line`
			: `left untouched: the line is there and its value is empty, which reads as unset. up never clobbers a key an operator wrote, so fill it in or delete the line`;
	// The blank test is `env-file.mjs`'s, and the reader underneath it is the one doctor uses -- which is
	// what issue #365 was actually about: two callers answering "is this key set" with two hand-rolled
	// regexes is how `up` and doctor came to print opposite sentences about one file in one run.
	//
	// NOT the same CALL, since issue #384, and the difference is the consequence rather than the question.
	// `up` prints a sentence, so it asks the loose per-line answer and prefers "EMPTY" to "already set" on a
	// file it cannot fully read. Doctor's answer becomes an exit code, so it asks the same reader for the
	// platform's own loader and requires the vouch beside it: a refusal reached by inference is the one
	// verdict this project will not print.
	const writtenButEmpty = (key) => {
		try {
			return envKeyIsBlank(String(fs.readFileSync(envPath, "utf8")), key);
		} catch {
			return false;
		}
	};
	// Windows takes forward slashes everywhere Node does, and writing them is what keeps these four values
	// inside the BARE set: `deploy/worker-env-wrapper.cmd` says "Values MUST be UNQUOTED -- cmd's `set`
	// keeps surrounding quotes as part of the value", so a quoted `C:\pi\deploy\logs` there is a
	// directory that does not exist, behind a ✓. `config.mjs`'s own defaults are already spelled this way.
	const forEnvFile = (value) => (platform === "win32" ? String(value).replace(/\\/g, "/") : value);
	// What `up` wrote, layered over `env` for its OWN doctor step below. Writing a line into `.env`
	// configures the SERVICE (through `EnvironmentFile=` and the wrappers) and configures nothing about the
	// process running right now, because NOTHING in this project loads `.env` into an environment -- see
	// `docs/secrets.md`, and `worker/test/service.test.mjs` pins that a `PI_ENV_SETUP` line in `./.env` is
	// deliberately not honoured. Without this layer, `up` would write the two files' paths and then, three
	// lines later, warn that they are unset (issue #357).
	const wrote = {};
	if (fs.existsSync(envPath)) {
		// Wrapped like the four below it, and for the same reasons: a read-only deployment directory, a full
		// disk, a `.env` this account does not own. Unwrapped, `up` died with a raw stack trace where a
		// summary row was the whole point.
		try {
			if (updateEnvFile(envPath, "WEBHOOK_SECRET", randomHex(), { fs, platform }).changed) {
				out("\n✓ generated WEBHOOK_SECRET into .env (32 random bytes, hex — value not shown)\n");
				summary.push(["WEBHOOK_SECRET", "generated into .env (value not shown; the receiver verifies deliveries with it)"]);
			} else {
				const empty = writtenButEmpty("WEBHOOK_SECRET");
				// ⚠ and not ✓ for the empty line: every other ✓ in this block means "this is fine", and an empty
				// secret is a key the operator has to go and fill in.
				out(empty ? `\n⚠ WEBHOOK_SECRET has a line in .env and its value is EMPTY — left untouched\n` : "\n✓ WEBHOOK_SECRET already set in .env — left untouched\n");
				summary.push(["WEBHOOK_SECRET", empty ? emptyNote("WEBHOOK_SECRET") : "already set — left untouched"]);
			}
		} catch (err) {
			out(`\n✗ WEBHOOK_SECRET could not be written: ${err?.message}\n`);
			summary.push(["WEBHOOK_SECRET", `NOT written: ${err?.message}`]);
		}
		// (e1) the four paths four separate files already promise `up` writes, and it never did
		// (`deploy/worker.service`, `deploy/com.pi-dispatch.worker.plist`, `deploy/nssm-install.cmd`,
		// `.env.example`). Same never-clobber discipline as WEBHOOK_SECRET, at key granularity: a value the
		// operator set survives untouched.
		//
		// THREE get the deployment folder and TWO get the RESOLVED ACCOUNT DEFAULT, and the split is the
		// sharpest edge in this change rather than an inconsistency. `pause-windows.json`,
		// `scoped-limits.json` and (issue #499) `projects.json` are scaffolded by `init` into this folder, and the
		// panel defaults to this folder, so pointing the worker here is what makes the three agree. `PI_LOGS_DIR` and
		// `PI_SETTINGS_FILE` are different in kind: `makeLogReaper` unlinks EVERY `.log` and `.json` in
		// `PI_LOGS_DIR` past the window with no name shape and no ownership check, so a deployment folder
		// there would eat `triggers.json`, `pause-windows.json`, `scoped-limits.json`, `projects.json` and
		// `subscriptions.json` thirty days in, silently, and the worker would then run nothing while
		// reporting success. `<deployment>/logs` is no better: `service.mjs` creates exactly that directory
		// at install time and the plist puts `worker.out.log` in it. So these two get what
		// `logsDirPath`/`settingsFilePath` would have resolved anyway: behaviour byte-unchanged, the value
		// simply made explicit, which is the whole point -- a worker under another `User=` and the panel
		// then cannot silently resolve two different directories.
		for (const [key, raw, durable] of [
			["PI_PAUSE_WINDOWS_FILE", join(cwd, "pause-windows.json"), false],
			["PI_SCOPED_LIMITS_FILE", join(cwd, "scoped-limits.json"), false],
			["PI_PROJECTS_FILE", join(cwd, "projects.json"), false],
			["PI_LOGS_DIR", logsDirPathFn(env), true],
			["PI_SETTINGS_FILE", settingsFilePathFn(env), true],
		]) {
			const value = forEnvFile(raw);
			// `logsDirPath` and `settingsFilePath` RESOLVE rather than default: `env.PI_LOGS_DIR || <default>`.
			// So on a shell that already exports one of them at the deployment folder -- which three shipped
			// files told operators to do for a year, before this change made the promise true -- `up` would
			// persist exactly the value the rest of this block exists to prevent, and print a ✓ over it. The
			// refusal is here rather than in the resolver because the resolver is right for every other
			// caller: the worker SHOULD honour an exported path. What must never happen is `up` writing one
			// into the deployment's permanent config without anyone deciding to.
			// TWO refusals, and both are about the same resolver. `logsDirPath` is `env.PI_LOGS_DIR || <default>`,
			// so whatever this shell exports passes straight through, unvalidated and un-absolutised.
			//
			// RELATIVE is the sharper of the two and it is not hypothetical: `PI_LOGS_DIR=.` resolves against
			// the unit's `WorkingDirectory`, which IS the deployment folder, so the retention sweep then
			// deletes `triggers.json`, `pause-windows.json`, `scoped-limits.json`, `projects.json` and
			// `subscriptions.json` thirty days in. All three deploy templates document this key as absolute for exactly that
			// reason. INSIDE THIS FOLDER is the same harm reached with an absolute path.
			//
			// The refusals live here and not in the resolver, because the resolver is right for the worker:
			// an exported path SHOULD be honoured at run time. What must never happen is `up` copying one
			// into the deployment's permanent config, where it outlives the shell that set it.
			// Only a value THIS SHELL supplied is checked, and that narrowing matters both ways. The hazard
			// is the pass-through: `logsDirPath` is `env.PI_LOGS_DIR || <default>`, so an exported value
			// lands in the deployment's permanent config where it outlives the shell that set it. The
			// computed default is never a hazard even when it sits under `cwd` -- a deployment folder that
			// IS the service account's home makes `<home>/.pi-dispatch/logs` "inside" it, and refusing
			// there would reject the very path the worker resolves anyway, with a message blaming the
			// operator for a layout that is fine.
			const fromShell = typeof env[key] === "string" && env[key].trim() !== "";
			// Both checks follow the INJECTED platform, not this process's. `node:path`'s default export is
			// already the right one in production, but a drive-letter path is "relative" to the posix
			// implementation, so a test running on POSIX would see the absolute check short-circuit and
			// never reach the folder compare it meant to exercise. Choosing explicitly makes the Windows
			// half of both rules reachable from a test on any host, which is the only way `nssm-install.cmd`
			// gets covered at all.
			const isAbsoluteOn = platform === "win32" ? win32.isAbsolute : posix.isAbsolute;
			const why = !durable || !fromShell ? null : !isAbsoluteOn(value) ? "is not an absolute path, and a relative one resolves against the service's WorkingDirectory, which is this folder" : underFolder(value, cwd, platform) ? "is inside this deployment folder" : null;
			if (why) {
				out(`✗ ${key} is ${value} in this shell, which ${why} — not written into .env\n`);
				summary.push([key, `NOT written: ${key} is set to ${value} in the environment you ran up from, and that ${why}. The log retention sweep deletes every .log and .json there past its window, so this would be persisted for the service. Unset it here, or set it by hand to a directory the worker owns`]);
				continue;
			}
			// A path this file cannot represent so that BOTH consumers read it back is refused rather than
			// mangled: `renderEnvValue` throws on a single quote, which the shells want escaped as `'\''`
			// and systemd's parser does not understand.
			let changed;
			try {
				({ changed } = updateEnvFile(envPath, key, value, { fs, platform }));
			} catch (err) {
				// Advice about THE VALUE only where the value is what was refused (issue #522). Every other refusal of the writer
				// is about the file and ends in its own fix; this sentence once followed all of them, so a gid mismatch was told
				// to move the deployment somewhere "without that character in its path". Where the value came from decides the
				// advice: the two folder keys are this folder's own paths, the two durable ones the account default or this shell.
				const valueAdvice = err?.code !== ENV_VALUE_UNWRITABLE ? "" : durable ? ". Set it by hand, to a path without that character" : ". Set it by hand, or move the deployment somewhere without that character in its path";
				out(`✗ ${key} could not be written: ${err?.message}\n`);
				summary.push([key, `NOT written: ${err?.message}${valueAdvice}`]);
				continue;
			}
			if (changed) {
				wrote[key] = value;
				out(`✓ ${key}=${value} written into .env\n`);
				summary.push([key, `written into .env (${value})`]);
			} else {
				summary.push([key, writtenButEmpty(key) ? emptyNote(key) : "already set — left untouched"]);
			}
		}
		// Never written, never defaulted: only a blank line the operator left is worth a word, since it refuses the boot.
		if (writtenButEmpty("PI_ENVELOPE_FILE")) summary.push(["PI_ENVELOPE_FILE", emptyNote("PI_ENVELOPE_FILE")]);
	} else {
		summary.push(["WEBHOOK_SECRET", "no .env here — skipped (set it wherever your env lives)"]);
		for (const key of ["PI_PAUSE_WINDOWS_FILE", "PI_SCOPED_LIMITS_FILE", "PI_PROJECTS_FILE", "PI_LOGS_DIR", "PI_SETTINGS_FILE"]) {
			summary.push([key, "no .env here — skipped (set it wherever your env lives)"]);
		}
	}

	// (e0) VALKEY_PASSWORD (issue #468), where docker's Valkey is the queue: generated into .env when the deployment has
	// none and runs a Valkey of its own on this host (`valkeyPasswordDecision`), never over a value, the file narrowed to
	// this account, the value never printed. The podman venue's Valkey gets its password in the stack step below.
	const dockerValkeyPassword = dockerValkeyUsed ? dockerValkeyPasswordStep({ fs, envPath, platform, out, summary, newPassword }) : null;

	// Issue #707: and where an openshell venue on docker is the deployment's only venue, its Valkey too (`valkeyEngine`).
	if (dockerValkeyUsed) {
	// (c) Valkey. A bare TCP probe of the default bind, not a redis PING: dependency-free, and the
	// honest claim is only "something is listening". If our own compose-named container is up, docker
	// can say so; if a listener exists that we cannot name, up must NOT offer a second Valkey; the
	// port is taken, and `docker run` would only fail after consent.
	//
	// AFTER init and the .env keys since issue #468, where it used to run first: the Valkey this step starts takes its
	// password from `.env`, which a fresh folder has only once init has scaffolded it. The prompts keep their order
	// (the image, then Valkey, then the egress proxy), since init and the .env keys ask nothing.
	const dockerEnv = { ...env };
	// The deployment's password, and never a shell's: the container must start with the one the service's clients send.
	if (dockerValkeyPassword) dockerEnv[VALKEY_PASSWORD_KEY] = dockerValkeyPassword;
	else delete dockerEnv[VALKEY_PASSWORD_KEY];
	// WHERE, from VALKEY_URL as the service reads it (`deploymentValkeyEnv`, the podman step's reader since #464; read
	// here, after init, so a fresh folder's scaffolded .env counts): its loopback port is probed and published. It was
	// always 6379, so a deployment whose VALKEY_URL named another port was told "nothing is listening" and given a
	// Valkey its worker never dialled, or had its own listener on that port ignored. Another host: nothing is added
	// here. An IPv6 literal cannot reach a Valkey published on 127.0.0.1, so it is refused with the fix.
	const dockerValkey = dockerValkeyWhere({ env, fs, envPath, platform });
	for (const note of dockerValkey.notes) out(`⚠ ${note}\n`);
	const vport = dockerValkey.port;
	// THE rule (PR #475's review, round 3): a Valkey container or volume is this deployment's only when it is PROVABLY
	// this deployment's (valkey-auth.mjs, `valkeyContainerIsOurs`): up's label naming this folder, compose's working dir
	// here, or, for a legacy unlabelled pi-dispatch-valkey, this deployment's VALKEY_URL port. Anything else is never
	// stopped, removed or reused, and no Valkey is started on the volume while one that is not ours mounts it.
	let deployment = cwd;
	try {
		deployment = realpath(cwd);
	} catch {
		// Unresolvable: the folder as given.
	}
	const dirs = [deployment, cwd];
	// Issue #1021: every ownership read bounded; one that overran reads as docker not answering (valkey-auth.mjs), which
	// refuses the step it was asked for, as a read that failed always did.
	const query = (cmd, args) => runCmdQuery(spawn, cmd, args, { timeoutMs: dockerStepTimeoutMs });
	// Issue #1361: on another address than 127.0.0.1 only with the password it is given here.
	const listenClosed = dockerValkey.listen ? listenProblem(dockerValkey.listen, dockerValkeyPassword) : null;
	if (listenClosed !== null) { out(`⚠ ${listenClosedWords(listenClosed)}\n`); summary.push([VALKEY_LISTEN_KEY, `not used: ${listenClosed}`]); }
	const VALKEY_RUN_ARGS = valkeyDockerRunArgs({ port: vport, deployment, listen: dockerValkey.listen, password: dockerValkeyPassword });
	// Labelled with this folder when up creates it (the volume gap): a label cannot be added later.
	const VALKEY_VOLUME_ARGS = valkeyVolumeCreateArgs(deployment);
	// PI_VALKEY_PORT into .env where VALKEY_URL's port is not 6379 (round 3), so a plain compose run in this folder
	// publishes where the worker dials; never over a different value, which is named instead.
	if (!dockerValkey.error && !dockerValkey.remote) dockerValkeyPortStep({ fs, envPath, platform, port: vport, out, summary });
	// Before any start on pi-dispatch-valkey-data: refused, named, while a container that is not ours mounts it.
	const volumeClear = async () => {
		const check = await foreignVolumeUsers({ dirs, port: vport, query });
		if (!check.unknown && check.foreign.length === 0) return true;
		valkeyRefused = "volume";
		out(`✗ ${foreignVolumeRefusal(check)}\n`);
		summary.push(["valkey", `NOT started: ${foreignVolumeRefusal(check)}`]);
		return false;
	};
	// The volume's own owner (PR #475's review, the volume gap: with no container on it, a second deployment's `up` started
	// on the first one's queue). Another folder's label: never used. No label (made before the label, or by hand): used
	// only after a question that --yes does not answer, since that queue cannot be attributed; `servedByOurs` where this
	// deployment's own container serves it now (the upgrade restart), which attributes it. Sets `volumeState`.
	let volumeState = null;
	const volumeUsable = async ({ servedByOurs = false } = {}) => {
		const v = await valkeyVolumeOwner({ dirs, query });
		const refuse = (why) => {
			valkeyRefused = "volume";
			out(`✗ ${why}\n`);
			summary.push(["valkey", `NOT started: ${why}`]);
			return false;
		};
		if (v.unknown) return refuse(`whose pi-dispatch-valkey-data is could not be read (${v.unknown}), so no Valkey is started on it`);
		if (v.ours === false) return refuse(foreignVolumeLabelRefusal(v.owner));
		// Adopted before (PR #475's round-cap re-review): the record in this folder names this very volume by its CreatedAt.
		if (v.unlabelled && volumeRecordMatches(readVolumeRecord(cwd, fs), v)) {
			volumeState = "recorded";
			return true;
		}
		if (v.unlabelled && !servedByOurs) {
			out("\n");
			if (!adoptVolume && !/^y(es)?$/i.test(String((await prompt(`${adoptVolumeQuestion(deployment)} (or pass --adopt-volume)`)) ?? "").trim())) return refuse(unadoptedVolumeRefusal());
			// Whose queue it holds, read BEFORE any Valkey on it is published (round-cap re-review: a wrong `y` ran this
			// deployment's Valkey on another's data for a second): a Valkey with no network loads it, and its marker is read
			// through `docker exec`.
			const check = await ownerPreCheck();
			if (check.error) return refuse(`whose queue pi-dispatch-valkey-data holds could not be read before starting (${check.error}), so no Valkey is started on it`);
			if (check.owner && !dirs.includes(check.owner)) return refuse(`${foreignMarkerRefusal(check.owner)}: read by a Valkey with no network, so no Valkey was published on it`);
			recordVolume(v);
			volumeState = "adopted";
			return true;
		}
		// Served by this deployment's own container now (the upgrade restart), which attributes it: recorded too.
		if (v.unlabelled && servedByOurs) recordVolume(v);
		volumeState = v.absent ? "absent" : v.unlabelled ? "served" : "ours";
		return true;
	};
	// The owner check itself: `valkeyOwnerCheckArgs` (no network, no port, no password), the marker read through
	// `docker exec`, retried while the queue loads, and the container stopped and removed whatever it answered.
	// Issue #1021: every docker step of it is bounded (the `OWNER_CHECK_*` constants). A run that did not finish may still
	// make the container (the daemon goes on after its CLI is killed), so one bounded `docker rm -f` follows it: nothing
	// ever reached that Valkey (no network, no port, the marker unread), so killing it loses nothing, where a `stop` would
	// wait out its grace on a daemon already past its bound. The command is named either way, since the daemon can still
	// make the container after that `rm -f`. And the check's container must be confirmed gone before its answer counts: a
	// `rm` that did not exit 0 (a `stop` that did not finish leaves it running, which `rm` refuses) fails the check, so no
	// Valkey is started on the volume while the check's own may still be loading it.
	const ownerPreCheck = async () => {
		out(`checking whose queue it holds first, with a Valkey that has no network:\n  docker ${valkeyOwnerCheckArgs(deployment).join(" ")}\n  docker ${OWNER_CHECK_EXEC.join(" ")}\n`);
		const manual = `\`docker rm -f ${OWNER_CHECK_CONTAINER}\``;
		const secs = (ms) => Math.round(ms / 1000);
		const ran = await runStreamedBounded(spawn, "docker", valkeyOwnerCheckArgs(deployment), out, { timeoutMs: ownerCheckRunTimeoutMs });
		if (ran.timedOut) {
			const removed = await runStreamedBounded(spawn, "docker", ["rm", "-f", OWNER_CHECK_CONTAINER], out, { timeoutMs: dockerStepTimeoutMs });
			// The bound holds a pull of the Valkey image on a host that has not got it, so the way out of that is named too.
			const pull = `; on a host without ${VALKEY_IMAGE}, \`docker pull ${VALKEY_IMAGE}\` first takes its pull out of that bound`;
			return { error: removed.code === 0 ? `its docker run did not finish within ${secs(ownerCheckRunTimeoutMs)} s; up ran ${manual} after it, and once docker answers, run that again if \`docker ps -a\` still lists ${OWNER_CHECK_CONTAINER}${pull}` : `its docker run did not finish within ${secs(ownerCheckRunTimeoutMs)} s, and the ${manual} up ran after it did not succeed: run it once docker answers${pull}` };
		}
		if (ran.code !== 0) return { error: `its docker run failed (a leftover ${OWNER_CHECK_CONTAINER}? ${manual})` };
		let answer = { error: `its Valkey did not answer within ${secs(OWNER_CHECK_WAIT_MS)} s` };
		try {
			const until = now() + OWNER_CHECK_WAIT_MS;
			for (let i = 0; i < 40; i++) {
				const res = await runCmdQuery(spawn, "docker", OWNER_CHECK_EXEC, { timeoutMs: dockerStepTimeoutMs });
				if (res.timedOut) {
					answer = { error: `its docker exec did not finish within ${secs(dockerStepTimeoutMs)} s` };
					break;
				}
				const a = ownerCheckAnswer(res);
				if (!a.retry) {
					answer = a;
					break;
				}
				if (now() >= until) break;
				await sleep(500);
			}
		} finally {
			const stopped = await runStreamedBounded(spawn, "docker", ["stop", OWNER_CHECK_CONTAINER], out, { timeoutMs: dockerStepTimeoutMs });
			const removed = await runStreamedBounded(spawn, "docker", ["rm", OWNER_CHECK_CONTAINER], out, { timeoutMs: dockerStepTimeoutMs });
			if (removed.code !== 0) {
				const why = stopped.timedOut ? `its docker stop did not finish within ${secs(dockerStepTimeoutMs)} s` : removed.timedOut ? `its docker rm did not finish within ${secs(dockerStepTimeoutMs)} s` : `its docker rm exited ${removed.code}`;
				answer = { error: `${OWNER_CHECK_CONTAINER} was not confirmed removed afterwards (${why}), so nothing is started beside it on the volume; ${manual} removes it` };
			}
		}
		return answer;
	};
	// The adoption's record (round-cap re-review): create-only, 0600, never over a different one.
	const recordVolume = (v) => {
		const path = join(cwd, VALKEY_VOLUME_RECORD);
		// Nothing to record where docker gave no CreatedAt: the next `up` asks again.
		if (typeof v.createdAt !== "string" || v.createdAt === "") return;
		try {
			if (fs.existsSync(path)) {
				if (!volumeRecordMatches(readVolumeRecord(cwd, fs), v)) out(`⚠ ${path} names another pi-dispatch-valkey-data and is left as it is: this adoption is not recorded, so the next \`up\` asks again\n`);
				return;
			}
			fs.writeFileSync(path, volumeRecordText(v), { mode: 0o600, flag: "wx" });
			out(`✓ recorded the adopted volume (its CreatedAt) in ${path}, so a later \`up\` uses it without asking\n`);
		} catch (err) {
			out(`⚠ the adoption could not be recorded in ${path} (${err?.message ?? err}), so the next \`up\` asks again\n`);
		}
	};
	// After every start on the volume: the queue's own `pi-dispatch:owner`, recorded where it is missing and checked where
	// it is not. Another folder's stops what this pass just started, at once (`stop`), and fails up.
	const ownerMarkerOk = async (stop) => {
		const r = await claimValkeyOwner(`redis://127.0.0.1:${vport}`, deployment);
		if (r.error) {
			valkeyRefused = "marker";
			out(`✗ Valkey was started, but its ${OWNER_MARKER_KEY} could not be recorded or read (${r.error}), so whose queue it holds is unconfirmed\n`);
			summary.push(["valkey", `started, owner marker UNREAD: ${r.error}`]);
			return false;
		}
		if (!dirs.includes(r.owner)) {
			valkeyRefused = "volume";
			const stopped = await stop();
			out(`✗ ${foreignMarkerRefusal(r.owner)}: the Valkey this pass started on it was ${stopped ? "stopped again at once" : "NOT stopped (the stop failed): stop it now"}\n`);
			summary.push(["valkey", `STOPPED: ${foreignMarkerRefusal(r.owner)}`]);
			return false;
		}
		if (r.claimed) out(`✓ recorded ${OWNER_MARKER_KEY}=${deployment} in its queue\n`);
		return true;
	};
	const stopRun = async () => (await runStreamed(spawn, "docker", VALKEY_STOP_ARGS, out)) === 0 && (await runStreamed(spawn, "docker", VALKEY_RM_ARGS, out)) === 0;
	// A folder the setup wizard handed to compose (PR #475's review): its Valkey is compose's valkey, named by the folder's
	// project and the override, published on VALKEY_URL's port through PI_VALKEY_PORT.
	const handedOver = fs.existsSync(join(cwd, COMPOSE_VALKEY_OVERRIDE));
	const project = composeProjectName(cwd);
	const composeBase = composeArgs(handedOver ? { project, override: true } : {});
	const composeEnv = { ...dockerEnv, [VALKEY_PORT_KEY]: String(vport) };
	const ourName = handedOver ? `${project}-valkey-1` : "pi-dispatch-valkey";
	const shownCompose = (args) => `${vport !== 6379 ? `${VALKEY_PORT_KEY}=${vport} ` : ""}docker ${quoteArgs(args)}`;
	const composeNote = handedOver ? "" : ` (in a folder /dispatch setup laid out, with -p ${project} after \`compose\`)`;
	// Issue #480: a compose line is a way to start Valkey later only where the folder holds the compose file (a clone, or
	// a folder /dispatch setup copied it into). A folder init made has none, and there the way is this command again.
	const laterValkey = () => (composeHere(cwd, fs) ? `start it later with \`${shownCompose([...composeBase, "up", "-d"])}\`${composeNote}` : "start it later by running `pi-dispatch up` again and accepting");
	let existing = null;
	// Issue #761: the verdict on the Valkey container up leaves as it is, whose image the summary holds against the older
	// ones below when up runs that container itself (`upValkeyContainerImage`, older-state.mjs, doctor's rule too).
	let keptValkey = null;
	if (dockerValkey.error) {
		valkeyRefused = "url";
		out(`✗ ${dockerValkey.error}\n`);
		summary.push(["valkey", `NOT added: ${dockerValkey.error}`]);
	} else if (dockerValkey.remote) {
		out(`✓ VALKEY_URL names ${dockerValkey.remote}, not this host, so no Valkey is added here\n`);
		summary.push(["valkey", "VALKEY_URL names another host, nothing added here"]);
	} else if (await probeTcp("127.0.0.1", vport)) {
		const who = await valkeyContainerOwner(ourName, { dirs, port: vport, query });
		const ours = who.ours === true;
		out(`✓ something is listening on ${vport}, assuming your Valkey${ours ? ` (it is the ${ourName} container)` : ""}\n`);
		if (who.ours === false) out(`⚠ ${foreignContainerSentence(ourName, who.owner)}\n`);
		// Issue #468: a Valkey there that answers a client sending NO password, while this deployment has one, was started
		// before the password existed (the upgrade of a deployment that had none). Ours is offered a restart with it; one
		// we did not start is named, with the compose command that recreates the compose-started one.
		const open = dockerValkeyPassword ? (await probeValkeyAuth(`redis://127.0.0.1:${vport}`)) === "ok" : false;
		const cost = "A job running right now is interrupted, and the worker and the receiver get NOAUTH until they are restarted: pause first if a job runs (pi-dispatch pause, wait for active jobs, then pi-dispatch resume after the restart)";
		if (open && ours && handedOver) {
			// The wizard handed this folder's Valkey to compose (PR #475's review): compose recreates it with the password,
			// on the same volume, where `docker run` would start a second one beside it.
			const recreate = [...composeBase, "up", "-d", "--force-recreate", "valkey"];
			const accepted = (await volumeClear()) && (await volumeUsable({ servedByOurs: true })) ? await consent(`${ourName} answers without a password, and ${VALKEY_PASSWORD_KEY} is set in .env. up would recreate it with the password (compose stops it first, so Valkey writes its AOF out; the pi-dispatch-valkey-data volume, and the queue in it, is kept). ${cost}:`, [shownCompose(recreate)], { yes, out, prompt }) : null;
			if (accepted === null) {
				// Refused above (`volumeClear` said why): nothing was asked, so nothing was declined.
			} else if (!accepted) {
				out(`skipped: until it restarts with ${VALKEY_PASSWORD_KEY}, any local account can reach this queue\n`);
				summary.push(["valkey", `${ourName} runs WITHOUT a password (declined the restart with it); \`pi-dispatch up\` again offers it`]);
			} else {
				const code = await runStreamed(spawn, "docker", recreate, out, { env: composeEnv });
				out(code === 0 ? `✓ recreated ${ourName} with ${VALKEY_PASSWORD_KEY} (same volume). Restart the worker and the receiver now so they send it\n` : `✗ compose could not recreate its valkey (exit ${code}): its own output above says why\n`);
				if (code === 0) await ownerMarkerOk(async () => (await runStreamed(spawn, "docker", [...composeBase, "stop", "valkey"], out, { env: composeEnv })) === 0);
				summary.push(["valkey", code === 0 ? `recreated ${ourName} with ${VALKEY_PASSWORD_KEY} (volume kept); restart the worker and the receiver` : `recreate with the password FAILED (exit ${code}); see compose's output`]);
			}
		} else if (open && ours) {
			const accepted = (await volumeClear()) && (await volumeUsable({ servedByOurs: true })) ? await consent(
				`pi-dispatch-valkey answers without a password, and ${VALKEY_PASSWORD_KEY} is set in .env. up would restart it with the password (stopped first, so Valkey writes its AOF out; the pi-dispatch-valkey-data volume, and the queue in it, is kept). ${cost}:`,
				[`docker ${VALKEY_STOP_ARGS.join(" ")}`, `docker ${VALKEY_RM_ARGS.join(" ")}`, `docker ${quoteArgs(VALKEY_RUN_ARGS)}`],
				{ yes, out, prompt },
			) : null;
			if (accepted === null) {
				// Refused above (`volumeClear` said why).
			} else if (!accepted) {
				out(`skipped: until it restarts with ${VALKEY_PASSWORD_KEY}, any local account can reach this queue\n`);
				summary.push(["valkey", `pi-dispatch-valkey runs WITHOUT a password (declined the restart with it); \`pi-dispatch up\` again offers it`]);
			} else if (await runStreamed(spawn, "docker", VALKEY_STOP_ARGS, out) !== 0 || await runStreamed(spawn, "docker", VALKEY_RM_ARGS, out) !== 0) {
				out("✗ stopping or removing pi-dispatch-valkey failed: it runs as it was, without a password; doctor below will re-check\n");
				summary.push(["valkey", "restart with the password FAILED at stop/rm; pi-dispatch-valkey still runs without one"]);
			} else if (await runStreamed(spawn, "docker", VALKEY_RUN_ARGS, out, { env: dockerEnv }) !== 0) {
				out("✗ docker run failed after pi-dispatch-valkey was removed: no Valkey runs now; its volume is kept. Re-run `pi-dispatch up`\n");
				summary.push(["valkey", "restart with the password FAILED at docker run: NO Valkey runs now (the volume is kept); re-run `pi-dispatch up`"]);
			} else if (await ownerMarkerOk(stopRun)) {
				out(`✓ restarted Valkey with ${VALKEY_PASSWORD_KEY} (container pi-dispatch-valkey, same volume). Restart the worker and the receiver now so they send it: \`pi-dispatch service restart\` (and \`pi-dispatch service restart --receiver\`), or restart them however you run them\n`);
				summary.push(["valkey", `restarted pi-dispatch-valkey with ${VALKEY_PASSWORD_KEY} (volume kept); restart the worker and the receiver`]);
			}
		} else if (open) {
			out(`⚠ the Valkey on ${vport} answers without a password, and it is not a container up started, so up leaves it: restart it with ${VALKEY_PASSWORD_KEY} from .env${composeHere(cwd, fs) ? ` (compose: \`${shownCompose([...composeBase, "up", "-d"])}\`${composeNote}, which recreates it and keeps its volume)` : ""}\n`);
			summary.push(["valkey", `port ${vport} has a listener that answers WITHOUT a password, left alone: restart it with ${VALKEY_PASSWORD_KEY}`]);
		} else {
			summary.push(["valkey", ours ? `container ${ourName} already running` : `port ${vport} already has a listener, left alone`]);
			keptValkey = who;
		}
	} else if (handedOver) {
		// The wizard handed this folder's Valkey to compose (PR #475's review): up starts THAT one, compose's valkey on
		// up's old volume, with the folder's project and the override, never a `docker run` of its own beside it (measured:
		// up re-created pi-dispatch-valkey on the same volume, and the wizard's next compose run then failed to bind).
		const start = [...composeBase, "up", "-d", "valkey"];
		const accepted = (await volumeClear()) && (await volumeUsable()) ? await consent(`Nothing is listening on 127.0.0.1:${vport}. This folder's Valkey is compose's (${COMPOSE_VALKEY_OVERRIDE}, written by /dispatch setup), so up would start it:`, [shownCompose(start)], { yes, out, prompt }) : null;
		if (accepted === null) {
			// Refused above (`volumeClear` said why): nothing was asked, so nothing was declined.
		} else if (!accepted) {
			out(`skipped: start it later with \`${shownCompose(start)}\`\n`);
			summary.push(["valkey", "skipped (declined): the queue needs it before `pi-dispatch worker` can drain"]);
		} else {
			const code = await runStreamed(spawn, "docker", start, out, { env: composeEnv });
			if (code === 0 && !(await ownerMarkerOk(async () => (await runStreamed(spawn, "docker", [...composeBase, "stop", "valkey"], out, { env: composeEnv })) === 0))) {
				// Said above; nothing more to add.
			} else if (code === 0) {
				out(`✓ started compose's valkey (project ${project}, the pi-dispatch-valkey-data volume, 127.0.0.1:${vport})\n`);
				summary.push(["valkey", `started compose's valkey (project ${project}, volume pi-dispatch-valkey-data)`]);
			} else {
				// Reported, never swallowed: compose prints why (a port another container holds, most often), and up exits
				// non-zero on it.
				valkeyRefused = "compose";
				out(`✗ compose could not start its valkey (exit ${code}): its own output above says why (another container on 127.0.0.1:${vport} is the usual one: \`docker ps\` shows which)\n`);
				summary.push(["valkey", `compose's valkey FAILED to start (exit ${code}); see compose's output`]);
			}
		}
	} else if ((existing = await valkeyContainerOwner("pi-dispatch-valkey", { dirs, port: vport, query })) && !existing.absent) {
		// A pi-dispatch-valkey that does not answer this deployment's port: this deployment's, stopped (started as it is,
		// never replaced), or another's, never touched (PR #475's review, round 3), or one docker could not describe.
		if (existing.ours) {
			out(`⚠ pi-dispatch-valkey is this deployment's and is not listening on ${vport}: \`docker start pi-dispatch-valkey\` starts it as it is\n`);
			summary.push(["valkey", "pi-dispatch-valkey exists (this deployment's) and is not running; `docker start pi-dispatch-valkey`"]);
			keptValkey = existing;
		} else {
			valkeyRefused = "volume";
			const why = existing.unknown ? `whether pi-dispatch-valkey is this deployment's could not be read (${existing.unknown})` : foreignContainerSentence("pi-dispatch-valkey", existing.owner);
			out(`✗ ${why}, and a second container of that name cannot be started beside it. Give this deployment a Valkey of its own (compose in this folder, which names its container and volume after the folder's project)\n`);
			summary.push(["valkey", `NOT started: ${why}`]);
		}
	} else if ((await volumeClear()) && (await volumeUsable())) {
		// The volume is created (labelled) only where it does not exist; an adopted or labelled one is used as it is.
		const creates = volumeState === "absent";
		const accepted = await consent(
			`Nothing is listening on 127.0.0.1:${vport}. up would start Valkey (same semantics as deploy/docker-compose.yml)${volumeState === "adopted" ? " on the adopted pi-dispatch-valkey-data" : ""}:`,
			[...(creates ? [`docker ${quoteArgs(VALKEY_VOLUME_ARGS)}`] : []), `docker ${quoteArgs(VALKEY_RUN_ARGS)}`],
			{ yes, out, prompt },
		);
		if (!accepted) {
			out(`skipped: ${laterValkey()}\n`);
			summary.push(["valkey", "skipped (declined): the queue needs it before `pi-dispatch worker` can drain"]);
		} else if (creates && await runStreamed(spawn, "docker", VALKEY_VOLUME_ARGS, out) !== 0) {
			out("✗ docker volume create failed; continuing, doctor below will re-check Valkey\n");
			summary.push(["valkey", composeHere(cwd, fs) ? `volume create FAILED; \`${shownCompose([...composeBase, "up", "-d"])}\` is the fallback` : "volume create FAILED; re-run `pi-dispatch up`"]);
		} else if (await runStreamed(spawn, "docker", VALKEY_RUN_ARGS, out, { env: dockerEnv }) !== 0) {
			out("✗ docker run failed; continuing, doctor below will re-check Valkey\n");
			summary.push(["valkey", composeHere(cwd, fs) ? `container start FAILED; \`${shownCompose([...composeBase, "up", "-d"])}\` is the fallback` : "container start FAILED; re-run `pi-dispatch up`"]);
		} else if (await ownerMarkerOk(stopRun)) {
			out(`✓ started Valkey (container pi-dispatch-valkey, AOF on, bound to 127.0.0.1, ${dockerValkeyPassword ? `with ${VALKEY_PASSWORD_KEY} from .env` : "WITHOUT a password: .env sets none"})\n`);
			summary.push(["valkey", "started container pi-dispatch-valkey (durable: --appendonly yes, restart unless-stopped)"]);
		}
	}
	// Issue #761: a container an older `up` started keeps the floating `valkey/valkey:8` until it is recreated, and up
	// leaves a Valkey it finds on the image it has (doctor's `state.older` says the same, by the same rule: this
	// deployment's container, in a folder not handed to compose). Read off the inspect the ownership rule already made, so
	// this asks docker nothing more; an image of the operator's own choosing is no finding.
	const olderValkey = keptValkey ? await olderValkeyContainerFinding({ valkeyContainer: () => keptValkey, handedOver }) : null;
	if (olderValkey) summary.push(["valkey image", `${olderValkey.label}. ${olderValkey.fix}`]);
	}

	// (e2) the egress policy's proxy, and ONLY when the operator has already armed it. up never invents
	// operator policy -- the same doctrine that keeps it pulling this repo's own image and no other -- so a
	// deployment that has not set PI_EGRESS hears nothing about this at all.
	//
	// AFTER init, deliberately: init has just scaffolded egress-allowlist.conf, and starting a proxy whose
	// allowlist file does not exist gets a directory created by docker where a file belonged and a squid
	// that fails confusingly. If the file is still missing, this step declines itself and says which file.
	const proxyName = egressProxyName(venueEnv);
	const armedNow = !later.has("proxy") && egressArmedFn(venueEnv);
	// (e1b) the folder's copy of the proxy's rules (issue #484), before the proxy step so that a proxy started, replaced
	// or restarted below reads the refreshed file. Only where the shipped docker proxy mounts it: a proxy PI_EGRESS_PROXY
	// names is the operator's, and the podman venue mounts an account-owned copy `service install` writes.
	//
	// Issue #503's governing rule: the folder's rules include model-endpoints.conf only together with a proxy that mounts
	// it. So when the refresh brings the include and a proxy without the third mount exists, the refresh and that proxy's
	// replacement are ONE step, asked once (`coupled` below): declined, or not possible, nothing is written; a replace that
	// fails puts the old rules back. Otherwise the proxy's next restart would exit on the missing include (measured).
	const coupled = {
		// The proxy as it is now, read only when a refresh is about to be offered.
		inspect: async () => {
			const inspect = await runCmdQuery(spawn, "docker", ["inspect", PROXY_STATE_FORMAT, DEFAULT_EGRESS_PROXY]);
			return inspect.code === 0 ? parseProxyState(inspect.stdout) : null;
		},
		// Why the replace could not happen from here, or null: a file the run mounts is missing, or a mount of it cannot
		// be compared on this host while nothing else shows it stale (up never removes a proxy on that ground alone).
		blocked: (state) => {
			const missing = proxyFolderProblem(fs, cwd, { skip: [PROXY_RULES_PATH] });
			if (missing) return `${missing.name} ${missing.missing ? `is not a ${missing.kind} in this folder` : missing.problem}, so the proxy could not be started with it`;
			const judged = shippedProxyDrift(state, { cwd, platform, realpath: (p) => (typeof fs.realpathSync === "function" ? fs.realpathSync(p) : p) });
			const configStale = shippedProxyDrift(state, { cwd, compareMounts: false }).drift.length > 0;
			if (judged.unknown && !configStale) return `its mounts could not be compared on this host (${judged.unknown}), and up does not remove a proxy it cannot show is this folder's`;
			return null;
		},
		lines: async (network) => [`docker ${EGRESS_RM_ARGS.join(" ")}`, ...(await egressNetworkLines(spawn, network)), `docker ${quoteArgs(EGRESS_RUN_ARGS)}`],
		replace: async (network) => {
			await runStreamed(spawn, "docker", EGRESS_RM_ARGS, out);
			await ensureEgressNetwork(spawn, out, network);
			return (await runStreamed(spawn, "docker", EGRESS_RUN_ARGS, out)) === 0;
		},
		handled: false,
	};
	// Issue #918: the private endpoints' grant helper, put back to the package's copy BEFORE any proxy is judged, started
	// or restarted below, on either runtime (`grantHelperRefreshStep`).
	if (armedNow && proxyName === DEFAULT_EGRESS_PROXY) grantHelperRefreshStep({ fs, cwd, out, summary, now, platform, readPackagedHelper });
	const confRefreshed = dockerUsed && armedNow && proxyName === DEFAULT_EGRESS_PROXY ? await proxyConfRefreshStep({ fs, cwd, out, prompt, summary, readPackagedConf, now, yes, refreshProxyRules, restartProxy, coupled }) : false;
	if (dockerUsed && armedNow && proxyName !== DEFAULT_EGRESS_PROXY) {
		// PI_EGRESS_PROXY names the operator's own proxy (issue #430). This step used to look for, and offer to start, the
		// shipped name whatever that key said, so it could report a proxy present that no job attaches to, or start one
		// beside the one the worker actually uses. It now asks about the name the worker attaches by and starts nothing:
		// that container is the operator's, and the shipped command below would not produce it.
		// RUNNING, read off stdout alone, exactly as the podman path below (issue #453): `docker inspect` exits 0 for an
		// exited container too, so the exit code called a stopped proxy "present" while every job was refused pre-spend.
		// `.State.Status`, not `.State.Running` (issue #453): the status word is what names a paused or restarting container.
		const inspect = await runCmdQuery(spawn, "docker", ["inspect", "--format={{.State.Status}}", proxyName]);
		const status = inspect.code === 0 ? inspect.stdout.trim() : null;
		if (status === "running") {
			out(`\n✓ Egress proxy present (${proxyName}, named by PI_EGRESS_PROXY)\n`);
			summary.push(["egress", `${proxyName} (PI_EGRESS_PROXY) present, left untouched`]);
		} else if (inspect.code === 0) {
			// It exists and is not running. Still the operator's container: reported, never started, for the reason above.
			out(`\n✗ PI_EGRESS_PROXY names ${proxyName}, and that container exists but is not running (${status || "no status"}). up starts only the shipped ${DEFAULT_EGRESS_PROXY}, so start ${proxyName} yourself\n`);
			summary.push(["egress", `${proxyName} (PI_EGRESS_PROXY) exists but is not running; every job is refused pre-spend until it runs`]);
		} else {
			out(`\n✗ PI_EGRESS_PROXY names ${proxyName}, and docker has no container of that name. up starts only the shipped ${DEFAULT_EGRESS_PROXY}, so start ${proxyName} yourself\n`);
			summary.push(["egress", `${proxyName} (PI_EGRESS_PROXY) not found; every job is refused pre-spend until it runs`]);
		}
	} else if (dockerUsed && armedNow && coupled.handled) {
		// The refresh step replaced the proxy itself, or wrote nothing and said why (above): nothing more to judge here.
	} else if (dockerUsed && armedNow) {
		// RUNNING and CURRENT, from one inspect (issue #453; `egress-proxy-state.mjs` says why each). Running is
		// `.State.Status` "running". Current is the pinned image with its own entrypoint and command and THIS folder's two
		// files mounted and nothing else: a container of the shipped name that differs is not this deployment's proxy,
		// whether it is running or stopped. Mounts whose sources do not resolve on this host are UNKNOWN, never stale.
		const inspect = await runCmdQuery(spawn, "docker", ["inspect", PROXY_STATE_FORMAT, DEFAULT_EGRESS_PROXY]);
		const state = inspect.code === 0 ? parseProxyState(inspect.stdout) : null;
		// Issue #503: a proxy without the third mount is current until the include is needed (`shippedProxyDrift`). Read
		// AFTER the rules refresh above, so a refreshed copy that includes the file makes a two-mount proxy stale here and
		// it is replaced rather than restarted into squid's missing-include FATAL.
		const rulesInclude = rulesFileIncludes(join(cwd, "deploy/egress-proxy.conf"), fs);
		// Issue #918: the private endpoints' include, which needs two more mounts, under the same rule.
		const rulesPrivate = rulesFileIncludes(join(cwd, "deploy/egress-proxy.conf"), fs, rulesIncludePrivate);
		// Issue #1416: the blocklist and the refusal log's tmpfs, the same way.
		const rulesBlock = rulesFileIncludes(join(cwd, "deploy/egress-proxy.conf"), fs, rulesReadBlocklist);
		const judged = state ? shippedProxyDrift(state, { cwd, platform, realpath: (p) => (typeof fs.realpathSync === "function" ? fs.realpathSync(p) : p), rulesInclude, rulesIncludePrivate: rulesPrivate, rulesReadBlocklist: rulesBlock }) : { drift: [], unknown: null };
		// Endpoints declared under rules that predate #503: not drift (a replace would cut tunnels and change nothing), the
		// rules refresh's to fix, said in the one line up, doctor and egress render share.
		if (!rulesInclude && endpointsDeclaredIn({ env, cwd, fs, platform })) {
			out(`\n⚠ ${rulesPredateEndpointsLine("docker")}\n`);
			summary.push(["model endpoints", "unreachable: deploy/egress-proxy.conf predates #503; accept the rules refresh"]);
		}
		const drift = judged.drift;
		// The files a start or a recreate mounts. Both, not the allowlist alone: a missing egress-proxy.conf is bind-mounted
		// as a directory the runtime creates in its place (measured, Docker Engine 29.8.1: the host path became a root-owned
		// directory, and the create failed "not a directory: Are you trying to mount a directory onto a file", exit 127).
		// A DIRECTORY at either path counts as missing too (PR #488's review): it is mounted where squid reads a file.
		// Issue #503: and the model endpoints' include, which the rules name; squid will not start without it (measured).
		// Issue #918: and the private endpoints' folder and this runtime's grant folder (`proxyFolderProblem`).
		const folderProblem = proxyFolderProblem(fs, cwd);
		const missingFile = folderProblem?.name ?? null;
		const missingSaid = folderProblem ? `${folderProblem.name} ${folderProblem.problem}` : "";
		const noFile = folderProblem ? (folderProblem.missing ? `no ${folderProblem.name} in this folder` : `${folderProblem.name} in this folder ${folderProblem.brief}`) : "";
		// Whether the proxy's network is missing, filled by `egressNetworkLines` when an offer is about to be shown.
		const network = { missing: false };
		// STALE BY ITS IMAGE, ENTRYPOINT OR COMMAND (PR #456's final check): those are compared on every host, and a
		// difference in any of them says the container is not the shipped proxy whatever its mounts hold, so an unknown
		// mount is no reason to keep it. Docker Desktop reports every bind source as a path of its VM, so without this a
		// proxy made from an older squid there was never replaced by `up`. HOW DESKTOP REPORTS `.Config.Image`, the
		// entrypoint and the command is NOT MEASURED here (measured: Docker Engine 29.8.1, and Podman 4.9.3 and 5.8.1,
		// the last with an image-id-created proxy reading as the pinned digest's spelling), so a Desktop spelling this
		// does not expect would read stale and be offered, shown line for line and asked, never removed silently. An
		// unknown mount still blocks a replace grounded on mounts alone.
		const configStale = state ? shippedProxyDrift(state, { cwd, compareMounts: false }).drift.length > 0 : false;
		const unjudged = Boolean(judged.unknown) && !configStale;
		if (judged.unknown) out(`\n⚠ could not compare ${DEFAULT_EGRESS_PROXY}'s mounts on this host: ${judged.unknown}. Everything else about it is still judged, and up replaces it while one of its own two mounts is unknown only when its image, entrypoint or command shows it stale\n`);
		if (inspect.code === 0 && !state) {
			// It exists and its state could not be read: never started, never replaced, and never a `docker run` on a name
			// that is taken.
			out(`\n✗ ${DEFAULT_EGRESS_PROXY} exists, but its state could not be read from \`docker inspect\`, so up leaves it as it is; \`docker inspect ${DEFAULT_EGRESS_PROXY}\` shows it\n`);
			summary.push(["egress", "proxy exists, state unreadable: left as it is"]);
		} else if ((state?.status === "running" || state?.status === "paused") && drift.length === 0 && confRefreshed) {
			// Issue #484: the rules were just refreshed under a running proxy, and squid reads them only at start. A RESTART,
			// not `squid -k reconfigure`: the refresh renamed a new file over the old one, and a running container's bind
			// mount still holds the old file (a file bind mount is of the inode; a start mounts the path again). Not the
			// replace below either, which removes the container and with it every job network it is attached to; a restart
			// keeps them. `--yes` never covers restarting a proxy jobs are using, as it never covers replacing one.
			//
			// A PAUSED current proxy takes this path too (PR #491's review): `unpause` alone resumes the same squid on the
			// same mount, which still holds the old file, so it would run the old rules while `up` had just said they were
			// replaced. It is unpaused and then restarted, two lines shown as one answer; unpausing first, rather than
			// restarting a paused container, keeps the step off how each runtime stops a frozen one, which is not measured.
			const paused = state.status === "paused";
			const lines = paused ? [EGRESS_UNPAUSE_ARGS, EGRESS_RESTART_ARGS] : [EGRESS_RESTART_ARGS];
			const shown = lines.map((a) => `docker ${a.join(" ")}`);
			out(`\n${paused ? "⚠ Egress proxy is paused (pi-dispatch-egress-proxy), and holds" : "✓ Egress proxy present (pi-dispatch-egress-proxy), still running"} the rules it read at start\n`);
			const attached = jobNetworksOf(state);
			if (judged.unknown || missingFile) {
				const why = judged.unknown ? "its mounts could not be compared on this host (above), so whether it mounts this folder's file is not known" : `${missingSaid}, and a restart would mount it as it is`;
				out(`not restarted: ${why}; \`${shown.join(" && ")}\` loads the refreshed rules once that is settled\n`);
				summary.push(["egress", `proxy left ${state.status} on the rules it started with: not restarted, since ${why}`]);
			} else {
				if (yes && attached.length > 0) out("--yes does not cover restarting a proxy that jobs are using: answer below, or stop the worker and re-run\n");
				if (
					await consent(
						`up would ${paused ? "unpause and then restart" : "restart"} it (or pass --restart-proxy) so squid reads the refreshed deploy/egress-proxy.conf${attached.length > 0 ? `. It is attached to ${attached.join(", ")}: those jobs lose their egress while it restarts` : ""}:`,
						shown,
						{ yes: restartProxy || yes && attached.length === 0, out, prompt },
					)
				) {
					let failed = null;
					for (const args of lines) {
						if ((await runStreamed(spawn, "docker", args, out)) !== 0) {
							failed = args[0];
							break;
						}
					}
					if (failed) {
						out(`✗ could not ${failed} the egress proxy; continuing, doctor below will re-check it\n`);
						summary.push(["egress", `${failed} FAILED after the rules refresh: see \`docker logs pi-dispatch-egress-proxy\``]);
					} else {
						summary.push(["egress", `${paused ? "unpaused and restarted" : "restarted"} pi-dispatch-egress-proxy on the refreshed rules`]);
					}
				} else {
					out(`skipped: it ${paused ? "stays paused, and holds" : "runs"} the old rules until \`${shown.join(" && ")}\`\n`);
					summary.push(["egress", `proxy left ${state.status} on the old rules (declined): \`${shown.join(" && ")}\` loads the refreshed ones`]);
				}
			}
		} else if (state?.status === "running" && drift.length === 0) {
			out("\n✓ Egress proxy already present (pi-dispatch-egress-proxy)\n");
			summary.push(["egress", judged.unknown ? "proxy already present, left untouched (its mounts could not be compared on this host)" : "proxy already present, left untouched"]);
		} else if (state && drift.length > 0) {
			// STALE, running or not: never started as it is. Its policy is not this deployment's, so the offer is to replace
			// it with the shipped one, shown line for line. A running one may be carrying jobs: its job and sandbox networks
			// are named, since removing it cuts each of them off mid-run.
			// Issue #503 (gate): a proxy of THIS folder made before #503 is said as what it is, out of date, not a stranger.
			out(judged.outOfDate ? `\n✗ ${DEFAULT_EGRESS_PROXY} exists (${state.status}) and is this deployment's proxy but out of date: ${drift.join("; ")}\n` : `\n✗ ${DEFAULT_EGRESS_PROXY} exists (${state.status}) but is not this deployment's proxy: ${drift.join("; ")}\n`);
			const attached = jobNetworksOf(state);
			// Issue #1136: a resident's network attached is a refusal, never a question (`residentReplaceRefusal`).
			const residents = residentNetworksOf(state);
			// Never removed on its mounts while one of its two own mounts is unknown (round-cap re-review): the other findings
			// are said. Its image, entrypoint or command is ground enough (`configStale` above).
			if (yes && attached.length > 0 && residents.length === 0 && state.status === "running" && !unjudged && !missingFile) out("--yes does not cover replacing a proxy that jobs are using: answer below, or stop the worker and re-run\n");
			if (unjudged) {
				out(`not replaced: one of its own mounts could not be compared on this host (above), so up leaves it as it is; \`docker ${EGRESS_RM_ARGS.join(" ")}\` and \`pi-dispatch up\` replace it if you have checked it\n`);
				summary.push(["egress", "stale proxy left as it is: one of its mounts could not be compared on this host"]);
			} else if (missingFile) {
				out(`✗ ${missingSaid}, so up cannot recreate it from this folder; ${initFixes(folderProblem) ? "run `pi-dispatch init` here (or `up` from the deployment folder)" : `fix ${folderProblem.name} as said`}, then \`up\` again\n`);
				summary.push(["egress", `stale proxy left as it is: ${noFile} to recreate it from; its policy is not this deployment's`]);
			} else if (residents.length > 0) {
				out(`not replaced: ${residentReplaceRefusal(residents)}\n`);
				summary.push(["egress", "stale proxy left as it is: a resident's network is attached (`pi-dispatch pause` stops every resident first)"]);
			} else if (
				await consent(
					`up would replace it (or pass --restart-proxy) with the shipped proxy (the same semantics as deploy/docker-compose.yml --profile egress)${attached.length > 0 ? `. It is attached to ${attached.join(", ")}: removing it cuts those jobs off from their egress mid-run, so stop the worker first (and let running jobs finish)` : ""}:`,
					[`docker ${EGRESS_RM_ARGS.join(" ")}`, ...(await egressNetworkLines(spawn, network)), `docker ${quoteArgs(EGRESS_RUN_ARGS)}`],
					// `--yes` does not cover cutting live jobs off (gate round 3): with a job network attached to a RUNNING
					// proxy the lines are printed and a person must answer, so an unattended `up --yes` never does it.
					{ yes: restartProxy || yes && !(attached.length > 0 && state.status === "running"), out, prompt },
				)
			) {
				await runStreamed(spawn, "docker", EGRESS_RM_ARGS, out);
				await ensureEgressNetwork(spawn, out, network);
				if ((await runStreamed(spawn, "docker", EGRESS_RUN_ARGS, out)) !== 0) {
					out("✗ could not start the egress proxy; continuing, doctor below will re-check it\n");
					summary.push(["egress", "recreate failed: every job refuses pre-spend until it is up (costs no budget, runs nothing)"]);
				} else {
					summary.push(["egress", "replaced the stale pi-dispatch-egress-proxy with the shipped one"]);
				}
			} else {
				out(judged.outOfDate ? `skipped: it runs until its next restart, which exits on the missing include (\`docker ${EGRESS_RM_ARGS.join(" ")}\`, then \`pi-dispatch up\`)\n` : `skipped: until it is replaced, jobs use a proxy whose policy is not this deployment's (\`docker ${EGRESS_RM_ARGS.join(" ")}\`, then \`pi-dispatch up\`)\n`);
				summary.push(["egress", judged.outOfDate ? "out-of-date proxy left as it is (declined): its next restart exits on the missing include" : "stale proxy left as it is (declined): its policy is not this deployment's"]);
			}
		} else if (missingFile) {
			out(`\n✗ the egress policy is on but ${missingSaid}, so no proxy is started without it\n`);
			// `init` writes what is missing and never changes what is there, so it is named only for a missing path.
			summary.push(["egress", `skipped: ${noFile}; ${initFixes(folderProblem) ? "run `pi-dispatch init` here (or `up` from the deployment folder)" : "fix it as said above"}, then \`up\` again`]);
		} else if (state?.status === "restarting") {
			// A crash loop: the restart policy is already starting it, and its squid keeps exiting. Nothing to start.
			out(`\n✗ ${DEFAULT_EGRESS_PROXY} is restarting: its squid keeps exiting and its restart policy keeps bringing it back. \`docker logs ${DEFAULT_EGRESS_PROXY}\` says why; meanwhile each job is retried once, then failed\n`);
			summary.push(["egress", "proxy crash-looping: see `docker logs pi-dispatch-egress-proxy`"]);
		} else if (state) {
			// Current, and stopped or paused. `docker run --name` would fail on the name conflict, so the SAME container is
			// offered back: `unpause` for a paused one, else `start`, which is what `docker compose --profile egress up -d`
			// does for a stopped container whose configuration is unchanged. It destroys nothing, and a compose-created
			// container stays compose's.
			const args = state.status === "paused" ? EGRESS_UNPAUSE_ARGS : EGRESS_START_ARGS;
			if (await consent(`The egress policy is on (PI_EGRESS=0 opts out) and the allowlist proxy exists but is ${state.status}. up would ${args[0]} that same container (as deploy/docker-compose.yml --profile egress up -d does):`, [`docker ${args.join(" ")}`], { yes, out, prompt })) {
				if ((await runStreamed(spawn, "docker", args, out)) !== 0) {
					out(`✗ could not ${args[0]} the egress proxy; \`docker ${EGRESS_RM_ARGS.join(" ")}\` and re-run \`pi-dispatch up\` recreates it. Continuing; doctor below will re-check it\n`);
					summary.push(["egress", `${args[0]} of the ${state.status} proxy failed; every job refuses pre-spend until it is up (costs no budget, runs nothing)`]);
				} else {
					summary.push(["egress", `${args[0] === "unpause" ? "unpaused" : "started"} the ${state.status} pi-dispatch-egress-proxy`]);
				}
			} else {
				out(`skipped: ${args[0]} it later with \`docker ${args.join(" ")}\`\n`);
				summary.push(["egress", "skipped (declined): every job is refused pre-spend until the proxy is up (PI_EGRESS=0 opts out)"]);
			}
		} else if (
			await consent("The egress policy is on (PI_EGRESS=0 opts out) but the allowlist proxy is not running. up would start it (same semantics as deploy/docker-compose.yml --profile egress):", [...(await egressNetworkLines(spawn, network)), `docker ${quoteArgs(EGRESS_RUN_ARGS)}`], { yes, out, prompt })
		) {
			// The network's create is not checked: one made between the ask and here is not a failure. The proxy is what
			// matters and it is checked.
			await ensureEgressNetwork(spawn, out, network);
			if ((await runStreamed(spawn, "docker", EGRESS_RUN_ARGS, out)) !== 0) {
				out("✗ could not start the egress proxy — continuing; doctor below will re-check it\n");
				summary.push(["egress", "start failed — every job refuses pre-spend until it is up (costs no budget, runs nothing)"]);
			} else {
				summary.push(["egress", "started pi-dispatch-egress-proxy on pi-dispatch-egress-out"]);
			}
		} else {
			out(`skipped: ${composeHere(cwd, fs) ? `start it later with \`${composeCommandFor(cwd, fs, ["--profile", "egress", "up", "-d"])}\`` : "start it later by running `pi-dispatch up` again and accepting"}\n`);
			summary.push(["egress", "skipped (declined) — every job is refused pre-spend until the proxy is up (PI_EGRESS=0 opts out)"]);
		}
	}

	// (e3) the podman venue's stack: Valkey and, while the policy is armed, the proxy, as Quadlet units through the SAME
	// installer `pi-dispatch service install` uses (issue #430). After init for the reason (e2) gives: the proxy mounts
	// the allowlist init scaffolds.
	if (podmanReady) {
		const stackState = { valkeyRefused: false };
		await podmanStackStep({ egress: !later.has("proxy"), env: venueEnv, valkeyKeys: valkeyKeys.env, state: stackState, venues, spawn, out, yes, prompt, summary, fs, probeTcp, lookup, interfaces, runSync, cwd, home, user: userName(), euid, newPassword, platform, templatesDir, readTemplate, mkdir, realpath });
		valkeyRefused = stackState.valkeyRefused;
	}
	// (e4) an openshell venue on podman with no `local` or `podman` venue (issue #707): its Valkey alone, through the same
	// Quadlet installer, and no egress proxy or keeper (`egress: false`), since the gateway's policy is the venue's egress.
	if (openshellReady && openshell.valkeyEngine === "podman" && platform !== "linux") {
		// Quadlet is systemd's, so off Linux there is no unit to install it as: said, never a silent skip.
		out(`\n⚠ PI_OPENSHELL_ENGINE=podman and no local or podman venue: this deployment's Valkey would run on Podman as a Quadlet unit, which is Linux only. Run a Valkey yourself where VALKEY_URL points\n`);
		summary.push(["valkey", "not added: Valkey on Podman is a Quadlet unit, Linux only; run one yourself where VALKEY_URL points"]);
	} else if (openshellReady && openshell.valkeyEngine === "podman") {
		const stackState = { valkeyRefused: false };
		await podmanStackStep({ env: venueEnv, valkeyKeys: valkeyKeys.env, state: stackState, venues, spawn, out, yes, prompt, summary, fs, probeTcp, lookup, interfaces, runSync, cwd, home, user: userName(), euid, newPassword, platform, templatesDir, readTemplate, mkdir, realpath, egress: false });
		valkeyRefused = stackState.valkeyRefused;
	}

	// (f) doctor — always, verbatim: up converges what it can, doctor is the judge of what remains
	// (provider key, forge env, overlay …), and its verdict is up's exit code.
	if (!later.has("doctor")) out("\ndoctor:\n");
	runDoctorFn ??= (await import("./doctor.mjs")).runDoctor;
	// Layered, per the note at step (e1): the lines just written configure the service and not this
	// process, so an unlayered call would warn about exactly what `up` had converged a moment earlier.
	//
	// `env` WINS, and the filter is what makes that true rather than the spread order. `wrote` holds keys
	// that were empty in the FILE, which is a different question from whether this shell sets them: an
	// operator exporting `PI_SCOPED_LIMITS_FILE=/etc/pi/limits.json` with the key still commented in `.env`
	// would otherwise have doctor read back the file `up` chose instead of the one their worker loads.
	// SETS, not "sets to something usable", and the `.trim()` this dropped was hiding a refused boot from
	// up's own verdict (issue #384). A shell that exports `PI_PAUSE_WINDOWS_FILE=   ` is a shell whose
	// foreground worker reads three spaces, keeps them (`config.mjs` uses `??`, not `||`) and throws at
	// `start.mjs` before it takes a job. Filling that key from `wrote` handed doctor a path the operator
	// does not have set, so doctor judged a deployment nobody is running and `up` exited 0 on one that
	// cannot start. Doctor now names the blank itself, which is the only line that tells the operator what
	// to do about it. For the other two keys `up` writes, this hands doctor the truth rather than a default:
	// `PI_LOGS_DIR=""` does resolve through `||` to what `up` wrote, but `PI_LOGS_DIR="   "` does NOT -- three
	// spaces are truthy, so `config.mjs` keeps them and the worker really does use a directory named three
	// spaces. Filling that key in from `wrote` made doctor judge a deployment the operator is not running,
	// which is the same defect one key over.
	const layered = { ...env };
	for (const [key, value] of Object.entries(wrote)) {
		if (typeof env[key] !== "string") layered[key] = value;
	}
	// The venue keys `.env` supplied (D2), by the same env-wins rule, so doctor judges the venue this pass drove.
	for (const [key, value] of Object.entries(venue.fromFile)) {
		if (typeof env[key] !== "string") layered[key] = value;
	}
	// Published like any doctor run (issue #712): `up` is how most hosts are set up, and its doctor is the first result
	// the console can show.
	const doctorCode = later.has("doctor") ? 0 : await runDoctorFn(layered, { out, publish: true });

	// (g) the summary: what ran, what was skipped, what was already there — then the two commands
	// that actually start work, so "up is green" flows straight into the first job.
	out("\nup: summary\n");
	for (const [name, note] of summary) {
		out(`  ${name.padEnd(21)} ${note}\n`);
	}
	// `up --console` goes on to /setup, whose checklist is the next step, and these bare commands are not on a local install's PATH.
	const nextOut = deps.skipNextSteps ? () => {} : out;
	nextOut(`
Next:
  edit ${envPath}
      set ANTHROPIC_API_KEY (or your provider's key) — already logged into pi? leave it blank
  pi-dispatch worker
      drain the queue (keep it running in its own terminal, or as a service)
  pi-dispatch run ./my-project --task "add type hints to utils.py"
      queue your first job from another terminal
`);
	// A worker run BY HAND reads only its shell, so on the podman venue it needs the list exported; the service reads
	// `.env` itself. Printed only there, so every other deployment's closing text is unchanged.
	if (venues.podmanUsed) {
		nextOut("  (podman venue: a worker started by hand reads only its shell, so export the same PI_BACKENDS there first, or run it as a service with `pi-dispatch service install`, which reads .env)\n");
	}
	// Issue #708: the console as a service, offered only where it could start (an operator token exists): without one,
	// `service install --console` refuses, and a "Next:" line that leads to a refusal is not a next step.
	let consoleReady = false;
	try {
		consoleReady = consoleOperators(cwd) > 0 && !consoleUnitInstalled(cwd);
	} catch {}
	// Issue #1311: `up` starts no service, so the one that keeps the model key out of the jobs is named here.
	const relay = relayOffer(cwd, env);
	// The OpenShell line below names the worker's own install, which brings the relay.
	if (relay.fits && (relay.worker || !openshell.used)) {
		nextOut(`  pi-dispatch service install${relay.worker ? " --relay" : ""}\n      ${relay.worker ? "add the model relay" : "keep the worker running as a service, with its model relay"}: jobs then get a token of their own instead of your model key\n`);
	}
	if (consoleReady) nextOut("  pi-dispatch service install --console\n      keep the operator console running as a service (open it with /dispatch console)\n");
	// Issue #707: the openshell venues' own next step, said only where one is blessed.
	if (openshell.used) {
		nextOut(`  pi-dispatch service install\n      the worker as a ${platform === "darwin" ? "LaunchAgent (the gateway runs in this login session: `brew services start openshell`, the service of OpenShell's release formula, keeps it there)" : `user service that pulls in the gateway's own unit (${OPENSHELL_GATEWAY_UNIT})`}${relay.fits && !relay.worker ? ", with the model relay for its Docker and Podman jobs" : ""}; then \`pi-dispatch doctor\` reads the gateway, its engine and the image back. A worker started by hand reads only its shell, so export the same PI_BACKENDS (and PI_OPENSHELL_ENGINE) there first\n`);
	}
	// Issue #464: a Valkey this pass refused (another account's, or one no one could name) is a failed `up` whatever doctor
	// says: a worker started now would take that queue's jobs, and an exit 0 read by a script or the wizard says ready.
	if (valkeyRefused) {
		// Worded per reason (gate round 2): an owner refusal and a URL the Quadlet Valkey cannot serve are different faults.
		out(
			valkeyRefused === "owner"
				? "\nup: the Valkey VALKEY_URL reaches is not this account's (above); give this account its own port, or opt in with PI_VALKEY_SHARED=1 in .env, then re-run `pi-dispatch up`.\n"
				: valkeyRefused === "password"
					? `\nup: ${VALKEY_PASSWORD_KEY} in .env cannot be handed to Valkey (above); fix it, then re-run \`pi-dispatch up\`.\n`
					: valkeyRefused === "compose"
						? "\nup: compose could not start this folder's Valkey (above); free the port it names, then re-run `pi-dispatch up`.\n"
						: valkeyRefused === "marker"
							? `\nup: the Valkey up started could not be asked whose queue it holds (${OWNER_MARKER_KEY}, above); check it answers, then re-run \`pi-dispatch up\`.\n`
							: valkeyRefused === "volume"
							? "\nup: the Valkey container or volume named above is not this deployment's (or not attributed to it), and up never stops, removes, reuses or starts beside one; take the way out it names, then re-run `pi-dispatch up`.\n"
							: "\nup: VALKEY_URL cannot be served as it is written (above); fix it in .env, then re-run `pi-dispatch up`.\n",
		);
		return doctorCode !== 0 ? doctorCode : 1;
	}
	// Issue #707: an openshell gateway this pass could not make usable is a failed `up` whatever doctor says, as a refused
	// Valkey is: said above, and named in the summary.
	if (openshellFailed) {
		out("\nup: the openshell venue is not usable yet (above); fix it, then re-run `pi-dispatch up`.\n");
		return doctorCode !== 0 ? doctorCode : 1;
	}
	return doctorCode;
}

/**
 * The podman venue's gate: the same `podman info` read and the same ordered job-user rule the worker boots with
 * (`decidePodmanJobUser`), so `up` cannot pass a host the worker then refuses, or refuse one it would run. Printed in
 * the worker's own refusal words.
 */
async function podmanGate({ readPodmanInfo, platform, euid, egid, out }) {
	let read;
	try {
		read = await readPodmanInfo();
	} catch {
		read = { answered: false, reason: "spawn-failed", transient: true };
	}
	const decision = decidePodmanJobUser({ platform, euid, egid, read });
	if (decision.mode === "worker") {
		out(`✓ rootless Podman answering (podman jobs run as ${decision.user}, with --userns=keep-id)\n`);
		return { ok: true };
	}
	// The worker's boot-refusing causes stop `up` in the worker's own words. `up` is DELIBERATELY STRICTER than the
	// worker on the rest (round 2, E7, which reverses round 1's D7): a podman info that timed out or that nothing could
	// read is a per-job retry at the worker, but `up` is about to install units and run podman commands that have no
	// timeout of their own, for a Podman it could not see. A wedged podman would hang the pass, and a REMOTE podman
	// whose info merely timed out would get local Quadlet units. So only an answered, usable info continues.
	if (decision.mode === "unmappable" && PODMAN_BOOT_REFUSING_CAUSES.has(decision.cause)) {
		const why = podmanJobUserRefusal(decision);
		out(`✗ podman venue not usable here\n    → ${why}\n`);
		return { ok: false, why };
	}
	const why = `${decision.mode === "unmappable" ? podmanJobUserRefusal(decision) : `podman info did not answer (${decision.reason}).`} up stops here although the worker would only retry this per job: it will not install units for a Podman it could not see. Check that \`podman info --format json\` answers as this account, then re-run.`;
	out(`✗ podman venue not answering\n    → ${why}\n`);
	return { ok: false, why };
}

/** The venues this pass sets up, in words, for the banner (issue #707): never "not docker means podman". */
function venueWords(venues, openshell) {
	const parts = [];
	if (venues.localUsed) parts.push("the docker venue (local)");
	if (venues.podmanUsed) parts.push("the podman venue");
	const modes = [venues.openshellCopyUsed ? "openshell" : null, venues.openshellBindUsed ? "openshell-bind" : null].filter(Boolean).join(" and ");
	parts.push(`${modes} on ${openshell.engine}`);
	return parts.length > 1 ? `${parts.slice(0, -1).join(", ")} and ${parts.at(-1)}` : parts[0];
}

/** The tools whose actions this pass may ask about, for the banner (issue #707). */
function toolWords(venues, openshell, platform) {
	const tools = new Set();
	if (venues.localUsed || openshell.engine === "docker") tools.add("docker");
	if (venues.podmanUsed || openshell.engine === "podman") tools.add("podman");
	tools.add("openshell");
	if (platform === "darwin") tools.add("brew");
	else tools.add("systemctl");
	const list = [...tools];
	return list.length > 1 ? `${list.slice(0, -1).join(", ")} and ${list.at(-1)}` : list[0];
}

/**
 * The openshell venues' gate (issue #707): the engine, the CLI and the gateway, judged as the worker's boot judges them
 * (`openshellBootVersions`, the CLI and the gateway at `OPENSHELL_TESTED_VERSION`; `judgeGatewayStatus`, connected and on
 * this host). Read-only unless the operator accepts one of two offers, each shown and asked like every other step
 * (`--yes` accepts): START a gateway that is installed and does not answer (its user unit on Linux, Homebrew's service
 * on macOS), then wait a bounded time for it; and REGISTER a gateway that answers on loopback while the CLI has none,
 * which is exactly what the conformance lane runs. Never an install: no CLI, or another release, is the pinned
 * release's URL and a refusal, since an installer is the operator's to choose. Never an edit of the gateway's config:
 * bind mode's settings are printed. `{ ok }` or `{ ok: false, why }`, the reason said above it with its fix.
 *
 * Every spawn goes through `spawn`, the pass's one seam, so `openshellBootVersions` is handed an `exec` over it rather
 * than its own `execFile`.
 */
async function openshellGatewayStep({ openshell, venues, spawn, out, yes, prompt, platform, probeTcp, sleep, now = Date.now, waitMs = 30_000, readTimeoutMs = 15_000 }) {
	const refuse = (label, fix, why = label) => {
		out(`✗ ${label}\n    → ${fix}\n`);
		return { ok: false, why };
	};
	if (openshell.engineError) return refuse(`openshell venue: ${openshell.engineError}`, "set PI_OPENSHELL_ENGINE in .env to docker or podman (unset is docker), the engine the gateway's compute driver runs on");
	if (platform === "win32") return refuse("openshell venue not usable here", OPENSHELL_NO_WINDOWS, "OpenShell ships no Windows gateway");
	// The worker's own boot refusal (`openshellFrom`), said here before anything is offered for a venue that cannot boot.
	if (venues.openshellBindUsed && openshell.engine === "podman") return refuse("openshell-bind with PI_OPENSHELL_ENGINE=podman: the worker refuses this at boot", "bind mode was measured on OpenShell's Docker driver only, and a rootless Podman maps the sandbox's uid away from the worker's: set PI_OPENSHELL_ENGINE=docker, or run the copy venue (openshell)", "openshell-bind runs on the docker engine only");
	const install = `install OpenShell ${OPENSHELL_TESTED_VERSION} (${OPENSHELL_RELEASE_URL}), the release this venue was measured on; up installs nothing, so the installer is yours to run`;
	// The engine first, where no venue's own gate below asks it: the gateway's sandboxes and (without another venue) the
	// queue run on it, so with it down every offer below would only collect consent for failures.
	const engine = openshell.engine;
	if (!(engine === "docker" && venues.localUsed) && !(engine === "podman" && venues.podmanUsed)) {
		// Bounded like every read here (review round 2 of #715): a wedged daemon answers nothing, and `up` says so.
		const probed = await runCmdQuery(spawn, engine, ["version"], { timeoutMs: readTimeoutMs });
		if (probed.timedOut) return refuse(`${engine} did not answer \`${engine} version\` within ${Math.round(readTimeoutMs / 1000)} s (PI_OPENSHELL_ENGINE=${engine}, the gateway's engine)`, `check that ${engine} answers as this account, then re-run \`pi-dispatch up\``);
		const code = probed.code;
		if (code !== 0) return refuse(code === null ? `${engine} not found (PI_OPENSHELL_ENGINE=${engine}, the gateway's engine)` : `${engine} not responding (PI_OPENSHELL_ENGINE=${engine}, the gateway's engine)`, code === null ? `install ${engine}: \`${engine}\` was not found on PATH` : `start ${engine} (\`${engine} version\` did not answer)`);
		out(`✓ ${engine} answering (the openshell gateway's engine)\n`);
	}
	const gw = openshell.gateway ? ["--gateway", openshell.gateway] : [];
	// Every read of the CLI is bounded (review round 1 of #715): a gateway that accepts the connection and never finishes its
	// TLS handshake would otherwise hold `up` at a status read forever, before it printed what it was waiting for.
	const ask = (args) => runCmdQuery(spawn, "openshell", [...gw, ...args], { timeoutMs: readTimeoutMs });
	const cli = await ask(["--version"]);
	const cliVersion = cli.code === 0 ? (/openshell (\S+)/.exec(cli.stdout)?.[1] ?? null) : null;
	if (cliVersion === null) return refuse("OpenShell CLI not found (`openshell --version` did not answer)", install, "the openshell CLI is not installed");
	if (cliVersion !== OPENSHELL_TESTED_VERSION) return refuse(`OpenShell CLI ${cliVersion} is not the tested release (${OPENSHELL_TESTED_VERSION})`, `${install}: the venue drives interfaces OpenShell marks experimental, so another release is untested`, `the openshell CLI is ${cliVersion}, not ${OPENSHELL_TESTED_VERSION}`);
	out(`✓ OpenShell CLI ${cliVersion}, the tested release\n`);
	// `status -o json` exits 0 with the gateway down (measured), so its own `status` decides; `server` is null where the
	// CLI has no gateway registered (or none active) to ask.
	const readStatus = async (timeoutMs = readTimeoutMs) => {
		const r = await runCmdQuery(spawn, "openshell", [...gw, "status", "-o", "json"], { timeoutMs });
		let doc = null;
		try {
			doc = JSON.parse(r.stdout);
		} catch {}
		return judgeGatewayStatus(doc);
	};
	const portAnswers = () => probeTcp(OPENSHELL_LOCAL_GATEWAY_HOST, OPENSHELL_LOCAL_GATEWAY_PORT);
	let status = await readStatus();
	if (!status.connected && !(await portAnswers())) {
		const start = platform === "darwin" ? ["brew", ["services", "start", "openshell"]] : ["systemctl", ["--user", "start", OPENSHELL_GATEWAY_UNIT.replace(/\.service$/, "")]];
		const shown = `${start[0]} ${start[1].join(" ")}`;
		// Offered only where there is something to start (review round 1 of #715), asked read-only first: on Linux the user
		// unit OpenShell's deb and rpm ship, on macOS a Homebrew service, which only NVIDIA's release formula defines
		// (homebrew-core's `openshell` has no `service do` block). Without one the offer would be a command that fails.
		const probe = platform === "darwin" ? ["brew", ["services", "info", "openshell"]] : ["systemctl", ["--user", "cat", OPENSHELL_GATEWAY_UNIT]];
		const there = await runCmdQuery(spawn, probe[0], probe[1], { timeoutMs: readTimeoutMs });
		// No user manager to ask (a `su`/`sudo -u` shell, no XDG_RUNTIME_DIR) is not "no unit" (review round 2 of #715).
		if (platform !== "darwin" && there.code !== 0 && /Failed to connect to (the )?bus|\$DBUS_SESSION_BUS_ADDRESS|XDG_RUNTIME_DIR/i.test(`${there.stderr} ${there.stdout}`)) {
			return refuse("the OpenShell gateway is not answering, and this shell reaches no user manager to ask for its unit (`systemctl --user` could not connect to the bus)", "run `pi-dispatch up` from a login of the account that runs the gateway (or with its XDG_RUNTIME_DIR set: `sudo machinectl shell <account>@` gives one), then re-run it", "no user manager reachable from this shell");
		}
		if (there.code !== 0) {
			return refuse(
				platform === "darwin" ? "the OpenShell gateway is not answering, and Homebrew has no openshell service to start (`brew services info openshell` failed)" : `the OpenShell gateway is not answering, and this user manager has no ${OPENSHELL_GATEWAY_UNIT} to start (\`systemctl --user cat ${OPENSHELL_GATEWAY_UNIT}\` failed)`,
				platform === "darwin" ? `install the release formula, which defines the service (\`${OPENSHELL_BREW_INSTALL}\`; homebrew-core's openshell formula has none), or start the gateway yourself, then re-run \`pi-dispatch up\`` : `install OpenShell's deb or rpm (${OPENSHELL_RELEASE_URL}), which ships that user unit, or start the gateway yourself, then re-run \`pi-dispatch up\``,
				"no OpenShell gateway service to start",
			);
		}
		const accepted = await consent(`The OpenShell gateway is not answering (nothing listens on ${OPENSHELL_LOCAL_GATEWAY_HOST}:${OPENSHELL_LOCAL_GATEWAY_PORT}). up would start it${platform === "darwin" ? " (the Homebrew service OpenShell's release formula defines)" : " (the user unit OpenShell's package ships)"}:`, [shown], { yes, out, prompt });
		if (!accepted) return refuse("the OpenShell gateway is not running (declined the start)", `start it with \`${shown}\`, then re-run \`pi-dispatch up\``);
		const code = await runStreamed(spawn, start[0], start[1], out);
		if (code !== 0) return refuse(`\`${shown}\` failed (${code === null ? `${start[0]} not found` : `exit ${code}`})`, platform === "darwin" ? "`brew services info openshell` says why" : `\`systemctl --user status ${OPENSHELL_GATEWAY_UNIT}\` says why`, "the OpenShell gateway could not be started");
		// Bounded: a registered gateway is waited for until it reads connected; an unregistered one until its port answers,
		// since the CLI cannot ask it anything before it is registered. By a wall-clock deadline (review round 2 of #715),
		// each read capped by the time left, as well as by a count of one-second polls.
		const steps = Math.max(1, Math.ceil(waitMs / 1000));
		const deadline = now() + waitMs;
		let answered = false;
		for (let i = 0; i < steps && !answered && (i === 0 || now() < deadline); i++) {
			status = await readStatus(Math.max(1, Math.min(readTimeoutMs, deadline - now())));
			answered = status.connected || (status.server === null && (await portAnswers()));
			if (!answered) await sleep(1000);
		}
		if (!answered) return refuse(`the OpenShell gateway was started and did not answer within ${Math.round(waitMs / 1000)} s`, platform === "darwin" ? "`brew services info openshell` and the gateway's log say why" : `\`journalctl --user -u ${OPENSHELL_GATEWAY_UNIT}\` says why`, "the OpenShell gateway did not answer after its start");
		out("✓ the OpenShell gateway answers\n");
	}
	if (!status.connected) {
		// It answers, and the CLI does not reach it. Registered elsewhere (a `server` the CLI names): never re-registered
		// over, since that registration is the operator's. None registered: the one offer is the conformance lane's own.
		if (status.server !== null) return refuse(`the openshell CLI's gateway (${status.server}) does not answer as connected, while something listens on ${OPENSHELL_LOCAL_GATEWAY_HOST}:${OPENSHELL_LOCAL_GATEWAY_PORT}`, `\`openshell ${[...gw, "status"].join(" ")}\` says why; \`openshell gateway list\` shows the registrations (up never re-registers over one)`, "the openshell CLI's gateway does not answer");
		const name = openshell.gateway ?? OPENSHELL_DEFAULT_GATEWAY_NAME;
		const add = ["gateway", "add", OPENSHELL_LOCAL_GATEWAY_URL, "--local", "--name", name];
		const shown = `openshell ${add.join(" ")}`;
		// Offered ONLY where the CLI provably has no gateway registered at all (review round 1 of #715), read-only and
		// without `--gateway`: what 0.1.4's `gateway add` does beside an existing registration, or over one of the same
		// name, is not measured, so any registration, or a list this cannot read, gets the command as a fix instead.
		const registered = registrationCount(await runCmdQuery(spawn, "openshell", ["gateway", "list", "-o", "json"], { timeoutMs: readTimeoutMs }));
		if (registered !== 0) {
			return refuse(
				registered === null ? `the OpenShell gateway answers on ${OPENSHELL_LOCAL_GATEWAY_HOST}:${OPENSHELL_LOCAL_GATEWAY_PORT}, and whether the openshell CLI has a gateway registered could not be read (\`openshell gateway list -o json\`)` : `the OpenShell gateway answers on ${OPENSHELL_LOCAL_GATEWAY_HOST}:${OPENSHELL_LOCAL_GATEWAY_PORT}, and the openshell CLI has ${registered} gateway${registered === 1 ? "" : "s"} registered, none of which it reads connected${openshell.gateway ? ` as ${openshell.gateway} (PI_OPENSHELL_GATEWAY)` : ""}`,
				`\`openshell gateway list\` shows the registrations; up never registers beside one. Register this gateway yourself if it is the one (\`${shown}\`)${openshell.gateway ? "" : `, and set PI_OPENSHELL_GATEWAY=${name} in .env unless it becomes the CLI's active gateway`}, then re-run \`pi-dispatch up\``,
				"the gateway is not registered as the one the worker addresses",
			);
		}
		const accepted = await consent(`The OpenShell gateway answers on ${OPENSHELL_LOCAL_GATEWAY_HOST}:${OPENSHELL_LOCAL_GATEWAY_PORT}, and the openshell CLI has no gateway registered. up would register it, on loopback, as ${name}${openshell.gateway ? ", the name PI_OPENSHELL_GATEWAY gives" : ""}:`, [shown], { yes, out, prompt });
		if (!accepted) return refuse("the OpenShell gateway is not registered (declined the registration)", `register it with \`${shown}\`, then re-run \`pi-dispatch up\``);
		const code = await runStreamed(spawn, "openshell", add, out);
		if (code !== 0) return refuse(`\`${shown}\` failed (exit ${code})`, "its own output above says why", "the gateway registration failed");
		status = await readStatus();
		if (!status.connected) return refuse(`the gateway was registered as ${name}, and \`openshell status\` still does not read it connected`, `\`openshell ${[...gw, "status"].join(" ")}\` says why${openshell.gateway ? "" : "; if another gateway is the CLI's active one, set PI_OPENSHELL_GATEWAY=" + name + " in .env"}`, "the registered gateway does not answer");
	}
	if (!status.local) return refuse(`the openshell CLI's gateway (${status.server ?? "of unknown address"}) is not on this host`, "the venue holds the job's credentials in its gateway, so it runs only on one this deployment runs itself (CONST-VENUE-EGRESS-LAYER): register the local gateway on loopback", "the gateway is not on this host");
	// The worker's own boot judgement, over this pass's spawn seam, so `up` passes no host the worker then refuses.
	const { openshellBootVersions } = await import("./backend-openshell.mjs");
	const exec = async (bin, args) => {
		const r = await runCmdQuery(spawn, bin, args, { timeoutMs: readTimeoutMs });
		if (r.code !== 0) throw Object.assign(new Error(`${bin} exited ${r.code}`), r);
		return r;
	};
	const boot = await openshellBootVersions({ gateway: openshell.gateway, exec });
	if (boot.refusal) return refuse("the openshell venue would be refused at the worker's boot", boot.refusal, boot.refusal);
	if (boot.gatewayDown) return refuse("the OpenShell gateway stopped answering", "`openshell status` says why; re-run `pi-dispatch up`", "the gateway stopped answering");
	out(`✓ OpenShell gateway ${status.version}, the tested release, on this host (${status.server})\n`);
	if (venues.openshellBindUsed) {
		// Printed, never written: the gateway's config is the operator's, and doctor below asks the gateway whether it admits them.
		out(`⚠ openshell-bind: the gateway must admit bind mounts, and up never edits its configuration. It needs, in ${GATEWAY_TOML_WHERE}, then a restart of the gateway:\n${gatewayTomlFor(engine).replace(/^/gm, "    ").replace(/ +$/gm, "")}doctor below asks the gateway whether it does\n`);
	}
	return { ok: true };
}

/**
 * How many gateways `openshell gateway list -o json` names (an array, or an object holding one under `gateways`), or null
 * when it did not answer or answered in a shape this does not read, which the registration offer treats as "not none".
 */
function registrationCount(read) {
	if (read.code !== 0) return null;
	let doc;
	try {
		doc = JSON.parse(read.stdout);
	} catch {
		return null;
	}
	const list = Array.isArray(doc) ? doc : Array.isArray(doc?.gateways) ? doc.gateways : null;
	return list === null ? null : list.length;
}

/**
 * What the job image declares, read from the gateway's engine as doctor reads it (issue #707): `sandboxLayout` is copy
 * mode's requirement (its runner finds the job under /sandbox), `transcriptStderr` its live transcript. Bind mode reads
 * the `mounts` layout and tails the host's session file, so for it only the image's presence is said. Issue #1040: the
 * read is bounded at `timeoutMs`, and `{ unanswered }` comes back when the engine did not answer it (`runUp` decides).
 */
async function openshellImageCapsStep({ engine, venues, jobImage, spawn, out, summary, timeoutMs }) {
	if (jobImage.skip) return;
	const image = jobImage.image;
	const args = ["image", "inspect", "--format", '{{index .Config.Labels "dev.pi-dispatch.capabilities"}}', image];
	const read = await runCmdQuery(spawn, engine, args, { timeoutMs });
	if (read.timedOut) return imageReadUnanswered(out, engine, args, timeoutMs);
	if (read.code !== 0) {
		out(`✗ the job image (${image}) is not in ${engine}'s store, the store the OpenShell gateway runs sandboxes from\n`);
		summary.push(["openshell image", `${image} NOT in ${engine}'s store: pull or build it there`]);
		return;
	}
	if (!venues.openshellCopyUsed) {
		out(`✓ the job image (${image}) is in ${engine}'s store, the gateway's\n`);
		summary.push(["openshell image", `${image} in ${engine}'s store`]);
		return;
	}
	const caps = read.stdout.trim().split(",").map((c) => c.trim());
	if (!caps.includes("sandboxLayout")) {
		out(`✗ the job image (${image}) does not declare sandboxLayout, which the openshell venue needs\n    → use a job image built after issue #683 (ghcr.io/edgehero/pi-job:latest, or rebuild yours FROM it): its runner finds the job under /sandbox and carries pi-landlock\n`);
		summary.push(["openshell image", `${image} lacks sandboxLayout: every openshell job is refused before spend`]);
		return;
	}
	if (!caps.includes("transcriptStderr")) {
		out(`⚠ the job image (${image}) declares sandboxLayout and not transcriptStderr: openshell jobs run, with no live transcript\n`);
		summary.push(["openshell image", `${image} declares sandboxLayout (no transcriptStderr: no live transcript)`]);
		return;
	}
	out(`✓ the job image (${image}) declares sandboxLayout and transcriptStderr (in ${engine}'s store, the gateway's)\n`);
	summary.push(["openshell image", `${image} declares sandboxLayout and transcriptStderr`]);
}

/**
 * An image read that overran its bound (issue #1040), said in the `docker version` gate's words with the command, so the
 * operator sees which call the engine left unanswered. Returns `{ unanswered }`, the same in a sentence for the summary;
 * `runUp` decides whether the pass stops. The engine may still finish the read after its CLI is killed, which changes
 * nothing: it only reads.
 */
function imageReadUnanswered(out, bin, args, timeoutMs) {
	const command = `${bin} ${quoteArgs(args)}`;
	const secs = Math.round(timeoutMs / 1000);
	out(`✗ ${bin === "docker" ? "Docker daemon" : bin} not answering\n    → \`${command}\` did not finish within ${secs} s: check that ${bin === "docker" ? "the daemon answers" : `${bin} answers as this account`}, then re-run\n`);
	return { unanswered: `${bin} did not answer \`${command}\` within ${secs} s` };
}

/** The closing line of a pass that stops at an engine that did not answer (issue #1040), and `up`'s exit code for it. */
function cannotContinue(out, bin) {
	out(`\nup: cannot continue without ${bin === "docker" ? "Docker" : bin}: fix the above, then re-run \`pi-dispatch up\`.\n`);
	return 1;
}

/**
 * The default job image into docker's store (step b), shared by the `local` venue and an openshell venue on docker (issue
 * #707). The presence read is bounded at `timeoutMs` (issue #1040), and `{ unanswered }` comes back when docker did not
 * answer it.
 */
async function dockerImageStep({ jobImage, spawn, out, yes, prompt, summary, timeoutMs, recorded }) {
	if (jobImage.skip) {
		summary.push(["job image", "not checked: which image the worker runs is unknown (see above)"]);
		return;
	}
	if (!jobImage.isDefault) return overrideImageStep({ bin: "docker", jobImage, spawn, out, yes, prompt, summary, timeoutMs, recorded });
	const presenceArgs = ["image", "inspect", LOCAL_IMAGE];
	const presence = await runCmdQuery(spawn, "docker", presenceArgs, { timeoutMs });
	if (presence.timedOut) return imageReadUnanswered(out, "docker", presenceArgs, timeoutMs);
	if (presence.code === 0) {
		out(`✓ Job image present (${LOCAL_IMAGE})\n`);
		summary.push(["job image", `already present (${LOCAL_IMAGE})`]);
	} else {
		const accepted = await consent(
			`The default job image (${LOCAL_IMAGE}) is not on this host. up would run:`,
			[`docker ${PULL_ARGS.join(" ")}`, `docker ${TAG_ARGS.join(" ")}`],
			{ yes, out, prompt },
		);
		if (!accepted) {
			out("skipped — pull it later with the two commands above (or build image/Dockerfile yourself)\n");
			summary.push(["job image", "skipped (declined) — jobs run with --pull=never, so nothing fetches it later"]);
		} else if (await runStreamed(spawn, "docker", PULL_ARGS, out) !== 0) {
			out("✗ docker pull failed — continuing; doctor below will re-check the image\n");
			summary.push(["job image", "pull FAILED — re-run `pi-dispatch up`, or pull by hand"]);
		} else if (await runStreamed(spawn, "docker", TAG_ARGS, out) !== 0) {
			out("✗ docker tag failed — continuing; doctor below will re-check the image\n");
			summary.push(["job image", `pulled, but tagging as ${LOCAL_IMAGE} FAILED — re-run the tag command by hand`]);
		} else {
			await recorded(UPSTREAM_IMAGE);
			out(`✓ pulled and tagged ${LOCAL_IMAGE}\n`);
			summary.push(["job image", `pulled ${UPSTREAM_IMAGE} and tagged it ${LOCAL_IMAGE}`]);
		}
	}
}

/**
 * The job image the worker will run as its deployment default (issue #523), as `up` must judge it:
 * `{ image, isDefault, from, skip }`. The worker's own rule (`jobImageFrom`: `PI_JOB_IMAGE || "pi-job:latest"`, then
 * the one image rule), over the value the service reads (`resolveServiceEnv`, doctor's resolver): this shell's where
 * it sets the key, else the deployment `.env`'s, read with the service's own loader. Where `up` cannot tell which image
 * that is (the shell and the file disagree, the file's line or the file itself is one the loader reads differently,
 * or the worker refuses the value at boot), `skip` says why and nothing is checked or pulled: a guess here is exactly
 * the 3 GB pull of an image the worker never runs that this exists to stop. Doctor, below, names each of those cases.
 */
export function deploymentJobImage({ env, fs, envPath, platform }) {
	let file = null;
	let unreadable = false;
	if (fs.existsSync(envPath)) {
		try {
			// Bytes, as the service's loader meets them (`serviceEnvFileOf` judges what systemd refuses to load).
			file = serviceEnvFileOf(fs.readFileSync(envPath), envPath, serviceEnvLoader(platform));
		} catch {
			// Unreadable is not unset: the service may well read a PI_JOB_IMAGE this account cannot.
			unreadable = true;
			if (typeof env.PI_JOB_IMAGE !== "string") return { skip: `${envPath} could not be read, so up cannot tell which job image the worker runs (PI_JOB_IMAGE): it checks and pulls none` };
		}
	}
	// A file the service's loader reads differently somewhere, which spells the key, gives no value (round 2): where this
	// shell sets the key `resolveServiceEnv` records nothing for it, so the shell's value was credited to `.env` and a
	// different value on a line after the hazard went unseen. Cannot tell, whoever sets it.
	if (file?.hazard && file.text.includes("PI_JOB_IMAGE")) {
		return { skip: `${envPath} has a line in it that the service's loader may read differently from this reader (line ${file.hazard.line}), so up cannot tell which job image the worker runs: it checks and pulls none. Doctor below names the line` };
	}
	const read = resolveServiceEnv({ env, file, keys: ["PI_JOB_IMAGE"] });
	// Compared as the worker READS them (review), as `deploymentVenueEnv` compares the venue keys: an empty value and
	// `pi-job:latest` are both the default, and refusing them sent an operator to reconcile two values that agree.
	const [disagreement] = read.disagreements.filter((d) => jobImageMeaning(d.shell) !== jobImageMeaning(d.file));
	if (disagreement) {
		return { skip: `PI_JOB_IMAGE is ${JSON.stringify(disagreement.shell)} in this shell and ${JSON.stringify(disagreement.file)} in ${envPath}, so up cannot tell which job image the worker runs: it checks and pulls none. Make them agree (the service runs the file's), then re-run` };
	}
	// `hazardSkipped` is answered above, before the resolver, whoever sets the key.
	if (read.unread.length > 0) {
		return { skip: `${envPath} has a line in it that the service's loader may read differently from this reader, so up cannot tell which job image the worker runs: it checks and pulls none. Doctor below names the line` };
	}
	let image;
	try {
		image = jobImageFrom(read.env);
	} catch (err) {
		return { skip: `${err.message}: the worker refuses to boot on it, so up checks and pulls no job image. Fix PI_JOB_IMAGE, then re-run` };
	}
	const shellSet = typeof env.PI_JOB_IMAGE === "string" && env.PI_JOB_IMAGE !== "";
	// The file sets no PI_JOB_IMAGE of its own: there is none, or `resolveServiceEnv` found the key in this shell only.
	const fileLacks = !unreadable && (file === null || read.shellOnly.includes("PI_JOB_IMAGE"));
	const from = shellSet && (fileLacks || unreadable) ? "this shell" : Object.hasOwn(read.fromFile, "PI_JOB_IMAGE") || shellSet ? envPath : null;
	// Said, never silent (review): a worker started by hand from this shell runs this image, an installed service does
	// not, since it reads `.env` (where init writes PI_JOB_IMAGE=pi-job:latest), so the image up readies may not be its.
	const note = shellSet && fileLacks ? `PI_JOB_IMAGE comes from this shell only: a worker started from this shell runs ${image}, but an installed service reads ${envPath}, not this shell (init writes PI_JOB_IMAGE=pi-job:latest there), so put it there if the service should run it` : null;
	return { image, isDefault: image === LOCAL_IMAGE, from, note, skip: null };
}

/** What a PI_JOB_IMAGE value means to the worker (`jobImageFrom`), for comparing two spellings of it; a refused value keeps its raw spelling. */
function jobImageMeaning(value) {
	try {
		return `image:${jobImageFrom({ PI_JOB_IMAGE: value })}`;
	} catch {
		return `raw:${value}`;
	}
}

/**
 * The image an overriding PI_JOB_IMAGE names (issue #523), into the store `bin` reads: present is left alone, absent is
 * offered as ONE pull of exactly that name when it names its registry (a short name is never pulled). No tag: the worker runs the name as configured, so `pi-job:latest` means
 * nothing to it, and re-pointing that tag would change what a later unset PI_JOB_IMAGE runs. The name is the operator's
 * own configuration, shown in full before consent, and jobs still run with --pull=never. The presence read (`image
 * inspect` on docker, `image exists` on podman) is bounded at `timeoutMs` (issue #1040), and `{ unanswered }` comes back
 * when it overran.
 */
async function overrideImageStep({ bin, jobImage, spawn, out, yes, prompt, summary, timeoutMs, recorded = async () => {} }) {
	const { image, from } = jobImage;
	const podman = bin === "podman";
	const row = podman ? "podman job image" : "job image";
	const where = podman ? "in this account's Podman store" : "on this host";
	const named = `PI_JOB_IMAGE from ${from}`;
	const pullArgs = ["pull", image];
	const presenceArgs = podman ? ["image", "exists", image] : ["image", "inspect", image];
	const presence = await runCmdQuery(spawn, bin, presenceArgs, { timeoutMs });
	if (presence.timedOut) return imageReadUnanswered(out, bin, presenceArgs, timeoutMs);
	if (presence.code === 0) {
		out(`✓ Job image present ${podman ? "in this account's Podman store " : ""}(${image}, ${named})\n`);
		summary.push([row, `already present (${image})`]);
		return;
	}
	// A SHORT name is never pulled (issue #523, review): with no registry host the runtime resolves it on Docker Hub (or
	// podman's search registries), where anyone can publish `pi-job:2.1.0` or `my-job:dev`, and under --yes that would
	// fetch and later run a stranger's image unprompted. Such a name is almost always one built or tagged here, so up
	// says how to provide it and pulls nothing; doctor below still fails on the missing image. A `localhost/` name
	// (round 2) is a locally built one with no registry behind it, so it is never offered as a pull either.
	if (!pullOffered(image)) {
		out(`✗ The job image ${named} names (${image}) is not ${where}, and up does not pull it: ${jobImageFix(bin, image)}\n`);
		summary.push([row, `${image} is not present: not pulled, since ${registryQualified(image) ? "it is a locally built name" : "it names no registry host"} (build or tag it here)`]);
		return;
	}
	const accepted = await consent(`The job image ${named} names (${image}) is not ${where}. up would run:`, [`${bin} ${pullArgs.join(" ")}`], { yes, out, prompt });
	if (!accepted) {
		out("skipped: pull it later with the command above\n");
		summary.push([row, `skipped (declined): ${image} is not present, and jobs run with --pull=never, so nothing fetches it later`]);
	} else if ((await runStreamed(spawn, bin, pullArgs, out)) !== 0) {
		out(`✗ ${bin} pull failed: continuing; doctor below will re-check the image\n`);
		summary.push([row, `pull of ${image} FAILED: re-run \`pi-dispatch up\`, or pull it by hand`]);
	} else {
		await recorded(image);
		out(`✓ pulled ${image}${podman ? " into this account's Podman store" : ""}\n`);
		summary.push([row, `pulled ${image}`]);
	}
}

/**
 * The default job image into this account's Podman store, mirroring the docker step (b) line for line, its presence read
 * bounded at `timeoutMs` too (issue #1040): `{ unanswered }` when podman did not answer it.
 */
async function podmanImageStep({ jobImage, spawn, out, yes, prompt, summary, timeoutMs }) {
	// The same rule as docker's step (issue #523): only the image the worker runs, under its own name when PI_JOB_IMAGE
	// names one. The podman venue reads the same key (`jobImageFrom`), so its store needs exactly that image too.
	if (jobImage.skip) {
		summary.push(["podman job image", "not checked: which image the worker runs is unknown (see above)"]);
		return;
	}
	if (!jobImage.isDefault) return overrideImageStep({ bin: "podman", jobImage, spawn, out, yes, prompt, summary, timeoutMs });
	const presence = await runCmdQuery(spawn, "podman", PODMAN_EXISTS_ARGS, { timeoutMs });
	if (presence.timedOut) return imageReadUnanswered(out, "podman", PODMAN_EXISTS_ARGS, timeoutMs);
	if (presence.code === 0) {
		out(`✓ Job image present in this account's Podman store (${LOCAL_IMAGE})\n`);
		summary.push(["podman job image", `already present (${LOCAL_IMAGE})`]);
		return;
	}
	const accepted = await consent(
		`The default job image (${LOCAL_IMAGE}) is not in this account's Podman store. up would run:`,
		[`podman ${PULL_ARGS.join(" ")}`, `podman ${TAG_ARGS.join(" ")}`],
		{ yes, out, prompt },
	);
	if (!accepted) {
		out("skipped: pull it later with the two commands above\n");
		summary.push(["podman job image", "skipped (declined): jobs run with --pull=never, so nothing fetches it later"]);
	} else if ((await runStreamed(spawn, "podman", PULL_ARGS, out)) !== 0) {
		out("✗ podman pull failed: continuing; doctor below will re-check the image\n");
		summary.push(["podman job image", "pull FAILED: re-run `pi-dispatch up`, or pull by hand"]);
	} else if ((await runStreamed(spawn, "podman", TAG_ARGS, out)) !== 0) {
		out("✗ podman tag failed: continuing; doctor below will re-check the image\n");
		summary.push(["podman job image", `pulled, but tagging as ${LOCAL_IMAGE} FAILED: re-run the tag command by hand`]);
	} else {
		out(`✓ pulled and tagged ${LOCAL_IMAGE} in this account's Podman store\n`);
		summary.push(["podman job image", `pulled ${UPSTREAM_IMAGE} and tagged it ${LOCAL_IMAGE}`]);
	}
}

/**
 * The podman venue's stack step. Decides what is missing the way the docker steps do (a listener on 6379 is left
 * alone, a proxy that exists is left alone), then plans the Quadlet files with `planStack`, shows `plan.actions`, and on
 * consent hands those same objects to `applyStack`: what runs is literally what was shown.
 */
async function podmanStackStep({ env, valkeyKeys = {}, state = {}, venues, spawn, out, yes, prompt, summary, fs, probeTcp, lookup, interfaces, runSync, cwd, home, user, euid, templatesDir, readTemplate, mkdir, realpath, newPassword = newValkeyPassword, platform = "linux", egress = true }) {
	// `egress: false` (issue #707): the openshell venue's Valkey alone, with no proxy and no keeper, whatever PI_EGRESS says.
	const armed = egress ? egressArmedFn(env) : false;
	let includeValkey = false;
	let valkeyPort = DEFAULT_VALKEY_PORT;
	if (!venues.localUsed) {
		// Issue #464: the rule `service install` applies (`decideValkey`), on VALKEY_URL and PI_VALKEY_SHARED as the
		// service reads them (`deploymentValkeyEnv`): every address the URL reaches is judged, and a listener there is taken
		// to be the Valkey only when it is this account's (or shared on purpose, opted in). Anything else is refused,
		// nothing is added for it, and `up` exits non-zero.
		const decided = await decideValkey({
			venues,
			url: valkeyKeys.VALKEY_URL,
			installed: false,
			probeTcp,
			lookup,
			interfaces,
			euid,
			user,
			shared: valkeySharedOn(valkeyKeys[VALKEY_SHARED_KEY]),
			subuids: readSubuidRanges({ user, euid, fs: { readFileSync: (p, enc) => (fs.readFileSync ?? readFileSync)(p, enc) }, run: runSync }),
			fs: { readFileSync: (p, enc) => (fs.readFileSync ?? readFileSync)(p, enc) },
			ownerName: (uid) => passwdNameFrom({ readFileSync: (p, enc) => (fs.readFileSync ?? readFileSync)(p, enc) }, uid),
			envPath: join(cwd, ".env"),
		});
		valkeyPort = decided.port;
		if (decided.error) {
			state.valkeyRefused = "url";
			out(`\n✗ ${decided.error}\n`);
			summary.push(["valkey", `NOT added: ${decided.error}`]);
		} else if (decided.refusal) {
			state.valkeyRefused = "owner";
			out(`\n✗ ${decided.refusal.text}\n`);
			summary.push(["valkey", `NOT added and NOT adopted: ${decided.refusal.short}`]);
		} else if (decided.include) {
			includeValkey = true;
		} else if (decided.remote) {
			out(`\n✓ ${decided.notes[0]}\n`);
			summary.push(["valkey", "VALKEY_URL names another host, nothing added here"]);
		} else {
			// "It is the pi-dispatch-valkey container" only when that container PUBLISHES this port: a container of that name
			// on another port (a second deployment's) says nothing about who answers here.
			const ps = await runCmdQuery(spawn, "podman", ["ps", "--filter", "name=^pi-dispatch-valkey$", "--format", "{{.Names}}|{{.Ports}}"]);
			const ours = ps.code === 0 && ps.stdout.split("\n").some((l) => valkeyContainerPublishes(l, decided.port));
			out(`\n✓ something is listening on ${decided.port}, assuming your Valkey${ours ? " (it is the pi-dispatch-valkey container, published there)" : ""}: ${decided.notes[0] ?? ""}\n`);
			summary.push(["valkey", ours ? `container pi-dispatch-valkey already running on ${decided.port}` : `port ${decided.port} already has a listener, left alone`]);
		}
	}
	// Issue #468: the password the Quadlet Valkey starts with, read from .env NOW (init, earlier in this pass, may have just
	// written the file and a password into it): kept when set, generated when the Valkey this step adds is the
	// deployment's own and it has none, written into .env only once the plan is accepted.
	const envPath = join(cwd, ".env");
	let valkeyPassword = null;
	let pendingPassword = null;
	if (includeValkey) {
		let fileKeys = {};
		let readError = null;
		if (fs.existsSync(envPath)) {
			try {
				const read = readValkeyKeys(fs.readFileSync(envPath), { loader: "systemd", path: envPath });
				if (read.error) readError = read.error;
				else fileKeys = read.keys;
			} catch (err) {
				readError = `${envPath} could not be read (${err?.message ?? err})`;
			}
		}
		const decided = readError ? { error: readError } : valkeyPasswordDecision({ ...valkeyKeys, ...fileKeys }, { envPath });
		if (decided.error) {
			state.valkeyRefused = "password";
			out(`\n✗ ${decided.error}\n`);
			summary.push(["valkey", `NOT added: ${decided.error}`]);
			includeValkey = false;
		} else {
			if (decided.note) out(`\n⚠ ${decided.note}\n`);
			if (decided.generate && fs.existsSync(envPath)) pendingPassword = newPassword();
			else if (decided.generate) out(`\n⚠ no .env here, so the Valkey up adds has no password: run \`pi-dispatch init\` here, then \`pi-dispatch service install --force\`, which gives it one\n`);
			valkeyPassword = decided.password ?? pendingPassword;
		}
	}
	const components = stackComponents({ venues, env, includeValkey, armed, valkeyPort, valkeyListen: valkeyKeys[VALKEY_LISTEN_KEY] || null, valkeyPassword });
	for (const note of components.notes) out(`\n⚠ ${note}\n`);
	// Issue #503: endpoints declared while the account's rules copy predates the include, in the one line up, doctor and
	// egress render share. No copy yet is not that state: the unit's install writes the current rules.
	if (components.proxy && fs.existsSync(proxyConfCopyPath(home)) && !rulesFileIncludes(proxyConfCopyPath(home), fs) && endpointsDeclaredIn({ env, cwd, fs, platform })) {
		out(`\n⚠ ${rulesPredateEndpointsLine("podman")}\n`);
		summary.push(["model endpoints", "unreachable: the podman proxy's rules predate #503; `pi-dispatch service install --force`"]);
	}
	let keeperRestart = false;
	if (components.proxy) {
		// RUNNING, read off the output: `podman inspect` exits 0 for an EXITED container too and prints `false`
		// (measured), so the exit code alone called a stopped hand-started proxy "present" and offered nothing, which is
		// exactly the upgrade this step exists for. A stopped one is offered the unit, under the foreign-container rule.
		// stdout ALONE (round 2, E2): podman's stderr warnings on an ordinary account would otherwise make `true` unequal.
		// `.State.Status` (issue #453): Podman reports a paused container `paused` and one between restarts `stopped`
		// (measured on 4.9.3 and 5.8.1), and only `running` carries a job's traffic.
		const inspect = await runCmdQuery(spawn, "podman", ["inspect", "--format={{.State.Status}}", DEFAULT_EGRESS_PROXY]);
		if (inspect.code === 0 && inspect.stdout.trim() === "running") {
			out(`\n✓ Egress proxy already present under this account's Podman (${DEFAULT_EGRESS_PROXY})\n`);
			summary.push(["egress (podman)", "proxy already present, left untouched"]);
			components.proxy = false;
		} else if (!fs.existsSync(join(cwd, "egress-allowlist.conf")) || pathIsDirectory(fs, join(cwd, "egress-allowlist.conf"))) {
			out(`\n✗ the egress policy is on but egress-allowlist.conf ${pathIsDirectory(fs, join(cwd, "egress-allowlist.conf")) ? "here is a directory, not a file" : "is not here"}, not starting a proxy with no allowlist\n`);
			summary.push(["egress (podman)", "skipped: no egress-allowlist.conf in this folder; run `pi-dispatch init` here, then `up` again"]);
			components.proxy = false;
		} else if (proxyFolderProblem(fs, cwd, { runtime: "podman" })) {
			// Issue #503: the rules include the model endpoints' file, and squid will not start without it. Issue #918: the
			// private endpoints' folder and this account's grant folder, the same way (`proxyFolderProblem`).
			const problem = proxyFolderProblem(fs, cwd, { runtime: "podman" });
			out(`\n✗ the egress policy is on but ${problem.name} ${problem.problem}, and ${problem.why}, so no proxy is started without it\n`);
			summary.push(["egress (podman)", `skipped: ${problem.missing ? `no ${problem.name} in this folder` : `${problem.name} in this folder ${problem.brief}`}; ${initFixes(problem) ? "run `pi-dispatch init` here" : "fix it as said above"}, then \`up\` again`]);
			components.proxy = false;
		}
	}
	if (components.keeper) {
		// The keeper (issue #458) under the proxy's rule: one that HOLDS is left alone, read off stdout as above, by the
		// shared rule (`judgeNetnsKeeper`: running, bridge mode, on its own network; issue #463's gate found a keeper on
		// `--network none` called "already running" here). Anything else is offered the unit, under the foreign-container
		// rule, which is what stops a `--replace` over a container of that name that is not ours. It is offered with the
		// allowlist missing too, since it mounts nothing and a proxy started later needs it just the same.
		const inspect = await runCmdQuery(spawn, "podman", ["inspect", NETNS_KEEPER_FORMAT, NETNS_KEEPER]);
		const keeper = judgeNetnsKeeper({ code: inspect.code, stdout: inspect.stdout });
		if (keeper.holds) {
			out(`\n✓ Rootless network keeper already running under this account's Podman on its own bridge network (${NETNS_KEEPER})\n`);
			summary.push(["netns keeper (podman)", "already running, left untouched"]);
			components.keeper = false;
		} else if (keeper.exists) {
			// There but not holding (paused, running off its bridge, exited): its unit, if the files are ours and unchanged,
			// is RESTARTED, since `start` on a unit that is still active does nothing and "installed and started" would
			// then be said over a keeper still not holding (PR #463 round 2). A container that is not ours stops at the
			// foreign-container rule below, as before.
			out(`\n⚠ ${NETNS_KEEPER} ${keeper.problem}: offering its unit, restarted\n`);
			keeperRestart = true;
		}
	}
	if (!components.valkey && !components.proxy && !components.keeper) return;
	const plan = planStack({ components, templatesDir, deployDir: cwd, home, fs, readTemplate, restartUnits: keeperRestart ? [QUADLET_FILES.keeper.unit] : [] });
	if (plan.error) {
		out(`\n✗ ${plan.error}\n`);
		summary.push(["podman stack", `NOT installed: ${plan.error}`]);
		return;
	}
	const changed = plan.files.filter((f) => f.state === "changed");
	if (changed.length > 0) {
		// up has no --force, and a file someone edited is theirs until they say otherwise (init's contract).
		out(`\n✗ ${changed.map((f) => f.path).join(", ")} differs from what this version renders, left untouched\n`);
		summary.push(["podman stack", "NOT installed: a Quadlet file differs; `pi-dispatch service install --force` replaces it"]);
		return;
	}
	// The shared installer's foreign-container rule (D3): a container of a unit's name that the unit does not own would
	// be removed by the unit's `podman run --replace`. up has no --force, so it names both ways out and installs nothing.
	// No user manager to talk to (`sudo -iu`, measured): said before anything is written (round 2, E8).
	const bus = plan.actions.length > 0 ? userBusRefusal({ env, user, euid }) : null;
	if (bus) {
		out(`\n✗ ${bus}\n`);
		summary.push(["podman stack", "NOT installed: no user manager reachable from this shell"]);
		return;
	}
	// The manager's own XDG_RUNTIME_DIR and XDG_CONFIG_HOME (PR #463 round 3): service install's refusal, the same words.
	const managerEnv = plan.actions.length > 0 ? managerEnvRefusal(await runCmdQuery(spawn, "systemctl", ["--user", "show-environment"]), { home, euid, user, realpath }) : null;
	if (managerEnv) {
		out(`\n✗ ${managerEnv}\n`);
		summary.push(["podman stack", "NOT installed: the user manager's environment names another account's directories"]);
		return;
	}
	const containers = await foreignContainers(plan, (cmd, args) => runCmdQuery(spawn, cmd, args));
	if (containers.unknown.length > 0) {
		const why = unknownContainerRefusal(containers.unknown);
		out(`\n✗ ${why}\n`);
		summary.push(["podman stack", "NOT installed: podman did not say whether the containers exist"]);
		return;
	}
	const foreign = containers.found;
	if (foreign.length > 0) {
		const why = foreignContainerRefusal(foreign, { forceHint: "run `pi-dispatch service install --force`, which replaces it and says so" });
		out(`\n✗ ${why}\n`);
		summary.push(["podman stack", `NOT installed: ${foreign.map((f) => f.container).join(", ")} exists and is not the Quadlet unit's`]);
		return;
	}
	const named = [components.valkey ? "Valkey" : null, components.proxy ? "the egress proxy" : null, components.keeper ? `the rootless network keeper (${NETNS_KEEPER}, which keeps the proxy's route out on Podman 4.x)` : null].filter(Boolean);
	const parts = named.length > 1 ? `${named.slice(0, -1).join(", ")} and ${named.at(-1)}` : named[0];
	const several = named.length > 1;
	const accepted = await consent(
		`${parts} ${several ? "are" : "is"} not running under this account's Podman. up would install ${several ? "them" : "it"} as Quadlet units in your user manager (the same installer \`pi-dispatch service install\` uses; systemd brings them back at boot while linger is on):`,
		[...(pendingPassword ? [`generate ${VALKEY_PASSWORD_KEY} into ${envPath} (32 random bytes, hex; the value is not shown)`] : []), ...plan.actions.map(describeAction)],
		{ yes, out, prompt },
	);
	const row = several ? "podman stack" : components.valkey ? "valkey" : components.proxy ? "egress (podman)" : "netns keeper (podman)";
	if (!accepted) {
		out("skipped: `pi-dispatch service install` installs the same units with the worker\n");
		summary.push([row, `skipped (declined): ${components.valkey ? "the queue needs Valkey before `pi-dispatch worker` can drain" : components.proxy ? "every podman job is refused pre-spend until the proxy is up (PI_EGRESS=0 opts out)" : "on Podman 4.x the first egress job's teardown cuts the proxy's route out, and every later one gets 503"}`]);
		return;
	}
	// The fs seam gains mkdir here only: up's own writes (`.env`) never needed one, and the Quadlet directory usually
	// does not exist on a fresh account.
	// Issue #464: every write journalled, as `service install` does. The plan writes every file before its first command
	// (planStack), so a failed WRITE puts back every file this run wrote and names any it could not; a failed COMMAND
	// leaves the files its units run from, named.
	const journal = [];
	const stackFs = { ...fs, mkdirSync: fs.mkdirSync ?? mkdir, unlinkSync: fs.unlinkSync ?? unlinkSync };
	if (pendingPassword) {
		// Issue #468: the password into .env before any stack file, journalled with what was there, so a failed write
		// below puts .env back with the rest. Never over a value; the file narrowed to this account; the value unshown.
		let previous = null;
		try {
			previous = fs.readFileSync(envPath);
			if (!updateEnvFile(envPath, VALKEY_PASSWORD_KEY, pendingPassword, { fs, platform, narrow: true }).changed) throw new Error("the file already assigns it");
		} catch (err) {
			out(`✗ ${VALKEY_PASSWORD_KEY} could not be written into ${envPath} (${err?.message ?? err}), so nothing was installed. Continuing; doctor below will re-check\n`);
			summary.push([row, `NOT installed: ${VALKEY_PASSWORD_KEY} could not be written into .env`]);
			return;
		}
		journal.push({ path: envPath, existed: true, previous });
		out(`✓ generated ${VALKEY_PASSWORD_KEY} into .env (value not shown; .env is now readable by this account only)\n`);
	}
	const applied = await applyStack(plan, { fs: stackFs, run: (cmd, args) => runStreamed(spawn, cmd, args, out), journal });
	if (!applied.ok) {
		if (!applied.ran) {
			const rolled = describeRollBack(rollBackWrites(stackFs, journal));
			out(`✗ ${applied.failed} failed (${applied.message ?? "write error"}), so nothing was installed: ${rolled}. Continuing; doctor below will re-check\n`);
			summary.push([row, `install FAILED at: ${applied.failed}; ${rolled}`]);
			return;
		}
		const remain = [...new Set(journal.map((e) => e.path))];
		out(`✗ ${applied.failed} failed: continuing; doctor below will re-check. \`journalctl --user -u ${plan.start.join(" -u ")}\` has the details. Files this run wrote, which remain: ${remain.join(", ") || "none"}\n`);
		summary.push([row, `install FAILED at: ${applied.failed}`]);
		return;
	}
	const restarted = plan.restart ?? [];
	const fresh = plan.start.filter((u) => !restarted.includes(u));
	if (fresh.length > 0) out(`✓ started ${fresh.join(" ")}\n`);
	if (restarted.length > 0) out(`✓ restarted ${restarted.join(" ")}\n`);
	// `up` refuses a changed file above, so the one restart it makes is a keeper that was there and not holding.
	summary.push([row, `installed as Quadlet units and ${restarted.length > 0 ? `${fresh.length > 0 ? `started (${fresh.join(", ")}) and ` : ""}restarted (${restarted.join(", ")})` : `started (${plan.start.join(", ")})`}`]);
	// A keeper (re)started under a proxy that stays up, ours left running or the operator's own PI_EGRESS_PROXY, leaves
	// that proxy for the operator to restart, named: the worker and doctor both ask for exactly that (PR #463 round 3).
	const hint = keeperUnderRunningProxyHint(plan, egressProxyName(env), { keeperStarting: plan.start.includes(QUADLET_FILES.keeper.unit) });
	if (hint) out(`⚠ ${hint}\n`);
	out(lingerNote(await readLinger(user, (cmd, args) => runCmdCapture(spawn, cmd, args)), user));
}

/**
 * Whether a `podman ps --format {{.Names}}|{{.Ports}}` line is the pi-dispatch-valkey container publishing host port
 * `port` to its 6379 (issue #464). Ports read like `127.0.0.1:16468->6379/tcp` (measured, Podman 5.8.1 and 4.9.3), a
 * list comma-separated.
 */
export function valkeyContainerPublishes(line, port) {
	const [name, ports = ""] = String(line).trim().split("|");
	if (name !== "pi-dispatch-valkey") return false;
	return ports.split(",").some((p) => {
		const m = /:(\d+)->6379\/tcp$/.exec(p.trim());
		return m !== null && Number(m[1]) === port;
	});
}

/**
 * Issue #484: the folder's `deploy/egress-proxy.conf` against the installed package's copy. Nothing is said for an
 * identical or an absent copy (the proxy step says what a missing file costs); a differing one is offered for
 * replacement, shown and asked. Returns true when it was replaced.
 *
 * `--yes` DOES NOT COVER IT, and that is the one departure from up's consent rule ("--yes accepts them all"): every other
 * action --yes accepts creates or starts something, or replaces a container this project made, while this replaces a
 * FILE that reads the same whether an upgrade left it behind or the operator edited it on purpose, and nothing here can
 * tell the two apart. So the lines are printed and a person answers, as for removing a proxy jobs are using. The old
 * bytes are kept beside it either way (`replaceProxyConfCopy`), since an edit lost to a wrong "y" is still the
 * operator's.
 */
async function proxyConfRefreshStep({ fs, cwd, out, prompt, summary, readPackagedConf, now, yes, refreshProxyRules = false, restartProxy = false, coupled = null }) {
	const rel = "deploy/egress-proxy.conf";
	const path = join(cwd, rel);
	// A directory there is the proxy step's to say (it starts nothing on one), so it is not read as a copy here.
	if (pathIsDirectory(fs, path)) return false;
	const judged = judgeProxyConfCopy({ path, read: (p) => fs.readFileSync(p, "utf8"), readPackaged: readPackagedConf });
	if (judged.state === "absent" || judged.state === "same") return false;
	if (judged.state !== "differs") {
		const why = judged.state === "no-package" ? `the package's own copy (${PACKAGED_EGRESS_PROXY_CONF}) could not be read (${judged.error})` : `it could not be read (${judged.error})`;
		out(`\n⚠ ${rel} was not compared with ${packageCopyName()}: ${why}\n`);
		summary.push(["egress rules", `not compared: ${why}`]);
		return false;
	}
	out(`\n⚠ ${rel} differs from ${packageCopyName()}: ${judged.summary}. An upgrade does not rewrite it, so it is either an older version's rules or an edit of your own (\`diff ${rel} ${PACKAGED_EGRESS_PROXY_CONF}\` shows which)\n`);
	if (yes) out("--yes does not cover replacing a file that may hold your own edits: answer below\n");
	// Issue #503's governing rule: new rules that include model-endpoints.conf go in only together with a proxy that
	// mounts it. A proxy of the shipped name without that mount is replaced in the same step, asked once. Issue #918:
	// the private endpoints' include the same way, with its two folders.
	// Each included file the new rules bring, with the mounts it needs.
	const needs = [
		...(rulesIncludeEndpoints(judged.packaged) && !rulesFileIncludes(path, fs) ? [{ file: MODEL_ENDPOINTS_INCLUDE_NAME, targets: [MODEL_ENDPOINTS_TARGET] }] : []),
		...(rulesReadBlocklist(judged.packaged) && !rulesFileIncludes(path, fs, rulesReadBlocklist) ? [{ file: BLOCKLIST_NAME, targets: [BLOCKLIST_TARGET] }] : []),
		...(rulesIncludePrivate(judged.packaged) && !rulesFileIncludes(path, fs, rulesIncludePrivate) ? [{ file: `${PRIVATE_DIR_NAME}/private-endpoints.conf`, targets: [PRIVATE_DIR_TARGET, GRANTS_TARGET] }] : []),
	];
	if (coupled && needs.length > 0) {
		const state = await coupled.inspect();
		const unmounted = state ? needs.filter((need) => need.targets.some((target) => !state.mounts.some((m) => m.type === "bind" && m.destination === target))) : [];
		if (unmounted.length > 0) {
			return coupledRefreshStep({ fs, path, rel, judged, state, coupled, out, prompt, summary, now, refreshProxyRules, restartProxy, includes: unmounted.map((need) => need.file) });
		}
	}
	const accepted = await consent(
		`up would replace it with ${packageCopyName()}, keeping yours beside it (or pass --refresh-proxy-rules):`,
		[`cp ${rel} ${rel}.bak-<timestamp>`, `write ${PACKAGED_EGRESS_PROXY_CONF}'s content beside ${rel}, then rename it over ${rel}`],
		{ yes: refreshProxyRules, out, prompt },
	);
	if (!accepted) {
		out(`skipped: ${rel} is left as it is; \`pi-dispatch up\` offers this again\n`);
		summary.push(["egress rules", `${rel} differs from ${packageCopyName()}, left as it is (declined)`]);
		return false;
	}
	const done = replaceProxyConfCopy({ path, text: judged.packaged, fs, now });
	if (!done.ok) {
		out(`✗ not replaced: ${done.reason}\n`);
		summary.push(["egress rules", `NOT replaced: ${done.reason}`]);
		return false;
	}
	const backup = `${rel}${done.backup.slice(path.length)}`;
	out(`✓ replaced ${rel} with ${packageCopyName()}; yours is kept as ${backup}. squid reads it only at start, so a proxy already running or paused is offered a restart below\n`);
	summary.push(["egress rules", `${rel} replaced with ${packageCopyName()} (the old one is ${backup})`]);
	return true;
}

/**
 * Whether `pi-dispatch init` is the step for a folder problem (`proxyFolderProblem`): a missing path, or a directory or a
 * file where the other belongs, which the summary has always sent to `init`. A helper that differs, a mode, or a symlink
 * is not: `init` keeps what is there, so the line above it names the fix instead (issue #918).
 */
function initFixes(problem) {
	return problem.missing || problem.brief === "is a directory" || problem.brief === "is not a folder";
}

/**
 * Issue #918: the private endpoints' grant helper, put back to the package's copy. It is shipped code squid runs inside
 * the proxy, not configuration (its own header says so), and one that differs (an older version's, a truncated or
 * CRLF-converted copy, an edit) is one squid may be unable to run, which it respawns in a loop that fills its log
 * (DES-PRIVATE-ENDPOINT-GRANTS). So unlike the rules, whose copy may hold an operator's edit, it is replaced without a
 * question, said, with the old bytes kept beside it (`replaceProxyConfCopy`'s backup), and made mode 0755 on a POSIX host
 * when it is not. Nothing happens where there is no helper (`init` writes it; the folder check names it missing), or
 * where it already is the package's copy and runnable.
 */
function grantHelperRefreshStep({ fs, cwd, out, summary, now, platform, readPackagedHelper }) {
	const rel = `${PRIVATE_DIR_NAME}/${GRANT_HELPER_NAME}`;
	const path = join(cwd, rel);
	if (!fs.existsSync(path) || pathIsDirectory(fs, path)) return;
	// Never through a link, the folder's or the helper's own: a write or a chmod would land wherever it points. The folder
	// check (`proxyFolderProblem`) names a linked folder, and nothing here touches it.
	const linked = (p) => {
		try {
			return typeof fs.lstatSync === "function" && fs.lstatSync(p).isSymbolicLink() === true;
		} catch {
			return false;
		}
	};
	if (linked(join(cwd, PRIVATE_DIR_NAME)) || linked(path)) {
		out(`\n⚠ ${rel} was not compared with ${packageCopyName()}: ${linked(path) ? rel : `${PRIVATE_DIR_NAME}/`} is a symlink, and nothing here writes through one\n`);
		return;
	}
	let packaged;
	try {
		packaged = readPackagedHelper();
	} catch (err) {
		out(`\n⚠ ${rel} was not compared with ${packageCopyName()}, which could not be read (${err?.code ?? err?.message})\n`);
		return;
	}
	let current = null;
	try {
		current = String(fs.readFileSync(path, "utf8"));
	} catch {
		// unreadable reads as differing: the replace below says what is wrong if it cannot proceed
	}
	if (current !== packaged) {
		const done = replaceProxyConfCopy({ path, text: packaged, fs, now });
		if (!done.ok) {
			out(`\n✗ ${rel} differs from ${packageCopyName()} and could not be replaced: ${done.reason}\n`);
			summary.push(["grant helper", `NOT replaced: ${done.reason}`]);
			return;
		}
		const backup = `${rel}${done.backup.slice(path.length)}`;
		out(`\n✓ replaced ${rel} with ${packageCopyName()}: it is shipped code the proxy runs, not configuration (the old one is kept as ${backup})\n`);
		summary.push(["grant helper", `${rel} replaced with ${packageCopyName()} (the old one is ${backup})`]);
	}
	if (platform === "win32" || typeof fs.chmodSync !== "function") return;
	try {
		if ((fs.statSync(path).mode & 0o777) !== 0o755) {
			fs.chmodSync(path, 0o755);
			out(`✓ ${rel} is mode 0755, so squid's own user can run it\n`);
		}
	} catch (err) {
		out(`\n✗ ${rel} could not be made mode 0755 (${err?.code ?? err?.message}): \`chmod 0755 ${rel}\`\n`);
	}
}

/**
 * Why `up` does not replace a proxy a resident's network is attached to (issue #1136), as a clause. A job ends by itself,
 * so a replace under jobs is a question a person may answer; a resident never ends by itself, and removing the proxy
 * cuts it off from every host its entry grants until something attaches it again. So no flag covers it: the residents
 * are stopped first, by the fleet pause, which stops every resident (`DES-RESIDENT-SUPERVISOR`, "Stop paths") and starts
 * no new job, and their networks go with them.
 */
function residentReplaceRefusal(residents) {
	return `it is attached to ${residents.join(", ")}, ${residents.length === 1 ? "a resident's network" : "residents' networks"}, and a resident never ends by itself, so up does not replace the proxy under it: run \`pi-dispatch pause\` (it stops every resident and starts no new job), run \`pi-dispatch up\` again once \`pi-dispatch resident list\` shows none running, then \`pi-dispatch resume\``;
}

/**
 * Issue #503: the rules refresh and the replacement of a proxy that lacks the model endpoints' mount, as ONE step. The
 * new rules include a file that proxy does not mount, so on their own they would make its next start exit (measured:
 * `docker start` of such a proxy exited 1 on squid's missing-include FATAL). Asked once, never under `--yes` (the
 * refresh never is). Declined, or not possible from here, nothing is written. A replace that fails puts the old rules
 * back from the backup it just wrote, so the folder never holds rules no proxy can start on. Returns true when the
 * rules were replaced. `coupled.handled` is set ONLY when the replace succeeded: declined, blocked or failed, the old
 * rules are in place and the proxy step below judges the proxy as it always does (start a stopped one, unpause a
 * paused one, offer a stale one's replace, name declared endpoints the old rules cannot reach).
 */
async function coupledRefreshStep({ fs, path, rel, judged, state, coupled, out, prompt, summary, now, refreshProxyRules = false, restartProxy = false, includes = [MODEL_ENDPOINTS_INCLUDE_NAME] }) {
	// The included files this proxy does not mount (issue #503's model-endpoints.conf, issue #918's private file), named
	// in every sentence below.
	const named = includes.join(" and ");
	const why = `the new rules include ${named}, which this proxy does not mount, so they go in only together with a proxy that mounts ${includes.length === 1 ? "it" : "them"}`;
	const blocked = coupled.blocked(state);
	if (blocked) {
		out(`not replaced: ${why}, and up cannot replace the proxy here: ${blocked}. ${rel} and the proxy are left as they are. To take the new rules, remove the proxy with \`docker ${EGRESS_RM_ARGS.join(" ")}\` (fix a missing file first with \`pi-dispatch init\`), then run \`pi-dispatch up\` again, which starts the shipped proxy on them\n`);
		summary.push(["egress rules", `${rel} left as it is: ${blocked}`]);
		return false;
	}
	// Issue #1136: never under a resident, whatever the flags say (`residentReplaceRefusal`).
	const residents = residentNetworksOf(state);
	if (residents.length > 0) {
		out(`not replaced: ${why}, and ${residentReplaceRefusal(residents)}. ${rel} and the proxy are left as they are\n`);
		summary.push(["egress rules", `${rel} left as it is: a resident's network is attached to the proxy (\`pi-dispatch pause\` stops every resident first)`]);
		return false;
	}
	const attached = jobNetworksOf(state);
	const network = { missing: false };
	const lines = [`cp ${rel} ${rel}.bak-<timestamp>`, `write ${PACKAGED_EGRESS_PROXY_CONF}'s content beside ${rel}, then rename it over ${rel}`, ...(await coupled.lines(network))];
	const accepted = await consent(
		`up would replace ${rel} with ${packageCopyName()} (--refresh-proxy-rules${attached.length > 0 ? " and --restart-proxy" : ""}), keeping yours beside it, and replace the proxy (${state.status}) with the shipped one in the same step: ${why}${attached.length > 0 ? `. It is attached to ${attached.join(", ")}: removing it cuts those jobs off from their egress mid-run, so stop the worker first (and let running jobs finish)` : ""}:`,
		lines,
		{ yes: refreshProxyRules && (attached.length === 0 || restartProxy), out, prompt },
	);
	if (!accepted) {
		out(`skipped: ${rel} and the proxy are left as they are; \`pi-dispatch up\` offers this again\n`);
		summary.push(["egress rules", `${rel} differs from ${packageCopyName()}, left as it is with its proxy (declined)`]);
		return false;
	}
	const done = replaceProxyConfCopy({ path, text: judged.packaged, fs, now });
	if (!done.ok) {
		out(`✗ not replaced: ${done.reason}. The proxy is left as it is\n`);
		summary.push(["egress rules", `NOT replaced: ${done.reason}`]);
		return false;
	}
	const backup = `${rel}${done.backup.slice(path.length)}`;
	if (await coupled.replace(network)) {
		coupled.handled = true;
		out(`✓ replaced ${rel} with ${packageCopyName()} (yours is kept as ${backup}) and the proxy with the shipped one, which mounts ${named}\n`);
		summary.push(["egress rules", `${rel} replaced with ${packageCopyName()} (the old one is ${backup})`]);
		summary.push(["egress", "replaced pi-dispatch-egress-proxy with the shipped one, on the refreshed rules"]);
		return true;
	}
	let restored = false;
	try {
		fs.renameSync(done.backup, path);
		restored = true;
	} catch {
		// Said below: the new rules stay, and the backup is where it was.
	}
	out(`✗ could not start the shipped proxy; ${restored ? `${rel} is put back as it was (from ${backup}), since no proxy that mounts ${named} runs` : `and ${rel} could not be put back: \`mv ${backup} ${rel}\` does it`}. Continuing; doctor below will re-check it\n`);
	summary.push(["egress", `replace FAILED after the rules refresh; ${restored ? `${rel} put back as it was` : `${rel} NOT put back (${backup} holds the old one)`}`]);
	return false;
}

/**
 * Show the exact commands, then ask. Printing happens with or without `--yes`: consent is what the
 * flag waives, never visibility — every host mutation is on screen before it runs. The prompt
 * defaults to No; only an explicit y/yes (any case) accepts.
 */
async function consent(intro, commands, { yes, out, prompt }) {
	out(`\n${intro}\n`);
	for (const c of commands) out(`  ${c}\n`);
	if (yes) {
		out("--yes: accepted\n");
		return true;
	}
	const answer = await prompt("Proceed? [y/N] ");
	return /^y(es)?$/i.test(String(answer ?? "").trim());
}

/**
 * Re-join an argv array for display, quoting the args that contain spaces (e.g. "valkey-cli ping"). An arg with a
 * double quote or a `$` in it (issue #468: the Valkey start script) is shown in single quotes, which is how a shell
 * would take it unchanged; none of those args has a single quote of its own.
 */
function quoteArgs(args) {
	return args.map((a) => (/["$]/.test(a) ? `'${a}'` : a.includes(" ") ? `"${a}"` : a)).join(" ");
}

/**
 * Issue #468: the password docker's Valkey starts with, from the deployment's `.env` (`dockerValkeyPasswordStep`): kept
 * when set, generated into the file when the deployment runs its own Valkey on this host and has none, null otherwise.
 * Said on screen and in the summary without the value.
 */
function dockerValkeyPasswordStep({ fs, envPath, platform, out, summary, newPassword }) {
	if (!fs.existsSync(envPath)) {
		summary.push([VALKEY_PASSWORD_KEY, "no .env here, skipped (set it wherever your env lives); the Valkey up starts then has no password"]);
		return null;
	}
	const loader = platform === "linux" ? "systemd" : platform === "darwin" ? "shell" : "cmd";
	let keys;
	try {
		const read = readValkeyKeys(fs.readFileSync(envPath), { loader, path: envPath });
		if (read.error) throw new Error(read.error);
		keys = read.keys;
	} catch (err) {
		out(`\n✗ ${VALKEY_PASSWORD_KEY}: ${err?.message ?? err}\n`);
		summary.push([VALKEY_PASSWORD_KEY, `NOT decided: ${err?.message ?? err}`]);
		return null;
	}
	const decided = valkeyPasswordDecision(keys, { envPath });
	if (decided.error) {
		out(`\n✗ ${decided.error}\n`);
		summary.push([VALKEY_PASSWORD_KEY, `NOT usable: ${decided.error}`]);
		return null;
	}
	if (decided.note) {
		out(`\n⚠ ${decided.note}\n`);
		summary.push([VALKEY_PASSWORD_KEY, decided.note]);
		return null;
	}
	if (!decided.generate) {
		summary.push([VALKEY_PASSWORD_KEY, "already set, left untouched (value not shown)"]);
		return decided.password;
	}
	const password = newPassword();
	try {
		if (!updateEnvFile(envPath, VALKEY_PASSWORD_KEY, password, { fs, platform, narrow: true }).changed) throw new Error("the file already assigns it");
	} catch (err) {
		out(`\n✗ ${VALKEY_PASSWORD_KEY} could not be written: ${err?.message ?? err}\n`);
		summary.push([VALKEY_PASSWORD_KEY, `NOT written: ${err?.message ?? err}. The Valkey up starts then has no password`]);
		return null;
	}
	out(`\n✓ generated ${VALKEY_PASSWORD_KEY} into .env (32 random bytes, hex; value not shown; .env is now readable by this account only)\n`);
	summary.push([VALKEY_PASSWORD_KEY, "generated into .env (value not shown; Valkey requires it, and every client sends it)"]);
	return password;
}

/**
 * PI_VALKEY_PORT in .env (PR #475's review, round 3): written where VALKEY_URL's port is not 6379 and .env names none,
 * a differing value named and left alone (`valkeyPortEnvDecision`).
 */
function dockerValkeyPortStep({ fs, envPath, platform, port, out, summary }) {
	if (!fs.existsSync(envPath)) return;
	const loader = platform === "linux" ? "systemd" : platform === "darwin" ? "shell" : "cmd";
	let decided;
	try {
		const found = readEnvAssignments(fs.readFileSync(envPath), [VALKEY_PORT_KEY], { loader })[VALKEY_PORT_KEY];
		decided = valkeyPortEnvDecision(found === undefined ? undefined : (found.value ?? "?"), port, { envPath });
		if (decided.write && !updateEnvFile(envPath, VALKEY_PORT_KEY, decided.write, { fs, platform }).changed) throw new Error("the file already assigns it");
	} catch (err) {
		out(`\n✗ ${VALKEY_PORT_KEY} could not be written: ${err?.message ?? err}\n`);
		summary.push([VALKEY_PORT_KEY, `NOT written: ${err?.message ?? err}`]);
		return;
	}
	if (decided.conflict) {
		out(`\n⚠ ${decided.conflict}\n`);
		summary.push([VALKEY_PORT_KEY, decided.conflict]);
	} else if (decided.write) {
		out(`\n✓ wrote ${VALKEY_PORT_KEY}=${port} into .env (VALKEY_URL's port), so compose in this folder publishes its Valkey there\n`);
		summary.push([VALKEY_PORT_KEY, `written: ${port} (VALKEY_URL's port)`]);
	}
}

/** Whether `path` is a directory, followed through a link; false where the seam cannot say (a test's fake fs). */
function pathIsDirectory(fs, path) {
	try {
		return typeof fs.statSync === "function" && fs.statSync(path).isDirectory() === true;
	} catch {
		return false;
	}
}

/**
 * Whether this folder holds the compose file its compose lines name (issue #480: a folder init made does not). Every
 * compose line `up` prints as a later or fallback step asks this first; the hand-over's own consented compose runs are
 * reached only in a folder the wizard wrote the override into beside that file.
 */
function composeHere(cwd, fs) {
	return fs.existsSync(join(cwd, COMPOSE_FILE));
}

/**
 * The compose command a message names for this folder (PR #475's review): the folder's project and the hand-over
 * override where the wizard wrote one, else the docs' plain command with the note a wizard folder needs.
 */
function composeCommandFor(cwd, fs, tail) {
	const handedOver = fs.existsSync(join(cwd, COMPOSE_VALKEY_OVERRIDE));
	const project = composeProjectName(cwd);
	const args = [...composeArgs(handedOver ? { project, override: true } : {}), ...tail];
	return `docker ${args.join(" ")}${handedOver ? "" : `\` (in a folder /dispatch setup laid out, with -p ${project} after \`compose`}`;
}

/**
 * Where docker's Valkey is, from VALKEY_URL as the service reads it (`deploymentValkeyEnv`): `{ port, notes }`, with
 * `remote` for another host (nothing is added for it) or `error` for a URL the Valkey `up` starts could not serve.
 */
function dockerValkeyWhere({ env, fs, envPath, platform }) {
	const read = deploymentValkeyEnv({ env, fs, envPath, platform });
	if (read.error) return { port: 6379, notes: [], error: `${read.error}. up judges the Valkey the service will use, so it adds none` };
	const url = read.env.VALKEY_URL;
	const target = valkeyTarget(url);
	if (target.error) return { port: 6379, notes: read.notes, error: `VALKEY_URL: ${target.error}` };
	if (!isLoopbackHost(target.host)) return { port: target.port, notes: read.notes, remote: target.host };
	if (target.host.includes(":")) {
		return { port: target.port, notes: read.notes, error: `VALKEY_URL's host is ${target.host}, and the Valkey up starts is published on 127.0.0.1 only, so the worker would not reach it. Write VALKEY_URL=redis://127.0.0.1:${target.port}` };
	}
	return { port: target.port, notes: read.notes, listen: read.env[VALKEY_LISTEN_KEY] || null };
}

/** `claimValkeyOwner` (connection.mjs) with the deployment's credential, as every client of the project gets it. */
async function defaultClaimValkeyOwner(url, folder, { env, cwd }) {
	const { claimValkeyOwner, valkeyClientContext } = await import("./connection.mjs");
	return claimValkeyOwner(url, folder, { context: valkeyClientContext({ env, cwd }) });
}

/** Whether the Valkey at `url` answers a client that sends no password: its `valkeyAuthState`, through connection.mjs. */
async function defaultProbeValkeyAuth(url, { env, cwd }) {
	const { valkeyAuthState, valkeyClientContext } = await import("./connection.mjs");
	return (await valkeyAuthState(url, { withoutPassword: true, context: valkeyClientContext({ env, cwd }) })).state;
}

/**
 * Run a CONSENTED command with its stdout+stderr streamed to `out` as it happens — a docker pull's
 * progress is the operator's confirmation that the thing they approved is the thing running.
 */
function runStreamed(spawn, cmd, args, out, { env } = {}) {
	return new Promise((resolve) => {
		let child;
		try {
			// `env` only where a value must reach the command without being on its argv (issue #468: `docker run -e
			// VALKEY_PASSWORD` reads it from here); otherwise the child inherits this process's, as before.
			child = spawn(cmd, args, env ? { stdio: ["ignore", "pipe", "pipe"], env } : { stdio: ["ignore", "pipe", "pipe"] });
		} catch {
			resolve(null);
			return;
		}
		child.stdout?.on("data", (d) => out(String(d)));
		child.stderr?.on("data", (d) => out(String(d)));
		child.on("error", () => resolve(null));
		child.on("close", (code) => resolve(code));
	});
}

/**
 * `runStreamed` with a bound (issue #1021): `{ code, timedOut }`, the child killed at `timeoutMs` and answering
 * `{ code: null, timedOut: true }`, so a caller can tell a step that overran (which the daemon may still finish) from one
 * that could not run (`{ code: null }`) or failed. Streamed like its sibling: a pull inside the owner check's run shows.
 */
function runStreamedBounded(spawn, cmd, args, out, { timeoutMs }) {
	return new Promise((resolve) => {
		let child;
		try {
			child = spawn(cmd, args, { stdio: ["ignore", "pipe", "pipe"] });
		} catch {
			resolve({ code: null, timedOut: false });
			return;
		}
		let settled = false;
		const done = (result) => {
			if (settled) return;
			settled = true;
			clearTimeout(timer);
			resolve(result);
		};
		const timer = setTimeout(() => {
			try {
				child.kill("SIGKILL");
			} catch {}
			done({ code: null, timedOut: true });
		}, timeoutMs);
		child.stdout?.on("data", (d) => out(String(d)));
		child.stderr?.on("data", (d) => out(String(d)));
		child.on("error", () => done({ code: null, timedOut: false }));
		child.on("close", (code) => done({ code, timedOut: false }));
	});
}

/**
 * Like runCmdCapture with the streams SEPARATE, for a podman query whose answer is stdout alone (round 2, E2): podman
 * prints warnings on stderr on ordinary accounts, and a merged capture made `true` and our own label unequal.
 */
function runCmdQuery(spawn, cmd, args, { timeoutMs = null } = {}) {
	return new Promise((resolve) => {
		let child;
		try {
			child = spawn(cmd, args, { stdio: ["ignore", "pipe", "pipe"] });
		} catch {
			resolve({ code: null, stdout: "", stderr: "" });
			return;
		}
		let stdout = "";
		let stderr = "";
		let settled = false;
		// `timeoutMs` (issue #707): a read that does not finish in time is killed and answers as one that could not run.
		const timer = timeoutMs === null ? null : setTimeout(() => {
			if (settled) return;
			settled = true;
			try {
				child.kill("SIGKILL");
			} catch {}
			resolve({ code: null, stdout, stderr, timedOut: true, timeoutMs });
		}, timeoutMs);
		const done = (result) => {
			if (settled) return;
			settled = true;
			if (timer) clearTimeout(timer);
			resolve(result);
		};
		child.stdout?.on("data", (d) => (stdout += d));
		child.stderr?.on("data", (d) => (stderr += d));
		child.on("error", () => done({ code: null, stdout, stderr }));
		child.on("close", (code) => done({ code, stdout, stderr }));
	});
}

/**
 * `docker network create pi-dispatch-egress-out` only where it does not exist (exec round 3): a recreate otherwise printed
 * the daemon's "network name ... already used" every time. A quiet inspect first; its answer is never a failure, since the
 * run that follows is what is checked.
 *
 * ASKED BEFORE THE CONSENT, and the create line shown only when the network is missing (PR #456's final check): `--yes`
 * "runs exactly the lines shown", and the line it used to show, `... create pi-dispatch-egress-out   (only if it does
 * not exist yet)`, was not a command anyone could run. The inspect is read-only, so it runs before the question; the
 * create after it runs exactly when its line was shown.
 */
async function egressNetworkLines(spawn, network) {
	network.missing = (await runCmdQuery(spawn, "docker", ["network", "inspect", EGRESS_NETWORK_ARGS[2]])).code !== 0;
	return network.missing ? [`docker ${EGRESS_NETWORK_ARGS.join(" ")}`] : [];
}
/**
 * The network the run needs, made at RUN time (PR #466 gate round 1): asked again after the answer, since it can be
 * removed while the prompt waits, and then `docker run --network` fails "network not found" (measured). Created when it
 * is missing then; when its create line was not shown, because it existed at the question, that is said before it runs.
 * One that appeared meanwhile is left as it is.
 */
async function ensureEgressNetwork(spawn, out, network) {
	if ((await runCmdQuery(spawn, "docker", ["network", "inspect", EGRESS_NETWORK_ARGS[2]])).code === 0) return;
	if (!network.missing) out(`${EGRESS_NETWORK_ARGS[2]} was removed while the question waited, and the proxy's run needs it: \`docker ${EGRESS_NETWORK_ARGS.join(" ")}\`\n`);
	await runStreamed(spawn, "docker", EGRESS_NETWORK_ARGS, out);
}

/** A spawned command's exit code with stdout+stderr captured, for read-only lookups (docker ps). */
function runCmdCapture(spawn, cmd, args) {
	return new Promise((resolve) => {
		let child;
		try {
			child = spawn(cmd, args, { stdio: ["ignore", "pipe", "pipe"] });
		} catch {
			resolve({ code: null, output: "" });
			return;
		}
		let output = "";
		child.stdout?.on("data", (d) => (output += d));
		child.stderr?.on("data", (d) => (output += d));
		child.on("error", () => resolve({ code: null, output }));
		child.on("close", (code) => resolve({ code, output }));
	});
}

/**
 * Is anything listening on host:port? A plain TCP connect, deliberately not a redis PING: up needs
 * "occupied or free", and a protocol probe would add a dependency only to answer a question doctor
 * already answers properly right afterwards.
 */
function defaultProbeTcp(host, port, timeoutMs = 1500) {
	return new Promise((resolve) => {
		const socket = netConnect({ host, port });
		const done = (result) => {
			socket.destroy();
			resolve(result);
		};
		socket.setTimeout(timeoutMs, () => done(false));
		socket.on("connect", () => done(true));
		socket.on("error", () => done(false));
	});
}

/**
 * Interactive y/N question on the real terminal; tests inject their own `prompt` instead.
 *
 * Non-TTY stdin is an immediate decline WITHOUT touching readline: against an already-ended stream
 * (`up < /dev/null`, CI) `rl.question()`'s promise never settles and holds no handle, so Node would
 * drain the event loop and exit 0 MID-SEQUENCE — silently skipping init and doctor while looking
 * like success. The decline is printed so the transcript shows the question was asked and defaulted.
 * A closed-mid-question readline (ctrl-D on a real terminal) declines the same way.
 */
export async function defaultPrompt(question, { input = process.stdin, output = process.stdout, isTTY = process.stdin.isTTY } = {}) {
	if (!isTTY) {
		output.write(`${question}(no interactive stdin — defaulting to No)\n`);
		return "";
	}
	const { createInterface } = await import("node:readline/promises");
	const rl = createInterface({ input, output });
	try {
		return await rl.question(question);
	} catch {
		return ""; // readline closed before an answer -- same contract as an empty answer: No
	} finally {
		rl.close();
	}
}
