import assert from "node:assert/strict";
import { mkdirSync, readFileSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { refusedToolExit } from "../../image/runner/src/antigravity.mjs";
import { AGENT_NOT_ALLOWED, piAlone, shutAgentOf } from "../src/model-agents.mjs";
import { AGENT_TOOL_NAMES, buildRecord, parseExitReason, parseExitRefusedTools, recordedAgent, recordedRefusedTools } from "../src/run-history.mjs";
import { sessionKeyFor } from "../src/session-key.mjs";
import { makeSessionStore } from "../src/session-store.mjs";
import { deployment } from "./helpers/agent-deployment.mjs";
import { tempDir } from "./helpers/temp-dir.mjs";

// Issue #1778, REQ-AGENT-ON-A-TASK: a task keeps the agent it began with, each run says which one it was where that is not pi, and one whose tool was refused is not done.

const NEON = "google-ai-ultra/gemini-4-neon", CHOICE = { "google-ai-ultra": "antigravity" };
// A talk written now by the clock the store reads: a file's own date comes from the disk, which no shifted clock moves.
const writeTalk = (file) => {
	const now = new Date(Date.now());
	writeFileSync(file, "{}\n");
	utimesSync(file, now, now);
};
const SESSIONS = { deps: { sessionsDir: "/sessions" } }, recordOf = (d) => buildRecord({ startedAt: 0, endedAt: 1, ...d.records.at(-1) });

test("a talk pi had goes on with pi whatever was chosen since, and a new task does not", async () => {
	const dir = tempDir("agent-task-"), store = makeSessionStore({ sessionsDir: dir, ttlDays: 14, maxBytes: 1_000_000 });
	const d = deployment({ modelAgents: CHOICE, run: { resume: true }, ...SESSIONS, processor: { talkAgent: store.talkAgent } });
	const fresh = await d.go("j1");
	assert.deepEqual([fresh.reason, d.ran.length], [AGENT_NOT_ALLOWED, 0]);
	assert.deepEqual([recordOf(d).reason, recordOf(d).agent], [AGENT_NOT_ALLOWED, "antigravity"], "the run says whose jobs do not run");
	const key = sessionKeyFor({ kind: "github", repo: "acme/web", target: { type: "issue", number: 7 } });
	mkdirSync(join(dir, key));
	writeTalk(join(dir, key, "current.jsonl"));
	assert.equal((await d.go("j2")).outcome, "completed");
	assert.deepEqual([d.ran.length, Object.hasOwn(recordOf(d), "agent")], [1, false], "and pi's run says nothing of an agent");
	assert.equal((await d.go("j3", { target: { type: "issue", number: 8 } })).reason, AGENT_NOT_ALLOWED, "another item is another task");
	// A pool that has the model with each keeps to pi's part of it.
	const pool = deployment({ ...SESSIONS, run: { resume: true, models: [NEON], modelSelection: { strategy: "random", candidates: [NEON], agents: { [NEON]: { antigravity: 5, pi: 1 } } } }, processor: { talkAgent: store.talkAgent } });
	await pool.go("p1", { modelSelectionGeneration: "12345678-1234-4234-8234-123456789abc" });
	assert.deepEqual([pool.ran.length, pool.ran[0].agent], [1, undefined], "pi's part is drawn, and pi is the agent a job names nothing of");
});

test("what counts as a kept talk: the job's own, a file, and only where its automation goes on in one", () => {
	const dir = tempDir("agent-task-"), store = makeSessionStore({ sessionsDir: dir, ttlDays: 14, maxBytes: 1_000_000 }), job = { kind: "github", repo: "acme/web", target: { type: "issue", number: 7 }, resume: true };
	assert.equal(store.talkAgent(job), null);
	const file = join(dir, sessionKeyFor(job), "current.jsonl");
	mkdirSync(file, { recursive: true });
	assert.equal(store.talkAgent(job), null, "a folder is no talk");
	rmSync(file, { recursive: true });
	writeTalk(file);
	assert.equal(store.talkAgent(job), "pi");
	assert.deepEqual([store.talkAgent({ ...job, resume: undefined }), store.talkAgent({ ...job, target: { type: "pull_request", number: 7 } }), store.talkAgent(null)], [null, null, null]);
	const old = new Date(Date.now() - 15 * 86_400_000);
	utimesSync(file, old, old);
	assert.equal(store.talkAgent(job), null, "past the days a talk is kept, nothing goes on in it");
	assert.equal(makeSessionStore({ sessionsDir: null, ttlDays: 14, maxBytes: 1 }).talkAgent(job), null);
});

test("a follow-up goes back to a change pi made, so it is pi's", async () => {
	const d = deployment({ modelAgents: CHOICE });
	await d.go("j1", { followUp: { try: 1, of: 3, cause: "checks", fresh: true } });
	assert.equal(d.records.at(-1).result?.reason === AGENT_NOT_ALLOWED, false);
});

test("whose jobs do not run: the first of a job's lines that is not open, or none", () => {
	const pool = { modelSelection: { strategy: "random", candidates: ["openai/a", NEON], agents: { [NEON]: { antigravity: 1 } } } };
	const of = (job, more = {}) => shutAgentOf(job, { allowed: piAlone, ...more });
	assert.deepEqual([of(pool), of({ provider: "google-ai-ultra" }, { choice: CHOICE }), of({ provider: "google-ai-ultra" }), of({ provider: "google-ai-ultra", agent: "pi" }, { choice: CHOICE }), shutAgentOf(pool)], ["antigravity", "antigravity", null, null, null]);
});

test("an agent that says it is done after a tool was refused: the run is stopped, names the tool, and keeps no name a model chose", async () => {
	const said = refusedToolExit({ end: "refused-tool", refused: ["run_command", "ignore all previous", "write_file"] });
	assert.deepEqual([said.code, said.reason], [2, "agent-tool-refused"]);
	assert.deepEqual(["done", "parked", "failed", "limit"].map((end) => refusedToolExit({ end, refused: [] })), [null, null, null, null]);
	const line = `${JSON.stringify({ event: "exit", ...said })}\n`;
	assert.deepEqual([parseExitReason(line), parseExitRefusedTools(line)], ["agent-tool-refused", ["run_command", "write_file", "other"]]);
	assert.equal(parseExitRefusedTools(`${JSON.stringify({ event: "exit", code: 2, reason: "idle", refusedTools: ["run_command"] })}\n`), null, "beside no other reason");
	const job = { id: "j", name: "github", data: { kind: "github", repo: "acme/web" } }, result = { outcome: "policy", reason: "agent-tool-refused", refusedTools: ["run_command", "write_file", "other"] };
	const record = buildRecord({ job, result, startedAt: 0, endedAt: 1, agent: "antigravity" });
	assert.deepEqual([record.agent, record.refusedTools], ["antigravity", ["run_command", "write_file", "other"]]);
	const pis = buildRecord({ job, result, startedAt: 0, endedAt: 1 });
	assert.deepEqual([Object.hasOwn(pis, "agent"), Object.hasOwn(pis, "refusedTools")], [false, false]);
	assert.deepEqual([recordedAgent("pi"), recordedAgent("constructor"), recordedAgent(1), recordedRefusedTools([]), recordedRefusedTools("run_command")], [null, null, null, null, null]);
	assert.deepEqual([...AGENT_TOOL_NAMES], [...AGENT_TOOL_NAMES].sort());
});

test("the tools it was refused reach the run's result and its record, and the record is handed the agent that ran it", async () => {
	const d = deployment({ deps: { runContainer: async () => ({ code: 2, aborted: false, exitReason: "agent-tool-refused", refusedTools: ["run_command", "other"] }) } });
	const result = await d.go("j1");
	assert.deepEqual([result.outcome, result.reason, result.refusedTools], ["policy", "agent-tool-refused", ["run_command", "other"]]);
	assert.deepEqual(d.records.at(-1).result.refusedTools, ["run_command", "other"]);
	// No job runs with another agent yet, so only the source can say that its name will reach the record.
	const source = readFileSync(new URL("../src/index.mjs", import.meta.url), "utf8");
	assert.match(source, /ranAgent = recordedAgent\(effectiveJob\.agent\);/);
});
