import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { test } from "node:test";
import { FAULT_CAUSES } from "../src/fault-reasons.mjs";
import { HOOK_KINDS, buildNeedsRun, hookRunsView, makeHookRunsPublisher, parseNeedsRun, readHookRuns } from "../src/hook-runs.mjs";
import { NEEDS_COUNCIL_SETTLE_MS, NEEDS_HELD_KEY, NEEDS_HELD_MAX_MS, NEEDS_TOLD_PREFIX, makeNeedsPerson, makeOnNeedsPerson } from "../src/needs-person.mjs";
import { NEEDS_PERSON_EVENTS, askedEventOf, needsPersonOf, todoPlaceOf } from "../src/needs-person-events.mjs";
import { QUESTION_CUES } from "../src/question-contract.mjs";
import { needAddressOf, requestKeyOf } from "../src/request-address.mjs";

// Issue #1326: the operator's script for what waits for a person. Its arguments, the once of each request, and a council that may answer first.

const AT = Date.parse("2026-12-26T10:00:00Z");
const flush = () => new Promise((r) => setImmediate(r));

function script(over = {}) {
	const seen = { runs: [], logs: [], kept: [] };
	const fire = makeOnNeedsPerson({
		command: "/opt/pi/notify.sh", host: "mini", hostEnv: { HOME: "/h" }, realExecutablePath: (p) => p,
		spawnFn: (path, args, opts) => { seen.runs.push({ path, args, opts }); const on = new Map(); queueMicrotask(() => on.get("exit")?.(over.code ?? 0, null)); return { on: (e, f) => on.set(e, f), kill() {} }; },
		log: (e, f) => seen.logs.push([e, f]), publish: (f) => void seen.kept.push(f), ...over,
	});
	return { fire, seen };
}

test("the script receives [id, event, cue, host, priority, project, goals, address, tasks], each in its own place, with no shell and no stdio", async () => {
	const { fire, seen } = script();
	fire({ jobId: "gh-1", event: "question", cue: "decision" });
	fire({ jobId: "gh-2", event: "approval", cue: "change", priority: "blocking", project: "shop", goals: 2, address: "/tasks/github%3Aacme%2Fapi%23131#p-wkc-ask" });
	fire({ jobId: "build3", event: "machine", cue: "away", address: "/fleet/host?name=build3", tasks: 2 });
	await flush();
	assert.deepEqual(seen.runs.map((r) => r.args), [["gh-1", "question", "decision", "mini", "", "", "", "", "", "", ""], ["gh-2", "approval", "change", "mini", "blocking", "", "", "shop", "2", "/tasks/github%3Aacme%2Fapi%23131#p-wkc-ask", ""], ["build3", "machine", "away", "mini", "", "", "", "", "", "/fleet/host?name=build3", "2"]]);
	assert.deepEqual([seen.runs[0].path, seen.runs[0].opts], ["/opt/pi/notify.sh", { stdio: ["ignore", "ignore", "ignore"], env: { HOME: "/h" }, shell: false }]);
	assert.deepEqual(seen.logs[0], ["on_needs_person", { jobId: "gh-1", event: "question", code: 0, detail: "exit" }]);
	assert.deepEqual(seen.kept[1], { jobId: "gh-2", event: "approval", cue: "change", priority: "blocking", detail: "exit", code: 0 });
});

test("no argument ever holds a word an agent wrote: an event, a cue or a priority off its list runs nothing or is left out", async () => {
	const { fire, seen } = script();
	const secret = "Shall I delete the customer table?";
	fire({ jobId: "gh-1", event: "question", cue: secret });
	fire({ jobId: "gh-1", event: secret, cue: "decision" });
	fire({ jobId: "gh-1", event: "question", cue: "decision", priority: secret, question: secret, title: secret, choices: [secret] });
	fire({ jobId: "-rf", event: "question", cue: "decision" });
	for (const address of ["https://evil.example/", "//evil.example", `/parked?q=${secret}`, "/a\nb"]) fire({ jobId: "gh-1", event: "question", cue: "decision", project: secret, goals: secret, tasks: secret, address });
	await flush();
	assert.deepEqual(seen.runs.map((r) => r.args), Array(5).fill(["gh-1", "question", "decision", "mini", "", "", "", "", "", "", ""]));
	assert.equal(JSON.stringify([seen.logs, seen.kept]).includes("customer"), false);
	assert.ok(seen.logs.some(([, f]) => f.detail === "argv-unusable"), "a dash would be read as a flag");
	assert.equal(needsPersonOf({ event: "constructor", cue: "x" }), null);
	// Every fault has its cause as its cue, and every cue of a job's question is one of the script's.
	assert.deepEqual([...NEEDS_PERSON_EVENTS.fault].sort(), Object.keys(FAULT_CAUSES).sort());
	assert.deepEqual([...NEEDS_PERSON_EVENTS.question, "action"].sort(), [...QUESTION_CUES].sort());
	for (const event of Object.keys(NEEDS_PERSON_EVENTS)) for (const cue of NEEDS_PERSON_EVENTS[event]) assert.match(`${event} ${cue}`, /^[a-z-]+ [a-z][a-zA-Z-]*$/);
});

test("a message opens its own request: on its task, in the list by its key, or on the fault's page", () => {
	const item = "github:acme/api#131";
	assert.equal(needAddressOf({ event: "question", cue: "decision", id: "q1", jobId: "gh-1", item }), "/tasks/github%3Aacme%2Fapi%23131#p-wkc-ask");
	assert.equal(needAddressOf({ event: "done", cue: "merged", id: item, jobId: "gh-1", item }), "/tasks/github%3Aacme%2Fapi%23131");
	// A login's sign-in (issue #1756): its steps, on the machine that keeps it.
	assert.equal(needAddressOf({ event: "sign-in", cue: "ends", id: "x", jobId: "claude-team", host: "mini1" }), "/settings/connections/subscriptions/sign-in?host=mini1&connection=claude-team");
	assert.equal(needAddressOf({ event: "sign-in", cue: "ends", id: "x", jobId: "claude-team" }), "/settings/connections/subscriptions");
	assert.equal(needAddressOf({ event: "question", cue: "decision", id: "q1", jobId: "gh-1" }), `/parked?pick=${requestKeyOf("q1")}#need`);
	assert.equal(needAddressOf({ event: "question", cue: "decision", id: "q1", jobId: "gh-1", item: "Shall I?" }), `/parked?pick=${requestKeyOf("q1")}#need`);
	assert.equal(needAddressOf({ event: "fault", cue: "provider", id: "f 1", jobId: "f 1" }), "/parked/fault?id=f%201");
	assert.equal(needAddressOf({ event: "main", cue: "take-out", id: "take-out:x", jobId: "x" }), "/parked");
	assert.match(requestKeyOf("q1"), /^[0-9a-f]{12}$/);
});

test("which event a question is: a yes or no is an approval, a To do is one whoever asked it, a page's is its resident's", () => {
	assert.deepEqual(askedEventOf({ cue: "owner-decision", options: "approve-decline" }), { event: "approval", cue: "approval" });
	assert.deepEqual(askedEventOf({ cue: "decision", options: "choice" }), { event: "question", cue: "decision" });
	assert.deepEqual(askedEventOf({}), { event: "question", cue: "input" });
	assert.deepEqual(askedEventOf({ cue: "action", options: "todo" }), { event: "todo", cue: "action" });
	assert.deepEqual(askedEventOf({ cue: "action", options: "todo", resident: true }), { event: "todo", cue: "action" });
	assert.deepEqual(askedEventOf({ cue: "decision", options: "choice", resident: true }), { event: "resident-question", cue: "page" });
	assert.deepEqual(askedEventOf({ cue: "decision", options: "choice", asker: { flow: "fix", main: "main-shop" } }), { event: "main", cue: "question" });
	assert.deepEqual(askedEventOf({ cue: "action", options: "todo", asker: { flow: "fix", review: true } }), { event: "todo", cue: "action" });
});

test("issue #1743: a To do says how many steps it has and where, in a count and a closed word, and what a step says never leaves", async () => {
	const step = (kind) => ({ do: "Copy the customer table", where: { kind, name: "the vault" }, command: "op read op://customer" });
	const place = (...steps) => todoPlaceOf({ todo: { steps } });
	assert.deepEqual([place(step("computer"), step("computer")), place(step("computer"), step("page")), place(step("place"), "Close it"), place("Close it"), todoPlaceOf(null), todoPlaceOf({ todo: {} })], [{ steps: 2, where: "computer" }, { steps: 2, where: "several" }, { steps: 2, where: "several" }, null, null, null]);
	const { fire, seen } = script();
	const todo = { event: "todo", cue: "action", priority: null };
	fire({ jobId: "gh-1", ...todo, ...place(step("computer"), step("computer")) });
	fire({ jobId: "gh-2", ...todo, priority: "high", steps: 1, where: "the vault" });
	fire({ jobId: "gh-3", ...todo, event: "question", cue: "decision", steps: 1, where: "page" });
	await flush();
	// By their place: what is not known is empty.
	assert.deepEqual(seen.runs.map((r) => r.args), [["gh-1", "todo", "action", "mini", "", "2", "computer", "", "", "", ""], ["gh-2", "todo", "action", "mini", "high", "", "", "", "", "", ""], ["gh-3", "question", "decision", "mini", "", "", "", "", "", "", ""]]);
	assert.equal(JSON.stringify([seen.runs, seen.logs, seen.kept]).includes("customer"), false);
	assert.deepEqual(parseNeedsRun(JSON.stringify(buildNeedsRun(seen.kept[0], 5))).where, "computer");
});

test("a script that cannot run, hangs or ends badly throws nothing and is one line with why", async () => {
	for (const [over, detail] of [[{ realExecutablePath: () => null }, "unresolvable"], [{ spawnFn: () => { throw new Error("EACCES"); } }, "spawn"], [{ code: 3 }, "exit"], [{ log: () => { throw new Error("sink"); } }, "exit"]]) {
		const { fire, seen } = script(over);
		assert.equal(fire({ jobId: "gh-1", event: "question", cue: "input" }), undefined);
		await flush();
		assert.equal(seen.kept[0].detail, detail);
	}
	const kills = [];
	const on = new Map();
	const { fire, seen } = script({ timeoutMs: 5, spawnFn: () => ({ on: (e, f) => on.set(e, f), kill: (sig) => { kills.push(sig ?? "SIGTERM"); on.get("exit")(null, "SIGTERM"); } }) });
	fire({ jobId: "gh-1", event: "question", cue: "input" });
	await new Promise((r) => setTimeout(r, 40));
	assert.deepEqual([kills, seen.kept[0].detail], [["SIGTERM"], "timeout"]);
});

const url = process.env.VALKEY_TEST_URL;
if (!url && process.env.PI_DISPATCH_REQUIRE_WORKER_TESTS === "1") throw new Error("needs-person tests REQUIRE VALKEY_TEST_URL");
const skip = url ? false : "VALKEY_TEST_URL not set; the claim needs real Valkey";
let redis;
const made = [];
let making;
function client() {
	making ??= (async () => { const { makeRedisClient } = await import("../src/connection.mjs"); redis = makeRedisClient(url); redis.on("error", () => {}); return redis; })();
	return making;
}
test.after(async () => {
	if (!redis) return;
	const held = await redis.hgetall(NEEDS_HELD_KEY);
	for (const [field, raw] of Object.entries(held)) if (made.some((id) => raw.includes(id))) await redis.hdel(NEEDS_HELD_KEY, field);
	const { createHash } = await import("node:crypto");
	for (const id of made) for (const event of Object.keys(NEEDS_PERSON_EVENTS)) for (const g of [0, 1, 2]) await redis.del(NEEDS_TOLD_PREFIX + createHash("sha256").update(JSON.stringify([event, id, g])).digest("hex"));
	for (const id of made) await redis.del(HOOK_KINDS.needs.key(id), HOOK_KINDS.failure.key(id));
	await redis.srem(HOOK_KINDS.needs.index, ...made, "x");
	await redis.quit();
});
const idOf = () => { const id = randomBytes(32).toString("hex"); made.push(id); return id; };
const until = async (is) => { for (const end = Date.now() + 5_000; Date.now() < end; await new Promise((r) => setTimeout(r, 5))) if (await is()) return; assert.fail("it did not come"); };

test("a request is said once, whichever of two workers sees it, and again when it is asked anew", { skip }, async () => {
	const said = [];
	const [a, b] = await Promise.all(["a", "b"].map(async (w) => makeNeedsPerson({ redis: await client(), fire: (f) => said.push([w, f.jobId, f.event, f.cue, f.priority]) })));
	const id = idOf();
	const ask = { event: "question", cue: "decision", priority: "high", jobId: "gh-1", id, generation: 1 };
	for (let i = 0; i < 3; i++) { a.tell(ask); b.tell(ask); }
	await until(() => said.length > 0);
	await new Promise((r) => setTimeout(r, 50));
	assert.equal(said.length, 1);
	assert.deepEqual(said[0].slice(1), ["gh-1", "question", "decision", "high"]);
	b.tell({ ...ask, generation: 2 });
	await until(() => said.length === 2);
	// A script that hears nothing because Valkey did not answer is the worse of the two.
	const down = makeNeedsPerson({ redis: { set: async () => { throw new Error("down"); } }, fire: (f) => said.push(["down", f.jobId]) });
	down.tell(ask);
	await until(() => said.length === 3);
});

test("a council that may answer first: nothing at the park, one push when it left the request to its person, none when it was answered", { skip }, async () => {
	let at = AT;
	const world = { council: { state: "voting" }, open: true };
	const said = [];
	const needs = makeNeedsPerson({ redis: await client(), now: () => at, fire: (f) => said.push(f.jobId), council: async () => world.council, open: async () => world.open });
	const second = makeNeedsPerson({ redis: await client(), now: () => at, fire: (f) => said.push(`${f.jobId}-twice`), council: async () => world.council, open: async () => world.open });
	const held = async (id) => Object.values(await redis.hgetall(NEEDS_HELD_KEY)).filter((raw) => raw.includes(id)).length;
	const park = async (jobId) => {
		const id = idOf();
		needs.hold({ event: "question", cue: "decision", priority: null, jobId, id, generation: 1, kind: "question", council: "a".repeat(64) });
		await until(async () => (await held(id)) === 1);
		return id;
	};
	const left = await park("gh-left");
	await needs.look();
	assert.deepEqual(said, [], "it votes");
	world.council = { state: "finished", endedAt: at, settled: null };
	await needs.look();
	assert.deepEqual(said, [], "it has the time to write its answer");
	at += NEEDS_COUNCIL_SETTLE_MS;
	await Promise.all([needs.look(), second.look()]);
	assert.equal(said.length, 1);
	assert.equal(await held(left), 0);
	said.length = 0;
	for (const [over, tells] of [[{ council: { state: "finished", endedAt: at, settled: { at, runId: "r" } } }, 0], [{ open: false }, 0], [{ council: null }, 1], [{ open: null }, null]]) {
		Object.assign(world, { council: { state: "voting" }, open: true }, over);
		const id = await park("gh-x");
		await needs.look();
		assert.deepEqual([said.length, await held(id)], tells === null ? [0, 1] : [tells, 0], JSON.stringify(over));
		said.length = 0;
	}
	// One nobody can say anything of for a day is its person's.
	at += NEEDS_HELD_MAX_MS + 1;
	await needs.look();
	assert.deepEqual(said, ["gh-x"]);
	// Something else's words in the hash say nothing, and go.
	await redis.hset(NEEDS_HELD_KEY, "x", JSON.stringify({ event: "question", cue: "decision", jobId: "gh-f", id: "x", generation: 1, at: 1, kind: "question", council: "b".repeat(64) }));
	await needs.look();
	assert.deepEqual([said, await redis.hexists(NEEDS_HELD_KEY, "x")], [["gh-x"], 0]);
});

test("a worker that stops between the push and taking the request off the list loses no push, and the next look tells nobody twice", { skip }, async () => {
	const valkey = await client(), told = [], id = idOf();
	const deps = { now: () => AT, fire: (f) => told.push(f.jobId), council: async () => null, open: async (r) => (r.id === id ? true : null) };
	const stops = makeNeedsPerson({ ...deps, redis: new Proxy(valkey, { get: (on, key) => (key === "hdel" ? async () => { throw new Error("stopped"); } : typeof on[key] === "function" ? on[key].bind(on) : on[key]) }) });
	const held = async () => Object.values(await redis.hgetall(NEEDS_HELD_KEY)).filter((raw) => raw.includes(id)).length;
	stops.hold({ event: "question", cue: "decision", priority: null, jobId: "gh-stops", id, generation: 1, kind: "question", council: "a".repeat(64) });
	await until(async () => (await held()) === 1);
	await stops.look().catch(() => {});
	assert.deepEqual([told, await held()], [["gh-stops"], 1]);
	await makeNeedsPerson({ ...deps, redis: valkey }).look();
	assert.deepEqual([told, await held()], [["gh-stops"], 0]);
});

test("its history is its own: twenty questions push no failure out, and only the closed words come back", { skip }, async () => {
	const name = `needs-${randomBytes(4).toString("hex")}`;
	made.push(name);
	const valkey = await client();
	const failure = makeHookRunsPublisher({ redis: valkey, name, now: () => AT }), needs = makeHookRunsPublisher({ redis: valkey, name, now: () => AT, kind: "needs" });
	failure.publish({ jobId: "gh-1", outcome: "failed", reason: "worker-error", detail: "exit", code: 0 });
	for (let i = 0; i < 25; i++) needs.publish({ jobId: `gh-${i}`, event: "question", cue: "decision", priority: "high", detail: "exit", code: i === 24 ? 7 : 0, question: "secret words" });
	const read = async (kind) => hookRunsView(await readHookRuns(valkey, { names: [name], kind }), { kind }).hosts.find((h) => h.name === name);
	await until(async () => (await read("needs"))?.runs[0]?.code === 7);
	const got = await read("needs");
	assert.equal(got.runs.length, 20);
	assert.deepEqual(got.runs[0], { v: 1, at: AT, jobId: "gh-24", event: "question", cue: "decision", priority: "high", detail: "exit", code: 7 });
	assert.deepEqual((await read("failure")).runs.map((r) => r.jobId), ["gh-1"]);
	await valkey.del(HOOK_KINDS.failure.key(name)); await valkey.srem(HOOK_KINDS.failure.index, name);
	needs.close(); failure.close();
	const row = buildNeedsRun({ jobId: "gh-1", event: "question", cue: "input", detail: "exit", code: 0 }, AT);
	assert.deepEqual(parseNeedsRun(JSON.stringify(row)), row);
	for (const bad of [{ event: "hello" }, { cue: "Shall I?" }, { v: 2 }, { detail: "x" }, { jobId: "a b" }]) assert.equal(parseNeedsRun(JSON.stringify({ ...row, ...bad })), null, JSON.stringify(bad));
	assert.equal(parseNeedsRun(JSON.stringify({ ...row, priority: "Shall I?" })).priority, null);
});
