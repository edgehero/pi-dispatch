// Issue #1311: one attempt with the model relay, from the pickup to its end. The relay, its grants and the runner's exit writer are the real
// ones; the container, the provider and the queue's Valkey are stand-ins.
import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { createServer, request } from "node:http";
import { join } from "node:path";
import { test as nodeTest } from "node:test";
import { createExitWriter } from "../../image/runner/src/exit-line.mjs";
import { WAITING_EVENT } from "../../image/runner/src/question-wait.mjs";
import { emptyRelayCounts, RELAY_TOKEN_RE } from "../src/model-relay-contract.mjs";
import { makeRelayFolders, relayFolders } from "../src/model-relay-files.mjs";
import { makeModelRelayGate } from "../src/model-relay-job.mjs";
import { addRelayCounts } from "../src/model-relay-record.mjs";
import { relayProven, setRelayProven } from "../src/model-relay-files.mjs";
import { createModelRelay } from "../src/model-relay-server.mjs";
import { InfraRetry, ModelRelayHold, runJob } from "../src/processor.mjs";
import { buildRecord, makeLogSink } from "../src/run-history.mjs";
import { makeRunContainer } from "../src/run-container.mjs";
import { containerEnvOf } from "./helpers/container-env.mjs";
import { deferRecordOf, withDeferRecords } from "./helpers/defer-redis.mjs";
import { tempDir } from "./helpers/temp-dir.mjs";

const test = (name, run) => nodeTest(name, { timeout: 20_000 }, run);
const KEY = "sk-ant-api03-the-real-one";
const MODEL = "claude-haiku-5-5";
const WAIT = "ab".repeat(16);
const FACTS = { code: 0, reason: "awaiting-input", turns: 3, askDigest: "c".repeat(64), replaySafe: false };
const listen = (server) => new Promise((resolve) => server.listen(0, "127.0.0.1", () => resolve(server.address().port)));

async function relayAt(t, cwd) {
	const seen = [];
	const provider = createServer((req, res) => {
		req.resume();
		req.on("end", () => {
			seen.push(req.headers["x-api-key"]);
			res.writeHead(200, { "content-type": "application/json" });
			res.end(JSON.stringify({ type: "message", model: MODEL, usage: { input_tokens: 1000, output_tokens: 100 } }));
		});
	});
	const relay = createModelRelay({ folders: makeRelayFolders(cwd), log: () => {}, origins: { anthropic: `http://127.0.0.1:${await listen(provider)}` }, env: {} });
	const port = await listen(relay.server);
	t.after(async () => {
		await relay.close();
		provider.closeAllConnections();
		await new Promise((resolve) => provider.close(resolve));
	});
	const call = (token) => new Promise((resolve, reject) => {
		const req = request({ host: "127.0.0.1", port, path: "/anthropic/v1/messages", method: "POST", headers: { "x-api-key": token, "content-type": "application/json" } }, (res) => {
			res.resume();
			res.on("end", () => resolve(res.statusCode));
		});
		req.on("error", reject);
		req.end(JSON.stringify({ model: MODEL, max_tokens: 5 }));
	});
	return { port, seen, call };
}

/** One container attempt. `w.token()` is what the job holds under the provider's own variable. */
function attempt({ cwd, port, pausing = null, bag = {}, over = {}, job = {}, hostEnv = { ANTHROPIC_API_KEY: KEY } }) {
	const dir = tempDir("pd-relay-run-");
	const jobDir = join(dir, "job-x1");
	mkdirSync(join(jobDir, "session"), { recursive: true });
	mkdirSync(join(jobDir, "ws"));
	writeFileSync(join(jobDir, "session", "current.jsonl"), "");
	const w = { did: [], logs: [], skipped: [], drop: `${jobDir}.credentials/current.json` };
	w.waits = new Promise((resolve) => (w.heard = resolve));
	const spawnFn = (_cmd, args, opts) => {
		const c = new EventEmitter();
		Object.assign(c, { stdout: new EventEmitter(), stderr: new EventEmitter(), kill: () => {} });
		if (args[0] === "run") {
			c.stdin = { on() {}, end: (v) => ((w.key = String(v).trim()), w.ready()) };
			Object.assign(w, { args, opts, child: c });
		} else {
			w.did.push(args[0]);
			setImmediate(() => {
				c.emit("close", 0);
				if (args[0] === "kill") w.child.emit("close", 137);
			});
		}
		return c;
	};
	const started = new Promise((resolve) => (w.ready = resolve));
	const verb = (name) => async () => (w.did.push(name), { ok: true });
	const run = makeRunContainer({ image: "pi-job:x", hostEnv, modelRelayHost: { cwd, port }, spawnFn, log: (event, fields) => w.logs.push(JSON.stringify([event, fields])), openJobLog: makeLogSink({ logsDir: join(dir, "logs"), enabled: false }), checkpointStopTimeoutMs: 50, ...over });
	const prepared = { workspace: join(jobDir, "ws"), jobDir, live: { hostDir: join(jobDir, "session") } };
	w.prepared = prepared;
	w.result = run({
		job: { kind: "github", repo: "o/r", target: { type: "issue", number: 7 }, provider: "anthropic", model: MODEL, maxTurns: 5, awaitInput: pausing !== null, ...job }, prepared, name: "pi-job-x1", signal: new AbortController().signal, jobId: "x1", exitAuth: true, binds: true,
		modelRelay: { mode: "count" }, activityWatch: { idleMs: 900_000, stallMs: null, keepWallClock: false, why: null }, pause: verb("pause"), unpause: verb("unpause"),
		...(pausing === null ? {} : { pausing: { expiring: false, onAnswered: () => {}, onWaiting: (line, box) => w.heard({ line, box }), skipped: (why) => w.skipped.push(why), ...pausing } }), ...bag,
	});
	w.result.catch(() => {});
	w.started = Promise.race([started, w.result.then(() => {})]);
	w.started.catch(() => {});
	w.env = () => containerEnvOf(w.args, w.opts);
	w.token = () => w.env().ANTHROPIC_API_KEY;
	w.writer = () => createExitWriter({ jobId: "x1", exit: () => {}, key: w.key, write: (line) => w.child.stdout.emit("data", line) });
	w.end = async (code = 0) => {
		w.writer().writeExit({ code, reason: "completed", turns: 2 });
		w.child.emit("close", code);
		return w.result;
	};
	return w;
}
const left = (cwd) => [readdirSync(relayFolders(cwd).grants), readdirSync(relayFolders(cwd).counts)];

test("the job holds a token and no key, its calls work while it runs, the token is nothing after it, and the run says what the relay counted", async (t) => {
	const cwd = tempDir("pd-relay-cwd-");
	const relay = await relayAt(t, cwd);
	const w = attempt({ cwd, port: relay.port });
	await w.started;
	const token = w.token();
	assert.match(token, RELAY_TOKEN_RE);
	assert.ok(!JSON.stringify([w.args, w.opts]).includes(KEY), "nothing of the container's start holds the key");
	assert.ok(!w.args.join(" ").includes(token), "and the token is no argument a `ps` shows");
	assert.deepEqual(JSON.parse(w.env().PI_JOB_MODEL_RELAY), { url: `http://host.docker.internal:${relay.port}`, providers: ["anthropic"] });
	assert.ok([KEY, token].every((value) => w.prepared.credentialSecretValues.includes(value)), "both are cleared from what the job writes");
	assert.equal(await relay.call(token), 200);
	assert.deepEqual(relay.seen, [KEY]);
	const result = await w.end();
	assert.equal(await relay.call(token), 401);
	const { counts, ...rest } = result.modelRelay;
	assert.deepEqual(rest, { mode: "count", providers: ["anthropic"], stays: {} });
	assert.deepEqual([counts.calls, counts.open, counts.input, counts.output, counts.costMicros > 0], [1, 0, 1000, 100, true]);
	assert.deepEqual(left(cwd), [[], []]);
	assert.ok(![...w.logs, JSON.stringify(result)].some((text) => text.includes(KEY) || text.includes(token)));
});

test("a sandbox that waits has no token that works; it goes on with another, handed over before anything in it runs, and one count of both", async (t) => {
	const cwd = tempDir("pd-relay-cwd-");
	const relay = await relayAt(t, cwd);
	const w = attempt({ cwd, port: relay.port, pausing: {} });
	await w.started;
	assert.deepEqual([w.skipped, w.env().PI_CREDENTIAL_REFRESH], [[], "1"]);
	const first = w.token();
	assert.equal(await relay.call(first), 200);
	w.writer().writeWaiting(WAITING_EVENT, WAIT, FACTS);
	const { box } = await w.waits;
	assert.equal(await relay.call(first), 200, "until it is frozen");
	assert.equal(await box.freeze(), true);
	assert.equal(await relay.call(first), 401);
	let handed = null;
	assert.equal(await box.thaw({ waitedMs: 5, text: "go left", settled: null, last: async () => {
		handed = JSON.parse(readFileSync(w.drop, "utf8")).relay.token;
		assert.deepEqual(w.did, ["pause"]);
		return true;
	} }), null);
	assert.notEqual(handed, first);
	assert.deepEqual([await relay.call(first), await relay.call(handed)], [401, 200]);
	assert.ok(w.prepared.credentialSecretValues.includes(handed));
	const result = await w.end();
	assert.equal(result.modelRelay.counts.calls, 3);
	assert.equal(await relay.call(handed), 401);
	assert.equal(existsSync(w.drop), false);
	assert.deepEqual(left(cwd), [[], []]);
});

test("a sandbox closed while it waits leaves nothing, and says what it used before", async (t) => {
	const cwd = tempDir("pd-relay-cwd-");
	const relay = await relayAt(t, cwd);
	const w = attempt({ cwd, port: relay.port, pausing: {} });
	await w.started;
	await relay.call(w.token());
	w.writer().writeWaiting(WAITING_EVENT, WAIT, FACTS);
	const { box } = await w.waits;
	await box.freeze();
	await box.kill({ asleep: true });
	assert.equal((await w.result).modelRelay.counts.calls, 1);
	assert.deepEqual(left(cwd), [[], []]);
});

test("a question may wait only where another token can be handed over, and a clock nothing else renews stays with the job", async (t) => {
	const cwd = tempDir("pd-relay-cwd-");
	const relay = await relayAt(t, cwd);
	const w = attempt({ cwd, port: relay.port, pausing: {}, over: { makeCredentialDirectory: () => null } });
	await w.started;
	assert.deepEqual(w.skipped, ["credential"]);
	await w.end();
	const armed = [];
	const kept = attempt({ cwd, port: relay.port, pausing: { expiring: true }, bag: { activityWatch: { idleMs: 900_000, stallMs: null, keepWallClock: true, why: "forge-token" }, onActivityArmed: () => armed.push("over") } });
	await kept.started;
	assert.deepEqual([kept.skipped, armed], [["credential"], []], "the relay's folder renews no forge token");
	await kept.end();
});

test("a relay that reads another folder, or none, starts no container and leaves no grant", async (t) => {
	const cwd = tempDir("pd-relay-cwd-");
	const elsewhere = await relayAt(t, tempDir("pd-relay-other-"));
	for (const port of [elsewhere.port, 1]) {
		const w = attempt({ cwd, port });
		await assert.rejects(w.result, (error) => error instanceof InfraRetry && error.reason === "container-never-started");
		assert.equal(w.args, undefined);
		assert.deepEqual(left(cwd), [[], []]);
	}
});

test("a step between the grant and the container that fails leaves no key behind", async (t) => {
	const cwd = tempDir("pd-relay-cwd-");
	const relay = await relayAt(t, cwd);
	const listed = Object.assign(new Error("the proxy could not be asked"), { code: "EAGAIN" });
	let asked = 0;
	const w = attempt({ cwd, port: relay.port, bag: { modelRelay: { mode: "enforce" } }, over: { egress: true, grantsDir: tempDir("pd-relay-lists-"), jobEgress: { listsOf: () => ({ allow: [], block: [] }), held: async () => { asked += 1; assert.equal(left(cwd)[0].length, 1); throw listed; }, opened: () => null } } });
	await assert.rejects(w.result, listed);
	assert.equal(asked, 1);
	assert.deepEqual(left(cwd), [[], []]);
});

test("a job the relay has nothing for, or that was not told to use it, is started as it always was", async () => {
	const cwd = tempDir("pd-relay-cwd-");
	const same = async (more) => {
		const w = attempt({ cwd, port: 1, ...more });
		await w.started;
		const env = w.env();
		const result = await w.end();
		assert.deepEqual([env.PI_JOB_MODEL_RELAY, Object.hasOwn(result, "modelRelay"), existsSync(relayFolders(cwd).root)], [undefined, false, false]);
		return env;
	};
	assert.equal((await same({ bag: { modelRelay: null } })).ANTHROPIC_API_KEY, KEY);
	assert.equal((await same({ hostEnv: { ANTHROPIC_OAUTH_TOKEN: "sk-ant-oat01-x" } })).ANTHROPIC_OAUTH_TOKEN, "sk-ant-oat01-x");
	assert.equal((await same({ job: { provider: "mistral", model: "m" }, hostEnv: { MISTRAL_API_KEY: "mk" } })).MISTRAL_API_KEY, "mk");
});

test("the key of a plan's credit goes to the relay, and the run counts it as the model's key and never as a secret of its automation", async (t) => {
	const cwd = tempDir("pd-relay-cwd-");
	const relay = await relayAt(t, cwd);
	const paid = "sk-ant-api03-the-key-of-the-credit";
	const bag = { planCredit: { micros: 3_000_000 }, mainCredential: "ANTHROPIC_API_KEY", secrets: { ANTHROPIC_API_KEY: paid, OWN: "a-secret-of-its-own" } };
	for (const modelRelay of [{ mode: "count" }, null]) {
		const w = attempt({ cwd, port: relay.port, hostEnv: {}, bag: { ...bag, modelRelay } });
		await w.started;
		const held = JSON.stringify([w.args, w.env()]).includes(paid);
		const { credentials } = await w.end();
		assert.deepEqual([held, credentials.model[0].held, credentials.secrets], [modelRelay === null, modelRelay === null ? "key" : "relay", ["OWN"]], JSON.stringify(credentials));
	}
});

/** The pickup, with the real gate over a relay that answers as `up` says. */
function pickup({ setting = "auto", up = () => ({ up: true }), caps = ["modelRelay"], hostEnv = { ANTHROPIC_API_KEY: KEY }, venue = "docker", egress = true, over = {} } = {}) {
	const w = { cwd: tempDir("pd-relay-pickup-"), calls: [], comments: [], logs: [], ran: [], asked: 0 };
	let n = 0;
	w.deps = {
		redis: { incr: async () => (w.calls.push("reserve"), ++n), decr: async () => --n, expire: async () => {}, get: async () => null },
		caps: { day: 10, week: null, month: null }, softHoldPct: null, blessedBackends: ["local"], isDefaultBranchProtected: async () => true,
		mintToken: async () => (w.calls.push("mint"), "tok"), imagePreflight: async () => ({ ok: true, image: "img", capabilities: caps }),
		prepareWorkspace: async () => (w.calls.push("prepare"), { workspaceDir: "/w", jobDir: "/j" }), cleanup: async () => {},
		runContainer: async (args) => (w.calls.push("container"), w.ran.push(args), { code: 0, aborted: false }),
		comment: async (_job, text) => w.comments.push(text), log: (event, fields) => w.logs.push(JSON.stringify([event, fields])), now: new Date("2026-07-16T10:00:00Z"),
		modelRelay: makeModelRelayGate({ cwd: w.cwd, setting, port: 7791, egress, proxy: "p", hostEnv, binOf: () => venue, ask: async () => ((w.asked += 1), up()) }),
		...over,
	};
	w.run = (job = {}) => runJob({ kind: "github", repo: "o/r", target: { type: "issue", number: 7 }, flow: "f", provider: "anthropic", model: MODEL, ...job }, w.deps);
	return w;
}
const down = () => ({ up: false, why: "down" });

test("what the relay counted is on the record of a run that ended, of one that threw, and of a run that slept as one sum", async () => {
	const counts = (calls, more = {}) => ({ ...emptyRelayCounts("a".repeat(32)), calls, input: calls * 1000, costMicros: calls * 10, refused: { "over-cap": 1 }, ...more });
	const relay = (calls, more) => ({ mode: "count", providers: ["anthropic"], stays: {}, counts: calls === null ? null : counts(calls, more) });
	const source = { source: "host-env" };
	const recordOf = (how) => buildRecord({ job: { id: "gh-1", data: { kind: "github" } }, ...how, startedAt: 0, endedAt: 1 }).relay;
	const ran = await pickup({ over: { runContainer: async () => ({ code: 0, aborted: false, mainCredentialSource: source, modelRelay: relay(3) }) } }).run();
	assert.deepEqual([ran.modelRelay.counts.calls, recordOf({ result: ran }).calls, recordOf({ result: ran }).costMicros, recordOf({ result: ran }).refused], [3, 3, 30, { "over-cap": 1 }]);
	const failed = await pickup({ over: { runContainer: async () => { throw Object.assign(new Error("x"), { mainCredentialSource: source, modelRelay: relay(2) }); } } }).run().then(() => assert.fail("it threw"), (error) => error);
	assert.equal(recordOf({ error: failed }).calls, 2);
	const both = addRelayCounts(relay(3, { outside: 1, outsideMicros: 5 }), relay(4, { refused: { "over-cap": 2, "relay-busy": 1 } }));
	assert.deepEqual([both.counts.calls, both.counts.costMicros, both.counts.outside, both.counts.outsideMicros, both.counts.refused], [7, 70, 1, 5, { "over-cap": 3, "relay-busy": 1 }]);
	assert.deepEqual([addRelayCounts(null, relay(1)).counts.calls, addRelayCounts(relay(1), null).counts.calls, addRelayCounts(relay(1), relay(null)).counts, addRelayCounts(relay(null), relay(1)).counts, addRelayCounts(null, null)], [1, 1, null, null, null]);
});

test("the pickup: a job goes through a relay that answers, and as before where this machine never had one", async () => {
	const w = pickup();
	await w.run();
	assert.deepEqual([w.ran[0].modelRelay, relayProven(w.cwd)], [{ mode: "count" }, true]);
	const fresh = pickup({ up: down, caps: [] });
	assert.equal((await fresh.run()).reason ?? null, null);
	assert.deepEqual([Object.hasOwn(fresh.ran[0], "modelRelay"), relayProven(fresh.cwd)], [false, false]);
});

test("the pickup: a relay that was there and is silent holds the job before anything is minted, cloned or counted; it never gets the key", async () => {
	const w = pickup({ up: down });
	setRelayProven(w.cwd, true);
	await assert.rejects(w.run(), (error) => error instanceof ModelRelayHold && error.modelRelayHold === true && error.budgetReserved === false);
	assert.deepEqual([w.calls, w.comments], [[], []]);
	await assert.rejects(pickup({ up: down, setting: "count" }).run(), ModelRelayHold);
});

test("the pickup: a job with no key for the relay never asks for it, so a silent one holds none of these", async () => {
	for (const [name, more, job] of [
		["another provider", { hostEnv: { MISTRAL_API_KEY: "m" } }, { provider: "mistral", model: "m" }],
		["a sign-in token", { hostEnv: { ANTHROPIC_OAUTH_TOKEN: "sk-ant-oat01-x" } }],
		["switched off", { setting: "off" }],
		["no egress policy", { egress: false }],
		["a venue that keeps the key out itself", { venue: null }],
	]) {
		const w = pickup({ setting: "count", up: down, ...more });
		await w.run(job);
		assert.deepEqual([w.asked, w.ran.length, w.ran[0].modelRelay], [0, 1, undefined], name);
	}
});

test("the pickup: an image whose runner does not know the relay is refused before anything is spent, and told why", async () => {
	const w = pickup({ caps: ["mcp"] });
	const result = await w.run();
	assert.deepEqual([result.outcome, result.reason, result.budgetReserved, w.calls], ["policy", "job-image-model-relay-unsupported", false, []]);
	assert.match(w.comments[0], /does not declare the model relay.*declares: mcp.*Not run\.$/);
});

test("the queue: a job that waits for the relay is asked again in half a minute, with no attempt spent, and its page says what it waits for", async () => {
	const { makeProcessor, QUEUE = "q" } = await import("../src/index.mjs");
	const now = 1_800_000_000_000;
	const w = pickup({ up: down, setting: "count" });
	const redis = withDeferRecords(w.deps.redis);
	const moves = [];
	const processor = makeProcessor({
		cancelJob: () => {}, stopContainer: () => {}, redis, multiHost: false, hostName: "mini1", now: () => now, projects: () => [], recordRun: () => {}, timeoutMs: 100_000,
		getSettings: () => ({ provider: "anthropic", model: MODEL, maxTurns: 30, dailyCap: 10, weeklyCap: null, monthlyCap: null, concurrency: 3, softHoldPct: null }), deps: w.deps,
	});
	const job = { id: "gh-1", name: "github", queueName: QUEUE, attemptsMade: 0, opts: { attempts: 2 }, data: { kind: "github", repo: "o/r", target: { type: "issue", number: 7 }, flow: "f" }, moveToDelayed: async (at) => moves.push(at), updateData: async () => {} };
	const outcome = await processor(job, "tok", new AbortController().signal).catch((error) => error);
	assert.equal(outcome.name, "DelayedError", outcome.stack);
	const record = deferRecordOf(redis, "gh-1");
	assert.deepEqual([moves, record.why, record.until], [[now + 30_000], "model-relay", now + 30_000]);
});
