/**
 * How a process of this image reaches the child meter (issue #500; DES-USAGE-METER-VIA-API-PROVIDER-REGISTRY): the
 * argument injection a pi CLI child gets, and the nested runner. No pi import and nothing done at load, because the
 * child preload loads this file in every Node process a job starts.
 *
 * THE NESTED RUNNER. pi's stock subagent example starts its children as `process.execPath process.argv[1] <pi args>`,
 * and in a job argv[1] is run-job.mjs: the child is a second copy of this runner (measured, OQ-011 M1). Before this
 * file it ran the whole job prompt again, with its own meter, its own exit line and its own ledger directory. Now it
 * runs as the pi CLI it was spawned to be (runAsPiCli), metered like any pi CLI child through the parent's ledger.
 */
import { accessSync, constants, lstatSync, readlinkSync, realpathSync } from "node:fs";
import { dirname, isAbsolute, join } from "node:path";
import { fileURLToPath } from "node:url";
import { SUBSCRIPTION_ROUTE_LIMIT, SUBSCRIPTION_ROUTE_PROVIDERS, subscriptionRoute } from "./subscription-routes.mjs";

const HERE = dirname(fileURLToPath(import.meta.url));
/** The extension the child preload puts first on a pi child's command line. */
export const CHILD_METER_PATH = join(HERE, "child-meter.ts");
/** The runner itself, which a nested copy runs as its argv[1]. */
export const RUN_JOB_PATH = join(HERE, "..", "run-job.mjs");

/**
 * The files that run a full pi session, relative to the pi package root, and how each reads its arguments. Here, not in
 * child-preload.mjs, because the parent's detector (child-watch.mjs) matches the same five and must not load the
 * preload, which runs on import.
 */
export const PI_ENTRIES = Object.freeze([
	Object.freeze({ path: "dist/bundle/cli.js", kind: "cli" }),
	// cli.js only loads this one, where setupCli and main live; run directly it is the same CLI.
	Object.freeze({ path: "dist/bundle/cli-runtime.js", kind: "cli" }),
	Object.freeze({ path: "dist/cli.js", kind: "cli" }),
	// The rpc entries prepend `--mode rpc` themselves, so no subcommand can follow: every argument list is a session.
	Object.freeze({ path: "dist/bundle/rpc-entry.js", kind: "rpc" }),
	Object.freeze({ path: "dist/rpc-entry.js", kind: "rpc" }),
]);

/** The pi subcommands, dispatched on args[0] before any option is parsed (pinned in pinned-api.test.mjs). */
export const PI_SUBCOMMANDS = Object.freeze(["auth", "config", "install", "list", "mcp", "remove", "uninstall", "update"]);

/**
 * The arguments pi's main() reads its subcommand from, given the ones it was started with (argv[2] on), or null when pi
 * refuses them and exits before it loads any extension. Since pi 1.7.0 main() first takes `--agent-dir <dir>` out,
 * wherever it stands before a `--` (cli/agent-dir-arg.js takeAgentDirArg, issue #1119), so `pi --agent-dir d list` runs
 * the subcommand, and a preload that read argv[2] alone put its `-e` in front and turned `list` into a paid prompt. A
 * copy of pi's rule, held to it case by case in pinned-api.test.mjs: an `--agent-dir` with no directory after it is
 * pi's error exit.
 */
export function piCommandArgs(args) {
	const rest = [];
	for (let i = 0; i < args.length; i++) {
		const arg = args[i];
		if (arg === "--") {
			rest.push(...args.slice(i));
			break;
		}
		if (arg !== "--agent-dir") {
			rest.push(arg);
			continue;
		}
		if (!args[++i]) return null;
	}
	return rest;
}

/**
 * This process's pid namespace, as the inode number in `readlink /proc/self/ns/pid` (`pid:[4026532560]` gives
 * "4026532560"), or null where it cannot be read (no /proc: macOS, where the tests also run).
 */
export function readPidNamespace({ readlink = readlinkSync } = {}) {
	try {
		const match = /^pid:\[([0-9]+)\]$/.exec(readlink("/proc/self/ns/pid"));
		return match ? match[1] : null;
	} catch {
		return null;
	}
}

/**
 * The value the job's runner puts in PI_DISPATCH_RUNNER_PID (openChildLedger): its pid, and its pid namespace where it
 * can read one, as `<pid>:<namespace>`. A pid alone is not an identity: a process in a NEW pid namespace (`unshare
 * -Upf`, a sandbox wrapper that runs its command as the first child) can have the job runner's pid (measured: 2 under
 * Podman, 7 under Docker Desktop, both reached from inside a job). With the namespace beside it, that process is nested.
 */
export function runnerIdentity(pid, namespace = readPidNamespace()) {
	return namespace === null ? String(pid) : `${pid}:${namespace}`;
}

/**
 * Whether this process is a NESTED runner: PI_DISPATCH_RUNNER_PID is set and does not name this process, by pid and,
 * where one was recorded, by pid namespace. The job's runner sets that variable for every descendant
 * (openChildLedger), and the worker never passes it in, so the job's runner starts without it and any other process
 * that carries it was started below the runner. Nested when the pid differs, when the recorded namespace differs or
 * cannot be read here, or when the value is not `<pid>` or `<pid>:<namespace>` at all. A nested runner that wrongly
 * thinks it is the job's runner re-runs the job, and one that wrongly thinks it is nested runs a pi CLI or stops with
 * exit 2, so the doubt goes to nested. Where no namespace was recorded (no /proc) only the pid compares.
 */
export function isNestedRunner(env, pid, { pidNamespace = readPidNamespace } = {}) {
	// Read by name, not through usage-meter.mjs RUNNER_PID_ENV: this file loads nothing heavy. child-route.test.mjs drives it with that constant.
	// env-internal PI_DISPATCH_RUNNER_PID: set by the runner in its own environment and inherited, never by the worker.
	const runner = env.PI_DISPATCH_RUNNER_PID;
	if (runner === undefined) return false;
	const match = /^([1-9][0-9]*)(?::([0-9]+))?$/.exec(runner);
	if (!match || match[1] !== String(pid)) return true;
	if (match[2] === undefined) return false;
	return pidNamespace() !== match[2];
}

/**
 * The flag a pi child gets beside its meter: pi's built-in MCP stays off in every child (OQ-011 M6). A child is a pi
 * CLI the job's code started, and with it on the child connects the servers its agent dir's `mcp.json` names and,
 * when it trusts the project, the repo's `.pi/mcp.json`; a job connects only the operator's servers, in its own
 * session. The flag turns off the built-in only: MCP loaded as an ordinary extension is code the job chose to run.
 */
export const CHILD_NO_MCP = "--no-mcp";

/**
 * Issue #1098: the staged Anthropic subscription adapters a pi child must load for its own subscription admission, from
 * PI_SUBSCRIPTION_AUTH (the runner keeps it current for its descendants): the absolute `root` of each entry whose route
 * is a community adapter's (`native` false in subscription-routes.mjs, issue #1397: `anthropic`), distinct, at most as
 * many as the table has providers, never throwing. A child of a subscription job is admitted, as the job's runner is, only once that provider is
 * registered by its approved adapter, and nothing else would load it in a child: the job's packages reach the runner
 * alone (PI_PACKAGES), and a child's agent dir holds none. The child meter checks the adapter's content against the
 * entry's digest before it admits a call, so a root that is not the approved adapter loads and is never admitted, which
 * is no more than a spawner's own `-e` could load. An OpenAI subscription has no adapter to load.
 */
export function subscriptionAdapterRoots(env) {
	let entries;
	try {
		// env-internal PI_SUBSCRIPTION_AUTH: host-approved access snapshot metadata, never an operator override.
		entries = JSON.parse(env?.PI_SUBSCRIPTION_AUTH ?? "[]");
	} catch {
		return [];
	}
	if (!Array.isArray(entries)) return [];
	const roots = entries.filter((row) => SUBSCRIPTION_ROUTE_PROVIDERS.includes(row?.provider) && !subscriptionRoute(row.provider).native && typeof row.root === "string" && isAbsolute(row.root)).map((row) => row.root);
	return [...new Set(roots)].slice(0, SUBSCRIPTION_ROUTE_LIMIT);
}

/**
 * Insert `-e <meterPath> --no-mcp` first in a pi entry's arguments (argv[2] on), in place, then `-e <root>` for each
 * of `adapters` (subscriptionAdapterRoots, issue #1098), so a subscription's adapter loads right after the meter and
 * before every extension of the spawner's. False, and argv untouched, for a CLI whose first argument is a subcommand,
 * read as pi reads it (piCommandArgs).
 * First, not last and not before the first `--`: everything after `--` is a message, and in front of the spawner's own
 * `-e`s is what loads the meter before them (measured in both CLIs). `--no-mcp` drops only the `builtin:mcp` path from
 * the final set, so the meter still loads (pinned in child-meter.integration.test.mjs), and a spawner's own
 * `-e builtin:mcp` is dropped with it.
 */
export function injectChildMeter(argv, kind, meterPath = CHILD_METER_PATH, adapters = []) {
	if (kind === "cli" && PI_SUBCOMMANDS.includes(piCommandArgs(argv.slice(2))?.[0])) return false;
	argv.splice(2, 0, "-e", meterPath, CHILD_NO_MCP, ...adapters.flatMap((root) => ["-e", root]));
	return true;
}

/** Whether `argv` already carries the injection in front (the preload made it). */
export function hasChildMeter(argv, meterPath = CHILD_METER_PATH) {
	return argv[2] === "-e" && argv[3] === meterPath && argv[4] === CHILD_NO_MCP;
}

/**
 * "cli" when `argv1` is this image's run-job.mjs (by realpath) and the process is a nested runner, else null. The
 * preload's route for such a process is then the pi CLI's: the `starting` stub, `-e` first, no library hook. So a nested
 * runner is metered by exactly the route a pi CLI child is, with one meter, the extension's.
 */
export function nestedRunnerKind(argv1, { env, pid, realpath = realpathSync, runJob = RUN_JOB_PATH, pidNamespace = readPidNamespace }) {
	if (!isNestedRunner(env, pid, { pidNamespace })) return null;
	return isRunJob(argv1, realpath, runJob) ? "cli" : null;
}

/** Whether `argv1` is this image's run-job.mjs, by realpath. */
function isRunJob(argv1, realpath = realpathSync, runJob = RUN_JOB_PATH) {
	if (typeof argv1 !== "string" || argv1 === "") return false;
	try {
		return realpath(argv1) === realpath(runJob);
	} catch {
		return false;
	}
}

/**
 * Why `dir` cannot hold this process's ledger, or null when it can: set, absolute, a directory itself (not a link to
 * one), and writable and searchable by this process. A code, never the path.
 */
export function ledgerDirProblem(dir, { lstat = lstatSync, access = accessSync } = {}) {
	if (typeof dir !== "string" || dir === "") return "unset";
	if (!isAbsolute(dir)) return "relative";
	try {
		if (!lstat(dir).isDirectory()) return "not-a-directory";
		access(dir, constants.W_OK | constants.X_OK);
	} catch (error) {
		return typeof error?.code === "string" ? error.code : "unusable";
	}
	return null;
}

/** pi's unbundled CLI, from the copy of pi this runner imports (dist/index.js's sibling). */
function defaultCliUrl() {
	return new URL("./cli.js", import.meta.resolve("@earendil-works/pi-coding-agent")).href;
}

/**
 * The nested runner's whole life (run-job.mjs calls this and nothing else when isNestedRunner). It reads no exit key,
 * writes no exit line, installs no SIGTERM handler, reads nothing under /job and opens no ledger directory of its own.
 *
 *   - argv[1] must be run-job.mjs (by realpath), the shape pi's arguments assume; otherwise one line and exit 2.
 *   - The parent's ledger directory must be usable. If it is not, one line on stderr and exit code 2 (a config error,
 *     never retried), set as the exit code so the line is flushed: a child that cannot be metered does not run.
 *   - `-e child-meter.ts` first, unless the preload already put it there (it does, through nestedRunnerKind): with the
 *     preload missing (a spawner that replaced NODE_OPTIONS) the extension still loads and meters this process.
 *   - Then pi's UNBUNDLED dist/cli.js, which runs `setupCli()` and `main(process.argv.slice(2))`. Unbundled, because the
 *     runner's own imports already loaded that copy of pi: the CLI runs on the same module graph, one copy of pi in the
 *     process, and the extension's bare imports reach the same class the sessions dispatch through. The bundle would be
 *     a second, separate copy of pi beside the one already loaded.
 *
 * Returns "refused" or "cli". Resolves once pi's CLI module has run; pi's main then runs on its own, as in a pi process.
 */
export async function runAsPiCli({
	env = process.env,
	argv = process.argv,
	warn = (line) => process.stderr.write(line),
	setExitCode = (code) => {
		process.exitCode = code;
	},
	check = ledgerDirProblem,
	realpath = realpathSync,
	cliUrl = defaultCliUrl,
	load = (url) => import(url),
} = {}) {
	// Only as `<node> run-job.mjs <pi args>`: pi reads its arguments from argv[2] on, so a runner loaded some other way
	// (imported from `node -e`, argv[1] absent) would hand pi the meter's path as a message and load no meter.
	if (!isRunJob(argv[1], realpath)) {
		warn("pi-dispatch: a nested runner must be started as `node run-job.mjs <pi args>` (not-run-job); exit 2\n");
		setExitCode(2);
		return "refused";
	}
	// env-internal PI_DISPATCH_CHILD_LEDGER: set by the runner in its own environment and inherited, never by the worker.
	const problem = check(env.PI_DISPATCH_CHILD_LEDGER);
	if (problem !== null) {
		warn(`pi-dispatch: a nested runner cannot be metered, its parent's child ledger directory is unusable (${problem}); exit 2\n`);
		setExitCode(2);
		return "refused";
	}
	if (!hasChildMeter(argv)) injectChildMeter(argv, "cli", CHILD_METER_PATH, subscriptionAdapterRoots(env));
	await load(cliUrl());
	return "cli";
}
