/**
 * Issue #1241: what bounds a council that decides, and what a person does to it afterwards. The two reviews of its first half found that it went on after ten misses,
 * that a run could ask, be answered and ask again all day under new names, that an older copy of its switch decided again, and that a person's later no was
 * not heard. Each of those is here as it was found, and what stands against it.
 */
import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { removeQueuedJob, requestCancel } from "../src/cancel-state.mjs";
import { makeProcessor } from "../src/index.mjs";
import { makeInFlight, parseScopedLimits } from "../src/scoped-limits.mjs";
import { parseConnection } from "../src/connection.mjs";
import { makeQueue, enqueueForgeJob } from "../src/queue.mjs";
import { randomUUID } from "node:crypto";
import { Worker } from "bullmq";
import { councilBar, COUNCIL_NEVER, COUNCIL_SETTLES, COUNCIL_UNASKED } from "../src/council-count.mjs";
import { commentTriggerOf, councilNoWords, councilRepliers, councilOf, councilReplyWay, councilWritesKey, COUNCIL_WRITES_KEPT, makeCouncilSwitches, uncappedTriggers } from "../src/council-decide.mjs";
import { councilRequestOf, standsOnPerson } from "../src/council-request.mjs";
import { closeIfRestored, makeCouncilSeen, markCouncilsRestored } from "../src/council-restored.mjs";
import { makeCouncilStop } from "../src/council-overrule.mjs";
import { questionKeys } from "../src/question-record.mjs";
import { makeQuestionRuntime } from "../src/question-runtime.mjs";
import { COUNCIL_GIVEN_BACK_COMMENT } from "../src/comment-tables.mjs";
import { entriesAsWritten, parseTriggersDocument, TRIGGERS_FILE_VERSION } from "../src/triggers.mjs";
import { reloadTriggers } from "../../receiver/src/config.mjs";
import { filter } from "../../receiver/src/filter.mjs";
import { COUNCIL_LATE_COMMENT } from "../src/comment-tables.mjs";
import { askOf, councilSettledComment } from "../src/council-settle.mjs";
import { readCouncilStatus } from "../src/council-status.mjs";
import { isOwnComment } from "../src/own-comments.mjs";
import { agreeOn, closeCouncils, connectCouncils, decideWorld, proofOf } from "./helpers/council-decide-world.mjs";
import { approval, hex, NOW, question, settingsOf } from "./helpers/council-world.mjs";
import { tempDir } from "./helpers/temp-dir.mjs";

const url = process.env.VALKEY_TEST_URL;
if (!url && process.env.PI_DISPATCH_REQUIRE_WORKER_TESTS === "1") throw new Error("council-limits tests REQUIRE VALKEY_TEST_URL");
const skip = url ? false : "VALKEY_TEST_URL not set; a settle needs a real Valkey";
let redis;
test.before(async () => { if (!skip) redis = await connectCouncils(url); });
test.after(closeCouncils);
const KINDS = ["approval", "question"];
const misses = async (w) => (await w.held()).proof.filter((row) => !row.agreed).length;

/** One more request of the same world, on an item of its own, as another run of the project asks it. */
let more = 0;
async function nextItem(w) {
	const number = 1000 + ++more;
	const got = await w.questions.publish({ kind: "github", repo: w.repo, target: { type: "issue", number }, flow: "triage", key: "limits", cue: "decision", options: "choice", choices: [{ key: "per-key", label: "Per API key" }, { key: "per-account", label: "Per account" }], mode: "fresh", runId: `gh-more-${number}`, at: w.clock.at - 5000, text: "Per API key, or per account?", triggerIndex: 2, configDigest: hex("trigger"), continueJob: { kind: "github", repo: w.repo, target: { type: "issue", number }, flow: "triage", trigger: { deliveryId: "d", sender: { id: 7 } } }, queue: "pi-jobs" });
	assert.equal(got.ok, true, JSON.stringify(got));
	w.id = got.record.id;
	w.generation = 1;
	w.person = () => w.questions.answer({ id: w.id, generation: 1, decisionId: `person-${number}`, actor: { kind: "operator", id: "ops" }, choice: "per-account", text: "Chosen", continuation: `gh-q-${number}` });
}

test("ten straight misses: the second one among the newest ten closes the switch in its own write, the page and the settle judge the same list, and only a person opens it", { skip }, async () => {
	const w = await decideWorld("question");
	const seen = [];
	for (let i = 0; i < 10; i++) {
		// The council decides, but a worker of an older release is in the fleet, so each request comes to its person, who chooses otherwise.
		w.hosts = [{ name: "old", jobDataVersion: 21 }];
		if (i > 0) { w.clock.at += 60_000; await nextItem(w); }
		await w.decide();
		assert.equal((await w.person()).ok, true);
		await w.runtime.decided({ kind: "question", id: w.id });
		const { records } = await w.store.list("api", { limit: 200 });
		const held = await w.held();
		seen.push([held.on, councilBar(records, councilOf(w.entry()), held).agreed]);
	}
	assert.deepEqual(seen.slice(0, 3), [[true, 9], [false, 8], [false, 7]], "on at nine of ten, off at eight, and the page reads the same");
	assert.equal(seen.at(-1)[1], 0);
	assert.equal((await w.held()).ended.why, "bar");
	// The fleet is whole again, and it settles nothing: not now, and not for the asking.
	w.hosts = [{ name: "a", jobDataVersion: 28 }];
	await nextItem(w);
	assert.equal((await w.decide()).collected.mode, "shadow");
	assert.equal(await w.by(), null);
	assert.equal((await w.open((await w.store.list("api", { limit: 200 })).records)).refused, "below-bar", "a Confirm judges that list too, with what the switch kept");
	await w.runtime.tick();
	assert.deepEqual(w.audit.filter((row) => row.action === "council-back-to-shadow").map((row) => row.why), ["bar"]);
	assert.deepEqual(w.feed.filter(([event]) => event === "switched"), [["switched", { project: "api", switch: "off", reason: "bar" }]]);
	// What `pi-dispatch status` and doctor say of it: that it is in shadow, why, and how much of the day is left.
	assert.deepEqual(await readCouncilStatus({ redis, projects: w.projects, now: () => w.clock.at, prefix: w.prefix }), [{ project: "api", now: "shadow", why: "off", lately: 0, of: 10 }]);
});

test("a miss that the switch never heard of still counts at the settle, off the records themselves", { skip }, async () => {
	const w = await decideWorld("question");
	for (const i of [1, 2]) {
		w.hosts = null;
		await w.decide();
		await w.person();
		// The note on the record alone, as a worker that died between its two writes leaves it.
		await w.store.update(w.council, (record) => ({ record: { ...record, person: { choice: "per-account", by: "person", at: w.clock.at, ended: null, agreed: false } } }));
		w.clock.at += 60_000;
		await nextItem(w);
		assert.equal((await w.held()).on, true, String(i));
	}
	w.hosts = [{ name: "a", jobDataVersion: 28 }];
	assert.equal((await w.decide()).collected.mode, "shadow");
	assert.equal(await w.by(), null);
	// And where it fell below between the votes and the settle, the settle finds it.
	const late = await decideWorld("question");
	late.afterCount = async () => { for (const id of ["r1", "r2"]) await redis.eval("redis.call('SET', KEYS[1], ARGV[1]); redis.call('ZADD', KEYS[2], ARGV[2], ARGV[3]) return 1", 2, `${late.prefix}r:${hex(id)}x`, `${late.prefix}none`, "x", 1, "x"); await late.miss("m1"); await late.miss("m2"); };
	assert.equal((await late.decide()).collected.why, "kept-switch");
});

test("a request a council may never settle proves nothing: roadmap moves, resume-mode questions, pull requests, Azure items and runs no person started; nor one looked at under other rules", () => {
	const of = (kind, over, job = {}) => councilRequestOf(kind, kind === "approval" ? approval({ ...over, resumeJob: { ...approval().resumeJob, ...job } }) : question({ continueJob: { kind: "github", ...job }, ...over })).settles;
	assert.deepEqual([of("question", {}), of("approval", {})], [true, true]);
	for (const [what, kind, over, job] of [
		["asked in resume mode", "question", { mode: "resume" }], ["a gate nothing here enforces", "approval", { action: "deploy:staging" }], ["on a pull request", "question", { target: { type: "pull_request", number: 7 } }], ["a raise on a pull request", "approval", { target: { type: "pull_request", number: 7 } }],
		["an Azure DevOps work item", "question", { kind: "azure", repo: "acme/api", azure: { project: "acme", repository: "api" } }], ["started by the roadmap's drive", "question", {}, { startedBy: "roadmap-drive", roadmapDrive: { project: "api", roadmap: "a".repeat(16) } }], ["a raise of a run drive started", "approval", {}, { startedBy: "roadmap-drive" }],
		["another agent's follow-up work", "question", {}, { parentJobId: "gh-1", chainDepth: 1 }], ["a clock's", "question", {}, { cron: true }], ["a log's", "question", {}, { watch: {} }], ["a workflow's", "question", {}, { workflowStep: {} }],
	]) assert.equal(of(kind, over, job), false, what);
	assert.deepEqual([standsOnPerson(undefined), standsOnPerson(null), standsOnPerson({})], [false, false, true]);
	// A follow-up stands on what its first run stood on, and one that does not say what that was stands on nobody.
	assert.deepEqual([{}, { cause: "checks" }, { byPerson: "yes" }, { byPerson: true }].map((followUp) => of("question", {}, { followUp })), [false, false, false, true]);
	// Nor does a run whose event a bot sent, whatever that account may write.
	assert.deepEqual([{ id: 7 }, { id: 7, bot: true }].map((sender) => of("approval", {}, { trigger: { sender } })), [true, false]);
	// Ten such records open nothing, nor do ten from before each member was asked what a request is.
	const project = { id: "api", members: ["github:acme/api"], council: settingsOf({ mode: "decide" }) };
	for (const over of [{ settles: false }, { look: false }, { settles: undefined }, { setup: hex("rules of another release") }]) assert.equal(councilBar(proofOf(project).map((row) => ({ ...row, ...over })), councilOf(project)).requests, 0, JSON.stringify(over));
	// One repository more or less, or a project made anew under the old name, is another council.
	for (const members of [["github:acme/api", "github:acme/billing"], [], ["github:acme/other"]]) assert.equal(councilBar(proofOf(project), councilOf({ ...project, members })).requests, 0, JSON.stringify(members));
	assert.equal(councilBar(proofOf(project), councilOf({ ...project, members: ["github:Acme/API"] })).met, true, "its spelling is none");
	assert.throws(() => councilOf({ council: project.council }), TypeError, "a council with no repositories named is no council's record");
});

test("ask, settle, ask: the same words under another key are a person's, and other words are too after three on the item, whatever the council costs", { skip }, async () => {
	const w = await decideWorld("question");
	await w.decide();
	assert.equal(await w.by(), "council");
	// The question's own words, in other dress: another key, case, marks, digits, spaces and letters nobody sees.
	for (const [i, text] of [null, "PER API KEY - or per account?!", "Per​ API key, or per account 2?", "per  api key OR... per account"].entries()) {
		w.clock.at += 60_000;
		await w.askAgain({ key: `limits-${i + 2}`, text });
		const { collected } = await w.decide();
		assert.deepEqual([await w.by(), collected.why], [null, "kept-before"], String(text));
		await w.questions.answer({ id: w.id, generation: w.generation, decisionId: `p-${i}`, actor: { kind: "operator", id: "ops" }, choice: "per-key", text: "", continuation: `gh-c-${i}` });
	}
	assert.equal(w.runs.size, 1);
	for (const cost of [0.05, 0.004]) {
		const loop = await decideWorld("question");
		let settled = 0;
		const words = ["alpha", "beta", "gamma", "delta", "epsilon", "zeta", "eta", "theta"];
		for (const [i, word] of words.entries()) {
			const { collected } = await loop.decide({ usage: { costUsd: cost } }, agreeOn("question"));
			if ((await loop.by()) !== "council") { assert.equal(collected.why, "kept-item-full"); break; }
			settled++;
			loop.clock.at += 60_000;
			await loop.askAgain({ key: `limits-${i}`, text: `Per API key for ${word}, or per account?` });
		}
		assert.deepEqual([settled, loop.runs.size], [COUNCIL_SETTLES.item, 3], `at $${cost} a council`);
	}
	assert.equal(COUNCIL_SETTLES.item, 3);
});

test("one question asked again and again in shadow, each time answered as the council would have, shows one thing and opens no switch", { skip }, async () => {
	const w = await decideWorld("question", { settings: settingsOf({ mode: "shadow" }), switched: false });
	const asks = new Set();
	for (let round = 0; round < 4; round++) {
		await w.decide();
		const record = await w.record();
		assert.deepEqual([record.outcomes, record.settles, record.look], [["would-settle"], true, true]);
		asks.add(record.ask);
		// The person chooses the same, and the run that goes on asks the same thing again, in other dress.
		await w.questions.answer({ id: w.id, generation: w.generation, decisionId: `same-${round}`, actor: { kind: "operator", id: "ops" }, choice: "per-key", text: "", continuation: `gh-s-${round}` });
		await w.runtime.decided({ kind: "question", id: w.id });
		w.clock.at += 60_000;
		await w.askAgain({ key: `limits-${round}`, text: ["PER API KEY - or per account?!", "Per API key, or per account 2?", "per  api key OR... per account"][round] ?? null });
	}
	const { records } = await w.store.list("api", { limit: 200 });
	assert.deepEqual([records.length, asks.size, [...asks][0].length, records.every((r) => r.person?.agreed === true)], [4, 1, 64, true]);
	assert.deepEqual(councilBar(records, councilOf(w.entry())), { requests: 1, agreed: 1, met: false });
	// So does the switch count it: the same question, left to its person twice and answered otherwise twice, is one miss of ten and not two.
	const on = await decideWorld("question");
	on.answerWaits = true;
	for (let round = 0; round < 2; round++) {
		assert.equal((await on.decide()).collected.why, "kept-waits");
		await on.questions.answer({ id: on.id, generation: on.generation, decisionId: `other-${round}`, actor: { kind: "operator", id: "ops" }, choice: "per-account", text: "", continuation: `gh-o-${round}` });
		await on.runtime.decided({ kind: "question", id: on.id });
		on.clock.at += 60_000;
		if (round === 0) await on.askAgain({ key: "limits-again" });
	}
	const held = await on.held();
	assert.deepEqual([held.on, held.proof.filter((row) => !row.agreed).map((row) => row.ask)], [true, [(await on.record()).ask]]);
});

const pairs = (list) => Array.from({ length: list.length / 2 }, (_, i) => [list[i * 2], list[i * 2 + 1]]);

test("raises and questions share an item's three, a project has ten in any 24 hours by Valkey's own clock, and twenty at once take no more than there is room for", { skip }, async () => {
	const w = await decideWorld("question");
	const take = (over) => w.store.takeSettle({ id: hex(JSON.stringify(over)), project: "api", item: "github:acme/api#1", asks: [over?.ask ?? "x"], ...over });
	assert.deepEqual([await take({ ask: "a" }), await take({ ask: "b" }), await take({ ask: "a" }), await take({ ask: "c", item: "github:Acme/API#1" }), await take({ ask: "d" })], ["ok", "ok", "before", "ok", "item-full"], "an item by any spelling");
	const got = await Promise.all(Array.from({ length: 20 }, (_, i) => take({ ask: `many ${i}`, item: `github:acme/api#${i + 10}` })));
	assert.equal(got.filter((one) => one === "ok").length, COUNCIL_SETTLES.project - 3);
	assert.ok(got.every((one) => ["ok", "day-full"].includes(one)));
	assert.equal(await take({ ask: "z", item: "github:acme/api#99", project: "web" }), "ok", "another project has its own");
	// No host's clock moves that: not a day ahead, not past midnight, not a month behind. Only Valkey's own does.
	for (const ahead of [86_400_000, 8 * 3_600_000, -30 * 86_400_000]) { w.clock.at += ahead; assert.deepEqual([await take({ ask: `day ${ahead}`, item: "github:acme/api#97" }), await take({ ask: "f" })], ["day-full", "item-full"], String(ahead)); }
	const age = async (key, ms) => { for (const [member, score] of pairs(await redis.zrange(`${w.prefix}${key}`, 0, -1, "WITHSCORES"))) await redis.zadd(`${w.prefix}${key}`, Number(score) - ms, member); };
	await age("settled:p:api", 86_400_000 - 60_000);
	assert.deepEqual([await take({ ask: "e", item: "github:acme/api#98" }), await w.store.settledLately("api")], ["day-full", 10], "a minute short of 24 hours");
	await age("settled:p:api", 60_000);
	assert.deepEqual([await w.store.settledLately("api"), await take({ ask: "e", item: "github:acme/api#98" }), await take({ ask: "f" }), await w.store.settledLately("api")], [0, "ok", "item-full", 1], "room again; the item's three stand for 35 days");
	const item = (await redis.keys(`${w.prefix}settled:i:*`)).map((key) => key.slice(w.prefix.length));
	for (const key of item) await age(key, 35 * 86_400_000);
	assert.equal(await take({ ask: "g" }), "ok");
	// Through a settle: the day's ten are gone, and the request is its person's with that word on its record.
	const full = await decideWorld("approval");
	assert.equal(await full.store.settledLately("api"), 0);
	for (let i = 0; i < 10; i++) await full.store.takeSettle({ id: hex(`f${i}`), project: "api", item: `github:acme/x#${i}`, asks: [`f${i}`] });
	assert.equal((await full.decide()).collected.why, "kept-day-full");
	assert.equal(await full.store.settledLately("api"), 10);
	assert.equal(await full.by(), null);
});

test("what an ask is: a raise by its item and gate, a question by its item, flow and letters", () => {
	const view = { kind: "question", id: "x", item: "github:Acme/API#131", flow: "triage", ask: "Per API key, or per account?" };
	const same = (over) => askOf({ ...view, ...over }) === askOf(view);
	assert.deepEqual([same({ id: "y" }), same({ item: "github:acme/api#131" }), same({ ask: "per api key or per account 3" }), same({ ask: "Per account?" }), same({ flow: "fix" }), same({ item: "github:acme/api#132" })], [true, true, true, false, false, false]);
	const raise = { kind: "approval", item: "github:Acme/API#131", gate: "budget-raise", ask: "I need $3" };
	assert.equal(askOf(raise), askOf({ ...raise, item: "github:acme/api#131", ask: "I need another $5 for the docs" }));
});

test("no run goes on at no dollar cap: the switch does not open where one could, and the settle asks the run's own again", { skip }, async () => {
	const w = await decideWorld("question");
	w.capped = false;
	const { collected } = await w.decide();
	assert.deepEqual([collected.why, await w.by(), w.cappedAsked.flow], ["kept-uncapped", null, "triage"]);
	const raise = await decideWorld("approval");
	raise.capped = false;
	await raise.decide();
	assert.equal(await raise.by(), "council", "a raise is one");
	const none = await decideWorld("question", { switched: false });
	for (const uncapped of [[2], null]) assert.deepEqual(await none.open(undefined, { uncapped }), { refused: "uncapped", triggers: uncapped });
	const run = (over) => ({ on: { type: "label" }, run: { kind: "github", awaitInput: true, ...over } });
	const file = [run(), run({ maxCostUsd: "2.00" }), run({ resume: true }), run({ council: false }), run({ awaitInput: undefined })];
	assert.deepEqual([uncappedTriggers(file, { capUsd: null }), uncappedTriggers(file, { capUsd: "5.00" })], [[0], []]);
});

test("an older copy of the switch, put back after two misses closed it, is found for one and closed", { skip }, async () => {
	const w = await decideWorld("question");
	const older = await redis.get(w.switches.key("api"));
	await w.miss("m1");
	await w.miss("m2");
	assert.equal((await w.held()).on, false);
	await redis.set(w.switches.key("api"), older);
	assert.equal((await w.decide()).collected.mode, "shadow", "before any sweep came by");
	assert.equal(await w.by(), null);
	await w.runtime.tick();
	assert.deepEqual([(await w.held()).on, (await w.held()).ended.why], [false, "restored"]);
	// Between the read and the write of a change: the very bytes it read are there again, and their number is not the last one given.
	const raced = await decideWorld("question");
	const copy = await redis.get(raced.switches.key("api"));
	let before = async () => { await raced.miss("m1"); await redis.set(raced.switches.key("api"), copy); };
	const through = new Proxy(redis, { get: (target, name) => (name !== "eval" ? (typeof target[name] === "function" ? target[name].bind(target) : target[name]) : async (script, ...rest) => {
		if (script.startsWith("if (redis.call('GET'") && before !== null) { const once = before; before = null; await once(); }
		return target.eval(script, ...rest);
	}) });
	const mine = makeCouncilSwitches({ redis: through, now: () => raced.clock.at, prefix: raced.prefix });
	const { setup, mandate } = councilOf(raced.entry());
	assert.deepEqual([(await mine.count({ project: "api", id: hex("m2"), at: NOW, agreed: false, setup, mandate })).changed, (await raced.held()).older], [false, true], "nothing is built on it");
	// And in the moment before the write.
	const late = await decideWorld("question");
	late.beforeRead = async () => { const was = await redis.get(late.switches.key("api")); await late.miss("m1"); await late.miss("m2"); await redis.set(late.switches.key("api"), was); };
	assert.equal((await late.decide()).collected.why, "kept-switch");
});

test("Valkey's data went back: every switch closes, the day counts as spent, and a host that cannot say what it saw settles nothing", { skip }, async () => {
	const w = await decideWorld("question");
	await w.runtime.tick();
	assert.deepEqual(await w.switches.writes(), [w.saw], "one write of a switch, seen");
	const told = await decideWorld("question");
	await told.decide();
	const [settle, ...before] = await told.switches.writes();
	assert.deepEqual([await told.by(), before.length, told.saw], ["council", 1, settle], "and so is a settle, at once: an older copy would not know of it");
	// The host saw a write that Valkey knows nothing of.
	const lost = "0".repeat(24);
	w.saw = lost;
	assert.equal((await w.decide()).collected.why, "kept-restored");
	assert.deepEqual([await w.by(), (await w.held()).on, (await w.held()).ended.why, (await w.switches.writes()).slice(0, 2)], [null, false, "restored", [w.saw, lost]]);
	assert.equal(await w.store.takeSettle({ id: hex("z"), project: "web", item: "github:acme/web#1", asks: ["z"] }), "day-full", "in every project");
	await w.runtime.tick();
	assert.deepEqual(w.audit.filter((row) => row.action === "council-back-to-shadow").map((row) => row.why), ["restored"]);
	const blind = await decideWorld("question");
	blind.saw = new Error("EIO");
	assert.equal((await blind.decide()).collected.why, "kept-restored");
	assert.equal(await blind.by(), null);
	assert.equal((await blind.held()).on, true, "nothing is closed on a doubt, and nothing settled");
	// The file itself: none, a count, a restore's mark, and one nobody can read.
	const logsDir = tempDir("pd-council-seen-");
	const seen = makeCouncilSeen({ logsDir });
	assert.equal(seen.read(), null);
	const id = (n) => String(n).padStart(24, "0");
	seen.write(id(7));
	assert.equal(makeCouncilSeen({ logsDir }).read(), id(7));
	// A settle of the same moment, here or on another worker of this host, writes both while this one looks: that is no restore, and its id stays the newer.
	const quiet = { store: { spendDay: async () => assert.fail("nor is the day spent") }, seen, log: () => {} };
	const held = (ids, act = () => {}) => ({ writes: async () => { await null; act(); return ids; }, endAll: async () => assert.fail("nothing went back") });
	assert.equal(await closeIfRestored({ switches: held([id(7), id(6)], () => seen.write(id(8))), ...quiet }), false);
	assert.equal(seen.read(), id(8));
	assert.equal(await closeIfRestored({ switches: held([id(9), id(8), id(7)]), ...quiet }), false);
	assert.equal(seen.read(), id(9), "the newest it finds is the last it saw");
	assert.equal(await closeIfRestored({ switches: held([id(11), id(9)], () => seen.write(id(12))), ...quiet }), false);
	assert.equal(seen.read(), id(12), "another worker saw a newer one meanwhile");
	markCouncilsRestored({ logsDir });
	seen.write(id(10));
	assert.equal(seen.read(), "restored", "nothing but closing every switch takes the mark away");
	const after = await decideWorld("question");
	assert.equal(await closeIfRestored({ switches: after.switches, store: after.store, seen, log: () => {} }), true, "`pi-dispatch restore` left its mark");
	assert.deepEqual([(await after.held()).ended.why, seen.read()], ["restored", (await after.switches.writes())[0]]);
	assert.ok(!(await after.switches.writes()).includes("restored"));
	// A host where no council ever wrote anything leaves no file.
	const empty = makeCouncilSeen({ logsDir: tempDir("pd-council-none-") });
	assert.equal(await closeIfRestored({ switches: held([]), ...quiet, seen: empty }), false);
	assert.equal(empty.read(), null);
	mkdirSync(join(logsDir, "councils"), { recursive: true });
	for (const text of ["{", "{}", `{"n":7}`, `{"id":"x"}`]) { writeFileSync(join(logsDir, "councils", "seen.json"), text); assert.throws(() => seen.read(), undefined, text); }
});

test("a host that was away finds a restore done by hand, however much was written since; the others close nothing twice, and an absence longer than the ids kept counts as one", { skip }, async () => {
	const w = await decideWorld("question");
	const host = () => { let saw = null; return { read: () => saw, write: (id) => { saw = id; }, over: (id) => { saw = id; } }; };
	const look = (seen) => closeIfRestored({ switches: w.switches, store: w.store, seen, log: () => {} });
	const [a, b, c] = [host(), host(), host()];
	const write = async (n) => { for (let i = 0; i < n; i++) await w.switches.wrote(); };
	await write(2);
	assert.deepEqual([await look(a), await look(b)], [false, false]);
	const [copy, held, numbers] = [await redis.lrange(councilWritesKey(w.prefix), 0, -1), await redis.get(w.switches.key("api")), await redis.hgetall(`${w.prefix}numbers`)];
	// After the copy: `a` sees a person turn the switch off, and goes away. The copy is put back, and the switch is on again.
	assert.equal((await w.switches.close({ project: "api", why: "person", by: "ops" })).changed, true);
	assert.deepEqual([await look(a), await look(c)], [false, false]);
	await redis.del(councilWritesKey(w.prefix));
	await redis.rpush(councilWritesKey(w.prefix), ...copy);
	await redis.set(w.switches.key("api"), held);
	await redis.hset(`${w.prefix}numbers`, numbers);
	assert.equal((await w.held()).on, true);
	// `b` never saw what was lost, and writes far past what `a` had seen: no count could say it.
	await write(40);
	assert.equal(await look(b), false);
	assert.equal(await look(a), true);
	assert.deepEqual([(await w.held()).on, (await w.held()).ended.why, await w.store.settledLately("api")], [false, "restored", 10]);
	// A person opens it again. `c` had seen the same last write as `a`, and it is known of by now.
	assert.equal((await w.open()).ok, true);
	assert.deepEqual([await look(b), await look(c), await look(a), (await w.held()).on], [false, false, false, true]);
	// Away for more writes than are kept, nobody can say: every switch closes.
	await write(COUNCIL_WRITES_KEPT - 1);
	assert.equal(await look(b), false, "the last one it saw is the oldest that is kept");
	const gone = b.read();
	await write(COUNCIL_WRITES_KEPT);
	assert.ok(!(await w.switches.writes()).includes(gone));
	assert.equal((await w.switches.writes()).length, COUNCIL_WRITES_KEPT);
	assert.deepEqual([await look(b), (await w.held()).on], [true, false]);
});

test("a person takes it back before the run starts, in the console, from the line or by End: it counts as missed", { skip }, async () => {
	for (const [kind, what, act] of [
		["question", "question-withdraw", (w) => w.questions.withdraw({ id: w.id, cause: "operator", by: "a".repeat(64), generation: w.generation })],
		["approval", "End this request", (w) => w.approvals.cancel({ requestId: w.id, jobId: `console-end-${"a".repeat(64)}` })],
	]) {
		const w = await decideWorld(kind);
		await w.decide();
		assert.equal((await act(w)).ok, true, what);
		w.clock.at += 11 * 60_000;
		await w.runtime.tick();
		assert.deepEqual([await misses(w), (await w.record()).person?.ended], [1, "withdrawn"], what);
	}
	// What the run took, and what nobody took back, is neither.
	for (const kind of KINDS) {
		const w = await decideWorld(kind);
		await w.decide();
		const runId = [...w.runs.keys()][0];
		w.clock.at += 11 * 60_000;
		await w.runtime.tick();
		await (kind === "approval" ? w.approvals.claim({ requestId: w.id, jobId: runId }) : w.questions.claim({ id: w.id, generation: 1, jobId: runId }));
		w.clock.at += 11 * 60_000;
		await w.runtime.tick();
		assert.deepEqual([await misses(w), (await w.record()).person], [0, null], kind);
	}
});

/** A comment on the item, a delivery of its own each time. */
let deliveries = 0;
const again = (w, body) => say(w, body, { trigger: { deliveryId: `again-${++deliveries}`, sender: { id: 7 }, matched: { type: "comment", index: 1, phrase: "@pi" }, comment: { body } } });
const say = (w, body, over = {}) => w.runtime.personSays({ job: { id: "gh-person", kind: "github", repo: w.repo, target: { type: "issue", number: 131 }, flow: "fix", trigger: { deliveryId: "person", sender: { id: 7 }, matched: { type: "comment", index: 1, phrase: "@pi" }, comment: { body } }, ...over } });

test("a person says no on the issue after the settle: heard, counted, its run stopped, and told; the council's own choice starts nothing again", { skip }, async () => {
	for (const [kind, no, same, would] of [["approval", "@pi /decline not now", "@pi /approve", "approve"], ["question", "@pi /choose per-account", "@pi /choose per-key", "per-key"]]) {
		const w = await decideWorld(kind);
		assert.equal(await say(w, no), null, `${kind}: nothing was settled there yet`);
		await w.decide();
		assert.deepEqual(await say(w, same), { word: "same", text: `The council of project api had settled this request: ${would}. Nothing starts again.` });
		assert.equal(await misses(w), 0);
		const got = await say(w, no);
		assert.deepEqual(got, { word: "overruled", text: `The council of project api had settled this request: ${would}. Your no counts against it, and its run stops.` });
		assert.deepEqual([await misses(w), (await w.record()).person.ended, w.stopped.length, w.stopped[0].runId], [1, "declined", 1, [...w.runs.keys()][0]], kind);
		assert.match((await again(w, no)).text, /had overruled it before/);
		assert.deepEqual([await misses(w), w.stopped.length], [1, 1], "once");
		// Its run had ended: said so, since nothing here undoes what it did.
		const late = await decideWorld(kind);
		await late.decide();
		late.stops = "ended";
		assert.match((await say(late, no)).text, /Its run had ended already, so what it did stands until you change it\.$/);
		assert.equal(await misses(late), 1);
		// A run that goes on by an answer still carries the comment that started its first run.
		for (const field of ["approvalRequestId", "questionContinuation", "questionAnswer", "recoveryOf"]) assert.equal(await say(late, no, { [field]: "x" }), null, field);
		// What is not a bare answer is the ordinary way's: words, another item, a label, a choice the request never had.
		for (const [body, over] of [["@pi please look at the tests", {}], [no, { target: { type: "issue", number: 8 } }], ["@pi /choose blue", {}], [no, { trigger: { matched: { type: "label" }, comment: { body: no } } }]]) assert.equal(await say(late, body, over), null, JSON.stringify([body, over]));
	}
	// A newer question waits on the item: the reply is that one's answer.
	const open = await decideWorld("question");
	await open.decide();
	await open.questions.publish({ kind: "github", repo: open.repo, target: { type: "issue", number: 131 }, flow: "other", key: "colour", cue: "decision", options: "choice", choices: [{ key: "per-account", label: "A" }, { key: "b", label: "B" }], mode: "fresh", runId: "gh-o", at: NOW, text: "Which?", triggerIndex: 2, configDigest: hex("trigger"), continueJob: { kind: "github" }, queue: "pi-jobs" });
	assert.equal(await say(open, "@pi /choose per-account"), null);
	assert.equal(await misses(open), 0);
});

test("the stop a person's no makes: what no run took is taken back, a job in line is taken out, one at work is stopped by its host, and one that ended is said to have", async () => {
	const go = async ({ kind = "question", state, taken = false, ack = "w1", removed = true, queued = 1, unread = false, down = false, kept = false }) => {
		const did = [];
		const stop = makeCouncilStop({
			approvals: { read: async () => (unread ? { error: "timeout" } : { ok: true, request: { state: taken ? "claimed" : "decided" } }), cancel: async (args) => { did.push(["cancel-request", args.jobId]); return kept ? { error: "timeout" } : { ok: true }; } },
			questions: { read: async () => (unread ? { error: "timeout" } : { ok: true, record: { state: taken ? "claimed" : "answered" } }), withdraw: async (args) => { did.push(["withdraw", args]); return kept ? { error: "timeout" } : { ok: true }; } },
			queues: async () => down ? Promise.reject(new Error("down")) : [{ getJob: async () => null }, { getJob: async (id) => (queued ? { id, getState: async () => state } : null) }],
			remove: async ({ jobId, state: at }) => { did.push(["remove", jobId, at]); return removed ? { ok: true } : { notQueued: true }; }, cancel: async ({ jobId }) => { did.push(["stop", jobId]); return ack === null ? { timedOut: true } : { ack }; },
		});
		return [await stop({ runId: "gh-council-1", request: { kind, id: "r".repeat(64), generation: 2 }, by: "7" }), did.map(([what]) => what)];
	};
	assert.deepEqual(await go({ state: "waiting" }), ["stopped", ["withdraw", "remove"]]);
	assert.deepEqual(await go({ kind: "approval", state: "delayed" }), ["stopped", ["cancel-request", "remove"]]);
	assert.deepEqual(await go({ state: "active", taken: true }), ["stopped", ["stop"]]);
	assert.deepEqual(await go({ state: "active", taken: true, ack: null }), ["unconfirmed", ["stop"]], "no host took it, so nobody says it stopped, and nobody says it had ended");
	assert.deepEqual(await go({ state: "completed", taken: true }), ["ended", []]);
	assert.deepEqual(await go({ queued: 0, taken: true }), ["ended", []], "nowhere any more");
	assert.deepEqual(await go({ queued: 0 }), ["stopped", ["withdraw"]], "decided and never queued: the decision itself is what ends");
	assert.deepEqual(await go({ state: "waiting", taken: true, removed: false }), ["unconfirmed", ["remove"]], "a worker took it in between");
	// What did not answer is no word that it ended: the request, the write that takes it back, the queues.
	for (const kind of ["question", "approval"]) for (const over of [{ unread: true, queued: 0 }, { kept: true, queued: 0 }, { down: true, taken: true }]) assert.equal((await go({ kind, ...over }))[0], "unconfirmed", JSON.stringify([kind, over]));
});

test("the run to stop is the one the question's record names, whichever the council's still does: a run that waited in its sandbox, and never one that took a later question's answer (#1567)", async () => {
	const go = async ({ record, words = ["woken"], ack = "w1" }) => {
		const did = [];
		let looks = 0;
		const stop = makeCouncilStop({
			approvals: {}, questions: { read: async () => ({ ok: true, record: typeof record === "function" ? record(looks) : record }), withdraw: async () => (did.push("withdraw"), { ok: true }) }, queues: async () => [{ getJob: async (id) => ({ id, data: {}, getState: async () => (id === "gh-asked" ? "active" : "delayed") }) }],
			remove: async ({ jobId }) => (did.push(`remove ${jobId}`), { ok: true }), cancel: async ({ jobId }) => (did.push(`stop ${jobId}`), ack === null ? { timedOut: true } : { ack }), standing: async () => words[Math.min(looks++, words.length - 1)], sleep: async () => {},
		});
		return [await stop({ runId: "gh-council-1", request: { kind: "question", id: "q", generation: 2 } }), did, looks];
	};
	const claimed = (over = {}) => ({ state: "claimed", generation: 2, askedRunId: "gh-asked", answer: { continuation: "gh-asked" }, ...over });
	assert.deepEqual(await go({ record: claimed() }), ["stopped", ["stop gh-asked"], 1]);
	assert.deepEqual(await go({ record: claimed(), words: ["live", "live", "woken"] }), ["stopped", ["stop gh-asked"], 3], "looked at until it said that it read the answer");
	assert.deepEqual(await go({ record: (looks) => (looks < 2 ? claimed() : { ...claimed(), state: "answered" }), words: ["live"] }), ["stopped", ["stop gh-asked", "withdraw"], 2], "or until its answer is back");
	assert.deepEqual(await go({ record: claimed(), words: ["unread"] }), ["unconfirmed", ["stop gh-asked"], 20], "neither seen is no word that it stopped");
	assert.deepEqual((await go({ record: claimed(), ack: null })).slice(0, 2), ["unconfirmed", ["stop gh-asked"]]);
	assert.deepEqual(await go({ record: claimed({ answer: { continuation: "gh-council-1" } }) }), ["stopped", ["remove gh-council-1"], 0]);
	assert.deepEqual(await go({ record: claimed({ generation: 3 }) }), ["stopped", ["remove gh-council-1"], 0]);
});

test("a run whose host was lost goes on under a job of its own, and a no reaches that one, on whichever queue it stands", async () => {
	const go = async (jobs, { ack = "w1", taken = true, recover = true } = {}) => {
		const did = [];
		// The first queue is the shared one and the second a host's, where a recovery waits for the host that holds its checkpoint.
		const queueOf = (n) => ({ getJob: async (id) => (jobs[id]?.[1] === n ? { id, data: { kind: "github", recover }, finishedOn: NOW - (jobs[id][2] ?? 3_600_000), getState: async () => jobs[id][0] } : null) });
		const stop = makeCouncilStop({
			approvals: {}, questions: { read: async () => ({ ok: true, record: { state: taken ? "claimed" : "answered" } }), withdraw: async () => ({ ok: true }) }, queues: async () => [queueOf(0), queueOf(1)],
			remove: async ({ jobId }) => { did.push(["remove", jobId]); return { ok: true }; }, cancel: async ({ jobId }) => { did.push(["stop", jobId]); return ack === null ? { timedOut: true } : { ack }; }, now: () => NOW,
		});
		return [await stop({ runId: "gh-council-1", request: { kind: "question", id: "q", generation: 1 } }), did];
	};
	assert.deepEqual(await go({ "gh-council-1": ["failed", 0], "gh-council-1.r1": ["active", 1] }), ["stopped", [["stop", "gh-council-1.r1"]]]);
	assert.deepEqual(await go({ "gh-council-1": ["failed", 0], "gh-council-1.r1": ["active", 1] }, { ack: null }), ["unconfirmed", [["stop", "gh-council-1.r1"]]]);
	assert.deepEqual(await go({ "gh-council-1": ["failed", 0], "gh-council-1.r1": ["delayed", 1] }), ["stopped", [["remove", "gh-council-1.r1"]]]);
	assert.deepEqual(await go({ "gh-council-1": ["failed", 0], "gh-council-1.r1": ["failed", 1], "gh-council-1.r2": ["active", 0] }), ["stopped", [["stop", "gh-council-1.r2"]]]);
	assert.deepEqual(await go({ "gh-council-1.r1": ["active", 1] }), ["stopped", [["stop", "gh-council-1.r1"]]], "the first one is no longer kept");
	assert.deepEqual(await go({ "gh-council-1": ["active", 0], "gh-council-1.r1": ["waiting", 1] }), ["stopped", [["stop", "gh-council-1"]]]);
	assert.deepEqual(await go({ "gh-council-1": ["failed", 0], "gh-council-1.r1": ["completed", 1] }), ["ended", []]);
	// A lost host's job fails first and is followed a moment later, so nobody says from one look that it ended; nor by the clock of the host that failed, which may be minutes off either way.
	for (const [jobs, want, over] of [[{ "gh-council-1": ["failed", 0, 5_000] }, "follows"], [{ "gh-council-1": ["failed", 0, 1_200_000] }, "follows"], [{ "gh-council-1": ["failed", 0, -1_200_000] }, "follows"], [{ "gh-council-1": ["failed", 0], "gh-council-1.r1": ["failed", 1, 5_000] }, "follows"], [{ "gh-council-1": ["failed", 0, 3_700_000] }, "ended"], [{ "gh-council-1": ["completed", 0, 5_000] }, "ended"], [{ "gh-council-1": ["failed", 0, 5_000] }, "ended", { recover: false }], [{ "gh-council-1": ["failed", 0], "gh-council-1.r1": ["failed", 0], "gh-council-1.r2": ["failed", 1, 5_000] }, "ended"]]) assert.deepEqual(await go(jobs, over), [want, []], JSON.stringify([jobs, over]));
});

test("a run whose job failed has ended once it was found so twice, a look apart: told that it may still work until then, and stopped where it went on after all", { skip }, async () => {
	for (const [then, calls] of [["follows", 2], ["stopped", 2]]) {
		const w = await decideWorld("question");
		await w.decide();
		w.stops = "follows";
		assert.match((await say(w, "@pi /choose per-account")).text, /its stop was not confirmed, so it may still be working/);
		assert.equal((await w.record()).person.ended, "declined", "and the no counts from the first");
		// Asked again by the person in the same minute, or looked at by two workers at once, it is still one look.
		assert.match((await again(w, "@pi /choose per-account")).text, /not confirmed/);
		const before = w.stopped.length;
		w.stops = then;
		w.clock.at += 61_000;
		await w.runtime.tick();
		assert.deepEqual([w.stopped.length - before, (await w.record()).unstopped], [1, null], then);
		w.clock.at += 61_000;
		await w.runtime.tick();
		assert.equal(w.stopped.length - before, calls - 1, "and nobody asks any more");
	}
});

test("a no whose reply never got out is told of itself on the retry, and not of somebody before it", { skip }, async () => {
	const w = await decideWorld("question");
	await w.decide();
	const no = "@pi /choose per-account";
	assert.match((await say(w, no)).text, /Your no counts against it, and its run stops\.$/);
	assert.deepEqual(await say(w, no), { word: "overruled", text: "The council of project api had settled this request: per-key. Your no counts against it, and its run has ended or is stopping." });
	assert.match((await say(w, no, { trigger: { deliveryId: "another", sender: { id: 8 }, matched: { type: "comment", index: 1, phrase: "@pi" }, comment: { body: no } } })).text, /A person had overruled it before/);
	assert.deepEqual([w.stopped.length, await misses(w)], [1, 1]);
});

test("and on a real queue, with the operator's own two: the council's run in line is gone, the question it stood on is withdrawn, and a second no finds nothing to stop", { skip }, async (t) => {
	const { Queue } = await import("bullmq");
	const queue = new Queue(`council-stop-${process.pid}`, { connection: parseConnection(url), skipMetasUpdate: true });
	t.after(() => queue.close());
	const w = await decideWorld("question");
	await w.decide();
	const runId = [...w.runs.keys()][0];
	await queue.add("github", { kind: "github", repo: w.repo, target: { type: "issue", number: 131 }, flow: "triage", byCouncil: true }, { jobId: runId });
	const stop = makeCouncilStop({ approvals: w.approvals, questions: w.questions, queues: async () => [queue], remove: (found) => removeQueuedJob({ redis, ...found }), cancel: ({ jobId }) => requestCancel({ redis, jobId, ackTimeoutMs: 50, pollMs: 10 }) });
	const asked = { runId, request: (await w.record()).request, by: "a".repeat(64) };
	assert.equal(await stop(asked), "stopped");
	assert.deepEqual([(await queue.getJob(runId)) ?? null, (await w.request()).state], [null, "withdrawn"]);
	assert.equal(await stop(asked), "ended");
	// The job that goes on after a host was lost, taken out of line by a person at the console: a no like any other. By an agent it says nothing of what a person thinks.
	for (const [interventionOrigin, missed] of [["human", 1], ["agent", 0]]) {
		const on = await decideWorld("question", { live: true });
		await on.decide();
		const first = [...on.runs.keys()][0];
		await on.questions.claim({ id: on.id, generation: 1, jobId: first });
		await on.runtime.started({ council: on.council, runId: first });
		const data = { kind: "github", repo: on.repo, target: { type: "issue", number: 131 }, flow: "triage", byCouncil: true, recoveryOf: first, recovery: 1, questionContinuation: { id: on.id, generation: 1 } };
		const job = await queue.add("github", data, { jobId: `${first}.r1` });
		assert.equal((await removeQueuedJob({ redis, queue, job, jobId: `${first}.r1`, interventionOrigin, now: () => on.clock.at })).ok, true);
		assert.deepEqual([(await on.record()).person?.ended ?? null, await misses(on)], [missed ? "cancelled" : null, missed], interventionOrigin);
	}
});

test("a no whose stop nobody confirmed says so, counts all the same, and its run is told again every minute until it has ended", { skip }, async () => {
	for (const [kind, no] of [["approval", "@pi /decline"], ["question", "@pi /choose per-account"]]) for (const silent of ["unconfirmed", new Error("down")]) {
		const w = await decideWorld(kind);
		await w.decide();
		w.stops = silent;
		const got = await say(w, no);
		assert.equal(got.word, "overruled");
		assert.match(got.text, /Your no counts against it\. Its run was told to stop, and its stop was not confirmed, so it may still be working\. It is told again every minute until it has ended/);
		assert.doesNotMatch(got.text, /had ended already|its run stops/);
		assert.deepEqual([await misses(w), (await w.record()).person.ended, (await w.record()).unstopped], [1, "declined", { at: w.clock.at }]);
		// Not before its minute, then each one, by whichever worker looks, for as long as nobody confirms it.
		w.clock.at += 30_000;
		await w.runtime.tick();
		assert.equal(w.stopped.length, 1);
		for (let minute = 2; minute < 5; minute++) { w.clock.at += 60_000; await w.runtime.tick(); await w.runtime.tick(); assert.equal(w.stopped.length, minute); }
		assert.ok(w.stopped.every((asked) => asked.runId === [...w.runs.keys()][0] && asked.by === w.stopped[0].by && typeof asked.by === "string"));
		// The person asks again themselves: told once more, and answered as it then is.
		assert.match((await say(w, no)).text, /not confirmed/);
		w.stops = "ended";
		w.clock.at += 61_000;
		await w.runtime.tick();
		const told = w.stopped.length;
		assert.deepEqual([(await w.record()).unstopped, await misses(w)], [null, 1]);
		w.clock.at += 10 * 60_000;
		await w.runtime.tick();
		assert.equal(w.stopped.length, told, "ended, and nothing more is told");
		assert.match((await again(w, no)).text, /had overruled it before/);
	}
	// The worker dies between the note and the stop: the next look stops it and counts the no. And what ends a run by its own door has said it first.
	const w = await decideWorld("question");
	await w.decide();
	await w.store.update(w.council, (stored) => ({ record: { ...stored, unstopped: { at: w.clock.at, by: null } }, waiting: w.clock.at }));
	await w.runtime.tick();
	assert.deepEqual([w.stopped.length, await misses(w), (await w.record()).person.ended, (await w.record()).unstopped], [1, 1, "declined", null]);
});

test("a person's no on an item a council settled on is tried again where something did not answer, and never becomes a paid run of its own", { skip }, async () => {
	const w = await decideWorld("question");
	await w.decide();
	const { openOnItem } = w.questions;
	w.questions.openOnItem = async () => ({ error: "timeout" });
	assert.deepEqual(await say(w, "@pi /choose per-account"), { error: true });
	w.questions.openOnItem = openOnItem;
	const { find } = w.approvals;
	w.approvals.find = async () => { throw new Error("down"); };
	assert.deepEqual(await say(w, "@pi /choose per-account"), { error: true });
	w.approvals.find = find;
	assert.equal((await say(w, "@pi /choose per-account")).word, "overruled");
	// On an item no council settled on, the same fault is nobody's business here.
	const other = await decideWorld("question");
	other.questions.openOnItem = async () => ({ error: "timeout" });
	assert.equal(await say(other, "@pi /choose per-account"), null);
});

test("the worker that takes the run knows no dollar cap: the question is open again in one step with the council's record, and the person's answer starts a run of its own", { skip }, async () => {
	for (const claimed of [false, true]) {
		const w = await decideWorld("question");
		await w.decide();
		const runId = [...w.runs.keys()][0];
		const before = await w.questions.read(w.id);
		assert.deepEqual([before.record.state, before.record.answer.continuation, (await w.record()).outcomes], ["answered", runId, ["settled"]]);
		if (claimed) assert.equal((await w.questions.claim({ id: w.id, generation: 1, jobId: runId })).ok, true);
		// Another job never takes it back, nor does anything with another record beside it.
		assert.equal((await w.questions.giveBack({ id: w.id, jobId: "gh-other", reason: "council-uncapped", beside: [] })).refused, "question-closed");
		assert.equal((await w.questions.giveBack({ id: w.id, jobId: runId, reason: "council-uncapped" })).refused, "question-council", "and never without the council's own record");
		assert.equal((await w.questions.giveBack({ id: w.id, jobId: runId, reason: "council-uncapped", beside: [{ key: `${w.prefix}r:${w.council}`, was: "{}", next: "{}" }] })).refused, "question-moved");
		assert.equal(await w.runtime.uncapped({ council: w.council, runId: "gh-other" }), false);
		w.clock.at += 3_600_000;
		assert.equal(await w.runtime.uncapped({ council: w.council, runId }), true);
		const { record } = await w.questions.read(w.id);
		assert.deepEqual([record.state, record.answer, record.generation, record.expiresAt - w.clock.at], ["open", undefined, 1, before.record.expiresAt - before.record.askedAt], "open for a question's whole time");
		const council = await w.record();
		assert.deepEqual([council.outcomes, council.settled, council.why, council.would, council.person], [["would-settle"], null, "kept-uncapped", "per-key", null]);
		// In every index an open question stands in, with its time to live off it: its item's, the open list, its deadline and the next look at its item.
		const keys = questionKeys(w.prefix);
		assert.deepEqual([await redis.sismember(keys.item(record), w.id), Number(await redis.zscore(keys.open, w.id)), Number(await redis.zscore(keys.due, w.id)), Number(await redis.zscore(keys.check, w.id)) > w.clock.at, await redis.pttl(keys.record(w.id))], [1, record.askedAt, record.expiresAt, true, -1]);
		assert.deepEqual([w.audit.at(-1).phase, w.audit.at(-1).runId], ["given-back", runId]);
		assert.deepEqual([record.returned, record.sends], [{ at: w.clock.at, reason: "council-uncapped", continuation: runId, council: true }, 1]);
		const [rows, moved] = [w.audit.length, w.clock.at];
		w.clock.at += 1000;
		assert.equal(await w.runtime.uncapped({ council: w.council, runId }), true, "asked again it is still open");
		assert.deepEqual([w.audit.length, (await w.questions.read(w.id)).record.returned.at], [rows, moved], "and nothing moves twice");
		// A bare choice is the question's answer again, no word about a settle; and its run is one the queue has not seen.
		assert.equal(await say(w, "@pi /choose per-account"), null);
		assert.equal((await w.person("per-key")).ok, true);
		const answered = (await w.questions.read(w.id)).record;
		assert.notEqual(answered.answer.continuation, runId);
		await w.runtime.decided({ kind: "question", id: w.id });
		assert.deepEqual([(await w.record()).person.agreed, await misses(w)], [true, 0], "and it is counted beside what the council would have settled");
		assert.equal(await w.runtime.uncapped({ council: w.council, runId }), false, "a person's answer is never taken back");
	}
	// The person who answers is found by the next look too, and an approval has nothing to give back: its raise is a cap.
	const lost = await decideWorld("question");
	await lost.decide();
	const [took] = lost.runs.keys();
	await lost.questions.claim({ id: lost.id, generation: 1, jobId: took });
	lost.clock.at += 11 * 60_000;
	await lost.runtime.tick();
	assert.equal(await redis.zscore(`${lost.prefix}waiting`, lost.council), null, "its run has it, so nobody looks any more");
	assert.equal(await lost.runtime.uncapped({ council: lost.council, runId: took }), true);
	await lost.person("per-account");
	lost.clock.at += 11 * 60_000;
	await lost.runtime.tick();
	assert.equal((await lost.record()).person.agreed, false);
	// The step landed and its answer was lost: the run asks again, and is told that the question is open, as it is, and not that it was replaced.
	const unheard = await decideWorld("question");
	await unheard.decide();
	const [job] = unheard.runs.keys();
	unheard.lostAnswer = true;
	await assert.rejects(unheard.runtime.uncapped({ council: unheard.council, runId: job }));
	assert.equal((await unheard.request()).state, "open");
	const pickup = () => makeQuestionRuntime({ store: unheard.questions, checkPolicy: () => ({ ok: true }), now: () => unheard.clock.at, enqueueContinuation: async () => {} }).before({ id: job, kind: "github", questionContinuation: { id: unheard.id, generation: 1 } });
	assert.equal((await pickup()).refused, "council-uncapped");
	await unheard.person("per-account");
	assert.equal((await pickup()).refused, "question-superseded", "and once a person answered it, it is");
	// One that a person said no to meanwhile stays overruled, and its question goes back to them: nothing was done with it.
	const said = await decideWorld("question");
	await said.decide();
	const [worked] = said.runs.keys();
	await said.questions.claim({ id: said.id, generation: 1, jobId: worked });
	assert.equal((await said.store.ofRun(worked)), said.council, "known by its run from before it was in line");
	assert.equal(await said.runtime.overruled({ runId: worked, ended: "steered" }), true);
	assert.equal(await said.runtime.uncapped({ council: said.council, runId: worked }), true);
	assert.deepEqual([(await said.request()).state, (await said.record()).outcomes, (await said.record()).person.ended], ["open", ["settled"], "steered"]);
	const raise = await decideWorld("approval");
	await raise.decide();
	assert.equal(await raise.runtime.uncapped({ council: raise.council, runId: [...raise.runs.keys()][0] }), false);
});

test("what is always a person's is never settled, whatever a deciding council votes, and neither is a request that turns into one while it votes", { skip }, async () => {
	const about = async (w, word) => { const key = `${w.prefix}q:${w.id}`; await redis.set(key, JSON.stringify({ ...JSON.parse(await redis.get(key)), about: word })); };
	for (const word of COUNCIL_NEVER) {
		const w = await decideWorld("question");
		await about(w, word);
		// Two of them no member is even asked about.
		if (COUNCIL_UNASKED.includes(word)) w.council = (await w.ask()).council;
		else await w.decide();
		assert.equal(w.jobs.size, COUNCIL_UNASKED.includes(word) ? 0 : 1, word);
		const record = await w.record();
		assert.deepEqual([await w.by(), w.runs.size, record.settled, record.settles, record.outcomes.includes("floor"), record.conditions.find((c) => c.name === "floor").why], [null, 0, null, false, true, word]);
		const late = await decideWorld("question");
		late.beforeRead = () => about(late, word);
		await late.decide();
		assert.deepEqual([await late.by(), late.runs.size, (await late.record()).outcomes], [null, 0, ["would-settle"]], `${word}, between the votes and the settle`);
	}
});

test("a council's run that ends before its container started gives the question back with the council's record, whoever saw it end, and one that started never does", { skip }, async () => {
	const runtimeOf = (w, said, over = {}) => makeQuestionRuntime({ store: w.questions, checkPolicy: () => ({ ok: true }), now: () => w.clock.at, enqueueContinuation: async () => ({}), councilBack: (asked) => w.runtime.giveBack(asked), comment: async (_job, text) => { said.push(text); }, ...over });
	for (const how of ["refused", "failed", "swept"]) {
		const w = await decideWorld("question");
		await w.decide();
		const [runId] = w.runs.keys();
		const [said, data] = [[], { questionContinuation: { id: w.id, generation: 1 } }];
		const runtime = runtimeOf(w, said);
		await w.questions.claim({ id: w.id, generation: 1, jobId: runId });
		if (how === "refused") {
			const given = await runtime.giveBack(data, runId, "daily-cap");
			assert.deepEqual([given.ok, given.say], [true, COUNCIL_GIVEN_BACK_COMMENT]);
		} else if (how === "failed") {
			await runtime.failed(data, runId);
			assert.deepEqual(said, [COUNCIL_GIVEN_BACK_COMMENT]);
		} else {
			assert.equal((await w.questions.giveBack({ id: w.id, jobId: runId, reason: "container-never-started", settled: true })).refused, "question-council", "the sweep is told whose answer it is");
			const given = await w.runtime.giveBack({ council: w.council, runId, reason: "container-never-started", settled: true });
			assert.equal(given.ok, true);
		}
		const { record } = await w.questions.read(w.id);
		assert.deepEqual([record.state, record.returned.reason, record.returned.council], ["open", how === "refused" ? "daily-cap" : "container-never-started", true], how);
		const council = await w.record();
		assert.deepEqual([council.outcomes, council.settled, council.why, council.person], [["would-settle"], null, "kept-unstarted", null], how);
	}
	// The container started: what it did with the answer stands, and so does what the council settled.
	const ran = await decideWorld("question");
	await ran.decide();
	const [job] = ran.runs.keys();
	await ran.questions.claim({ id: ran.id, generation: 1, jobId: job });
	await ran.questions.claim({ id: ran.id, generation: 1, jobId: job, started: true });
	assert.equal((await runtimeOf(ran, []).giveBack({ questionContinuation: { id: ran.id } }, job, "cost-cap")).kept, true);
	assert.deepEqual([(await ran.request()).state, (await ran.record()).outcomes], ["claimed", ["settled"]]);
	// The council's record moved in between, or nobody can judge it: no answer is lost by it, and the next look asks again.
	const moving = await decideWorld("question");
	await moving.decide();
	const [took] = moving.runs.keys();
	moving.beforeWrite = () => moving.store.update(moving.council, (stored) => ({ record: { ...stored, saidBy: "d-9" } }));
	assert.deepEqual(await runtimeOf(moving, []).giveBack({ questionContinuation: { id: moving.id } }, took, "daily-cap"), { error: "council-moved" });
	assert.deepEqual(await runtimeOf(moving, [], { councilBack: null }).giveBack({ questionContinuation: { id: moving.id } }, took, "daily-cap"), { error: "council-unavailable" });
	assert.deepEqual([(await moving.request()).state, (await moving.record()).outcomes], ["answered", ["settled"]]);
	// Its item closed before the run began: whoever closed it was done with what the council chose, as while it works.
	const closed = await decideWorld("question");
	await closed.decide();
	const [never] = closed.runs.keys();
	await runtimeOf(closed, []).giveBack({ questionContinuation: { id: closed.id } }, never, "item-closed");
	assert.deepEqual([(await closed.request()).state, (await closed.record()).person.ended, await misses(closed)], ["closed", "closed", 1]);
});

test("the issue closed while the council's run worked: a person was done with it, unless the run closed it itself", { skip }, async () => {
	for (const [what, item, missed] of [
		["a person closed it", { state: "closed", closedAt: NOW + 60_000, closedBy: 7 }, 1], ["a forge that does not say who", { state: "closed", closedAt: NOW + 60_000 }, 1], ["the run itself did", { state: "closed", closedAt: NOW + 60_000, closedBy: 99 }, 0],
		["still open", { state: "open" }, 0], ["closed before it started", { state: "closed", closedAt: NOW - 60_000, closedBy: 7 }, 0],
	]) {
		const w = await decideWorld("question");
		w.selfIds = { github: 99 };
		await w.decide();
		const runId = [...w.runs.keys()][0];
		await w.runtime.started({ council: w.council, runId });
		w.item = { ...w.item, ...item };
		await w.runtime.runEnded({ runId, startedAt: NOW });
		assert.equal(await misses(w), missed, what);
	}
});

/** What the receiver's own filter makes of `body` as a comment on the item of `w`, under a triggers file with one label rule and, where `comment` is not null, that comment trigger. */
function received(w, comment, body, by = "MEMBER") {
	const triggersPath = join(tempDir("pi-council-reply-"), "triggers.json");
	const { off, ...run } = comment ?? {};
	const entries = [{ on: { type: "label", any: ["pi"] }, run: { kind: "github", flow: "triage", awaitInput: true } }, ...(comment === null ? [] : [{ on: { type: "comment", phrase: "@pi" }, run: { kind: "github", flow: "fix", ...run }, ...(off && { off }) }])];
	const text = JSON.stringify({ version: TRIGGERS_FILE_VERSION, triggers: entries });
	writeFileSync(triggersPath, text);
	const cfg = {};
	assert.deepEqual(reloadTriggers({ PI_TRIGGERS_FILE: triggersPath }, cfg), { ok: true });
	const got = filter("issue_comment", { action: "created", sender: { id: 42 }, repository: { full_name: w.repo }, issue: { number: 131, title: "T", body: "B", labels: [] }, comment: { body, author_association: by } }, cfg, 1, `reply-${++deliveries}`);
	return { got, rule: commentTriggerOf(entriesAsWritten(parseTriggersDocument(text, triggersPath).triggers), "github") };
}

test("the reply the comment asks for arrives: through the receiver's own filter, heard as a no; the same words without the phrase do not (issue #1241)", { skip }, async () => {
	for (const kind of ["approval", "question"]) for (const comment of [{}, { steer: true }, { resume: true }, { off: true }]) {
		const what = JSON.stringify([kind, comment]);
		const w = await decideWorld(kind);
		w.replyWay = councilReplyWay(received(w, comment, "x").rule, { steer: true });
		assert.equal(w.replyWay, comment.steer === true ? "steer" : "reply", what);
		await w.decide();
		const [, asks, further] = /pi-dispatch comment phrase followed by (\/[a-z]+)( and another of the keys the question names)?\. /.exec(w.comments[0]);
		const words = further ? `${asks} per-account` : asks;
		assert.match(w.comments[0], /An owner, member or collaborator says no by replying/, what);
		for (const dropped of [words, "Stop, use per account"]) assert.deepEqual([received(w, comment, dropped).got.enqueue, received(w, comment, dropped).got.reason], [false, "no-trigger-phrase"], what);
		const { got } = received(w, comment, `@pi ${words}`);
		assert.equal(got.enqueue, true, what);
		// Who may say it is the receiver's own author gate, and nobody the comment does not name.
		for (const [by, heard] of [["OWNER", true], ["COLLABORATOR", true], ["CONTRIBUTOR", false], ["NONE", false]]) assert.deepEqual([received(w, comment, `@pi ${words}`, by).got.enqueue, received(w, comment, `@pi ${words}`, by).got.reason === "author-not-allowed"], [heard, !heard], `${what} ${by}`);
		// While the run works a trigger that steers hands it to that run; in every other moment it is a job, which the worker hears as a no.
		assert.equal(got.job.steerMode !== undefined, comment.steer === true, what);
		assert.equal((await w.runtime.personSays({ job: { ...got.job, id: "gh-reply", kind: "github" } })).word, "overruled", what);
		assert.equal(await misses(w), 1, what);
	}
});

test("with no comment trigger, or where nobody can say whether there is one, the comment promises no reply and names the console (issue #1241)", { skip }, async () => {
	for (const way of [null, new Error("the triggers file could not be read")]) {
		const w = await decideWorld("question");
		const none = received(w, null, "@pi /choose per-account");
		assert.deepEqual([none.got.enqueue, councilReplyWay(none.rule, { steer: true })], [false, null], "no reply would arrive");
		w.replyWay = way;
		await w.decide();
		assert.match(w.comments[0], /The run resumes as [^ ]+\. To take over, stop it in the console or with `pi-dispatch cancel [^ ]+`\.$/);
	}
	// The word of a no is the one its request takes.
	assert.deepEqual([councilNoWords(["approve", "decline"], "approve"), councilNoWords(["approve", "decline"], "decline"), councilNoWords(["per-key", "per-account"], "per-key")], ["/decline", "/approve", "/choose"]);
});

test("the one comment: the choice with its label, as text no forge reads anything into, and how a person takes over where no reply reaches the run", () => {
	const base = { project: "billing", choice: "keep-old", agreed: 3, of: 3, runId: "gh-council-3c90a1b2c3d4" };
	const said = "The council of project billing settled this request: approve (3 of 3). The run resumes as gh-council-3c90a1b2c3d4. ";
	assert.equal(councilSettledComment({ ...base, choice: "approve", kind: "github", way: "reply", no: "/decline" }), `${said}An owner, member or collaborator says no by replying with this repository's pi-dispatch comment phrase followed by /decline. It counts against the council, and stops the run if a worker is free to take it in time. To stop it yourself, use the console or \`pi-dispatch cancel gh-council-3c90a1b2c3d4\`.`);
	assert.equal(councilSettledComment({ ...base, choice: "approve", kind: "gitlab", way: "steer", no: "/choose" }), `${said}A member with the Developer role or higher says no by replying with this repository's pi-dispatch comment phrase followed by /choose and another of the keys the question names. While the run works it reads that as a message and goes on: stop it in the console or with \`pi-dispatch cancel gh-council-3c90a1b2c3d4\`.`);
	assert.equal(councilSettledComment({ ...base, choice: "approve" }), `${said}To take over, stop it in the console or with \`pi-dispatch cancel gh-council-3c90a1b2c3d4\`.`);
	for (const [label, shown] of [["Rename every column now", "keep-old, `Rename every column now`"], ["@owner `x`\n[a](http://b) <img>", "keep-old, `@owner x [a](http://b) <img>`"], ["y".repeat(90), `keep-old, \`${"y".repeat(40)}\``], ["`` ‮", "keep-old"], [null, "keep-old"]]) {
		for (const way of ["steer", "reply", null]) {
			const text = councilSettledComment({ ...base, label, way });
			assert.ok(text.startsWith(`The council of project billing settled this request: ${shown} (3 of 3). The run resumes as gh-council-3c90a1b2c3d4. `), text);
			assert.equal(/Reply here|replying with this repository's pi-dispatch comment phrase/.test(text), way !== null, text);
			assert.equal(text.split("\n").length, 1);
			assert.equal(isOwnComment(text), true, "and a later council on that item knows it for pi-dispatch's");
		}
	}
});

/** The real pickup over the council of `w`: `limits` as the limits file has them, the container held open until `release`. */
function pickup(w, { limits = [], councilRuntime = w.runtime } = {}) {
	const seen = { started: [], texts: [], records: [], reserved: 0 };
	const releases = [], onStart = [];
	const processor = makeProcessor({
		redis: { incr: async () => ++seen.reserved, decr: async () => 0, expire: async () => {} },
		cancelJob: () => {}, stopContainer: () => {}, applyConcurrency: () => {}, pauseUntil: () => null,
		getSettings: () => ({ provider: "anthropic", model: "m", maxTurns: 30, dailyCap: 10, weeklyCap: null, monthlyCap: null, concurrency: 3, softHoldPct: null }),
		scopedLimits: () => parseScopedLimits(JSON.stringify({ version: 1, limits }), "limits.json"), inFlight: makeInFlight(), now: () => NOW, recordRun: (row) => seen.records.push(row), timeoutMs: 100_000,
		deps: {
			councilRuntime, mintToken: async () => "tok", isDefaultBranchProtected: async () => true, prepareWorkspace: async () => ({ workspaceDir: "/w", jobDir: "/j" }),
			runContainer: async (ctx) => { seen.started.push(ctx); await new Promise((resolve) => { releases.push(resolve); onStart.pop()?.(); }); return { code: 0, aborted: false, turns: 1 }; },
			cleanup: async () => {}, comment: async (_job, text) => { seen.texts.push(text); }, log: () => {},
		},
	});
	// `started`: a job that starts a run is told as that, where its container would hold the test open.
	const take = async (id, data, { started = false } = {}) => {
		const moved = [];
		try {
			const done = processor({ id, name: data.kind, attemptsMade: 0, opts: { attempts: 2 }, timestamp: NOW, data, moveToDelayed: async (until) => moved.push(until) }, "tok", new AbortController().signal);
			if (started) onStart.push((ctx) => releases.pop()?.(ctx));
			return { result: await done, moved };
		} catch (error) {
			return { error: error.name, moved };
		}
	};
	return { seen, take, release: () => releases.shift()?.() };
}

test("a person's no is judged before every gate of the pickup: behind the council's own run on a repository with one job at a time, and under the comment trigger's own wait (issue #1241)", { skip }, async () => {
	for (const [kind, no, other] of [["approval", "/decline not now", "/approve"], ["question", "/choose per-account", "/choose per-key"]]) {
		const w = await decideWorld(kind);
		await w.decide();
		const p = pickup(w, { limits: [{ scope: w.repo, concurrent: 1 }] });
		const on = { kind: "github", repo: w.repo, target: { type: "issue", number: 131 }, flow: "fix" };
		const reply = (body, over = {}) => { const { trigger, ...rest } = received(w, {}, `@pi ${body}`).got.job; return { ...rest, kind: "github", trigger, ...over }; };
		const [runId] = [...w.runs.keys()];
		const works = p.take(runId, { ...on, trigger: { deliveryId: "d-1", sender: { id: 7 } } });
		while (p.seen.started.length === 0) await new Promise((resolve) => setImmediate(resolve));
		// The gates hold what would start work there, the same words where nothing was settled among them.
		const work = reply("please look at the tests");
		assert.deepEqual([(await p.take("gh-work", work)).error, (await p.take("gh-else", { ...reply(no), target: { type: "issue", number: 8 } })).error], ["DelayedError", "DelayedError"], kind);
		const waits = { waitFor: [{ after: new Date(NOW + 3_600_000).toISOString() }] };
		assert.equal((await p.take("gh-later", { ...work, repo: "acme/elsewhere", ...waits })).error, "DelayedError", kind);
		const reserved = p.seen.reserved;
		const first = await p.take("gh-no", reply(no, waits));
		assert.deepEqual([first.result?.reason, first.result?.outcome, first.result?.budgetReserved, first.moved], ["council-overruled", "policy", false, []], kind);
		assert.match(p.seen.texts.at(-1), /Your no counts against it, and its run stops\.$/);
		assert.deepEqual([w.stopped.length, w.stopped[0].runId, await misses(w)], [1, runId, 1], "stopped while it works, and counted");
		// The same no heard twice, from the same comment and from another: told, and neither counted nor sent again.
		const same = reply(no, waits);
		assert.equal((await p.take("gh-no-2", same)).result.reason, "council-overruled");
		assert.equal((await p.take("gh-no-2", same)).result.reason, "council-overruled");
		assert.deepEqual([w.stopped.length, await misses(w), p.seen.started.length, p.seen.reserved], [1, 1, 1, reserved], "one stop, one miss, no container and nothing reserved");
		assert.equal((await p.take("gh-yes", reply(other))).result.reason, "council-decided");
		assert.deepEqual(p.seen.records.slice(-1).map((row) => [row.reason ?? row.result?.reason]), [["council-decided"]], "each has its record");
		p.release();
		await works;
	}
});

/** A queue of its own on the suite's Valkey, and a worker that ends its jobs by hand. */
async function ownQueue(t) {
	const connection = parseConnection(url);
	const queue = makeQueue(connection, { name: `pi-jobs-said-${randomUUID()}` });
	const worker = new Worker(queue.name, async () => {}, { connection, autorun: false });
	t.after(async () => { await worker.close(); await queue.obliterate({ force: true }); await queue.close(); });
	return { queue, end: async (result) => { const token = randomUUID(); const job = await worker.getNextJob(token, { block: false }); await job.moveToCompleted(result, token, false); } };
}

test("a no is a job of its own beside a request that waits in the item's window, or ended inside it, and one delivery of it is one job and one miss (issue #1241)", { skip }, async (t) => {
	for (const [kind, no] of KINDS.flatMap((kind) => [[kind, kind === "approval" ? "/decline" : "/choose per-account"]])) for (const ended of [false, true]) {
		const what = `${kind} ${ended}`;
		const { queue, end } = await ownQueue(t);
		const w = await decideWorld(kind, { live: true });
		await w.decide();
		assert.equal(await w.by(), "council", what);
		const send = async (body) => { const { job } = received(w, {}, `@pi ${body}`).got; return { job, got: await enqueueForgeJob(queue, "github", job) }; };
		const first = await send("also look at the tests");
		if (ended) await end({ outcome: "completed" });
		// What asks for a run joins the one there is, as it always did: other words, and a key the settled request never had.
		for (const body of ["and the docs", "/choose something-else"]) assert.deepEqual([(await send(body)).got].map((r) => [r.deduplicated, r.survivingJobId]), [[true, first.got.jobId]], `${what} ${body}`);
		const { job, got } = await send(no);
		assert.deepEqual(got, { jobId: got.jobId, deduplicated: false }, what);
		assert.deepEqual(await enqueueForgeJob(queue, "github", job), got, "the same delivery again");
		const waiting = (await queue.getJobs(["waiting"])).map((row) => row.id).sort();
		assert.deepEqual(waiting, [...(ended ? [] : [first.got.jobId]), got.jobId].sort(), what);
		const { data } = await queue.getJob(got.jobId);
		assert.equal(data.dataVersion, 28, "a worker that knows of no council leaves it to one that does");
		const p = pickup(w);
		for (let i = 0; i < 2; i++) assert.equal((await p.take(got.jobId, data)).result.reason, "council-overruled", what);
		assert.deepEqual([w.stopped.length, await misses(w), p.seen.started.length], [1, 1, 0], what);
	}
});

test("several such words that are no answer any more by their pickup start no run: each ends with a reason and says so, whether something waits by then or the council's record is gone (issue #1241)", { skip }, async (t) => {
	for (const how of ["the run asked something new", "what was settled is gone", "the worker asks no councils"]) {
		const { queue } = await ownQueue(t);
		const w = await decideWorld("question", { live: true });
		await w.decide();
		const jobs = [];
		for (let i = 0; i < 4; i++) jobs.push(await enqueueForgeJob(queue, "github", received(w, {}, "@pi /choose per-account").got.job));
		assert.deepEqual([jobs.map((r) => r.deduplicated), new Set(jobs.map((r) => r.jobId)).size], [[false, false, false, false], 4], how);
		if (how === "the run asked something new") await w.askAgain({ key: "limits-2", text: "And for the old keys?" });
		const p = pickup(w, how === "the run asked something new" ? {} : { councilRuntime: how === "what was settled is gone" ? { personSays: async () => null } : null });
		for (const { jobId } of jobs) {
			const { data } = await queue.getJob(jobId);
			assert.deepEqual([data.councilWord, data.dataVersion], [true, 28]);
			const got = await p.take(jobId, data, { started: true });
			assert.deepEqual([got.result?.outcome, got.result?.reason, got.result?.budgetReserved], ["policy", "council-word-late", false], how);
		}
		assert.deepEqual([p.seen.started, p.seen.reserved, p.seen.records.length, await misses(w), w.stopped.length], [[], 0, 4, 0, 0], how);
		assert.deepEqual([...new Set(p.seen.texts)], [COUNCIL_LATE_COMMENT], how);
		if (how === "the run asked something new") assert.equal((await w.runtime.personSays({ job: (await queue.getJob(jobs[0].jobId)).data })), null, "and the new question is still open");
	}
});

test("a bare word where no council settled anything, or where something waits for it, keeps the window as it was (issue #1241)", { skip }, async (t) => {
	for (const how of ["nothing was settled", "another item", "a question waits", "a bot's or nobody's"]) {
		const { queue } = await ownQueue(t);
		const w = await decideWorld("question", { live: true });
		if (how !== "nothing was settled") await w.decide();
		if (how === "a question waits") await w.askAgain({ key: "limits-2", text: "And for the old keys?" });
		const send = async (body) => { const { job } = received(w, {}, `@pi ${body}`).got; return enqueueForgeJob(queue, "github", { ...job, ...(how === "another item" ? { target: { ...job.target, number: 9 } } : {}), ...(how.startsWith("a bot") ? { trigger: { ...job.trigger, sender: { id: null } } } : {}) }); };
		const first = await send("also look at the tests");
		for (const body of ["/choose per-account", "/choose per-key", "/approve", "/decline no"]) assert.deepEqual([await send(body)].map((r) => [r.deduplicated, r.survivingJobId, r.survivor]), [[true, first.jobId, "live"]], `${how} ${body}`);
	}
});

test("a no whose council could not be read is tried again by the queue and starts no run, and one nobody sent is no person's (issue #1241)", { skip }, async () => {
	const w = await decideWorld("question");
	await w.decide();
	const { trigger, ...rest } = received(w, {}, "@pi /choose per-account").got.job;
	const p = pickup(w, { councilRuntime: { personSays: async () => ({ error: true }) } });
	const failed = await p.take("gh-no", { ...rest, kind: "github", trigger });
	assert.deepEqual([failed.error, failed.moved, p.seen.started, await misses(w)], ["InfraRetry", [], [], 0]);
	assert.equal(await w.runtime.personSays({ job: { ...rest, kind: "github", trigger: { ...trigger, sender: { id: null } } } }), null);
	assert.equal(await misses(w), 0);
});

test("who may answer is said in the words of each forge's own gate (issue #1241)", () => {
	assert.deepEqual(["github", "gitlab", "forgejo", "azure"].map(councilRepliers), ["an owner, member or collaborator", "a member with the Developer role or higher", "somebody with write access", "somebody who may start its jobs"]);
});
