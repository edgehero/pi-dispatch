import assert from "node:assert/strict";
import { test } from "node:test";
import { ROADMAP_WAITS_MAX, ROADMAP_WAIT_WHO, applyRoadmapPlan, emptyRoadmap, parseRoadmapPlan, roadmapId } from "../src/roadmap-plan.mjs";
import { buildRoadmapSnapshot } from "../src/roadmap-snapshot.mjs";
import { moveOf } from "../src/roadmap-person.mjs";

// A screenshot of 7 Dec: items waiting for a person's answer (many of them pull requests answered with a review on the
// forge, with no console question) showed "starts when a Now slot frees". The flow's update may now say what each
// item waits for (`waitsFor`), judged and kept like a forecast, so the Timeline draws it as parked from that day.

const R = (n) => `github:acme/web#${n}`;
const items = [1, 2, 3, 4, 5, 6].map((n) => ({ ref: R(n), blockedBy: [] }));
const lanes = { now: [R(1)], next: [R(2), R(3)], later: [R(4)], notPlanned: [{ ref: R(5), why: "not now" }] };
const plan = (over = {}) => JSON.stringify({ version: 1, basis: null, lanes, ...over });
const parse = (text, current = null) => parseRoadmapPlan(text, { project: "web", items, current });
const refused = (text) => { const r = parse(text); return r.ok ? null : [r.field, r.rule]; };

test("a wait names an item the update places on Now, Next or Later, whom for, since a day, and why in one line", () => {
  const ok = parse(plan({ waitsFor: { [R(1)]: { who: "owner", since: "2026-12-03", why: "PR review requested from the owner" }, [R(2)]: { who: "the billing team", since: "2026-12-05" } } }));
  assert.equal(ok.ok, true);
  assert.deepEqual(ok.plan.roadmap.waitsFor, { [R(1)]: { who: "owner", since: "2026-12-03", why: "PR review requested from the owner" }, [R(2)]: { who: "the billing team", since: "2026-12-05" } });
  assert.deepEqual(ROADMAP_WAIT_WHO, ["owner", "person"]);
  assert.equal(parse(plan()).plan.roadmap.waitsFor, undefined, "no wait, no key: an earlier release's id for the same roadmap");
  assert.deepEqual(refused(plan({ waitsFor: [] })), ["waitsFor", "type"]);
  assert.deepEqual(refused(plan({ waitsFor: { [R(6)]: { who: "owner", since: "2026-12-03" } } })), ["waitsFor", "unknown-ref"], "an item the update does not place");
  assert.deepEqual(refused(plan({ waitsFor: { [R(5)]: { who: "owner", since: "2026-12-03" } } })), ["waitsFor", "unknown-ref"], "a dropped item waits for nothing");
  assert.deepEqual(refused(plan({ waitsFor: { [R(1)]: { who: "owner", since: "2026-12-03", until: "2026-12-09" } } })), ["waitsFor", "unknown-key"]);
  assert.deepEqual(refused(plan({ waitsFor: { [R(1)]: "owner" } })), ["waitsFor", "unknown-key"]);
  assert.deepEqual(refused(plan({ waitsFor: { [R(1)]: { since: "2026-12-03" } } })), ["waitsFor.who", "missing"]);
  assert.deepEqual(refused(plan({ waitsFor: { [R(1)]: { who: "x".repeat(41), since: "2026-12-03" } } })), ["waitsFor.who", "text"]);
  assert.deepEqual(refused(plan({ waitsFor: { [R(1)]: { who: "the\nowner", since: "2026-12-03" } } })), ["waitsFor.who", "text"]);
  assert.deepEqual(refused(plan({ waitsFor: { [R(1)]: { who: "owner" } } })), ["waitsFor.since", "missing"]);
  assert.deepEqual(refused(plan({ waitsFor: { [R(1)]: { who: "owner", since: "3 Dec" } } })), ["waitsFor.since", "type"]);
  assert.deepEqual(refused(plan({ waitsFor: { [R(1)]: { who: "owner", since: "2026-13-45" } } })), ["waitsFor.since", "type"]);
  assert.deepEqual(refused(plan({ waitsFor: { [R(1)]: { who: "owner", since: "2026-12-03", why: "x".repeat(141) } } })), ["waitsFor.why", "text"]);
  const many = Object.fromEntries(Array.from({ length: ROADMAP_WAITS_MAX + 1 }, (_, i) => [`github:acme/web#${1000 + i}`, { who: "owner", since: "2026-12-03" }]));
  assert.deepEqual(refused(plan({ waitsFor: many })), ["waitsFor", "range"], "no more than the item bound");
});

test("kept like a forecast in keep mode, but whether an item still waits is each update's word: placed without one, its wait is cleared", () => {
  const keep = { mode: "keep", alone: ["reorder", "next-later", "add-later"] };
  const base = { ...emptyRoadmap("web"), lanes: { now: [R(1)], next: [R(2), R(3)], later: [R(4)], notPlanned: [] } };
  const first = applyRoadmapPlan({ plan: parse(plan({ basis: roadmapId(base), waitsFor: { [R(1)]: { who: "owner", since: "2026-12-03" }, [R(4)]: { who: "person", since: "2026-12-04" } } }), base).plan, current: base, items, settings: keep });
  assert.deepEqual(first.roadmap.waitsFor, { [R(1)]: { who: "owner", since: "2026-12-03" }, [R(4)]: { who: "person", since: "2026-12-04" } });
  assert.notEqual(roadmapId(first.roadmap), roadmapId({ ...first.roadmap, waitsFor: undefined }), "a wait is part of the roadmap's id");
  // The next update places #1 without a wait and leaves #4 out: #1's wait is cleared, #4's kept.
  const next = JSON.stringify({ version: 1, basis: roadmapId(first.roadmap), lanes: { now: [R(1)], next: [R(2), R(3)] } });
  const second = applyRoadmapPlan({ plan: parse(next, first.roadmap).plan, current: first.roadmap, items, settings: keep });
  assert.deepEqual(second.roadmap.waitsFor, { [R(4)]: { who: "person", since: "2026-12-04" } });
  // An item closed since goes with its wait; when no wait is left the key goes too, so the id is an earlier release's.
  const closed = applyRoadmapPlan({ plan: parse(next, second.roadmap).plan, current: second.roadmap, items: items.filter((i) => i.ref !== R(4)), settings: keep });
  assert.equal(Object.hasOwn(closed.roadmap, "waitsFor"), false);
  // An item dropped (a request, so it stays where it is) keeps its wait until a person drops it; then it waits for nothing.
  const dropped = applyRoadmapPlan({ plan: parse(plan({ basis: roadmapId(base), lanes: { ...lanes, now: [], notPlanned: [{ ref: R(1), why: "x" }] }, waitsFor: { [R(4)]: { who: "owner", since: "2026-12-04" } } }), base).plan, current: first.roadmap, items, settings: { mode: "person" } });
  assert.deepEqual(dropped.roadmap.waitsFor, { [R(4)]: { who: "owner", since: "2026-12-04" } });
  // Advise mode keeps the roadmap's own waits; a person applying the proposal applies the update's.
  const current = { ...base, waitsFor: { [R(2)]: { who: "owner", since: "2026-12-01" } } };
  const proposed = parse(plan({ waitsFor: { [R(1)]: { who: "owner", since: "2026-12-03" } } }), current).plan;
  assert.deepEqual(applyRoadmapPlan({ plan: proposed, current, items, settings: { mode: "advise" } }).roadmap.waitsFor, { [R(2)]: { who: "owner", since: "2026-12-01" } });
  assert.deepEqual(applyRoadmapPlan({ plan: proposed, current, items, settings: { mode: "person" } }).roadmap.waitsFor, { [R(1)]: { who: "owner", since: "2026-12-03" } }, "#2 placed without a wait: cleared");
  // A person's move keeps the roadmap's waits as it keeps its forecasts.
  assert.deepEqual(moveOf(current, R(2), "later").waitsFor, current.waitsFor);
});

test("the job's snapshot says which items wait and since when, never whom for or why, and its presence says this worker takes waits", () => {
  const current = { id: "x", roadmap: { ...emptyRoadmap("web"), lanes: { now: [R(1)], next: [R(2)], later: [], notPlanned: [] }, waitsFor: { [R(1)]: { who: "the billing team", since: "2026-12-03", why: "secret reason" }, [R(9)]: { who: "owner", since: "2026-12-01" } } } };
  const read = { items: [R(1), R(2)].map((ref) => ({ ref, kind: "issue", blockedBy: [], blocks: [], parent: null, children: [], closes: [] })), repos: [], cut: false };
  const body = JSON.parse(buildRoadmapSnapshot({ project: "web", settings: { mode: "keep", nowLimit: 2, movesPerUpdate: 3 }, current, read }).body);
  assert.deepEqual(body.waitsFor, { [R(1)]: { since: "2026-12-03" } }, "an item no lane holds is left out");
  assert.deepEqual(JSON.parse(buildRoadmapSnapshot({ project: "web", settings: { mode: "keep", nowLimit: 2, movesPerUpdate: 3 }, current: null, read }).body).waitsFor, {});
  for (const secret of ["billing team", "secret reason"]) assert.ok(!JSON.stringify(body).includes(secret));
});

test("an item the update places with a wait that does not land on Now, Next or Later waits for nothing: pinned to Not planned, or a request to place a new item", () => {
  const keep = { mode: "keep", alone: ["reorder", "next-later", "add-later"] };
  // #5 is pinned to Not planned: the update puts it on Next with a wait, the pin keeps it where it is, and the wait goes.
  const pinnedBase = { ...emptyRoadmap("web"), lanes: { now: [R(1)], next: [R(2)], later: [R(4)], notPlanned: [{ ref: R(5), why: "not now" }] } };
  const toNext = parseRoadmapPlan(JSON.stringify({ version: 1, basis: roadmapId(pinnedBase), lanes: { now: [R(1)], next: [R(2), R(5)], later: [R(4)] }, waitsFor: { [R(5)]: { who: "owner", since: "2026-12-03" }, [R(2)]: { who: "person", since: "2026-12-04" } } }), { project: "web", items, current: pinnedBase, pins: { [R(5)]: "notPlanned" } });
  assert.equal(toNext.ok, true, "the judge takes it: a pin is the apply's to keep");
  const pinned = applyRoadmapPlan({ plan: toNext.plan, current: pinnedBase, items, pins: { [R(5)]: "notPlanned" }, settings: keep });
  assert.ok(pinned.roadmap.lanes.notPlanned.some((e) => e.ref === R(5)), "the pin held");
  assert.deepEqual(pinned.roadmap.waitsFor, { [R(2)]: { who: "person", since: "2026-12-04" } }, "#5's wait is not kept while it is on no lane of the three");
  // #6 is on no lane: placing it on Next is not one an update makes alone where only reordering is, so it waits as a
  // request on no lane, and its wait is not kept either.
  const fresh = { ...emptyRoadmap("web"), lanes: { now: [R(1)], next: [R(2)], later: [R(4)], notPlanned: [] } };
  const addNext = parseRoadmapPlan(JSON.stringify({ version: 1, basis: roadmapId(fresh), lanes: { now: [R(1)], next: [R(2), R(6)], later: [R(4)] }, waitsFor: { [R(6)]: { who: "owner", since: "2026-12-03" } } }), { project: "web", items, current: fresh });
  assert.equal(addNext.ok, true);
  const added = applyRoadmapPlan({ plan: addNext.plan, current: fresh, items, settings: { mode: "keep", alone: ["reorder"] } });
  assert.ok(!["now", "next", "later"].some((lane) => added.roadmap.lanes[lane].includes(R(6))), "the premise: #6 waits as a request, on no lane");
  assert.equal(Object.hasOwn(added.roadmap, "waitsFor"), false);
});

test("a wait's day may not be one that has not come yet (a day's grace for a flow ahead of UTC), and a person's drop to Not planned takes the wait", () => {
  const now = Date.UTC(2026, 11, 7, 12);
  const judged = (since) => parseRoadmapPlan(plan({ waitsFor: { [R(1)]: { who: "owner", since } } }), { project: "web", items, now });
  assert.equal(judged("2026-12-07").ok, true);
  assert.equal(judged("2026-12-08").ok, true, "tomorrow, within the grace");
  assert.deepEqual([judged("2026-12-09").field, judged("2026-12-09").rule], ["waitsFor.since", "range"]);
  assert.deepEqual([judged("2999-12-31").field, judged("2999-12-31").rule], ["waitsFor.since", "range"]);
  const base = { ...emptyRoadmap("web"), lanes: { now: [R(1)], next: [R(2)], later: [], notPlanned: [] }, waitsFor: { [R(1)]: { who: "owner", since: "2026-12-01" }, [R(2)]: { who: "person", since: "2026-12-02" } } };
  const dropped = moveOf(base, R(2), "notPlanned");
  assert.deepEqual(dropped.waitsFor, { [R(1)]: { who: "owner", since: "2026-12-01" } });
  const back = moveOf(dropped, R(2), "next");
  assert.deepEqual(back.waitsFor, { [R(1)]: { who: "owner", since: "2026-12-01" } }, "moved back, it starts with no wait rather than the old day");
  const both = moveOf(moveOf(base, R(1), "notPlanned"), R(2), "notPlanned");
  assert.equal(Object.hasOwn(both, "waitsFor"), false, "no wait left, no key");
});
