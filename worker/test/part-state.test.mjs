import assert from "node:assert/strict";
import { test } from "node:test";
import { PART_FACTS_MAX, partAt, partFactOf, partInWeek, withPartFact } from "../src/part-state.mjs";

// Issue #1668: the state of a part is one fold over its facts. Days count from Monday 5 October 2026.
const D = (n) => Date.UTC(2026, 9, 5) + n * 86_400_000;
const sha = (c) => c.repeat(40);
const part = (...facts) => ({ named: D(0), facts: facts.map(([day, k, more]) => partFactOf({ k, at: D(day), ...more })) });
const states = (p, ...days) => days.map((d) => partAt(p, D(d)).state);
const week = (n) => ({ fromMs: D(n * 7), toMs: D(n * 7 + 7) });
const NOW = D(100);

test("from nothing to planned, built and working: only a test or a person says that it works", () => {
	const p = part([1, "work", { word: "planned" }], [2, "work", { word: "building" }], [5, "work", { word: "none" }], [6, "passed", { run: "r1" }]);
	assert.deepEqual(states(p, 0, 1, 2, 5, 6), ["none", "planned", "building", "building", "works"], "its pull request merged and it still is being built");
	assert.deepEqual(states(part([1, "work", { word: "planned" }], [2, "work", { word: "none" }]), 1, 2), ["planned", "none"], "a plan can go");
	for (const word of ["merged", "works", "done", undefined]) assert.equal(partFactOf({ k: "work", at: 1, word }), null, "no fact says merged, or done");
	assert.equal(partFactOf({ k: "merged", at: 1 }), null);
});

test("proven takes seven days and a passed test after the first; a part tested once never gets there", () => {
	assert.deepEqual(states(part([1, "passed", { run: "a" }]), 1, 8, 60), ["works", "works", "works"]);
	assert.deepEqual(states(part([1, "passed", { run: "a" }], [3, "passed", { run: "b" }]), 7, 8), ["works", "proven"], "seven days after the first");
	assert.equal(partAt(part([1, "passed", { run: "a" }], [3, "passed", { run: "b" }]), D(20)).since, D(8), "proven since that day, whoever looks when");
	assert.deepEqual(states(part([1, "passed", { run: "a" }], [12, "passed", { run: "b" }]), 11, 12), ["works", "proven"], "a second test after the week proves it then");
	const again = part([1, "passed", { run: "a" }], [2, "passed", { run: "b" }], [9, "failed", { run: "c" }], [10, "passed", { run: "d" }], [16, "passed", { run: "e" }]);
	assert.deepEqual(states(again, 8, 9, 10, 16, 17), ["proven", "broke", "works", "works", "proven"], "a break starts it over");
});

test("a step back: a failed test, and a merge that was taken back, break what worked and what a person marked", () => {
	const marked = [2, "marked", { by: "sam" }];
	for (const back of [[4, "failed", { run: "x", line: "pay answers 500" }], [4, "taken", { pull: 214, member: "github:acme/web" }]]) {
		assert.deepEqual(states(part([1, "passed", { run: "a" }], back), 3, 4), ["works", "broke"]);
		assert.deepEqual(states(part(marked, back), 3, 4, 40), ["works", "broke", "broke"]);
	}
});

test("what a person marked says so, never becomes proven, and gives way to what the tests say when it is taken off", () => {
	const p = part([1, "work", { word: "building" }], [2, "marked", { by: "sam" }]);
	assert.deepEqual([partAt(p, D(60)).state, partAt(p, D(60)).by], ["works", "sam"]);
	assert.deepEqual(states(part([1, "work", { word: "building" }], [2, "marked", { by: "sam" }], [3, "unmarked", { by: "sam" }]), 3), ["building"]);
	assert.equal(partAt(part([2, "marked", { by: "sam" }], [3, "passed", { run: "a" }]), D(4)).by, undefined, "a test says more than a mark");
	assert.deepEqual(states(part([1, "failed", { run: "a" }], [2, "marked", { by: "sam" }], [3, "unmarked", { by: "sam" }]), 1, 2, 3), ["broke", "works", "broke"], "an undo brings the failure back");
});

test("each repository answers for itself: another's passed test puts nothing right, and counts of both prove a part", () => {
	const [api, web] = [{ on: "a", member: "github:acme/api" }, { on: "w", member: "github:acme/web" }];
	const p = part([1, "failed", { run: "a1", ...api }], [2, "passed", { run: "w1", ...web }], [3, "passed", { run: "a2", ...api }], [11, "passed", { run: "w2", ...web }]);
	assert.deepEqual(states(p, 1, 2, 3, 10, 11), ["broke", "broke", "works", "works", "proven"]);
	const both = part([1, "failed", { run: "a1", ...api }], [2, "failed", { run: "w1", ...web }], [3, "passed", { run: "a2", ...api }], [4, "passed", { run: "w2", ...web }]);
	assert.deepEqual(states(both, 3, 4), ["broke", "works"], "until the last of them works again");
	const marked = part([1, "failed", { run: "a1", ...api }], [2, "marked", { by: "sam" }], [3, "passed", { run: "w1", ...web }]);
	assert.deepEqual([partAt(marked, D(40)).state, partAt(marked, D(40)).by], ["works", "sam"], "it works by a person's word alone");
	// Two repositories' tests each night, one of them failing now and then: what is left out changes no step.
	let [year, whole] = [[], []];
	for (let d = 0; d < 330; d++) for (const [i, m] of [api, web].entries()) {
		const fact = partFactOf({ k: i === 0 && d % 50 > 40 ? "failed" : "passed", at: D(d + i / 4), run: `${m.on}${d}`, ...m });
		whole.push(fact);
		year = withPartFact(year, fact);
	}
	const steps = (facts, day) => partAt({ named: D(0), facts }, D(day)).steps.map(({ state, at }) => `${state} ${at}`);
	assert.ok(year.length < 150, String(year.length));
	assert.deepEqual(steps(year, 331), steps(whole, 331));
});

test("a test of a commit from before a merge was taken back does not put it right", () => {
	const member = "github:acme/web";
	const p = part([2, "taken", { member, pull: 4 }], [3, "passed", { run: "a", member, seen: D(1) }], [5, "passed", { run: "b", member, seen: D(4) }]);
	assert.deepEqual(states(p, 2, 3, 5), ["broke", "broke", "works"]);
	assert.deepEqual(states(part([2, "failed", { run: "x", member }], [3, "passed", { run: "a", member, seen: D(1) }]), 3), ["works"], "a failed test and a passed one are told by their own order");
});

test("a mark that is taken back was never there: a part that was broken is broken since then, and no week says that it broke again", () => {
	const p = part([1, "failed", { run: "a", line: "pay answers 500" }], [15, "marked", { by: "sam" }], [15.01, "marked", { by: "kim" }], [15.02, "unmarked", { by: "kim" }]);
	assert.deepEqual([partAt(p, D(20)).state, partAt(p, D(20)).since], ["broke", D(1)]);
	const now = partInWeek(p, week(2), D(20));
	assert.deepEqual([now.state, now.since, now.broke, now.fixed, now.moved], ["broke", D(1), undefined, undefined, false]);
	const same = partInWeek(part([1, "failed", { run: "a", line: "pay answers 500" }], [2, "marked", { by: "sam" }], [3, "unmarked", { by: "sam" }]), week(0), D(5));
	assert.deepEqual([same.state, same.broke.line, same.fixed, same.ended], ["broke", "pay answers 500", undefined, undefined], "in the week it broke it says so once");
});

test("what is left out of a list changes no step, whatever two repositories, late tests, marks and merges taken back made of it", () => {
	let seed = 7;
	const random = () => { seed = (seed * 1_103_515_245 + 12_345) % 2_147_483_648; return seed / 2_147_483_648; };
	const of = (list) => list[Math.floor(random() * list.length)];
	const steps = (facts, at) => partAt({ named: 0, facts }, at).steps.map((s) => `${s.state} ${s.at} ${s.by ?? ""}`).join();
	for (let n = 0; n < 1500; n++) {
		let [thin, whole, at] = [[], [], 0];
		for (let i = 0; i < 30; i++) {
			at += Math.ceil(random() * 36) * 3_600_000;
			const k = random() < 0.75 ? "passed" : of(["failed", "taken", "marked", "unmarked", "silent"]);
			const member = of(["github:acme/api", "github:acme/web"]);
			const fact = partFactOf({ k, at, by: "sam", member, on: member.slice(-3), pull: i + 1, ...(k !== "taken" && { run: `r${i}` }), ...(k === "passed" && { seen: Math.max(0, at - Math.floor(random() * 30) * 3_600_000) }) });
			thin = withPartFact(thin, fact);
			whole.push(fact);
			assert.equal(steps(thin, at), steps(whole, at), `list ${n}, fact ${i}`);
		}
	}
	// One that proves a part once goes on doing so on the same day, though passes that never counted came first.
	const [api, web] = [{ member: "github:acme/api" }, { member: "github:acme/web" }];
	let facts = part([1, "failed", { run: "a", ...api }], [2, "passed", { run: "b", ...web }], [3, "passed", { run: "c", ...web }], [4, "passed", { run: "d", ...api }]).facts;
	for (let d = 5; d < 40; d++) facts = withPartFact(facts, partFactOf({ k: "passed", at: D(d), run: `w${d}`, ...web }));
	assert.equal(partAt({ named: D(0), facts }, D(40)).since, D(11));
	assert.equal(partInWeek({ named: D(0), facts }, week(4), NOW).moved, false);
});

test("of two breaks the one that still stands says why, and two automations that say nothing are each said once", () => {
	const [api, web] = [{ member: "github:acme/api" }, { member: "github:acme/web" }];
	const p = part([1, "failed", { run: "a", line: "api pay 500", ...api }], [3, "failed", { run: "b", line: "web button gone", ...web }], [4, "passed", { run: "c", ...api }]);
	assert.deepEqual([partInWeek(p, week(0), D(3.5)).broke.line, partInWeek(p, week(0), D(5)).broke.line, partAt(p, D(5)).since], ["api pay 500", "web button gone", D(1)]);
	const rows = [["failed", api], ["failed", web], ["failed", api], ["failed", api], ["passed", api]];
	const listed = rows.reduce((f, [k, m], i) => withPartFact(f, partFactOf({ k, at: D(i), run: `r${i}`, ...m })), []);
	assert.deepEqual(states({ named: D(0), facts: listed }, 4), ["broke"], "a failure between two of another repository's is kept");
	let facts = [];
	for (let i = 0; i < 6; i++) for (const on of ["a", "w"]) facts = withPartFact(facts, partFactOf({ k: "silent", at: D(i), sha: sha("a"), on }));
	assert.deepEqual(facts.map((f) => f.on), ["a", "w"]);
});

test("a mark taken back in a later week is that week's news, though the part is broken since long before", () => {
	const p = part([1, "failed", { run: "a", line: "pay answers 500" }], [8, "marked", { by: "sam" }], [22, "unmarked", { by: "sam" }]);
	const got = partInWeek(p, week(3), NOW);
	assert.deepEqual([got.state, got.since, got.moved, got.broke], ["broke", D(1), true, undefined]);
	assert.equal(partInWeek(p, week(4), NOW).moved, false);
});

test("no amount of work takes away what a test or a person said", () => {
	for (const said of [["marked", { by: "sam" }, "works"], ["failed", { run: "a" }, "broke"]]) {
		let facts = part([1, "work", { word: "planned" }], [2, "work", { word: "building" }], [3, said[0], said[1]]).facts;
		for (let i = 0; i < 1000; i++) facts = withPartFact(facts, partFactOf({ k: "work", at: D(4) + i * 60_000, word: i % 2 === 0 ? "none" : "building" }));
		assert.equal(facts.length, PART_FACTS_MAX);
		const at = partAt({ named: D(0), facts }, D(30));
		assert.deepEqual([at.state, at.since, at.goesOn], [said[2], D(3), true]);
		assert.deepEqual(states({ named: D(0), facts }, 2), ["building"], "and when it was first built stays");
	}
});

test("a part that works while more is built keeps its state and says so; one a test left out says since when", () => {
	const p = part([1, "passed", { run: "a", on: "main" }], [2, "work", { word: "building" }], [3, "silent", { run: "b", on: "main" }]);
	assert.deepEqual([partAt(p, D(3)).state, partAt(p, D(3)).goesOn, partAt(p, D(3)).untested], ["works", true, { since: D(1) }]);
	assert.equal(partAt(part([1, "passed", { run: "a", on: "web" }], [3, "silent", { run: "b", on: "docs" }]), D(3)).untested, undefined, "another automation's test never spoke of it");
	assert.deepEqual(partAt(part([3, "silent", { run: "b" }]), D(3)).untested, { since: null });
});

test("a week in which it broke is a broken week, also where it was put right in it", () => {
	const p = part([1, "passed", { run: "a" }], [8, "failed", { run: "b", line: "pay answers 500", merges: [214] }], [10, "passed", { run: "c", fix: 221, round: 2 }]);
	const [first, second, third] = [0, 1, 2].map((n) => partInWeek(p, week(n), NOW));
	assert.deepEqual([first.state, first.moved], ["works", true]);
	assert.deepEqual([second.state, second.ended, second.since], ["broke", "works", D(8)]);
	assert.deepEqual([second.broke.line, second.broke.merges, second.fixed.fix, second.fixed.round], ["pay answers 500", [214], 221, 2]);
	assert.deepEqual([third.state, third.broke, third.moved], ["works", undefined, false]);
	const later = part([1, "failed", { run: "b" }], [8, "passed", { run: "c" }]);
	assert.deepEqual([partInWeek(later, week(0), NOW).ended, partInWeek(later, week(1), NOW).state, partInWeek(later, week(1), NOW).fixed.at], [undefined, "works", D(8)], "put right a week later");
});

test("a week before the part was named has none, and the week that runs ends now", () => {
	const p = { named: D(8), facts: [partFactOf({ k: "work", at: D(9), word: "planned" })] };
	assert.equal(partInWeek(p, week(0), NOW), null);
	assert.equal(partInWeek(p, week(1), D(8.5)).state, "none");
	assert.equal(partInWeek(p, week(1), NOW).state, "planned");
});

test("a fact that says nothing new changes nothing, and a year of daily tests stays small without losing a step", () => {
	const facts = part([1, "passed", { run: "a" }], [2, "work", { word: "building" }]).facts;
	assert.equal(withPartFact(facts, partFactOf({ k: "passed", at: D(5), run: "a" })), facts, "the same run, written again");
	assert.equal(withPartFact(facts, partFactOf({ k: "work", at: D(5), word: "building" })), facts);
	const checks = [["passed", 1], ["passed", 2], ["failed", 3], ["passed", 4]].reduce((f, [k, day]) => withPartFact(f, partFactOf({ k, at: D(day), sha: sha("a") })), []);
	assert.deepEqual(checks.map((f) => f.k), ["passed", "failed", "passed"], "a check that ran again on one commit turned twice");
	const two = [["a", "a"], ["w", "b"], ["a", "a"], ["w", "b"]].reduce((f, [on, s], i) => withPartFact(f, partFactOf({ k: "failed", at: D(i), sha: sha(s), on, member: on })), []);
	assert.deepEqual(two.map((f) => f.on), ["a", "w"], "what two repositories' checks go on saying is each said once");
	const taken = withPartFact([], partFactOf({ k: "taken", at: D(1), member: "m" }));
	assert.equal(withPartFact(taken, partFactOf({ k: "taken", at: D(1), member: "m" })), taken);
	let year = [];
	const whole = [];
	for (let d = 0; d < 365; d++) {
		const fact = partFactOf({ k: d % 60 === 59 ? "failed" : "passed", at: D(d), run: `r${d}` });
		whole.push(fact);
		year = withPartFact(year, fact);
	}
	assert.ok(year.length < 40 && year.length < PART_FACTS_MAX, String(year.length));
	const steps = (f) => partAt({ named: D(0), facts: f }, D(366)).steps.map(({ state, at }) => `${state} ${at}`);
	assert.deepEqual(steps(year), steps(whole), "every step is where it was");
});
