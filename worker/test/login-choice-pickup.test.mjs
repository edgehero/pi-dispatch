import assert from "node:assert/strict";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { serializeCaps, capabilityTokens } from "../src/capabilities.mjs";
import { LOGIN_PIN_FINISHED_TTL_MS, LOGIN_PIN_TTL_MS, dropLoginPin, finishLoginPin, keepLoginPin, loginPinKey, parseLoginPin, readLoginPin, writeLoginPin } from "../src/login-pins.mjs";
import { LOGIN_MISSING_MS } from "../src/login-place.mjs";
import { NO_LOGINS, makeLoginDeps, makeSourceOf } from "../src/login-runs.mjs";
import { InfraRetry } from "../src/processor.mjs";
import { recordedLogins } from "../src/run-history.mjs";
import { CHATGPT, DEFAULTS, NOW, ROWS, TWO, refOf, run, world } from "./helpers/login-world.mjs";
import { tempDir } from "./helpers/temp-dir.mjs";

// Issue #1605, REQ-WORK-LOGINS: which login a job runs on, who chose it, what holds a later attempt to it and where it runs. The
// worker's own processor and stores over this host's own triggers file; the provider, Valkey and the container are fakes.

const LABEL = { any: ["pi"] };
const entry = (run = {}, on = { type: "label", ...LABEL }) => ({ on, run: { kind: "github", flow: "fix", ...run } });
/** A delivery's job of row 0 of the triggers file. */
const delivery = (more = {}) => ({ flow: "fix", trigger: { deliveryId: "d1", receivedAt: new Date(NOW).toISOString(), matched: { index: 0, type: "label", label: "pi" } }, ...more });
const boom = async () => { throw new InfraRetry("the machine", { reason: "container-never-started", budgetReserved: false }); };
const done = async () => ({ code: 0, exitLineCode: 0, exitAuth: "verified", aborted: false });

/** A host with a triggers file, projects and the pickup's own login parts. `file` null for none. */
async function host({ triggers = [entry()], file = undefined, projects = [], fleet = [], approvals = {}, questions = null, parked = null, auth, ...rest } = {}) {
	const w = await world(rest);
	w.redis.pexpire = async (key, ms) => (w.redis.store.has(key) ? (w.redis.ttls.set(key, ms), 1) : 0);
	const set = w.redis.set;
	w.redis.set = async (key, value, px, ms) => { await set(key, value); if (px === "PX") w.redis.ttls.set(key, ms); return "OK"; };
	w.triggersPath = join(tempDir("login-choice-"), "triggers.json");
	w.write = (list, version = 24) => writeFileSync(w.triggersPath, typeof list === "string" ? list : JSON.stringify({ version, triggers: list }));
	if (file !== null) w.write(file ?? triggers);
	w.projects = projects;
	w.fleet = fleet;
	const deps = makeLoginDeps({
		redis: w.redis, host: "h", auth: auth ?? w.auth, triggersPath: w.triggersPath, projects: () => w.projects, now: () => w.clock.at, log: () => {},
		approvals: () => approvals, questions, readParkedInfo: () => parked, readFleet: async () => (w.fleet === null ? { unreachable: true } : { hosts: w.fleet }),
	});
	w.pickup = (provider, { data, deps: more, ...options } = {}) => run(w, provider, { data: delivery(data), deps: { ...deps, ...more }, ...options, options: { projects: () => w.projects, ...options.options } });
	w.pin = async (runId, logins, extra = {}) => writeLoginPin(w.redis, { runId, queuedAt: NOW, logins, ...extra });
	w.pinned = async (runId = "gh-1") => readLoginPin(w.redis, runId);
	return w;
}
const inProject = (logins, member = "org/repo") => ({ id: "shop", name: null, members: [`github:${member}`], ...(logins && { logins }) });
const at = (name, caps = [], staleMs = 1_000) => ({ name, staleMs, caps: serializeCaps(capabilityTokens({ backends: ["local"], ...caps })) });
const refusedBy = (out, reason) => { assert.deepEqual([out.end?.outcome, out.end?.reason, out.handed.length, out.minted], ["policy", reason, 0, 0], JSON.stringify([out.end, out.logs])); };
const waits = (out) => { assert.equal(out.end?.name, "DelayedError", JSON.stringify(out.end)); assert.deepEqual([out.handed.length, out.minted, out.job.attemptsMade], [0, 0, 0], "no container, no token, no attempt"); };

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
		assert.deepEqual((await goesOn(how, { raw: JSON.stringify({ v: 2 }) })).got, { newer: true }, `${what}: a later release's`);
		assert.equal((await goesOn(how, { pin: null })).got.why.openai, "automation", `${what}: of a release before this one, as it was`);
	}
	// New work names nobody to go on with.
	for (const data of [{}, { resume: true }, { fork: { from: "first" } }, { followUp: { round: 1 } }]) assert.equal((await goesOn({ data })).got.pinned, false, JSON.stringify(data));
	const long = await goesOn({ data: { parkedReply: true }, setup: { parked: { runId: "first", at: NOW - LOGIN_PIN_TTL_MS } } }, { pin: null });
	assert.deepEqual(long.got, { refused: "login-pin-missing" }, "so old that its note is gone by now");
	await assert.rejects(makeSourceOf({ questions: { read: async () => { throw new Error("away"); } } })({ id: "x", data: { questionContinuation: { id: "q", generation: 1 } } }), /away/, "an unread question is tried again");
	assert.deepEqual(await makeSourceOf({ approvals: () => ({ modelSelectionContext: async () => ({ newer: true }) }) })({ id: "x", data: { approvalRequestId: "a" } }), { newer: true });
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

test("a held login that is gone, signed out or full ends or holds the job by its own name, never on another", async () => {
	const gone = await host({ rows: ROWS.filter((row) => row.id !== "chatgpt-b") });
	await gone.pin("gh-1", { openai: "chatgpt-b" });
	refusedBy(await gone.pickup("openai"), "auth-connection-missing");
	const out = await host();
	await out.auth.logout("chatgpt-b");
	await out.pin("gh-1", { openai: "chatgpt-b" });
	refusedBy(await out.pickup("openai"), "auth-reauth-required");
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
	lost.redis.get = async () => { throw new Error("away"); };
	await assert.rejects(loginSource({ id: "gh-1", timestamp: NOW, data: {} }), /away/, "an unread note is tried again");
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

test("a job goes to the machine that keeps its login, at no cost, and no two machines send it back and forth", async () => {
	const far = [...ROWS, { ...CHATGPT, id: "chatgpt-far", ownerHost: "mini3" }];
	const keeper = at("mini3", { logins: [{ provider: "openai", id: "chatgpt-far" }] });
	const chosen = [entry({ logins: { openai: "chatgpt-far" } })];
	const placed = async (setup, { queue = "pi-jobs", minutes = [0], provider = "openai", data = {} } = {}) => {
		const w = await host({ triggers: chosen, ...setup });
		let missing;
		const answers = [];
		for (const minute of minutes) {
			w.clock.at = NOW + minute * 60_000;
			const deps = makeLoginDeps({ redis: w.redis, host: "h", auth: setup.auth ?? w.auth, triggersPath: w.triggersPath, projects: () => [], now: () => w.clock.at, log: () => {}, readFleet: async () => setup.fleet });
			const job = { id: "j", timestamp: NOW, data: delivery({ kind: "github", repo: "org/repo", provider, model: "m", ...data }) };
			const got = await deps.loginPlace(job.data, await deps.loginSource(job), { missingSince: missing, multiHost: queue !== null });
			missing = got.missingSince;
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
	const [first, later, last] = await placed({ fleet: fleet([other]) }, { minutes: [0, 9, 10] });
	assert.deepEqual([first.wait, first.missingSince, later.wait, last], [true, NOW, true, { refused: "auth-connection-missing" }]);
	assert.equal(LOGIN_MISSING_MS, 600_000);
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
	for (const raw of ["", "7", "[]", JSON.stringify({ v: 1, runId: "a", queuedAt: 1, logins: { openai: 7 }, why: {}, chosen: {}, host: null }), JSON.stringify({ v: 1, runId: "a", queuedAt: 1, logins: {}, why: { openai: "luck" }, chosen: {}, host: null }), JSON.stringify({ v: 1, runId: "a", queuedAt: 1, logins: {}, why: {}, chosen: { openai: null }, host: null })]) assert.deepEqual(parseLoginPin(raw), { invalid: true }, raw);
	await assert.rejects(writeLoginPin(w.redis, { runId: "a", queuedAt: 1, logins: { openai: "" } }));
});
