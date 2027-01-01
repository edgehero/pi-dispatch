import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { existsSync, mkdirSync, readdirSync, realpathSync, statSync, utimesSync } from "node:fs";
import { join } from "node:path";
import { PassThrough } from "node:stream";
import { test } from "node:test";
import { agentAuthDir, makeAgentAuth } from "../src/agent-auth.mjs";
import { atWorkAbove, signInAgent, signInFault, signOutAgent } from "../src/agent-sign-in.mjs";
import { TRIAL_AGENTS, TRIAL_PROBES, agentTrialKey } from "../src/agent-trial-record.mjs";
import { TRIAL_IMAGE_LABEL, runAgent } from "../src/agent-trial.mjs";
import { guardedAgentAuth, makeAgentAsk, makeAgentStandings, makeTrialStart, refuseExposedAgentAuth, wireAgentRuntime } from "../src/agent-wiring.mjs";
import { tempDir } from "./helpers/temp-dir.mjs";

/** Issue #1843 (`DES-AGENT-JOB`): the parts around the runtime of an agent that is not pi. The runtime on the other end of each command is a stand-in. */

const SIGN_IN = JSON.stringify({ token: { access_token: "ya29.first-access-token" } }), ID = "a".repeat(64), VERSION = TRIAL_AGENTS.antigravity.version;
const USE = { status: "SUCCESS", command: { name: "usage", data: { groups: [{ name: "Gemini models", buckets: [{ window: "5h", remaining_fraction: 0.75, reset_time: "2027-01-01T10:00:00Z" }] }] } } };
/** `answers(args)` gives `{ code, out, hold }` for a command of the runtime. */
function runtime(answers) {
	const did = [];
	const spawnFn = (bin, args, opts) => {
		const c = Object.assign(new EventEmitter(), { stdout: new PassThrough(), stderr: new PassThrough(), stdin: new PassThrough() }), one = { bin, args, opts, given: "", signals: [] };
		c.kill = (signal) => { one.signals.push(signal); setImmediate(() => c.emit("close", null)); };
		c.stdin.on("data", (part) => (one.given += part));
		did.push(one);
		const { code = 0, out = "", hold = false } = answers(args) ?? {};
		if (!hold) setImmediate(() => { c.stdout.end(out); c.stderr.end(); setImmediate(() => setImmediate(() => c.emit("close", code))); });
		return c;
	};
	return { did, spawnFn };
}

test("issue #1843: the limits are asked in a container of their own, as the agent's own user, and the sign-in is on its stdin alone", async () => {
	const { did, spawnFn } = runtime(() => ({ out: `${JSON.stringify({ signedIn: true, usage: USE, signIn: "renewed" })}\n` }));
	const said = await makeAgentAsk({ spawnFn, now: () => Date.parse("2027-01-01T08:00:00Z") })({ agent: "antigravity", bin: "podman", image: "img:1", signIn: SIGN_IN });
	assert.deepEqual([said.signedIn, said.signIn, said.windows.map((row) => [row.window, row.usedPercent])], [true, "renewed", [["five-hour", 25]]]);
	const [{ args, given }] = did, line = args.join(" ");
	for (const part of ["--user 64321:64321", "--cap-drop ALL", "--security-opt no-new-privileges", "--pull=never", "--http-proxy=false", "--log-driver none", "--add-host play.googleapis.com:127.0.0.1", "img:1 --disable-sigusr1 /app/image/runner/agent-ask.mjs antigravity use"]) assert.ok(line.includes(part), part);
	assert.ok(!/ -v | --volume| --mount| -e |ya29/.test(line), "nothing of this machine goes along, and no argument has the sign-in");
	assert.deepEqual(JSON.parse(given), { signIn: SIGN_IN });
});

test("issue #1843: an answer that can't be read is none, and a question that hangs is ended with its container", async () => {
	const ask = (answer, more = {}) => { const r = runtime((args) => (args[0] === "run" ? answer : {})); return makeAgentAsk({ spawnFn: r.spawnFn, ...more })({ agent: "antigravity", bin: "docker", image: "i", signIn: SIGN_IN }).then((said) => [said, r.did]); };
	for (const answer of [{ code: 1 }, { out: "no json" }, { out: "null" }, { code: 125, out: "{}" }]) assert.equal((await ask(answer))[0], null);
	assert.deepEqual((await ask({ out: '{"signedIn":"yes","usage":{"status":"NEW"},"signIn":4}' }))[0], { signedIn: null, windows: null, signIn: null });
	const [said, did] = await ask({ hold: true }, { timeoutMs: 20 });
	assert.equal(said, null);
	assert.deepEqual([did[0].signals, did[1].args.slice(0, 2), did[1].args[2]], [["SIGKILL"], ["rm", "-f"], did[0].args[did[0].args.indexOf("--name") + 1]]);
});

test("issue #1843: a waiting job starts one trial, and one that failed is not begun again at each look", async () => {
	let running = false, end, at = 0;
	const argv = [], tries = { isRunning: () => running, runOnce: async (run) => { running = true; argv.push(run.argv); end = (fields) => { running = false; run.onEnd(fields); }; } };
	const start = makeTrialStart({ tries, cliPath: "/cli.mjs", runtimes: ["docker"], now: () => at });
	assert.deepEqual(await start("antigravity"), { running: true, reason: null });
	assert.deepEqual(await start("antigravity"), { running: true, reason: null }, "a person's own counts as well");
	assert.deepEqual(argv, [["/cli.mjs", "agent", "try", "antigravity"]]);
	end({ code: 13, timedOut: false });
	const { reason } = await start("antigravity");
	assert.equal(typeof reason, "string");
	assert.equal(argv.length, 1);
	at = 11 * 60_000;
	assert.deepEqual(await start("antigravity"), { running: true, reason: null });
	end({ code: 0 });
	assert.deepEqual(await start("antigravity"), { running: false, reason: null }, "one that ended well and is asked for again at once would be at every look");
	assert.deepEqual(await start("antigravity", "another"), { running: true, reason: null }, "but for another image");
	assert.deepEqual(await makeTrialStart({ tries, cliPath: "x", runtimes: [] })("antigravity"), { running: false, reason: "no-runtime" });
	end({ code: 0 });
	// One that ends well each time and never leaves the record a job looks for has an end, and is tried again an hour later.
	for (let i = 0; i < 2; i++) { at += 11 * 60_000; assert.deepEqual(await start("antigravity", "another"), { running: true, reason: null }); end({ code: 0 }); }
	assert.deepEqual(await start("antigravity", "another"), { running: false, reason: "in-vain" });
	at += 20 * 60_000;
	assert.deepEqual(await start("antigravity", "another"), { running: false, reason: "in-vain" });
	at += 41 * 60_000;
	assert.deepEqual(await start("antigravity", "another"), { running: true, reason: null });
	end({ code: 0 });
	assert.deepEqual(await start("antigravity", "another"), { running: false, reason: null }, "and counted anew");
});

test("issue #1843: the wired runtime looks at this machine's own image, trial and sign-in", async () => {
	const dir = tempDir("agent-wiring-"), config = { workerName: "mini", backends: ["local"], jobImage: "pi-job:x", settingsFile: join(dir, "settings.json"), authStoreDir: null };
	const { did, spawnFn } = runtime((args) => (args.at(-1) === "pi-job:x" ? { out: `sha256:${ID}\n` } : { out: `antigravity@${VERSION}\n` })), rows = {};
	const runtimeOf = wireAgentRuntime({ config, redis: { hgetall: async (key) => (assert.equal(key, agentTrialKey("antigravity")), rows) }, tries: { isRunning: () => true }, cliPath: "x", spawnFn });
	const job = { agent: "antigravity", provider: "google-ai-ultra", model: "gemini-3-pro" };
	assert.equal((await runtimeOf.check(job)).reason, "agent-signed-out", "nobody signed in on this machine");
	makeAgentAuth({ dir: agentAuthDir(config) }).keep("antigravity", SIGN_IN);
	assert.equal((await runtimeOf.check(job)).wait, "agent-trial", "no trial on this machine yet");
	assert.deepEqual(did[0].args, ["image", "inspect", "--format", "{{.Id}}", "pi-job:x"]);
	assert.equal((await runtimeOf.check({ ...job, backend: "openshell" })).reason, "agent-venue-unsupported");
	for (const [egress, blocked, reason] of [[true, [".googleapis.com"], "agent-address-blocked"], [true, ["www.googleapis.com"], "agent-address-blocked"], [true, ["example.com"], undefined], [false, ["www.googleapis.com"], undefined], [true, null, undefined]]) {
		const one = wireAgentRuntime({ config: { ...config, egress }, redis: { hgetall: async () => rows }, tries: { isRunning: () => true }, cliPath: "x", spawnFn, blocklist: (asked) => { assert.equal(asked, job); if (blocked === null) throw new Error("it can't be read"); return blocked; } });
		assert.equal((await one.check(job)).reason, reason, `${egress} ${blocked}`);
	}
	const away = wireAgentRuntime({ config: { ...config, backends: ["openshell"] }, redis: {}, tries: {}, cliPath: "x", spawnFn });
	assert.equal((await away.check(job)).reason, "agent-venue-unsupported");
	assert.ok(did.every(({ args }) => args.includes(`{{index .Config.Labels "${TRIAL_IMAGE_LABEL}"}}`) || args.includes("{{.Id}}")));
});

test("issue #1843: an image under that name which is not marked as this version's is tried again, and gets no sign-in", async () => {
	const dir = tempDir("agent-wiring-"), config = { workerName: "mini", backends: ["local"], jobImage: "pi-job:x", settingsFile: join(dir, "settings.json"), authStoreDir: null };
	const record = { v: 1, agent: "antigravity", version: VERSION, host: "mini", at: 1, ms: 1, image: ID.slice(0, 12), probes: Object.fromEntries(Object.keys(TRIAL_PROBES).map((name) => [name, { ok: !["loaded", "steering"].includes(name), saw: {} }])) };
	makeAgentAuth({ dir: agentAuthDir(config) }).keep("antigravity", SIGN_IN);
	for (const [label, state] of [[`antigravity@${VERSION}`, "ready"], ["antigravity@1.0.0", "trial-needed"], ["", "trial-needed"], ["<no value>", "trial-needed"]]) {
		const { spawnFn } = runtime((args) => ({ out: args.at(-1) === "pi-job:x" ? `sha256:${ID}\n` : `${label}\n` }));
		assert.equal((await wireAgentRuntime({ config, redis: { hgetall: async () => ({ mini: JSON.stringify(record) }) }, tries: { isRunning: () => true }, cliPath: "x", spawnFn }).standing("antigravity")).state, state, label);
	}
});

test("issue #1843: a worker does not start where a sign-in lies in a folder that every job can read", () => {
	const dir = tempDir("agent-exposed-"), config = { settingsFile: join(dir, "state", "settings.json"), authStoreDir: null, globalPiDir: null, jobsDir: null, sandboxDir: null }, roots = ["globalPiDir", "jobsDir", "sandboxDir"];
	for (const root of roots) assert.doesNotThrow(() => refuseExposedAgentAuth({ ...config, [root]: dir }), "nobody signed in");
	makeAgentAuth({ dir: agentAuthDir(config) }).keep("antigravity", SIGN_IN);
	for (const root of roots) assert.throws(() => refuseExposedAgentAuth({ ...config, [root]: dir }), { code: "auth-store-location" }, root);
	assert.doesNotThrow(() => refuseExposedAgentAuth({ ...config, globalPiDir: join(dir, "overlay"), jobsDir: join(dir, "jobs"), sandboxDir: join(dir, "kept") }));
});

test("issue #1843: nobody is signed in while a job works in a folder that holds the place it is kept", async () => {
	const dir = realpathSync(tempDir("agent-above-")), config = { backends: ["local", "podman"], jobImage: "pi-job:x", settingsFile: join(dir, "state", "settings.json"), authStoreDir: null, globalPiDir: null, jobsDir: join(dir, "jobs"), sandboxDir: null }, store = agentAuthDir(config), said = [];
	mkdirSync(join(dir, "state")); mkdirSync(join(dir, "work"));
	const here = { docker: {}, podman: {} }, bind = (Source) => [{ Type: "volume", Source: dir }, { Type: "bind", Source, Destination: "/workspace" }], asked = [];
	let signs = () => {};
	const spawnFn = (bin, args, opts) => { asked.push([bin, args[0]]); return runtime((argv) => { if (argv[0] === "ps") return here[bin] === null ? { code: 1 } : { out: `${["valkey", ...Object.keys(here[bin])].join("\n")}\n` }; if (argv[0] === "inspect") { const got = here[bin][argv.at(-1)]; return got === undefined ? { code: 1 } : { out: `${JSON.stringify(got)}\n` }; } signs(); return { out: `${JSON.stringify({ signIn: SIGN_IN })}\n` }; }).spawnFn(bin, args, opts); };
	const go = () => signInAgent("antigravity", { config, bin: "docker", write: (text) => said.push(text), spawnFn, imageReady: async () => { assert.ok(existsSync(store), "no job starts above it from here on"); return { tag: "agent:1" }; } });
	for (const [bin, name, source] of [["docker", "pi-job-1", dir], ["podman", "pi-job-2", dir], ["docker", "pi-resident-a", store], ["docker", "pi-sandbox-b", `/host_mnt${join(dir, "state")}`]]) {
		here[bin] = { [name]: bind(source) };
		await assert.rejects(go(), (error) => signInFault(error).includes(`${name} is at work in a folder that holds ${store}`), name);
		assert.ok(!asked.some(([, verb]) => verb === "run"), "a person is asked for nothing");
		assert.equal(existsSync(store), false, "and nothing stays that would keep the next job out");
		here[bin] = {};
	}
	// It began while the person was typing the code.
	signs = () => { here.docker = { "pi-job-3": bind(dir) }; };
	await assert.rejects(go(), (error) => signInFault(error).includes("pi-job-3"));
	assert.equal(existsSync(store), false);
	signs = () => {};
	here.docker = { "pi-job-4": bind(join(dir, "work")), "someone-elses": bind(dir) };
	here.podman = null;
	await assert.rejects(go(), (error) => /podman did not say which jobs are at work/.test(signInFault(error)));
	here.podman = {};
	await go();
	assert.equal(makeAgentAuth({ dir: store }).read("antigravity").signIn, SIGN_IN);
	// One that ended in between is gone, and one that is there and says nothing is not taken for harmless.
	let names = ["pi-job-5"];
	const ask = () => atWorkAbove(store, { bins: ["docker"], spawnFn: runtime((argv) => (argv[0] === "ps" ? { out: names.join("\n") } : (names = names.slice(0, left), { code: 1 }))).spawnFn });
	let left = 0;
	assert.deepEqual(await ask(), []);
	// A runtime that the settings name and this machine does not have runs nothing. One that is there and can't be started may.
	const notThere = (code) => atWorkAbove(store, { bins: ["podman"], spawnFn: () => { const child = new EventEmitter(); queueMicrotask(() => child.emit("error", Object.assign(new Error("no"), { code }))); return child; } });
	assert.deepEqual(await notThere("ENOENT"), []);
	await assert.rejects(notThere("EACCES"), (error) => /podman did not say/.test(signInFault(error)));
	[names, left] = [["pi-job-5"], 1];
	await assert.rejects(ask(), (error) => /did not say which folders pi-job-5 works in/.test(signInFault(error)));
});

test("issue #1843: the folder with that sign-in is closed to a job's folder from the moment such an agent is chosen or signed in", () => {
	const dir = tempDir("agent-wiring-"), config = { settingsFile: join(dir, "settings.json"), authStoreDir: null }, at = agentAuthDir(config);
	assert.equal(guardedAgentAuth(config), null);
	assert.equal(guardedAgentAuth(config, { chosen: () => true }), at);
	const letGo = makeAgentAuth({ dir: at }).hold();
	// By this process's clock, which a run of these tests may have moved.
	for (const name of readdirSync(at)) utimesSync(join(at, name), new Date(), new Date());
	assert.equal(guardedAgentAuth(config), at);
	letGo();
	assert.equal(guardedAgentAuth(config), null);
});

test("issue #1843: a person signs in with the agent's own program, and what it kept is this machine's jobs' alone", async () => {
	const dir = tempDir("agent-sign-in-"), config = { jobImage: "pi-job:x", settingsFile: join(dir, "state", "settings.json"), authStoreDir: null, globalPiDir: join(dir, "overlay"), jobsDir: join(dir, "jobs"), sandboxDir: null }, said = [], write = (text) => said.push(text);
	const go = (answers, more = {}) => { const r = runtime((args) => (args[0] === "run" ? answers(args) : { code: args[0] === "ps" ? 0 : 1 })); return signInAgent("antigravity", { config, bin: "docker", write, spawnFn: r.spawnFn, imageReady: async () => ({ tag: "agent:1", short: "s" }), ...more }).then(() => r.did.filter((one) => one.args[0] === "run"), (error) => { throw Object.assign(error, { did: r.did }); }); };
	const [{ args, opts }] = await go(() => ({ out: `${JSON.stringify({ signIn: SIGN_IN })}\n` }));
	assert.deepEqual([args.slice(-3), opts.stdio], [["/app/image/runner/agent-ask.mjs", "antigravity", "sign-in"], ["inherit", "pipe", "inherit"]]);
	const auth = makeAgentAuth({ dir: agentAuthDir(config) });
	assert.equal(auth.read("antigravity").signIn, SIGN_IN);
	assert.equal(statSync(auth.dir).mode & 0o777, 0o700);
	assert.ok(!said.join("").includes("ya29"));
	for (const answer of [{ code: 1 }, { out: '{"signIn":null}' }, { out: "" }]) await assert.rejects(go(() => answer), (error) => {
		const began = error.did.find((one) => one.args[0] === "run").args, name = began[began.indexOf("--name") + 1];
		assert.equal(error.did.some((one) => one.args[0] === "rm" && one.args.includes(name)), answer.code === 1, "one that did not end well takes its container with it");
		return /Nobody was signed in/.test(signInFault(error));
	});
	assert.equal(auth.read("antigravity").signIn, SIGN_IN, "one that failed leaves the earlier one");
	// The program said "Signed in", and its sign-in is not where this looks: Google counts that person as signed in, so this is no "nobody" (issue #1871).
	await assert.rejects(go(() => ({ out: '{"signIn":null,"elsewhere":true}' })), (error) => /says that you are signed in, but it kept that where this release of pi-dispatch does not look.*https:\/\/myaccount\.google\.com\/connections.*1\.6\.7/.test(signInFault(error)));
	assert.equal(auth.read("antigravity").signIn, SIGN_IN);
	assert.match(said[0], /type the code you get here\. Then it asks which plan to use: type its number\./);
	for (const root of ["jobsDir", "globalPiDir", "sandboxDir"]) await assert.rejects(go(() => ({}), { config: { ...config, [root]: join(dir, "state") } }), (error) => /folder that jobs can read/.test(signInFault(error)), root);
	signOutAgent("antigravity", { config, write });
	signOutAgent("antigravity", { config, write });
	assert.equal(existsSync(join(auth.dir, "antigravity.json")), false);
	assert.match(said.at(-2), /Signed out on this machine/);
	assert.match(said.at(-1), /Nobody was signed in/);
});

test("issue #1843: the command takes its three verbs, and says what stopped a sign-in", async () => {
	const heard = [], errors = [], did = [];
	const parts = { config: () => ({ host: "mini", image: "x", bin: "docker" }), settings: () => ({ settingsFile: "/s" }), write: (s) => heard.push(s), writeErr: (s) => errors.push(s), on() {}, off() {},
		signIn: { signInFault, signOutAgent: (agent) => did.push(["out", agent]), signInAgent: async (agent, { bin }) => did.push(["in", agent, bin]) } };
	assert.equal(await runAgent(["sign-in", "antigravity"], parts), 0);
	assert.equal(await runAgent(["sign-out", "antigravity"], { ...parts, config: () => { throw new Error("not asked"); } }), 0);
	assert.deepEqual(did, [["in", "antigravity", "docker"], ["out", "antigravity"]]);
	for (const args of [["sign-in"], ["sign-in", "pi"], ["sign-out", "antigravity", "now"], ["use", "antigravity"]]) assert.equal(await runAgent(args, parts), 2);
	assert.equal(await runAgent(["sign-in", "antigravity"], { ...parts, config: () => ({ bin: null }) }), 1);
	assert.match(errors.at(-1), /Docker/);
	assert.equal(await runAgent(["sign-in", "antigravity"], { ...parts, settings: () => { throw Object.assign(new Error("PI_X is wrong"), { piDispatchConfig: true }); } }), 1);
	assert.equal(errors.at(-1), "error: PI_X is wrong\n");
});

test("issue #1843: a machine's word for its row is the last one it had, looked at again at most once a minute", async () => {
	let from = null, at = 0, looks = 0;
	const said = makeAgentStandings({ runtime: () => from, now: () => at }), settle = () => new Promise((done) => setTimeout(done, 5));
	assert.equal(said(), null, "not looked at yet");
	from = { standing: async (name) => { looks++; if (looks === 2) throw new Error("docker"); return { state: name === "antigravity" ? "ready" : "none", venue: "local" }; } };
	assert.equal(said(), null);
	await settle();
	for (let i = 0; i < 5; i++) assert.deepEqual(said(), { antigravity: { state: "ready", venue: "local" } });
	assert.equal(looks, 1);
	at = 60_000;
	said();
	await settle();
	assert.deepEqual([looks, said()], [2, { antigravity: { state: "ready", venue: "local" } }], "one that could not be asked keeps the last");
	from = { standing: async () => ({ state: "signed-out", venue: "local" }) };
	await said.again();
	assert.deepEqual(said(), { antigravity: { state: "signed-out", venue: "local" } }, "asked again at once where a person signed in or out (issue #1870)");
	const ends = [];
	at = 200_000;
	from = { standing: () => new Promise((resolve) => ends.push(resolve)) };
	said();
	const again = said.again();
	ends[1]({ state: "ready", venue: "local" });
	await again;
	ends[0]({ state: "signed-out", venue: "local" });
	await settle();
	assert.deepEqual(said(), { antigravity: { state: "ready", venue: "local" } }, "a look that began before the sign-in says nothing over it");
});
