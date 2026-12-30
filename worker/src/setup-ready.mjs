/**
 * `pi-dispatch setup ready` (issue #1762, `REQ-BROWSER-FIRST-RUN-SETUP`): what is left of a new machine once `up --console` has its one yes
 * and the page is open: the network proxy, the worker and the box that jobs run in. The console starts it as a child, so nobody waits in
 * the terminal for a download of a gigabyte, and closing that terminal stops nothing.
 *
 * THE YES IS A FILE of the deployment (`setup-ready.json`, 0600), written by `up --console` alone and only for a deployment that was not
 * there before. Without it this refuses: starting a worker on a deployment in use can take the jobs that wait there, and that stays a
 * person's own press (`setup-worker-install`). The same file says how each part stands, for the page to read.
 *
 * EVERY STEP IS ONE THAT EXISTS. The queue, the proxy and the image are the ordinary `up --yes`, which starts what is missing and leaves what
 * is there, and the worker is the setup host's own install. So a second run after a failure does what is left, and Try again is this same
 * command. The proxy and the worker go first and the image last: they take seconds and it takes minutes.
 */
import { spawn as nodeSpawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import * as nodeFs from "node:fs";
import { join } from "node:path";
import { venuesOf } from "./backends.mjs";
import { DEFAULT_EGRESS_PROXY, egressArmed, egressProxyName } from "./egress.mjs";
import { acquireSetupLock, setupDeploymentIdentity } from "./setup-lock.mjs";
import { deploymentVenueEnv } from "./deployment-venue.mjs";
import { makeRedactor } from "./redact-secrets.mjs";
import { SAW_MAX, SETUP_READY_FILE, SETUP_READY_PARTS, readSetupReady, setupReadyDone } from "./setup-files.mjs";

export * from "./setup-files.mjs";
/** How long a run that writes nothing down is still taken to be at work: a layer of the image can take minutes. */
const RUNS_MS = 10 * 60_000;
const pidAlive = (pid) => { try { process.kill(pid, 0); return true; } catch (error) { return error?.code === "EPERM"; } };

export function writeSetupReady(dir, doc, { fs = nodeFs, random = randomBytes } = {}) {
	const path = join(dir, SETUP_READY_FILE), tmp = `${path}.${random(4).toString("hex")}.tmp`;
	fs.writeFileSync(tmp, `${JSON.stringify(doc)}\n`, { mode: 0o600, flag: "wx" });
	fs.renameSync(tmp, path);
}
/** The yes of `up --console`, as it hands the machine over: its queue runs where it answered (`queue`), the rest is to do. */
export const newSetupReady = ({ at, by, engine = "docker", queue = true }) => ({ v: 1, yes: { at, by }, at, pid: null, engine, parts: { queue: { state: queue ? "ready" : "to-do" }, proxy: { state: "to-do" }, worker: { state: "to-do" }, image: { state: "to-do" } }, saw: "" });

/** How far a pull is, from what docker and podman print of one with no terminal: a line for each layer that starts and one for each that is there. */
export function makePullCount() {
	const seen = new Set(), done = new Set();
	return (text) => {
		for (const [, id, word] of String(text).matchAll(/^\s*([0-9a-f]{12}): (Pulling fs layer|Waiting|Downloading|Verifying Checksum|Download complete|Extracting|Pull complete|Already exists)/gm)) {
			seen.add(id);
			if (word === "Pull complete" || word === "Already exists") done.add(id);
		}
		// Podman says "Copying blob <id>" and "Copying blob <id> done", with no count of what comes.
		for (const [, id, end] of String(text).matchAll(/^\s*Copying blob ([0-9a-f]{12})\S*( done| skipped)?/gm)) { seen.add(id); if (end) done.add(id); }
		return seen.size === 0 ? null : { done: done.size, of: seen.size };
	};
}

const QUEUE_SAYS = Object.freeze({
	unreachable: "the queue (Valkey) does not answer where this deployment expects it",
	wrongpass: "the Valkey that answers there does not take this deployment's password, so it is not this one's",
	open: "the Valkey that answers there asks nobody for a password, and this deployment has one, so it is not this one's",
	noauth: "the Valkey that answers there asks for a password this deployment does not have",
});
const inUrl = (url) => { try { return new URL(url).password !== ""; } catch { return false; } };
/** Whether this deployment's queue answers a client of this deployment: `ok`, or why not. */
export async function queueAnswersHere(dir, { env = process.env, fs = nodeFs, authState = null } = {}) {
	const valkeyAuthState = authState ?? (await import("./connection.mjs")).valkeyAuthState;
	const { DEFAULT_VALKEY_URL, valkeyClientContext } = await import("./valkey-endpoint.mjs");
	const context = valkeyClientContext({ env, cwd: dir, fs });
	// A container answers a moment after it was started.
	for (let turn = 0; ; turn++) {
		const url = env.VALKEY_URL || context.url?.file || DEFAULT_VALKEY_URL, { state } = await valkeyAuthState(url, { context });
		// One without a password takes any that is sent, and is another deployment's or nobody's.
		if (state === "ok" && (inUrl(url) || Object.values(context.password ?? {}).some((v) => typeof v === "string" && v !== "")) && (await valkeyAuthState(url, { context, withoutPassword: true })).state === "ok") return "open";
		if (state !== "unreachable" || turn === 4) return state;
		await new Promise((done) => setTimeout(done, 1_000));
	}
}

/** One short command, its answer alone: true for exit 0 with `want` in what it printed. */
const makeAsk = (spawn, timeoutMs) => (bin, args, want = null) => new Promise((done) => {
	let out = "", child;
	try { child = spawn(bin, args, { stdio: ["ignore", "pipe", "ignore"], timeout: timeoutMs, killSignal: "SIGKILL" }); } catch { return done(false); }
	child.stdout?.on("data", (chunk) => { if (out.length < 65_536) out += chunk; });
	child.on("error", () => done(false));
	child.on("close", (code) => done(code === 0 && (want === null || out.includes(want))));
});

/**
 * Do what is left, writing each step down as it goes. Resolves to an exit code: 0 all ready, 1 something failed (the file says what), 2
 * refused (no yes here, or another one is at it).
 */
export async function runSetupReady({ cwd = process.cwd(), env = process.env, fs = nodeFs, uid = process.geteuid?.(), platform = process.platform, now = Date.now, pid = process.pid, spawn = nodeSpawn, out = () => {}, queueAnswers = null, ensureFiles = null, runUp = null, setupHost = null, jobImage = null, askMs = 15_000, random = randomBytes, alive = pidAlive } = {}) {
	const dir = setupDeploymentIdentity(cwd, { fs, uid })?.path ?? null;
	const first = dir === null ? null : readSetupReady(dir, { fs, uid });
	if (first === null) { out("setup ready: this deployment has no yes from `pi-dispatch up --console` to go on with; run that, or start each service from Set up.\n"); return 2; }
	if (setupReadyDone(first)) return 0;
	// One at a time: another that still says something is at it. A pid alone could be anybody's after a restart of the machine.
	if (first.pid !== null && first.pid !== pid && now() - first.at < RUNS_MS && alive(first.pid)) return 2;
	const redact = makeRedactor({ values: Object.entries(env).filter(([key, value]) => /KEY|TOKEN|SECRET|PASSWORD/.test(key) && typeof value === "string" && value.length >= 8).map(([, value]) => value) });
	let doc = { ...first, pid, saw: "" };
	const save = () => { doc.at = now(); try { writeSetupReady(dir, doc, { fs, random }); } catch { /* The next one writes it; the work itself goes on. */ } };
	const set = (name, part) => { doc = { ...doc, parts: { ...doc.parts, [name]: part } }; save(); };
	const say = (text) => { out(text); doc.saw = redact(`${doc.saw}${text}`).slice(-SAW_MAX); };
	const venue = deploymentVenueEnv({ env, fs, envPath: join(dir, ".env"), platform, command: "up" });
	const venues = venue.error ? { localUsed: true, podmanUsed: false } : venuesOf(venue.env), settings = venue.env ?? env;
	const bin = venues.localUsed ? "docker" : "podman", ask = makeAsk(spawn, askMs);
	doc.engine = bin;
	const left = () => SETUP_READY_PARTS.filter((name) => doc.parts[name].state !== "ready");
	const stop = (name, reason) => { set(name, { state: "failed", reason }); doc.pid = null; save(); return 1; };
	for (const name of left()) doc.parts[name] = { state: "to-do" };
	save();
	if (!(await ask(bin, ["version"]))) { say(`${bin} version did not answer\n`); return stop(left()[0], "engine"); }
	const up = runUp ?? (await import("./up.mjs")).runUp;
	/** The ordinary `up`, answered yes, with some of it left out. `hear` is told what it prints. */
	const pass = async (later, hear = () => {}) => {
		try { return await up(["--yes"], { env, cwd: dir, later, skipNextSteps: true, prompt: async () => "", out: (text) => { say(text); hear(text); } }); }
		catch (error) { say(`${error?.message ?? error}\n`); return 1; }
	};
	if (left().includes("queue") || left().includes("proxy")) {
		const name = egressProxyName(settings), wants = !venue.error && egressArmed(settings);
		set("proxy", { state: "working" });
		// Asked of the queue itself: `up` leaves that to doctor, which is not run here, and answers 0 over a Valkey that did not start.
		if ((await pass(["image", "doctor"])) !== 0) return stop("queue", "queue");
		const said = await (queueAnswers ?? queueAnswersHere)(dir, { env, fs });
		if (said !== "ok") { say(`${QUEUE_SAYS[said] ?? QUEUE_SAYS.unreachable}\n`); return stop("queue", "queue"); }
		set("queue", { state: "ready" });
		if (wants && !(await ask(bin, ["inspect", "--format={{.State.Status}}", name ?? DEFAULT_EGRESS_PROXY], "running"))) return stop("proxy", "proxy");
		set("proxy", { state: "ready" });
	}
	if (left().includes("worker")) {
		set("worker", { state: "working" });
		// A worker reads where its logins are when it starts, so the file is there before it does, and a first sign-in asks for no restart.
		try { await (ensureFiles ?? (await import("./setup-login.mjs")).ensureLoginFilesLocked)(dir, { fs, uid }); } catch (error) { say(`the settings for logins were not written (${error?.loginCode ?? error?.code ?? "error"})\n`); return stop("worker", error?.loginCode === "auth-setup-busy" ? "busy" : "worker"); }
		const host = setupHost ?? (await import("./setup-host.mjs")).runSetupHost;
		const request = (phase, more = {}) => host({ version: 1, id: random(16).toString("hex"), operation: "setup-worker-install", phase, ...more }, { env, cwd: dir, fs, platform, uid });
		const plan = await request("plan");
		// One that is there already was installed by a run that was cut short, or by a person since: it is started, not written again.
		const done = plan.state === "planned" ? await request("apply", { expected: plan.plan.digest }) : plan.reason === "service-exists" ? await startWorker(host, { env, cwd: dir, fs, platform, uid, random }) : plan;
		if (!["applied", "unchanged"].includes(done.state)) { say(`the worker's service: ${done.reason}\n`); return stop("worker", done.reason === "setup-busy" ? "busy" : "worker"); }
		set("worker", { state: "ready" });
	}
	if (left().includes("image")) {
		const count = makePullCount();
		let last = "";
		set("image", { state: "working" });
		// Without doctor: before there is a sign-in it can only say that a key is missing. The worker runs it by itself, and a sign-in asks for it.
		await pass(["doctor"], (text) => {
			const at = count(text), line = JSON.stringify(at);
			if (at !== null && line !== last) { last = line; set("image", { state: "working", ...at }); }
		});
		const image = jobImage ?? (await import("./up.mjs")).deploymentJobImage({ env, fs, envPath: join(dir, ".env"), platform });
		if (image.skip || !(await ask(bin, ["image", "inspect", "--format={{.Id}}", image.image]))) return stop("image", "image");
		set("image", { state: "ready" });
	}
	doc.pid = null; doc.saw = ""; save();
	return 0;
}
async function startWorker(host, { env, cwd, fs, platform, uid, random }) {
	const request = (phase, more = {}) => host({ version: 1, id: random(16).toString("hex"), operation: "setup-worker-start", phase, ...more }, { env, cwd, fs, platform, uid });
	const plan = await request("plan");
	return plan.state === "planned" ? request("apply", { expected: plan.plan.digest }) : plan;
}
