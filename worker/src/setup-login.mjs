/**
 * `pi-dispatch setup login <provider> --frames [--another] [--accept-terms]` (issue #1762, `REQ-BROWSER-FIRST-RUN-SETUP`): Sign in on Set up, on a
 * machine that has no login yet. It puts in place what `auth login` stands on, and then IS that sign-in: the same frames, the same store.
 *
 * WHAT IT PUTS IN PLACE, each only where it is missing: the overlay folder and an empty connections file with their two settings (`setup ready`
 * does that before the worker first starts, so no restart is needed), the reviewed Claude package, and one row for the login. The first login
 * of a provider is its default, since a person signs it in for pi to work on; `auth add` elsewhere makes nobody the default, and that stays so.
 *
 * A ROW THAT IS SIGNED OUT IS USED AGAIN. A person who cancels and presses Sign in a second time gets the same login, not two of them.
 *
 * THE PACKAGE FOR CLAUDE is made by others (docs/subscription-auth.md, "Claude community compatibility"). It is fetched here at the one version this
 * release reviewed, its bytes held to that review as `import-pi --with-packages` holds them, and the person reads that first: `package-for-claude`
 * is said before npm is asked. One that is staged already is used as it is.
 */
import { execFile } from "node:child_process";
import { randomBytes } from "node:crypto";
import * as nodeFs from "node:fs";
import { join } from "node:path";
import { promisify } from "node:util";
import { SETUP_LOGIN_PROVIDERS } from "./auth-login-frames.mjs";
import { loadConfig } from "./config.mjs";
import { configuredSubscriptions } from "./subscription-config.mjs";
import { readEnvAssignments, updateEnvFile } from "./env-file.mjs";
import { editLogins, readLoginFile, writeLoginFile } from "./login-file.mjs";
import { stagedLoginPackages } from "./login-wiring.mjs";
import { SERVICE_NPM_TIMEOUT_MS, packagesRootOf, pruneStagedTrees, serviceNpmEnv, stagePackageTree, withStageLock, writeStageManifest } from "./package-stage.mjs";
import { parsePackagesFile, readStageManifest } from "./packages.mjs";
import { acquireSetupLock, setupDeploymentIdentity } from "./setup-lock.mjs";
import { deploymentServiceEnv } from "./service-env.mjs";
import { readSetupReady } from "./setup-ready.mjs";

/** The Claude package a new machine gets: the first of docs/subscription-auth.md's reviewed ones. */
export const CLAUDE_PACKAGE = Object.freeze({ name: "pi-anthropic-oauth", version: "0.3.11", dir: "claude-oauth" });
/** What `auth login` reads of a deployment, and where its packages are listed. */
const KEYS = Object.freeze(["PI_AUTH_CONNECTIONS_FILE", "PI_AUTH_STORE_DIR", "PI_WORKER_NAME", "PI_SETTINGS_FILE", "PI_GLOBAL_PI_DIR", "PI_PACKAGES_FILE", "VALKEY_URL"]);
export const LOGINS_FILE = "auth-connections.json";
export const OVERLAY_DIR = "pi-global";
const EMPTY = Object.freeze({ version: 1, connections: [], bindings: {} });
const LOCK_TRIES = 40, LOCK_WAIT_MS = 500;
const pause = (ms) => new Promise((done) => setTimeout(done, ms));
const failed = (code) => Object.assign(new Error(code), { loginCode: code });

/** A lock another step of this machine holds for a moment is waited for: `setup ready` works beside a person who signs in. */
async function locked(dir, { fs, uid, sleep, tries = LOCK_TRIES }, work) {
	for (let i = 0; ; i++) {
		const lock = acquireSetupLock(dir, { fs, uid, by: "setup" });
		if (!lock.refusal) { try { return work(); } finally { lock.release(); } }
		if (lock.refusal !== "setup-busy" || i >= tries) throw failed("auth-setup-busy");
		await sleep(LOCK_WAIT_MS);
	}
}

/**
 * The two settings a login stands on, and what they name, where a deployment has neither. What a person set stays as it is. Answers
 * `{ env, wrote }`: the settings as they stand now, and whether this wrote one. The caller holds the setup lock.
 */
export function ensureLoginFiles(dir, { fs = nodeFs } = {}) {
	const envPath = join(dir, ".env"), names = { PI_GLOBAL_PI_DIR: join(dir, OVERLAY_DIR), PI_AUTH_CONNECTIONS_FILE: join(dir, LOGINS_FILE) };
	const at = readEnvAssignments(String(fs.readFileSync(envPath, "utf8")), Object.keys(names));
	const env = {};
	let wrote = false;
	for (const [key, value] of Object.entries(names)) {
		const now = at[key]?.value;
		if (typeof now === "string" && now !== "") { env[key] = now; continue; }
		// What the setting names stands before the setting does: a worker that starts in between finds it.
		if (key === "PI_GLOBAL_PI_DIR") fs.mkdirSync(value, { recursive: true, mode: 0o755 });
		else if (!fs.existsSync(value)) fs.writeFileSync(value, `${JSON.stringify(EMPTY, null, 2)}\n`, { mode: 0o600, flag: "wx" });
		updateEnvFile(envPath, key, value, { fs });
		env[key] = value;
		wrote = true;
	}
	return { env, wrote };
}

/** The same under the setup lock, for `setup ready`, before it starts the worker. */
export const ensureLoginFilesLocked = (dir, { fs = nodeFs, uid = process.geteuid?.(), sleep = pause } = {}) => locked(dir, { fs, uid, sleep }, () => ensureLoginFiles(dir, { fs }));

/** The environment a login's own code is given: this deployment's `.env` over the caller's, as its worker's service reads it. */
export function loginEnv(dir, { env, fs = nodeFs, uid, platform }) {
	const read = deploymentServiceEnv({ env: {}, dir, keys: KEYS, platform, fs, uid });
	if (read.unreadable || read.untrusted) throw failed("auth-unconfigured");
	return { ...env, ...read.env };
}

/** This machine's logins as they stand, with no worker and no provider asked: `[{ id, provider, name, plan, state, isDefault }]`. */
export async function loginsHere(dir, { env = {}, fs = nodeFs, uid = process.geteuid?.(), platform = process.platform, configFn = loadConfig, configure = configuredSubscriptions } = {}) {
	const all = loginEnv(dir, { env, fs, uid, platform });
	if (!all.PI_AUTH_CONNECTIONS_FILE || !fs.existsSync(all.PI_AUTH_CONNECTIONS_FILE)) return [];
	const config = configFn(all), read = readLoginFile(config.authConnectionsFile, { fs, uid });
	if (read.refusal) throw failed("auth-policy-invalid");
	const states = new Map((await configure({ config, redis: null }).auth.status()).map((row) => [row.id, row.state]));
	return read.parsed.connections.filter((row) => row.ownerHost === config.workerName).map((row) => ({ id: row.id, provider: row.provider, name: row.name ?? null, plan: row.plan ?? null, state: states.get(row.id) ?? "unknown", isDefault: read.parsed.bindings[row.provider] === row.id }));
}

/** Stage the reviewed Claude package in the overlay, and declare it, so a later import keeps it. */
async function stageClaude({ dir, env, globalPiDir, fs, exec, platform }) {
	const packagesRoot = packagesRootOf(globalPiDir);
	fs.mkdirSync(packagesRoot, { recursive: true });
	const file = env.PI_PACKAGES_FILE || join(dir, "pi-packages.json");
	const [entry] = parsePackagesFile(JSON.stringify({ packages: [CLAUDE_PACKAGE] }), file);
	await withStageLock({ fs, packagesRoot, holder: "setup" }, async ({ stillHeld }) => {
		const tree = await stagePackageTree({ fs, exec, out: () => {}, entry, packagesRoot, npmBin: platform === "win32" ? "npm.cmd" : "npm", platform, timeoutMs: SERVICE_NPM_TIMEOUT_MS, env: serviceNpmEnv(env) });
		if (!stillHeld()) throw new Error("another stage took over this overlay's lock while this one ran");
		const others = (readStageManifest({ globalPiDir })?.packages ?? []).filter((one) => one.name !== entry.name);
		const manifest = { stagedAt: new Date().toISOString(), packages: [...others, { name: entry.name, version: entry.version, dir: tree.dir, from: entry.from }] };
		writeStageManifest({ fs, packagesRoot, manifest });
		pruneStagedTrees({ fs, packagesRoot, manifest });
		const doc = fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, "utf8")) : { packages: [] };
		if (!Array.isArray(doc.packages) || doc.packages.some((one) => one?.name === entry.name)) return;
		const tmp = `${file}.${randomBytes(4).toString("hex")}.tmp`;
		fs.writeFileSync(tmp, `${JSON.stringify({ ...doc, packages: [...doc.packages, CLAUDE_PACKAGE] }, null, 2)}\n`);
		fs.renameSync(tmp, file);
	});
}

/** The login of `provider` this press signs in: one that is signed out, or a new row, the provider's default where it has none. Its id. */
async function rowOf({ provider, another, path, host, stateOf, staged, fs, uid }) {
	const read = readLoginFile(path, { fs, uid });
	if (read.refusal) throw failed("auth-policy-invalid");
	const mine = read.parsed.connections.filter((row) => row.provider === provider && row.ownerHost === host);
	for (const row of mine) if ((await stateOf(row.id)) !== "connected") return { id: row.id, edit: null };
	if (mine.length > 0 && !another) throw failed("auth-already-connected");
	const base = SETUP_LOGIN_PROVIDERS[provider], taken = new Set(read.parsed.connections.map((row) => row.id));
	let id = base;
	for (let n = 2; taken.has(id); n++) id = `${base}-${n}`;
	const row = { id, provider, ownerHost: host,
		...(provider === "anthropic" ? staged()[0] : provider === "openai" ? { adapter: "openai-chatgpt" } : { adapter: "google-ai-ultra", client: "pi", acceptsGoogleUnpaidServicesTerms: true }) };
	if (!row.adapter) throw failed("auth-package-unavailable");
	return { id, edit: { op: "add", row }, isDefault: read.parsed.bindings[provider] === undefined };
}

export async function runSetupLogin(argv, { env = process.env, cwd = process.cwd(), fs = nodeFs, platform = process.platform, uid = process.geteuid?.(), write = (text) => process.stdout.write(text), exec = promisify(execFile), sleep = pause, configFn = loadConfig, configure = configuredSubscriptions, stage = stageClaude, stagedOf = stagedLoginPackages, restart = restartWorker, login = null } = {}) {
	const [provider, ...flags] = argv, send = (frame) => write(`${JSON.stringify(frame)}\n`);
	const fail = (code) => { send({ t: "failed", code }); return 2; };
	if (!Object.hasOwn(SETUP_LOGIN_PROVIDERS, provider) || !flags.includes("--frames") || flags.some((flag) => !["--frames", "--another", "--accept-terms"].includes(flag))) return fail("auth-unavailable");
	if (provider === "google-ai-ultra" && !flags.includes("--accept-terms")) return fail("auth-terms-missing");
	const dir = setupDeploymentIdentity(cwd, { fs, uid })?.path ?? null, ready = dir === null ? null : readSetupReady(dir, { fs, uid });
	if (ready === null) return fail("auth-unconfigured");
	try {
		const files = await locked(dir, { fs, uid, sleep }, () => ensureLoginFiles(dir, { fs }));
		const all = { ...loginEnv(dir, { env, fs, uid, platform }), ...files.env }, config = configFn(all);
		const staged = () => stagedOf(config.globalPiDir).filter((one) => one.adapter.startsWith("pi-anthropic-oauth@") || one.adapter.startsWith("@gotgenes/"));
		if (provider === "anthropic" && staged().length === 0) {
			send({ t: "notice", id: "package-for-claude" });
			try { await stage({ dir, env: all, globalPiDir: config.globalPiDir, fs, exec, platform }); } catch { return fail("auth-package-unavailable"); }
		}
		// Two reviewed ones replace the same provider: which one a login is for is a person's choice, on Subscriptions.
		if (provider === "anthropic" && staged().length > 1) return fail("auth-adapter-conflicting");
		const auth = configure({ config, redis: null }).auth;
		const stateOf = async (id) => (await auth.status({ only: id }))[0]?.state;
		const found = await rowOf({ provider, another: flags.includes("--another"), path: config.authConnectionsFile, host: config.workerName, stateOf, staged, fs, uid });
		if (found.edit !== null) await locked(dir, { fs, uid, sleep }, () => {
			const read = readLoginFile(config.authConnectionsFile, { fs, uid });
			const added = read.refusal ? read : editLogins(read.doc, found.edit);
			const made = added.doc && found.isDefault ? editLogins(added.doc, { op: "default", id: found.id }) : added;
			if (!made.doc || writeLoginFile(config.authConnectionsFile, read, made.doc, { fs, uid }).state === "refused") throw failed("auth-policy-invalid");
		});
		const code = await (login ?? (await import("./auth-cli.mjs")).runAuth)(["login", found.id, "--frames"], { env: all, write });
		// A worker that runs without the two settings knows of no login until it starts again. `setup ready` writes them before it starts one.
		if (code === 0 && files.wrote && ready.parts.worker.state === "ready") await restart({ env: all, dir, fs, platform, uid });
		return code;
	} catch (error) {
		return fail(error?.loginCode ?? "auth-unavailable");
	}
}

async function restartWorker({ env, dir, fs, platform, uid }) {
	const { runSetupHost } = await import("./setup-host.mjs");
	const request = (phase, more = {}) => runSetupHost({ version: 1, id: randomBytes(16).toString("hex"), operation: "setup-worker-restart", phase, ...more }, { env, cwd: dir, fs, platform, uid });
	const plan = await request("plan");
	if (plan.state === "planned") await request("apply", { expected: plan.plan.digest });
}
