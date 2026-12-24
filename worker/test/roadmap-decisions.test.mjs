import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { makeCollectRoadmap } from "../src/roadmap-collect.mjs";
import { DECIDED_MAX, DECISIONS_LEFT_MAX, DECISIONS_MAX, DECISION_WORDS_MAX, answerBefore, answerOf, askedNow, decidedNow, decisionDigest, decisionsOf, decisionsText, openDecisions, ownAnswer, settledBefore, settledOfDecision, undecidedNow, makeGoalAnswers, replacedBy } from "../src/roadmap-decisions.mjs";
import { emptyRoadmap, parseRoadmapPlan, roadmapId } from "../src/roadmap-plan.mjs";
import { ROADMAP_SNAPSHOT_MAX_BYTES, buildRoadmapSnapshot, makeRoadmapSnapshot } from "../src/roadmap-snapshot.mjs";
import { projectEntries } from "../src/settled.mjs";
import { tempDir } from "./helpers/temp-dir.mjs";

// Issue #1573: the decisions a project's goal waits for, as an update asks them, as they are kept, and as a person decides them.

const R = (n) => `github:acme/web#${n}`;
const items = [1, 2, 3, 4].map((n) => ({ ref: R(n), kind: "issue", updatedAt: 0, draft: false, blockedBy: [], blocks: [], parent: null, children: [], closes: [] }));
const AT = Date.parse("2026-12-06T06:00:00Z");
const DAY = 86_400_000;
const D1 = { id: "D1", question: "Charge for exports at launch, or later?", why: "Free until March asks no new terms.", choices: ["Free until March", { label: "Charge from day one", effect: "The price page joins the launch" }], suggested: "Free until March", unblocks: [R(1)] };
const D3 = { id: "D3", question: "Who answers customers in the first week?", why: "Nobody is named for it.", choices: ["We do", "The partner does"], unblocks: [R(2), R(3)] };
const lanes = { next: [R(1), R(2)] };
const planOf = (over = {}) => JSON.stringify({ version: 1, basis: null, lanes, ...over });
const parse = (over, current = null) => parseRoadmapPlan(planOf(over), { project: "web", items, current });
const refused = (d) => { const got = parse({ decisions: Array.isArray(d) || d === null || typeof d !== "object" ? d : [{ ...D1, ...d }] }); return got.ok ? null : [got.field, got.rule]; };
const without = (key) => { const { [key]: _gone, ...rest } = D1; return [rest]; };
const EMPTY = decisionsOf(null);
const asked = (list, at = AT, held = EMPTY) => askedNow(held, parse({ decisions: list }).plan.decisions, { at, jobId: "r1" });
/** One of an update, as it is kept. */
const read = (d) => parse({ decisions: [d] }).plan.decisions[0];
const ids = (list) => list.map((d) => d.id);

test("a decision of an update: one line a field, two to four choices, a suggestion that is one of them, and open items it unblocks", () => {
  const { plan } = parse({ decisions: [D1, D3] });
  assert.deepEqual(plan.decisions, [{ ...D1, choices: [{ label: "Free until March" }, { label: "Charge from day one", effect: "The price page joins the launch" }] }, { ...D3, choices: [{ label: "We do" }, { label: "The partner does" }] }]);
  assert.equal(parse({}).plan.decisions, null, "an update that says nothing of them, as every flow before #1573");
  assert.equal(roadmapId(parse({ decisions: [D1, D3] }).plan.roadmap), roadmapId(parse({}).plan.roadmap), "and they are no part of the roadmap's id");
  assert.equal(parse({ decisions: null }).plan.decisions, null);
  assert.deepEqual(parse({ decisions: [] }).plan.decisions, [], "and one that says there are none");
  assert.deepEqual(parse({ decisions: without("unblocks") }).plan.decisions[0].unblocks, []);
  for (const key of ["id", "question", "why", "choices"]) assert.deepEqual(refused(without(key)), [`decisions.${key}`, "missing"], key);
  for (const [over, field, rule] of [
    [{ id: "a b" }, "id", "text"], [{ id: "x".repeat(25) }, "id", "text"], [{ id: "../../etc" }, "id", "text"], [{ id: 4 }, "id", "text"],
    [{ question: "Two\nlines?" }, "question", "text"], [{ question: "x".repeat(201) }, "question", "text"], [{ question: " " }, "question", "text"],
    [{ why: "x".repeat(281) }, "why", "text"], [{ why: "hid\u202eden" }, "why", "text"], [{ why: "a zero\u200bwidth" }, "why", "text"], [{ question: `Ze${"\u0301".repeat(9)}bra?` }, "question", "text"], [{ choices: ["Yes", `No${"\u0301".repeat(40)}`] }, "choices", "text"],
    [{ choices: "yes or no" }, "choices", "type"], [{ choices: ["One"] }, "choices", "range"], [{ choices: ["1", "2", "3", "4", "5"] }, "choices", "range"],
    [{ choices: ["Yes", " yes "] }, "choices", "duplicate"], [{ choices: ["Yes", "x".repeat(81)] }, "choices", "text"], [{ choices: ["Yes", { effect: "no name" }] }, "choices", "missing"],
    [{ choices: ["Yes", { label: "No", effect: "x".repeat(141) }] }, "choices", "text"], [{ choices: ["Yes", { label: "No", href: "https://evil.example" }] }, "choices", "unknown-key"], [{ choices: ["Yes", 2] }, "choices", "type"],
    [{ suggested: "Something else" }, "suggested", "range"], [{ changed: "x".repeat(281) }, "changed", "text"],
    [{ unblocks: R(1) }, "unblocks", "type"], [{ unblocks: [R(99)] }, "unblocks", "unknown-ref"], [{ unblocks: [R(1), R(1)] }, "unblocks", "duplicate-ref"], [{ unblocks: Array.from({ length: 21 }, (_, i) => R(i)) }, "unblocks", "range"],
  ]) assert.deepEqual(refused(over), [`decisions.${field}`, rule], JSON.stringify(over).slice(0, 80));
  assert.deepEqual(refused({ answer: "Free until March" }), ["decisions", "unknown-key"], "an update cannot say how one was decided");
  assert.deepEqual(refused("all of them"), ["decisions", "type"]);
  assert.deepEqual(refused(["D1"]), ["decisions", "shape"]);
  assert.deepEqual(refused([D1, { ...D3, id: "d1" }]), ["decisions", "duplicate"], "one id twice, whatever its capitals");
  assert.deepEqual(refused([D1, { ...D3, question: "charge for exports, at launch or later" }]), ["decisions", "duplicate"], "or one question twice");
  assert.deepEqual(refused(Array.from({ length: DECISIONS_MAX + 1 }, (_, i) => ({ ...D1, id: `D${i}`, question: `Question ${i}?` }))), ["decisions", "range"]);
});

test("the one that holds up the most stands first, by its items that are still open, then the one asked longest ago", () => {
  const rec = asked([D1, D3]);
  assert.deepEqual(ids(openDecisions(rec)), ["D3", "D1"], "two items before one");
  const closed = (ref) => ref !== R(2) && ref !== R(3);
  assert.deepEqual(openDecisions(rec, closed).map((d) => [d.id, d.unblocks]), [["D1", [R(1)]], ["D3", []]], "what is closed holds nothing up any more");
  const later = asked([{ ...D1, id: "D0", question: "Newer?" }, D1], AT + DAY, rec);
  assert.deepEqual(openDecisions(later).map((d) => [d.id, d.since]), [["D1", AT], ["D0", AT + DAY]], "alike: the oldest first, and one still asked keeps its day");
});

test("an update's list is the whole list: one it leaves out goes and is named, one that was decided is not, and one asked again is no longer named", () => {
  const both = decidedNow(asked([D1, D3]), read(D3), { answer: "We do", way: "choice", at: AT, by: "ops" });
  const none = asked([], AT + DAY, both);
  assert.deepEqual([none.list, none.left], [[], [{ id: "D1", question: D1.question, at: AT + DAY }]]);
  assert.deepEqual(none.decided, both.decided, "what a person decided stays");
  assert.deepEqual(asked([D1], AT + 2 * DAY, none).left, []);
  let rec = EMPTY;
  for (let i = 0; i < 15; i += 1) rec = asked([{ ...D1, id: `Q${i}`, question: `Question ${i}?` }], AT + i, rec);
  assert.deepEqual([rec.left.length, rec.left[0].id], [DECISIONS_LEFT_MAX, "Q13"], "the newest, and so many");
});

test("a decided one comes back only when the update names the fact that changed, and not for the fact it was decided under", () => {
  const first = asked([D1]);
  const done = decidedNow(first, first.list[0], { answer: "Free until March", way: "choice", at: AT, by: "ops" });
  const open = (over, held = done) => ids(openDecisions(asked([{ ...D1, ...over }], AT + DAY, held)));
  assert.deepEqual(open({}), []);
  assert.deepEqual(open({ why: "Written otherwise.", suggested: "Charge from day one" }), []);
  assert.deepEqual(open({ id: "price" }), [], "under another id in the same words");
  const fact = { changed: "The bank asks for a price page." };
  assert.deepEqual(open(fact), ["D1"]);
  const again = asked([{ ...D1, ...fact }], AT + DAY, done);
  assert.deepEqual([again.list[0].since, answerBefore(again, again.list[0]).answer], [AT + DAY, "Free until March"], "new to a person from then, beside what was decided");
  const second = decidedNow(again, again.list[0], { answer: "Charge from day one", way: "choice", at: AT + DAY, by: "sam" });
  assert.deepEqual(open(fact, second), [], "decided under that fact");
  assert.deepEqual(open({ changed: "the bank  asks for a price page." }, second), [], "whatever its letter case and white space");
  assert.deepEqual(open({}, second), []);
  assert.deepEqual(open({ changed: "The bank went away." }, second), ["D1"]);
  // Taken back, the one before it stands again; and that one taken back too, none does.
  const back = undecidedNow(second, second.decided[0]);
  assert.deepEqual([back.decided.map((e) => e.answer), ids(openDecisions(back))], [["Free until March"], ["D1"]]);
  assert.deepEqual(undecidedNow(back, back.decided[0]).decided, []);
});

/** What later jobs are told: by the project's list, and by the next update's snapshot. */
const told = async (rec, settled) => [(await makeGoalAnswers({ decisions: async () => rec })("web", settled)).map((e) => e.answer), JSON.parse(snapOf({ decisions: rec }).body).decisions.decided.map((e) => e.answer)];
const goalList = (...entries) => projectEntries(entries.map((e) => settledOfDecision(e)), { source: "goal" });

test("an open question that takes over the id of one that was decided stays open, as old as it was, and no job is told the old answer to it", async () => {
  // The reviewer's story: D1 decided, D2 open; the next update leaves out the decided one and numbers the other D1.
  const first = asked([D1, { ...D3, id: "D2" }]);
  const done = decidedNow(first, first.list[0], { answer: "Yes", way: "words", at: AT, by: "ops" });
  const next = asked([{ ...D3, id: "D1" }], AT + DAY, done);
  assert.deepEqual(openDecisions(next).map((d) => [d.id, d.question, d.since]), [["D1", D3.question, AT]], "still open, and it waits as long as it did");
  assert.deepEqual(next.left, [], "and nothing says that it is asked no more");
  const [d] = next.list;
  assert.deepEqual([answerOf(next, d), answerBefore(next, d).answer, replacedBy(next, d)], [null, "Yes", null], "what was decided under the id stands beside it, and its answer takes no other's place");
  const jobs = await told(next, goalList(done.decided[0]));
  assert.deepEqual(jobs, [["Yes"], ["Yes"]], "each under its own question");
  assert.equal(JSON.parse(snapOf({ decisions: next }).body).decisions.decided[0].question, D1.question);
  // Two answers under one id: neither takes the other's place, in the record nor among the settled answers.
  const both = decidedNow(next, d, { answer: "We do", way: "choice", at: AT + DAY, by: "ops" });
  assert.deepEqual([both.decided.map((e) => e.answer), ids(openDecisions(both))], [["We do", "Yes"], []]);
  assert.equal(new Set(both.decided.map((e) => settledOfDecision(e).id)).size, 2);
  assert.deepEqual(undecidedNow(both, both.decided[0]).decided.map((e) => e.answer), ["Yes"], "and an Undo leaves the other");
});

test("a brand new question under the id of a decided one is open, new from that update; where the list still asks the decided one, it stands beside nothing", () => {
  const first = asked([D1]);
  const done = decidedNow(first, first.list[0], { answer: "Free until March", way: "choice", at: AT, by: "ops" });
  const alone = asked([{ ...D3, id: "D1" }], AT + DAY, done);
  assert.deepEqual([openDecisions(alone).map((d) => [d.id, d.since]), answerBefore(alone, alone.list[0]).answer], [[["D1", AT + DAY]], "Free until March"]);
  const both = asked([{ ...D3, id: "D1" }, { ...D1, id: "D2" }], AT + DAY, done);
  assert.deepEqual([ids(openDecisions(both)), answerOf(both, both.list[1]).answer, answerBefore(both, both.list[0])], [["D1"], "Free until March", null]);
});

test("a decided one stands only for the words it was given to: reworded, or with other choices, it is open, and a run that could take one for the other is not told the old answer", async () => {
  const first = asked([D1]);
  const done = decidedNow(first, first.list[0], { answer: "Free until March", way: "choice", at: AT, by: "ops" });
  const whole = first.list[0];
  const [one, ...rest] = whole.choices;
  const list = [...goalList(done.decided[0]), { id: "mine", question: "Another?", answer: "Yes", source: "person" }];
  const after = async (over) => { const rec = asked([{ ...D1, ...over }], AT + DAY, done); return [ids(openDecisions(rec)), ...(await told(rec, list))]; };
  for (const [what, over] of [["white space", { question: `  ${D1.question.replaceAll(" ", "  ")} ` }], ["letter case", { question: D1.question.toUpperCase(), choices: whole.choices.map((c) => ({ ...c, label: c.label.toLowerCase() })), suggested: D1.suggested.toLowerCase() }], ["why, what is suggested and what it holds up", { why: "Otherwise.", suggested: rest[0].label, unblocks: [] }]])
    assert.deepEqual(await after(over), [[], ["Free until March", "Yes"], ["Free until March"]], what);
  for (const [what, over] of [["a mark", { question: D1.question.replace("?", "!") }], ["a choice more", { choices: [...D1.choices, { label: "Never" }] }], ["a choice in other words", { suggested: undefined, choices: [{ ...one, label: "Give them away" }, ...rest] }], ["what a choice means", { choices: [{ ...one, effect: "Something else." }, ...rest] }], ["their order", { choices: D1.choices.toReversed() }]])
    assert.deepEqual(await after(over), [["D1"], ["Yes"], []], `${what}: a run compares letters and digits alone, so it would read the old answer under the open question`);
  assert.deepEqual(await after({ question: "Do exports cost money at launch?" }), [["D1"], ["Free until March", "Yes"], ["Free until March"]], "in other words a run cannot mix them up, and the answer stays with its own question");
  // An answer to the new words takes the place of the old one, as the project's list does.
  const turned = asked([{ ...D1, choices: D1.choices.toReversed() }], AT + DAY, done);
  assert.deepEqual([replacedBy(turned, turned.list[0]).answer, decidedNow(turned, turned.list[0], { answer: "x", way: "words", at: AT, by: "ops" }).decided.length], ["Free until March", 1]);
});

test("a decisions record that was not read keeps every goal's answer from a run and says so, and is asked for only where there is one", async () => {
  const goals = goalList({ id: "D1", question: D1.question, answer: "Yes", way: "words", at: AT, by: "ops" });
  const mine = { id: "mine", question: "Another?", answer: "Yes", source: "person" };
  for (const [what, decisions] of [["down", async () => { throw new Error("down"); }], ["corrupt", async () => ({ corrupt: true })], ["newer", async () => ({ newer: true })]]) {
    const said = [];
    assert.deepEqual(await makeGoalAnswers({ decisions, log: (event, facts) => said.push([event, facts]) })("web", [...goals, mine]), [mine], what);
    assert.deepEqual(said, [["settled_unread", { reason: "goal-decisions" }]]);
  }
  assert.deepEqual(await makeGoalAnswers({ decisions: async () => assert.fail("not read") })("web", [mine]), [mine]);
});

test("the record: read back as it was written, a later release's never read as none, and nothing that is not in its shape", () => {
  const first = asked([D1, D3]);
  const rec = decidedNow(first, first.list[0], { answer: "In two\nlines", way: "words", at: AT, by: "ops" });
  assert.deepEqual(decisionsOf(decisionsText(rec)), rec);
  const took = decidedNow(first, first.list[0], { answer: "Yes", way: "words", at: AT, by: "ops", took: ["full"] });
  assert.deepEqual(decisionsOf(decisionsText(took)).decided[0].took, ["full"]);
  assert.deepEqual(decisionsOf(JSON.stringify({ v: 2, list: [] })), { newer: true });
  const stored = JSON.parse(decisionsText(rec));
  for (const [what, value] of [["not JSON", "{"], ["a list", "[]"], ["no lists", '{"v":1}'], ["a decision out of its bounds", JSON.stringify({ ...stored, list: [{ ...stored.list[0], why: "x".repeat(281) }] })], ["an answer to no words", JSON.stringify({ ...stored, decided: [{ ...stored.decided[0], asked: undefined }] })], ["an answer with no name", JSON.stringify({ ...stored, decided: [{ ...stored.decided[0], by: "" }] })]]) assert.deepEqual(decisionsOf(value), { corrupt: true }, what);
  // What an answer goes to the settled answers as is what their door takes, whatever the id.
  const long = { ...rec.decided[0], id: "A.b-c_9".padEnd(24, "x") };
  assert.equal(projectEntries([settledOfDecision(long)], { source: "goal" }).length, 1);
  assert.equal(settledBefore(long), null);
  assert.notEqual(decisionDigest(first.list[0]), decisionDigest({ ...first.list[0], suggested: undefined }), "what the person saw is what they answer");
  assert.equal(decisionDigest(first.list[0]), decisionDigest({ ...first.list[0], unblocks: [], since: 1 }));
  // Past the bound the oldest goes that no update asks any more, never one that is still asked.
  let many = rec;
  for (let i = 0; i < DECIDED_MAX + 5; i += 1) { const d = { ...read(D3), id: `N${i}`, question: `Number ${i}?` }; many = decidedNow(many, d, { answer: "x", way: "words", at: AT + i, by: "ops" }); }
  assert.deepEqual([many.decided.length, many.decided.some((e) => e.id === "D1")], [DECIDED_MAX, true]);
});

const settings = { mode: "keep", goals: "stable", nowLimit: 2, movesPerUpdate: 3 };
const snapOf = (over) => buildRoadmapSnapshot({ project: "web", settings, current: null, read: { items, repos: [], cut: false }, ...over });

test("a person's own words: trimmed, their line breaks kept, bounded, no question back and nothing a reader would not see", () => {
	assert.deepEqual(ownAnswer("  Free until March.\r\nThen $5 a month  "), { answer: "Free until March.\nThen $5 a month" });
	assert.deepEqual([ownAnswer(""), ownAnswer(" \n "), ownAnswer(undefined), ownAnswer(7)], Array(4).fill({ why: "empty" }));
	assert.deepEqual([ownAnswer("x".repeat(DECISION_WORDS_MAX)).answer.length, ownAnswer("x".repeat(DECISION_WORDS_MAX + 1))], [DECISION_WORDS_MAX, { why: "long" }]);
	assert.deepEqual(["Why?", "Pourquoi ?", "\u4e3a\u4ec0\u4e48\uff1f"].map((t) => ownAnswer(t)), Array(3).fill({ why: "ask" }));
	assert.equal(ownAnswer("Is it free? Yes, until March.").answer, "Is it free? Yes, until March.");
	for (const unseen of ["a\u202eb", "a\u200bb", "a\u0007b", "a\ud800"]) assert.match(ownAnswer(unseen).why, /./, JSON.stringify(unseen));
});

test("the next update is told what is open since when, and what a person decided, with a day and no name", () => {
  const first = asked([D1, D3]);
  const rec = decidedNow(first, first.list[0], { answer: "Free until March", way: "choice", at: AT, by: "sam-the-operator" });
  const { body } = snapOf({ decisions: rec });
  assert.deepEqual(JSON.parse(body).decisions, { open: [{ id: "D3", question: D3.question, choices: read(D3).choices, since: "2026-12-06" }], decided: [{ id: "D1", question: D1.question, answer: "Free until March", at: "2026-12-06" }] });
  assert.ok(!body.includes("sam-the-operator") && !body.includes(D3.why), "no name, and nothing of the open one but its question and its choices");
  assert.deepEqual(JSON.parse(snapOf({}).body).decisions, { open: [], decided: [] }, "its presence says that this worker takes them");
  for (const unread of [null, { newer: true }, { corrupt: true }]) assert.equal(JSON.parse(snapOf({ decisions: unread }).body).decisions, null, "and one not read says so");
});

test("a snapshot that is full gives up its oldest answers before it refuses the update, and says how many", () => {
  let rec = EMPTY;
  for (let i = 0; i < 100; i += 1) rec = decidedNow(rec, { ...read(D1), id: `N${i}`, question: `Number ${i}?` }, { answer: "y".repeat(1400), way: "words", at: AT + i, by: "ops" });
  const got = snapOf({ decisions: rec });
  assert.ok(Buffer.byteLength(got.body) <= ROADMAP_SNAPSHOT_MAX_BYTES);
  const { decided, left } = JSON.parse(got.body).decisions;
  assert.deepEqual([decided[0].id, decided.length + left, left > 0], ["N99", 100, true]);
});

/** The store a collection stands on, over a record this test holds. */
function memory(held = EMPTY) {
  const s = { current: null, last: null, decisions: held, asks: 0, proposal: null };
  return { s, current: async () => s.current, last: async () => s.last, pins: async () => ({}), items: async () => null, setItems: async () => {}, setLast: async (_p, v) => { s.last = v; }, setProposal: async (_p, v) => { s.proposal = v; }, clearProposal: async () => {},
    decisions: async () => s.decisions, askDecisions: async (_p, list, { now, jobId }) => { s.asks += 1; if (s.busy > 0) { s.busy -= 1; return { outcome: "busy" }; } if (s.down) throw new Error("down"); s.decisions = askedNow(s.decisions, list, { at: now, jobId }); return { outcome: "applied" }; },
    write: async (_p, { roadmap }) => { s.current = { id: roadmapId(roadmap), roadmap }; return { outcome: "applied", id: s.current.id }; } };
}
const collect = async (store, over, { mode = "keep", at = AT, log = () => {} } = {}) => {
  const dir = join(tempDir("roadmap-decisions-"), "outbox");
  mkdirSync(dir);
  writeFileSync(join(dir, "roadmap.json"), JSON.stringify({ version: 1, basis: store.s.current?.id ?? null, lanes, ...over }));
  const run = makeCollectRoadmap({ store, projects: () => [{ id: "web", members: ["github:acme/web"], roadmap: { ...settings, mode, alone: ["reorder", "next-later", "add-later"] } }], readItems: async () => ({ items }), checkRoadmapFlag: () => "web", now: () => at, log, pause: async () => {} });
  return run({ job: { id: "cron-1" }, prepared: { outboxDir: dir }, project: "web" });
};

test("a kept update keeps its decisions, in advise mode too; one that names none leaves the list, and the roadmap's id does not move", async () => {
  for (const mode of ["keep", "drive", "advise"]) {
    const store = memory();
    assert.equal((await collect(store, { decisions: [D1, D3] }, { mode })).outcome, mode === "advise" ? "proposed" : "applied");
    assert.deepEqual([ids(store.s.decisions.list), store.s.decisions.jobId], [["D1", "D3"], "cron-1"], mode);
  }
  const plain = memory();
  await collect(plain, {});
  const store = memory();
  await collect(store, { decisions: [D1] });
  assert.equal(store.s.current.id, plain.s.current.id);
  assert.equal(plain.s.asks, 0);
  await collect(store, {}, { at: AT + DAY });
  assert.deepEqual(ids(store.s.decisions.list), ["D1"], "a flow from before #1573 empties nothing");
  await collect(store, { decisions: [] }, { at: AT + 2 * DAY });
  assert.deepEqual(store.s.decisions.list, []);
  // A refused update keeps nothing of what it asked.
  const bad = await collect(store, { decisions: [{ ...D1, choices: ["One"] }] }, { at: AT + 3 * DAY });
  assert.deepEqual([bad.outcome, bad.field, bad.rule, store.s.decisions.list], ["refused", "decisions.choices", "range", []]);
});

test("decisions that cannot be written cost the update nothing: a busy roadmap is tried again, and a store that fails is logged by a word", async () => {
  const busy = memory();
  busy.s.busy = 3;
  assert.deepEqual([(await collect(busy, { decisions: [D1] })).outcome, busy.s.asks, ids(busy.s.decisions.list)], ["applied", 4, ["D1"]]);
  for (const [over, reason] of [[{ busy: 99 }, "busy"], [{ down: true }, "error"]]) {
    const store = memory();
    Object.assign(store.s, over);
    const said = [];
    assert.equal((await collect(store, { decisions: [D1] }, { log: (event, facts) => said.push([event, facts]) })).outcome, "applied");
    assert.deepEqual(said.find(([event]) => event === "roadmap_decisions_unkept")?.[1], { jobId: "cron-1", project: "web", reason });
    assert.ok(!JSON.stringify(said).includes("exports"), "and none of its words");
  }
});

test("a flow that copies an open decision from its snapshot asks the same one, and the choices never refuse an update", () => {
  const first = asked([D1, D3]);
  const open = JSON.parse(snapOf({ decisions: first }).body).decisions.open;
  // A person answers while that run works, and it writes what it read: the answer stands.
  const done = decidedNow(first, first.list[0], { answer: "Free until March", way: "choice", at: AT, by: "ops" });
  const next = asked(open.map(({ since: _since, ...d }) => ({ ...d, why: "Written anew." })), AT + DAY, done);
  assert.deepEqual([ids(openDecisions(next)), answerOf(next, next.list.find((d) => d.id === "D1")).answer], [["D3"], "Free until March"]);
  // A snapshot with room for the items and the questions, and not for every choice: the answers go first, then the choices from the last one on.
  const big = decidedNow(asked(Array.from({ length: DECISIONS_MAX }, (_, i) => ({ ...D1, id: `Q${i}`, question: `Question ${i}?`, suggested: undefined, choices: ["a", "b", "c", "d"].map((c) => ({ label: c.repeat(80), effect: "x".repeat(140) })) }))), read(D3), { answer: "We do", way: "choice", at: AT, by: "ops" });
  const many = (n) => ({ items: Array.from({ length: n }, (_, i) => ({ ...items[0], ref: R(i + 1) })), repos: [], cut: false });
  const size = (n) => Buffer.byteLength(snapOf({ decisions: EMPTY, read: many(n) }).body ?? "x".repeat(ROADMAP_SNAPSHOT_MAX_BYTES));
  let n = 1;
  while (size(n + 1) < ROADMAP_SNAPSHOT_MAX_BYTES - 10_000) n += 1;
  const got = snapOf({ decisions: big, read: many(n) });
  assert.equal(got.outcome, undefined);
  assert.ok(Buffer.byteLength(got.body) <= ROADMAP_SNAPSHOT_MAX_BYTES);
  const said = JSON.parse(got.body).decisions;
  const whole = said.open.filter((d) => d.choices).length;
  assert.deepEqual([said.open.length, said.decided, said.left, whole > 0 && whole < DECISIONS_MAX, said.open.slice(0, whole).every((d) => d.choices.length === 4)], [DECISIONS_MAX, [], 1, true, true]);
});

test("the snapshot of a job reads the record the store has", async () => {
  const store = memory(asked([D1]));
  const snap = makeRoadmapSnapshot({ projects: () => [{ id: "web", members: ["github:acme/web"], roadmap: settings }], store, readItems: async () => ({ items, repos: [], cut: false }), now: () => AT });
  assert.deepEqual(JSON.parse((await snap({}, "web")).body).decisions.open, [{ id: "D1", question: D1.question, choices: read(D1).choices, since: "2026-12-06" }]);
  await assert.rejects(makeRoadmapSnapshot({ projects: () => [{ id: "web", members: [], roadmap: settings }], store: { ...store, decisions: async () => { throw new Error("down"); } }, readItems: async () => ({ items }), now: () => AT })({}, "web"), /could not be read/);
});

test("what an older release's judge says of the key is why the snapshot has to offer it", () => {
  assert.ok(Object.hasOwn(JSON.parse(snapOf({ current: { id: "x", roadmap: emptyRoadmap("web") } }).body), "decisions"));
});
