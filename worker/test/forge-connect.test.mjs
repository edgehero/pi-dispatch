import assert from "node:assert/strict";
import * as fs from "node:fs";
import { createServer } from "node:http";
import { join } from "node:path";
import { test } from "node:test";
import { askForge, makeForgeConnect } from "../src/forge-connect.mjs";
import { hostSealOpener, loadHostSealKey, sealForHost } from "../src/host-seal.mjs";
import { forgeSealKey, validHostResult } from "../src/setup-contract.mjs";
import { tempDir } from "./helpers/temp-dir.mjs";

// Issue #1362 (DES-MACHINE-MANAGED): a forge connected to a machine in one step.

const at = 1_800_000_000_000;
const id = "a".repeat(32);
const TOKEN = "tok-0123456789abcdef", HOOK = "hook-0123456789abcdef";
const ok = (phase, got) => { assert.equal(validHostResult({ version: 1, id, op: "forge-connect", phase, ...got }), true, JSON.stringify(got)); return got; };

/** A forge of our own: `answers` by path, and what it was asked with. */
async function forge(t, answers) {
	const asked = [];
	const server = createServer((req, res) => {
		asked.push({ path: req.url, headers: req.headers });
		const [status, body, headers = {}] = answers[req.url.split("?")[0]] ?? [404, {}];
		res.writeHead(status, { "content-type": "application/json", ...headers });
		res.end(typeof body === "string" ? body : JSON.stringify(body));
	});
	await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
	t.after(() => new Promise((resolve) => { server.closeAllConnections(); server.close(resolve); }));
	return { url: `http://127.0.0.1:${server.address().port}`, asked };
}

test("a forge is asked who the token is, and says no in three different ways", async (t) => {
	const gl = await forge(t, { "/api/v4/user": [200, { id: 7, username: "pi-bot" }], "/api/v4/personal_access_tokens/self": [200, { scopes: ["api", "read_user"] }] });
	assert.deepEqual(await askForge({ forge: "gitlab", url: `${gl.url}/`, token: TOKEN }), { account: "pi-bot" });
	assert.equal(gl.asked[0].headers["private-token"], TOKEN);
	const less = await forge(t, { "/api/v4/user": [200, { id: 7, username: "pi-bot" }], "/api/v4/personal_access_tokens/self": [200, { scopes: ["read_api"] }] });
	assert.deepEqual(await askForge({ forge: "gitlab", url: less.url, token: TOKEN }), { refusal: "forge-scope" });
	const old = await forge(t, { "/api/v4/user": [200, { id: 7, username: "pi-bot" }] });
	assert.deepEqual(await askForge({ forge: "gitlab", url: old.url, token: TOKEN }), { account: "pi-bot" }, "one that does not say its scopes");
	for (const kind of ["gitlab", "forgejo", "azure"]) {
		const path = { gitlab: "/api/v4/user", forgejo: "/api/v1/user", azure: "/_apis/connectionData" }[kind];
		const no = await forge(t, { [path]: [401, {}] });
		assert.deepEqual(await askForge({ forge: kind, url: no.url, token: TOKEN }), { refusal: "forge-refused" }, kind);
		const page = await forge(t, { [path]: [200, "<html>portal</html>", { "content-type": "text/html" }] });
		assert.deepEqual(await askForge({ forge: kind, url: page.url, token: TOKEN }), { refusal: kind === "azure" ? "forge-refused" : "forge-unreachable" }, `${kind}: a sign-in page`);
		const moved = await forge(t, { [path]: [302, {}, { location: `${gl.url}/api/v4/user` }] });
		const before = gl.asked.length;
		assert.deepEqual(await askForge({ forge: kind, url: moved.url, token: TOKEN }), { refusal: "forge-unreachable" }, kind);
		assert.equal(gl.asked.length, before, `${kind}: a token never follows a redirect`);
		assert.deepEqual(await askForge({ forge: kind, url: "http://127.0.0.1:1", token: TOKEN }), { refusal: "forge-unreachable" }, kind);
	}
	const repo = await forge(t, { "/api/v1/user": [403, {}] });
	assert.deepEqual(await askForge({ forge: "forgejo", url: repo.url, token: TOKEN }), { refusal: "forge-bot-id" });
	assert.deepEqual(await askForge({ forge: "forgejo", url: repo.url, token: TOKEN, botId: "12" }), { account: null });
	const az = await forge(t, { "/_apis/connectionData": [200, { authenticatedUser: { id: "guid", properties: { Account: { $value: "Pi@Example.com" } } } }] });
	assert.deepEqual(await askForge({ forge: "azure", url: az.url, token: TOKEN }), { account: "pi@example.com" });
});

function world({ env = "PI_CONCURRENCY=2\n", ask = async () => ({ account: "pi-bot" }), receiver = "ok", bootCheck = () => {}, managed = true } = {}) {
	const dir = fs.realpathSync(tempDir("forge-connect-"));
	fs.writeFileSync(join(dir, ".env"), env, { mode: 0o600 });
	const { key } = loadHostSealKey({ dir });
	const calls = [];
	const op = makeForgeConnect({
		host: "worker-a", managed, now: () => at, seal: hostSealOpener(key), ask: async (a) => { calls.push(["ask", a]); return ask(a); },
		envFile: { dir, fs, uid: process.geteuid?.(), platform: process.platform, processEnv: {}, bootCheck },
		receiver: receiver === null ? null : { plan: async () => (receiver === "none" ? { refusal: "missing-service" } : { digest: "x" }), apply: async () => { calls.push(["receiver"]); return { state: receiver === "fails" ? "refused" : "applied", reason: receiver === "fails" ? "process-failed" : "ready" }; } },
		restart: { schedule: (o) => { calls.push(["restart", o.mode]); return true; } },
	});
	const seal = (input, { value = JSON.stringify({ token: TOKEN, hook: HOOK }), over = {} } = {}) => sealForHost({ sealKey: key.sealKey, sealKeyId: key.keyId, binding: { id, host: "worker-a", key: forgeSealKey(input.forge), op: "forge-connect", requestedAt: at, ...over }, value });
	const run = async (input, opts) => { const plan = ok("plan", await op.plan(input)); return plan.state === "planned" ? ok("apply", await op.apply({ ...input, sealed: seal(input, opts) }, opts?.expected ?? plan.digest, { id, host: "worker-a", requestedAt: at })) : plan; };
	return { dir, op, run, calls, env: () => fs.readFileSync(join(dir, ".env"), "utf8") };
}
const GITLAB = { forge: "gitlab", url: "https://gitlab.example.com" };

test("the address, both secrets and the way of checking go into the file together, after the forge said who it is", async () => {
	const w = world();
	const got = await w.run(GITLAB);
	assert.equal(got.state, "applied", got.reason);
	assert.deepEqual(got.effects, ["write-env", "restart-receiver", "restart-scheduled"]);
	assert.equal(got.plan.account, "pi-bot");
	for (const line of ["PI_CONCURRENCY=2", "GITLAB_URL=https://gitlab.example.com", `GITLAB_TOKEN=${TOKEN}`, `GITLAB_WEBHOOK_SECRET=${HOOK}`, "GITLAB_WEBHOOK_MODE=token"]) assert.ok(w.env().split("\n").includes(line), line);
	assert.deepEqual(w.calls.map(([what]) => what), ["ask", "receiver", "restart"]);
	assert.doesNotMatch(JSON.stringify(got), /tok-0|hook-0/);
	const again = world({ env: "GITLAB_WEBHOOK_MODE=signature\nGITLAB_WEBHOOK_SECRET=whsec_made-by-gitlab\n" });
	const signed = await again.run(GITLAB);
	assert.deepEqual([signed.state, signed.plan.keepsHook, got.plan.keepsHook], ["applied", true, false]);
	assert.match(again.env(), /^GITLAB_WEBHOOK_MODE=signature$/m, "the way a person chose is kept");
	assert.match(again.env(), /^GITLAB_WEBHOOK_SECRET=whsec_made-by-gitlab$/m, "and so is the signing token, which GitLab alone can make");
	assert.ok(again.env().includes(`GITLAB_TOKEN=${TOKEN}`));
	const fj = world();
	await fj.run({ forge: "forgejo", url: "https://codeberg.org", botId: "12" });
	assert.match(fj.env(), /^FORGEJO_BOT_ID=12$/m);
	const az = world();
	await az.run({ forge: "azure", url: "https://dev.azure.com/acme" });
	assert.match(az.env(), /^AZURE_WEBHOOK_MODE=basic$/m);
});

test("nothing is written where the forge says no, the seal is another's, or the worker would not start with it", async () => {
	for (const reason of ["forge-refused", "forge-scope", "forge-unreachable"]) {
		const w = world({ ask: async () => ({ refusal: reason }) });
		assert.equal((await w.run(GITLAB)).reason, reason);
		assert.equal(w.env(), "PI_CONCURRENCY=2\n");
	}
	for (const [why, opts, reason] of [
		["another request's", { over: { id: "b".repeat(32) } }, "seal-invalid"], ["another forge's", { over: { key: forgeSealKey("azure") } }, "seal-invalid"], ["another operation's", { over: { op: "env-set" } }, "seal-invalid"],
		["no pair", { value: JSON.stringify({ token: TOKEN }) }, "seal-invalid"], ["more than the pair", { value: JSON.stringify({ token: TOKEN, hook: HOOK, path: "/x" }) }, "seal-invalid"], ["another plan", { expected: "0".repeat(64) }, "plan-stale"],
	]) {
		const w = world();
		assert.equal((await w.run(GITLAB, opts)).reason, reason, why);
		assert.deepEqual([w.env(), w.calls], ["PI_CONCURRENCY=2\n", []], why);
	}
	const line = world();
	assert.equal((await line.run(GITLAB, { value: JSON.stringify({ token: "a\nPI_ON_FAILURE=/tmp/x", hook: HOOK }) })).state, "refused");
	assert.equal(line.env(), "PI_CONCURRENCY=2\n", "a second line in a token is no second setting");
	const boot = world({ bootCheck: (env) => { if (env.GITLAB_URL) throw new Error("no"); } });
	assert.equal((await boot.run(GITLAB)).reason, "invalid-value");
	assert.equal(boot.env(), "PI_CONCURRENCY=2\n");
});

test("a machine without a receiver, one whose receiver does not come back, and one started by hand each say so", async () => {
	const none = await world({ receiver: "none" }).run(GITLAB);
	assert.deepEqual([none.state, none.plan.receiver, none.effects], ["applied", "none", ["write-env", "restart-scheduled"]]);
	const fails = await world({ receiver: "fails" }).run(GITLAB);
	assert.deepEqual([fails.state, fails.reason], ["partial", "process-failed"]);
	const hand = await world({ managed: false }).run(GITLAB);
	assert.deepEqual([hand.state, hand.plan.managed, hand.effects], ["applied", false, ["write-env", "restart-receiver"]]);
});
