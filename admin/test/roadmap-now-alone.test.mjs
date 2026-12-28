import { test } from "node:test";
import assert from "node:assert/strict";
import { emptyRoadmap } from "@edgehero/pi-dispatch/roadmap-plan";
import { personsNow, placerOf } from "@edgehero/pi-dispatch/roadmap-store";
import { agentReadProjection } from "../src/agent-read.mjs";
import { ROADMAP_ACTIONS, ROADMAP_WRITE_RULES, moveAsked } from "../src/console/roadmap-actions.mjs";
import { asksHtml, roadmapChangedTab, whyWaits } from "../src/console/panels/roadmap-tab.mjs";
import { makeRoadmapService } from "../src/roadmap-view.mjs";
import { roadmapModel } from "../src/console/panels/roadmap.mjs";
import { tempDir } from "./helpers/temp-dir.mjs";

// Issue #1363: a roadmap's flow may be let into Now, and drive never starts what it put there. A person's Undo on the console
// puts an item back; it must not make the flow's item look like that person's choice (the store's own attacks are the worker's).

const NOW = Date.UTC(2026, 11, 24, 12, 0, 0);
const A = (n) => `github:acme/web#${n}`;
const ALONE = ["reorder", "next-later", "add-later", "into-now", "out-of-now"];
const lanes = (now, next = [], later = []) => ({ ...emptyRoadmap("web"), lanes: { now, next, later, notPlanned: [] } });
const FACTS = { at: "2026-12-24T11:00:00.000Z", cut: false, repos: [{ member: "github:acme/web", state: "read" }], items: [1, 2, 3, 4].map((n) => ({ ref: A(n), member: "github:acme/web", kind: "issue", draft: false, blockedBy: [], blocks: [], closes: [], children: [] })), done: [] };

/** What the roadmap store asks of Valkey, its compare and set as the script does it. */
function fakeRedis() {
  const kv = new Map();
  const hashes = new Map();
  const lists = new Map();
  const h = (k) => (hashes.has(k) ? hashes.get(k) : hashes.set(k, new Map()).get(k));
  return {
    kv,
    async get(k) { return kv.get(k) ?? null; },
    async set(k, v, ...rest) { if (rest.includes("NX") && kv.has(k)) return null; kv.set(k, v); return "OK"; },
    async del(...ks) { for (const k of ks) { kv.delete(k); hashes.delete(k); } return ks.length; },
    async hgetall(k) { return Object.fromEntries(h(k)); },
    async hset(k, ...pairs) { for (let i = 0; i < pairs.length; i += 2) h(k).set(pairs[i], pairs[i + 1]); return 1; },
    async hdel(k, ...fs) { for (const f of fs) h(k).delete(f); return 1; },
    async zadd() { return 1; },
    async zremrangebyscore() { return 0; },
    async pexpire() { return 1; },
    async hlen(k) { return h(k).size; },
    async lrange(k, a, b) { return (lists.get(k) ?? []).slice(a, b === -1 ? undefined : b + 1); },
    async eval(script, n, ...args) {
      const keys = args.slice(0, n);
      const argv = args.slice(n);
      if (n === 1) { if (kv.get(keys[0]) === argv[0]) kv.delete(keys[0]); return 1; }
      if ((kv.get(keys[0]) ?? "") !== argv[0]) return 0;
      kv.set(keys[0], argv[1]);
      kv.set(keys[1], argv[2]);
      lists.set(keys[2], [argv[3], ...(lists.get(keys[2]) ?? [])].slice(0, Number(argv[4])));
      hashes.set(keys[3], new Map());
      for (let i = 6; i < argv.length; i += 2) hashes.get(keys[3]).set(argv[i], argv[i + 1]);
      for (const ref of JSON.parse(argv[5])) h(keys[4]).delete(ref);
      return 1;
    },
  };
}

/** A console over a store: the flow writes as its job does, a person through the action's own preview, confirm and Undo. */
function world(t) {
  const roadmap = makeRoadmapService({ redis: fakeRedis(), logsDir: tempDir("roadmap-now-alone-"), now: () => NOW });
  const { store } = roadmap;
  const ctx = { session: { role: "operator", name: "ops" }, now: () => NOW, a: { roadmap, rm: { readProjects: () => ({ projects: [{ id: "web", members: ["github:acme/web"], roadmap: { mode: "keep", nowLimit: 4, movesPerUpdate: 3, alone: ALONE } }] }) }, paths: { projectsFile: "p.json" } } };
  const flow = async (next) => {
    const held = await store.current("web");
    assert.equal((await store.write("web", { roadmap: next, expectedId: held?.id ?? null, writer: { kind: "roadmap-job", jobId: "j-1" }, row: { outcome: "applied" }, now: NOW })).outcome, "applied");
  };
  const act = async (name, body, as = ctx) => {
    const action = ROADMAP_ACTIONS.find((a) => a.name === name);
    const out = await action.preview(body, as);
    if (!out.payload) return out;
    const done = await action.apply({ payload: out.payload }, as);
    assert.equal(done.ok, true, JSON.stringify(done));
    return { ...out, undo: ROADMAP_WRITE_RULES[name].inverse({ payload: out.payload }) };
  };
  const counts = async () => [...personsNow(await store.current("web"), await store.pins("web"), ALONE)];
  return { store, ctx, flow, act, counts };
}
const FLOWS = lanes([A(1), A(2)], [A(3)]);
const begin = async (t) => {
  const w = world(t);
  await w.store.setItems("web", FACTS);
  await w.flow(FLOWS);
  assert.deepEqual(await w.counts(), [], "the flow put both there");
  return w;
};

test("attack, a person takes the flow's item out of Now and presses Undo: it is still the flow's", async (t) => {
  const w = await begin(t);
  const out = await w.act("roadmap-move", { project: "web", ref: A(2), lane: "next" });
  assert.equal(out.undo.body.back, true);
  await w.act(out.undo.action, out.undo.body);
  assert.deepEqual((await w.store.current("web")).roadmap.lanes.now, [A(1), A(2)]);
  assert.deepEqual(await w.counts(), []);
  // The Undo's own Undo, and that one's again.
  const again = await w.act("roadmap-move", { project: "web", ref: A(2), lane: "next", back: true });
  await w.act(again.undo.action, again.undo.body);
  assert.deepEqual(await w.counts(), []);
  // The same move made by hand is the person's, as it always was.
  await w.act("roadmap-move", { project: "web", ref: A(2), lane: "next" });
  await w.act("roadmap-move", { project: "web", ref: A(2), lane: "now" });
  assert.deepEqual(await w.counts(), [A(2)]);
});

test("attack, several taken out at once and put back; a reorder in Now and its Undo", async (t) => {
  const w = await begin(t);
  const out = await w.act("roadmap-move", { project: "web", refs: [A(1), A(2)], lane: "later" });
  assert.equal(out.undo.body.places.length, 2);
  await w.act(out.undo.action, out.undo.body);
  assert.deepEqual(await w.counts(), []);
  const moved = await w.act("roadmap-move", { project: "web", ref: A(2), lane: "now", position: 1 });
  assert.deepEqual(await w.counts(), [], "an order inside Now is no word for the item");
  const says = /^Drive still leaves it: nobody but the flow is known to have put it in Now, and ordering it there changes none of that\. Pin it, or move it into Now from another lane, to let drive start it$/;
  assert.equal(moved.summary.filter((line) => says.test(line)).length, 1, "and the preview says so");
  await w.act(moved.undo.action, moved.undo.body);
  assert.deepEqual(await w.counts(), []);
  // An agent's token's order says no more; a move from another lane is the mover's, and then the preview has nothing to add.
  const agent = { ...w.ctx, session: { role: "agent", name: "bot" } };
  assert.equal((await w.act("roadmap-move", { project: "web", ref: A(2), lane: "now", position: 1 }, agent)).summary.filter((line) => says.test(line)).length, 1);
  assert.deepEqual(await w.counts(), []);
  await w.act("roadmap-move", { project: "web", ref: A(3), lane: "now" });
  const own = await w.act("roadmap-move", { project: "web", ref: A(3), lane: "now", position: 1 });
  assert.deepEqual([await w.counts(), own.summary.some((line) => says.test(line))], [[A(3)], false]);
  assert.equal((await w.act("roadmap-move", { project: "web", ref: A(1), lane: "next" })).summary.some((line) => says.test(line)), false, "nor of an item that leaves Now");
});

test("a person's own item, taken out by the flow and put back by What changed's Undo, is that person's again", async (t) => {
  const w = await begin(t);
  await w.act("roadmap-move", { project: "web", ref: A(3), lane: "now" });
  assert.deepEqual(await w.counts(), [A(3)]);
  await w.flow(lanes([A(1), A(2)], [A(3)]));
  await w.act("roadmap-move", { project: "web", ref: A(3), lane: "now", back: true });
  assert.deepEqual(await w.counts(), [A(3)]);
  assert.equal(placerOf(await w.store.current("web"), A(3)), "person");
});

test("attack, an Undo of a request a person applied: what goes back into Now is the flow's still", async (t) => {
  const w = await begin(t);
  const held = await w.store.current("web");
  await w.store.editProposal("web", () => ({ basis: held.id, roadmap: null, changes: [], requests: [{ kind: "out-of-now", ref: A(2), from: "now", to: "next" }], at: "2026-12-24T11:00:00.000Z", jobId: "j-1" }));
  const out = await w.act("roadmap-apply", { project: "web", request: 1 });
  assert.deepEqual(out.undo.body, { project: "web", ref: A(2), lane: "now", back: true });
  await w.act(out.undo.action, out.undo.body);
  assert.deepEqual(await w.counts(), []);
});

test("back is an Undo's word: true or left out, one item, a person's alone", async (t) => {
  for (const back of [false, "true", 1, null]) assert.throws(() => moveAsked({ ref: A(1), lane: "now", back }), /back is true/);
  assert.throws(() => moveAsked({ refs: [A(1), A(2)], lane: "now", back: true }), /one item back/);
  assert.throws(() => moveAsked({ places: [{ ref: A(1), lane: "now" }], back: true }), /alone/);
  assert.equal(Object.hasOwn(moveAsked({ ref: A(1), lane: "now" }), "back"), false);
  const w = await begin(t);
  for (const as of [{ ...w.ctx, session: { role: "agent", name: "bot" } }, { ...w.ctx, surface: "tool" }]) assert.match((await w.act("roadmap-move", { project: "web", ref: A(3), lane: "now", back: true }, as)).refusal, /a person's; an agent moves items into a lane/);
});

test("every Undo the Roadmap tab draws says it is one", () => {
  const row = { at: "2026-12-24T11:00:00.000Z", outcome: "applied", kind: "person-move", ref: A(2), from: "now", to: "next", writer: { kind: "person", by: "ops" } };
  const view = { query: { id: "web" }, role: "operator", now: NOW, data: { now: NOW, snapshot: { projects: { projects: [{ id: "web", members: ["github:acme/web"], roadmap: { mode: "keep", nowLimit: 2, movesPerUpdate: 3, alone: ALONE } }] }, triggers: { triggers: [] }, parked: [] }, roadmap: { current: { id: "0123456789abcdef", at: row.at, roadmap: lanes([A(1)], [A(2)]) }, proposal: null, pins: {}, last: null, log: [row], facts: FACTS } } };
  const changed = String(roadmapChangedTab(view));
  assert.match(changed, /data-action="roadmap-move"/);
  assert.match(changed, /name="back" value="true" data-type="json"/);
  const ask = { v: 1, id: "a".repeat(16), kind: "add", ref: A(3), member: "github:acme/web", lane: "now", state: "placed", result: { ref: A(3), from: "next", fromAt: 1, to: "now", toAt: 1 } };
  assert.match(String(asksHtml({ id: "web", asks: [ask], short: (r) => r })), /name="back" value="true" data-type="json"/);
});

test("why a request waits: each kind by its own words, and what the switches allow never said to be a person's alone", () => {
  const three = { alone: ["reorder", "next-later", "add-later"] };
  const wide = { alone: [...three.alone, "into-now", "out-of-now", "drop"] };
  const into = { kind: "into-now", from: "next", to: "now" };
  const drop = { kind: "drop", from: "later", to: "notPlanned" };
  assert.notEqual(whyWaits(into, three), whyWaits(into, wide));
  assert.equal(whyWaits({ ...into, because: "now-full" }, wide, "you"), "Now is at its limit, so this one waits for you");
  assert.equal(whyWaits({ ...into, because: "now-full" }, wide, "a person"), "Now is at its limit, so this one waits for a person");
  assert.equal(whyWaits({ kind: "goals" }, wide, "you"), "the goals are yours: the flow may only propose them");
  assert.equal(whyWaits({ kind: "goals" }, wide, "a person"), "the goals are a person's: the flow may only propose them");
  assert.equal(whyWaits({ ...drop, because: "in-work" }, wide), "a job is queued or running for it, or a question on it is open, so the flow may not take it away");
  assert.equal(whyWaits({ ...drop, because: "work-unread" }, wide), "what is being worked could not be read, so the flow left it where it is");
  assert.equal(whyWaits(drop, wide), "it was asked before the flow could make it alone");
  assert.equal(whyWaits({ ...drop, from: "now" }, { alone: [...three.alone, "drop"] }), "it stands in Now, which the flow may not move an item out of alone", "a drop out of Now needs both switches");
  for (const settings of [three, wide, {}, null]) for (const request of [into, drop, { kind: "out-of-now", from: "now", to: "next" }, { kind: "goals" }]) assert.doesNotMatch(whyWaits(request, settings), /never/, JSON.stringify([settings, request]));
});

test("an item of Now nobody wrote down who placed: a person's as before while the switch is off, and nobody's once it is on, so the lane says drive leaves it", () => {
  const draw = (placed, alone) => roadmapModel({ query: { id: "web" }, role: "operator", data: { now: 0, snapshot: { projects: { projects: [{ id: "web", members: ["github:acme/web"], roadmap: { mode: "drive", nowLimit: 2, alone } }] } }, roadmap: { current: { id: "0123456789abcdef", at: "2026-10-08T10:00:00.000Z", placed, roadmap: { version: 1, project: "web", lanes: { now: ["github:acme/web#1"], next: [], later: [], notPlanned: [] }, why: {}, forecast: {}, dependsOn: {} } }, pins: {}, log: [], facts: null } } }).lanes.now[0].placer;
  const REF = "github:acme/web#1";
  for (const placed of [undefined, { [REF]: "unrecorded" }]) assert.deepEqual([draw(placed, ["reorder"]), draw(placed, ["into-now", "out-of-now"])], ["person", "unrecorded"], JSON.stringify(placed));
  for (const alone of [["reorder"], ["into-now", "out-of-now"]]) assert.deepEqual([draw({ [REF]: "roadmap-job" }, alone), draw({ [REF]: "person" }, alone), draw({ [REF]: "made-up" }, alone)], ["roadmap-job", "person", "unknown"]);
});

test("an agent's copy of a request says why it waits in the closed words, and no other word of it", () => {
  const request = (because) => ({ kind: "drop", ref: A(1), from: "now", to: "notPlanned", why: "a stranger's text", ...(because && { because }) });
  const because = ["now-full", "in-work", "work-unread", "a stranger's text", undefined];
  const copy = agentReadProjection({ roadmap: { current: null, proposal: { basis: null, at: null, requests: because.map(request) } } });
  assert.deepEqual(copy.roadmap.proposal.requests.map((r) => r.because), ["now-full", "in-work", "work-unread", undefined, undefined]);
  assert.doesNotMatch(JSON.stringify(copy), /stranger/);
});
