import { execFile } from "node:child_process";
import { promisify } from "node:util";
import * as fs from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { randomUUID } from "node:crypto";
import { loadConfig, ensureJobsDir } from "./config.mjs";
import { readOverlay, resolveSettings } from "./runtime-settings.mjs";
import { readManifest, sandboxExpiry, sandboxManifestNewer } from "./sandbox-store.mjs";
import { builtinModel, isBuiltinModel } from "./model-catalog.mjs";
import { resolveProviderCredentialAndSource } from "./env-allowlist.mjs";
import { splitModelEntry } from "./model-ref.mjs";
import { makeImagePreflight } from "./image-preflight.mjs";
import { makeRunContainer } from "./run-container.mjs";
import { makeLogSink, makeRecordWriter, buildRecord, recordReadable } from "./run-history.mjs";
import { REPOSITORY_ALTERED, materializePiDir } from "./materialize.mjs";
import { runJob } from "./processor.mjs";
import { dollarWindowCaps } from "./dollar-budget.mjs";
import { makeRedisClient, parseConnection } from "./connection.mjs";
import { makeQueue } from "./queue.mjs";
import { acquireCanaryLease, canaryQueueNames } from "./canary-lock.mjs";
import { CANARY_PROVIDER_HOSTS } from "./canary.mjs";
import { MODEL_ROLE_RE } from "./model-roles.mjs";
import { parseTriggersDocument } from "./triggers.mjs";
import { CONTAINER_HOME } from "./container-spec.mjs";
import { readAuthPolicy } from "./subscription-config.mjs";
import { HELPER_LABEL_KEY } from "./cpu-reserve.mjs";
import { restingIn } from "./question-pause-store.mjs";

// env-internal PATH: host git executable lookup in a clean subprocess environment.
const exec = promisify(execFile);
// The same pinned artifact as deploy/docker-compose.yml. A contract test holds the copy to it.
export const CANARY_PROXY_IMAGE = "ubuntu/squid@sha256:6a097f68bae708cedbabd6188d68c7e2e7a38cedd05a176e1cc0ba29e3bbe029";
const PROVIDER_HOSTS = CANARY_PROVIDER_HOSTS;
const SHA = /^(?:[a-f0-9]{40}|[a-f0-9]{64})$/;
const MAX_SOURCE_BYTES = 256 * 1024 * 1024;
const fail = (message) => { throw new Error(message); };

export function canaryProxyPolicy(provider) {
	const host = PROVIDER_HOSTS[provider];
	if (!host) fail("canary supports first-party anthropic and openai only; gateways and custom endpoints cannot establish a no-forge boundary");
	return `http_port 3128\naccess_log none\ncache_log /dev/null\npid_filename /tmp/squid.pid\nacl CONNECT method CONNECT\nacl tls port 443\nacl provider dstdomain ${host}\nacl private dst 0.0.0.0/8 10.0.0.0/8 127.0.0.0/8 169.254.0.0/16 172.16.0.0/12 192.168.0.0/16 ::1 ::/128 fc00::/7 fe80::/10\nhttp_access deny provider private\nhttp_access allow CONNECT tls provider\nhttp_access deny all\ncache deny all\n`;
}

/** Read regular files without following a job-authored link, bounded before allocating its contents. */
function regular(path, max = 8 * 1024 * 1024) {
	const fd = fs.openSync(path, fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW | fs.constants.O_NONBLOCK);
	try {
		const st = fs.fstatSync(fd);
		if (!st.isFile() || st.size > max) fail("canary source contains an unsupported file");
		return fs.readFileSync(fd);
	} finally { fs.closeSync(fd); }
}

/** Only ordinary object files; no alternates, symlinks, hooks or original config enter the new repository. */
export function copyCanaryObjects(source, destination) {
	let bytes = 0, files = 0;
	function copy(from, to, relative = "") {
		if (!fs.lstatSync(from).isDirectory()) fail("canary source objects must be directories without links");
		fs.mkdirSync(to, { recursive: true, mode: 0o700 });
		for (const name of fs.readdirSync(from)) {
			if (!/^[A-Za-z0-9._-]+$/.test(name) || name === ".." || name === ".") fail("canary source has an invalid object path");
			const path = relative ? `${relative}/${name}` : name;
			if (path === "info/alternates" || path === "info/http-alternates") fail("canary source uses alternate object stores; retain a self-contained source");
			const src = join(from, name), dest = join(to, name), st = fs.lstatSync(src);
			if (st.isDirectory()) copy(src, dest, path);
			else {
				if (!st.isFile() || ++files > 100_000 || (bytes += st.size) > MAX_SOURCE_BYTES) fail("canary source object store is unsupported or too large");
				fs.writeFileSync(dest, regular(src, MAX_SOURCE_BYTES), { mode: 0o600 });
			}
		}
	}
	copy(source, destination);
}

function sourceFor(record, config, now) {
	const source = readManifest({ sandboxDir: config.sandboxDir, jobId: record.jobId });
	if (!source || source.jobId !== record.jobId || sandboxExpiry(source, { at: now(), retentionHours: config.sandboxRetentionHours }).expired) fail("a selected source sandbox is absent or expired; enable retention and run the flow again");
	// Issue #761: a manifest a newer pi-dispatch kept may have reshaped the fields read below (its venue, its base commit,
	// its workspace), the reason `sandboxSyncRefusal` refuses to reopen one. Before any of them is read.
	if (sandboxManifestNewer(source)) fail("a selected source sandbox was kept by a newer pi-dispatch; run the canary with that release");
	if (source.backend !== "local" || !SHA.test(source.baseSha ?? "")) fail("a selected source has no retained base commit on the local venue; run the flow again with this version");
	if (!source.workspace || !fs.lstatSync(source.workspace).isDirectory() || !fs.lstatSync(join(source.workspace, ".git")).isDirectory()) fail("a selected source has no self-contained retained git repository");
	// These files were mounted read-only to the original job. Never reconstruct a task from its PII-free record.
	if (record.bundle || record.secretsProfile || record.session?.resumed === true || record.fork || record.recoveryOf) fail("canary cannot replay a source requiring secrets, a previous session, recovery or a fork");
	const roles = JSON.parse(regular(join(source.dir, "model-roles.json")));
	if (roles.version !== 1 || !roles.roles || !Object.hasOwn(roles.roles, record.modelRole)) fail("canary source has no retained role snapshot; run the flow again");
	return { ...source, roles: roles.roles, prompt: regular(join(source.dir, "prompt.md")), event: regular(join(source.dir, "event.json")) };
}

/**
 * The signals that stop a canary (issue #1293 PR 6c). A worker that runs the canary as its child sends SIGTERM to the
 * child's group when it stops or restarts, waits `CHILD_STOP_GRACE_MS`, and only then kills; a person's Ctrl-C is SIGINT;
 * systemd's stop sends SIGTERM to every process of the unit at once, so a canary under a worker may hear it twice.
 * MEASURED before this (a fake daemon, the canary child in its own group as the worker spawns it): a SIGTERM outside a
 * replay's container (choosing and restoring its sources, between two replays) killed it at once, the lease held until
 * it expired and its proxy and network left; a second SIGTERM during a replay's `docker stop` killed it there, the
 * replay's container never removed, its proxy, its network and the lease left too, because the handler was a `once`
 * around the container alone. Now one handler holds from before the lease to the end of `close()`: every signal stops
 * the replay that runs (its `docker stop`), no replay starts after it, and the process goes on to `close()`, which
 * removes what it made and releases the lease; a second signal changes nothing.
 */
export const CANARY_STOP_SIGNALS = Object.freeze(["SIGTERM", "SIGINT", ...(process.platform === "win32" ? ["SIGBREAK"] : [])]);

export async function createCanaryRuntime({ env, options, now = Date.now, execCommand = exec, redisFactory = makeRedisClient, queueFactory = makeQueue, imagePreflightFactory = makeImagePreflight, containerFactory = makeRunContainer, runJobFn = runJob, signals = process, restingLookMs = 5_000 }) {
	const config = loadConfig(env);
	if (config.authConnectionsFile) {
		let policy;
		try { policy = readAuthPolicy(config.authConnectionsFile); }
		catch { fail("canary cannot validate the subscription connection policy; fix the reviewed file before retrying"); }
		// Issue #1605: any login of the provider here, the default or not: a replay on a key would not measure what its work runs on.
		if (policy.connections.some((row) => row.provider === splitModelEntry(options.model)?.provider)) fail("canary does not support a bound subscription connection; it cannot substitute an environment API key");
	}
	const settings = resolveSettings(config, readOverlay(config.settingsFile));
	if (settings.invalid) fail("canary settings overlay is invalid; run doctor");
	if (config.backends.length !== 1 || config.defaultBackend !== "local") fail("canary currently requires the local Docker venue");
	if (!process.getuid?.() || !process.getgid?.()) fail("canary requires a non-root local account");
	if (config.envelopeFile || config.scopedLimitsFile || config.pauseWindowsFile !== null || env.PI_HOST_MEMORY_BUDGET || env.PI_HOST_CPU_BUDGET || env.PI_HOST_RESERVE_MEMORY || env.PI_HOST_RESERVE_CPUS) fail("canary cannot bypass envelope, scoped, pause-window or host-capacity admission; use a deployment without those policies");
	if (env.PI_MODEL_ENDPOINTS_FILE) fail("canary cannot use declared custom endpoints; use a first-party-only deployment");
	if (!MODEL_ROLE_RE.test(options.role)) fail("canary role is invalid");
	let declared;
	try { declared = parseTriggersDocument(fs.readFileSync(config.triggersFile ?? "triggers.json", "utf8"), config.triggersFile ?? "triggers.json").modelRoles; }
	catch { fail("canary cannot read the reviewed modelRoles map; check triggers.json"); }
	if (!Object.values(declared ?? {}).some((map) => Object.hasOwn(map, options.role))) fail("canary role is not declared in modelRoles");
	const { provider, model } = splitModelEntry(options.model);
	const policy = canaryProxyPolicy(provider);
	const builtin = builtinModel(provider, model);
	if (!isBuiltinModel(provider, model, { chatOnly: true }) || new URL(builtin.baseUrl).hostname !== PROVIDER_HOSTS[provider]) fail("canary candidate must be a pinned first-party chat model");
	// Issue #998: and where it came from. The replay's container is handed it as its whole host environment, so its own
	// builder would call any key `host-env`; the record says the source this host read it from instead.
	const { env: credential, source: credentialSource } = resolveProviderCredentialAndSource({ provider, hostEnv: env, authFromPi: config.authFromPi });
	if (!credential || !Object.values(credential).some(Boolean)) fail("canary provider credential is missing; configure the first-party provider key");
	const providerEnv = credential;
	let records;
	// A record a newer pi-dispatch wrote is left out here (issue #761, `recordReadable`): the role and flow a source is chosen
	// by are not core fields, so they may mean something else in it. `selectCanarySources` asks again, for any caller.
	try { records = fs.readdirSync(config.logsDir).filter((n) => /^[A-Za-z0-9._-]+\.json$/.test(n)).flatMap((n) => { try { return [JSON.parse(regular(join(config.logsDir, n), 256 * 1024))]; } catch { return []; } }).filter((record) => recordReadable(record)); }
	catch { fail("canary run history cannot be read; run this command on the host retaining the originals"); }
	ensureJobsDir(config.jobsDir, { env });
	const root = fs.mkdtempSync(join(config.jobsDir, "canary-"));
	const name = `pi-dispatch-canary-${randomUUID()}`;
	const proxy = `${name}-proxy`, outNetwork = `${name}-out`;
	const run = async (args) => {
		try { return await execCommand("docker", args, { timeout: 30_000, maxBuffer: 1024 * 1024 }); }
		catch { fail("canary Docker operation failed; check the local daemon and pinned images"); }
	};
	let redis, queues = [], proxyMade = false, proxyTried = false, outMade = false, lease = null, renewTimer = null, leaseLost = false, interrupted = false;
	const active = new Set();
	const stops = new Set();
	// Issue #1293 (PR 6c): one handler for the runtime's whole life, removed at the end of `close()`. While it is attached,
	// node does not end the process on the signal, so the experiment winds down through `close()` (`CANARY_STOP_SIGNALS`).
	const onStopSignal = () => { interrupted = true; for (const stop of stops) stop(); };
	for (const sig of CANARY_STOP_SIGNALS) signals.on?.(sig, onStopSignal);
	const detachSignals = () => { for (const sig of CANARY_STOP_SIGNALS) signals.removeListener?.(sig, onStopSignal); };
	const stoppedHere = () => { if (interrupted) fail("canary experiment was stopped; no further replay was started"); };
	const removeContainer = async (container) => {
		try { await run(["rm", "-f", container]); }
		catch {
			// --rm may already have removed it. Only a successful daemon listing proves absence.
			const listed = await run(["ps", "-aq", "--filter", `name=^/${container}$`]);
			if (listed.stdout.trim() !== "") fail("canary container remains after cleanup");
		}
	};
	const close = async () => {
		try {
			if (renewTimer) clearInterval(renewTimer);
			const leftovers = [];
			for (const container of active) await removeContainer(container).catch(() => leftovers.push(container));
			// Issue #978: whenever its `run` was ATTEMPTED, not only after it answered. A `run -d` the 30 s bound killed may
			// still have made the container (a slow VM-backed daemon can create it after the CLI is gone), and `proxyMade` is set
			// only on success, so that proxy was never removed. `rm -f` of a name that is not there exits 0 (measured on Docker
			// 28.0.4), and a failed rm is proved absent by `removeContainer`'s listing or named as a leftover.
			if (proxyTried) await removeContainer(proxy).catch(() => leftovers.push(proxy));
			if (outMade) await run(["network", "rm", outNetwork]).catch(() => leftovers.push(outNetwork));
			for (const queue of queues) await queue.close().catch(() => {});
			if (lease && !leftovers.length) await lease.release().catch(() => leftovers.push("canary lease (expires in 60 seconds)"));
			redis?.disconnect();
			if (leftovers.length) fail(`canary cleanup failed; remove these Docker resources before another experiment: ${leftovers.join(", ")}`);
			fs.rmSync(root, { recursive: true, force: true });
		} finally {
			// Last (issue #1293 PR 6c): a signal while the cleanup above runs must not end the process halfway through it.
			detachSignals();
		}
	};
	try {
		// Proxy validation and the model/image checks run before the first count or dollar reservation.
		await run(["image", "inspect", CANARY_PROXY_IMAGE]);
		const preflight = imagePreflightFactory({ image: config.jobImage });
		const checked = await preflight({ kind: "local", models: [options.model], maxCostMicros: 1 });
		if (!checked.ok || !["costCap", "modelPolicy", "modelRoles", "exitAuth", "anyUid"].every((c) => checked.capabilities?.includes(c))) fail("canary job image must declare costCap, modelPolicy, modelRoles, exitAuth and anyUid; rebuild the job image");
		redis = redisFactory(config.valkeyUrl, { failFast: true, lazyConnect: true });
		redis.on("error", () => {});
		if (typeof redis.connect === "function") await redis.connect();
		await redis.ping();
		lease = await acquireCanaryLease(redis);
		if (!lease) fail("another canary owns the deployment admission lease; wait for it to finish");
		stoppedHere();
		const loseLease = () => { leaseLost = true; for (const stop of stops) stop(); };
		renewTimer = setInterval(() => { void lease.renew().then((ok) => { if (!ok) loseLease(); }, loseLease); }, 10_000);
		queues = (await canaryQueueNames(redis)).map((name) => queueFactory(parseConnection(config.valkeyUrl, { failFast: true }), { name }));
		// Issue #1567: a job that only waits in a paused sandbox runs nothing, and its answer waits its turn while this lease stands (index.mjs
		// `mayStart`). One that began to go on just before the lease was taken says so by the second look.
		const resting = async () => {
			let found = 0;
			for (const queue of queues) {
				const { active } = await queue.getJobCounts("active");
				const waits = active > 0 ? (await restingIn(queue, queue.name)).size : 0;
				if (active > waits) fail("canary refused while jobs are active; wait for those runs to finish");
				found += waits;
			}
			return found;
		};
		if (await resting() > 0) {
			await new Promise((resolve) => setTimeout(resolve, restingLookMs));
			await resting();
		}
		const unpaused = async () => {
			if (interrupted) fail("canary experiment was stopped; no further replay was started");
			if (leaseLost || !await lease.renew()) { loseLease(); fail("canary lost its admission lease; the experiment was stopped"); }
			for (const queue of queues) if (await queue.isPaused()) fail("canary refused while dispatch is paused; resume it explicitly first");
		};
		await unpaused();
		const sink = makeLogSink({ logsDir: config.logsDir, enabled: false });
		const writer = makeRecordWriter({ logsDir: config.logsDir });
		const createProxy = async () => {
			if (proxyMade) return;
			stoppedHere();
			fs.writeFileSync(join(root, "squid.conf"), policy, { mode: 0o644 });
			await run(["network", "create", outNetwork]); outMade = true;
			// Before the `run`, so `close()` removes it however the run ends; labelled as doctor's short-lived helpers are.
			proxyTried = true;
			await run(["run", "--pull=never", "--rm", "-d", "--name", proxy, "--label", `${HELPER_LABEL_KEY}=canary-proxy`, "--network", outNetwork, "--user", "proxy", "--cap-drop=ALL", "--security-opt=no-new-privileges", "--entrypoint", "/usr/sbin/squid", "--mount", `type=bind,source=${join(root, "squid.conf")},target=/etc/squid/squid.conf,readonly`, CANARY_PROXY_IMAGE, "-f", "/etc/squid/squid.conf", "-NYC"]); proxyMade = true;
			await run(["exec", proxy, "squid", "-k", "parse"]);
		};
		const prepareSource = async (source) => {
			const jobDir = fs.mkdtempSync(join(root, "job-")), workspace = join(jobDir, "workspace");
			const gitEnv = { PATH: process.env.PATH, HOME: root, GIT_CONFIG_NOSYSTEM: "1", GIT_CONFIG_GLOBAL: "/dev/null", GIT_TERMINAL_PROMPT: "0" };
			const git = async (args) => { try { return await execCommand("git", args, { env: gitEnv, timeout: 30_000, killSignal: "SIGKILL", maxBuffer: 16 * 1024 * 1024 }); } catch { fail("canary base commit cannot be restored from its retained object store"); } };
			// The retained objects go into a repository beside the replay, and the base commit is fetched from there: what it names arrives
			// as that, and nothing else of the store, or the fetch fails.
			const format = source.baseSha.length === 64 ? ["--object-format=sha256"] : [];
			const kept = fs.mkdtempSync(join(root, "kept-"));
			await git(["init", "--bare", "--template=", ...format, kept]);
			copyCanaryObjects(join(source.workspace, ".git", "objects"), join(kept, "objects"));
			await git(["-C", kept, "update-ref", "refs/heads/base", source.baseSha]);
			fs.mkdirSync(workspace);
			await git(["init", "--template=", ...format, workspace]);
			await git(["-C", workspace, "fetch", "--depth=1", "--no-tags", "--no-write-fetch-head", pathToFileURL(kept).href, "refs/heads/base"]);
			await git(["-C", workspace, "-c", "core.hooksPath=/dev/null", "checkout", "--detach", source.baseSha]);
			fs.writeFileSync(join(jobDir, "prompt.md"), source.prompt, { mode: 0o400 });
			fs.writeFileSync(join(jobDir, "event.json"), source.event, { mode: 0o400 });
			const materialized = await materializePiDir({ gitDir: workspace, sha: source.baseSha, destDir: jobDir });
			if (materialized.outcome === "policy") fail(materialized.reason === REPOSITORY_ALTERED ? "canary base repository does not hold what its commit says" : "canary base instructions exceed the materializer limits");
			try { regular(join(jobDir, "pi", "skills", options.flow, "SKILL.md")); }
			catch { fail("canary flow must be present in the retained base repository; injected and overlay-only flows are unsupported"); }
			return { ...source, prepared: { jobDir, workspace, sha: source.baseSha } };
		};
		return {
			records, deploymentCapUsd: settings.maxCostUsd, close,
			inspectSource: async (record) => {
				stoppedHere();
				const source = sourceFor(record, config, now);
				for (const entry of Object.values({ ...source.roles, [options.role]: options.model })) {
					const ref = splitModelEntry(entry);
					if (ref.provider !== provider || !isBuiltinModel(ref.provider, ref.model, { chatOnly: true }) || new URL(builtinModel(ref.provider, ref.model).baseUrl).hostname !== PROVIDER_HOSTS[provider]) fail("canary source roles need endpoints outside the isolated provider policy; use a single first-party provider");
				}
				return prepareSource(source);
			},
			execute: async ({ source, original, jobId, maxCostMicros }) => {
				await unpaused();
				await createProxy();
				const { jobDir, workspace } = source.prepared;
				const modelRoles = { ...source.roles, [options.role]: options.model };
				const job = { kind: "local", folder: workspace, flow: options.flow, provider, model, modelRole: options.role, modelRoles, models: [...new Set([options.model, ...Object.values(modelRoles)])], maxCostMicros, maxTurns: settings.maxTurns, maxTokens: settings.maxTokens, packages: false, canary: { sourceJobId: original.jobId, role: options.role, candidate: options.model } };
				const startedAt = new Date(now()).toISOString();
				let result, error;
				try {
					const runContainer = containerFactory({ image: config.jobImage, hostEnv: providerEnv, allowGlobalExtensions: false, packagePaths: [], egress: true, egressProxy: proxy, onOutput: () => {}, openJobLog: sink });
					result = await runJobFn(job, { redis, caps: { day: settings.dailyCap, week: settings.weeklyCap, month: settings.monthlyCap }, softHoldPct: settings.softHoldPct, tokenCap: settings.dailyTokenCap, dollarCaps: dollarWindowCaps(settings), now: new Date(now()), imagePreflight: async () => checked, checkProviderCredential: () => ({ ok: true }), prepareWorkspace: async () => ({ jobDir, workspace, sha: source.baseSha }), runContainer: async (args) => {
						const controller = new AbortController();
						const stop = () => { interrupted = true; if (!controller.signal.aborted) { controller.abort(); void run(["stop", "-t", "5", jobId]).catch(() => {}); } };
						// A signal that came before this replay's container starts stops it before it runs (`onStopSignal`).
						if (interrupted) controller.abort();
						stops.add(stop);
						const timer = setTimeout(stop, 30 * 60_000);
						const pausePoll = setInterval(() => { void unpaused().catch(stop); }, 1000);
						active.add(jobId);
						try { return await runContainer({ ...args, name: jobId, signal: controller.signal, exitAuth: true, jobId, user: `${process.getuid()}:${process.getgid()}`, home: CONTAINER_HOME }); }
						finally { stops.delete(stop); clearTimeout(timer); clearInterval(pausePoll); await removeContainer(jobId).then(() => active.delete(jobId), () => {}); }
					}, comment: async () => {}, collectChain: async () => ({ enqueued: 0, refused: 0 }), cleanup: async () => {} });
					if (result) result = { ...result, modelRole: options.role, ...(result.mainCredential ? { mainCredential: { source: credentialSource } } : {}) };
					return result;
				} catch (e) {
					error = e;
					try { if (e?.mainCredential) e.mainCredential = { source: credentialSource }; } catch {}
					throw new Error("canary replay failed; inspect its run record before retrying");
				}
				finally {
					await writer(buildRecord({ job: { id: jobId, data: job }, result, error, startedAt, endedAt: new Date(now()).toISOString(), host: config.workerName, defaultBackend: "local" }));
					if (!active.has(jobId)) fs.rmSync(jobDir, { recursive: true, force: true });
				}
			},
		};
	} catch (error) { await close(); throw error; }
}
