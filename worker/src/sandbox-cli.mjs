import { spawn } from "node:child_process";
import { parseArgs } from "node:util";
import { loadConfig } from "./config.mjs";
import { basename } from "node:path";
import { PRIVATE_STORE_KEYS, standingStores, unknownStores, unreadStoreLine } from "./private-stores.mjs";
import { STORES_UNREAD } from "./sandbox-deployment.mjs";
import { fileURLToPath } from "node:url";
import { SANDBOX_OPEN_GRACE_MS, decideSandboxJobUser, launchSandbox, listRunningSandboxes, openSandbox, parsePublish, resolveSandbox, sandboxContainerName, sandboxLauncher, sandboxVenueOf, sandboxVenueRefusal, sandboxVenues } from "./sandbox.mjs";
import { listSandboxes, pinSandbox, sandboxDeadline } from "./sandbox-store.mjs";
import { ensureSandboxMonitor, inspectSandboxSession, makeSandboxMonitor } from "./sandbox-session-watch.mjs";
import { SANDBOX_SESSION_ID_RE } from "./sandbox-sessions.mjs";

/**
 * `pi-dispatch sandbox` -- re-open a finished run's sandbox as an interactive shell
 * (REQ-RESURRECTABLE-SANDBOX).
 *
 * A command module beside doctor.mjs and import-pi.mjs, with the same posture: the whole I/O surface is
 * injected so the decision paths are testable without docker, a terminal, or a disk, and every refusal
 * names what to do about it rather than only what went wrong.
 *
 * The container this launches is NOT a job container. It carries the same isolation flags and the same
 * mounts, and no credentials at all -- see sandbox.mjs, which owns that shape.
 */
export async function runSandbox(argv = [], { env = process.env, deps = {} } = {}) {
	const {
		out = (s) => process.stdout.write(s),
		err = (s) => process.stderr.write(s),
		isTty = Boolean(process.stdin.isTTY && process.stdout.isTTY),
		running = listRunningSandboxes,
		launch = launchSandbox,
		// The docker spawn used for this session's egress network, seamed like `launch` so the tests never
		// touch a daemon. Not used when PI_EGRESS=0.
		spawnNetwork = spawn,
		// Issue #341: which uid the shell runs as. Seamed so the tests never ask a daemon.
		resolveJobUser,
		// Issue #452, gate round 2: the keeper check an egress-armed podman open asks first. Seamed like `resolveJobUser`.
		keeperCheck,
		// Issue #1360: whether a host port to publish is taken. Seamed, so no test listens on a real port.
		portInUse,
		now = () => Date.now(),
	} = deps;

	let values;
	let positionals;
	try {
		({ values, positionals } = parseArgs({
			args: argv,
			allowPositionals: true,
			options: {
				list: { type: "boolean", default: false },
				publish: { type: "string", multiple: true }, // repeatable; always bound to 127.0.0.1
				pin: { type: "boolean", default: false },
				attach: { type: "boolean", default: false },
				new: { type: "string" },
				ref: { type: "string" },
				as: { type: "string" },
				deployment: { type: "string" },
				"expected-host": { type: "string" },
				"opened-by": { type: "string" },
			},
		}));
	} catch (error) {
		return fail(err, error.message);
	}

	if (values.deployment) {
		const { sandboxDeploymentEnv } = await import("./sandbox-deployment.mjs");
		// Only `--new` reads the preparation's settings (#863), so only `--new` loads and compares them: an opener's open or
		// attach must not refuse over a shell's PI_JOB_MEMORY it would never read.
		const loaded = await (deps.deploymentEnv ?? sandboxDeploymentEnv)({ dir: values.deployment, env, expectedHost: values["expected-host"], preparing: values.new !== undefined });
		if (loaded.refused) return fail(err, loaded.message);
		// Readers and runtime helpers use their process's environment. Re-exec in the clean environment so none
		// can accidentally consult the SSH shell's DOCKER_HOST, egress or rootless store (#771).
		const next = [];
		for (let i = 0; i < argv.length; i++) {
			if (argv[i] === "--deployment" || argv[i] === "--expected-host") { i++; continue; }
			if (argv[i].startsWith("--deployment=") || argv[i].startsWith("--expected-host=")) continue;
			next.push(argv[i]);
		}
		return (deps.runDeployment ?? runDeploymentSandbox)(next, loaded.env, values.deployment);
	}
	if (values["expected-host"]) return fail(err, "--expected-host requires --deployment");
	let config;
	try { config = loadConfig(env); } catch (error) { return fail(err, error.message); }
	if (values.new !== undefined) {
		if (positionals.length || values.list || values.attach || values.publish?.length || values.ref === undefined || values.as === undefined || !/^(0|[1-9][0-9]*)$/.test(values.as)) return fail(err, "--new takes --ref <branch|pr:N|sha> and --as <trigger index>, with no run id, --list, --attach or --publish");
		try {
			const { createSandboxPreparer } = await import("./sandbox-prepare.mjs");
			const prepare = deps.prepare ?? createSandboxPreparer({ config, env });
			const result = await prepare({ repo: values.new, ref: values.ref, triggerIndex: Number(values.as), host: config.workerName, pin: values.pin });
			if (result.refused) return fail(err, result.message);
			out(`prepared ${result.id}, kept until ${new Date(result.until).toISOString()}; no container started\n`);
			out(`open it with: pi-dispatch sandbox ${result.id}\n`);
			return 0;
		} catch { return fail(err, "sandbox preparation failed; check the repository, forge access and deployment settings, then try again"); }
	}
	if (values.ref !== undefined || values.as !== undefined) return fail(err, "--ref and --as require --new");
	if (positionals.length > 1 || (values.list && (positionals.length || values.attach || values.pin || values.publish?.length))) return fail(err, "choose one sandbox id, or --list");
	// A docker that cannot be reached costs a column, never the command: `listRunningSandboxes` throws so
	// the REAPER can tell "none" from "could not ask", and these callers only draw a marker. Asked only
	// where it is used, and never before the arguments are known good -- a typo should not shell out.
	//
	// EVERY runtime a sandbox can open on here (issue #429), each asked on its own and each degrading on its own: a
	// podman that cannot be asked must not blank docker's column, and the reverse. `running({ bin })` is the same seam
	// `openSandbox` asks with, so one fake answers both.
	const liveSandboxes = async () => {
		const live = new Set();
		for (const venue of sandboxVenues(config.backends)) {
			for (const id of await Promise.resolve()
				.then(() => running({ bin: sandboxLauncher(venue).bin }))
				.catch(() => [])) {
				live.add(id);
			}
		}
		return live;
	};

	if (values.list) {
		return renderList({ config, live: await liveSandboxes(), out, now });
	}

	const jobId = positionals[0];
	if (!jobId) return fail(err, "a job id is required — `pi-dispatch sandbox --list` shows what is still re-openable");
	if (!SANDBOX_SESSION_ID_RE.test(jobId)) return fail(err, "the sandbox id must contain only letters, digits, dot, underscore, colon and hyphen (at most 200 characters)");

	// Refused BEFORE anything else that could half-succeed. `-t` against a pipe fails inside docker with
	// "the input device is not a TTY", which names neither the cause nor the fix; a sandbox is an operator
	// session by definition, so the absence of an operator is a refusal rather than a fallback.
	if (!isTty) {
		return fail(err, "`pi-dispatch sandbox` needs a terminal — it opens an interactive shell, so it cannot run from a pipe, a script without a TTY, or CI");
	}
	const monitorSession = deps.monitorSession ?? makeSandboxMonitor({ env, config, by: values["opened-by"], now });
	if (values.attach) {
		if (values.publish?.length || values.pin) return fail(err, "--attach does not take --publish or --pin; pin the kept workspace separately");
		const resolved = resolveSandbox({ jobId, sandboxDir: config.sandboxDir, retentionHours: config.sandboxRetentionHours, blessed: config.backends, pin: true, now });
		if (resolved.refused) return fail(err, resolved.message);
		const { bin } = sandboxLauncher(resolved.venue);
		const state = await (deps.inspectSession ?? inspectSandboxSession)({ bin, name: resolved.name });
		if (state.unknown) return fail(err, "the runtime could not report this sandbox; check its host and try again");
		if (!state.present || !state.running) return fail(err, "this sandbox is no longer running; open its kept workspace again");
		if (!/^[a-f0-9]{32}$/.test(state.nonce ?? "")) return fail(err, `this shell predates session tracking; return with \`${bin} attach ${resolved.name}\`, or exit it and open it again to register it`);
		const user = await (resolveJobUser ?? decideSandboxJobUser)({ manifest: resolved.manifest, venue: resolved.venue, backendFloor: config.backendFloor });
		if (user?.refused) return fail(err, user.message);
		try { await (deps.ensureMonitor ?? ensureSandboxMonitor)({ resolved, runtime: bin, state, config, env, admittedRuntime: user?.runtime ?? null, by: values["opened-by"], now }); }
		catch { return fail(err, "sandbox tracking could not be recovered; check Valkey before attaching"); }
		out(`attaching to ${resolved.name} (${bin}); exit the shell to end it\n`);
		const attached = await (deps.attach ?? attachSandbox)({ bin, containerId: state.containerId });
		return attached.code ?? 1;
	}

	let publish;
	try {
		publish = parsePublish(values.publish ?? []);
	} catch (error) {
		return fail(err, error.message);
	}

	// #227, #277. Everything from here to the shell is `openSandbox`, shared with the admin panel: every
	// refusal (the per-job venue refusal included, which replaced a deployment-wide one this command used to
	// apply on its own), the already-running refusal, this session's egress network and its teardown. The
	// panel assembled the same session from parts and dropped the network; one function is what stops that.
	// The run's venue's CLI, learned when the session is known to be openable, so the lines after the shell name the
	// runtime that ran it (`podman attach`, not `docker attach`). Stays "docker" only for a failure before that point,
	// which never reaches those lines.
	let runtime = "docker";
	// The container's name as `resolveSandbox` built it, off the run's directory (a run retained before #446's escape
	// keeps its old one); the id's own spelling only before that point.
	let containerName = sandboxContainerName(jobId);
	const result = await openSandbox({
		jobId,
		sandboxDir: config.sandboxDir,
		retentionHours: config.sandboxRetentionHours,
		publish,
		// env-internal TERM: the operator's own terminal type, forwarded so the sandbox shell renders the
		// way their terminal does. Nothing a deployment declares.
		term: env.TERM,
		idleSeconds: config.sandboxIdleMinutes * 60,
		egress: { armed: config.egress, proxy: config.egressProxy },
		// Issue #1843: what `--deployment` could not read (`sandbox-deployment.mjs`), by its name.
		stores: PRIVATE_STORE_KEYS.includes(env[STORES_UNREAD]) ? unknownStores(unreadStoreLine(env[STORES_UNREAD])) : standingStores(config),
		running,
		launch,
		spawnNetwork,
		...(resolveJobUser ? { resolveJobUser } : {}),
		...(keeperCheck ? { keeperCheck } : {}),
		...(portInUse ? { portInUse } : {}),
		// Issue #918: a sandbox opened outside the deployment folder cannot clear a private endpoint grant a gone network left.
		onGrantsUnchecked: (dir) => err(`warning: ${dir} is not here, so whether a private endpoint grant left by a job network that is gone sits in this sandbox's subnet could not be checked; open it from the deployment folder (or with --deployment) to have it cleared first\n`),
		// Issue #452, gate round 4: a teardown the detach gate refused leaves the session's network, said here with its reason.
		onNetworkKept: (network, reason) => err(`warning: the egress network ${network} was kept (${reason}): detaching the running proxy from it now could cut the proxy's route out on a rootless Podman 4.x whose rootless network keeper does not hold (issue #458); start the keeper, and the worker's retention sweep removes it\n`),
		// Issue #429: which venues open here, and what a podman sandbox's observations must show, as the worker reads them.
		blessed: config.backends,
		backendFloor: config.backendFloor,
		monitorSession,
		now,
		// Pin BEFORE the shell, not after: the operator asked to keep this one, and a session that ends in a crashed
		// terminal or a closed laptop lid must not be the reason the pin never landed. And since issue #446 before
		// ANY runtime call, inside `openSandbox` straight after `resolveSandbox`, where a pin that fails refuses the open
		// instead of printing a warning above a shell whose workspace the sweep may take.
		pin: values.pin
			? () => {
					const pinned = pinSandbox({ sandboxDir: config.sandboxDir, jobId, pinDays: config.sandboxPinDays, now });
					if (pinned.pinned) out(`pinned ${jobId} until ${pinned.keepUntil} (${config.sandboxPinDays}d)\n`);
					return pinned;
				}
			: null,
		beforeLaunch: ({ resolved, runtime: cli }) => {
			runtime = cli;
			containerName = resolved.name;
			out(`opening ${resolved.name} — image ${resolved.manifest.image}, workspace ${resolved.manifest.workspace}\n`);
			out("no credentials are set in this container. exit the shell to dispose of it.\n");
			if (publish.length > 0) out(`published: ${publish.filter((f) => f !== "-p").join(", ")}\n`);
		},
	});
	if (result.refused) return fail(err, result.message);
	if (result.error) return fail(err, `could not start ${runtime}: ${result.error.message}`);
	// Issue #446: a run lost from under a session after it started is said when the shell exits, never acted on then.
	if (result.lost) err(`note: ${result.message}\n`);
	if (result.detached) out(`detached: ${containerName} is still running with its egress network, which is left in place after it exits -- \`${runtime} attach ${containerName}\` to return\n`);
	return result.code ?? 0;
}

// The child runs IN the deployment folder, as the service does (its unit's WorkingDirectory), and that is load-bearing
// (#863): a relative PI_PROJECTS_FILE, PI_SCOPED_LIMITS_FILE or PI_TRIGGERS_FILE, and an unset PI_TRIGGERS_FILE's
// `triggers.json`, then name the files the deployment's worker reads. Resolving them here instead would be a second
// rule for the same paths, which drifts.
export function runDeploymentSandbox(argv, env, dir, { spawnFn = spawn } = {}) {
	return new Promise((resolve) => {
		const child = spawnFn(process.execPath, [fileURLToPath(new URL("./cli.mjs", import.meta.url)), "sandbox", ...argv], { env, ...(dir ? { cwd: dir } : {}), stdio: "inherit" });
		child.once("error", () => resolve(1));
		child.once("exit", (code) => resolve(code ?? 1));
	});
}

export function attachSandbox({ bin, containerId, spawnFn = spawn }) {
	return new Promise((resolve) => {
		const child = spawnFn(bin, ["attach", containerId], { stdio: "inherit" });
		child.once("error", () => resolve({ code: 1 }));
		child.once("exit", (code) => resolve({ code: code ?? 1 }));
	});
}

/**
 * What is still re-openable, newest first, plus what is running right now.
 *
 * The running column is the honest answer to `TMOUT`'s one gap: an idle timeout does not tick while a
 * foreground command runs, so a sandbox left serving an app stays up. Making it findable is the least
 * this can do about that.
 */
function renderList({ config, live, out, now }) {
	if (config.sandboxRetentionHours === 0) {
		out("workspace retention is off (PI_SANDBOX_RETENTION_HOURS=0) — finished runs are deleted as before\n");
	}
	const rows = listSandboxes({ sandboxDir: config.sandboxDir });
	if (rows.length === 0) {
		out("no retained workspaces\n");
		return 0;
	}
	const width = Math.max(...rows.map((r) => String(r.jobId ?? "").length), 5);
	for (const row of rows) {
		const id = String(row.jobId ?? "?").padEnd(width);
		const kind = String(row.kind ?? "?").padEnd(8);
		// A run this host cannot re-open is still listed (it is still retained and still swept), but not as
		// time left on something re-openable (#277): the list answers "what can I open", and the venue says why not.
		// A venue this command CAN open that this environment's PI_BACKENDS leaves out (issue #429) says which variable,
		// because it is the one cause here an operator fixes in their own shell.
		// Judged on the venue the refusal itself read (`sandboxVenueOf`): a manifest with no `backend` key is a `local`
		// run from before attribution, so in a shell whose PI_BACKENDS leaves out `local` its cause is that variable,
		// not a missing record.
		const venue = sandboxVenueOf(row);
		const state = sandboxVenueRefusal({ jobId: row.jobId, manifest: row, blessed: config.backends })
			? typeof venue === "string" && venue !== ""
				? sandboxLauncher(venue)
					? `not here (PI_BACKENDS lacks ${venue})`
					: `not here (ran on ${venue})`
				: "not openable (no venue recorded)"
			: // The directory's own name, which is what the runtime reports (a run retained before the escape keeps its old one).
				live.has(basename(row.dir))
				? "RUNNING"
				: remaining(row, config.sandboxRetentionHours, now());
		out(`${id}  ${kind}  ${state}\n`);
	}
	return 0;
}

/**
 * How long this one has left, from the manifest's own timestamps -- never from mtime, which a live sandbox moves.
 * Through `sandboxDeadline` (issue #446), the sweep's own order, so a run the worker retained with a shorter window
 * than this shell's PI_SANDBOX_RETENTION_HOURS shows the worker's deadline, which is the one that deletes it.
 */
function remaining(row, retentionHours, at) {
	const { until, source } = sandboxDeadline(row, retentionHours);
	if (until === null) return "expired";
	// Said, not counted down to "0h" (gate round 2): past the deadline, or inside the opener's grace, a plain open is
	// refused, and the list is where an operator decides what to type.
	if (until <= at) return "past its window (open with --pin)";
	if (until - at <= SANDBOX_OPEN_GRACE_MS) return "within the grace (open with --pin)";
	return source === "pin" ? `pinned, ${humanise(until - at)} left` : `${humanise(until - at)} left`;
}

function humanise(ms) {
	if (ms <= 0) return "0h";
	const hours = Math.round(ms / 3600000);
	if (hours < 48) return `${Math.max(1, hours)}h`;
	return `${Math.round(hours / 24)}d`;
}

function fail(err, message) {
	err(`error: ${message}\n`);
	return 1;
}
