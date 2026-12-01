/**
 * Issue #1136: residents in the console, drawn by the production page table over canned inputs: the Residents tab of
 * Fleet and one resident's page for both roles, the Fleet page and a host's page with residents, and the states no
 * deployment of the fixture reaches (a Valkey that did not answer, no block at all, a resident whose files are on
 * another host). The block is a real triggers file in a temp folder, read by the worker's loader; the Valkey side is a
 * canned answer handed to the real join (`readResidentsView`'s `read` seam); a resident's own files on its host are
 * written in a temp folder by the worker's own writers and read by its own readers (`readResidentLocal`).
 */
import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { makeResidentAudit } from "../../../worker/src/resident-records.mjs";
import { NOW } from "../../../launch/fixture-deployment.mjs";
import { loadPageData, parsePageQuery, renderPage } from "../../src/console/pages.mjs";
import { readResidentLocal, readResidentsView } from "../../src/residents-view.mjs";
import { FLEET_CARD_SNAPSHOT } from "./fleet-goldens.mjs";
import { noSnapshotFleet } from "./no-snapshot.mjs";
import { tempDir } from "./temp-dir.mjs";

const MIN = 60_000;
const HOUR = 60 * MIN;
const iso = (ms) => new Date(ms).toISOString();
const IMAGE = `ghcr.io/acme/residents@sha256:${"c".repeat(64)}`;

/** The block both drawings read: a model side with a decision model, a writer, and an exchange between them. */
export const RESIDENTS_FILE = Object.freeze({
  version: 14,
  triggers: [],
  residents: {
    triage: { purpose: "Reads new issues and decides which job to queue next", image: IMAGE, command: "/triage", folder: "/srv/residents/triage", worker: "build3", venue: "local", memory: "1g", cpus: 0.5, models: ["openrouter/nace-ai/drex-max", "openai/gpt-5"], secrets: { OPENROUTER_API_KEY: "op://vault/openrouter/key", OPENAI_API_KEY: "op://vault/openai/key" }, dayHoldUsd: "4.00", project: "web", reads: { triggers: ["nightly-tidy"], repos: ["github:acme/web"] }, exchange: { with: "labeler", out: "/srv/exchange/triage", in: "/srv/exchange/labeler" } },
    labeler: { purpose: "Labels the issues triage picked", image: IMAGE, command: "/labeler", folder: "/srv/residents/labeler", worker: "build3", venue: "local", memory: "512m", cpus: 0.25, forge: { profile: "acme-labeler-app", host: "github.com" }, egress: ["api.github.com"], project: "web", exchange: { with: "triage", out: "/srv/exchange/labeler", in: "/srv/exchange/triage" } },
  },
});

const status = (over) => ({ v: 1, state: "running", reason: null, host: "build3", at: iso(NOW - 4000), segment: { number: 42, startedAt: iso(NOW - 47 * MIN + 5000) }, heartbeatAgeMs: 18_000, restarts: 0, spend: null, credentials: [], exchange: null, ...over });
const DAY_START = Date.UTC(2026, 9, 8);
const DAY = iso(DAY_START).slice(0, 10);

/**
 * Triage's closed segments as its worker writes them: none crosses 00:00 UTC (a segment ends there at the latest), the
 * first of a day reserves the whole $4.00 hold and each later one what the earlier ones left, and a keyless one holds
 * no dollars. Segment 41 ended on a spent hold below its reservation, so the day is marked spent with money left over.
 */
const TRIAGE_SEGMENTS = Object.freeze([
  { segment: 41, host: "build3", startedAt: iso(NOW - 9 * HOUR + 5000), stoppedAt: iso(NOW - 47 * MIN), reason: "hold-spent", reservedMicros: 3_160_000, settledMicros: 3_050_000, basis: "per-call" },
  { segment: 40, host: "build3", startedAt: iso(DAY_START), stoppedAt: iso(NOW - 9 * HOUR), reason: "missed-heartbeat", reservedMicros: 4_000_000, settledMicros: 840_000, basis: "per-call" },
  { segment: 39, host: "build3", startedAt: iso(DAY_START - 5 * HOUR - 12 * MIN), stoppedAt: iso(DAY_START), reason: "segment-end", reservedMicros: null, settledMicros: null, basis: null },
  { segment: 38, host: "build3", startedAt: iso(DAY_START - 12 * HOUR - 44 * MIN), stoppedAt: iso(DAY_START - 5 * HOUR - 12 * MIN), reason: "crashed", reservedMicros: 2_980_000, settledMicros: 2_980_000, basis: "reservation" },
]);

/**
 * What `readResidents` answers for the two, in states their worker writes: triage past its hold (segment 42 runs with no
 * key, its status says `hold-spent`, its day ledger carries the `spent` mark, and $0.11 of the hold was never settled),
 * labeler healthy.
 */
export const RESIDENTS_READ = Object.freeze({
  residents: [
    { name: "triage", paused: null, status: status({ reason: "hold-spent", exchange: "labeler" }), lease: { generation: 7, host: "build3" }, segments: TRIAGE_SEGMENTS, spend: { day: DAY, settledMicros: 3_890_000, heldMicros: 0, spent: true } },
    { name: "labeler", paused: null, status: status({ exchange: "triage", segment: { number: 9, startedAt: iso(NOW - 3 * HOUR) } }), lease: { generation: 3, host: "build3" }, segments: [] },
  ],
  unreadable: null,
});

/**
 * Triage holding its key: segment 41 ended on a restart and settled $1.20, so segment 42 reserved the rest of the day
 * hold, $1.96, which is held, not spent; nothing is left to reserve, and the day is not marked spent.
 */
const KEYED_READ = Object.freeze({
  residents: [
    { ...RESIDENTS_READ.residents[0], status: status({ exchange: "labeler", credentials: ["OPENAI_API_KEY", "OPENROUTER_API_KEY"] }), segments: [{ ...TRIAGE_SEGMENTS[0], reason: "restart", settledMicros: 1_200_000 }, ...TRIAGE_SEGMENTS.slice(1)], spend: { day: DAY, settledMicros: 2_040_000, heldMicros: 1_960_000, spent: false } },
    RESIDENTS_READ.residents[1],
  ],
  unreadable: null,
});

/** The same two where something needs a person: triage stopped in a crash loop, labeler refused. */
const NEEDS_READ = Object.freeze({
  residents: [
    { ...RESIDENTS_READ.residents[0], status: status({ state: "crash-loop", reason: "crash-loop", segment: null, heartbeatAgeMs: null, restarts: 0, exchange: "labeler" }), paused: { by: "build3", at: iso(NOW - 2 * MIN), kind: "crash-loop" }, spend: { day: DAY, settledMicros: 2_040_000, heldMicros: 0, spent: false } },
    { ...RESIDENTS_READ.residents[1], status: status({ state: "refused", reason: "image-capability", segment: null, heartbeatAgeMs: null, exchange: "triage" }) },
  ],
  unreadable: null,
});

/**
 * Two residents whose workers have gone quiet: triage's status is twenty minutes old and its lease is gone, so it is
 * drawn as what its worker last said; labeler has closed segments and no status in the last day.
 */
const QUIET_READ = Object.freeze({
  residents: [
    { ...KEYED_READ.residents[0], status: status({ at: iso(NOW - 20 * MIN), exchange: "labeler" }), lease: null },
    { ...RESIDENTS_READ.residents[1], status: null, lease: null, segments: [{ segment: 8, host: "build3", startedAt: iso(NOW - 30 * HOUR), stoppedAt: iso(NOW - 26 * HOUR), reason: "worker-stop", reservedMicros: null, settledMicros: null, basis: null }] },
  ],
  unreadable: null,
});

/** Both held by the kill switch while build3's own queue is paused: neither has a pause of its own. */
const HELD_READ = Object.freeze({
  residents: RESIDENTS_READ.residents.map((r) => ({ ...r, status: status({ state: "paused", reason: "kill-switch", segment: null, heartbeatAgeMs: null, exchange: r.status.exchange }) })),
  unreadable: null,
});

/** Valkey answered triage's status and nothing after it: its lease, pause and segments are not known, never none. */
const PART_READ = Object.freeze({
  residents: [{ ...RESIDENTS_READ.residents[0], lease: null, paused: null, segments: [] }],
  unreadable: "ETIMEDOUT",
});

/**
 * Issue #1152: labeler's grant has not held since a check 90 s ago, and the detach gate kept the proxy on its network, so
 * it runs with a job's reach until a check writes the grant again.
 */
const EGRESS_LOST_READ = Object.freeze({
  residents: [RESIDENTS_READ.residents[0], { ...RESIDENTS_READ.residents[1], status: status({ exchange: "triage", segment: { number: 9, startedAt: iso(NOW - 3 * HOUR) }, egress: { lost: { at: iso(NOW - 90_000), why: "grant-unreadable", detach: "blocked" } } }) }],
  unreadable: null,
});

/**
 * Issue #1158: no check has read labeler's egress proxy since one 90 s ago (removed, or not answering), so none can
 * confirm or restore its grant meanwhile; its container keeps running.
 */
const EGRESS_UNREAD_READ = Object.freeze({
  residents: [RESIDENTS_READ.residents[0], { ...RESIDENTS_READ.residents[1], status: status({ exchange: "triage", segment: { number: 9, startedAt: iso(NOW - 3 * HOUR) }, egressUnread: { since: iso(NOW - 90_000) } }) }],
  unreadable: null,
});

/**
 * Issue #1157: what needs a person while both run: triage's grant was found lost two minutes ago and the proxy taken
 * off its network, and no check has read the proxy since one 90 s ago, past the minute before a list names it (it runs,
 * so its spent hold is said too); labeler's holder, build3, is a name two live workers carry.
 */
const NEEDS_MORE_READ = Object.freeze({
  residents: [
    { ...RESIDENTS_READ.residents[0], status: status({ reason: "hold-spent", exchange: "labeler", egress: { lost: { at: iso(NOW - 2 * MIN), why: "connect" } }, egressUnread: { since: iso(NOW - 90_000) } }) },
    { ...RESIDENTS_READ.residents[1], lease: { generation: 3, host: "build3", twin: true } },
  ],
  unreadable: null,
});

/**
 * Issue #1153: where each runs elsewhere, from its lease: triage's holder, build3, is a name two live workers carry, and
 * its own status stands (running, the warning beside it); labeler's lease mini1 took moments ago, whose triggers file
 * still names it there, and mini1 has written no status yet, so the row build3 last wrote says nothing of now: Runs
 * elsewhere.
 */
const ELSEWHERE_READ = Object.freeze({
  residents: [{ ...RESIDENTS_READ.residents[0], lease: { generation: 7, host: "build3", twin: true } }, { ...RESIDENTS_READ.residents[1], lease: { generation: 4, host: "mini1" } }],
  unreadable: null,
});

/**
 * A deployment folder with the triggers file, and a resident's own files on its host written by the worker's writers;
 * with `egressLost`, labeler's audit row for the check that found its grant not holding.
 */
function world(file = RESIDENTS_FILE, { egressLost = false } = {}) {
  const dir = tempDir("residents-goldens-");
  const triggersPath = join(dir, "triggers.json");
  writeFileSync(triggersPath, `${JSON.stringify(file, null, 2)}\n`);
  const logsDir = join(dir, "logs");
  const residentsDir = join(dir, "residents");
  const feed = join(residentsDir, "triage", "feed");
  mkdirSync(feed, { recursive: true });
  const line = (at, event, jobId, extra) => JSON.stringify({ v: 1, ts: iso(at), event, writer: "worker", host: "build3", jobId, trigger: "nightly-tidy", target: null, ...extra });
  writeFileSync(join(feed, `${iso(NOW).slice(0, 10)}.jsonl`), [line(NOW - 30 * MIN, "started", "nightly-tidy:1760000000000", { venue: "local", attempt: 1, recoveryOf: null }), line(NOW - 12 * MIN, "ended", "nightly-tidy:1760000000000", { outcome: "completed", reason: null, budgetReservedMicros: 2_000_000, costMicros: 250_000, settledMicros: 250_000, recoveryOf: null })].join("\n") + "\n");
  let at = NOW - 9 * HOUR;
  const audit = makeResidentAudit({ logsDir, host: "build3", now: () => at });
  audit.append({ event: "start", name: "triage", by: "build3", segment: 41, generation: 7 });
  at = NOW - 47 * MIN;
  audit.append({ event: "stop", name: "triage", by: "build3", segment: 41, reason: "hold-spent", generation: 7 });
  audit.append({ event: "start", name: "triage", by: "build3", segment: 42, generation: 7 });
  if (egressLost) {
    at = NOW - 90_000;
    audit.append({ event: "egress-lost", name: "labeler", by: "build3", segment: 9, reason: "grant-unreadable", kind: "blocked", generation: 3 });
  }
  return { triggersPath, logsDir, residentsDir };
}

async function draw(page, { role = "operator", name = "triage", read = RESIDENTS_READ, selfHost = "build3", file = RESIDENTS_FILE, fleet = null, snap = null, over = {}, egressLost = false } = {}) {
  const w = world(file, { egressLost });
  const residents = await readResidentsView({ triggersPath: w.triggersPath, redis: {}, now: NOW, read: async () => read });
  const snapshot = snap ?? FLEET_CARD_SNAPSHOT({ residents, hostBudgets: FLEET_CARD_SNAPSHOT().hostBudgets.map((h) => (h.name === "build3" ? { ...h, residentMemMiB: "1536", residentCpuCenti: "75", residentCount: "2" } : h)), ...over });
  const parsed = parsePageQuery(page, ["host", "resident"].includes(page) ? new URLSearchParams({ name: page === "host" ? "build3" : name }) : "");
  assert.ok(parsed.query, parsed.refusal);
  const deps = {
    now: () => NOW,
    fleet: fleet ?? { snapshot: async () => snapshot, runsPage: async () => ({ runs: [], mirror: "ok", next: null }), parkedCount: async () => 0 },
    killSwitchPlan: () => null,
    residentLocal: (n, { operator }) => readResidentLocal({ name: n, triggersPath: w.triggersPath, logsDir: w.logsDir, residentsDir: w.residentsDir, selfHost, operator, now: NOW }),
    hostCapacity: async () => null,
  };
  const data = await loadPageData(page, parsed.query, deps, { role });
  const result = await renderPage(page, { query: parsed.query, session: { name: role === "operator" ? "ops" : "watcher", role }, data, readOnly: false, theme: null, maxStreams: 4 });
  assert.equal(result.status, 200, `${page}: ${result.status}`);
  return String(result.html);
}

/**
 * Issue #1157: a day with no failed job, no finished run and no spend yet, read whole, so Overview's Needs you holds
 * the residents' needs beside the fleet snapshot's one failing doctor, and nothing else on the page says a read failed.
 */
const QUIET_DAY = Object.freeze({ failed: { rows: [], more: 0 }, failures24h: 0, refusals24h: { count: 0, top: [] }, runsDay: { runs: [], floor: false, partial: false }, spendByHour: { hours: Array.from({ length: 24 }, (_, i) => (i > 15 ? null : 0)), unpriced: 0, floor: false, partial: false } });

/** Issue #1166: a resident's open question as the snapshot's parked rows carry it (`readParkedRuns`). */
const askedRow = (name, id) => ({ target: null, kind: null, jobId: null, resident: name, project: null, parkedAt: NOW - 12 * MIN, ageMs: 12 * MIN, answered: false, chainCount: null, question: { id: id.repeat(64), state: "open", resident: name, runs: [], mode: "page", cue: "input", cueWords: "Awaiting input", options: "free-text", askCount: 1, generation: 1, askedRunId: "d".repeat(64), askedAt: NOW - 12 * MIN, firstAskedAt: NOW - 12 * MIN, expiresAt: NOW + 30 * 24 * HOUR } });

export const RESIDENTS_DRAW = Object.freeze({
  "residents.operator": () => draw("residents"),
  "residents.viewer": () => draw("residents", { role: "viewer" }),
  "residents-needs.operator": () => draw("residents", { read: NEEDS_READ }),
  // Issue #1166: Needs a look with a resident that asks two questions on its page, beside the crash loop and the refusal.
  "residents-question.operator": () => draw("residents", { read: NEEDS_READ, over: { parked: [askedRow("labeler", "e"), askedRow("labeler", "f")] } }),
  // Valkey did not answer every read: each row it could not read is "Not known", said once, never "not started yet".
  "residents-unknown.operator": () => draw("residents", { read: { residents: [], unreadable: "ETIMEDOUT" } }),
  "residents-none.operator": () => draw("residents", { file: { version: 14, triggers: [], residents: {} } }),
  "residents-no-snapshot.viewer": () => draw("residents", { role: "viewer", fleet: noSnapshotFleet() }),
  "resident.operator": () => draw("resident"),
  "resident.viewer": () => draw("resident", { role: "viewer" }),
  "resident-writer.operator": () => draw("resident", { name: "labeler" }),
  // A console on another host: the feed copy and the audit rows are on the resident's host, and are named, not read.
  "resident-elsewhere.operator": () => draw("resident", { selfHost: "mini1" }),
  // A running segment that holds its key: the rest of the day hold is held for it, never drawn as spent.
  "resident-keyed.operator": () => draw("resident", { read: KEYED_READ }),
  // Valkey answered the status and not the rest: the lease, the pause and the closed segments are not known.
  "resident-unknown.operator": () => draw("resident", { read: PART_READ }),
  // A status past its worker's write cadence, its lease gone: what its worker last said; and a name with segments and no word.
  "residents-quiet.operator": () => draw("residents", { read: QUIET_READ }),
  // Both residents run: the bar's kill switch line names them, and build3's host row says what they reserve.
  "fleet-residents.operator": () => draw("fleet"),
  // Part paused: build3's own queue holds both residents, so the bar says Resume starts them again, and nothing stops them.
  "fleet-residents-held.operator": () => draw("fleet", { read: HELD_READ, over: { queue: { ...FLEET_CARD_SNAPSHOT().queue, pausedPartial: true }, queueCounts: FLEET_CARD_SNAPSHOT().queueCounts.map((q) => (q.queue === "pi-jobs@build3" ? { ...q, paused: true } : q)) } }),
  "host-residents.operator": () => draw("host"),
  // Issue #1152: a resident whose grant has not held since a check, the gate keeping the proxy on its network: its card,
  // its page with the check's audit row for an operator, and a viewer's page, which says what it reaches and not why.
  "residents-egress-lost.operator": () => draw("residents", { read: EGRESS_LOST_READ }),
  "resident-egress-lost.operator": () => draw("resident", { name: "labeler", read: EGRESS_LOST_READ, egressLost: true }),
  "resident-egress-lost.viewer": () => draw("resident", { name: "labeler", role: "viewer", read: EGRESS_LOST_READ, egressLost: true }),
  // Issue #1158: a resident whose egress check could not read the proxy: its card, and a viewer's page, which says the
  // same words (the fact holds no reason code).
  "residents-egress-unread.operator": () => draw("residents", { read: EGRESS_UNREAD_READ }),
  "resident-egress-unread.viewer": () => draw("resident", { name: "labeler", role: "viewer", read: EGRESS_UNREAD_READ }),
  // Issue #1153: Runs elsewhere, from the lease: one held by another worker name, one whose holder's name two workers carry.
  "residents-lease-elsewhere.operator": () => draw("residents", { read: ELSEWHERE_READ }),
  "resident-lease-elsewhere.operator": () => draw("resident", { name: "labeler", read: ELSEWHERE_READ }),
  // Overview's Needs you with a resident in a crash loop and one refused, each drawn whole with its plain link.
  "overview-residents.operator": () => draw("overview", { read: NEEDS_READ, over: { failed: { rows: [], more: 0 }, failures24h: 0, refusals24h: { count: 0, top: [] } } }),
  // Issue #1157: a grant lost, a proxy no check has read for 90 s and a worker name two workers carry, in Needs a look
  // for a viewer (the operator's are the egress and lease goldens above) and in Needs you for both roles.
  // The overview's two are whole pages: an empty day of runs and of spend, so nothing on them says a read failed.
  "residents-needs-more.viewer": () => draw("residents", { role: "viewer", read: NEEDS_MORE_READ }),
  "overview-residents-more.operator": () => draw("overview", { read: NEEDS_MORE_READ, over: QUIET_DAY }),
  "overview-residents-more.viewer": () => draw("overview", { role: "viewer", read: NEEDS_MORE_READ, over: QUIET_DAY }),
});

/** The states' names, in the order `panel-goldens.mjs` draws them. */
export const RESIDENTS_PANEL_STATES = Object.freeze(Object.keys(RESIDENTS_DRAW));
