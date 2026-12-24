import assert from "node:assert/strict";
import { mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { ANSWER_FILE_MAX_BYTES, addRunCounts, keepJobDirYoung, makeAnswerDir, removeAnswerDir, withWhatIsLeft, writeAnswerFile } from "../src/question-pause-files.mjs";
import { makeDefaultBranchLook, makeEndLostPause } from "../src/question-pause-ends.mjs";
import { PAUSE_TOTAL_MAX_MS } from "../src/question-pause-store.mjs";
import { makePausedHolds } from "../src/question-pause-holds.mjs";
import { makePauseAsk } from "../src/question-pause-run.mjs";
import * as azure from "../src/merge-gate-azure-reads.mjs";
import * as forgejo from "../src/merge-gate-forgejo-reads.mjs";
import * as github from "../src/merge-gate-reads.mjs";
import * as gitlab from "../src/merge-gate-gitlab-reads.mjs";
import { tempDir } from "./helpers/temp-dir.mjs";

/** Issue #1567 (DES-QUESTION-PAUSE), the parts around the wait: the answer's file, the counts, the holds, the question and money of a run, and what a dead worker leaves. */

test("issue #1567: an answer is one whole read-only file in an owner-only folder that is made anew for each container, and one the runner would refuse is never written", () => {
	const job = join(tempDir("pause-answer-"), "job");
	const dir = makeAnswerDir(job);
	assert.equal(dir, `${job}.answer`);
	assert.equal(statSync(dir).mode & 0o777, 0o700);
	const wait = "ab".repeat(16);
	writeAnswerFile(dir, { wait, waitedMs: 5, text: "go left", settled: [{ n: 1 }] });
	assert.deepEqual(JSON.parse(readFileSync(join(dir, "answer.json"), "utf8")), { v: 1, wait, waitedMs: 5, text: "go left", settled: [{ n: 1 }] });
	assert.equal(statSync(join(dir, "answer.json")).mode & 0o777, 0o444);
	writeAnswerFile(dir, { wait, waitedMs: 6, text: "go right" });
	assert.deepEqual(JSON.parse(readFileSync(join(dir, "answer.json"), "utf8")), { v: 1, wait, waitedMs: 6, text: "go right" });
	makeAnswerDir(job);
	assert.throws(() => statSync(join(dir, "answer.json")), { code: "ENOENT" }, "an answer a crashed attempt left is no answer to this one");
	assert.throws(() => writeAnswerFile(dir, { wait, waitedMs: 1, text: "x".repeat(ANSWER_FILE_MAX_BYTES) }), /larger/);
	assert.throws(() => writeAnswerFile(join(job, "gone"), { wait, waitedMs: 1, text: "x" }), { code: "ENOENT" });
	removeAnswerDir(dir);
	assert.throws(() => statSync(dir), { code: "ENOENT" });
	assert.equal(makeAnswerDir(""), null);
	assert.equal(makeAnswerDir(join(job, "no", "parent")), null);
});

const row = (model, input) => ({ provider: "p", model, calls: 1, input, output: 1 });
const counts = (over = {}) => ({ turns: 3, tokens: { total: 10, cost: 0.5, metered: true }, usage: { v: 1, truncated: 0, models: [row("a", 5)] }, ...over });

test("issue #1567: what two containers used is summed, and a side that does not say makes the sum unknown, never the half that is known", () => {
	const sum = addRunCounts(counts(), counts({ turns: 4, usage: { v: 1, truncated: 0, models: [row("a", 7), row("b", 1)] } }));
	assert.deepEqual([sum.turns, sum.tokens], [7, { total: 20, cost: 1, metered: true }]);
	assert.deepEqual(sum.usage.models.map(({ model, input, calls }) => [model, input, calls]), [["a", 12, 2], ["b", 1, 1]]);
	assert.equal(addRunCounts(counts(), counts({ tokens: { total: 1, metered: false } })).tokens.metered, false);
	const capped = (costCapMicros) => counts({ tokens: { total: 1, ...(costCapMicros === undefined ? {} : { costCapMicros }) } });
	assert.equal(addRunCounts(capped(1000), capped(400)).tokens.costCapMicros, 1000, "one cap, of which the second container was given the rest: a sum would settle every run that slept at its whole cap");
	assert.equal(addRunCounts(capped(1000), capped()).tokens.costCapMicros, undefined, "and a side that named none still settles at the cap");
	assert.equal(addRunCounts(capped(), capped(400)).tokens.costCapMicros, undefined);
	for (const silent of [{ turns: null }, { tokens: null }, { usage: null }]) {
		const key = Object.keys(silent)[0];
		assert.equal(addRunCounts(counts(silent), counts())[key], null, `before: ${key}`);
		assert.equal(addRunCounts(counts(), counts(silent))[key], null, `since: ${key}`);
	}
	const many = (prefix) => ({ v: 1, truncated: 0, models: Array.from({ length: 5 }, (_, i) => row(`${prefix}${i}`, 1)) });
	assert.equal(addRunCounts(counts({ usage: many("a") }), counts({ usage: many("b") })).usage, null, "a ledger past its bound is refused by every reader, so it is none");
	assert.deepEqual(addRunCounts(null, counts()), counts());
});

test("issue #1567: a run that goes on in a new container has what is left of every limit, and none it cannot account for", () => {
	const job = { repo: "o/r", maxTurns: 20, maxTokens: 1000, maxCostMicros: 1_000_000, maxSubscriptionMicros: 500_000 };
	assert.deepEqual(withWhatIsLeft(job, { turns: 3, tokens: { total: 400, costNotional: 0.1 }, paidMicros: 250_000 }), { repo: "o/r", maxTurns: 17, maxTokens: 600, maxCostMicros: 750_000, maxSubscriptionMicros: 400_000 });
	assert.deepEqual(withWhatIsLeft(job, { turns: null, tokens: null, paidMicros: undefined }), { repo: "o/r", maxTurns: 1, maxTokens: 1, maxCostMicros: 0, maxSubscriptionMicros: 0 }, "unknown is counted as all of it");
	assert.deepEqual(withWhatIsLeft(job, { turns: 99, tokens: { total: 9999, costNotional: 9 }, paidMicros: 9_000_000 }), { repo: "o/r", maxTurns: 1, maxTokens: 1, maxCostMicros: 0, maxSubscriptionMicros: 0 });
	assert.deepEqual(withWhatIsLeft({ repo: "o/r", maxTurns: "none" }, { turns: 3, tokens: null }), { repo: "o/r", maxTurns: "none" }, "a limit that is not set stays so");
});

test("issue #1567: a waiting job's folder looks young to another worker's boot, and a folder that is gone is no fault", () => {
	const dir = tempDir("pause-young-");
	keepJobDirYoung(dir, { now: () => 5_000_000_000_000 });
	assert.equal(statSync(dir).mtimeMs, 5_000_000_000_000);
	keepJobDirYoung(join(dir, "gone"));
});

/** The job's lists as a pickup leaves them, and each store with what is free in it. */
function pickup({ rules = { web: "give-back", stack: "keep" }, room = { admitted: true }, over = {} } = {}) {
	const did = [];
	const fleet = (name) => ({ release: async () => void did.push(`free:${name}`) });
	const free = { "project:web": 1, "endpoint:gpu": 1 };
	const slots = (what) => ({ tryAcquire: (id, limit) => (did.push(`try:${what}:${id}:${limit}`), free[`${what}:${id}`]-- > 0 || void (free[`${what}:${id}`] += 1)), release: (id) => void (free[`${what}:${id}`] += 1) });
	const w = {
		did, free,
		lockHolds: [{ name: "web", fleet: fleet("web") }, { name: "stack", fleet: fleet("stack") }],
		scopeHolds: [{ key: "web", limit: 1, leased: true, fleet: fleet("project") }, { key: "schedule" }],
		endpointHolds: [{ id: "gpu", limit: 1, leased: true, fleet: fleet("gpu") }],
		grants: true, leases: { project: true, endpoint: true }, limit: 1, room,
	};
	free["project:web"] = 0;
	free["endpoint:gpu"] = 0;
	w.holds = makePausedHolds({
		jobId: "job", rules, lockHolds: w.lockHolds, scopeHolds: w.scopeHolds, endpointHolds: w.endpointHolds, lockScore: 7,
		lockStore: { take: async (names, { score }) => (did.push(`lock:${names}:${score}`), w.grants ? { granted: true, holds: names.map(fleet) } : { granted: false }), leave: async (names) => void did.push(`leave:${names}`) },
		inFlight: slots("project"), scopeLease: { acquire: async () => (w.leases.project ? fleet("project") : null) },
		endpointSlots: slots("endpoint"), endpointLease: { acquire: async () => (w.leases.endpoint ? fleet("gpu") : null) },
		room: { pause: () => did.push("room:pause"), sleep: () => did.push("room:sleep"), wake: () => (did.push("room:wake"), w.room) },
		scopesNow: () => (w.limit === null ? [] : [{ key: "web", limit: w.limit, leased: true }]), endpointLimit: () => w.slots ?? null,
		slot: () => did.push("slot"), clocks: { hold: () => did.push("clocks:hold"), release: () => did.push("clocks:release") }, waiting: async () => 2, ...over,
	});
	return w;
}
test("issue #1567: what it takes again is what the files say now: a lower limit holds for it too, a limit that went asks for nothing, and an endpoint's slots are read again", async () => {
	const w = pickup();
	await w.holds.giveBack();
	Object.assign(w, { limit: 3, slots: 4 });
	w.did.length = 0;
	await w.holds.take();
	assert.deepEqual(w.did.filter((d) => d.startsWith("try")), ["try:project:web:3", "try:endpoint:gpu:4"]);
	await w.holds.giveBack();
	w.limit = null;
	w.did.length = 0;
	assert.deepEqual(await w.holds.take(), { ok: true });
	assert.deepEqual(w.did.filter((d) => d.startsWith("try")), ["try:endpoint:gpu:4"]);
});

test("issue #1567: one that sleeps books no memory between two tries, and one whose container runs again is counted by its own hold", async () => {
	const w = pickup();
	w.holds.frozen();
	await w.holds.giveBack();
	w.holds.asleep();
	await w.holds.take();
	w.did.length = 0;
	await w.holds.giveBack();
	assert.deepEqual(w.did.filter((d) => d.startsWith("room")), ["room:pause", "room:sleep"], "the money had to wait, and there is no container");
	await w.holds.take();
	w.holds.running();
	w.holds.running();
	assert.equal(w.did.filter((d) => d === "clocks:release").length, 1, "its clocks go on once");
	w.did.length = 0;
	await w.holds.giveBack();
	assert.deepEqual(w.did.filter((d) => d.startsWith("room")), ["room:pause"]);
});

test("issue #1567: nothing is asked for before what was given back has landed, since a late release would free what was just taken", async () => {
	const w = pickup();
	let land;
	w.lockHolds[0].fleet = { release: () => new Promise((resolve) => (land = resolve)) };
	const given = w.holds.giveBack();
	w.did.length = 0;
	const taking = w.holds.take();
	await new Promise((resolve) => setTimeout(resolve, 20));
	assert.deepEqual(w.did.filter((d) => /^(lock|try)/.test(d)), []);
	land();
	await given;
	assert.deepEqual(await taking, { ok: true });
});

const held = (w) => [w.lockHolds.map((h) => h.name), w.scopeHolds.map((h) => h.key), w.endpointHolds.map((h) => h.id)];

test("issue #1567: a job that waits gives back its slot, its project's, its models' and the lock that only takes turns, and keeps what is shared and what is not its own to give", async () => {
	const w = pickup();
	await w.holds.giveBack();
	assert.deepEqual(held(w), [["stack"], ["schedule"], []]);
	assert.deepEqual(w.did.sort(), ["free:gpu", "free:project", "free:web", "room:pause", "slot"]);
	assert.deepEqual([w.free["project:web"], w.free["endpoint:gpu"]], [1, 1]);
	await w.holds.giveBack();
	assert.equal(w.did.filter((d) => d === "slot").length, 1, "the place in the loop is given once: another job may stand in it now");
	assert.deepEqual(w.holds.sharedKept(), { name: "stack", waiting: 0 });
	await new Promise(setImmediate);
	assert.deepEqual(w.holds.sharedKept(), { name: "stack", waiting: 2 });
	assert.equal(pickup({ rules: { web: "give-back", stack: "give-back" } }).holds.sharedKept(), null);
	assert.equal(pickup({ rules: {} }).holds.sharedKept().name, "web", "a lock no rule names counts as shared");
});

test("issue #1567: it takes all of it again in the pickup's order, room last, at the place in the lock's line it first stood", async () => {
	const w = pickup();
	await w.holds.giveBack();
	w.did.length = 0;
	assert.deepEqual(await w.holds.take(), { ok: true });
	assert.deepEqual(w.did, ["lock:web:7", "try:project:web:1", "try:endpoint:gpu:1", "room:wake"]);
	assert.deepEqual(held(w), [["stack", "web"], ["schedule", "web"], ["gpu"]]);
	assert.deepEqual([w.free["project:web"], w.free["endpoint:gpu"]], [0, 0]);
});

test("issue #1567: two sandboxes and one slot: whatever is busy, everything taken before it goes back, and nothing is held twice", async () => {
	for (const [what, block] of [["lock", (w) => (w.grants = false)], ["slot", (w) => (w.free["project:web"] = 0)], ["slot", (w) => (w.leases.project = false)], ["endpoint", (w) => (w.free["endpoint:gpu"] = 0)], ["endpoint", (w) => (w.leases.endpoint = false)], ["room", (w) => (w.room = { admitted: false })]]) {
		const w = pickup();
		await w.holds.giveBack();
		block(w);
		const before = { ...w.free };
		assert.deepEqual(await w.holds.take(), { busy: what, ...(w.room.hold ? { hold: w.room.hold } : {}) });
		assert.deepEqual(held(w), [["stack"], ["schedule"], []], what);
		assert.deepEqual(w.free, before, what);
	}
	const w = pickup();
	await w.holds.giveBack();
	await w.holds.leave();
	assert.ok(w.did.includes("leave:web"));
});

const RUN = "run-1";
const RECORD = { id: "a".repeat(64), generation: 2, askedRunId: RUN, asker: { run: "digest" }, state: "answered", answer: { text: "go left", actor: { kind: "operator" } } };
const claim = { goes: async () => true, undo: async () => true };
function asking({ record = RECORD, over = {}, published = { question: { id: RECORD.id, generation: 2 }, closing: { question: { id: RECORD.id } } }, read } = {}) {
	const did = [];
	const ask = makePauseAsk({
		job: { flow: "web" }, runId: RUN,
		runtime: { store: { read: async () => read ?? { ok: true, record } }, mayWake: async () => (did.push("mayWake"), { ok: true }), wake: async () => claim, settles: async ({ taken }) => (did.push("settles"), { entries: [taken.id] }), told: (record) => ({ question: null, words: record.answer.text }) },
		publish: async () => published, settle: async (c) => (did.push(`settle:${c.turns}`), { dollars: { settledMicros: 5 } }), reserve: async () => ({ ok: true }), unreserve: async () => {},
		mayStart: async () => (did.push("mayStart"), { ok: true }), ...over,
	});
	return { ask, did };
}
const facts = { turns: 3, tokens: { total: 10 }, usage: null };

test("issue #1567: how long a run may wait in all is one number: nothing else that waits, keeps or says so has one of its own", () => {
	assert.equal(PAUSE_TOTAL_MAX_MS, 48 * 3_600_000);
	const root = new URL("../../", import.meta.url);
	const seen = [];
	for (const dir of ["worker/src/", "admin/src/console/"]) for (const name of readdirSync(new URL(dir, root)).filter((file) => /pause/.test(file) && !/pause-windows?/.test(file) && file.endsWith(".mjs"))) {
		const code = readFileSync(new URL(dir + name, root), "utf8").replace(/\/\*[\s\S]*?\*\/|\/\/[^\n]*/g, "");
		seen.push(...[...code.matchAll(/\b(?:7|48|2 \* 24) \*[^;\n]*|\b(?:7|2|two|seven) days\b|\b48 hours\b|604_?800_?000|172_?800_?000/g)].map(([found]) => `${name}: ${found}`));
	}
	assert.deepEqual(seen, ["question-pause-store.mjs: 48 * 60 * MINUTE"]);
});

test("issue #1567: a wait begins with the question published and everything the run used settled, over both containers of a run that slept", async () => {
	const { ask, did } = asking();
	const begun = await ask.begin(facts, { used: { turns: 4, tokens: { total: 5 }, usage: null } });
	assert.equal(begun.ok, true);
	assert.deepEqual(begun.closing, { turns: 7, tokens: { total: 15 }, usage: null, question: { id: RECORD.id }, dollars: { settledMicros: 5 } });
	assert.deepEqual(did, ["settle:7"]);
});

test("issue #1567: a sandbox waits for no question but its own: one that was not published, is another run's, was asked again or cannot be read closes it", async () => {
	assert.deepEqual(await asking({ published: { why: "todo" } }).ask.begin(facts), { why: "todo" });
	assert.deepEqual(asking({ published: { why: "todo" } }).did, []);
	for (const read of [{ ok: false }, { ok: true, record: null }, { ok: true, record: { ...RECORD, askedRunId: "other" } }, { ok: true, record: { ...RECORD, generation: 3 } }]) assert.deepEqual(await asking({ read }).ask.begin(facts), { why: "failed" });
	assert.deepEqual(await asking({ record: { ...RECORD, asker: {} } }).ask.begin(facts), { why: "changed" });
	assert.deepEqual([await asking({ read: { ok: false } }).ask.read("x"), await asking({ read: { ok: true, record: null } }).ask.read("x")], [null, undefined], "not read is not gone");
});

test("issue #1567: a claim that was won is handed on whole, and who answered is told only then", async () => {
	const told = [];
	assert.equal(await asking({ over: { claimed: (record) => told.push(record.id) } }).ask.claim(RECORD), claim);
	assert.deepEqual(told, [RECORD.id]);
	const lost = makePauseAsk({ job: {}, runId: RUN, runtime: { wake: async () => null }, publish: null, settle: null, claimed: () => assert.fail("nobody won it") });
	assert.equal(await lost.claim(RECORD), null);
});

test("issue #1567: a council's answer goes on under a dollar cap alone, and the automation is asked before the job's own limits", async () => {
	const council = { ...RECORD, answer: { text: "x", actor: { kind: "council", id: "c1" } } };
	assert.deepEqual(await asking().ask.may(council), { why: "budget" });
	const capped = asking({ over: { capped: () => true } });
	assert.deepEqual(await capped.ask.may(council), { ok: true });
	assert.deepEqual(capped.did, ["mayWake", "mayStart"]);
	const changed = asking({ over: { mayStart: async () => assert.fail("asked although it was changed") } });
	changed.ask = makePauseAsk({ job: {}, runId: RUN, runtime: { mayWake: async () => ({ why: "changed" }) }, publish: null, settle: null, mayStart: () => assert.fail() });
	assert.deepEqual(await changed.ask.may(RECORD), { why: "changed" });
});

test("issue #1567: pi is told how long it waited, what came in, and the answer as data; the answer is settled once, and the council that gave it is told which run went on", async () => {
	const started = [];
	const { ask } = asking({ over: { settled: async (entries) => entries.map((id) => ({ id, flow: "web", key: "way", question: "Which way?", answer: "go left", at: 0 })), moved: async () => ({ commits: 4 }), council: { started: async (x) => started.push(x) } } });
	const told = await ask.tell({ ...RECORD, answer: { text: "go left", actor: { kind: "council", id: "c1" } } }, { waitedMs: 3_600_000 });
	assert.match(told.text, /answered after 60 minutes/);
	assert.match(told.text, /4 commits/);
	assert.match(told.text, /```text\ngo left\n```/);
	assert.equal(told.moved, 4);
	assert.deepEqual(told.settled, [{ key: "way", question: "Which way?", answer: "go left", answered: "1970-01-01" }]);
	assert.deepEqual(started, [{ council: "c1", runId: RUN }]);
	const blind = await asking({ over: { moved: async () => { throw new Error("down"); } } }).ask.tell(RECORD, { waitedMs: 1 });
	assert.deepEqual([blind.settled, blind.moved], [null, null]);
	assert.doesNotMatch(blind.text, /did not move/, "a branch that could not be read is not one that stood still");
});

test("issue #1567: the default branch is asked as a run goes to wait and as it goes on; not read is not the same as not moved", async () => {
	let sha = "a";
	const forges = { github: { reads: async () => ({ request: "r" }), read: { defaultBranchOf: async () => "main", branchTipOf: async () => sha, commitsBetweenOf: async ({ from, to }) => (from === "a" && to === "b" ? 4 : null) } } };
	const look = makeDefaultBranchLook({ forges });
	const job = { kind: "github", repo: "o/r" };
	const then = await look.tip(job);
	assert.deepEqual(then, { branch: "main", sha: "a" });
	assert.equal(await look.moved(job, then), null);
	sha = "b";
	assert.deepEqual(await look.moved(job, then), { commits: 4, sha: "b" });
	assert.equal(await look.moved(job, null), undefined);
	sha = null;
	assert.equal(await look.moved(job, then), undefined);
	assert.equal(await look.tip({ kind: "local" }), null);
});

test("issue #1567: a worker that died while a sandbox waited leaves the run ended on its question, once, and an answer it had taken for a sandbox that never went on is given back", async () => {
	const job = { id: "job", name: "n", data: { flow: "web", awaitInput: true }, opts: {}, attemptsMade: 1, timestamp: 5 };
	const marks = new Map([["q:job", { turns: 3, startedAt: "s", question: { id: RECORD.id, generation: 2 } }]]);
	const did = [];
	const store = { marked: async (q, id) => marks.get(`${q}:${id}`) ?? null, unmark: async (q, id) => void marks.delete(`${q}:${id}`), put: async (_id, view) => void did.push(["put", view.state, view.why]) };
	let record = RECORD;
	let refused = null;
	const recorded = [];
	const end = makeEndLostPause({ store, now: () => 0, questions: { read: async () => ({ ok: true, record }), wake: async (x) => (did.push(["undo", x.undo, x.runId, x.others]), refused ? { refused } : { ok: true }) }, runtime: { reopenLost: async (r) => void did.push(["reopen", r.id]) }, recordRun: (x) => recorded.push(x) });
	assert.equal(await end({ job: { ...job, data: { flow: "web" } }, queue: "q" }), false, "a job that could ask nothing is not looked for");
	assert.equal(await end({ job, queue: "q" }), true);
	assert.deepEqual(did, [["put", "closed", "stopped"]]);
	assert.deepEqual([recorded[0].result, recorded[0].startedAt, recorded[0].job.attemptsMade], [{ turns: 3, question: { id: RECORD.id, generation: 2 }, outcome: "completed" }, "s", 0]);
	assert.equal(await end({ job, queue: "q" }), false, "a second look finds nothing");
	assert.equal(recorded.length, 1);
	const again = (over) => {
		marks.set("q:job", { question: { id: RECORD.id, generation: 2 } });
		did.length = 0;
		record = { ...RECORD, kind: "github", repo: "o/r", flow: "web", key: "way", state: "claimed", ...over };
	};
	const { runIdOf } = await import("../src/recovery-queue.mjs");
	again({ answer: { text: "x", continuation: runIdOf(job), startedAt: 9 } });
	await end({ job, queue: "q" });
	assert.deepEqual(did.slice(0, 2), [["undo", 9, runIdOf(job), true], ["put", "closed", "stopped"]]);
	again({ answer: { text: "x", continuation: runIdOf(job), startedAt: 9 } });
	refused = "question-started";
	await end({ job, queue: "q" });
	assert.deepEqual(did[1], ["reopen", RECORD.id], "it was going on with it, and whether it read it died with the worker: a person is asked again");
	again({ answer: { text: "x", continuation: "fj-question-x-2", startedAt: 9 } });
	await end({ job, queue: "q" });
	assert.equal(did.some(([what]) => what === "undo"), false, "an answer the queued run took is that run's");
});

test("issue #1567: each forge is asked how many commits came in, on its own words; one that does not say, or does not know, is no number, and one that is down is no answer", async () => {
	const from = "a".repeat(40);
	const to = "b".repeat(40);
	for (const [name, { commitsBetweenOf }, repo, path, says, none] of [
		["github", github, "acme/web", "GET /repos/{owner}/{repo}/compare/{basehead}", { data: { total_commits: 4 } }, { data: {} }],
		["forgejo", forgejo, "acme/web", `/repos/acme/web/compare/${from}...${to}`, { total_commits: 4 }, {}],
		["gitlab", gitlab, "acme/sub/web", `/projects/acme%2Fsub%2Fweb/repository/compare?from=${from}&to=${to}`, { commits: [1, 2, 3, 4] }, {}],
		["azure", azure, "Acme Co/web", `/Acme%20Co/_apis/git/repositories/web/diffs/commits?$top=1&baseVersionType=commit&baseVersion=${from}&targetVersionType=commit&targetVersion=${to}&api-version=7.1`, { aheadCount: 4 }, { aheadCount: 0 }],
	]) {
		const seen = [];
		const asked = (answer) => commitsBetweenOf({ repo, from, to, request: async (...args) => {
			seen.push(args);
			if (answer instanceof Error) throw answer;
			return answer;
		} });
		assert.equal(await asked(says), 4, name);
		if (name === "github") assert.deepEqual([seen[0][0], seen[0][1].owner, seen[0][1].repo, seen[0][1].basehead], [path, "acme", "web", `${from}...${to}`]);
		else assert.deepEqual(seen[0].slice(0, 2), ["GET", path], name);
		assert.equal(await asked(none), null, name);
		assert.equal(await asked(Object.assign(new Error("gone"), { status: 404 })), null, name);
		await assert.rejects(asked(Object.assign(new Error("down"), { status: 502 })), /down/, name);
	}
});
