import assert from "node:assert/strict";
import { test } from "node:test";
import { emptyRoadmap, roadmapId } from "../src/roadmap-plan.mjs";
import { moveOf, personItems, planPersonMove, planProposalApply, planRequestApply, withoutRequest } from "../src/roadmap-person.mjs";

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
  assert.equal(got.pinTo, "now", "the pin goes with it");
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
