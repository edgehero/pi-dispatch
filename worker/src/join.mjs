/**
 * `pi-dispatch join <address> <code>` (issue #1762, `INT-JOIN-CODE`): this machine becomes one of a fleet, with the one line of Add a machine.
 * `install.sh` runs it in the folder it just made; by hand it does the same in an empty one.
 *
 * WHAT CAN FAIL WITHOUT THE CODE IS ASKED FIRST: Docker or Podman, the folder, and whether the other machine answers. A code works once, so a
 * machine without Docker must not use it up.
 *
 * IT LEAVES NOTHING BEHIND when it does not get to the end: the services, the containers and networks and the files it made go again, and nothing
 * that stood there before. What it cannot take away it names, and an image it fetched stays, named too, so a next try need not fetch it again.
 *
 * NO SECRET IS SAID. The password goes from the box into `.env` (0600) and nowhere else: what `up` prints goes through a redactor that knows it.
 */
import { spawn as nodeSpawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import * as nodeFs from "node:fs";
import { homedir, hostname as osHostname } from "node:os";
import { join } from "node:path";
import { parseEnv } from "node:util";
import { dropImageClaims } from "./disk-docker.mjs";
import { deploymentOf } from "./disk-keeping.mjs";
import { DEFAULT_EGRESS_PROXY } from "./egress.mjs";
import { setEnvKey } from "./env-file.mjs";
import { CGROUP_PARENT } from "./job-size.mjs";
import { joinCodeOf, openJoinBox } from "./join-code.mjs";
import { JOIN_ENV_KEYS, JOIN_FILES, JOIN_SETTINGS_KEYS } from "./join-parts.mjs";
import { ALL_QUADLET_FILES, quadletDir } from "./podman-stack.mjs";
import { makeRedactor } from "./redact-secrets.mjs";
import { JOINED_PREFIX, LEFT_AGAIN, MACHINE_USER_RE } from "./valkey-machines.mjs";

export { JOIN_ENV_KEYS, JOIN_FILES, JOIN_SETTINGS_KEYS };

/** Why it did not join: a closed list, with the one sentence for each. `{at}` is the address, `{engine}` Docker or Podman. */
export const JOIN_REFUSALS = Object.freeze({
	usage: "Copy the whole line from Add a machine: it ends with an address and a code of twelve signs.",
	engine: "Neither Docker nor Podman answers here. Start one of them, then run the line again.",
	lists: "{engine} answers, and did not say which containers it has. Look at it, then run the line again.",
	folder: "There is a pi-dispatch or a file of its name in this folder already. Take that away first, or use an empty folder.",
	runs: "pi-dispatch runs on this machine already. Take that away first, with pi-dispatch service uninstall in its folder.",
	unreachable: "{at} does not answer. Look if this machine is on the same network, and if a firewall is between them.",
	code: "This code does not work: it was used, it is more than an hour old, or it is not the whole code. Make a new line on the page.",
	settings: "What came with the code could not be read by this release. Make a new line on the page.",
	name: "Every name this machine could take is in use. Run the line again with --name and a name of your own.",
	up: "The network proxy or the box that jobs run in did not come up here.",
	service: "The service that keeps pi-dispatch running could not be installed here.",
	stops: "pi-dispatch was installed here, and it does not stay running.",
	beat: "pi-dispatch runs here, and it did not report to {at} within two minutes.",
	stopped: "It was stopped.",
});

/** The address a person copied: `10.0.0.5`, `10.0.0.5:6399`, `10.0.0.5:6399/2`, or a whole `rediss://` one. Null for anything else, or one with a password in it. */
export function joinAddressOf(text) {
	const said = String(text ?? "").trim();
	if (said === "" || said.startsWith("-") || said.length > 300 || /[\s\u0000-\u001f]/.test(said)) return null;
	let url;
	try { url = new URL(/^[a-z]+:\/\//i.test(said) ? said : `redis://${said}`); } catch { return null; }
	if (!["redis:", "rediss:", "valkey:", "valkeys:"].includes(url.protocol) || url.hostname === "" || url.username || url.password || url.search || url.hash) return null;
	const db = /^\/?$/.test(url.pathname) ? null : /^\/([0-9]{1,4})$/.exec(url.pathname)?.[1];
	if (db === undefined) return null;
	const port = url.port === "" ? 6379 : Number(url.port);
	return { scheme: url.protocol, host: url.hostname, port, db, shown: `${url.hostname}${port === 6379 ? "" : `:${port}`}` };
}
export const joinUrl = (at, user) => `${at.scheme}//${user}@${at.host}:${at.port}${at.db === null ? "" : `/${at.db}`}`;

/** The names to try for this machine, in order: its own without its network's part, and then with a number. */
export function* namesFor(own) {
	const base = String(own).split(".")[0].toLowerCase().replace(/[^a-z0-9_-]+/g, "-").replace(/^[^a-z0-9]+|-+$/g, "").slice(0, 40) || "machine";
	yield base;
	for (let n = 2; n < 100; n++) yield `${base}-${n}`;
}

/** What was in the box held to its shape, or null. Every file is text that `up` and the worker judge again by their own rules. */
export function joinSettingsOf(raw) {
	if (raw?.v !== 1 || !MACHINE_USER_RE.test(raw.user ?? "") || !/^[A-Za-z0-9_-]{43}$/.test(raw.password ?? "") || typeof raw.files !== "object" || raw.files === null) return null;
	const files = {}, env = {}, settings = {};
	for (const name of Object.keys(JOIN_FILES)) {
		if ((raw.files[name] ?? null) === null) continue;
		if (typeof raw.files[name] !== "string") return null;
		try { JSON.parse(raw.files[name]); } catch { return null; }
		files[name] = raw.files[name];
	}
	for (const key of JOIN_ENV_KEYS) if (typeof raw.env?.[key] === "string" && raw.env[key].length <= 4096 && !/[\u0000-\u001f\u007f]/.test(raw.env[key])) env[key] = raw.env[key];
	for (const key of JOIN_SETTINGS_KEYS) if (["string", "number"].includes(typeof raw.settings?.[key])) settings[key] = raw.settings[key];
	return { user: raw.user, password: raw.password, from: typeof raw.from === "string" && /^[A-Za-z0-9._-]{1,64}$/.test(raw.from) ? raw.from : null, tz: typeof raw.tz === "string" && /^[A-Za-z0-9_+\/-]{1,64}$/.test(raw.tz) ? raw.tz : null, files, env, settings };
}

/** One command, its whole answer in memory: `{ code, out }`. */
const runOf = (spawn) => (bin, args, { timeoutMs = 20_000 } = {}) => new Promise((done) => {
	let out = "", child;
	try { child = spawn(bin, args, { stdio: ["ignore", "pipe", "ignore"], timeout: timeoutMs, killSignal: "SIGKILL" }); } catch { return done({ code: null, out }); }
	child.stdout?.on("data", (chunk) => { if (out.length < 1024 * 1024) out += chunk; });
	child.on("error", () => done({ code: null, out }));
	child.on("close", (code) => done({ code, out }));
});
const lines = (text) => new Set(String(text).split("\n").map((l) => l.trim()).filter(Boolean));

/** A client for one short thing, through the one judged connection as every other (`connection.mjs`): it gives up soon, and says why in a word. */
async function clientOf(at, { username, password, makeClient }) {
	const seen = [];
	let client = null;
	try {
		client = makeClient(joinUrl(at, `${username}:${encodeURIComponent(password)}`), { failFast: true, lazyConnect: true, commandTimeoutMs: 10_000, readyCheck: false, connectTimeoutMs: 5000 });
		client.on?.("error", (error) => seen.push(String(error?.message ?? error)));
		await client.connect();
		await client.ping();
		return { client };
	} catch (error) {
		client?.disconnect();
		return { refusal: /WRONGPASS|NOAUTH|NOPERM/.test([error?.message, ...seen].join("\n")) ? "code" : "unreachable" };
	}
}
const flagOf = (argv, flag) => { const at = argv.indexOf(flag); return at === -1 ? null : argv[at + 1] ?? ""; };

/**
 * The last eight lines of this worker's own log, every secret of its `.env` taken out: why it ended stands nowhere else. The journal keeps the
 * lines of a worker that was here before, so those from before `since` are left out; on a Mac the log is a file in this folder, which is new.
 */
export async function lastLogLines({ host, dir, platform, fs = nodeFs, spawnFn, since, ...more }) {
	const { makeServiceLog } = await import("./machine-ops.mjs"), { publishRedactor, secretValuesIn } = await import("./doctor-results.mjs");
	const log = makeServiceLog({ host, dir, platform, fs, spawnFn, secrets: () => secretValuesIn(parseEnv(String(fs.readFileSync(join(dir, ".env"), "utf8")))), redactor: publishRedactor, ...more });
	const got = await log.apply({ service: "worker" }, (await log.plan({ service: "worker" })).digest);
	const lines = (got.plan?.shown?.lines ?? []).filter((line) => platform !== "linux" || Date.parse(line.slice(0, line.indexOf(" "))) >= since);
	return lines.slice(-8).map((line) => line.replace(/^stderr \| /, ""));
}

/** Resolves to an exit code: 0 joined, 1 it did not get to the end and took itself away again, 2 refused before anything was done. */
export async function runJoin(argv, deps = {}) {
	const {
		cwd = process.cwd(), env = process.env, fs = nodeFs, uid = process.geteuid?.(), platform = process.platform, out = (text) => process.stdout.write(text), spawn = nodeSpawn,
		home = homedir(), makeClient = (await import("./connection.mjs")).makeRedisClient, hostname = osHostname, random = randomBytes, now = Date.now, sleep = (ms) => new Promise((r) => setTimeout(r, ms)), beatMs = 120_000, signal = null,
	} = deps;
	const say = (text) => out(`${text}\n`);
	const named = flagOf(argv, "--name");
	const plain = argv.filter((a, i) => a !== "--name" && argv[i - 1] !== "--name");
	const at = joinAddressOf(plain[0]), parts = joinCodeOf(plain.slice(1).join(""));
	const words = (reason, engine) => JOIN_REFUSALS[reason].replace("{at}", at?.shown ?? "the other machine").replace("{engine}", engine);
	const refuse = (reason, engine) => { say(words(reason, engine)); return 2; };
	if (at === null || parts === null || (named !== null && !/^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/.test(named))) return refuse("usage");
	const here = () => new Set(fs.readdirSync(cwd));
	// Every file this writes itself: one that is there is somebody's, and would be gone.
	if ([".env", "settings.json", "setup-ready.json", "logs", ...Object.values(JOIN_FILES)].some((name) => here().has(name))) return refuse("folder");

	// One worker for an account: its service and Podman's units have one name each, so those of another folder would be taken over.
	const quadlets = () => ALL_QUADLET_FILES.map((q) => join(quadletDir(home), q.file)).filter((path) => fs.existsSync(path));
	const services = platform === "darwin" ? [join(home, "Library", "LaunchAgents", "com.pi-dispatch.worker.plist"), "/Library/LaunchDaemons/com.pi-dispatch.worker.plist"]
		: [join(home, ".config", "systemd", "user", "pi-dispatch-worker.service"), "/etc/systemd/system/pi-dispatch-worker.service"];
	if (quadlets().length > 0 || services.some((path) => fs.existsSync(path))) return refuse("runs");
	const logsHome = join(home, ".pi-dispatch"), hadLogs = fs.existsSync(logsHome);
	// Where a worker keeps its share of the processor, once it ran (cpu-reserve.mjs).
	const slice = join(home, ".config", "systemd", "user.control", `${CGROUP_PARENT}.d`), hadSlice = fs.existsSync(slice);

	const run = runOf(spawn);
	const engine = (await run("docker", ["version", "--format", "{{.Server.Version}}"])).code === 0 ? "docker" : (await run("podman", ["info", "--format", "{{.Version.Version}}"])).code === 0 ? "podman" : null;
	if (engine === null) return refuse("engine");
	// What stands here now, so that nothing of it is ever taken away. A list that did not come is no empty one: then nothing begins, and the code is still good.
	const LISTS = { network: ["network", "ls", "--format", "{{.Name}}"], container: ["ps", "-a", "--format", "{{.Names}}"], image: ["images", "--format", "{{.Repository}}:{{.Tag}}"] };
	const list = async (what) => { const got = await run(engine, LISTS[what]); return got.code === 0 ? lines(got.out) : null; };
	const stood = { container: await list("container"), network: await list("network"), image: await list("image") };
	const engineName = engine === "docker" ? "Docker" : "Podman";
	if (Object.values(stood).includes(null)) return refuse("lists", engineName);
	say(`${engineName} answers`);

	const opener = await clientOf(at, { username: parts.user, password: parts.opens, makeClient });
	if (opener.refusal) return refuse(opener.refusal);
	say(`${at.shown} answers`);
	let box = null;
	try { box = await opener.client.getdel(parts.box); } catch { return refuse("unreachable"); } finally { opener.client.disconnect(); }
	if (typeof box !== "string") return refuse("code");
	const opened = await openJoinBox(plain.slice(1).join(""), box);
	// The first part of the code was right and the second is not: one answer for every code that does not work.
	if (opened === null) return refuse("code");
	const settings = joinSettingsOf(opened);
	if (settings === null) return refuse("settings");

	const signIn = () => clientOf(at, { username: settings.user, password: settings.password, makeClient });
	let own = await signIn();
	if (own.refusal) return refuse(own.refusal);
	// The image can take minutes, and a line that is quiet that long, or a Valkey that starts again, ends the connection.
	const again = async () => { own.client?.disconnect(); const next = await signIn(); if (next.client) own = next; return next.client ?? null; };
	const joined = `${JOINED_PREFIX}${settings.user}`;
	const redact = makeRedactor({ values: [settings.password] });
	const before = here();
	let saw = "", service = false, name = null;
	const host = deps.setupHost ?? (await import("./setup-host.mjs")).runSetupHost;
	const ask = (operation, phase, more = {}) => host({ version: 1, id: random(16).toString("hex"), operation, phase, ...more }, { env, cwd, fs, platform, uid });
	// A worker that starts or ends between the plan and what follows it makes the plan an old one: then it is made anew.
	const doIt = async (operation) => {
		for (let tries = 0; ; tries++) {
			const plan = await ask(operation, "plan"), done = plan.state === "planned" ? await ask(operation, "apply", { expected: plan.plan.digest }) : plan;
			if (done.reason !== "plan-stale" || tries === 5) return done;
			await sleep(500);
		}
	};
	let began = 0;
	const lastLines = () => (deps.readLog ?? lastLogLines)({ host: name, dir: cwd, platform, fs, spawnFn: spawn, since: began });


	/** Everything this made, away again. */
	const undo = async (reason) => {
		if (["stops", "beat"].includes(reason)) saw = redact(`${saw}${(await lastLines().catch(() => [])).join("\n")}\n`).trimStart();
		say(words(reason, engine));
		if (saw !== "") say(`This is the last of what it printed:\n${saw.split("\n").slice(-12).join("\n").trim()}`);
		const left = [];
		// With Podman the proxy is a unit of its own, and the uninstall takes both. None of them stood here before (`runs`).
		if (quadlets().length > 0) {
			const uninstall = deps.runService ?? (await import("./service.mjs")).runService;
			if ((await uninstall(["uninstall"], { env, cwd, home, platform, out: () => {}, err: () => {} }).catch(() => 1)) !== 0) left.push("its services");
		} else if (service && !["applied", "unchanged"].includes((await doIt("setup-worker-uninstall").catch(() => ({}))).state)) left.push("its service");
		for (const what of ["container", "network"]) {
			const now_ = await list(what);
			if (now_ === null) { left.push(`maybe its ${what}s, which ${engine} did not list`); continue; }
			for (const name of now_) {
				if (stood[what].has(name)) continue;
				// Nothing on a job says which worker began it, and another one of this account may run. So a job is named and never taken away.
				if (what === "container" && service && /^pi-job-[-_.a-zA-Z0-9]+$/.test(name)) left.push(`maybe the job ${name}, if it began here (${engine} rm -f ${name}; ${engine} network rm ${name}-net)`);
				if (!/^pi-dispatch[-_a-z0-9]*$/.test(name)) continue;
				// With the unnamed volumes that its image makes, two for the proxy: nobody else can have one of those.
				if ((await run(engine, what === "network" ? ["network", "rm", name] : ["rm", "-f", "-v", name])).code !== 0) left.push(`the ${what} ${name}`);
			}
		}
		// What it said of its images on this Docker, for the other deployments here: held for good otherwise.
		if (engine === "docker" && service && !(await dropImageClaims({ run: async (args) => { const got = await run(engine, args); return { code: got.code, stdout: got.out }; }, by: deploymentOf(cwd, name, { fs }).by }).catch(() => false))) left.push(`maybe a volume whose name begins with pi-dispatch-images-`);
		for (const name of here()) if (!before.has(name)) { try { fs.rmSync(join(cwd, name), { recursive: true, force: true }); } catch { left.push(join(cwd, name)); } }
		if (!hadSlice && fs.existsSync(slice)) await run("systemctl", ["--user", "revert", CGROUP_PARENT]);
		if (!hadLogs) { try { fs.rmSync(logsHome, { recursive: true, force: true }); } catch { left.push(logsHome); } }
		// Said to Valkey's own machine, which then ends this password: nobody has to wonder who used the line.
		await own.client.set(joined, LEFT_AGAIN, "KEEPTTL").catch(async () => { await (await again())?.set(joined, LEFT_AGAIN, "KEEPTTL").catch(() => {}); });
		own.client.disconnect();
		const images = [...await list("image") ?? []].filter((name) => !stood.image.has(name) && !name.includes("<none>"));
		if (left.length > 0) say(`This is left on this machine: ${left.join(", ")}.`);
		else if (images.length === 0) say("Nothing of it is left on this machine.");
		if (images.length > 0) say(`${left.length > 0 ? "So are" : "Only"} the images it fetched${left.length > 0 ? "" : " are left"}, so a next try is quicker. To remove them: ${engine} rmi ${images.join(" ")}`);
		return 1;
	};
	const stopped = () => signal?.aborted === true;
	try {
		const { readLiveHosts } = await import("./host-registry.mjs");
		const live = await (deps.readHosts ?? readLiveHosts)(own.client);
		if (!Array.isArray(live.hosts)) return await undo("unreachable");
		const taken = new Set(live.hosts.map((h) => h.name.toLowerCase()));
		for (const next of named === null ? namesFor(hostname()) : [named]) if (!taken.has(next.toLowerCase())) { name = next; break; }
		if (name === null) return await undo("name");
		await own.client.set(joined, name);

		const quiet = (text) => { saw = redact(`${saw}${text}`).slice(-6000); };
		const init = deps.runInit ?? (await import("./init.mjs")).runInit;
		if (init(cwd, { out: quiet, env, platform, steps: false }) !== 0) return await undo("up");
		const envPath = join(cwd, ".env");
		let text = String(fs.readFileSync(envPath, "utf8"));
		const venue = engine === "podman" ? { PI_BACKENDS: "podman" } : {};
		for (const [key, value] of Object.entries({ ...settings.env, ...venue, ...(settings.tz === null ? {} : { TZ: settings.tz }), PI_WORKER_NAME: name, VALKEY_URL: joinUrl(at, settings.user), VALKEY_PASSWORD: settings.password })) text = setEnvKey(text, key, value, { platform });
		fs.writeFileSync(envPath, text, { mode: 0o600 });
		for (const [key, value] of Object.entries(settings.files)) fs.writeFileSync(join(cwd, JOIN_FILES[key]), value, { mode: 0o600 });
		if (Object.keys(settings.settings).length > 0) {
			// The one place a settings file of a deployment stands: beside its triggers, where `up` then points `PI_SETTINGS_FILE`.
			fs.writeFileSync(join(cwd, "settings.json"), `${JSON.stringify(settings.settings, null, 2)}\n`, { mode: 0o600 });
			fs.writeFileSync(envPath, setEnvKey(String(fs.readFileSync(envPath, "utf8")), "PI_SETTINGS_FILE", join(cwd, "settings.json"), { platform }), { mode: 0o600 });
		}
		say(`It has the projects and the limits of ${settings.from ?? at.shown}`);
		if (stopped()) return await undo("stopped");

		say("Getting the box that jobs run in. This takes a few minutes the first time");
		const up = deps.runUp ?? (await import("./up.mjs")).runUp;
		if ((await up(["--yes"], { env, cwd, later: ["doctor"], skipNextSteps: true, prompt: async () => "", out: quiet })) !== 0) return await undo("up");
		if (stopped()) return await undo("stopped");
		// `up` says what it could not start and goes on to its own next step. Here that is the end: no job may run without its proxy.
		if (settings.env.PI_EGRESS !== "0" && !lines((await run(engine, ["ps", "--format", "{{.Names}}"])).out).has(DEFAULT_EGRESS_PROXY)) return await undo("up");
		await (deps.ensureFiles ?? (await import("./setup-login.mjs")).ensureLoginFilesLocked)(cwd, { fs, uid });
		// What `up` printed is over: from here on only the worker's own words say what is wrong.
		saw = "";
		began = now();
		const installed = await doIt("setup-worker-install");
		service = installed.state !== "refused";
		if (!["applied", "unchanged"].includes(installed.state)) {
			if (installed.reason === "readback-unavailable") return await undo("stops");
			quiet(`the worker's service: ${installed.reason}\n`);
			return await undo("service");
		}
		say("It runs, and starts again after a restart");

		const until = now() + beatMs;
		// One that refuses its settings has ended for good, and nobody has to wait two minutes for it. Three looks in a row, five seconds
		// apart: launchd starts one that failed again after ten seconds, and systemd after five.
		let gone = 0;
		for (let looks = 1; ; looks++) {
			const seen = await (deps.readHosts ?? readLiveHosts)(own.client).catch(() => null);
			if (!Array.isArray(seen?.hosts)) await again();
			if (seen?.hosts?.some((h) => h.name === name)) break;
			if (stopped()) return await undo("stopped");
			if (now() > until) return await undo("beat");
			if (looks % 5 === 0) gone = (await ask("setup-worker-start", "status").catch(() => null))?.state === "unchanged" ? gone + 1 : 0;
			if (gone === 3) return await undo("stops");
			await sleep(1000);
		}
		own.client.disconnect();
		say(`${name} has joined. You can close this window.`);
		return 0;
	} catch (error) {
		saw = redact(`${saw}${error?.message ?? error}\n`);
		return await undo(/Connection is closed|isn't writeable|ETIMEDOUT|ECONNRE/.test(String(error?.message)) ? "unreachable" : "up");
	}
}
