import { execFile } from "node:child_process";
import { promisify } from "node:util";
import * as fs from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { randomUUID } from "node:crypto";
import { loadConfig, ensureJobsDir } from "./config.mjs";
import { readOverlay, resolveSettings } from "./runtime-settings.mjs";
import { readManifest, sandboxExpiry, sandboxManifestNewer } from "./sandbox-store.mjs";
import { builtinChatModels, builtinModel, isBuiltinModel } from "./model-catalog.mjs";
import { resolveProviderCredentialAndSource } from "./env-allowlist.mjs";
import { splitModelEntry } from "./model-ref.mjs";
import { optionalUsdMicros } from "./money.mjs";
import { makeImagePreflight } from "./image-preflight.mjs";
import { makeRunContainer } from "./run-container.mjs";
import { makeLogSink, makeRecordWriter, buildRecord, recordReadable } from "./run-history.mjs";
import { REPOSITORY_ALTERED, materializePiDir } from "./materialize.mjs";
import { runJob } from "./processor.mjs";
import { dollarWindowCaps } from "./dollar-budget.mjs";
import { CanaryRefusal, canaryDaemonFacts, limitWords, makeCanaryAdmission } from "./canary-admission.mjs";
import { copySkillTree } from "./copy-tree.mjs";
import { TRIGGER_SKILLS_SUBDIR } from "./prepare.mjs";
import { makeRedisClient, parseConnection } from "./connection.mjs";
import { makeQueue } from "./queue.mjs";
import { acquireCanaryLease, canaryQueueNames } from "./canary-lock.mjs";
import { CANARY_PROVIDER_HOSTS } from "./canary.mjs";
import { candidateInstructions, limitRefusal, selectInstructionSources, withInstructions } from "./canary-instructions.mjs";
import { makeQuestionGroupStore } from "./question-groups.mjs";
import { prepareQuestionGrouping, readGroupingOutput } from "./question-group-runtime.mjs";
import { decisionModelIn, inputOnlyClassifier } from "./model-status.mjs";
import { readQuestionHandoff } from "./question-runtime.mjs";
import { requestHandoffDir } from "./request-images.mjs";
import { MODEL_ROLE_RE } from "./model-roles.mjs";
import { entriesAsWritten, parseTriggersDocument } from "./triggers.mjs";
import { isForgeTriggerOf } from "./trigger-identity.mjs";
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

/** `trial` for a replay that tries a sentence (issue #1314): its source may have no role, and has the sentence where its instructions stand. */
function sourceFor(record, config, now, trial = null) {
	const source = readManifest({ sandboxDir: config.sandboxDir, jobId: record.jobId });
	if (!source || source.jobId !== record.jobId || sandboxExpiry(source, { at: now(), retentionHours: config.sandboxRetentionHours }).expired) fail("a selected source sandbox is absent or expired; enable retention and run the flow again");
	// Issue #761: a manifest a newer pi-dispatch kept may have reshaped the fields read below (its venue, its base commit,
	// its workspace), the reason `sandboxSyncRefusal` refuses to reopen one. Before any of them is read.
	if (sandboxManifestNewer(source)) fail("a selected source sandbox was kept by a newer pi-dispatch; run the canary with that release");
	if (source.backend !== "local" || !SHA.test(source.baseSha ?? "")) fail("a selected source has no retained base commit on the local venue; run the flow again with this version");
	if (!source.workspace || !fs.lstatSync(source.workspace).isDirectory() || !fs.lstatSync(join(source.workspace, ".git")).isDirectory()) fail("a selected source has no self-contained retained git repository");
	// These files were mounted read-only to the original job. Never reconstruct a task from its PII-free record.
	if (record.bundle || record.secretsProfile || record.session?.resumed === true || record.fork || record.recoveryOf) fail("canary cannot replay a source requiring secrets, a previous session, recovery or a fork");
	const roled = trial === null || record.modelRole !== undefined || fs.existsSync(join(source.dir, "model-roles.json"));
	const roles = roled ? JSON.parse(regular(join(source.dir, "model-roles.json"))) : { version: 1, roles: {} };
	if (roles.version !== 1 || !roles.roles || ((trial === null || record.modelRole !== undefined) && !Object.hasOwn(roles.roles, record.modelRole))) fail("canary source has no retained role snapshot; run the flow again");
	const kept = regular(join(source.dir, "prompt.md"));
	// Decoded strictly: bytes that are no text would come back changed outside the one region.
	const readable = trial === null || Buffer.from(kept.toString("utf8"), "utf8").equals(kept);
	const prompt = trial === null ? kept : readable ? withInstructions(kept.toString("utf8"), trial.text) : null;
	if (prompt === null) fail("canary cannot find where instructions stand in a retained prompt; let the trigger run again with this version");
	return { ...source, roles: roles.roles, prompt, event: regular(join(source.dir, "event.json")) };
}

/** The text a replay's question is compared by, scrubbed as every kept question is, or null where the runner handed over none that holds. */
function askedText({ out, prepared }) {
	const got = readQuestionHandoff({ dir: requestHandoffDir(prepared), digest: out.askDigest, ...(typeof prepared.questionRedact === "function" ? { redact: prepared.questionRedact } : {}), secrets: prepared.credentialSecretValues ?? [] });
	const text = got.ask?.question;
	return typeof text === "string" && text.trim() !== "" ? text.slice(0, 8_000) : null;
}

/** What a trial runs on and is compared with: `{ text, digest, originals, comparison, check, checkMicros }`, `comparison` "group" or why there is none. */
async function planTrial({ options, entry, entries, candidate, records, config, zeroTouch, now, routeFor, store, retainedJob }) {
	let kept = null;
	if (options.group !== null) {
		const seen = await store.publicSnapshot();
		if (seen.state !== "ok") fail("canary cannot read the kept question groups; check Valkey and run it again");
		kept = seen.groups.find((group) => group.id === options.group) ?? null;
		if (kept !== null && kept.triggerIndex !== options.index) fail("the question group belongs to another trigger; copy the command again from Zero touch");
	}
	const strangers = new Set();
	const retained = (record) => {
		if (strangers.has(record.jobId)) return false;
		const source = readManifest({ sandboxDir: config.sandboxDir, jobId: record.jobId });
		return Boolean(source) && !sandboxExpiry(source, { at: now(), retentionHours: config.sandboxRetentionHours }).expired;
	};
	// A record names its trigger by a place in the file, where another may stand by now: the file reordered, or the trigger edited. So each run
	// is held to its own retained job, by the rule every other use of an old run's trigger asks (trigger-identity.mjs), and one that fails, or
	// whose job is gone, makes room for the next. Nothing is reserved yet.
	const isOurs = async ({ jobId }) => {
		const job = await retainedJob(jobId);
		return job !== null && job.trigger?.matched?.index === options.index && isForgeTriggerOf(entries, entry, job);
	};
	const pick = () => selectInstructionSources(records, { index: options.index, kind: entry.run.kind, groupRuns: new Set(kept?.runIds ?? []), count: options.count }, { now: now(), retained });
	const proven = new Set();
	let originals = pick();
	for (let next; (next = originals.find((r) => !proven.has(r.jobId))) !== undefined;) {
		if (await isOurs(next)) proven.add(next.jobId);
		else { strangers.add(next.jobId); originals = pick(); }
	}
	if (originals.length === 0 && strangers.size > 0) fail("the kept runs under this trigger's number were not started by the trigger as it is now; let it run again first");
	const none = (comparison) => ({ ...candidate, originals, comparison, check: null, checkMicros: 0 });
	if (options.group === null) return none("no-group");
	if (zeroTouch?.capture !== true) return none("off");
	if (zeroTouch.secrets !== undefined) return none("own-keys");
	const excerpt = kept === null ? null : (await store.groupExcerpts({ groupId: kept.id, scopeId: kept.scopeId, runIds: kept.runIds.slice(0, 20) }))[0]?.excerpt ?? null;
	if (excerpt === null) return none("gone");
	const { provider, model: id } = splitModelEntry(zeroTouch.model);
	const classifier = decisionModelIn(null, { provider, id });
	const checkMicros = Math.round(Number(zeroTouch.maxCostUsd) * 1e6);
	// As a grouping job is admitted: the whole context at its input price fits the section's own cap.
	if (!Object.hasOwn(PROVIDER_HOSTS, provider) || !inputOnlyClassifier(classifier) || new URL(classifier.baseUrl).hostname !== PROVIDER_HOSTS[provider] || !(classifier.contextWindow > 0) || Math.ceil(classifier.contextWindow * classifier.cost.input) > checkMicros) return none("provider");
	const main = builtinChatModels(provider).find((model) => new URL(model.baseUrl).hostname === PROVIDER_HOSTS[provider])?.id;
	let route;
	try { route = routeFor(`${provider}/${main}`); } catch { return none("credential"); }
	return { ...candidate, originals, comparison: "group", checkMicros, check: { route, main, ref: { provider, id }, excerpt, confidence: zeroTouch.confidence } };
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

export async function createCanaryRuntime({ env, options, now = Date.now, execCommand = exec, redisFactory = makeRedisClient, queueFactory = makeQueue, imagePreflightFactory = makeImagePreflight, containerFactory = makeRunContainer, groupStoreFactory = makeQuestionGroupStore, runJobFn = runJob, signals = process, restingLookMs = 5_000, admissionOptions = {} }) {
	const config = loadConfig(env);
	const trying = options.instructions === true;
	// Issue #1605: any login of a provider here, the default or not: a replay on a key would not measure what its work runs on.
	let signedIn = new Set();
	if (config.authConnectionsFile) {
		try { signedIn = new Set(readAuthPolicy(config.authConnectionsFile).connections.map((row) => row.provider)); }
		catch { fail("canary cannot validate the subscription connection policy; fix the reviewed file before retrying"); }
		if (!trying && signedIn.has(splitModelEntry(options.model)?.provider)) fail("canary does not support a bound subscription connection; it cannot substitute an environment API key");
	}
	const settingsNow = () => {
		const got = resolveSettings(config, readOverlay(config.settingsFile));
		if (got.invalid) throw new CanaryRefusal("limits", "canary cannot read this deployment's settings; run doctor");
		return got;
	};
	const settings = settingsNow();
	if (config.backends.length !== 1 || config.defaultBackend !== "local") fail("canary currently requires the local Docker venue");
	if (!process.getuid?.() || !process.getgid?.()) fail("canary requires a non-root local account");
	if (config.envelopeFile) fail("canary cannot run where a budget is split over projects; use a deployment without an envelope");
	if (env.PI_MODEL_ENDPOINTS_FILE) fail("canary cannot use declared custom endpoints; use a first-party-only deployment");
	let document;
	if (!trying && !MODEL_ROLE_RE.test(options.role)) fail("canary role is invalid");
	try { document = parseTriggersDocument(fs.readFileSync(config.triggersFile ?? "triggers.json", "utf8"), config.triggersFile ?? "triggers.json"); }
	catch { fail(trying ? "canary cannot read the reviewed triggers file" : "canary cannot read the reviewed modelRoles map; check triggers.json"); }
	if (!trying && !Object.values(document.modelRoles ?? {}).some((map) => Object.hasOwn(map, options.role))) fail("canary role is not declared in modelRoles");
	/** The one provider a container of this experiment reaches: its proxy's policy, and its key with where it came from. */
	const routeFor = (ref) => {
		const { provider, model } = splitModelEntry(ref);
		if (signedIn.has(provider)) fail("canary does not support a bound subscription connection; it cannot substitute an environment API key");
		const policy = canaryProxyPolicy(provider);
		if (!isBuiltinModel(provider, model, { chatOnly: true }) || new URL(builtinModel(provider, model).baseUrl).hostname !== PROVIDER_HOSTS[provider]) fail("canary candidate must be a pinned first-party chat model");
		// Issue #998: and where it came from. The replay's container is handed it as its whole host environment, so its own
		// builder would call any key `host-env`; the record says the source this host read it from instead.
		const { env: credential, source: credentialSource } = resolveProviderCredentialAndSource({ provider, hostEnv: env, authFromPi: config.authFromPi });
		if (!credential || !Object.values(credential).some(Boolean)) fail("canary provider credential is missing; configure the first-party provider key");
		return { provider, model, policy, providerEnv: credential, credentialSource };
	};
	let route = trying ? null : routeFor(options.model);
	const entry = trying ? entriesAsWritten(document.triggers)[options.index] ?? null : null;
	const candidate = trying ? candidateInstructions(entry, options.sentence) : null;
	if (candidate?.refusal) fail(candidate.refusal);
	let records;
	// A record a newer pi-dispatch wrote is left out here (issue #761, `recordReadable`): the role and flow a source is chosen
	// by are not core fields, so they may mean something else in it. `selectCanarySources` asks again, for any caller.
	try { records = fs.readdirSync(config.logsDir).filter((n) => /^[A-Za-z0-9._-]+\.json$/.test(n)).flatMap((n) => { try { return [JSON.parse(regular(join(config.logsDir, n), 256 * 1024))]; } catch { return []; } }).filter((record) => recordReadable(record)); }
	catch { fail("canary run history cannot be read; run this command on the host retaining the originals"); }
	ensureJobsDir(config.jobsDir, { env });
	const root = fs.mkdtempSync(join(config.jobsDir, "canary-"));
	const name = `pi-dispatch-canary-${randomUUID()}`;
	const outNetwork = `${name}-out`;
	/** By provider: a container reaches its own provider's host and no other, a trial's comparison on another provider too. */
	const proxies = new Map();
	const run = async (args) => {
		try { return await execCommand("docker", args, { timeout: 30_000, maxBuffer: 1024 * 1024 }); }
		catch { fail("canary Docker operation failed; check the local daemon and pinned images"); }
	};
	let redis, queues = [], outMade = false, lease = null, renewTimer = null, leaseLost = false, interrupted = false;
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
			// still have made the container (a slow VM-backed daemon can create it after the CLI is gone), and `made` is set
			// only on success, so that proxy was never removed. `rm -f` of a name that is not there exits 0 (measured on Docker
			// 28.0.4), and a failed rm is proved absent by `removeContainer`'s listing or named as a leftover.
			for (const { name: proxy } of proxies.values()) await removeContainer(proxy).catch(() => leftovers.push(proxy));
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
		const connect = async () => {
			redis = redisFactory(config.valkeyUrl, { failFast: true, lazyConnect: true });
			redis.on("error", () => {});
			if (typeof redis.connect === "function") await redis.connect();
			await redis.ping();
		};
		// Issue #1314: which runs a sentence is tried on is asked of the kept groups first, and what they ran on says where the containers go.
		if (trying) await connect();
		const openQueues = async () => (await canaryQueueNames(redis)).map((name) => queueFactory(parseConnection(config.valkeyUrl, { failFast: true }), { name }));
		if (trying) queues = await openQueues();
		/** The data of the job a kept run was, from whichever queue still holds it, or null. */
		const retainedJob = async (jobId) => {
			try {
				for (const queue of queues) { const job = await queue.getJob(jobId); if (job) return job.data ?? null; }
				return null;
			} catch { fail(trying ? "canary cannot check which trigger started the kept runs; check Valkey and run it again" : "canary cannot check which jobs the kept runs were; check Valkey and run it again"); }
		};
		const trial = trying ? await planTrial({ options, entry, entries: entriesAsWritten(document.triggers), candidate, records, config, zeroTouch: document.zeroTouch, now, routeFor, store: groupStoreFactory({ redis, now }), retainedJob }) : null;
		if (trying) route = routeFor(trial.originals.length === 0 ? fail("no retained run of this trigger in the last seven days; let it run with sandbox retention enabled first") : `${trial.originals[0].provider}/${trial.originals[0].model}`);
		await run(["image", "inspect", CANARY_PROXY_IMAGE]);
		const preflight = imagePreflightFactory({ image: config.jobImage });
		const asks = trying && entry.run.awaitInput === true;
		const checked = await preflight({ kind: "local", models: trying ? [...new Set(trial.originals.map((r) => `${r.provider}/${r.model}`))] : [options.model], maxCostMicros: 1, ...(asks ? { awaitInput: true } : {}) });
		if (!checked.ok || !["costCap", "modelPolicy", "modelRoles", "exitAuth", "anyUid"].every((c) => checked.capabilities?.includes(c))) fail("canary job image must declare costCap, modelPolicy, modelRoles, exitAuth and anyUid; rebuild the job image");
		if (trial?.check && !checked.capabilities.includes("questionGrouping")) { trial.check = null; trial.checkMicros = 0; trial.comparison = "image"; }
		if (!trying) await connect();
		lease = await acquireCanaryLease(redis);
		if (!lease) fail("another canary owns the deployment admission lease; wait for it to finish");
		stoppedHere();
		const loseLease = () => { leaseLost = true; for (const stop of stops) stop(); };
		renewTimer = setInterval(() => { void lease.renew().then((ok) => { if (!ok) loseLease(); }, loseLease); }, 10_000);
		// Asked again under the lease, since a host may have made its queue meanwhile; what the look above opened is closed first.
		for (const queue of queues) await queue.close().catch(() => {});
		queues = await openQueues();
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
		// Issue #1650: what the original's own job would meet at its pickup, asked before the first replay is paid and again before each.
		const admitted = makeCanaryAdmission({ config, env, redis, jobOf: retainedJob, residents: document.residents ?? null, now, resting, readFacts: () => canaryDaemonFacts(execCommand), sleep: async (ms) => { await new Promise((resolve) => setTimeout(resolve, ms)); stoppedHere(); }, ...admissionOptions });
		/** The same with the deployment's own limits, which a person may change on Settings while an experiment runs. */
		const admissionOf = async (record, how) => ({ ...await admitted(record, how), settings: settingsNow() });
		const unpaused = async () => {
			if (interrupted) fail("canary experiment was stopped; no further replay was started");
			if (leaseLost || !await lease.renew()) { loseLease(); fail("canary lost its admission lease; the experiment was stopped"); }
			for (const queue of queues) if (await queue.isPaused()) fail("canary refused while dispatch is paused; resume it explicitly first");
		};
		await unpaused();
		const sink = makeLogSink({ logsDir: config.logsDir, enabled: false });
		const writer = makeRecordWriter({ logsDir: config.logsDir });
		const createProxy = async ({ provider, policy }) => {
			const there = proxies.get(provider);
			if (there?.made) return there.name;
			stoppedHere();
			const proxy = `${name}-proxy${proxies.size === 0 ? "" : `-${proxies.size + 1}`}`;
			const file = join(root, `squid-${provider}.conf`);
			fs.writeFileSync(file, policy, { mode: 0o644 });
			if (!outMade) { await run(["network", "create", outNetwork]); outMade = true; }
			// Before the `run`, so `close()` removes it however the run ends; labelled as doctor's short-lived helpers are.
			const made = { name: proxy, made: false };
			proxies.set(provider, made);
			await run(["run", "--pull=never", "--rm", "-d", "--name", proxy, "--label", `${HELPER_LABEL_KEY}=canary-proxy`, "--network", outNetwork, "--user", "proxy", "--cap-drop=ALL", "--security-opt=no-new-privileges", "--entrypoint", "/usr/sbin/squid", "--mount", `type=bind,source=${file},target=/etc/squid/squid.conf,readonly`, CANARY_PROXY_IMAGE, "-f", "/etc/squid/squid.conf", "-NYC"]);
			made.made = true;
			await run(["exec", proxy, "squid", "-k", "parse"]);
			return proxy;
		};
		/** What a run of this experiment is: the person's role, model and flow, or for a trial the source's own. */
		const termsOf = (record) => (trying ? { ref: `${record.provider}/${record.model}`, flow: record.flow, role: record.modelRole ?? null } : { ref: options.model, flow: options.flow, role: options.role });
		const prepareSource = async (source, { flow }) => {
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
			// Issue #1650: the skills the automation brought, as its run had them. The copy was the run's read-only input, and it is copied
			// again by the rules it was made by: no links, bounded, names of one charset.
			const brought = join(source.dir, TRIGGER_SKILLS_SUBDIR);
			if (fs.existsSync(brought) && (!fs.lstatSync(brought).isDirectory() || copySkillTree(brought, join(jobDir, TRIGGER_SKILLS_SUBDIR)).refused)) fail("canary cannot copy the skills a kept run was given; let the automation run again first");
			const has = (...at) => { try { regular(join(jobDir, ...at, flow, "SKILL.md")); return true; } catch { return false; } };
			if (!has("pi", "skills") && !has(TRIGGER_SKILLS_SUBDIR)) fail("canary flow must be in the kept run's repository or among the skills its automation brought; one that is only in this machine's shared folder is unsupported");
			return { ...source, prepared: { jobDir, workspace, sha: source.baseSha } };
		};
		/** What `runJob` is given for one container of the experiment: the deployment's limits, and a run that a signal, the clock or a pause ends. */
		const admission = ({ route, proxy, jobId, prepared, terms, models, log, onEnd = () => {} }) => {
			const runContainer = containerFactory({ image: config.jobImage, hostEnv: route.providerEnv, allowGlobalExtensions: false, packagePaths: [], egress: true, egressProxy: proxy, onOutput: () => {}, openJobLog: sink });
			return { redis, caps: { day: terms.settings.dailyCap, week: terms.settings.weeklyCap, month: terms.settings.monthlyCap }, softHoldPct: terms.settings.softHoldPct, tokenCap: terms.settings.dailyTokenCap, dollarCaps: dollarWindowCaps(terms.settings), ...terms.ledgers(models), jobSize: terms.size, ...(terms.cpuBudgetCenti === undefined ? {} : { cpuBudgetCenti: terms.cpuBudgetCenti }), ...(log ? { log } : {}), now: new Date(now()), imagePreflight: async () => checked, checkProviderCredential: () => ({ ok: true }), prepareWorkspace: async () => prepared, runContainer: async (args) => {
				const controller = new AbortController();
				const stop = () => { interrupted = true; if (!controller.signal.aborted) { controller.abort(); void run(["stop", "-t", "5", jobId]).catch(() => {}); } };
				// A signal that came before this replay's container starts stops it before it runs (`onStopSignal`).
				if (interrupted) controller.abort();
				stops.add(stop);
				const timer = setTimeout(stop, 30 * 60_000);
				const pausePoll = setInterval(() => { void unpaused().catch(stop); }, 1000);
				active.add(jobId);
				try {
					const out = await runContainer({ ...args, name: jobId, signal: controller.signal, exitAuth: true, jobId, user: `${process.getuid()}:${process.getgid()}`, home: CONTAINER_HOME });
					onEnd({ out, prepared: args.prepared });
					return out;
				}
				finally { stops.delete(stop); clearTimeout(timer); clearInterval(pausePoll); await removeContainer(jobId).then(() => active.delete(jobId), () => {}); }
			}, comment: async () => {}, collectChain: async () => ({ enqueued: 0, refused: 0 }), cleanup: async () => {} };
		};
		/**
		 * Whether a replay's question is one of its group's, by the group's own classifier in a container of its own, as a grouping job is run:
		 * the question and one kept question of the group go in, a slot comes out, and nothing is stored. Never throws: what could not be
		 * compared is said so, and is not asked again.
		 */
		const compare = async ({ question, jobId: replayId, original }) => {
			if (question === null) return "unknown";
			const { route: to, ref, excerpt, confidence, main } = trial.check;
			const jobId = `canary-${randomUUID()}`;
			const jobDir = fs.mkdtempSync(join(root, "group-"));
			const startedAt = new Date(now()).toISOString();
			const grouping = { runId: replayId, digest: trial.digest };
			Object.defineProperty(grouping, "input", { value: { version: 1, model: ref, source: question, candidates: [{ slot: "g0", excerpt }], confidence } });
			const job = { kind: "local", purpose: "zero-touch-grouping", provider: to.provider, model: main, maxCostMicros: trial.checkMicros, models: [`${to.provider}/${main}`, `${ref.provider}/${ref.id}`], maxTurns: 1, packages: false, github: false, questionGroupModel: ref, questionGrouping: grouping };
			let result, error, terms = null, answer = "unknown";
			try {
				// A window that began or room that went meanwhile leaves the question uncompared, and nothing on record: no job was made.
				try { terms = await admissionOf(original, { grouping: true }); } catch (e) { if (e instanceof CanaryRefusal) return answer; throw e; }
				await unpaused();
				const proxy = await createProxy(to);
				const prepared = prepareQuestionGrouping(job, { jobDir });
				if (prepared.outcome === "policy") return answer;
				result = await runJobFn(job, admission({ route: to, proxy, jobId, prepared, terms, models: job.models }));
				if (result?.outcome === "completed") {
					const { slot } = readGroupingOutput({ outboxDir: prepared.outboxDir, candidates: 1, confidence });
					answer = slot === "g0" ? "same" : slot === "new" ? "other" : "unknown";
				}
			} catch (e) { error = e; }
			finally {
				if (result || error) await writer(buildRecord({ job: { id: jobId, data: job }, result, error: result ? undefined : error, startedAt, endedAt: new Date(now()).toISOString(), host: config.workerName, defaultBackend: "local", project: terms?.project ?? null, size: terms?.size ?? null }));
				if (!active.has(jobId)) fs.rmSync(jobDir, { recursive: true, force: true });
			}
			return answer;
		};
		return {
			records, trial, deploymentCapUsd: settings.maxCostUsd, close,
			inspectSource: async (record) => {
				stoppedHere();
				// First, since a run whose job is gone is passed over, whatever else is gone of it.
				await admissionOf(record);
				const source = sourceFor(record, config, now, trial);
				const terms = termsOf(record);
				for (const entry of [...Object.values({ ...source.roles, ...(terms.role === null ? {} : { [terms.role]: terms.ref }) }), terms.ref]) {
					const ref = splitModelEntry(entry);
					if (ref.provider !== route.provider || !isBuiltinModel(ref.provider, ref.model, { chatOnly: true }) || new URL(builtinModel(ref.provider, ref.model).baseUrl).hostname !== PROVIDER_HOSTS[route.provider]) fail("canary source roles need endpoints outside the isolated provider policy; use a single first-party provider");
				}
				return prepareSource(source, terms);
			},
			execute: async ({ source, original, jobId, maxCostMicros }) => {
				let room;
				try { room = await admissionOf(original); } catch (e) { if (e instanceof CanaryRefusal) return { stopped: e.message }; throw e; }
				await unpaused();
				const proxy = await createProxy(route);
				const { jobDir, workspace } = source.prepared;
				const terms = termsOf(original);
				const { provider, model } = splitModelEntry(terms.ref);
				const modelRoles = { ...source.roles, ...(terms.role === null ? {} : { [terms.role]: terms.ref }) };
				const lineage = trying ? { sourceJobId: original.jobId, instructions: trial.digest, triggerIndex: options.index, ...(options.group === null ? {} : { group: options.group }) } : { sourceJobId: original.jobId, role: options.role, candidate: options.model };
				// A trial's replay may ask, as its source could. It is a local job whose question nothing publishes and no pause is offered to,
				// so asking ends it (issue #1567), and its question file is read here alone.
				const job = { kind: "local", folder: workspace, flow: terms.flow, provider, model, ...(terms.role === null ? {} : { modelRole: terms.role }), ...(Object.keys(modelRoles).length === 0 ? {} : { modelRoles }), models: [...new Set([terms.ref, ...Object.values(modelRoles)])], maxCostMicros: Math.min(maxCostMicros, optionalUsdMicros(room.settings.maxCostUsd, "maxCostUsd") ?? maxCostMicros), maxTurns: room.settings.maxTurns, maxTokens: room.settings.maxTokens, packages: false, ...(asks ? { awaitInput: true } : {}), canary: lineage };
				const startedAt = new Date(now()).toISOString();
				const write = () => writer(buildRecord({ job: { id: jobId, data: job }, result, error, startedAt, endedAt, host: config.workerName, defaultBackend: "local", project: room.project, size: room.size }));
				const limit = limitWords();
				let result, error, ended = null, endedAt = null;
				// The report names the cap a replay had, which a cap per job lowered meanwhile makes less than its share.
				const capped = (it) => ({ ...it, capMicros: job.maxCostMicros });
				try {
					result = await runJobFn(job, admission({ route, proxy, jobId, prepared: { jobDir, workspace, sha: source.baseSha }, terms: room, models: job.models, log: limit.log, onEnd: (it) => { ended = it; } }));
					if (result) result = { ...result, ...(terms.role === null ? {} : { modelRole: terms.role }), ...(result.mainCredential ? { mainCredential: { source: route.credentialSource } } : {}) };
					// A full limit refuses every replay after this one too, so it ends the experiment (issue #1650).
					if (limitRefusal(result)) return { ...result, stopped: `canary stopped at a limit: ${limit.words() ?? `a limit of this deployment (${result.reason}) has no room`}` };
					if (!trying || result?.outcome !== "completed") return capped(result);
					// Said before anything is compared, so a comparison that is stopped or fails leaves a record that says a question was asked.
					lineage.asked = ended?.out?.exitReason === "awaiting-input" ? "unknown" : "none";
					if (lineage.asked === "none" || trial.check === null) return capped({ ...result, asked: lineage.asked });
					endedAt = new Date(now()).toISOString();
					await write();
					lineage.asked = await compare({ question: askedText(ended), jobId, original });
					return capped({ ...result, asked: lineage.asked });
				} catch (e) {
					error = e;
					try { if (e?.mainCredential) e.mainCredential = { source: route.credentialSource }; } catch {}
					throw new Error("canary replay failed; inspect its run record before retrying");
				}
				finally {
					endedAt ??= new Date(now()).toISOString();
					await write();
					if (!active.has(jobId)) fs.rmSync(jobDir, { recursive: true, force: true });
				}
			},
		};
	} catch (error) { await close(); throw error; }
}
