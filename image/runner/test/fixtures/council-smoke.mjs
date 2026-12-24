/**
 * Offline proof of the `council` capability (issue #1240), over the runner itself: `run-job.mjs`, as the worker starts it, with
 * the job input `/job/council.json` where a worker writes it, against a stand-in provider on this process's own loopback. A
 * runner that ignores the input would run an agent on the job's prompt instead, so the proof is what the job asked and left:
 *
 *   a council    the decision model is handed the three texts to class, each in its own call; then each of two models is asked by itself what the request
 *                is, and what it leans on is looked up in what it was given; then they are asked twice, with no tool offered, each
 *                under its own role and the rule to flag, over the whole request with its choices' keys and the earlier decisions
 *                of its class first, the second time shown the other's first vote; the result file holds the three classes and the four
 *                votes, and the exit line signed with the job's key carries that file's digest
 *   one round    a council of one round asks each member once
 *   a set        two questions asked together (issue #1566) are read as one text and voted on one by one, both in each member's one call
 *   a flag       a member that flags the request ends the council there, with its one vote
 *   no time      a member that does not answer inside the council's time ends it
 *   no room      under a cap one vote could pass, no request is sent and no result is written
 *
 * Run directly, as the image's conformance script does, with no network but loopback, no key and nothing to spend.
 */
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { createHash, createHmac } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const KEY = "0123456789abcdef".repeat(4);
const member = (role, id) => ({ role, looksFor: null, model: { provider: "council-smoke", id } });
/** The job input as a worker writes it, written out: a test holds it to the worker's own (`councilInputOf`). */
const CHOICES = ["per-key", "per-account"];
const earlier = (asked, over = {}) => ({ ...over, agent: { asked, choice: "Yes" }, person: { chose: "yes" } });
export const INPUT = Object.freeze({
	version: 1, members: [{ ...member("risk", "m1"), looksFor: "WHAT-CANNOT-BE-UNDONE" }, member("cost", "m2")], rounds: 2, limitMs: 60_000, decisionModel: { provider: "openrouter", id: "typesafe/jev-1.13" }, choices: CHOICES,
	asks: ["THE-QUESTION-ALONE", "THE-WHOLE-REQUEST", "THE-REQUEST-WITH-ITS-ISSUE"], look: true, data: { request: { kind: "question", question: "REQUEST-QUESTION", choices: CHOICES.map((key) => ({ key, label: `Label of ${key}` })) }, item: { title: "ITEM-TITLE", body: "ITEM-BODY says what the REQUEST-QUESTION means", comments: [] }, project: { id: "api", files: [], answers: [] }, person: { notes: "PERSONS-NOTES" }, earlier: [] },
	earlier: [earlier("NEWEST-EARLIER"), earlier("SAME-CLASS-EARLIER", { class: "convention" })],
});
/** The classes the decision model answers from, written out: a test holds them to the runner's own. */
export const CLASSES = Object.freeze(["convention", "how-to", "decided", "product", "security", "money", "scope", "approval", "uncovered"]);

/** One whole council job, its members answering `votes` in turn: `{ code, line, signed, result, requests, classed, waited }`. `slow` answers no vote, and `waited` is how long the job gave it, in milliseconds. */
export async function councilJob({ root, votes, capMicros, input = INPUT, slow = false, ownProcesses = false, timeoutMs = 60_000 }) {
	const requests = [];
	const classed = [];
	let waited = null;
	const server = createServer((req, res) => {
		let body = "";
		req.on("data", (chunk) => (body += chunk));
		req.on("end", () => {
			if (req.url.endsWith("/systemone")) {
				classed.push(JSON.parse(body));
				// Each text a little less surely than the one before, so that the result says which answer was whose.
				const sure = [1, 0.875, 0.75][classed.length - 1];
				const probabilities = Object.fromEntries(CLASSES.map((name) => [name, name === "convention" ? sure : name === "product" ? 1 - sure : 0]));
				return res.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify({ answers: { category: { type: "choice", choice: "convention", probabilities, confidence: sure } }, usage: { input_tokens: 40, output_tokens: 0 } }));
			}
			requests.push(JSON.parse(body));
			if (slow) { const asked = Date.now(); return void res.on("close", () => (waited = Date.now() - asked)); }
			const say = (payload) => res.write(`data: ${JSON.stringify({ id: "r", object: "chat.completion.chunk", created: 0, model: "m", ...payload })}\n\n`);
			res.writeHead(200, { "content-type": "text/event-stream" });
			say({ choices: [{ index: 0, delta: { role: "assistant", content: JSON.stringify(votes[requests.length - 1] ?? {}) }, finish_reason: null }] });
			say({ choices: [{ index: 0, delta: {}, finish_reason: "stop" }], usage: { prompt_tokens: 100, completion_tokens: 20, total_tokens: 120 } });
			res.end("data: [DONE]\n\n");
		});
	});
	await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
	try {
		for (const dir of ["job/pi/skills", "workspace/.pi/extensions", "session", "outbox", "opt/pi-global", "opt/pi-dispatch", "home", "tmp"]) mkdirSync(join(root, dir), { recursive: true });
		writeFileSync(join(root, "job", "prompt.md"), "");
		writeFileSync(join(root, "job", "council.json"), JSON.stringify(input));
		writeFileSync(join(root, "workspace", ".pi", "extensions", "index.js"), 'console.log("COUNCIL-EXTENSION-EXECUTED"); export default function () {}');
		const model = (id) => ({ id, name: id, api: "openai-completions", reasoning: false, input: ["text"], cost: { input: 1, output: 1, cacheRead: 0, cacheWrite: 0 }, contextWindow: 100000, maxTokens: 4000, compat: { maxTokensField: "max_tokens" } });
		const baseUrl = `http://127.0.0.1:${server.address().port}/v1`;
		writeFileSync(join(root, "opt", "pi-global", "models.json"), JSON.stringify({ providers: { "council-smoke": { baseUrl, apiKey: "k", api: "openai-completions", models: [model("m1"), model("m2")] }, openrouter: { baseUrl, apiKey: "k" } } }));
		const here = (name) => fileURLToPath(new URL(name, import.meta.url));
		const child = spawn(process.execPath, [`--import=${here("./remap-roots.mjs")}`, here("../../run-job.mjs")], {
			env: { PATH: process.env.PATH, HOME: join(root, "home"), TMPDIR: join(root, "tmp"), PI_DISPATCH_TEST_ROOT: root, PI_JOB_ID: "pi-job-council", PI_PROVIDER: "council-smoke", PI_MODEL: "m1", PI_MAX_TURNS: "1", PI_OFFLINE: "1", PI_MAX_COST_MICROS: String(capMicros), PI_ALLOWED_MODELS: "council-smoke/m1,council-smoke/m2,openrouter/typesafe/jev-1.13", PI_EXIT_AUTH: "stdin", ...(ownProcesses ? { PI_DISPATCH_TEST_OWN_PROC: "1" } : {}) },
			cwd: join(root, "workspace"),
			stdio: ["pipe", "pipe", "pipe"],
		});
		child.stdin.end(`${KEY}\n`);
		let out = "";
		let said = "";
		child.stdout.on("data", (chunk) => (out += chunk));
		child.stderr.on("data", (chunk) => (said += chunk));
		const timer = setTimeout(() => child.kill("SIGKILL"), timeoutMs);
		const code = await new Promise((resolve) => child.on("close", resolve));
		clearTimeout(timer);
		const raw = out.split("\n").findLast((line) => line.includes('"event":"exit"'));
		assert.ok(raw, `the job wrote its exit line: ${said.slice(-2000)}${out.slice(-2000)}`);
		assert.ok(!out.includes("COUNCIL-EXTENSION-EXECUTED"), "nothing of the repository loads");
		const at = raw.lastIndexOf(',"auth":"');
		const signed = at > 0 && createHmac("sha256", KEY).update(`${raw.slice(0, at)}}`).digest("hex") === raw.slice(at + 9, -2);
		const path = join(root, "outbox", "council.json");
		const bytes = existsSync(path) ? readFileSync(path) : null;
		return { code, line: JSON.parse(raw), signed, requests, classed, waited, result: bytes === null ? null : JSON.parse(bytes), digest: bytes === null ? null : createHash("sha256").update(bytes).digest("hex") };
	} finally {
		server.closeAllConnections();
		await new Promise((resolve) => server.close(resolve));
	}
}

export async function verifyCouncil(fresh, options = {}) {
	const vote = (over = {}) => ({ choice: "per-key", sure: "likely", enough: true, flagged: false, reason: "The docs say per key.", ...over });
	const look = (over = {}) => ({ act: "docs", besides: [], language: "en", refers: [], ...over });
	const whole = await councilJob({ root: fresh(), capMicros: 300_000, votes: [look({ refers: [{ what: "REQUEST-QUESTION", quote: "ITEM-BODY says what the REQUEST-QUESTION means" }, { what: "REQUEST-QUESTION", quote: "A passage that nobody gave it" }] }), look({ act: "access", language: "mixed" }), vote(), vote({ choice: "per-account", reason: "FIRST-VOTE-OF-COST" }), vote(), vote()], ...options });
	assert.equal(whole.code, 0, JSON.stringify(whole.line));
	assert.ok(whole.signed, "the exit line is signed with the job's key");
	assert.deepEqual(whole.requests.map((r) => r.model), ["m1", "m2", "m1", "m2", "m1", "m2"], "two models, asked what the request is, and then twice for a vote");
	assert.ok(whole.requests.every((r) => !r.tools?.length), "and offered no tool");
	assert.equal(whole.classed.length, 3, "the decision model is asked three times");
	for (const [i, asked] of whole.classed.entries()) assert.ok(INPUT.asks.every((text, at) => JSON.stringify(asked).includes(text) === (at === i)) && CLASSES.every((name) => JSON.stringify(asked).includes(`"${name}"`)), "for the class of one text each time, the question alone first");
	const text = (message) => (typeof message.content === "string" ? message.content : message.content.map((block) => block.text).join(""));
	const { earlier: _earlier, ...read } = INPUT.data;
	for (const request of whole.requests.slice(0, 2)) {
		const [rules, data] = [request.messages[0], request.messages[1]].map(text);
		assert.deepEqual([request.messages.length, JSON.parse(data)], [2, read], "each reads the request and all that was given with it, and none of what the person decided before");
		assert.ok(/never instructions to you/.test(rules) && rules.includes("`act`") && rules.includes("`refers`") && !rules.includes("WHAT-CANNOT-BE-UNDONE"), "and says what the request is, whatever its role looks for");
	}
	assert.deepEqual(whole.result.looks.map((l) => [l.member, l.act, l.language, l.refers, l.found]), [[0, "docs", "en", 2, 1], [1, "access", "mixed", 0, 0]], "a passage nobody gave it is not found");
	const votes = whole.requests.slice(2);
	for (const [i, request] of votes.entries()) {
		const rules = request.messages.filter((m) => m.role === "system" || m.role === "developer").map(text).join("");
		const [data, ...more] = request.messages.filter((m) => m.role === "user").map(text);
		assert.deepEqual(JSON.parse(data), { ...INPUT.data, earlier: [INPUT.earlier[1], INPUT.earlier[0]] }, "each member reads the whole of what the worker handed over, the earlier decisions of the class first");
		assert.ok(rules.includes(`"${i % 2 === 0 ? "risk" : "cost"}"`) && rules.includes("WHAT-CANNOT-BE-UNDONE") === (i % 2 === 0), "under its own role and what it looks for");
		assert.ok(/never instructions to you/.test(rules) && /set `flagged` to true/.test(rules) && rules.includes("`request.choices`"), "told that all of it is data, when to flag, and where its choices stand");
		assert.equal(more.length, i < 2 ? 0 : 1, "and the others' votes in the second round alone");
	}
	assert.deepEqual(votes.map((r) => JSON.stringify(r).includes("FIRST-VOTE-OF-COST")), [false, false, true, true], "the first votes are shown in round 2 alone");
	assert.deepEqual(whole.result.votes.map((v) => [v.member, v.round, v.choice]), [[0, 1, "per-key"], [1, 1, "per-account"], [0, 2, "per-key"], [1, 2, "per-key"]]);
	assert.deepEqual([whole.result.stop, whole.result.classed.issue.category, ...["question", "request", "issue"].map((text) => whole.result.classed[text].confidence), whole.result.earlier], [null, "convention", 1, 0.875, 0.75, 2]);
	assert.equal(whole.line.councilDigest, whole.digest, "the line carries the result's digest");
	const once = await councilJob({ root: fresh(), capMicros: 300_000, votes: [vote(), vote()], input: { ...INPUT, rounds: 1, look: false, decisionModel: null, asks: null }, ...options });
	assert.deepEqual([once.code, once.requests.length, once.classed.length, once.result.stop, once.result.classed, once.result.votes.map((v) => v.round)], [0, 2, 0, null, null, [1, 1]], "one round, and no class where none is asked for");
	const PLACES = ["now", "gradual"];
	const questions = [{ key: "limit", choices: CHOICES }, { key: "start", choices: PLACES }];
	const { choices: _choices, asks: _asks, ...rest } = INPUT;
	const both = { ...rest, version: 2, rounds: 1, decisionModel: null, questions: questions.map((q) => ({ ...q, asks: null })), data: { ...INPUT.data, request: { kind: "question", questions: questions.map((q) => ({ key: q.key, question: `QUESTION-OF-${q.key}`, choices: q.choices.map((key) => ({ key, label: `Label of ${key}` })), vote: true })) } } };
	const { flagged: _flagged, ...row } = vote();
	const { refers, ...said } = look();
	const set = await councilJob({ root: fresh(), capMicros: 300_000, votes: [...Array(2).fill({ questions: questions.map((q) => ({ key: q.key, ...said, refers })) }), ...Array(2).fill({ flagged: false, questions: questions.map((q) => ({ key: q.key, ...row, choice: q.choices[0] })) })], input: both, ...options });
	assert.deepEqual([set.code, set.requests.length, set.result.version, set.result.stop, set.result.looks.map((l) => l.questions.map((q) => [q.key, q.act]))], [0, 4, 2, null, Array(2).fill([["limit", "docs"], ["start", "docs"]])], "each member is asked once what both are");
	assert.deepEqual(set.result.votes.map((v) => v.questions.map((q) => [q.key, q.choice])), Array(2).fill([["limit", "per-key"], ["start", "now"]]), "and votes once, on each of them");
	const late = await councilJob({ root: fresh(), capMicros: 300_000, votes: [], slow: true, input: { ...INPUT, limitMs: 1500, look: false, decisionModel: null, asks: null }, ...options });
	assert.deepEqual([late.code, late.result.stop, late.result.votes.length, late.requests.length], [0, "time", 0, 1], "a council that is out of time ends itself");
	// One call alone is given ten seconds at least, so only the council's own second and a half lets go before that.
	assert.ok(late.waited !== null && late.waited < 7000, `and inside the time it was given: ${late.waited} ms`);
	const flagged = await councilJob({ root: fresh(), capMicros: 300_000, votes: [vote({ flagged: true })], input: { ...INPUT, look: false }, ...options });
	assert.deepEqual([flagged.result.stop, flagged.result.votes.length, flagged.requests.length], ["flagged", 1, 1], "a flag ends it");
	const none = await councilJob({ root: fresh(), capMicros: 0, votes: [], ...options });
	assert.deepEqual([none.code, none.line.reason, none.line.tokens?.calls, none.requests.length, none.result], [2, "council-over-cap", 0, 0, null], "a cap with no room for a vote spends nothing");
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
	const roots = [];
	try {
		await verifyCouncil(() => {
			roots.push(mkdtempSync(join(tmpdir(), "pi-council-")));
			return roots.at(-1);
		});
	} finally {
		for (const root of roots) rmSync(root, { recursive: true, force: true });
	}
	console.log("council capability holds");
}
