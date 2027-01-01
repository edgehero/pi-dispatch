import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { PassThrough } from "node:stream";
import { mock, test } from "node:test";
import { agentAuthDir, agentAuthPlace, makeAgentAuth } from "../src/agent-auth.mjs";
import { agentSignIns, signInAgent, signInCode, signInFault, talkOver } from "../src/agent-sign-in.mjs";
import { runAgent } from "../src/agent-trial.mjs";
import { LOGIN_NOTICES } from "../src/auth-login-frames.mjs";
import { makeAuthOperations, makeHostLogins, parseLoginRecord } from "../src/host-auth.mjs";
import { hostSealOpener, loadHostSealKey, sealForHost } from "../src/host-seal.mjs";
import { HOST_LIMITS, hostInputOf, validHostResult } from "../src/setup-contract.mjs";
import { tempDir } from "./helpers/temp-dir.mjs";

// Issue #1870: a person signs in to Antigravity for a machine's jobs with a button. The runtime, the child and the clock are fakes; the store, the frames and the sealing are real.

const at = 1_800_000_000_000, SIGN_IN = JSON.stringify({ token: { access_token: "ya29.made-up" }, unified: true }), LINK = "https://accounts.google.com/o/oauth2/auth?x=1";
const valid = (op, phase, got) => validHostResult({ version: 1, id: "a".repeat(32), op, phase, ...got });
const flush = () => new Promise((resolve) => setImmediate(resolve));
const configOf = (root) => ({ jobImage: "pi-job:x", backends: ["local"], settingsFile: join(root, "state", "settings.json"), authStoreDir: null, globalPiDir: join(root, "overlay"), jobsDir: join(root, "jobs"), sandboxDir: null });
/** A runtime in which `containers` run, each with the folders it has. */
const docker = (containers = {}, { code = 0 } = {}) => (_bin, args) => {
	const c = Object.assign(new EventEmitter(), { stdout: new PassThrough(), stderr: new PassThrough(), stdin: new PassThrough(), kill() {} });
	const out = args[0] === "ps" ? Object.keys(containers).join("\n") : JSON.stringify((containers[args.at(-1)] ?? []).map((Source) => ({ Type: "bind", Source })));
	setImmediate(() => { c.stdout.end(out); c.stderr.end(); setImmediate(() => setImmediate(() => c.emit("close", code))); });
	return c;
};

function world({ containers = {}, more = {}, runtimeCode = 0 } = {}) {
	const root = tempDir("host-agent-"), config = { ...configOf(root), ...more }, w = { root, config, spawned: [], published: [], order: [], timers: [] };
	w.auth = makeAgentAuth({ dir: agentAuthDir(config), now: () => at });
	w.seal = loadHostSealKey({ dir: root }).key;
	w.agents = agentSignIns({ config, spawnFn: docker(containers, { code: runtimeCode }), auth: w.auth });
	w.logins = makeHostLogins({
		host: "mini2", cliPath: "/opt/pd/cli.mjs", cwd: "/srv/pd", env: {}, execPath: "/usr/bin/node", now: () => at, killGroup: () => {}, clearTimer: () => {}, setTimer: (_fn, ms) => { w.timers.push(ms); return {}; },
		spawn: (_bin, args) => { const c = Object.assign(new EventEmitter(), { pid: 7, stdout: new EventEmitter(), stdin: { lines: [], write(line) { this.lines.push(line); return true; }, on() {} } }); c.say = (frame) => c.stdout.emit("data", `${JSON.stringify(frame)}\n`); w.spawned.push({ args, child: c }); return c; },
		publish: async (key, value) => { if (!key.startsWith("host:login:")) return; w.published.push(value); w.order.push(JSON.parse(value).state); }, agentChanged: async () => { w.order.push("row"); }, agentEnded: () => { w.order.push("tidy"); },
	});
	w.ops = makeAuthOperations({ host: "mini2", agents: w.agents, agentChanged: async () => { w.order.push("row"); throw new Error("Valkey is away"); }, logins: w.logins, seal: hostSealOpener(w.seal), now: () => at });
	return w;
}
const START = hostInputOf("agent-login", { connection: "antigravity", step: "start" }), OUT = hostInputOf("agent-logout", { connection: "antigravity" });

test("issue #1870: the button starts this machine's own sign-in command, its code goes sealed to it, and the row is written before the page hears that it is done", async () => {
	const w = world(), plan = await w.ops.plan("agent-login", START);
	assert.ok(valid("agent-login", "plan", plan));
	assert.deepEqual(plan.plan, { step: "start", connection: "antigravity", since: null, boundSec: 900, busy: false });
	const got = await w.ops.apply("agent-login", START, plan.digest);
	assert.ok(valid("agent-login", "apply", got));
	assert.deepEqual(w.spawned[0].args, ["/opt/pd/cli.mjs", "agent", "sign-in", "antigravity", "--frames", "--expect", agentAuthPlace(w.config)]);
	assert.ok(w.timers.includes(HOST_LIMITS.agentLoginBoundMs), "the first one on a machine makes an image, so it may take longer than another sign-in");
	const { child } = w.spawned[0], { session } = got.plan;
	child.say({ t: "notice", id: "agent-image" });
	child.say({ t: "link", url: "https://evil.example/o" });
	child.say({ t: "link", url: LINK });
	child.say({ t: "ask", kind: "text", hint: "code" });
	await flush();
	const record = parseLoginRecord(w.published.at(-1), { host: "mini2", session });
	assert.deepEqual([record.connection, record.site, record.frames, record.endsAt - record.startedAt], ["antigravity", null, [{ t: "notice", id: "agent-image" }, { t: "link", url: LINK }], HOST_LIMITS.agentLoginBoundMs]);
	assert.equal((await w.ops.plan("agent-login", START)).reason, "login-busy");

	const answer = { connection: "antigravity", step: "answer", session, ask: 1 }, asked = await w.ops.plan("agent-login", hostInputOf("agent-login", answer)), meta = { id: "b".repeat(32), host: "mini2", requestedAt: at };
	assert.ok(valid("agent-login", "plan", asked));
	const sealed = (op) => sealForHost({ sealKey: w.seal.sealKey, sealKeyId: w.seal.keyId, value: Buffer.from("4/the-code"), binding: { ...meta, key: `antigravity/${session}/1`, op } });
	assert.equal((await w.ops.apply("agent-login", { ...answer, sealed: sealed("auth-login") }, asked.digest, meta)).reason, "seal-invalid", "one that was sealed for another kind of sign-in");
	assert.deepEqual(child.stdin.lines, []);
	assert.equal((await w.ops.apply("agent-login", { ...answer, sealed: sealed("agent-login") }, asked.digest, meta)).state, "applied");
	assert.deepEqual(child.stdin.lines, ['{"answer":"4/the-code"}\n']);
	assert.ok(w.published.every((value) => !value.includes("the-code")));
	w.order.length = 0;
	child.say({ t: "done", state: "connected" });
	for (let i = 0; i < 4; i++) await flush();
	assert.deepEqual(w.order, ["tidy", "row", "done"]);
});

test("issue #1870: nobody is signed in while something runs that could read it, and the answer names it", async () => {
	const w = world(), home = w.root, above = world();
	above.ops = makeAuthOperations({ host: "mini2", agents: agentSignIns({ config: w.config, spawnFn: docker({ "pi-job-abc": [home], "pi-job-elsewhere": [join(home, "code")], other: [home] }), auth: w.auth }), logins: above.logins, seal: hostSealOpener(above.seal), now: () => at });
	const got = await above.ops.plan("agent-login", START);
	assert.ok(valid("agent-login", "plan", got));
	assert.deepEqual([got.state, got.reason, got.plan.above], ["refused", "agent-auth-at-work", ["pi-job-abc"]]);
	assert.equal((await above.ops.apply("agent-login", START, "x")).reason, "agent-auth-at-work", "also where it came after the preview");
	assert.deepEqual(above.spawned, []);

	assert.equal((await world({ runtimeCode: 1 }).ops.plan("agent-login", START)).reason, "unavailable", "a runtime that does not say what runs");
	assert.equal((await (() => { const one = world(); one.config.jobsDir = one.root; return one.ops.plan("agent-login", START); })()).reason, "agent-auth-exposed");
	assert.equal((await world({ more: { backends: ["openshell"] } }).ops.plan("agent-login", START)).reason, "agent-no-runtime");
	assert.equal((await world({ more: { backends: ["openshell"] } }).ops.plan("agent-logout", OUT)).reason, "agent-no-runtime");
	assert.equal((await w.ops.plan("agent-login", { connection: "pi", step: "start" })).reason, "agent-unknown");
	for (const [logins, seal, reason] of [[null, {}, "unsupported"], [w.logins, null, "no-seal-key"]]) assert.equal((await makeAuthOperations({ host: "mini2", agents: w.agents, logins, seal, now: () => at }).plan("agent-login", START)).reason, reason);
});

test("issue #1870: signing out takes away the sign-in a person saw, also one that can't be used, and never one that somebody made since", async () => {
	const w = world();
	const none = await w.ops.plan("agent-logout", OUT);
	assert.ok(valid("agent-logout", "plan", none));
	assert.deepEqual([none.state, none.plan], ["unchanged", { connection: "antigravity", since: null }]);
	w.auth.keep("antigravity", SIGN_IN);
	const plan = await w.ops.plan("agent-logout", OUT);
	assert.deepEqual(plan.plan, { connection: "antigravity", since: at });
	makeAgentAuth({ dir: w.auth.dir, now: () => at + 5 }).keep("antigravity", SIGN_IN);
	assert.equal((await w.ops.apply("agent-logout", OUT, plan.digest)).reason, "plan-stale");
	const now = await w.ops.plan("agent-logout", OUT), got = await w.ops.apply("agent-logout", OUT, now.digest);
	assert.ok(valid("agent-logout", "apply", got));
	assert.deepEqual([got.state, got.plan, existsSync(w.auth.dir), w.order], ["applied", { connection: "antigravity", since: null }, false, ["row"]], "a row that could not be written changes nothing of it");
	w.auth.keep("antigravity", SIGN_IN);
	writeFileSync(join(w.auth.dir, "antigravity.json"), "{", { mode: 0o600 });
	const broken = await w.ops.plan("agent-logout", OUT);
	assert.deepEqual([broken.state, broken.plan.since], ["planned", null]);
	assert.equal((await w.ops.apply("agent-logout", OUT, broken.digest)).state, "applied");
	assert.equal(existsSync(join(w.auth.dir, "antigravity.json")), false);
});

/** The program as it talks, measured with Antigravity 1.6.7: in parts, with the account's address in a question of its own. */
function program({ plans = ["Ultra"], image = true, code = 0, elsewhere = false, before = "", stubborn = false } = {}) {
	const did = { given: [], signals: [], args: null };
	const spawnFn = (_bin, args) => {
		const c = Object.assign(new EventEmitter(), { stdout: new PassThrough(), stderr: new PassThrough(), stdin: new PassThrough() });
		const end = (out, status) => { c.stdout.end(out); c.stderr.end(); setImmediate(() => setImmediate(() => c.emit("close", status))); };
		c.kill = (signal) => { did.signals.push(signal); if (stubborn) end(`${JSON.stringify({ signIn: SIGN_IN, elsewhere: false })}\n`, 0); else end("", null); };
		if (args[0] !== "run") { setImmediate(() => end("", 0)); return c; }
		did.args = args;
		const ask = `\nSelect a plan for lab@example.com:\n${plans.map((name, i) => `  ${i + 1}. ${name}\n`).join("")}Enter plan number (1-${plans.length}, or q to cancel): `;
		c.stdin.on("data", (part) => {
			did.given.push(String(part));
			if (did.given.length === 1) { if (code !== 0) return end('{"signIn":null,"elsewhere":false}\n', 0); c.stderr.write(ask.slice(0, 30)); setImmediate(() => c.stderr.write(ask.slice(30))); } else { c.stderr.write("Signed in as lab@example.com (Ultra).\n"); end(`${JSON.stringify({ signIn: elsewhere ? null : SIGN_IN, elsewhere })}\n`, 0); }
		});
		c.stderr.write(`${before}Open this URL in a browser to sign in with Google:\n\n`);
		setImmediate(() => { c.stderr.write(`  ${LINK.slice(0, 40)}`); setImmediate(() => { c.stderr.write(`${LINK.slice(40)}\n\n`); setImmediate(() => c.stderr.write("Paste the authorization code (or full callback URL) and press enter:\n\n")); }); });
		return c;
	};
	return { did, spawnFn, imageReady: async ({ say }) => { if (!image) say("Building"); return { tag: "agent:1" }; } };
}
/** The command as the worker starts it, with the person's side in `reply(frame, say)`. */
async function pressed(one, reply, { root = tempDir("agent-frames-"), exits = [], place = null, given: more = {} } = {}) {
	const input = new PassThrough(), frames = [], errors = [], config = configOf(root), auth = makeAgentAuth({ dir: agentAuthDir(config), now: () => at });
	const say = (what) => input.write(`${JSON.stringify(what)}\n`);
	const code = await runAgent(["sign-in", "antigravity", "--frames", "--expect", place ?? agentAuthPlace(config)], { config: () => ({ bin: "docker" }), settings: () => config, input, exitProcess: (status) => exits.push(status), on() {}, off() {}, writeErr: (text) => errors.push(text), env: {},
		write: (line) => { const frame = JSON.parse(line); frames.push(frame); reply(frame, say, input); },
		signIn: { signInCode, signInFault, signInAgent: (agent, given) => { one.timeoutMs = given.timeoutMs; return signInAgent(agent, { ...given, spawnFn: one.spawnFn, imageReady: one.imageReady, auth, ...more }); } } });
	return { code, frames, errors, kept: auth.read("antigravity")?.signIn ?? null, auth };
}
const answers = (...given) => (frame, say) => { if (frame.t === "ask") say({ answer: given.shift() }); };

test("issue #1870: what the program says becomes the page's link and questions, and nothing else of its words goes on", async () => {
	const one = program({ image: false }), got = await pressed(one, answers("4/the-code"));
	assert.deepEqual([got.code, got.frames, got.kept], [0, [{ t: "notice", id: "agent-image" }, { t: "link", url: LINK }, { t: "ask", kind: "text", hint: "code" }, { t: "done", state: "connected" }], SIGN_IN]);
	assert.deepEqual(one.did.given, ["4/the-code\n", "1\n"], "one plan is no question");
	assert.ok(Object.hasOwn(LOGIN_NOTICES, "agent-image"));
	assert.ok(!one.did.args.includes("-t"));
	const two = program({ plans: ["Ultra", "Workspace, \u001b[1mTeam\u001b[0m"] }), chosen = await pressed(two, answers("4/the-code", "2"));
	assert.deepEqual(chosen.frames.filter((frame) => frame.t === "ask"), [{ t: "ask", kind: "text", hint: "code" }, { t: "ask", kind: "select", options: [{ n: 1, label: "Ultra" }, { n: 2, label: "Workspace, [1mTeam [0m" }] }]);
	assert.deepEqual([two.did.given, chosen.kept], [["4/the-code\n", "2\n"], SIGN_IN]);
	const other = await pressed(program({ before: "See https://antigravity.google.com/o/terms and https://accounts.google.com.evil.example/o \n" }), answers("4/the-code"));
	assert.deepEqual(other.frames.filter((frame) => frame.t === "link"), [{ t: "link", url: LINK }], "no other address becomes the page's");
	for (const frame of [...got.frames, ...chosen.frames]) assert.ok(!JSON.stringify(frame).includes("lab@example.com"), "the account is not the console's to know");
});

test("issue #1870: Cancel, a wrong code, a plan that is none, a question nobody can read and a worker that is gone change nothing", async () => {
	const ends = async (one, reply, more) => { const got = await pressed(one, reply, more); return [got.code, got.frames.at(-1), got.kept, existsSync(got.auth.dir)]; };
	const cancel = (frame, say) => { if (frame.t === "ask") say({ cancel: true }); };
	assert.deepEqual(await ends(program(), cancel), [1, { t: "failed", code: "auth-login-cancelled" }, null, false]);
	assert.deepEqual(await ends(program(), (frame, say) => { if (frame.t === "ask") { say({ answer: "4/the-code" }); say({ cancel: true }); } }), [1, { t: "failed", code: "auth-login-cancelled" }, null, false]);
	assert.deepEqual(await ends(program({ code: 1 }), answers("wrong")), [1, { t: "failed", code: "agent-auth-refused" }, null, false]);
	assert.equal((await ends(program({ plans: ["A", "B"] }), answers("4/the-code", "7")))[2], null);
	assert.deepEqual(await ends(program({ plans: [] }), answers("4/the-code")), [1, { t: "failed", code: "agent-auth-elsewhere" }, null, false]);
	assert.deepEqual(await ends(program({ elsewhere: true }), answers("4/the-code")), [1, { t: "failed", code: "agent-auth-elsewhere" }, null, false]);
	assert.deepEqual(await ends(program(), (frame, _say, input) => { if (frame.t === "ask") input.end(); }), [1, { t: "failed", code: "auth-login-cancelled" }, null, false]);
	assert.deepEqual(await ends(program({ stubborn: true }), cancel), [1, { t: "failed", code: "auth-login-cancelled" }, null, false], "also where it was done just as a person stopped it");
	assert.deepEqual(await ends(program({ before: `${"x".repeat(99)}\n`.repeat(700) }), answers("4/the-code")), [1, { t: "failed", code: "agent-auth-elsewhere" }, null, false], "a program that goes on talking");
	const broken = { ...program(), imageReady: async () => { throw Object.assign(new Error("x"), { reason: "build-failed" }); } };
	assert.deepEqual(await ends(broken, () => {}), [1, { t: "failed", code: "agent-auth-build-failed" }, null, false]);
	for (const [error, code] of [[{ reason: "stopped" }, "auth-login-cancelled"], [{ reason: "image-older" }, "agent-auth-image-older"], [{ code: "EACCES" }, "agent-auth-unavailable"], [undefined, "agent-auth-unavailable"], [{ code: "agent-auth-busy" }, "agent-auth-busy"]]) assert.equal(signInCode(error), code);
});

test("issue #1870: one that was done just as it was stopped, or as its time was up, is not kept, and no address but Google's is handed on", async () => {
	for (const [stop, code] of [[(ac) => ac.abort(), "auth-login-cancelled"], [() => {}, "auth-login-timeout"]]) {
		const one = program({ stubborn: true }), config = configOf(tempDir("agent-late-")), auth = makeAgentAuth({ dir: agentAuthDir(config), now: () => at }), ac = new AbortController();
		const interaction = { notify: async () => {}, prompt: () => { stop(ac); return new Promise(() => {}); } };
		await assert.rejects(signInAgent("antigravity", { config, bin: "docker", write() {}, interaction, signal: ac.signal, spawnFn: one.spawnFn, imageReady: one.imageReady, auth, timeoutMs: 1 }), (error) => signInCode(error) === code);
		assert.deepEqual([one.did.signals, auth.read("antigravity")], [["SIGTERM"], null]);
	}
	const child = { stderr: new PassThrough(), stdin: new PassThrough() }, links = [];
	void talkOver(child, { notify: async ({ url }) => { links.push(url); }, prompt: () => new Promise(() => {}) }).catch(() => {});
	child.stderr.write(`See https://antigravity.google/terms and https://accounts.google.com.evil.example/o and ${LINK}\n`);
	for (let i = 0; i < 4; i++) await flush();
	assert.deepEqual(links, [LINK]);
});

test("issue #1870: a start is for the sign-in and the key a person saw", async () => {
	const w = world(), plan = await w.ops.plan("agent-login", START);
	w.auth.keep("antigravity", SIGN_IN);
	assert.equal((await w.ops.apply("agent-login", START, plan.digest)).reason, "plan-stale", "somebody signed in since");
	const now = await w.ops.plan("agent-login", START), other = makeAuthOperations({ host: "mini2", agents: w.agents, logins: w.logins, seal: hostSealOpener(loadHostSealKey({ dir: tempDir("agent-key-") }).key), now: () => at });
	assert.equal((await other.apply("agent-login", START, now.digest)).reason, "plan-stale", "what a person pastes would be sealed to another key");
	assert.deepEqual(w.spawned, []);
});

test("issue #1870: a command whose settings name another place than the worker's keeps nothing, and asks nobody", async () => {
	const one = program(), got = await pressed(one, answers("4/the-code"), { place: agentAuthPlace(configOf("/elsewhere")) });
	assert.deepEqual([got.code, got.frames, got.kept, one.did.args], [1, [{ t: "failed", code: "agent-auth-moved" }], null, null]);
	for (const more of [["--frames"], ["--frames", "--expect"], ["--expect", "x", "--frames"]]) assert.equal(await runAgent(["sign-in", "antigravity", ...more], { writeErr() {}, write() {} }), 2, more.join(" "));
});

test("issue #1870: Cancel in the last look, when the program was done, keeps the sign-in in use", async () => {
	const root = tempDir("agent-last-"), old = '{"token":"OLD"}', one = program();
	makeAgentAuth({ dir: agentAuthDir(configOf(root)), now: () => at }).keep("antigravity", old);
	let say = null, looks = 0;
	const spawnFn = (bin, args) => { if (args[0] === "ps" && !args.includes("-a") && ++looks === 2) say({ cancel: true }); return one.spawnFn(bin, args); };
	const got = await pressed({ ...one, spawnFn }, (frame, tell) => { say = tell; if (frame.t === "ask") tell({ answer: "4/the-code" }); }, { root });
	assert.deepEqual([looks, got.code, got.frames.at(-1), got.kept], [2, 1, { t: "failed", code: "auth-login-cancelled" }, old]);
});

test("issue #1870: one that ended before it asked for a code is not said to be Google's no", async () => {
	for (const text of ["", "Error: could not reach accounts.google.com\n"]) {
		const one = program(), spawnFn = (bin, args) => { if (args[0] !== "run") return one.spawnFn(bin, args); const c = Object.assign(new EventEmitter(), { stdout: new PassThrough(), stderr: new PassThrough(), stdin: new PassThrough(), kill() {} }); setImmediate(() => { c.stderr.end(text); c.stdout.end(); setImmediate(() => setImmediate(() => c.emit("close", 125))); }); return c; };
		assert.deepEqual((await pressed({ ...one, spawnFn }, () => {})).frames, [{ t: "failed", code: "agent-auth-no-code" }]);
	}
	// It had asked, and ended while the person looked for the code.
	const one = program(), spawnFn = (bin, args) => { const c = one.spawnFn(bin, args); if (args[0] === "run") one.end = () => { c.stdout.end(); c.stderr.end(); setImmediate(() => c.emit("close", 1)); }; return c; };
	assert.deepEqual((await pressed({ ...one, spawnFn }, (frame) => { if (frame.t === "ask") one.end(); })).frames.at(-1), { t: "failed", code: "agent-auth-no-code" });
});

test("issue #1870: a list of plans that can't be read is no choice, and a plan is shown without an account", async () => {
	for (const list of [Array.from({ length: 9 }, (_, i) => [i + 1, `Plan ${i + 1}`]), [[2, "A"], [3, "B"]], [[1, "A"], [3, "B"]]]) {
		const child = { stderr: new PassThrough(), stdin: new PassThrough() }, asked = [], end = talkOver(child, { notify: async () => {}, prompt: async (what) => { asked.push(what); return "1"; } });
		child.stderr.write(`${list.map(([n, name]) => `  ${n}. ${name}\n`).join("")}Enter plan number (1-9, or q to cancel): `);
		await assert.rejects(end, { code: "agent-auth-elsewhere" });
		assert.deepEqual(asked, []);
	}
	const got = await pressed(program({ plans: ["Workspace (lab@example.com)", "Ultra of lab@example.com", "lab@example.com"] }), answers("4/the-code", "3"));
	assert.deepEqual(got.frames.find((frame) => frame.kind === "select").options, [{ n: 1, label: "Workspace" }, { n: 2, label: "Ultra of" }, { n: 3, label: "Plan 3" }]);
	assert.equal(got.kept, SIGN_IN);
});

test("issue #1870: a container that was being made as it was stopped is taken away once it is there, and one of long ago with it", async () => {
	const ac = new AbortController(), removed = [], config = configOf(tempDir("agent-made-")), auth = makeAgentAuth({ dir: agentAuthDir(config), now: () => at });
	const old = `pi-dispatch-agent-ask-${(Date.now() - 31 * 60_000).toString(36)}-0123abcd`, young = `pi-dispatch-agent-ask-${(Date.now() - 20 * 60_000).toString(36)}-0123abcd`;
	const made = `pi-dispatch-agent-ask-${(Date.now() - 62_000).toString(36)}-0123abcd`, fresh = `pi-dispatch-agent-ask-${(Date.now() - 50_000).toString(36)}-0123abcd`;
	let name = null, looks = 0;
	const spawnFn = (_bin, args) => {
		const c = Object.assign(new EventEmitter(), { stdout: new PassThrough(), stderr: new PassThrough(), stdin: new PassThrough() }), end = (out, code) => { c.stdout.end(out); c.stderr.end(); setImmediate(() => setImmediate(() => c.emit("close", code))); };
		// Docker's own client says something as it is stopped, which is not the program.
		c.kill = () => { c.stderr.write("docker: context canceled\n"); end("", 143); };
		if (args[0] === "run") { name = args[args.indexOf("--name") + 1]; setImmediate(() => ac.abort()); return c; }
		if (args[0] === "rm") removed.push([args.at(-1), looks]);
		const filter = args.find((arg) => /^(?:name|label)=/.test(arg));
		if (args.includes("status=created")) return setImmediate(() => end(`${made}\n${fresh}\n`, 0)), c;
		setImmediate(() => end(filter?.startsWith("label=") ? `${old}\n${young}\nother\n` : filter !== undefined && ++looks === 2 ? `${name}\n` : "", 0));
		return c;
	};
	await assert.rejects(signInAgent("antigravity", { config, bin: "docker", write() {}, interaction: { notify: async () => {}, prompt: () => new Promise(() => {}) }, signal: ac.signal, spawnFn, imageReady: async () => ({ tag: "agent:1" }), auth, wait: async () => {} }), { code: "auth-login-cancelled" });
	assert.deepEqual(removed, [[old, 0], [made, 0], [name, 0], [name, 2]]);
	// The worker looks once more, a minute after the command ended: a busy runtime may make it after the last look.
	const late = [], w = world();
	removed.length = 0;
	agentSignIns({ config, spawnFn, setTimer: (fn, ms) => { late.push([fn, ms]); } }).tidy();
	assert.deepEqual([removed, late[0][1]], [[], 70_000]);
	await late[0][0]();
	assert.deepEqual(removed.map(([one]) => one), [old, made]);
	const plan = await w.ops.plan("agent-login", START);
	await w.ops.apply("agent-login", START, plan.digest);
	w.spawned[0].child.say({ t: "failed", code: "auth-login-cancelled" });
	assert.deepEqual(w.order.at(-1), "tidy");
});

test("issue #1870: a command whose worker is gone ends by itself, and its own limit comes before the worker's", async () => {
	mock.timers.enable({ apis: ["setTimeout"] });
	try {
		const exits = [], one = program(), hangs = { ...one, spawnFn: (bin, args) => { const c = one.spawnFn(bin, args); if (args[0] === "run") c.kill = () => {}; return c; } };
		let gone = false;
		void pressed(hangs, (frame, _say, input) => { if (frame.t === "ask") { input.end(); gone = true; } }, { exits });
		for (let i = 0; i < 200 && !gone; i++) await flush();
		for (let i = 0; i < 5; i++) await flush();
		mock.timers.tick(9_999);
		assert.deepEqual([gone, exits], [true, []]);
		mock.timers.tick(1);
		assert.deepEqual([exits, hangs.timeoutMs], [[1], HOST_LIMITS.agentLoginBoundMs - 10_000]);
	} finally { mock.timers.reset(); }
});

test("issue #1870: a sign-in that is in use stays until the new one is there", async () => {
	const root = tempDir("agent-again-"), dir = agentAuthDir(configOf(root)), old = '{"token":"OLD"}';
	makeAgentAuth({ dir, now: () => at }).keep("antigravity", old);
	assert.equal((await pressed(program({ code: 1 }), answers("wrong"), { root })).kept, old);
	assert.equal((await pressed(program(), answers("4/the-code"), { root })).kept, SIGN_IN);
	assert.ok(!readFileSync(join(dir, "antigravity.json"), "utf8").includes("OLD"));
});
