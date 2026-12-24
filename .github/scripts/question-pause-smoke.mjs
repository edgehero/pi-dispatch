#!/usr/bin/env node
/**
 * The proof of the `questionPause` capability (issue #1567, INT-QUESTION-WAIT-CONTRACT), on a real container of a real image:
 *
 *   paused   the baked runner asks and waits inside its call; its container is frozen for longer than its idle limit, the answer
 *            is put in its folder, it is thawed, and the SAME container goes on: a process it had started before the wait still
 *            runs, no provider call is left without an answer, and the run ends by itself on its signed line
 *   closed   a frozen container is killed, never stopped (a `stop` waits its whole grace for a process that cannot hear it),
 *            and is gone
 *   asleep   a new container goes on from the transcript the killed one left, with the answer as its call's result
 *
 * The model is a stand-in on the container's own loopback, under `--network none`: no key, nothing to spend.
 *
 *   node .github/scripts/question-pause-smoke.mjs <image> [docker|podman]
 *
 * podman-conformance.mjs runs `questionPauseCase` for its venue with the user and the mounts its jobs have.
 */
import { spawn } from "node:child_process";
import { createHmac, randomBytes } from "node:crypto";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { fileURLToPath } from "node:url";

const IDLE_MS = 10_000;
const FROZEN_MS = 13_000;
const START_MS = 90_000;
const PORT = 18767;
const ANSWER = "The person answered: go left.";

/** The model: starts a process that leaves a beat, asks, reads the beat back, and ends by repeating what it was told. */
const MODEL = `import { createServer } from "node:http";
createServer((req, res) => {
	let body = "";
	req.on("data", (chunk) => (body += chunk));
	req.on("end", () => {
		const tools = JSON.parse(body).messages.filter((m) => m.role === "tool");
		console.log("model-asked " + tools.length);
		const say = (payload) => res.write("data: " + JSON.stringify({ id: "r", object: "chat.completion.chunk", created: 0, model: "m1", ...payload }) + "\\n\\n");
		const usage = { prompt_tokens: 100, completion_tokens: 10, total_tokens: 110 };
		const call = (name, args) => { say({ choices: [{ index: 0, delta: { role: "assistant", tool_calls: [{ index: 0, id: "call_" + tools.length, type: "function", function: { name, arguments: JSON.stringify(args) } }] }, finish_reason: null }] }); say({ choices: [{ index: 0, delta: {}, finish_reason: "tool_calls" }], usage }); };
		const text = (content) => { say({ choices: [{ index: 0, delta: { role: "assistant", content }, finish_reason: null }] }); say({ choices: [{ index: 0, delta: {}, finish_reason: "stop" }], usage }); };
		res.writeHead(200, { "content-type": "text/event-stream" });
		if (tools.length === 0) call("bash", { command: "(while :; do echo beat >> /tmp/beat; sleep 0.2; done) >/dev/null 2>&1 & echo started" });
		else if (tools.length === 1) call("await_human_input", { key: "way", question: "Which way?" });
		else if (tools.length === 2) { console.log("model-told " + JSON.stringify(tools[1].content)); call("bash", { command: "a=$(wc -l < /tmp/beat); sleep 1; b=$(wc -l < /tmp/beat); [ \\"$b\\" -gt \\"$a\\" ] && echo still-beating || echo no-beat" }); }
		else { console.log("model-beat " + JSON.stringify(tools[2].content)); text("done"); }
		res.end("data: [DONE]\\n\\n");
	});
}).listen(${PORT}, "127.0.0.1");
`;

const MODELS = { providers: { standin: { baseUrl: `http://127.0.0.1:${PORT}/v1`, api: "openai-completions", apiKey: "$PI_DISPATCH_KEYLESS", models: [{ id: "m1", name: "m1", reasoning: false, input: ["text"], cost: { input: 1, output: 1, cacheRead: 0, cacheWrite: 0 }, contextWindow: 64000, maxTokens: 1024, compat: { maxTokensField: "max_tokens" } }] } } };

/** The last `event` line in `out` whose signature is this key's, or null: an unsigned or altered one is none. PURE. */
export function signedLine(out, event, key) {
	const raw = String(out).split("\n").findLast((line) => line.startsWith(`{"event":"${event}"`));
	const at = raw?.lastIndexOf(',"auth":"') ?? -1;
	if (at <= 0) return null;
	return createHmac("sha256", key).update(`${raw.slice(0, at)}}`).digest("hex") === raw.trim().slice(at + 9, -2) ? JSON.parse(raw) : null;
}

/** What a run that went on must show, in words of what is missing, or null. PURE. */
export function wokenFault({ code, out, key, beats }) {
	const exit = signedLine(out, "exit", key);
	if (exit === null) return "it left no exit line signed with its key";
	if (code !== 0 || exit.reason !== "stop") return `it ended ${code}, ${exit.reason}`;
	if (!out.includes(`model-told ${JSON.stringify(ANSWER)}`)) return "its model was not told the answer as the call's result";
	if (exit.tokens?.costUnanswered !== 0) return `${exit.tokens?.costUnanswered ?? "an unknown number of"} provider call(s) got no answer`;
	if (beats && !/model-beat ".*still-beating/.test(out)) return "the process it started before the wait did not go on";
	return null;
}

function run(bin, args, { input = null } = {}) {
	const child = spawn(bin, args, { stdio: ["pipe", "pipe", "pipe"] });
	const ran = { out: "", code: null };
	child.stdout.on("data", (chunk) => (ran.out += chunk));
	child.stderr.on("data", (chunk) => (ran.out += chunk));
	child.stdin.on("error", () => {});
	child.stdin.end(input ?? "");
	ran.done = new Promise((settle) => {
		child.on("error", (error) => ((ran.out += String(error?.message)), (ran.code = -1), settle(ran)));
		child.on("close", (code) => ((ran.code = code), settle(ran)));
	});
	return ran;
}

/** The whole case on one image and one engine: `{ ok, detail }`. `user` and `mount` are what this venue's jobs run with. */
export async function questionPauseCase({ image, bin = "docker", user = [], mount = "" }) {
	const root = mkdtempSync(join(tmpdir(), "pi-question-pause-"));
	const key = randomBytes(32).toString("hex");
	const names = [];
	const engine = (...args) => run(bin, args).done;
	const start = (dir, more = []) => {
		const name = `pi-question-pause-${randomBytes(6).toString("hex")}`;
		names.push(name);
		const at = (from, to, ro = false) => ["-v", `${join(dir, from)}:${to}${ro || mount ? `:${[ro ? "ro" : null, mount || null].filter(Boolean).join(",")}` : ""}`];
		const env = { PI_JOB_ID: "pi-question-pause", PI_PROVIDER: "standin", PI_MODEL: "m1", PI_MAX_TURNS: "10", PI_MAX_COST_MICROS: "1000000", PI_DISPATCH_KEYLESS: "keyless", PI_OFFLINE: "1", PI_EXIT_AUTH: "stdin", PI_AWAIT_INPUT: "1", PI_QUESTION_PAUSE: "1", PI_SESSION_FILE: "/session/current.jsonl", PI_JOB_IDLE_MS: String(IDLE_MS) };
		return { name, ran: run(bin, ["run", "-i", "--init", "--name", name, "--network", "none", "--cap-drop=ALL", "--security-opt", "no-new-privileges", ...user, ...Object.entries(env).flatMap(([k, v]) => ["-e", `${k}=${v}`]), ...more, ...at("job", "/job", true), ...at("global", "/opt/pi-global", true), ...at("workspace", "/workspace"), ...at("session", "/session"), ...at("outbox", "/outbox"), ...at("answer", "/run/pi-dispatch/answer", true), "--entrypoint", "sh", image, "-c", "node /job/model.mjs & exec /entrypoint.sh"], { input: `${key}\n` }) };
	};
	/** One run up to its question, then frozen: `{ dir, name, ran, wait }`, or a fault in words. */
	const asked = async (label) => {
		const dir = join(root, label);
		for (const sub of ["job", "global", "workspace", "session", "outbox", "answer"]) {
			mkdirSync(join(dir, sub), { recursive: true });
			chmodSync(join(dir, sub), 0o777);
		}
		writeFileSync(join(dir, "job", "prompt.md"), "Ask which way, then go.");
		writeFileSync(join(dir, "job", "model.mjs"), MODEL);
		writeFileSync(join(dir, "global", "models.json"), JSON.stringify(MODELS));
		writeFileSync(join(dir, "session", "current.jsonl"), "");
		chmodSync(join(dir, "session", "current.jsonl"), 0o666);
		const at = { dir, ...start(dir) };
		for (const until = Date.now() + START_MS; Date.now() < until && at.ran.code === null; await delay(100)) {
			const line = signedLine(at.ran.out, "waiting", key);
			if (line === null) continue;
			const froze = await engine("pause", at.name);
			if (froze.code !== 0) return `the container could not be paused: ${froze.out.trim()}`;
			const state = (await engine("inspect", "-f", "{{.State.Status}}", at.name)).out.trim();
			return state === "paused" ? { ...at, wait: line.wait } : `the container was ${state || "unread"} after a pause`;
		}
		return `it never waited (exit ${at.ran.code ?? "none"}): ${at.ran.out.slice(-1500)}`;
	};
	const answer = (at) => {
		writeFileSync(join(at.dir, "answer", ".next"), JSON.stringify({ v: 1, wait: at.wait, waitedMs: FROZEN_MS, text: ANSWER }), { mode: 0o644 });
		chmodSync(join(at.dir, "answer", ".next"), 0o644);
		renameSync(join(at.dir, "answer", ".next"), join(at.dir, "answer", "answer.json"));
	};
	const ended = async (ran) => {
		const late = new AbortController();
		await Promise.race([ran.done, delay(START_MS, null, { signal: late.signal }).catch(() => {})]);
		late.abort();
		return { code: ran.code, out: ran.out, key };
	};
	const no = (detail) => ({ ok: false, detail });
	try {
		const paused = await asked("paused");
		if (typeof paused === "string") return no(paused);
		await delay(FROZEN_MS);
		if (paused.ran.code !== null) return no(`a frozen container ended by itself (${paused.ran.code})`);
		answer(paused);
		const thawed = await engine("unpause", paused.name);
		if (thawed.code !== 0) return no(`the container could not be thawed: ${thawed.out.trim()}`);
		const fault = wokenFault({ ...(await ended(paused.ran)), beats: true });
		if (fault !== null) return no(`thawed with its answer, ${fault}: ${paused.ran.out.slice(-1500)}`);

		const closed = await asked("closed");
		if (typeof closed === "string") return no(closed);
		const at = Date.now();
		const killed = await engine("kill", closed.name);
		const { code } = await ended(closed.ran);
		const took = Date.now() - at;
		if (killed.code !== 0 || code !== 137) return no(`a kill on the frozen container answered ${killed.code} and its run ended ${code}: ${killed.out.trim()}`);
		if (took > 5000) return no(`a kill on the frozen container took ${took} ms`);

		answer(closed);
		const woken = start(closed.dir, ["-e", "PI_WAKE=1"]);
		const slept = wokenFault({ ...(await ended(woken.ran)), beats: false });
		if (slept !== null) return no(`in a new container, from the transcript, ${slept}: ${woken.ran.out.slice(-1500)}`);
		return { ok: true, detail: `frozen ${FROZEN_MS / 1000} s over an idle limit of ${IDLE_MS / 1000} s, answered and thawed, the same container went on; killed while frozen in ${took} ms; and a new one went on from its transcript` };
	} finally {
		if (names.length > 0) await engine("rm", "-f", ...names);
		// Files a job's own user wrote may not be this account's to remove: said, never a failure of the case.
		try {
			rmSync(root, { recursive: true, force: true });
		} catch {
			if (existsSync(root)) console.error(`left behind: ${root}`);
		}
	}
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
	const [image, bin = "docker"] = process.argv.slice(2);
	if (!image || !["docker", "podman"].includes(bin)) {
		console.error("Usage: node .github/scripts/question-pause-smoke.mjs <image> [docker|podman]");
		process.exit(2);
	}
	const { ok, detail } = await questionPauseCase({ image, bin });
	console.log(`${ok ? "PASS" : "FAIL"} question pause: ${detail}`);
	process.exitCode = ok ? 0 : 1;
}
