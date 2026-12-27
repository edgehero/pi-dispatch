import assert from "node:assert/strict";
import { test } from "node:test";
import { mendedIn, movedWords, parseProgress, partsInWeek, partsWork, progressOf, stateCounts, weekSentence, weekWent } from "../src/progress-record.mjs";
import { parseWeek, weekOf } from "../src/week-record.mjs";

// Issue #1668: what one week was for the parts, and the sentence it is told in. Week of Monday 26 October 2026, in Amsterdam.
const WEEK = weekOf("2026-10-26", "Europe/Amsterdam");
const H = 3_600_000;
const D = (n) => WEEK.fromMs + n * 24 * H;
const WEB = "github:acme/web";
const ref = (n) => `${WEB}#${n}`;
const project = { id: "shop", members: [WEB], progress: { parts: [{ id: "checkout", name: "Checkout", label: "checkout", files: ["src/pay/**"] }, { id: "exports", name: "Exports", label: "exports" }], repair: ["bug"] } };
const kept = (...facts) => ({ named: D(-30), facts, open: 1 });
const passed = (day, run) => ({ k: "passed", at: D(day), run });
const parts = new Map([
	["checkout", kept(passed(-20, "a"), { k: "failed", at: D(3), run: "b", line: "pay answers 500", merges: [214] }, { ...passed(4, "c"), fix: 221, round: 2 })],
	["exports", kept({ k: "work", at: D(1), word: "building" })],
]);
const tasks = [{ ref: ref(1), kind: "product" }, { ref: ref(2), kind: "product" }, { ref: ref(3), kind: "product" }, { ref: ref(4), kind: "none" }, { ref: ref(5), kind: "upkeep" }];
const labels = new Map([[ref(1), ["checkout"]], [ref(2), ["exports", "bug"]], [ref(3), []], [ref(4), []], [ref(5), ["bug"]]]);
const paths = new Map([[ref(3), { paths: ["src/pay/card.js"], whole: true }]]);
const world = (more = {}) => progressOf({ project, parts, week: WEEK, nowMs: WEEK.toMs + H, tasks, labels, paths, repairItems: new Set([ref(4)]), asked: 3, decided: [{ question: "Who pays for shipping?", answer: "The buyer  pays", by: "sam", at: D(2) }, { question: "Older", answer: "x", by: "sam", at: D(-2) }], ...more });
const record = (progress, finished = { product: 3, upkeep: 1, self: 0, none: 1 }) => ({
	v: 1, project: "shop", week: WEEK.week, zone: WEEK.zone, fromMs: WEEK.fromMs, toMs: WEEK.toMs, closedAt: WEEK.toMs + H, finished, selfFrom: [], tasks, runs: 5,
	paid: { micros: 1, floor: false, estimated: false }, plan: { micros: 0, unknown: false }, goal: null, short: [], days: [], progress,
});

test("the week's parts, its repair and what a person decided are counted once each", () => {
	const got = world();
	assert.deepEqual(got.parts.map((p) => [p.name, p.state, p.done]), [["Checkout", "broke", 2], ["Exports", "building", 1]], "a label and a file both tell a task");
	assert.deepEqual(got.repair, { product: 1, none: 1 }, "upkeep with the label is upkeep, and the task that mends main is repair with no label");
	assert.deepEqual([got.asked, got.picture, got.decided], [3, null, [{ what: "The buyer pays", about: "Who pays for shipping?", by: "sam", at: D(2) }]]);
	assert.deepEqual(weekWent(record(got)), { all: 5, fresh: 2, repair: 2, upkeep: 1, self: 0, none: 0 }, "the parts of the bar are the tasks of the week");
	assert.equal(got.parts[0].open, undefined, "a week that is over has nothing open");
	assert.equal(world({ nowMs: D(5) }).parts[0].open, 1);
	assert.equal(world({ labels: new Map([...labels].filter(([item]) => item !== ref(3))) }).repair.unsure, true, "labels nobody read are said");
});

test("what broke in a repository that the part is no longer in breaks nothing: no test there can put it right", () => {
	const API = "github:acme/api";
	const both = (more, members = [WEB, API]) => ({ id: "shop", members, progress: { parts: [{ id: "checkout", name: "Checkout", label: "checkout", ...more }], repair: [] } });
	const facts = new Map([["checkout", kept({ ...passed(1, "a"), member: WEB }, { k: "failed", at: D(2), run: "b", member: API, line: "pay answers 500" }, { ...passed(3, "c"), member: WEB })]]);
	const now = (p) => partsInWeek(p, facts, WEEK, D(5))[0].state;
	assert.deepEqual([now(both({})), now(both({ repo: API })), now(both({ repo: "github:Acme/Web" })), now(both({}, ["github:Acme/Web"]))], ["broke", "broke", "works", "works"]);
	assert.equal(progressOf({ project: both({}, [WEB]), parts: facts, week: WEEK, nowMs: D(5), tasks: [], labels, paths }).parts[0].state, "works");
	const [unread] = partsInWeek(both({}), new Map([["checkout", { unread: true }]]), WEEK, D(5));
	assert.equal(unread.state, null);
});

test("not known is said, and never drawn as nothing", () => {
	assert.equal(progressOf({ project, parts: new Map(), week: WEEK, nowMs: D(5), tasks, labels, paths }), null, "no part was there");
	const unread = world({ parts: new Map([...parts, ["checkout", { unread: true }]]) });
	assert.deepEqual([unread.parts[0].state, partsWork(unread.parts)], [null, { works: 0, of: 2, unread: 1 }]);
	assert.equal(world({ asked: null }).asked, null);
});

test("a week is read back as it was written, and one that does not read is a week whose parts are not known", () => {
	const got = world({ picture: { host: "mini1", name: "screen.png", type: "image/png", size: 9, sha256: "a".repeat(64), at: D(4), what: "main" } });
	assert.deepEqual(parseWeek(JSON.stringify(record(got))).progress, got);
	const { progress: _none, ...before } = record(got);
	assert.equal(Object.hasOwn(parseWeek(JSON.stringify(before)), "progress"), false, "a week from before this");
	for (const bad of [{}, { ...got, parts: [] }, { ...got, repair: null }, { ...got, parts: [{ ...got.parts[0], state: "merged" }] }, { ...got, parts: [{ ...got.parts[0], name: "x".repeat(41) }] }]) {
		assert.equal(parseProgress(bad), null);
		assert.equal(parseWeek(JSON.stringify(record(bad))).progress, undefined, "and the week itself still stands");
	}
	assert.equal(parseProgress({ ...got, picture: { host: "../x" } }).picture, null);
	assert.deepEqual(stateCounts(got.parts), { building: 1, broke: 1 });
});

test("the sentence is worked out from the week alone, the thing that matters most first", () => {
	const row = (name, state, more = {}) => ({ id: name.toLowerCase(), name, state, done: 0, ...more });
	const said = (list, finished, repair = { product: 0, none: 0 }, now = false) => weekSentence(record({ parts: list, repair, asked: 0, picture: null, decided: [] }, { product: 0, upkeep: 0, self: 0, none: 0, ...finished }), { now });
	const step = { at: D(1) };
	assert.equal(weekSentence(record(world())), "Checkout broke and works again. 2 of 5 tasks were repair.");
	assert.equal(said([row("Checkout", "broke", { broke: step, ended: "works", moved: true }), row("Exports", "broke", { broke: step, moved: true })], { product: 1 }), "Checkout and Exports broke. Checkout works again.");
	assert.equal(said([row("Checkout", "broke", { broke: step, moved: true })], { product: 14 }, { product: 8, none: 0 }), "Checkout broke. 8 of 14 tasks were repair.");
	assert.equal(said([row("Checkout", "works", { fixed: step, moved: true }), row("Exports", "building")], { product: 2 }), "Checkout works again. Exports is being built.");
	assert.equal(said([row("Exports", "building"), row("Invoices", "building", { moved: true })], { product: 2 }), "Exports and Invoices are being built. 2 tasks finished.", "one that went on is in the sentence of the one that began");
	assert.equal(said([row("Checkout", "proven", { moved: true }), row("Exports", "building"), row("Invoices", "building")], { product: 3 }), "Checkout is proven. Exports and Invoices are being built.");
	assert.equal(said([row("A", "works", { moved: true }), row("B", "works", { moved: true }), row("C", "works", { moved: true }), row("D", "works", { moved: true })], { product: 1 }), "A, B and 2 more work. 1 task finished.");
	assert.equal(said([row("Checkout", "works")], {}), "Every part kept its state. Nothing finished.");
	assert.equal(said([row("Checkout", "works")], { upkeep: 2 }, undefined, true), "Every part kept its state. 2 tasks finished so far.");
	assert.equal(movedWords([row("Checkout", "works")]), null);
	assert.equal(movedWords([row("Checkout", "broke", { moved: true })]), "Checkout is broken, as before the mark was taken back");
	assert.equal(mendedIn([row("A", "broke", { broke: step, ended: "works" }), row("B", "broke", { broke: step }), row("C", "works")]), 1);
});
