import assert from "node:assert/strict";
import { mkdirSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { tempDir } from "./helpers/temp-dir.mjs";
import { makeCollectRoadmap } from "../src/roadmap-collect.mjs";
import { decisionsOf } from "../src/roadmap-decisions.mjs";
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
    decisions: async () => decisionsOf(null),
    write: async (p, { roadmap, expectedId }) => {
      if ((s.current?.id ?? null) !== expectedId) return { outcome: "stale" };
      s.current = { id: roadmapId(roadmap), roadmap };
      s.writes.push(roadmap);
      return { outcome: "applied", id: s.current.id };
    },
    setProposal: async (p, v) => { s.proposal = v; },
    clearProposal: async () => { s.proposal = null; },
    setLast: async (p, v) => { s.last = v; },
    setItems: async (p, v) => { s.facts = v; },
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
  assert.equal(body.goal, null, "a project with no goal says so");
  const dated = buildRoadmapSnapshot({ project: "web", settings: settings("keep"), goal: { name: "Billing launch", date: "2027-01-15" }, current, read: { items } });
  assert.deepEqual(JSON.parse(dated.body).goal, { name: "Billing launch", date: "2027-01-15" }, "what it works towards and by when, beside the words it steers by (#1363)");
  assert.deepEqual(body.limits, { now: 2, movesPerUpdate: 3 });
  assert.ok(!got.body.includes("secret title") && !got.body.includes("someone"), "no title, no author");
  const many = Array.from({ length: 2000 }, (_, i) => ({ ...items[0], ref: `github:acme/web#${i + 1}`, blockedBy: Array.from({ length: 20 }, (_, j) => `github:acme/web#${j + 1}`) }));
  assert.deepEqual(buildRoadmapSnapshot({ project: "web", settings: settings("keep"), current: null, read: { items: many } }), { outcome: "policy", reason: ROADMAP_SNAPSHOT_OVERSIZE });
});

const G = { list: [{ id: "g00000000000a", name: "Exports are stable", day: "2027-01-06", slack: 3, helps: 2 }, { id: "g00000000000b", name: "Docs", day: null, slack: null, helps: 0 }], of: new Map([[R(2), "g00000000000a"]]) };
test("the snapshot holds the goals its items work for and which item is for which; one that has no room for them, or could not read them, says so and still keeps the roadmap (#1674)", async () => {
  const build = (list, workGoals = G) => JSON.parse(buildRoadmapSnapshot({ project: "web", settings: settings("keep"), current: null, read: { items: list }, workGoals }).body);
  const body = build(items);
  assert.deepEqual([body.goalList, body.items.map((i) => i.goal)], [G.list, [null, "g00000000000a", null, null]]);
  assert.deepEqual([build(items, null).goalList, build(items, null).items[1].goal], [null, null]);
  // As many items as still fit without the goals: with them it is over, so they go and the items stay.
  const many = (n) => Array.from({ length: n }, (_, i) => ({ ...items[0], ref: R(i + 1) }));
  let n = 100;
  while (buildRoadmapSnapshot({ project: "web", settings: settings("keep"), current: null, read: { items: many(n + 1) } }).body !== undefined) n += 1;
  const full = build(many(n));
  assert.deepEqual([full.goalList, full.items.length, full.items.every((i) => i.goal === null)], [null, n, true]);
  const logged = [];
  const snap = (workGoalsOf) => makeRoadmapSnapshot({ projects: projects("keep"), store: memoryStore(), readItems: async () => ({ items }), workGoalsOf, log: (event, more) => logged.push([event, more.project, more.code]) })(job, "web");
  assert.deepEqual(JSON.parse((await snap(async () => G)).body).goalList, G.list);
  assert.equal(JSON.parse((await snap(() => { throw Object.assign(new Error("x"), { code: "ETIMEDOUT" }); })).body).goalList, null);
  assert.deepEqual(logged, [["roadmap_goals_unread", "web", "ETIMEDOUT"]]);
});

test("an update says beside a move which goal it is for: a goal that is there, else nothing, and the move stands either way (#1674)", async () => {
  const update = { version: 1, basis: null, lanes: { next: [R(2), R(3)], later: [R(1), R(4)] }, forGoal: { [R(2)]: "g00000000000a", [R(3)]: "g0000000000ff" } };
  const run = async (goalIds, plan = update) => {
    const rows = [];
    const store = memoryStore();
    const write = store.write;
    store.write = async (p, asked) => { rows.push(asked.row); return write(p, asked); };
    let asked = 0;
    const got = await makeCollectRoadmap({ store, projects: projects("keep"), readItems: async () => ({ items }), checkRoadmapFlag: () => "web", goalIds: async (p) => { asked += 1; return goalIds(p); }, now: () => Date.parse("2026-12-06T12:00:00Z") })({ job, prepared: { outboxDir: outbox(plan) }, project: "web" });
    assert.equal(got.outcome, "applied");
    return { asked, goals: Object.fromEntries(rows[0].changes.filter((c) => "goal" in c).map((c) => [c.ref, c.goal])), changes: rows[0].changes.length };
  };
  assert.deepEqual(await run(async () => new Set(["g00000000000a"])), { asked: 1, goals: { [R(2)]: "g00000000000a" }, changes: 4 });
  assert.deepEqual(await run(async () => { throw new Error("down"); }), { asked: 1, goals: {}, changes: 4 });
  assert.equal((await run(async () => new Set(), { ...update, forGoal: {} })).asked, 0, "the goals are read only where the update names one");
});

test("a roadmap job of a project that is gone or whose roadmap is off is refused before it spends", async () => {
  const store = memoryStore();
  const snap = (p) => makeRoadmapSnapshot({ projects: p, store, readItems: async () => ({ items, repos: [], cut: false }) });
  assert.deepEqual(await snap(() => [])({}, "web"), { outcome: "policy", reason: "roadmap-no-project" });
  assert.deepEqual(await snap(projects("off"))({}, "web"), { outcome: "policy", reason: "roadmap-off" });
  assert.ok((await snap(projects("advise"))({}, "web")).body);
});

test("a command writes a roadmap only where its project names it: judged before it spends and again when its plan is taken, and the log names it (#1848)", async () => {
  const named = (command) => () => projects("keep")().map((p) => ({ ...p, roadmap: { ...p.roadmap, ...(command !== undefined && { command }) } }));
  const AT = Date.parse("2026-12-06T12:00:00Z");
  const snap = (p, command) => makeRoadmapSnapshot({ projects: p, store: memoryStore(), readItems: async () => ({ items, repos: [], cut: false }), now: () => AT })({ ...job, command }, "web");
  const refused = { outcome: "policy", reason: "roadmap-command-not-allowed" };
  for (const command of ["plan", "plan web --fast"]) assert.ok((await snap(named("plan"), command)).body, command);
  for (const [allowed, command] of [[undefined, "plan"], ["plan", "other"], ["plan", "planner"], ["plan", "plan:1"], ["plan", "Plan"]]) assert.deepEqual(await snap(named(allowed), command), refused, command);
  assert.ok((await snap(named("plan"), undefined)).body, "a flow is never held to it");
  const take = async (p, command) => {
    const store = memoryStore();
    const written = [];
    const write = store.write;
    store.write = async (id, asked) => { written.push(asked.writer); return write(id, asked); };
    const got = await makeCollectRoadmap({ store, projects: p, readItems: async () => ({ items }), checkRoadmapFlag: () => "web", now: () => AT })({ job: { ...job, command }, prepared: { outboxDir: outbox({ version: 1, basis: null, lanes: { next: [R(2)] } }) }, project: "web" });
    return [got.outcome, got.reason, written, (await store.last("web"))?.command];
  };
  assert.deepEqual(await take(named("plan"), "plan web"), ["applied", null, [{ kind: "roadmap-job", jobId: "cron-1", command: "plan" }], "plan"]);
  assert.deepEqual(await take(named("plan"), undefined), ["applied", null, [{ kind: "roadmap-job", jobId: "cron-1" }], undefined]);
  // A person took the name away while the job ran.
  assert.deepEqual(await take(named(undefined), "plan web"), ["refused", "roadmap-command-not-allowed", [], "plan"]);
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

test("the Roadmap tab's facts: each read kept without title or author, the mirror the update wrote kept in last and never an item again, and a keep update that asks nothing clears the last requests (#1254)", async () => {
  const store = memoryStore();
  const at = (h) => () => Date.parse(`2026-12-06T${h}:00:00Z`);
  const read = { items: [...items, { ...items[0], ref: R(9), number: 9 }], repos: [{ member: "github:acme/web", state: "read", count: 5 }], cut: false };
  const collect = (h) => makeCollectRoadmap({ store, projects: projects("keep"), readItems: async () => read, checkRoadmapFlag: () => "web", now: at(h) });
  const update = { version: 1, basis: null, lanes: { now: [R(1)], next: [R(2)], later: [R(3), R(4)] }, mirror: { ref: R(9), outcome: "failed" } };
  const first = await collect("12")({ job, prepared: { outboxDir: outbox(update) }, project: "web" });
  assert.equal(first.outcome, "applied");
  assert.equal(store.s.facts.items.length, 4, "the mirror the update reports is no fact");
  assert.ok(store.s.facts.items.every((i) => !("title" in i) && !("author" in i)), "facts only");
  assert.deepEqual(store.s.facts.repos, [{ member: "github:acme/web", state: "read" }]);
  assert.deepEqual(store.s.last.mirror, { ref: R(9), outcome: "failed" });
  assert.equal(store.s.proposal.requests.length, 1, "into Now waits for a person");
  // The mirror is the roadmap's copy on the forge: the next update may not place it, and its snapshot does not list it.
  const placed = await collect("13")({ job, prepared: { outboxDir: outbox({ version: 1, basis: store.s.current.id, lanes: { later: [R(9)] } }) }, project: "web" });
  assert.equal(placed.reason, "plan-invalid");
  assert.equal(placed.field, "lanes.later");
  const snap = await makeRoadmapSnapshot({ projects: projects("keep"), store: { ...store, current: async () => store.s.current, pins: async () => ({}), last: async () => store.s.last }, readItems: async () => read, now: at("13") })(job, "web");
  const body = JSON.parse(snap.body);
  assert.equal(body.mirror, R(9));
  assert.ok(!body.items.some((i) => i.ref === R(9)));
  // An update that asks nothing clears the requests the last one left, since the flow no longer asks them.
  const quiet = await collect("14")({ job, prepared: { outboxDir: outbox({ version: 1, basis: store.s.current.id, lanes: { next: [R(2)], later: [R(4), R(3)] } }) }, project: "web" });
  assert.equal(quiet.outcome, "applied", JSON.stringify(quiet));
  assert.equal(store.s.proposal, null);
  // An update's mirror of another shape is refused by its field and rule, never applied.
  for (const [mirror, field, rule] of [[{ ref: R(9) }, "mirror.outcome", "missing"], [{ ref: "not a ref", outcome: "written" }, "mirror.ref", "type"], [{ ref: null, outcome: "written", extra: 1 }, "mirror", "unknown-key"]]) {
    const got = await collect("15")({ job, prepared: { outboxDir: outbox({ version: 1, basis: store.s.current.id, lanes: {}, mirror }) }, project: "web" });
    assert.deepEqual([got.reason, got.field, got.rule], ["plan-invalid", field, rule], JSON.stringify(mirror));
  }
});

test("the code check's cases: a mirror that names an item is refused, the first update's own mirror is never an item, a refused update keeps its mirror, and a failed one keeps the last ref (#1254)", async () => {
  const at = (h) => () => Date.parse(`2026-12-07T${h}:00:00Z`);
  const read = { items: [...items, { ...items[0], ref: R(9), number: 9 }], repos: [{ member: "github:acme/web", state: "read", count: 5 }], cut: false };
  // Calling a stored, pinned item the mirror would take it off every lane: refused, and nothing of it kept as the mirror.
  const store = memoryStore();
  const roadmap = { ...emptyRoadmap("web"), lanes: { now: [R(1)], next: [], later: [R(2)], notPlanned: [] } };
  store.s.current = { id: roadmapId(roadmap), roadmap };
  store.s.pins = { [R(1)]: "now" };
  const collect = (h, s = store, mode = "keep") => makeCollectRoadmap({ store: s, projects: projects(mode), readItems: async () => read, checkRoadmapFlag: () => "web", now: at(h) });
  for (const ref of [R(1), R(2)]) {
    const got = await collect("10")({ job, prepared: { outboxDir: outbox({ version: 1, basis: store.s.current.id, lanes: {}, mirror: { ref, outcome: "written" } }) }, project: "web" });
    assert.deepEqual([got.reason, got.field, got.rule], ["plan-invalid", "mirror.ref", "range"], ref);
    assert.equal(store.s.last.mirror, undefined, "a mirror that names an item is never kept");
  }
  assert.deepEqual(store.s.current.roadmap.lanes.now, [R(1)]);
  // The first update opens its mirror: that issue is read as an open item, and is still never placed or kept as one.
  const fresh = memoryStore();
  const first = await collect("11", fresh)({ job, prepared: { outboxDir: outbox({ version: 1, basis: null, lanes: { next: [R(2)] }, mirror: { ref: R(9), outcome: "written" } }) }, project: "web" });
  assert.equal(first.outcome, "applied", JSON.stringify(first));
  assert.ok(!Object.values(fresh.s.current.roadmap.lanes).flat().some((e) => (e?.ref ?? e) === R(9)), "the mirror joins no lane");
  assert.ok(!fresh.s.facts.items.some((i) => i.ref === R(9)), "and is no fact a person may move");
  assert.deepEqual(fresh.s.last.mirror, { ref: R(9), outcome: "written" });
  // A refused update still says what became of the issue; a failed write with no ref keeps the ref the last one had.
  const invalid = await collect("12", fresh)({ job, prepared: { outboxDir: outbox({ version: 1, basis: fresh.s.current.id, lanes: { now: ["nope"] }, mirror: { ref: R(9), outcome: "unchanged" } }) }, project: "web" });
  assert.equal(invalid.reason, "plan-invalid");
  assert.deepEqual(fresh.s.last.mirror, { ref: R(9), outcome: "unchanged" });
  await collect("13", fresh)({ job, prepared: { outboxDir: outbox({ version: 1, basis: fresh.s.current.id, lanes: {}, mirror: { ref: null, outcome: "failed" } }) }, project: "web" });
  assert.deepEqual(fresh.s.last.mirror, { ref: R(9), outcome: "failed" });
  // An advise proposal that a person's edit holds the lock on is refused as busy, never written past it.
  const busy = memoryStore();
  busy.setProposal = async () => ({ outcome: "busy" });
  assert.equal((await collect("14", busy, "advise")({ job, prepared: { outboxDir: outbox({ version: 1, basis: null, lanes: { next: [R(2)] } }) }, project: "web" })).reason, "plan-busy");
});

test("a new item the flow may not add alone stays off the lanes, and its request names where it is, so a person's Apply finds it (#1254)", async () => {
  const { applyRoadmapPlan, parseRoadmapPlan } = await import("../src/roadmap-plan.mjs");
  const { planRequestApply } = await import("../src/roadmap-person.mjs");
  const current = { ...emptyRoadmap("web"), lanes: { now: [], next: [R(1)], later: [], notPlanned: [] } };
  const into = parseRoadmapPlan(JSON.stringify({ version: 1, basis: roadmapId(current), lanes: { now: [R(7)], next: [R(1)] } }), { project: "web", items: [...items, { ...items[0], ref: R(7) }], current }).plan;
  // Adding to Later applies alone: the new item waits in Later, and its into-Now request says so.
  const alone = applyRoadmapPlan({ plan: into, current, items: [...items, { ...items[0], ref: R(7) }], settings: { mode: "keep", alone: ["reorder", "next-later", "add-later"] } });
  assert.ok(alone.roadmap.lanes.later.includes(R(7)));
  assert.deepEqual(alone.requests.map((r) => [r.kind, r.from, r.to]), [["into-now", "later", "now"]]);
  const stored = { id: roadmapId(alone.roadmap), roadmap: alone.roadmap };
  assert.deepEqual(planRequestApply({ project: "web", current: stored, proposal: { requests: alone.requests }, index: 0, facts: null }).roadmap.lanes.now, [R(7)]);
  // It does not: the new item joins no lane, its request is from no lane, and Apply places it.
  const waits = applyRoadmapPlan({ plan: into, current, items: [...items, { ...items[0], ref: R(7) }], settings: { mode: "keep", alone: ["reorder"] } });
  assert.ok(!Object.values(waits.roadmap.lanes).flat().includes(R(7)));
  assert.deepEqual(waits.requests.map((r) => [r.kind, r.from, r.to]), [["into-now", null, "now"]]);
  const facts = { cut: false, repos: [], items: [...items, { ...items[0], ref: R(7) }] };
  assert.deepEqual(planRequestApply({ project: "web", current: { id: roadmapId(waits.roadmap), roadmap: waits.roadmap }, proposal: { requests: waits.requests }, index: 0, facts }).roadmap.lanes.now, [R(7)]);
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
  const down = { current: async () => { throw Object.assign(new Error("closed"), { code: "ECONNREFUSED" }); }, pins: async () => ({}), last: async () => null, decisions: async () => decisionsOf(null) };
  await assert.rejects(makeRoadmapSnapshot({ projects: projects("keep"), store: down, readItems: async () => ({ items }) })({}, "web"), (e) => e instanceof InfraRetry);
});
