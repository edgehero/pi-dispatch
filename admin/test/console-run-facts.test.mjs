import assert from "node:assert/strict";
import { test } from "node:test";
import { parseRunMessages, runMessagesKeyFor } from "@edgehero/pi-dispatch/run-messages";
import { NOW } from "../../launch/fixture-deployment.mjs";
import { publicInboxEntry, readRunMessages, withDeclaredSteps } from "../src/read-model.mjs";
import { lastTookText } from "../src/skill-steps-words.mjs";
import { pagePanels } from "../src/console/pages.mjs";
import { cardText } from "./helpers/card-structure.mjs";
import { SESSIONS, endedData, endedPanels, endedRecord } from "./helpers/run-ended-goldens.mjs";
import { LIVE_WORLDS, SPENT, asked, atWork, inLine, liveData, livePanels, liveProgress, recovering } from "./helpers/run-live-goldens.mjs";

// Issue #1603: what a run's page says that its worker always knew: who sent a message and when pi read it, what the run has spent so
// far, and how long a step took the last time.

const MIN = 60_000;
const ID = "a1b2c3d4e5f60718293a4b5c6d7e8f90";
const factsOf = async (spent, opts = {}) => cardText((await livePanels(atWork({ fleet: { runSpent: async () => spent } }), opts.role ?? "operator"))["p-wrl-facts"]);

test("a run at work says what it has spent so far: against its cap, at least where a price is not known, at list price on a plan", async () => {
	assert.match(await factsOf(SPENT), /Spent \$0\.42 of at most \$5\.00 so far/);
	assert.match(await factsOf({ ...SPENT, atLeast: true }), /Spent at least \$0\.42 of at most \$5\.00 so far/);
	assert.match(await factsOf({ ...SPENT, capMicros: null }), /Spent \$0\.42 so far/);
	assert.match(await factsOf({ ...SPENT, billedMicros: 0, planMicros: 1_840_000, capMicros: null }), /Spent \$1\.84 at list price on a plan so far, nothing billed/);
	assert.match(await factsOf({ ...SPENT, planMicros: 1_840_000 }), /Spent \$0\.42 of at most \$5\.00 so far, and \$1\.84 at list price on a plan/);
	assert.match(await factsOf({ ...SPENT, planMicros: 1_840_000, planAtLeast: true }), /Spent \$0\.42 of at most \$5\.00 so far, and at least \$1\.84 at list price on a plan/);
	assert.match(await factsOf({ ...SPENT, billedMicros: 0, planMicros: 1_840_000, atLeast: true }), /Spent \$1\.84 at list price on a plan so far, and what was billed is not known/);
	assert.match(await factsOf({ ...SPENT, planAtLeast: true }), /Spent \$0\.42 of at most \$5\.00 so far, and calls on a plan at no known price/);
	assert.doesNotMatch(await factsOf({ ...SPENT, atLeast: true, planAtLeast: true }), /on a plan/, "what came before is not known, and may have been on none");
	assert.match(await factsOf({ ...SPENT, credit: true }), /Spent \$0\.42 of at most \$5\.00 so far, of the credit that comes with its login's plan, nothing billed/, "issue #1606: never money billed");
	assert.match(await factsOf({ ...SPENT, credit: true, atLeast: true, capMicros: null }), /Spent at least \$0\.42 so far, of the credit/);
	assert.match(await factsOf({ absent: true }), /Spent not said so far its record has the amount when it ends/, "an older job image says none");
	assert.match(await factsOf({ unreadable: true }), /Spent could not be read now/);
	assert.match(cardText((await livePanels(atWork({ fleet: { runSpent: undefined } })))["p-wrl-facts"]), /Spent said when it ends/, "a console that has no reader of it");
	assert.doesNotMatch(await factsOf(SPENT, { role: "viewer" }), /Spent|\$/);
});

test("what a run has spent is read for an operator alone, for a try that has started, and since that try began", async () => {
	const load = async (world, opts = {}) => {
		const asks = [];
		const { data } = await liveData({ ...world, fleet: { ...world.fleet, runSpent: async (id, o) => { asks.push(o); return SPENT; } } }, opts.role ?? "operator");
		return { asks, data };
	};
	const got = await load(atWork());
	assert.deepEqual([got.asks, got.data.runSpent], [[{ sinceMs: NOW - 14 * MIN }], SPENT]);
	for (const [world, opts] of [[atWork(), { role: "viewer" }], [inLine(null), {}], [asked(), {}]]) {
		const none = await load(world, opts);
		assert.deepEqual([none.asks, none.data.runSpent], [[], undefined]);
	}
});

test("beside a step that is not done stands how long it took last time, for every role; a run that ended says none", async () => {
	for (const role of ["operator", "viewer"]) {
		const said = cardText((await livePanels(LIVE_WORLDS.working(), role))["p-wrl-progress"]);
		assert.match(said, /Change the code.*?about 4 min last time/s, role);
		assert.match(said, /Open the pull request.*?about 9 s last time/s);
		assert.doesNotMatch(said, /about 1 min last time|about 3 min last time/, "the steps that are done");
	}
	const steps = { v: 1, startedAt: 5, skillSteps: liveProgress().skillSteps, lastTook: [1000, null, 2000, null, null] };
	const { stepsLastTook: _took, skillSteps: _steps, ...plain } = liveProgress();
	const snapshot = { ...plain, startedAt: 5 };
	assert.deepEqual(withDeclaredSteps(snapshot, JSON.stringify(steps)).stepsLastTook, [1000, null, 2000, null, null]);
	assert.ok(!Object.hasOwn(withDeclaredSteps(snapshot, JSON.stringify({ ...steps, lastTook: undefined })), "stepsLastTook"));
	assert.ok(!Object.hasOwn(withDeclaredSteps(snapshot, JSON.stringify({ ...steps, lastTook: [1000] })), "stepsLastTook"), "times of other steps are none");
	assert.deepEqual([0, 499, 9_000, 59_400, 59_600, 240_000, 3_600_000, 4_200_000, 5_700_000, 7_199_000, -1, null, 1.5].map(lastTookText), ["under a second last time", "under a second last time", "about 9 s last time", "about 59 s last time", "about 1 min last time", "about 4 min last time", "about 1 h last time", "about 1 h 10 min last time", "about 1 h 35 min last time", "about 2 h last time", null, null, null]);
});

test("a message in a running job's inbox names who sent it and when pi read it, to an operator alone", async () => {
	const panels = await livePanels(LIVE_WORLDS.working());
	assert.match(cardText(panels["p-inbox"]), /console, 57 B, sent .* by ops.*delivered.*pi read it/s);
	const asks = [];
	const world = () => atWork({ fleet: { inbox: async (id, o) => { asks.push(o); return { found: true, steer: true, state: "active", open: true, entries: [publicInboxEntry({ id: ID, mode: "steer", source: "console", state: "delivered", at: NOW - 70_000, bytes: 57, author: { kind: "operator", by: "ops" }, readAt: NOW - 52_000 }, o)] }; } } });
	const viewer = await livePanels(world(), "viewer");
	assert.doesNotMatch(cardText(viewer["p-inbox"]), /ops|pi read it/);
	await endedData({ ...world(), chat: true });
	await livePanels(world());
	assert.deepEqual(asks.map((o) => o.operator), [false, false, true], "a viewer's load, the Assistant's, an operator's");
	// A record an older worker wrote: said to be not recorded, never left out.
	const older = atWork({ fleet: { inbox: async () => ({ found: true, steer: true, state: "active", open: true, entries: [{ id: ID, mode: "steer", source: "panel", state: "delivered", at: NOW - 70_000, bytes: 57, author: null, readAt: null }] }) } });
	assert.match(cardText((await livePanels(older))["p-inbox"]), /by whom was not recorded.*when pi read it was not recorded/s);
});

test("one inbox row is rebuilt by name: no text and no name rides along unless an operator asks, and a forged author is none", () => {
	const row = { id: ID, mode: "steer", source: "forge", state: "delivered", at: 5, bytes: 3, readAt: 9, author: { kind: "forge", id: 583231, association: "MEMBER", login: "sam" }, text: "secret words" };
	assert.deepEqual(publicInboxEntry(row), { id: ID, mode: "steer", source: "forge", state: "delivered", at: 5, bytes: 3 });
	assert.deepEqual(publicInboxEntry(row, { operator: true }), { id: ID, mode: "steer", source: "forge", state: "delivered", at: 5, bytes: 3, author: { kind: "forge", id: 583231, association: "MEMBER" }, readAt: 9 });
	assert.equal(publicInboxEntry({ ...row, author: { kind: "operator", by: "<b>x</b>" } }, { operator: true }).author, null);
	assert.equal(publicInboxEntry({ ...row, state: "written" }, { operator: true }).readAt, null, "only a read message has a time it was read");
});

const KEPT = [
	{ id: ID, author: { kind: "operator", by: "ops" }, mode: "steer", source: "console", state: "delivered", at: NOW - 60 * MIN, bytes: 57, readAt: NOW - 59 * MIN },
	{ id: "b".repeat(32), author: { kind: "forge", id: 583231, association: "MEMBER" }, mode: "followUp", source: "forge", state: "late", at: NOW - 50 * MIN, bytes: 118 },
];
const steered = (over = {}) => endedRecord({ steered: { delivered: 1, late: 1, withdrawn: 0 }, ...over });
const inboxOfEnded = async (world, role = "operator") => cardText((await endedPanels({ role, record: steered(), ...world }))["p-inbox"]);

test("an ended run keeps who sent its messages and when pi read each, for as long as it is listed: an operator's alone, no form, no withdraw", async () => {
	const fleet = (messages) => ({ fleet: { runMessages: async () => messages, inbox: async () => ({ found: false }) } });
	const panels = await endedPanels({ record: steered(), ...fleet({ messages: KEPT }) });
	const said = cardText(panels["p-inbox"]);
	assert.match(said, /Messages it got.*by ops.*delivered.*pi read it.*by user 583231 of its forge \(MEMBER\).*late.*Late: the run ended before the message arrived/s);
	assert.doesNotMatch(panels["p-inbox"], /data-action|<form/);
	assert.match(await inboxOfEnded(fleet({ absent: true })), /2 messages\. Who sent each and when pi read them was not recorded\./, "an older worker kept none");
	assert.match(await inboxOfEnded(fleet({ unreachable: "x" })), /Who sent them could not be read this time/);
	assert.equal(await inboxOfEnded(fleet({ messages: KEPT }), "viewer"), "");
	const reads = [];
	const count = { fleet: { runMessages: async (...a) => { reads.push(a[0]); return { messages: KEPT }; }, inbox: async () => ({ found: false }) } };
	await endedData({ ...count, record: steered(), role: "viewer" });
	await endedData({ ...count, record: steered(), chat: true });
	await endedData({ ...count, record: steered({ steered: { delivered: 0, late: 0, withdrawn: 0 } }) });
	assert.deepEqual(reads, [], "never for a viewer or the Assistant, and not for a run that got none");
	// A run that goes on as a recovery ends there: its first try shows the inbox, not a list that is not written yet.
	assert.doesNotMatch(cardText((await livePanels(recovering({ fleet: { runMessages: async () => ({ continues: true }) } })))["p-inbox"]), /Messages it got/);
});

test("the kept messages are read by the run's id, rebuilt by the worker's rule, and a read that fails says so", async () => {
	const keys = [];
	const redis = (value) => ({ get: async (key) => { keys.push(key); if (value instanceof Error) throw value; return value; } });
	const raw = JSON.stringify({ v: 1, messages: KEPT.map((m) => ({ ...m, text: "secret words" })) });
	const got = await readRunMessages(redis(raw), "gh-1");
	assert.deepEqual(got, parseRunMessages(raw));
	assert.ok(!JSON.stringify(got).includes("secret words"));
	assert.deepEqual(keys, [runMessagesKeyFor("gh-1")]);
	assert.deepEqual(await readRunMessages(redis(null), "gh-1"), { absent: true });
	assert.ok((await readRunMessages(redis("{"), "gh-1")).invalid);
	assert.ok((await readRunMessages(redis(new Error("ECONNREFUSED")), "gh-1")).unreachable);
	const awake = setTimeout(() => {}, 5_000);
	assert.ok((await readRunMessages({ get: () => new Promise(() => {}) }, "gh-1", { timeoutMs: 20 })).unreachable);
	clearTimeout(awake);
	assert.ok((await readRunMessages(redis(raw), "../x y")).invalid);
});

test("a panel drawn for a viewer names nobody, whatever its data holds", async () => {
	const drawn = async ({ query, data }, role) => cardText(Object.fromEntries((await pagePanels("run", { session: SESSIONS[role], query, data, readOnly: false })).map((p) => [p.id, p.html]))["p-inbox"]);
	const running = await liveData(LIVE_WORLDS.working()), ended = await endedData({ record: steered(), fleet: { runMessages: async () => ({ messages: KEPT }), inbox: async () => ({ found: false }) } });
	assert.match(await drawn(running, "operator"), /by ops/);
	assert.match(await drawn(ended, "operator"), /by ops/);
	for (const loaded of [running, ended]) assert.doesNotMatch(await drawn(loaded, "viewer"), /by ops|583231|pi read it|when pi read|Messages it got/);
});

test("a run that goes on as a recovery says nothing of who sent its messages, since its last try writes that", async () => {
	assert.doesNotMatch(await inboxOfEnded({ fleet: { runMessages: async () => ({ continues: true }), inbox: async () => ({ found: false }) } }), /Messages it got|Who sent/);
});
