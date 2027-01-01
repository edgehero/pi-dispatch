import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { modelAttemptKey } from "../src/model-failover.mjs";
import { InfraRetry } from "../src/processor.mjs";
import { buildRecord } from "../src/run-history.mjs";
import { entry, host } from "./helpers/login-host.mjs";
import { HOUR, NOW, ROWS, refOf } from "./helpers/login-world.mjs";

// Issue #1869: what pays for a list's work and which model and agent had it, over the worker's own processor, stores and login rules. The provider, its usage answers and the container are fakes.

const NEON = "google-ai-ultra/gemini-4-neon", CLAUDE = refOf("anthropic"), GPT = refOf("openai"), KEY = "mistral/large-9", AGY = { "google-ai-ultra": "antigravity" };
const DONE = { code: 0, exitLineCode: 0, exitAuth: "verified", aborted: false }, FAILED = { code: 1, exitLineCode: 1, exitAuth: "verified", aborted: false, toolsStarted: true };
const BUSY = { ...FAILED, exitReason: "error", toolsStarted: false, replaySafe: true, turns: 1, providerFailure: { kind: "overloaded", subscriptionProvider: "anthropic" } };
const BOTH = { anthropic: "claude-a", openai: "chatgpt-a" }, DOWN = { imagePreflight: async () => { throw new InfraRetry("docker is not there", { reason: "container-never-started" }); } };
const record = { id: "q1", generation: 1, kind: "github", askedRunId: "gh-1" };
const ANSWER = { id: "gh-2", data: { questionContinuation: { id: "q1", generation: 1 } }, deps: { questionRuntime: { before: async (_job, { queueJobId } = {}) => ({ continuation: { record, jobId: queueJobId, question: { key: "which" }, commentBody: "The left one" } }), started: async () => ({ ok: true, record }), giveBack: async () => ({ ok: true }), afterRun: async () => ({ question: null, opened: null, superseded: [], withdrawn: [], failed: null }) } } };

/** A machine with these logins and a list. `s.choice` is what a person set on Models, `s.full` whether Antigravity has room. */
async function machine({ refs, bindings = { anthropic: "claude-a" }, choice = null, data = {}, deps = {} }) {
	const w = await host({ bindings, rows: ROWS.filter((row) => Object.values(bindings).includes(row.id)), triggers: [entry()], questions: { read: async () => ({ ok: true, record }) } });
	const s = { w, choice, full: false, results: [], ran: [], records: [] }, [provider, model] = refs[0].split("/");
	const room = async () => (s.full ? { ok: false, managed: true, agent: "antigravity", wait: "agent-limit", until: w.clock.at + 60_000, resetAt: w.clock.at + HOUR } : { ok: true, managed: true, agent: "antigravity", binding: null });
	const agentRuntime = { check: room, prepare: async () => ({ ...(await room()), snapshots: [] }), claim: async () => ({ ok: true }), used: async () => null, release() {}, startOf: () => ({}), refused() {}, renewed() {} };
	/** One look at the job: what ran, and how it ended. */
	s.look = async (attemptsMade = 0, own = {}) => {
		const from = s.ran.length, out = await w.pickup("anthropic", { attemptsMade, attempts: attemptsMade + 1, id: own.id ?? "gh-1", data: { provider, model, models: refs, ...(refs.length > 1 ? { fallbackModels: refs.slice(1) } : {}), ...data, ...own.data }, deps: {
			agentRuntime, approvalRuntime: { before: async () => ({ ok: true }), finish: async () => {}, after: async () => ({ ok: true }) },
			// The provider that pi has no key for here.
			checkFailoverCandidate: async (one) => (s.without === one.provider ? "provider-unconfigured" : null),
			imagePreflight: async () => ({ ok: true, capabilities: ["exitAuth", "modelPolicy", "modelRoles", "modelFailover", "subscriptionAuth", "costCap"] }),
			runContainer: async ({ job, subscriptionAuth }) => { s.ran.push(`${job.provider}/${job.model} ${job.agent ?? "pi"} ${(subscriptionAuth ?? []).map((one) => one.connectionId).join() || "key"}`); return s.results.shift() ?? DONE; }, ...deps, ...own.deps,
		}, options: { hostName: "h", overlayModels: () => s.overlay?.() ?? null, readModelAgents: () => s.choice ?? {}, findAgent: (one) => one?.agent, previousRecord: async () => s.records.at(-1) ?? null, recordRun: (one) => s.records.push(buildRecord({ host: "h", ...one, startedAt: new Date(NOW + 1000).toISOString(), endedAt: new Date(NOW + 2000).toISOString() })) } });
		return { ran: s.ran.slice(from), end: out.end?.name ?? out.end?.reason ?? out.end?.outcome, why: out.deferred.why };
	};
	/** The same, looked at again as long as it waits, a few times. */
	s.looks = async (attemptsMade, own) => { let got; for (let n = 0; n < 3; n++) { got = await s.look(attemptsMade, own); if (got.end !== "DelayedError") return got; w.clock.at += 61_000; } return got; };
	s.mark = (id = "gh-1") => JSON.parse(w.redis.store.get(modelAttemptKey(`github:${id}`)) ?? "null");
	s.claudeFull = () => { w.used["claude-a"] = 100; w.clock.at += HOUR; };
	return s;
}
const WAITS = { ran: [], end: "DelayedError", why: "subscription-quota" }, on = (...ran) => ({ ran, end: "completed", why: undefined }), again = (...ran) => ({ ran, end: "InfraRetry", why: undefined });
const ON_CLAUDE = `${CLAUDE} pi claude-a`;

test("an answer to work that a plan paid for goes on with no key, also where its first model was given back to pi and pi has no login for it (issue #1869)", async () => {
	for (const back of [false, true]) {
		for (const [name, results, before, want] of [["Claude's plan is full", [DONE], (s) => s.claudeFull(), WAITS], ["Claude does not answer", [DONE, BUSY], null, { ran: [], end: "model-failover-no-candidate", why: undefined }]]) {
			const s = await machine({ refs: [NEON, CLAUDE, KEY], choice: AGY }), what = `${name}, ${back ? "given back" : "nothing changed"}`;
			Object.assign(s, { full: true, without: "google-ai-ultra", results: [...results] });
			assert.deepEqual(await s.look(), on(ON_CLAUDE), what);
			if (back) s.choice = null;
			s.records.length = 0;
			if (before) { before(s); assert.deepEqual(await s.looks(0, ANSWER), want, what); continue; }
			assert.deepEqual(await s.look(0, ANSWER), again(ON_CLAUDE), what);
			assert.deepEqual(await s.looks(1, ANSWER), want, what);
		}
	}
	// A key that paid before the answer pays after it.
	const keyed = await machine({ refs: [NEON, KEY], bindings: {} });
	keyed.without = "google-ai-ultra";
	assert.deepEqual(await keyed.look(), on(`${KEY} pi key`));
	keyed.records.length = 0;
	assert.deepEqual(await keyed.look(0, ANSWER), on(`${KEY} pi key`));
	// And a list that names a key's model first does so on purpose, also where a plan paid before the answer.
	const named = await machine({ refs: [KEY, CLAUDE] });
	named.without = "mistral";
	assert.deepEqual(await named.look(), on(ON_CLAUDE));
	named.without = null; named.records.length = 0;
	assert.deepEqual(await named.look(0, ANSWER), on(`${KEY} pi key`));
});

test("a job that was never held to its plans goes on with a key after an answer or an approval, as a new one does (issue #1869)", async () => {
	// pi has no login for its first model, and never had: nobody gave it to another agent. So its list was never kept to its plans.
	const start = async (refs, more = {}) => { const s = await machine({ refs, ...more }); s.without = "google-ai-ultra"; return s; }, LIST = [NEON, CLAUDE, KEY];
	for (const [name, before, want] of [["Claude's plan is full", (s) => s.claudeFull(), on(`${KEY} pi key`)], ["Claude does not answer", null, on(`${KEY} pi key`)]]) {
		const s = await start(LIST);
		s.results = [DONE, ...(before ? [] : [BUSY])];
		assert.deepEqual(await s.look(), on(ON_CLAUDE), name);
		s.records.length = 0;
		if (before) before(s); else assert.deepEqual(await s.look(0, ANSWER), again(ON_CLAUDE), name);
		assert.deepEqual(await s.looks(before ? 0 : 1, ANSWER), want, name);
	}
	for (const data of [{}, { approvalRequestId: "r1" }]) {
		const s = await start(LIST, { data });
		s.results = [BUSY];
		assert.deepEqual(await s.look(0), again(ON_CLAUDE));
		assert.deepEqual(await s.look(1), on(`${KEY} pi key`));
	}
	// An approval of which no container began says nothing of its list once Neon is pi's again.
	const idle = await start(LIST, { data: { approvalRequestId: "r1" }, choice: AGY });
	idle.full = true; idle.results = [{ code: 125, aborted: false }];
	assert.deepEqual([await idle.look(0), idle.mark().worked], [{ ...again(ON_CLAUDE) }, false]);
	idle.choice = null; idle.claudeFull();
	assert.deepEqual(await idle.looks(1), WAITS, "its own try keeps it on a plan, as its mark says");
});

test("a recovery and a reply on a pull request say of their list what the run before them said (issue #1869)", async () => {
	const manifest = { v: 1, runId: "gh-1", seq: 4, attempt: 1, host: "h", kind: "live", quiesced: "frozen", at: 1, transcript: { bytes: 1, sha256: "0".repeat(64) }, workspace: { commit: "c".repeat(40), baseSha: "b".repeat(40), objectFormat: "sha1", partial: false, ignoredDropped: false, counts: {}, git: {} }, piVersion: "1.2.0", imageDigest: null, venue: "local", provider: "anthropic", model: CLAUDE.split("/")[1] };
	const RECOVERY = { id: "gh-1.r1", data: { recover: true, recoveryOf: "gh-1", recovery: 1 }, deps: { hostName: "h",
		imagePreflight: async () => ({ ok: true, image: "job:current", piVersion: "1.2.0", imageDigest: `sha256:${"d".repeat(64)}`, capabilities: ["exitAuth", "modelPolicy", "modelRoles", "modelFailover", "subscriptionAuth", "costCap", "recover"] }),
		prepareWorkspace: async () => ({ workspaceDir: "/w", workspace: "/j/workspace", jobDir: "/j", sha: "b".repeat(40) }),
		workspaceCheckpointer: { readManifest: async () => ({ ok: true, manifest, transcriptPath: "/store/t.jsonl" }), restore: async () => ({ written: 1, removed: 0 }), primeBase: async () => ({ ok: true }), baseSourceUrl: (id) => `file:///store/${id}/repo.git`, remove: async () => ({ removed: true }) },
		runBudgetLedger: { claimSlot: async () => "carried", nextSeq: async () => 5, settleHold: async () => ({ moved: true, statuses: [] }), releaseHold: async () => ({ moved: true, statuses: [] }), settleCrashed: async () => ({ settled: [] }), remove: async () => ({ ok: true }) },
		readCheckpointPointer: async () => ({ v: 1, host: "h", hostQueue: null, seq: 4, attempt: 1, at: 1, jobDir: "job-abc" }), removeCheckpointPointer: async () => true, stageRecovered: async () => ({ hostDir: "/j/session", key: null, resume: true, reason: "recovered", bytes: 1 }), resetTrustPaths: async () => ({ deleted: 0, written: 0 }), baseHasExtensions: async () => false, enqueueRecovery: async () => ({ enqueued: true, jobId: "gh-1.r2", n: 2 }) } };
	// Its talk is known once its branch was read, after its logins were taken.
	const reply = (at) => ({ id: "gh-2", data: { parkedReply: true, resume: true, target: { type: "pull_request", number: 1 } }, deps: { isParked: () => true, sessionsDir: "/s", prepareWorkspace: async () => ({ workspaceDir: "/w", jobDir: "/j", session: { resume: true, parkedSource: { runId: "gh-1", at } } }) } });
	const pin = async (s, id) => (await s.w.pinned(id)).onPlan;
	for (const held of [true, false]) {
		const begun = async () => { const s = await machine({ refs: [NEON, CLAUDE, KEY], choice: held ? AGY : null }); Object.assign(s, { full: true, without: "google-ai-ultra" }); assert.deepEqual(await s.look(), on(ON_CLAUDE)); s.choice = null; s.records.length = 0; return s; };
		const dies = await begun();
		assert.deepEqual([await dies.look(0, RECOVERY), await pin(dies, "gh-1.r1")], [on(ON_CLAUDE), held ? true : undefined], "a recovery");
		const talks = await begun(), own = reply(talks.w.clock.at - 1000);
		talks.claudeFull();
		for (let n = 0; n < 5; n++) { const { ran } = await talks.look(0, own); talks.w.clock.at += 61_000; if (ran.length > 0) break; }
		assert.deepEqual(talks.ran.slice(1), held ? [] : [`${KEY} pi key`], "a reply");
		// One that is no reply goes on with the talk alone: it is a new request, by its list as it stands.
		const asks = await begun(), { parkedReply, ...data } = own.data;
		asks.claudeFull();
		assert.deepEqual(await asks.look(0, { ...own, data }), WAITS);
		asks.w.clock.at += 61_000;
		assert.deepEqual(await asks.look(0, { ...own, data }), on(`${KEY} pi key`), "a new request");
	}
	// Nothing changed: its own walk holds it as the run before was held, so it starts at its first look.
	for (const refs of [[CLAUDE, KEY], [NEON, CLAUDE, KEY]]) {
		const same = await machine({ refs, choice: AGY });
		same.full = true;
		assert.deepEqual([await same.look(), await same.look(0, reply(same.w.clock.at - 1000)), await pin(same, "gh-2")], [on(ON_CLAUDE), on(ON_CLAUDE), true]);
	}
});

test("a container that could not start did no work, whatever its exit says (issue #1869)", async () => {
	const NEVER = { code: 125, aborted: false };
	const s = await machine({ refs: [CLAUDE, GPT], bindings: BOTH });
	s.results = [NEVER, BUSY];
	assert.deepEqual([await s.look(0), s.mark().worked], [again(ON_CLAUDE), false]);
	assert.deepEqual([await s.look(1), s.mark().worked, s.mark().safe], [again(ON_CLAUDE), false, true]);
	assert.deepEqual(await s.look(2), on(`${GPT} pi chatgpt-a`));
	// Its model was given to Antigravity since, which this worker can't run: the next one takes it.
	const neon = await machine({ refs: [NEON, CLAUDE], deps: { agentRuntime: null } });
	neon.results = [NEVER];
	assert.deepEqual(await neon.look(0), again(`${NEON} pi key`));
	neon.choice = AGY;
	assert.deepEqual(await neon.look(1), on(ON_CLAUDE));
});

test("a mark that can't be written starts nothing, and one that can't be taken back keeps the job with its model (issue #1869)", async () => {
	const s = await machine({ refs: [CLAUDE, GPT], bindings: BOTH }), { set } = s.w.redis, key = modelAttemptKey("github:gh-1");
	let refuses = (row) => row.worked === true;
	s.w.redis.set = async (at, value, ...more) => { if (at === key && refuses(JSON.parse(value))) throw new Error("Valkey is away"); return set(at, value, ...more); };
	assert.deepEqual([await s.look(0), s.mark().worked], [again(), false]);
	refuses = (row) => row.worked !== true; s.results = [{ code: 125, aborted: false }];
	assert.deepEqual([await s.look(1), s.mark().worked], [again(ON_CLAUDE), true]);
	refuses = () => false; s.claudeFull();
	assert.deepEqual(await s.looks(2), WAITS);
});

test("a try that did nothing opens no other model to work that an earlier one may have done (issue #1869)", async () => {
	for (const [bindings, refs, one] of [[BOTH, [CLAUDE, GPT], ON_CLAUDE], [{}, [CLAUDE, KEY], `${CLAUDE} pi key`]]) {
		const busy = refs[1] === KEY ? { ...BUSY, providerFailure: { kind: "overloaded" } } : BUSY, s = await machine({ refs, bindings });
		s.results = [FAILED, busy];
		assert.deepEqual([await s.look(0), s.mark().worked === true], [again(one), true]);
		assert.deepEqual([await s.look(1), s.mark().worked === true, s.mark().safe], [again(one), true, true]);
		assert.deepEqual(await s.look(2), on(one), "a person's Retry goes on with its own model");
		// With no work before it, the same try does open the next one.
		const first = await machine({ refs, bindings });
		first.results = [busy];
		assert.deepEqual([await first.look(0), first.mark().worked === true], [again(one), false]);
		assert.deepEqual(await first.look(1), on(refs[1] === KEY ? `${KEY} pi key` : `${GPT} pi chatgpt-a`));
	}
});

test("nor does one that failed before its models were looked at (issue #1869)", async () => {
	const unread = () => { throw Object.assign(new Error("busy"), { code: "EAGAIN" }); };
	for (const [name, fail] of [
		["the models file", async (s) => { s.overlay = unread; const got = await s.look(1); s.overlay = null; return got; }],
		["the logins", (s) => s.look(1, { deps: { subscriptionRuntime: { ...s.w.runtime, check: async () => { throw new Error("busy"); } } } })],
		["Docker", (s) => s.look(1, { deps: DOWN })],
	]) for (const back of [false, true]) {
		const s = await machine({ refs: [NEON, CLAUDE, GPT], bindings: BOTH, choice: AGY });
		Object.assign(s, { full: true, results: [FAILED] });
		assert.deepEqual(await s.look(0), again(ON_CLAUDE), name);
		assert.deepEqual(await fail(s), again(), name);
		if (back) s.choice = null;
		s.claudeFull();
		assert.deepEqual(await s.looks(2), WAITS, `${name}, ${back}`);
	}
});

test("what pi worked on stays pi's after a try that never began, whichever agent its model was given to since (issue #1869)", async () => {
	for (const refs of [[NEON, CLAUDE], [NEON]]) for (const data of [{}, { approvalRequestId: "r1" }]) for (const idle of [true, false]) {
		const s = await machine({ refs, data }), what = JSON.stringify([refs, data, idle]);
		s.results = [FAILED];
		assert.deepEqual(await s.look(0), again(`${NEON} pi key`), what);
		s.choice = AGY;
		if (idle) assert.deepEqual(await s.look(1, { deps: DOWN }), again(), what);
		assert.deepEqual(await s.look(idle ? 2 : 1), on(`${NEON} pi key`), what);
	}
	// Where no try ever began, the choice holds as for every job in line.
	const s = await machine({ refs: [NEON, CLAUDE] });
	assert.deepEqual([await s.look(0, { deps: DOWN }), s.mark()?.worked === true], [again(), false]);
	s.choice = AGY;
	assert.deepEqual((await s.look(1)).ran, [`${NEON} antigravity key`]);
	// A run that wakes starts a new container, which knows nothing of the work before it slept.
	assert.match(readFileSync(new URL("../src/index.mjs", import.meta.url), "utf8"), /if \(goesOn\) chosenWorked = true;\n\t+else attemptMark = /);
});
