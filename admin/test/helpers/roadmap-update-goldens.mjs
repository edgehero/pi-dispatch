import assert from "node:assert/strict";
import { roadmapId } from "@edgehero/pi-dispatch/roadmap-plan";
import { parsePageQuery, renderPage } from "../../src/console/pages.mjs";

// Issue #1363: the newest update of a project's roadmap on its own page (the WorkRoadmapRunCalm card), in the states no seeded
// deployment holds at once: a keep update with a change of each result, the same as a viewer reads it, an advise update that
// waits whole, refused updates (a rule broken, a stale plan, no plan), the first update running, a roadmap that is off, drive held
// by the budget split, a console that takes no changes, a Valkey that did not answer, and an update of many changes. Each is a
// whole page drawn from the page's own data, as a load hands it. Every reference, reason, time and amount is sample data.

const NOW = Date.UTC(2026, 9, 8, 15, 39, 8);
const R = (n) => `github:acme/web#${n}`;
const LONG_MEMBER = "github:northwind-platform/checkout-api";
const LONG = `${LONG_MEMBER}#1589`;
const MEMBERS = ["github:acme/web", LONG_MEMBER];
const AT = "2026-10-08T06:00:00.000Z";
const JOB = `repeat:roadmap-web:${Date.parse(AT)}`;
const BEFORE = "2026-10-07T06:00:00.000Z";
const ID_BEFORE = "1c0e9b7a5d3f2e41";
const ID = "3f9a0c1d2e4b5a67";

function snapshot(mode, extra = {}, settings = {}) {
  return {
    projects: { projects: [{ id: "web", members: MEMBERS, roadmap: { mode, goals: "Stable exports for the billing launch on 15 Jan.", hour: 6, nowLimit: 2, movesPerUpdate: 3, alone: ["reorder", "next-later", "add-later"], ...settings } }] },
    triggers: { triggers: [{ index: 3, id: "roadmap-web", type: "cron", roadmap: "web", pattern: "0 6 * * *" }] },
    parked: [],
    active: [],
    ...extra,
  };
}

const item = (ref, extra = {}) => ({ ref, member: ref.startsWith(LONG_MEMBER) ? LONG_MEMBER : "github:acme/web", kind: "issue", draft: false, updatedAt: NOW - 3_600_000, blockedBy: [], blocks: [], parent: null, children: [], closes: [], ...extra });
const ROADMAP = {
  version: 1, project: "web",
  lanes: { now: [R(12)], next: [R(15), R(31), R(33), R(9)], later: [R(21), LONG], notPlanned: [{ ref: R(4), why: "No one asked for it since June." }] },
  why: { [R(12)]: "The launch needs exports first.", [R(15)]: "Run gh-5d02 failed on a 429, and the launch needs exports.", [R(21)]: "Not on the launch's path.", [R(31)]: "Billing's refunds need its events.", [LONG]: "The checkout form waits on it." },
  forecast: {}, dependsOn: {},
};
const FACTS = {
  at: AT, cut: false,
  repos: [{ member: "github:acme/web", state: "read", done: "read" }, { member: LONG_MEMBER, state: "read", done: "read" }],
  items: [item(R(12)), item(R(15), { blockedBy: [R(9)] }), item(R(31), { blockedBy: [R(15)] }), item(R(33)), item(R(9), { blocks: [R(15)] }), item(R(21)), item(LONG), item(R(4))],
  done: [{ ref: R(26), member: "github:acme/web", kind: "issue", createdAt: NOW - 30 * 86_400_000, closedAt: Date.parse("2026-10-08T03:00:00.000Z"), reason: "completed", entered: null }],
};
const CHANGES = [
  { ref: R(15), from: "later", to: "next", kind: "next-later", outcome: "applied" },
  { ref: R(21), from: "next", to: "later", kind: "next-later", outcome: "applied" },
  { ref: R(31), from: null, to: "next", kind: "next-later", outcome: "applied" },
  { ref: R(33), from: "next", to: "now", kind: "into-now", outcome: "request" },
  { ref: LONG, from: "later", to: "next", kind: "next-later", outcome: "clamped" },
  { ref: R(9), from: "next", to: "later", kind: "next-later", outcome: "pinned" },
  { ref: null, from: "next", to: "next", kind: "reorder", outcome: "applied" },
];
const ROW = { at: AT, project: "web", id: ID, from: ID_BEFORE, writer: { kind: "roadmap-job", jobId: JOB }, outcome: "applied", applied: 4, clamped: true, requests: 1, changes: CHANGES };
const EARLIER = [
  { at: "2026-10-07T12:00:00.000Z", project: "web", id: ID_BEFORE, from: "later", writer: { kind: "person", by: "alice" }, outcome: "applied", kind: "person-move", ref: R(9), to: "next" },
  { at: BEFORE, project: "web", id: "0a0b0c0d0e0f0102", from: null, writer: { kind: "roadmap-job", jobId: `repeat:roadmap-web:${Date.parse(BEFORE)}` }, outcome: "applied", applied: 0, clamped: 0, requests: 0, changes: [] },
];
const PROPOSAL = { basis: ID, roadmap: null, requests: [{ kind: "into-now", ref: R(33), from: "next", to: "now", why: "It is on the launch path." }], changes: [CHANGES[3]], at: AT, jobId: JOB };
const LAST = { at: AT, outcome: "applied", reason: null, jobId: JOB, keptAt: AT, mirror: { ref: "github:acme/web#1", outcome: "written" } };
const RECORD = { jobId: JOB, outcome: "completed", dollars: { basis: "metered", reservedMicros: 400_000, settledMicros: 310_000 }, roadmapUpdate: { project: "web", outcome: "applied", reason: null, id: ID, applied: 4, clamped: true, requests: 1 } };

const kept = (extra = {}) => ({ current: { id: ID, at: AT, roadmap: ROADMAP }, proposal: PROPOSAL, pins: { [R(9)]: "next" }, last: LAST, log: [ROW, ...EARLIER], facts: FACTS, drive: { journal: [], compared: [], real: null, stopped: null }, view: "lanes", asks: [], plans: [], ...extra });
const refused = (reason, extra = {}) => kept({ last: { at: AT, outcome: "refused", reason, jobId: JOB, keptAt: BEFORE, mirror: { ref: "github:acme/web#1", outcome: "written" } }, log: EARLIER, proposal: null, current: { id: ID_BEFORE, at: BEFORE, roadmap: ROADMAP }, ...extra });
const refusedRecord = (reason, extra = {}) => ({ jobId: JOB, outcome: "completed", dollars: { basis: "metered", reservedMicros: 400_000, settledMicros: 120_000 }, roadmapUpdate: { project: "web", outcome: "refused", reason, ...extra } });

// Advise mode: the update's plan waits whole, its roadmap with the flow's reasons, a pinned item it did not move, and new goals.
const advised = () => kept({
  current: { id: ID_BEFORE, at: BEFORE, roadmap: ROADMAP },
  log: EARLIER,
  last: { ...LAST, outcome: "proposed" },
  proposal: {
    // The very roadmap it was made on, so that its preview would apply it.
    basis: roadmapId(ROADMAP),
    roadmap: { ...ROADMAP, lanes: { ...ROADMAP.lanes, now: [R(15)], next: [R(12), R(31), R(33), R(9)] }, why: { ...ROADMAP.why, [R(15)]: "The launch needs it first.", [R(12)]: "It waits on a decision." } },
    goalsProposal: "Stable exports first, then the billing launch.",
    changes: [{ ref: R(15), from: "next", to: "now", kind: "into-now", outcome: "proposed" }, { ref: R(12), from: "now", to: "next", kind: "out-of-now", outcome: "proposed" }, { ref: R(9), from: "next", to: "later", kind: "next-later", outcome: "pinned" }],
    at: AT, jobId: JOB,
  },
});

// Forty changes, as many as a log row keeps, of which half are of a repository whose owner and name are 31 characters.
const many = () => {
  const refs = Array.from({ length: 40 }, (_, i) => (i % 2 === 0 ? `${LONG_MEMBER}#${1600 + i}` : R(100 + i)));
  const changes = refs.map((ref, i) => ({ ref, from: i % 3 === 0 ? null : "later", to: "next", kind: "next-later", outcome: i < 3 ? "applied" : i % 7 === 0 ? "request" : "clamped" }));
  const roadmap = { ...ROADMAP, lanes: { ...ROADMAP.lanes, next: refs.slice(0, 20), later: refs.slice(20) }, why: Object.fromEntries(refs.map((ref) => [ref, "A long reason the flow gave for this item, at most one line of a hundred and forty characters, which wraps."])) };
  return kept({ current: { id: ID, at: AT, roadmap }, log: [{ ...ROW, changes, applied: 3 }, ...EARLIER], facts: { ...FACTS, items: refs.map((ref) => item(ref)) }, proposal: null });
};

async function draw({ mode = "keep", roadmap, run = { record: RECORD }, driveRun = null, role = "operator", readOnly = false, live = {}, settings = {} }) {
  const parsed = parsePageQuery("project-roadmap-update", new URLSearchParams("id=web"));
  assert.ok(parsed.query, parsed.refusal);
  const data = { snapshot: snapshot(mode, live, settings), roadmap, now: NOW, ...(run === null ? {} : { roadmapUpdateRun: run }), ...(driveRun === null ? {} : { roadmapDriveRun: driveRun }) };
  const result = await renderPage("project-roadmap-update", { query: parsed.query, session: { name: role === "operator" ? "ops" : "watcher", role }, data, readOnly, theme: null, maxStreams: 4 });
  assert.equal(result.status, 200);
  return String(result.html);
}

/** The job drive started after the update, which the budget split refused (allocation-cap). */
const DRIVE_JOB = "gh-roadmap-drive-web-12-1";
const driving = () => kept({ drive: { journal: [{ at: AT, jobId: JOB, roadmap: ID, would: R(12), reason: "next-in-now", start: "started", startedJob: DRIVE_JOB }], compared: [], real: { on: true, by: "alice", at: BEFORE }, stopped: null } });

export const ROADMAP_UPDATE_DRAW = Object.freeze({
  // A keep update: three moves applied, one into Now waiting for you, a fourth move clamped, a pinned item kept, a lane reordered.
  "roadmap-update.operator": () => draw({ roadmap: kept() }),
  "roadmap-update.viewer": () => draw({ roadmap: kept(), role: "viewer" }),
  // Advise mode: the whole plan waits, with Apply the proposal and Keep as is, and the goals it proposes.
  "roadmap-update-advise.operator": () => draw({ mode: "advise", roadmap: advised(), run: { record: { ...RECORD, roadmapUpdate: { project: "web", outcome: "proposed", reason: null, proposed: 3, requests: 0 } } } }),
  // A plan that broke a rule: the field and the rule from its run record, the check it failed, and Update now.
  "roadmap-update-refused.operator": () => draw({ roadmap: refused("plan-invalid"), run: { record: refusedRecord("plan-invalid", { field: "lanes.next", rule: "unknown-ref" }) } }),
  // A stale plan, and an item closed on the forge since the last read.
  "roadmap-update-stale.operator": () => draw({ roadmap: refused("plan-stale", { facts: { ...FACTS, items: FACTS.items.filter((i) => i.ref !== R(21)) } }), run: { record: refusedRecord("plan-stale") } }),
  // No plan written, and the pinned issue the flow could not write.
  "roadmap-update-absent.operator": () => draw({ roadmap: refused("plan-absent", { last: { at: AT, outcome: "refused", reason: "plan-absent", jobId: JOB, keptAt: BEFORE, mirror: { ref: "github:acme/web#1", outcome: "failed" } } }), run: { record: refusedRecord("plan-absent") } }),
  // The first update running: nothing kept yet, its job at work for 1m 10s.
  "roadmap-update-running.operator": () => draw({ roadmap: kept({ current: null, last: null, log: [], proposal: null, facts: null, pins: {} }), run: null, live: { active: [{ jobId: `repeat:roadmap-web:${NOW - 70_000}`, queue: "pi-jobs", startedAt: NOW - 70_000, host: "build3", project: "web" }] } }),
  // A roadmap that is off, which no update has kept.
  "roadmap-update-off.operator": () => draw({ mode: "off", roadmap: kept({ current: null, last: null, log: [], proposal: null, facts: null, pins: {} }), run: null }),
  // Drive mode: the run drive started after the update was refused by the project's share of the budget split.
  "roadmap-update-drive.operator": () => draw({ mode: "drive", roadmap: driving(), driveRun: { record: { jobId: DRIVE_JOB, outcome: "refused", reason: "allocation-cap" } } }),
  // A console that takes no changes: the same facts, no form.
  "roadmap-update-read-only.operator": () => draw({ roadmap: kept(), readOnly: true }),
  // Valkey did not answer: said, never drawn as a roadmap with no update.
  "roadmap-update-unread.operator": () => draw({ roadmap: { unreadable: "timeout" }, run: null }),
  // Forty changes with long references: the table holds them and wraps.
  "roadmap-update-many.operator": () => draw({ roadmap: many() }),
});

export const ROADMAP_UPDATE_PANEL_STATES = Object.freeze(Object.keys(ROADMAP_UPDATE_DRAW));
