/**
 * Offline proof of the `progressSteps` capability (issue #1355), over the runner itself: `run-job.mjs`, as the worker
 * starts it, with the job input `/job/progress-steps.json` where a worker writes it. Building the modules here would prove
 * them and not the job: a runner that never reads the file, hands the tool no steps or looks for the file somewhere else
 * has all the right modules. So the proof is what a job's own transcript and requests say, three jobs in turn:
 *
 *   a listed id     the request offers `step` with the list's ids, the call is recorded, and the prompt lists the steps
 *                   above the job's own, which is unchanged
 *   another id      the call is an error result, which the worker ignores
 *   no such file    the tool takes a phase and the prompt is the job's own, byte for byte
 *
 * No network, no provider and no key: the mounts live under `root` (remap-roots.mjs) and every request is answered inside
 * the process, with a call of `report_progress` first (offline-fetch.mjs). Run directly, as the image's conformance script
 * does, this runs all three in the image's own runner.
 */
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

export const DECLARED = Object.freeze({ skill: "fix", steps: [{ id: "read", name: "Read the code" }, { id: "check", name: "Run the tests", uses: "lint" }] });
/** The job input as a worker writes it, written out: a test holds it to the worker's own (`progressStepsDocument`). */
export const DOCUMENT = '{"version":1,"skill":"fix","steps":[{"id":"read","name":"Read the code"},{"id":"check","name":"Run the tests","uses":"lint"}]}\n';
const PROMPT = 'Use the "fix" skill for this task.\n\nTHE-JOB-ITSELF';

/** One whole job whose first answer is a call of `report_progress` with `args`; `document` null writes no job input. */
export async function progressStepsJob({ root, document, args, ownProcesses = false, timeoutMs = 60_000 }) {
	for (const dir of ["job/pi/skills", "workspace", "session", "outbox", "opt/pi-dispatch", "home", "tmp"]) mkdirSync(join(root, dir), { recursive: true });
	writeFileSync(join(root, "job", "prompt.md"), PROMPT);
	if (document !== null) writeFileSync(join(root, "job", "progress-steps.json"), document);
	writeFileSync(join(root, "opt", "pi-dispatch", "HARD_RULES.md"), "GUARDRAILS\n");
	for (const name of ["OUTBOX_PROTOCOL.md", "PORTFOLIO_PROTOCOL.md", "ARTIFACTS_PROTOCOL.md"]) writeFileSync(join(root, "opt", "pi-dispatch", name), `## ${name}\n`);
	// The worker stages the session file before the container starts; pi writes the transcript the worker reads into it.
	writeFileSync(join(root, "session", "current.jsonl"), "");
	const requests = join(root, "requests.jsonl");
	const here = (name) => fileURLToPath(new URL(name, import.meta.url));
	const child = spawn(process.execPath, [`--import=${here("./remap-roots.mjs")}`, here("../../run-job.mjs")], {
		env: {
			PATH: process.env.PATH,
			HOME: join(root, "home"),
			TMPDIR: join(root, "tmp"),
			PI_DISPATCH_TEST_ROOT: root,
			PI_JOB_ID: "pi-job-progress-steps",
			PI_PROVIDER: "anthropic",
			PI_MODEL: "claude-opus-4-5-20251101",
			PI_MAX_TURNS: "4",
			PI_OFFLINE: "1",
			PI_FLOW: "fix",
			PI_SESSION_FILE: "/session/current.jsonl",
			PI_REPORT_PROGRESS: "1",
			ANTHROPIC_API_KEY: "sk-ant-not-a-real-key",
			NODE_OPTIONS: `--import=${here("./offline-fetch.mjs")}`,
			OFFLINE_FETCH_LOG: requests,
			OFFLINE_FETCH_TOOL: "report_progress",
			OFFLINE_FETCH_ARGS: JSON.stringify(args),
			OFFLINE_FETCH_PROBES: JSON.stringify({ steps: '"enum":["read","check"]', phase: '"required":["phase"]' }),
			// A suite on a Linux host runs other jobs beside this one (remap-roots.mjs); in a container there are none.
			...(ownProcesses ? { PI_DISPATCH_TEST_OWN_PROC: "1" } : {}),
		},
		cwd: join(root, "workspace"),
		stdio: ["ignore", "pipe", "pipe"],
	});
	let said = "";
	child.stdout.on("data", (chunk) => (said += chunk));
	child.stderr.on("data", (chunk) => (said += chunk));
	const timer = setTimeout(() => child.kill("SIGKILL"), timeoutMs);
	const code = await new Promise((resolve) => child.on("close", resolve));
	clearTimeout(timer);
	const jsonl = (path) => readFileSync(path, "utf8").split("\n").filter(Boolean).map((line) => JSON.parse(line));
	assert.equal(code, 0, `the job ran to its end: ${said.slice(-2000)}`);
	const messages = jsonl(join(root, "session", "current.jsonl")).filter((line) => line.type === "message").map((line) => line.message);
	const text = (content) => (typeof content === "string" ? content : content.map((part) => part.text ?? "").join(""));
	const results = messages.filter((message) => message.role === "toolResult" && message.toolName === "report_progress").map((message) => ({ isError: message.isError, text: text(message.content) }));
	return { prompt: text(messages.find((message) => message.role === "user").content), results, offered: jsonl(requests)[0] };
}

export async function verifyProgressSteps(fresh, options = {}) {
	const listed = await progressStepsJob({ root: fresh(), document: DOCUMENT, args: { step: "check", done: 1, total: 2 }, ...options });
	assert.deepEqual([listed.offered.steps, listed.offered.phase], [true, false], "the request offers the list's ids, and no phase");
	assert.deepEqual(listed.results, [{ isError: false, text: "recorded" }], "a listed id is recorded");
	assert.ok(listed.prompt.endsWith(`\n\n${PROMPT}`) && listed.prompt.includes('\n1. `read`: "Read the code"\n2. `check`: "Run the tests" (uses the `lint` skill)\n'), `the prompt lists the steps above the job's own: ${listed.prompt}`);
	const other = await progressStepsJob({ root: fresh(), document: DOCUMENT, args: { step: "deploy" }, ...options });
	assert.deepEqual(other.results.map((result) => result.isError), [true], "another id is an error result");
	const none = await progressStepsJob({ root: fresh(), document: null, args: { phase: "Read the code" }, ...options });
	assert.deepEqual([none.offered.steps, none.offered.phase], [false, true], "with no list the tool takes a phase");
	assert.deepEqual(none.results, [{ isError: false, text: "recorded" }]);
	assert.equal(none.prompt, PROMPT, "and the prompt is the job's own");
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
	const roots = [];
	try {
		await verifyProgressSteps(() => {
			roots.push(mkdtempSync(join(tmpdir(), "pi-progress-steps-")));
			return roots.at(-1);
		});
	} finally {
		for (const root of roots) rmSync(root, { recursive: true, force: true });
	}
	console.log("progress steps capability holds");
}
