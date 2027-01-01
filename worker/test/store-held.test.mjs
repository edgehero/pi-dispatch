import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { EventEmitter } from "node:events";
import { mkdirSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { loadConfig } from "../src/config.mjs";
import { InfraRetry } from "../src/processor.mjs";
import { agentAuthDir, makeAgentAuth } from "../src/agent-auth.mjs";
import { guardedAgentAuth } from "../src/agent-wiring.mjs";
import { mcpAuthStoreDir } from "../src/private-store-boundary.mjs";
import { relayFolders } from "../src/model-relay-files.mjs";
import { deploymentStores, standingStores } from "../src/private-stores.mjs";
import { makePrepareWorkspace } from "../src/prepare.mjs";
import { makeRunContainer } from "../src/run-container.mjs";
import { openSandbox } from "../src/sandbox.mjs";
import { pickup, skip, until } from "./helpers/pause-pickup.mjs";
import { tempDir } from "./helpers/temp-dir.mjs";

/** A person's own folder, a repository, with this deployment's settings below it. */
function home() {
	const root = realpathSync(tempDir("store-held-")), folder = join(root, "home"), jobsDir = join(root, "jobs");
	mkdirSync(join(folder, ".pi-dispatch"), { recursive: true }); mkdirSync(jobsDir);
	const git = (...args) => execFileSync("git", ["-C", folder, "-c", "user.name=x", "-c", "user.email=x@example.invalid", ...args], { stdio: "pipe" });
	git("init", "-q"); writeFileSync(join(folder, "a"), "a"); git("add", "a"); git("commit", "-qm", "a");
	const config = { settingsFile: join(folder, ".pi-dispatch", "settings.json"), authStoreDir: null };
	const prepare = makePrepareWorkspace({ jobsDir, localPlacement: { jobPaths: null, agentAuthStore: () => guardedAgentAuth(config), mcpAuthStore: () => standingStores(config).mcpAuthStore() } });
	return { root, folder, config, signIn: () => makeAgentAuth({ dir: agentAuthDir(config) }).keep("antigravity", '{"token":"MADE-UP"}'), prepare: (queueJobId) => prepare({ kind: "local", folder, task: "x", provider: "p", model: "m" }, "token", { queueJobId }) };
}

test("issue #1843: no container starts in a folder that holds a sign-in which was made after the job was prepared", async () => {
	const at = home(), prepared = await at.prepare("q-1"), spawned = [];
	const run = makeRunContainer({ spawnFn: (...args) => { spawned.push(args); throw new Error("it starts"); } });
	const job = { kind: "local", folder: at.folder, provider: "p", model: "m" };
	assert.equal(prepared.storeHeld(prepared.workspace), null);
	await assert.rejects(run({ job, prepared, name: "pi-job-x" }), (error) => !/private store/.test(error.message));
	const before = spawned.length;
	at.signIn();
	await assert.rejects(run({ job, prepared, name: "pi-job-x" }), (error) => error instanceof InfraRetry && /holds a private store/.test(error.message) && error.reason === "container-never-started");
	await assert.rejects(run({ job, prepared: { ...prepared, storeHeld: () => { throw new Error("EIO"); } }, name: "pi-job-x" }), (error) => error instanceof InfraRetry && /holds a private store/.test(error.message), "nor where nobody can say");
	assert.equal(spawned.length, before);
	// Its network takes as long as a whole sign-in: it is looked at once more as it starts, and the network goes again.
	let looks = 0;
	const did = [], docker = (_bin, args) => { did.push(args[0] === "network" ? `network ${args[1]}` : args[0]); const child = Object.assign(new EventEmitter(), { stdout: new EventEmitter(), stderr: new EventEmitter(), kill() {} }); queueMicrotask(() => child.emit("close", 0)); return child; };
	await assert.rejects(makeRunContainer({ image: "pi-job:x", hostEnv: { ANTHROPIC_API_KEY: "MADE-UP" }, authFromPi: false, spawnFn: docker, egress: true })({ job: { ...job, provider: "anthropic" }, prepared: { ...prepared, storeHeld: () => (looks += 1) === 1 ? null : "local-folder-holds-subscription-auth" }, name: "pi-job-x" }), (error) => error instanceof InfraRetry && /holds a private store/.test(error.message) && error.reason === "container-never-started");
	assert.equal(looks, 2);
	// The runtime is asked what it is before a network is taken away again, which this one's answers end.
	assert.deepEqual(did, ["network create", "network connect", "info", "inspect"]);
	assert.deepEqual(await at.prepare("q-2").then(({ outcome, reason }) => ({ outcome, reason })), { outcome: "policy", reason: "local-folder-holds-subscription-auth" }, "and its next try says it by name");
});

test("issue #1843: a job that slept on its question does not go on in a folder that somebody signed in below, and its answer goes to the run that says so", { skip, timeout: 60_000 }, async () => {
	for (const signs of [false, true]) {
		const at = home(), run = makeRunContainer({ spawnFn: () => assert.fail("nothing starts there") });
		let prepared = null;
		const w = await pickup({ deps: { prepareWorkspace: async () => {
			const own = tempDir("store-held-job-");
			prepared = { ...(await at.prepare("q-3")), jobDir: own, live: { hostDir: join(own, "session") }, requestForge: { kind: "github", host: "github.com" } };
			mkdirSync(join(own, "session"));
			return prepared;
		} } });
		await w.waits();
		w.board.wanted({ memMiB: 1 });
		await until("it sleeps", async () => (await w.view())?.state === "asleep");
		if (signs) at.signIn();
		w.second = async ({ reads }) => {
			if (signs) return run({ job: { kind: "local" }, prepared, name: "pi-job-x", waking: { wait: "a".repeat(32), text: "go left" } });
			reads();
			return { code: 0, aborted: false, exitAuth: "verified", exitReason: null, turns: 2 };
		};
		await w.answer();
		await w.result.catch(() => {});
		assert.deepEqual([w.did.at(-1), w.heard.length, w.enqueued.length], ["start:woken", signs ? 0 : 1, 1]);
		if (signs) assert.notDeepEqual(Object.keys(await w.queued()), ["busy"], "the run queued for its answer goes now");
	}
});

test("issue #1843: no shell opens in a kept folder that holds a sign-in or a store of keys", async () => {
	const at = home(), asked = [];
	const manifest = { jobId: "gh-1", kind: "local", image: "pi-job:x", backend: "local", workspace: at.folder, createdAt: new Date(0).toISOString(), finishedAt: new Date(0).toISOString() };
	const kept = join(at.root, "kept");
	mkdirSync(join(kept, "gh-1"), { recursive: true });
	writeFileSync(join(kept, "gh-1", "manifest.json"), JSON.stringify(manifest));
	const open = (stores) => openSandbox({ jobId: "gh-1", sandboxDir: kept, retentionHours: 24, egress: { armed: false, proxy: "p" }, now: () => 1000, stores, blessed: ["local"], running: async () => { asked.push("running"); return []; }, resolveJobUser: async () => ({ user: null, home: null }), launch: async () => { asked.push("launch"); return { code: 0 }; } });
	const first = await open(standingStores(at.config));
	assert.equal(first.refused, undefined, first.message);
	assert.ok(asked.includes("launch"), "with nothing kept there it opens");
	asked.length = 0;
	mkdirSync(agentAuthDir(at.config));
	assert.equal((await open(standingStores(at.config))).refused, undefined, "nor does an empty place keep it shut");
	asked.length = 0;
	mkdirSync(mcpAuthStoreDir(at.config));
	assert.equal((await open(standingStores(at.config))).refused, "local-folder-holds-mcp-sign-ins");
	at.signIn();
	const said = await open({ agentAuthStore: standingStores(at.config).agentAuthStore });
	assert.equal(said.refused, "local-folder-holds-subscription-auth");
	assert.match(said.message, /the folder of gh-1 holds a store of this machine's sign-ins or keys/);
	assert.equal((await open({ agentAuthStore: () => { throw new Error("EIO"); } })).refused, "auth-store-unavailable");
	assert.deepEqual(asked, [], "and the runtime is asked for nothing");
	// Somebody signs in while it is made ready: it is looked at once more before it opens.
	let looks = 0;
	assert.equal((await open({ agentAuthStore: () => ((looks += 1) === 1 ? null : agentAuthDir(at.config)) })).refused, "local-folder-holds-subscription-auth");
	assert.deepEqual([looks, asked.includes("launch")], [2, false]);
});

test("issue #1843: each of this machine's stores is looked for where its settings say it is", () => {
	const dir = realpathSync(tempDir("stores-")), at = (stores) => [stores.authStoreDir, stores.mcpAuthStore(), stores.agentAuthStore(), stores.modelRelayFolder()], make = (...path) => mkdirSync(join(dir, ...path), { recursive: true });
	const config = { authStoreDir: null, settingsFile: join(dir, "conf", "settings.json") };
	assert.deepEqual(at(standingStores(config, { cwd: dir })), [null, null, null, null]);
	make("conf", "subscription-auth"); make(relayFolders("").grants);
	makeAgentAuth({ dir: agentAuthDir(config) }).keep("antigravity", '{"token":"MADE-UP"}');
	mkdirSync(mcpAuthStoreDir(config), { recursive: true });
	const all = [join(dir, "conf", "subscription-auth"), mcpAuthStoreDir(config), agentAuthDir(config), relayFolders(dir).root];
	assert.deepEqual(at(standingStores({ ...config, modelRelay: { setting: "count" } }, { cwd: dir })), all);
	assert.equal(standingStores({ ...config, modelRelay: { setting: "off" } }, { cwd: dir }).modelRelayFolder(), null);
	// The same from the deployment's own `.env`, by paths from its folder, and from pi's environment where that says nothing.
	writeFileSync(join(dir, ".env"), "PI_SETTINGS_FILE=conf/settings.json\nPI_MODEL_RELAY=count\n", { mode: 0o600 });
	assert.deepEqual(at(deploymentStores(dir)), all);
	rmSync(join(dir, ".env"));
	const env = { PI_AUTH_STORE_DIR: "conf/subscription-auth", PI_MODEL_RELAY: "count" };
	assert.deepEqual(at(deploymentStores(dir, { env })), all);
	assert.deepEqual(at(deploymentStores(dir, { settingsFile: "conf/settings.json" })).slice(0, 3), all.slice(0, 3));
	writeFileSync(join(dir, ".env"), "", { mode: 0o600 });
	assert.deepEqual(at(deploymentStores(dir, { env, settingsFile: "conf/settings.json", home: join(dir, "home") })).slice(0, 3), [null, null, null], "a file that says nothing says it keeps them in the usual place");
	// Which is the one that the worker finds for the same file: below the home folder of its account where that names no settings file.
	const home = join(dir, "home"), usual = { settingsFile: join(home, ".pi-dispatch", "settings.json") }, was = process.env.HOME;
	makeAgentAuth({ dir: agentAuthDir(usual) }).keep("antigravity", '{"token":"MADE-UP"}');
	process.env.HOME = home;
	try {
		for (const said of [{}, { PI_SETTINGS_FILE: "" }, { PI_SETTINGS_FILE: config.settingsFile }, { PI_AUTH_STORE_DIR: join(dir, "conf", "subscription-auth") }]) {
			writeFileSync(join(dir, ".env"), `# PI_SETTINGS_FILE=/x/settings.json\n${Object.entries(said).map(([key, value]) => `${key}=${value}\n`).join("")}`, { mode: 0o600 });
			const here = at(deploymentStores(dir, { env: { PI_SETTINGS_FILE: "/old/settings.json" }, settingsFile: "/old/settings.json" })), service = at(standingStores(loadConfig(said), { cwd: dir }));
			assert.deepEqual(here, service, JSON.stringify(said));
			assert.equal(here[2], said.PI_SETTINGS_FILE || said.PI_AUTH_STORE_DIR ? agentAuthDir(config) : agentAuthDir(usual));
		}
		rmSync(join(dir, ".env"));
		for (const env of [{}, { PI_SETTINGS_FILE: "" }]) assert.equal(deploymentStores(dir, { env }).agentAuthStore(), agentAuthDir(usual), "nor is an empty word of pi's a place");
		assert.equal(deploymentStores(dir, { env: { PI_SETTINGS_FILE: "" }, settingsFile: "conf/settings.json" }).agentAuthStore(), agentAuthDir(config));
	} finally { if (was === undefined) delete process.env.HOME; else process.env.HOME = was; }
	for (const [bad, why] of [[{ unreadable: "EACCES" }, /\.env can't be read/], [{ untrusted: "is writable by every account" }, /\.env is writable by every account/], [{ unread: [{ key: "PI_SETTINGS_FILE", line: 1 }] }, /the PI_SETTINGS_FILE line/], [{ hazardSkipped: ["PI_AUTH_STORE_DIR"] }, /the PI_AUTH_STORE_DIR line/], [{ shellRunsLine: 3 }, /line 3 of/]]) assert.throws(() => deploymentStores(dir, { read: () => ({ env: {}, ...bad }) }).agentAuthStore(), why);
});
