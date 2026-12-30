/** Issue #1762: the first login of a machine from Set up (setup-login.mjs). No npm, provider or service is asked: each is a fake. */
import assert from "node:assert/strict";
import { chmodSync, existsSync, mkdirSync, readFileSync, realpathSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import test from "node:test";
import { LOGIN_NOTICES } from "../src/auth-login-frames.mjs";
import { CLAUDE_PACKAGE, LOGINS_FILE, OVERLAY_DIR, ensureLoginFiles, loginsHere, runSetupLogin } from "../src/setup-login.mjs";
import { COMMUNITY_AUTH_ADAPTERS } from "../src/community-auth-metadata.mjs";
import { newSetupReady, writeSetupReady } from "../src/setup-ready.mjs";
import { acquireSetupLock } from "../src/setup-lock.mjs";
import { tempDir } from "./helpers/temp-dir.mjs";

const AT = Date.UTC(2026, 11, 29, 9);
const PACKAGE = { adapter: "pi-anthropic-oauth@0.3.11", root: "/srv/pi-global/packages/claude-oauth--0.3.11--ab", digest: "c".repeat(64) };
function machine({ yes = true, worker = "to-do", dotenv = "WEBHOOK_SECRET=x\n", staged = [], loginCode = 0 } = {}) {
	const dir = realpathSync(tempDir("pd-login-"));
	chmodSync(dir, 0o700);
	writeFileSync(join(dir, ".env"), dotenv, { mode: 0o600 });
	const doc = newSetupReady({ at: AT, by: "owner" });
	if (yes) writeSetupReady(dir, { ...doc, parts: { ...doc.parts, worker: { state: worker } } });
	const m = { dir, frames: [], logins: [], states: {}, stages: 0, restarts: 0, staged: [...staged] };
	m.run = async (argv, more = {}) => {
		m.frames.length = 0;
		return runSetupLogin([...argv, "--frames"], {
			cwd: dir, env: { PATH: "/usr/bin" }, platform: "linux", sleep: async () => {},
			write: (text) => m.frames.push(JSON.parse(text)),
			configFn: (env) => ({ authConnectionsFile: env.PI_AUTH_CONNECTIONS_FILE, globalPiDir: env.PI_GLOBAL_PI_DIR, workerName: "mini1" }),
			configure: () => ({ auth: { status: async ({ only }) => [{ id: only, state: m.states[only] ?? "disconnected" }] } }),
			stage: async () => { m.stages += 1; m.staged.push(PACKAGE); }, stagedOf: () => m.staged,
			restart: async () => { m.restarts += 1; },
			login: async (args, { env }) => { m.logins.push(args); m.env = env; if (loginCode === 0) m.states[args[1]] = "connected"; return loginCode; },
			...more,
		});
	};
	m.file = () => JSON.parse(readFileSync(join(dir, LOGINS_FILE), "utf8"));
	return m;
}

test("a machine with nothing gets its two settings, a login that is its provider's default, and then the ordinary sign-in", async () => {
	const m = machine();
	assert.equal(await m.run(["openai"]), 0);
	assert.deepEqual(m.logins, [["login", "chatgpt", "--frames"]]);
	assert.deepEqual(m.file(), { version: 1, connections: [{ id: "chatgpt", provider: "openai", ownerHost: "mini1", adapter: "openai-chatgpt" }], bindings: { openai: "chatgpt" } });
	assert.equal(statSync(join(m.dir, LOGINS_FILE)).mode & 0o777, 0o600);
	assert.ok(existsSync(join(m.dir, OVERLAY_DIR)));
	const dotenv = readFileSync(join(m.dir, ".env"), "utf8");
	assert.match(dotenv, /^WEBHOOK_SECRET=x$/m);
	assert.ok(dotenv.includes(`PI_AUTH_CONNECTIONS_FILE=${join(m.dir, LOGINS_FILE)}`) && dotenv.includes(`PI_GLOBAL_PI_DIR=${join(m.dir, OVERLAY_DIR)}`), dotenv);
	assert.deepEqual([m.env.PI_AUTH_CONNECTIONS_FILE, m.stages, m.restarts], [join(m.dir, LOGINS_FILE), 0, 0]);
	assert.deepEqual(m.frames, [], "nothing is said that the sign-in does not say");
});

test("Claude's package is named before it is fetched, once, and stands in the row with its checked digest", async () => {
	const m = machine();
	assert.equal(await m.run(["anthropic"]), 0);
	assert.deepEqual(m.frames, [{ t: "notice", id: "package-for-claude" }]);
	assert.ok(LOGIN_NOTICES["package-for-claude"].text.includes(`${CLAUDE_PACKAGE.name} ${CLAUDE_PACKAGE.version}`), "the version it says is the one it fetches");
	assert.equal(COMMUNITY_AUTH_ADAPTERS[`${CLAUDE_PACKAGE.name}@${CLAUDE_PACKAGE.version}`].provider, "anthropic", "and one this release reviewed");
	assert.deepEqual(m.file().connections, [{ id: "claude", provider: "anthropic", ownerHost: "mini1", ...PACKAGE }]);
	assert.equal(await m.run(["anthropic", "--another"]), 0);
	assert.deepEqual([m.frames, m.stages], [[], 1]);
	assert.deepEqual([m.file().connections.map((row) => row.id), m.file().bindings], [["claude", "claude-2"], { anthropic: "claude" }], "a second one is not the default");
	const gone = machine();
	assert.equal(await gone.run(["anthropic"], { stage: async () => { throw new Error("npm ERR! //registry secret-token"); } }), 2);
	assert.deepEqual(gone.frames.at(-1), { t: "failed", code: "auth-package-unavailable" });
	assert.deepEqual([gone.file().connections, gone.logins], [[], []], "nothing is left of it");
	const two = machine({ staged: [PACKAGE, { ...PACKAGE, adapter: "@gotgenes/pi-anthropic-auth@3.4.3" }] });
	await two.run(["anthropic"]);
	assert.deepEqual(two.frames, [{ t: "failed", code: "auth-adapter-conflicting" }]);
});

test("a sign-in that was stopped is gone on with, never a second login; one that is in asks for Add another", async () => {
	const m = machine({ loginCode: 2 });
	assert.equal(await m.run(["openai"]), 2);
	assert.equal(await m.run(["openai", "--another"]), 2);
	assert.deepEqual([m.logins.map((l) => l[1]), m.file().connections.length], [["chatgpt", "chatgpt"], 1]);
	m.states.chatgpt = "connected";
	assert.equal(await m.run(["openai"]), 2);
	assert.deepEqual(m.frames, [{ t: "failed", code: "auth-already-connected" }]);
});

test("Google's terms are a person's to accept first, and no other word is taken", async () => {
	const m = machine();
	assert.equal(await m.run(["google-ai-ultra"]), 2);
	assert.deepEqual([m.frames, existsSync(join(m.dir, LOGINS_FILE))], [[{ t: "failed", code: "auth-terms-missing" }], false]);
	assert.equal(await m.run(["google-ai-ultra", "--accept-terms"]), 0);
	assert.deepEqual(m.file().connections[0], { id: "google", provider: "google-ai-ultra", ownerHost: "mini1", adapter: "google-ai-ultra", client: "pi", acceptsGoogleUnpaidServicesTerms: true });
	for (const argv of [["other"], ["openai", "--yes"], []]) { assert.equal(await m.run(argv), 2); assert.equal(m.frames.at(-1).t, "failed"); }
});

test("what a person set stays, a worker that runs without the settings starts again, and without the yes nothing is written", async () => {
	const own = tempDir("pd-login-own-");
	const mine = join(own, "logins.json");
	writeFileSync(mine, '{"version":1,"connections":[],"bindings":{}}\n', { mode: 0o600 });
	mkdirSync(join(own, "global"));
	const m = machine({ worker: "ready", dotenv: `PI_AUTH_CONNECTIONS_FILE=${mine}\nPI_GLOBAL_PI_DIR=${join(own, "global")}\n` });
	assert.equal(await m.run(["openai"]), 0);
	assert.equal(JSON.parse(readFileSync(mine, "utf8")).connections.length, 1);
	assert.deepEqual([existsSync(join(m.dir, LOGINS_FILE)), m.restarts], [false, 0]);
	const late = machine({ worker: "ready" });
	assert.equal(await late.run(["openai"]), 0);
	assert.equal(late.restarts, 1);
	assert.equal(ensureLoginFiles(late.dir).wrote, false);
	const none = machine({ yes: false });
	assert.equal(await none.run(["openai"]), 2);
	assert.deepEqual([none.frames, readFileSync(join(none.dir, ".env"), "utf8")], [[{ t: "failed", code: "auth-unconfigured" }], "WEBHOOK_SECRET=x\n"]);
});

test("the name and the store of the machine are its own .env's, and its logins are read with no worker there", async () => {
	const m = machine({ dotenv: "PI_WORKER_NAME=studio\nPI_AUTH_STORE_DIR=/srv/private\n" });
	let config = null;
	const configFn = (env) => (config = { authConnectionsFile: env.PI_AUTH_CONNECTIONS_FILE, globalPiDir: env.PI_GLOBAL_PI_DIR, workerName: env.PI_WORKER_NAME, authStoreDir: env.PI_AUTH_STORE_DIR });
	const look = { env: {}, platform: "linux", configFn, configure: () => ({ auth: { status: async () => [{ id: "chatgpt", state: "connected" }] } }) };
	assert.deepEqual(await loginsHere(m.dir, look), [], "a machine with no list of logins has none");
	assert.equal(await m.run(["openai"], { configFn }), 0);
	assert.deepEqual([config.workerName, config.authStoreDir, m.file().connections[0].ownerHost], ["studio", "/srv/private", "studio"]);
	assert.deepEqual(await loginsHere(m.dir, look), [{ id: "chatgpt", provider: "openai", name: null, plan: null, state: "connected", isDefault: true }]);
	writeFileSync(join(m.dir, LOGINS_FILE), "{");
	await assert.rejects(loginsHere(m.dir, look), { loginCode: "auth-policy-invalid" });
});

test("a step that holds this machine's lock is waited for, and said where it takes too long", async () => {
	const m = machine(), lock = acquireSetupLock(m.dir);
	let slept = 0;
	assert.equal(await m.run(["openai"], { sleep: async () => { if (++slept === 3) lock.release(); } }), 0);
	assert.equal(slept, 3);
	const stuck = machine(), held = acquireSetupLock(stuck.dir);
	assert.equal(await stuck.run(["openai"]), 2);
	assert.deepEqual(stuck.frames, [{ t: "failed", code: "auth-setup-busy" }]);
	held.release();
});
