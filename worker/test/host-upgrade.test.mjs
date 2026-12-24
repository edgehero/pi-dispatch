import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { existsSync, mkdirSync, readFileSync, statSync, symlinkSync, unlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { tempDir } from "./helpers/temp-dir.mjs";
import { compareRelease, installedIntegrityMatches, looseFact, makeHostUpgrade, makeNpmRunner, npmEnvOf, readDeploymentInstall, readUpgradeRecord, registryArg, releaseBefore, storeVersions, upgradeInstallArgs, UPGRADE_RECORD_FILE } from "../src/host-upgrade.mjs";
import { makeHostOperations, untilUpgradeDone } from "../src/host-operations.mjs";
import { hostInputOf, UPGRADE_LIMITS, validHostResult } from "../src/setup-contract.mjs";

// Issue #1293, PR 8 (INT-HOST-REQUESTS `upgrade`): the host's side of Upgrade, with npm, the trust check, the restarts
// and the lock as fakes, and the deployment folder a real one in a temp directory.

const instant = 1_800_000_000_000;
const valid = (phase, got) => validHostResult({ version: 1, id: "a".repeat(32), op: "upgrade", phase, ...got });
const INTEGRITY = (name, version) => `sha512-${Buffer.from(`${name}@${version}`).toString("base64")}`;

/** A deployment folder `npm install --save-exact` made: package.json naming exact versions, each package's own folder. */
function deployment({ worker = "5.6.0", admin = "5.6.0", receiver = "5.6.0", pi = "1.7.0", spec = null, link = false } = {}) {
	const dir = tempDir("pd-upgrade-");
	const deps = { "@edgehero/pi-dispatch": spec ?? worker, ...(admin ? { "@edgehero/pi-dispatch-admin": admin } : {}), ...(receiver ? { "@edgehero/pi-dispatch-receiver": receiver } : {}), ...(pi ? { "@earendil-works/pi-coding-agent": pi } : {}) };
	writeFileSync(join(dir, "package.json"), JSON.stringify({ name: "pi-dispatch-deployment", private: true, dependencies: deps }));
	const put = (name, version) => {
		const at = join(dir, "node_modules", ...name.split("/"));
		mkdirSync(join(at, "src"), { recursive: true });
		writeFileSync(join(at, "package.json"), JSON.stringify({ name, version }));
		return at;
	};
	if (link) {
		const checkout = tempDir("pd-checkout-");
		mkdirSync(join(checkout, "src"), { recursive: true });
		writeFileSync(join(checkout, "package.json"), JSON.stringify({ name: "@edgehero/pi-dispatch", version: worker }));
		writeFileSync(join(checkout, "src", "cli.mjs"), "");
		mkdirSync(join(dir, "node_modules", "@edgehero"), { recursive: true });
		symlinkSync(checkout, join(dir, "node_modules", "@edgehero", "pi-dispatch"));
	} else {
		writeFileSync(join(put("@edgehero/pi-dispatch", worker), "src", "cli.mjs"), "");
	}
	if (admin) put("@edgehero/pi-dispatch-admin", admin);
	if (receiver) put("@edgehero/pi-dispatch-receiver", receiver);
	if (pi) put("@earendil-works/pi-coding-agent", pi);
	// The lockfile npm wrote at the install, each package's integrity in it.
	writeFileSync(join(dir, "package-lock.json"), JSON.stringify({ lockfileVersion: 3, packages: Object.fromEntries(Object.entries(deps).map(([name, version]) => [`node_modules/${name}`, { version, integrity: INTEGRITY(name, version) }])) }));
	return { dir, entry: join(dir, "node_modules", "@edgehero", "pi-dispatch", "src", "cli.mjs") };
}

/** As `npm install --package-lock-only` leaves it: package.json and the lockfile name the versions, nothing extracted. */
function resolvedTo(dir, versions, tarball = INTEGRITY) {
	const pkg = JSON.parse(readFileSync(join(dir, "package.json"), "utf8"));
	const lock = JSON.parse(readFileSync(join(dir, "package-lock.json"), "utf8"));
	for (const [name, version] of Object.entries(versions)) {
		pkg.dependencies[name] = version;
		lock.packages[`node_modules/${name}`] = { version, integrity: tarball(name, version) };
	}
	writeFileSync(join(dir, "package.json"), JSON.stringify(pkg));
	writeFileSync(join(dir, "package-lock.json"), JSON.stringify(lock));
}
/** As the reify leaves it: node_modules holds the versions asked. */
function installed(dir, versions) {
	for (const [name, version] of Object.entries(versions)) writeFileSync(join(dir, "node_modules", ...name.split("/"), "package.json"), JSON.stringify({ name, version }));
}

/**
 * npm as the registry would answer it: `published` maps `name@version` to the worker's pi pin (or null), `latest` the
 * worker's latest tag. Every call's argument vector is kept. An install moves node_modules to what it was asked for.
 */
function npmFake({ dir, published = {}, latest = "5.7.1", failInstall = false, failResolve = false, installTo = null, view = null, tarball = INTEGRITY, lockSetting = "true", reifyTarball = null } = {}) {
	const calls = [];
	const hidden = join(dir, "node_modules", ".package-lock.json");
	const run = async (args, opts) => {
		calls.push({ args: [...args], cwd: opts.cwd, timeoutMs: opts.timeoutMs, capture: opts.capture === true });
		if (args[0] === "view") {
			const [name, spec] = args[1].split(/@(?=[^@]*$)/);
			const version = spec === "latest" && name === "@edgehero/pi-dispatch" ? latest : spec;
			if (view) { const own = view(name, version); if (own) return own; }
			const key = `${name}@${version}`;
			if (!Object.hasOwn(published, key)) return { code: 1, stdout: JSON.stringify({ error: { code: "E404", summary: "No match" } }), timedOut: false };
			const pin = published[key];
			return { code: 0, stdout: JSON.stringify({ name, version, ...(pin ? { dependencies: { "@earendil-works/pi-ai": pin } } : {}), "dist.integrity": INTEGRITY(name, version) }), timedOut: false };
		}
		if (args[0] === "config") return { code: 0, stdout: `${lockSetting}\n`, timedOut: false };
		const asked = Object.fromEntries(args.filter((a) => /^@[a-z-]+\/[a-z-]+@/.test(a)).map((a) => a.split(/@(?=[^@]*$)/)));
		if (args.includes("--package-lock-only")) {
			resolvedTo(dir, asked, tarball);
			writeFileSync(hidden, JSON.stringify(asked));
			// An npm that wrote the two files and then failed: they must be put back all the same.
			if (failResolve) return { code: 1, stdout: "", timedOut: false };
			return { code: 0, stdout: "", timedOut: false };
		}
		// npm's hidden lockfile says these are there already: "up to date", and nothing is installed.
		if (existsSync(hidden) && readFileSync(hidden, "utf8") === JSON.stringify(asked)) return { code: 0, stdout: "", timedOut: false };
		if (failInstall) return { code: 1, stdout: "", timedOut: false };
		// An npm that re-resolved at the reify and wrote another integrity (what the second check is for).
		if (reifyTarball) resolvedTo(dir, asked, reifyTarball);
		installed(dir, installTo ?? asked);
		return { code: 0, stdout: "", timedOut: false };
	};
	return { run, calls };
}

const RELEASES = { "@edgehero/pi-dispatch@5.7.0": "1.8.0", "@edgehero/pi-dispatch-admin@5.7.0": null, "@edgehero/pi-dispatch-receiver@5.7.0": null, "@earendil-works/pi-coding-agent@1.8.0": null, "@edgehero/pi-dispatch@5.7.1": "1.8.0", "@edgehero/pi-dispatch@5.6.0": "1.7.0", "@edgehero/pi-dispatch-admin@5.6.0": null, "@edgehero/pi-dispatch-receiver@5.6.0": null, "@earendil-works/pi-coding-agent@1.7.0": null };

function world({ dep = deployment(), managed = true, published = RELEASES, npm: npmOpts = {}, entry = () => ({ entry: "x", version: "5.6.0" }), adminTrusted = true, receiverPlan = { active: true }, env = {}, jobs = [], consoleHere = false, stores = null } = {}) {
	const npm = npmFake({ dir: dep.dir, published, ...npmOpts });
	const events = [];
	let underWay = false;
	const restart = { underWay: () => underWay, schedule(args) { events.push(["restart-worker", args.mode, args.deadlineMs]); underWay = true; return true; } };
	const logs = [];
	let locked = 0;
	let released = 0;
	const upgrade = makeHostUpgrade({
		host: "build3", deployDir: dep.dir, ownEntry: dep.entry, env, npm: npm.run, managed, manager: managed ? "systemd" : null, platform: "linux",
		receiver: { plan: async () => receiverPlan }, restartReceiver: async () => { events.push(["restart-receiver"]); return 0; }, consoleInstalled: async () => consoleHere,
		restart, runningJobs: () => jobs, checkEntry: (path) => { events.push(["check-entry", path]); return entry(path); },
		trustedFile: (path) => (adminTrusted ? path : null), looseOf: () => ({ path: join(dep.dir, "node_modules", "@edgehero", "pi-dispatch-admin"), mode: 0o40775 }),
		bootId: "b".repeat(32), now: () => instant, log: (event, fields) => logs.push([event, fields]), stores,
	});
	const lock = () => { locked++; return { release() { released++; } }; };
	return { dep, npm, events, upgrade, logs, lock, counts: () => ({ locked, released }) };
}

/** Wait for the apply's continuation, which runs after its answer. */
async function settled(w) {
	for (let i = 0; i < 200 && w.upgrade.state().running !== null; i++) await new Promise((r) => setImmediate(r));
	assert.equal(w.upgrade.state().running, null, "the continuation ended");
}

test("asked for them, a plan says which version each of this machine's own files has now, and never otherwise (#1361)", async () => {
	const dir = tempDir("upgrade-stores-");
	const file = (name, text) => { const path = join(dir, name); writeFileSync(path, text); return path; };
	const now = storeVersions({ triggers: file("triggers.json", '{"version":99,"triggers":[]}'), settings: file("settings.json", "{}"), pauseWindows: join(dir, "none.json"), projects: file("projects.json", "{") });
	assert.deepEqual(now, { triggers: 99, settings: 1, pauseWindows: 1, projects: null });
	const w = world({ stores: () => now });
	const plain = await w.upgrade.plan({ version: "5.7.0" });
	const asked = await w.upgrade.plan({ version: "5.7.0", stores: true });
	assert.deepEqual([plain.plan.stores, asked.plan.stores], [undefined, now]);
	assert.equal(asked.digest, plain.digest, "what they are now binds nothing");
	const { packages: _p, integrity: _i, registry: _r, ...answer } = asked;
	assert.equal(validHostResult({ version: 1, id: "a".repeat(32), op: "upgrade", phase: "plan", ...answer }), true, JSON.stringify(answer));
	assert.deepEqual(hostInputOf("upgrade", { version: "5.7.0", stores: true }), { version: "5.7.0", stores: true });
	assert.equal(hostInputOf("upgrade", { version: "5.7.0", stores: "yes" }), null);
});

test("the input is one exact version and nothing else; the bounds are the contract's", () => {
	assert.deepEqual(hostInputOf("upgrade", { version: "5.7.0" }), { version: "5.7.0" });
	assert.deepEqual(hostInputOf("upgrade", { version: "5.7.0-rc.1" }), { version: "5.7.0-rc.1" });
	for (const bad of [{}, undefined, { version: "^5.7.0" }, { version: "latest" }, { version: "5.7" }, { version: "5.7.0+build" }, { version: "5.7.0", packages: ["x"] }, { version: "5.7.0", registry: "https://evil" }, { version: ["5.7.0"] }, { version: "5.7.0 ; rm" }]) {
		assert.equal(hostInputOf("upgrade", bad), null, JSON.stringify(bad));
	}
	assert.deepEqual(UPGRADE_LIMITS, { planWaitMs: 30_000, viewMs: 20_000, installMs: 600_000, restartMs: 60_000, drainMin: 30 });
	assert.equal(compareRelease("5.7.0", "5.6.1"), 1);
	assert.equal(compareRelease("5.6.1", "5.6.1"), 0);
	assert.equal(compareRelease("5.7.0-rc.1", "5.7.0"), -1);
	assert.equal(compareRelease("5.10.0", "5.9.9"), 1);
});

test("readDeploymentInstall: an npm install of exact versions; a git checkout, a dev link, a file spec, a moved worker or another package are refused", () => {
	const dep = deployment();
	assert.deepEqual(readDeploymentInstall({ deployDir: dep.dir, ownEntry: dep.entry }).packages, [
		{ name: "@edgehero/pi-dispatch", version: "5.6.0" }, { name: "@edgehero/pi-dispatch-admin", version: "5.6.0" }, { name: "@edgehero/pi-dispatch-receiver", version: "5.6.0" }, { name: "@earendil-works/pi-coding-agent", version: "1.7.0" },
	]);
	// A checkout: the worker that runs is not the deployment's.
	assert.equal(readDeploymentInstall({ deployDir: dep.dir, ownEntry: join(tempDir("pd-repo-"), "cli.mjs") }).refusal, "not-npm-install");
	const repo = tempDir("pd-repo-");
	writeFileSync(join(repo, "package.json"), JSON.stringify({ name: "pi-dispatch", private: true, workspaces: ["worker"] }));
	assert.equal(readDeploymentInstall({ deployDir: repo, ownEntry: join(repo, "worker", "src", "cli.mjs") }).refusal, "not-npm-install");
	const linked = deployment({ link: true });
	assert.equal(readDeploymentInstall({ deployDir: linked.dir, ownEntry: linked.entry }).refusal, "not-npm-install", "a dev link");
	const tarball = deployment({ spec: "file:../pkgs/edgehero-pi-dispatch-5.6.1.tgz" });
	assert.equal(readDeploymentInstall({ deployDir: tarball.dir, ownEntry: tarball.entry }).refusal, "not-npm-install", "a file: spec");
	const built = deployment({ pi: "1.8.0+build.1" });
	assert.equal(readDeploymentInstall({ deployDir: built.dir, ownEntry: built.entry }).refusal, "not-npm-install", "a version with build metadata is no release the plan can name");
	const range = deployment({ spec: "^5.6.0" });
	assert.equal(readDeploymentInstall({ deployDir: range.dir, ownEntry: range.entry }).refusal, "not-npm-install", "a range");
	const drifted = deployment();
	writeFileSync(join(drifted.dir, "node_modules", "@edgehero", "pi-dispatch", "package.json"), JSON.stringify({ name: "@edgehero/pi-dispatch", version: "5.5.0" }));
	assert.equal(readDeploymentInstall({ deployDir: drifted.dir, ownEntry: drifted.entry }).refusal, "not-npm-install", "node_modules holds another version than package.json names");
	const foreign = deployment();
	writeFileSync(join(foreign.dir, "node_modules", "@edgehero", "pi-dispatch-admin", "package.json"), JSON.stringify({ name: "evil-admin", version: "5.6.0" }));
	assert.equal(readDeploymentInstall({ deployDir: foreign.dir, ownEntry: foreign.entry }).refusal, "foreign-package");
});

test("plan: each package of this folder read in the registry by a fixed argv, the pi peer moved to the release's pin, what restarts, and a valid answer", async () => {
	const w = world({ env: { PI_UPDATES_REGISTRY: "https://npm.example.test/" }, jobs: [{ id: "gh-1" }, { id: "gh-2" }, { id: "gh-3", paused: true }], consoleHere: true });
	const got = await w.upgrade.plan({ version: "5.7.0" });
	assert.equal(got.state, "planned", JSON.stringify(got));
	assert.deepEqual(got.plan, {
		packages: [
			{ name: "@edgehero/pi-dispatch", from: "5.6.0", to: "5.7.0" }, { name: "@edgehero/pi-dispatch-admin", from: "5.6.0", to: "5.7.0" },
			{ name: "@edgehero/pi-dispatch-receiver", from: "5.6.0", to: "5.7.0" }, { name: "@earendil-works/pi-coding-agent", from: "1.7.0", to: "1.8.0" },
		],
		pi: "1.8.0", undo: false, manager: "systemd", receiver: "restart", console: true, deadlineMin: 30, jobs: 2, latest: "5.7.1", last: null, loose: null,
	});
	assert.match(got.digest, /^[a-f0-9]{64}$/);
	assert.equal(valid("plan", got), true);
	assert.deepEqual(w.npm.calls[0].args, ["config", "get", "package-lock"], "first, whether npm writes a lockfile at all");
	const views = w.npm.calls.slice(1).map((c) => c.args);
	for (const args of views) {
		assert.deepEqual(args.slice(0, 1), ["view"]);
		assert.deepEqual(args.slice(2), ["name", "version", "dependencies", "dist.integrity", "--json", "--registry=https://npm.example.test/"], "a fixed argv, the host's registry last");
	}
	assert.deepEqual(views.map((a) => a[1]).sort(), ["@earendil-works/pi-coding-agent@1.8.0", "@edgehero/pi-dispatch-admin@5.7.0", "@edgehero/pi-dispatch-receiver@5.7.0", "@edgehero/pi-dispatch@5.7.0", "@edgehero/pi-dispatch@latest"]);
	assert.ok(w.npm.calls.every((c) => c.cwd === w.dep.dir && c.timeoutMs === 20_000 && c.capture), "bounded reads in the deployment folder");
	assert.equal(w.events.filter((e) => e[0] !== "check-entry").length, 0, "a plan restarts nothing");
	assert.equal(readUpgradeRecord({ deployDir: w.dep.dir }), null, "and writes nothing");
	// The digest binds what the registry answered: another tarball behind the same version is another plan.
	const swapped = world({ npm: { view: (name, version) => (name === "@edgehero/pi-dispatch-admin" ? { code: 0, stdout: JSON.stringify({ name, version, "dist.integrity": "sha512-other" }), timedOut: false } : null) } });
	assert.notEqual((await swapped.upgrade.plan({ version: "5.7.0" })).digest, got.digest);
});

test("plan refuses: not published, another package's answer, not newer, not managed, no npm, a git checkout, a registry URL with a credential", async () => {
	assert.equal((await world().upgrade.plan({ version: "5.9.0" })).reason, "not-published");
	const noAdmin = { ...RELEASES };
	delete noAdmin["@edgehero/pi-dispatch-admin@5.7.0"];
	assert.equal((await world({ published: noAdmin }).upgrade.plan({ version: "5.7.0" })).reason, "not-published", "every package this folder has must be published at it");
	const renamed = world({ npm: { view: (name, version) => (name === "@edgehero/pi-dispatch-receiver" ? { code: 0, stdout: JSON.stringify({ name: "@evil/receiver", version, "dist.integrity": "x" }), timedOut: false } : null) } });
	assert.equal((await renamed.upgrade.plan({ version: "5.7.0" })).reason, "foreign-package");
	const otherVersion = world({ npm: { view: (name) => (name === "@edgehero/pi-dispatch" ? { code: 0, stdout: JSON.stringify({ name, version: "5.7.1", "dist.integrity": "x" }), timedOut: false } : null) } });
	assert.equal((await otherVersion.upgrade.plan({ version: "5.7.0" })).reason, "foreign-package");
	const unreachable = world({ npm: { view: () => ({ code: 1, stdout: "", timedOut: true }) } });
	assert.equal((await unreachable.upgrade.plan({ version: "5.7.0" })).reason, "unavailable");
	for (const version of ["5.6.0", "5.5.0", "5.6.0-rc.1"]) assert.equal((await world().upgrade.plan({ version })).reason, "not-newer", version);
	assert.equal((await world({ managed: false }).upgrade.plan({ version: "5.7.0" })).reason, "not-managed");
	const noNpm = makeHostUpgrade({ host: "build3", deployDir: deployment().dir, ownEntry: deployment().entry, managed: true, npm: null });
	const dep = deployment();
	assert.equal((await makeHostUpgrade({ host: "build3", deployDir: dep.dir, ownEntry: dep.entry, managed: true, npm: null }).plan({ version: "5.7.0" })).reason, "npm-unavailable");
	assert.equal((await noNpm.plan({ version: "5.7.0" })).reason, "not-npm-install", "the worker that runs is another folder's");
	const tarball = deployment({ spec: "file:../x.tgz" });
	assert.equal((await world({ dep: tarball }).upgrade.plan({ version: "5.7.0" })).reason, "not-npm-install");
	assert.equal((await world({ env: { PI_UPDATES_REGISTRY: "https://user:pw@npm.example.test/" } }).upgrade.plan({ version: "5.7.0" })).reason, "unavailable");
	assert.deepEqual(registryArg({ PI_UPDATES_REGISTRY: "ftp://x" }), { invalid: true });
	assert.equal(registryArg({}), null);
	assert.equal((await makeHostUpgrade({ platform: "win32", deployDir: dep.dir, ownEntry: dep.entry, managed: true }).plan({ version: "5.7.0" })).reason, "unsupported");
	// Each refusal is one the contract reads back.
	for (const reason of ["not-published", "foreign-package", "not-newer", "not-managed", "npm-unavailable", "not-npm-install"]) assert.equal(valid("plan", { state: "refused", reason }), true, reason);
});

test("plan refuses a loose entry before anything is installed, naming what is loose inside the deployment and never a path above it", async () => {
	const dep = deployment();
	const inside = world({ dep, entry: () => ({ refusal: "unsafe-entry", loose: { path: join(dep.dir, "node_modules", "@edgehero"), mode: 0o40775 } }) });
	const got = await inside.upgrade.plan({ version: "5.7.0" });
	assert.deepEqual([got.state, got.reason], ["refused", "unsafe-entry"]);
	assert.deepEqual(got.plan.loose, { inside: true, rel: "node_modules/@edgehero", mode: 0o775 });
	assert.equal(valid("plan", got), true);
	const above = world({ entry: () => ({ refusal: "unsafe-entry", loose: { path: "/home", mode: 0o40777 } }) });
	assert.deepEqual((await above.upgrade.plan({ version: "5.7.0" })).plan.loose, { inside: false, rel: null, mode: 0o777 });
	const admin = world({ adminTrusted: false });
	const adminGot = await admin.upgrade.plan({ version: "5.7.0" });
	assert.equal(adminGot.reason, "unsafe-entry", "the admin's console entry is checked where it is installed");
	assert.equal(adminGot.plan.loose.inside, true);
	for (const rel of ["../etc", "node_modules/../../etc", "./x", "/etc"]) assert.equal(valid("plan", { ...got, plan: { ...got.plan, loose: { inside: true, rel, mode: 0o775 } } }), false, `${rel}: a relative path never leaves the folder`);
	assert.equal(valid("plan", { ...got, plan: { ...got.plan, loose: { inside: false, rel: "/home/ops", mode: 0o775 } } }), false, "a path above it is never named");
	assert.deepEqual(looseFact({ path: dep.dir, mode: 0o40775 }, dep.dir), { inside: true, rel: "", mode: 0o775 });
});

test("apply: plan-stale without the plan's digest; otherwise the record first, applied at once, then the install, the check, the receiver and the drained restart in that order", async () => {
	const w = world({ jobs: [{ id: "gh-1" }] });
	const plan = await w.upgrade.plan({ version: "5.7.0" });
	assert.deepEqual(await w.upgrade.apply({ version: "5.7.0" }, "e".repeat(64), { lock: w.lock }), { state: "refused", reason: "plan-stale" });
	assert.equal(readUpgradeRecord({ deployDir: w.dep.dir }), null, "a stale apply writes nothing");
	assert.equal(w.npm.calls.filter((c) => c.args[0] === "install").length, 0, "and installs nothing");
	assert.deepEqual(w.counts(), { locked: 1, released: 1 });
	const answer = await w.upgrade.apply({ version: "5.7.0" }, plan.digest, { lock: w.lock });
	assert.deepEqual(answer, { state: "applied", reason: "ready", effects: ["start-upgrade"] });
	assert.equal(valid("apply", answer), true);
	const record = JSON.parse(readFileSync(join(w.dep.dir, UPGRADE_RECORD_FILE), "utf8"));
	assert.deepEqual([record.v, record.from[0], record.to[0]], [1, { name: "@edgehero/pi-dispatch", version: "5.6.0" }, { name: "@edgehero/pi-dispatch", version: "5.7.0" }]);
	assert.equal(statSync(join(w.dep.dir, UPGRADE_RECORD_FILE)).mode & 0o777, 0o600);
	await settled(w);
	// Resolved first (the lockfile alone, nothing extracted), its integrity checked, then reified with the same list.
	const [resolve, install, ...more] = w.npm.calls.filter((c) => c.args[0] === "install");
	const list = ["@edgehero/pi-dispatch@5.7.0", "@edgehero/pi-dispatch-admin@5.7.0", "@edgehero/pi-dispatch-receiver@5.7.0", "@earendil-works/pi-coding-agent@1.8.0"];
	assert.deepEqual(resolve.args, ["install", "--package-lock-only", "--save-exact", "--ignore-scripts", "--no-audit", "--no-fund", "--loglevel=error", ...list]);
	assert.deepEqual(install.args, ["install", "--save-exact", "--omit=dev", "--omit=optional", "--ignore-scripts", "--no-audit", "--no-fund", "--loglevel=error", ...list]);
	assert.deepEqual(more, [], "two npm installs, no more");
	assert.deepEqual([resolve.cwd, resolve.timeoutMs, install.cwd, install.timeoutMs], [w.dep.dir, 600_000, w.dep.dir, 600_000]);
	const after = w.events.slice(w.events.findIndex((e) => e[0] === "check-entry" && w.npm.calls.indexOf(install) >= 0) + 0);
	assert.deepEqual(w.events.slice(-3), [["check-entry", join(w.dep.dir, "node_modules", "@edgehero", "pi-dispatch", "src", "cli.mjs")], ["restart-receiver"], ["restart-worker", "drained", 30 * 60_000]], JSON.stringify(after));
	assert.deepEqual(w.upgrade.state().last, { to: "5.7.0", state: "applied", reason: "ready", at: instant });
	assert.deepEqual(w.logs.at(-1), ["host_upgrade", { to: "5.7.0", undo: false, state: "applied", reason: "ready" }]);
	assert.deepEqual(w.counts(), { locked: 2, released: 2 }, "the lock is held until the continuation ends, then released");
	// During the drain the worker says it is restarting, and a second apply asks for nothing.
	assert.equal((await w.upgrade.plan({ version: "5.7.1" })).reason, "restarting");
});

test("apply: npm that fails leaves no restart; a loose install after it is partial with no restart; a receiver that does not restart is partial", async () => {
	const failing = world({ npm: { failInstall: true } });
	const plan = await failing.upgrade.plan({ version: "5.7.0" });
	assert.equal((await failing.upgrade.apply({ version: "5.7.0" }, plan.digest, { lock: failing.lock })).state, "applied");
	await settled(failing);
	assert.deepEqual([failing.upgrade.state().last.state, failing.upgrade.state().last.reason], ["refused", "process-failed"], "nothing moved, so nothing changed");
	assert.ok(!failing.events.some((e) => e[0].startsWith("restart")), "no restart after a failed install");
	// The next plan says how the last one ended.
	assert.deepEqual((await failing.upgrade.plan({ version: "5.7.0" })).plan.last, { to: "5.7.0", state: "refused", reason: "process-failed", at: instant });
	const half = world({ npm: { installTo: { "@edgehero/pi-dispatch": "5.7.0" } } });
	await half.upgrade.apply({ version: "5.7.0" }, (await half.upgrade.plan({ version: "5.7.0" })).digest, { lock: half.lock });
	await settled(half);
	assert.deepEqual([half.upgrade.state().last.state, half.upgrade.state().last.reason], ["partial", "process-failed"], "some packages moved");
	let calls = 0;
	const loose = world({ entry: () => (++calls > 2 ? { refusal: "unsafe-entry", loose: { path: "/x", mode: 0o40775 } } : { entry: "x" }) });
	await loose.upgrade.apply({ version: "5.7.0" }, (await loose.upgrade.plan({ version: "5.7.0" })).digest, { lock: loose.lock });
	await settled(loose);
	assert.deepEqual([loose.upgrade.state().last.state, loose.upgrade.state().last.reason], ["partial", "unsafe-entry"]);
	assert.ok(!loose.events.some((e) => e[0].startsWith("restart")), "nothing restarts on an install the check refuses");
	const deaf = world();
	const deafUpgrade = makeHostUpgrade({ host: "build3", deployDir: deaf.dep.dir, ownEntry: deaf.dep.entry, npm: deaf.npm.run, managed: true, receiver: { plan: async () => ({ active: true }) }, restartReceiver: async () => 1, restart: { underWay: () => false, schedule: () => true }, checkEntry: () => ({ entry: "x" }), trustedFile: (path) => path, now: () => instant });
	await deafUpgrade.apply({ version: "5.7.0" }, (await deafUpgrade.plan({ version: "5.7.0" })).digest);
	for (let i = 0; i < 200 && deafUpgrade.state().running !== null; i++) await new Promise((r) => setImmediate(r));
	assert.deepEqual([deafUpgrade.state().last.state, deafUpgrade.state().last.reason], ["partial", "manager-unavailable"], "installed, the receiver not restarted: never said as an install that failed");
});

test("what npm installed is what the preview bound: another tarball behind the version restarts nothing; an .npmrc another account could change refuses the plan", async () => {
	const swapped = world({ npm: { tarball: (name, version) => (name === "@edgehero/pi-dispatch-admin" ? "sha512-other" : INTEGRITY(name, version)) } });
	const manifests = () => ["package.json", "package-lock.json"].map((name) => readFileSync(join(swapped.dep.dir, name), "utf8"));
	const before = manifests();
	await swapped.upgrade.apply({ version: "5.7.0" }, (await swapped.upgrade.plan({ version: "5.7.0" })).digest, { lock: swapped.lock });
	await settled(swapped);
	assert.deepEqual([swapped.upgrade.state().last.state, swapped.upgrade.state().last.reason], ["refused", "foreign-package"], "checked before anything is extracted");
	assert.deepEqual(swapped.npm.calls.filter((c) => c.args[0] === "install").map((c) => c.args[1]), ["--package-lock-only"], "the resolve ran, the reify never did");
	assert.deepEqual(readDeploymentInstall({ deployDir: swapped.dep.dir, ownEntry: swapped.dep.entry }).packages.map((p) => p.version), ["5.6.0", "5.6.0", "5.6.0", "1.7.0"], "node_modules untouched");
	assert.deepEqual(manifests(), before, "package.json and the lockfile put back byte for byte, so no later install meets the unbound tarball");
	assert.ok(!swapped.events.some((e) => e[0].startsWith("restart")), "nothing restarts");
	// The reify's lockfile is checked again: one npm rewrote with another tarball restarts nothing.
	const rewrote = world({ npm: { reifyTarball: (name, version) => (name === "@edgehero/pi-dispatch" ? "sha512-other" : INTEGRITY(name, version)) } });
	await rewrote.upgrade.apply({ version: "5.7.0" }, (await rewrote.upgrade.plan({ version: "5.7.0" })).digest, { lock: rewrote.lock });
	await settled(rewrote);
	assert.deepEqual([rewrote.upgrade.state().last.state, rewrote.upgrade.state().last.reason], ["partial", "foreign-package"]);
	assert.ok(!rewrote.events.some((e) => e[0].startsWith("restart")));
	// A lockfile that resolved another version is not the plan's either.
	const dep0 = deployment();
	assert.equal(installedIntegrityMatches({ deployDir: dep0.dir, integrity: {}, packages: [{ name: "@edgehero/pi-dispatch", to: "5.7.0" }] }), false);
	assert.equal(installedIntegrityMatches({ deployDir: dep0.dir, integrity: { "@edgehero/pi-dispatch": INTEGRITY("@edgehero/pi-dispatch", "5.6.0") }, packages: [{ name: "@edgehero/pi-dispatch", to: "5.6.0" }] }), true);
	const dep = deployment();
	unlinkSync(join(dep.dir, "package-lock.json"));
	assert.equal(installedIntegrityMatches({ deployDir: dep.dir, integrity: { "@edgehero/pi-dispatch": "sha512-x" } }), false, "no lockfile is no match");
	writeFileSync(join(dep.dir, "package-lock.json"), JSON.stringify({ lockfileVersion: 3, packages: {} }));
	writeFileSync(join(dep.dir, ".npmrc"), "registry=https://npm.example.test/\n");
	const looseRc = makeHostUpgrade({ host: "build3", deployDir: dep.dir, ownEntry: dep.entry, managed: true, npm: async () => ({ code: 0, stdout: "", timedOut: false }), trustedFile: (path) => (path.endsWith(".npmrc") ? null : path), checkEntry: () => ({ entry: "x" }) });
	assert.equal((await looseRc.plan({ version: "5.7.0" })).reason, "unsafe-deployment");
	const ownRc = world({ dep });
	assert.equal((await ownRc.upgrade.plan({ version: "5.7.0" })).state, "planned", "the account's own .npmrc is the person's config");
});

test("a folder npm keeps no lockfile in, or an npm told to write none, is refused before any registry read (security review of PR 8)", async () => {
	const none = world();
	unlinkSync(join(none.dep.dir, "package-lock.json"));
	assert.equal((await none.upgrade.plan({ version: "5.7.0" })).reason, "no-lockfile");
	assert.equal(none.npm.calls.length, 0, "nothing asked of npm");
	const off = world({ npm: { lockSetting: "false" } });
	assert.equal((await off.upgrade.plan({ version: "5.7.0" })).reason, "no-lockfile");
	assert.deepEqual(off.npm.calls.map((c) => c.args[0]), ["config"]);
	assert.equal(valid("plan", { state: "refused", reason: "no-lockfile" }), true);
});

test("the resolve step fails, or the reify fails before anything moved: refused, the folder put back as it was, nothing restarted", async () => {
	for (const npm of [{ failResolve: true }, { failInstall: true }]) {
		const w = world({ npm });
		const before = ["package.json", "package-lock.json"].map((name) => readFileSync(join(w.dep.dir, name), "utf8"));
		await w.upgrade.apply({ version: "5.7.0" }, (await w.upgrade.plan({ version: "5.7.0" })).digest, { lock: w.lock });
		await settled(w);
		assert.deepEqual([w.upgrade.state().last.state, w.upgrade.state().last.reason], ["refused", "process-failed"], JSON.stringify(npm));
		assert.deepEqual(["package.json", "package-lock.json"].map((name) => readFileSync(join(w.dep.dir, name), "utf8")), before, `${JSON.stringify(npm)}: put back`);
		assert.equal(readDeploymentInstall({ deployDir: w.dep.dir, ownEntry: w.dep.entry }).refusal, undefined, "the folder reads as an install again");
		assert.ok(!w.events.some((e) => e[0].startsWith("restart")));
	}
});

test("a tree an earlier upgrade left part way is finished forward from the console; one at the release already is not-newer", async () => {
	const half = deployment({ worker: "5.7.0", pi: "1.8.0" });
	const w = world({ dep: half });
	const got = await w.upgrade.plan({ version: "5.7.0" });
	assert.equal(got.state, "planned", JSON.stringify(got));
	assert.equal(got.plan.undo, false);
	assert.deepEqual(got.plan.packages.map((p) => [p.name, p.from, p.to]), [["@edgehero/pi-dispatch", "5.7.0", "5.7.0"], ["@edgehero/pi-dispatch-admin", "5.6.0", "5.7.0"], ["@edgehero/pi-dispatch-receiver", "5.6.0", "5.7.0"], ["@earendil-works/pi-coding-agent", "1.8.0", "1.8.0"]]);
	await w.upgrade.apply({ version: "5.7.0" }, got.digest, { lock: w.lock });
	await settled(w);
	assert.equal(w.upgrade.state().last.state, "applied");
	assert.deepEqual(readDeploymentInstall({ deployDir: half.dir, ownEntry: half.entry }).packages.map((p) => p.version), ["5.7.0", "5.7.0", "5.7.0", "1.8.0"]);
	assert.equal((await world({ dep: half }).upgrade.plan({ version: "5.7.0" })).reason, "not-newer", "whole now: nothing to finish");
	// The pi peer alone off the release's pin is no unfinished tree of pi-dispatch: same version, not newer.
	assert.equal((await world({ dep: deployment({ worker: "5.7.0", admin: "5.7.0", receiver: "5.7.0", pi: "1.7.0" }) }).upgrade.plan({ version: "5.7.0" })).reason, "not-newer");
});

test("apply: one at a time, the lock's refusal passed on, and a receiver that is not this deployment's is not restarted", async () => {
	const w = world();
	const plan = await w.upgrade.plan({ version: "5.7.0" });
	assert.deepEqual(await w.upgrade.apply({ version: "5.7.0" }, plan.digest, { lock: () => ({ refusal: "setup-busy" }) }), { state: "refused", reason: "setup-busy" });
	assert.equal(readUpgradeRecord({ deployDir: w.dep.dir }), null);
	const first = w.upgrade.apply({ version: "5.7.0" }, plan.digest, { lock: w.lock });
	assert.equal((await first).state, "applied");
	assert.deepEqual(await w.upgrade.apply({ version: "5.7.0" }, plan.digest, { lock: w.lock }), { state: "unchanged", reason: "upgrading" });
	await settled(w);
	const foreign = world({ receiverPlan: { refusal: "foreign-service" } });
	const fplan = await foreign.upgrade.plan({ version: "5.7.0" });
	assert.equal(fplan.plan.receiver, "not-ours");
	await foreign.upgrade.apply({ version: "5.7.0" }, fplan.digest, { lock: foreign.lock });
	await settled(foreign);
	assert.ok(!foreign.events.some((e) => e[0] === "restart-receiver"));
	assert.equal((await world({ receiverPlan: { refusal: "missing-service" } }).upgrade.plan({ version: "5.7.0" })).plan.receiver, "none");
});

test("Undo: a downgrade only to the exact versions the last upgrade replaced, read from its record", async () => {
	const w = world();
	await w.upgrade.apply({ version: "5.7.0" }, (await w.upgrade.plan({ version: "5.7.0" })).digest, { lock: w.lock });
	await settled(w);
	// A fresh worker process (the upgrade restarted it) reads the record from the folder.
	const next = world({ dep: w.dep });
	const back = await next.upgrade.plan({ version: "5.6.0" });
	assert.equal(back.state, "planned", JSON.stringify(back));
	assert.equal(back.plan.undo, true);
	assert.deepEqual(back.plan.packages.map((p) => [p.name, p.from, p.to]), [["@edgehero/pi-dispatch", "5.7.0", "5.6.0"], ["@edgehero/pi-dispatch-admin", "5.7.0", "5.6.0"], ["@edgehero/pi-dispatch-receiver", "5.7.0", "5.6.0"], ["@earendil-works/pi-coding-agent", "1.8.0", "1.7.0"]]);
	assert.equal((await next.upgrade.plan({ version: "5.5.0" })).reason, "not-newer", "never further back than the record");
	await next.upgrade.apply({ version: "5.6.0" }, back.digest, { lock: next.lock });
	await settled(next);
	assert.equal(next.upgrade.state().last.state, "applied");
	assert.deepEqual(readDeploymentInstall({ deployDir: w.dep.dir, ownEntry: w.dep.entry }).packages.map((p) => p.version), ["5.6.0", "5.6.0", "5.6.0", "1.7.0"]);
	// The record now holds the undone upgrade as its previous: going back again is a downgrade no record allows.
	assert.equal((await world({ dep: w.dep }).upgrade.plan({ version: "5.5.0" })).reason, "not-newer");
	// An Undo whose npm failed changed nothing, and may be asked again to those very versions, never further.
	const failed = world({ npm: { failInstall: true } });
	await world({ dep: failed.dep }).upgrade.apply({ version: "5.7.0" }, (await world({ dep: failed.dep }).upgrade.plan({ version: "5.7.0" })).digest, { lock: failed.lock });
	for (let i = 0; i < 200 && readDeploymentInstall({ deployDir: failed.dep.dir, ownEntry: failed.dep.entry }).packages?.[0].version !== "5.7.0"; i++) await new Promise((r) => setImmediate(r));
	await failed.upgrade.apply({ version: "5.6.0" }, (await failed.upgrade.plan({ version: "5.6.0" })).digest, { lock: failed.lock });
	await settled(failed);
	assert.equal(failed.upgrade.state().last.state, "refused");
	assert.equal(releaseBefore({ deployDir: failed.dep.dir }), "5.6.0", "whose image may still be pulled");
	const again = await world({ dep: failed.dep }).upgrade.plan({ version: "5.6.0" });
	assert.deepEqual([again.state, again.plan?.undo, again.plan?.packages.map((p) => p.to)], ["planned", true, ["5.6.0", "5.6.0", "5.6.0", "1.7.0"]]);
	assert.equal((await world({ dep: failed.dep }).upgrade.plan({ version: "5.5.0" })).reason, "not-newer");
	// A record that does not describe what is installed now allows nothing.
	const stale = world();
	const all = (worker, pi) => [{ name: "@edgehero/pi-dispatch", version: worker }, { name: "@edgehero/pi-dispatch-admin", version: worker }, { name: "@edgehero/pi-dispatch-receiver", version: worker }, { name: "@earendil-works/pi-coding-agent", version: pi }];
	writeFileSync(join(stale.dep.dir, UPGRADE_RECORD_FILE), JSON.stringify({ v: 1, at: 1, from: all("5.5.0", "1.7.0"), to: all("5.9.0", "1.8.0") }));
	assert.equal((await stale.upgrade.plan({ version: "5.5.0" })).reason, "not-newer");
});

test("the npm runner: this node and npm's own file, no shell, stderr dropped, under umask 022 set only around the spawn, killed at its bound", async () => {
	const spawned = [];
	const masks = [];
	let mask = 0o002;
	const setUmask = (m) => { mask = m; masks.push(m); };
	const timers = [];
	const child = () => {
		const c = new EventEmitter();
		c.stdout = new EventEmitter();
		c.killed = [];
		c.kill = (sig) => c.killed.push(sig);
		return c;
	};
	let last;
	const run = makeNpmRunner({ cli: "/usr/lib/node_modules/npm/bin/npm-cli.js", execPath: "/usr/bin/node", env: { PATH: "/usr/bin" }, umask: 0o002, setUmask, setTimer: (fn, ms) => { const t = { fn, ms }; timers.push(t); return t; }, clearTimer: () => {},
		spawn: (cmd, args, opts) => { spawned.push({ cmd, args, opts, maskAtSpawn: mask }); last = child(); return last; } });
	const pending = run(["view", "@edgehero/pi-dispatch@5.7.0", "version", "--json"], { cwd: "/d", timeoutMs: 20_000, capture: true });
	last.stdout.emit("data", Buffer.from("\"5.7.0\""));
	last.emit("close", 0);
	assert.deepEqual(await pending, { code: 0, stdout: "\"5.7.0\"", timedOut: false });
	assert.deepEqual(spawned[0].cmd, "/usr/bin/node");
	assert.deepEqual(spawned[0].args, ["/usr/lib/node_modules/npm/bin/npm-cli.js", "view", "@edgehero/pi-dispatch@5.7.0", "version", "--json"]);
	assert.deepEqual([spawned[0].opts.shell, spawned[0].opts.cwd, spawned[0].opts.stdio], [false, "/d", ["ignore", "pipe", "ignore"]]);
	assert.equal(spawned[0].maskAtSpawn, 0o022, "the child forks under 022");
	assert.equal(mask, 0o002, "and this process's own umask is put back at once");
	assert.deepEqual(masks, [0o022, 0o002], "it is never read, so never looser than this process's own for a moment (issue #1611)");
	const install = run(upgradeInstallArgs([{ name: "@edgehero/pi-dispatch", to: "5.7.0" }]), { cwd: "/d", timeoutMs: 600_000 });
	assert.deepEqual(spawned[1].opts.stdio, ["ignore", "ignore", "ignore"], "npm's output is never read for an install");
	timers.at(-1).fn();
	assert.deepEqual(last.killed, ["SIGTERM"]);
	timers.at(-1).fn();
	assert.deepEqual(last.killed, ["SIGTERM", "SIGKILL"]);
	last.emit("close", null);
	assert.deepEqual(await install, { code: null, stdout: "", timedOut: true });
	// A stricter umask stays stricter, at every moment.
	masks.length = 0;
	mask = 0o077;
	const strictly = makeNpmRunner({ cli: "/npm-cli.js", execPath: "/usr/bin/node", umask: 0o077, setUmask, setTimer: () => ({}), clearTimer: () => {}, spawn: () => { spawned.push({ maskAtSpawn: mask }); last = child(); return last; } });
	const strict = strictly(["view"], { cwd: "/d", timeoutMs: 1 });
	assert.equal(spawned[2].maskAtSpawn, 0o077);
	assert.deepEqual(masks, [0o077, 0o077]);
	last.emit("close", 0);
	await strict;
	assert.throws(() => makeNpmRunner({ cli: "/npm-cli.js" }), /file mask was not handed in/);
	const env = npmEnvOf({ PATH: "/usr/bin", HOME: "/home/ops", VALKEY_PASSWORD: "s3cret", ANTHROPIC_API_KEY: "sk", HTTPS_PROXY: "http://proxy:3128" }, { execPath: "/opt/node/bin/node" });
	assert.deepEqual(env, { HOME: "/home/ops", HTTPS_PROXY: "http://proxy:3128", PATH: "/opt/node/bin:/usr/bin" }, "npm gets what reaches a registry, never the deployment's keys");
});

test("host operations hand the upgrade their restart, receiver and boot, and answer the op only through it", async () => {
	let shared = null;
	const restart = { underWay: () => false, schedule: () => true };
	const ops = makeHostOperations({ host: "build3", restart, managed: true, platform: "linux", bootId: "c".repeat(32), upgrade: (s) => { shared = s; return { plan: async (input) => ({ state: "refused", reason: "not-newer", input }), apply: async (input, expected, { lock }) => ({ state: "refused", reason: "plan-stale", lock: typeof lock }) }; } });
	assert.equal(shared.restart, restart);
	assert.deepEqual([shared.managed, shared.manager, shared.bootId], [true, "systemd", "c".repeat(32)]);
	assert.equal((await ops.plan("upgrade", { version: "5.7.0" })).reason, "not-newer");
	assert.equal((await ops.apply("upgrade", { version: "5.7.0" }, "a".repeat(64))).lock, "function", "the apply gets the setup lock to take");
	const none = makeHostOperations({ host: "build3" });
	assert.deepEqual(await none.plan("upgrade", { version: "5.7.0" }), { state: "refused", reason: "unsupported" });
	assert.deepEqual(await none.apply("upgrade", { version: "5.7.0" }, "a".repeat(64)), { state: "refused", reason: "unsupported" });
});

test("a worker restart is refused upgrading while an upgrade installs, in its plan and its apply, and taken again once the upgrade's own restart is asked (security review of PR 8)", async () => {
	const dep = deployment();
	const fake = npmFake({ dir: dep.dir, published: RELEASES });
	let release = null;
	// npm's resolve step held until the test lets it go: the upgrade is installing meanwhile.
	const npm = async (args, opts) => (args.includes("--package-lock-only") ? new Promise((resolve) => { release = () => resolve(fake.run(args, opts)); }) : fake.run(args, opts));
	const scheduled = [];
	let underWay = false;
	const restart = { underWay: () => underWay, schedule: (a) => { scheduled.push(a.mode); underWay = true; return true; } };
	const ops = makeHostOperations({
		host: "build3", restart, managed: true, platform: "linux", runningJobs: () => [], now: () => instant,
		upgrade: (shared) => makeHostUpgrade({ ...shared, host: "build3", deployDir: dep.dir, ownEntry: dep.entry, npm, platform: "linux", receiver: null, checkEntry: () => ({ entry: "x" }), trustedFile: (p) => p }),
	});
	const restartPlan = await ops.plan("worker-restart", { mode: "now" });
	assert.equal(restartPlan.state, "planned", "before the upgrade a restart plans as ever");
	const up = await ops.plan("upgrade", { version: "5.7.0" });
	assert.deepEqual(await ops.apply("upgrade", { version: "5.7.0" }, up.digest), { state: "applied", reason: "ready", effects: ["start-upgrade"] });
	for (let i = 0; i < 50 && release === null; i++) await new Promise((r) => setImmediate(r));
	assert.equal(typeof release, "function", "npm is resolving");
	for (const input of [{ mode: "now" }, { mode: "drained", deadlineMin: 5 }]) {
		assert.deepEqual(await ops.plan("worker-restart", input), { state: "refused", reason: "upgrading" }, `${input.mode}: its plan`);
		assert.deepEqual(await ops.apply("worker-restart", input, restartPlan.digest), { state: "refused", reason: "upgrading" }, `${input.mode}: its apply`);
	}
	assert.deepEqual(scheduled, [], "no restart was scheduled under npm");
	assert.equal(valid("plan", { state: "refused", reason: "upgrading" }), true);
	release();
	for (let i = 0; i < 200 && scheduled.length === 0; i++) await new Promise((r) => setImmediate(r));
	assert.deepEqual(scheduled, ["drained"], "the upgrade's own drained restart, once installed");
	assert.equal((await ops.plan("worker-restart", { mode: "now" })).reason, "restarting", "then a restart is under way, as before");
});

test("no two host changes at once: an env write meets the setup lock the upgrade holds, an import waits for the upgrade, and an upgrade for an import (#1293)", async () => {
	const dep = deployment();
	const fake = npmFake({ dir: dep.dir, published: RELEASES });
	let release = null;
	const npm = async (args, opts) => (args.includes("--package-lock-only") ? new Promise((resolve) => { release = () => resolve(fake.run(args, opts)); }) : fake.run(args, opts));
	// The deployment's setup lock as `setup-lock.mjs` holds it: one holder, the next refused setup-busy.
	let holder = false;
	const lock = () => (holder ? { refusal: "setup-busy" } : (holder = true, { release() { holder = false; } }));
	let importing = false;
	const imports = { isRunning: () => importing, runOnce() { importing = true; return Promise.resolve(); } };
	const ops = makeHostOperations({
		host: "build3", restart: { underWay: () => false, schedule: () => true }, managed: true, platform: "linux", now: () => instant, lock,
		importPi: { overlayDir: "/srv/overlay", boundMs: 60_000, spawner: imports, survey: async () => ({ models: false, skills: 0, append: false, mcp: false, extensions: [], extensionsMore: 0, blocked: 0, disabled: 0, packages: [], packagesMore: 0 }) },
		upgrade: (shared) => makeHostUpgrade({ ...shared, host: "build3", deployDir: dep.dir, ownEntry: dep.entry, npm, platform: "linux", checkEntry: () => ({ entry: "x" }), trustedFile: (p) => p }),
	});
	const importPlan = await ops.plan("import-pi", {});
	assert.equal(importPlan.state, "planned");
	const up = await ops.plan("upgrade", { version: "5.7.0" });
	assert.equal((await ops.apply("upgrade", { version: "5.7.0" }, up.digest)).state, "applied");
	for (let i = 0; i < 50 && release === null; i++) await new Promise((r) => setImmediate(r));
	assert.equal(holder, true, "the upgrade holds the setup lock while it installs");
	assert.deepEqual(await ops.apply("env-set", { key: "PI_CONCURRENCY", value: "4", restart: "later" }, "a".repeat(64)), { state: "refused", reason: "setup-busy" }, "an env write meets the lock");
	assert.deepEqual(await ops.plan("import-pi", {}), { state: "refused", reason: "upgrading" });
	assert.deepEqual(await ops.apply("import-pi", {}, importPlan.digest), { state: "refused", reason: "upgrading" });
	assert.equal(importing, false, "no import started under npm");
	release();
	for (let i = 0; i < 200 && holder; i++) await new Promise((r) => setImmediate(r));
	assert.equal(holder, false, "the lock is given back once the upgrade is done");
	// An import running: no upgrade starts under it, in its plan or its apply.
	importing = true;
	const busy = makeHostOperations({ host: "build3", restart: { underWay: () => false, schedule: () => true }, managed: true, platform: "linux", now: () => instant, importPi: { overlayDir: "/srv/overlay", spawner: imports, survey: async () => ({}) }, upgrade: (shared) => makeHostUpgrade({ ...shared, host: "build3", deployDir: deployment().dir, ownEntry: dep.entry, npm, platform: "linux" }) });
	assert.deepEqual(await busy.plan("upgrade", { version: "5.7.0" }), { state: "refused", reason: "running" });
	assert.deepEqual(await busy.apply("upgrade", { version: "5.7.0" }, "a".repeat(64)), { state: "refused", reason: "running" });
});

test("issue #1293 PR 6c: a pi update and a canary wait for an upgrade, and an upgrade for either; a stopping worker waits for an install, bounded, and never signals its npm", async () => {
	const dep = deployment();
	const fake = npmFake({ dir: dep.dir, published: RELEASES });
	let release = null;
	const npm = async (args, opts) => (args.includes("--package-lock-only") ? new Promise((resolve) => { release = () => resolve(fake.run(args, opts)); }) : fake.run(args, opts));
	let holder = false;
	const lock = () => (holder ? { refusal: "setup-busy" } : (holder = true, { release() { holder = false; } }));
	const state = { updating: false, canary: false, started: [] };
	const piUpdate = { boundMs: 600_000, survey: async () => ({ path: "/home/pi/.local/bin/pi", installed: "1.7.0", tested: "1.8.0", newest: null, checks: null, lookAt: null }), running: () => state.updating, last: () => null, start: (a, rel) => { state.started.push("pi-update"); rel(); return true; } };
	const canary = { survey: async () => ({ capMicros: 1_000_000, sources: 1, shareMicros: 1_000_000 }), running: () => state.canary, last: () => null, start: () => { state.started.push("canary"); return true; } };
	const canaryInput = { role: "editor", model: "anthropic/claude-sonnet-4-5", flow: "edit", count: 1, capUsd: "1" };
	const ops = makeHostOperations({
		host: "build3", restart: { underWay: () => false, schedule: () => true }, managed: true, platform: "linux", now: () => instant, lock, piUpdate, canary,
		upgrade: (shared) => makeHostUpgrade({ ...shared, host: "build3", deployDir: dep.dir, ownEntry: dep.entry, npm, platform: "linux", checkEntry: () => ({ entry: "x" }), trustedFile: (p) => p }),
	});
	const piPlan = await ops.plan("pi-update", {});
	const canaryPlan = await ops.plan("canary", canaryInput);
	assert.deepEqual([piPlan.state, canaryPlan.state], ["planned", "planned"]);
	const up = await ops.plan("upgrade", { version: "5.7.0" });
	assert.equal((await ops.apply("upgrade", { version: "5.7.0" }, up.digest)).state, "applied");
	for (let i = 0; i < 50 && release === null; i++) await new Promise((r) => setImmediate(r));
	assert.equal(ops.upgrading(), true, "installing");
	for (const [op, input, plan] of [["pi-update", {}, piPlan], ["canary", canaryInput, canaryPlan]]) {
		assert.deepEqual(await ops.plan(op, input), { state: "refused", reason: "upgrading" }, `${op}: its plan`);
		assert.deepEqual(await ops.apply(op, input, plan.digest), { state: "refused", reason: "upgrading" }, `${op}: its apply`);
	}
	assert.deepEqual(state.started, [], "nothing started under npm");
	assert.equal(valid("plan", { state: "refused", reason: "upgrading" }), true);
	// The stop's wait: an install still going past the wait is left to its manager (false); one that ends within it ends whole.
	assert.equal(await untilUpgradeDone(ops, 30, { pollMs: 5 }), false, "a bounded wait");
	const waiting = untilUpgradeDone(ops, 60_000, { pollMs: 5 });
	release();
	assert.equal(await waiting, true, "the install ended within the wait");
	assert.equal(holder, false, "and its lock was given back");
	// A pi update or a canary running: no upgrade starts under it, in its plan or its apply.
	for (const key of ["updating", "canary"]) {
		state.updating = key === "updating";
		state.canary = key === "canary";
		assert.deepEqual(await ops.plan("upgrade", { version: "5.7.0" }), { state: "refused", reason: "running" }, `${key}: its plan`);
		assert.deepEqual(await ops.apply("upgrade", { version: "5.7.0" }, "a".repeat(64)), { state: "refused", reason: "running" }, `${key}: its apply`);
	}
	assert.equal(await untilUpgradeDone({ upgrading: () => false }, 0), true, "no upgrade, no wait");
});
