/**
 * `pi-dispatch service` — render and install the deploy/ daemon templates for THIS host (issue #80).
 *
 * Durable running used to mean hand-editing the per-OS examples in deploy/. This module reads those
 * SAME files from the package and substitutes a documented table of their known literals —
 * `/usr/bin/node` → `process.execPath`, `/opt/pi-dispatch` → the deployment folder — rather than
 * introducing a `{{placeholder}}` dialect. That keeps the deploy/ files byte-usable examples (and
 * deploy-lint keeps parsing exactly what ships); TEMPLATE_PINS below is the table's enforcement — the
 * test suite asserts every literal is still present in every template, so template drift breaks the
 * build loudly instead of breaking the render silently.
 *
 * Path doctrine (issue #96): this module used to derive a REPO_ROOT from its own location ("../..").
 * Right in a checkout; WRONG under `npm install`, where src/ lives at
 * node_modules/@edgehero/pi-dispatch/src and "../.." is the @edgehero SCOPE directory — every rendered
 * unit pointed at files that do not exist. Three anchors replace it, each correct in BOTH layouts:
 *   - deployDir     the deployment folder = the cwd `service` is invoked from. Owns everything
 *                   host-side: WorkingDirectory, EnvironmentFile (<deployDir>/.env) and the daemon
 *                   logs (<deployDir>/logs/, created at install time) — never the package dir, which
 *                   npm may replace wholesale on update.
 *   - cliPath       join(moduleDir, "cli.mjs"): cli.mjs sits beside this module in src/ in both
 *                   layouts, so the worker ExecStart needs no repo root at all.
 *   - receiverStart import.meta.resolve("@edgehero/pi-dispatch-receiver/start"): the receiver
 *                   package's own exported entry, wherever npm (or the workspace symlink) put it.
 *                   null when the package is not installed — receiver renders refuse loudly instead
 *                   of writing a unit that would crash-loop at boot.
 *   - consoleEntry  the admin package's bin, dist/console.mjs (issue #708, resolveConsoleEntry): the
 *                   same resolution, else the `pi-dispatch-console` a global install put on PATH. null
 *                   refuses the console renders, for the receiver's reason.
 *
 * Scope doctrine:
 *   - User-level by default, everywhere. macOS REFUSES root outright (a LaunchAgent is per-user, and a
 *     root agent could not see the login session's Docker Desktop anyway — the svc.sh precedent).
 *     Linux `--system` never executes a privileged write: it stages the render and PRINTS the exact
 *     sudo commands (the pm2-startup pattern), so root actions only ever happen in the operator's own
 *     shell.
 *   - ONE worker per docker daemon (DES-CONCURRENCY-3): install refuses a worker unit when one exists
 *     in the OTHER scope, because the worker's boot reaper kills every pi-job container it did not
 *     start — a second worker would reap the first's live jobs on every restart. Receivers are exempt
 *     from the cross-scope check (a second receiver is pointless, not destructive) but still refuse
 *     same-scope duplicates.
 *
 * `restart --drain` composes the README's manual ritual (pause → poll active → restart → resume) over this
 * host's queues (issue #804): the shared one and, when the deployment declares PI_WORKER_NAME, the host's own,
 * which is where its cron, chained and manual runs wait. It reads VALKEY_URL and PI_WORKER_NAME alone, as cli.mjs's
 * verbs read them, so the drain works even when the rest of the config is broken. It is not the fleet's pause: a
 * peer's own queue is neither paused nor waited for.
 */
import { lastingNodePath } from "./node-path.mjs";
import { CONSUMER_SHUTDOWN_MS } from "./consumer-supervision.mjs";
import { spawn as nodeSpawn } from "node:child_process";
import { accessSync, constants as fsConstants, existsSync, lstatSync, mkdirSync, readFileSync, realpathSync, statSync, unlinkSync, writeFileSync } from "node:fs";
import { lookup as dnsLookup } from "node:dns/promises";
import { connect as netConnect } from "node:net";
import { homedir, networkInterfaces, tmpdir, userInfo } from "node:os";
import { basename, delimiter, dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { openshellSetupOf, parseBackendList, venuesOf } from "./backends.mjs";
import { OPENSHELL_BREW_INSTALL, OPENSHELL_GATEWAY_UNIT, OPENSHELL_NO_WINDOWS } from "./openshell-cli.mjs";
import { sharedShellIgnored } from "./deployment-venue.mjs";
import { egressArmed, egressProxyName } from "./egress.mjs";
import { modelRelayPort, modelRelaySetting } from "./model-relay-contract.mjs";
import { RELAY_RULE_ENV_KEYS, relayFolders, relayGrantCount, relayInstalled, setRelayInstalled, setRelayProven } from "./model-relay-files.mjs";
import { ENV_WRITER_FS, updateEnvFile } from "./env-file.mjs";
import { operatorCount, readTokensFile, tokensFilePath } from "./console-tokens.mjs";
import { looseSetupAdvice, resolveSetupWorkerEntry, setupCachePath } from "./setup-host-entry.mjs";
import { cliDeploymentEnv, deploymentServiceEnv } from "./service-env.mjs";
import * as nodeFs from "node:fs";
import { REFUSAL_LOG_TMPFS } from "./egress-proxy-state.mjs";
import { MODEL_ENDPOINTS_INCLUDE_NAME } from "./model-endpoints.mjs";
import { VALKEY_HEALTH_SCRIPT, VALKEY_LISTEN_KEY, VALKEY_IMAGE, VALKEY_PASSWORD_KEY, VALKEY_START_SCRIPT, dollarsDoubled, newValkeyPassword, valkeyPasswordDecision } from "./valkey-auth.mjs";
import { ALL_QUADLET_FILES, ALLOWLIST_PLACEHOLDER, BLOCKLIST_PLACEHOLDER, GRANTS_PLACEHOLDER, MODEL_ENDPOINTS_PLACEHOLDER, PRIVATE_DIR_PLACEHOLDER, proxyFolderProblem, NETNS_KEEPER, NETNS_KEEPER_FORMAT, judgeNetnsKeeper, keeperUnderRunningProxyHint, managerEnvRefusal, PROXY_CONF_PLACEHOLDER, QUADLET_FILES, applyStack, decideValkey, describeAction, passwdNameFrom, readSubuidRanges, readValkeyKeys, valkeySharedOn, VALKEY_SHARED_KEY, describeRollBack, journalWrite, rollBackWrites, foreignContainerRefusal, foreignContainers, lingerNote, planStack, proxyConfCopyPath, proxyRestartWarning, quadletDir, readLinger, readStackKeys, stackComponents, unknownContainerRefusal, userBusRefusal, valkeyEnvPath, valkeyPasswordRestartWarning, workerUnitDeps } from "./podman-stack.mjs";

/** This command's default fs seam: its own calls, and every call the `.env` writer makes (`ENV_WRITER_FS`, issue #522). */
// Issue #918: lstatSync too, so the proxy folder check (`proxyFolderProblem`) sees a symlinked private endpoint folder.
export const SERVICE_FS = { existsSync, lstatSync, mkdirSync, ...ENV_WRITER_FS };

// src/ is where this module lives in BOTH layouts (worker/src in a checkout,
// node_modules/@edgehero/pi-dispatch/src under npm). Deploy templates resolve one level up from it
// (the init.mjs pattern): worker/deploy is SHIPPED in the npm tarball and kept byte-identical to the
// repo-root deploy/ (the documented source) by worker/test/publish.test.mjs — so `service` renders
// the same templates from a checkout and from an npm install, no matter where the CLI is invoked from.
const MODULE_DIR = dirname(fileURLToPath(import.meta.url));

/**
 * The receiver's entry point comes from the receiver PACKAGE (its ./start export), wherever module
 * resolution finds it from here — the workspace symlink in a checkout, the sibling install under the
 * deployment folder's node_modules in production. Never a path guessed off this module: that guess is
 * exactly what issue #96 is about. null = not installed, and the receiver renders refuse on it.
 */
function resolveReceiverStart() {
	try {
		return fileURLToPath(import.meta.resolve("@edgehero/pi-dispatch-receiver/start"));
	} catch {
		return null;
	}
}

/** The admin package, whose bin is the console (`pi-dispatch-console` -> ./dist/console.mjs, in its published `files`). */
export const CONSOLE_PACKAGE = "@edgehero/pi-dispatch-admin";

/**
 * The console's entry point (issue #708): the admin package's dist/console.mjs as module resolution finds it from here,
 * else the real path of the `pi-dispatch-console` on this shell's PATH. null when neither exists.
 *
 * Two lookups because the admin package is NOT a dependency of this one: it is a pi extension an operator installs
 * with `pi install` or `npm i -g`. Resolution from here finds it when it sits in the same node_modules tree as this
 * worker (both global, or both in the deployment folder); the PATH lookup covers the rest. The package has no
 * `exports` map, so the subpath resolves as a plain file, and `import.meta.resolve` does not check that the file
 * exists (measured on node 23.5: a checkout without `node admin/build.mjs` resolves to a dist/ that is not there),
 * hence the existence check.
 *
 * The PATH hit is accepted only when its real path IS the package's file: it ends in dist/console.mjs and the
 * package.json two levels up names this package (round 1 review of #708). npm's bin is a symlink to exactly that file,
 * but pnpm and Volta put a SHIM on PATH (a shell script, or a binary that picks a version at run time), and a unit that
 * ran `node <shim>` would crash at every start. The real path, not the PATH name, because a service manager's PATH is
 * not this shell's and launchd's cannot see an nvm or Homebrew prefix at all. `findOnPath` reads only absolute POSIX
 * directories, so on Windows this lookup does not run and resolution is the only way (`refuseMissingConsole` says so).
 */
export function resolveConsoleEntry({ findBin, realpath, exists = existsSync, readFile = (p) => readFileSync(p, "utf8"), resolveModule = (specifier) => import.meta.resolve(specifier) }) {
	try {
		const resolved = fileURLToPath(resolveModule(`${CONSOLE_PACKAGE}/dist/console.mjs`));
		if (exists(resolved)) return resolved;
	} catch {}
	const found = findBin("pi-dispatch-console");
	if (!found) return null;
	try {
		const real = realpath(found);
		const dist = dirname(real);
		if (basename(real) !== "console.mjs" || basename(dist) !== "dist") return null;
		const pkg = JSON.parse(readFile(join(dirname(dist), "package.json")));
		return pkg?.name === CONSOLE_PACKAGE ? real : null;
	} catch {
		return null;
	}
}

/**
 * The console tokens file the SERVICE's console reads for the deployment in `deployDir` (issue #708): PI_CONSOLE_TOKENS_FILE
 * from the deployment `.env` (through the reader the console itself uses), else console-tokens.json there. Never this
 * shell's export: the unit inherits no shell, loads no EnvironmentFile and its wrapper sources no `.env`, so `serve`
 * finds only the file's value. One helper for `service install --console` and `up`'s next step, so the two cannot
 * name different files.
 */
export function consoleTokensPathFor(deployDir, platform) {
	const { env } = deploymentServiceEnv({ env: {}, dir: deployDir, keys: ["PI_CONSOLE_TOKENS_FILE"], platform, fs: nodeFs });
	return tokensFilePath(env, deployDir);
}

/**
 * How many operator tokens the console this unit starts would find (issue #708): `{ path, operators }` or
 * `{ path, refusal }`. The tokens file is where `serve --deployment <deployDir>` looks: PI_CONSOLE_TOKENS_FILE as the
 * SERVICE sees it (the deployment `.env`, through the reader the console itself uses), never this shell's export,
 * which the unit does not inherit. Read with the real filesystem on purpose: `readTokensFile` judges the file the way
 * `serve` does (owner-only, regular, no symlink), and a fake that answered differently would prove nothing.
 */
export function readConsoleOperators(deployDir, platform) {
	const path = consoleTokensPathFor(deployDir, platform);
	const read = readTokensFile({ path });
	return read.refusal ? { path, refusal: read.refusal } : { path, operators: operatorCount(read.file) };
}

/**
 * The whole substitution surface, template by template. The render replaces ONLY these literals (plus
 * the scope-dependent `User=` / `WantedBy=` rewrites called out below); the pin test in
 * worker/test/service.test.mjs asserts each one is still present in the real deploy/ file, so an edit
 * to a template that would break the render fails the build instead of shipping a broken `service`.
 */
// The two worker-template literals a podman render rewrites (issue #430), spelled once for the pin table and the render.
const WORKER_DESCRIPTION = "Description=pi-dispatch worker (drains the job queue on the host; launches job containers via docker)";
const WORKER_VALKEY_COMMENT = "# Valkey must be reachable (on this host, `pi-dispatch up` in the deployment folder starts it), but it is a separate\n# unit/container -- not ordered here since it may be remote.\n";
// The template's ordering line, which an openshell render on Podman alone rewrites without docker.service (issue #707).
const WORKER_AFTER = "After=network-online.target docker.service";
/**
 * Issue #1293: the lines the worker's unit gained so the worker may restart itself when a person asks from the console
 * (`PI_SERVICE_MANAGED=1`, and why exit 75 restarts it). Spelled once, for the pin table and for `withoutManagedMarker`,
 * which lets a unit rendered before them still count as setup's own.
 */
export const WORKER_MANAGED_LINES = "# Says a service manager runs this worker, so it may restart itself when a person asks from the console (issue #1293):\n# it exits 75 and this unit starts it again. A worker started by hand has no manager to do that, so it refuses. Set\n# here, never in .env.\nEnvironment=PI_SERVICE_MANAGED=1\n";
export const WORKER_RESTART_EXIT_LINES = "# Exit 75 is EXIT_WORKER_RESTART (worker/src/exit-code.mjs): the worker restarting itself because a person asked from\n# the console. It is not 0, so Restart=on-failure starts it again, and it is not the 2 below.\n";
/**
 * Issue #1293 (PR 4): the same marker in the console's unit, so the console may restart itself when a person asks from
 * its own pages (a console key changed, or the restart banner's button): it exits 75 and the unit starts it again.
 */
export const CONSOLE_MANAGED_LINES = "# Says a service manager runs this console, so it may restart itself when a person asks from its own pages (issue\n# #1293): it exits 75 and this unit starts it again. A console started by hand has no manager to do that, so it\n# refuses. Set here, never in .env.\nEnvironment=PI_SERVICE_MANAGED=1\n";
export const CONSOLE_RESTART_EXIT_LINES = "# Exit 75 is the console restarting itself because a person asked (EXIT_CONSOLE_RESTART, the worker's own code). It\n# is not 0, so Restart=on-failure starts it again, and it is not the 2 below.\n";
/** The same marker in the console's LaunchAgent, as the worker's. */
export const PLIST_CONSOLE_MANAGED_ENTRY = "\t\t<!-- issue #1293: a service manager runs this console, so it may restart itself (exit 75, which KeepAlive restarts) -->\n\t\t<key>PI_SERVICE_MANAGED</key>\n\t\t<string>1</string>";
/** The same marker in the model relay's (issue #1311): it starts again by itself once an upgrade replaced its files. */
const PLIST_RELAY_MANAGED_ENTRY = "\t\t<!-- issue #1311: a service manager runs this relay, so it may restart itself (exit 75, which KeepAlive restarts) -->\n\t\t<key>PI_SERVICE_MANAGED</key>\n\t\t<string>1</string>";
/** The same marker in the EnvironmentVariables dict `renderPlist` injects into the worker's LaunchAgent. */
export const PLIST_MANAGED_ENTRY = "\t\t<!-- issue #1293: a service manager runs this worker, so it may restart itself (exit 75, which KeepAlive restarts) -->\n\t\t<key>PI_SERVICE_MANAGED</key>\n\t\t<string>1</string>";
/** The plist template's header lines on the same restart, which the release before them did not have. */
export const PLIST_RESTART_NOTE = " A person's Restart from the console (issue #1293) makes\n  the worker exit 75 (EXIT_WORKER_RESTART), which is not a clean exit, so KeepAlive starts it again.\n  `pi-dispatch service` puts PI_SERVICE_MANAGED=1 in the EnvironmentVariables dict it adds (a path and a\n  marker, never a credential), which says a manager runs the worker; without it the worker refuses that restart.";
/**
 * Issue #1371: the umask every rendered unit sets, so what a service writes is closed to its group and to others whatever
 * the account's sessions give it (`pam_umask` with user private groups gives 002 on Debian 13, and a systemd user
 * manager takes its umask from the same PAM stack). Measured in a Debian lab at 002: the run records and the settings
 * overlay came out 664, everything written with its own mode as before. systemd's `UMask=` in the three units; launchd's
 * `Umask` key (decimal) in the plist the three derive from. nssm has no umask: Windows files take their folder's ACL.
 * Spelled once, for the pin table and for `withoutUmask`, which lets a unit rendered before them still count as setup's own.
 */
export const UNIT_UMASK_LINES = "# Issue #1371: what this service writes (its run history, its settings, an upgrade's npm install) is closed to its\n# group and to others, whatever umask the account's sessions give it: Debian and Ubuntu give a user with a group of\n# their own 002. A unit installed before this line is still setup's own, and doctor says to install it again.\nUMask=0022\n";
export const PLIST_UMASK_ENTRY = "\n\t<!-- issue #1371: umask 022 (18 in decimal) for what the service writes, whatever its login session's umask -->\n\t<key>Umask</key>\n\t<integer>18</integer>\n";
/** A unit as the release before the umask rendered it: today's render with its lines taken out. */
export function withoutUmask(text) {
	return String(text).replace(UNIT_UMASK_LINES, "").replace(PLIST_UMASK_ENTRY, "");
}
/**
 * The renders an installed unit may be and still be setup's own: today's, the one before the umask (issue #1371), and
 * the one before the managed marker too (issue #1293, PR 3). An older install keeps its Setup actions until it is
 * installed again; doctor says which units to install again.
 */
export function setupOwnRenders(text) {
	return [text, withoutUmask(text), withoutManagedMarker(withoutUmask(text))];
}
/** Whether an installed unit sets the service's umask (systemd `UMask=`, launchd `Umask`); null where none can (nssm). */
export function unitSetsUmask(text, platform) {
	if (typeof text !== "string") return null;
	if (platform === "linux") return /^[ \t]*UMask[ \t]*=/m.test(text);
	if (platform === "darwin") return /<key>Umask<\/key>/.test(text);
	return null;
}
/** A unit as the release before the marker rendered it: today's render with the marker's lines taken out. */
export function withoutManagedMarker(text) {
	return String(text).replace(WORKER_MANAGED_LINES, "").replace(WORKER_RESTART_EXIT_LINES, "").replace(`\n${PLIST_MANAGED_ENTRY}`, "").replace(PLIST_RESTART_NOTE, "").replace(CONSOLE_MANAGED_LINES, "").replace(CONSOLE_RESTART_EXIT_LINES, "").replace(`\n${PLIST_CONSOLE_MANAGED_ENTRY}`, "");
}
export const TEMPLATE_PINS = {
	"worker.service": [
		"ExecStart=/usr/bin/node worker/src/cli.mjs worker", // the WHOLE line → `<execPath> <cliPath> worker` (cli.mjs sits beside this module in src/ in both layouts)
		"WorkingDirectory=/opt/pi-dispatch", // /opt/pi-dispatch → the deployment folder (the cwd `service` runs from)
		"EnvironmentFile=/opt/pi-dispatch/.env", // → <deployDir>/.env — the operator's .env lives beside the units, never inside the package
		"\nUser=pi\n", // the DIRECTIVE line (the header comment also says User=pi mid-line, hence the \n anchors): stripped for --user scope; rewritten to the invoking user for --system
		"WantedBy=multi-user.target", // → default.target in user scope (multi-user.target never runs there)
		"\nWants=network-online.target\n", // the anchor the podman venue's Wants=/After= on its Quadlet units go after (issue #430), user scope only
		"Description=pi-dispatch worker (drains the job queue on the host; launches job containers via docker)", // → names rootless podman on a podman deployment (issue #430)
		"# Valkey must be reachable (on this host, `pi-dispatch up` in the deployment folder starts it), but it is a separate\n# unit/container -- not ordered here since it may be remote.\n", // → says it IS ordered, when the Quadlet Valkey is installed
		"After=network-online.target docker.service", // → without docker.service on an openshell deployment whose engine is podman and that blesses no `local` (issue #707); the openshell gateway's Wants=/After= go at the \nWants= anchor above
		WORKER_MANAGED_LINES, // issue #1293: byte for byte, so `withoutManagedMarker` finds it (a unit from before it is still setup's own)
		WORKER_RESTART_EXIT_LINES,
		UNIT_UMASK_LINES, // issue #1371: byte for byte, so `withoutUmask` finds it (a unit from before it is still setup's own)
		// Byte-for-byte survivors — semantics the render must not lose:
		"RestartPreventExitStatus=2", // EXIT_POLICY is never restarted (a retry loop is a bill)
		"StartLimitIntervalSec=60",
		"StartLimitBurst=5",
		"KillSignal=SIGTERM",
		"TimeoutStopSec=30",
	],
	"receiver.service": [
		"ExecStart=/usr/bin/node receiver/src/start.mjs", // the WHOLE line → `<execPath> <receiverStart>` (the receiver package's resolved ./start export)
		"WorkingDirectory=/opt/pi-dispatch",
		"EnvironmentFile=/opt/pi-dispatch/.env",
		"\nUser=pi\n",
		"WantedBy=multi-user.target",
		UNIT_UMASK_LINES, // issue #1371
		// Byte-for-byte survivors — semantics the render must not lose, matching worker.service's list
		// above. Added with #187: the receiver had none of the three, so any config it could not parse
		// produced an unbounded five-second restart loop, and `service install` rendering them away would
		// put that back on a deployment that had just been fixed.
		"RestartPreventExitStatus=2", // EXIT_POLICY is never restarted (the next start reads the same bad file)
		"StartLimitIntervalSec=60",
		"StartLimitBurst=5",
		"KillSignal=SIGTERM",
		"TimeoutStopSec=30",
	],
	// Issue #708: the console, the receiver's shape. Its ExecStart names the console package's entry and the deployment
	// (`serve --deployment`), so the folder is in the line twice and the WHOLE line is replaced, as for the other two.
	"console.service": [
		"ExecStart=/usr/bin/node /usr/lib/node_modules/@edgehero/pi-dispatch-admin/dist/console.mjs serve --deployment /opt/pi-dispatch", // the WHOLE line → `<execPath> <consoleEntry> serve --deployment <deployDir>`
		"WorkingDirectory=/opt/pi-dispatch",
		"\nUser=pi\n",
		"WantedBy=multi-user.target",
		UNIT_UMASK_LINES, // issue #1371
		"RestartPreventExitStatus=2", // serve's refusals (no operator token, the lock held, an unusable listen) exit 2, and the next start would refuse the same way
		CONSOLE_MANAGED_LINES, // issue #1293 (PR 4): byte for byte, so `withoutManagedMarker` finds it (a unit from before it is still setup's own)
		CONSOLE_RESTART_EXIT_LINES,
		"StartLimitIntervalSec=60",
		"StartLimitBurst=5",
		"KillSignal=SIGTERM",
		"TimeoutStopSec=30",
	],
	// Issue #1311: the model relay, the worker's own CLI with another verb, so its ExecStart is replaced whole as the worker's is.
	"relay.service": [
		"ExecStart=/usr/bin/node worker/src/cli.mjs relay", // the WHOLE line → `<execPath> <cliPath> relay`
		"WorkingDirectory=/opt/pi-dispatch",
		"\nUser=pi\n",
		"WantedBy=multi-user.target",
		UNIT_UMASK_LINES,
		"Environment=PI_SERVICE_MANAGED=1", // it starts again by itself once an upgrade replaced its files (exit 75)
		"RestartPreventExitStatus=2", // an unusable PI_MODEL_RELAY_PORT: the next start reads the same one
		"StartLimitIntervalSec=60",
		"StartLimitBurst=5",
		"KillSignal=SIGTERM",
		"TimeoutStopSec=30", // room for RELAY_DRAIN_MS, the calls under way
	],
	"com.pi-dispatch.worker.plist": [
		"<string>com.pi-dispatch.worker</string>", // → com.pi-dispatch.receiver for --receiver, com.pi-dispatch.console for --console
		"<string>/opt/pi-dispatch/deploy/worker-env-wrapper.sh</string>", // → the PACKAGE's wrapper copy, followed by the exec argv (<node> <script> …) the wrapper now runs verbatim
		"<key>WorkingDirectory</key>\n\t<string>/opt/pi-dispatch</string>", // → the deployment folder (load-bearing: the wrapper sources ./.env there); also the anchor for the PATH injection below
		"<string>/opt/pi-dispatch/logs/worker.out.log</string>", // → <deployDir>/logs/… (install creates the dir; launchd will not)
		"<string>/opt/pi-dispatch/logs/worker.err.log</string>",
		"<key>SuccessfulExit</key>", // the KeepAlive shape the wrapper's exit-2 conversion pairs with
		"<integer>30</integer>", // ExitTimeOut — room for the SIGTERM drain
		PLIST_RESTART_NOTE, // issue #1293: byte for byte, so `withoutManagedMarker` finds it (a plist from before it is still setup's own)
		PLIST_UMASK_ENTRY, // issue #1371: byte for byte, so `withoutUmask` finds it
	],
	// Windows is command-driven, not file-rendered: install SPAWNS nssmSequence() below instead of
	// copying the .cmd. These pins hold the worked example to the same values the sequence uses, so
	// the two cannot drift apart — especially the AppExit pair, which is the EXIT_POLICY never-retry.
	"nssm-install.cmd": [
		"pi-dispatch-worker",
		"C:\\pi-dispatch", // the REPO placeholder → the deployment folder (cwd)
		"deploy\\worker-env-wrapper.cmd", // the sequence points at the PACKAGE's wrapper copy and passes the exec argv behind it
		"AppStopMethodConsole 15000",
		"AppThrottle 5000",
		"AppExit Default Restart",
		"AppExit 2 Exit",
	],
	// The wrappers are COPIED, never substituted, so they have no substitution surface of their own.
	// They are pinned anyway for the same reason nssm-install.cmd is: the render EMITS the variable name
	// they read back (`--env-setup`, issue #209 — the plist's EnvironmentVariables dict on macOS, nssm's
	// AppEnvironmentExtra on Windows), and a rename on one side with silence on the other would produce
	// a unit that starts fine and ignores the operator's secrets manager.
	// Since issue #708 also PI_WRAPPER_NO_DOTENV, which the console's plist and nssm entry set and the wrappers test
	// before they load ./.env: the same rename hazard, and here a rename would hand the console every worker secret.
	"worker-env-wrapper.sh": ["PI_ENV_SETUP", "PI_WRAPPER_NO_DOTENV"],
	"worker-env-wrapper.cmd": ["PI_ENV_SETUP", "PI_WRAPPER_NO_DOTENV"],
	// The podman venue's stack as Quadlet units (issue #430, podman-stack.mjs). Three are copied verbatim, so what is
	// pinned is what the worker and the installer rely on by NAME: the container and network names the worker attaches
	// by, the unit names the worker unit Wants=, the loopback-only port, and an explicit Network= in every .container
	// (a containers.conf `netns = "host"` would otherwise put it in the host namespace, measured).
	"pi-dispatch-valkey.network": ["NetworkName=pi-dispatch-valkey"],
	"pi-dispatch-valkey.container": [
		// Issue #761: the pinned Valkey, fully qualified for Podman's short-name rule, from the one constant.
		`Image=docker.io/${VALKEY_IMAGE}`,
		"ContainerName=pi-dispatch-valkey",
		"Network=pi-dispatch-valkey.network",
		"PublishPort=127.0.0.1:6379:6379",
		"Volume=pi-dispatch-valkey-data:/data",
		// Issue #468: the password from a 0600 file into the container's environment, then to valkey-server as
		// configuration on stdin, never on an argv (tini keeps its argv as PID 1, readable by every account). The two lines
		// are pinned to the ONE copy of each script in valkey-auth.mjs, `$` written `$$` for systemd.
		"EnvironmentFile=%h/.config/pi-dispatch/valkey.env",
		`Exec=sh -c '${dollarsDoubled(VALKEY_START_SCRIPT)}'`,
		`HealthCmd=${dollarsDoubled(VALKEY_HEALTH_SCRIPT)}`,
		"WantedBy=default.target",
	],
	"pi-dispatch-egress-out.network": ["NetworkName=pi-dispatch-egress-out"],
	"pi-dispatch-egress-proxy.container": [
		`Volume=${PROXY_CONF_PLACEHOLDER}:/etc/squid/squid.conf:ro,z`, // → the account-owned COPY of the package's egress-proxy.conf (~/.config/pi-dispatch/egress-proxy.conf, podman-stack.mjs proxyConfCopyPath), because `z` cannot relabel a root-owned package file (measured)
		`Volume=${ALLOWLIST_PLACEHOLDER}:/etc/pi-dispatch/allowlist.conf:ro,z`, // → <deployDir>/egress-allowlist.conf, the list `init` scaffolds
		`Volume=${BLOCKLIST_PLACEHOLDER}:/etc/pi-dispatch/blocklist.conf:ro,z`, // → <deployDir>/egress-blocklist.conf, which `init` scaffolds with no entry (issue #1416)
		`Volume=${MODEL_ENDPOINTS_PLACEHOLDER}:/etc/pi-dispatch/model-endpoints.conf:ro,z`, // → <deployDir>/model-endpoints.conf, the include `init` scaffolds and `egress render` rewrites in place (issue #503)
		`Volume=${PRIVATE_DIR_PLACEHOLDER}:/etc/pi-dispatch/private:ro,z`, // → <deployDir>/egress-private, the private endpoints' rendered rules and their grant helper (issue #918)
		`Volume=${GRANTS_PLACEHOLDER}:/etc/pi-dispatch/grants:ro,z`, // → <deployDir>/egress-grants/podman, this runtime's grants, which the worker writes (issue #918)
		`Tmpfs=${REFUSAL_LOG_TMPFS}`, // what the proxy refused, in memory and capped, read by the worker through `podman exec` (issue #1416)
		"ContainerName=pi-dispatch-egress-proxy",
		"Network=pi-dispatch-egress-out.network",
		"WantedBy=default.target",
	],
	// The rootless network keeper (issue #458), copied verbatim. Pinned: the names (outside every sweep's prefix, and
	// what doctor reads), its own network with no route and no DNS, and every line that keeps it from widening anything
	// (podman-stack.test.mjs reads the same lines back as the argv they generate).
	"pi-dispatch-netns-keeper.network": ["NetworkName=pi-dispatch-netns-keeper", "Internal=true", "DisableDNS=true"],
	"pi-dispatch-netns-keeper.container": [
		"ContainerName=pi-dispatch-netns-keeper",
		"Network=pi-dispatch-netns-keeper.network",
		"ReadOnly=true",
		"DropCapability=all",
		"NoNewPrivileges=true",
		"User=65534",
		"Group=65534",
		"RunInit=true",
		"ExecStartPre=/usr/bin/podman network create --ignore --disable-dns --internal pi-dispatch-netns-keeper",
		"Restart=always",
		"RestartSec=1s",
		"StartLimitIntervalSec=0",
		"SuccessExitStatus=143",
		"WantedBy=default.target",
	],
};

/**
 * The env-setup seam (issue #209): an operator-typed path to their OWN script, sourced before the
 * worker starts, so a secrets manager can put the provider key and the forge token into the process
 * environment without anyone hand-editing a rendered unit. The renderer owns the `exec` that follows
 * it, which is the whole point — the hand-edit an operator naturally reaches for (`<manager> run -- …`)
 * reports the CHILD's exit 2 as 1, and exit 2 is the determinate policy refusal that
 * RestartPreventExitStatus=2, nssm's `AppExit 2 Exit` and the wrapper's exit-2 conversion all key on.
 *
 * A PATH and not a command, deliberately. systemd expands `$…`/`${…}` inside Exec lines whatever the
 * quoting, a plist is XML, and nssm's argv is neither, so an inline command would need three separate
 * escaping stories — and it is the shape docs/secrets.md already tells operators not to write.
 *
 * Absolute, and never resolved against anything: `.` in POSIX sh SEARCHES $PATH for an operand with no
 * slash in it, so a relative path here would be a different file depending on the service manager's
 * environment. Refuse rather than guess.
 *
 * The refused characters are per platform because the constraint is: on Linux the path lands inside a
 * systemd Exec word (which owns `$`, `"` and `\`), on macOS inside a plist <string> (XML), and on
 * Windows inside an nssm NAME=VALUE that cmd expands with `%`. Spaces are fine everywhere: every
 * composed form quotes.
 */
const ENV_SETUP_REFUSALS = {
	linux: { re: /['"$%\\\x00-\x1f\x7f]/, why: "the path lands inside a single-quoted systemd Exec word, and systemd expands $VAR and %-specifiers there whatever the quoting" },
	darwin: { re: /[<>&"\x00-\x1f\x7f]/, why: "the launchd unit is a plist, and the path lands in an XML <string>" },
	win32: { re: /[%"\x00-\x1f\x7f]/, why: "cmd expands %VAR% when the wrapper runs the script" },
};

function resolveEnvSetup(ctx, raw) {
	const path = String(raw);
	const absolute = ctx.platform === "win32" ? /^([A-Za-z]:[\\/]|\\\\)/.test(path) : path.startsWith("/");
	if (!absolute) {
		return { error: `--env-setup needs an ABSOLUTE path, got: ${path}\nPOSIX \`.\` searches $PATH for an operand with no slash in it, and a service manager's environment is not your shell's, so a relative path here is a different file on every host.` };
	}
	const { re, why } = ENV_SETUP_REFUSALS[ctx.platform];
	const hit = re.exec(path);
	if (hit) {
		const shown = hit[0].charCodeAt(0) < 0x20 || hit[0].charCodeAt(0) === 0x7f ? `\\x${hit[0].charCodeAt(0).toString(16).padStart(2, "0")}` : hit[0];
		return { error: `--env-setup path contains ${JSON.stringify(shown)}, which cannot be rendered safely on ${ctx.platform}: ${why}. Move the script somewhere without it: ${path}` };
	}
	if (!ctx.fs.existsSync(path)) {
		return { error: `--env-setup script not found: ${path}\nRefusing rather than rendering: a unit pointing at a script that is not there installs cleanly and then fails at every boot.` };
	}
	return { path };
}

/**
 * The read side of the same seam (issue #216). `--env-setup` is a RENDER-TIME flag: once the unit is
 * written, the unit is the only record of the path, so a preflight that wants to check the script has
 * to read it back out of the file that actually boots. These patterns match exactly what
 * composeEnvSetupExec and renderPlist emit, and they live here beside ENV_SETUP_REFUSALS so the writer
 * and the reader cannot drift apart unnoticed — worker/test/service.test.mjs round-trips every render
 * through readUnitSeam, so changing one half without the other turns the suite red.
 *
 * The capture classes are exact rather than lazy because ENV_SETUP_REFUSALS already guarantees what
 * cannot be in the path: no `"` on any platform, so `[^"]*` ends where the renderer's quote does, and
 * no `<`/`>`/`&` on macOS, so a plist <string> can never hold an XML entity to decode.
 *
 * win32 is not a file at all — the value comes back from `nssm get <service> AppEnvironmentExtra`,
 * which some nssm builds write as UTF-16, hence the NUL strip in readUnitSeam.
 */
const ENV_SETUP_READERS = {
	linux: {
		setup: /^ExecStart=\/bin\/sh -c 'set -a; \. "([^"]*)" \|\| exit 1;/m,
		deployDir: /^WorkingDirectory=(.*)$/m,
	},
	darwin: {
		setup: /<key>PI_ENV_SETUP<\/key>\s*<string>([^<]*)<\/string>/,
		deployDir: /<key>WorkingDirectory<\/key>\s*<string>([^<]*)<\/string>/,
	},
	win32: {
		setup: /^PI_ENV_SETUP=(.*)$/m,
		// nssm holds the deployment folder in a SEPARATE property (AppDirectory), and there is only one
		// machine-scoped service per name to confuse it with — so the caller matches on nothing here
		// rather than spending a second `nssm get` to answer a question Windows cannot ask twice.
		deployDir: null,
	},
};

/**
 * `text` as XML character data: `&`, `<` and `>` only, `&` first. No string this render writes lands in an attribute,
 * so `'` and `"` need no entity, and leaving them literal keeps every plist that held one byte-identical to before
 * (final review of #708). `>` is escaped although character data allows it, so a path can never write `-->`.
 */
function xmlText(text) {
	return String(text).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

/**
 * The reverse, for what readUnitSeam reads back out of a plist: the three entities `xmlText` writes plus the two it does
 * not (a hand-edited plist may carry them). `&amp;` last, so `&amp;lt;` stays `&lt;`.
 */
function xmlUntext(text) {
	return text.replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, "&");
}

/**
 * What an installed unit records: the configured `--env-setup` path and the deployment folder it
 * serves. Both null for a unit rendered without the flag, which is every unit that predates issue #209
 * and every default render since. Never throws: an unreadable, truncated or hand-rewritten unit simply
 * reads as "no seam configured", because a preflight guessing at a shape it does not recognise is
 * worse than one that says nothing.
 */
export function readUnitSeam(text, platform) {
	const readers = ENV_SETUP_READERS[platform];
	if (!readers || typeof text !== "string") return { setup: null, deployDir: null };
	const clean = text.replace(/\0/g, "");
	const grab = (re) => (re ? (re.exec(clean)?.[1] ?? null) : null);
	// Only a trailing CR is stripped, never surrounding whitespace: on the quoted and XML forms the
	// capture already ends exactly where the renderer's delimiter does, and a path is allowed to hold a
	// space anywhere in it. An empty value means the same as no value at all.
	const clip = (v) => (v === null ? null : v.replace(/\r$/, "") || null);
	// The folder as the renderer escaped it (round 1 review of #708): `%` doubled in a systemd unit (WorkingDirectory=
	// expands specifiers), XML entities in a plist. Undone here so a folder holding either still reads as itself.
	const folder = clip(grab(readers.deployDir));
	const deployDir = folder === null ? null : platform === "linux" ? folder.replace(/%%/g, "%") : platform === "darwin" ? xmlUntext(folder) : folder;
	const setup = clip(grab(readers.setup));
	return { setup: setup !== null && platform === "darwin" ? xmlUntext(setup) : setup, deployDir };
}

/**
 * The Node program an installed unit starts (issue #1849), or null where this cannot tell: another program, or a line somebody wrote by hand
 * in a form no render has. It reads what `composeEnvSetupExec`, `renderLinuxUnit` and `renderPlist` write. Not nssm's, which is no file.
 */
export function readUnitNode(text, platform) {
	if (typeof text !== "string") return null;
	let path = null;
	if (platform === "darwin") {
		const words = [...(/<key>ProgramArguments<\/key>\s*<array>([\s\S]*?)<\/array>/.exec(text)?.[1] ?? "").replace(/<!--[\s\S]*?-->/g, "").matchAll(/<string>([^<]*)<\/string>/g)].map((found) => xmlUntext(found[1]));
		path = words[0] === "/bin/sh" ? words[2] : words[0];
	} else if (platform === "linux") {
		const line = [...text.matchAll(/^ExecStart=(.+?)\r?$/gm)].at(-1)?.[1] ?? "";
		const word = /^"((?:[^"\\]|\\.)*)"|^([^\s"']+)/;
		const from = /^\/bin\/sh -c '.*; exec "\$\$@"' sh (.*)$/.exec(line)?.[1] ?? /^\/bin\/sh -c '.*; exec (".*)'$/.exec(line)?.[1] ?? line;
		const found = word.exec(from);
		path = found === null ? null : found[2] ?? found[1].replace(/\\(.)/g, "$1").replace(/%%/g, "%").replace(/\$\$/g, () => "$");
	}
	return typeof path === "string" && /^\/.*\/node$/.test(path) ? path : null;
}

/**
 * The account a SYSTEM unit runs the worker as (`User=`), or `null` when it names none (issue #341). Only systemd has
 * one: a user-scope unit, a launchd agent and an nssm service run as whoever installed them. Separate from
 * `readUnitSeam` because it is not part of the render round trip (a `--system` render writes the invoking user, a
 * `--user` render strips the line). Read as systemd does: whitespace around `=` allowed, and the LAST assignment wins.
 */
export function readUnitUser(text, platform) {
	if (platform !== "linux" || typeof text !== "string") return null;
	const hits = [...text.replace(/\0/g, "").matchAll(/^[ \t]*User[ \t]*=[ \t]*(.*?)[ \t]*\r?$/gm)];
	const value = hits.at(-1)?.[1];
	return value ? value : null;
}

const SUBCOMMANDS = new Set(["render", "install", "uninstall", "status", "start", "stop", "restart"]);

const SERVICE_USAGE = `pi-dispatch service — run the worker (or --receiver, --console, --relay) as an OS service, rendered for THIS host

  pi-dispatch service render                the unit(s) with this host's real node + repo paths
  pi-dispatch service install [--force]     write + enable the user-level unit
                                            (linux --system: prints the exact sudo commands, runs nothing)
  pi-dispatch service uninstall             stop, disable and remove the installed unit
  pi-dispatch service status                which unit exists in which scope, and whether it is active
  pi-dispatch service start|stop            thin launchctl / systemctl --user / nssm wrappers
  pi-dispatch service restart [--drain]     restart; --drain pauses this host's queues (the shared one, and
                                            its own when PI_WORKER_NAME is set), waits for their active jobs to
                                            finish, restarts, resumes the ones it paused  [--drain-timeout <s>, default 600]

  flags: --receiver          the webhook receiver instead of the worker
         --console           the operator console (pi-dispatch-console serve) instead of the worker;
                             install needs an operator token (pi-dispatch-console token add)
         --relay             the model relay instead of the worker: it holds the model keys of this machine's
                             jobs, which get a token of their own (docs/model-relay.md). install also writes the
                             egress proxy's rule for it and reloads the proxy. Installing or uninstalling the
                             worker does the same for its relay, unless PI_MODEL_RELAY=off
         --host-setup        render|install --console: grant bounded local setup, Linux/macOS user scope
         --user | --system   linux scope (default --user; --system never executes root commands)
         --force             replace an existing unit in the same scope
         --print             also print the rendered unit before installing
         --env-setup <path>  render|install: source YOUR script before the worker starts, so a secrets
                             manager fills the environment. Absolute path, env only (no exec, no paths):
                             the render owns the exec, so a policy refusal still exits 2. docs/secrets.md
`;

export async function runService(argv = [], deps = {}) {
	const {
		env = process.env,
		platform = process.platform,
		euid = typeof process.geteuid === "function" ? process.geteuid() : null,
		execPath = process.execPath,
		// The deployment folder: where the operator ran `service`, where .env lives, where logs/ goes.
		cwd = process.cwd(),
		// Injectable so tests can render as if from an npm install without installing anything.
		moduleDir = MODULE_DIR,
		resolveReceiver = resolveReceiverStart,
		// Issue #708: the console package's entry (see resolveConsoleEntry); a test injects a path or null.
		resolveConsole = null,
		// Issue #708: the operator tokens the console unit would start with (see readConsoleOperators).
		consoleOperators = readConsoleOperators,
		home = homedir(),
		// env-internal USER: whose account a rendered unit runs as, taken from the login already running
		// this command. An operator changes it by running the command as someone else, not by declaring it.
		user = env.USER || userInfo().username,
		tmp = tmpdir(),
		fs = SERVICE_FS,
		spawn = nodeSpawn,
		out = (s) => process.stdout.write(s),
		err = (s) => process.stderr.write(s),
		sleep = (ms) => new Promise((r) => setTimeout(r, ms)),
		now = () => Date.now(),
		// Test seam: `(name) => queue`, one handle per queue the drain covers. Production builds them lazily in doRestart
		// from VALKEY_URL.
		queueFor = null,
		// Is anything on 127.0.0.1:6379? Asked only on a podman deployment, to decide whether the Quadlet Valkey is
		// wanted (issue #430); the same plain TCP connect `up` uses, for up's reason. Issue #464: asked of every address
		// VALKEY_URL's host resolves to (`lookup`, as the worker's client resolves it), and `interfaces` says which of
		// them are this host's.
		probeTcp = defaultProbeTcp,
		lookup = (host, opts) => dnsLookup(host, opts),
		interfaces = networkInterfaces,
		// Issue #464 (gate round 2): how `getsubids` is run for this account's subordinate ranges (null: not installed).
		runSync = undefined,
		// PR #463: how a path resolves through symlinks, for the manager-environment rule (a symlinked home).
		realpath = (p) => realpathSync(p),
		// Issue #468: how a new Valkey password is made (a test's seam; 32 random bytes, hex, never shown).
		newPassword = newValkeyPassword,
		// Issue #707: where this shell finds a CLI by name (its PATH, the first executable file), for the plist's PATH.
		// env-internal PATH: this shell's own search path, read only to find the openshell CLI's directory for the plist.
		findBin = (name) => findOnPath(name, env.PATH),
	} = deps;

	let values, positionals;
	try {
		({ values, positionals } = parseArgs({
			args: argv,
			allowPositionals: true,
			options: {
				receiver: { type: "boolean", default: false },
				console: { type: "boolean", default: false },
				relay: { type: "boolean", default: false },
				"host-setup": { type: "boolean", default: false },
				user: { type: "boolean", default: false },
				system: { type: "boolean", default: false },
				force: { type: "boolean", default: false },
				print: { type: "boolean", default: false },
				drain: { type: "boolean", default: false },
				"drain-timeout": { type: "string" },
				"env-setup": { type: "string" },
			},
		}));
	} catch (error) {
		return fail(err, error.message);
	}

	const cmd = positionals[0];
	if (!cmd || !SUBCOMMANDS.has(cmd)) {
		out(SERVICE_USAGE);
		return cmd ? 1 : 0; // bare `service` is a usage view, an unknown subcommand is an error
	}
	if (values.user && values.system) return fail(err, "--user and --system are mutually exclusive");
	// One component per invocation: every subcommand addresses exactly one unit, and guessing which of two was meant
	// would install, stop or remove the other one.
	const named = COMPONENTS.filter((which) => values[which] === true);
	if (named.length > 1) return fail(err, `${named.map((which) => `--${which}`).join(" and ")} are mutually exclusive: each names one service; run the command once for each`);
	const component = named[0] ?? "worker";
	if (values["host-setup"] && (!values.console || !["render", "install"].includes(cmd) || values.system || !["linux", "darwin"].includes(platform))) return fail(err, "--host-setup is only for render/install --console in a Linux or macOS user service");
	if (platform === "darwin" && values.system) {
		// The Docker Desktop reason is the worker's; the console and the receiver start no container (round 1 review of #708).
		return fail(err, component !== "worker" ? "macOS is user-scope only here (a LaunchAgent, in your login session, where this command installs every unit). Drop --system." : "macOS is user-scope only (a LaunchAgent): Docker Desktop lives in the login session, so a system daemon would wait on a docker socket that only exists once you log in. Drop --system.");
	}
	// `--drain` pauses the QUEUES and waits for their jobs, which only the worker runs (round 1 review of #708): on the
	// receiver or the console it would pause every job for a restart that drains nothing.
	if (values.drain && component !== "worker") return fail(err, `--drain applies to the worker alone (it pauses the queues and waits for their running jobs); restart ${component === "relay" ? "the model relay" : "the receiver or the console"} without it`);
	if (platform === "win32" && (values.user || values.system)) {
		return fail(err, "Windows services via nssm are machine-scoped; --user/--system do not apply here");
	}
	if (!["darwin", "linux", "win32"].includes(platform)) return fail(err, `unsupported platform: ${platform}`);

	// The templates dir is module-relative like moduleDir itself: worker/deploy in a checkout,
	// <pkg>/deploy under npm — the SHIPPED copies, correct in both layouts (unlike the old repo root).
	const templatesDir = resolve(moduleDir, "..", "deploy");
	const ctx = {
		env,
		platform,
		euid,
		// Issue #1849: what a unit names is the path that an update of Homebrew's Node leaves standing. `execPathNow` is this process' own,
		// which a unit of an earlier release names.
		execPath: lastingNodePath(execPath, { realpath }),
		execPathNow: execPath,
		deployDir: cwd,
		cliPath: join(moduleDir, "cli.mjs"),
		templatesDir,
		wrapperSh: join(templatesDir, "worker-env-wrapper.sh"),
		wrapperCmd: join(templatesDir, "worker-env-wrapper.cmd"),
		// Resolved only when asked for: worker-only invocations must not care whether the receiver
		// package exists here at all.
		receiverStart: values.receiver ? resolveReceiver() : null,
		// Issue #708: the same rule for the console, resolved only for --console.
		consoleEntry: values.console ? (resolveConsole ?? (() => resolveConsoleEntry({ findBin, realpath })))() : null,
		consoleOperators,
		home,
		user,
		tmp,
		fs,
		spawn,
		out,
		err,
		sleep,
		now,
		queueFor,
		probeTcp,
		lookup,
		interfaces,
		runSync,
		realpath,
		newPassword,
		findBin,
		which: component,
		scope: platform === "linux" && values.system ? "system" : "user",
		force: values.force,
		// The terminal bootstrap reuses this exact planner for an existing granted console.
		// This dependency is internal; no environment variable or start flag grants authority.
		hostSetup: values["host-setup"] || (values.console && deps.setupConsoleGrant === true),
		setupExpected: deps.setupExpected,
		// Issue #1361: a machine that leaves the fleet keeps Valkey's units where they are, whatever else goes.
		keepValkey: deps.keepValkey === true,
		// Issue #1365: a console's Uninstall takes one service away, never the queue, the proxy or the keeper beside it.
		keepStack: deps.keepStack === true,
		// Issue #1311: the model relay's half that is not a unit (its mark in the deployment folder and the proxy's rule).
		relayRule: deps.relayRule ?? applyRelayRule,
		// The operator's env-setup script, or null for the shipped default. Null is load-bearing: with no
		// seam configured every render below is byte-identical to what it produced before issue #209.
		envSetup: null,
	};

	if (values["env-setup"] !== undefined) {
		// Only the two subcommands that COMPOSE a command line can honour it. Ignoring the flag on the
		// others would be the silent no-op this project refuses on principle: an operator who typed it on
		// `restart` would believe the seam was in place.
		if (cmd !== "render" && cmd !== "install") {
			return fail(err, `--env-setup applies to \`service render\` and \`service install\`, which compose the command the unit runs; \`service ${cmd}\` renders nothing. Re-render (or re-install --force) to change it.`);
		}
		if (component === "relay") return fail(err, "--env-setup does not apply to --relay: the model relay is given no secret, and reads its own few settings from .env");
		const resolved = resolveEnvSetup(ctx, values["env-setup"]);
		if (resolved.error) return fail(err, resolved.error);
		ctx.envSetup = resolved.path;
	}
	if (ctx.hostSetup) {
		const worker = (deps.setupEntry ?? resolveSetupWorkerEntry)();
		// A mode npm gave everything under a umask of 002 is named as that (issue #1354), not as a cache it never came from.
		if (!worker.entry && worker.loose && !setupCachePath(ctx.consoleEntry)) return fail(err, `--host-setup needs a worker entry only this account can change: ${looseSetupAdvice(worker.loose, (() => { try { return ctx.realpath(ctx.deployDir); } catch { return ctx.deployDir; } })())}`);
		if (!worker.entry || setupCachePath(ctx.consoleEntry)) return fail(err, "--host-setup needs durable installed worker and console entries, never npm execution-cache paths");
	}

	if (deps.setupPlan === true) return setupServicePlan(ctx, cmd);
	if (deps.setupExpected !== undefined) {
		const current = await setupServicePlan(ctx, cmd);
		if (JSON.stringify(current) !== JSON.stringify(deps.setupExpected)) return fail(err, "the setup service plan changed before dispatch; preview it again");
	}
	switch (cmd) {
		case "render":
			return doRender(ctx);
		case "install":
			// --print is implied for render and opt-in here: see what will be written, then write it.
			if (values.print) await doRender(ctx);
			return ctx.which === "relay" ? installRelay(ctx) : doInstall(ctx);
		case "uninstall":
			return ctx.which === "relay" ? uninstallRelay(ctx) : doUninstall(ctx);
		case "status":
			return doStatus(ctx);
		case "start":
			return doStart(ctx);
		case "stop":
			return doStop(ctx);
		case "restart":
			return doRestart(ctx, values);
	}
}

/**
 * The services this command installs, by `ctx.which`. Each has ONE systemd template, and the launchd and nssm forms are
 * derived from the worker's (the receiver's precedent): the same KeepAlive/ExitTimeOut shape and the same AppExit pair,
 * which is what keeps every component's exit 2 a stop rather than a restart loop.
 *
 *   template      the deploy/ file renderLinuxUnit reads (a TEMPLATE_PINS key)
 *   templateExec  that template's ExecStart line, replaced WHOLE by execArgvFor's argv
 */
const COMPONENTS = Object.freeze(["worker", "receiver", "console", "relay"]);
const COMPONENT_TEMPLATES = Object.freeze({
	worker: { template: "worker.service", templateExec: "ExecStart=/usr/bin/node worker/src/cli.mjs worker" },
	receiver: { template: "receiver.service", templateExec: "ExecStart=/usr/bin/node receiver/src/start.mjs" },
	console: { template: "console.service", templateExec: "ExecStart=/usr/bin/node /usr/lib/node_modules/@edgehero/pi-dispatch-admin/dist/console.mjs serve --deployment /opt/pi-dispatch" },
	relay: { template: "relay.service", templateExec: "ExecStart=/usr/bin/node worker/src/cli.mjs relay" },
});
/** The components whose process reads its own keys from `.env`, so no loader hands it the whole file. */
const READS_OWN_DOTENV = Object.freeze(["console", "relay"]);
/** The components that may start themselves again (exit 75), and are told a manager is there to do it. */
const RESTARTS_ITSELF = Object.freeze(["worker", "console", "relay"]);

/**
 * The command a unit runs, for every service manager: the systemd ExecStart, the argv the launchd wrapper execs and
 * nssm's AppParameters. One function because there were three copies of it, one per manager, and a component added
 * to two of them would install a unit on the third that runs the worker. Absolute node, absolute script: nothing here
 * depends on a PATH or a working directory. The console names its deployment itself (`serve --deployment`), so it
 * reads THIS deployment's `.env` and tokens even where the manager's working directory were not honoured.
 */
function execArgvFor(ctx) {
	if (ctx.which === "receiver") return [ctx.execPath, ctx.receiverStart];
	if (ctx.which === "console") return [ctx.execPath, ctx.consoleEntry, "serve", "--deployment", ctx.deployDir, ...(ctx.hostSetup ? ["--host-setup"] : [])];
	return [ctx.execPath, ctx.cliPath, ctx.which];
}

/** The settings that say whether a relay has a place on this machine. */
const RELAY_PLACE_KEYS = Object.freeze([...RELAY_RULE_ENV_KEYS, "PI_EGRESS", "PI_EGRESS_PROXY", "PI_BACKENDS"]);
/**
 * Whether the model relay has a place on this machine (issue #1311): `{ env }`, or `{ refusal }` in words. A job reaches it through
 * the egress proxy, so without that, or without a venue that uses it, a relay would hold nothing.
 */
export function modelRelayFits(ctx) {
	const read = cliDeploymentEnv(ctx.env, RELAY_PLACE_KEYS, { cwd: ctx.deployDir, platform: ctx.platform, readFile: (path) => ctx.fs.readFileSync(path) });
	if (read.problem) return { refusal: read.problem };
	try {
		if (modelRelaySetting(read.env.PI_MODEL_RELAY) === "off") return { refusal: "PI_MODEL_RELAY=off in .env, so jobs on this machine hold the model key themselves; remove that line first" };
		modelRelayPort(read.env.PI_MODEL_RELAY_PORT);
		if (!egressArmed(read.env)) return { refusal: "the egress policy is off (PI_EGRESS=0), and a job reaches the model relay through its proxy" };
		const venues = venuesOf(read.env);
		if (!venues.localUsed && !venues.podmanUsed) return { refusal: "the model relay serves jobs on Docker and Podman, and PI_BACKENDS names neither" };
	} catch (error) {
		return { refusal: error.message };
	}
	return { env: read.env };
}

/** What `up` says of the relay when it is done: whether it fits here and is not set up yet, and whether the worker is a service already. */
export function modelRelayOffer({ env, platform, home, deployDir, fs = SERVICE_FS }) {
	return {
		fits: !modelRelayFits({ env, platform, fs, deployDir }).refusal && !relayInstalled(deployDir),
		worker: installedUnitPaths(platform, home).some((unit) => unit.which === "worker" && fs.existsSync(unit.path)),
	};
}

async function installRelay(ctx) {
	const place = modelRelayFits(ctx);
	if (place.refusal) return fail(ctx.err, `${place.refusal}. Nothing was installed`);
	// A system unit is installed by the person's own sudo, so the first run only prints how. What opens the proxy waits until it is there:
	// a relay marked as set up and never started would hold up no job, and be reported as one that is broken.
	if (ctx.scope === "system") {
		if (ctx.force || !ctx.fs.existsSync(unitPaths(ctx).installPath)) {
			const staged = await doInstall(ctx);
			if (staged === 0) ctx.out("  pi-dispatch service install --system --relay\n\nThat last line is this command again: once the unit is there it lets jobs reach the relay. Until then they hold the model key themselves.\n");
			return staged;
		}
		return ctx.relayRule(ctx, true, place.env);
	}
	const code = await doInstall(ctx);
	return code === 0 ? ctx.relayRule(ctx, true, place.env) : code;
}

async function uninstallRelay(ctx) {
	const running = relayGrantCount(relayFolders(ctx.deployDir));
	if (running > 0 && !ctx.force) return fail(ctx.err, `${running} running ${running === 1 ? "job uses" : "jobs use"} the model relay, and could make no more model calls without it. Wait for them to end, or pass --force`);
	const code = await doUninstall(ctx);
	// A system unit is taken out by the person's own sudo, as just printed, and one deleted by hand is gone already. Either way nothing of
	// this account's runs it any more, so the mark goes too: with it, every later job would wait for a relay that never comes back.
	const paths = unitPaths(ctx);
	const ours = ctx.platform === "win32" || ctx.fs.existsSync(ctx.platform === "linux" ? paths.userPath : paths.installPath);
	if (code !== 0 && (ours || !relayInstalled(ctx.deployDir))) return code;
	const read = cliDeploymentEnv(ctx.env, RELAY_PLACE_KEYS, { cwd: ctx.deployDir, platform: ctx.platform, readFile: (path) => ctx.fs.readFileSync(path) });
	return (await ctx.relayRule(ctx, false, read.env ?? ctx.env)) || code;
}

/**
 * The model relay's other half: the mark that it is set up here, and the egress proxy's rule, written and loaded. A reload keeps
 * open tunnels, so no running job notices. The rule that could not be written is an exit 1: the relay would run and no job reach it.
 */
export async function applyRelayRule(ctx, installed, env, { render = null } = {}) {
	setRelayInstalled(ctx.deployDir, installed);
	// Taken away by a person, so jobs hold the key again, and are told to wait for no relay.
	if (!installed) setRelayProven(ctx.deployDir, false);
	const { reloadLines, runEgress } = await import("./egress-cli.mjs");
	const code = await (render ?? runEgress)(["render"], { env: ctx.env, cwd: ctx.deployDir, platform: ctx.platform, home: ctx.home, out: () => {}, err: ctx.err });
	if (code !== 0) return fail(ctx.err, `the egress proxy's rule for the model relay was not ${installed ? "written, so no job reaches the relay yet and jobs hold the model key as before" : "taken out"}. Fix what is said above, then run \`pi-dispatch egress render\` and the reload it prints`);
	for (const line of armedReloads(env, reloadLines)) {
		const [bin, ...args] = line.split(" ");
		const done = await runCapture(ctx, bin, args);
		if (done.code !== 0) ctx.out(`⚠ the egress proxy did not reload (\`${line}\`). One that is not running reads the rule when it starts; for one that runs, run that command yourself\n`);
	}
	const setting = modelRelaySetting(env.PI_MODEL_RELAY);
	if (installed) ctx.out("Jobs that start from now on get a token of their own, and the model relay holds the key. `pi-dispatch doctor` says for each provider whether its key stays out of the job.\n");
	else if (setting === "count" || setting === "enforce") ctx.out(`⚠ PI_MODEL_RELAY=${setting} is still in .env, so jobs wait for a model relay. Take that line out, or set it to off, and restart the worker\n`);
	else ctx.out("Jobs that start from now on hold the model key themselves.\n");
	return 0;
}

function armedReloads(env, reloadLines) {
	try {
		return egressArmed(env) ? reloadLines(env).lines : [];
	} catch {
		return [];
	}
}

/**
 * `pi-dispatch service` as a person runs it: `runService`, and the worker's model relay with it (issue #1311). The relay is on by
 * default, so installing the worker installs its relay, and uninstalling it takes the relay along. A relay that cannot be installed is said
 * and leaves the worker as it is: its jobs then hold the key, as they did before there was a relay.
 */
export async function runServiceCommand(argv = [], deps = {}) {
	const code = await runService(argv, deps);
	const verb = argv.find((word) => !word.startsWith("-"));
	const { env = process.env, platform = process.platform, cwd = process.cwd(), fs = SERVICE_FS, out = (s) => process.stdout.write(s) } = deps;
	if ((code !== 0 && !(verb === "uninstall" && argv.includes("--system"))) || !["install", "uninstall"].includes(verb) || ["--receiver", "--console", "--relay"].some((flag) => argv.includes(flag))) return code;
	const there = relayInstalled(cwd);
	if (argv.includes("--system")) {
		if (verb === "install" ? !there && !modelRelayFits({ env, platform, fs, deployDir: cwd }).refusal : there) {
			out(verb === "install"
				? "\nThe model relay is a service of its own, which keeps the model key out of the jobs. For it, run:\n  pi-dispatch service install --system --relay\n"
				: "\nThe model relay is a service of its own and is still set up. For it, run:\n  pi-dispatch service uninstall --system --relay\n");
		}
		return code;
	}
	if (verb === "uninstall") {
		if (there && (await runService(["uninstall", "--relay", "--force"], deps)) !== 0) out("⚠ the worker is uninstalled and its model relay is not: see above\n");
		return code;
	}
	const force = argv.includes("--force");
	if ((there && !force) || modelRelayFits({ env, platform, fs, deployDir: cwd }).refusal) return code;
	if ((await runService(["install", "--relay", ...(there ? ["--force"] : [])], deps)) !== 0) out("⚠ the worker is installed and its model relay is not: see above. Until it is, jobs hold the model key themselves. `pi-dispatch service install --relay` tries again\n");
	return code;
}

/** The browser's planner uses the installer's own render and stack plan, never a second unit template (#774). */
export async function planServiceSetup(argv, deps = {}) {
	return runService(argv, { ...deps, setupPlan: true, out: () => {}, err: () => {} });
}

async function setupServicePlan(ctx, operation) {
	const no = (reason) => ({ refusal: reason });
	if (!["linux", "darwin"].includes(ctx.platform) || ctx.scope !== "user" || (ctx.platform === "darwin" && ctx.euid === 0)) return no("unsupported");
	if (ctx.which === "receiver" && !ctx.receiverStart) return no("missing-receiver");
	if (ctx.which === "console" && !ctx.consoleEntry) return no("unsafe-entry");
	if (renderRefusal(ctx) !== null) return no("unsafe-deployment");
	const paths = unitPaths(ctx);
	if (ctx.which === "worker" && paths.otherScopeWorkerPaths.some((p) => ctx.fs.existsSync(p))) return no("foreign-service");
	const venue = deploymentVenue(ctx);
	if (venue.error) return no("unsafe-deployment");
	let stack = null;
	if (ctx.platform === "linux" && ctx.which === "worker") {
		stack = await stackFor(ctx, venue, { readKeeper: true });
		if (stack?.error || stack?.valkeyRefusal || stack?.pendingPassword || (stack?.plan.restart?.length ?? 0) > 0 || (stack?.plan.clientsRestarted?.length ?? 0) > 0 || stack?.plan.files.some((f) => f.state === "changed")) return no("unsafe-dependencies");
		if (stack) {
			const foreign = await foreignContainers(stack.plan, (cmd, args) => runQuery(ctx, cmd, args));
			if (foreign.found.length || foreign.unknown.length) return no("unsafe-dependencies");
		}
	}
	const drawn = (own) => (own.platform === "linux" ? renderLinuxUnit(own, stack?.plan.start ?? [], venue.venues ?? null, venue.openshell) : renderPlist(own, { pathDirs: openshellPathDirs(own, venue) }));
	const text = drawn(ctx);
	// Issue #1849: a unit an earlier release rendered names the version's folder of Homebrew's Node, and is setup's own all the same.
	const owns = ctx.execPathNow === ctx.execPath ? [ctx] : [ctx, { ...ctx, execPath: ctx.execPathNow }];
	let before = null;
	if (ctx.fs.existsSync(paths.installPath)) {
		try {
			const st = ctx.fs.lstatSync?.(paths.installPath);
			if (st && (st.isSymbolicLink() || !st.isFile() || st.uid !== ctx.euid || (st.mode & 0o022))) return no("foreign-service");
			before = ctx.fs.readFileSync(paths.installPath, "utf8");
		} catch { return no("foreign-service"); }
		// A hand-edited unit can launch anything this account can launch; it is not a setup-owned service. Issue #1293: one
		// rendered before the worker's PI_SERVICE_MANAGED marker (and the plist header's lines on it, which the receiver's and
		// the console's plists share) differs by those alone and is still setup's own.
		// Issue #1371: one rendered before the umask lines too (`setupOwnRenders`).
		if (!owns.some((own) => setupOwnRenders(drawn(own)).includes(before))) return no("foreign-service");
	}
	if (operation === "install" && before !== null) return no("service-exists");
	if (operation !== "install" && before === null) return no("missing-service");
	let active = false;
	let loaded = false;
	if (ctx.platform === "linux") {
		const manager = await runQuery(ctx, "systemctl", ["--user", "show-environment"]);
		if (manager.code !== 0 || managerEnvRefusal(manager, { home: ctx.home, euid: ctx.euid, user: ctx.user, realpath: ctx.realpath })) return no("manager-unavailable");
		const status = await runQuery(ctx, "systemctl", ["--user", "show", "--property=LoadState,ActiveState,FragmentPath,DropInPaths,WorkingDirectory,ExecStart", paths.name]);
		if (status.code !== 0) return no("manager-unavailable");
		const properties = Object.fromEntries(String(status.stdout).split("\n").map((line) => { const at = line.indexOf("="); return [line.slice(0, at), line.slice(at + 1)]; }));
		if (before !== null) {
			try {
				if (properties.LoadState !== "loaded" || !properties.FragmentPath || ctx.realpath(properties.FragmentPath) !== ctx.realpath(paths.installPath) || properties.DropInPaths !== "" || !properties.WorkingDirectory || ctx.realpath(properties.WorkingDirectory) !== ctx.realpath(ctx.deployDir)) return no("foreign-service");
				const argv = /(?:^|[ ;])argv\[\]=([^;]*);/.exec(properties.ExecStart ?? "")?.[1]?.trim();
				if (!owns.some((own) => argv === execArgvFor(own).join(" "))) return no("foreign-service");
			} catch { return no("foreign-service"); }
		} else if (properties.LoadState && properties.LoadState !== "not-found") return no("foreign-service");
		loaded = properties.LoadState === "loaded";
		active = /^ActiveState=active$/m.test(status.stdout);
	} else {
		const manager = await runQuery(ctx, "launchctl", ["print", `gui/${ctx.euid}`]);
		if (manager.code !== 0) return no("manager-unavailable");
		const status = await runQuery(ctx, "launchctl", ["print", `gui/${ctx.euid}/${paths.name}`]);
		loaded = status.code === 0;
		if (loaded) {
			try {
				const source = /^\s*path = (.+)$/m.exec(status.stdout)?.[1];
				const directory = /^\s*working directory = (.+)$/m.exec(status.stdout)?.[1];
				const argumentsText = /arguments = \{\s*\n([\s\S]*?)\n\s*\}/.exec(status.stdout)?.[1];
				const argv = argumentsText?.split("\n").map((line) => line.trim()).filter(Boolean);
				if (!before || !source || ctx.realpath(source) !== ctx.realpath(paths.installPath) || !directory || ctx.realpath(directory) !== ctx.realpath(ctx.deployDir) || !owns.some((own) => JSON.stringify(argv) === JSON.stringify(["/bin/sh", ctx.wrapperSh, ...execArgvFor(own)]))) return no("foreign-service");
			} catch { return no("foreign-service"); }
		}
		active = status.code === 0 && /state = running/.test(status.stdout);
	}
	return { operation, which: ctx.which, path: paths.installPath, text, before, active, loaded, stack: stack?.plan ?? null, effects: operation === "uninstall" ? [`stop-${ctx.which}`, `remove-${ctx.which}-unit`] : [...(operation === "install" ? [`write-${ctx.which}-unit`] : []), `${operation === "install" ? "start" : operation}-${ctx.which}`, ...(stack?.plan.files.some((f) => f.state === "new") ? ["write-stack-files"] : []), ...(stack?.plan.start ?? []).flatMap((unit) => unit.includes("valkey") ? ["start-valkey"] : unit.includes("proxy") ? ["start-proxy"] : unit.includes("keeper") ? ["start-keeper"] : [])] };
}

/**
 * Where each unit lives (or is looked for) per platform. `otherScopeWorkerPaths` exists only to
 * enforce DES-CONCURRENCY-3 at install time — those locations are READ, never written. On Linux the
 * system-scope check covers both our canonical name and `worker.service`, the name the README's
 * manual `sudo cp` instructions produce: a hand-installed worker is still a second worker.
 */
function unitPaths(ctx) {
	if (ctx.platform === "darwin") {
		const label = `com.pi-dispatch.${ctx.which}`;
		return {
			name: label,
			installPath: join(ctx.home, "Library", "LaunchAgents", `${label}.plist`),
			systemPath: join("/Library/LaunchDaemons", `${label}.plist`),
			otherScopeWorkerPaths: ["/Library/LaunchDaemons/com.pi-dispatch.worker.plist"],
		};
	}
	if (ctx.platform === "linux") {
		const unit = `pi-dispatch-${ctx.which}.service`;
		const userPath = join(ctx.home, ".config", "systemd", "user", unit);
		const systemPath = join("/etc/systemd/system", unit);
		return {
			name: unit,
			userPath,
			systemPath,
			installPath: ctx.scope === "system" ? systemPath : userPath,
			otherScopeWorkerPaths:
				ctx.scope === "system"
					? [join(ctx.home, ".config", "systemd", "user", "pi-dispatch-worker.service")]
					: ["/etc/systemd/system/pi-dispatch-worker.service", "/etc/systemd/system/worker.service"],
		};
	}
	// win32: the unit is an nssm-registered service, not a file this tool addresses. Same-scope
	// detection happens via `nssm status`, and there is no second scope to cross-check.
	return { name: `pi-dispatch-${ctx.which}` };
}

/**
 * Every unit FILE this tool could have installed on this host: every component (the worker, the receiver and, since
 * issue #708, the console), both scopes, plus the
 * `worker.service` name the README's manual `sudo cp` instructions produce (doStatus already counts
 * that one as a real worker unit, so a preflight reading units must too). Derived from unitPaths
 * rather than restated, so the two cannot disagree about where a unit lives.
 *
 * Empty on win32 by construction: there is no file to read there, only `nssm get`.
 */
export function installedUnitPaths(platform, home) {
	if (platform !== "linux" && platform !== "darwin") return [];
	const found = [];
	for (const which of COMPONENTS) {
		const paths = unitPaths({ platform, home, which, scope: "user" });
		found.push({ which, scope: "user", path: platform === "linux" ? paths.userPath : paths.installPath });
		found.push({ which, scope: "system", path: paths.systemPath });
		if (platform === "linux" && which === "worker") found.push({ which, scope: "system", path: "/etc/systemd/system/worker.service" });
	}
	return found;
}

/**
 * The console unit FILE installed for the deployment in `cwd` (issue #708), or null: one of `installedUnitPaths`'
 * console entries whose WorkingDirectory (`readUnitSeam`) is this folder. Shared by doctor and `up`, so the two agree
 * on whether a console service exists. Always null on win32, where the service is nssm's and is asked by name.
 */
export function installedConsoleUnitPath({ platform, home, cwd, fileExists = existsSync, readUnit = (path) => readFileSync(path, "utf8") }) {
	for (const { path, which } of installedUnitPaths(platform, home)) {
		if (which !== "console" || !fileExists(path)) continue;
		try {
			if (readUnitSeam(readUnit(path), platform).deployDir === cwd) return path;
		} catch {}
	}
	return null;
}

/** The states systemd reports for a unit whose process may still be running: anything but inactive or failed. */
const SYSTEMD_STOPPED = Object.freeze(["inactive", "failed"]);

/**
 * Whether one component's service runs on this host (issue #1322, for `backup` and `restore`, which stop the writers
 * through `service stop` and must then see each one stopped before they copy anything). `which` is a COMPONENTS name.
 * Resolves `{ which, name, installed, running, system }`:
 *   - `installed`: the unit this command installs exists (the user scope's file on Linux and macOS; on Windows, nssm
 *     knows the service);
 *   - `running`: true while its process may run (systemd's ActiveState anything but inactive or failed; launchd's
 *     `state = running` or a pid; nssm's SERVICE_RUNNING, _START_PENDING, _STOP_PENDING or _PAUSED), false when it does
 *     not (or, on Windows, when there is no nssm to have installed it), null when the service manager could not be asked
 *     (never taken as stopped);
 *   - `system`: on Linux, a system scope unit of that component that runs (`/etc/systemd/system`, the README's
 *     `worker.service` included for the worker): this tool never runs a root command, so a caller names the `sudo`
 *     line instead. False elsewhere, and where none runs.
 */
export async function serviceUnitState({ which, platform = process.platform, home = homedir(), euid = typeof process.geteuid === "function" ? process.geteuid() : null, spawn = nodeSpawn, fs = SERVICE_FS }) {
	const ctx = { platform, home, which, scope: "user", spawn };
	const paths = unitPaths(ctx);
	const base = { which, name: paths.name, system: false };
	if (platform === "darwin") {
		if (!fs.existsSync(paths.installPath)) return { ...base, installed: false, running: false };
		const res = await runQuery(ctx, "launchctl", ["print", `gui/${euid}/${paths.name}`]);
		if (res.code === null) return { ...base, installed: true, running: null };
		if (res.code !== 0) return { ...base, installed: true, running: false };
		return { ...base, installed: true, running: launchdPrintRuns(res.stdout) };
	}
	if (platform === "linux") {
		const activeState = async (args, unit) => {
			const res = await runQuery(ctx, "systemctl", [...args, "show", "--property=ActiveState", unit]);
			if (res.code !== 0) return null;
			const state = /^ActiveState=(\S*)$/m.exec(res.stdout)?.[1];
			return state === undefined ? null : !SYSTEMD_STOPPED.includes(state);
		};
		const installed = fs.existsSync(paths.userPath);
		const running = installed ? await activeState(["--user"], paths.name) : false;
		const systemUnits = [paths.name, ...(which === "worker" ? ["worker.service"] : [])].filter((u) => fs.existsSync(join("/etc/systemd/system", u)));
		let system = false;
		for (const unit of systemUnits) if ((await activeState([], unit)) !== false) system = unit;
		return { ...base, installed, running, system };
	}
	if (platform === "win32") {
		const res = await runCapture(ctx, "nssm", ["status", paths.name]);
		// No nssm, no service: this command installs every Windows service through it.
		if (res.code === null) return { ...base, installed: false, running: false };
		if (res.code !== 0) return { ...base, installed: false, running: false };
		return { ...base, installed: true, running: /SERVICE_(RUNNING|START_PENDING|STOP_PENDING|PAUSED|CONTINUE_PENDING|PAUSE_PENDING)/.test(res.output) };
	}
	return { ...base, installed: false, running: null };
}

function readTemplate(ctx, name) {
	return ctx.fs.readFileSync(join(ctx.templatesDir, name), "utf8");
}

/**
 * The per-host path substitutions, applied to a TEMPLATE and never to anything a render composed.
 * /opt/pi-dispatch becomes the deployment folder (the cwd this render ran from): WorkingDirectory and
 * EnvironmentFile stay operator territory, never the package dir npm may wipe on update.
 *
 * The ordering matters and used to be wrong. A composed value is already absolute for THIS host, so
 * putting it through these rewrites a path the operator typed rather than a placeholder the template
 * shipped — and an `--env-setup /opt/pi-dispatch/setup-env.sh` on a deployment at /srv/pi-deploy became
 * `. "/srv/pi-deploy/setup-env.sh"`, a file resolveEnvSetup never checked, while the banner above it
 * still named the one that was typed. Substitute first, compose second, and anchor on the substituted
 * form.
 */
function subDeployDir(ctx, text) {
	// Function replacement, here and everywhere below a computed path is the REPLACEMENT: String.replace
	// and replaceAll both read `$&` and its relatives out of a replacement STRING, so a deployment folder
	// holding one would splice itself into the unit. A function replacement is taken literally.
	// `%` doubled (round 1 review of #708): WorkingDirectory= and EnvironmentFile= expand systemd specifiers, so a
	// folder named `a%hb` would run in `a<home>b`. readUnitSeam undoes it. Linux units only: the plist has its own
	// escaping (xmlText), and nssm takes the folder as an argv word.
	return text.replaceAll("/opt/pi-dispatch", () => ctx.deployDir.replace(/%/g, "%%"));
}

/**
 * subDeployDir plus the systemd unit's node: the shipped `/usr/bin/node` literal does not exist on an
 * nvm host. The PLIST deliberately gets only subDeployDir — its header comment SHOWS
 * `<string>/usr/bin/node</string>` as the argv an operator would append by hand, and that prose is
 * meant to keep reading as an example rather than silently becoming this host's node.
 */
function subUnitPaths(ctx, text) {
	return subDeployDir(ctx, text).replaceAll("/usr/bin/node", () => ctx.execPath);
}

/**
 * The receiver refusal, shared by render and install: a null receiverStart means the receiver package
 * is not resolvable from this worker install. Refusing beats rendering — a unit pointing at a
 * nonexistent start.mjs would install cleanly and then crash-loop at boot, which is exactly the failure
 * mode issue #96 shipped for every path.
 */
function refuseMissingReceiver(ctx) {
	return fail(
		ctx.err,
		"the receiver package is not installed here — run: npm install @edgehero/pi-dispatch-receiver (from the deployment folder)",
	);
}

/**
 * The console refusals (issue #708), shared by render and install as the receiver's is: the console package's entry
 * not found, so a unit would name a file that is not there.
 */
function refuseMissingConsole(ctx) {
	// Worded per platform (round 1 review of #708): `findOnPath` reads no Windows directory, so there it did not look.
	const looked =
		ctx.platform === "win32"
			? `${CONSOLE_PACKAGE}/dist/console.mjs does not resolve from this worker's install (on Windows that is the only place looked: the PATH lookup does not run there)`
			: `neither does ${CONSOLE_PACKAGE}/dist/console.mjs resolve from this worker's install, nor is a \`pi-dispatch-console\` on this shell's PATH that is that package's own file (a pnpm or Volta shim is not)`;
	return fail(
		ctx.err,
		`the operator console is not installed where this command can find it: ${looked}. Install it in the same place as this worker, so it resolves from here: npm install -g ${CONSOLE_PACKAGE} when the worker is installed globally, or npm install ${CONSOLE_PACKAGE} in the folder whose node_modules holds this worker (an admin package installed anywhere else is not found), then re-run`,
	);
}

/**
 * Paths a unit cannot carry (round 1 review of #708), refused before anything is rendered, on every component: a control
 * character in the deployment folder (it would end or corrupt the unit line, the XML or the nssm property), surrounding
 * whitespace on Linux (systemd strips it from WorkingDirectory=, so the unit would run in another folder), and on
 * Windows a command word holding a character cmd reads (the wrapper runs its argv as `%*`, where `"` cannot be
 * quoted and `&`, `|`, `<`, `>`, `^` and `%` outside quotes change the command). Everything else is quoted or escaped
 * per form: systemdWord, xmlText, nssm's argv. null when the render can go ahead.
 */
function renderRefusal(ctx) {
	const shown = (c) => (c.charCodeAt(0) < 0x20 || c.charCodeAt(0) === 0x7f ? `\\x${c.charCodeAt(0).toString(16).padStart(2, "0")}` : c);
	const control = /[\x00-\x1f\x7f]/.exec(ctx.deployDir);
	if (control) return fail(ctx.err, `the deployment folder ${JSON.stringify(ctx.deployDir)} holds ${JSON.stringify(shown(control[0]))}, a control character no service unit can carry; run this from a folder without one`);
	if (ctx.platform === "linux" && ctx.deployDir !== ctx.deployDir.trim()) return fail(ctx.err, `the deployment folder ${JSON.stringify(ctx.deployDir)} starts or ends with whitespace, which systemd strips from WorkingDirectory=, so the unit would run in another folder; rename it`);
	// NOT refused (final review of #708): a `--` in the folder, which the plist template also names inside XML comments.
	// plutil accepts it there, and `xmlText` escapes `>`, so a folder can never write the `-->` that would end one;
	// refusing it broke worker installs that had always worked in a folder like ~/my--deploy.
	if (ctx.platform === "win32") {
		for (const word of execArgvFor(ctx)) {
			const bad = /["%&|<>^\x00-\x1f\x7f]/.exec(word);
			if (bad) return fail(ctx.err, `${JSON.stringify(word)} holds ${JSON.stringify(shown(bad[0]))}, which the service's wrapper cannot pass to the command it runs (cmd reads it); move it to a path without one`);
		}
	}
	return null;
}

/**
 * Install only: a console unit started with no operator token in its tokens file would exit 2 on every start (`serve`
 * refuses, so nobody could change anything from it), and RestartPreventExitStatus=2 would then leave it stopped. An
 * install that "succeeds" into a service that never runs is the silent no-op this project refuses, so it is refused
 * here, with the fix. A tokens file that cannot be used at all (missing, too open, invalid) is refused the same way and
 * with its own sentence. `render` does not refuse: it writes nothing, and the unit it shows is right once a token exists.
 */
function refuseConsoleWithoutOperator(ctx) {
	let found;
	try {
		found = ctx.consoleOperators(ctx.deployDir, ctx.platform);
	} catch (err) {
		return fail(ctx.err, `the console's tokens file could not be read (${err?.message ?? err}), so the console would refuse to start; nothing was installed`);
	}
	if (found.refusal) return fail(ctx.err, `${found.refusal}. The console refuses to start without it, so nothing was installed`);
	if (found.operators === 0) {
		return fail(ctx.err, `${found.path} holds no operator token, so \`pi-dispatch-console serve\` would refuse to start (exit 2) and the unit would stay stopped. Add one first: pi-dispatch-console token add --name <you> --role operator --deployment ${ctx.deployDir}`);
	}
	return null;
}

/**
 * The systemd form of the env-setup seam. Three pieces, each load-bearing:
 *
 *   - `exec` keeps systemd watching the WORKER and not a shell in front of it, so an exit 2 arrives as
 *     an exit 2 and RestartPreventExitStatus=2 still sees a real policy refusal. This is the whole
 *     reason the renderer owns this line instead of leaving it to a hand-edit.
 *   - `|| exit 1` maps a failed setup (an expired token, an unreachable manager) onto the
 *     infrastructure code, so systemd retries it under Restart=on-failure inside the StartLimit bound,
 *     and it can never be mistaken for the determinate refusal that must stay stopped. A setup script
 *     that calls `exit 2` ITSELF still exits 2 — sourcing cannot intercept that — which is why
 *     docs/secrets.md tells operators not to.
 *   - `set -a` exports a bare KEY=value, exactly as EnvironmentFile= does, so the seam accepts both an
 *     `export`-style script and raw dotenv output. EnvironmentFile= is untouched and still read first;
 *     this runs after it, so the manager wins over a stale value left in the file.
 *
 * The whole sh script is ONE single-quoted systemd word, which is why resolveEnvSetup refuses a single
 * quote in the path (it would end the word) and a `$` (systemd expands those inside Exec lines whatever
 * the quoting). The inner double quotes are sh's, and they are what makes a path with spaces work.
 * Verified against systemd 252: `systemctl show -p ExecStart` reports argv[] as /bin/sh, -c, and the
 * whole script as one word, and a worker exiting 2 under it reports ExecMainStatus=2 with NRestarts=0.
 */
function composeEnvSetupExec(setup, argv) {
	// The argv inside the script, in sh's double quotes, as it always was, while every word is one that form carries
	// as itself. Otherwise (round 1 review of #708: a deployment folder in the console's argv may hold a space, a `'`,
	// a `$` or a `%`) the argv goes AFTER the script as its own systemd words (`systemdWord`), and the script runs
	// `exec "$@"` (written `$$@`: systemd turns `$$` into `$` whatever the quoting), so nothing typed into a path is
	// ever shell text. The prefix readUnitSeam reads is the same in both forms.
	if (argv.every((a) => !/['"$`\\%\x00-\x1f\x7f]/.test(a))) {
		const command = argv.map((a) => `"${a}"`).join(" ");
		return `/bin/sh -c 'set -a; . "${setup}" || exit 1; set +a; exec ${command}'`;
	}
	return `/bin/sh -c 'set -a; . "${setup}" || exit 1; set +a; exec "$$@"' sh ${argv.map(systemdWord).join(" ")}`;
}

/**
 * One word of a systemd Exec line (systemd.service(5), "Command lines"; systemd.unit(5), "Specifiers"): as it is when it
 * holds only characters systemd reads literally, else in double quotes with `\\` and `"` escaped, `%` written `%%` (a
 * specifier) and `$` written `$$` (variable expansion, which happens inside quotes too). Round 1 review of #708: the
 * console's argv carries the deployment folder, and an unquoted one split at a space and expanded `%h` and `$HOME`.
 * Every path a render held before is a bare word, so those units are byte-identical. A control character cannot be
 * written on one unit line at all; `renderRefusal` refuses it before anything is rendered.
 */
export function systemdWord(word) {
	if (/^[A-Za-z0-9_@+=:,./-]+$/.test(word)) return word;
	return `"${word.replace(/\\/g, "\\\\").replace(/"/g, '\\"').replace(/%/g, "%%").replace(/\$/g, "$$$$")}"`;
}

/**
 * Render worker.service / receiver.service for this host. Targeted substitution of the templates'
 * known literals (see TEMPLATE_PINS); everything else — RestartPreventExitStatus=2, the StartLimit
 * crash-loop bound, KillSignal, TimeoutStopSec — passes through byte-for-byte.
 */
function renderLinuxUnit(ctx, stackUnits = [], venues = null, openshell = null) {
	const { template, templateExec: templateLine } = COMPONENT_TEMPLATES[ctx.which];
	// The ExecStart line is replaced WHOLE, not path-by-path: the template's script path is relative
	// to a repo-root WorkingDirectory that only a checkout has. The rendered unit points at absolute
	// entries that exist in both layouts — cliPath beside this module; the receiver package's ./start
	// export; the console package's dist/console.mjs — so ExecStart works no matter what WorkingDirectory is.
	const argv = execArgvFor(ctx);
	const execStart = `ExecStart=${ctx.envSetup ? composeEnvSetupExec(ctx.envSetup, argv) : argv.map(systemdWord).join(" ")}`;
	// The banner outranks the template's own "TEMPLATE/UNTESTED EXAMPLE — set the PLACEHOLDERs" header,
	// which renders through below (the no-markers design keeps templates byte-usable, so their prose
	// survives): a reader of the rendered unit should know the placeholders are already substituted.
	const seamNote = ctx.envSetup
		? `# ExecStart also runs \`--env-setup ${ctx.envSetup}\` first: sourced with \`set -a\` (a bare\n# KEY=value exports, exactly as EnvironmentFile= does, and it runs AFTER EnvironmentFile so a secrets\n# manager wins over a stale value in .env). A failed setup exits 1, never the exit 2 below, and \`exec\`\n# keeps systemd watching the worker itself. Re-render to change it; do not hand-edit this line.\n`
		: "";
	// Substituted first, then the composed line goes in — see subUnitPaths for why that order is
	// load-bearing. The anchor is the template's own ExecStart put through the same substitutions, which
	// is what it looks like by the time we search for it. Function replacements throughout: a deployment
	// path holding `$&` would otherwise be spliced by String.replace's own syntax.
	const substituted = subUnitPaths(ctx, readTemplate(ctx, template));
	let unit =
		`# rendered by \`pi-dispatch service\` — paths computed for this host from deploy/${template};\n# the template's PLACEHOLDER prose below is already substituted.\n${seamNote}` +
		substituted.replace(subUnitPaths(ctx, templateLine), () => execStart);
	if (ctx.scope === "user") {
		// A systemd --user unit always runs as the invoking user, and systemd REJECTS a User= line in
		// user scope ("Unknown lvalue"); the line must not survive the render. The replacement is a
		// comment so the rendered unit explains its own difference from the shipped template. Anchored
		// to the whole line (^…$) because the template's header comment ALSO says "User=pi" mid-line —
		// a bare replace would rewrite the prose and leave the directive standing.
		unit = unit.replace(
			/^User=pi$/m,
			"# User= stripped by `pi-dispatch service`: a --user unit always runs as the invoking user,\n# and systemd rejects User= in user scope.",
		);
		// multi-user.target exists only in the SYSTEM instance. A user unit enabled into it would
		// symlink into a .wants/ directory no user-instance boot ever walks — enabled but never
		// started. default.target is the user manager's boot target.
		unit = unit.replace("WantedBy=multi-user.target", "WantedBy=default.target");
		// The podman venue's Quadlet units (issue #430), which live in this same user manager, so the worker can be
		// ordered after them. Nothing is added when there are none, which keeps every other render byte-identical.
		const deps = workerUnitDeps(stackUnits, venues?.podmanUsed || !openshell?.used ? {} : { forWhat: "the openshell venue's Valkey on Podman (issue #707)" });
		// Issue #707: the openshell venues' gateway is the `openshell-gateway` USER unit OpenShell's package ships, in this
		// same user manager, so the worker pulls it in at boot. `Wants=`, never `Requires=`, for workerUnitDeps' reason: a
		// gateway that fails to start must not stop the worker, whose boot says why (and whose other venues still run).
		// NO `After=`, the obvious companion, REJECTED (review round 1 of #715, measured with `systemd-analyze --user verify
		// default.target`): the 0.1.4 deb's unit has `After=default.target` and `WantedBy=default.target`, and the worker is
		// WantedBy default.target too, so default.target -> worker -> gateway -> default.target is an ordering cycle, and
		// systemd breaks it by deleting the worker's start job. Unordered is safe: a gateway down at boot is only logged
		// (`openshell_gateway_down_at_boot`), and every job reads it again before it spends.
		const gatewayDeps = openshell?.used ? `# Added by \`pi-dispatch service install\` for the openshell venue (issue #707): the gateway's own user unit, pulled\n# in but NOT ordered (its unit is After=default.target, so an After= here is an ordering cycle).\nWants=${OPENSHELL_GATEWAY_UNIT}\n` : "";
		if (deps || gatewayDeps) unit = unit.replace("\nWants=network-online.target\n", () => `\nWants=network-online.target\n${deps}${gatewayDeps}`);
		// The template's own words, made true for a podman deployment (round 2 nit): its Description says jobs launch
		// via docker, and its comment says Valkey is not ordered here. Both anchors are TEMPLATE_PINS. Issue #707: and for
		// an openshell one, whose jobs run in the gateway's sandboxes on its engine.
		if (venues?.podmanUsed || openshell?.used) {
			const runtimes = [venues?.localUsed ? "docker" : null, venues?.podmanUsed ? "rootless podman" : null, openshell?.used ? `an OpenShell gateway on ${openshell.engine}` : null].filter(Boolean);
			const runtime = runtimes.length > 1 ? `${runtimes.slice(0, -1).join(", ")} and ${runtimes.at(-1)}` : runtimes[0];
			unit = unit.replace(WORKER_DESCRIPTION, () => `Description=pi-dispatch worker (drains the job queue on the host; launches job containers via ${runtime})`);
			if (stackUnits.includes(QUADLET_FILES.valkey.unit)) {
				unit = unit.replace(WORKER_VALKEY_COMMENT, () => (venues?.podmanUsed ? "# Valkey is the podman venue's Quadlet unit in this same user manager, so the worker is ordered after it\n# (the Wants=/After= lines `pi-dispatch service install` added below).\n" : "# Valkey is a Quadlet unit in this same user manager (the openshell venue's engine is Podman), so the worker is\n# ordered after it (the Wants=/After= lines `pi-dispatch service install` added below).\n"));
			}
			// Nothing of this deployment runs on docker: no `local` venue, and the gateway's engine is Podman.
			if (openshell?.used && openshell.engine === "podman" && !venues?.localUsed) unit = unit.replace(WORKER_AFTER, () => "After=network-online.target");
		}
	} else {
		unit = unit.replace(/^User=pi$/m, () => `User=${ctx.user}`);
	}
	return unit;
}

/**
 * Render the launchd plist for this host. For --receiver the worker plist is DERIVED, not a second
 * template: same KeepAlive/ExitTimeOut shape, label and log names swapped, and the shared wrapper given
 * the receiver's exec argv instead of the worker's. The wrapper's exit-2 conversion is LOAD-BEARING for
 * the receiver too, not the no-op an earlier version of this comment claimed: since
 * receiver/src/cli.mjs gained entryExitCode, a determinate receiver refusal exits EXIT_POLICY (2), and
 * the wrapper's conversion to a clean 0 is exactly what KeepAlive/SuccessfulExit=false reads as
 * "leave it stopped" -- launchd's only way to spell RestartPreventExitStatus=2.
 */
function renderPlist(ctx, { pathDirs = [] } = {}) {
	// Substituted before anything composed goes in (subDeployDir): the two anchors below are therefore
	// written in their post-substitution form, and PI_ENV_SETUP can no longer be rewritten into a path
	// the operator never typed. Only subDeployDir here — the template's /usr/bin/node is example prose.
	// Every string this render puts into the XML is escaped (`xmlText`, round 1 review of #708): a deployment folder
	// or a package path holding `&` or `<` produced a plist launchd refuses to load. No-op for every other path, so
	// those renders are byte-identical to before.
	let plist = readTemplate(ctx, "com.pi-dispatch.worker.plist").replaceAll("/opt/pi-dispatch", () => xmlText(ctx.deployDir));
	// One wrapper, two daemons: the exec argv IS the difference now. The wrapper sources ./.env in the
	// unit's WorkingDirectory and runs exactly these arguments — no `receiver` selector flag, no paths
	// guessed inside the wrapper (issue #96: the wrapper's self-relative guess broke under npm install).
	const execArgv = execArgvFor(ctx);
	if (ctx.which !== "worker") {
		// The console (issue #708) is derived exactly as the receiver is: `serve`'s refusals exit 2, which the wrapper
		// turns into the clean exit KeepAlive leaves stopped.
		plist = plist
			.replace("<string>com.pi-dispatch.worker</string>", () => `<string>com.pi-dispatch.${ctx.which}</string>`)
			.replaceAll("worker.out.log", () => `${ctx.which}.out.log`)
			.replaceAll("worker.err.log", () => `${ctx.which}.err.log`);
	}
	// The template's two-element ProgramArguments (sh + wrapper) becomes sh + the PACKAGE's wrapper +
	// the command: absolute node, absolute script. The wrapper path is module-relative (templatesDir),
	// so it exists in a checkout AND under node_modules — unlike the old repo-root guess.
	plist = plist.replace(
		`<string>${xmlText(ctx.deployDir)}/deploy/worker-env-wrapper.sh</string>`,
		() =>
			[
				`<string>${xmlText(ctx.wrapperSh)}</string>`,
				READS_OWN_DOTENV.includes(ctx.which) ? "<!-- the command the wrapper execs in WorkingDirectory (it sources no .env for the console: PI_WRAPPER_NO_DOTENV below) - absolute paths, nothing guessed -->" : "<!-- the command the wrapper execs after sourcing ./.env in WorkingDirectory - absolute paths, nothing guessed -->",
				...execArgv.map((a) => `<string>${xmlText(a)}</string>`),
			].join("\n\t\t"),
	);
	// launchd's default PATH is /usr/bin:/bin — an nvm or Homebrew node is invisible to it. The exec
	// argv above pins THIS node absolutely, but the worker's own children (npx-style hooks, tooling
	// that spawns bare `node`) still resolve via PATH; prepending the render node's directory keeps
	// them on the SAME binary. PATH is configuration, not a secret: the template's deliberate
	// no-EnvironmentVariables stance is about credentials, which still live only in .env.
	// The dict is built as a list so the seam below can extend it without a second anchor. Everything
	// in it is a PATH; nothing in it is a credential, which is what keeps this file committable.
	// Issue #707: and the directories of the CLIs a venue spawns by name (the openshell CLI, resolved from this shell's
	// PATH at install time), which launchd's PATH cannot see either: a Homebrew `openshell` is in /opt/homebrew/bin.
	// With none, the line is byte-identical to the one before (review round 1 of #715), node in /usr/bin included.
	const fixed = ["/usr/bin", "/bin", "/usr/sbin", "/sbin"];
	const extra = [...new Set(pathDirs)].filter((d) => d !== dirname(ctx.execPath) && !fixed.includes(d));
	const envEntries = ["\t\t<key>PATH</key>", `\t\t<string>${xmlText([dirname(ctx.execPath), ...extra, ...fixed].join(":"))}</string>`];
	if (ctx.which === "relay") envEntries.push("\t\t<key>PI_WRAPPER_NO_DOTENV</key>", "\t\t<string>1</string>", PLIST_RELAY_MANAGED_ENTRY);
	if (ctx.which === "console") {
		// Issue #708 (round 1 review): the console reads the deployment's .env itself (`serve --deployment`), only its own
		// keys and only from a file no other account can change, so the wrapper must not source the whole file into its
		// environment (every worker secret, each read as this "shell's" and so winning over the file). The wrapper tests
		// this before its load; PI_ENV_SETUP below still runs when configured.
		envEntries.push("\t\t<key>PI_WRAPPER_NO_DOTENV</key>", "\t\t<string>1</string>");
		// Issue #1293 (PR 4): a service manager runs this console, so it may restart itself (exit 75 restarts it).
		envEntries.push(PLIST_CONSOLE_MANAGED_ENTRY);
	}
	// Issue #1293: a service manager runs this worker, so it may restart itself when a person asks (exit 75 restarts it).
	if (ctx.which === "worker") envEntries.push(PLIST_MANAGED_ENTRY);
	if (ctx.envSetup) {
		// launchd has no EnvironmentFile and no shell in front of ProgramArguments, so the seam is a
		// VARIABLE the wrapper reads rather than a composed command line: nothing here has to be quoted
		// for a shell, and ProgramArguments stays byte-identical to the default render. The wrapper
		// sources it AFTER ./.env, so a secrets manager wins over a stale key left in the file.
		envEntries.push(
			"\t\t<!-- `pi-dispatch service --env-setup`: worker-env-wrapper.sh sources this file after ./.env.\n\t\t     A path, not a credential. Re-render to change it. -->",
			"\t\t<key>PI_ENV_SETUP</key>",
			`\t\t<string>${xmlText(ctx.envSetup)}</string>`,
		);
	}
	const workingDir = `<key>WorkingDirectory</key>\n\t<string>${xmlText(ctx.deployDir)}</string>`;
	plist = plist.replace(
		workingDir,
		() =>
			`${workingDir}\n\n\t<!-- Injected by \`pi-dispatch service\`: launchd's default PATH cannot see an nvm/Homebrew node,\n\t     and child processes may call bare \`node\`. Not a secrets dict - credentials still live only\n\t     in .env (see the header comment). -->\n\t<key>EnvironmentVariables</key>\n\t<dict>\n` +
			`${envEntries.join("\n")}\n\t</dict>`,
	);
	return plist;
}

/**
 * The nssm command sequence — deploy/nssm-install.cmd's exact steps with computed paths: the service
 * Application is the PACKAGE's .cmd wrapper, its AppParameters are the exec argv (<node> <script> …)
 * the wrapper now runs verbatim, and AppDirectory is the deployment folder so the wrapper finds ./.env
 * there (the same WorkingDirectory contract as launchd). Values that carry semantics
 * (AppStopMethodConsole 15000, AppThrottle 5000, AppExit Default Restart, AppExit 2 Exit) mirror the
 * template byte-for-byte and are pinned. Backslashes on purpose where paths are BUILT here: this argv
 * reaches nssm on a real Windows host, where deployDir is already a Windows path (wrapperCmd and
 * cliPath come from win32 path.join and need no help).
 */
function nssmSequence(ctx) {
	const service = `pi-dispatch-${ctx.which}`;
	const logDir = `${ctx.deployDir}\\logs`;
	const execArgv = execArgvFor(ctx);
	// One property, several NAME=VALUE words: the env-setup seam, the console's no-dotenv switch (issue #708), and the
	// worker's service-manager marker (issue #1293: it may restart itself, exit 75, which `AppExit Default Restart` restarts).
	const extra = [...(ctx.envSetup ? [`PI_ENV_SETUP=${ctx.envSetup}`] : []), ...(READS_OWN_DOTENV.includes(ctx.which) ? ["PI_WRAPPER_NO_DOTENV=1"] : []), ...(RESTARTS_ITSELF.includes(ctx.which) ? ["PI_SERVICE_MANAGED=1"] : [])];
	return {
		service,
		commands: [
			["install", service, ctx.wrapperCmd, ...execArgv],
			["set", service, "AppDirectory", ctx.deployDir],
			// Same seam as the plist's EnvironmentVariables dict, for the same reason: nssm takes a
			// NAME=VALUE with no shell between it and the wrapper, so the path needs no quoting and
			// AppParameters stays byte-identical to the default render.
			// The console's PI_WRAPPER_NO_DOTENV (issue #708) travels the same way, in the same one property (nssm takes
			// several NAME=VALUE words there).
			...(extra.length > 0 ? [["set", service, "AppEnvironmentExtra", ...extra]] : []),
			["set", service, "AppStdout", `${logDir}\\${ctx.which}.out.log`],
			["set", service, "AppStderr", `${logDir}\\${ctx.which}.err.log`],
			["set", service, "AppStopMethodConsole", "15000"],
			["set", service, "AppThrottle", "5000"],
			["set", service, "AppExit", "Default", "Restart"],
			["set", service, "AppExit", "2", "Exit"],
		],
	};
}

/**
 * Does this worker deployment run the podman venue, per the `.env` its unit loads? `{ used: false }`, `{ error }`,
 * or `{ used: true, venues, env }`. Only the worker has a stack: the receiver runs no job and needs no Podman.
 *
 * The keys come from the deployment's `.env`, the file the unit's `EnvironmentFile=` loads, read the way that loader
 * reads it (`readStackKeys`, shared with `up`). NOT this shell's environment: nothing in this project loads `.env` into
 * a process (docs/secrets.md), so a shell that exports PI_BACKENDS=podman says nothing about what the SERVICE will
 * run, and installing Quadlet units off it would stand up a stack for a worker that then runs docker. A key an
 * `--env-setup` script exports is invisible here for the same reason, which docs/podman.md says.
 *
 * On macOS and Windows the answer decides only a NOTE (the venue runs only on Linux, so there is no stack to
 * install), so it is read with that platform's own loader (the wrapper sources the file with sh; the cmd wrapper
 * splits it) and a file it cannot read there is not a refusal: refusing an install over a key that could change
 * nothing about it would be a refusal with no remedy.
 */
const NO_OPENSHELL = Object.freeze(openshellSetupOf(null));

function deploymentVenue(ctx) {
	if (ctx.which !== "worker") return { used: false, openshell: NO_OPENSHELL };
	const envPath = join(ctx.deployDir, ".env");
	const linux = ctx.platform === "linux";
	let fileKeys = {};
	if (ctx.fs.existsSync(envPath)) {
		let text;
		try {
			// Bytes, not text: `readStackKeys` checks what systemd refuses to load before it decodes (issue #447).
			text = ctx.fs.readFileSync(envPath);
		} catch (err) {
			if (!linux) return { used: false, openshell: NO_OPENSHELL };
			return { error: `cannot read ${envPath} to learn whether this deployment runs the podman venue: ${err?.message}` };
		}
		const loader = linux ? "systemd" : ctx.platform === "darwin" ? "shell" : "cmd";
		const read = readStackKeys(text, { loader, path: envPath });
		if (read.error) return linux ? { error: read.error } : { used: false, openshell: NO_OPENSHELL };
		fileKeys = read.keys;
		// Issue #464: where the worker's queue is, and whether a Valkey another uid holds may be it (PI_VALKEY_SHARED), as
		// the service reads them, for the Valkey rule (`decideValkey`). A line the loaders read differently is refused,
		// naming what in it is the problem, rather than guessed at.
		const valkey = readValkeyKeys(text, { loader, path: envPath });
		if (valkey.error) return linux ? { error: valkey.error } : { used: false, openshell: NO_OPENSHELL };
		fileKeys = { ...fileKeys, ...valkey.keys };
	}
	// Refused here, unlike doctor's venuesOf, which reads an unparseable list as `local`: doctor then reports the parse,
	// but an install that guessed would write a unit and a stack for a deployment the worker refuses to boot.
	try {
		parseBackendList(fileKeys.PI_BACKENDS);
	} catch (err) {
		return linux ? { error: `${envPath}: ${err.message}` } : { used: false, openshell: NO_OPENSHELL };
	}
	const venues = venuesOf(fileKeys);
	// Issue #707: the openshell venues' setup by the one rule `up` follows (`openshellSetupOf`): which engine, and whether
	// this deployment's Valkey is a Quadlet unit on it. An engine the worker refuses at boot is refused here too, on Linux,
	// rather than installing a unit that starts into that refusal.
	const openshell = openshellSetupOf(venues, fileKeys);
	if (openshell.engineError && linux) return { error: `${envPath}: ${openshell.engineError}` };
	return { used: venues.podmanUsed, venues, env: fileKeys, openshell };
}

/**
 * The refusal for the podman venue in SYSTEM scope. Not "podman cannot run under a system unit": a system unit with
 * `User=` runs rootless Podman fine (measured, docs/podman.md step 2). The stack is the problem. Its Quadlet units
 * belong to the account's own user manager, and a system unit cannot `Wants=`/`After=` a unit of another manager, so
 * the worker would race its own queue at every boot; and installing them means writing into a user's config from a
 * command whose system-scope doctrine is to write nothing. User scope with linger does both properly.
 */
/**
 * The refusal for an openshell venue in SYSTEM scope (issue #707), as podman's: the gateway is the `openshell-gateway` USER
 * unit, which a system unit cannot order itself after, and the CLI the worker drives keeps its gateway registration under
 * that user's own config directory, which a system unit's environment does not point at.
 */
function refuseOpenshellSystemScope(ctx) {
	return fail(
		ctx.err,
		`PI_BACKENDS in ${join(ctx.deployDir, ".env")} lists an openshell venue, and its gateway runs as ${OPENSHELL_GATEWAY_UNIT}, a unit of the worker account's OWN user manager, which a system unit cannot order itself after; the openshell CLI also keeps its gateway registration under that account's home. Install in user scope (drop --system) with linger on:  sudo loginctl enable-linger ${ctx.user}`,
	);
}

function refusePodmanSystemScope(ctx) {
	return fail(
		ctx.err,
		`PI_BACKENDS in ${join(ctx.deployDir, ".env")} lists podman, and the podman venue's stack (Valkey, the egress proxy) runs as Quadlet units in the worker account's OWN user manager, which a system unit cannot order itself after. Install in user scope (drop --system) with linger on:  sudo loginctl enable-linger ${ctx.user}\nOr keep a hand-written system unit and start the stack by hand (docs/podman.md, steps 6 and 7).`,
	);
}

/**
 * The podman venue's stack for this install: which parts, rendered, with the actions that install them. `{ error }`
 * for what cannot be installed, else `{ components, plan, notes }`. The Valkey rule differs from `up`'s on purpose:
 * `up` starts what is not running, while an install also keeps (and orders the worker after) a Valkey unit an
 * earlier run already installed, even though that Valkey is now the thing listening.
 */
async function podmanStackFor(ctx, venue, { readKeeper = false, egress = true } = {}) {
	let armed;
	try {
		// `egress: false` (issue #707): the openshell venue's Valkey alone, with no proxy and no keeper, whatever PI_EGRESS says.
		armed = egress ? egressArmed(venue.env) : false;
	} catch (err) {
		return { error: `${join(ctx.deployDir, ".env")}: ${err.message}` };
	}
	const installed = ctx.fs.existsSync(join(quadletDir(ctx.home), QUADLET_FILES.valkey.file));
	// Issue #464: a listener on any address VALKEY_URL reaches is taken to be this deployment's Valkey only when it is
	// this account's (its uid, or a subordinate uid its containers run as), or PI_VALKEY_SHARED=1 in .env says it is
	// shared on purpose; anything else is refused, not forceably (`stackRefusal`).
	const valkey = await decideValkey({
		venues: venue.venues,
		url: venue.env.VALKEY_URL,
		installed,
		probeTcp: ctx.probeTcp,
		lookup: ctx.lookup,
		interfaces: ctx.interfaces,
		euid: ctx.euid,
		user: ctx.user,
		shared: valkeySharedOn(venue.env[VALKEY_SHARED_KEY]),
		subuids: readSubuidRanges({ user: ctx.user, euid: ctx.euid, fs: ctx.fs, run: ctx.runSync }),
		fs: ctx.fs,
		ownerName: (uid) => passwdNameFrom(ctx.fs, uid),
		envPath: join(ctx.deployDir, ".env"),
	});
	if (valkey.error) return { error: valkey.error };
	// Issue #468: the password the Quadlet Valkey starts with, when this install includes it: the deployment's own
	// VALKEY_PASSWORD, or a new one this install writes into .env (never over a value), unless the Valkey is shared or
	// the operator's own (`valkeyPasswordDecision`). Generated here, written by doInstall once nothing refuses; `render`
	// writes nothing and shows the password file by its name alone.
	let valkeyPassword = null;
	let pendingPassword = null;
	const passwordNotes = [];
	if (valkey.include) {
		const decided = valkeyPasswordDecision(venue.env, { envPath: join(ctx.deployDir, ".env") });
		if (decided.error) return { error: decided.error };
		if (decided.note) passwordNotes.push(decided.note);
		if (decided.generate) pendingPassword = ctx.newPassword();
		valkeyPassword = decided.password ?? pendingPassword;
	}
	const components = stackComponents({ venues: venue.venues, env: venue.env, includeValkey: valkey.include, armed, valkeyPort: valkey.port, valkeyListen: venue.env[VALKEY_LISTEN_KEY] || null, valkeyPassword });
	components.notes.push(...valkey.notes, ...passwordNotes);
	// Gate round 2: the service reads PI_VALKEY_SHARED from .env alone, so a shell export says nothing; named, not honoured.
	if (typeof ctx.env[VALKEY_SHARED_KEY] === "string") components.notes.push(sharedShellIgnored(ctx.env[VALKEY_SHARED_KEY], join(ctx.deployDir, ".env")));
	// The keeper, read as `up` reads it (PR #463 final review), install only (render spawns nothing): a Quadlet keeper
	// whose file is already there and unchanged but that does not hold (stopped, paused, off its bridge) is RESTARTED,
	// since `start` over it is a no-op for a paused one and would say nothing of the proxy either way; the plan then
	// restarts our proxy after it (planStack), or the install names the operator's own proxy to restart.
	let restartUnits = [];
	if (readKeeper && components.keeper && ctx.fs.existsSync(join(quadletDir(ctx.home), QUADLET_FILES.keeper.file))) {
		const keeper = judgeNetnsKeeper(await runQuery(ctx, "podman", ["inspect", NETNS_KEEPER_FORMAT, NETNS_KEEPER]));
		if (!keeper.holds) restartUnits = [QUADLET_FILES.keeper.unit];
	}
	let plan = planStack({ components, templatesDir: ctx.templatesDir, deployDir: ctx.deployDir, home: ctx.home, fs: ctx.fs, restartUnits });
	if (plan.error) return { error: plan.error };
	// Issue #468: a Valkey that already ran and now gets a new password (an upgrade from a deployment that had none) is one
	// its running clients can no longer talk to, so the worker and the receiver units this account runs are restarted
	// after it. Asked only then (install only; render spawns nothing), and only of units the manager says are active.
	const secret = plan.files.find((f) => f.kind === "secret");
	const valkeyFile = plan.files.find((f) => f.unit === QUADLET_FILES.valkey.unit && f.path.endsWith(".container"));
	if (readKeeper && secret && secret.state !== "same" && valkeyFile && valkeyFile.state !== "new") {
		const active = [];
		for (const unit of ["pi-dispatch-worker.service", "pi-dispatch-receiver.service"]) {
			const res = await runQuery(ctx, "systemctl", ["--user", "is-active", unit]);
			if (res.code === 0 && String(res.stdout ?? "").trim() === "active") active.push(unit);
		}
		if (active.length > 0) plan = planStack({ components, templatesDir: ctx.templatesDir, deployDir: ctx.deployDir, home: ctx.home, fs: ctx.fs, restartUnits, restartAfterValkey: active });
	}
	return { components, plan, notes: components.notes, venues: venue.venues, proxy: egressProxyName(venue.env), valkeyRefusal: valkey.refusal, pendingPassword };
}

async function doRender(ctx) {
	if (ctx.which === "receiver" && !ctx.receiverStart) return refuseMissingReceiver(ctx);
	if (ctx.which === "console" && !ctx.consoleEntry) return refuseMissingConsole(ctx);
	const unrenderable = renderRefusal(ctx);
	if (unrenderable !== null) return unrenderable;
	const paths = unitPaths(ctx);
	if (ctx.platform === "darwin") {
		ctx.out(`# → ${paths.installPath}\n`);
		ctx.out(renderPlist(ctx, { pathDirs: openshellPathDirs(ctx, deploymentVenue(ctx)) }));
		ctx.out(
			ctx.which === "relay"
				? "\n# note: ProgramArguments runs the package's worker-env-wrapper.sh, which (PI_WRAPPER_NO_DOTENV=1) sources NO\n# .env for the model relay: it reads its own few settings from it, and is given no secret.\n"
			: ctx.which === "console"
				? "\n# note: ProgramArguments runs the package's worker-env-wrapper.sh, which (PI_WRAPPER_NO_DOTENV=1) sources NO\n# .env for the console: `serve --deployment` reads the console's own keys from it. The wrapper converts serve's\n# refusal (exit 2) into a clean exit, so KeepAlive leaves it stopped instead of relaunching it.\n"
				: "\n# note: ProgramArguments runs the package's worker-env-wrapper.sh, which sources ./.env in the\n# WorkingDirectory above and then runs the argv that follows it — launchd has no EnvironmentFile.\n# The wrapper also converts a policy refusal (exit 2, EXIT_POLICY) into a clean exit, so KeepAlive\n# never relaunch-loops a refusal into a provider bill.\n",
		);
		if (ctx.envSetup) {
			ctx.out(
				`# note: --env-setup is delivered as PI_ENV_SETUP above. The wrapper sources ${ctx.envSetup} AFTER\n# ./.env, so your manager wins over a stale value in the file, and a missing or failing script exits 1\n# rather than the exit 2 that means a policy refusal. With it set, ./.env becomes optional.\n`,
			);
		}
		return 0;
	}
	if (ctx.platform === "linux") {
		const venue = deploymentVenue(ctx);
		if (venue.error) return fail(ctx.err, venue.error);
		if (ctx.scope === "system" && venue.used) return refusePodmanSystemScope(ctx);
		if (ctx.scope === "system" && venue.openshell.used) return refuseOpenshellSystemScope(ctx);
		const stack = await stackFor(ctx, venue);
		if (stack?.error) return fail(ctx.err, stack.error);
		ctx.out(`# → ${paths.installPath}\n`);
		ctx.out(renderLinuxUnit(ctx, stack?.plan.start ?? [], venue.venues ?? null, venue.openshell));
		// The proxy's rules copy is named, not printed (round 3 nit): it is the package's egress-proxy.conf verbatim, and
		// 4.7 KB of squid configuration under a "Quadlet" heading read as a unit file.
		for (const f of stack?.plan.files ?? []) {
			if (f.kind === "conf") ctx.out(`\n# → ${f.path} (the egress proxy's rules: install copies the package's egress-proxy.conf here, unchanged)\n`);
			// Issue #468: the password file is NAMED, never printed: render output lands in scrollbacks and bug reports.
			else if (f.kind === "secret") ctx.out(`\n# → ${f.path} (mode 0600: ${VALKEY_PASSWORD_KEY} for the Quadlet Valkey, ${f.text.includes(`${VALKEY_PASSWORD_KEY}=\n`) ? "empty, so it starts without a password" : "from .env or generated into it at install; the value is not shown"})\n`);
			else ctx.out(`\n# → ${f.path} (Quadlet, podman venue)\n${f.text}`);
		}
		for (const note of stack?.notes ?? []) ctx.out(`# note: ${note}\n`);
		if (stack?.valkeyRefusal) ctx.out(`# note: install refuses this: ${stack.valkeyRefusal.text}\n`);
		return 0;
	}
	const { service, commands } = nssmSequence(ctx);
	ctx.out("The nssm sequence for this host (nssm.exe: https://nssm.cc, or `winget install nssm`):\n\n");
	for (const args of commands) ctx.out(`  nssm ${quoteArgs(args)}\n`);
	ctx.out(`  nssm start ${service}\n`);
	return 0;
}

async function doInstall(ctx) {
	if (ctx.which === "receiver" && !ctx.receiverStart) return refuseMissingReceiver(ctx);
	if (ctx.which === "console" && !ctx.consoleEntry) return refuseMissingConsole(ctx);
	const unrenderable = renderRefusal(ctx);
	if (unrenderable !== null) return unrenderable;
	if (ctx.which === "console") {
		const refused = refuseConsoleWithoutOperator(ctx);
		if (refused !== null) return refused;
	}
	const paths = unitPaths(ctx);

	// THE refusal, worker only: one worker per docker daemon (DES-CONCURRENCY-3). The worker's boot
	// reaper treats every running pi-job container as an orphan of its OWN previous life and kills it,
	// so a second worker — even in the other scope — would reap the first worker's live jobs on every
	// restart. Receivers are exempt: a second receiver is pointless, not destructive.
	if (ctx.which === "worker") {
		const other = paths.otherScopeWorkerPaths?.find((p) => ctx.fs.existsSync(p));
		if (other) {
			return fail(
				ctx.err,
				`a worker unit already exists in the other scope: ${other}\n` +
					"one worker per docker daemon (DES-CONCURRENCY-3): the worker's boot reaper kills every pi-job container it did not start, so a second worker would kill the first's live jobs. Remove that unit first.",
			);
		}
	}

	const venue = deploymentVenue(ctx);
	if (venue.error) return fail(ctx.err, venue.error);
	// Issue #707: no OpenShell gateway exists for Windows (the pinned release's assets were checked), so a worker unit for
	// this deployment would start into a venue that cannot run here. Refused before anything is written.
	if (ctx.platform === "win32" && venue.openshell.used) return fail(ctx.err, OPENSHELL_NO_WINDOWS);
	if (ctx.platform === "darwin" || ctx.platform === "win32") {
		const code = ctx.platform === "darwin" ? await installDarwin(ctx, paths, venue) : await installWindows(ctx);
		// Said, never silently skipped: the venue refuses every host that is not Linux (podman-platform), so there is
		// no stack to install here, and a deployment listing it should know why nothing about Podman happened.
		if (code === 0 && venue.used) ctx.out("note: PI_BACKENDS lists podman, and the podman venue runs only on Linux (it refuses this host as podman-platform), so no podman stack was installed here\n");
		return code;
	}
	if (ctx.scope === "system") return venue.used ? refusePodmanSystemScope(ctx) : venue.openshell.used ? refuseOpenshellSystemScope(ctx) : installLinuxSystem(ctx, paths);
	let foreign = [];
	const stack = await stackFor(ctx, venue, { readKeeper: true });
	if (stack) {
		if (stack.error) return fail(ctx.err, stack.error);
		// Every stack refusal first, the unit's own among them, so installLinuxUser's unit check never fires alone.
		const refused = await stackRefusal(ctx, paths, stack);
		if (refused.error) return fail(ctx.err, refused.error);
		foreign = refused.foreign;
	}
	return installLinuxUser(ctx, paths, stack, foreign, venue);
}

/**
 * The Quadlet stack this deployment's worker unit is installed with, or null: the podman venue's (Valkey, the proxy and
 * the keeper, by their own rules), or, for an openshell venue on Podman that no `local` or `podman` venue decides the
 * queue for, its Valkey alone (issue #707, `openshellSetupOf`'s `valkeyEngine`), with no proxy and no keeper.
 */
async function stackFor(ctx, venue, opts = {}) {
	if (venue.used) return podmanStackFor(ctx, venue, opts);
	if (venue.openshell?.valkeyEngine === "podman") return podmanStackFor(ctx, venue, { ...opts, egress: false });
	return null;
}

/**
 * The directory of the `openshell` CLI as this shell finds it (issue #707), for the plist's PATH: launchd's own PATH
 * cannot see a Homebrew install, and the worker spawns the CLI by name. Empty where no openshell venue is blessed, or
 * where it is not found (then `installDarwin` says so).
 */
function openshellPathDirs(ctx, venue) {
	if (!venue?.openshell?.used) return [];
	const found = ctx.findBin("openshell");
	// A directory the plist cannot carry as written (review round 1 of #715): `&`, `<`, `>`, `"` or a control byte would
	// break or change the XML, the refusal `--env-setup` makes for the same file. Left out, and said by installDarwin.
	return found && !ENV_SETUP_REFUSALS.darwin.re.test(dirname(found)) ? [dirname(found)] : [];
}

async function installDarwin(ctx, paths, venue = null) {
	// Root refusal (the svc.sh darwin precedent): sudo would bootstrap into ROOT's gui domain and
	// write root's LaunchAgents — a unit the operator's own session neither sees nor controls, running
	// outside the login session that owns Docker Desktop.
	if (ctx.euid === 0) {
		return fail(
			ctx.err,
			"refusing to run as root on macOS: the unit belongs in YOUR ~/Library/LaunchAgents, bootstrapped into your gui domain — sudo would install it for root, outside the login session that owns Docker Desktop. Re-run without sudo.",
		);
	}
	const existed = ctx.fs.existsSync(paths.installPath);
	if (existed && !ctx.force) {
		return fail(ctx.err, `${paths.installPath} already exists — pass --force to replace and re-bootstrap it (same non-clobber contract as init)`);
	}
	if (existed) {
		// --force replaces a possibly-loaded unit: bootstrap refuses an already-loaded label, so boot
		// the old copy out first. "Not loaded" is a fine answer — the nonzero exit is ignored.
		await run(ctx, "launchctl", ["bootout", `gui/${ctx.euid}/${paths.name}`]);
	}
	// Issue #464: a write that fails is said, with what this run left, rather than thrown out of the command. The plist
	// is the one file this path writes, so a failure leaves none of ours (a failed write is put back like the Linux path's).
	const journal = [];
	try {
		ctx.fs.mkdirSync(dirname(paths.installPath), { recursive: true });
		// launchd creates the StandardOutPath FILES but not their parent directory: without this the job
		// spawns and dies with its error unwritable. Done at install, not render: render stays read-only.
		ctx.fs.mkdirSync(join(ctx.deployDir, "logs"), { recursive: true });
		journalWrite(ctx.fs, journal, paths.installPath, renderPlist(ctx, { pathDirs: openshellPathDirs(ctx, venue) }));
	} catch (err) {
		return fail(ctx.err, `could not write ${paths.installPath} (${err?.message ?? err}), so nothing was installed: ${describeRollBack(rollBackWrites(ctx.fs, journal))}`);
	}
	const bootstrap = await run(ctx, "launchctl", ["bootstrap", `gui/${ctx.euid}`, paths.installPath]);
	if (bootstrap !== 0) {
		return fail(ctx.err, `launchctl bootstrap failed (exit ${bootstrap}) — the plist is written; retry by hand: launchctl bootstrap gui/${ctx.euid} ${paths.installPath}`);
	}
	const enable = await run(ctx, "launchctl", ["enable", `gui/${ctx.euid}/${paths.name}`]);
	if (enable !== 0) return fail(ctx.err, `launchctl enable gui/${ctx.euid}/${paths.name} failed (exit ${enable})`);
	ctx.out(`installed ${paths.name} → ${paths.installPath} (bootstrapped into gui/${ctx.euid}; RunAtLoad starts it now and on login)\n`);
	// The honest note: no pretending a LaunchAgent is a boot daemon. It is the right fit anyway.
	// The Docker Desktop reason is the worker's (issue #708): the console starts no container, and telling its operator
	// about a docker socket would explain a choice by a fact that does not apply to it.
	ctx.out(
		ctx.which === "console"
			? "note: a LaunchAgent is LOGIN-scoped — it runs while you are logged in, not from boot, which is when a browser on this Mac can reach it.\n"
			: "note: a LaunchAgent is LOGIN-scoped — it runs while you are logged in, not from boot. That is the honest fit here: Docker Desktop is itself login-scoped, so a boot-time daemon would only wait on a docker socket that appears at login anyway.\n",
	);
	// Issue #707: the openshell venue's gateway, which a LaunchAgent cannot order itself after; Homebrew's service runs it
	// in the same login session. And the CLI the worker spawns by name, whose directory is now on the plist's PATH.
	if (venue?.openshell?.used) {
		const found = ctx.findBin("openshell");
		if (found && ENV_SETUP_REFUSALS.darwin.re.test(dirname(found))) ctx.out(`⚠ the openshell venue: this shell finds \`openshell\` in ${JSON.stringify(dirname(found))}, which the plist cannot carry (${ENV_SETUP_REFUSALS.darwin.why}), so its PATH does not name it and the worker will not find the CLI. Install it somewhere without those characters, then re-run with --force\n`);
		else ctx.out(found ? `note: the openshell venue: the plist's PATH carries ${dirname(found)}, where this shell finds \`openshell\`. Keep its gateway running in this login session: \`brew services start openshell\` (the service of OpenShell's release formula, \`${OPENSHELL_BREW_INSTALL}\`; homebrew-core's formula defines none)\n` : `⚠ the openshell venue: \`openshell\` is not on this shell's PATH, so the plist's PATH carries no directory for it and the worker will not find the CLI. Install OpenShell's release formula (\`${OPENSHELL_BREW_INSTALL}\`), then re-run with --force; its service keeps the gateway running in this login session: \`brew services start openshell\`\n`);
	}
	return 0;
}

/**
 * Every reason the podman venue's stack refuses an install, gathered BEFORE anything is written (round 2, E9): the
 * worker unit existing used to be the only thing said, so an operator re-ran with --force and then met a replaced
 * container and a restarted proxy nobody had mentioned. `--force` is consent to exactly the list printed here. Three
 * reasons are not forceable: a missing allowlist, a container whose state could not be read, and no user manager.
 * Returns `{ error }` or `{ foreign }` (the foreign containers --force will replace, for the warnings).
 */
async function stackRefusal(ctx, paths, stack) {
	const blocking = [];
	const forceable = [];
	if (ctx.fs.existsSync(paths.installPath)) forceable.push(`${paths.installPath} already exists (same non-clobber contract as init); --force replaces it`);
	const changed = stack.plan.files.filter((f) => f.state === "changed");
	if (changed.length > 0) forceable.push(`${changed.map((f) => f.path).join(", ")} already ${changed.length === 1 ? "exists" : "exist"} with other content than this version renders; --force replaces ${changed.length === 1 ? "it" : "them"} and restarts ${(stack.plan.restart ?? []).join(" ") || "nothing"}${proxyRestartWarning(stack.plan) ? ` (${proxyRestartWarning(stack.plan)})` : ""}`);
	// Issue #464: a Valkey VALKEY_URL reaches that is not this account's. NOT forceable: --force is how an operator replaces
	// a changed file, and taking another account's queue must never ride along with that. The opt-in is its own named key.
	if (stack.valkeyRefusal) blocking.push(stack.valkeyRefusal.text);
	const allowlist = join(ctx.deployDir, "egress-allowlist.conf");
	if (stack.components.proxy && !ctx.fs.existsSync(allowlist)) {
		blocking.push(`the egress policy is on, and ${allowlist} does not exist: a proxy unit mounting a missing file makes Podman create a DIRECTORY there and squid fail confusingly. Run \`pi-dispatch init\` in ${ctx.deployDir} first (it never overwrites), or set PI_EGRESS=0 in .env to opt out of the policy`);
	}
	// Issue #503: the rules include the declared model endpoints' file, and squid will not start when it is missing. Said
	// only beside an allowlist that exists: without one, the reason above already names `init`, which writes both.
	const endpointsInclude = join(ctx.deployDir, MODEL_ENDPOINTS_INCLUDE_NAME);
	if (stack.components.proxy && ctx.fs.existsSync(allowlist) && !ctx.fs.existsSync(endpointsInclude)) {
		blocking.push(`the egress policy is on, and ${endpointsInclude} does not exist: the proxy's rules include it, and squid will not start without it. Run \`pi-dispatch init\` in ${ctx.deployDir} first (it never overwrites), or set PI_EGRESS=0 in .env to opt out of the policy`);
	} else if (stack.components.proxy && ctx.fs.existsSync(allowlist)) {
		// Issue #918: the private endpoints' folder (the include the rules name, and the grant helper squid runs as its own
		// user) and this account's grant folder, the unit's two other mounts from this folder, by the rule `up` uses.
		const problem = proxyFolderProblem(ctx.fs, ctx.deployDir, { runtime: "podman" });
		if (problem) blocking.push(`the egress policy is on, and ${join(ctx.deployDir, problem.name)} ${problem.problem}: the proxy unit mounts it, and squid will not start as it should without it. ${problem.missing ? `Run \`pi-dispatch init\` in ${ctx.deployDir} first (it never overwrites), or set PI_EGRESS=0 in .env to opt out of the policy` : "Fix it, then run this again"}`);
	}
	const bus = stack.plan.actions.length > 0 ? userBusRefusal({ env: ctx.env, user: ctx.user, euid: ctx.euid }) : null;
	if (bus) blocking.push(bus);
	// The manager's own XDG_RUNTIME_DIR and XDG_CONFIG_HOME (PR #463 round 3, measured): another account's makes every
	// unit this installs fail to start, or not exist at all. Asked only where the manager can be asked.
	if (!bus && stack.plan.actions.length > 0) {
		const managerEnv = managerEnvRefusal(await runQuery(ctx, "systemctl", ["--user", "show-environment"]), { home: ctx.home, euid: ctx.euid, user: ctx.user, realpath: ctx.realpath });
		if (managerEnv) blocking.push(managerEnv);
	}
	// A container of the unit's name that the unit does not own would be removed by its `podman run --replace`
	// (issue #430 review): refused unless --force says to replace it, and then said out loud.
	const containers = await foreignContainers(stack.plan, (cmd, args) => runQuery(ctx, cmd, args));
	const foreign = containers.found;
	if (containers.unknown.length > 0) blocking.push(unknownContainerRefusal(containers.unknown));
	if (foreign.length > 0) forceable.push(foreignContainerRefusal(foreign, { forceHint: "pass --force to let the Quadlet unit replace it" }));
	if (blocking.length > 0 || (forceable.length > 0 && !ctx.force)) {
		const lines = [...blocking, ...(ctx.force ? [] : forceable)];
		// Worded from the counts, since both lists can hold several (round 3 nit): the blocking reasons come first.
		const byHand = blocking.length === 1 ? "The first item must be fixed by hand" : `The first ${blocking.length} items must be fixed by hand`;
		const tail = blocking.length === 0 ? "\n--force accepts every item above at once." : forceable.length > 0 && !ctx.force ? `\n${byHand}; --force accepts the rest.` : `\n${blocking.length === 1 ? "It" : "Each"} must be fixed by hand; --force does not apply.`;
		return { error: `${lines.length === 1 ? lines[0] : `nothing installed, for these reasons:\n${lines.map((l) => `  - ${l}`).join("\n")}`}${lines.length > 1 ? tail : ""}` };
	}
	return { foreign };
}

async function installLinuxUser(ctx, paths, stack = null, foreign = [], venue = null) {
	if (ctx.fs.existsSync(paths.installPath) && !ctx.force) {
		return fail(ctx.err, `${paths.installPath} already exists — pass --force to replace it (same non-clobber contract as init)`);
	}
	// Issue #464: every file this run writes, recorded before it is written, so a failure puts them back rather than
	// leaving half an install (seen with a root-owned ~/.config: the stack's files written, the worker unit refused). All
	// files are written before any command runs (the worker unit inside applyStack's `beforeRuns`), which is what makes a
	// write failure all-or-nothing. A COMMAND that fails leaves the stack's files, which units already started from, and
	// says exactly which files this run wrote.
	const journal = [];
	const writeUnit = () => {
		try {
			ctx.fs.mkdirSync(dirname(paths.installPath), { recursive: true });
			journalWrite(ctx.fs, journal, paths.installPath, renderLinuxUnit(ctx, stack?.plan.start ?? [], venue?.venues ?? stack?.venues ?? null, venue?.openshell ?? null));
			return { ok: true };
		} catch (err) {
			return { ok: false, failed: `write ${paths.installPath}`, code: null, message: err?.message };
		}
	};
	const writtenList = () => [...new Set(journal.map((e) => e.path))].join(", ") || "none";
	if (stack?.pendingPassword) {
		// Issue #468: the new Valkey password into .env first, journalled like every other file of this run, so a write
		// that fails later puts .env back too. Never over a value (the writer's never-clobber), the file narrowed to this
		// account alone, the value never shown.
		const wrote = writeValkeyPassword(ctx, stack.pendingPassword, journal);
		if (wrote.error) return fail(ctx.err, `${wrote.error}, so nothing was installed: ${describeRollBack(rollBackWrites(ctx.fs, journal))}`);
		ctx.out(`generated ${VALKEY_PASSWORD_KEY} into ${wrote.path} (32 random bytes, hex; the value is not shown; the file is now readable by this account only)\n`);
	}
	if (stack) {
		for (const note of stack.notes) ctx.out(`note: ${note}\n`);
		for (const f of foreign) {
			ctx.out(`⚠ --force: ${f.container} is not managed by ${f.unit} and will be REPLACED by it${f.unit === QUADLET_FILES.proxy.unit ? "; every job running right now loses the per-job network it had on that proxy" : ""}\n`);
		}
		const restartWarning = proxyRestartWarning(stack.plan);
		if (restartWarning) ctx.out(`⚠ ${restartWarning}\n`);
		const passwordWarning = valkeyPasswordRestartWarning(stack.plan);
		if (passwordWarning) ctx.out(`⚠ ${passwordWarning}\n`);
		if (stack.plan.actions.length > 0) {
			// Shown, then done: the same lines `up` asks consent for, carried out by the same function.
			ctx.out(`${venue?.used === false ? "openshell venue on Podman (PI_BACKENDS and PI_OPENSHELL_ENGINE in .env): its Valkey" : "podman venue (PI_BACKENDS in .env): its stack"}, as Quadlet units in ${stack.plan.dir}:\n`);
			for (const action of stack.plan.actions) ctx.out(`  ${describeAction(action)}\n`);
			const applied = await applyStack(stack.plan, { fs: ctx.fs, run: (cmd, args) => run(ctx, cmd, args), journal, beforeRuns: writeUnit });
			if (!applied.ok) {
				const what = `${applied.failed} failed (${applied.code === null ? applied.message ?? "command not found" : `exit ${applied.code}`})`;
				if (!applied.ran) {
					return fail(ctx.err, `${what}, so nothing was installed: ${describeRollBack(rollBackWrites(ctx.fs, journal))}. Fix it, then re-run this install`);
				}
				// A command failed: the stack's units may be running from their files, so only the worker unit is put back,
				// and the manager is reloaded so it forgets it (best effort; the unit was never enabled or started).
				const unitOnly = journal.filter((e) => e.path === paths.installPath);
				const rolled = rollBackWrites(ctx.fs, unitOnly);
				if (rolled.left.length === 0) await run(ctx, "systemctl", ["--user", "daemon-reload"]);
				const remain = [...new Set(journal.filter((e) => e.path !== paths.installPath).map((e) => e.path))];
				return fail(
					ctx.err,
					`${what}, so the worker unit was NOT installed: it would only start against a missing queue or proxy (${describeRollBack(rolled, { partial: true })}). The stack files this run wrote remain, since its units run from them: ${remain.join(", ") || "none"}. \`pi-dispatch service uninstall\` removes them if you will not retry. \`systemctl --user status ${stack.plan.start.join(" ")}\` and \`journalctl --user -u <unit>\` have the details; fix it, then re-run this install`,
				);
			}
		}
	}
	if (!journal.some((e) => e.path === paths.installPath)) {
		const wrote = writeUnit();
		if (!wrote.ok) return fail(ctx.err, `${wrote.failed} failed (${wrote.message}), so nothing was installed: ${describeRollBack(rollBackWrites(ctx.fs, journal))}. Fix it, then re-run this install`);
	}
	const reload = await run(ctx, "systemctl", ["--user", "daemon-reload"]);
	if (reload === null) return fail(ctx.err, `systemctl not found: is this a systemd host? The unit is written at ${paths.installPath} (files this run wrote, which remain: ${writtenList()})`);
	const enable = await run(ctx, "systemctl", ["--user", "enable", "--now", paths.name]);
	if (enable !== 0) {
		return fail(ctx.err, `systemctl --user enable --now ${paths.name} failed (exit ${enable}); the unit is written at ${paths.installPath}; \`systemctl --user status ${paths.name}\` has the details (files this run wrote, which remain: ${writtenList()})`);
	}
	ctx.out(`installed ${paths.name} → ${paths.installPath} (enabled and started in your user manager)\n`);
	if (venue?.openshell?.used) ctx.out(`${paths.name} Wants= ${OPENSHELL_GATEWAY_UNIT} (not After=, whose ordering would be a cycle through default.target), the OpenShell gateway's own user unit (\`systemctl --user enable --now ${OPENSHELL_GATEWAY_UNIT}\` starts it at boot too)\n`);
	if (stack) {
		// Said as it happened: `start` on a unit already active is a no-op, so a unit whose file this run replaced was
		// RESTARTED (planStack), and the line names which is which rather than calling everything "started".
		const restarted = stack.plan.restart ?? [];
		const started = stack.plan.start.filter((u) => !restarted.includes(u));
		if (started.length > 0) ctx.out(`started ${started.join(" ")} (Quadlet units: never enabled, the generator reads their own [Install] section; a unit already running is left as it is)\n`);
		// Named by the file that changed (round 3 nit): the proxy also restarts for its rules copy alone.
		for (const unit of restarted) {
			// Issue #468: a file this install wrote NEW for a unit it restarts (the Valkey's first password file) is named too.
			const changedFiles = stack.plan.files.filter((f) => f.state !== "same" && f.restarts === unit).map((f) => f.path);
			// A unit restarted with its files unchanged (a keeper that did not hold, the proxy after it) says so rather than
			// ending on "replaced " with nothing after it, as it did.
			ctx.out(`restarted ${unit}, ${changedFiles.length > 0 ? `because this install replaced ${changedFiles.join(" and ")}` : "as the plan above says (its files are unchanged)"}\n`);
		}
		if ((stack.plan.clientsRestarted ?? []).length > 0) ctx.out(`restarted ${stack.plan.clientsRestarted.join(" ")} after it, so they send the new ${VALKEY_PASSWORD_KEY}\n`);
		if (stack.plan.start.length > 0) ctx.out(`${paths.name} Wants= and is After= ${stack.plan.start.join(" ")}\n`);
		// PR #463 round 3: a keeper started or restarted beside a proxy this install does not own (PI_EGRESS_PROXY naming
		// the operator's own) leaves that proxy up since before the keeper; said, with its name.
		const hint = keeperUnderRunningProxyHint(stack.plan, stack.proxy);
		if (hint) ctx.out(`⚠ ${hint}\n`);
		// A WARNING, not a refusal, like the note below it: a worker that runs only while its operator is logged in is a
		// real (desktop) deployment. But on this venue linger is also what brings the queue and the proxy back, and it
		// was measured both ways, so the line says which of the two this host is rather than the general caution.
		ctx.out(lingerNote(await readLinger(ctx.user, (cmd, args) => runCapture(ctx, cmd, args)), ctx.user));
		return 0;
	}
	// Without linger a user manager only runs while a session exists — fine on a desktop, a silent
	// no-worker-after-reboot on a headless box. Say so instead of letting the operator find out.
	ctx.out(`note: user units run while you have a session. For a headless host that must start at boot:  sudo loginctl enable-linger ${ctx.user}\n`);
	return 0;
}

/**
 * Write a new VALKEY_PASSWORD into the deployment's `.env` (issue #468) through the project's one `.env` writer, never
 * over a value, the file narrowed to this account alone (`narrow`). Recorded in `journal` with the bytes that were there,
 * so a later failure of the same install puts it back. `{ path }` or `{ error }`; the value is never in either.
 */
function writeValkeyPassword(ctx, password, journal) {
	const envPath = join(ctx.deployDir, ".env");
	let previous;
	try {
		previous = ctx.fs.readFileSync(envPath);
	} catch (err) {
		return { error: `${VALKEY_PASSWORD_KEY} could not be written into ${envPath}: it could not be read (${err?.message ?? err})` };
	}
	try {
		const res = updateEnvFile(envPath, VALKEY_PASSWORD_KEY, password, { fs: ctx.fs, platform: ctx.platform, narrow: true });
		if (!res.changed) return { error: `${VALKEY_PASSWORD_KEY} could not be written into ${envPath}: the file already assigns it (set while this install ran?). Re-run the install, which then uses that value` };
	} catch (err) {
		return { error: `${VALKEY_PASSWORD_KEY} could not be written into ${envPath}: ${err?.message ?? err}` };
	}
	journal.push({ path: envPath, existed: true, previous });
	return { path: envPath };
}

async function installLinuxSystem(ctx, paths) {
	if (ctx.fs.existsSync(paths.installPath) && !ctx.force) {
		return fail(ctx.err, `${paths.installPath} already exists — pass --force to re-stage the render (the printed sudo commands would overwrite it)`);
	}
	// The pm2-startup pattern: this tool NEVER writes or spawns as root. The render is staged where
	// the operator can read it, and the exact commands are printed — their shell is the consent gate.
	const staged = join(ctx.tmp, paths.name);
	ctx.fs.writeFileSync(staged, renderLinuxUnit(ctx));
	ctx.out(`--system never runs root commands from this tool. The rendered unit is staged at:\n  ${staged}\n\nInspect it, then run:\n  sudo install -m 644 ${staged} ${paths.installPath}\n  sudo systemctl daemon-reload\n  sudo systemctl enable --now ${paths.name}\n`);
	return 0;
}

async function installWindows(ctx) {
	const { service, commands } = nssmSequence(ctx);
	// One probe answers two questions: is nssm on PATH (ENOENT → no), and does the service already
	// exist (exit 0 → yes). Task Scheduler is deliberately never offered — it stops tasks with a hard
	// kill, so the worker could never drain (see deploy/nssm-install.cmd's rationale).
	const status = await runCapture(ctx, "nssm", ["status", service]);
	if (status.code === null) {
		return fail(ctx.err, "nssm.exe not found on PATH — download it from https://nssm.cc (or `winget install nssm`) and re-run. Task Scheduler is not a substitute: it kills instead of stopping, so the worker could never drain.");
	}
	if (status.code === 0 && !ctx.force) {
		return fail(ctx.err, `service ${service} already exists (nssm status reports it) — pass --force to remove and re-install it`);
	}
	if (status.code === 0) {
		await run(ctx, "nssm", ["stop", service]); // may already be stopped; nonzero is fine
		const removed = await run(ctx, "nssm", ["remove", service, "confirm"]);
		if (removed !== 0) return fail(ctx.err, `nssm remove ${service} confirm failed (exit ${removed})`);
	}
	// nssm, like launchd, does not create the AppStdout/AppStderr directory. join(), not the
	// sequence's literal backslashes: this branch runs on the actual Windows host, where join is
	// win32-flavoured anyway.
	ctx.fs.mkdirSync(join(ctx.deployDir, "logs"), { recursive: true });
	for (const args of commands) {
		const code = await run(ctx, "nssm", args);
		if (code !== 0) return fail(ctx.err, `nssm ${args.join(" ")} failed (exit ${code})`);
	}
	// Mirrors the template's own last line: install registers, `nssm start` is the one visible step
	// left to the operator (the service auto-starts on the next boot either way).
	ctx.out(`installed service ${service}. Start it with:  nssm start ${service}\n`);
	return 0;
}

async function doUninstall(ctx) {
	const paths = unitPaths(ctx);
	if (ctx.platform === "win32") {
		const status = await runCapture(ctx, "nssm", ["status", paths.name]);
		if (status.code === null) return fail(ctx.err, "nssm.exe not found on PATH — it is also how uninstall talks to the service manager (https://nssm.cc)");
		if (status.code !== 0) return fail(ctx.err, `service ${paths.name} is not installed (\`nssm status ${paths.name}\` reports none)`);
		await run(ctx, "nssm", ["stop", paths.name]); // already-stopped is fine
		const removed = await run(ctx, "nssm", ["remove", paths.name, "confirm"]);
		if (removed !== 0) return fail(ctx.err, `nssm remove ${paths.name} confirm failed (exit ${removed})`);
		ctx.out(`uninstalled service ${paths.name}\n`);
		return 0;
	}
	const userPath = ctx.platform === "darwin" ? paths.installPath : paths.userPath;
	// The podman venue's Quadlet units (issue #430), removed with the worker, or on their own when `up` installed them
	// and no worker unit was ever written. Decided by what EXISTS, not by today's PI_BACKENDS: an operator who dropped
	// podman from the list still has the units, and they are still this tool's to remove.
	const quadlets = ctx.platform === "linux" && ctx.which === "worker" && ctx.scope === "user" && !ctx.keepStack ? ALL_QUADLET_FILES.filter((q) => !(ctx.keepValkey && (q === QUADLET_FILES.valkey || q === QUADLET_FILES.valkeyNetwork)) && ctx.fs.existsSync(join(quadletDir(ctx.home), q.file))) : [];
	// No user manager to talk to (`sudo -iu`, round 3 D3, measured): every `systemctl --user` below would fail, and the
	// old code ignored the exits, printed success with exit 0, and left the worker and the stack running with a
	// dangling default.target.wants link. Refused before anything is touched, whenever this run would talk to it.
	if (ctx.platform === "linux" && (ctx.fs.existsSync(userPath) || quadlets.length > 0)) {
		const bus = userBusRefusal({ env: ctx.env, user: ctx.user, euid: ctx.euid });
		if (bus) return fail(ctx.err, bus.replace("so `systemctl --user` would fail after the files were written", "so `systemctl --user` could stop and disable nothing"));
	}
	if (!ctx.fs.existsSync(userPath) && quadlets.length > 0 && !ctx.fs.existsSync(paths.systemPath)) {
		return removeQuadlets(ctx, quadlets);
	}
	if (!ctx.fs.existsSync(userPath)) {
		// Say where it looked — both scopes — and if the unit turns out to live in ROOT scope, print
		// the removal commands instead of touching them (the same never-root doctrine as install).
		if (ctx.fs.existsSync(paths.systemPath)) {
			const rootCmds =
				ctx.platform === "darwin"
					? `  sudo launchctl bootout system/${paths.name}\n  sudo rm ${paths.systemPath}`
					: `  sudo systemctl disable --now ${paths.name}\n  sudo rm ${paths.systemPath}\n  sudo systemctl daemon-reload`;
			return fail(ctx.err, `not installed in user scope (looked at ${userPath}); a SYSTEM-scope unit exists at ${paths.systemPath} — this tool never touches root scope. Remove it with:\n${rootCmds}`);
		}
		return fail(ctx.err, `${paths.name} is not installed — looked at ${userPath} (user scope) and ${paths.systemPath} (system scope)`);
	}
	if (ctx.platform === "darwin") {
		await run(ctx, "launchctl", ["bootout", `gui/${ctx.euid}/${paths.name}`]); // not-loaded is fine
		ctx.fs.unlinkSync(userPath);
		ctx.out(`uninstalled ${paths.name} (booted out of gui/${ctx.euid}, plist removed)\n`);
		return 0;
	}
	// A non-zero exit here is a unit that is still enabled or still running (round 3, D3): nothing is removed and nothing
	// is claimed. `disable --now` on an installed unit that is merely not enabled exits 0.
	const disabled = await run(ctx, "systemctl", ["--user", "disable", "--now", paths.name]);
	if (disabled !== 0) {
		return fail(ctx.err, `systemctl --user disable --now ${paths.name} failed (${disabled === null ? "systemctl not found" : `exit ${disabled}`}), so nothing was removed: the worker may still be running. \`systemctl --user status ${paths.name}\` has the details`);
	}
	ctx.fs.unlinkSync(userPath);
	const reload = await run(ctx, "systemctl", ["--user", "daemon-reload"]);
	if (reload !== 0) {
		return fail(ctx.err, `${paths.name} is disabled, stopped and its unit file removed, but systemctl --user daemon-reload failed (${reload === null ? "systemctl not found" : `exit ${reload}`}): run it yourself`);
	}
	ctx.out(`uninstalled ${paths.name} (disabled, stopped, unit removed)\n`);
	if (quadlets.length > 0) return removeQuadlets(ctx, quadlets);
	return 0;
}

/**
 * Stop and remove the podman venue's Quadlet units. `stop`, never `disable`: a generated unit cannot be disabled any
 * more than enabled, and removing its file plus a daemon-reload is what unlinks it from default.target. The Valkey
 * volume and the three networks are deliberately LEFT: the volume holds the queue's wait-list, and a re-install that
 * found it gone would have dropped every waiting job on an uninstall nobody meant as a purge.
 */
async function removeQuadlets(ctx, quadlets) {
	// The network units too (round 3, D2, measured): left behind, they stay `active (exited)` in the manager, so after the
	// `podman network rm` the message below suggests, a reinstall in the same manager lifetime found its network unit
	// already "started" and the container failed with "network not found". Containers first, then their networks.
	const containers = quadlets.filter((q) => q.file.endsWith(".container")).map((q) => q.unit);
	const networks = quadlets.filter((q) => q.file.endsWith(".network")).map((q) => q.unit);
	const units = [...containers, ...networks];
	if (units.length > 0) {
		// A unit that is already stopped stops with exit 0; a non-zero exit is a stop that did not happen (no manager, a
		// unit that would not die), and removing the files under a running container would leave it running unmanaged
		// while this command claimed it was gone (round 3, D3).
		const stopped = await run(ctx, "systemctl", ["--user", "stop", ...units]);
		// Issue #464: a unit the manager never loaded (an install or `up` whose daemon-reload failed after writing the
		// files) makes `stop` exit 5 ("not loaded"), and uninstall then could not remove the very files that failed run
		// left. So a failed stop is asked about unit by unit: one that is not loaded, or loaded and not running, is
		// stopped as far as it can be; only a unit still active refuses the removal, as before.
		if (stopped !== 0 && stopped !== null && (await unitsStillRunning(ctx, units)).length === 0) {
			ctx.out(`note: systemctl --user stop exited ${stopped}, and none of ${units.join(", ")} is running (not loaded, or already stopped), so their files are removed\n`);
		} else if (stopped !== 0) {
			return fail(ctx.err, `systemctl --user stop ${units.join(" ")} failed (${stopped === null ? "systemctl not found" : `exit ${stopped}`}), so nothing was removed: the containers may still be running. \`systemctl --user status ${units.join(" ")}\` has the details`);
		}
	}
	for (const q of quadlets) ctx.fs.unlinkSync(join(quadletDir(ctx.home), q.file));
	// The account-owned copy of the proxy's rules (E1) goes with its unit, and the Valkey's password file with its unit
	// (issue #468; the password itself stays in the deployment's .env, where a re-install finds it).
	const conf = proxyConfCopyPath(ctx.home);
	if (ctx.fs.existsSync(conf)) ctx.fs.unlinkSync(conf);
	const valkeyEnv = valkeyEnvPath(ctx.home);
	if (quadlets.some((q) => q.file === QUADLET_FILES.valkey.file) && ctx.fs.existsSync(valkeyEnv)) ctx.fs.unlinkSync(valkeyEnv);
	const reload = await run(ctx, "systemctl", ["--user", "daemon-reload"]);
	if (reload !== 0) {
		return fail(ctx.err, `the Quadlet files are removed and their units stopped, but systemctl --user daemon-reload failed (${reload === null ? "systemctl not found" : `exit ${reload}`}): run it yourself so the manager forgets them`);
	}
	// squid ignores SIGTERM, so its stop takes systemd's 10 s and ends in SIGKILL, exit 137, and the unit is left
	// `failed` (measured): after the file is gone `systemctl --user list-units` would show a not-found failed unit
	// forever. reset-failed clears it. Its exit is not checked: a unit that never failed is already what it asks for.
	if (units.length > 0) await run(ctx, "systemctl", ["--user", "reset-failed", ...units]);
	// The volume is named only when a Valkey unit was among what was removed (issue #452 gate round 2): a stack installed
	// without Valkey never had one, and the line used to claim a volume nothing here made was kept.
	const hadValkey = quadlets.some((q) => q.file === QUADLET_FILES.valkey.file);
	ctx.out(`removed the podman venue's Quadlet units (${quadlets.map((q) => q.file).join(", ")}); ${hadValkey ? "the pi-dispatch-valkey-data volume and the networks are" : "the networks are"} kept, remove them with podman if you mean to\n`);
	return 0;
}

/**
 * The units of `units` the user manager still has running, asked one by one (`systemctl --user show`), for an
 * uninstall whose `stop` failed (issue #464). A unit is taken as not running only on the manager's own answer: not
 * loaded (`LoadState=not-found`), or loaded and `inactive` or `failed`. A unit it could not be asked about counts as
 * running, so the removal is refused rather than guessed.
 */
async function unitsStillRunning(ctx, units) {
	const running = [];
	for (const unit of units) {
		const shown = await runQuery(ctx, "systemctl", ["--user", "show", "--property=LoadState,ActiveState", unit]);
		const props = Object.fromEntries(
			String(shown.stdout ?? "")
				.split("\n")
				.map((l) => l.trim().split("="))
				.filter((kv) => kv.length === 2),
		);
		const idle = shown.code === 0 && (props.LoadState === "not-found" || (props.LoadState === "loaded" && ["inactive", "failed"].includes(props.ActiveState)));
		if (!idle) running.push(unit);
	}
	return running;
}

/** Informational only — reports every scope it knows about and always exits 0. */
async function doStatus(ctx) {
	const paths = unitPaths(ctx);
	if (ctx.platform === "win32") {
		const status = await runCapture(ctx, "nssm", ["status", paths.name]);
		if (status.code === null) ctx.out(`${paths.name}: cannot query — nssm.exe not on PATH (https://nssm.cc)\n`);
		else if (status.code !== 0) ctx.out(`${paths.name}: not installed\n`);
		else ctx.out(`${paths.name}: ${status.output.trim()}\n`);
		if (status.code === 0) {
			const extra = await runCapture(ctx, "nssm", ["get", paths.name, "AppEnvironmentExtra"]);
			const setup = extra.code === 0 ? readUnitSeam(extra.output, "win32").setup : null;
			if (setup) ctx.out(`env-setup: ${setup} (named by ${paths.name}'s AppEnvironmentExtra)\n`);
		}
		return 0;
	}
	if (ctx.platform === "darwin") {
		if (ctx.fs.existsSync(paths.installPath)) {
			const print = await runCapture(ctx, "launchctl", ["print", `gui/${ctx.euid}/${paths.name}`]);
			ctx.out(`user scope: ${paths.installPath} — ${print.code === 0 ? "loaded" : "installed but NOT loaded (launchctl bootstrap it, or `pi-dispatch service start`)"}\n`);
		} else {
			ctx.out(`user scope: not installed (${paths.installPath})\n`);
		}
		ctx.out(ctx.fs.existsSync(paths.systemPath) ? `system scope: ${paths.systemPath} EXISTS — not managed by this tool\n` : "system scope: none\n");
		reportEnvSetup(ctx, [paths.installPath, paths.systemPath]);
		return 0;
	}
	if (ctx.fs.existsSync(paths.userPath)) {
		const active = await runCapture(ctx, "systemctl", ["--user", "is-active", paths.name]);
		ctx.out(`user scope: ${paths.userPath} — ${active.code === null ? "systemctl not found" : active.output.trim() || "unknown"}\n`);
	} else {
		ctx.out(`user scope: not installed (${paths.userPath})\n`);
	}
	const systemHits = [paths.systemPath, ...(ctx.which === "worker" ? ["/etc/systemd/system/worker.service"] : [])].filter((p) => ctx.fs.existsSync(p));
	ctx.out(systemHits.length ? `system scope: ${systemHits.join(", ")} EXISTS — not managed by this tool\n` : "system scope: none\n");
	reportEnvSetup(ctx, [paths.userPath, ...systemHits]);
	// The podman venue's Quadlet units, one line each, and nothing at all where there are none, so the output of every
	// other deployment is byte-identical to before issue #430.
	if (ctx.which === "worker") {
		for (const q of ALL_QUADLET_FILES) {
			const path = join(quadletDir(ctx.home), q.file);
			if (!ctx.fs.existsSync(path)) continue;
			const active = await runCapture(ctx, "systemctl", ["--user", "is-active", q.unit]);
			ctx.out(`quadlet: ${path} (${q.unit}): ${active.code === null ? "systemctl not found" : active.output.trim() || "unknown"}\n`);
		}
	}
	return 0;
}

/**
 * One informational line per unit that names an `--env-setup` script (issue #216). status REPORTS: it
 * says where the seam is configured, and nothing about whether the script is still there, still
 * private, or still uncommitted. Those are `doctor`'s — it is the preflight, it owns the warn tiers,
 * and it already has the git check-ignore seam. Prints nothing when no seam is configured, so the
 * output of every deployment that does not use one is byte-identical to before.
 */
function reportEnvSetup(ctx, paths) {
	for (const path of paths) {
		if (!ctx.fs.existsSync(path)) continue;
		let setup = null;
		try {
			setup = readUnitSeam(ctx.fs.readFileSync(path, "utf8"), ctx.platform).setup;
		} catch {
			// Unreadable — a system-scope unit this user may not read is the ordinary case. The scope line
			// above already reported that it exists; status never fails on what it could not look at.
		}
		if (setup) ctx.out(`env-setup: ${setup} (named by ${path})\n`);
	}
}

async function doStart(ctx) {
	return startStop(ctx, "start");
}

async function doStop(ctx) {
	return startStop(ctx, "stop");
}

/**
 * Issue #1491: how long a macOS stop waits for its unit to stop running. `launchctl kill` only delivers the signal, where
 * `systemctl stop` waits for the unit to stop, and it arms no `ExitTimeOut` (measured on a launchd agent with
 * `ExitTimeOut` 5 that drains for 60 s: no SIGKILL came; launchd's timeout belongs to bootout). So the bound is the
 * worker's own: it ends its drain within `CONSUMER_SHUTDOWN_MS`, and this leaves it room to exit. Past it the stop fails:
 * something keeps the process up, and a start would find it still running.
 */
export const LAUNCHD_STOP_WAIT_MS = CONSUMER_SHUTDOWN_MS + 15_000;
const LAUNCHD_STOP_POLL_MS = 250;

/**
 * What `launchctl print gui/<uid>/<label>` says of its process: whether it runs (`state = running`, or a pid) and its pid.
 * The one reading of that answer, for a stop's wait and for `serviceUnitState` alike.
 */
export function launchdPrintRuns(stdout) {
	return /^\s*state = running\s*$/m.test(stdout) || /^\s*pid = \d+\s*$/m.test(stdout);
}
const launchdPrintPid = (stdout) => Number(/^\s*pid = (\d+)\s*$/m.exec(stdout)?.[1]) || null;

/**
 * `launchctl print`'s exit for a unit the domain does not hold (measured: 113, "Could not find service"). Every other
 * failure (112 for a domain that is not there, 125, 1) says nothing of the unit, so it reads as unknown, never stopped.
 */
const LAUNCHD_NOT_LOADED = 113;

/** A launchd unit as `launchctl print` says it is: loaded or not, whether it runs and its pid; null where launchctl could not tell. */
async function launchdUnit(ctx, paths) {
	const res = await runQuery(ctx, "launchctl", ["print", `gui/${ctx.euid}/${paths.name}`]);
	if (res.code === LAUNCHD_NOT_LOADED) return { loaded: false, running: false, pid: null };
	if (res.code !== 0) return { loaded: null, running: null, pid: null };
	return { loaded: true, running: launchdPrintRuns(res.stdout), pid: launchdPrintPid(res.stdout) };
}

/**
 * Issue #1491: the macOS stop, made what `systemctl stop` is. It reads the unit first, sends the SIGTERM, and then waits
 * until the process it signalled is gone, so a start that follows (restart, with or without --drain) finds it stopped: a
 * `launchctl kickstart` that comes while the worker still drains does nothing, and the worker's clean exit 0 then stays
 * stopped under KeepAlive's SuccessfulExit false. Before issue #1465 the stop ended in exit 143, which KeepAlive restarted,
 * and that hid it.
 *   - A loaded unit with no process is stopped already, as `systemctl stop` of an inactive unit succeeds (`launchctl kill`
 *     answers "No process to signal", exit 3, there).
 *   - Another pid running where the one signalled was is a process launchd started again after a nonzero exit (a worker of
 *     5.7.0 or before dies by 143; `fatalExit` exits 1): the one signalled is gone, and the caller is told which runs now,
 *     never that the stop is stuck.
 *   - NOT bootout, which unloads the unit. `kickstart -k` would do for a restart alone (measured on a launchd agent: the
 *     same SIGTERM, a full drain, then a new process), but a stop has no start to pair it with, and `backup`, `restore` and
 *     the drain restart all stop through here.
 * Resolves `{ code: 0 }` once stopped, `{ code: 0, already: true }` for a unit that was not running, `{ code: 0, again }`
 * with the new pid, `{ code: 0, stuck }` where the wait ran out, and `{ code }` where the kill failed.
 */
async function launchdStop(ctx, paths, start) {
	const before = await launchdUnit(ctx, paths);
	if (before.loaded === true && before.running === false) return { code: 0, already: true };
	const code = await run(ctx, "launchctl", ["kill", "SIGTERM", `gui/${ctx.euid}/${paths.name}`]);
	if (code !== 0) {
		// Gone between the read and the kill, or not loaded at all: only the first is a stop that is done.
		const unit = code === null ? null : await launchdUnit(ctx, paths);
		if (unit?.loaded === true && unit.running === false) return { code: 0, already: true };
		return { code };
	}
	const deadline = ctx.now() + LAUNCHD_STOP_WAIT_MS;
	for (;;) {
		const now = await launchdUnit(ctx, paths);
		if (now.running === false) return { code: 0 };
		if (before.pid !== null && now.pid !== null && now.pid !== before.pid) return { code: 0, again: now.pid };
		if (ctx.now() >= deadline) {
			const why = now.running === null ? "whether it stopped could not be read from launchctl" : `it still runs ${Math.round(LAUNCHD_STOP_WAIT_MS / 1000)} s after its SIGTERM`;
			return { code: 0, stuck: `${paths.name} was sent its stop, but ${why}. See \`launchctl print gui/${ctx.euid}/${paths.name}\`; once it no longer runs, \`${start}\` starts it` };
		}
		await ctx.sleep(LAUNCHD_STOP_POLL_MS);
	}
}

/**
 * Thin per-OS start/stop. macOS stop is `launchctl kill SIGTERM`, NOT bootout: bootout unloads the
 * unit entirely, while kill delivers the same graceful SIGTERM systemd's stop does — the worker
 * drains, exits 0, and KeepAlive's SuccessfulExit=false leaves a clean exit stopped. Since issue #1491 it then waits
 * for the unit to stop (`launchdStop`), as systemd's stop does.
 */
async function startStop(ctx, verb) {
	const paths = unitPaths(ctx);
	if (ctx.platform === "linux" && ctx.scope === "system") {
		return fail(ctx.err, `--system is print-only (this tool never runs root commands). Run:\n  sudo systemctl ${verb} ${paths.name}`);
	}
	let code;
	if (ctx.platform === "darwin") {
		if (verb === "start" && ctx.setupExpected?.loaded === false) {
			const loaded = await run(ctx, "launchctl", ["bootstrap", `gui/${ctx.euid}`, paths.installPath]);
			if (loaded !== 0) return fail(ctx.err, "the previewed LaunchAgent could not be loaded");
		}
		if (verb === "start") code = await run(ctx, "launchctl", ["kickstart", `gui/${ctx.euid}/${paths.name}`]);
		else {
			const flag = ctx.which === "worker" ? "" : ` --${ctx.which}`;
			const stop = await launchdStop(ctx, paths, `pi-dispatch service start${flag}`);
			if (stop.stuck) return fail(ctx.err, stop.stuck);
			if (stop.already || stop.again) {
				const keep = ctx.restarting ? "" : `: \`launchctl bootout gui/${ctx.euid}/${paths.name}\` keeps it stopped`;
				ctx.out(stop.already ? `stopped ${paths.name} (it was not running)\n` : `stopped ${paths.name}, and launchd started it again at once (pid ${stop.again}), since it did not exit cleanly${keep}\n`);
				return 0;
			}
			code = stop.code;
		}
	} else if (ctx.platform === "linux") {
		code = await run(ctx, "systemctl", ["--user", verb, paths.name]);
	} else {
		code = await run(ctx, "nssm", [verb, paths.name]);
	}
	if (code !== 0) return fail(ctx.err, `${verb} ${paths.name} failed (${code === null ? "service tool not found" : `exit ${code}`}) — is it installed? (pi-dispatch service status)`);
	ctx.out(`${verb === "start" ? "started" : "stopped"} ${paths.name}\n`);
	return 0;
}

async function doRestart(ctx, values) {
	// Issue #1491: a stop that launchd answers with a new process says so without the advice to keep it stopped.
	ctx.restarting = true;
	if (!values.drain) {
		const stopped = await doStop(ctx);
		if (stopped !== 0) return stopped;
		return doStart(ctx);
	}

	const timeoutS = Number(values["drain-timeout"] ?? "600");
	if (!Number.isFinite(timeoutS) || timeoutS <= 0) {
		return fail(ctx.err, `--drain-timeout must be a positive number of seconds, got: ${values["drain-timeout"]}`);
	}
	// Which queues (issue #804): the ones this host's worker drains, as `createWorker` builds them, the shared queue and,
	// when the deployment declares PI_WORKER_NAME, `pi-jobs@<name>`. The shared queue alone let the restart go ahead while
	// a cron, chained or manual run from the host queue still ran, and the stop aborted it. The name is read as
	// `pi-dispatch run` reads it, this shell's else the deployment `.env`'s, and a disagreement or a line the service's
	// loader may read differently refuses: guessing would drain a queue the worker does not run, or miss the one it does.
	const deployment = cliDeploymentEnv(ctx.env, ["PI_WORKER_NAME"], { cwd: ctx.deployDir, platform: ctx.platform, readFile: (p) => ctx.fs.readFileSync(p) });
	if (deployment.problem) return fail(ctx.err, `${deployment.problem}. Nothing was paused.`);
	// Lazy, as below: `service` subcommands that never touch the queue must not load bullmq/ioredis.
	const { QUEUE, hostQueueName } = await import("./queue.mjs");
	let names = [QUEUE];
	if (deployment.env.PI_WORKER_NAME) {
		// The worker's own rule (`workerName`), so a name it refuses at boot is refused here, never drained as typed.
		const { workerName } = await import("./config.mjs");
		try {
			names = [QUEUE, hostQueueName(workerName(deployment.env))];
		} catch (error) {
			return fail(ctx.err, `${error.message}. Nothing was paused.`);
		}
	}
	let queueFor = ctx.queueFor;
	let url;
	if (!queueFor) {
		// VALKEY_URL only, exactly like cli.mjs's pause/resume: the drain must work even when the rest
		// of the config (forge auth …) is broken, and failFast keeps a down Valkey an error in seconds
		// instead of a hung restart. Lazy imports for the same reason cli.mjs uses them: `service`
		// subcommands that never touch the queue must not load bullmq/ioredis.
		// This shell's VALKEY_URL, else the deployment .env's (PR #475's review), as every CLI verb reads it.
		const { cliValkeyUrl, parseConnection } = await import("./connection.mjs");
		url = cliValkeyUrl(ctx.env, { cwd: ctx.deployDir, warn: (line) => ctx.err(line) });
		const { makeQueue } = await import("./queue.mjs");
		queueFor = (name) => makeQueue(parseConnection(url, { failFast: true }), { name });
	}
	const queues = [];
	// The queues THIS drain paused and has not resumed yet. Only these are resumed at the end: a queue an operator paused
	// before the drain (`pi-dispatch pause`, say) stays paused after it, where the drain used to resume it regardless.
	const held = [];
	// The queues paused before this drain, which it leaves as it found them.
	const kept = [];
	const and = (list) => list.join(" and ");
	const keptWords = () => `${and(kept)} ${kept.length === 1 ? "was" : "were"} paused before the drain and ${kept.length === 1 ? "stays" : "stay"} paused`;
	// The words an operator acts on, naming the queues this drain left paused.
	const staysPaused = (list) => (list.length === 1 ? `the queue ${list[0]} STAYS PAUSED` : `each queue (${list.join(", ")}) STAYS PAUSED`);
	// The way back from a drain that stopped short. `pi-dispatch resume` is the deployment's resume and takes every queue
	// at once, so the advice says so: told only to run it, an operator would also resume a queue paused before the drain,
	// which the drain itself leaves as it found it.
	const resumeNote = () => `\`pi-dispatch resume\` resumes every queue of the deployment${kept.length > 0 ? ` (${and(kept)} too, though ${kept.length === 1 ? "it was" : "they were"} paused before the drain)` : ""}`;
	// `then` is what the operator does first. With nothing paused by this drain there is nothing of its own to resume.
	const leftPaused = (then) => (held.length > 0 ? `${staysPaused(held)}; ${then}, then resume: ${resumeNote()}` : `this drain paused no queue (${keptWords()}); ${then}`);
	try {
		// One queue at a time, each opened only once the one before it answered, and INSIDE the try, so `finally` closes
		// every handle opened (a throw while opening the second cannot leak the first). Opening them all first left the
		// second still connecting when the first could not reach Valkey, and closing a BullMQ queue mid-connect makes it
		// emit an `error` nothing listens for: an unhandled rejection printed after the right message.
		const before = [];
		for (const name of names) {
			const q = queueFor(name);
			queues.push(q);
			before.push((await q.isPaused()) === true);
		}
		kept.push(...names.filter((_, i) => before[i]));
		for (const [i, q] of queues.entries()) {
			if (before[i]) continue;
			await q.pause();
			held.push(names[i]);
		}
		if (kept.length === 0) ctx.out(`paused ${and(held)}: no new jobs will start; waiting for their active jobs to finish\n`);
		else ctx.out(`${held.length > 0 ? `paused ${and(held)}; ` : ""}${keptWords()}: no new jobs will start; waiting for the active jobs on ${and(names)} to finish\n`);
		const deadline = ctx.now() + timeoutS * 1000;
		// Every queue's active count, summed: a job running from either one is a job the restart would abort.
		// Issue #1567: but one that only waits in a paused sandbox, for hours: the restart closes it, and its question stays open.
		const { restingIn } = await import("./question-pause-store.mjs");
		const activeNow = async () => {
			const all = await Promise.all(queues.map((q) => q.getJobCounts("active").then((c) => Number(c?.active ?? 0))));
			const waits = await Promise.all(queues.map((q, i) => (all[i] > 0 ? restingIn(q, names[i]).then((ids) => ids.size) : 0)));
			const per = all.map((n, i) => Math.max(0, n - waits[i]));
			return { active: per.reduce((a, b) => a + b, 0), resting: waits.reduce((a, b) => a + b, 0), shown: names.length > 1 ? ` (${names.map((n, i) => `${n} ${per[i]}`).join(", ")})` : "" };
		};
		let { active, shown, resting } = await activeNow();
		// One that waits may have been about to go on as the queue was paused, so it is looked at once more.
		let again = resting > 0;
		while (active > 0 || again) {
			again = false;
			if (active > 0 && ctx.now() >= deadline) {
				// Deliberately NO resume and NO restart: a job is still running. Restarting would abort
				// it; resuming would feed new jobs toward a restart that is still owed. Paused is the
				// safe durable state (it survives the restart the operator will now do by hand).
				const stays = held.length > 0 ? `${staysPaused(held)} so the running job can finish undisturbed. Investigate (pi-dispatch status), then restart and resume yourself: ${resumeNote()}.` : `this drain paused no queue (${keptWords()}). Investigate (pi-dispatch status), then restart yourself.`;
				ctx.out(`drain timed out after ${timeoutS}s with ${active} job(s) still active${shown}: NOT restarting.\n${stays[0].toUpperCase()}${stays.slice(1)}\n`);
				return 1;
			}
			if (active > 0) ctx.out(`  ${active} active${shown}, waiting\n`);
			await ctx.sleep(2000);
			({ active, shown, resting } = await activeNow());
		}
		if (resting > 0) ctx.out(`note: ${resting} job(s) wait in a paused sandbox for an answer. The restart closes them; their questions stay open, and an answer starts a new run.\n`);
		// A HELD job is neither active nor waiting, so the loop above has just reported a drained queue with
		// however many jobs still parked on `run.waitFor` (issue #230). They are safe -- a hold spends
		// nothing, survives a restart and reserves no slot -- but the operator is upgrading, and those jobs
		// will wake against the new version. Said plainly rather than left to be discovered, which is what
		// this command would otherwise be doing: reporting a drained queue it cannot see all of.
		const delayed = (await Promise.all(queues.map((q) => q.getJobCounts("delayed").then((c) => Number(c?.delayed ?? 0), () => 0)))).reduce((a, b) => a + b, 0);
		if (delayed > 0) {
			ctx.out(`note: ${delayed} job(s) sit in the delayed set (cron next-occurrences, retry backoff, quiet hours, scope/host deferrals, or jobs held on run.waitFor). None is active, so none blocked this drain; they will wake against the new version.\n`);
		}
		const stopped = await doStop(ctx);
		if (stopped !== 0) {
			ctx.out(`restart did not happen: ${leftPaused("fix the service")}.\n`);
			return 1;
		}
		const started = await doStart(ctx);
		if (started !== 0) {
			ctx.out(`the service did not come back: ${leftPaused("fix the service")}.\n`);
			return 1;
		}
		const ours = [...held];
		for (const name of ours) {
			await queues[names.indexOf(name)].resume();
			held.shift();
		}
		ctx.out(`${ours.length > 0 ? `resumed ${and(ours)}: ` : ""}drained restart complete${kept.length > 0 ? `; ${keptWords()}` : ""}\n`);
		return 0;
	} catch (error) {
		// Name what this drain left paused: a failure after the first pause (the second pause refused, Valkey gone mid-wait,
		// a resume refused partway) leaves the deployment half switched, and "could not reach Valkey" alone reads as
		// "nothing happened".
		const left = held.length > 0 ? `${leftPaused("wait until Valkey answers")}.` : "Nothing was paused.";
		return fail(ctx.err, `could not reach Valkey: ${(await import("./valkey-auth.mjs")).valkeyDownHint(url)}\n  ${error.message}\n  ${left}`);
	} finally {
		for (const q of queues) await q.close().catch(() => {});
	}
}

/** The first executable regular file named `name` in a PATH string, or null (issue #707's lookup seam's default). */
export function findOnPath(name, path, { access = (p) => accessSync(p, fsConstants.X_OK), isFile = (p) => statSync(p).isFile() } = {}) {
	for (const dir of String(path ?? "").split(delimiter)) {
		if (dir === "" || !dir.startsWith("/")) continue;
		const candidate = join(dir, name);
		try {
			access(candidate);
			if (isFile(candidate)) return candidate;
		} catch {}
	}
	return null;
}

function fail(err, message) {
	err(`error: ${message}\n`);
	return 1;
}

/** Re-join an argv for display; quote what cmd.exe would split (spaces) or what is a path (backslashes). */
function quoteArgs(args) {
	return args.map((a) => (a.includes(" ") || a.includes("\\") ? `"${a}"` : a)).join(" ");
}

/** Is anything listening on host:port? up.mjs's probe, for up.mjs's reason: a plain connect, no protocol. */
function defaultProbeTcp(host, port, timeoutMs = 1500) {
	return new Promise((resolvePromise) => {
		const socket = netConnect({ host, port });
		const done = (result) => {
			socket.destroy();
			resolvePromise(result);
		};
		socket.setTimeout(timeoutMs, () => done(false));
		socket.on("connect", () => done(true));
		socket.on("error", () => done(false));
	});
}

/** Exit code of a spawned command; null when it could not launch (not on PATH) — the up.mjs pattern. */
function run(ctx, cmd, args) {
	return new Promise((resolvePromise) => {
		let child;
		try {
			child = ctx.spawn(cmd, args, { stdio: "ignore" });
		} catch {
			resolvePromise(null);
			return;
		}
		child.on("error", () => resolvePromise(null));
		child.on("close", (code) => resolvePromise(code));
	});
}

/**
 * Like runCapture() with the two streams SEPARATE, for a query whose answer is stdout alone (round 2, E2): podman
 * prints warnings on stderr on ordinary accounts, and merged into the answer they made a label read as someone else's.
 */
function runQuery(ctx, cmd, args) {
	return new Promise((resolvePromise) => {
		let child;
		try {
			child = ctx.spawn(cmd, args, { stdio: ["ignore", "pipe", "pipe"] });
		} catch {
			resolvePromise({ code: null, stdout: "", stderr: "" });
			return;
		}
		let stdout = "";
		let stderr = "";
		child.stdout?.on("data", (d) => (stdout += d));
		child.stderr?.on("data", (d) => (stderr += d));
		child.on("error", () => resolvePromise({ code: null, stdout, stderr }));
		child.on("close", (code) => resolvePromise({ code, stdout, stderr }));
	});
}

/** Like run() but with stdout+stderr captured, for read-only lookups (nssm status, is-active …). */
function runCapture(ctx, cmd, args) {
	return new Promise((resolvePromise) => {
		let child;
		try {
			child = ctx.spawn(cmd, args, { stdio: ["ignore", "pipe", "pipe"] });
		} catch {
			resolvePromise({ code: null, output: "" });
			return;
		}
		let output = "";
		child.stdout?.on("data", (d) => (output += d));
		child.stderr?.on("data", (d) => (output += d));
		child.on("error", () => resolvePromise({ code: null, output }));
		child.on("close", (code) => resolvePromise({ code, output }));
	});
}
