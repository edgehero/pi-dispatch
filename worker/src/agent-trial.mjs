/**
 * `pi-dispatch agent try <agent>` (issue #1320, `REQ-AGENT-TRIAL`, `DES-AGENT-TRIAL`): the trial of an agent that is not pi, on this machine, for a person who asked for it.
 *
 *   1. THE IMAGE. Built here, from the job image this machine's jobs run, with the agent's program at its exact address and checksum. It is never published and never
 *      pulled: the program is its maker's, and what is tried is this machine's own job image with it.
 *   2. THE RUN. One container without a network, a volume, a variable of this deployment, a token or a login, and in it the agent as a user of its own (`agent-holder.mjs`), with a made-up sign-in. The model is a stand-in inside it. So a trial costs nothing,
 *      because there is nothing it could reach. The skills go in on stdin: this release's own starters.
 *   3. THE RECORD. What each probe saw, in Valkey, one line for each machine (`agent-trial-record.mjs`). It makes no job run with that agent: `run.agent` takes pi alone.
 *
 * It takes no part of what jobs do: nothing here starts, stops or holds one.
 */
import { spawn as nodeSpawn } from "node:child_process";
import { createHash, randomBytes } from "node:crypto";
import * as nodeFs from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createInterface } from "node:readline";
import { fileURLToPath } from "node:url";
import { framesInteraction, lineAnswers } from "./auth-login-frames.mjs";
import { parseBackendList } from "./backends.mjs";
import { jobImageFrom, loadConfig, workerName } from "./config.mjs";
import { makeRedisClient } from "./connection.mjs";
import { HELPER_LABEL_KEY } from "./cpu-reserve.mjs";
import { makeDockerExec } from "./disk-docker.mjs";
import { PODMAN_PINNED_FLAGS } from "./docker-run.mjs";
import { CAPABILITIES_LABEL } from "./image-preflight.mjs";
import { cliDeploymentEnv } from "./service-env.mjs";
import { HOST_LIMITS } from "./setup-contract.mjs";
import { DEFAULT_VALKEY_URL } from "./valkey-endpoint.mjs";
import { AGENT_APART_CAPABILITY, AGENT_UID, holderAsked, startHolder } from "./agent-holder.mjs";
import { GUARANTEES } from "./agents.mjs";
import { TRIAL_AGENTS, TRIAL_AGENT_NAMES, TRIAL_FAULTS, parseTrialRecord, parseTrialResult, publishTrial, trialProven, trialRow, trialSafety } from "./agent-trial-record.mjs";

/** What the job image has to declare: its runner carries the trial, of an agent that is a user of its own. */
export const AGENT_TRIAL_CAPABILITY = AGENT_APART_CAPABILITY;
/** The made-up sign-in the agent's user is handed. The image looks for these words where a job's command can reach (`TRIAL_SIGN_IN_WORDS` there, held equal by a test). */
export const TRIAL_SIGN_IN = JSON.stringify({ token: { access_token: "TRIAL-MADE-UP-SIGN-IN", token_type: "Bearer", refresh_token: "TRIAL-MADE-UP-SIGN-IN", expiry: "2099-01-01T00:00:00Z" }, auth_method: "consumer", unified: true });
/** What a derived image says it is. Ours alone, so one of an earlier job image or version is known by it and removed. */
export const TRIAL_IMAGE_LABEL = "dev.pi-dispatch.agent-trial";
export const TRIAL_REPOSITORY = "pi-dispatch-agent-trial";
/** The download is 130 MB and the program 350 MB; the probes take about ten seconds, and longer on a busy machine. */
export const TRIAL_BUILD_MS = 15 * 60_000;
export const TRIAL_RUN_MS = 4 * 60_000;
/** The whole of it, for whoever starts it as a child. */
export const TRIAL_MS = TRIAL_BUILD_MS + TRIAL_RUN_MS + 60_000;
/** How long the container stands still when the trial asks for it. */
const PAUSE_MS = 4_000;
const OUTPUT_MAX = 256 * 1024;
/** How long a runtime gets to finish what its client asked for before that client was ended. */
const SETTLE_MS = 1_000;
/** How long past its bound a container of a trial that nobody ends any more is left alone: its command was killed, or its machine slept. */
const LEFTOVER_MS = 10 * 60_000;
/** A container is started right after it is made. */
export const NEVER_STARTED_MS = 60_000;
/**
 * The runtime's own client can hand a container what this machine is set up with: Docker's copies the proxies of its config.json, a password in them too, unless the
 * variable is there already; Podman's copies the proxies and can copy its whole environment.
 */
const PROXY_NAMES = ["HTTP_PROXY", "HTTPS_PROXY", "FTP_PROXY", "NO_PROXY", "ALL_PROXY"];
const NOTHING_OF_THIS_MACHINE = Object.freeze({ docker: Object.freeze(PROXY_NAMES.flatMap((name) => ["-e", `${name}=`, "-e", `${name.toLowerCase()}=`])), podman: PODMAN_PINNED_FLAGS });

/** The steps that build the image. Every value is this file's or the table's own; `base` is a tag this run made. */
/**
 * What fetches the program while the image is built, in Node since a job image has nothing else that can: over https alone, whole in memory and held to its
 * checksum before a byte of it is written. Its arguments are the file to write, then `<architecture> <url> <sha512>` for each. It asks five times where the line or the server fails
 * (issue #1867), and once where the answer is no or another program came.
 */
const FETCH = [
	'const { createHash } = await import("node:crypto"), { writeFileSync } = await import("node:fs");',
	"const [to, ...rows] = process.argv.slice(1), at = rows.indexOf(process.arch === \"x64\" ? \"amd64\" : process.arch);",
	'if (at < 0) throw new Error("the agent has no program for this kind of machine");',
	"let body, fault;",
	"for (let n = 1; n <= 5 && body === undefined; n++) {",
	"if (n > 1) await new Promise((done) => setTimeout(done, 2000 * n));",
	"let res;",
	"try { res = await fetch(rows[at + 1], { signal: AbortSignal.timeout(600000) }); if (res.ok) body = Buffer.from(await res.arrayBuffer()); } catch (error) { fault = error; body = undefined; continue; }",
	'if (!res.url.startsWith("https://") || !res.ok) { body = undefined; fault = new Error("its maker answered " + res.status); if (res.status < 500 && res.status !== 429) throw fault; }',
	"}",
	"if (body === undefined) throw fault;",
	'if (createHash("sha512").update(body).digest("hex") !== rows[at + 2]) throw new Error("what came is not the version pi-dispatch knows: its checksum differs");',
	"writeFileSync(to, body);",
].join(" ");

/** The build of one agent's trial image on `base`. The program is there for the agent's own group alone: the job's user can neither start nor read it (`DES-AGENT-APART`). */
export function trialDockerfile({ base, agent, pin }) {
	const dir = pin.path.slice(0, pin.path.lastIndexOf("/")), rows = Object.entries(pin.archives).map(([arch, { url, sha512 }]) => `${arch} '${url}' ${sha512}`).join(" ");
	return [
		`FROM ${base}`,
		"USER root",
		`RUN set -eu; work=$(mktemp -d); node --input-type=module -e '${FETCH}' "$work/a.tar.gz" ${rows}; tar -xzf "$work/a.tar.gz" -C "$work" --no-same-owner '${pin.file}'; test -f "$work/${pin.file}" -a ! -L "$work/${pin.file}"; install -d -o root -g root -m 0755 '${dir}'; install -o root -g ${AGENT_UID} -m 0710 "$work/${pin.file}" '${pin.path}'; rm -rf "$work"`,
		`LABEL ${TRIAL_IMAGE_LABEL}="${agent}@${pin.version}"`,
		"USER pi",
		"",
	].join("\n");
}

/** This release's own skills, `[{ name, files }]`, each name once: what the trial offers the agent. */
export function starterSkills({ root = fileURLToPath(new URL("../starters", import.meta.url)), fs = nodeFs } = {}) {
	const found = new Map();
	const files = (dir, at = "") => fs.readdirSync(join(dir, at), { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? files(dir, join(at, e.name)) : e.isFile() ? [[join(at, e.name), fs.readFileSync(join(dir, at, e.name), "utf8")]] : []));
	for (const starter of fs.readdirSync(root, { withFileTypes: true }).filter((e) => e.isDirectory())) {
		const skills = join(root, starter.name, "skills");
		if (!fs.existsSync(skills)) continue;
		for (const e of fs.readdirSync(skills, { withFileTypes: true })) if (e.isDirectory() && !found.has(e.name)) found.set(e.name, { name: e.name, files: Object.fromEntries(files(join(skills, e.name))) });
	}
	return [...found.values()];
}

const failed = (reason, detail = null) => Object.assign(new Error(reason), { reason, detail });
/** One child, bounded: `{ code, timedOut }`. `onLine` gets each line of its stdout, and `input` goes to its stdin. */
function child(spawnFn, bin, args, { input = null, timeoutMs, onLine = () => {}, onStart = () => {}, onError = null, env }) {
	return new Promise((resolve) => {
		let timedOut = false, size = 0;
		const proc = spawnFn(bin, args, { stdio: [input === null ? "ignore" : "pipe", "pipe", onError === null ? "ignore" : "pipe"], ...(env === undefined ? {} : { env }) });
		const timer = setTimeout(() => { timedOut = true; proc.kill("SIGKILL"); }, timeoutMs);
		proc.once("error", () => { clearTimeout(timer); resolve({ code: null, timedOut }); });
		proc.once("close", (code) => { clearTimeout(timer); resolve({ code, timedOut }); });
		createInterface({ input: proc.stdout }).on("line", (line) => { size += line.length; if (size <= OUTPUT_MAX) onLine(line); });
		if (onError !== null) createInterface({ input: proc.stderr }).on("line", onError);
		if (input !== null) { proc.stdin.on("error", () => {}); proc.stdin.end(input); }
		onStart(proc);
	});
}

/**
 * The image with the agent in it, of this machine's job image, `{ tag, short }`: the one that is there, or a new one. A trial, a sign-in and every job of that agent use the same (issue #1843). Throws as `runTrial` does.
 */
export async function agentImageReady({ agent, bin, image, spawnFn = nodeSpawn, env, fs = nodeFs, now = Date.now, say = () => {}, signal = null }) {
	const pin = TRIAL_AGENTS[agent], exec = makeDockerExec({ spawn: spawnFn, bin, env }), mark = randomBytes(4).toString("hex");
	// Asked before each step, since a stop that came before it was listened for is heard by nobody.
	const going = () => { if (signal?.aborted) throw failed("stopped"); };
	const inspect = async (ref) => {
		const got = await exec(["image", "inspect", "--format", "{{json .}}", ref]);
		going();
		if (got.code !== 0 && !/no such (image|object)|image not known|unable to inspect|no such object/i.test(got.stderr)) throw failed("runtime-away");
		try { return got.code === 0 ? JSON.parse(got.stdout) : null; } catch { return null; }
	};
	going();
	const base = await inspect(image);
	const id = /^(?:sha256:)?([a-f0-9]{64})$/.exec(base?.Id ?? "")?.[1];
	if (id === undefined) throw failed("image-missing");
	if (!String(base.Config?.Labels?.[CAPABILITIES_LABEL] ?? "").split(",").includes(AGENT_TRIAL_CAPABILITY)) throw failed("image-older");
	const short = id.slice(0, 12), took = () => Number(now()).toString(36), tag = `${TRIAL_REPOSITORY}:${agent}-${pin.version}-${short}`;
	if ((await inspect(tag))?.Config?.Labels?.[TRIAL_IMAGE_LABEL] !== `${agent}@${pin.version}`) {
		say(`Building its image: this machine's job image, with ${pin.label} ${pin.version} from ${pin.maker}. That takes a few minutes, once.`);
		// A builder reads FROM sha256:... as a registry's name, so the image that was looked at gets a tag of its own while it is built on.
		// An image with no name of its own would be gone with this one, so it then keeps it, by a name that says so.
		const named = [base.RepoTags, base.RepoDigests].some((names) => Array.isArray(names) && names.some((name) => !name.includes("<none>")));
		const pinned = named ? `${TRIAL_REPOSITORY}-base:${short}-${took()}-${mark}` : `${TRIAL_REPOSITORY}-base:kept-${short}`;
		const noRoom = () => failed("build-failed", "this machine has no folder for temporary files that can be written");
		let empty;
		try { empty = fs.mkdtempSync(join(tmpdir(), "pi-dispatch-trial-")); } catch { throw noRoom(); }
		try {
			if ((await exec(["tag", id, pinned])).code !== 0) throw failed("build-failed");
			going();
			const file = join(empty, "Dockerfile");
			try { fs.writeFileSync(file, trialDockerfile({ base: pinned, agent, pin })); } catch { throw noRoom(); }
			// Why a build failed is in what it printed, for whoever asked for it on a terminal.
			// Podman ends with a line of its own, which holds the whole step and not what went wrong in it.
			const printed = [], keep = (line) => { if (/\bError:/.test(line) && !/\bError: building at STEP/i.test(line)) printed.push(line.replace(/^.*?\bError:\s*/, "").slice(0, 200)); };
			const built = await child(spawnFn, bin, ["build", "--pull=false", "-t", tag, "-f", file, empty], { timeoutMs: TRIAL_BUILD_MS, env, onLine: keep, onError: keep, onStart: (p) => signal?.addEventListener("abort", () => p.kill("SIGTERM"), { once: true }) });
			going();
			if (built.code !== 0) throw failed("build-failed", printed.at(-1) ?? null);
		} finally {
			if (named) await exec(["image", "rm", pinned]);
			fs.rmSync(empty, { recursive: true, force: true });
		}
	}
	return { tag, short };
}

/**
 * Takes away what was left of `label` by a command that nobody ends any more: when each began is in its name, after `prefix`. One that was never started is nobody's after a minute: its command was stopped
 * while the runtime still made it.
 */
export async function endLeftovers(exec, { label, prefix, olderMs, now }) {
	for (const [only, ms] of [[[], olderMs + LEFTOVER_MS], [["--filter", "status=created"], NEVER_STARTED_MS]]) {
		const left = await exec(["ps", "-a", "--filter", `label=${HELPER_LABEL_KEY}=${label}`, ...only, "--format", "{{.Names}}"]);
		for (const one of left.code === 0 ? left.stdout.split("\n").map((l) => l.trim()) : []) {
			const at = Number.parseInt(new RegExp(`^${prefix}-([0-9a-z]{6,10})-[0-9a-f]{8}$`).exec(one)?.[1] ?? "", 36);
			if (Number.isSafeInteger(at) && now - at > ms) await exec(["rm", "-f", one]);
		}
	}
}

/**
 * The trial itself. `bin` is the runtime of this machine's jobs, `image` their image. `say` hears a line for a person at each step, `signal` ends it.
 * Resolves with the record; throws an error with a `reason` of `TRIAL_FAULTS`.
 */
export async function runTrial({ agent, bin, image, host, spawnFn = nodeSpawn, env, fs = nodeFs, now = Date.now, say = () => {}, signal = null, runMs = TRIAL_RUN_MS, skills = starterSkills({ fs }), wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms)) }) {
	const pin = TRIAL_AGENTS[agent], exec = makeDockerExec({ spawn: spawnFn, bin, env }), began = Number(now()), mark = randomBytes(4).toString("hex");
	// Asked before each step, since a stop that came before it was listened for is heard by nobody.
	const going = () => { if (signal?.aborted) throw failed("stopped"); };
	const { tag, short } = await agentImageReady({ agent, bin, image, spawnFn, env, fs, now, say, signal });
	say(`Trying ${pin.label} ${pin.version} on a stand-in model, without a network. It costs nothing.`);
	// When it starts is in its name, so one that nobody ends any more can be told from one at work. That is now, and not before a build that took a quarter of an hour.
	const started = Number(now()), name = `${TRIAL_REPOSITORY}-${started.toString(36)}-${mark}`;
	const gone = () => exec(["rm", "-f", name]);
	await endLeftovers(exec, { label: "agent-trial", prefix: TRIAL_REPOSITORY, olderMs: TRIAL_RUN_MS, now: started });
	// And the tag of a build whose command was killed: it would keep a job image of some gigabytes that nobody uses any more.
	const tags = await exec(["image", "ls", "--format", "{{.Repository}}:{{.Tag}}"]);
	for (const ref of tags.code === 0 ? tags.stdout.split("\n").map((l) => l.trim()) : []) {
		const at = Number.parseInt(new RegExp(`^(?:localhost/)?${TRIAL_REPOSITORY}-base:[0-9a-f]{12}-([0-9a-z]{6,10})-[0-9a-f]{8}$`).exec(ref)?.[1] ?? "", 36);
		if (Number.isSafeInteger(at) && started - at > TRIAL_BUILD_MS + LEFTOVER_MS) await exec(["image", "rm", ref]);
	}
	going();
	signal?.addEventListener("abort", () => void gone(), { once: true });
	let result = null, still = Promise.resolve(), holder = null;
	const args = [
		"run", "--rm", "-i", "--init", "--pull=never", "--name", name, "--label", `${HELPER_LABEL_KEY}=agent-trial`, "--network", "none", "--cap-drop", "ALL", "--security-opt", "no-new-privileges",
		"--memory", "4g", "--pids-limit", "1024", ...(NOTHING_OF_THIS_MACHINE[bin] ?? []), "--entrypoint", "/opt/pi-dispatch/runner-node", tag, "--disable-sigusr1", "/app/image/runner/agent-trial.mjs", agent, pin.version,
	];
	const ran = await child(spawnFn, bin, args, {
		input: JSON.stringify(skills), timeoutMs: runMs, env,
		// A stop that comes before there is a container has none to take away, so what would start it is ended too.
		onStart: (p) => signal?.addEventListener("abort", () => p.kill("SIGTERM"), { once: true }),
		onLine(line) {
			let said;
			try { said = JSON.parse(line); } catch { return; }
			const asked = holderAsked(said);
			if (asked !== null) holder ??= startHolder({ bin, name, agent, asked, signIn: TRIAL_SIGN_IN, spawnFn, env });
			else if (said?.pause === true) still = still.then(async () => { if ((await exec(["pause", name])).code === 0) { await wait(PAUSE_MS); await exec(["unpause", name]); } });
			else if (said?.trial) result = parseTrialResult(said.trial);
		},
	});
	await still;
	holder?.stop();
	// And again now that nothing starts it any more, and a moment later: the runtime may still have been making it.
	if (signal?.aborted) { await gone(); await wait(SETTLE_MS); await gone(); throw failed("stopped"); }
	if (ran.code !== 0) { await gone(); throw failed(ran.timedOut ? "run-timeout" : "run-failed"); }
	// Every probe starts the agent, so where not one could tell anything it never came. The runtime said why, to nobody.
	if (result !== null && Object.values(result.probes).every(({ ok }) => ok === null)) throw failed("agent-user");
	if (result === null || result.agent !== agent || result.version !== pin.version) throw failed("no-result");
	// The images of an earlier job image or version are this trial's own, by a label nothing else writes, and nothing starts them again.
	const older = await exec(["image", "ls", "--filter", `label=${TRIAL_IMAGE_LABEL}`, "--format", "{{.Repository}}:{{.Tag}}"]);
	for (const ref of older.code === 0 ? older.stdout.split("\n").map((l) => l.trim()) : []) if (ref !== tag && ref.replace(/^localhost\//, "").startsWith(`${TRIAL_REPOSITORY}:${agent}-`) && !ref.endsWith(tag)) await exec(["image", "rm", ref]);
	return parseTrialRecord({ ...result, host, at: Number(now()), ms: Math.max(0, Number(now()) - began), image: short });
}

const MARK = Object.freeze({ enforced: "yes", asserted: "yes, by itself", absent: "no" });
/** A record as a person reads it on a terminal. */
export function trialText(record) {
	const pin = TRIAL_AGENTS[record.agent], row = trialRow(record), lines = [`${pin.label} ${record.version}, tried on ${record.host}:`, ""];
	for (const [name, { word, words }] of Object.entries(row)) lines.push(`  ${`${MARK[word] ?? "not tried"}:`.padEnd(16)}${GUARANTEES[name].can}${words === null ? "" : `\n${" ".repeat(18)}${words}`}`);
	lines.push("", "Before any job may run with it:");
	for (const { ok, words } of trialSafety(record)) lines.push(`  ${ok === true ? "ok  " : ok === false ? "NO  " : "?   "}${words}${ok === null ? " is not known" : ""}.`);
	return `${lines.join("\n")}\n\n${trialProven(record)
		? `It passed, so jobs on this machine can run with it: sign in to it for this machine in the console, on Connections, Subscriptions, and give it models on Models. "pi-dispatch agent sign-in ${record.agent}" does the same here. Until then pi runs them all.`
		: "It did not pass, so no job on this machine runs with it. Every automation goes on with pi."}\n`;
}

/** How long a sign-in that nobody waits for any more has to take its container away. */
const LEFT_MS = 10_000;
/** The command. `open` gives a connection to Valkey, `config` what this deployment's worker reads: its name, its image and its runtimes. */
export async function runAgent(args, { config, open, settings = null, signIn = null, write = (s) => process.stdout.write(s), writeErr = (s) => process.stderr.write(s), trial = runTrial, env, on = (name, fn) => process.on(name, fn), off = (name, fn) => process.off(name, fn), input = process.stdin, exitProcess = (code) => process.exit(code) } = {}) {
	const [verb, agent, ...more] = args, frames = verb === "sign-in" && more.length === 3 && more[0] === "--frames" && more[1] === "--expect";
	if (!["try", "sign-in", "sign-out"].includes(verb) || !TRIAL_AGENT_NAMES.includes(agent) || (more.length > 0 && !frames)) {
		writeErr(`usage: pi-dispatch agent <try|sign-in|sign-out> <${TRIAL_AGENT_NAMES.join("|")}>\n`);
		return 2;
	}
	// Whoever stops this command, or the worker that started it, gets the container taken away too: it is no child of this process.
	const stopped = new AbortController(), stop = () => stopped.abort();
	for (const name of ["SIGTERM", "SIGINT", "SIGHUP"]) on(name, stop);
	if (verb !== "try") {
		const { signInAgent, signInCode, signInFault, signOutAgent } = signIn ?? (await import("./agent-sign-in.mjs"));
		// The console's button (issue #1870): stdout has the frames and nothing else, and who started it going away ends it, as of every other sign-in (`auth-cli.mjs`).
		const send = (frame) => write(`${JSON.stringify(frame)}\n`);
		let settled = false;
		const { authSelectAnswer } = frames ? await import("./auth-cli.mjs") : {};
		const answers = frames ? lineAnswers(input, { onCancel: stop, onEnd: () => { if (settled) return; stop(); setTimeout(() => exitProcess(1), LEFT_MS).unref(); } }) : null;
		try {
			const mine = settings();
			if (verb === "sign-out") { signOutAgent(agent, { config: mine, write }); return 0; }
			const { bin } = config();
			if (bin === null) throw failed("no-runtime");
			await signInAgent(agent, { config: mine, bin, write: frames ? () => {} : write, env, signal: stopped.signal, ...(frames ? { place: more[2], interaction: framesInteraction({ send, answers, select: authSelectAnswer }), timeoutMs: HOST_LIMITS.agentLoginBoundMs - LEFT_MS } : {}) });
			if (frames) send({ t: "done", state: "connected" });
			return 0;
		} catch (error) {
			if (frames) send({ t: "failed", code: error?.reason === "no-runtime" ? "agent-auth-no-runtime" : signInCode(error) });
			writeErr(`${error?.piDispatchConfig === true ? `error: ${error.message}` : signInFault(error)}\n`);
			return 1;
		} finally {
			settled = true;
			answers?.close();
			for (const name of ["SIGTERM", "SIGINT", "SIGHUP"]) off(name, stop);
		}
	}
	try {
		const { host, image, bin } = config();
		if (bin === null) throw failed("no-runtime");
		const record = await trial({ agent, host, image, bin, env, signal: stopped.signal, say: (line) => write(`${line}\n`) });
		const redis = open();
		try { await publishTrial(redis, record); } finally { await redis.quit?.().catch(() => {}); }
		write(`\n${trialText(record)}`);
		return 0;
	} catch (error) {
		writeErr(`${TRIAL_FAULTS[error?.reason] ?? "The trial could not be kept: Valkey did not answer, or this deployment's settings could not be read."}${error?.reason !== undefined && typeof error.detail === "string" ? ` It said: ${error.detail}.` : ""}\n`);
		// A child of the worker says why by its exit code alone, for its output is read by nobody.
		return error?.reason === undefined ? 1 : 10 + Object.keys(TRIAL_FAULTS).indexOf(error.reason);
	} finally {
		for (const name of ["SIGTERM", "SIGINT", "SIGHUP"]) off(name, stop);
	}
}
/** What the command reads of this deployment, by the rule every such command keeps (`cliDeploymentEnv`): `{ config, open, settings }`, `settings` the whole of it for a sign-in, which has to know the folders jobs can read. */
export function agentTrialParts({ env, cwd = process.cwd() }) {
	const settled = (more = []) => {
		const got = cliDeploymentEnv(env, ["PI_WORKER_NAME", "PI_JOB_IMAGE", "PI_BACKENDS", "VALKEY_URL", ...more], { cwd });
		if (got.problem) throw new Error(got.problem);
		return got.env;
	};
	return {
		config() {
			const mine = settled(), venues = parseBackendList(mine.PI_BACKENDS);
			return { host: workerName(mine), image: jobImageFrom(mine), bin: venues.includes("local") ? "docker" : venues.includes("podman") ? "podman" : null };
		},
		open: () => makeRedisClient(settled().VALKEY_URL || DEFAULT_VALKEY_URL),
		settings: () => loadConfig(settled(["PI_AUTH_STORE_DIR", "PI_SETTINGS_FILE", "PI_GLOBAL_PI_DIR", "PI_JOBS_DIR", "PI_SANDBOX_DIR"])),
	};
}

/**
 * The same trial, asked of a machine (`agent-try`, INT-HOST-REQUESTS): the worker's own child, one at a time and bounded, its end in the next plan's `last`. What the
 * trial saw is the record's to say, so this carries no more than how it ended.
 */
export function makeAgentTry({ host, runtimes = [], cliPath, spawner, now = Date.now, log = () => {} }) {
	let last = null;
	const no = (reason) => ({ state: "refused", reason });
	const look = ({ agent }) => {
		if (runtimes.length === 0) return no("venue-unknown");
		const version = TRIAL_AGENTS[agent].version;
		return { plan: { agent, version, running: spawner.isRunning() === true, boundSec: TRIAL_MS / 1000, last }, digest: createHash("sha256").update(JSON.stringify({ op: "agent-try", host, agent, version })).digest("hex") };
	};
	return {
		async plan(input) {
			const got = look(input);
			if (got.state) return got;
			return got.plan.running ? { state: "unchanged", reason: "running", plan: got.plan } : { state: "planned", reason: "ready", digest: got.digest, plan: got.plan };
		},
		async apply(input, expected) {
			const got = look(input);
			if (got.state) return got;
			if (got.digest !== expected) return no("plan-stale");
			if (got.plan.running) return { state: "unchanged", reason: "running" };
			void Promise.resolve(spawner.runOnce({ argv: [cliPath, "agent", "try", input.agent], timeoutMs: TRIAL_MS, onEnd: (end) => {
				const state = end.closed ? "unknown" : end.code === 0 ? "applied" : "refused";
				last = { at: Number(now()), agent: input.agent, state, reason: state === "applied" ? null : end.closed ? "worker-stopping" : end.timedOut ? "run-timeout" : trialReasonOf(end.code) ?? "process-failed" };
				log("agent_trial_ended", { agent: input.agent, state, reason: last.reason });
			} })).catch(() => {});
			return spawner.isRunning() ? { state: "applied", reason: "ready", effects: ["start-agent-trial"] } : no("process-failed");
		},
	};
}

/** The reason behind an exit code of `pi-dispatch agent try`, or null. */
export const trialReasonOf = (code) => Object.keys(TRIAL_FAULTS)[code - 10] ?? null;
