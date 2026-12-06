import assert from "node:assert/strict";
import { mkdirSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { tempDir } from "./helpers/temp-dir.mjs";
import { makeCollectRoadmap } from "../src/roadmap-collect.mjs";
import { emptyRoadmap, roadmapId } from "../src/roadmap-plan.mjs";
import { ROADMAP_SNAPSHOT_OVERSIZE, buildRoadmapSnapshot, makeRoadmapSnapshot } from "../src/roadmap-snapshot.mjs";

// Issue #1254: a roadmap job's input and what its plan becomes.

const R = (n) => `github:acme/web#${n}`;
const items = [1, 2, 3, 4].map((n) => ({ ref: R(n), kind: "issue", number: n, title: `secret title ${n}`, author: "someone", updatedAt: Date.parse("2026-12-01T00:00:00Z"), draft: false, blockedBy: [], blocks: [], parent: null, children: [], closes: [] }));
const settings = (mode) => ({ mode, goals: "stable exports first", hour: 6, nowLimit: 2, movesPerUpdate: 3, alone: ["reorder", "next-later", "add-later"] });
const projects = (mode) => () => [{ id: "web", members: ["github:acme/web"], roadmap: settings(mode) }];

/** An in-memory roadmap store with the real one's surface. */
function memoryStore() {
  const s = { current: null, proposal: null, last: null, pins: {}, writes: [] };
  return {
    s,
    current: async () => s.current,
    proposal: async () => s.proposal,
    last: async () => s.last,
    pins: async () => s.pins,
    write: async (p, { roadmap, expectedId }) => {
      if ((s.current?.id ?? null) !== expectedId) return { outcome: "stale" };
      s.current = { id: roadmapId(roadmap), roadmap };
      s.writes.push(roadmap);
      return { outcome: "applied", id: s.current.id };
    },
    setProposal: async (p, v) => { s.proposal = v; },
    setLast: async (p, v) => { s.last = v; },
  };
}

test("the snapshot holds facts only: references, lanes, pins and links, the person's goals, and no title or author", () => {
  const current = { id: "x", roadmap: { ...emptyRoadmap("web"), lanes: { now: [R(3)], next: [], later: [R(2), R(1)], notPlanned: [] } } };
  const got = buildRoadmapSnapshot({ project: "web", settings: settings("keep"), current, pins: { [R(3)]: "now" }, read: { items, repos: [{ member: "github:acme/web", state: "read", count: 4 }], cut: false } });
  const body = JSON.parse(got.body);
  assert.equal(body.roadmap, roadmapId(current.roadmap));
  // In the roadmap's order, each with its place in its lane, then what no lane holds yet.
  assert.deepEqual(body.items.map((i) => [i.ref, i.lane, i.position, i.pinned]), [[R(3), "now", 0, "now"], [R(2), "later", 0, null], [R(1), "later", 1, null], [R(4), null, null, null]]);
  assert.equal(body.goals, "stable exports first");
  assert.deepEqual(body.limits, { now: 2, movesPerUpdate: 3 });
  assert.ok(!got.body.includes("secret title") && !got.body.includes("someone"), "no title, no author");
  const many = Array.from({ length: 2000 }, (_, i) => ({ ...items[0], ref: `github:acme/web#${i + 1}`, blockedBy: Array.from({ length: 20 }, (_, j) => `github:acme/web#${j + 1}`) }));
  assert.deepEqual(buildRoadmapSnapshot({ project: "web", settings: settings("keep"), current: null, read: { items: many } }), { outcome: "policy", reason: ROADMAP_SNAPSHOT_OVERSIZE });
});

test("a roadmap job of a project that is gone or whose roadmap is off is refused before it spends", async () => {
  const store = memoryStore();
  const snap = (p) => makeRoadmapSnapshot({ projects: p, store, readItems: async () => ({ items, repos: [], cut: false }) });
  assert.deepEqual(await snap(() => [])({}, "web"), { outcome: "policy", reason: "roadmap-no-project" });
  assert.deepEqual(await snap(projects("off"))({}, "web"), { outcome: "policy", reason: "roadmap-off" });
  assert.ok((await snap(projects("advise"))({}, "web")).body);
});

function outbox(plan) {
  const dir = tempDir("roadmap-collect-");
  const out = join(dir, "outbox");
  mkdirSync(out);
  if (plan !== undefined) writeFileSync(join(out, "roadmap.json"), typeof plan === "string" ? plan : JSON.stringify(plan));
  return out;
}
const job = { id: "cron-1", trigger: { id: "roadmap" } };

test("keep mode: what applies alone is written over the roadmap it read, the rest kept as requests, and every outcome the project's last", async () => {
  const store = memoryStore();
  const collect = makeCollectRoadmap({ store, projects: projects("keep"), readItems: async () => ({ items }), checkRoadmapFlag: () => "web", now: () => Date.parse("2026-12-06T12:00:00Z") });
  const plan = { version: 1, basis: null, lanes: { now: [R(1)], next: [R(2)], later: [R(3), R(4)] }, why: { [R(2)]: "next after the launch" } };
  const got = await collect({ job, prepared: { outboxDir: outbox(plan) }, project: "web" });
  assert.equal(got.outcome, "applied");
  assert.equal(got.requests, 1, "into Now is a request");
  assert.deepEqual(store.s.current.roadmap.lanes, { now: [], next: [R(2)], later: [R(3), R(4), R(1)], notPlanned: [] });
  assert.deepEqual(store.s.proposal.requests.map((r) => [r.kind, r.ref]), [["into-now", R(1)]]);
  assert.equal(store.s.last.outcome, "applied");
  // The next plan must name the roadmap it saw; within ten minutes it is too soon.
  const again = await collect({ job, prepared: { outboxDir: outbox({ ...plan, basis: store.s.current.id }) }, project: "web" });
  assert.equal(again.reason, "plan-too-soon");
  const stale = await makeCollectRoadmap({ store, projects: projects("keep"), readItems: async () => ({ items }), checkRoadmapFlag: () => "web", now: () => Date.parse("2026-12-06T13:00:00Z") })({ job, prepared: { outboxDir: outbox(plan) }, project: "web" });
  assert.equal(stale.reason, "plan-stale");
});

test("advise mode keeps the plan as a proposal and changes nothing; each refusal names its rung and nothing of the plan", async () => {
  const store = memoryStore();
  const at = () => Date.parse("2026-12-06T12:00:00Z");
  const collect = (over = {}) => makeCollectRoadmap({ store, projects: projects("advise"), readItems: async () => ({ items }), checkRoadmapFlag: () => "web", now: at, ...over });
  const got = await collect()({ job, prepared: { outboxDir: outbox({ version: 1, basis: null, lanes: { now: [R(1)] } }) }, project: "web" });
  assert.equal(got.outcome, "proposed");
  assert.equal(store.s.current, null);
  assert.deepEqual(store.s.proposal.roadmap.lanes.now, [R(1)]);
  assert.equal((await collect()({ job, prepared: { outboxDir: outbox() }, project: "web" })).reason, "plan-absent");
  assert.equal((await collect({ checkRoadmapFlag: () => "other" })({ job, prepared: { outboxDir: outbox({ version: 1 }) }, project: "web" })).reason, "plan-not-roadmap");
  const invalid = await collect()({ job, prepared: { outboxDir: outbox({ version: 1, basis: null, lanes: { now: ["github:acme/web#99"] }, why: {} }) }, project: "web" });
  assert.deepEqual([invalid.reason, invalid.field, invalid.rule], ["plan-invalid", "lanes.now", "unknown-ref"]);
  assert.ok(!JSON.stringify(invalid).includes("#99"), "the refusal holds nothing of the plan");
  const dir = outbox();
  symlinkSync("/etc/hosts", join(dir, "roadmap.json"));
  assert.equal((await collect()({ job, prepared: { outboxDir: dir }, project: "web" })).reason, "plan-not-regular-file");
  assert.equal((await collect({ projects: projects("off") })({ job, prepared: { outboxDir: outbox({ version: 1 }) }, project: "web" })).reason, "roadmap-off");
  assert.equal(await collect()({ job, prepared: { outboxDir: outbox() }, project: null }), null, "no roadmap job, nothing collected");
  const broken = await collect({ readItems: async () => { throw new Error("boom"); } })({ job, prepared: { outboxDir: outbox({ version: 1, basis: null, lanes: {} }) }, project: "web" });
  assert.equal(broken.reason, "plan-collect-error");
});

test("a read that missed items keeps them where they are; a complete read drops what closed; a pinned item that comes back goes to its pin (#1254)", async () => {
  const at = () => Date.parse("2026-12-06T12:00:00Z");
  const seeded = (lanes, pins = {}) => {
    const store = memoryStore();
    const roadmap = { ...emptyRoadmap("web"), lanes: { now: [], next: [], later: [], notPlanned: [], ...lanes } };
    store.s.current = { id: roadmapId(roadmap), roadmap };
    store.s.pins = pins;
    return store;
  };
  const some = items.filter((i) => i.ref !== R(3) && i.ref !== R(4));
  // Item 3 is in Now and item 4 in Next; the read misses both because a repository did not answer.
  const store = seeded({ now: [R(3)], next: [R(4)], later: [R(1), R(2)] });
  const update = { version: 1, basis: store.s.current.id, lanes: { later: [R(2), R(1)] } };
  const unread = await makeCollectRoadmap({ store, projects: projects("keep"), readItems: async () => ({ items: some, repos: [{ member: "gitlab:acme/web", state: "unread" }], cut: false }), checkRoadmapFlag: () => "web", now: at })({ job, prepared: { outboxDir: outbox(update) }, project: "web" });
  assert.equal(unread.outcome, "applied");
  assert.deepEqual(store.s.current.roadmap.lanes, { now: [R(3)], next: [R(4)], later: [R(2), R(1)], notPlanned: [] }, "unread, never closed");
  // The same with a read cut at its bound.
  const cutStore = seeded({ now: [R(3)], next: [R(4)], later: [R(1), R(2)] });
  await makeCollectRoadmap({ store: cutStore, projects: projects("keep"), readItems: async () => ({ items: some, repos: [{ member: "github:acme/web", state: "read", cut: true }], cut: true }), checkRoadmapFlag: () => "web", now: at })({ job, prepared: { outboxDir: outbox({ ...update, basis: cutStore.s.current.id }) }, project: "web" });
  assert.deepEqual(cutStore.s.current.roadmap.lanes.now, [R(3)]);
  // A complete read: items 3 and 4 were closed.
  const closed = seeded({ now: [R(3)], next: [R(4)], later: [R(1), R(2)] });
  await makeCollectRoadmap({ store: closed, projects: projects("keep"), readItems: async () => ({ items: some, repos: [{ member: "github:acme/web", state: "read" }], cut: false }), checkRoadmapFlag: () => "web", now: at })({ job, prepared: { outboxDir: outbox({ ...update, basis: closed.s.current.id }) }, project: "web" });
  assert.deepEqual(closed.s.current.roadmap.lanes, { now: [], next: [], later: [R(2), R(1)], notPlanned: [] });
  // Item 3, pinned to Now, comes back after a read that missed it: it goes to its pin, never to the end of Later.
  const back = seeded({ later: [R(1), R(2)] }, { [R(3)]: "now" });
  await makeCollectRoadmap({ store: back, projects: projects("keep"), readItems: async () => ({ items, repos: [{ member: "github:acme/web", state: "read" }], cut: false }), checkRoadmapFlag: () => "web", now: at })({ job, prepared: { outboxDir: outbox({ ...update, basis: back.s.current.id }) }, project: "web" });
  assert.deepEqual(back.s.current.roadmap.lanes.now, [R(3)]);
});

test("the ten minute gap counts from the last update kept, and a refusal in between does not reset it (#1254)", async () => {
  const store = memoryStore();
  let t = Date.parse("2026-12-06T12:00:00Z");
  const collect = makeCollectRoadmap({ store, projects: projects("keep"), readItems: async () => ({ items }), checkRoadmapFlag: () => "web", now: () => t });
  const update = () => ({ version: 1, basis: store.s.current?.id ?? null, lanes: { later: [R(1), R(2)] } });
  assert.equal((await collect({ job, prepared: { outboxDir: outbox(update()) }, project: "web" })).outcome, "applied");
  t += 60_000;
  assert.equal((await collect({ job, prepared: { outboxDir: outbox() }, project: "web" })).reason, "plan-absent");
  assert.equal(store.s.last.keptAt, "2026-12-06T12:00:00.000Z", "the refusal carried the last kept time over");
  t += 60_000;
  assert.equal((await collect({ job, prepared: { outboxDir: outbox(update()) }, project: "web" })).reason, "plan-too-soon");
  t = Date.parse("2026-12-06T12:10:00Z");
  assert.equal((await collect({ job, prepared: { outboxDir: outbox(update()) }, project: "web" })).outcome, "applied");
});

test("a snapshot whose store does not answer retries the attempt rather than failing the job (#1254)", async () => {
  const { InfraRetry } = await import("../src/processor.mjs");
  const down = { current: async () => { throw Object.assign(new Error("closed"), { code: "ECONNREFUSED" }); }, pins: async () => ({}), last: async () => null };
  await assert.rejects(makeRoadmapSnapshot({ projects: projects("keep"), store: down, readItems: async () => ({ items }) })({}, "web"), (e) => e instanceof InfraRetry);
});
