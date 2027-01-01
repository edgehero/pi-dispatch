import assert from "node:assert/strict";
import { test } from "node:test";
import { LOGIN_PIN_FINISHED_TTL_MS, LOGIN_PIN_TTL_MS, dropLoginPin, finishLoginPin, keepLoginPin, loginPinKey, parseLoginPin, readLoginPin, writeLoginPin } from "../src/login-pins.mjs";
import { payerOf } from "../src/job-logins.mjs";
import { LOGIN_MISSING_MS, LOGIN_MISSING_STEP_MS, makeOnlyLoginHere } from "../src/login-place.mjs";
import { NO_LOGINS, makeLoginDeps, makeSourceOf } from "../src/login-runs.mjs";
import { InfraRetry } from "../src/processor.mjs";
import { LOGIN_SIGN_IN_EXPIRED } from "../src/comment-tables.mjs";
import { writeRenamed, writeRetired } from "../src/machine-journal.mjs";
import { loginsRowDigest } from "../src/merge-policy.mjs";
import { LOGIN_SIGN_IN_MAX_MS, LOGIN_SIGN_IN_STEP_MS, signInHold } from "../src/subscription-wait.mjs";
import { makeFindTriggerSize } from "../src/triggers-file.mjs";
import { parseTriggers } from "../src/triggers.mjs";
import { continuationFields } from "../src/question-runtime.mjs";
import { buildRecord, recordedLogins } from "../src/run-history.mjs";
import { at, boom, delivery, done, entry, host, inProject, older, refusedBy, signedOut, waits } from "./helpers/login-host.mjs";
import { CHATGPT, DEFAULTS, NOW, ROWS, TWO, refOf } from "./helpers/login-world.mjs";

// Issue #1605, REQ-WORK-LOGINS: which login a job runs on, who chose it, what holds a later attempt to it and where it runs. The
// worker's own processor and stores over this host's own triggers file; the provider, Valkey and the container are fakes.

test("the automation's login, else its project's, else the host's default, provider by provider", async () => {
	for (const [provider, first, second] of TWO) {
		const other = provider === "openai" ? { anthropic: "claude-b" } : { openai: "chatgpt-b" };
		for (const [what, automation, project, want, why] of [
			["nothing chosen", undefined, undefined, first, "default"],
			["the project's", undefined, { [provider]: second }, second, "project"],
			["the automation's", { [provider]: second }, undefined, second, "automation"],
			["the automation's over the project's", { [provider]: first }, { [provider]: second }, first, "automation"],
			["another provider's says nothing of this one", other, { [provider]: second }, second, "project"],
			["nor does another provider's on both", other, other, first, "default"],
		]) {
			const w = await host({ triggers: [entry(automation && { logins: automation })], projects: [inProject(project)] });
			const out = await w.pickup(provider, { data: { logins: { [provider]: "queued" }, loginsAsked: automation } });
			assert.deepEqual(out.logins, [[want]], `${what}: ${JSON.stringify([out.end, out.logs])}`);
			assert.deepEqual(recordedLogins(out.records.at(-1).result.logins), [{ provider, id: want, why }], `${what}, in the record`);
			const pin = await w.pinned();
			assert.deepEqual([pin.logins[provider], pin.why[provider], pin.host], [want, why, "h"], what);
			assert.deepEqual(pin.chosen, { ...project, ...automation }, "what a child inherits is what a person chose, never a default");
		}
	}
});

test("a change of the choice reaches a job in line, and never one that has started", async () => {
	for (const [provider, first, second] of TWO) {
		const w = await host({ triggers: [entry({ logins: { [provider]: first } })] });
		// In line with the first choice: it takes the file as it is when it starts.
		w.write([entry({ logins: { [provider]: second } })]);
		const out = await w.pickup(provider, { data: { loginsAsked: { [provider]: first } }, container: async (_args, start) => {
			if (start > 1) return done();
			w.write([entry({ logins: { [provider]: first } })]);
			w.policy.bindings = { ...DEFAULTS, [provider]: first };
			w.projects = [inProject({ [provider]: first })];
			return boom();
		} });
		assert.deepEqual(out.logins, [[second], [second]], "attempt 2 is on attempt 1's login, whatever a person changed meanwhile");
	}
});

const POOL = [refOf("openai"), refOf("anthropic")];
test("a random pool job whose default moves between two attempts keeps its login and goes on", async () => {
	const w = await host();
	const data = { provider: undefined, model: undefined, models: POOL, modelSelection: { strategy: "random", candidates: POOL }, modelSelectionGeneration: "12345678-1234-4234-8234-123456789abc" };
	const out = await w.pickup("openai", { data, deps: { randomInt: (n) => n - 1, checkFailoverCandidate: async () => null }, container: async (_args, start) => {
		if (start > 1) return done();
		w.policy.bindings = { openai: "chatgpt-b", anthropic: "claude-b" };
		return boom();
	} });
	assert.equal(out.end.outcome, "completed", JSON.stringify([out.end, out.logs]));
	assert.equal(out.logins.length, 2);
	assert.deepEqual(out.logins[1], out.logins[0]);
	assert.ok(Object.values(DEFAULTS).includes(out.logins[0][0]));
});

test("a lookup that finds nothing is never read as nothing chosen", async () => {
	const chosen = entry({ logins: { openai: "chatgpt-b" } });
	const other = entry({ flow: "other", logins: { openai: "chatgpt-b" } });
	for (const [what, setup, data, reason] of [
		["the automation is another one now, and one in the file chooses", { triggers: [other] }, {}, "login-automation-changed"],
		["it is gone, and the job says it had chosen", { triggers: [entry({ flow: "other" })] }, { loginsAsked: { openai: "chatgpt-b" } }, "login-automation-changed"],
		["it is gone, and what the job says cannot be read", { triggers: [] }, { loginsAsked: "chatgpt-b" }, "login-automation-changed"],
	]) refusedBy(await (await host(setup)).pickup("openai", { data }), reason, what);
	for (const [what, setup, data] of [
		["a file that never read well", { file: "{" }, {}],
		["a file of a later release", { file: JSON.stringify({ version: 99, triggers: [] }) }, {}],
		["no file, and the job says its automation chose", { file: null }, { loginsAsked: { openai: "chatgpt-b" } }],
	]) waits(await (await host(setup)).pickup("openai", { data }), what);
	// Nobody chooses a login there: as before this release.
	for (const setup of [{ triggers: [] }, { triggers: [entry({ flow: "other" })] }, { file: null }]) assert.deepEqual((await (await host(setup)).pickup("openai")).logins, [["chatgpt-a"]]);
	// Broken now, read well before: the last good version, never the default.
	const w = await host({ triggers: [chosen] });
	assert.deepEqual((await w.pickup("openai")).logins, [["chatgpt-b"]]);
	w.write("{");
	assert.deepEqual((await w.pickup("openai", { data: {} })).logins, [["chatgpt-b"]]);
});

test("a job that is no automation's own work takes its project's login, whatever its data names", async () => {
	const w = await host({ triggers: [entry({ logins: { openai: "chatgpt-a" } })], projects: [inProject({ openai: "chatgpt-b" })] });
	const { loginSource } = makeLoginDeps({ redis: w.redis, host: "h", auth: w.auth, triggersPath: w.triggersPath, projects: () => w.projects, now: () => NOW, log: () => {} });
	for (const own of [{ purpose: "answer-draft", answerDraft: {} }, { mergeReview: {} }, { taskDraft: {} }, { purpose: "zero-touch-grouping", questionGrouping: {} }, { watch: {} }, { modelPoolCheck: {} }, { council: {}, kind: "council" }]) {
		const got = await loginSource({ id: "j", timestamp: NOW, data: delivery({ repo: "org/repo", kind: "github", ...own }) }, { project: "shop" });
		assert.deepEqual([got.logins.openai, got.why.openai], ["chatgpt-b", "project"], JSON.stringify(own));
	}
	assert.deepEqual(await loginSource({ id: "c", timestamp: NOW, data: { council: {}, kind: "council" } }, { project: null }), { refused: "login-project-unknown" });
	// The project's row went away under it: a council was refused above, any other job is in no project then.
	assert.equal((await loginSource({ id: "j", timestamp: NOW, data: { kind: "github", repo: "org/repo", purpose: "answer-draft" } }, { project: null })).why.openai, "default");
});

test("a chained child takes what its parent's work was chosen for, and its own project behind it", async () => {
	const child = { trigger: undefined, parentJobId: "parent" };
	const chosen = await host({ projects: [inProject({ anthropic: "claude-b" })] });
	await chosen.pin("parent", { openai: "chatgpt-b", anthropic: "claude-a" }, { chosen: { openai: "chatgpt-b" }, why: { openai: "automation", anthropic: "default" } });
	assert.deepEqual((await chosen.pickup("openai", { data: child })).logins, [["chatgpt-b"]]);
	// The parent ran on a default: that was no choice, so the child takes the default as it is now.
	const plain = await host({ bindings: { ...DEFAULTS, openai: "chatgpt-b" } });
	await plain.pin("parent", { openai: "chatgpt-a" }, { why: { openai: "default" } });
	assert.deepEqual((await plain.pickup("openai", { data: child })).logins, [["chatgpt-b"]]);
	const damaged = await host();
	damaged.redis.store.set(loginPinKey("parent"), "{");
	refusedBy(await damaged.pickup("openai", { data: child }), "login-pin-missing");
	assert.deepEqual((await (await host()).pickup("openai", { data: child })).logins, [["chatgpt-a"]], "a parent of an earlier release");
	// Its own data says that somebody chose for its parent: then a parent's note that is gone is no parent of an earlier release.
	refusedBy(await (await host()).pickup("openai", { data: { ...child, loginsAsked: { openai: "chatgpt-b" } } }), "login-pin-missing");
	assert.deepEqual((await chosen.pickup("openai", { data: { ...child, loginsAsked: { openai: "chatgpt-a" } } })).logins, [["chatgpt-b"]], "what it says chooses nothing");
	// The parent's half: what was chosen for it is handed to whatever queues its child, and a default is no choice.
	for (const [logins, want] of [[{ openai: "chatgpt-b" }, { openai: "chatgpt-b" }], [undefined, undefined]]) {
		const parent = await host({ triggers: [entry(logins && { logins })] });
		const handed = [];
		await parent.pickup("openai", { deps: { collectChain: async (given) => { handed.push(given); return { enqueued: 1, refused: 0 }; } } });
		assert.deepEqual(handed.map((given) => given.parentLogins), [want]);
	}
	const late = await host();
	const deps = makeLoginDeps({ redis: late.redis, host: "h", auth: late.auth, triggersPath: late.triggersPath, projects: () => [], now: () => late.clock.at, log: () => {}, questions: null });
	const asked = (age) => deps.loginSource({ id: "kid", timestamp: NOW - age, data: delivery({ kind: "github", repo: "org/repo", ...child }) });
	assert.deepEqual(await asked(LOGIN_PIN_FINISHED_TTL_MS), { refused: "login-pin-missing" }, "queued so long ago that its parent's note would be gone");
	assert.equal((await asked(LOGIN_PIN_FINISHED_TTL_MS - 1)).why.openai, "default");
});

const RUNS = [
	["a recovery", { data: { recoveryOf: "first", recovery: 1 } }],
	["a run after an approval", { data: { approvalRequestId: "ap1" }, setup: { approvals: { modelSelectionContext: async () => ({ sourceRunId: "first" }) } } }],
	["a run after an answer, in a new conversation", { data: { questionContinuation: { id: "q1", generation: 1 } }, setup: { questions: { read: async () => ({ ok: true, record: { askedRunId: "first" } }) } } }],
	["the next run of a folder's task, after an answer", { data: { kind: "local", repo: undefined, folder: "/srv/site", trigger: undefined, folderTask: { item: "local:ops#3", n: 2 }, questionContinuation: { id: "q1", generation: 1 } }, setup: { questions: { read: async () => ({ ok: true, record: { kind: "local", askedRunId: "first" } }) } } }],
	["a reply to a parked conversation", { data: { parkedReply: true, resume: true }, setup: { parked: { runId: "first", at: NOW - 60_000 } } }],
];
/** What `loginSource` answers for a job that goes on, with everything a person can change changed. */
async function goesOn({ data, setup }, { pin = { openai: "chatgpt-b" }, raw } = {}) {
	const w = await host({ ...setup, triggers: [entry({ logins: { openai: "chatgpt-a" } })], projects: [inProject({ openai: "chatgpt-a" })] });
	if (raw !== undefined) w.redis.store.set(loginPinKey("first"), raw); else if (pin) await w.pin("first", pin, { chosen: pin });
	const deps = makeLoginDeps({ redis: w.redis, host: "h", auth: w.auth, triggersPath: w.triggersPath, projects: () => w.projects, now: () => w.clock.at, log: () => {}, approvals: () => setup?.approvals, questions: setup?.questions ?? null, readParkedInfo: () => setup?.parked ?? null });
	return { w, deps, got: await deps.loginSource({ id: "next", timestamp: NOW, data: delivery({ kind: "github", repo: "org/repo", ...data }) }, { project: "shop" }) };
}
test("a run that goes on is on the login of the run it goes on with, whatever was changed since", async () => {
	for (const [what, how] of RUNS) {
		const { got } = await goesOn(how);
		assert.deepEqual([got.logins, got.pinned, got.from], [{ openai: "chatgpt-b" }, true, "first"], what);
		assert.deepEqual((await goesOn(how, { raw: "{}" })).got, { refused: "login-pin-missing" }, `${what}: a damaged note`);
		assert.deepEqual((await goesOn(how, { raw: JSON.stringify({ v: 3 }) })).got, { newer: true }, `${what}: a later release's`);
		assert.equal((await goesOn(how, { pin: null })).got.why.openai, how.data.kind === "local" ? "project" : "automation", `${what}: of a release before this one, as it was`);
		const said = await goesOn({ ...how, data: { ...how.data, loginsAsked: { openai: "chatgpt-a" } } }, { pin: null });
		if (how.data.parkedReply) assert.equal(said.got.why.openai, "automation", what); else assert.deepEqual(said.got, { refused: "login-pin-missing" }, `${what}: a login was chosen for it, and the note is gone`);
	}
	// Issue #1606: and on what paid for it there, the plan where its note does not say.
	for (const [what, how] of RUNS) for (const [payers, want] of [[{ openai: "credit" }, "credit"], [{ openai: "plan" }, "plan"], [undefined, "plan"]]) {
		const { w, got } = await goesOn(how, { pin: null });
		await w.pin("first", { openai: "chatgpt-b" }, { chosen: {}, payers });
		assert.equal(payerOf({ payers: got.payers }, "openai"), "plan", `${what}: of a release before this one`);
		const deps = makeLoginDeps({ redis: w.redis, host: "h", auth: w.auth, triggersPath: w.triggersPath, projects: () => w.projects, now: () => w.clock.at, log: () => {}, approvals: () => how.setup?.approvals, questions: how.setup?.questions ?? null, readParkedInfo: () => how.setup?.parked ?? null });
		const next = await deps.loginSource({ id: "next", timestamp: NOW, data: delivery({ kind: "github", repo: "org/repo", ...how.data }) }, { project: "shop" });
		assert.equal(payerOf({ payers: next.payers }, "openai"), want, `${what}: ${JSON.stringify(payers)}`);
	}
	// New work names nobody to go on with, and nobody has decided what pays.
	assert.deepEqual((await goesOn({ data: {} })).got.payers, {});
	for (const data of [{}, { resume: true }, { fork: { from: "first" } }, { followUp: { round: 1 } }]) assert.equal((await goesOn({ data })).got.pinned, false, JSON.stringify(data));
	const long = await goesOn({ data: { parkedReply: true }, setup: { parked: { runId: "first", at: NOW - LOGIN_PIN_TTL_MS } } }, { pin: null });
	assert.deepEqual(long.got, { refused: "login-pin-missing" }, "so old that its note is gone by now");
	await assert.rejects(makeSourceOf({ questions: { read: async () => { throw new Error("away"); } } })({ id: "x", data: { questionContinuation: { id: "q", generation: 1 } } }), /away/, "an unread question is tried again");
	assert.deepEqual(await makeSourceOf({ approvals: () => ({ modelSelectionContext: async () => ({ newer: true }) }) })({ id: "x", data: { approvalRequestId: "a" } }), { newer: true });
});

// Issue #1416 with #1605: "Allow and answer" writes a host on the automation's own list and then answers, so the run that goes on finds a
// row that is no longer the one its job was queued by. It is the same run going on: on its login, and on what paid for it.
test("an answer after its automation's list was changed goes on, on the login and the payer of the run that asked", async () => {
	const ran = async (after) => {
		const asked = entry({ awaitInput: true, logins: { openai: "chatgpt-b" } });
		const row = loginsRowDigest(parseTriggers(JSON.stringify({ version: 24, triggers: [asked] }), "t")[0]);
		const record = { id: "0123456789abcdef", generation: 1, kind: "github", askedRunId: "gh-first", mode: "fresh", continueJob: { ...delivery(), kind: "github", repo: "org/repo", loginsAsked: { openai: "chatgpt-b" }, loginsRow: row } };
		const w = await host({ triggers: [after], questions: { read: async () => ({ ok: true, record }) } });
		await w.pin("gh-first", { openai: "chatgpt-b" }, { chosen: { openai: "chatgpt-b" }, payers: { openai: "credit" } });
		const data = continuationFields(record, { entry: parseTriggers(JSON.stringify({ version: 24, triggers: [after] }), "t")[0], index: 0 });
		const deps = makeLoginDeps({ redis: w.redis, host: "h", auth: w.auth, triggersPath: w.triggersPath, projects: () => [], now: () => w.clock.at, log: () => {}, questions: { read: async () => ({ ok: true, record }) } });
		return deps.loginSource({ id: "next", timestamp: NOW, data }, {});
	};
	for (const [what, after] of [
		["a host on its list", entry({ awaitInput: true, logins: { openai: "chatgpt-b" }, egress: { allow: ["pkg.example.com"] } })],
		["a host on its list and another login", entry({ awaitInput: true, logins: { openai: "chatgpt-a" }, egress: { allow: ["pkg.example.com"] } })],
		["a host on its list and no login of its own", entry({ awaitInput: true, egress: { allow: ["pkg.example.com"] } })],
	]) {
		const got = await ran(after);
		assert.deepEqual([got.refused, got.logins, got.from, payerOf({ payers: got.payers }, "openai")], [undefined, { openai: "chatgpt-b" }, "gh-first", "credit"], what);
	}
});

test("a folder's task goes on with its answer on that login alone: it waits by name while it is full or signed out, and starts on it after", async () => {
	const data = { kind: "local", repo: undefined, target: undefined, trigger: undefined, folder: "/srv/site", folderTask: { item: "local:ops#3", n: 2 }, questionContinuation: { id: "q1", generation: 1 } };
	const record = { id: "q1", generation: 1, kind: "local", askedRunId: "first" };
	const questionRuntime = { before: async (_job, { queueJobId } = {}) => ({ continuation: { record, jobId: queueJobId, question: { key: "which" }, commentBody: "The left one" } }), started: async () => ({ ok: true, record }), afterRun: async () => ({ question: null, opened: null, superseded: [], withdrawn: [], failed: null }) };
	const w = await host({ projects: [{ ...inProject({ anthropic: "claude-a" }), members: ["/srv/site"] }], questions: { read: async () => ({ ok: true, record }) } });
	await w.pin("first", { openai: "chatgpt-a", anthropic: "claude-b" }, { payers: { anthropic: "plan" } });
	const pickup = (id) => w.pickup("anthropic", { data, id, deps: { questionRuntime, folderTasks: { stands: async () => true, collect: async () => {} } } });
	await w.auth.logout("claude-b");
	signedOut(await pickup("folder-1"), "claude-b");
	await w.auth.login("claude-b");
	w.used["claude-b"] = 100;
	const full = await pickup("folder-2");
	waits(full);
	assert.equal(full.deferred.connection, "claude-b", JSON.stringify(full.deferred));
	w.used["claude-b"] = 20;
	w.clock.at += 6 * 3_600_000;
	const out = await pickup("folder-3");
	assert.deepEqual(out.logins, [["claude-b"]], JSON.stringify([out.end, out.logs]));
	assert.deepEqual(payerOf({ payers: (await w.pinned("folder-3")).payers }, "anthropic"), "plan");
});

test("the conversation a run turns out to resume settles its logins before anything is spent", async () => {
	const session = (runId, extra = {}) => ({ resume: true, parkedSource: { runId, at: NOW - 60_000, ...extra } });
	const settle = async ({ data, setup, pins = {} }, given) => {
		const { w, deps } = await goesOn({ data, setup }, { pin: null });
		for (const [id, logins] of Object.entries(pins)) await w.pin(id, logins, { chosen: logins });
		const job = { id: "next", timestamp: NOW, data: delivery({ kind: "github", repo: "org/repo", ...data }) };
		const source = await deps.loginSource(job, { project: "shop" });
		return { answer: await deps.settleLogins(job, source, given, { project: "shop" }), next: await w.pinned("next") };
	};
	// A pull request's reply: its conversation is known only once its branch was read.
	const moved = await settle({ data: { parkedReply: true }, pins: { first: { openai: "chatgpt-b" } } }, session("first"));
	assert.deepEqual([moved.answer, moved.next.logins.openai], [true, "chatgpt-b"]);
	const same = await settle({ data: { parkedReply: true }, pins: { first: { openai: "chatgpt-a", anthropic: "claude-a" } } }, session("first"));
	assert.deepEqual([same.answer, same.next], [false, null], "on that login already");
	// Issue #1751: a job admitted on paid extra usage that turns out to go on with a run of the plan waits for the plan.
	const { w: there, deps: asked } = await goesOn({ data: { parkedReply: true } }, { pin: null });
	const job = { id: "next", timestamp: NOW, data: delivery({ kind: "github", repo: "org/repo", parkedReply: true }) };
	for (const [extra, settles] of [[undefined, true], [["anthropic"], false]]) {
		await there.pin("first", { openai: "chatgpt-a", anthropic: "claude-a" }, { payers: { anthropic: "plan" }, extra });
		const admitted = { ...(await asked.loginSource(job, { project: "shop" })), extra: ["anthropic"] };
		assert.equal(await asked.settleLogins(job, admitted, session("first"), { project: "shop" }), settles, `began on extra usage: ${extra}`);
	}
	// The conversation it was held to is not resumed after all: new work, on what is chosen now.
	const fresh = await settle({ data: { parkedReply: true }, setup: { parked: { runId: "first", at: NOW - 60_000 } }, pins: { first: { openai: "chatgpt-b" } } }, { resume: false });
	assert.deepEqual([fresh.answer, fresh.next.logins.openai, fresh.next.why.openai], [true, "chatgpt-a", "automation"]);
	assert.equal((await settle({ data: {} }, null)).answer, false);
	assert.equal((await settle({ data: { parkedReply: true } }, session("first", { todo: true }))).answer, false, "a run that left a to-do is no conversation that waits");
	const { w, deps } = await goesOn({ data: {} }, { pin: null });
	w.redis.store.set(loginPinKey("first"), "{");
	assert.deepEqual(await deps.settleLogins({ id: "next", timestamp: NOW, data: {} }, { logins: {}, from: null }, session("first")), { refused: "login-pin-missing" });
	// Through the processor: written down and handed back, at no attempt, no container and no hold of budget.
	const p = await host({ triggers: [entry()] });
	await p.pin("first", { openai: "chatgpt-b", anthropic: "claude-a" });
	const out = await p.pickup("openai", { data: { parkedReply: true, resume: true, target: { type: "pull_request", number: 1 } }, deps: { isParked: () => true, sessionsDir: "/s", prepareWorkspace: async () => ({ workspaceDir: "/w", jobDir: "/j", session: session("first") }) } });
	assert.equal(out.end?.name, "DelayedError", JSON.stringify([out.end, out.logs]));
	assert.deepEqual([out.handed.length, (await p.pinned()).logins.openai], [0, "chatgpt-b"]);
	const again = await p.pickup("openai", { data: { parkedReply: true, resume: true, target: { type: "pull_request", number: 1 } }, deps: { isParked: () => true, sessionsDir: "/s", prepareWorkspace: async () => ({ workspaceDir: "/w", jobDir: "/j", session: session("first") }) } });
	assert.deepEqual(again.logins, [["chatgpt-b"]]);
});

test("a row above the job's own that is deleted or added leaves the job on its own automation's login", async () => {
	const top = entry({ flow: "triage" }, { type: "label", any: ["triage"] });
	const [two, one, none] = [entry({ logins: { openai: "chatgpt-b" } }), entry({ logins: { openai: "chatgpt-a" } }), entry()];
	const at_ = (index, asked) => ({ trigger: { ...delivery().trigger, matched: { index, type: "label", label: "pi" } }, ...(asked && { loginsAsked: { openai: asked } }) });
	const ran = async (rows, data) => (await (await host({ triggers: rows })).pickup("openai", { data }));
	// The first row was deleted, so each job's place holds the row behind its own.
	assert.deepEqual((await ran([two, one], at_(1, "chatgpt-b"))).logins, [["chatgpt-b"]]);
	assert.deepEqual((await ran([two, one], at_(2, "chatgpt-a"))).logins, [["chatgpt-a"]]);
	assert.deepEqual((await ran([two, none], at_(1))).logins, [["chatgpt-a"]], "a row that names none is found by a job that says none, and the default pays");
	assert.deepEqual((await ran([top, top, two, one], at_(1, "chatgpt-b"))).logins, [["chatgpt-b"]], "one was added");
	// A person changed the choice of the one row there is: the job takes it as it is now.
	assert.deepEqual((await ran([top, one], at_(1, "chatgpt-b"))).logins, [["chatgpt-a"]]);
	// Two rows, neither of which says what the job says: nobody can tell which was its own.
	refusedBy(await ran([one, none], at_(1, "chatgpt-b")), "login-automation-changed");
	refusedBy(await ran([two, one], at_(1)), "login-automation-changed");
});

test("a job finds its row by the row itself: never another row's login after its own was deleted", async () => {
	const top = entry({ flow: "triage" }, { type: "label", any: ["triage"] });
	const like = (login, more = {}) => entry({ ...(login && { logins: { openai: login } }), ...more });
	const row = (one) => loginsRowDigest(parseTriggers(JSON.stringify({ version: 24, triggers: [one] }), "t")[0]);
	const [b, a] = ["chatgpt-b", "chatgpt-a"];
	/** A job of `own` at `index`, over a file with `rows` now. */
	const ran = async (rows, own, index) => (await host({ triggers: rows })).pickup("openai", { data: { trigger: { ...delivery().trigger, matched: { index, type: "label", label: "pi" } }, ...(own.run.logins && { loginsAsked: own.run.logins }), loginsRow: row(own) } });
	const [small, large] = [{ maxTurns: 5 }, { maxTurns: 50 }];
	assert.equal(row(like(b, small)), row(like(a, small)), "the logins are no part of it");
	assert.notEqual(row(like(b, small)), row(like(b, large)));
	for (const [what, rows, own, index, want] of [
		["its row moved up, another like it stands behind", [like(b, small), like(a, large)], like(b, small), 1, b],
		["its logins alone were changed, wherever it stands", [top, top, like(a, small)], like(b, small), 0, a],
		["its choice was taken out", [like(null, small)], like(b, small), 0, a],
		["two alike: the one that says what the job says", [like(a, small), like(b, small)], like(b, small), 0, b],
		["edited, on the same login", [like(b, large)], like(b, small), 0, b],
		["switched off, and still the job's", [{ ...like(a, small), off: true }], like(b, small), 0, a],
	]) { const out = await ran(rows, own, index); assert.deepEqual(out.logins, [[want]], `${what}: ${JSON.stringify([out.end, out.logs])}`); }
	for (const [what, rows, own, index] of [
		["deleted; another is on another login", [like(a, large)], like(b, small), 1],
		["deleted; the one behind it stands in its place", [top, like(a, large)], like(b, small), 1],
		["deleted; the one in its place chooses nothing", [like(null, large)], like(b, small), 0],
		["it chose nothing and is deleted; another chose", [like(b, large)], like(null, small), 0],
		["two alike, neither says what the job says", [like(a, small), like(null, small)], like(b, small), 0],
	]) { const out = await ran(rows, own, index); assert.deepEqual([out.end?.reason, out.logins], ["login-automation-changed", []], `${what}: ${JSON.stringify(out.logs)}`); }
	// Without it (a job of a producer before it) the one row at its own place is taken as it is now.
	const older = (rows, index) => host({ triggers: rows }).then((w) => w.pickup("openai", { data: { trigger: { ...delivery().trigger, matched: { index, type: "label", label: "pi" } }, loginsAsked: { openai: b } } }));
	assert.deepEqual((await older([like(a)], 0)).logins, [[a]]);
	refusedBy(await older([like(a)], 1), "login-automation-changed");
});

test("nobody signs in for seven days: the job ends at no cost, names the login, and a retry waits anew", async () => {
	const day = 24 * 3_600_000;
	assert.deepEqual([LOGIN_SIGN_IN_MAX_MS, LOGIN_SIGN_IN_STEP_MS], [7 * day, 600_000]);
	assert.deepEqual(signInHold({ now: NOW }), { expired: false, heldMs: 0 });
	assert.deepEqual(signInHold({ held: 5_000, last: NOW - 60_000, now: NOW }), { expired: false, heldMs: 65_000 });
	assert.deepEqual(signInHold({ held: 5_000, last: NOW - 3 * day, now: NOW }), { expired: false, heldMs: 605_000 }, "a worker that was off, or another wait between two looks");
	assert.deepEqual(signInHold({ held: 7 * day - 60_000, last: NOW - 60_000, now: NOW }), { expired: true, heldMs: 7 * day });
	assert.equal(signInHold({ held: 7 * day, last: NOW, now: NOW, recovery: true }).expired, false, "a recovery's own deadline bounds it");
	const almost = { loginSignInHeldMs: 7 * day - 120_000, loginSignInLastMs: NOW - 60_000 };
	const count = (out) => [out.job.data.loginSignInHeldMs, out.job.data.loginSignInLastMs];
	const w = await host();
	await w.auth.logout("chatgpt-a");
	const before = await w.pickup("openai", { data: almost });
	signedOut(before, "chatgpt-a");
	assert.deepEqual(count(before), [7 * day - 60_000, NOW]);
	const ended = (out) => {
		assert.deepEqual([out.end.name, out.end.reason, out.handed.length], ["UnrecoverableError", LOGIN_SIGN_IN_EXPIRED, 0], JSON.stringify([out.end.message, out.logs]));
		assert.match(out.end.message, /signed in to chatgpt-a for seven days/);
		assert.deepEqual(count(out), [undefined, undefined]);
		assert.equal(out.records.length, 1);
		assert.equal(out.records[0].error.budgetReserved, false);
		assert.deepEqual(recordedLogins(out.records[0].logins ?? out.records[0].result?.logins ?? out.records[0].error.logins), [{ provider: "openai", id: "chatgpt-a", why: "default" }]);
	};
	w.clock.at += 60_000;
	const out = await w.pickup("openai", { data: { loginSignInHeldMs: before.job.data.loginSignInHeldMs, loginSignInLastMs: before.job.data.loginSignInLastMs }, attempts: 1 });
	ended(out);
	signedOut(await w.pickup("openai", { data: { loginSignInHeldMs: undefined } }), "chatgpt-a");
	// A sign-in ends the count, so a second time out has all of the seven days.
	const seen = await host();
	const back = await seen.pickup("openai", { data: almost });
	assert.deepEqual([back.logins, count(back)], [[["chatgpt-a"]], [undefined, undefined]]);
	// Found only at the token: the same end, a claimed retest given back.
	const late = await host();
	await late.blocked("chatgpt-a");
	const real = late.auth.prepareSnapshot;
	late.auth.prepareSnapshot = async (...args) => { await late.auth.logout("chatgpt-a"); return real(...args); };
	const last = await late.pickup("openai", { data: { ...almost, loginSignInHeldMs: 7 * day - 60_000 }, attempts: 1 });
	ended(last);
	assert.equal(await late.trialOf("chatgpt-a"), null);
	// At the last check it was signed in a moment before, so its seven days begin there.
	const check = await host();
	const validate = check.runtime.validate;
	check.runtime.validate = async (snapshots) => { await check.auth.logout("chatgpt-a"); return validate(snapshots); };
	const anew = await check.pickup("openai", { data: { ...almost, loginSignInHeldMs: 7 * day - 60_000 } });
	assert.deepEqual([anew.end.name, anew.deferred.why, count(anew)], ["DelayedError", "login-signed-out", [0, NOW]]);
	// The wait's record says the day it ends, for a page; a recovery's, which has a deadline of its own, says none.
	assert.equal(Number(anew.deferred.giveUpAt), NOW + 7 * day); assert.equal(anew.deferred.payer, undefined);
	// A recovery goes on waiting.
	const recovery = await host();
	await recovery.auth.logout("chatgpt-a");
	const own = (await recovery.pickup("openai", { data: { ...almost, loginSignInHeldMs: 9 * day, recoveryOf: "gh-0" } })).deferred;
	assert.deepEqual([own.why, own.giveUpAt], ["login-signed-out", undefined]);
});

test("a size that never fits the only machine with the job's login says both, and not where another has it or nobody can tell", async () => {
	const rows = [{ ...ROWS[2], ownerHost: "h1" }, { id: "far", ...CHATGPT, ownerHost: "h" }];
	const peer = (id) => at("h1", { logins: [{ provider: "openai", id }] });
	const { hostBudgetSettings, makeHostBudget } = await import("../src/host-budget.mjs");
	const said = async ({ project = { openai: "far" }, fleet = [peer("chatgpt-a")], automation } = {}) => {
		const small = makeHostBudget({ settings: hostBudgetSettings({ PI_HOST_MEMORY_BUDGET: "4g", PI_HOST_CPU_BUDGET: "4" }, { memMiB: 512, cpuCenti: 50 }), jobDefault: { memMiB: 512, cpuCenti: 50 }, countLimit: () => 3 });
		const w = await host({ rows, bindings: { openai: "far" }, triggers: [entry({ memory: "8g", ...(automation && { logins: automation }) })], projects: [inProject(project)], fleet });
		const out = await w.pickup("openai", { queueName: "pi-jobs", options: { multiHost: true, hostBudget: small, findTriggerSize: makeFindTriggerSize({ triggersPath: w.triggersPath }) } });
		waits(out);
		return [out.deferred.why, out.deferred.connection ?? null];
	};
	assert.deepEqual(await said(), ["size-never-fits", "far"], "its project's");
	assert.deepEqual(await said({ project: null, automation: { openai: "far" } }), ["size-never-fits", "far"], "its automation's");
	assert.deepEqual(await said({ project: null }), ["size-never-fits", null], "a default is each machine's own");
	assert.deepEqual(await said({ project: { openai: "chatgpt-a" } }), ["size-never-fits", null], "another machine keeps that one");
	assert.deepEqual(await said({ fleet: [peer("far")] }), ["size-never-fits", null]);
	assert.deepEqual(await said({ fleet: null }), ["size-never-fits", null], "the machines cannot be read");
	const alone = (fleet) => makeOnlyLoginHere({ host: "h", loginSource: async () => ({ logins: { openai: "far" }, why: { openai: "project" } }), keeps: async () => true, readFleet: async () => fleet })({}, { provider: "openai", model: "m" });
	assert.deepEqual([await alone({ hosts: [] }), await alone({ hosts: [], unreachable: true }), await alone({ hosts: [], incomplete: true })], ["far", null, null], "nor half of them");
});

test("a login that is signed out holds its job at no cost, the default too, and it goes on by itself after a sign-in", async () => {
	for (const [provider, first] of TWO) {
		const w = await host();
		await w.auth.logout(first);
		for (let i = 0; i < 3; i++) { const out = await w.pickup(provider); signedOut(out, first); assert.equal(out.moved.at(-1), w.clock.at + 60_000); assert.ok(Number(out.deferred.giveUpAt) > w.clock.at, "with the day it ends"); w.clock.at += 24 * 3_600_000; }
		assert.equal(await w.pinned(), null, "it is held to nothing by waiting");
		await w.auth.login(first);
		assert.deepEqual((await w.pickup(provider)).logins, [[first]]);
	}
	// Found just before the start: at the token, and once the token was there, after the reservation.
	const w = await host();
	const late = await w.pickup("openai", { deps: { imagePreflight: async () => { await w.auth.logout("chatgpt-a"); return { ok: true, capabilities: ["exitAuth", "modelPolicy", "subscriptionAuth"] }; } } });
	signedOut(late, "chatgpt-a"); assert.ok(Number(late.deferred.giveUpAt) > w.clock.at);
	await w.auth.login("chatgpt-a");
	const validate = w.runtime.validate;
	w.runtime.validate = async (snapshots) => { await w.auth.logout("chatgpt-a"); return validate(snapshots); };
	const last = await w.pickup("openai"); assert.ok(Number(last.deferred.giveUpAt) > w.clock.at);
	assert.deepEqual([last.end.name, last.handed.length, last.job.attemptsMade, last.deferred.why, last.deferred.connection], ["DelayedError", 0, 0, "login-signed-out", "chatgpt-a"], JSON.stringify([last.end, last.logs]));
	assert.deepEqual(last.logs.filter(([event]) => event === "budget_released").length, last.logs.filter(([event]) => event === "budget_reserved").length);
	w.runtime.validate = validate;
	await w.auth.login("chatgpt-a");
	assert.deepEqual((await w.pickup("openai")).logins, [["chatgpt-a"]]);
	// A retest this job claimed is given back, at the token and at the last check, so it goes on right after the sign-in.
	for (const [of, name] of [["auth", "prepareSnapshot"], ["runtime", "validate"]]) {
		const trial = await host();
		await trial.blocked("chatgpt-a");
		const real = trial[of][name];
		let claimed = null;
		trial[of][name] = async (...args) => { claimed = await trial.trialOf("chatgpt-a"); await trial.auth.logout("chatgpt-a"); return real(...args); };
		const held = (await trial.pickup("openai")).deferred;
		assert.equal(held.why, "login-signed-out"); assert.ok(Number(held.giveUpAt) > trial.clock.at, `${name}: with the day it ends`);
		assert.notEqual(claimed?.usedBy ?? null, null, "it was claimed");
		assert.equal(await trial.trialOf("chatgpt-a"), null, name);
		trial[of][name] = real;
		await trial.auth.login("chatgpt-a");
		assert.deepEqual((await trial.pickup("openai")).logins, [["chatgpt-a"]], name);
	}
	// A key pays where nothing was chosen and there is no default: no sign-in is waited for.
	assert.deepEqual((await (await host({ bindings: {}, signIn: [] })).pickup("openai")).logins, [[]]);
});

test("a held login that is gone or signed out ends or holds the job by its own name, never on another", async () => {
	const gone = await host({ rows: ROWS.filter((row) => row.id !== "chatgpt-b") });
	await gone.pin("gh-1", { openai: "chatgpt-b" });
	refusedBy(await gone.pickup("openai"), "auth-connection-missing");
	const out = await host();
	await out.auth.logout("chatgpt-b");
	await out.pin("gh-1", { openai: "chatgpt-b" });
	signedOut(await out.pickup("openai"), "chatgpt-b");
	// A key paid for its first attempt, and a default was set since.
	const key = await host();
	await key.pin("gh-1", { openai: null });
	refusedBy(await key.pickup("openai"), "auth-binding-changed");
	key.policy.bindings = {};
	assert.deepEqual((await key.pickup("openai")).logins, [[]], "and with none it goes on on its key");
	// The same through two attempts: the default is set while the first one works.
	const between = await host({ bindings: {} });
	const moved = await between.pickup("openai", { container: async () => { between.policy.bindings = { ...DEFAULTS }; return boom(); } });
	assert.deepEqual([moved.logins, moved.end?.reason], [[[]], "auth-binding-changed"], "the second attempt is not paid for by another payer");
	const lost = await host();
	const prior = async () => ({ jobId: "gh-1", logins: [{ provider: "openai", id: "chatgpt-b", why: "project" }] });
	const { loginSource } = makeLoginDeps({ redis: lost.redis, host: "h", auth: lost.auth, triggersPath: lost.triggersPath, projects: () => [], log: () => {} });
	assert.deepEqual(await loginSource({ id: "gh-1", timestamp: NOW, data: {} }, { priorRecord: await prior() }), { refused: "login-pin-missing" }, "its record says it ran on one, and the note is gone");
	// It says too where no container of it had begun on that login: then nothing is gone.
	assert.equal((await loginSource({ id: "gh-1", timestamp: NOW, data: {} }, { priorRecord: { ...(await prior()), loginsIdle: true } })).logins.openai, "chatgpt-a");
	lost.redis.get = async () => { throw new Error("away"); };
	await assert.rejects(loginSource({ id: "gh-1", timestamp: NOW, data: {} }), /away/, "an unread note is tried again");
});

test("issue #1888: an approved job that found no Docker goes on at its next try, on the login of the run that asked", async () => {
	const w = await host({ approvals: { modelSelectionContext: async () => ({ sourceRunId: "first" }) } }), records = [];
	await w.pin("first", { openai: "chatgpt-b" });
	const approved = (attemptsMade, deps = {}) => w.pickup("openai", { attemptsMade, attempts: attemptsMade + 1, data: { approvalRequestId: "r1" }, deps: { approvalRuntime: { before: async () => ({ ok: true }), finish: async () => {}, after: async () => ({ ok: true }) }, ...deps },
		options: { hostName: "h", previousRecord: async () => records.at(-1) ?? null, recordRun: (one) => records.push(buildRecord({ host: "h", ...one, startedAt: new Date(NOW + 1000).toISOString(), endedAt: new Date(NOW + 2000).toISOString() })) } });
	const down = { imagePreflight: async () => { throw new InfraRetry("docker is not there", { reason: "container-never-started" }); } };
	for (const attempt of [0, 1]) {
		assert.equal((await approved(attempt, down)).end?.reason, "container-never-started");
		assert.deepEqual([records.at(-1).logins.map((one) => one.id), records.at(-1).loginsIdle], [["chatgpt-b"], true]);
	}
	assert.deepEqual((await approved(2)).logins, [["chatgpt-b"]]);
	assert.equal(records.at(-1).loginsIdle, undefined, "a container began on it");
	// And it is held to it from then on, also by a try that found no Docker again: with its note gone it starts nothing.
	assert.equal((await approved(3, down)).end?.reason, "container-never-started");
	assert.deepEqual([records.at(-1).logins.map((one) => one.id), records.at(-1).loginsIdle], [["chatgpt-b"], undefined]);
	w.redis.store.delete(loginPinKey("gh-1"));
	refusedBy(await approved(4), "login-pin-missing");
});

test("nothing starts where the note cannot be written, and an id used again is not that run", async () => {
	const w = await host();
	const set = w.redis.set;
	w.redis.set = async (key, ...rest) => { if (key === loginPinKey("gh-1")) throw new Error("full"); return set(key, ...rest); };
	const out = await w.pickup("openai", { attempts: 1 });
	assert.deepEqual([out.handed.length, out.end instanceof InfraRetry], [0, true]);
	const again = await host();
	await writeLoginPin(again.redis, { runId: "gh-1", queuedAt: NOW - 1, logins: { openai: "chatgpt-b" } });
	assert.deepEqual((await again.pickup("openai")).logins, [["chatgpt-a"]]);
});

test("a machine that was renamed is waited for by its new name, and for one that retired no job waits for ever", async () => {
	const [mini2, mini9] = [at("mini2"), { ...at("mini9", { logins: [{ provider: "openai", id: "chatgpt-far" }] }) }];
	const queues = new Set();
	const w = await host({ fleet: [mini2] });
	w.redis.exists = async (key) => (queues.has(key) ? 1 : 0);
	await w.pin("gh-1", { openai: "chatgpt-far" }, { host: "mini3" });
	const job = { id: "gh-1", timestamp: NOW, data: delivery({ kind: "github", repo: "org/repo", provider: "openai", model: "m" }) };
	/** The row that names the machine is this host's own file (`rows`) or the pin alone. */
	const look = async (fleet, options = {}, auth = w.auth) => {
		const deps = makeLoginDeps({ redis: w.redis, host: "h", auth, triggersPath: w.triggersPath, projects: () => [], now: () => NOW, log: () => {}, readFleet: async () => ({ hosts: fleet }) });
		return deps.loginPlace(job.data, await deps.loginSource(job), { multiHost: true, ...options });
	};
	const waits = (owner) => ({ wait: true, owner, connection: "chatgpt-far" });
	const nobody = { ...waits(null), missingSince: NOW, missingLast: NOW };
	const long = { missingSince: NOW - LOGIN_MISSING_MS, missingLast: NOW };
	assert.deepEqual(await look([mini2]), waits("mini3"), "it is only off");
	await writeRenamed(w.redis, { from: "mini3", to: "mini9", at: NOW - 60_000 });
	assert.deepEqual(await look([mini2]), waits("mini9"), "renamed, and off");
	assert.deepEqual(await look([mini2, mini9]), waits("mini9"), "renamed, with the login signed in there again");
	assert.deepEqual(await look([mini2, at("mini9")]), nobody, "renamed, and it keeps the login no longer");
	const far = await host({ rows: [...ROWS, { ...CHATGPT, id: "chatgpt-far", ownerHost: "mini3" }] });
	assert.deepEqual(await look([mini2], {}, far.auth), waits("mini9"), "also where this host's own file still has the old name");
	const retired = (done) => writeRetired(w.redis, { v: 1, host: "mini9", at: NOW - 30_000, by: "ann", from: "machine", done, steps: [], ...(done ? {} : { off: "deadline" }) });
	await retired(false);
	assert.deepEqual(await look([mini2]), waits("mini9"), "its retirement was called off");
	await retired(true);
	assert.deepEqual(await look([mini2]), nobody, "retired: it is not waited for by name");
	assert.deepEqual(await look([mini2], long), { refused: "auth-connection-missing" });
	queues.add("bull:pi-jobs@mini9:meta");
	assert.deepEqual(await look([mini2], long), waits("mini9"), "a machine has that name again, and is off");
	w.redis.exists = async () => { throw new Error("away"); };
	assert.deepEqual(await look([mini2], long), waits("mini3"), "not read: it goes by the name that is written, and nobody says that it is gone");
});

test("a job goes to the machine that keeps its login, at no cost, and no two machines send it back and forth", async () => {
	const far = [...ROWS, { ...CHATGPT, id: "chatgpt-far", ownerHost: "mini3" }];
	const keeper = at("mini3", { logins: [{ provider: "openai", id: "chatgpt-far" }] });
	const chosen = [entry({ logins: { openai: "chatgpt-far" } })];
	const placed = async (setup, { queue = "pi-jobs", minutes = [0], provider = "openai", data = {} } = {}) => {
		const w = await host({ triggers: chosen, ...setup });
		let missing = {};
		const answers = [];
		for (const minute of minutes) {
			w.clock.at = NOW + minute * 60_000;
			const deps = makeLoginDeps({ redis: w.redis, host: "h", auth: setup.auth ?? w.auth, triggersPath: w.triggersPath, projects: () => [], now: () => w.clock.at, log: () => {}, readFleet: async () => setup.fleet });
			const job = { id: "j", timestamp: NOW, data: delivery({ kind: "github", repo: "org/repo", provider, model: "m", ...data }) };
			const got = await deps.loginPlace(job.data, await deps.loginSource(job), { missingSince: missing.missingSince, missingLast: missing.missingLast, multiHost: queue !== null });
			missing = got;
			answers.push(got);
		}
		return minutes.length === 1 ? answers[0] : answers;
	};
	const fleet = (hosts) => ({ hosts });
	const other = at("mini2");
	assert.deepEqual(await placed({ fleet: fleet([other, keeper]) }), { wait: true, owner: "mini3", connection: "chatgpt-far" });
	assert.deepEqual(await placed({ rows: far, fleet: fleet([other]) }), { wait: true, owner: "mini3", connection: "chatgpt-far" }, "its machine is off, and this host's file names it");
	assert.deepEqual(await placed({ rows: far, fleet: null }), { wait: true, owner: "mini3", connection: "chatgpt-far" });
	assert.deepEqual(await placed({ fleet: { hosts: [other], incomplete: true } }), { wait: true, owner: null, connection: "chatgpt-far" }, "half a fleet is no fleet that lacks it");
	// A run held to a login goes back to the machine that wrote it down, also where that one is off and no file names it.
	const run2 = await host({ fleet: [other] });
	await run2.pin("gh-1", { openai: "chatgpt-far" }, { host: "mini3" });
	const held = makeLoginDeps({ redis: run2.redis, host: "h", auth: run2.auth, triggersPath: run2.triggersPath, projects: () => [], now: () => NOW, log: () => {}, readFleet: async () => fleet([other]) });
	const attempt = { id: "gh-1", timestamp: NOW, data: delivery({ kind: "github", repo: "org/repo", provider: "openai", model: "m" }) };
	assert.deepEqual(await held.loginPlace(attempt.data, await held.loginSource(attempt), { multiHost: true }), { wait: true, owner: "mini3", connection: "chatgpt-far" });
	// That machine is there and shows its logins without this one: it is named for nothing. Another that keeps it takes the job, and
	// where none does the job ends as any other whose login nobody has. One of an earlier release says nothing of its logins.
	const without = async (hosts, options = { multiHost: true }) => {
		const deps = makeLoginDeps({ redis: run2.redis, host: "h", auth: run2.auth, triggersPath: run2.triggersPath, projects: () => [], now: () => NOW, log: () => {}, readFleet: async () => fleet(hosts) });
		return deps.loginPlace(attempt.data, await deps.loginSource(attempt), options);
	};
	assert.deepEqual(await without([at("mini3"), { ...keeper, name: "mini9" }]), { wait: true, owner: "mini9", connection: "chatgpt-far" });
	assert.deepEqual(await without([at("mini3")]), { wait: true, owner: null, connection: "chatgpt-far", missingSince: NOW, missingLast: NOW });
	assert.deepEqual(await without([at("mini3")], { multiHost: true, missingSince: NOW - LOGIN_MISSING_MS, missingLast: NOW }), { refused: "auth-connection-missing" });
	for (const hosts of [[older("mini3")], [at("mini3", {}, 60_000)]]) assert.equal((await without(hosts)).owner, "mini3");
	const looks = await placed({ fleet: fleet([other]) }, { minutes: [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10] });
	assert.deepEqual([looks[0].missingSince, looks.slice(0, 10).every((look) => look.wait), looks[10]], [NOW, true, { refused: "auth-connection-missing" }]);
	assert.deepEqual([LOGIN_MISSING_MS, LOGIN_MISSING_STEP_MS], [600_000, 120_000]);
	// The whole fleet was off for a night: the first machine back does not refuse the job of a login whose machine still starts.
	const [, night, after] = await placed({ fleet: fleet([other]) }, { minutes: [0, 600, 601] });
	assert.deepEqual([night.wait, night.missingLast - night.missingSince, after.wait], [true, LOGIN_MISSING_STEP_MS, true]);
	assert.deepEqual(await placed({ fleet: fleet([]) }, { queue: null }), { refused: "auth-connection-missing" }, "one machine alone need not wait for another");
	assert.deepEqual(await placed({ fleet: fleet([other]) }, { provider: "anthropic" }), { here: true }, "a job that never calls the provider needs none of its logins");
	assert.deepEqual(await placed({ triggers: [entry()], bindings: {}, fleet: fleet([]) }), { here: true }, "nothing chosen: as today");
	// A host with no connections file: a job somebody chose a login for does not run there on its key.
	assert.deepEqual(await placed({ auth: NO_LOGINS, fleet: fleet([keeper]) }), { wait: true, owner: "mini3", connection: "chatgpt-far" });
	// A stale row is no machine that keeps it; the same id here is a login this host may serve.
	assert.equal((await placed({ fleet: fleet([{ ...keeper, staleMs: 10 * 60_000 }]) })).owner, null);
	assert.deepEqual(await placed({ rows: far.map((row) => ({ ...row, ownerHost: "h" })), fleet: fleet([keeper]) }), { here: true });
	// A pool before its draw goes where at least one of its logins is.
	const pool = { provider: undefined, model: undefined, modelSelection: { strategy: "random", candidates: POOL } };
	const both = [entry({ logins: { openai: "chatgpt-far", anthropic: "claude-b" } })];
	assert.deepEqual(await placed({ triggers: both, fleet: fleet([keeper]) }, { data: pool }), { here: true });
	assert.equal((await placed({ triggers: [entry({ logins: { openai: "chatgpt-far", anthropic: "gone" } })], fleet: fleet([keeper]) }, { data: pool })).owner, "mini3");
	// Through the processor, ten times over: it never costs an attempt.
	const w = await host({ triggers: chosen, fleet: [keeper] });
	for (let i = 0; i < 10; i++) waits(await w.pickup("openai", { options: { multiHost: true } }));
	assert.equal(await w.pinned(), null, "and it is held to nothing yet");
	// And the count of a login nobody keeps goes from one pickup to the next on the job, and ends it.
	const lost = await host({ triggers: chosen, fleet: [other] });
	let data = {};
	for (let minute = 0; minute < 10; minute++) {
		lost.clock.at = NOW + minute * 60_000;
		const out = await lost.pickup("openai", { data, options: { multiHost: true } });
		waits(out);
		data = { loginMissingSinceMs: out.job.data.loginMissingSinceMs, loginMissingLastMs: out.job.data.loginMissingLastMs };
		assert.deepEqual(data, { loginMissingSinceMs: NOW, loginMissingLastMs: lost.clock.at });
	}
	lost.clock.at = NOW + LOGIN_MISSING_MS;
	refusedBy(await lost.pickup("openai", { data, options: { multiHost: true } }), "auth-connection-missing");
});

test("an automation with a job size of its own and a login keeps both: neither read changes the other (#1610)", async () => {
	const w = await host({ triggers: [entry({ logins: { openai: "chatgpt-b" }, memory: "2g", cpus: "1.5" })], projects: [inProject({ openai: "chatgpt-a" })] });
	const options = { findTriggerSize: makeFindTriggerSize({ triggersPath: w.triggersPath }) };
	const out = await w.pickup("openai", { options });
	assert.deepEqual(out.logins, [["chatgpt-b"]], JSON.stringify([out.end, out.logs]));
	assert.deepEqual([out.records.at(-1).size, out.records.at(-1).result.logins], [{ memMiB: 2048, cpuCenti: 150, source: "trigger" }, [{ provider: "openai", id: "chatgpt-b", why: "automation" }]]);
	// The automation is another one now: its size falls back to the project's, and who pays never falls back.
	const gone = await host({ triggers: [entry({ flow: "other", logins: { openai: "chatgpt-b" }, memory: "2g" })] });
	refusedBy(await gone.pickup("openai", { options: { findTriggerSize: makeFindTriggerSize({ triggersPath: gone.triggersPath }) } }), "login-automation-changed");
});

test("the note's life: whole for anything that can go on, a month for what ended, whole again for a retry, gone with a cancel", async () => {
	const w = await host();
	const key = loginPinKey("gh-1");
	await w.pin("gh-1", { openai: "chatgpt-b" });
	assert.equal(w.redis.ttls.get(key), LOGIN_PIN_TTL_MS);
	for (const data of [{ awaitInput: true }, { resume: true }, { gates: ["plan"] }]) { await finishLoginPin(w.redis, { id: "gh-1", data }); assert.equal(w.redis.ttls.get(key), LOGIN_PIN_TTL_MS, JSON.stringify(data)); }
	await finishLoginPin(w.redis, { id: "gh-1", data: {} });
	assert.equal(w.redis.ttls.get(key), LOGIN_PIN_FINISHED_TTL_MS);
	await keepLoginPin(w.redis, "gh-1");
	assert.equal(w.redis.ttls.get(key), LOGIN_PIN_TTL_MS);
	await dropLoginPin(w.redis, "gh-1");
	assert.equal(await w.pinned(), null);
	assert.equal(await readLoginPin({ get: async () => JSON.stringify({ v: 1, runId: "other", queuedAt: 1, logins: {}, why: {}, chosen: {}, host: null }) }, "gh-1").then((pin) => pin.invalid), true);
	const pinned = (more) => parseLoginPin(JSON.stringify({ v: 1, runId: "a", queuedAt: 1, logins: {}, why: {}, chosen: {}, host: null, ...more }));
	assert.deepEqual([pinned({ extra: ["anthropic"] }).extra, pinned({ moved: { openai: { from: "a", why: "default", part: true } } }).moved.openai.part], [["anthropic"], true]);
	for (const more of [{ extra: "anthropic" }, { extra: [7] }, { extra: ["not a provider"] }, { extra: Array(17).fill("openai") }, { moved: { openai: { from: "a", why: "default", part: 1 } } }]) assert.equal(pinned(more).invalid, true, JSON.stringify(more).slice(0, 80));
	for (const raw of ["", "7", "[]", JSON.stringify({ v: 1, runId: "a", queuedAt: 1, logins: { openai: 7 }, why: {}, chosen: {}, host: null }), JSON.stringify({ v: 1, runId: "a", queuedAt: 1, logins: {}, why: { openai: "luck" }, chosen: {}, host: null }), JSON.stringify({ v: 1, runId: "a", queuedAt: 1, logins: {}, why: {}, chosen: { openai: null }, host: null })]) assert.deepEqual(parseLoginPin(raw), { invalid: true }, raw);
	await assert.rejects(writeLoginPin(w.redis, { runId: "a", queuedAt: 1, logins: { openai: "" } }));
});
