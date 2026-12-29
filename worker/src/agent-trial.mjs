/**
 * `pi-dispatch agent try <agent>` (issue #1320, `REQ-AGENT-TRIAL`, `DES-AGENT-TRIAL`): the trial of an agent that is not pi, on this machine, for a person who asked for it.
 *
 *   1. THE IMAGE. Built here, from the job image this machine's jobs run, with the agent's program at its exact address and checksum. It is never published and never
 *      pulled: the program is its maker's, and what is tried is this machine's own job image with it.
 *   2. THE RUN. One container without a network, a volume, a variable of this deployment, a token or a login. The model is a stand-in inside it. So a trial costs nothing,
 *      because there is nothing it could reach. The skills go in on stdin: this release's own starters.
 *   3. THE RECORD. What each probe saw, in Valkey, one line for each machine (`agent-trial-record.mjs`). It makes no job run with that agent: `run.agent` takes pi alone.
 *
 * It takes no part of what jobs do: nothing here starts, stops or holds one.
 */
import { spawn as nodeSpawn } from "node:child_process";
import { createHash } from "node:crypto";
import * as nodeFs from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createInterface } from "node:readline";
import { fileURLToPath } from "node:url";
import { parseBackendList } from "./backends.mjs";
import { jobImageFrom, workerName } from "./config.mjs";
import { makeRedisClient } from "./connection.mjs";
import { HELPER_LABEL_KEY } from "./cpu-reserve.mjs";
import { makeDockerExec } from "./disk-docker.mjs";
import { CAPABILITIES_LABEL } from "./image-preflight.mjs";
import { cliDeploymentEnv } from "./service-env.mjs";
import { DEFAULT_VALKEY_URL } from "./valkey-endpoint.mjs";
import { GUARANTEES } from "./agents.mjs";
import { TRIAL_AGENTS, TRIAL_AGENT_NAMES, parseTrialRecord, parseTrialResult, publishTrial, trialRow, trialSafety } from "./agent-trial-record.mjs";

/** What the job image has to declare: its runner carries the trial. */
export const AGENT_TRIAL_CAPABILITY = "agentTrial";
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

/** The steps that build the image. Every value is this file's or the table's own; `base` is a tag this run made. */
/**
 * What fetches the program while the image is built, in Node since a job image has nothing else that can: over https alone, whole in memory and held to its
 * checksum before a byte of it is written. Its arguments are the file to write, then `<architecture> <url> <sha512>` for each.
 */
const FETCH = [
	'const { createHash } = await import("node:crypto"), { writeFileSync } = await import("node:fs");',
	"const [to, ...rows] = process.argv.slice(1), at = rows.indexOf(process.arch === \"x64\" ? \"amd64\" : process.arch);",
	'if (at < 0) throw new Error("the agent has no program for this kind of machine");',
	"const res = await fetch(rows[at + 1], { signal: AbortSignal.timeout(600000) });",
	'if (!res.ok || !res.url.startsWith("https://")) throw new Error("its maker answered " + res.status);',
	"const body = Buffer.from(await res.arrayBuffer());",
	'if (createHash("sha512").update(body).digest("hex") !== rows[at + 2]) throw new Error("what came is not the version pi-dispatch knows: its checksum differs");',
	"writeFileSync(to, body);",
].join(" ");

/** The build of one agent's trial image on `base`. The program can be run and not read by the job's user, so what that user runs can't read its memory either (`DES-DISPATCH-TOOLS-MCP`). */
export function trialDockerfile({ base, agent, pin }) {
	const dir = pin.path.slice(0, pin.path.lastIndexOf("/")), rows = Object.entries(pin.archives).map(([arch, { url, sha512 }]) => `${arch} '${url}' ${sha512}`).join(" ");
	return [
		`FROM ${base}`,
		"USER root",
		`RUN set -eu; work=$(mktemp -d); node --input-type=module -e '${FETCH}' "$work/a.tar.gz" ${rows}; tar -xzf "$work/a.tar.gz" -C "$work" --no-same-owner '${pin.file}'; test -f "$work/${pin.file}" -a ! -L "$work/${pin.file}"; install -d -o root -g root -m 0755 '${dir}'; install -o root -g root -m 0711 "$work/${pin.file}" '${pin.path}'; rm -rf "$work"`,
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
/** Why a trial ended without a result, in a person's words. */
export const TRIAL_FAULTS = Object.freeze({
	"no-runtime": "This machine runs its jobs without Docker or Podman, and a trial needs one of them.",
	"image-missing": "The job image is not on this machine yet. Run pi-dispatch up, then try again.",
	"image-older": "The job image is from before pi-dispatch could try an agent. Take the one of this release first.",
	"build-failed": "The image for the trial could not be built. It needs the internet once, to fetch the agent from its maker, and about 1 GB of room.",
	"run-failed": "The trial did not finish. Nothing was changed.",
	"run-timeout": "The trial took too long and was stopped. Nothing was changed.",
	"no-result": "The trial ended without a result this release can read. Nothing was changed.",
});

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
 * The trial itself. `bin` is the runtime of this machine's jobs, `image` their image. `say` hears a line for a person at each step, `signal` ends it.
 * Resolves with the record; throws an error with a `reason` of `TRIAL_FAULTS`.
 */
export async function runTrial({ agent, bin, image, host, spawnFn = nodeSpawn, env, fs = nodeFs, now = Date.now, pid = process.pid, say = () => {}, signal = null, skills = starterSkills({ fs }), wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms)) }) {
	const pin = TRIAL_AGENTS[agent], exec = makeDockerExec({ spawn: spawnFn, bin, env }), began = Number(now());
	const inspect = async (ref) => {
		const got = await exec(["image", "inspect", "--format", "{{json .}}", ref]);
		try { return got.code === 0 ? JSON.parse(got.stdout) : null; } catch { return null; }
	};
	const base = await inspect(image);
	const id = /^(?:sha256:)?([a-f0-9]{64})$/.exec(base?.Id ?? "")?.[1];
	if (id === undefined) throw failed("image-missing");
	if (!String(base.Config?.Labels?.[CAPABILITIES_LABEL] ?? "").split(",").includes(AGENT_TRIAL_CAPABILITY)) throw failed("image-older");
	const short = id.slice(0, 12), tag = `${TRIAL_REPOSITORY}:${agent}-${pin.version}-${short}`;
	if ((await inspect(tag))?.Config?.Labels?.[TRIAL_IMAGE_LABEL] !== `${agent}@${pin.version}`) {
		say(`Building the image for the trial: this machine's job image, with ${pin.label} ${pin.version} from ${pin.maker}. That takes a few minutes, once.`);
		// A builder reads FROM sha256:... as a registry's name, so the image that was looked at gets a tag of its own while it is built on.
		const pinned = `${TRIAL_REPOSITORY}-base:${short}-${pid}`, empty = fs.mkdtempSync(join(tmpdir(), "pi-dispatch-trial-"));
		if ((await exec(["tag", id, pinned])).code !== 0) throw failed("build-failed");
		try {
			const file = join(empty, "Dockerfile");
			fs.writeFileSync(file, trialDockerfile({ base: pinned, agent, pin }));
			// Why a build failed is in what it printed, for whoever asked for it on a terminal.
			const printed = [], keep = (line) => { if (/\bError:/.test(line)) printed.push(line.replace(/^.*?\bError:\s*/, "").slice(0, 200)); };
			const built = await child(spawnFn, bin, ["build", "--pull=false", "-t", tag, "-f", file, empty], { timeoutMs: TRIAL_BUILD_MS, env, onLine: keep, onError: keep, onStart: (p) => signal?.addEventListener("abort", () => p.kill("SIGTERM"), { once: true }) });
			if (built.code !== 0) throw failed("build-failed", printed.at(-1) ?? null);
		} finally {
			await exec(["image", "rm", pinned]);
			fs.rmSync(empty, { recursive: true, force: true });
		}
	}
	say(`Trying ${pin.label} ${pin.version} on a stand-in model, without a network. It costs nothing.`);
	const name = `${TRIAL_REPOSITORY}-${pid}`;
	const gone = () => exec(["rm", "-f", name]);
	signal?.addEventListener("abort", () => void gone(), { once: true });
	let result = null, still = Promise.resolve();
	const args = [
		"run", "--rm", "-i", "--init", "--pull=never", "--name", name, "--label", `${HELPER_LABEL_KEY}=agent-trial`, "--network", "none", "--cap-drop", "ALL", "--security-opt", "no-new-privileges",
		"--memory", "4g", "--pids-limit", "1024", "--entrypoint", "/opt/pi-dispatch/runner-node", tag, "--disable-sigusr1", "/app/image/runner/agent-trial.mjs", agent, pin.version,
	];
	const ran = await child(spawnFn, bin, args, {
		input: JSON.stringify(skills), timeoutMs: TRIAL_RUN_MS, env,
		onLine(line) {
			let said;
			try { said = JSON.parse(line); } catch { return; }
			if (said?.pause === true) still = still.then(async () => { if ((await exec(["pause", name])).code === 0) { await wait(PAUSE_MS); await exec(["unpause", name]); } });
			else if (said?.trial) result = parseTrialResult(said.trial);
		},
	});
	await still;
	if (ran.code !== 0) { await gone(); throw failed(ran.timedOut ? "run-timeout" : "run-failed"); }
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
	for (const { ok, words } of trialSafety(record)) lines.push(`  ${ok === true ? "ok  " : ok === false ? "NO  " : "?   "}${words ?? "Not known"}.`);
	return `${lines.join("\n")}\n\nNo job runs with it. Every automation goes on with pi.\n`;
}

/** The command. `open` gives a connection to Valkey, `config` what this deployment's worker reads: its name, its image and its runtimes. */
export async function runAgent(args, { config, open, write = (s) => process.stdout.write(s), writeErr = (s) => process.stderr.write(s), trial = runTrial, env, on = (name, fn) => process.once(name, fn), off = (name, fn) => process.off(name, fn) } = {}) {
	const [verb, agent, ...more] = args;
	if (verb !== "try" || !TRIAL_AGENT_NAMES.includes(agent) || more.length > 0) {
		writeErr(`usage: pi-dispatch agent try <${TRIAL_AGENT_NAMES.join("|")}>\n`);
		return 2;
	}
	// Whoever stops this command, or the worker that started it, gets the container taken away too: it is no child of this process.
	const stopped = new AbortController(), stop = () => stopped.abort();
	for (const name of ["SIGTERM", "SIGINT"]) on(name, stop);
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
		for (const name of ["SIGTERM", "SIGINT"]) off(name, stop);
	}
}
/** What the command reads of this deployment, by the rule every such command keeps (`cliDeploymentEnv`): `{ config, open }`. */
export function agentTrialParts({ env, cwd = process.cwd() }) {
	const settled = () => {
		const got = cliDeploymentEnv(env, ["PI_WORKER_NAME", "PI_JOB_IMAGE", "PI_BACKENDS", "VALKEY_URL"], { cwd });
		if (got.problem) throw new Error(got.problem);
		return got.env;
	};
	return {
		config() {
			const mine = settled(), venues = parseBackendList(mine.PI_BACKENDS);
			return { host: workerName(mine), image: jobImageFrom(mine), bin: venues.includes("local") ? "docker" : venues.includes("podman") ? "podman" : null };
		},
		open: () => makeRedisClient(settled().VALKEY_URL || DEFAULT_VALKEY_URL),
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
