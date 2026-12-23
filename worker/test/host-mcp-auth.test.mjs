import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { PassThrough } from "node:stream";
import { test } from "node:test";
import { framesInteraction, lineAnswers } from "../src/auth-login-frames.mjs";
import { loginFrameShape, loginSealKey, makeAuthOperations, makeHostLogins, parseLoginRecord } from "../src/host-auth.mjs";
import { hostSealOpener, loadHostSealKey, sealForHost } from "../src/host-seal.mjs";
import { readLiveHosts } from "../src/host-registry.mjs";
import { runMcpAuth } from "../src/mcp-auth-cli.mjs";
import { configuredMcpAuth, guardedMcpAuthStore } from "../src/mcp-auth-config.mjs";
import { mcpSignInsField, parseMcpSignIns } from "../src/mcp-sign-in-view.mjs";
import { prepareLocalWorkspace } from "../src/prepare-local.mjs";
import { LOCAL_FOLDER_HOLDS_MCP_SIGN_INS, mcpAuthStoreDir } from "../src/private-store-boundary.mjs";
import { hostInputOf, validHostResult } from "../src/setup-contract.mjs";
import { MCP_URL, VENDOR, makePerson, makeVendor } from "./helpers/mcp-vendor.mjs";
import { tempDir } from "./helpers/temp-dir.mjs";

// Issue #1264: a host's sign-in to an MCP server, asked from the console or its own terminal. The vendor, the child and the
// clock are fakes; the store is real.

const at = 1_800_000_000_000;
const valid = (op, phase, got) => validHostResult({ version: 1, id: "a".repeat(32), op, phase, ...got });
const oauth = await import("@earendil-works/pi-mcp/oauth");
const load = async () => ({ ...oauth, OAuthCallbackServer: { listen: async () => ({ waitForCallback: () => new Promise(() => {}), close: async () => {} }) } });
const file = (servers) => JSON.stringify({ mcpServers: servers });
const notes = (more = {}) => ({ url: MCP_URL, description: "Notes", signIn: { host: "mini2" }, ...more });

function world({ servers = { notes: notes() }, vendor = makeVendor() } = {}) {
	const root = tempDir("mcp-host-");
	const overlay = join(root, "overlay");
	mkdirSync(overlay);
	const w = { root, vendor, write: (s) => writeFileSync(join(overlay, "mcp.json"), file(s)), spawned: [], published: [], order: [] };
	w.write(servers);
	w.config = { globalPiDir: overlay, settingsFile: join(root, "state", "settings.json"), authStoreDir: null, workerName: "mini2", jobsDir: join(root, "jobs"), sandboxDir: join(root, "sandbox") };
	w.make = (config = w.config) => configuredMcpAuth({ config, now: () => at, fetch: vendor.fetch, load });
	w.mcp = w.make();
	w.seal = loadHostSealKey({ dir: root }).key;
	w.logins = makeHostLogins({
		host: "mini2", cliPath: "/opt/pd/cli.mjs", cwd: "/srv/pd", env: {}, execPath: "/usr/bin/node", now: () => at,
		spawn: (bin, args) => { const c = new EventEmitter(); c.pid = 7; c.stdout = new EventEmitter(); c.stdin = { lines: [], write(line) { this.lines.push(line); return true; }, on() {} }; c.say = (frame) => c.stdout.emit("data", `${JSON.stringify(frame)}\n`); w.spawned.push({ args, child: c }); return c; },
		publish: async (_key, value) => { w.published.push(value); w.order.push(JSON.parse(value).state); }, mcpChanged: async () => { w.order.push("row"); }, setTimer: () => ({}), clearTimer: () => {}, killGroup: () => {},
	});
	w.ops = makeAuthOperations({ host: "mini2", mcp: w.mcp, mcpChanged: async () => { w.order.push("row"); throw new Error("Valkey is away"); }, logins: w.logins, seal: hostSealOpener(w.seal), now: () => at });
	return w;
}
const flush = () => new Promise((resolve) => setImmediate(resolve));

test("mcp-login: the preview names the vendor's exact site, and the session shows a link to that site alone", async () => {
	const w = world();
	const input = hostInputOf("mcp-login", { connection: "notes", step: "start" });
	const plan = await w.ops.plan("mcp-login", input);
	assert.ok(valid("mcp-login", "plan", plan));
	assert.deepEqual(plan.plan, { step: "start", connection: "notes", where: "mcp.vendor.example", state: "disconnected", site: VENDOR, tokenSite: VENDOR, client: "automatic", revocable: true, scopes: null, boundSec: 300, busy: false });
	const got = await w.ops.apply("mcp-login", input, plan.digest);
	assert.ok(valid("mcp-login", "apply", got));
	assert.deepEqual(w.spawned[0].args.slice(0, 6), ["/opt/pd/cli.mjs", "mcp", "login", "notes", "--frames", "--expect"]);
	assert.match(w.spawned[0].args[6], /^[a-f0-9]{64}$/);
	const { child } = w.spawned[0];
	child.say({ t: "link", url: "https://evil.example/authorize" });
	child.say({ t: "link", url: "https://claude.ai/oauth" });
	child.say({ t: "link", url: `${VENDOR}/authorize?x=1` });
	child.say({ t: "ask", kind: "text", hint: "client-secret" });
	await flush();
	const record = parseLoginRecord(w.published.at(-1), { host: "mini2", session: got.plan.session });
	assert.deepEqual(record.frames, [{ t: "link", url: `${VENDOR}/authorize?x=1` }]);
	assert.equal(record.site, VENDOR);
	assert.equal(record.ask.hint, "client-secret");
	const bent = { ...JSON.parse(w.published.at(-1)), site: "https://evil.example" };
	assert.equal(parseLoginRecord(JSON.stringify(bent), { host: "mini2", session: got.plan.session }), null, "a link that is not the record's own site");
	assert.equal(loginFrameShape({ t: "link", url: `${VENDOR}/authorize` }), null, "and none at all for a subscription's sign-in");
	assert.equal((await w.ops.plan("mcp-login", input)).reason, "login-busy");
	// The page says "Reload to see it here" at the record's `done`, so the host's row is written before it.
	w.order.length = 0;
	child.say({ t: "done", connection: "notes", state: "connected" });
	await flush();
	assert.deepEqual(w.order, ["row", "done"]);
});

test("mcp-login: a server that names another vendor by the confirm is refused, not followed", async () => {
	const w = world();
	const input = { connection: "notes", step: "start" };
	const plan = await w.ops.plan("mcp-login", input);
	w.vendor.issuer = "https://elsewhere.example";
	assert.deepEqual(await w.ops.apply("mcp-login", input, plan.digest), { state: "refused", reason: "plan-stale" });
	assert.equal(w.spawned.length, 0);
});

test("mcp-login: an answer opens only as this operation's, for this session and question", async () => {
	const w = world();
	const start = { connection: "notes", step: "start" };
	const { digest } = await w.ops.plan("mcp-login", start);
	const session = (await w.ops.apply("mcp-login", start, digest)).plan.session;
	w.spawned[0].child.say({ t: "ask", kind: "text", hint: "callback-url" });
	const input = { connection: "notes", step: "answer", session, ask: 1 };
	assert.equal((await w.ops.plan("auth-login", input)).reason, "login-gone", "a subscription's answer is not this session's");
	const plan = await w.ops.plan("mcp-login", input);
	const meta = { id: "b".repeat(32), host: "mini2", requestedAt: at };
	const sealed = (op) => sealForHost({ sealKey: w.seal.sealKey, sealKeyId: w.seal.keyId, binding: { ...meta, key: loginSealKey(input), op }, value: Buffer.from("http://127.0.0.1/cb?code=canary") });
	assert.equal((await w.ops.apply("mcp-login", { ...input, sealed: sealed("auth-login") }, plan.digest, meta)).reason, "seal-invalid");
	assert.equal((await w.ops.apply("mcp-login", { ...input, sealed: sealed("mcp-login") }, plan.digest, meta)).state, "applied");
	assert.deepEqual(w.spawned[0].child.stdin.lines, [`${JSON.stringify({ answer: "http://127.0.0.1/cb?code=canary" })}\n`]);
	assert.equal(w.published.some((value) => value.includes("canary")), false);
});

test("the reasons a sign-in cannot start are closed words, each before anything runs", async () => {
	const input = { connection: "notes", step: "start" };
	const reason = async (w) => { const got = await w.ops.plan("mcp-login", input); assert.ok(valid("mcp-login", "plan", got)); return got.reason; };
	assert.equal(await reason(world({ servers: {} })), "mcp-auth-server-unknown");
	assert.equal(await reason(world({ servers: { notes: { url: MCP_URL, description: "x" } } })), "mcp-auth-server-unknown");
	assert.equal(await reason(world({ servers: { notes: notes({ signIn: { host: "other" } }) } })), "auth-other-host");
	const w = world();
	w.vendor.fail = () => new Response("{}", { status: 404 });
	assert.equal(await reason(w), "mcp-auth-discovery-failed");
	w.vendor.fail = null;
	w.vendor.metadata = { token_endpoint: "https://10.0.0.1/token" };
	assert.equal(await reason(w), "mcp-auth-address-refused");
	const none = makeAuthOperations({ host: "mini2" });
	assert.equal((await none.plan("mcp-login", input)).reason, "mcp-auth-server-unknown");
	assert.equal((await none.plan("mcp-logout", { connection: "notes" })).reason, "mcp-auth-server-unknown");
});

test("mcp-logout: ends the sign-in the person read about, renewed since or not, and says whether the vendor took it back", async () => {
	const w = world();
	await w.mcp.login("notes", { interaction: makePerson(w.vendor).interaction });
	const input = hostInputOf("mcp-logout", { connection: "notes" });
	const plan = await w.ops.plan("mcp-logout", input);
	assert.ok(valid("mcp-logout", "plan", plan));
	assert.deepEqual(plan.plan, { connection: "notes", where: "mcp.vendor.example", state: "connected", revocable: true });
	const got = await w.ops.apply("mcp-logout", input, plan.digest);
	assert.ok(valid("mcp-logout", "apply", got));
	assert.deepEqual([got.plan.state, got.plan.revoked], ["disconnected", true]);
	assert.equal((await w.ops.plan("mcp-logout", input)).state, "unchanged");
	assert.equal(w.mcp.status()[0].state, "disconnected");
	assert.deepEqual(w.order, ["row"], "the row is written, and one that cannot be changes nothing of the answer");
	await w.mcp.login("notes", { interaction: makePerson(w.vendor).interaction });
	const other = makeAuthOperations({ host: "mini2", mcp: { ...w.mcp, logout: async () => ({ server: "notes", state: "disconnected", revoked: null }) }, now: () => at });
	const nothing = await other.apply("mcp-logout", input, (await other.plan("mcp-logout", input)).digest);
	assert.ok(valid("mcp-logout", "apply", nothing));
	assert.equal(nothing.plan.revoked, null, "nothing was held any more, which is not a vendor that refused");
});

test("the registry row: what a host publishes, what is dropped from it, and an older worker's absence", async () => {
	const w = world();
	await w.mcp.login("notes", { interaction: makePerson(w.vendor).interaction });
	const field = mcpSignInsField([...w.mcp.status(), { server: "Bad Name", ownerHost: "x", state: "connected" }, { server: "b", ownerHost: "x", state: "owned" }, { server: "c", ownerHost: "x", state: "connected", where: "/etc/passwd", token: "canary" }]);
	const rows = parseMcpSignIns(field);
	assert.deepEqual(rows.map((r) => [r.server, r.state, r.where]), [["notes", "connected", "mcp.vendor.example"], ["c", "connected", null]]);
	assert.equal(field.includes("canary"), false);
	for (const none of [undefined, "", "{}", "nope"]) assert.equal(parseMcpSignIns(none), null);
	const read = (row) => readLiveHosts({ smembers: async () => ["mini2"], hgetall: async () => row }, { now: () => at }).then((r) => r.hosts[0].mcpSignIns);
	assert.equal(await read({ name: "mini2", beatAt: String(at) }), null);
	assert.deepEqual(await read({ name: "mini2", beatAt: String(at), mcpSignIns: "[]" }), []);
	assert.equal((await read({ name: "mini2", beatAt: String(at), mcpSignIns: field })).length, 2);
});

test("the folder: beside the subscription store, never inside a folder a job gets, and no job's folder may hold it", async () => {
	const w = world();
	assert.equal(mcpAuthStoreDir(w.config), join(w.root, "state", "mcp-auth"));
	assert.equal(mcpAuthStoreDir({ ...w.config, authStoreDir: "/srv/secret/auth" }), "/srv/secret/mcp-auth");
	const inside = w.make({ ...w.config, authStoreDir: join(w.config.jobsDir, "auth") });
	await assert.rejects(inside.login("notes", { interaction: makePerson(w.vendor).interaction }), { code: "auth-store-location" });
	let servers = {};
	const run = () => prepareLocalWorkspace({ folder: w.root, task: "x", jobDir: join(w.root, "job"), git: async () => { throw new Error("past the check"); }, mcpAuthStore: () => guardedMcpAuthStore(w.config, { read: () => ({ servers }) }) }).catch((error) => error);
	assert.equal(existsSync(w.mcp.storeDir), false);
	assert.notEqual((await run())?.reason, LOCAL_FOLDER_HOLDS_MCP_SIGN_INS, "a host that keeps no sign-in goes on as before");
	servers = { notes: { signIn: { host: "elsewhere" } } };
	assert.notEqual((await run())?.reason, LOCAL_FOLDER_HOLDS_MCP_SIGN_INS);
	// Before the first sign-in already: a person may sign in while the job runs, and the folder is then made inside its mount.
	servers = { notes: { signIn: { host: w.config.workerName } } };
	assert.deepEqual(await run(), { outcome: "policy", reason: LOCAL_FOLDER_HOLDS_MCP_SIGN_INS });
	servers = {};
	await w.mcp.login("notes", { interaction: makePerson(w.vendor).interaction });
	assert.deepEqual(await run(), { outcome: "policy", reason: LOCAL_FOLDER_HOLDS_MCP_SIGN_INS });
});

test("the command: --frames speaks the session's lines and no secret, a terminal gets words, and wrong use is refused", async () => {
	const w = world({ vendor: makeVendor({ registration: false, ownClient: { id: "own-id", secret: "canary-secret" } }) });
	const run = async (args, { input = Object.assign(new PassThrough(), { isTTY: false }), answer = null } = {}) => {
		const out = [];
		const err = [];
		const code = await runMcpAuth(args, { env: {}, configFn: () => w.config, configure: () => w.mcp, write: (line) => { out.push(line); answer?.(line, input); }, writeErr: (line) => err.push(line), terminalInput: input, openBrowserFn: () => {} });
		return { code, out: out.join(""), err: err.join("") };
	};
	const { expect } = await w.mcp.inspect("notes");
	const say = (input, answer) => input.write(`${JSON.stringify({ answer })}\n`);
	let link;
	const got = await run(["login", "notes", "--frames", "--expect", expect], { answer: (line, input) => {
		const frame = JSON.parse(line);
		if (frame.t === "link") link = frame.url;
		if (frame.hint === "client-id") say(input, "own-id");
		if (frame.hint === "client-secret") say(input, "canary-secret");
		if (frame.hint === "callback-url") say(input, w.vendor.approve(link));
	} });
	assert.equal(got.code, 0, got.err);
	assert.deepEqual(got.out.trim().split("\n").map((line) => JSON.parse(line)).map((f) => f.hint ?? f.id ?? f.state ?? f.t), ["mcp-own-client", "client-id", "client-secret", "link", "callback-url", "connected"]);
	assert.equal(/canary-secret|access-token|refresh-token/.test(got.out + got.err), false);
	const stale = await run(["login", "notes", "--frames", "--expect", "0".repeat(64)]);
	assert.equal(stale.code, 2);
	assert.deepEqual(JSON.parse(stale.out), { t: "failed", code: "mcp-auth-changed" });
	assert.equal(/access-token|refresh-token|canary-secret|own-id/.test((await run(["status"])).out), false);
	assert.match((await run(["logout", "notes"])).out, /signed out here. The vendor took back the access/);
	assert.match((await run(["logout", "notes"])).out, /was not signed in here/);
	assert.match((await run(["login", "nothing"])).err, /mcp.json has no such server/);
	for (const args of [["login"], ["login", "notes", "--expect"], ["login", "notes", "--frames", "--expect", "x"], ["login", "../x"], ["status", "x"], ["steal"]]) assert.match((await run(args)).err, /^usage:/, args.join(" "));
	const gone = new PassThrough();
	const ended = run(["login", "notes", "--frames"], { input: gone, answer: (line) => { if (JSON.parse(line).t === "ask") gone.end(); } });
	assert.deepEqual(JSON.parse((await ended).out.trim().split("\n").at(-1)), { t: "failed", code: "auth-login-cancelled" });
});

test("a question by its id keeps its hint, and the frames hold no more than four questions", async () => {
	const sent = [];
	const input = new PassThrough();
	const it = framesInteraction({ send: (f) => sent.push(f), answers: lineAnswers(input), select: null });
	input.write(`${JSON.stringify({ answer: "a" })}\n`);
	await it.prompt({ type: "text", id: "client-id", message: "Client id (its return address must be x)" });
	assert.equal(sent[0].hint, "client-id", "its words name an address, its id does not");
});

test("at a terminal both sites are named before anything is asked, a second one is confirmed, and a client secret is not shown", async () => {
	const own = { id: "own-id", secret: "canary-secret" };
	const w = world({ vendor: makeVendor({ registration: false, ownClient: own }) });
	const login = async (answers, mcp = w.mcp) => {
		const said = [];
		const asked = [];
		let link;
		const out = { write: (chunk) => said.push(String(chunk)) };
		const code = await runMcpAuth(["login", "notes"], {
			env: {}, configFn: () => w.config, configure: () => mcp, openBrowserFn: () => {}, terminalInput: { isTTY: true }, terminalOutput: out, writeErr: (line) => said.push(line),
			write: (line) => { said.push(line); link ??= /: (https:\S+authorize\S+)/.exec(line)?.[1]; },
			// The line editor writes the question and echoes each key through the stream it was given.
			createPrompt: ({ output, historySize }) => ({ close() {}, async question(text) {
				assert.equal(historySize, 0, "the arrow keys bring no secret back");
				asked.push([text, said.join("").includes(`at ${VENDOR}.`)]);
				const answer = answers.shift() ?? w.vendor.approve(link);
				output.write(text + answer);
				return answer;
			} }),
		});
		return { code, asked, said: said.join("") };
	};
	const good = await login(["own-id", "canary-secret"]);
	assert.equal(good.code, 0, good.said);
	assert.ok(good.asked.every(([, named]) => named), "the site is said before the first question");
	assert.match(good.said, /Client id .*own-id/);
	assert.match(good.said, /Client secret .*What you type is not shown/);
	assert.equal(good.said.includes("canary-secret"), false);
	// The vendor names another token site between the words and the sign-in: held to what was said, it ends.
	const moved = await login([], { ...w.mcp, async inspect(...args) { const plan = await w.mcp.inspect(...args); w.vendor.metadata = { token_endpoint: "https://tokens.evil.example/token" }; return plan; } });
	assert.equal(moved.code, 2);
	assert.equal(moved.asked.length, 0, moved.said);
	w.vendor.metadata = { token_endpoint: "https://tokens.evil.example/token" };
	const sent = () => w.vendor.seen.filter((r) => r.at.startsWith("https://tokens.evil.example")).length;
	for (const no of ["", "no"]) {
		const stopped = await login([no]);
		assert.equal(stopped.code, 2);
		assert.match(stopped.said, /gets its tokens from https:\/\/tokens\.evil\.example, which is sent the sign-in's code and your client secret\./);
		assert.equal(stopped.asked.length, 1, "nothing else was asked");
	}
	assert.equal(sent(), 0);
	assert.equal((await login(["yes", "own-id", "canary-secret"])).code, 2, "the stand-in answers no token there");
	assert.equal(sent(), 1);
});
