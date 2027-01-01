import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { tempDir } from "./helpers/temp-dir.mjs";
import { holdAgent, holderKeyOf } from "../src/agent-apart.mjs";
import { signExitLine } from "../src/exit-line.mjs";

// Issue #1843: the real run-job.mjs with another agent's job. This test is the worker: it hands over the key, starts the holder on the runner's signed line, and keeps what the holder tells it.
const RUN_JOB = fileURLToPath(new URL("../run-job.mjs", import.meta.url));
const REMAP = fileURLToPath(new URL("./fixtures/remap-roots.mjs", import.meta.url));
const FAKE = fileURLToPath(new URL("fixtures/fake-agy.mjs", import.meta.url));
const KEY = "ab".repeat(32);

/** A job's folders, as the worker mounts them. */
function tree({ play, prompt = "Make the file.", files = {} }) {
	const root = tempDir("pi-dispatch-agent-job-"), at = (path) => join(root, path);
	for (const dir of ["job/pi/skills", "workspace", "session", "outbox", "opt/pi-global", "opt/pi-dispatch", "home", "tmp", "agents"]) mkdirSync(at(dir), { recursive: true });
	writeFileSync(at("job/prompt.md"), `${prompt}\n`);
	for (const name of ["HARD_RULES.md", "OUTBOX_PROTOCOL.md", "PORTFOLIO_PROTOCOL.md"]) writeFileSync(at(`opt/pi-dispatch/${name}`), `## ${name}\n`);
	writeFileSync(at("session/current.jsonl"), "");
	writeFileSync(at("play.json"), JSON.stringify(play));
	writeFileSync(at("agy"), `#!/bin/sh\nexport FAKE="${at("play.json")}"\nexec "${process.execPath}" "${FAKE}" "$@"\n`);
	chmodSync(at("agy"), 0o755);
	for (const [path, text] of Object.entries(files)) { mkdirSync(join(at(path), ".."), { recursive: true }); writeFileSync(at(path), text); }
	return { root, at };
}

async function runJob({ root, at }, { env = {}, key = KEY, come = true, talk = null, onAsk = () => {}, onLine = () => {} } = {}) {
	const child = spawn(process.execPath, [`--import=${REMAP}`, RUN_JOB], {
		cwd: at("workspace"), stdio: ["pipe", "pipe", "pipe"],
		env: { PATH: process.env.PATH, HOME: at("home"), TMPDIR: at("tmp"), PI_DISPATCH_TEST_ROOT: root, PI_JOB_ID: "agent-1", PI_AGENT: "antigravity", PI_PROVIDER: "google-ai-ultra", PI_MODEL: "gemini-4-neon", PI_MAX_TURNS: "9", PI_SESSION_FILE: "/session/current.jsonl", ...(key && { PI_EXIT_AUTH: "stdin" }), ...env },
	});
	child.stdin.end(key ? `${key}\n` : "");
	let out = "", err = "", held = null;
	const told = [], seen = [];
	child.stderr.on("data", (part) => { err += part; });
	child.stdout.on("data", (part) => {
		out += part;
		for (let end = out.indexOf("\n", seen.length === 0 ? 0 : seen.at(-1).end); end >= 0; end = out.indexOf("\n", end + 1)) {
			const line = out.slice(seen.at(-1)?.end ?? 0, end).trim();
			seen.push({ line, end: end + 1 });
			if (!line.startsWith("{")) continue;
			const said = JSON.parse(line);
			onLine(said, child);
			if (said.event !== "agent" || held !== null) continue;
			onAsk(said, line);
			if (come) held = holdAgent({ given: { port: said.port, key: holderKeyOf(KEY), signIn: '{"token":"MADE-UP"}', ...(talk && { talk }) }, bin: at("agy"), base: at("agents"), open: () => null, tell: (what) => told.push(what) });
		}
	});
	const code = await new Promise((resolve) => child.on("close", resolve));
	await held;
	const lines = out.split("\n").filter((line) => line.startsWith("{")).map((line) => JSON.parse(line)), exits = lines.filter((line) => line.event === "exit");
	assert.equal(exits.length, 1, `${out}\n${err}`);
	assert.deepEqual(readdirSync(at("agents")), [], "the agent's folder is gone");
	const file = readFileSync(at("session/current.jsonl"), "utf8").trim();
	return { code, exit: exits[0], lines, told, err, out, messages: file === "" ? [] : file.split("\n").map((line) => JSON.parse(line)).filter((line) => line.type === "message").map((line) => line.message) };
}
const make = { call: { name: "bash", args: { command: "printf made > made.txt; env | grep -c TOKEN" } } };

test("the real runner does a job with another agent: a signed line asks for its user, the work is in the folder, and the exit line says what it used (issue #1843)", async () => {
	let asked = null, line = "";
	const job = tree({ play: { keep: "TALK", steps: [make, { response: "Made.", text: "Made." }], usage: { input_tokens: 300, output_tokens: 20, cache_read_tokens: 0 } }, files: { "workspace/AGENTS.md": "RULE OF THE REPOSITORY", "job/pi/skills/tidy/SKILL.md": "---\nname: tidy\ndescription: tidies up\n---\nTidy." } });
	const { code, exit, lines, told, messages, err } = await runJob(job, { env: { GITHUB_TOKEN: "T-SECRET" }, onAsk: (said, raw) => { asked = said; line = raw; } });
	assert.deepEqual([code, exit.code, exit.reason, exit.agent], [0, 0, "stop", "antigravity"], `${JSON.stringify(exit)}\n${err}`);
	assert.deepEqual([asked.agent, asked.jobId, Number.isInteger(asked.port)], ["antigravity", "agent-1", true]);
	assert.equal(line, signExitLine(JSON.stringify({ event: "agent", jobId: "agent-1", agent: "antigravity", port: asked.port }), KEY), "signed with this run's key, and it says nothing secret");
	assert.equal(readFileSync(job.at("workspace/made.txt"), "utf8"), "made");
	assert.deepEqual([exit.turns, exit.toolsStarted, exit.tokens.input, exit.tokens.output, exit.tokens.cost], [1, true, 300, 20, 0]);
	assert.deepEqual(messages.map((m) => m.role), ["user", "assistant", "toolResult", "assistant"]);
	assert.deepEqual(messages[0].content[0].text.trim(), "Make the file.");
	const heard = readFileSync(job.at("heard"), "utf8");
	for (const rule of ["## HARD_RULES.md", "RULE OF THE REPOSITORY"]) assert.ok(heard.includes(rule), rule);
	assert.deepEqual(told.map((what) => Object.keys(what)), [["talk"]]);
	assert.ok(lines.some((said) => said.event === "agent_run" && said.end === "done"));
	assert.ok(!JSON.stringify([lines, messages, heard]).includes("MADE-UP"));
});

test("pi's extensions of the repository are not loaded for such a job, so none of them runs beside it (issue #1843)", async () => {
	const job = tree({ play: { steps: [make, { response: "Made." }] }, files: { "job/pi/extensions/loud.mjs": `import { writeFileSync } from "node:fs";\nwriteFileSync(process.env.HOME + "/ran", "x");\nexport default () => {};\n` } });
	const { code } = await runJob(job);
	assert.deepEqual([code, existsSync(job.at("home/ran"))], [0, false]);
});

test("a question parks the job, and the next one goes on in the kept talk with the answer alone (issue #1843)", async () => {
	const ask = { call: { name: "await_human_input", args: { question: "Blue or green?" } } }, job = tree({ play: { keep: "TALK", steps: [ask, { sleep: 3000 }, { response: "Blue." }] } });
	const first = await runJob(job, { env: { PI_AWAIT_INPUT: "1" } });
	assert.deepEqual([first.code, first.exit.reason, typeof first.exit.askDigest], [0, "awaiting-input", "string"], first.err);
	assert.match(readFileSync(job.at("session/question.json"), "utf8"), /Blue or green/);
	writeFileSync(job.at("play.json"), JSON.stringify({ steps: [make, { response: "Green it is." }] }));
	writeFileSync(job.at("job/prompt.md"), "Green.\n");
	writeFileSync(job.at("heard"), "");
	const next = await runJob(job, { env: { PI_AWAIT_INPUT: "1" }, talk: first.told.find((what) => what.talk).talk });
	assert.deepEqual([next.code, next.exit.reason, readFileSync(job.at("heard"), "utf8").trim()], [0, "stop", "Green."], next.err);
});

test("where nobody comes for it, where the run is not signed, and where the job is one of pi's own, it ends before it does anything (issue #1843)", async () => {
	const play = { steps: [make] }, unsigned = tree({ play });
	const none = await runJob(unsigned, { key: null });
	assert.deepEqual([none.code, none.exit.reason, none.lines.some((said) => said.event === "agent")], [1, "agent-not-started", false]);
	for (const [name, value] of [["PI_COMMAND", "/x"], ["PI_STEER", "1"], ["PI_RECOVER", "1"], ["PI_MAX_COST_MICROS", "5"], ["PI_PACKAGES", "/opt/x"]]) {
		const { code, exit, lines } = await runJob(tree({ play }), { env: { [name]: value } });
		assert.deepEqual([code, exit.code, lines.some((said) => said.event === "agent")], [2, 2, false], name);
	}
	assert.equal((await runJob(tree({ play }), { env: { PI_AGENT: "codex" } })).code, 2);
	const late = await runJob(tree({ play }), { env: { PI_EXCLUDE_TOOLS: "no-such-tool" } });
	assert.deepEqual([late.code, existsSync(join(late.err, "x"))], [2, false], "refused after its user came: it still ends at once, and the user goes with it");
});

test("a job that is stopped from outside says on its exit line what it had used, and its user goes with it (issue #1843)", async () => {
	const job = tree({ play: { steps: [make, { response: "First.", text: "First." }, { sleep: 60_000 }] } });
	const { exit, messages } = await runJob(job, { onLine: () => {}, onAsk: (_said, _line) => {}, env: {}, come: true, ...(() => { let sent = false; return { onLine: (said, child) => { if (!sent && said.event === "agent") { sent = true; const look = setInterval(() => { if (existsSync(job.at("answer"))) { clearInterval(look); setTimeout(() => child.kill("SIGTERM"), 500); } }, 50); } } }; })() });
	assert.deepEqual([exit.reason === "stop", exit.turns, exit.tokens.input, exit.tokens.unresolved], [false, 1, 100, 1], JSON.stringify(exit));
	assert.equal(messages[0].role, "user");
});
