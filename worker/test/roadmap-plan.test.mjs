import assert from "node:assert/strict";
import { test } from "node:test";
import { ROADMAP_CHANGE_KINDS, ROADMAP_CHANGE_OUTCOMES, ROADMAP_MIN_GAP_MS, ROADMAP_PLAN_KEYS, ROADMAP_PLAN_MAX_BYTES, applyRoadmapPlan, emptyRoadmap, parseRoadmapPlan, roadmapId, roadmapRefusal } from "../src/roadmap-plan.mjs";

// Issue #1254: the roadmap's one judge, and what of a plan applies alone.

const R = (n) => `github:acme/web#${n}`;
const items = [1, 2, 3, 4, 5, 6].map((n) => ({ ref: R(n), blockedBy: n === 2 ? [R(1)] : [] }));
const plan = (over = {}) => JSON.stringify({ version: 1, basis: null, lanes: { now: [R(1)], next: [R(2), R(3)], later: [R(4)], notPlanned: [] }, why: { [R(1)]: "the launch needs it" }, ...over });
const parse = (text) => parseRoadmapPlan(text, { project: "web", items });

test("a plan is bounded JSON of known keys at every level, naming open items once", () => {
  assert.equal(parse(plan()).ok, true);
  const refused = (text) => { const r = parse(text); return r.ok ? null : [r.field, r.rule]; };
  assert.deepEqual(refused("{"), ["plan", "json"]);
  assert.deepEqual(refused(plan({ extra: 1 })), ["plan", "unknown-key"]);
  assert.deepEqual(refused(plan({ lanes: { now: [], soon: [] } })), ["lanes", "unknown-key"]);
  assert.deepEqual(refused(plan({ lanes: { now: ["github:acme/web#99"] } })), ["lanes.now", "unknown-ref"]);
  assert.deepEqual(refused(plan({ lanes: { now: [R(1)], next: [R(1)] } })), ["lanes.next", "duplicate-ref"]);
  assert.deepEqual(refused(plan({ lanes: { notPlanned: [{ ref: R(5) }] } })), ["lanes.notPlanned.why", "text"]);
  assert.deepEqual(refused(plan({ lanes: { notPlanned: [{ ref: R(5), why: "x", by: "me" }] } })), ["lanes.notPlanned", "unknown-key"]);
  assert.deepEqual(refused(plan({ why: { [R(1)]: "x".repeat(141) } })), ["why", "text"]);
  assert.deepEqual(refused(plan({ why: { [R(1)]: "one\nline" } })), ["why", "text"], "a why is one line");
  assert.deepEqual(refused(plan({ why: { [R(6)]: "not placed" } })), ["why", "unknown-ref"]);
  assert.deepEqual(refused(plan({ forecast: { [R(1)]: { start: "2026-12-10", days: 91 } } })), ["forecast.days", "range"]);
  assert.deepEqual(refused(plan({ forecast: { [R(1)]: { start: "soon", days: 3 } } })), ["forecast.start", "type"]);
  assert.deepEqual(refused(plan({ version: 2 })), ["version", "range"]);
  assert.deepEqual(refused(plan({ basis: "not-hex" })), ["basis", "type"]);
  assert.deepEqual(refused(plan({ goalsProposal: "x".repeat(601) })), ["goalsProposal", "text"]);
  assert.deepEqual(refused("x".repeat(ROADMAP_PLAN_MAX_BYTES + 1)), ["plan", "too-large"]);
});

test("a dependency names an open item, at most eight, never itself, and closes no cycle with the forge's own links", () => {
  assert.equal(parse(plan({ dependsOn: { [R(3)]: [R(2)] } })).ok, true);
  const rule = (d) => parse(plan({ dependsOn: d })).rule;
  assert.equal(rule({ [R(1)]: [R(1)] }), "unknown-ref");
  assert.equal(rule({ [R(1)]: [R(2)] }), "cycle", "the forge says 2 is blocked by 1; 1 on 2 closes the cycle");
  assert.equal(rule({ [R(1)]: [R(3)], [R(3)]: [R(4)], [R(4)]: [R(1)] }), "cycle");
  assert.equal(rule({ [R(1)]: [R(2), R(2)] }), "duplicate-ref");
});

test("the ladder: a basis that is not the current roadmap's id is stale, an update within ten minutes too soon", () => {
  const first = parse(plan()).plan;
  assert.equal(roadmapRefusal({ plan: first, current: null, now: 0 }), null, "no roadmap yet, no basis");
  const current = emptyRoadmap("web");
  assert.equal(roadmapRefusal({ plan: first, current, now: 0 }).reason, "plan-stale");
  const next = parse(plan({ basis: roadmapId(current) })).plan;
  assert.equal(roadmapRefusal({ plan: next, current, now: 1e9 }), null);
  assert.equal(roadmapRefusal({ plan: next, current, lastAt: 1e9, now: 1e9 + ROADMAP_MIN_GAP_MS - 1 }).reason, "plan-too-soon");
  assert.equal(roadmapId({ b: 1, a: 2 }), roadmapId({ a: 2, b: 1 }), "an id ignores key order");
});

test("keep mode: a reorder, Next and Later moves within the limit and new items to Later apply; Now, drops and goals are requests; a pin holds", () => {
  const current = { ...emptyRoadmap("web"), lanes: { now: [R(1)], next: [R(2), R(3)], later: [R(4), R(5)], notPlanned: [] } };
  const text = plan({ basis: roadmapId(current), lanes: { now: [R(2)], next: [R(3), R(4), R(5)], later: [R(6)], notPlanned: [{ ref: R(1), why: "done elsewhere" }] }, goalsProposal: "stable exports first" });
  const judged = parse(text).plan;
  const got = applyRoadmapPlan({ plan: judged, current, items, pins: { [R(5)]: "later" }, settings: { mode: "keep", movesPerUpdate: 1 } });
  const outcome = Object.fromEntries(got.changes.filter((c) => c.ref).map((c) => [c.ref, [c.kind, c.outcome]]));
  assert.deepEqual(outcome[R(2)], ["into-now", "request"]);
  assert.deepEqual(outcome[R(1)], ["out-of-now", "request"], "leaving Now for Not planned is out of Now, a request either way");
  assert.deepEqual(outcome[R(4)], ["next-later", "applied"]);
  assert.deepEqual(outcome[R(5)], ["next-later", "pinned"]);
  assert.deepEqual(outcome[R(6)], ["add-later", "applied"]);
  assert.deepEqual(got.roadmap.lanes, { now: [R(1)], next: [R(3), R(4), R(2)], later: [R(5), R(6)], notPlanned: [] });
  assert.deepEqual(got.requests.map((r) => r.kind).sort(), ["goals", "into-now", "out-of-now"]);
  // The move limit: a second Next/Later move past one is clamped where it was.
  const two = applyRoadmapPlan({ plan: parse(plan({ basis: roadmapId(current), lanes: { now: [R(1)], next: [R(3), R(4), R(5)], later: [R(2)] } })).plan, current, items, settings: { mode: "keep", movesPerUpdate: 1 } });
  assert.equal(two.clamped, true);
  assert.equal(two.changes.filter((c) => c.outcome === "clamped").length, 2);
});

// Issue #1363: a person's switches, off by default. What each may do is held by the same bounds as the moves pi makes by itself today.
const SIX = ["reorder", "next-later", "add-later", "into-now", "out-of-now", "drop"];
const judge = (current, lanes, settings, { pins = {}, refs = items } = {}) => {
  const parsed = parseRoadmapPlan(plan({ basis: roadmapId(current), lanes }), { project: "web", items: refs, current, pins });
  assert.equal(parsed.ok, true, JSON.stringify(parsed));
  return applyRoadmapPlan({ plan: parsed.plan, current, items: refs, pins, settings: { mode: "keep", movesPerUpdate: 10, nowLimit: 2, working: new Set(), ...settings } });
};
const outcomes = (got) => Object.fromEntries(got.changes.filter((c) => c.ref).map((c) => [c.ref, `${c.kind} ${c.outcome}`]));

test("a person's switches: into and out of Now, and a drop, apply alone only with their own word, and a drop out of Now needs both", () => {
  const current = { ...emptyRoadmap("web"), lanes: { now: [R(1), R(2)], next: [R(3)], later: [R(4), R(5), R(6)], notPlanned: [] } };
  const lanes = { now: [R(3)], next: [R(1)], later: [R(5), R(6)], notPlanned: [{ ref: R(2), why: "done elsewhere" }, { ref: R(4), why: "no one asked" }] };
  const said = (alone) => outcomes(judge(current, lanes, { alone }));
  assert.deepEqual(said(SIX), { [R(1)]: "out-of-now applied", [R(2)]: "out-of-now applied", [R(3)]: "into-now applied", [R(4)]: "drop applied" });
  assert.deepEqual(said(["into-now", "out-of-now"]), { [R(1)]: "out-of-now applied", [R(2)]: "out-of-now request", [R(3)]: "into-now applied", [R(4)]: "drop request" }, "out of Now and dropped is a drop too");
  assert.deepEqual(said(["drop"]), { [R(1)]: "out-of-now request", [R(2)]: "out-of-now request", [R(3)]: "into-now request", [R(4)]: "drop applied" });
  assert.deepEqual(said(undefined), { [R(1)]: "out-of-now request", [R(2)]: "out-of-now request", [R(3)]: "into-now request", [R(4)]: "drop request" }, "off by default");
  const all = judge(current, lanes, { alone: SIX });
  assert.deepEqual(all.roadmap.lanes, { now: [R(3)], next: [R(1)], later: [R(5), R(6)], notPlanned: [{ ref: R(4), why: "no one asked" }, { ref: R(2), why: "done elsewhere" }].sort((a, b) => a.ref.localeCompare(b.ref)) }, "each drop with its reason");
  assert.deepEqual(all.requests, []);
  assert.equal(parseRoadmapPlan(plan({ basis: roadmapId(current), lanes: { ...lanes, notPlanned: [{ ref: R(2) }] } }), { project: "web", items, current }).ok, false, "a drop with no reason refuses the update, whatever it may do alone");
});

test("a person's switches keep the bounds: a pin, the moves of one update, the Now limit, and no goals ever", () => {
  const current = { ...emptyRoadmap("web"), lanes: { now: [R(1)], next: [R(2), R(3), R(4)], later: [R(5), R(6)], notPlanned: [] } };
  // Now has room for one: the plan's first goes in, the next is a request that says why, and none passes the limit.
  const full = judge(current, { now: [R(1), R(4), R(2)], next: [R(3)], later: [R(5), R(6)] }, { alone: SIX });
  assert.deepEqual(full.roadmap.lanes.now, [R(1), R(4)]);
  assert.deepEqual(full.requests.map((r) => [r.ref, r.kind, r.because]), [[R(2), "into-now", "now-full"]]);
  // A swap fits a full Now: what leaves is judged before what enters.
  const swap = judge({ ...current, lanes: { ...current.lanes, now: [R(1), R(5)], later: [R(6)] } }, { now: [R(5), R(2)], next: [R(1), R(3), R(4)], later: [R(6)] }, { alone: SIX });
  assert.deepEqual(swap.roadmap.lanes.now, [R(5), R(2)]);
  // What a pin holds in Now takes its place there.
  const pinned = judge(current, { now: [R(2), R(3)], next: [R(1), R(4)], later: [R(5), R(6)] }, { alone: SIX }, { pins: { [R(1)]: "now" } });
  assert.deepEqual([outcomes(pinned)[R(1)], outcomes(pinned)[R(2)], outcomes(pinned)[R(3)]], ["out-of-now pinned", "into-now applied", "into-now request"]);
  // One count for every lane change: the second is clamped where it was, and asks nobody.
  const few = judge(current, { now: [R(2)], next: [R(1), R(3), R(4), R(5)], later: [R(6)] }, { alone: SIX, movesPerUpdate: 2 });
  assert.deepEqual(outcomes(few), { [R(1)]: "out-of-now applied", [R(2)]: "into-now applied", [R(5)]: "next-later clamped" });
  assert.equal(few.clamped, true);
  assert.deepEqual(judge(current, { now: [R(2)], next: [R(1), R(3), R(4)], later: [R(5), R(6)] }, { alone: SIX, movesPerUpdate: 0 }).roadmap.lanes.now, [R(1)], "none at all where an update may make none");
  // A drop counts as every other move does: alone, beside one, and out of Now.
  const no = (n) => ({ ref: R(n), why: "no one asked" });
  const drops = judge(current, { now: [R(1)], next: [R(2)], later: [], notPlanned: [no(3), no(4), no(5), no(6)] }, { alone: SIX, movesPerUpdate: 2 });
  assert.deepEqual(outcomes(drops), { [R(3)]: "drop applied", [R(4)]: "drop applied", [R(5)]: "drop clamped", [R(6)]: "drop clamped" });
  assert.deepEqual([drops.clamped, drops.roadmap.lanes.notPlanned.map((e) => e.ref), drops.roadmap.lanes.later], [true, [R(3), R(4)], [R(5), R(6)]]);
  assert.deepEqual(outcomes(judge(current, { now: [], next: [R(2), R(3), R(4), R(6)], later: [], notPlanned: [no(1), no(5)] }, { alone: SIX, movesPerUpdate: 2 })), { [R(1)]: "out-of-now applied", [R(5)]: "drop applied", [R(6)]: "next-later clamped" }, "a drop uses up what a later move would need");
  assert.deepEqual(judge(current, { now: [R(1)], next: [R(2), R(3), R(4)], later: [R(6)], notPlanned: [no(5)] }, { alone: SIX, movesPerUpdate: 0 }).roadmap.lanes.notPlanned, []);
  // Advise mode applies nothing, and goals are a person's in every mode.
  assert.ok(judge(current, { now: [R(2)], next: [R(1)], later: [] }, { mode: "advise", alone: SIX }).changes.every((c) => c.outcome === "proposed"));
  const goals = parseRoadmapPlan(plan({ basis: roadmapId(current), lanes: { now: [R(1)] }, goalsProposal: "new goals" }), { project: "web", items, current }).plan;
  assert.deepEqual(applyRoadmapPlan({ plan: goals, current, items, settings: { mode: "keep", alone: SIX } }).requests, [{ kind: "goals", text: "new goals" }]);
});

test("what is being worked is neither dropped nor taken out of Now alone; unread is not free, and a person decides either", () => {
  const current = { ...emptyRoadmap("web"), lanes: { now: [R(1), R(2)], next: [R(3), R(4)], later: [R(5), R(6)], notPlanned: [] } };
  const lanes = { now: [R(1), R(5)], next: [R(2)], later: [R(3), R(6)], notPlanned: [{ ref: R(4), why: "no one asked" }] };
  const asked = (got) => Object.fromEntries(got.requests.map((r) => [r.ref, r.because ?? null]));
  const held = judge(current, lanes, { alone: SIX, working: new Set([R(2), R(3), R(4)]) });
  assert.deepEqual(outcomes(held), { [R(2)]: "out-of-now request", [R(3)]: "next-later applied", [R(4)]: "drop request", [R(5)]: "into-now request" }, "a move between Next and Later is no taking away; Now stays full, so nothing goes in");
  assert.deepEqual(asked(held), { [R(2)]: "in-work", [R(4)]: "in-work", [R(5)]: "now-full" });
  assert.deepEqual(held.roadmap.lanes.now, [R(1), R(2)]);
  for (const working of [null, undefined, [R(2)], {}]) assert.deepEqual(asked(judge(current, lanes, { alone: SIX, working })), { [R(2)]: "work-unread", [R(4)]: "work-unread", [R(5)]: "now-full" });
  assert.deepEqual(asked(judge(current, lanes, { working: new Set([R(2), R(4)]) })), { [R(2)]: null, [R(4)]: null, [R(5)]: null }, "with the switches off each waits as it did, and says nothing new");
  assert.deepEqual(judge(current, lanes, { mode: "person", working: new Set([R(2), R(4)]) }).roadmap.lanes.notPlanned.map((e) => e.ref), [R(4)]);
  assert.equal(outcomes(judge(current, lanes, { alone: SIX, working: new Set([R(4)]) }, { pins: { [R(4)]: "next" } }))[R(4)], "drop pinned", "a pin says so first");
  // A job for the open pull request that closes an issue is work on the issue; that request alone, nothing working on it, is not.
  const withPull = [...items, { ref: R(90), kind: "pr", state: "open", blockedBy: [], blocks: [], closes: [R(4)] }];
  const through = (working) => asked(applyRoadmapPlan({ plan: parseRoadmapPlan(plan({ basis: roadmapId(current), lanes }), { project: "web", items: withPull, current }).plan, current, items: withPull, settings: { mode: "keep", alone: SIX, working } }));
  assert.deepEqual([through(new Set([R(90)]))[R(4)], through(new Set())[R(4)]], ["in-work", undefined]);
});

test("advise mode applies nothing alone; a person's apply applies every change but a pinned item's; a closed item leaves every lane", () => {
  const current = { ...emptyRoadmap("web"), lanes: { now: [R(1)], next: [R(2)], later: [R(3)], notPlanned: [] } };
  const judged = parse(plan({ basis: roadmapId(current), lanes: { now: [R(3)], next: [R(1)], later: [R(2)] } })).plan;
  const advise = applyRoadmapPlan({ plan: judged, current, items, settings: { mode: "advise" } });
  // Nothing moves; the open items no lane held yet join the end of Later, where every new item starts.
  assert.deepEqual(advise.roadmap.lanes, { ...current.lanes, later: [R(3), R(4), R(5), R(6)] });
  assert.ok(advise.changes.every((c) => c.outcome === "proposed"));
  const person = applyRoadmapPlan({ plan: judged, current, items, pins: { [R(2)]: "next" }, settings: { mode: "person" } });
  assert.deepEqual(person.roadmap.lanes.now, [R(3)]);
  assert.deepEqual(person.roadmap.lanes.next, [R(2), R(1)], "the pinned item stays in Next, at its place");
  const closed = applyRoadmapPlan({ plan: judged, current, items: items.filter((i) => i.ref !== R(1)), settings: { mode: "person" } });
  assert.ok(!JSON.stringify(closed.roadmap.lanes).includes(R(1)));
});

test("the cycle check counts the stored dependencies an update does not replace (#1254)", () => {
  const refs = [1, 2, 3].map((n) => `github:acme/web#${n}`);
  const items = refs.map((ref) => ({ ref, kind: "issue", blockedBy: [], blocks: [], parent: null, children: [], closes: [] }));
  const current = { ...emptyRoadmap("web"), lanes: { now: [], next: refs, later: [], notPlanned: [] }, dependsOn: { [refs[0]]: [refs[1]] } };
  const text = (dependsOn) => JSON.stringify({ version: 1, basis: roadmapId(current), lanes: { next: refs }, dependsOn });
  assert.deepEqual(parseRoadmapPlan(text({ [refs[1]]: [refs[0]] }), { project: "web", items, current }), { ok: false, reason: "plan-invalid", field: "dependsOn", rule: "cycle" });
  assert.equal(parseRoadmapPlan(text({ [refs[0]]: [refs[2]], [refs[1]]: [refs[0]] }), { project: "web", items, current }).ok, true, "an update that replaces the stored edge makes no cycle");
});

test("which goal an item is placed for: an item the update places and a goal's id, beside the roadmap and no part of its id (#1674)", () => {
  const lanes = { now: [R(1)], next: [R(2)] };
  const said = parse(plan({ lanes, forGoal: { [R(1)]: "g00000000000a", [R(2)]: "p0123456789abcdef" } })).plan;
  assert.deepEqual(said.forGoal, { [R(1)]: "g00000000000a", [R(2)]: "p0123456789abcdef" });
  const silent = parse(plan({ lanes })).plan;
  assert.deepEqual(silent.forGoal, {});
  assert.equal(roadmapId(said.roadmap), roadmapId(silent.roadmap));
  const refused = (forGoal) => { const got = parse(plan({ lanes, forGoal })); return [got.field, got.rule]; };
  assert.deepEqual([refused([]), refused("g00000000000a"), refused({ [R(1)]: "Exports are stable" }), refused({ [R(1)]: null }), refused({ [R(3)]: "g00000000000a" })], [["forGoal", "type"], ["forGoal", "type"], ["forGoal", "type"], ["forGoal", "type"], ["forGoal", "unknown-ref"]]);
});

test("the contract's lists are the judge's own: every top key it takes, and every change kind and outcome it makes (#1363)", () => {
  // Each key of ROADMAP_PLAN_KEYS is taken at the top of a plan, and a key outside it is refused.
  const values = { version: 1, basis: null, lanes: { now: [R(1)] }, why: {}, forecast: {}, dependsOn: {}, waitsFor: {}, goalsProposal: null, mirror: null, decisions: [], forGoal: {} };
  assert.deepEqual(Object.keys(values), [...ROADMAP_PLAN_KEYS], "the test sets each key, in the contract's order");
  assert.equal(parse(JSON.stringify(values)).ok, true);
  for (const key of ROADMAP_PLAN_KEYS) assert.notEqual(parse(JSON.stringify({ ...values, [key]: values[key] })).rule, "unknown-key", key);
  assert.equal(parse(JSON.stringify({ ...values, soon: [] })).rule, "unknown-key");
  // Every kind and outcome the scenarios above make is one the lists name, and each of them is made by one.
  const current = { ...emptyRoadmap("web"), lanes: { now: [R(1)], next: [R(2), R(3)], later: [R(4), R(5)], notPlanned: [] } };
  const keep = parse(plan({ basis: roadmapId(current), lanes: { now: [R(2)], next: [R(5), R(4), R(3)], later: [R(6)], notPlanned: [{ ref: R(1), why: "done elsewhere" }] } })).plan;
  const moved = parse(plan({ basis: roadmapId(current), lanes: { now: [R(1)], next: [R(3)], later: [R(2)], notPlanned: [{ ref: R(4), why: "no one asked" }] } })).plan;
  const made = [
    ...applyRoadmapPlan({ plan: keep, current, items, pins: { [R(5)]: "later" }, settings: { mode: "keep", movesPerUpdate: 0 } }).changes,
    ...applyRoadmapPlan({ plan: moved, current, items, settings: { mode: "keep", movesPerUpdate: 3 } }).changes,
    ...applyRoadmapPlan({ plan: keep, current, items, settings: { mode: "advise" } }).changes,
  ];
  assert.deepEqual([...new Set(made.map((c) => c.outcome))].sort(), [...ROADMAP_CHANGE_OUTCOMES].sort());
  assert.deepEqual([...new Set(made.map((c) => c.kind))].sort(), [...ROADMAP_CHANGE_KINDS].sort());
});
