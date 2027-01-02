#!/usr/bin/env node
import { existsSync, readFileSync } from "node:fs";
import * as nodeFs from "node:fs";
import { resolve } from "node:path";
import { parseArgs } from "node:util";
import { automationName } from "./automation-name.mjs";
import { TRIGGER_LOADER_ENV_KEYS, loadConfig, workerName } from "./config.mjs";
import { EXIT_POLICY, EXIT_WORKER_RESTART, installRejectionPrinter, installStdoutPipeGuard } from "./exit-code.mjs";
import { isEntryModule } from "./entry.mjs";
import { CHANGES_NOT_KNOWN, gitDirty, localRepoProblem } from "./git-dirty.mjs";
import { imageRefProblem } from "./image-ref.mjs";
import { modelIdProblem, providerIdProblem } from "./model-ref.mjs";
import { isNoLimit, isTurnLimit } from "./no-limit.mjs";
import { refusedBeforeScript } from "./bullmq-internals.mjs";
import { REPLY_ERROR_CLASSES, replyErrorClass, replyErrorWords } from "./reply-error-class.mjs";
import { cliDeploymentEnv, deploymentServiceEnv } from "./service-env.mjs";
import { WORKER_NAME_RE } from "./worker-name.mjs";

// Issue #804: `cliDeploymentEnv` lives in service-env.mjs, where `service restart --drain` reads it too (service.mjs
// must not import this entry module). Re-exported so every caller that took it from here keeps working.
export { cliDeploymentEnv };

/**
 * How long the kill switch waits on the host registry before acting on the shared queue alone, and on the keyspace scan
 * beside it. `status` holds the pollers' heartbeats to it too, the bound `readPollerStatus` has of its own.
 */
const FLEET_READ_TIMEOUT_MS = 2_000;

/**
 * How long `pi-dispatch status` waits on one Valkey (issue #1003). Every read it makes there ends by then: the refusal
 * check's PING, the registry, the queue discovery, the pollers' heartbeats, consumer demand, each queue's paused state
 * and counts, and the waiting details. Each read keeps its own bound and ends sooner when this comes first. Before it, a
 * Valkey that took the connection and answered nothing (a frozen server, a stopped container behind a live port, a
 * proxy that holds bytes) held status open with nothing printed, because the paused state and the counts had no bound.
 * `pause` and `resume` wait as long for their discovery and their writes (issue #1007), and say what each queue is.
 */
export const STATUS_DEADLINE_MS = 5_000;

/** How long a kill switch verb waits for a queue's close before it drops the connection (`closeWithin`). */
const KILL_SWITCH_CLOSE_TIMEOUT_MS = 1_000;

/**
 * Less of the deadline left than this is a spent deadline (`statusDeadline`'s `spent`), and no queue is built (issue
 * #1003). A queue needs that long at least: its connection comes up (the address judged, AUTH, SELECT, the ready check,
 * BullMQ's version read) before it can answer anything, and one closed while it is still opening has ioredis print its
 * failed ready check as an unhandled error. It is also what makes "spent" true when the reads ran out: a read bounded by
 * the deadline ends on a timer, and Node's timers run against the event loop's cached time, so on a loaded machine one
 * fires some milliseconds before the deadline by `performance.now()` (measured, with every timer 15 ms early: a status
 * whose reads had all run out still built its queue).
 */
const KILL_SWITCH_QUEUE_MIN_MS = 100;

const USAGE = `pi-dispatch — run pi coding-agent flows on your own folders

  pi-dispatch init         scaffold .env + triggers.json + pause-windows.json + pi-packages.json + subscriptions.json here
  pi-dispatch doctor [--json] [--fix] [--live [--venue=NAME]] [--openshell] [--secrets] [--no-publish] [--check-pools --cap-usd AMOUNT]
                           preflight Docker, Valkey, the job image, and your provider key; --fix offers to run each fix (y/N per action);
                           --live reads the backend declarations back off short-lived real containers (shown in docker ps while they run);
                           --venue=NAME holds --live to one venue this host runs jobs on (local, podman, openshell);
                           --openshell says whether this host is ready for the openshell venue (run anyway once PI_BACKENDS names it);
                           --secrets resolves each project secret bundle here and prints its variable names, never values;
                           every run publishes its checks to Valkey for the console and the panel (labels with paths
                           and secret values redacted, kept 7 days), and --no-publish skips that
                           --check-pools then makes one short PAID call to each random pool candidate no free read
                           speaks for, each held to AMOUNT dollars, and prints whether each answered
  pi-dispatch console [--name NAME] [--next /setup] [--port N] [--deployment DIR]
      get into the web console: starts its service if it stopped, then opens your browser signed in
  pi-dispatch up [--console] [--yes] [--adopt-volume] [--restart-proxy] [--refresh-proxy-rules]
      with --console also: [--ask-each] [--no-open] [--name NAME]
                           one consented pass: pull+tag the job image, start Valkey, init, doctor
  pi-dispatch join ADDRESS CODE [--name NAME]
                           make this machine one of a fleet, in an empty folder: the address and the code are on
                           System > Fleet > Add a machine, and the code works once within an hour
  pi-dispatch setup github mint GitHub App credentials in one browser click (App Manifest flow);
                           every write shown first and individually consented — no --yes here
                           (--webhook-url <URL> | --no-webhook) [--org <org>] [--name <appName>]
  pi-dispatch auth <status|login CONNECTION|logout CONNECTION|usage CONNECTION|trial CONNECTION>
                           manage host-owned subscription authentication, see docs/subscription-auth.md
  pi-dispatch auth <add CONNECTION PROVIDER|edit CONNECTION|default CONNECTION|next PROVIDER CONNECTION...|credit CONNECTION|credit-stop CONNECTION|credit-count CONNECTION|extra CONNECTION|extra-stop CONNECTION|remove CONNECTION|link CONNECTION PROVIDER|unlink CONNECTION>
                           change this machine's logins: it says what would change and asks (--yes answers), see docs/subscription-auth.md
  pi-dispatch machine finish
                           go on with a rename or a retirement of this machine that a person asked for and that was cut short
  pi-dispatch mcp <status|login SERVER|logout SERVER>
                           sign this host in to an MCP server that takes only OAuth, see docs/mcp.md
  pi-dispatch import-pi    stage your host pi setup (models/skills/persona) into a global overlay
                           [--no-extensions] [--with-packages] [--no-host-packages]
                           [--packages-file <path>] [--from <agentDir>] [--to <overlayDir>]

  pi-dispatch run <folder> --task "<what to do>" [--flow <name>]
                           [--provider <p>] [--model <m>] [--max-turns <n|none>] [--image <ref>] [--force]
  pi-dispatch run --trigger <cron id> [--after <date>]
                           fire one cron trigger now, once, exactly as its schedule would: its folder, flow,
                           task and every other field come from the triggers file (PI_TRIGGERS_FILE, else
                           ./triggers.json here); a second call in the same minute queues nothing.
                           --after holds that run until a date (2026-12-01, 00:00 UTC, or an instant with a
                           zone), within PI_DEFERRED_START_MAX_MS; at the date the worker reads the trigger
                           again, and a second --after for the same trigger moves the first.
                           Both run forms take PI_WORKER_NAME (and --trigger PI_TRIGGERS_FILE and
                           PI_MAX_COST_USD) from this shell, else from ./.env here, refusing a disagreement
  pi-dispatch sandbox <jobId>
                           re-open a finished run's sandbox as a shell — same image, same workspace,
                           no credentials  [--publish <port>[:<containerPort>]] [--pin]
  pi-dispatch sandbox <id> --attach
                           return to the tracked shell on its original runtime
  pi-dispatch sandbox --new <repo> --ref <branch|pr:N|sha> --as <trigger-index> [--pin]
                           prepare a kept workspace without an agent, container, reservation or run slot
  pi-dispatch opener install --config <approved Fleet export.json>
                           register pi-dispatch-open for this account; terminal commands wait for Enter
  pi-dispatch sandbox --list
                           what is still re-openable, for how long, and what is running now
  pi-dispatch canary --role <role> --model <provider/model> --flow <flow> --cap-usd <amount>
                           replay up to three retained recent jobs in disposable workspaces with forge
                           access blocked, under one experiment cap [--count 1..10] [--json]
  pi-dispatch canary --instructions --trigger <number> [--group <id>] --candidate <text> --cap-usd <amount>
                           try one more sentence of instructions on up to five retained runs of a trigger, the
                           same way [--count 1..5] [--json]; Zero touch copies the whole command

  pi-dispatch agent try antigravity
                           try Google's own agent on this machine, on a stand-in model that costs nothing: it says what
                           that agent can and can't do (docs/agents.md)
  pi-dispatch agent sign-in antigravity
                           sign in to it for this machine's jobs, with a code from any browser; sign-out takes it away.
                           In the console that is a button, on Connections, Subscriptions.
                           Jobs use it for the models you give to it on Models, and for no other

  pi-dispatch worker       drain the queue (run this in another terminal, or as a service)
  pi-dispatch relay        hold the model keys of this machine's jobs, each of which gets a token of its own instead
                           (docs/model-relay.md); run it as a service beside the worker
  pi-dispatch-receiver     webhook receiver for forge triggers, its own bin (see docs/github.md)
  pi-dispatch service <render|install|uninstall|status|start|stop|restart> [--receiver|--console|--relay] [--user|--system] [--force]
                           run the worker (or --receiver, --console, --relay) as an OS service — the deploy/ templates
                           rendered with this host's real paths, installed user-level;
                           \`service restart --drain\` lets this host's running jobs finish first
  pi-dispatch backup <folder> [--drain] [--yes] [--with-sessions] [--deadline-ms <n>] [--report] | --check [--json]
                           stop the writers, copy the Valkey volume (where this host runs it) and every
                           stateful file with its timestamps and checksums, start everything again; the
                           running jobs are listed and asked about first, --drain lets them finish;
                           --check changes nothing and says what would stop, how much it copies and
                           which entries are secret
  pi-dispatch restore <folder> --check [--json] | [--drain] [--yes] [--files-only] [--deadline-ms <n>] [--report]
                           [--expect-manifest <sha256>] with either: refuse a manifest that hashes otherwise
                           --check changes nothing and says what a restore brings back (one-shots that fire
                           again, spend windows that under-count, held jobs, newer run records); without it,
                           put the backup back and run doctor (docs/backup.md). --json prints the check as one
                           line of facts, --report writes the run's record in the deployment folder (the
                           console's Back up now and Restore)
  pi-dispatch egress render
                           write model-endpoints.conf here from model-endpoints.json (in place), then print
                           the command that reloads the egress proxy; it never reloads the proxy itself
  pi-dispatch triggers check [file]
                           judge a triggers file before you move it over the one the services run, by the rules
                           the worker, the receiver, the poller and the watch collector load it by ([file], else
                           PI_TRIGGERS_FILE, else ./triggers.json here); exit 1 names each that refuses and why
  pi-dispatch resident list [--json]
                           every resident of the triggers file's residents block: what its worker last said,
                           who holds its lease, and its stored pause
  pi-dispatch resident pause <name>
                           stop one resident: its worker withdraws its credential and stops it, and it stays
                           stopped until resumed
  pi-dispatch resident resume <name> [--yes]
                           clear that pause after you confirm (or --yes): it starts again from the current
                           configuration and may spend again
  pi-dispatch resident restart <name> [--yes]
                           stop one running resident and start it again at once, from the current
                           configuration, after you confirm (or --yes); a paused one is refused (resume it)
  pi-dispatch resident logs <name> [--lines <n>]
                           the end of its current segment's log on this host, or which host runs it
  pi-dispatch pause        stop taking new jobs (durable; survives worker restart)
  pi-dispatch resume       resume taking jobs
  pi-dispatch status       show paused state + job counts
  pi-dispatch status --target <owner/repo#12|group/project!7>
                           what the queue holds for one issue or pull request: its jobs queued or running,
                           and for each flow whether a new request would be joined to a job or dropped
  pi-dispatch capacity [--since 24h|7d|30d] [--host <name>] [--json] [--valkey-url <url>]
                           how busy each host was: busy and idle time, slots in use, memory and CPU
                           promised and used, waits and projects, read from the run records (jobs only)
  pi-dispatch metrics [--out <file>] [--valkey-url <url>]
                           the deployment's numbers in the Prometheus text format, printed or written whole to
                           a file a collector on this machine reads (docs/metrics.md); it sends nothing
  pi-dispatch cancel <jobId>  stop one job: a queued or held job is removed (the line says whether it had
                           made attempts; cancel records nothing), a running one is aborted on whichever
                           host owns it (its record says operator-cancel)
  pi-dispatch steer <jobId> [--later] <text…|->
                           send a message to a running job whose trigger has run.steer: the agent reads it
                           after its current tool calls, or with --later once it would otherwise stop;
                           - reads the text from stdin. Prints the message id and its state, never the text
  pi-dispatch steer --withdraw <jobId> <msgId>
                           take a message back: guaranteed while it is queued, best effort once written
  pi-dispatch failed list [--json]
  pi-dispatch failed remove <jobId> [<jobId> ...] [--preview] [--json]
  pi-dispatch failed remove --replaced [--before YYYY-MM-DD] [--preview] [--json]
  pi-dispatch failed remove --all [--before YYYY-MM-DD] [--preview] [--json]
                           the failed jobs, through the operator console (PI_CONSOLE_TOKEN, else a prompt), and
                           clearing them: --replaced takes those a later run did, --all every one, 100 at a time.
                           Their run records stay; a removed job can't be tried again
  pi-dispatch requests list [--project <id>] [--json]
  pi-dispatch requests show <request> [--json]
  pi-dispatch requests answer <request> --choice <key> | --text "<words>" | --approve | --decline  --on-word-of "<what the person said>" [--preview] [--json]
  pi-dispatch requests report <request> --outcome done|cannot [--reference <text>] [--date YYYY-MM-DD] [--note "<text>"] --on-word-of "<...>" [--preview] [--json]
  pi-dispatch requests tick <request> --step <number> [--undo] --on-word-of "<...>" [--preview] [--json]
  pi-dispatch requests withdraw <request> --on-word-of "<what the person said>" --reason "<why>" [--link <url>] [--preview] [--json]
                           the requests that wait for a person, through the operator console (PI_CONSOLE_TOKEN,
                           else a prompt): an agent's token does what a person let it on Settings > Access
  pi-dispatch chat <run-id | issue-url> --fork-as-job [--entry <id>] [--position before|at] [--provider <id>] [--model <id>] [--thinking <level>] [--message <text>] [--yes]
  pi-dispatch chat <run-id | issue-or-PR-url | session-key> [--fork] [--force] [--tools] [--pi <path>] [--console <addr>] [--yes]
                           open a run's chat here, through the operator console (PI_CONSOLE_TOKEN, else a prompt):
                           a running job is followed live and steered (Enter; /later <text>; /withdraw <id>; /plans;
                           Ctrl+C detaches), a parked one is answered, and a finished one (or a session key, or
                           --fork) opens in your own pi as a fork of its stored transcript, on the host that keeps
                           the sessions, with tools off unless --tools; the stored transcript is never changed.
                           A console that is not loopback is asked about first (the token goes over plain HTTP);
                           --yes answers that question

Config comes from the environment (see .env.example); flags override it per run.
Prefer being walked through all of this? The operator panel's /dispatch setup does every step
with a consent per action:  pi install npm:@edgehero/pi-dispatch-admin`;

	// Where this command's output goes. Defaults to the real stdout, so the CLI is byte-identical; a test
	// injects a collector instead of reassigning `process.stdout.write`. That matters because `node --test`
	// runs each file in a child process that serialises its own results over that same stdout, so a test
	// holding a replacement across an `await` swallows the runner's result frames (issue #266). `cwd` is the folder a
	// command takes for the deployment's (its `./.env` and `./triggers.json`); only `triggers` reads it so far (issue
	// #970), and a test passes one rather than moving the whole process with `process.chdir`. `statusDeadlineMs` is
	// `status`'s, `pause`'s and `resume`'s wait on one Valkey (`STATUS_DEADLINE_MS`, issues #1003 and #1007), shorter in a
	// test so a Valkey that never answers is seen in well under a second.
export async function main(argv = process.argv.slice(2), env = process.env, { write = (chunk) => process.stdout.write(chunk), writeErr = (chunk) => process.stderr.write(chunk), valkeyRefusal = valkeyRefusalAtStart, now = () => new Date(), controlClients = {}, cwd = process.cwd(), statusDeadlineMs = STATUS_DEADLINE_MS } = {}) {
	const cmd = argv[0];
	if (cmd === "auth") {
		const { LOGIN_VERBS, runLoginEdit } = await import("./login-cli.mjs");
		if (LOGIN_VERBS.includes(argv[1])) {
			// Issue #1605: a change of this machine's logins, which also reads what names one. By the command's own list: one written here
			// again left out the credit, paid extra usage and the links (issue #1751).
			const logins = cliDeploymentEnv(env, ["PI_AUTH_CONNECTIONS_FILE", "PI_AUTH_STORE_DIR", "PI_WORKER_NAME", "PI_SETTINGS_FILE", "PI_GLOBAL_PI_DIR", "PI_TRIGGERS_FILE", "PI_PROJECTS_FILE", "VALKEY_URL"], { cwd });
			if (logins.problem) { writeErr(`${logins.problem}\n`); return 2; }
			return runLoginEdit(argv.slice(1), { env: logins.env, cwd, write, writeErr, now: () => Number(now()) });
		}
		const { runAuth } = await import("./auth-cli.mjs");
		const deployment = cliDeploymentEnv(env, ["PI_AUTH_CONNECTIONS_FILE", "PI_AUTH_STORE_DIR", "PI_WORKER_NAME", "PI_SETTINGS_FILE", "PI_GLOBAL_PI_DIR", "VALKEY_URL"]);
		if (deployment.problem) { writeErr(`${deployment.problem}\n`); return 2; }
		return runAuth(argv.slice(1), { env: deployment.env, write, writeErr, now: () => Number(now()) });
	}

	if (cmd === "mcp") {
		const { runMcpAuth } = await import("./mcp-auth-cli.mjs");
		const deployment = cliDeploymentEnv(env, ["PI_AUTH_STORE_DIR", "PI_WORKER_NAME", "PI_SETTINGS_FILE", "PI_GLOBAL_PI_DIR"]);
		if (deployment.problem) { writeErr(`${deployment.problem}\n`); return 2; }
		return runMcpAuth(argv.slice(1), { env: deployment.env, write, writeErr });
	}

	if (cmd === "init") {
		const { runInit } = await import("./init.mjs");
		// The environment rides along so the next steps match the venue (issue #453): PI_BACKENDS=podman alone gets
		// the podman ladder.
		return runInit(process.cwd(), { env });
	}
	if (cmd === "setup-host") {
		const { runSetupHostCli, runSetupHostFinish } = await import("./setup-host.mjs");
		if (argv.length === 2 && argv[1] === "--finish") return runSetupHostFinish({ out: write, err: writeErr, cwd, env });
		if (argv.length !== 1) return 2;
		return runSetupHostCli({ env });
	}

	if (cmd === "doctor") {
		const { runDoctor } = await import("./doctor.mjs");
		// `fix` and `live` ride in the deps position (runDoctor(env, depsOrOpts)) — one options bag, no third arg.
		// `--openshell` (issue #683): the openshell venue's lines, before PI_BACKENDS blesses it (issue #684 made it blessable).
		// `--secrets` (issue #704): resolve each project secret bundle on this host, printing variable names and a count only.
		// Publishing (issue #712) is ON unless `--no-publish`; `--publish` says it explicitly (the worker's own runs pass it),
		// and the two together are refused rather than one silently winning.
		const flags = argv.slice(1);
		if (flags.includes("--publish") && flags.includes("--no-publish")) {
			writeErr("pi-dispatch doctor: --publish and --no-publish contradict each other; pass one\n");
			return 2;
		}
		// `--by-worker=<hours>` is the worker's own spawn saying so (doctor-spawner.mjs), with the interval it runs at, so
		// the record names who ran it and carries the real interval. Not in the usage: an operator has no reason to type it,
		// and one who does only mislabels their own run.
		// Held to the worker's own range (0 to DOCTOR_INTERVAL_MAX_HOURS), refused otherwise, as a mistyped flag is. 0 is a
		// worker with no schedule that ran it because a person asked (issue #1293, the host request `doctor`): the record
		// then says the worker ran it, with no interval to call it stale by.
		const byWorkerFlag = flags.find((f) => f.startsWith("--by-worker"));
		let publishBy = null;
		if (byWorkerFlag !== undefined) {
			const { DOCTOR_INTERVAL_MAX_HOURS } = await import("./doctor-spawner.mjs");
			const m = /^--by-worker=(\d{1,3})$/.exec(byWorkerFlag);
			const hours = m ? Number(m[1]) : NaN;
			if (!(hours >= 0 && hours <= DOCTOR_INTERVAL_MAX_HOURS)) {
				writeErr(`pi-dispatch doctor: --by-worker takes the worker's doctor interval in hours, 0 to ${DOCTOR_INTERVAL_MAX_HOURS}\n`);
				return 2;
			}
			publishBy = { worker: true, every: hours };
		}
		// Issue #1361: `--venue=NAME` holds the live read-backs to one venue; a name that is none of this host's is refused.
		const venueFlag = flags.find((f) => f.startsWith("--venue"));
		const venue = venueFlag === undefined ? null : venueFlag.slice("--venue=".length);
		if (venueFlag !== undefined && (!venueFlag.startsWith("--venue=") || !flags.includes("--live"))) {
			writeErr("pi-dispatch doctor: --venue=NAME goes with --live and names one venue\n");
			return 2;
		}
		// Issue #1108: `--check-pools --cap-usd <amount>`, the paid pool check, after doctor's own lines (whose free key read
		// it leaves to speak for the candidates it covers). Its exit code is the worse of the two.
		if (flags.includes("--check-pools")) {
			const { capFlag, runCheckPools } = await import("./model-pool-check-cli.mjs");
			const cap = capFlag(flags);
			if (cap.problem) {
				writeErr(`pi-dispatch doctor: ${cap.problem}\n`);
				return 2;
			}
			const doctorCode = await runDoctor(env, { json: flags.includes("--json"), fix: flags.includes("--fix"), live: flags.includes("--live"), venue, openshell: flags.includes("--openshell"), secrets: flags.includes("--secrets"), publish: !flags.includes("--no-publish"), publishBy });
			const checkCode = await runCheckPools(flags, env, { write, writeErr });
			return Math.max(doctorCode ?? 0, checkCode);
		}
		return runDoctor(env, { json: flags.includes("--json"), fix: flags.includes("--fix"), live: flags.includes("--live"), venue, openshell: flags.includes("--openshell"), secrets: flags.includes("--secrets"), publish: !flags.includes("--no-publish"), publishBy });
	}

	if (cmd === "up") {
		const { runUp } = await import("./up.mjs");
		return runUp(argv.slice(1), { env });
	}

	// Issue #1762: this machine joins a fleet, with the address and the code of Add a machine. `install.sh` types it.
	if (cmd === "join") {
		const { runJoin } = await import("./join.mjs");
		const stop = new AbortController(), end = () => stop.abort();
		// Kept armed (DES-STOP-HANDLERS-STAY-ARMED): a second Ctrl-C while the join takes itself away again would leave half of it behind.
		process.on("SIGINT", end).on("SIGTERM", end).on("SIGHUP", end);
		return runJoin(argv.slice(1), { env, signal: stop.signal });
	}

	if (cmd === "console") {
		const { runConsoleOpen } = await import("./console-open.mjs");
		return runConsoleOpen(argv.slice(1), { env });
	}

	if (cmd === "setup") {
		// Subcommand shape (`setup <forge>`) so future forges can land beside github without a new
		// top-level verb; an unknown or missing target prints guidance rather than guessing.
		// Issue #1265: the console's browser setup runs the same flow as its child, spoken in frames on stdin and stdout
		// (`INT-CONSOLE-SETUP-HOST`, "The GitHub App"). Exactly this argv: every input comes on stdin, never as a flag.
		// Issue #1762: what is left of a new machine after the one yes of `up --console`, started by the console.
		if (argv[1] === "ready" && argv.length === 2) {
			const { runSetupReady } = await import("./setup-ready.mjs");
			return runSetupReady({ env, out: write });
		}
		// Issue #1762: once the setup talk connected a forge, this machine hears of what happens there.
		if (argv[1] === "listen" && argv.length === 2) {
			const { runSetupListen } = await import("./setup-listen.mjs");
			return runSetupListen({ env, out: write, input: process.stdin.isTTY ? null : process.stdin });
		}
		// Issue #1762: a first login from Set up: what it stands on, and then that sign-in in frames.
		if (argv[1] === "login") {
			const { runSetupLogin } = await import("./setup-login.mjs");
			return runSetupLogin(argv.slice(2), { env, write });
		}
		// Issue #1762: the reads of the setup talk, one JSON request on stdin.
		if (argv[1] === "look" && argv.length === 2) {
			const { runSetupLook } = await import("./setup-look.mjs");
			return runSetupLook({ env });
		}
		if (argv[1] === "github" && argv[2] === "--frames" && argv.length === 3) {
			const { runGithubAppFrames } = await import("./github-app-frames.mjs");
			return runGithubAppFrames();
		}
		if (argv[1] === "github") {
			const { runGithubAppSetup } = await import("./github-app-setup.mjs");
			return runGithubAppSetup(argv.slice(2), { env });
		}
		write(`pi-dispatch setup <target> — guided credential setup\n\n  targets: github\n\n  pi-dispatch setup github (--webhook-url <URL> | --no-webhook) [--org <org>] [--name <appName>]\n      mint GitHub App credentials via the App Manifest flow — one browser click returns the app id,\n      private key, and webhook secret; every write is shown first and individually consented\n`);
		return argv[1] ? 1 : 0;
	}

	if (cmd === "import-pi") {
		const { runImportPi } = await import("./import-pi.mjs");
		return runImportPi(argv.slice(1), { env });
	}

	if (cmd === "updates") {
		const { runUpdatesCli } = await import("./updates-cli.mjs");
		return runUpdatesCli(argv.slice(1), { env });
	}

	if (cmd === "sandbox") {
		const { runSandbox } = await import("./sandbox-cli.mjs");
		return runSandbox(argv.slice(1), { env });
	}
	if (cmd === "resident") {
		// Issue #1136: the kill switch's footing (`killSwitchValkeyUrls`, never loadConfig), so a resident can be paused on
		// a deployment whose forge auth is broken.
		const { runResident } = await import("./resident-cli.mjs");
		return runResident(argv.slice(1), { env, cwd, write, writeErr, valkeyRefusal, now: () => Number(now()), deploymentEnv: cliDeploymentEnv });
	}
	if (cmd === "agent") {
		// Issue #1320: a trial of an agent that is not pi, and its sign-in for jobs (issue #1843). It reads what this deployment's worker runs its jobs with, and starts no job.
		const { agentTrialParts, runAgent } = await import("./agent-trial.mjs");
		return runAgent(argv.slice(1), { env, write, writeErr, ...agentTrialParts({ env, cwd }) });
	}
	if (cmd === "opener") {
		const { runOpener } = await import("./opener-cli.mjs");
		return runOpener(argv.slice(1), { env });
	}
	if (cmd === "canary") {
		const { runCanary } = await import("./canary-cli.mjs");
		return runCanary(argv.slice(1), { env, write, deploymentEnv: cliDeploymentEnv });
	}

	if (cmd === "worker") {
		// Issue #1361: a rename that was cut short is finished or put back first; where that changed the name, the service manager
		// starts this process again with it (exit 75, exit-code.mjs).
		const { renameBeforeStart } = await import("./machine-wiring.mjs");
		const renamed = await renameBeforeStart({ env, dir: cwd, log: (event, fields) => write(`${JSON.stringify({ event, ...fields })}\n`) });
		if (renamed === "restart") return EXIT_WORKER_RESTART;
		const { startWorker } = await import("./start.mjs");
		await startWorker(env);
		return 0; // the worker keeps the process alive until SIGTERM
	}

	if (cmd === "relay") {
		// Issue #1311. Its settings alone: it needs no other line of `.env`, and holds none.
		const { MODEL_RELAY_ENV_KEYS, runModelRelay } = await import("./model-relay-cli.mjs");
		const deployment = cliDeploymentEnv(env, MODEL_RELAY_ENV_KEYS, { cwd });
		if (deployment.problem) { writeErr(`${deployment.problem}\n`); return 2; }
		return runModelRelay(argv.slice(1), { env: deployment.env, cwd, out: write, err: writeErr });
	}

	if (cmd === "service") {
		const { runServiceCommand } = await import("./service.mjs");
		return runServiceCommand(argv.slice(1), { env });
	}

	if (cmd === "machine") {
		// Issue #1361: what is left of a rename or a retirement this machine began, and nothing where none was begun.
		if (argv[1] !== "finish" || argv.length !== 2) { writeErr("usage: pi-dispatch machine finish\n"); return 2; }
		const deployment = cliDeploymentEnv(env, ["VALKEY_URL", "PI_BACKENDS", "PI_WORKER_NAME"], { cwd });
		if (deployment.problem) { writeErr(`${deployment.problem}\n`); return 2; }
		if (typeof deployment.env.VALKEY_URL !== "string") { writeErr("pi-dispatch machine finish: no VALKEY_URL here; run it in the deployment folder\n"); return 2; }
		const { runMachineFinish } = await import("./machine-wiring.mjs");
		return runMachineFinish({ env: deployment.env, shellEnv: env, dir: cwd, out: write, now: () => Number(now()), log: () => {} });
	}

	if (cmd === "backup" || cmd === "restore") {
		// Issue #1322: every stateful path resolved as the services read it, the writers stopped through `service`.
		const { runBackup, runRestore } = await import("./backup.mjs");
		return (cmd === "backup" ? runBackup : runRestore)(argv.slice(1), { env, cwd, out: write, err: writeErr });
	}

	if (cmd === "egress") {
		const { runEgress } = await import("./egress-cli.mjs");
		return runEgress(argv.slice(1), { env, out: write });
	}

	if (cmd === "triggers") {
		// Issue #970: `check` alone. It judges a file and changes nothing, so it reads no Valkey.
		const { runTriggers } = await import("./triggers-cli.mjs");
		return runTriggers(argv.slice(1), { env, cwd, out: write, err: writeErr, now: () => Number(now()) });
	}

	if (cmd === "run") {
		const { values, positionals } = parseArgs({
			args: argv.slice(1),
			allowPositionals: true,
			options: {
				task: { type: "string" },
				flow: { type: "string" },
				provider: { type: "string" },
				model: { type: "string" },
				"max-turns": { type: "string" },
				image: { type: "string" }, // the container image for this one job; blank/absent = PI_JOB_IMAGE
				force: { type: "boolean", default: false },
				trigger: { type: "string" }, // issue #505: fire this cron trigger once, by hand
				after: { type: "string" }, // issue #1126: hold that run until a date, `--trigger` only
			},
		});
		if (values.trigger !== undefined) return runTrigger(values, positionals, env, { write, valkeyRefusal, now });
		// Issue #1126: a dated start belongs to a fired trigger, whose fields the worker reads again at the date. A folder
		// run carries its task on the command line, so there is nothing to read again: refused, never ignored.
		if (values.after !== undefined) return fail("--after goes with --trigger <cron id> only: it holds a fired cron trigger until a date. Nothing was queued.");
		const folder = positionals[0] && resolve(positionals[0]);
		if (!folder || !existsSync(folder)) return fail(`folder not found: ${positionals[0] ?? "(none given)"}`);
		if (!values.task) return fail("a --task is required");
		// The one image rule (`image-ref.mjs`, issue #471 gate round 1), before anything is queued: a dash-leading `--image`
		// was enqueued as it was and reached the runtime's argv as a flag at job start. Empty stays "the default", as below.
		if (values.image) {
			const problem = imageRefProblem(values.image);
			if (problem) return fail(`--image ${problem.reason} (got ${JSON.stringify(values.image)})`);
		}
		// The one model-id and provider-id rule (model-ref.mjs, issue #673), before anything is queued, so a local run's
		// model is one the console's runs filter can find, as a trigger's, PI_MODEL's and the overlay's are. An empty
		// flag is refused too, never read as absent: it used to be enqueued as "" and run on a model named "". The
		// value is not echoed, as no other refusal of this rule echoes it.
		for (const [flag, judge] of [["provider", providerIdProblem], ["model", modelIdProblem]]) {
			if (values[flag] === undefined) continue;
			const problem = judge(values[flag]);
			if (problem) return fail(`--${flag} ${problem}. Nothing was queued.`);
		}
		// Issue #1456: the trigger's own rule for `run.maxTurns`, before anything is queued. The flag used to be handed on as
		// `Number(...)`: a 0 reached the container and ended there, and a word that is no number was dropped on its way
		// through the queue, so the job ran under the deployment's limit as though nobody had asked.
		let maxTurns;
		if (values["max-turns"] !== undefined) {
			const typed = values["max-turns"].trim();
			maxTurns = isNoLimit(typed) ? typed : /^[0-9]{1,15}$/.test(typed) ? Number(typed) : null;
			if (!isTurnLimit(maxTurns)) return fail("--max-turns must be a whole number of 1 or more, or none for no turn limit. Nothing was queued.");
		}

		// The worker's folder rule, before anything is queued (issue #524): `.git` at the folder itself and a commit at
		// HEAD. A folder that fails it used to be queued anyway and refused at pickup as a generic `config-refused`.
		// Not waved away by --force: that flag accepts uncommitted work, and the worker refuses this either way.
		const notARepo = localRepoProblem(folder, { timeoutMs: 10_000 });
		if (notARepo) return fail(`${notARepo} Nothing was queued.`);

		// A local job edits the folder IN PLACE with no undo (SECURITY.md). Refuse a dirty working
		// tree unless --force, so a bad run cannot mix with uncommitted work the operator can't
		// cleanly separate.
		if (!values.force) {
			const dirty = await gitDirty(folder);
			if (dirty === null) return fail(`${folder} is not a usable git repository`);
			if (typeof dirty === "string") return fail(`${CHANGES_NOT_KNOWN[dirty](folder)}. Nothing was queued.`);
			if (dirty) return fail(`${folder} has uncommitted changes. Commit or stash them, or pass --force.`);
		}

		// Which host queue (review of PR #575): PI_WORKER_NAME by the deployment's rule, as VALKEY_URL below is, so `run`
		// from the deployment folder queues where that folder's worker drains even when this shell does not export it.
		const deployment = cliDeploymentEnv(env, ["PI_WORKER_NAME"]);
		if (deployment.problem) return fail(`${deployment.problem}. Nothing was queued.`);
		const config = loadConfig(deployment.env);
		const { cliValkeyUrl, parseConnection } = await import("./connection.mjs");
		// PR #475's review: VALKEY_URL as the password is read, this shell's else the deployment .env's (a disagreement
		// named), not the shell's alone: from the folder of a Valkey on another port, `run` dialled 6379.
		const valkeyUrl = cliValkeyUrl(env);
		const { makeQueue, enqueueLocalJobReporting, hostQueueName, swallowedRunSentence } = await import("./queue.mjs");
		// failFast: a one-shot enqueue must not hang forever if Valkey is down -- error clearly.
		// Onto THIS host's queue when the deployment declares a name (issue #57). The folder was checked
		// against this machine's filesystem a few lines up, so this machine is the only one that can run it;
		// enqueueing it where every host drains would be handing a job to a peer that has no such folder.
		const hq = config.workerNameDeclared ? hostQueueName(config.workerName) : null;
		// Issue #464 (gate round 3): judged before anything is sent, so a refused Valkey is said as the refusal it is, from
		// any directory. Only a refusal stops here; nothing answering is the "could not reach" below.
		const refused = await valkeyRefusal(valkeyUrl, env);
		if (refused) return fail(refused);
		const queue = makeQueue(parseConnection(valkeyUrl, { failFast: true }), { ...(hq ? { name: hq } : {}) });
		try {
			// Absent flags stay absent (undefined) so the value resolves at job start against the
			// settings overlay/env, not a default frozen here (INT-CONFIG-OVERLAY-CONTRACT).
			const { id: jobId, existing } = await enqueueLocalJobReporting(queue, {
				folder,
				task: values.task,
				flow: values.flow,
				provider: values.provider,
				model: values.model,
				maxTurns,
				// || not the raw value: `--image ""` must collapse to absent rather than becoming a falsy string that
				// throws inside buildDockerRunArgs after a budget slot is reserved.
				image: values.image || undefined,
				now: now(),
			});
			// Issue #530: the closing line used to say "run `pi-dispatch worker` to process it" while workers ran. It now
			// says what this queue shows, asked on the connection the enqueue already holds, and only when a job was queued.
			const hint = existing ? null : await workerHint(queue);
			write(runQueuedLine({ jobId, existing, folder, hint }, { swallowedRunSentence }));
		} catch (error) {
			return fail(error?.valkeyRefused ? error.message : `could not reach Valkey at ${(await import("./connection.mjs")).urlShown(valkeyUrl)}: ${(await import("./valkey-auth.mjs")).valkeyDownHint(valkeyUrl)}\n  ${error.message}`);
		} finally {
			await queue.close().catch(() => {});
		}
		return 0;
	}

	if (cmd === "pause" || cmd === "resume" || cmd === "status") {
		// The kill switch reads ONLY VALKEY_URL, not the full loadConfig -- it must work even when
		// GitHub auth is misconfigured, so an operator can always stop the queue. Which VALKEY_URL (PR #475's review,
		// rounds 1 and 2): `--valkey-url <url>` when the operator names one; else this shell's and the deployment .env's
		// (the one resolver, `valkeyUrlFor`). When those two DISAGREE, a stale export must not make "paused" true of the
		// wrong Valkey (measured: `pause` paused the shell's while the service's kept taking jobs), so the kill switch
		// keeps its promise the safe way: `pause` pauses BOTH and says so, `status` shows both, and `resume`, which would
		// START spending, refuses until the operator names which. Every URL is printed through `urlShown`: a password in
		// one never reaches the terminal.
		const { urlShown } = await import("./connection.mjs");
		// `status --target <item>` (issue #932): what the queue holds for one issue or pull request. Read-only, so it
		// takes the kill switch's URL rule and shows every URL it resolves to, as plain `status` does.
		const picked = await killSwitchUrls(argv.slice(1), env, cmd === "status" ? { target: { type: "string" } } : {}, cwd);
		if (picked.error) return fail(picked.error);
		if (picked.positionals.length > 0) return fail(`pi-dispatch ${cmd} takes no argument but ${cmd === "status" ? "--target <item> and " : ""}--valkey-url <url> (got ${picked.positionals.map((p) => JSON.stringify(p)).join(" ")})`);
		let item = null;
		if (picked.values?.target !== undefined) {
			const { parseSemanticItem } = await import("./forges.mjs");
			const { parseLocalItem } = await import("./local-item.mjs");
			item = parseSemanticItem(picked.values.target);
			// Issue #1358: such a task has no window in the queue, and where it stands is on its own page.
			if (parseLocalItem(picked.values.target) !== null) return fail("--target takes an issue or pull request of a forge, and this is a task pi-dispatch keeps itself: its page in the console says where it stands");
			if (item === null) return fail("--target takes an issue or pull request as the queue names it: owner/repo#12, or group/project!7 for a GitLab merge request or an Azure DevOps pull request");
		}
		if (picked.urls.length > 1) {
			if (cmd === "resume") return fail(`${picked.disagreement}: resume would start jobs on one of them, so it names neither. Say which: pi-dispatch resume --valkey-url <url>`);
			process.stderr.write(`warning: ${picked.disagreement}: ${cmd === "pause" ? "pausing both" : "showing both"}\n`);
		}
		// Issue #964: a pause or resume also flips this host's own queue, on the deployment's Valkey alone: the one this
		// command reaches with no --valkey-url (the `.env`'s on a disagreement), so never the shell's, and never a
		// --valkey-url that names another: this host's worker drains neither, and a pause there would write a meta key every
		// later scan of it lists.
		const own = cmd === "pause" || cmd === "resume" ? await ownQueueOf(env, cwd) : { names: [], problem: null };
		const ownAt = own.names.length > 0 || own.problem ? await deploymentValkeyUrl(env, cwd, picked.urls, urlShown) : null;
		let code = 0;
		for (const url of picked.urls) {
			const label = picked.urls.length > 1 ? `[${urlShown(url)}] ` : "";
			code = Math.max(code, item !== null
				? await targetStatus(item, url, { env, write, label, urlShown, valkeyRefusal, now, controlClients, deadlineMs: statusDeadlineMs })
				: await killSwitch(cmd, url, { env, write, label, urlShown, valkeyRefusal, now, controlClients, cwd, own: url === ownAt ? own : null, deadlineMs: statusDeadlineMs }));
		}
		return code;
	}

	if (cmd === "capacity") {
		// Read-only, and on the kill switch's footing: the Valkey URL and the logs directory, never loadConfig (issue #599).
		const { runCapacity } = await import("./capacity-cli.mjs");
		return runCapacity(argv.slice(1), { env, write, valkeyRefusal, deploymentEnv: cliDeploymentEnv });
	}

	if (cmd === "metrics") {
		// `capacity`'s footing (issue #1312): read-only, the Valkey URL and the logs directory, never loadConfig.
		const { runMetrics } = await import("./metrics-cli.mjs");
		return runMetrics(argv.slice(1), { env, cwd, write, errWrite: writeErr, now: () => Number(now()), valkeyRefusal, deploymentEnv: (e, keys) => cliDeploymentEnv(e, keys, { cwd }) });
	}

	if (cmd === "cancel") {
		// The kill switch's doctrine (issue #287): VALKEY_URL only, never loadConfig, so one misbehaving
		// job can be stopped even when everything else about the deployment is misconfigured. On a shell/.env
		// disagreement it refuses until the operator names which (PR #475's review): a job id belongs to one Valkey.
		const picked = await killSwitchUrls(argv.slice(1), env);
		if (picked.error) return fail(picked.error);
		if (picked.positionals.length > 1) return fail(`pi-dispatch cancel takes one job id (got ${picked.positionals.map((p) => JSON.stringify(p)).join(" ")})`);
		const jobId = picked.positionals[0];
		if (picked.urls.length > 1) return fail(`${picked.disagreement}: a job lives in one of them. Say which: pi-dispatch cancel ${jobId ?? "<jobId>"} --valkey-url <url>`);
		const { cancelLifecycleFeed, runCancel } = await import("./cancel-cli.mjs");
		// Issue #1136: a job removed before it ran ends in this host's job lifecycle feed, read from the deployment as
		// `capacity` reads it; one that cannot be told writes no line and never stops the cancel.
		const lifecycleFeed = await cancelLifecycleFeed(env, { deploymentEnv: cliDeploymentEnv });
		return runCancel(jobId, picked.urls[0], { write, lifecycleFeed });
	}

	if (cmd === "steer") {
		// cancel's footing (issue #646): VALKEY_URL only, the kill switch's resolver, and a refusal on a shell/.env
		// disagreement, since a job id belongs to one Valkey. parseArgs is strict, so a word of the message that looks
		// like a flag is refused rather than silently dropped from the text; `--` or stdin is the way to send one.
		const picked = await killSwitchUrls(argv.slice(1), env, { later: { type: "boolean", default: false }, withdraw: { type: "boolean", default: false } });
		if (picked.error) return fail(/^Unknown option|^Option '/.test(picked.error) ? `${picked.error}\n  A message word that starts with a dash needs -- before the text, or pass - and pipe the text on stdin. Nothing was sent` : picked.error);
		if (picked.urls.length > 1) return fail(`${picked.disagreement}: a job lives in one of them. Say which: pi-dispatch steer ${picked.positionals[0] ?? "<jobId>"} --valkey-url <url> ...`);
		const { runSteer } = await import("./steer-cli.mjs");
		return runSteer({ positionals: picked.positionals, later: picked.values.later, withdraw: picked.values.withdraw }, picked.urls[0], { write });
	}

	if (cmd === "chat") {
		// Through the operator console (issue #647): its cookie login, its run lookup and its actions, never Valkey, so a
		// terminal behind an SSH tunnel needs nothing else. The fork mode reads this host's session store directly.
		const { runChat } = await import("./chat-cli.mjs");
		return runChat(argv.slice(1), { env, out: (line) => write(`${line}\n`), err: (line) => writeErr(`${line}\n`), deploymentEnv: cliDeploymentEnv });
	}

	if (cmd === "failed") {
		// The failed jobs, listed and cleared through the operator console and its rules (issue #1885), never Valkey.
		const { runFailed } = await import("./failed-cli.mjs");
		return runFailed(argv.slice(1), { env, out: (line) => write(`${line}\n`), err: (line) => writeErr(`${line}\n`), deploymentEnv: cliDeploymentEnv });
	}

	if (cmd === "requests") {
		// What waits for a person, read and handled through the operator console and its rules (issue #1736), never Valkey.
		const { runRequests } = await import("./requests-cli.mjs");
		return runRequests(argv.slice(1), { env, out: (line) => write(`${line}\n`), err: (line) => writeErr(`${line}\n`), deploymentEnv: cliDeploymentEnv });
	}

	write(`${USAGE}\n`);
	return cmd && cmd !== "--help" && cmd !== "-h" ? 1 : 0; // asked-for help is success; a typo is not (the receiver's rule)
}

/**
 * The Valkey(s) a kill-switch verb acts on: the one rule of `killSwitchValkeyUrls` (valkey-endpoint.mjs), shared with the
 * panel. The verb's own flags are parsed with parseArgs over what follows the verb (PR #475's review, round 3: a hand
 * scan took `--valkey-url` for the job id in `cancel --valkey-url URL j1`). `extraOptions` adds a verb's own parseArgs
 * flags (steer's `--later` and `--withdraw`), returned in `values`. `{ urls, disagreement, positionals, values }` or
 * `{ error }`; a note (a URL that matches neither side) is written to stderr.
 */
async function killSwitchUrls(args, env, extraOptions = {}, cwd = undefined) {
	let parsed;
	try {
		parsed = parseArgs({ args, allowPositionals: true, options: { ...extraOptions, "valkey-url": { type: "string" } } });
	} catch (error) {
		return { error: error.message };
	}
	const { killSwitchValkeyUrls } = await import("./connection.mjs");
	const picked = killSwitchValkeyUrls({ env, flagUrl: parsed.values["valkey-url"] ?? null, ...(cwd ? { cwd } : {}) });
	if (picked.error) return picked;
	if (picked.note) process.stderr.write(`warning: ${picked.note}\n`);
	return { ...picked, positionals: parsed.positionals, values: parsed.values };
}

/**
 * `pi-dispatch run --trigger <cron id>` (issue #505): fire one cron trigger now, once, as its schedule would. Typed by
 * an operator only; no tool calls it. It is the way to run a `run.portfolio` job without waiting for its schedule
 * (`pi-dispatch run <folder>` makes a manual job, which never carries the flag).
 *
 * WHICH FILE: `PI_TRIGGERS_FILE`, else `./triggers.json` in this directory, doctor's rule (`triggersPath`) and the
 * one-shot rule the worker's own live checks read by, so the command and the worker's check of the portfolio flag
 * read one file. Not `config.triggersFile`, whose null means "the worker schedules no cron": a trigger fired by hand
 * does not need the worker's scheduler.
 *
 * WHAT IS QUEUED: the trigger's own scheduler entry, from `loadSchedules` over that file (so a file the worker would
 * refuse is refused here, with the loader's message), and its data passed through whole. Nothing on the command line
 * can change it, so every other `run` flag is refused beside `--trigger`. The job id is `manual:<id>:<minute>`,
 * deduplicated through the same read back as `pi-dispatch run`.
 *
 * WHERE: on the queue the worker of this host schedules the trigger on (its own host queue when the deployment
 * declares a name, else the shared one), because the trigger's folder is on this machine. A trigger whose folder is
 * not here belongs to another host, and is refused with the command to run there: queued here, no worker could run it.
 */
async function runTrigger(values, positionals, env, { write, valkeyRefusal, now }) {
	const id = values.trigger;
	const extra = ["task", "flow", "provider", "model", "max-turns", "image"].filter((k) => values[k] !== undefined);
	if (values.force) extra.push("force");
	if (positionals.length > 0 || extra.length > 0) {
		return fail(`--trigger takes no folder and no other flag but --after (got ${[...positionals.map((p) => JSON.stringify(p)), ...extra.map((k) => `--${k}`)].join(" ")}): the trigger's own fields are what runs. Nothing was queued.`);
	}
	// Issue #1126: `--after`, the one flag allowed beside `--trigger`: the date the run is held until, in the grammar a
	// `pi:after:` label takes (a bare date is 00:00 UTC; a time needs its zone). Judged here, before anything is read or
	// queued; the past and the horizon are judged below, once the deployment's horizon is known.
	let afterMs = null;
	if (values.after !== undefined) {
		const { deferredInstantMs } = await import("./deferred-start.mjs");
		afterMs = deferredInstantMs(values.after);
		if (afterMs === null) return fail("--after takes a date (2026-12-01, meaning 00:00 UTC) or an instant with its zone (2026-12-01T08:00Z, or +02:00). Nothing was queued.");
	}
	// PI_TRIGGERS_FILE and PI_WORKER_NAME by the deployment's rule (review of PR #575), the one VALKEY_URL is read by
	// below: which file and which host queue are the deployment's facts, and a shell that does not export them must not
	// read ./triggers.json or queue on the shared queue while the service uses the `.env`'s. PI_MAX_COST_USD too: it is
	// the one other config value the worker's trigger loader (`loadSchedules`) accepts or refuses a file by (a trigger's
	// `run.maxCostUsd` above it), so this command refuses exactly the files the worker refuses. `fleet` is the declared
	// PI_WORKER_NAME, already here. Keep this list equal to the loader's config inputs.
	// PI_DEFERRED_START_MAX_MS too, when `--after` is given: the horizon is the worker's, and judging it by a different
	// value here would queue a run the worker then refuses, or refuse one it would hold.
	const deployment = cliDeploymentEnv(env, afterMs === null ? TRIGGER_LOADER_ENV_KEYS : [...TRIGGER_LOADER_ENV_KEYS, "PI_DEFERRED_START_MAX_MS"]);
	if (deployment.problem) return fail(`${deployment.problem}. Nothing was queued.`);
	const { triggersPath } = await import("./doctor.mjs");
	const path = triggersPath(deployment.env, process.cwd());
	if (path === "" || !existsSync(path)) return fail(`no triggers file at ${path === "" ? "(PI_TRIGGERS_FILE is empty)" : path}. Set PI_TRIGGERS_FILE or run this from the deployment folder. Nothing was queued.`);

	const config = loadConfig(deployment.env);
	if (afterMs !== null) {
		const at = Number(now());
		if (afterMs <= at) return fail("--after names a moment that has already passed: fire the trigger without --after to run it now. Nothing was queued.");
		if (afterMs - at > config.deferredStartMaxMs) return fail(`--after is further out than this deployment holds a run (PI_DEFERRED_START_MAX_MS, ${Math.floor(config.deferredStartMaxMs / 86_400_000)} days). Nothing was queued.`);
	}
	const { loadSchedules } = await import("./schedules.mjs");
	let schedule;
	try {
		// One read, validated whole by the shared loader (so a file the worker would refuse is refused here, with its
		// message). The cron schedule is looked up FIRST: only when no cron trigger has this id is the raw file asked
		// whether a webhook entry carries it, so a webhook entry spelling the same id never hides the cron trigger.
		const text = readFileSync(path, "utf8");
		schedule = loadSchedules({ ...config, triggersFile: path }, { readFileSync: () => text, fleet: config.workerNameDeclared }).find((s) => s.schedulerId === id);
		if (!schedule) {
			const rows = JSON.parse(text).triggers;
			// Issue #1359: an automation that is off starts nothing, by hand either, and says which switch to turn.
			const off = rows.find((t) => t?.on?.type === "cron" && t.on.id === id && t.off === true);
			if (off) return fail(`${automationName(off, 0, () => null) === null ? `cron trigger "${id}"` : `"${automationName(off, 0)}" (cron trigger "${id}")`} is switched off ("off": true in ${path}), so nothing starts it. Switch it on in the console, or take "off" out of its entry, and run this again. Nothing was queued.`);
			const named = rows.find((t) => t?.on?.id === id && t.on.type !== "cron");
			if (named) return fail(`trigger "${id}" is a ${String(named.on.type)} trigger: only a cron trigger can be fired by hand. Nothing was queued.`);
		}
	} catch (error) {
		return fail(`${error?.message ?? error}. Nothing was queued.`);
	}
	if (!schedule) return fail(`no cron trigger with id "${id}" in ${path}. Nothing was queued.`);
	if (schedule.unserved === "worker-mismatch") return fail(`cron trigger "${id}" belongs to its declared run.worker. Run this command on that worker host. Nothing was queued.`);
	if (schedule.unserved) return fail(`cron trigger "${id}" runs on another host: its folder is not on this machine. Run this command on the host that has the folder. Nothing was queued.`);
	// The worker's folder rule, `run <folder>`'s check (issue #524): `.git` at the folder and a commit at HEAD, or the job
	// is refused at pickup. Uncommitted changes stay allowed, as they are for every scheduled tick.
	// Issue #834: a cron run on a repository has no folder; its job clones the repository like any forge job.
	const notARepo = schedule.data.kind === "local" ? localRepoProblem(schedule.data.folder, { timeoutMs: 10_000 }) : null;
	if (notARepo) return fail(`cron trigger "${id}": ${notARepo} Nothing was queued.`);

	const { cliValkeyUrl, parseConnection } = await import("./connection.mjs");
	const valkeyUrl = cliValkeyUrl(env);
	const { makeQueue, enqueueTriggerRunReporting, hostQueueName, swallowedRunSentence } = await import("./queue.mjs");
	// The queue the worker of this host schedules this trigger on (start.mjs: `cronQueue`).
	const hq = config.workerNameDeclared ? hostQueueName(config.workerName) : null;
	const refused = await valkeyRefusal(valkeyUrl, env);
	if (refused) return fail(refused);
	const queue = makeQueue(parseConnection(valkeyUrl, { failFast: true }), { ...(hq ? { name: hq } : {}) });
	try {
		const { id: jobId, existing } = await enqueueTriggerRunReporting(queue, schedule, { now: now(), ...(afterMs !== null ? { deferredStart: { at: afterMs, source: "cli" } } : {}) });
		const hint = existing ? null : await workerHint(queue);
		write(runQueuedLine({ jobId, existing, trigger: id, hint, ...(afterMs !== null ? { after: afterMs } : {}) }, { swallowedRunSentence }));
	} catch (error) {
		return fail(error?.valkeyRefused ? error.message : `could not reach Valkey at ${(await import("./connection.mjs")).urlShown(valkeyUrl)}: ${(await import("./valkey-auth.mjs")).valkeyDownHint(valkeyUrl)}\n  ${error.message}`);
	} finally {
		await queue.close().catch(() => {});
	}
	return 0;
}

/**
 * The env keys `run --trigger` resolves from the deployment: the file, the host, and every config value the worker's
 * trigger loader (`loadSchedules`: `triggersFile`, `maxCostUsd`, and `fleet` from a declared worker name) judges a file by.
 * Kept in config.mjs beside `triggerLoaderConfig`, which reads exactly these (issue #970), and re-exported here.
 */
export { TRIGGER_LOADER_ENV_KEYS };

/** `workerHint`'s line when the queue cannot say, true whether or not a worker runs. */
export const WORKER_HINT_UNKNOWN = "a worker picks it up; start one with `pi-dispatch worker` if none is running.";

/**
 * `run`'s closing line (issue #530): true with or without a running worker.
 *
 * It asks the queue the job went to, on the connection the enqueue already opened: `getWorkers()` (one CLIENT LIST,
 * matched on the client names BullMQ gives a Worker of THIS queue, so a named host queue counts only that host's
 * workers) and `isPaused()`. Measured on bullmq 5.80.4: 0 with no Worker, 1 with one, back to 0 once it closed, and
 * the Queue's own client is never counted. A paused queue is said first, since a connected worker does not take a
 * job from it. Any doubt falls back to a line that is true either way:
 *   - either call fails or takes over `timeoutMs` (a Valkey whose ACL refuses CLIENT LIST, one that went away);
 *   - an answer that is not what bullmq returns;
 *   - bullmq's own marker for a server with no CLIENT LIST, a fake row that would read as "1 worker".
 * A server that ignores CLIENT SETNAME lists no worker at all, which is why zero says "shows as connected" and names
 * the command rather than claiming none runs.
 *
 * CLIENT LIST spans every database, and bullmq matches its rows by client NAME alone, so a Worker of a same-named
 * queue on database 8 was counted for a job queued on database 9 (measured in PR #531's review: "1 worker is
 * connected ... will pick it up", and no worker ever would). Only rows whose `db` is the queue client's own count; a
 * row with no `db` field, or a client whose database cannot be read, is a doubt.
 */
export async function workerHint(queue, { timeoutMs = 2000 } = {}) {
	let timer;
	try {
		const answer = Promise.all([queue.getWorkers(), queue.isPaused(), Promise.resolve(queue.client).then((c) => c?.options?.db ?? 0)]);
		answer.catch(() => {});
		const late = new Promise((resolve) => {
			timer = setTimeout(resolve, timeoutMs, null);
		});
		const got = await Promise.race([answer, late]);
		if (got === null) return WORKER_HINT_UNKNOWN;
		const [workers, paused, db] = got;
		if (!Array.isArray(workers) || typeof paused !== "boolean" || !Number.isInteger(Number(db))) return WORKER_HINT_UNKNOWN;
		if (workers.some((w) => w?.name === "GCP does not support client list" || typeof w?.db !== "string")) return WORKER_HINT_UNKNOWN;
		if (paused) return "the queue is paused: no worker takes it until `pi-dispatch resume`.";
		const n = workers.filter((w) => w.db === String(db)).length;
		if (n === 0) return "no worker shows as connected to this queue: start one with `pi-dispatch worker`.";
		return `${n} ${n === 1 ? "worker is" : "workers are"} connected to this queue and will pick it up.`;
	} catch {
		return WORKER_HINT_UNKNOWN;
	} finally {
		clearTimeout(timer);
	}
}

/** One Valkey's pause, resume or status: every queue the deployment drains there (issue #57). Returns the exit code. */
/**
 * `pi-dispatch status --target <item>` (issue #932, target-status.mjs): one JSON line, `{ item, jobs, windows, complete,
 * unavailableQueues }`, over every queue the kill switch would act on (`deploymentQueueNames`), the same discovery and
 * the same loud degraded read (`fleet`, `discoveryIncomplete`, and `queuesMayBeShort` with its sentence under the line
 * since issue #1043; `fleetIncomplete` for registry rows not read since issue #1062, with `hostErrors`, each host
 * whose row Valkey answered with an error and that reply's code, since issue #1036). Under plain `status`'s
 * deadline (issue #1003, `statusDeadline`): a queue that has not answered by then is in `unavailableQueues` and
 * `complete` is false, the exit code 0 as before, since `complete` already says the line may be short.
 */
async function targetStatus(item, url, { env, write, label, urlShown, valkeyRefusal, now, controlClients, deadlineMs = STATUS_DEADLINE_MS }) {
	const deadline = statusDeadline(deadlineMs);
	const { parseConnection } = await import("./connection.mjs");
	const { closeWithin, makeQueue } = await import("./queue.mjs");
	const { readTargetStatus, TARGET_STATUS_TIMEOUT_MS } = await import("./target-status.mjs");
	const { hostErrorsShown } = await import("./host-registry.mjs");
	const refused = await valkeyRefusal(url, env, { deadlineAt: deadline.at });
	if (refused) return fail(refused);
	const { names, blind, registryShort, hostErrors, incomplete, shortCause } = await deploymentQueueNames(url, controlClients, deadline.within);
	const queues = [];
	// Past the deadline no queue is built, as in `killSwitch`, which says why.
	const spent = deadline.spent();
	try {
		for (const name of names) queues.push(spent ? unansweredQueue(name) : (controlClients.makeQueue ?? makeQueue)({ ...parseConnection(url, { failFast: true }), disconnectTimeout: 0 }, { name }));
		const read = await readTargetStatus(queues, item, { now: () => Number(now()), timeoutMs: deadline.within(TARGET_STATUS_TIMEOUT_MS) });
		// Issue #917: the item's open questions, from the question store's own index (no text, no key), after the queues.
		const questions = spent ? { questionsUnavailable: "deadline" } : await targetQuestions(item, url, controlClients, deadline.within(TARGET_STATUS_TIMEOUT_MS));
		// Issue #1309: the item's work record on each forge that has one (normally one), after the questions.
		const work = deadline.spent() ? { workUnavailable: "deadline" } : await targetWork(item, url, controlClients, deadline.within(TARGET_STATUS_TIMEOUT_MS));
		const degraded = blind !== null || registryShort !== null || incomplete;
		// `queuesMayBeShort` and the sentence as plain `status` has them (issue #1043): `complete` is false for a cut read
		// too, so it alone does not say that a queue may be missing from the list.
		write(`${JSON.stringify({ ...(label ? { valkey: urlShown(url) } : {}), ...read, ...questions, ...work, ...(degraded ? { complete: false, discoveryIncomplete: true, queuesMayBeShort: true } : {}), ...(blind ? { fleet: blind } : {}), ...(registryShort ? { fleetIncomplete: registryShort } : {}), ...hostErrorsShown(hostErrors) })}\n`);
		if (degraded) process.stderr.write(`warning: ${label}${statusShortNote(true, shortCause)}\n`);
	} catch (error) {
		return fail(error?.valkeyRefused ? error.message : `could not reach Valkey at ${urlShown(url)}: ${(await import("./valkey-auth.mjs")).valkeyDownHint(url)}\n  ${error.message}`);
	} finally {
		// `killSwitch`'s bounded close: BullMQ's QUIT on a Valkey that stopped answering after a queue was ready held the
		// command open after its line (issue #1003).
		await Promise.all(queues.map((q) => closeWithin(q, deadline.within(KILL_SWITCH_CLOSE_TIMEOUT_MS))));
	}
	return 0;
}

/**
 * Issue #917: the open questions on one item for `status --target`, as `{ questions: [...] }`, or `{ questionsUnavailable:
 * <code> }` when the store did not answer in time (never an empty list that reads as none). Read off the console's index
 * with its own client, dropped with a disconnect timeout of 0 as the discovery probe is.
 */
async function targetQuestions(item, url, controlClients, timeoutMs) {
	const { makeRedisClient } = await import("./connection.mjs");
	const { makeQuestionStore } = await import("./question-record.mjs");
	const { semanticItemOf } = await import("./forges.mjs");
	const client = (controlClients.makeRedisClient ?? makeRedisClient)(url, { disconnectTimeoutMs: 0 });
	client.on?.("error", () => {});
	let timer;
	try {
		let store;
		try {
			store = makeQuestionStore({ redis: client });
		} catch {
			return { questionsUnavailable: "no-reader" };
		}
		const read = store.openForItemName(item, { itemName: (record) => semanticItemOf(record.kind, record.repo, record.target) });
		const out = await Promise.race([read, new Promise((resolve) => { timer = setTimeout(() => resolve({ error: "timeout" }), timeoutMs); })]);
		if (!out?.ok) return { questionsUnavailable: out?.error ?? out?.refused ?? "unavailable" };
		return { questions: out.questions, ...(out.complete ? {} : { questionsMayBeShort: true }) };
	} finally {
		clearTimeout(timer);
		client.disconnect?.();
	}
}

/**
 * Issue #1309: the item's work record for `status --target`, as `{ work: [...] }`, one per forge that holds one (the
 * item as a person types it names no forge, and a repository of the same path may exist on two), or `{ workUnavailable:
 * <code> }` when the store did not answer in time or a record is a newer release's (never an empty list that reads as
 * no work). Read with its own client, dropped with a disconnect timeout of 0, as the questions are.
 */
async function targetWork(item, url, controlClients, timeoutMs) {
	const { makeRedisClient } = await import("./connection.mjs");
	const { makeWorkStore } = await import("./work-record.mjs");
	const { FORGE_KINDS } = await import("./forges.mjs");
	const client = (controlClients.makeRedisClient ?? makeRedisClient)(url, { disconnectTimeoutMs: 0 });
	client.on?.("error", () => {});
	let timer;
	try {
		const store = makeWorkStore({ redis: client });
		// A job's own pull request joined to its issue (`work:pr:`) is read as the issue's record, where its runs went.
		const followed = async (ref) => store.read((await store.aliasOf(ref).catch(() => null)) ?? ref);
		const reads = Promise.all(FORGE_KINDS.map((kind) => followed(`${kind}:${item}`.toLowerCase())));
		const out = await Promise.race([reads, new Promise((resolve) => { timer = setTimeout(() => resolve(null), timeoutMs); })]);
		if (out === null) return { workUnavailable: "timeout" };
		const failed = out.find((got) => got.error !== undefined && got.error !== "item-invalid");
		if (failed) return { workUnavailable: failed.error };
		if (out.some((got) => got.newer)) return { workUnavailable: "newer" };
		return { work: out.filter((got) => got.record).map(({ record }) => { const { gen, etags, ...shown } = record; return shown; }) };
	} finally {
		clearTimeout(timer);
		client.disconnect?.();
	}
}

/**
 * Every queue this deployment drains, the kill switch's discovery (issue #57): the registry's live hosts and BullMQ's
 * own meta keys, read concurrently on one budget, failing open to the shared queue and saying so (`blind`, the
 * registry's error, and `incomplete`, a keyspace scan that did not finish). `within` holds each read to a deadline
 * (`statusDeadline`); the probe drops its socket with a disconnect timeout of 0, as `killSwitch`'s does.
 */
async function deploymentQueueNames(url, controlClients, within = (ms) => ms) {
	const { makeRedisClient } = await import("./connection.mjs");
	const { fleetQueueNames, discoverHostQueuesReporting, unionQueueNames } = await import("./queue.mjs");
	const { readLiveHosts } = await import("./host-registry.mjs");
	const probe = (controlClients.makeRedisClient ?? makeRedisClient)(url, { disconnectTimeoutMs: 0 });
	probe.on?.("error", () => {});
	const [fleet, existing] = await Promise.all([
		readLiveHosts(probe, { timeoutMs: within(FLEET_READ_TIMEOUT_MS) }).catch((error) => ({ unreachable: error?.message ?? String(error) })),
		discoverHostQueuesReporting(probe, { timeoutMs: within(FLEET_READ_TIMEOUT_MS) }),
	]);
	probe.disconnect?.();
	// `registryShort`: the registry's rows not read (issue #1062), which `killSwitch` names the same way; `hostErrors`,
	// those of them Valkey answered with an error, each with its code (issue #1036, `registryHostErrors`).
	return { names: unionQueueNames(fleetQueueNames(fleet?.hosts), existing.names), blind: fleet?.unreachable ?? null, registryShort: fleet?.unreachable ? null : fleet?.incomplete ?? null, hostErrors: registryHostErrors(fleet), incomplete: Boolean(existing?.incomplete), existing, shortCause: killSwitchShortCause(fleet, existing) };
}

/**
 * WHY the list of queues may be short (issue #1035), from the two reads behind it (`readLiveHosts`' answer and the look
 * for queues'): null when both were whole, else `{ waits, errors, more, lasting }`, the console's `switchShortCause`
 * (admin/src/words.mjs) for the same state. A read that got NO ANSWER, and host rows NOT READ IN TIME, wait on Valkey
 * (`waits`). A read Valkey ANSWERED WITH AN ERROR is kept by the key that was read and the reply's code (`errors`:
 * `host:live`, a host's row key, or null for the look for queues), by its code's class a key of another type first,
 * then a permission, then any other code, then a passing state, at most twenty with `more` counting the rest;
 * `lasting` is the first one's class when it lasts. Every short line said "once Valkey answers" before, also with
 * `host:live` holding a string, which Valkey answers the same on every run.
 */
export function killSwitchShortCause(fleet, existing) {
	const errors = [];
	let waits = false;
	const read = (key, code) => {
		if (typeof code === "string" && /^[A-Za-z][A-Za-z0-9_]{0,31}$/.test(code)) errors.push({ key, code, class: replyErrorClass(code) });
		else waits = true;
	};
	if (fleet?.unreachable) read("host:live", fleet.error);
	else if (fleet?.incomplete) {
		const codes = fleet.hostErrors !== null && typeof fleet.hostErrors === "object" ? fleet.hostErrors : {};
		// A worker's name only (the registry's own rule), so a member that is none never reaches a line as a key; a
		// listing that says it is short and names no such host waits, since nothing says what it was answered. In the
		// listing's order, which the registry read gives by name.
		const names = (Array.isArray(fleet.unreadHosts) ? fleet.unreadHosts : []).filter((name) => typeof name === "string" && WORKER_NAME_RE.test(name));
		if (names.length === 0) waits = true;
		else for (const name of names) read(`host:h:${name}`, codes[name]);
	}
	if (existing?.incomplete) read(null, existing.error);
	if (errors.length === 0 && !waits) return null;
	const order = ["key", "permission", "other", "passing"];
	errors.sort((a, b) => order.indexOf(a.class) - order.indexOf(b.class));
	const first = errors[0] ?? null;
	return { waits, errors: errors.slice(0, 20), more: Math.max(0, errors.length - 20), lasting: first !== null && REPLY_ERROR_CLASSES[first.class].lasting === true ? first.class : null };
}

/**
 * The parts of a short list's sentence (issue #1035), the console's `switchShortParts` word for word: whether a read
 * is named, why the list is short, what to do (`again`, the next step in the middle of a sentence; `thenAgain`, the
 * same after a remedy, where the kill switch says it shorter), what it leaves (`rest`), and the count of the reads not
 * named. With no read answered with an error the sentence waits on Valkey, as
 * it always did. Over one that was, the key and the code, then what the code's class supports (`replyErrorClass`): for
 * a key of another type or a permission, "Waiting does not change that" with its remedy; for a passing state, that a
 * later read may succeed; for any other code, no claim.
 */
function shortParts(again, rest, cause, thenAgain = again) {
	const Again = `${again.charAt(0).toUpperCase()}${again.slice(1)}`;
	const named = Array.isArray(cause?.errors) && cause.errors.length > 0 ? cause.errors[0] : null;
	if (named === null) return { named: false, why: "the host registry or the look for queues could not be read whole", advice: `${Again} once Valkey answers`, rest, tail: "" };
	// The code's own words (`replyErrorWords`): NOAUTH and WRONGPASS are put right in the user and password this
	// connects with, where their class says an ACL.
	const { class: cls, waiting, first: remedy } = replyErrorWords(named.code);
	const said = `Valkey answers ${named.key ?? "the look for queues"} with ${named.code}`;
	const others = cause.errors.length - 1 + (Number.isSafeInteger(cause.more) && cause.more > 0 ? cause.more : 0);
	const tail = others > 0 ? ` (${others} more ${others === 1 ? "read was" : "reads were"} answered with an error)` : "";
	if (remedy !== null) return { named: true, why: said, advice: cause.waits === true ? `${waiting}: ${remedy}. Another read got no answer: ${again} once Valkey answers and that is put right` : `${waiting}: ${remedy}, then ${thenAgain}`, rest, tail };
	if (cause.waits === true) return { named: true, why: `${said}, and another read got no answer`, advice: `${Again} once Valkey answers`, rest, tail };
	if (cls === "passing") return { named: true, why: said, advice: `${waiting}: ${again}`, rest, tail };
	return { named: true, why: said, advice: `${Again} once the list can be read whole`, rest, tail };
}

/** A short list's sentence from its parts: the remedy before what it leaves, so a cut line keeps what to put right. */
const shortSentence = (p) => (p.named ? `the list of queues may be short: ${p.why}. ${p.advice}; ${p.rest}${p.tail}` : `the list of queues may be short: ${p.why}, so ${p.rest}. ${p.advice}`);

/**
 * The fleet's sentence for a pause or resume whose set of queues may be short (issue #964), by its cause (issue #1035,
 * `killSwitchShortCause`): the console's `switchShortNote` (admin/src/words.mjs), held equal to it by a test over every
 * cause, since the CLI does not import the admin.
 */
export function killSwitchShortNote(paused, cause = null) {
	// "then pause again" after a remedy, as the console says it: its audit row keeps 200 code points of this sentence.
	return shortSentence(shortParts(`${paused ? "pause" : "resume"} the fleet again`, `other queues may exist and were not ${paused ? "paused" : "resumed"}`, cause, `${paused ? "pause" : "resume"} again`));
}

/**
 * `status`'s sentence for a line whose list of queues may be short (issue #1043), the fleet's (`killSwitchShortNote`,
 * issue #964) for a read: the queues it did not find are in none of its sums (`target`: `status --target`, none of its
 * jobs and windows), and what to do, by the cause (issue #1035): "once Valkey answers" for a read that got no answer,
 * and for one Valkey answered with an error what its code's class supports.
 */
export function statusShortNote(target, cause = null) {
	return shortSentence(shortParts("run pi-dispatch status again", `other queues may exist and ${target ? "the line above leaves out what they hold" : "the sums above leave them out"}`, cause));
}

/**
 * The hosts of a registry listing whose rows Valkey answered with an error (issue #1036, `readLiveHosts`' `hostErrors`),
 * `{ <host>: <the reply's code> }`, or null when there is none or the registry could not be read at all. `status` prints
 * it beside `fleetIncomplete`, whose words name them too, at most `UNREAD_HOSTS_MAX` of them with `hostErrorsMore` the
 * count of the rest (`hostErrorsShown`). What a code means for the row, whether waiting reads it and what there is to
 * repair, is its class's (`replyErrorClass`), which `pi-dispatch doctor` says row by row.
 */
function registryHostErrors(fleet) {
	if (!fleet || fleet.unreachable || fleet.hostErrors === null || typeof fleet.hostErrors !== "object") return null;
	return Object.keys(fleet.hostErrors).length > 0 ? fleet.hostErrors : null;
}

/**
 * This host's own queue for the kill switch (issue #964), `{ names, problem }`: `pi-jobs@<name>` when the deployment's
 * `.env` in `cwd` declares PI_WORKER_NAME, by the worker's own rule (`workerName`), else none. The file's value alone:
 * the worker service reads that file and its value beats one injected around it, so a name this shell sets otherwise, or
 * sets where the file has none, names no queue the worker drains. Never the hostname an unnamed worker falls back to:
 * that worker drains only the shared queue, and a pause of `pi-jobs@<hostname>` would write a meta key every later scan
 * lists as a queue. A name that cannot be told, or one the worker refuses, is `problem`, which the line names; the kill
 * switch never refuses for it.
 */
async function ownQueueOf(env, cwd) {
	const res = deploymentServiceEnv({ env: {}, dir: cwd, keys: ["PI_WORKER_NAME"], fs: nodeFs });
	const shell = typeof env.PI_WORKER_NAME === "string" ? env.PI_WORKER_NAME : undefined;
	if (res.untrusted || res.unreadable) return { names: [], problem: `${res.path} ${res.untrusted ?? `could not be read (${res.unreadable})`}, so PI_WORKER_NAME cannot be told` };
	if (res.unread.length > 0 || res.hazardSkipped.length > 0) return { names: [], problem: `${res.path} has a line for PI_WORKER_NAME that the service's loader may read differently, so it cannot be told (pi-dispatch doctor names the line)` };
	const file = res.fromFile.PI_WORKER_NAME;
	if (typeof file !== "string" || file === "") return { names: [], problem: shell !== undefined && shell !== "" ? `PI_WORKER_NAME is set in this shell and not in ${res.path}, which the service reads` : null };
	if (shell !== undefined && shell !== file) return { names: [], problem: `PI_WORKER_NAME is ${JSON.stringify(shell)} in this shell and ${JSON.stringify(file)} in ${res.path}: make them agree (the service runs the file's)` };
	const { hostQueueName } = await import("./queue.mjs");
	try {
		return { names: [hostQueueName(workerName({ PI_WORKER_NAME: file }))], problem: null };
	} catch (error) {
		return { names: [], problem: error.message };
	}
}

/**
 * Which of `urls` is the deployment's Valkey (issue #964): the one this command reaches with no --valkey-url, the `.env`'s
 * on a disagreement (the second, `killSwitchValkeyUrls`'s order), compared as `urlShown` prints them. Null when none of
 * `urls` is it: a --valkey-url that names the shell's or another Valkey.
 */
async function deploymentValkeyUrl(env, cwd, urls, urlShown) {
	const { killSwitchValkeyUrls } = await import("./connection.mjs");
	const base = killSwitchValkeyUrls({ env, ...(cwd ? { cwd } : {}) });
	if (base.error || !Array.isArray(base.urls) || base.urls.length === 0) return null;
	const at = urlShown(base.urls.length > 1 ? base.urls[1] : base.urls[0]);
	return urls.find((u) => urlShown(u) === at) ?? null;
}

async function killSwitch(cmd, url, { env, write, label, urlShown, valkeyRefusal, now, controlClients, cwd = process.cwd(), own = null, deadlineMs = STATUS_DEADLINE_MS }) {
	// Its own discovery, not `deploymentQueueNames`: `status` also reads consumer health (issue #924) through the same
	// probe before it is closed, so this keeps the probe open across both reads.
	const { parseConnection, makeRedisClient } = await import("./connection.mjs");
	const { closeWithin, fleetQueueNames, discoverHostQueuesReporting, unionQueueNames, makeQueue } = await import("./queue.mjs");
	const { readLiveHosts, hostErrorsShown } = await import("./host-registry.mjs");
	// One deadline over everything each verb asks of this Valkey (`statusDeadline`), from here, before the refusal check:
	// `status`'s reads since issue #1003, and `pause`'s and `resume`'s discovery and writes since issue #1007, which
	// waited for as long as a Valkey that took the connection and stopped answering stayed so, printed nothing, and could
	// leave the deployment half switched without saying so. A write the deadline cuts short is reported for what it is
	// (`switchQueue`), never as done and never as "nothing changed". `within` is a read's or a write's bound: its own,
	// or what is left of the deadline when that is sooner.
	const status = cmd === "status";
	const deadline = statusDeadline(deadlineMs);
	const within = deadline.within;
	const { readConsumerStatus, CONSUMER_READ_TIMEOUT_MS } = status ? await import("./consumer-status.mjs") : {};
	const { readDiskHolds, disksWords } = status ? await import("./disk-doctor.mjs") : {};
	const { readPollerFacts } = status ? await import("./poller-facts.mjs") : {};
	// Issue #1241: the projects whose council may decide, and the councils their own cap never lets start. A file that does not load is the worker's to say, and here it is
	// a council nobody could read.
	const { deciding, neverStart } = status ? await councilsHere(env, cwd) : { deciding: [], neverStart: [] };
	// EVERY queue this deployment drains (issue #57), not just the shared one. This is the kill switch:
	// pausing `pi-jobs` alone would stop forge deliveries while a named host's cron, chained children
	// and manual runs kept spending -- and would print "paused" for having done it. That is the silent
	// no-op the comment here already warned about for a mistyped name, arriving through a new door.
	//
	// Both reads fail OPEN -- between them an unreadable registry and an unreadable keyspace yield the
	// shared queue alone, which is exactly what this command did before, so a Valkey blip can never make
	// the kill switch refuse. But it fails open LOUDLY: a degraded read is NAMED in the output rather
	// than left indistinguishable from a single-host success while a named host keeps spending.
	// `readLiveHosts` RETURNS `{unreachable}` rather than rejecting, so `blind` is a branch on its
	// value and the `.catch` below is only for a client that throws before it can answer.
	const refused = await valkeyRefusal(url, env, { deadlineAt: deadline.at });
	if (refused) return fail(refused);
	// A disconnect timeout of 0 (`makeRedisClient`'s, issue #599), as `cancel`'s probe has: ioredis' default arms a ref'd
	// two-second timer at `disconnect()` that only the socket's close clears, and a Valkey that answers nothing never
	// closes it, so the command outlived its last line by those two seconds (issue #1003).
	const probe = (controlClients.makeRedisClient ?? makeRedisClient)(url, { disconnectTimeoutMs: 0 });
	// Without this, a down Valkey dumps nine `[ioredis] Unhandled error event` traces before the one clean
	// line -- the exact noise `defaultProbeValkey` exists to suppress. The last error is kept for `status`'s closing
	// sentence (issue #1003): a connection that never came up ("nothing answers VALKEY_URL ...") is said as such, where
	// the reads alone would only say they ran out of time.
	let connectionError = null;
	probe.on?.("error", (error) => { connectionError = error?.message ?? String(error); });
	// Both reads, concurrently, sharing one budget. The registry answers WHO IS LIVE; BullMQ's own meta
	// keys answer WHICH QUEUES EXIST, and for a kill switch the second is the question that matters. A
	// host whose registry writes fail for ninety seconds loses its row while its worker keeps draining,
	// and a resume that misses a queue leaves it paused forever with no surface able to name it. A meta
	// key outlives its worker; a registry row does not.
	// The pollers' heartbeats (issue #970) beside them, on the same probe, with this deployment's GITHUB_INGEST and its own
	// triggers file: they need nothing the other two answer, and read after them they made a Valkey that never answers
	// wait one bound longer. Never a reason for status to fail: what cannot be read is said in `pollers` itself.
	// On a resume, this host's own queue's meta key beside them (`ownQueuesThatExist`, issue #1007): a scan that did not
	// finish may not name it, and the resume then left it paused without a word. On a connection of its own (issue #1042):
	// Valkey answers one connection's commands in order, so on the probe it waited behind a scan that stalled, which is
	// when it is needed. A scan that finished answers the question itself, so the look is not waited for once it has. The
	// registry is asked first, as before, so its list of hosts goes ahead of the scan on the probe; each host's row is
	// read after that list, and so behind a scan that stalls.
	const registry = readLiveHosts(probe, { timeoutMs: within(FLEET_READ_TIMEOUT_MS) }).catch((error) => ({ unreachable: error?.message ?? String(error) }));
	const discovery = discoverHostQueuesReporting(probe, { timeoutMs: within(FLEET_READ_TIMEOUT_MS) });
	const [fleet, existing, pollers, ownFound] = await Promise.all([
		registry,
		discovery,
		status ? readPollerFacts(probe, { env, cwd, now: () => Number(now()), timeoutMs: within(FLEET_READ_TIMEOUT_MS) }).catch(() => ({ expected: null, hosts: [], complete: false })) : null,
		cmd === "resume" ? ownQueuesThatExist(() => (controlClients.makeRedisClient ?? makeRedisClient)(url, { disconnectTimeoutMs: 0 }), own?.names ?? [], within(FLEET_READ_TIMEOUT_MS), discovery.then((found) => !found?.incomplete, () => false)) : { found: [], unread: [] },
	]);
	// Consumer demand (issue #924) is read beside the queue reads below rather than before them, so a demand read that
	// does not answer cannot spend the queues' share of the deadline. The probe stays open until it ends (the `finally`);
	// `pause` and `resume` are done with it here.
	const consumersRead = status ? readConsumerStatus(probe, fleet?.hosts ?? [], { now: () => Number(now()), timeoutMs: within(CONSUMER_READ_TIMEOUT_MS) }) : null;
	// Issue #1422: a machine whose disk is nearly full takes no new job, and no queue is paused for it, so it is said here.
	const diskHoldsRead = status ? readDiskHolds(probe, fleet?.hosts ?? [], { timeoutMs: within(CONSUMER_READ_TIMEOUT_MS) }) : null;
	const councilsRead = !status || deciding?.length === 0 ? null : deciding === null ? "unread" : answeredWithin([import("./council-status.mjs").then(({ readCouncilStatus }) => readCouncilStatus({ redis: probe, projects: deciding, now: () => Number(now()) }))], within(FLEET_READ_TIMEOUT_MS)).then(([got]) => (Array.isArray(got) ? got : "unread"), () => "unread");
	if (!status) probe.disconnect?.();
	const blind = fleet?.unreachable ?? null;
	// The registry's rows that were not read in time (issue #1062, `readLiveHosts`' `incomplete`): their hosts' queues may
	// be missing from the set, as a registry that could not be read at all leaves them out, so it is named the same way.
	const registryShort = blind === null ? fleet?.incomplete ?? null : null;
	// With this host's own queue on a pause (issue #964, `ownQueueOf`), which a registry or a scan that did not answer cannot
	// name. On a resume only where it exists, by discovery or by its own meta key (`ownFound`, issue #1007): a queue that
	// does not exist has nothing to resume, and a queue built to resume it would write its meta key.
	const names = unionQueueNames(fleetQueueNames(fleet?.hosts), [...existing.names, ...(cmd === "pause" ? own?.names ?? [] : ownFound.found)]);
	// This host's own queue whose meta key did not answer, where the scan did not finish and did not name it (issue #1042):
	// whether it exists is not known, so it may be paused and stay so, and the report names it as not resumed. A scan that
	// finished is the answer: a queue it did not name has no meta key.
	const ownUnread = existing?.incomplete ? ownFound.unread.filter(({ name }) => !names.includes(name)) : [];
	// The registry being unreadable no longer means we saw one queue: the keyspace scan may well have
	// found them. Report the count we ACTED on, and name the degraded read separately, the scan's too (issue #964), on the
	// line of a whole switch and on the first line of `switchReport`'s (issue #1007).
	const ownNote = own?.problem ? ` [this host's queue not added: ${own.problem}]` : "";
	const span = `${names.length > 1 ? ` [${names.length} queues]` : ""}${blind ? ` [registry unreadable: ${blind}]` : ""}${registryShort ? ` [registry incomplete: ${registryShort}]` : ""}${existing?.incomplete ? " [queue scan incomplete]" : ""}${ownNote}`;
	// What a set that may be short means, and what to do (issue #964), under the line of a switch that confirmed every
	// queue it found; the exit code stays 0, as the console answers that switch. `switchReport` says it otherwise.
	// Why it may be short (issue #1035): a read that got no answer waits on Valkey, one answered with an error does not.
	const shortCause = killSwitchShortCause(fleet, existing);
	const short = blind || registryShort || existing?.incomplete ? `\n${label}  but ${killSwitchShortNote(cmd === "pause", shortCause)}` : "";
	const queues = [];
	// Once the deadline is spent (a Valkey that answered nothing to the PING) no queue is built: a queue closed in
	// the tick it was built is closed while its socket is still opening, and ioredis then prints the ready check that
	// fails on it as an unhandled error, since BullMQ has stopped listening. A stand-in that never answers takes its
	// place, so every read below says unread in its own words, as it would have of the real queue.
	const spent = deadline.spent();
	try {
		// Constructed INSIDE the try: `makeQueue` can throw on a malformed peer-written name, and a throw
		// at index k > 0 would otherwise leak the k connections already opened. The disconnect timeout is the probe's.
		for (const name of names) queues.push(spent ? unansweredQueue(name) : (controlClients.makeQueue ?? makeQueue)({ ...parseConnection(url, { failFast: true }), disconnectTimeout: 0 }, { name }));
		if (cmd === "pause" || cmd === "resume") {
			// A switch that did not reach every queue leaves the deployment HALF switched. Naming what each queue is now is
			// the whole difference between an operator who knows to finish the job and one who reads "unreachable" as
			// "nothing happened" and walks away from a fleet with one host still spending (issue #1007: the line that said
			// so came only from a queue whose write failed, never from one that was never answered).
			const steps = await switchQueues(queues, cmd, () => within(deadlineMs), deadlineMs / 1000);
			// A queue it found and did not confirm is a failure, exit 1 (issue #1007), and so is this host's own queue whose
			// meta key did not answer (`ownUnread`, issue #1042), reported as not sent. A list that may be short, beside a
			// switch that confirmed every queue it found, is not: it is said (`short`, issue #964), as the console says it over
			// its answer that the fleet was paused.
			if (steps.some((step) => step.state !== "confirmed") || ownUnread.length > 0) {
				return fail(switchReport({ cmd, shown: urlShown(url), names: [...names, ...ownUnread.map(({ name }) => name)], steps: [...steps, ...ownUnread.map(({ why, answered }) => ({ state: "not-sent", why, ...(answered ? { answered: true } : {}) }))], blind, registryShort, incomplete: Boolean(existing?.incomplete), ownNote, shortCause }));
			}
			write(`${label}${cmd === "pause" ? `paused: worker will stop taking new jobs (jobs still enqueue)${span}` : `resumed${span}`}${short}\n`);
		} else {
			// "paused" is included in the counts because jobs enqueued while paused land in the
			// `paused` list, not `wait` -- omitting it would report backlog 0 in the exact state
			// the pause switch creates. `pausedState` (the boolean) is named apart from the
			// `paused` count `getJobCounts` returns, so the two do not collide in the output.
			// The three reads at once, each ending by the deadline (issue #1003). A queue whose paused state or counts has not
			// answered by then is null here, never a zero or a running queue: "wait until status shows no active job" must not
			// be satisfied by a count nobody read.
			const { readStatusWaiting, STATUS_WAITING_TIMEOUT_MS } = await import("./status-waiting.mjs");
			const [rawStates, rawPer, waiting, consumers, diskHolds] = await Promise.all([
				answeredWithin(queues.map((q) => q.isPaused()), within(deadlineMs)),
				answeredWithin(queues.map((q) => q.getJobCounts("waiting", "active", "paused", "delayed", "failed")), within(deadlineMs)),
				readStatusWaiting(queues, { now: () => Number(now()), timeoutMs: within(STATUS_WAITING_TIMEOUT_MS) }),
				consumersRead,
				diskHoldsRead,
			]);
			// A queue Valkey answered with an error (issue #1053: its meta key holds a string, say) is one queue not read, named
			// with that error's code in `queueErrors`, and every other queue is read and summed as usual.
			const { states, per, codes, answered, failure } = settleQueueReads(names, rawStates, rawPer);
			if (failure !== null && connectionError === null) connectionError = failure;
			const unread = names.filter((_, i) => states[i] === null || per[i] === null);
			// Issue #1567: how many of the active jobs only wait in a paused sandbox, for hours: "until status shows no active job" is not for them.
			const { restingIn } = await import("./question-pause-store.mjs");
			const rests = await answeredWithin(queues.map((q, i) => (Number(per[i]?.active) > 0 ? restingIn(q, names[i]).then((ids) => ids.size) : 0)), within(deadlineMs));
			// Issue #1634: the active runs that have taken no step for an hour, and what keeps each going. Told, never a failure.
			const { readNoSteps, noStepText } = await import("./no-step.mjs");
			const activeIds = (await answeredWithin(queues.map((q, i) => (Number(per[i]?.active) > 0 && typeof q.getRanges === "function" ? q.getRanges(["active"], 0, -1) : [])), within(deadlineMs))).flatMap((ids) => (Array.isArray(ids) ? ids : []));
			const [noSteps] = activeIds.length === 0 ? [[]] : await answeredWithin([readNoSteps(probe, activeIds)], within(CONSUMER_READ_TIMEOUT_MS));
			const pausedSandboxes = rests.reduce((sum, n) => sum + (Number.isSafeInteger(n) ? n : 0), 0);
			const counts = per.reduce((acc, c) => {
				for (const [k, v] of Object.entries(c ?? {})) acc[k] = (acc[k] ?? 0) + (Number(v) || 0);
				return acc;
			}, {});
			// Summed counts with a boolean from ONE queue would report a half-paused deployment as fully
			// one or fully the other. `pausedPartial` is the third state, and the dangerous direction is
			// the one it makes visible: pause ran while a host was invisible, so that host still spends.
			// A queue that did not answer settles nothing: `pausedState` is false once one queue that answered is running,
			// and null when every queue that answered is paused but another did not answer, since that one may be running.
			const known = states.filter((s) => s !== null);
			const pausedState = known.includes(false) ? false : known.length === states.length ? true : null;
			const pausedPartial = known.includes(true) && known.includes(false);
			if (blind || registryShort || existing?.incomplete) { waiting.partial = true; waiting.discoveryIncomplete = true; }
			// A list that may be short (issue #1043): the registry or the scan did not finish, so a queue it did not find is in
			// none of the sums, and only `waitingDetails` said so. `queuesMayBeShort` says it at the top, the agent tools' flag
			// for a switch over such a list (issue #964), and the sentence goes under the line. A queue it found and did not
			// read is `partial`, exit 1; a list that may be short is not a failure by itself, as #964 has it for a switch.
			const listMayBeShort = blind !== null || registryShort !== null || Boolean(existing?.incomplete);
			const errored = Object.keys(codes).length > 0 ? { queueErrors: codes } : {};
			const councils = await councilsRead;
			const out = { ...(label ? { valkey: urlShown(url) } : {}), pausedState, ...(pausedPartial ? { pausedPartial, pausedQueues: names.filter((_, i) => states[i] === true) } : {}), ...counts, ...(pausedSandboxes > 0 ? { pausedSandboxes } : {}), ...(Array.isArray(noSteps) && noSteps.length > 0 ? { noStep: noSteps.map(({ run, since, by }) => ({ run, since: new Date(since).toISOString(), ...(by === null ? {} : { by }) })) } : {}), ...(unread.length > 0 ? { partial: true, unavailableQueues: unread, ...errored } : {}), ...(listMayBeShort ? { queuesMayBeShort: true } : {}), ...(blind ? { fleet: blind } : {}), ...(registryShort ? { fleetIncomplete: registryShort } : {}), ...hostErrorsShown(registryHostErrors(fleet)), waitingDetails: waiting, consumers, ...(diskHolds?.length === 0 ? {} : { diskHolds }), pollers, ...(councils === null ? {} : { councils }), ...(neverStart.length === 0 ? {} : { councilsThatNeverStart: neverStart }) };
			write(`${JSON.stringify(out)}\n`);
			for (const hold of diskHolds ?? []) process.stderr.write(`warning: ${label}${hold.host} starts no new job: its disk is nearly full (${disksWords(hold.volumes)}), since ${hold.since}. Jobs start again once a look at its disk finds room (issue #1422).\n`);
			for (const run of Array.isArray(noSteps) ? noSteps : []) process.stderr.write(`note: ${label}${run.run}: ${noStepText(run, Number(now()))} It keeps its slot; cancel it if nothing useful runs (issue #1634).\n`);
			if (listMayBeShort) process.stderr.write(`warning: ${label}${statusShortNote(false, shortCause)}\n`);
			// The line is printed with what was read, and the exit code says status could not read what it exists to say, as
			// it does for a Valkey that refuses the connection: a queue answered with an error is a queue it found and did
			// not read, the same exit 1 (issue #1053). "Is it running?" only when nothing at all answered.
			if (unread.length > 0) {
				const answeredNothing = !answered && blind !== null && Boolean(existing?.incomplete);
				return fail(statusShortfall({ shown: urlShown(url), seconds: deadlineMs / 1000, hint: (await import("./valkey-auth.mjs")).valkeyDownHint(url), connectionError, answeredNothing, names, states, per, codes }));
			}
		}
	} catch (error) {
		return fail(error?.valkeyRefused ? error.message : `could not reach Valkey at ${urlShown(url)}: ${(await import("./valkey-auth.mjs")).valkeyDownHint(url)}\n  ${error.message}`);
	} finally {
		if (status) probe.disconnect?.();
		// Bounded (issue #1003): BullMQ's close sends QUIT and waits for the answer, so a Valkey that stopped answering
		// after a queue's connection was ready held the command open here, after its line was printed. The close ends by
		// the deadline too, for every verb (issues #1003 and #1007), so a spent one drops the connection at once.
		await Promise.all(queues.map((q) => closeWithin(q, within(KILL_SWITCH_CLOSE_TIMEOUT_MS))));
	}
	return 0;
}

/**
 * What this host's projects file says of councils (issue #1241): `deciding` the projects whose council it lets decide, null where the file does not load, and `neverStart` the councils
 * that their own cap never lets start (council-status.mjs), none where the overlay's models could not be read.
 */
async function councilsHere(env, cwd) {
	let projects;
	let deployment;
	try {
		const [{ loadProjects }, { projectsFilePath }, { cliDeploymentEnv }] = await Promise.all([import("./projects.mjs"), import("./config.mjs"), import("./service-env.mjs")]);
		deployment = (keys) => cliDeploymentEnv(env, keys, { cwd });
		const read = deployment(["PI_PROJECTS_FILE"]);
		if (read.problem !== undefined) return { deciding: null, neverStart: [] };
		const path = projectsFilePath(read.env);
		projects = loadProjects({ projectsFile: path === null ? null : resolve(cwd, path) }).filter((project) => project.council !== undefined);
	} catch { return { deciding: null, neverStart: [] }; }
	const deciding = projects.filter((project) => project.council.mode === "decide");
	if (projects.length === 0) return { deciding, neverStart: [] };
	try {
		const [{ councilsThatNeverStart }, { readOverlayModels }] = await Promise.all([import("./council-status.mjs"), import("./model-endpoints.mjs")]);
		const read = deployment(["PI_GLOBAL_PI_DIR"]);
		if (read.problem !== undefined) return { deciding, neverStart: [] };
		return { deciding, neverStart: await councilsThatNeverStart(projects, read.env.PI_GLOBAL_PI_DIR ? readOverlayModels(read.env.PI_GLOBAL_PI_DIR) : null) };
	} catch { return { deciding, neverStart: [] }; }
}

/**
 * The kill switch verbs' one deadline over a Valkey (issues #1003 and #1007, `STATUS_DEADLINE_MS`), from the moment
 * this is called, on the monotonic clock. `at` is the deadline as a `performance.now()` instant; `within(ownMs)` is a read's bound, its own or
 * what is left when that is sooner, never below 1 ms (`readStatusWaiting` and `readTargetStatus` take 0 as "use the
 * default", which would give a read its whole time again after the deadline passed); `spent()` says nothing is left.
 */
function statusDeadline(deadlineMs) {
	const at = performance.now() + deadlineMs;
	// "Nothing is left" is less than `KILL_SWITCH_QUEUE_MIN_MS`, the least a queue can use.
	return { at, within: (ownMs) => Math.max(1, Math.min(ownMs, Math.round(at - performance.now()))), spent: () => at - performance.now() < KILL_SWITCH_QUEUE_MIN_MS };
}

/**
 * `status`'s closing sentence when its line leaves something out (issue #1003): whether the Valkey answered anything
 * (the "is it running?" `hint` only when nothing did), the connection's own error where the probe saw one, and per
 * queue exactly what is missing: its paused state, its counts, or both. `states` and `per` hold null for a read that
 * did not answer. `codes` (issue #1053) names each queue Valkey answered with an error, by that error's code beside the
 * queue's name, and the first line then says Valkey answered with an error rather than only that it ran out of time.
 */
function statusShortfall({ shown, seconds, hint, connectionError = null, answeredNothing, names, states, per, codes = {} }) {
	const named = (list) => list.map((name) => (codes[name] ? `${name} (Valkey answered ${codes[name]})` : name)).join(", ");
	const both = names.filter((_, i) => states[i] === null && per[i] === null);
	const pausedOnly = names.filter((_, i) => states[i] === null && per[i] !== null);
	const countsOnly = names.filter((_, i) => states[i] !== null && per[i] === null);
	const lacks = [
		both.length > 0 ? `the paused state and counts of ${named(both)}` : null,
		pausedOnly.length > 0 ? `the paused state of ${named(pausedOnly)}` : null,
		countsOnly.length > 0 ? `the counts of ${named(countsOnly)}` : null,
	].filter(Boolean).join("; ");
	// A queue left out that Valkey did not answer with an error is one whose read ran out of time or failed.
	const erroredOnly = names.every((name, i) => (states[i] !== null && per[i] !== null) || codes[name] !== undefined);
	const errorWords = Object.keys(codes).length > 0 ? "answered a read with an error" : null;
	const head = !answeredNothing
		? `Valkey at ${shown} ${erroredOnly ? errorWords : [`did not answer every read within ${seconds} seconds`, errorWords].filter(Boolean).join(" and ")}`
		: connectionError !== null ? `could not reach Valkey at ${shown}: ${hint}` : `Valkey at ${shown} did not answer within ${seconds} seconds: ${hint}`;
	return `${head}${connectionError !== null ? `\n  ${connectionError}` : ""}\n  the line above leaves out ${lacks}`;
}

/** What `switchQueue` reads a step that ran out of time as. */
const NO_ANSWER = Symbol("no answer");

/**
 * One queue's pause or resume under the kill switch's deadline (issue #1007): `{ state, why? }`, never thrown.
 *   "confirmed"    Valkey answered: the queue is paused (or running).
 *   "unconfirmed"  the write was sent and not answered within `ms`, or failed after it was sent. It may still apply when
 *                  Valkey answers: measured, a pause whose Valkey was stopped (SIGSTOP) as the script reached it applied
 *                  once the Valkey was continued, after the command had given up and exited.
 *   "refused"      Valkey refused it before the script ran (`refusedBeforeScript`): the queue did not change.
 *   "errored"      Valkey answered with any other error, which can follow a switch the script already made. The
 *                  queue's paused state is read back within what is left of `ms`: `reads` is true (paused), false
 *                  (running), or null when that read did not tell; `readUnanswered` is true where it did not answer
 *                  at all (no reply in time, or a connection that failed), never where Valkey answered it with an
 *                  error, which is Valkey answering.
 *   "not-sent"     the queue's connection did not come up within `ms`, or failed first: the write never left.
 * `code` (issue #1064) is the code of Valkey's reply on "refused" and "errored" (`codeOf`, the client module's
 * `replyErrorCode`): the report says the code and what its class says, never the reply's own text, which past the code
 * names a script by its digest and line.
 * The write is started only once the queue's client is ready, which is what makes "sent" knowable: BullMQ writes it in
 * the same turn then (its client promise has settled, and nothing between the call and ioredis' socket write waits on
 * I/O), while a write started earlier would wait inside BullMQ for a connection that may come up after this command
 * said it was never sent. A failure after the start is read as sent, the safe direction: "not sent" is a promise that
 * nothing will change.
 */
async function switchQueue(q, cmd, ms, seconds, codeOf = () => null) {
	let timer;
	const late = new Promise((resolve) => { timer = setTimeout(resolve, ms, NO_ANSWER); });
	try {
		const ready = await Promise.race([Promise.resolve(q.client).then(() => true, (error) => ({ error })), late]);
		if (ready === NO_ANSWER) return { state: "not-sent", why: `no connection within ${seconds} seconds` };
		if (ready !== true) return { state: "not-sent", why: ready.error?.message ?? String(ready.error) };
		const answer = await Promise.race([Promise.resolve().then(() => (cmd === "pause" ? q.pause() : q.resume())).then(() => true, (error) => ({ error })), late]);
		if (answer === true) return { state: "confirmed" };
		if (answer === NO_ANSWER) return { state: "unconfirmed", why: `no answer within ${seconds} seconds` };
		const why = answer.error?.message ?? String(answer.error);
		const code = codeOf(answer.error);
		if (refusedBeforeScript(answer.error)) return { state: "refused", why, code };
		if (answer.error?.name !== "ReplyError") return { state: "unconfirmed", why };
		const reads = await Promise.race([Promise.resolve().then(() => q.isPaused()).then((paused) => (typeof paused === "boolean" ? paused : null), (error) => (error?.name === "ReplyError" ? null : NO_ANSWER)), late]);
		return { state: "errored", why, code, reads: reads === NO_ANSWER ? null : reads, ...(reads === NO_ANSWER ? { readUnanswered: true } : {}) };
	} finally {
		clearTimeout(timer);
	}
}

/**
 * Pause or resume every queue (issue #1007), one `switchQueue` step each, in `queues`' order. `left()` is what is left
 * of the deadline as each step starts. A PAUSE goes to every queue at once, as the console's does (`flipQueues`, issue
 * #842): each queue has a connection of its own, and the kill switch must not wait out one queue before it tries the
 * next. A RESUME goes one queue after another and stops at the first that GOT NO ANSWER, the rest not sent: a resume
 * that lands unobserved when Valkey answers starts jobs, so none is sent after one already in doubt (`resumeStopsAt`).
 *
 * A RESUME GOES ON PAST A QUEUE VALKEY ANSWERED (issue #1064): one it refused, and one whose resume it answered with
 * an error and then answered the read back of. That answer is observed and nothing is in doubt. It stopped there too,
 * so one queue whose meta key holds a string left every queue after it paused, on every run, and with the shared
 * queue's key at fault (the first of every walk) `resume` resumed nothing at all, while `pause` reached every other
 * queue. The console's switch walks the same way (`flipQueues`).
 */
async function switchQueues(queues, cmd, left, seconds) {
	const { replyErrorCode } = await import("./connection.mjs");
	if (cmd === "pause") return Promise.all(queues.map((q) => switchQueue(q, cmd, left(), seconds, replyErrorCode)));
	const steps = [];
	for (const q of queues) {
		const stop = steps.find(resumeStopsAt);
		steps.push(stop ? { state: "not-sent", skipped: true, why: stop.state === "not-sent" ? "not tried after a queue whose connection did not come up" : "not tried after a queue whose resume is not confirmed: a resume that lands later starts jobs" } : await switchQueue(q, cmd, left(), seconds, replyErrorCode));
	}
	return steps;
}

/**
 * Whether a resume's walk ends at this step (issue #1064): a write that was sent and not answered, an error reply whose
 * read back got no answer (Valkey stopped answering in between), or a queue whose connection did not come up, which is
 * where the deadline was spent or the Valkey is not there. Never a refusal or an error reply that was read back:
 * those are Valkey answering.
 */
const resumeStopsAt = (step) => step.state === "unconfirmed" || step.state === "not-sent" || (step.state === "errored" && step.readUnanswered === true);

/**
 * What the report says of the reply a queue's pause or resume ended on (issue #1064): its code and what the code's
 * class says (`replyErrorWords`), a key of the queue for a key of another type, since the queue's own keys are the
 * ones its script touches. The reply's text was printed whole, with the digest of BullMQ's script and the line it
 * failed on, which names nothing a person can act on.
 */
function switchReplyWords(code) {
	const w = replyErrorWords(code);
	return `${code}${w.class === "key" ? ": a key of that queue holds another kind of value" : w.means !== null ? `: ${w.means}` : ""}`;
}

/**
 * A pause or resume that did not confirm every queue it found (issue #1007): each queue on a line of its own, as
 * confirmed, sent but not confirmed, refused by Valkey, or not sent; "nothing changed" only when no write was sent, never
 * once one was; that the list itself may be short when the registry or the keyspace scan did not answer (a Valkey that
 * stopped answering leaves the shared queue alone in it, the fail-open rule), in the fleet's sentence (issue #964,
 * `killSwitchShortNote`) under the reads named on the first line as a whole switch's line names them; and what to do
 * next. `ownNote` is this host's queue that could not be added, as the whole switch's line says it.
 */
function switchReport({ cmd, shown, names, steps, blind = null, registryShort = null, incomplete = false, ownNote = "", shortCause = null }) {
	const done = `${cmd}d`;
	const lines = names.map((name, i) => {
		const { state, why, reads, code } = steps[i];
		// The reply's code and its class's words where the step carries a code, else the step's own words.
		const said = typeof code === "string" ? switchReplyWords(code) : why;
		if (state === "confirmed") return `${name}: ${done}`;
		if (state === "unconfirmed") return `${name}: sent, not confirmed (${why}); it may still be ${done} when Valkey answers`;
		if (state === "refused") return `${name}: refused by Valkey, unchanged (${said})`;
		if (state === "errored") return `${name}: Valkey answered with an error (${said}); ${reads === null ? "it may have partly applied" : `it reads ${reads ? "paused" : "running"} now${reads === (cmd === "pause") ? "" : `, and part of the ${cmd} may have applied`}`}`;
		return `${name}: not sent (${why})`;
	});
	// A write that Valkey answered with an error may have applied, so it counts as sent here, as one never answered does.
	if (!steps.some((step) => ["confirmed", "unconfirmed", "errored"].includes(step.state))) lines.push("nothing changed");
	if (blind || registryShort || incomplete) lines.push(killSwitchShortNote(cmd === "pause", shortCause));
	// "Once Valkey answers" only where something waits on it: a write not answered, a read back that did not answer, or a
	// connection that did not come up. A refusal or an error is Valkey's answer, a read back it answered with an error
	// included, and so is an error reply to the look for this host's queue (`answered`, issue #1042): the next step is
	// putting its cause right.
	const pending = steps.some((step) => step.state === "unconfirmed" || (step.state === "errored" && step.readUnanswered === true));
	const waiting = pending || steps.some((step) => step.state === "not-sent" && !step.skipped && !step.answered);
	const failedOn = steps.some((step) => step.state === "refused" || step.state === "errored" || (step.state === "not-sent" && step.answered === true));
	// Every reply of a passing class (a Valkey that was busy or loading just then) leaves nothing to put right: a later
	// run may go through as it is (issue #1064).
	const codes = steps.filter((step) => step.state === "refused" || step.state === "errored").map((step) => step.code);
	const passing = codes.length > 0 && codes.every((code) => typeof code === "string" && replyErrorClass(code) === "passing") && !steps.some((step) => step.state === "not-sent" && step.answered === true);
	lines.push(`run pi-dispatch status ${waiting ? "once Valkey answers " : ""}to see each queue, then pi-dispatch ${cmd} again${!waiting && failedOn ? (passing ? ": a later run may go through" : " once what Valkey refused or failed on is put right") : ""}${cmd === "resume" && pending ? "; a resume not confirmed may start jobs when it lands" : ""}`);
	const unread = `${blind ? ` [registry unreadable: ${blind}]` : ""}${registryShort ? ` [registry incomplete: ${registryShort}]` : ""}${incomplete ? " [queue scan incomplete]" : ""}`;
	return `could not ${cmd} the whole deployment at ${shown}${unread}${ownNote}\n  ${lines.join("\n  ")}`;
}

/**
 * Which of `names` (this host's own queue, issue #964) have a meta key, read by EXISTS within `ms` (issue #1007): a
 * resume's look at a queue its discovery may not have named, since a scan that did not finish left it paused without a
 * word. EXISTS writes nothing, where a queue built to look would write its meta key. `{ found, unread }`: `found` the
 * names whose key exists, `unread` `{ name, why, answered }` for each whose read did not answer in time or failed (issue
 * #1042), `answered` where Valkey answered it with an error, which the caller names when its scan did not finish
 * either. A name whose key Valkey says is absent is in neither.
 *
 * On a client of its own, `connect()`, made only when there is a name to look for and dropped once it answered: on the
 * probe, the EXISTS waited behind the probe's scan, since Valkey answers one connection's commands in order, so a scan
 * that stalled (the case this look exists for) held it to its bound and the queue stayed paused (issue #1042).
 * `scanned` settles true once the scan finished: that answers the question (a queue the scan did not name has no meta
 * key), so the look ends there with nothing found or unread and its client is dropped, rather than waiting out `ms` on
 * a connection that does not answer while ioredis dials it again and again.
 */
async function ownQueuesThatExist(connect, names, ms, scanned = new Promise(() => {})) {
	if (names.length === 0) return { found: [], unread: [] };
	const { QUEUE_KEY, queueKey } = await import("./bullmq-internals.mjs");
	const unanswered = Symbol("no answer");
	const moot = Symbol("answered by the scan");
	let timer;
	const late = new Promise((resolve) => { timer = setTimeout(resolve, ms, unanswered); });
	let client = null;
	try {
		client = connect();
		client.on?.("error", () => {});
		const asked = Promise.all(names.map((name) => Promise.race([Promise.resolve().then(() => client.exists(queueKey(name, QUEUE_KEY.meta))).then((n) => Number(n) === 1, (error) => ({ error })), late])));
		const got = await Promise.race([asked, Promise.resolve(scanned).then((finished) => (finished === true ? moot : new Promise(() => {})))]);
		if (got === moot) return { found: [], unread: [] };
		const why = (answer) => (answer === unanswered ? "whether it exists could not be read in time" : `whether it exists could not be read: ${answer.error?.message ?? String(answer.error)}`);
		return { found: names.filter((_, i) => got[i] === true), unread: names.flatMap((name, i) => (typeof got[i] === "boolean" ? [] : [{ name, why: why(got[i]), answered: got[i]?.error?.name === "ReplyError" }])) };
	} catch (error) {
		// A client that could not be made (an address it refuses) has answered nothing, as one that never connects.
		return { found: [], unread: names.map((name) => ({ name, why: `whether it exists could not be read: ${error?.message ?? String(error)}` })) };
	} finally {
		clearTimeout(timer);
		client?.disconnect?.();
	}
}

/** A queue that never answers: the kill switch's stand-in for each queue once its deadline is spent (`killSwitch`). */
function unansweredQueue(name) {
	const never = new Promise(() => {});
	return { name, client: never, isPaused: () => never, getJobCounts: () => never, close: async () => {} };
}

/** A read Valkey answered with an error (issue #1053), as `answeredWithin` gives it: the reply's code alone. */
class ErrorReply {
	constructor(code) {
		this.code = code;
	}
}

/** A read that failed with no answer from Valkey (a connection that failed), as `answeredWithin` gives it. */
class ReadFailed {
	constructor(error) {
		this.error = error;
	}
}

/**
 * Each of `reads` as it settled, or null for one that had not answered `ms` after the call (issue #1003): what a read of
 * a Valkey that never answers reads as. Never rejects (issue #1053): a read Valkey answered with an error is an
 * `ErrorReply` with its code (`replyErrorCode`), and any other failure a `ReadFailed`. Rejecting the whole read for one
 * of them made one queue whose meta key holds a string fail `status` for every queue, said as a Valkey that could not
 * be reached while it answered; the caller decides what a failure means beside what did answer (`settleQueueReads`).
 */
async function answeredWithin(reads, ms) {
	const { replyErrorCode } = await import("./connection.mjs");
	let timer;
	const late = new Promise((resolve) => { timer = setTimeout(resolve, ms, null); });
	try {
		return await Promise.all(reads.map((read) => Promise.race([Promise.resolve(read).catch((error) => (replyErrorCode(error) !== null ? new ErrorReply(replyErrorCode(error)) : new ReadFailed(error))), late])));
	} finally {
		clearTimeout(timer);
	}
}

/**
 * `status`'s per-queue reads as its line uses them (issue #1053): `states` and `per` with null for each read that did
 * not answer in time, was answered with an error or failed; `codes`, each queue Valkey answered with an error and that
 * error's code; `answered`, whether any read got an answer from Valkey, an error reply included. A failure that is no
 * reply (a connection that failed) is thrown when nothing answered, so a Valkey that refuses every connection is said
 * as that connection's error, as before; beside a read that answered it is one more queue not read, and `failure` is
 * its message for the closing sentence.
 */
function settleQueueReads(names, rawStates, rawPer) {
	const all = [...rawStates, ...rawPer];
	const answered = all.some((x) => x !== null && !(x instanceof ReadFailed));
	const failed = all.find((x) => x instanceof ReadFailed);
	if (failed && !answered) throw failed.error;
	const codes = {};
	const value = (x, i) => {
		if (x instanceof ErrorReply) codes[names[i]] ??= x.code;
		return x instanceof ErrorReply || x instanceof ReadFailed ? null : x;
	};
	return { states: rawStates.map(value), per: rawPer.map(value), codes, answered, failure: failed ? failed.error?.message ?? String(failed.error) : null };
}

/**
 * What `run` prints once the queue has answered (issue #524). Three answers, because the queue gives three.
 *
 * A local job's id is derived from the folder, the flow, the task, the model fields and the minute (`localJobId`), so the same `run`
 * twice inside one minute is the same id and the queue keeps the first. That dedup is deliberate (a hasty second
 * Enter must not pay twice) and stays; what changes is that it is said. The time is the first job's own, in this
 * terminal's local time, and the state is the queue's word for it, or "already queued or done" when it could not be
 * read. No flag is offered to force a second job, because none exists: a later minute is a different id.
 * The sentence itself is `queue.mjs`'s, shared with the admin's `/dispatch run`, and handed in because this module
 * imports the queue lazily. `hint` is `workerHint`'s closing line (issue #530); without one, the line true either way.
 */
export function runQueuedLine({ jobId, existing, folder, trigger, hint = WORKER_HINT_UNKNOWN, after }, { swallowedRunSentence }) {
	// `trigger` (issue #505) is `run --trigger`'s cron id, said in place of the folder.
	if (existing) return `${swallowedRunSentence(jobId, existing)}\n${trigger !== undefined ? "the same trigger queues" : "the same folder and task queue"} a new run from the next minute on.\n`;
	const unknown = existing === undefined ? "could not check whether an identical run from this minute already held this id.\n" : "";
	// `after` (issue #1126): the run is held until then, and the worker reads the trigger again at that moment.
	const held = Number.isSafeInteger(after) ? ` held until ${new Date(after).toISOString()}; at that moment the worker reads the trigger again` : "";
	return `queued ${jobId} for ${trigger !== undefined ? `cron trigger ${trigger}` : `folder ${folder}`}${held}\n${unknown}${hint}\n`;
}

function fail(message) {
	process.stderr.write(`error: ${message}\n`);
	return 1;
}

/**
 * Exit code for an error that escaped main() as a rejection. A tagged config error (loadConfig's
 * `piDispatchConfig`) is a determinate refusal -> EXIT_POLICY (2, never retried); anything else is
 * infra -> 1 (retryable). Mirrors INT-RUNNER-EXIT-CODE-PROTOCOL for the CLI's own exit space.
 */
export function entryExitCode(err) {
	return err?.piDispatchConfig ? EXIT_POLICY : 1;
}

// Entry point when run as a bin. Kept out of the exported main so tests can call main() directly.
if (isEntryModule(import.meta.url)) {
	// A promise nobody handled is printed as its message alone (PR #475's review): Node's own print shows the whole
	// reason, which for a Valkey client's error could carry what it sent.
	installRejectionPrinter();
	// A reader that closes early (`| head -1`) ends the verb quietly instead of with an uncaught EPIPE.
	installStdoutPipeGuard();
	main()
		.then((code) => {
			if (code) process.exitCode = code;
		})
		.catch((err) => {
			process.stderr.write(`error: ${err.message}\n`);
			process.exitCode = entryExitCode(err);
		});
}

/**
 * The refusal of the Valkey at `url`, judged once before a CLI command connects (issue #464, gate round 3), or null. A
 * judgement that may succeed later (nothing answers, a name that does not resolve) is not a refusal: the command's own
 * connect then says it could not reach Valkey. A seam of `main` (`valkeyRefusal`), so a test can stand in for the host.
 * `deadlineAt` (a `performance.now()` instant, `statusDeadline`'s `at`) bounds its PING by what is left of `status`'s
 * deadline when the PING starts (issue #1003), after the address is judged, so the time the judgement takes (its
 * reachability probe, a name lookup) comes out of the PING's share rather than on top of the deadline; without it the
 * PING keeps `valkeyAuthState`'s own five seconds. Its client is
 * then dropped with a disconnect timeout of 0, as status's probe is, so a Valkey that never answered does not hold the
 * command two more seconds after its last line.
 */
async function valkeyRefusalAtStart(url, env, { deadlineAt = null } = {}) {
	const { judgeValkeyAtStart, makeRedisClient, valkeyAuthState, valkeyClientContext } = await import("./connection.mjs");
	const bounded = deadlineAt === null ? {} : { checkAuth: (u, opts) => valkeyAuthState(u, { ...opts, timeoutMs: Math.max(1, Math.round(deadlineAt - performance.now())), makeClient: (v, o) => makeRedisClient(v, { ...o, disconnectTimeoutMs: 0 }) }) };
	try {
		await judgeValkeyAtStart(url, valkeyClientContext({ env }), { waitMs: 0, ...bounded });
		return null;
	} catch (error) {
		return error?.valkeyRefused ? error.message : null;
	}
}
