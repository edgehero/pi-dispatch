/**
 * Issue #1580, the WorkFaultCalm card: the request of one fault, drawn through the real page loader over the night the card tells. Three runs of
 * three tasks stop on mini1 for its proxy, five more tasks wait in line, and what changed just before is in the audit log.
 */
import assert from "node:assert/strict";
import { loadPageData, parsePageQuery, renderPage } from "../../src/console/pages.mjs";
import { faultRows } from "../../src/faults-view.mjs";
import { doctorRow, fleetSnapshot, machineRow } from "./fleet-goldens.mjs";
import { NOW, snapshot as homeSnapshot } from "./overview-snapshot.mjs";

const MIN = 60_000, HOUR = 60 * MIN;
export const FAULT_ID = "0123456789abcdef";
/** A moment of the card's morning, `NOW` being its 07:46. */
const at = (hours, minutes) => NOW - (7 * HOUR + 46 * MIN) + hours * HOUR + minutes * MIN;
const OPENED = at(2, 58);
const FACTS = Object.freeze({ machine: "mini1", venue: "mini1|local", image: "mini1|ghcr.io/edgehero/pi-dispatch-job:5.9.0", forge: "github", automation: "a1".repeat(32) });
const run = (job, item, when, over = {}) => ({ run: job, job, queue: "pi-jobs", task: item, at: when, reason: "egress-unavailable", began: false, cost: 0, goes: true, born: when - MIN, attempts: 1, backAt: when + MIN, first: when, times: 1, ...over });
const end = (job, item, when, over = {}) => ({ at: when, startedAt: when - MIN, run: `${job}-1`, job, queue: "pi-jobs", task: item, fault: { cause: "network", group: "network" }, reason: "egress-unavailable", good: false, facts: FACTS, began: false, cost: 0, goes: true, of: FAULT_ID, ...over });
const STOPPED = [["gh-544", "github:acme/web#544", at(2, 10)], ["gh-186", "github:acme/api#186", at(2, 31)], ["gh-274", "github:acme/billing#274", OPENED]];
const NEVER = [["gh-546", "github:acme/web#546", at(3, 5)], ["gh-187", "github:acme/api#187", at(3, 40)], ["gh-97", "github:acme/docs#97", at(4, 2)], ["gh-548", "github:acme/web#548", at(5, 11)], ["gh-188", "github:acme/api#188", at(6, 30)]];
/** One try an hour, of the oldest that has not tried yet: the three that stopped, then two that never started. */
const TRIES = [...STOPPED, ...NEVER.slice(0, 2)].map(([job, item, when], i) => ({ job, item, born: when - (i < 3 ? MIN : 0), run: job, at: at(3 + i, 28) }));
export const faultOf = (over = {}) => ({
  id: FAULT_ID, group: "network", cause: "network", shared: { machine: "mini1", venue: "mini1|local" }, cleared: {}, since: at(2, 10), openedAt: OPENED, again: 0, goodAt: at(1, 48),
  said: { text: "connect ETIMEDOUT: the egress proxy did not answer", at: at(7, 28) }, firsts: STOPPED.map((one) => one[2]), spent: { runs: 8, micros: 310_000 },
  // As the worker keeps them: one row a job, which a try takes over, since a run's id is its job's.
  runs: TRIES.map((t, i) => run(t.job, t.item, t.at + MIN, { began: true, born: t.born, first: i < 3 ? STOPPED[i][2] : t.at + MIN, times: i < 3 ? 2 : 1 })),
  tries: TRIES.map((t) => ({ run: t.run, at: t.at, endedAt: t.at + MIN, said: "fault" })),
  trying: null, checking: null, checkedAt: at(7, 28), doctor: { at: at(7, 28), host: "mini1", finding: null }, nextTryAt: at(8, 28), closedAt: null, closedBy: null, ...over,
});
export const ENDS = [
  end("gh-543", "github:acme/web#543", at(1, 48), { fault: null, reason: null, good: true }),
  ...STOPPED.map(([job, item, when], i) => end(job, item, when, i === 0 ? { began: true, cost: 60_000 } : {})), ...TRIES.map((t) => end(t.job, t.item, t.at + MIN, { run: t.run, began: true, cost: 50_000 })),
  ...[at(3, 40), at(4, 10), at(5, 5), at(6, 0)].map((when, i) => end(`gh-60${i}`, `github:acme/api#60${i}`, when, { fault: null, reason: null, good: true, facts: { ...FACTS, machine: "mini2", venue: "mini2|local", image: FACTS.image.replace("mini1", "mini2") }, of: undefined })),
];
const wait = (jobId, item, queuedAt, fault = FAULT_ID, over = {}) => ({
  jobId, queue: "pi-jobs", state: "delayed", bucket: "check", why: "fault", known: true, fault, faultCause: "network", dueAt: NOW + MIN, untilAt: NOW + MIN, queuedAt, recordedAt: NOW - MIN, host: "mini1", project: item.split(/[/#]/)[1], item, target: item.replace(/^github:/, ""), kind: "github", trigger: null, ...over,
});
export const WAITS = [...STOPPED, ...NEVER].map((one) => wait(...one));
const TITLES = Object.freeze({ "github:acme/web#544": "Export the invoices as CSV", "github:acme/api#186": "Add the <b>export</b> endpoint", "github:acme/web#546": "Show the export's progress" });
const audit = (kind, target, when, name = "ops") => ({ seq: 1, at: new Date(when).toISOString(), actor: { name, role: "operator" }, action: "write-applied", kind, target, outcome: "ok" });
export const AUDIT = [audit("egress-allow", "mini1", at(1, 55)), audit("trigger-pause", "after it", at(4, 0)), audit("parked-answer", "gh-1", at(1, 50))];
const automations = { triggers: [] };

export function faultSnapshot({ faults = [faultOf()], ends = ENDS, waiting = WAITS, entries = null, settings = { runs: 3, first: 30, every: 60 }, unreadable = false, ...over } = {}) {
  const base = fleetSnapshot();
  return fleetSnapshot({
    faults: { rows: unreadable ? [] : faultRows({ faults, ends }, { entries }), settings, ...(unreadable ? { unreadable: "error" } : {}) }, waiting: { ...base.waiting, rows: waiting, total: waiting.length }, failed: { ...base.failed, rows: [], more: 0 }, triggers: automations,
    hostBudgets: ["mini1", "mini2"].map((name) => machineRow({ name, jobs: [] })), doctor: { hosts: [doctorRow({ name: "mini1", counts: { ok: 43, warn: 0, fail: 0 }, checks: [] })], more: 0 }, ...over,
  });
}
export async function drawFault({ page = "fault", role = "operator", q = { id: FAULT_ID }, readOnly = false, log = AUDIT, snapshot = faultSnapshot() } = {}) {
  const parsed = parsePageQuery(page, new URLSearchParams(q));
  assert.ok(parsed.query, parsed.refusal);
  const audited = async ({ before }) => (log === null ? { rows: [], positions: [], unreadable: "EACCES" } : { rows: before === null ? [...log].sort((a, b) => Date.parse(b.at) - Date.parse(a.at)) : [], positions: [] });
  const fleet = { snapshot: async () => snapshot, parkedCount: async () => 0, workTitles: async () => ({ titles: TITLES }), hostAsks: undefined };
  const data = await loadPageData(page, parsed.query, { now: () => NOW, fleet, audit: audited }, { role });
  const drawn = await renderPage(page, { query: parsed.query, session: { name: role === "operator" ? "ops" : "watcher", role }, data, readOnly, theme: null, maxStreams: 4 });
  assert.equal(drawn.status, 200);
  return String(drawn.html);
}

/** Before any job tried: the three that stopped, and what they cost. */
const FRESH = Object.freeze({ runs: STOPPED.map((one) => run(...one)), spent: { runs: 3, micros: 60_000 }, tries: [] });
const found = (id, label) => ({ ...FRESH, doctor: { at: at(7, 28), host: "mini1", finding: { id, label } }, tries: [{ run: null, at: at(7, 28), endedAt: at(7, 28), said: "doctor" }], nextTryAt: at(8, 28) });
const LONG_IMAGE = `mini1|registry.example.com/${"a-long-team-name/".repeat(4)}the-job-image-with-a-long-name:2026.12.22-rc.1`;
const TWO = "fedcba9876543210";
const KEY = faultOf({ id: TWO, group: "provider", cause: "provider", shared: { provider: "openrouter", payer: "mini1|openrouter" }, said: { text: "401: this key was revoked", at: at(6, 0) }, runs: [run("gh-9", "github:acme/docs#9", at(5, 10), { reason: "provider-auth" }), run("gh-10", "github:acme/docs#10", at(5, 30)), run("gh-11", "github:acme/docs#11", at(6, 0))], since: at(5, 10), openedAt: at(6, 0), firsts: [at(5, 10), at(5, 30), at(6, 0)], spent: { runs: 3, micros: 0 }, goodAt: null, tries: [], doctor: null });

/** What Home reads of the day besides, which Fleet's snapshot does not hold. */
const { spendByHour, softHoldToday, failures24h, refusals24h, failures24hFloor, runsDay } = homeSnapshot();
export const DAY = { spendByHour, softHoldToday, failures24h, refusals24h, failures24hFloor, runsDay };

export const FAULT_DRAW = Object.freeze({
  "fault-night.operator": () => drawFault(),
  "fault-night.viewer": () => drawFault({ role: "viewer" }),
  "fault-night-readonly.operator": () => drawFault({ readOnly: true }),
  // The doctor found the proxy down, so no job was paid for, and its button starts it.
  "fault-doctor.operator": () => drawFault({ snapshot: faultSnapshot({ faults: [faultOf(found("egress.proxy", "The egress proxy pi-egress is not running"))] }) }),
  "fault-doctor.viewer": () => drawFault({ role: "viewer", snapshot: faultSnapshot({ faults: [faultOf(found("egress.proxy", "The egress proxy pi-egress is not running"))] }) }),
  "fault-secret.operator": () => drawFault({ snapshot: faultSnapshot({ faults: [faultOf({ cause: "secrets", group: "secrets", shared: { secrets: "mini1|vault" }, said: null, ...found("secrets.vault", "The secrets profile vault does not answer") })] }) }),
  "fault-quiet.operator": () => drawFault({ log: [], snapshot: faultSnapshot({ faults: [faultOf({ ...FRESH, goodAt: null, doctor: null, nextTryAt: at(7, 40) })] }) }),
  "fault-audit-unread.operator": () => drawFault({ log: null }),
  "fault-trying.operator": () => drawFault({ snapshot: faultSnapshot({ faults: [faultOf({ trying: { run: "gh-97", at: NOW - 2 * MIN, until: NOW + 14 * MIN } })] }) }),
  "fault-back.operator": () => drawFault({ snapshot: faultSnapshot({ faults: [faultOf({ ...FRESH, again: 2, tries: [{ run: "gh-544", at: at(3, 28), endedAt: at(3, 28), said: "waited" }] })] }) }),
  "fault-over.operator": () => drawFault({ snapshot: faultSnapshot({ faults: [faultOf({ closedAt: NOW - 12 * MIN, closedBy: { why: "run", run: "gh-544" }, tries: [{ run: "gh-544", at: NOW - 16 * MIN, endedAt: NOW - 12 * MIN, said: "good" }] })], waiting: [] }) }),
  "fault-let-go.viewer": () => drawFault({ role: "viewer", snapshot: faultSnapshot({ faults: [faultOf({ closedAt: NOW - 12 * MIN, closedBy: { why: "person", by: "ops" } })], waiting: [] }) }),
  "fault-key.operator": () => drawFault({ q: { id: TWO }, snapshot: faultSnapshot({ faults: [KEY], waiting: [], settings: { runs: 0, first: 30, every: 60 } }) }),
  "fault-long.operator": () => drawFault({ snapshot: faultSnapshot({ faults: [faultOf({ cause: "runtime", group: "runtime", shared: { image: LONG_IMAGE, venue: "mini1|openshell-bind", automation: "nightly" }, said: { text: `docker: ${"no space left on device; ".repeat(19)}`.slice(0, 500), at: at(7, 28) } })], entries: [{ name: "A nightly automation whose name says a great deal more than one line of a page can hold", on: { type: "cron", id: "nightly" }, run: {} }], waiting: Array.from({ length: 23 }, (_, i) => wait(`gh-an-id-as-long-as-a-delivery-id-can-be-0123456789-${i}`, `github:an-organisation-with-a-long-name/a-repository-with-a-longer-one#${1000 + i}`, at(3, i))) }) }),
  "fault-none.operator": () => drawFault({ q: {}, snapshot: faultSnapshot({ faults: [], waiting: [] }) }),
  "fault-unread.viewer": () => drawFault({ role: "viewer", q: {}, snapshot: faultSnapshot({ unreadable: true, waiting: [] }) }),
  // Two at once are two requests, on Needs you as on Home.
  "parked-faults.operator": () => drawFault({ page: "parked", q: {}, snapshot: faultSnapshot({ faults: [faultOf(), KEY] }) }),
  "parked-faults.viewer": () => drawFault({ page: "parked", q: {}, role: "viewer", snapshot: faultSnapshot({ faults: [faultOf(), KEY] }) }),
  "overview-fault.operator": () => drawFault({ page: "overview", q: {}, snapshot: faultSnapshot(DAY) }),
  "overview-fault-over.viewer": () => drawFault({ page: "overview", q: {}, role: "viewer", snapshot: faultSnapshot({ faults: [faultOf({ closedAt: NOW - 12 * MIN, closedBy: { why: "run", run: "gh-544" } })], waiting: [], ...DAY }) }),
  "fault-gone.operator": () => drawFault({ snapshot: faultSnapshot({ faults: [faultOf({ closedAt: NOW - 12 * MIN, closedBy: { why: "gone", by: null } })], waiting: [] }) }),
  "jobs-fault.operator": () => drawFault({ page: "jobs", q: {} }),
});
export const FAULT_PANEL_STATES = Object.freeze(Object.keys(FAULT_DRAW));
