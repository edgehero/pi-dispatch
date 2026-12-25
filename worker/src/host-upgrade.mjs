/**
 * `upgrade`, the host request that changes the code a host runs (issue #1293, PR 8, `INT-HOST-REQUESTS`,
 * `DES-BROWSER-MANAGED-DEPLOYMENT`): the console's Upgrade, and its Undo, for one host's deployment folder.
 *
 * PLAN, a pure observation (nothing is written, nothing is installed):
 *   1. This deployment is an npm install of pi-dispatch at all (`readDeploymentInstall`): its `package.json` names the
 *      worker at an exact version, the folder holds that very package (never a link), and the worker that runs is the
 *      one in it. A git checkout or a dev link is refused `not-npm-install`: upgrading the folder would change nothing
 *      that runs, or change someone's working tree.
 *   2. A service manager runs the worker (`not-managed` otherwise: nothing would start the new code), npm sits beside
 *      the node that runs the worker (`npm-unavailable` otherwise), and the version asked is newer than the one
 *      installed (`not-newer`), but for one case: the exact versions the last upgrade replaced, which only Undo asks
 *      for (`UPGRADE_RECORD_FILE`, written before that upgrade installed anything).
 *   3. Each package this folder has, read for the target in the registry with `npm view` (`PI_UPDATES_REGISTRY` where
 *      the host's `.env` sets one): refused `not-published` where the registry has no such version, and
 *      `foreign-package` where it answers with another package's name or version. The worker's own metadata names the
 *      exact pi the release pins, and the pi peer moves to it.
 *   4. What the apply restarts: the receiver where its service here is this deployment's (`receiverOps`' plan), and the
 *      worker itself, drained; and whether a console service of this deployment runs here, which this request does not
 *      restart (the console restart is a request of its own, and that console must be told so).
 *   5. The entry check the console's setup child makes (`resolveSetupWorkerEntry`, and the admin's console entry where
 *      it is installed): a loose path refuses `unsafe-entry` now, with what is loose and its mode, since npm leaves the
 *      folders it did not make as they are and the check after the install would refuse the same path, too late.
 *   The digest binds the installed and the target packages, each target's integrity as the registry gave it, the
 *   registry, what restarts, and this process's boot (a preview from before a restart is stale).
 *
 * APPLY, bound to that digest, under the deployment's setup lock: the plan again, then the record of what is installed
 * now (for Undo), then it answers `applied` with `start-upgrade` and goes on after the answer, since an install takes
 * longer than the console waits: `npm install --save-exact` of exactly the planned `name@version` list (the argument
 * vector built from the plan, never from a request's text, run by this node with no shell) under umask 022 whatever this
 * process's own, bounded at ten minutes; the installed versions read back; the entry check again; the receiver's
 * restart; and the worker's own drained restart (`worker-restart.mjs`), which stops taking jobs at once and exits 75 for
 * its manager once its jobs are done. How it ended is kept in this process for the next plan to say (`last`) and logged
 * as one line, `host_upgrade`, names and closed words only; the registry row says the rest once the worker is back with
 * the new version.
 *
 * REJECTED: the console naming the packages, the pi version or the registry (a request carries a version and nothing
 * else); `npm` found on PATH, or run through a shell (a unit's PATH is not the person's, and the folder's `.bin` must not
 * pick it); npm's output in a result or the log (a registry's error can carry a URL with a token in it); setting the
 * worker's own umask for good (#1371 sets it in the units; here only the install's); and restarting the worker first,
 * which would end the process that is installing.
 */
import { spawn as nodeSpawn } from "node:child_process";
import { createHash } from "node:crypto";
import * as nodeFs from "node:fs";
import { delimiter, dirname, isAbsolute, join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { looseSetupPath, resolveSetupWorkerEntry, trustedSetupFile } from "./setup-host-entry.mjs";
import { UPGRADE_LIMITS, UPGRADE_PACKAGES, UPGRADE_PI_PACKAGE, UPGRADE_STORES, UPGRADE_VERSION_RE } from "./setup-contract.mjs";
import { compareVersions } from "./updates.mjs";
import { knownUmask } from "./umask.mjs";

/** The record of the last upgrade's versions, in the deployment folder: what Undo puts back. */
export const UPGRADE_RECORD_FILE = ".pi-dispatch-upgrade.json";
const WORKER = UPGRADE_PACKAGES[0];
const ADMIN = "@edgehero/pi-dispatch-admin";
/** The dependency of the worker's own metadata that is the release's pi pin (`console-install.mjs`'s `ownPackageVersions`). */
const PI_PIN_DEPENDENCY = "@earendil-works/pi-ai";
const VIEW_MAX_BYTES = 512 * 1024;
const hash = (value) => createHash("sha256").update(JSON.stringify(value)).digest("hex");
const refused = (reason, extra = {}) => ({ state: "refused", reason, ...extra });
const object = (v) => v !== null && typeof v === "object" && !Array.isArray(v);
const isVersion = (v) => typeof v === "string" && UPGRADE_VERSION_RE.test(v);

/** Two releases in order (`major.minor.patch`, a prerelease before its release): `updates.mjs`'s, the one rule. */
export const compareRelease = compareVersions;

/**
 * This deployment's npm install, `{ packages: [{ name, version }] }` in `UPGRADE_PACKAGES` order with the pi peer last,
 * or `{ refusal }`: `not-npm-install` for a folder whose `package.json` does not name the worker at an exact version
 * (a `file:` or `link:` spec, a range, a git URL), whose `node_modules` holds a link or another version, or whose worker
 * is not the one running (`ownEntry`, this process's `cli.mjs`); `foreign-package` where a package's folder holds
 * another package. Only these five names are read and moved; any other dependency the folder has stays as it is.
 */
export function readDeploymentInstall({ deployDir, ownEntry, fs = nodeFs, realpath = fs.realpathSync } = {}) {
	const no = (refusal) => ({ refusal });
	let deps;
	try { deps = JSON.parse(fs.readFileSync(join(deployDir, "package.json"), "utf8"))?.dependencies; } catch { return no("not-npm-install"); }
	if (!object(deps) || !Object.hasOwn(deps, WORKER)) return no("not-npm-install");
	const packages = [];
	for (const name of [...UPGRADE_PACKAGES, UPGRADE_PI_PACKAGE]) {
		if (!Object.hasOwn(deps, name)) continue;
		const wanted = deps[name];
		if (!isVersion(wanted)) return no("not-npm-install");
		const dir = join(deployDir, "node_modules", ...name.split("/"));
		let st;
		try { st = fs.lstatSync(dir); } catch { return no("not-npm-install"); }
		// `lstat`: a link (`npm link`, a workspace) is no directory here.
		if (!st.isDirectory()) return no("not-npm-install");
		let meta;
		try { meta = JSON.parse(fs.readFileSync(join(dir, "package.json"), "utf8")); } catch { return no("not-npm-install"); }
		if (meta?.name !== name) return no("foreign-package");
		if (meta.version !== wanted) return no("not-npm-install");
		packages.push({ name, version: wanted });
	}
	try {
		const root = realpath(join(deployDir, "node_modules", ...WORKER.split("/")));
		const rel = relative(root, realpath(ownEntry));
		if (rel === "" || rel.startsWith("..") || isAbsolute(rel)) return no("not-npm-install");
	} catch { return no("not-npm-install"); }
	return { packages };
}

/** The last upgrade's record, `{ from, to }` (each `[{ name, version }]`), or null where there is none that reads. */
export function readUpgradeRecord({ deployDir, fs = nodeFs } = {}) {
	try {
		const raw = JSON.parse(fs.readFileSync(join(deployDir, UPGRADE_RECORD_FILE), "utf8"));
		const list = (v) => Array.isArray(v) && v.length > 0 && v.length <= UPGRADE_PACKAGES.length + 1 && v.every((p) => object(p) && [...UPGRADE_PACKAGES, UPGRADE_PI_PACKAGE].includes(p.name) && isVersion(p.version));
		if (!object(raw) || raw.v !== 1 || !list(raw.from) || !list(raw.to)) return null;
		return { from: raw.from.map(({ name, version }) => ({ name, version })), to: raw.to.map(({ name, version }) => ({ name, version })) };
	} catch { return null; }
}

/** The older release of the last upgrade here, whose job image may be pulled again (issue #1361), or null: an Undo's record names it as its `to`. */
export function releaseBefore(at) {
	const record = readUpgradeRecord(at);
	const [a, b] = [record?.from, record?.to].map((list) => list?.find((p) => p.name === WORKER)?.version);
	return a && b ? (compareRelease(a, b) > 0 ? b : a) : null;
}

/** Write the record before anything is installed: private, created whole and renamed into place. */
export function writeUpgradeRecord({ deployDir, from, to, at, fs = nodeFs, random = () => createHash("sha256").update(`${process.pid}:${at}:${Math.random()}`).digest("hex").slice(0, 12) }) {
	const path = join(deployDir, UPGRADE_RECORD_FILE);
	const tmp = `${path}.${random()}.tmp`;
	fs.writeFileSync(tmp, `${JSON.stringify({ v: 1, at, from, to }, null, 2)}\n`, { mode: 0o600, flag: "wx" });
	try { fs.renameSync(tmp, path); } catch (error) { try { fs.unlinkSync(tmp); } catch { /* gone */ } throw error; }
}

/** `PI_UPDATES_REGISTRY` as an npm `--registry` argument: null where unset, `{ invalid }` where it is not a plain http(s) URL. */
export function registryArg(env) {
	const raw = env?.PI_UPDATES_REGISTRY;
	if (typeof raw !== "string" || raw.trim() === "") return null;
	try {
		const url = new URL(raw.trim());
		// A credential in the URL would ride in npm's argument vector, which every account on the host can read in ps.
		if (!["https:", "http:"].includes(url.protocol) || url.username || url.password || /[\s\u0000-\u001f]/.test(raw.trim())) return { invalid: true };
		return { arg: `--registry=${url.href}` };
	} catch { return { invalid: true }; }
}

/**
 * The npm this node ships with, as `{ cli }` (the real path of `npm-cli.js`) or null: the `npm` beside the running
 * node, followed to its file, which must belong to this account or root and be closed to others, as the entry check asks
 * of the worker's own. Never a PATH lookup: a unit's PATH is the manager's, and a folder's `node_modules/.bin` on it
 * would pick what runs.
 */
export function npmBesideNode({ execPath = process.execPath, uid = process.geteuid?.(), realpath = nodeFs.realpathSync, stat = nodeFs.statSync } = {}) {
	try {
		const cli = realpath(join(dirname(execPath), "npm"));
		if (!/[/\\]npm[/\\]bin[/\\]npm-cli\.js$/.test(cli)) return null;
		return trustedSetupFile(cli, { uid, realpath, stat }) === cli ? { cli } : null;
	} catch { return null; }
}

/** What npm is given of this process's environment: what it needs to reach a registry, never the deployment's keys. */
const NPM_ENV_KEYS = Object.freeze(["HOME", "USER", "LOGNAME", "LANG", "LC_ALL", "TMPDIR", "HTTP_PROXY", "HTTPS_PROXY", "NO_PROXY", "http_proxy", "https_proxy", "no_proxy", "NODE_EXTRA_CA_CERTS", "SSL_CERT_FILE", "SSL_CERT_DIR", "NPM_CONFIG_USERCONFIG", "npm_config_userconfig", "XDG_CONFIG_HOME"]);
export function npmEnvOf(env, { execPath = process.execPath } = {}) {
	const out = {};
	for (const key of NPM_ENV_KEYS) if (typeof env?.[key] === "string") out[key] = env[key];
	// This node first, so npm's own `#!/usr/bin/env node` children run the node that runs it.
	// env-internal PATH: the process's own search path passed on, with this node's folder put first.
	out.PATH = [dirname(execPath), ...String(env?.PATH ?? "").split(delimiter)].filter(Boolean).join(delimiter);
	return out;
}

/**
 * A bounded npm runner: `(args, { cwd, timeoutMs, capture })` → `{ code, stdout, timedOut }`. `node npm-cli.js ...args`
 * with no shell, stdin closed, stderr dropped, stdout read only where `capture` asks (bounded), SIGTERM at the bound and
 * SIGKILL two seconds after. The child is spawned under this process's umask (`umask`, handed in and never read here, issue
 * #1611) with 022 added, set just before the spawn and put back just after it: a fork takes the umask at that instant. What
 * another thread makes in between is at most more closed, never more open.
 */
export function makeNpmRunner({ cli, umask, execPath = process.execPath, env = {}, spawn = nodeSpawn, setUmask = (mask) => process.umask(mask), setTimer = setTimeout, clearTimer = clearTimeout } = {}) {
	const mask = knownUmask(umask);
	return (args, { cwd, timeoutMs, capture = false } = {}) => new Promise((resolve) => {
		let child;
		try {
			setUmask(mask | 0o022);
			child = spawn(execPath, [cli, ...args], { cwd, env, shell: false, windowsHide: true, stdio: ["ignore", capture ? "pipe" : "ignore", "ignore"] });
		} catch {
			resolve({ code: null, stdout: "", timedOut: false });
			return;
		} finally {
			setUmask(mask);
		}
		const chunks = [];
		let bytes = 0;
		let timedOut = false;
		let killer = null;
		child.stdout?.on("data", (chunk) => {
			bytes += chunk.length;
			if (bytes <= VIEW_MAX_BYTES) chunks.push(chunk);
			else child.kill("SIGKILL");
		});
		const timer = setTimer(() => {
			timedOut = true;
			try { child.kill("SIGTERM"); } catch { /* gone */ }
			killer = setTimer(() => { try { child.kill("SIGKILL"); } catch { /* gone */ } }, 2000);
		}, timeoutMs);
		child.on("error", () => { clearTimer(timer); if (killer) clearTimer(killer); resolve({ code: null, stdout: "", timedOut }); });
		child.on("close", (code) => {
			clearTimer(timer);
			if (killer) clearTimer(killer);
			resolve({ code: bytes > VIEW_MAX_BYTES ? null : code, stdout: Buffer.concat(chunks).toString("utf8"), timedOut });
		});
	});
}

/**
 * The resolve step's `npm install` argument vector for a plan (security review of PR 8): fixed flags, then exactly its
 * `name@version` list, nothing a request wrote. `--package-lock-only` writes `package.json` and `package-lock.json` and
 * extracts nothing, so the lockfile's integrity is checked against the plan's before any file of the new release exists.
 */
export function upgradeResolveArgs(packages, registry = null) {
	return ["install", "--package-lock-only", "--save-exact", "--ignore-scripts", "--no-audit", "--no-fund", "--loglevel=error", ...(registry ? [registry] : []), ...packages.map((p) => `${p.name}@${p.to}`)];
}
/**
 * The reify step's: the same flags and list, now that `package.json` names those exact versions and the lockfile holds
 * their checked integrity. npm keeps a locked package whose version satisfies the spec and verifies each tarball against
 * the lockfile's integrity, so nothing the plan did not bind is extracted.
 */
export function upgradeInstallArgs(packages, registry = null) {
	return ["install", "--save-exact", "--omit=dev", "--omit=optional", "--ignore-scripts", "--no-audit", "--no-fund", "--loglevel=error", ...(registry ? [registry] : []), ...packages.map((p) => `${p.name}@${p.to}`)];
}

/**
 * One registry read: `{ name, version, integrity, pin }` for `name@spec`, or `{ missing: true }` (the registry has no such
 * version or package, npm's E404) or `{ failed: true }` (anything else: a timeout, an unreachable registry, an answer
 * that does not read).
 */
async function viewOf(npm, name, spec, { cwd, registry }) {
	const ran = await npm(["view", `${name}@${spec}`, "name", "version", "dependencies", "dist.integrity", "--json", ...(registry ? [registry] : [])], { cwd, timeoutMs: UPGRADE_LIMITS.viewMs, capture: true });
	let json = null;
	try { json = JSON.parse(ran.stdout); } catch { json = null; }
	if (object(json?.error)) return json.error.code === "E404" ? { missing: true } : { failed: true };
	if (ran.timedOut || ran.code !== 0 || !object(json)) return { failed: true };
	return { name: json.name, version: json.version, integrity: typeof json["dist.integrity"] === "string" ? json["dist.integrity"] : null, pin: object(json.dependencies) ? json.dependencies[PI_PIN_DEPENDENCY] ?? null : null };
}

/**
 * Whether the folder's `package-lock.json` records, for each planned package, the integrity the registry gave at the plan
 * (`{ name: integrity }`). A package the registry named no integrity for is not judged; a lockfile that does not read is
 * not a match.
 */
export function installedIntegrityMatches({ deployDir, fs = nodeFs, integrity = {}, packages = null }) {
	let lock;
	try { lock = JSON.parse(fs.readFileSync(join(deployDir, "package-lock.json"), "utf8")); } catch { return false; }
	if (!object(lock?.packages)) return false;
	// Each planned package at its planned version, too: a lockfile that kept another version is not the plan's.
	if (Array.isArray(packages) && !packages.every((p) => lock.packages[`node_modules/${p.name}`]?.version === p.to)) return false;
	return Object.entries(integrity).every(([name, want]) => typeof want !== "string" || lock.packages[`node_modules/${name}`]?.integrity === want);
}

/** The version each planned package's folder holds now (null where it does not read). */
function modulesOf(deployDir, packages, fs) {
	return Object.fromEntries(packages.map((p) => {
		try { return [p.name, JSON.parse(fs.readFileSync(join(deployDir, "node_modules", ...p.name.split("/"), "package.json"), "utf8"))?.version ?? null]; } catch { return [p.name, null]; }
	}));
}

/** `package.json` and `package-lock.json` as they are, to put back where the resolve step's lockfile is not the plan's. */
function snapshotManifests(deployDir, fs) {
	return ["package.json", "package-lock.json"].map((name) => {
		const path = join(deployDir, name);
		return { path, text: fs.readFileSync(path, "utf8"), mode: fs.statSync(path).mode & 0o777 };
	});
}
function restoreManifests(saved, fs) {
	for (const { path, text, mode } of saved) {
		const tmp = `${path}.${process.pid}.${createHash("sha256").update(`${path}:${Math.random()}`).digest("hex").slice(0, 12)}.tmp`;
		fs.writeFileSync(tmp, text, { mode, flag: "wx" });
		fs.renameSync(tmp, path);
	}
}

/** The first path a check refused for its mode, as the plan names it: inside the deployment by its relative path. */
export function looseFact(loose, deployDir, realpath = nodeFs.realpathSync) {
	if (!loose) return null;
	let base = deployDir;
	try { base = realpath(deployDir); } catch { /* the folder as named */ }
	let path = loose.path;
	try { path = realpath(loose.path); } catch { /* the path as the check named it */ }
	const rel = relative(base, path).split("\\").join("/");
	const inside = rel === "" || (!rel.startsWith("..") && !isAbsolute(rel));
	return { inside, rel: inside ? rel : null, mode: loose.mode & 0o7777 };
}

/**
 * Whether a console service of this deployment is installed on this host (`installedUnitPaths`' console row, its seam's
 * folder this one), read the way doctor reads units. A read that fails is no.
 */
export async function consoleServiceHere({ service, platform = process.platform, home, deployDir, fs = nodeFs }) {
	try {
		const { installedUnitPaths, readUnitSeam } = await service();
		const here = fs.realpathSync(deployDir);
		return installedUnitPaths(platform, home).some(({ which, path }) => {
			if (which !== "console" || !fs.existsSync(path)) return false;
			try { const dir = readUnitSeam(fs.readFileSync(path, "utf8"), platform).deployDir; return typeof dir === "string" && fs.realpathSync(dir) === here; } catch { return false; }
		});
	} catch { return false; }
}

/**
 * Whether the registry has `release` of pi-dispatch (issue #1361, for a job image's pull): `{ version }`, `{ missing: true }` or
 * `{ failed: true }`, by this node's own npm.
 */
export function makeReleaseLookup({ deployDir, umask, env = {} }) {
	knownUmask(umask); // Before npm is looked for: a caller that hands in no mask is wrong on a machine without npm too.
	const found = npmBesideNode();
	if (!found) return async () => ({ failed: true });
	const npm = makeNpmRunner({ cli: found.cli, umask, env: npmEnvOf(env) });
	return (release) => viewOf(npm, WORKER, release, { cwd: deployDir, registry: null });
}

/** The version each of this machine's own files has now (`UPGRADE_STORES`): 1 where it says none or is not there, null where it does not read. */
export function storeVersions(paths, { fs = nodeFs } = {}) {
	const of = (path) => {
		if (typeof path !== "string" || path === "") return 1;
		try {
			const v = JSON.parse(fs.readFileSync(path, "utf8"))?.version;
			return v === undefined ? 1 : Number.isSafeInteger(v) && v > 0 && v <= 999_999 ? v : null;
		} catch (error) { return error?.code === "ENOENT" ? 1 : null; }
	};
	return Object.fromEntries(UPGRADE_STORES.map((store) => [store, of(paths[store])]));
}

export function makeHostUpgrade({
	// `() => ({ triggers, settings, pauseWindows, projects })`: those versions, for a plan that asks.
	stores = null,
	host,
	deployDir,
	ownEntry,
	env = {},
	fs = nodeFs,
	realpath = nodeFs.realpathSync,
	platform = process.platform,
	// `(args, opts) => { code, stdout, timedOut }` (`makeNpmRunner`), or null where no npm sits beside this node.
	npm = null,
	managed = false,
	manager = null,
	// PR 3's `receiverOps`: `{ plan() }` says whether the receiver service here is this deployment's.
	receiver = null,
	// `async () => exit code`: the receiver's plain restart (`service restart --receiver`), after the install.
	restartReceiver = async () => 1,
	consoleInstalled = async () => false,
	// PR 3's `worker-restart.mjs`: `{ underWay(), schedule({ mode, deadlineMs }) }`.
	restart = null,
	runningJobs = () => [],
	// `() => boolean`: the import of this host's pi setup (PR 6a) runs the code an upgrade replaces, so neither runs with
	// the other; the env and overlay writes of PR 4 take the setup lock this upgrade holds.
	importRunning = () => false,
	checkEntry = (entry) => resolveSetupWorkerEntry({ entry }),
	looseOf = (path) => looseSetupPath(path),
	trustedFile = (path) => trustedSetupFile(path),
	bootId,
	now = Date.now,
	log = () => {},
} = {}) {
	let running = null;
	let last = null;

	/** The entry check: the worker's (`resolveSetupWorkerEntry`), and the admin's console where it is installed. */
	function entryLoose(names) {
		const adminEntry = join(deployDir, "node_modules", ...ADMIN.split("/"), "dist", "console.mjs");
		const worker = checkEntry(join(deployDir, "node_modules", ...WORKER.split("/"), "src", "cli.mjs"));
		if (worker?.refusal) return { refused: true, loose: worker.loose ? looseFact(worker.loose, deployDir, realpath) : null };
		if (names.includes(ADMIN) && trustedFile(adminEntry) === null) {
			const loose = looseOf(adminEntry);
			return { refused: true, loose: loose ? looseFact(loose, deployDir, realpath) : null };
		}
		return { refused: false, loose: null };
	}

	async function planOf(input) {
		if (platform === "win32") return refused("unsupported");
		const install = readDeploymentInstall({ deployDir, ownEntry, fs, realpath });
		if (install.refusal) return refused(install.refusal);
		if (!managed) return refused("not-managed");
		if (!npm) return refused("npm-unavailable");
		// npm reads the folder's own `.npmrc` (a registry, a scope's registry, a token): one another account could change
		// would choose what is installed, so it must be this account's alone, as the entry is.
		const npmrc = join(deployDir, ".npmrc");
		if (fs.existsSync(npmrc) && trustedFile(npmrc) === null) return refused("unsafe-deployment");
		const registry = registryArg(env);
		if (registry?.invalid) return refused("unavailable");
		// The integrity is checked in the lockfile npm resolves before it extracts anything (security review of PR 8), so a
		// folder with no lockfile, or an npm told to write none (`package-lock=false`), cannot be upgraded from here.
		if (!fs.existsSync(join(deployDir, "package-lock.json"))) return refused("no-lockfile");
		const lockSetting = await npm(["config", "get", "package-lock"], { cwd: deployDir, timeoutMs: UPGRADE_LIMITS.viewMs, capture: true });
		if (lockSetting.code !== 0 || String(lockSetting.stdout).trim() !== "true") return refused("no-lockfile");
		const installed = install.packages.find((p) => p.name === WORKER).version;
		const order = compareRelease(input.version, installed);
		// A tree an earlier upgrade left part way (the worker at the version asked, a sibling not) is finished forward: the
		// version asked is no going back for the packages not at it yet (security review of PR 8).
		const unfinished = order === 0 && install.packages.some((p) => p.name !== UPGRADE_PI_PACKAGE && p.version !== input.version);
		// What each package moves to: the version asked, or for Undo the record's exact versions, the pi peer's included.
		let undo = false;
		let back = null;
		if (order <= 0 && !unfinished) {
			const record = order < 0 ? readUpgradeRecord({ deployDir, fs }) : null;
			const same = (a, b) => a.length === b.length && a.every((p) => b.some((q) => q.name === p.name && q.version === p.version));
			const names = (list) => list.map((p) => ({ ...p, version: "x" }));
			const goesBack = (now, then) => same(now, install.packages) && then.find((p) => p.name === WORKER)?.version === input.version && same(names(then), names(install.packages));
			// An Undo that changed nothing (npm failed, or this worker ended first) left its own record here: from what is
			// installed to the versions a person confirmed. Those may be asked again (issue #1361).
			back = !record ? null : goesBack(record.to, record.from) ? record.from : goesBack(record.from, record.to) ? record.to : null;
			if (back === null) return refused("not-newer");
			undo = true;
		}
		const names = install.packages.map((p) => p.name);
		const ours = names.filter((n) => n !== UPGRADE_PI_PACKAGE);
		const releaseOf = (name) => (undo ? back.find((p) => p.name === name).version : input.version);
		// Side by side, with the `latest` tag's read (for the preview alone: a read that fails says nothing), so the plan
		// fits the console's wait.
		const [newest, ...views] = await Promise.all([viewOf(npm, WORKER, "latest", { cwd: deployDir, registry: registry?.arg ?? null }), ...ours.map((name) => viewOf(npm, name, releaseOf(name), { cwd: deployDir, registry: registry?.arg ?? null }))]);
		if (views.some((v) => v.missing)) return refused("not-published");
		if (views.some((v) => v.failed)) return refused("unavailable");
		if (views.some((v, i) => v.name !== ours[i] || v.version !== releaseOf(ours[i]))) return refused("foreign-package");
		const pin = views[ours.indexOf(WORKER)].pin;
		if (!isVersion(pin)) return refused("foreign-package");
		const piTarget = names.includes(UPGRADE_PI_PACKAGE) ? (undo ? back.find((p) => p.name === UPGRADE_PI_PACKAGE).version : pin) : null;
		let piView = null;
		if (piTarget !== null) {
			piView = await viewOf(npm, UPGRADE_PI_PACKAGE, piTarget, { cwd: deployDir, registry: registry?.arg ?? null });
			if (piView.missing) return refused("not-published");
			if (piView.failed) return refused("unavailable");
			if (piView.name !== UPGRADE_PI_PACKAGE || piView.version !== piTarget) return refused("foreign-package");
		}
		let receiverWord = "none";
		if (receiver && names.includes("@edgehero/pi-dispatch-receiver")) {
			let planned = null;
			try { planned = await receiver.plan(); } catch { planned = null; }
			receiverWord = planned && !planned.refusal ? "restart" : planned?.refusal === "missing-service" || planned?.refusal === "missing-receiver" ? "none" : "not-ours";
		}
		let consoleHere = false;
		try { consoleHere = (await consoleInstalled()) === true; } catch { consoleHere = false; }
		const packages = install.packages.map((p) => ({ name: p.name, from: p.version, to: p.name === UPGRADE_PI_PACKAGE ? piTarget : releaseOf(p.name) }));
		const trust = entryLoose(names);
		// Those its drained restart waits for: not one that waits in a paused sandbox (issue #1567).
		const jobs = (runningJobs() ?? []).filter((j) => j !== null && typeof j === "object" && j.paused !== true).length;
		const plan = {
			packages,
			pi: pin,
			undo,
			manager,
			receiver: receiverWord,
			console: consoleHere,
			deadlineMin: UPGRADE_LIMITS.drainMin,
			jobs,
			latest: isVersion(newest.version) && newest.name === WORKER ? newest.version : null,
			last: last ? { ...last } : null,
			loose: trust.loose,
			...(input.stores === true && stores ? { stores: stores() } : {}),
		};
		if (trust.refused) return refused("unsafe-entry", { plan });
		// What it would do, never what it saw only for the words (the jobs running, the newest release, the last outcome).
		const digest = hash({ op: "upgrade", host, bootId, undo, packages, integrity: [...views.map((v) => v.integrity), piView?.integrity ?? null], registry: registry?.arg ?? null, receiver: receiverWord, manager, deadlineMin: UPGRADE_LIMITS.drainMin });
		const integrity = Object.fromEntries([...ours.map((name, i) => [name, views[i].integrity]), ...(piView ? [[UPGRADE_PI_PACKAGE, piView.integrity]] : [])]);
		return { state: "planned", reason: "ready", digest, plan, packages, integrity, registry: registry?.arg ?? null };
	}

	async function finish(got, input) {
		const to = input.version;
		const end = (state, reason) => {
			last = { to, state, reason, at: Number(now()) };
			log("host_upgrade", { to, undo: got.plan.undo, state, reason });
		};
		// 1. Resolve: the lockfile and package.json alone, nothing extracted. The two files are kept to put back where the
		// lockfile is not the plan's, so no later install meets an unbound version in them.
		running.phase = "resolving";
		const saved = snapshotManifests(deployDir, fs);
		const putBack = (state, reason) => {
			try { restoreManifests(saved, fs); } catch { return end("unknown", reason); }
			return end(state, reason);
		};
		const resolved = await npm(upgradeResolveArgs(got.packages, got.registry), { cwd: deployDir, timeoutMs: UPGRADE_LIMITS.installMs });
		if (resolved.timedOut) return putBack("refused", "process-timeout");
		if (resolved.code !== 0) return putBack("refused", "process-failed");
		// What npm resolved is what the preview bound: each package at its version with the integrity the registry gave at
		// the plan. Another tarball behind the same version (a mirror that changed) is refused before a file of it exists.
		if (!installedIntegrityMatches({ deployDir, fs, integrity: got.integrity, packages: got.packages })) return putBack("refused", "foreign-package");
		// 2. Reify, from that lockfile. What is in the folder then decides the state, whatever npm's exit said: npm puts back
		// what it moved on most failures, and not on a kill.
		running.phase = "installing";
		// npm's own copy of what `node_modules` holds. The resolve above wrote the NEW versions into it (npm 10, measured in the lab),
		// so where every folder it lists is there, npm calls the tree up to date and installs nothing. Without it npm reads the folders.
		try { fs.unlinkSync(join(deployDir, "node_modules", ".package-lock.json")); } catch { /* none there, or npm's to write again */ }
		const ran = await npm(upgradeInstallArgs(got.packages, got.registry), { cwd: deployDir, timeoutMs: UPGRADE_LIMITS.installMs });
		// node_modules alone: package.json already names the new versions. Where none moved, the two files are put back too,
		// so the folder is as it was; where some did, it is said part way and left for an upgrade to the same release.
		const held = modulesOf(deployDir, got.packages, fs);
		const landed = got.packages.every((p) => held[p.name] === p.to);
		const untouched = got.packages.every((p) => held[p.name] === p.from);
		if (ran.timedOut) return untouched ? putBack("refused", "process-timeout") : end("unknown", "process-timeout");
		if (ran.code !== 0 || !landed) return untouched ? putBack("refused", "process-failed") : end("partial", "process-failed");
		if (readDeploymentInstall({ deployDir, ownEntry, fs, realpath }).refusal) return end("partial", "process-failed");
		running.phase = "checking";
		if (!installedIntegrityMatches({ deployDir, fs, integrity: got.integrity, packages: got.packages })) return end("partial", "foreign-package");
		if (entryLoose(got.packages.map((p) => p.name)).refused) return end("partial", "unsafe-entry");
		running.phase = "restarting";
		let receiverOk = true;
		if (got.plan.receiver === "restart") {
			let code = null;
			try { code = await Promise.race([restartReceiver(), new Promise((resolve) => { const t = setTimeout(resolve, UPGRADE_LIMITS.restartMs, null); t.unref?.(); })]); } catch { code = null; }
			receiverOk = code === 0;
		}
		// Last, since it ends this process: it stops taking jobs now and exits 75 once they are done. A receiver its manager
		// did not restart is said as that (`manager-unavailable`), never as an install that failed.
		restart?.schedule?.({ mode: "drained", deadlineMs: UPGRADE_LIMITS.drainMin * 60_000 });
		end(receiverOk ? "applied" : "partial", receiverOk ? "ready" : "manager-unavailable");
	}

	return {
		plan: async (input) => {
			// One under way is said first, before any registry read: an install going, or the worker's own restart.
			if (running !== null) return { state: "unchanged", reason: "upgrading" };
			if (restart?.underWay?.() === true) return { state: "unchanged", reason: "restarting" };
			if (importRunning() === true) return refused("running");
			const got = await planOf(input);
			if (got.state !== "planned") return got;
			return { state: "planned", reason: "ready", digest: got.digest, plan: got.plan };
		},
		async apply(input, expected, { lock = () => ({ release() {} }) } = {}) {
			if (running !== null) return { state: "unchanged", reason: "upgrading" };
			if (importRunning() === true) return refused("running");
			const held = lock();
			if (held?.refusal) return refused(held.refusal);
			let handed = false;
			try {
				const got = await planOf(input);
				if (got.state !== "planned") return { state: got.state, reason: got.reason };
				if (running !== null) return { state: "unchanged", reason: "upgrading" };
				if (restart?.underWay?.() === true) return { state: "unchanged", reason: "restarting" };
				if (got.digest !== expected) return refused("plan-stale");
				try {
					writeUpgradeRecord({ deployDir, fs, at: Number(now()), from: got.packages.map((p) => ({ name: p.name, version: p.from })), to: got.packages.map((p) => ({ name: p.name, version: p.to })) });
				} catch {
					return refused("unavailable");
				}
				running = { to: input.version, at: Number(now()), phase: "starting" };
				handed = true;
				// After the answer: the install outlasts the console's wait, and the lock is held until it ends.
				void Promise.resolve()
					.then(() => finish(got, input))
					.catch(() => { last = { to: input.version, state: "unknown", reason: "unavailable", at: Number(now()) }; log("host_upgrade", { to: input.version, undo: got.plan.undo, state: "unknown", reason: "unavailable" }); })
					.finally(() => { running = null; held?.release?.(); });
				return { state: "applied", reason: "ready", effects: ["start-upgrade"] };
			} finally {
				if (!handed) held?.release?.();
			}
		},
		/** Where an upgrade asked of this process is, for tests and the log: `{ to, at, phase }` or null, and the last outcome. */
		state: () => ({ running: running ? { ...running } : null, last: last ? { ...last } : null }),
	};
}

/**
 * The upgrade as `start.mjs` wires it: npm beside this node, the receiver's plain restart through `service.mjs` (the
 * planner's render compares with the templates on disk, which the install has just replaced, so the restart after it is
 * the command's own stop and start), and the console unit read as doctor reads it. `shared` is what `makeHostOperations`
 * hands over: the restart, the receiver's planner, the running jobs, the manager and the boot identity.
 */
export function wiredHostUpgrade(shared, { files = {}, host, deployDir, umask, env, service, serviceDeps, home, log, ownEntry = fileURLToPath(new URL("./cli.mjs", import.meta.url)) }) {
	knownUmask(umask);
	const found = npmBesideNode();
	return makeHostUpgrade({
		...shared,
		host,
		deployDir,
		ownEntry,
		env,
		npm: found ? makeNpmRunner({ cli: found.cli, umask, env: npmEnvOf(env) }) : null,
		restartReceiver: async () => (await service()).runService(["restart", "--receiver"], { ...serviceDeps, out: () => {}, err: () => {} }),
		consoleInstalled: () => consoleServiceHere({ service, home, deployDir }),
		stores: () => storeVersions(files),
		log,
	});
}
