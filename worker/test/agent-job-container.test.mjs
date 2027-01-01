import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { PassThrough } from "node:stream";
import { test } from "node:test";
import { holderKeyOf } from "../../image/runner/src/agent-apart.mjs";
import { parseRunnerEnv } from "../../image/runner/src/config.mjs";
import { createExitWriter } from "../../image/runner/src/exit-line.mjs";
import { AGENT_HOLDER, AGENT_UID, holderOfJob, signInSecrets, startHolder } from "../src/agent-holder.mjs";
import { makeLogSink } from "../src/run-history.mjs";
import { containerEnvOf } from "./helpers/container-env.mjs";
import { tempDir } from "./helpers/temp-dir.mjs";

/** Issue #1843 (`DES-AGENT-JOB`): what a job of another agent gets, and what its container is started without. The runner's own writer and reader stand on the other end. */

let mod;
let importError;
try {
	mod = await import("../src/run-container.mjs");
} catch (error) {
	importError = error;
}
if (!mod && process.env.PI_DISPATCH_REQUIRE_WORKER_TESTS === "1") throw new Error(`the agent's container tests are REQUIRED here but pi-ai could not import.\n${importError}`);
const skip = mod ? false : `pi-ai not installed (node ${process.version} < 22.19.0); CI runs these`;

const JOB = { kind: "github", repo: "o/r", target: { type: "issue", number: 7 }, provider: "google", model: "gemini-3-pro", maxTurns: 5, agent: "antigravity", models: ["google/gemini-3-pro"] };
const SIGN_IN = JSON.stringify({ token: { access_token: "ya29.first-access-token", refresh_token: "1//a-long-refresh-token", token_type: "Bearer" }, auth_method: "consumer" });
const RENEWED = SIGN_IN.replace("first", "second");
const TALK = { conversation: "c-1", files: [{ at: "home/brain/one", data: "b25l" }] };
const later = () => new Promise((resolve) => setTimeout(resolve, 20));

function attempt({ job = {}, agentStart = {}, bag = {}, hostEnv = {} } = {}) {
	const dir = tempDir("agent-job-container-"), jobDir = join(dir, "job-x1");
	mkdirSync(join(jobDir, "session"), { recursive: true });
	mkdirSync(join(jobDir, "ws"));
	writeFileSync(join(jobDir, "session", "current.jsonl"), "");
	const w = { execs: [], logs: [], kept: [], written: () => readdirSync(join(dir, "logs"), { recursive: true, withFileTypes: true }).filter((one) => one.isFile()).map((one) => readFileSync(join(one.parentPath, one.name), "utf8")).join("\n") };
	const spawnFn = (cmd, args, opts) => {
		const c = Object.assign(new EventEmitter(), { stdout: new PassThrough(), stderr: new PassThrough(), kill() {} });
		if (args[0] === "run") {
			c.stdin = { on() {}, end: (v) => { w.key = String(v).trim(); w.ready(); } };
			Object.assign(w, { args, opts, child: c });
		} else if (args[0] === "exec") {
			const one = { cmd, args, opts, out: c.stdout, given: "", closed: false, close: (code = 0) => { c.stdout.end(); setImmediate(() => c.emit("close", code)); } };
			c.stdin = new PassThrough();
			c.stdin.on("data", (part) => (one.given += part)).on("end", () => (one.closed = true));
			w.execs.push(one);
		} else setImmediate(() => c.emit("close", 0));
		return c;
	};
	const ready = new Promise((resolve) => (w.ready = resolve));
	const run = mod.makeRunContainer({ image: "pi-job:x", hostEnv, spawnFn, globalPiDir: join(dir, "overlay"), packagePaths: () => ["/opt/pi-global/packages/one"], log: (event, fields) => w.logs.push([event, fields]), openJobLog: makeLogSink({ logsDir: join(dir, "logs"), enabled: true }) });
	w.result = run({
		job: { ...JOB, ...job }, prepared: { workspace: join(jobDir, "ws"), jobDir, live: { hostDir: join(jobDir, "session") } }, name: "pi-job-x1", exitAuth: true, binds: true, jobId: "x1",
		...(agentStart === null ? {} : { agentStart: { agent: "antigravity", image: "pi-dispatch-agent-trial:one", signIn: SIGN_IN, talk: null, onSignIn: (signIn) => w.kept.push(signIn), ...agentStart } }), ...bag,
	});
	w.result.catch(() => {});
	w.started = Promise.race([ready, w.result.then(() => {})]);
	w.started.catch(() => {});
	w.writer = (key = w.key) => createExitWriter({ jobId: "pi-job-x1", exit: () => {}, key, write: (line) => w.child.stdout.write(line) });
	return w;
}

test("issue #1843: a job of another agent runs its image and gets no key, no login, no pi package and nothing its runner would refuse", { skip }, async () => {
	const w = attempt({ hostEnv: { GEMINI_API_KEY: "a-key-of-this-machine" }, bag: { secrets: { GEMINI_API_KEY: "a-key-of-the-trigger", PORTAL: "p" } } });
	await w.started;
	const env = containerEnvOf(w.args, w.opts);
	assert.ok(w.args.includes("pi-dispatch-agent-trial:one") && !w.args.includes("pi-job:x"));
	assert.deepEqual([env.PI_AGENT, env.PI_PROVIDER, env.PI_MODEL, env.PORTAL], ["antigravity", "google", "gemini-3-pro", "p"]);
	assert.deepEqual([env.GEMINI_API_KEY, env.PI_PACKAGES, env.PI_ALLOWED_MODELS, env.PI_GLOBAL_ALLOW_EXTENSIONS], [undefined, undefined, undefined, "0"]);
	assert.equal(parseRunnerEnv({ ...env }).agent, "antigravity", "the runner takes what the worker wrote");
	assert.ok(!JSON.stringify([w.args, w.opts.env ?? {}]).includes("ya29."), "its sign-in is nowhere in the job");
	w.child.emit("close", 0);
	const { credentials, mainCredentialSource } = await w.result;
	assert.deepEqual([credentials.model, mainCredentialSource], [[{ provider: "google", held: "apart" }], { source: "subscription" }]);
});

test("issue #1843: pi's own job is started as it was, whatever this machine could start beside it", { skip }, async () => {
	const w = attempt({ job: { agent: undefined, provider: "anthropic", model: "m", models: ["anthropic/m"] }, agentStart: null, hostEnv: { ANTHROPIC_API_KEY: "sk-real" } });
	await w.started;
	const env = containerEnvOf(w.args, w.opts);
	assert.deepEqual([env.PI_AGENT, env.PI_ALLOWED_MODELS, env.PI_PACKAGES, w.args.includes("pi-job:x")], [undefined, "anthropic/m", "/opt/pi-global/packages/one", true]);
	w.writer().writeAgent({ agent: "antigravity", port: 4000 });
	await later();
	assert.deepEqual(w.execs, []);
	w.child.emit("close", 0);
	assert.equal("agentTalk" in (await w.result), false);
});

test("issue #1843: the signed line alone starts the agent's own user, once, with the sign-in and the earlier talk on its stdin", { skip }, async () => {
	const w = attempt({ agentStart: { talk: TALK } });
	await w.started;
	for (const key of [null, "d".repeat(64)]) {
		const line = [];
		try { createExitWriter({ jobId: "pi-job-x1", exit: () => {}, key, write: (text) => line.push(text) }).writeAgent({ agent: "antigravity", port: 1234 }); } catch { line.push('\n{"event":"agent","jobId":"pi-job-x1","agent":"antigravity","port":1234}\n'); }
		w.child.stdout.write(line.join(""));
	}
	w.writer().writeAgent({ agent: "another", port: 1234 });
	await later();
	assert.deepEqual(w.execs, [], "what the job prints itself starts nobody");
	w.writer().writeAgent({ agent: "antigravity", port: 4321 });
	w.writer().writeAgent({ agent: "antigravity", port: 4322 });
	await later();
	assert.equal(w.execs.length, 1);
	const [one] = w.execs;
	assert.deepEqual(one.args, ["exec", "-i", "-u", `${AGENT_UID}:${AGENT_UID}`, "pi-job-x1", "/opt/pi-dispatch/runner-node", "--disable-sigusr1", AGENT_HOLDER, "antigravity", "--tell"]);
	assert.deepEqual(JSON.parse(one.given), { port: 4321, key: holderKeyOf(w.key), signIn: SIGN_IN, talk: TALK });
	assert.equal(one.closed, false, "it stays for as long as the job runs");
	one.close();
	w.child.emit("close", 0);
	await w.result;
});

test("issue #1843: a renewed sign-in is kept at once and cleared from the run's text, and the talk is the run's, also when it comes after the container's end", { skip }, async () => {
	const w = attempt();
	await w.started;
	w.writer().writeAgent({ agent: "antigravity", port: 4321 });
	await later();
	const [one] = w.execs;
	one.out.write(`no json\n${JSON.stringify({ signIn: "" })}\n${JSON.stringify({ talk: { conversation: "c", files: [{ at: 1 }] } })}\n${JSON.stringify({ signIn: RENEWED })}\n`);
	await later();
	assert.deepEqual(w.kept, [RENEWED]);
	w.writer().writeExit({ code: 0, reason: "completed", turns: 2 });
	w.child.emit("close", 0);
	await later();
	assert.equal(one.closed, true, "it is told that the job is over");
	one.out.write(`${JSON.stringify({ talk: { ...TALK, more: 1 } })}\n`);
	one.close();
	const result = await w.result;
	assert.deepEqual([result.code, result.turns, result.agentTalk], [0, 2, TALK]);
});

test("issue #1843: a sign-in that shows up in what a run writes is taken out of it, the one it was handed and each renewed one", { skip }, async () => {
	const w = attempt();
	await w.started;
	w.child.stdout.write("first says ya29.first-access-token\n");
	w.child.stderr.write("and 1//a-long-refresh-token\n");
	w.writer().writeAgent({ agent: "antigravity", port: 4321 });
	await later();
	w.execs[0].out.write(`${JSON.stringify({ signIn: RENEWED })}\n`);
	await later();
	w.child.stdout.write("then says ya29.second-access-token\n");
	w.writer().writeExit({ code: 1, reason: "agent-failed", message: "it said ya29.first-access-token", turns: 1 });
	w.execs[0].close();
	w.child.emit("close", 1);
	await w.result.catch((error) => error);
	await later();
	const written = w.written();
	assert.ok(written.includes("first says ") && written.includes("then says "), "the run's log is there");
	for (const word of ["ya29.", "a-long-refresh-token"]) assert.equal(`${written}${JSON.stringify(w.logs)}`.includes(word), false, word);
});

test("issue #1843: a sign-in that could not be kept is said, and the run goes on", { skip }, async () => {
	const w = attempt({ agentStart: { onSignIn: () => { throw new Error("a full disk"); } } });
	await w.started;
	w.writer().writeAgent({ agent: "antigravity", port: 4321 });
	await later();
	w.execs[0].out.write(`${JSON.stringify({ signIn: RENEWED })}\n`);
	await later();
	assert.ok(w.logs.some(([event]) => event === "agent_sign_in_not_kept"));
	w.execs[0].close();
	w.child.emit("close", 0);
	assert.equal((await w.result).code, 0);
});

test("issue #1843: without a signed exit line, or on a venue that copies, no such container is started", { skip }, async () => {
	for (const bag of [{ exitAuth: false }, { agentStart: { agent: "antigravity", image: null, signIn: SIGN_IN } }, { agentStart: { agent: "antigravity", image: "x", signIn: null } }]) {
		const w = attempt({ bag });
		await assert.rejects(w.result, (error) => error.piDispatchConfig === true && error.message.includes("antigravity") && !error.message.includes("ya29."));
		assert.equal(w.child, undefined);
	}
});

test("issue #1843: a job of another agent never takes a login or a key of this machine along", { skip }, async () => {
	const { buildContainerEnv } = await import("../src/env-allowlist.mjs");
	const base = { provider: "google", model: "m", maxTurns: 1, jobId: "x", hostEnv: { GEMINI_API_KEY: "k" }, agent: "antigravity" };
	assert.equal(buildContainerEnv(base).GEMINI_API_KEY, undefined);
	assert.equal(buildContainerEnv({ ...base, hostEnv: {} }).PI_AGENT, "antigravity", "and it needs none here");
	for (const over of [{ mainCredential: "GEMINI_API_KEY", secrets: { GEMINI_API_KEY: "k" } }, { subscriptionAuth: [{ provider: "google", env: { GEMINI_API_KEY: "t" } }] }, { planCredit: true }]) assert.throws(() => buildContainerEnv({ ...base, ...over }), /signs in by itself/);
	assert.equal(buildContainerEnv({ ...base, forwardEnv: ["GEMINI_API_KEY"] }).GEMINI_API_KEY, undefined, "one the operator forwards to every job stays out as well");
	// Its models are held to that agent's sign-in, which never comes here. A helper on another provider's login still has to bring that login.
	const held = { ...base, provider: "google-ai-ultra", needsLogin: () => true };
	assert.equal(buildContainerEnv(held).PI_AGENT, "antigravity");
	assert.throws(() => buildContainerEnv({ ...held, auxiliaryModels: ["openai/gpt-6.1-sol"] }), /held to a login of openai/);
	assert.throws(() => buildContainerEnv({ ...held, agent: null }), /held to a login of google-ai-ultra/, "and pi's job of it still needs its own");
});

test("issue #1843: what of a sign-in is cleared from a run's text, and a line that is no request", () => {
	assert.deepEqual(signInSecrets(SIGN_IN).sort(), [SIGN_IN, "1//a-long-refresh-token", "ya29.first-access-token"].sort());
	assert.deepEqual([signInSecrets(null), signInSecrets(""), signInSecrets("no json")], [[], [], ["no json"]]);
	const key = "a".repeat(64), said = [];
	for (const port of [0, 70000, 1.5]) createExitWriter({ jobId: "x", exit: () => {}, key, write: (line) => said.push(line) }).writeAgent({ agent: "antigravity", port });
	assert.deepEqual(said.map((line) => holderOfJob(line, key, "antigravity")), [null, null, null]);
});

test("issue #1843: a trial's holder is started as before, with nothing to hear", () => {
	let seen;
	const child = Object.assign(new EventEmitter(), { stdin: new PassThrough() });
	startHolder({ bin: "docker", name: "n", agent: "antigravity", asked: { port: 1, key: "k" }, signIn: "{}", spawnFn: (bin, args, opts) => { seen = { args, opts }; return child; } });
	assert.deepEqual([seen.args.at(-1), seen.opts.stdio], ["antigravity", ["pipe", "ignore", "ignore"]]);
	assert.equal(String(child.stdin.read()), `${JSON.stringify({ port: 1, key: "k", signIn: "{}" })}\n`);
});
