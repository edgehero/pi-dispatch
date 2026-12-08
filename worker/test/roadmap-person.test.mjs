import assert from "node:assert/strict";
import { test } from "node:test";
import { emptyRoadmap, roadmapId } from "../src/roadmap-plan.mjs";
import { ROADMAP_PERSON_REFS_MAX, moveOf, personItems, placedOf, planPersonMove, planPersonPlaces, planProposalApply, planRequestApply, withoutRequest } from "../src/roadmap-person.mjs";

// Issue #1254, the Roadmap tab: a person's changes, each planned from what the store holds now.

const R = (n) => `github:acme/web#${n}`;
const roadmap = { ...emptyRoadmap("web"), lanes: { now: [R(1)], next: [R(2), R(3)], later: [R(4)], notPlanned: [{ ref: R(5), why: "out of scope" }] }, why: { [R(2)]: "next after the launch" } };
const current = { id: roadmapId(roadmap), roadmap };
const facts = { at: "2026-12-06T12:00:00.000Z", cut: false, repos: [{ member: "github:acme/web", state: "read" }], items: [1, 2, 3, 4, 5, 6].map((n) => ({ ref: R(n), kind: "issue", blockedBy: [], blocks: [], parent: null, children: [], closes: [] })) };

test("a person's move: into any lane, its pin going with it, past the Now limit said, and only an open item", () => {
  const got = planPersonMove({ project: "web", current, facts, pins: { [R(3)]: "next" }, ref: R(3), lane: "now", nowLimit: 1 });
  assert.deepEqual(got.roadmap.lanes.now, [R(1), R(3)]);
  assert.deepEqual(got.roadmap.lanes.next, [R(2)]);
  assert.equal(got.expectedId, current.id);
  assert.deepEqual(got.change, { ref: R(3), from: "next", to: "now", kind: "person-move" });
  assert.deepEqual(got.pinMoves, [{ ref: R(3), to: "now" }], "the pin goes with it");
  assert.equal(got.overNow, 2);
  assert.match(planPersonMove({ project: "web", current, facts, ref: R(1), lane: "now" }).unchanged, /already in Now/);
  assert.match(planPersonMove({ project: "web", current, facts, ref: R(99), lane: "now" }).refusal, /not an open item of web/);
  assert.match(planPersonMove({ project: "web", current, facts, ref: R(1), lane: "soon" }).refusal, /there is no lane soon/);
  // A drop carries a reason; moving out of Not planned takes its reason away.
  assert.deepEqual(planPersonMove({ project: "web", current, facts, ref: R(4), lane: "notPlanned" }).roadmap.lanes.notPlanned.at(-1), { ref: R(4), why: "moved here by a person" });
  assert.deepEqual(planPersonMove({ project: "web", current, facts, ref: R(5), lane: "later" }).roadmap.lanes.notPlanned, []);
  // A new open item joins a lane; with no roadmap yet, the first move makes one.
  assert.deepEqual(planPersonMove({ project: "web", current: null, facts, ref: R(6), lane: "next" }).roadmap.lanes.next, [R(6)]);
});

// Issue #1294: a place in the lane, several items at once, and putting them back where each was.
const lanes = (r) => ({ now: r.lanes.now, next: r.lanes.next, later: r.lanes.later, notPlanned: r.lanes.notPlanned.map((e) => e.ref) });
const wide = { ...emptyRoadmap("web"), lanes: { now: [R(1)], next: [R(2), R(3), R(4), R(6)], later: [R(7), R(8)], notPlanned: [{ ref: R(5), why: "out of scope" }] } };
const wideCurrent = { id: roadmapId(wide), roadmap: wide };
const wideFacts = { ...facts, items: [1, 2, 3, 4, 5, 6, 7, 8, 9].map((n) => ({ ref: R(n), kind: "issue", blockedBy: [], blocks: [], parent: null, children: [], closes: [] })) };

test("a move to a place: a position from 1, above or below an item the lane holds, else the end; the item's place before and after said (#1294)", () => {
  const plan = (o) => planPersonMove({ project: "web", current: wideCurrent, facts: wideFacts, ...o });
  assert.deepEqual(plan({ ref: R(6), lane: "next", position: 1 }).roadmap.lanes.next, [R(6), R(2), R(3), R(4)]);
  assert.deepEqual(plan({ ref: R(2), lane: "next", position: 3 }).roadmap.lanes.next, [R(3), R(4), R(2), R(6)], "counted with the moved item out, as an edit's");
  assert.deepEqual(plan({ ref: R(2), lane: "next", position: 99 }).roadmap.lanes.next, [R(3), R(4), R(6), R(2)], "past the end is the end");
  assert.deepEqual(plan({ ref: R(6), lane: "next", above: R(3) }).roadmap.lanes.next, [R(2), R(6), R(3), R(4)]);
  assert.deepEqual(plan({ ref: R(2), lane: "next", below: R(4) }).roadmap.lanes.next, [R(3), R(4), R(2), R(6)]);
  assert.deepEqual(plan({ ref: R(7), lane: "next", above: R(2) }).roadmap.lanes.next, [R(7), R(2), R(3), R(4), R(6)], "from another lane");
  const moved = plan({ ref: R(7), lane: "next", below: R(3) });
  assert.deepEqual(moved.changes, [{ ref: R(7), from: "later", fromAt: 1, to: "next", toAt: 3 }]);
  assert.deepEqual(plan({ ref: R(9), lane: "later", position: 1 }).changes, [{ ref: R(9), from: null, fromAt: null, to: "later", toAt: 1 }], "an item no lane held");
  // No place named and already in the lane: it stays where it is, as moving to a lane always did.
  assert.match(plan({ ref: R(3), lane: "next" }).unchanged, /already in Next/);
  assert.match(plan({ ref: R(2), lane: "next", position: 1 }).unchanged, /already there/);
  assert.match(plan({ ref: R(2), lane: "next", above: R(3) }).unchanged, /already there/);
  // Refused, with what was wrong: an anchor not in the lane or one of the moved, two places, a position from 0.
  assert.match(plan({ ref: R(2), lane: "next", above: R(7) }).refusal, /github:acme\/web#7 is not in Next/);
  assert.match(plan({ ref: R(2), lane: "next", above: R(2) }).refusal, /is one of the items moved/);
  assert.match(plan({ ref: R(2), lane: "next", position: 1, above: R(3) }).refusal, /say where in the lane once/);
  assert.match(plan({ ref: R(2), lane: "next", position: 0 }).refusal, /counts from 1/);
  assert.match(plan({ ref: R(2), lane: null, position: 1 }).refusal, /has no place/);
});

test("several items move together in the order given, judged as one move: each open, the Now limit, each pin with it (#1294)", () => {
  const plan = (o) => planPersonMove({ project: "web", current: wideCurrent, facts: wideFacts, ...o });
  const got = plan({ refs: [R(4), R(7)], lane: "next", position: 1, pins: { [R(7)]: "later", [R(4)]: "next" } });
  assert.deepEqual(got.roadmap.lanes.next, [R(4), R(7), R(2), R(3), R(6)]);
  assert.deepEqual(got.roadmap.lanes.later, [R(8)]);
  assert.deepEqual(got.changes.map((c) => [c.ref, c.from, c.fromAt, c.to, c.toAt]), [[R(4), "next", 3, "next", 1], [R(7), "later", 1, "next", 2]]);
  assert.deepEqual(got.pinMoves, [{ ref: R(7), to: "next" }], "only a pin of another lane moves");
  assert.deepEqual(plan({ refs: [R(8), R(7)], lane: "next", below: R(6) }).roadmap.lanes.next, [R(2), R(3), R(4), R(6), R(8), R(7)]);
  assert.deepEqual(plan({ refs: [R(5), R(8)], lane: "now" }).roadmap.lanes.now, [R(1), R(5), R(8)], "out of Not planned, to the end");
  assert.match(plan({ refs: [R(2), R(99)], lane: "now" }).refusal, /github:acme\/web#99 is not an open item of web/, "one closed item refuses the whole move");
  assert.match(plan({ refs: [R(2), R(2)], lane: "now" }).refusal, /names each item once/);
  assert.match(plan({ refs: [], lane: "now" }).refusal, new RegExp(`up to ${ROADMAP_PERSON_REFS_MAX} at once`));
  assert.match(plan({ refs: Array.from({ length: ROADMAP_PERSON_REFS_MAX + 1 }, (_, n) => R(n + 1)), lane: "now" }).refusal, /up to 20 at once/);
  assert.match(plan({ refs: [R(2), R(3)], lane: "next" }).unchanged, /2 items are already in Next/);
  // Past the Now limit only when the move fills Now beyond it; a reorder inside a Now already over it passes nothing.
  assert.equal(plan({ refs: [R(2), R(3)], lane: "now", nowLimit: 2 }).overNow, 3);
  assert.equal(plan({ refs: [R(2)], lane: "now", nowLimit: 2 }).overNow, null);
  const full = { ...wide, lanes: { ...wide.lanes, now: [R(1), R(2), R(3)], next: [R(4), R(6)] } };
  assert.equal(planPersonMove({ project: "web", current: { id: roadmapId(full), roadmap: full }, facts: wideFacts, ref: R(3), lane: "now", position: 1, nowLimit: 2 }).overNow, null);
});

test("off the lanes, and back where each was: the Undo of a move of several from several lanes and places (#1294)", () => {
  // An item off the lanes: its pin comes off with it, and its wait.
  const waits = { ...wide, waitsFor: { [R(3)]: { who: "owner", since: "2026-12-01" }, [R(4)]: { who: "owner", since: "2026-12-02" } } };
  const off = planPersonMove({ project: "web", current: { id: roadmapId(waits), roadmap: waits }, facts: wideFacts, ref: R(3), lane: null, pins: { [R(3)]: "next" } });
  assert.deepEqual(lanes(off.roadmap).next, [R(2), R(4), R(6)]);
  assert.deepEqual(off.changes, [{ ref: R(3), from: "next", fromAt: 2, to: null, toAt: null }]);
  assert.deepEqual(off.pinMoves, [{ ref: R(3), to: null }]);
  assert.deepEqual(Object.keys(off.roadmap.waitsFor), [R(4)]);
  assert.match(planPersonMove({ project: "web", current: wideCurrent, facts: wideFacts, ref: R(9), lane: null }).unchanged, /on no lane already/);
  // Several moved to the top of Next from Next and Later, then put back from the places the move said.
  const moved = planPersonMove({ project: "web", current: wideCurrent, facts: wideFacts, refs: [R(6), R(3), R(8)], lane: "next", position: 1 });
  assert.deepEqual(moved.roadmap.lanes.next, [R(6), R(3), R(8), R(2), R(4)]);
  const back = planPersonPlaces({ project: "web", current: { id: roadmapId(moved.roadmap), roadmap: moved.roadmap }, facts: wideFacts, places: moved.changes.map((c) => ({ ref: c.ref, lane: c.from, position: c.fromAt })) });
  assert.deepEqual(lanes(back.roadmap), lanes(wide), "every item where it was");
  assert.deepEqual(back.changes.map((c) => [c.ref, c.to, c.toAt]).sort(), [[R(3), "next", 2], [R(6), "next", 4], [R(8), "later", 2]].sort());
  // One at a time would not: the item still at its new place shifts the next one's index.
  let oneByOne = moved.roadmap;
  for (const c of moved.changes) oneByOne = moveOf(oneByOne, c.ref, c.from, { position: c.fromAt - 1 });
  assert.notDeepEqual(lanes(oneByOne), lanes(wide));
  // Back off the lanes, and into Not planned with a person's reason; judged as a move: an item closed since is refused.
  const fromNowhere = planPersonPlaces({ project: "web", current: wideCurrent, facts: wideFacts, places: [{ ref: R(2), lane: null }, { ref: R(7), lane: "notPlanned", position: 1 }] });
  assert.deepEqual(lanes(fromNowhere.roadmap), { now: [R(1)], next: [R(3), R(4), R(6)], later: [R(8)], notPlanned: [R(7), R(5)] });
  assert.deepEqual(fromNowhere.roadmap.lanes.notPlanned[0], { ref: R(7), why: "moved here by a person" });
  assert.match(planPersonPlaces({ project: "web", current: wideCurrent, facts: { ...wideFacts, items: wideFacts.items.filter((i) => i.ref !== R(2)) }, places: [{ ref: R(2), lane: "later" }] }).refusal, /not an open item/);
  assert.match(planPersonPlaces({ project: "web", current: wideCurrent, facts: wideFacts, places: [{ ref: R(2), lane: null, position: 1 }] }).refusal, /counts from 1, in a lane/);
  assert.match(planPersonPlaces({ project: "web", current: wideCurrent, facts: wideFacts, places: [{ ref: R(2), lane: "next", position: 1 }] }).unchanged, /already there/);
  assert.deepEqual(placedOf(wide, []).lanes, wide.lanes, "nothing named, nothing moves");
});

test("a read that missed items keeps the roadmap's own as open; one with no facts at all judges by the roadmap alone", () => {
  const cut = { ...facts, cut: true, items: facts.items.slice(0, 2) };
  assert.deepEqual(personItems(cut, roadmap).map((i) => i.ref).sort(), [R(1), R(2), R(3), R(4), R(5)].sort());
  assert.deepEqual(personItems(null, roadmap).map((i) => i.ref).sort(), [R(1), R(2), R(3), R(4), R(5)].sort());
  // A complete read is the truth: an item it does not hold was closed, and no change may name it.
  const closed = { ...facts, items: facts.items.filter((i) => i.ref !== R(4)) };
  assert.match(planPersonMove({ project: "web", current, facts: closed, ref: R(4), lane: "next" }).refusal, /not an open item/);
});

test("a request applies against the roadmap as it is: an item that moved, closed or is pinned is refused, and goals are the file's", () => {
  const proposal = { basis: current.id, roadmap: null, requests: [{ kind: "into-now", ref: R(2), from: "next", to: "now", why: "it unblocks the release" }, { kind: "drop", ref: R(4), from: "later", to: "notPlanned", why: "duplicate of #3" }, { kind: "goals", text: "Ship it" }], at: "2026-12-06T11:00:00.000Z" };
  const into = planRequestApply({ project: "web", current, proposal, index: 0, facts });
  assert.deepEqual(into.roadmap.lanes.now, [R(1), R(2)]);
  assert.deepEqual(into.change, { ref: R(2), from: "next", to: "now", kind: "into-now" });
  assert.deepEqual(planRequestApply({ project: "web", current, proposal, index: 1, facts }).roadmap.lanes.notPlanned.at(-1), { ref: R(4), why: "duplicate of #3" }, "a drop keeps the flow's reason");
  assert.deepEqual(planRequestApply({ project: "web", current, proposal, index: 2, facts }), { goals: "Ship it" });
  const moved = { ...current, roadmap: moveOf(roadmap, R(2), "later") };
  assert.match(planRequestApply({ project: "web", current: moved, proposal, index: 0, facts }).refusal, /has moved since this request \(it is in Later, and the request was made with it in Next\)/);
  assert.match(planRequestApply({ project: "web", current, proposal, index: 0, facts, pins: { [R(2)]: "next" } }).refusal, /is pinned to Next; take its pin off first/);
  assert.match(planRequestApply({ project: "web", current, proposal, index: 0, facts: { ...facts, items: facts.items.filter((i) => i.ref !== R(2)) } }).refusal, /no longer an open item/);
  assert.match(planRequestApply({ project: "web", current, proposal, index: 7, facts }).refusal, /there is no request 8 \(web has 3\)/);
  // Settled one by one: the proposal is left with the rest, and with none left and no whole proposal, nothing.
  assert.deepEqual(withoutRequest(proposal, 0).requests.map((r) => r.kind), ["drop", "goals"]);
  assert.equal(withoutRequest({ ...proposal, requests: [proposal.requests[0]] }, 0), null);
});

test("an advise proposal applies whole only on the roadmap it was made on, a pinned item staying where a person put it", () => {
  const proposed = { ...roadmap, lanes: { now: [R(2)], next: [R(1), R(3)], later: [R(4)], notPlanned: [{ ref: R(5), why: "out of scope" }] } };
  const got = planProposalApply({ project: "web", current, proposal: { basis: current.id, roadmap: proposed, changes: [] }, facts, pins: { [R(1)]: "now" } });
  assert.deepEqual(got.roadmap.lanes.now, [R(1), R(2)]);
  assert.ok(got.changes.some((c) => c.ref === R(1) && c.outcome === "pinned"));
  assert.match(planProposalApply({ project: "web", current, proposal: { basis: "0".repeat(16), roadmap: proposed }, facts }).refusal, /the roadmap changed since this proposal was made/);
  assert.match(planProposalApply({ project: "web", current, proposal: { basis: current.id, roadmap: null, requests: [] }, facts }).refusal, /requests only/);
  assert.match(planProposalApply({ project: "web", current, proposal: null, facts }).refusal, /no proposal to apply/);
});

test("a reference may hold a space (an Azure project's name), never a # or ! inside its path, nor a control character", async () => {
  const { ROADMAP_REF_RE } = await import("../src/roadmap-plan.mjs");
  for (const ok of ["azure:Fabrikam Fiber#77", "azure:Fabrikam Fiber/Web App!5", "github:acme/web#12"]) assert.ok(ROADMAP_REF_RE.test(ok), ok);
  for (const bad of ["azure:a#b#1", "github:acme/web\u0000#1", "github:#1", "github:acme/web#0"]) assert.ok(!ROADMAP_REF_RE.test(bad), bad);
});

test("several moved to a lane with no place: one already there stays where it is, the others go to the end in the order given; an Undo listed bottom-up still lands each where it was (#1294)", () => {
  const two = { ...emptyRoadmap("web"), lanes: { now: [R(1)], next: [R(2), R(3), R(4), R(6)], later: [R(7), R(8)], notPlanned: [] } };
  const twoFacts = { ...facts, items: [1, 2, 3, 4, 6, 7, 8].map((n) => ({ ref: R(n), kind: "issue", blockedBy: [], blocks: [], parent: null, children: [], closes: [] })) };
  const got = planPersonMove({ project: "web", current: { id: roadmapId(two), roadmap: two }, facts: twoFacts, refs: [R(3), R(7)], lane: "next" });
  assert.deepEqual(got.roadmap.lanes.next, [R(2), R(3), R(4), R(6), R(7)], "#3 stays in its place, #7 joins at the end");
  assert.deepEqual(got.roadmap.lanes.later, [R(8)]);
  // [a, b, c, d, e] with b and d moved off, put back from places listed d first: the sort by position is what lands them.
  const five = { ...emptyRoadmap("web"), lanes: { now: [], next: [R(1), R(2), R(3), R(4), R(6)], later: [], notPlanned: [] } };
  const fiveFacts = { ...facts, items: [1, 2, 3, 4, 6].map((n) => ({ ref: R(n), kind: "issue", blockedBy: [], blocks: [], parent: null, children: [], closes: [] })) };
  const off = planPersonMove({ project: "web", current: { id: roadmapId(five), roadmap: five }, facts: fiveFacts, refs: [R(2), R(4)], lane: null });
  assert.deepEqual(off.roadmap.lanes.next, [R(1), R(3), R(6)]);
  const back = planPersonPlaces({ project: "web", current: { id: roadmapId(off.roadmap), roadmap: off.roadmap }, facts: fiveFacts, places: [{ ref: R(4), lane: "next", position: 4 }, { ref: R(2), lane: "next", position: 2 }] });
  assert.deepEqual(back.roadmap.lanes.next, [R(1), R(2), R(3), R(4), R(6)]);
});
