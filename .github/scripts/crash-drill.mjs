#!/usr/bin/env node
/**
 * The crash drill (issue #1322, part 3; REQ-RUN-RECOVERY): a real worker, a real Valkey, a real Forgejo and the real job
 * image, with a stand-in model the drill serves itself, and one `run.recover` job per scenario:
 *
 *   sigkill    the worker is SIGKILLed after the job's first live checkpoint and started again: the lost attempt's record
 *              says `recovery-enqueued`, the recovery completes, no second recovery, the lost attempt's dollar hold is
 *              settled once by the recovery (`settled-crashed`, the processor's `settleCrashed`) and charged once at its
 *              floor, and no failure comment is posted;
 *   container  the job's container is killed mid-run (`docker kill`): an infrastructure exit, one recovery, the same
 *              checks, but for who settles the lost hold: the worker that saw its container die settles it itself, at
 *              the floor (`settled`, an exit line it cannot trust), so the recovery finds nothing left to settle;
 *   policy     the job exits 2 (its turn budget, a policy stop): no recovery, ever (`CONST-RETRY-INFRA-ONLY`);
 *   valkey     Valkey is paused for 30 seconds mid-run, before the run's first checkpoint: the queue may fail the job on
 *              its lost lock (`maxStalledCount: 0`, a stalled paid job fails, never re-runs) and no recovery has a
 *              checkpoint to start from, so the run is not run twice: its container finishes, one first model call, no
 *              recovery. The worker says what it could not reach, and goes on: it takes the next job and ends it.
 *
 *   node .github/scripts/crash-drill.mjs [scenario ...]
 *
 * It needs docker, the job image (`PI_JOB_IMAGE`, default `pi-job:ci`), the Valkey image (`DRILL_VALKEY_IMAGE`) and the
 * Forgejo image (`DRILL_FORGEJO_IMAGE`), and it starts and removes its own containers (`pd-drill-valkey`,
 * `pd-drill-forgejo`). The job is enqueued the way the receiver enqueues one (its loader, `parseForgejoSubset`,
 * `filterForgejo`, `enqueueForgeJob`), short of the HTTP delivery and the author lookup.
 *
 * The stand-in is this script's own HTTP server, served keyless as a declared model endpoint: no provider is called and
 * no money moves (`CONST-BUDGET-BEFORE-TOKENS`). It is NOT zero-rated, on purpose: a zero-rated job reserves no dollar
 * hold at all (issue #503, `reserveVerdict`), and then there is no hold for a recovery to settle and nothing to watch.
 * So the overlay's `models.json` prices it at a hundredth of a cent per million tokens, a month window is set
 * (`PI_MONTHLY_COST_USD`), and each run holds its per-job cap (`PI_MAX_COST_USD`, $1) in the drill's own Valkey, where
 * the drill reads how each hold ended. Everything it wrote is in `DRILL_DIR` (default a new temp folder): the worker's log,
 * the stand-in's requests and each scenario's verdict, for the workflow to upload.
 */
import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { appendFileSync, chmodSync, createWriteStream, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
const load = (path) => import(pathToFileURL(join(root, path)).href);

const SCENARIOS = ["sigkill", "container", "policy", "valkey"];
const wanted = process.argv.slice(2).length > 0 ? process.argv.slice(2) : SCENARIOS;
for (const s of wanted) if (!SCENARIOS.includes(s)) throw new Error(`unknown scenario ${s}: one of ${SCENARIOS.join(", ")}`);

const env0 = process.env;
const IMAGE = env0.PI_JOB_IMAGE || "pi-job:ci";
// The image the deployment pins (worker/src/valkey-auth.mjs), as every CI Valkey is.
const VALKEY_IMAGE = env0.DRILL_VALKEY_IMAGE || (await load("worker/src/valkey-auth.mjs")).VALKEY_IMAGE;
const FORGEJO_IMAGE = env0.DRILL_FORGEJO_IMAGE || "codeberg.org/forgejo/forgejo:14";
const VALKEY_PORT = Number(env0.DRILL_VALKEY_PORT || 16390);
const FORGEJO_PORT = Number(env0.DRILL_FORGEJO_PORT || 13090);
const STANDIN_PORT = Number(env0.DRILL_STANDIN_PORT || 18090);
// How a job's container reaches this host: Docker Desktop names it, a Linux daemon's default bridge is its gateway.
const HOST_FROM_JOB = env0.DRILL_HOST_FROM_JOB || (process.platform === "linux" ? "172.17.0.1" : "host.docker.internal");
const DIR = env0.DRILL_DIR ? resolve(env0.DRILL_DIR) : mkdtempSync(join(tmpdir(), "pd-crash-drill-"));
mkdirSync(DIR, { recursive: true });
const VALKEY_NAME = "pd-drill-valkey";
const FORGEJO_NAME = "pd-drill-forgejo";
const OWNER = "drill";
const REPO = `${OWNER}/drill`;
// How many tool rounds a long scenario's model asks for, each a `sleep` of SLEEP_S, so its run outlasts the first live
// checkpoint (taken at a quiet point at least a minute after the container starts) with room to kill it after.
const ROUNDS = Number(env0.DRILL_ROUNDS || 40);
const SLEEP_S = 3;

const say = (line) => process.stdout.write(`[drill] ${line}\n`);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const sh = (cmd, args, opts = {}) => execFileSync(cmd, args, { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"], ...opts });
const shQuiet = (cmd, args) => {
	try {
		return sh(cmd, args);
	} catch {
		return null;
	}
};

async function until(what, check, { timeoutMs, everyMs = 1000 }) {
	const deadline = Date.now() + timeoutMs;
	for (;;) {
		const got = await check();
		if (got) return got;
		if (Date.now() > deadline) throw new Error(`timed out after ${Math.round(timeoutMs / 1000)} s waiting for ${what}`);
		await sleep(everyMs);
	}
}

// ---------------------------------------------------------------------------------------------------------------------
// The stand-in model: OpenAI-compatible chat completions, streamed, priced at a token price in models.json.
// ---------------------------------------------------------------------------------------------------------------------

/** What the model does, keyed by the scenario word the issue title carries into the prompt. */
function standinReply(messages) {
	const text = JSON.stringify(messages);
	const scenario = /drill-scenario-([a-z]+)/.exec(text)?.[1] ?? "unknown";
	const rounds = messages.filter((m) => m?.role === "tool").length;
	// The policy scenario never stops asking for tools, so the runner's turn budget ends it with exit 2.
	const more = scenario === "policy" || rounds < (scenario === "valkey" ? Math.ceil(ROUNDS / 2) : ROUNDS);
	return { scenario, rounds, more };
}

function startStandin(log) {
	const server = createServer((req, res) => {
		let body = "";
		req.on("data", (c) => (body += c));
		req.on("end", () => {
			if (req.method !== "POST" || !req.url.endsWith("/chat/completions")) {
				res.writeHead(404).end();
				return;
			}
			let messages = [];
			try {
				messages = JSON.parse(body).messages ?? [];
			} catch {}
			const { scenario, rounds, more } = standinReply(messages);
			appendFileSync(log, `${JSON.stringify({ at: new Date().toISOString(), scenario, rounds, more })}\n`);
			res.writeHead(200, { "content-type": "text/event-stream" });
			const chunk = (payload) => res.write(`data: ${JSON.stringify(payload)}\n\n`);
			const base = { id: `r${rounds}`, object: "chat.completion.chunk", created: 0, model: "m1" };
			const usage = { prompt_tokens: 10, completion_tokens: 3, total_tokens: 13 };
			if (more) {
				const call = { index: 0, id: `call_${rounds}`, type: "function", function: { name: "bash", arguments: JSON.stringify({ command: `sleep ${SLEEP_S}; echo round ${rounds}` }) } };
				chunk({ ...base, choices: [{ index: 0, delta: { role: "assistant", tool_calls: [call] }, finish_reason: null }] });
				chunk({ ...base, choices: [{ index: 0, delta: {}, finish_reason: "tool_calls" }], usage });
			} else {
				chunk({ ...base, choices: [{ index: 0, delta: { role: "assistant", content: "Drill done: nothing to change." }, finish_reason: null }] });
				chunk({ ...base, choices: [{ index: 0, delta: {}, finish_reason: "stop" }], usage });
			}
			res.write("data: [DONE]\n\n");
			res.end();
		});
	});
	return new Promise((r) => server.listen(STANDIN_PORT, "0.0.0.0", () => r(server)));
}

// ---------------------------------------------------------------------------------------------------------------------
// Valkey and Forgejo, in containers of their own
// ---------------------------------------------------------------------------------------------------------------------

function removeContainers() {
	for (const name of [VALKEY_NAME, FORGEJO_NAME]) shQuiet("docker", ["rm", "-f", name]);
}

async function startValkey() {
	sh("docker", ["run", "-d", "--name", VALKEY_NAME, "-p", `127.0.0.1:${VALKEY_PORT}:6379`, VALKEY_IMAGE, "valkey-server", "--appendonly", "yes"]);
	await until("Valkey", () => shQuiet("docker", ["exec", VALKEY_NAME, "valkey-cli", "ping"])?.trim() === "PONG", { timeoutMs: 60_000 });
}

const valkeyCli = (...args) => sh("docker", ["exec", VALKEY_NAME, "valkey-cli", "--raw", ...args]).trim();

async function forgejo(method, path, { body, token, basic } = {}) {
	const headers = { accept: "application/json", ...(body ? { "content-type": "application/json" } : {}) };
	if (token) headers.authorization = `token ${token}`;
	if (basic) headers.authorization = `Basic ${Buffer.from(basic).toString("base64")}`;
	const res = await fetch(`http://127.0.0.1:${FORGEJO_PORT}/api/v1${path}`, { method, headers, body: body ? JSON.stringify(body) : undefined });
	const text = await res.text();
	if (!res.ok) throw new Error(`Forgejo ${method} ${path} answered ${res.status}: ${text.slice(0, 300)}`);
	return text ? JSON.parse(text) : null;
}

async function startForgejo() {
	sh("docker", ["run", "-d", "--name", FORGEJO_NAME, "-p", `127.0.0.1:${FORGEJO_PORT}:3000`, "-e", "FORGEJO__security__INSTALL_LOCK=true", "-e", "FORGEJO__database__DB_TYPE=sqlite3", "-e", `FORGEJO__server__ROOT_URL=http://127.0.0.1:${FORGEJO_PORT}/`, "-e", "FORGEJO__service__DISABLE_REGISTRATION=true", "-e", "FORGEJO__webhook__ALLOWED_HOST_LIST=*", FORGEJO_IMAGE]);
	await until("Forgejo's API", async () => {
		try {
			return (await fetch(`http://127.0.0.1:${FORGEJO_PORT}/api/v1/version`)).ok;
		} catch {
			return false;
		}
	}, { timeoutMs: 120_000, everyMs: 2000 });
	const password = `Drill-${randomUUID()}`;
	await until("the admin account", () => shQuiet("docker", ["exec", "-u", "git", FORGEJO_NAME, "forgejo", "admin", "user", "create", "--admin", "--username", OWNER, "--password", password, "--email", "drill@example.invalid", "--must-change-password=false"]) !== null, { timeoutMs: 60_000, everyMs: 2000 });
	const basic = `${OWNER}:${password}`;
	const token = (await forgejo("POST", `/users/${OWNER}/tokens`, { basic, body: { name: "drill", scopes: ["write:repository", "write:issue", "write:user"] } })).sha1;
	const me = await forgejo("GET", "/user", { token });
	await forgejo("POST", "/user/repos", { token, body: { name: "drill", auto_init: true, default_branch: "main", private: false } });
	await forgejo("POST", `/repos/${REPO}/branch_protections`, { token, body: { rule_name: "main", enable_push: false } });
	await forgejo("POST", `/repos/${REPO}/labels`, { token, body: { name: "pi", color: "#0055aa" } });
	await forgejo("POST", `/repos/${REPO}/labels`, { token, body: { name: "pi-policy", color: "#aa5500" } });
	return { token, botId: me.id };
}

// ---------------------------------------------------------------------------------------------------------------------
// The deployment and the worker
// ---------------------------------------------------------------------------------------------------------------------

function writeDeployment({ token, botId }) {
	const deploy = join(DIR, "deploy");
	const state = join(DIR, "state");
	const overlay = join(DIR, "overlay");
	const home = join(DIR, "home");
	for (const d of [deploy, join(state, "logs"), overlay, home]) mkdirSync(d, { recursive: true });
	for (const d of [join(state, "sessions"), join(DIR, "jobs"), join(DIR, "residents")]) {
		mkdirSync(d, { recursive: true, mode: 0o700 });
		chmodSync(d, 0o700);
	}
	writeFileSync(join(deploy, "triggers.json"), `${JSON.stringify({
		triggers: [
			{ on: { type: "label", any: ["pi"] }, run: { kind: "forgejo", flow: "fix", recover: true, provider: "standin", model: "m1" } },
			{ on: { type: "label", any: ["pi-policy"] }, run: { kind: "forgejo", flow: "fix", recover: true, provider: "standin", model: "m1", maxTurns: 2 } },
		],
	}, null, 2)}\n`);
	writeFileSync(join(deploy, "model-endpoints.json"), `${JSON.stringify({ version: 1, endpoints: [{ id: "standin", host: HOST_FROM_JOB, port: STANDIN_PORT, slots: 4, keyless: true }] }, null, 2)}\n`);
	const model = { id: "m1", name: "drill stand-in", reasoning: false, input: ["text"], cost: { input: 0.01, output: 0.01, cacheRead: 0, cacheWrite: 0 }, contextWindow: 64000, maxTokens: 1024, compat: { maxTokensField: "max_tokens" } };
	writeFileSync(join(overlay, "models.json"), `${JSON.stringify({ providers: { standin: { baseUrl: `http://${HOST_FROM_JOB}:${STANDIN_PORT}/v1`, api: "openai-completions", apiKey: "$PI_DISPATCH_KEYLESS", models: [model] } } }, null, 2)}\n`);
	const env = {
		PATH: env0.PATH,
		HOME: home,
		...(env0.DOCKER_CONFIG ? { DOCKER_CONFIG: env0.DOCKER_CONFIG } : {}),
		...(env0.DOCKER_HOST ? { DOCKER_HOST: env0.DOCKER_HOST } : {}),
		VALKEY_URL: `redis://127.0.0.1:${VALKEY_PORT}`,
		FORGEJO_URL: `http://127.0.0.1:${FORGEJO_PORT}`,
		FORGEJO_TOKEN: token,
		FORGEJO_BOT_ID: String(botId),
		FORGEJO_WEBHOOK_SECRET: randomUUID(),
		PI_TRIGGERS_FILE: join(deploy, "triggers.json"),
		PI_MODEL_ENDPOINTS_FILE: join(deploy, "model-endpoints.json"),
		PI_GLOBAL_PI_DIR: overlay,
		PI_LOGS_DIR: join(state, "logs"),
		PI_SETTINGS_FILE: join(state, "settings.json"),
		PI_SESSIONS_DIR: join(state, "sessions"),
		// The drill's own job and resident folders: another worker of this account (a lab on a workstation) shares the
		// default per-account ones, and its sweep would remove this drill's job folders mid-run.
		PI_JOBS_DIR: join(DIR, "jobs"),
		PI_RESIDENTS_DIR: join(DIR, "residents"),
		// A checkpoint is skipped while its store's disk has under 5% free (workspace-checkpoint.mjs, `diskOk`): a
		// crowded workstation runs the drill with the store on a volume of its own.
		...(env0.DRILL_CHECKPOINTS_DIR ? { PI_CHECKPOINTS_DIR: resolve(env0.DRILL_CHECKPOINTS_DIR) } : {}),
		PI_JOB_IMAGE: IMAGE,
		PI_PROVIDER: "standin",
		PI_MODEL: "m1",
		PI_EGRESS: "0",
		PI_WORKER_NAME: "drill",
		// A per-job dollar cap and a window to hold it in, so every run of the priced stand-in reserves a hold the drill can
		// watch settle (`run:budget:<run>`). $1 a run against $100 a month: the drill's dozen holds never reach the cap.
		PI_MAX_COST_USD: "1",
		PI_MONTHLY_COST_USD: "100",
		PI_DOCTOR_INTERVAL_HOURS: "0",
	};
	return { deploy, state, env };
}

/**
 * The worker's boot reaper removes EVERY `pi-job-*` container on its daemon (`makeReaper`, `isJobNamespace`), and the
 * drill starts a worker twice. On a CI runner there is no other; on a workstation another worker's running job would be
 * killed, so the drill refuses to start a worker beside a job container it did not queue.
 */
function refuseForeignJobs() {
	const names = (shQuiet("docker", ["ps", "-a", "--filter", "name=pi-job-", "--format", "{{.Names}}"]) ?? "").split("\n").map((n) => n.trim()).filter((n) => n.startsWith("pi-job-"));
	const ours = new Set(queued.flatMap((id) => [id, `${id}.r1`, `${id}.r2`]).map((id) => drillJobName(id)));
	const foreign = names.filter((n) => !ours.has(n));
	if (foreign.length > 0) throw new Error(`job containers the drill did not start are on this docker daemon (${foreign.join(", ")}); the worker's boot reaper would remove them, so the drill stops here`);
}
let drillJobName = (id) => `pi-job-${id}`;

class Worker {
	constructor(deployment) {
		this.deployment = deployment;
		this.child = null;
		this.log = join(DIR, "worker.log");
		this.starts = 0;
	}
	start() {
		refuseForeignJobs();
		this.starts += 1;
		const out = createWriteStream(this.log, { flags: "a" });
		out.write(`\n=== worker start ${this.starts} at ${new Date().toISOString()} ===\n`);
		this.child = spawn(process.execPath, [join(root, "worker/src/cli.mjs"), "worker"], { cwd: this.deployment.deploy, env: this.deployment.env, stdio: ["ignore", "pipe", "pipe"] });
		this.child.stdout.pipe(out, { end: false });
		this.child.stderr.pipe(out, { end: false });
		this.exited = new Promise((r) => this.child.once("exit", (code, signal) => r({ code, signal })));
	}
	async kill(signal) {
		this.child.kill(signal);
		return this.exited;
	}
	text() {
		return existsSync(this.log) ? readFileSync(this.log, "utf8") : "";
	}
}

// ---------------------------------------------------------------------------------------------------------------------
// One job: an issue, enqueued as the receiver enqueues it
// ---------------------------------------------------------------------------------------------------------------------

async function enqueueFor(scenario, { token, botId, deployment }) {
	const label = scenario === "policy" ? "pi-policy" : "pi";
	const issue = await forgejo("POST", `/repos/${REPO}/issues`, { token, body: { title: `drill-scenario-${scenario}`, body: `The crash drill's ${scenario} scenario (drill-scenario-${scenario}). Nothing needs changing.` } });
	const { loadReceiverConfig } = await load("receiver/src/config.mjs");
	const { parseForgejoSubset } = await load("receiver/src/forgejo-subset.mjs");
	const { filterForgejo } = await load("receiver/src/filter-forgejo.mjs");
	const cfg = loadReceiverConfig({ ...deployment.env });
	const payload = { action: "opened", sender: { id: botId + 1000, login: "drill-human" }, issue: { number: issue.number, title: issue.title, body: issue.body, labels: [{ name: label }] }, repository: { full_name: REPO } };
	const decided = filterForgejo("issues", parseForgejoSubset(payload), cfg.triggers?.forgejo, cfg.triggers?.knownFlows, botId, true, randomUUID());
	assert.equal(decided.enqueue, true, `the receiver's filter enqueues the ${scenario} job (${decided.reason ?? ""})`);
	const { makeQueue, enqueueForgeJob } = await load("worker/src/queue.mjs");
	const { parseConnection } = await load("worker/src/connection.mjs");
	const queue = makeQueue(parseConnection(deployment.env.VALKEY_URL, { failFast: true }));
	try {
		const { jobId } = await enqueueForgeJob(queue, "forgejo", decided.job);
		queued.push(jobId);
		say(`${scenario}: issue #${issue.number}, job ${jobId}`);
		return { jobId, issue: issue.number };
	} finally {
		await queue.close();
	}
}

const recordPath = (deployment, id) => join(deployment.state, "logs", `${String(id).replace(/[^A-Za-z0-9._-]/g, "_")}.json`);
function record(deployment, id) {
	try {
		return JSON.parse(readFileSync(recordPath(deployment, id), "utf8"));
	} catch {
		return null;
	}
}
const ended = (r) => r && typeof r.outcome === "string" && r.outcome !== "running";

/** The job's running container, by the name the worker gives it (`jobContainerName`), or null. */
async function jobContainer(jobId) {
	const { jobContainerName } = await load("worker/src/container-names.mjs");
	const name = jobContainerName(jobId);
	const running = (shQuiet("docker", ["ps", "--filter", `name=${name}`, "--format", "{{.Names}}"]) ?? "").split("\n").map((n) => n.trim());
	return running.includes(name) ? name : null;
}
/** Every job this drill queued, so only their containers are ever removed. */
const queued = [];

async function failureComments({ token, issue }) {
	const comments = await forgejo("GET", `/repos/${REPO}/issues/${issue}/comments`, { token });
	return comments.filter((c) => /^Failed:/m.test(c.body ?? ""));
}

/** The run's holds by container number, `{ 1: "settled-crashed", 2: "held" }`, from its ledger (`run:budget:<run>`). */
function holdStates(jobId) {
	const raw = valkeyCli("HGETALL", budget.runKey(jobId));
	const lines = raw === "" ? [] : raw.split("\n");
	const out = {};
	for (let i = 0; i + 1 < lines.length; i += 2) {
		const seq = /^s(\d+)$/.exec(lines[i])?.[1];
		if (seq) out[seq] = lines[i + 1];
	}
	return out;
}
/** The deployment's month dollar window now, in micros (0 when absent). */
const monthMicros = () => Number(valkeyCli("GET", budget.monthKey()) || 0);
let budget = null;

// ---------------------------------------------------------------------------------------------------------------------
// The scenarios
// ---------------------------------------------------------------------------------------------------------------------

/**
 * The run's lost attempt, its one recovery completed, the lost hold settled once, no failure comment. `lost` is the state
 * the lost attempt's hold must be in while the recovery runs: `settled-crashed` when its worker died (the recovery's
 * `settleCrashed` settled it), `settled` when its worker saw the container die and settled it itself. The ledger is read
 * WHILE the recovery's container runs, since the run's final outcome removes it. `monthBefore` is the month window
 * before the job was queued: afterwards it holds the lost hold at its floor ($1) once, plus what the recovery's calls
 * cost (micros), never two floors (a hold charged twice) and never less (a crashed hold given back).
 */
async function recoveredOnce(ctx, { jobId, issue }, { lost, monthBefore }) {
	await until("the lost attempt's record (recovery-enqueued)", () => record(ctx.deployment, jobId)?.reason === "recovery-enqueued", { timeoutMs: 300_000, everyMs: 2000 });
	await until("the recovery's container", async () => {
		if (ended(record(ctx.deployment, `${jobId}.r1`))) throw new Error("the recovery ended before its holds could be read: read worker.log");
		return jobContainer(`${jobId}.r1`);
	}, { timeoutMs: 300_000, everyMs: 1000 });
	const during = holdStates(jobId);
	assert.equal(during[1], lost, `the lost attempt's hold is ${lost} while the recovery runs (${JSON.stringify(during)})`);
	assert.equal(during[2], "held", `the recovery holds its own (${JSON.stringify(during)})`);
	assert.deepEqual(Object.keys(during).sort(), ["1", "2"], `two containers, two holds (${JSON.stringify(during)})`);
	const r1 = await until("the recovery's record to end", () => (ended(record(ctx.deployment, `${jobId}.r1`)) ? record(ctx.deployment, `${jobId}.r1`) : null), { timeoutMs: 600_000, everyMs: 3000 });
	assert.equal(r1.outcome, "completed", `the recovery completed (${r1.outcome} ${r1.reason ?? ""})`);
	assert.equal(record(ctx.deployment, `${jobId}.r2`), null, "one recovery, never a second");
	const charged = monthMicros() - monthBefore;
	assert.ok(charged >= 1_000_000 && charged < 1_100_000, `the month window holds the lost hold's floor once, plus the recovery's cost (${charged} micros)`);
	assert.deepEqual(await failureComments({ token: ctx.token, issue }), [], "no failure comment");
}

/**
 * The run's first LIVE checkpoint: its pointer published while its container still runs. A container that ends at once
 * publishes an exit checkpoint too, and killing anything after that drills nothing, so a run that ended first fails
 * here with its record's words rather than later as a recovery that went wrong.
 */
async function firstLiveCheckpoint(ctx, jobId) {
	const { checkpointPointerKey } = await load("worker/src/run-checkpoint.mjs");
	return until("the first checkpoint of the running job", async () => {
		const r = record(ctx.deployment, jobId);
		if (ended(r)) throw new Error(`the job ended before its first live checkpoint (${r.outcome} ${r.reason ?? ""}, exit ${r.exitCode ?? "?"}): read worker.log`);
		if (valkeyCli("EXISTS", checkpointPointerKey(jobId)) !== "1") return null;
		return jobContainer(jobId);
	}, { timeoutMs: 300_000, everyMs: 2000 });
}

const SCENARIO_RUNS = {
	async sigkill(ctx) {
		const monthBefore = monthMicros();
		const job = await enqueueFor("sigkill", ctx);
		await firstLiveCheckpoint(ctx, job.jobId);
		say("sigkill: first checkpoint published, SIGKILL the worker");
		await ctx.worker.kill("SIGKILL");
		// The job's container outlives its worker; the restarted worker's boot reaper takes it, as after a real crash.
		ctx.worker.start();
		await recoveredOnce(ctx, job, { lost: "settled-crashed", monthBefore });
	},
	async container(ctx) {
		const monthBefore = monthMicros();
		const job = await enqueueFor("container", ctx);
		const name = await firstLiveCheckpoint(ctx, job.jobId);
		say(`container: first checkpoint published, docker kill ${name}`);
		sh("docker", ["kill", name]);
		await recoveredOnce(ctx, job, { lost: "settled", monthBefore });
	},
	async policy(ctx) {
		const job = await enqueueFor("policy", ctx);
		const r = await until("the policy stop's record", () => (ended(record(ctx.deployment, job.jobId)) ? record(ctx.deployment, job.jobId) : null), { timeoutMs: 300_000, everyMs: 2000 });
		assert.equal(r.exitCode, 2, `the job exited 2, a policy stop (${r.outcome} ${r.reason ?? ""} exit ${r.exitCode})`);
		assert.notEqual(r.reason, "recovery-enqueued", "a policy stop is never recovered");
		await sleep(15_000);
		assert.equal(record(ctx.deployment, `${job.jobId}.r1`), null, "no recovery was queued for it");
	},
	async valkey(ctx) {
		const job = await enqueueFor("valkey", ctx);
		await until("the job's container", () => jobContainer(job.jobId), { timeoutMs: 120_000 });
		await sleep(10_000);
		const before = ctx.worker.text().length;
		say("valkey: docker pause for 30 s");
		sh("docker", ["pause", VALKEY_NAME]);
		await sleep(30_000);
		sh("docker", ["unpause", VALKEY_NAME]);
		const r = await until("the job's record to end", () => (ended(record(ctx.deployment, job.jobId)) ? record(ctx.deployment, job.jobId) : null), { timeoutMs: 600_000, everyMs: 3000 });
		assert.equal(r.outcome, "completed", `the job completed (${r.outcome} ${r.reason ?? ""})`);
		assert.equal(record(ctx.deployment, `${job.jobId}.r1`), null, "it was not run a second time");
		const said = ctx.worker.text().slice(before);
		assert.match(said, /Valkey error|"event":"[a-z_]+_(unreachable|write_failed|unavailable)"/, "the worker said what it could not reach");
		const runs = readFileSync(join(DIR, "standin.jsonl"), "utf8").split("\n").filter((l) => l.includes('"scenario":"valkey"') && l.includes('"rounds":0,'));
		assert.equal(runs.length, 1, `the model was asked to start the valkey job once (${runs.length})`);
		// It goes on: the next job is taken and ended (a policy stop, the quickest end there is).
		const next = await enqueueFor("policy", ctx);
		const after = await until("the next job's record to end", () => (ended(record(ctx.deployment, next.jobId)) ? record(ctx.deployment, next.jobId) : null), { timeoutMs: 300_000, everyMs: 2000 });
		assert.equal(after.exitCode, 2, `the worker took the next job and ended it (${after.outcome} ${after.reason ?? ""})`);
	},
};

// ---------------------------------------------------------------------------------------------------------------------

/** A drill stopped by hand or by a cancelled job still removes what it started. */
function onSignal(worker) {
	const stop = (signal) => {
		try {
			worker()?.child?.kill("SIGKILL");
		} catch {}
		if (env0.DRILL_KEEP !== "1") removeContainers();
		process.exit(signal === "SIGINT" ? 130 : 143);
	};
	process.once("SIGINT", stop);
	process.once("SIGTERM", stop);
}

async function main() {
	say(`folder ${DIR}; image ${IMAGE}; scenarios ${wanted.join(", ")}`);
	const { runBudgetKeyFor } = await load("worker/src/run-budget-ledger.mjs");
	const { deploymentWindowsAt } = await load("worker/src/dollar-budget.mjs");
	budget = { runKey: runBudgetKeyFor, monthKey: () => deploymentWindowsAt(Date.now()).month.key };
	drillJobName = (await load("worker/src/container-names.mjs")).jobContainerName;
	removeContainers();
	const standin = await startStandin(join(DIR, "standin.jsonl"));
	const results = [];
	let worker = null;
	onSignal(() => worker);
	try {
		await startValkey();
		const forge = await startForgejo();
		const deployment = writeDeployment(forge);
		worker = new Worker(deployment);
		worker.start();
		const ctx = { ...forge, deployment, worker };
		for (const scenario of wanted) {
			const started = Date.now();
			try {
				if (!worker.child || worker.child.exitCode !== null) worker.start();
				await SCENARIO_RUNS[scenario](ctx);
				results.push({ scenario, ok: true, seconds: Math.round((Date.now() - started) / 1000) });
				say(`${scenario}: PASSED`);
			} catch (error) {
				results.push({ scenario, ok: false, seconds: Math.round((Date.now() - started) / 1000), error: String(error?.message ?? error) });
				say(`${scenario}: FAILED: ${error?.message ?? error}`);
			}
		}
	} catch (error) {
		results.push({ scenario: "setup", ok: false, seconds: 0, error: String(error?.stack ?? error) });
		say(`setup FAILED: ${error?.stack ?? error}`);
	} finally {
		if (worker?.child && worker.child.exitCode === null) await worker.kill("SIGTERM");
		standin.close();
		writeFileSync(join(DIR, "results.json"), `${JSON.stringify(results, null, 2)}\n`);
		if (env0.DRILL_KEEP !== "1") removeContainers();
		const { jobContainerName } = await load("worker/src/container-names.mjs");
		for (const id of queued) for (const name of [jobContainerName(id), jobContainerName(`${id}.r1`), jobContainerName(`${id}.r2`)]) shQuiet("docker", ["rm", "-f", name]);
	}
	for (const r of results) say(`${r.ok ? "ok  " : "FAIL"} ${r.scenario} (${r.seconds} s)${r.error ? `: ${r.error}` : ""}`);
	say(`worker log: ${join(DIR, "worker.log")}; records: ${existsSync(join(DIR, "state", "logs")) ? readdirSync(join(DIR, "state", "logs")).join(", ") : "none"}`);
	process.exitCode = results.length === wanted.length && results.every((r) => r.ok) ? 0 : 1;
}

await main();
