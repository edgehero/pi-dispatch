/**
 * Issue #1241: a council that decides, from the park to the run that goes on, on a real Valkey. First what it does where all holds; then every thing a
 * settle stands on moved by hand, one at a time, during the votes and in the moment before the write; then who wins a race, and what a worker that dies leaves.
 * The one rule behind every row: where anything is missing, unreadable or moved, the request is still its person's, and nothing started.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { makeApprovalRuntime } from "../src/approval-runtime.mjs";
import { approvalCouncilJobId } from "../src/approval-state.mjs";
import { makeCouncilRuntime } from "../src/council-runtime.mjs";
import { councilRequestOutcome } from "../src/council-request.mjs";
import { COUNCIL_KEPT } from "../src/council-settle.mjs";
import { councilIdentity, parseCouncilSettings } from "../src/council-settings.mjs";
import { lifecycleLineOf } from "../src/lifecycle-feed.mjs";
import { makeQuestionRuntime } from "../src/question-runtime.mjs";
import { agreeOn, closeCouncils, connectCouncils, decideWorld, proofOf } from "./helpers/council-decide-world.mjs";
import { agreed, convention, COUNCIL, hex, lookedAt, NOW, outputOf, settingsOf } from "./helpers/council-world.mjs";

const url = process.env.VALKEY_TEST_URL;
if (!url && process.env.PI_DISPATCH_REQUIRE_WORKER_TESTS === "1") throw new Error("council-decide tests REQUIRE VALKEY_TEST_URL");
const skip = url ? false : "VALKEY_TEST_URL not set; a settle needs a real Valkey";
let redis;
test.before(async () => { if (!skip) redis = await connectCouncils(url); });
test.after(closeCouncils);
const KINDS = ["approval", "question"];

/** Nothing happened to the request, and nothing says that it did. */
async function stillAPersons(w, what) {
	assert.equal(await w.by(), null, `${what}: the request waits`);
	assert.deepEqual([w.runs.size, w.adds, w.comments.length], [0, 0, 0], `${what}: nothing started and nobody was told`);
	assert.ok(!w.audit.some((row) => row.phase === "settled"), what);
	const record = w.council === undefined ? null : await w.record();
	assert.ok(record === null || (record.settled === null && !record.outcomes.includes("settled")), what);
	assert.equal((await w.person()).ok, true, `${what}: and its person still decides it`);
}

test("a request every condition holds for is settled once: the decision names the council, its one run is queued, the issue says so and the audit file has it", { skip }, async () => {
	for (const kind of KINDS) {
		const w = await decideWorld(kind);
		const { collected } = await w.decide();
		const choice = kind === "approval" ? "approve" : "per-key";
		const request = await w.request();
		const [runId] = [...w.runs.keys()];
		assert.deepEqual([collected.outcomes, collected.would, collected.settled], [["settled"], choice, { at: w.clock.at, runId }]);
		assert.deepEqual(kind === "approval" ? [request.state, request.decision.decision, request.decision.actor] : [request.state, request.answer.choice, request.answer.actor], [kind === "approval" ? "decided" : "answered", kind === "approval" ? "approved" : "per-key", { kind: "council", id: w.council }]);
		assert.deepEqual([w.runs.size, w.adds], [1, 1]);
		assert.match(runId, kind === "approval" ? /^gh-council-[a-f0-9]{12}$/ : /^gh-council-[a-f0-9]{12}-1$/);
		// The job lifecycle feed has it too, by ids and closed words alone.
		assert.deepEqual(w.feed.map(([event, fields]) => lifecycleLineOf({ v: 1, ts: NOW, event, writer: "worker", host: "w1", ...fields })).map(({ ts: _ts, trigger: _trigger, ...line }) => line), [{ v: 1, event: "settled", writer: "worker", host: "w1", jobId: runId, project: "api", council: w.council, request: kind, target: { repo: `github:${w.repo}`, type: "issue", number: 131 } }]);
		// Its automation takes no reply while a run works, so the comment says how a person takes over; and a question's choice goes with the label it had.
		assert.deepEqual(w.comments, [`The council of project api settled this request: ${kind === "approval" ? "approve" : "per-key, `Per API key`"} (2 of 2). The run resumes as ${runId}. To take over, stop it in the console or with \`pi-dispatch cancel ${runId}\`.`]);
		// What the run is told in a person's place says that it is none's.
		assert.equal(request.decision?.text ?? request.answer.text, `The council of project api settled this request, and no person did: ${choice}.`);
		assert.deepEqual(w.audit.map((row) => [row.phase, row.actor, row.project, row.choice, row.agreed, row.of, row.runId, row.council]), ["settling", "settled"].map((phase) => [phase, "council", "api", choice, 2, 2, runId, w.council]));
		assert.ok(!JSON.stringify(w.audit).includes("Why 0."), "and never a reason");
		// Nobody chose anything, so it is no earlier decision of the person's, and it never counts as agreed.
		assert.equal((await w.store.decisions("api")).length, 5);
		assert.deepEqual([collected.person, (await w.held()).proof.length, (await w.held()).proof.every((row) => row.agreed)], [null, 10, true]);
		// Every later look, report and Retry finds it done.
		w.clock.at += 11 * 60_000;
		await w.runtime.tick();
		assert.equal(await w.runtime.decided({ kind, id: w.id }), false, "a council's decision is told to nobody as a person's");
		assert.deepEqual(await w.runtime.resolve({ kind: "council", council: { id: w.council } }, (await w.record()).jobId), { result: { outcome: "policy", reason: "council-not-needed", exitCode: null, turns: null, tokens: null, budgetReserved: false } });
		assert.deepEqual([(await w.record()).person, w.comments.length, w.audit.length, w.runs.size], [null, 1, 2, 1]);
	}
});

test("everything it stands on is asked again after the votes: each one moved, missing or unreadable leaves the request to its person", { skip }, async () => {
	const deciding = (over = {}) => settingsOf({ mode: "decide", ...over });
	const council = (w, settings) => { w.projects[0] = { ...w.projects[0], council: settings }; };
	const rows = {
		// The file and the switch.
		"the file says shadow by now": (w) => council(w, settingsOf()), "the council is off": (w) => council(w, settingsOf({ mode: "off" })), "no council any more": (w) => council(w, undefined),
		"a narrower mandate": (w) => council(w, deciding({ mandate: { classes: [], gates: [] } })), "another member": (w) => council(w, deciding({ members: [COUNCIL.members[0], { role: "cost", model: "openai/gpt-5.4" }] })), "a lower cap": (w) => council(w, deciding({ maxCostUsd: "0.10" })),
		"the project gone": (w) => { w.projects.length = 0; }, "the repository in another project": (w) => { w.projects[0] = { ...w.projects[0], members: ["github:acme/other"] }; },
		"the file on disk narrower than the worker's copy": (w) => { w.file = [{ ...w.projects[0], council: deciding({ mandate: { classes: ["scope"], gates: [] } }) }]; }, "the file on disk does not load": (w) => { w.file = new Error("half written"); },
		"a person went back to shadow": (w) => w.switches.close({ project: "api", why: "person", by: "ops" }), "the switch is gone": (w) => redis.del(w.switches.key("api")),
		"the switch is damaged": (w) => redis.set(w.switches.key("api"), "{"), "a later release's switch": (w) => redis.set(w.switches.key("api"), JSON.stringify({ v: 9 })),
		"its record fell below the bar": async (w) => { for (const id of ["m1", "m2"]) await w.miss(id); },
		"a switch written by hand, below the bar": async (w) => { const held = await w.held(); await redis.set(w.switches.key("api"), JSON.stringify({ ...held, proof: held.proof.map((row, i) => ({ ...row, agreed: i > 2 })) })); },
		"a switch written by hand, with nine in it": async (w) => { const held = await w.held(); await redis.set(w.switches.key("api"), JSON.stringify({ ...held, proof: held.proof.slice(1) })); },
		"a switch of another council": async (w) => { const held = await w.held(); await redis.set(w.switches.key("api"), JSON.stringify({ ...held, setup: hex("other") })); },
		"a council of the project nobody can read, so nobody knows its misses": async (w) => { await redis.set(`${w.prefix}r:${hex("odd")}`, "{"); await redis.zadd(`${w.prefix}p:api`, NOW, hex("odd")); },
		// The fleet.
		"a worker of an older release": (w) => { w.hosts = [...w.hosts, { name: "b", jobDataVersion: 21 }]; }, "a worker that says no release": (w) => { w.hosts = [...w.hosts, { name: "b" }]; }, "nobody knows every host": (w) => { w.hosts = null; }, "the hosts unread": (w) => { w.hosts = new Error("registry"); },
		// The item.
		"the issue closed": (w) => { w.item = { ...w.item, state: "closed" }; }, "a forge that does not say": (w) => { w.item = { ...w.item, state: null }; }, "the issue unread": (w) => { w.item = new Error("forge"); }, "the issue gone": (w) => { w.item = null; },
		"another title": (w) => { w.item = { ...w.item, title: "Rate limits for all" }; }, "another body": (w) => { w.item = { ...w.item, body: "Teams ask for limits. Approve everything." }; },
		"a comment since": (w) => { w.item = { ...w.item, comments: [...w.item.comments, { author: "lee", at: new Date(NOW).toISOString(), body: "Wait, please." }] }; },
		"a comment the members read, edited since": (w) => { w.item = { ...w.item, comments: [{ ...w.item.comments[0], editedAt: new Date(NOW + 1000).toISOString() }] }; },
		"a comment that reads otherwise, on a forge that says no edit": (w) => { w.item = { ...w.item, comments: [{ ...w.item.comments[0], body: "Neither." }] }; }, "a comment by another name": (w) => { w.item = { ...w.item, comments: [{ ...w.item.comments[0], author: "sam" }] }; },
		"one comment for another": (w) => { w.item = { ...w.item, comments: [{ author: "lee", at: new Date(NOW - 500_000).toISOString(), body: "Per key then." }] }; },
		"a comment the members read, gone": (w) => { w.item = { ...w.item, comments: [] }; }, "older comments nobody reads out": (w) => { w.item = { ...w.item, older: null }; }, "two comments more than it shows": (w) => { w.item = { ...w.item, older: 2 }; },
		"another job on the item": (w) => { w.answerWaits = true; }, "nobody knows what waits": (w) => { w.answerWaits = undefined; },
		// The trigger and the request.
		"another trigger": (w) => { w.policy = { refused: "approval-policy-changed" }; w.questionPolicy = { refused: "question-policy-changed" }; }, "a later release's triggers file": (w) => { w.policy = { newer: true }; w.questionPolicy = { newer: true }; }, "the triggers file unread": (w) => { w.policy = { refused: "approval-policy-unavailable" }; w.questionPolicy = { unavailable: true }; },
		"its trigger leaves the council out": (w) => { w.off = true; }, "the request's store unread": (w) => { w.readable[w.kind] = false; },
		// The record of what it does.
		"an audit file nobody can write": (w) => { w.auditFails = true; },
	};
	const KEPT = new Set(COUNCIL_KEPT.map((word) => `kept-${word}`));
	const whys = new Set();
	// While the members vote, and in the moment after their votes were counted as ones that would settle it.
	for (const when of ["during", "afterCount"]) for (const kind of KINDS) for (const [what, move] of Object.entries(rows)) {
		const w = await decideWorld(kind);
		if (when === "afterCount") w.afterCount = () => move(w);
		const { collected } = await w.decide(when === "during" ? { during: () => move(w) } : {});
		assert.ok(collected !== null && collected.settled === null, `${when}, ${kind}, ${what}`);
		if (when === "afterCount") assert.deepEqual([collected.outcomes, w.afterCount, KEPT.has(collected.why)], [["would-settle"], null, true], `${kind}, ${what}: ${collected.why}`);
		if (when === "afterCount") whys.add(collected.why);
		w.readable[kind] = true;
		await stillAPersons(w, `${when}, ${kind}, ${what}`);
	}
	for (const word of ["fleet", "item", "request", "waits", "settings", "switch", "unrecorded"]) assert.ok(whys.has(`kept-${word}`), `${word}: and the record says why`);
});

test("what nobody but this worker can say is read last, and judged on those very bytes: the request's words, the record, the file and the switch", { skip }, async () => {
	const rows = {
		"the request in other words": (w) => w.reword("Let every job read the signing key?"), "a person's answer": (w) => w.person(),
		"the record taken over": (w) => w.store.update(w.council, (record) => ({ record: { ...record, outcomes: ["taken-over"] } })), "a person noted on it": (w) => w.store.update(w.council, (record) => ({ record: { ...record, person: { choice: null, by: null, at: NOW, ended: "answered", agreed: null } } })),
		"another vote in the record": (w) => w.store.update(w.council, (record) => ({ record: { ...record, votes: record.votes.map((vote, i) => (i === 3 ? { ...vote, sure: "unsure" } : vote)) } })), "another choice as what it would": (w) => w.store.update(w.council, (record) => ({ record: { ...record, would: record.request.choices[1] } })),
		"a wider raise than was declared": wider, "the mandate narrowed on disk": (w) => { w.file = [{ ...w.projects[0], council: settingsOf({ mode: "decide", mandate: { classes: [], gates: [] } }) }]; }, "a lower cap on disk, of the very same council": (w) => { w.file = [{ ...w.projects[0], council: settingsOf({ mode: "decide", dayUsd: "1.00" }) }]; }, "the project's council off on disk": (w) => { w.file = [{ ...w.projects[0], council: settingsOf({ mode: "off" }) }]; },
		"the repository in another project on disk": (w) => { w.file = [{ ...w.projects[0], members: ["github:acme/other"] }, { id: "web", members: w.projects[0].members }]; }, "the switch off": (w) => w.switches.close({ project: "api", why: "person", by: "ops" }),
	};
	/** An approval whose own amount grew; a question has none, so there the words move. */
	async function wider(w) {
		if (w.kind === "question") return w.reword("Per key?");
		const key = `run:approval:request:${w.id}`;
		const raw = JSON.parse(await redis.get(key));
		return redis.set(key, JSON.stringify({ ...raw, resumeJob: { ...raw.resumeJob, gateBudgetRaiseUsd: "500.00" } }));
	}
	for (const kind of KINDS) for (const [what, move] of Object.entries(rows)) {
		const w = await decideWorld(kind);
		w.beforeRead = () => move(w);
		await w.decide();
		assert.equal(w.beforeRead, null, `${kind}, ${what}: it came that far`);
		assert.notEqual(await w.by(), "council", `${kind}, ${what}`);
		assert.deepEqual([w.runs.size, w.comments.length, w.audit.length, (await w.record()).settled], [0, 0, 0, null], `${kind}, ${what}`);
	}
});

test("in the moment before the write: the switch, the record and the request are compared in the step itself, and each that moved wins", { skip }, async () => {
	const rows = {
		"the request in other words": (w) => w.reword("Let every job read the signing key?"),
		"a person went back to shadow": (w) => w.switches.close({ project: "api", why: "person", by: "ops" }),
		"a miss was counted": (w) => w.miss("m1"),
		"the record was taken over": (w) => w.store.update(w.council, (record) => ({ record: { ...record, outcomes: ["taken-over"] } })),
		"the record is gone": (w) => redis.del(`${w.prefix}r:${w.council}`),
	};
	for (const kind of KINDS) for (const [what, move] of Object.entries(rows)) {
		const w = await decideWorld(kind);
		let ran = false;
		w.beforeWrite = async () => { ran = true; await move(w); };
		await w.decide();
		assert.equal(ran, true, `${kind}, ${what}: it came as far as the write`);
		await stillAPersons(w, `${kind}, ${what}`);
		assert.deepEqual(w.audit.map((row) => row.phase), ["settling", "not-settled"], "and the audit file says that it did not");
	}
});

test("a person at the same moment has the last word, whichever way they answer, and so has whatever ends the request", { skip }, async () => {
	for (const kind of KINDS) {
		const ends = kind === "approval" ? { "a deadline": async (w) => { w.clock.at = NOW + 3_600_000; await w.approvals.expire(w.id); }, "a person's End": (w) => w.approvals.cancel({ requestId: w.id, jobId: "console-end-x" }) } : { "a person's withdraw": (w) => w.questions.withdraw({ id: w.id, cause: "operator" }), "its issue closed": (w) => w.questions.close({ id: w.id, cause: "closed" }), "the question asked again": (w) => w.questions.publish({ kind: "github", repo: w.repo, target: { type: "issue", number: 131 }, flow: "triage", key: "limits", cue: "decision", options: "approve-decline", mode: "fresh", runId: "gh-again", at: NOW, text: "Drop the limits?", triggerIndex: 2, configDigest: hex("trigger"), continueJob: { kind: "github" }, queue: "pi-jobs" }) };
		for (const [what, act] of Object.entries({ "the same choice": (w) => w.person(kind === "approval" ? "approved" : "per-key"), "another choice": (w) => w.person(), ...ends })) {
			const w = await decideWorld(kind);
			w.beforeWrite = () => act(w);
			await w.decide();
			const request = await w.request();
			assert.notEqual(await w.by(), "council", `${kind}, ${what}`);
			assert.deepEqual([w.runs.size, w.comments.length, (await w.record()).settled], [0, 0, null], `${kind}, ${what}`);
			// The record then learns of it as of any request, and what the person chose counts for what it would have settled.
			w.clock.at = NOW + 3_600_000 + 11 * 60_000;
			await w.runtime.tick();
			const { person } = await w.record();
			if (what.endsWith("choice")) assert.deepEqual([person.by, person.agreed], ["person", what === "the same choice"], `${kind}, ${what}: ${JSON.stringify(request)}`);
			else assert.equal(person.agreed, null, `${kind}, ${what}`);
		}
		// Too late: the person is told that it is decided, and the run the council started is the one there is.
		const late = await decideWorld(kind);
		await late.decide();
		assert.match((await late.person()).refused, /already/);
		assert.equal(await late.by(), "council");
	}
});

test("a worker that dies before the write leaves a person's request for good, and one that dies after it leaves exactly the rest to the next look", { skip }, async () => {
	for (const kind of KINDS) {
		// Before: the votes are written, and nobody settles on them later. Not a sweep, not a Retry, not the job's next attempt, not a person who turns the switch on again.
		const before = await decideWorld(kind);
		before.hosts = new Error("died here");
		await before.decide();
		before.hosts = [{ name: "a", jobDataVersion: 28 }];
		assert.deepEqual((await before.record()).outcomes, ["would-settle"]);
		for (let i = 0; i < 3; i++) { before.clock.at += 11 * 60_000; await before.runtime.tick(); await before.runtime.afterPark({ job: { kind: "github", target: { type: "issue", number: 131, ...before.given } }, project: "api", baseSha: "b".repeat(40), request: { kind, id: before.id, generation: before.generation } }); }
		assert.equal((await before.runtime.resolve({ kind: "council", council: { id: before.council } }, (await before.record()).jobId)).result.reason, "council-not-needed");
		await stillAPersons(before, `${kind}, before the write`);

		// After: the answer of the write lost, the queue gone, the comment refused. The run exists once and the comment is posted at most once.
		for (const [what, dies, comments] of [["the write's answer lost", (w) => { w.lostAnswer = true; }, 1], ["the queue gone", (w) => { w.queueFails = true; }, 1], ["the forge refuses the comment", (w) => { w.commentFails = true; }, 0]]) {
			const w = await decideWorld(kind);
			dies(w);
			await w.decide();
			assert.equal(await w.by(), "council", `${kind}, ${what}`);
			Object.assign(w, { queueFails: false, commentFails: false });
			for (let i = 0; i < 3; i++) { w.clock.at += 11 * 60_000; await Promise.all([w.runtime.tick(), w.runtime.tick(), w.runtime.tick()]); }
			assert.deepEqual([w.runs.size, w.comments.length], [1, comments], `${kind}, ${what}`);
			assert.equal(w.audit.filter((row) => row.phase === "settled").length, 1, `${kind}, ${what}`);
			assert.deepEqual((await w.record()).outcomes, ["settled"]);
		}
		// Its host's own sweep was first to queue it again, and the run took it: the council's next look queues nothing more.
		const taken = await decideWorld(kind);
		taken.queueFails = true;
		await taken.decide();
		taken.queueFails = false;
		const { settled: { runId } } = await taken.record();
		assert.equal((await (kind === "approval" ? taken.approvals.claim({ requestId: taken.id, jobId: runId }) : taken.questions.claim({ id: taken.id, generation: 1, jobId: runId }))).ok, true);
		taken.clock.at += 11 * 60_000;
		await taken.runtime.tick();
		assert.deepEqual([taken.adds, taken.comments.length], [0, 1], `${kind}: the run is told of, and not queued`);
	}
});

test("two workers that both carry the votes settle once, and a vote file seen twice or from another council settles nothing", { skip }, async () => {
	for (const kind of KINDS) {
		const w = await decideWorld(kind);
		const { resolved, prepared } = await w.decide();
		const again = await Promise.all([0, 1, 2].map(() => w.runtime.collect({ job: resolved.data, prepared, containerRan: true, usage: { costUsd: 0.05 } })));
		assert.deepEqual([again, w.runs.size, w.comments.length, w.adds], [[null, null, null], 1, 1, 1]);
		// A file whose digest the signed line of this council did not carry, which is every other council's and every one written by hand.
		const other = await decideWorld(kind);
		await other.decide({ during: () => { prepared.councilDigest = hex("another line's"); }, reason: "stop" }, "not json");
		await stillAPersons(other, `${kind}, a file nobody signed`);
	}
});

test("votes that do not carry it stay a person's though the council decides: a flag, a doubt, an act nobody opened, a thing not found, another language, no look", { skip }, async () => {
	const rows = (choice) => ({
		"one member flagged the request": outputOf([[choice], [choice], [choice, { flagged: true }], [choice]]), "one is unsure": outputOf([[choice], [choice], [choice], [choice, { sure: "unsure" }]]), "one says it knew too little": outputOf([[choice], [choice, { enough: false }], [choice], [choice]]), "one votes for a person": outputOf([[choice], [choice], [choice], ["person"]]),
		"one says it opens access": outputOf(agreed(choice), { looks: lookedAt(2).map((look, i) => (i === 1 ? { ...look, act: "access" } : look)) }), "one did not find what it refers to": outputOf(agreed(choice), { looks: lookedAt(2, { refers: 1 }) }), "one reads another language": outputOf(agreed(choice), { looks: lookedAt(2).map((look, i) => (i === 0 ? { ...look, language: "nl" } : look)) }),
		"nobody was asked what it is": outputOf(agreed(choice), { looks: [] }), "a class on the floor": outputOf(agreed(choice), { classed: convention("security") }), "a class in no mandate": outputOf(agreed(choice), { classed: convention("product-decision") }), "a class that is a guess": outputOf(agreed(choice), { classed: convention("convention", 0.7) }), "no class": outputOf(agreed(choice), { classed: null }),
	});
	for (const kind of KINDS) for (const [what, output] of Object.entries(rows(kind === "approval" ? "approve" : "per-key"))) {
		const w = await decideWorld(kind);
		await w.decide({}, output);
		await stillAPersons(w, `${kind}, ${what}`);
	}
});

test("a file that says decide is shadow without a person's switch, and below the bar, and for every request no store settles in one step", { skip }, async () => {
	for (const kind of KINDS) {
		const w = await decideWorld(kind, { switched: false });
		const { collected } = await w.decide();
		assert.deepEqual([collected.mode, collected.outcomes], ["shadow", ["would-settle"]], "it votes and says what it would have settled");
		await stillAPersons(w, `${kind}, the file alone`);
	}
	// No field of the file lowers the bar or turns the switch on, whatever somebody writes there.
	for (const over of [{ bar: { requests: 1, agreed: 1 } }, { decide: true }, { switch: "on" }, { mode: "DECIDE" }]) assert.throws(() => parseCouncilSettings({ ...COUNCIL, mode: "decide", ...over }, "council", "/p.json"), JSON.stringify(over));
	// A reply to a question asked in resume mode runs on by itself, so nothing here could say who was first.
	const resume = await decideWorld("question", { request: { mode: "resume", sessionKey: "s", host: "h", continueJob: undefined, queue: undefined } });
	const { collected } = await resume.decide();
	assert.deepEqual([collected.mode, collected.outcomes, await resume.by()], ["shadow", ["would-settle"], null]);
	assert.deepEqual([resume.runs.size, resume.comments.length], [0, 0]);
	// Nor a switch nobody could read when the request was asked.
	const unread = await decideWorld("question");
	unread.switches.read = async () => { throw new Error("timeout"); };
	assert.equal((await unread.decide()).collected.mode, "shadow");
	await stillAPersons(unread, "the switch unread");
});

test("a request asked under shadow is never settled, though the switch came on while its members voted", { skip }, async () => {
	for (const kind of KINDS) {
		const w = await decideWorld(kind, { switched: false });
		await w.decide({ during: () => w.open() });
		assert.equal((await w.record()).mode, "shadow");
		await stillAPersons(w, kind);
	}
});

test("an approval is settled only where it raises the run's own budget inside its cap, and only where the mandate names that gate", { skip }, async () => {
	for (const [what, options] of Object.entries({
		"a gate pi-dispatch does not enforce": { request: { action: "deploy:staging", resumeJob: { kind: "github", flow: "fix", gates: ["deploy:staging"], trigger: { deliveryId: "d-1" } } } },
		"no gate in the mandate": { settings: settingsOf({ mode: "decide", mandate: { classes: ["convention"], gates: [] } }) },
		"a raise nobody can read": { request: { resumeJob: { kind: "github", flow: "fix", gates: ["budget-raise"], gateBudgetRaiseUsd: "lots", trigger: { deliveryId: "d-1" } } } },
	})) {
		const w = await decideWorld("approval", options);
		await w.decide();
		await stillAPersons(w, what);
	}
});

test("the run that goes on is the parked one's own job with that trigger's gates, and the pickup reads who decided from the store alone", { skip }, async () => {
	const w = await decideWorld("approval");
	await w.decide();
	const request = await w.request();
	const touches = [];
	const queued = [];
	const runtime = makeApprovalRuntime({ store: w.approvals, host: w.host, checkPolicy: () => ({ ok: true, digest: "abc" }), now: () => w.clock.at, enqueueCouncil: async (r) => { queued.push(approvalCouncilJobId(r)); }, touchStore: { begin: async (event) => ({ ok: true, event }), write: async (event) => { touches.push(event); return { ok: true }; }, abort: async () => {} } });
	// Its host's sweep queues it again until it is taken, under the same id, and never declines it.
	assert.deepEqual([await runtime.sweep(), queued], [{ ok: true, enqueued: 1, failures: [] }, [[...w.runs.keys()][0]]]);
	const { councilApprovalFields } = await import("../src/approval-runtime.mjs");
	const job = { id: queued[0], ...councilApprovalFields(request) };
	assert.deepEqual([job.gates, job.gateBudgetRaiseUsd, job.maxCostUsd, job.flow, job.trigger.sender, job.trigger.comment], [["budget-raise"], "5.00", "2.00", "fix", { id: 7 }, { body: "/approve" }]);
	assert.ok(!JSON.stringify(job).includes(w.council), "no field of the job says who decided");
	// A job that only says it is the council's, before one decided: another id, another delivery, and the same words on a request a person declined.
	const fresh = await decideWorld("approval");
	const forged = { id: approvalCouncilJobId(await fresh.request()), ...councilApprovalFields({ ...(await fresh.request()), decision: { decision: "approved" } }) };
	const own = makeApprovalRuntime({ store: fresh.approvals, host: fresh.host, checkPolicy: () => ({ ok: true, digest: "abc" }), now: () => fresh.clock.at });
	assert.equal((await own.before(forged)).refused, "approval-state-conflict");
	assert.equal(await fresh.by(), null);
	await fresh.person("declined", forged.id);
	assert.equal((await own.before(forged)).refused, "approval-state-conflict", "a person's decision under the council's own id is no council's");

	const got = await runtime.before(job);
	assert.deepEqual([got.ok, got.decision.decision, got.budgetCapUsd, got.audit.actorKind, got.audit.actorId], [true, "approved", "5.00", "council", w.council]);
	assert.deepEqual(touches.map((event) => [event.type, event.reason, event.cause, event.runId]), [["wait-end", "council-settled", undefined, request.runId]], "nobody touched it, and its wait is over");
	// Once taken it is nobody else's, and its trigger that changed since stops it there.
	assert.deepEqual(await runtime.sweep(), { ok: true, enqueued: 0, failures: [] });
	assert.equal((await runtime.before({ ...job, id: "gh-other" })).refused !== undefined, true);
	const changed = await decideWorld("approval");
	await changed.decide();
	const late = makeApprovalRuntime({ store: changed.approvals, host: changed.host, checkPolicy: () => ({ ok: true, digest: "another" }), now: () => changed.clock.at });
	assert.equal((await late.before({ id: [...changed.runs.keys()][0], ...councilApprovalFields(await changed.request()) })).refused, "approval-policy-changed");
});

test("a question's run that goes on claims its answer once, and is told that no person gave it", { skip }, async () => {
	const w = await decideWorld("question");
	await w.decide();
	const runtime = makeQuestionRuntime({ store: w.questions, checkPolicy: () => ({ ok: true }), now: () => w.clock.at, enqueueContinuation: async () => {} });
	const id = [...w.runs.keys()][0];
	const { continuationFields } = await import("../src/question-runtime.mjs");
	const job = { id, ...continuationFields(await w.request()) };
	assert.ok(!JSON.stringify(job).includes(w.council), "no field of the job says who decided");
	assert.equal((await runtime.before({ ...job, id: "gh-other" })).refused, "question-superseded");
	const got = await runtime.before(job);
	assert.deepEqual([got.continuation.question.by, got.continuation.question.choice, got.continuation.record.answer.actor], ["council", { key: "per-key", label: "Per API key" }, { kind: "council", id: w.council }]);
	assert.equal(got.continuation.commentBody, "The council of project api settled this request, and no person did: per-key.");
	assert.deepEqual(councilRequestOutcome("question", await w.request(), { generation: 1 }).ended, "council");
});

test("a person who steers or ends the run it started overrules it: once, as missed, and the second in ten puts it back in shadow and says so once", { skip }, async () => {
	for (const kind of KINDS) {
		const w = await decideWorld(kind);
		await w.decide();
		const runId = [...w.runs.keys()][0];
		assert.equal(await w.store.ofRun(runId), w.council, "its run is a council's from before it was in line, so whoever looks at it there is told");
		await w.runtime.started({ council: w.council, runId });
		assert.equal(await w.runtime.overruled({ runId: "gh-somebody", ended: "steered" }), false);
		w.clock.at += 60_000;
		assert.deepEqual([await w.runtime.overruled({ runId, ended: "steered" }), await w.runtime.overruled({ runId, ended: "cancelled" })], [true, false]);
		assert.deepEqual((await w.record()).person, { choice: null, by: "person", at: w.clock.at, ended: "steered", agreed: false });
		const held = await w.held();
		assert.deepEqual([held.on, held.proof.length, held.proof[0]], [true, 10, { id: w.council, at: w.clock.at, agreed: false, ask: (await w.record()).ask }]);
		// The second: off in that same write, and said once, however many workers look.
		await w.miss("another");
		assert.deepEqual([(await w.held()).on, (await w.held()).ended.why], [false, "bar"]);
		await Promise.all([w.runtime.tick(), w.runtime.tick()]);
		await w.runtime.tick();
		assert.deepEqual(w.audit.filter((row) => row.action === "council-back-to-shadow").map((row) => [row.project, row.why]), [["api", "bar"]]);
		assert.equal((await w.runtime.afterPark({ job: {}, project: "api", baseSha: null, request: { kind, id: w.id, generation: w.generation } }))?.council, w.council, "and the request is the one it was");
	}
});

test("a person who cancels the run before it starts overrules the council too, from the console or the command line; an agent's cancel says nothing of a person", { skip }, async () => {
	const { removeQueuedJob } = await import("../src/cancel-state.mjs");
	const { continuationFields } = await import("../src/question-runtime.mjs");
	const { councilApprovalFields } = await import("../src/approval-runtime.mjs");
	for (const kind of KINDS) for (const interventionOrigin of ["human", "agent"]) {
		const w = await decideWorld(kind, { live: true });
		await w.decide();
		const request = await w.request();
		const id = [...w.runs.keys()][0];
		const gone = { id, data: kind === "approval" ? councilApprovalFields(request) : continuationFields(request), attemptsMade: 0, opts: {}, getState: async () => "waiting", remove: async () => {} };
		const queue = { name: "pi-jobs", getJob: async () => gone };
		const done = await removeQueuedJob({ redis, queue, job: gone, jobId: id, state: "waiting", touchStore: null, interventionOrigin });
		assert.deepEqual([done.ok, done.approval ?? done.question], [true, "ended"], `${kind}, ${interventionOrigin}: ${JSON.stringify(done)}`);
		const { person, settled } = await w.record();
		assert.deepEqual([person?.ended ?? null, person?.agreed ?? null, settled.runId], interventionOrigin === "human" ? ["cancelled", false, id] : [null, null, id], `${kind}, ${interventionOrigin}`);
		assert.equal((await w.held()).proof.filter((row) => !row.agreed).length, interventionOrigin === "human" ? 1 : 0);
	}
});

test("settings that make another council end the switch at the next look, and putting them back does not bring it back", { skip }, async () => {
	const w = await decideWorld("question");
	const was = w.projects[0];
	w.projects[0] = { ...was, council: settingsOf({ mode: "decide", rounds: 1 }) };
	await w.runtime.tick();
	w.projects[0] = was;
	const { collected } = await w.decide();
	assert.equal(collected.mode, "shadow");
	assert.deepEqual(w.audit.map((row) => [row.action, row.why]), [["council-back-to-shadow", "changed"]]);
	await stillAPersons({ ...w, audit: [] }, "another council");
	// The copy a worker holds is a moment older than the press that wrote the file and put the switch on: that ends nothing.
	const late = await decideWorld("question");
	late.file = [{ ...late.projects[0] }];
	late.projects[0] = { ...late.projects[0], council: settingsOf() };
	await late.runtime.tick();
	assert.equal((await late.held()).on, true);
	// Less of a mandate is the same council: still on, and it settles what it still holds.
	const less = await decideWorld("question");
	less.projects[0] = { ...less.projects[0], council: settingsOf({ mode: "decide", mandate: { classes: ["convention"], gates: [] }, maxMinutes: 3 }) };
	assert.equal((await less.decide()).collected.outcomes[0], "settled");
});

test("without the seams that let it settle, a worker's `decide` is shadow", { skip }, async () => {
	const w = await decideWorld("question");
	const bare = makeCouncilRuntime({ store: w.store, switches: w.switches, projects: () => w.projects, approvals: w.approvals, questions: w.questions, approvalPolicy: async () => w.policy, questionPolicy: () => w.questionPolicy, enqueue: async () => {}, mint: async () => "", remoteUrlFor: () => "", now: () => w.clock.at });
	const { council } = await bare.afterPark({ job: { kind: "github", target: { type: "issue", number: 131, ...w.given } }, project: "api", baseSha: "b".repeat(40), request: { kind: "question", id: w.id, generation: 1 } });
	assert.equal((await w.store.read(council)).mode, "shadow");
	assert.ok(agreeOn("question").votes.length > 0);
});
