/**
 * What a job in line and a run say of the login that pays (issue #1605) and of the credit its plan includes (issue #1606), on every page
 * that lists them: Tasks, Needs you, Fleet's Jobs, Runs, a run's own page and an always-on automation's form. Each drawn by its page's
 * own load over the logins fixture, so what a reader may not have is left out as on a console.
 */
import assert from "node:assert/strict";
import { NOW } from "../../../launch/fixture-deployment.mjs";
import { DEFER_BUCKETS, DEFER_CREDIT_WHYS, DEFER_WHYS } from "@edgehero/pi-dispatch/defer-reasons";
import { loadPageData, parsePageQuery, renderPage } from "../../src/console/pages.mjs";
import { drawFleetPage, fleetSnapshot } from "./fleet-goldens.mjs";
import { creditFixture, loginsFixture, loginsWork } from "./logins-fixture.mjs";
import { NEEDS_NOW, drawNeeds } from "./needs-goldens.mjs";
import { MESSAGES_FILE, draw as drawResident } from "./residents-goldens.mjs";
import { SESSIONS, drawEnded, endedRecord, endedWork } from "./run-ended-goldens.mjs";
import { inLine } from "./run-live-goldens.mjs";
import { TASKS_NOW, drawTasks, tasksFleet, tasksSnapshot, waitRow } from "./task-goldens.mjs";

const MIN = 60_000, HOUR = 60 * MIN, DAY = 24 * HOUR;
const iso = (ms) => new Date(ms).toISOString();

/** The four logins as they stand while these jobs wait: each credit shut for a reason of its own, one login signed out. */
export const shutLogins = (now) => loginsFixture(now, (s, { row }) => {
  row("claude-team").credit = creditFixture(now, { spent: 98_800_000, reserved: 0, left: 1_200_000 });
  row("claude-own").credit = creditFixture(now, { usedBy: "every", closed: "used-up", spent: 100_000_000, reserved: 0, left: 0, sure: now + DAY });
  Object.assign(row("chatgpt-main"), { credit: creditFixture(now, { closed: "refused-for-now", opens: now + 3 * HOUR, amount: 500_000_000, spent: 0, reserved: 0, left: 500_000_000 }) });
  row("ultra-main").state = "reauth-required";
});

/** A full plan's wait, for the credit reason `credit`; and the waits beside it that name a login. */
const full = (now, credit, over = {}) => ({ why: "subscription-quota", bucket: "check", known: true, connection: "claude-team", host: "mini1", resetAt: now + 80 * MIN, dueAt: now + 5 * MIN, credit, ...over });
export const signedOut = (now, over = {}) => ({ why: "login-signed-out", bucket: "check", known: true, connection: "ultra-main", host: "mini1", dueAt: now + 5 * MIN, giveUpAt: now + 6 * DAY, ...over });
export const heldToCredit = (now, over = {}) => full(now, "used-up", { connection: "claude-own", host: "mini2", payer: "credit", resetAt: now + 10 * DAY, ...over });

const TITLES = Object.freeze({ "github:acme/api#171": "Triage new api issues", "github:acme/web#540": "Round the export totals", "github:acme/docs#90": "Say where the limits are", "github:acme/web#541": "Import holidays", "github:acme/api#172": "Name the failed row" });
/** Tasks and what waits there: the plan with no credit for this job, too little left, held to a credit, and a login that is signed out. */
export async function tasksInLine({ role = "operator", now = TASKS_NOW } = {}) {
  const { status, text } = shutLogins(now);
  const at = (n, item, project, over) => waitRow({ jobId: `gh-l${n}`, item, project, queuedAt: now - (20 - n) * MIN, ...over });
  const waiting = [
    at(1, "github:acme/api#171", "api", full(now, "not-marked", { trigger: 1 })), at(2, "github:acme/web#540", "web", full(now, "too-little-left", { trigger: 1 })),
    at(3, "github:acme/docs#90", "docs", heldToCredit(now)), at(4, "github:acme/web#541", "web", signedOut(now)),
    at(5, "github:acme/api#172", "api", { why: "login-choice", bucket: "check", known: true, dueAt: now + MIN, untilAt: now + MIN }),
  ];
  const snapshot = await tasksSnapshot({ list: [], running: [], parked: [], waiting, over: { subscriptionAuth: status } });
  return { role, snapshot, fleet: tasksFleet(snapshot, { titles: TITLES }), loginText: async () => text };
}

const waitingOver = (now, rows) => ({ at: now, rows, scheduled: [], byBucket: Object.fromEntries(DEFER_BUCKETS.map((b) => [b, rows.filter((r) => r.bucket === b).length])), byQueue: [{ queue: "pi-jobs", inLine: rows.length, scheduled: 0, truncated: false }], truncated: false });

/** What only a person ends: a sign-in with its last day, and two runs held to a credit whose key is gone. */
export async function needsLogins({ role = "operator", now = NEEDS_NOW, ...more } = {}) {
  const { status, text } = loginsFixture(now, (s, { row }) => { row("ultra-main").state = "reauth-required"; row("claude-own").credit = creditFixture(now, { usedBy: "every", closed: "key-missing", spent: 61_000_000, reserved: 0, left: 39_000_000 }); });
  const s = await tasksSnapshot({ list: [], running: [], waiting: [], parked: [], over: { subscriptionAuth: status } });
  const held = (n) => waitRow({ jobId: `gh-n${n}`, queuedAt: now - n * HOUR, recordedAt: now, ...heldToCredit(now, { credit: "key-missing", resetAt: null, giveUpAt: now + (7 - n) * DAY }) });
  return { role, snapshot: { ...s, waiting: waitingOver(now, [waitRow({ jobId: "gh-n0", queuedAt: now - 5 * HOUR, recordedAt: now, ...signedOut(now) }), held(1), held(2)]) }, loginText: async () => text, ...more };
}

/** Every reason a full plan's credit does not help, one job each, and the other waits that name a login. */
export function jobsLogins(now = NOW, change = (rows) => rows) {
  const { status, text } = shutLogins(now);
  const on = { "used-up": { connection: "claude-own", host: "mini2" }, "provider-closed": { connection: "claude-own", host: "mini2" }, "renewal-pending": { connection: "claude-own", host: "mini2" }, "refused-for-now": { connection: "chatgpt-main" } };
  const rows = change([
    ...Object.keys(DEFER_CREDIT_WHYS).map((why) => full(now, why, { ...(on[why] ?? {}), ...(why === "none" ? { trigger: 2 } : {}) })),
    heldToCredit(now), heldToCredit(now, { credit: "key-refused", resetAt: null, giveUpAt: now + 5 * DAY }), signedOut(now), { why: "login-choice", bucket: "check", known: true },
    { why: "subscription-reserve", bucket: "check", known: true, connection: "claude-team", host: "mini1", resetAt: now + 80 * MIN },
    { why: "subscription-owner", bucket: DEFER_WHYS["subscription-owner"].bucket, known: true, connection: "claude-own", owner: "mini2", host: "mini1" },
  ]).map((over, i) => waitRow({ jobId: `gh-j${String(i + 1).padStart(2, "0")}`, project: "web", queuedAt: now - (40 - i) * MIN, recordedAt: now, dueAt: now + 5 * MIN, untilAt: now + 5 * MIN, ...over }));
  const snap = fleetSnapshot({ waiting: waitingOver(now, rows), held: { rows: [], more: 0 }, subscriptionAuth: status });
  const { hostBudgets, projects: _projects, residents: _residents, ...rest } = snap;
  const work = {};
  loginsWork(work);
  return { snap: { ...rest, hostBudgets, triggers: work.triggers }, loginText: async () => text };
}

/** The run of `run-ended`, started on the second Claude login; `credit` paid from the credit that login's plan includes. */
export const onLogin = (over = {}) => endedRecord({ mainCredential: { source: "subscription" }, notionalProviders: ["anthropic"], tokens: { ...endedRecord().tokens, costChargedMicros: 0, costNotional: 0.71 }, roleChoice: { ...endedRecord().roleChoice, cls: "subscription" }, logins: [{ provider: "anthropic", id: "claude-own", why: "project" }], dollars: null, host: "mini2", ...over });
export const onCredit = (over = {}) => onLogin({ mainCredential: { source: "plan-credit" }, notionalProviders: undefined, tokens: { ...endedRecord().tokens, cost: 0.42, costChargedMicros: 420_000 }, usage: { v: 1, models: [{ ...endedRecord().usage.models[0], cost: 0.42 }] }, planCredit: { login: "claude-own", start: NOW - 20 * DAY, end: NOW + 10 * DAY, reservedMicros: 2_000_000, settledMicros: 420_000, basis: "metered" }, ...over });
const creditWork = () => { const work = endedWork({ spentMicros: 180_000 }); return { ...work, runs: work.runs.map((run) => (run.settledMicros === 710_000 ? { ...run, settledMicros: null, creditMicros: 420_000 } : run)) }; };
const named = (now, change) => { const { status, text } = loginsFixture(now, change); return { loginText: async () => text, status }; };
/** A run's page with the logins read beside it. */
export function runWorld(world, { change = () => {}, logins = named(NOW, change) } = {}) {
  return { ...world, loginText: logins.loginText, fleet: { ...world.fleet, subscriptionAuth: async () => logins.status } };
}

/** Runs: one on each payer, as its table says them. */
export async function drawRunsOf({ role = "operator", runs = [onCredit({ jobId: "gh-r1" }), onLogin({ jobId: "gh-r2" }), endedRecord({ jobId: "gh-r3" })] } = {}) {
  const parsed = parsePageQuery("runs", new URLSearchParams(""));
  const { loginText, status } = named(NOW);
  const fleet = { runsPage: async () => ({ runs, mirror: "ok", next: null }), runsWindow: async () => ({ runs, mirror: "ok" }), runTriggerNames: () => [], parkedCount: async () => 0, subscriptionAuth: async () => status, outcome: { unchanged: async () => new Set() } };
  const data = await loadPageData("runs", parsed.query, { fleet, now: () => NOW, loginText }, { role });
  const page = await renderPage("runs", { query: parsed.query, session: SESSIONS[role], data, readOnly: false, theme: null, flash: null, maxStreams: 4 });
  assert.equal(page.status, 200);
  return String(page.html);
}

/** The always-on automation of mini1 that calls Claude, and the logins its machine has. `chosen` is its own choice. */
export function residentWorld({ chosen = null, more = [], away = false, ...over } = {}) {
  const { status, text } = loginsFixture(NOW, (s, { row }) => {
    if (away) return;
    s.hosts.mini1.logins["claude-own"] = { provider: "anthropic", ownerHost: "mini1" };
    row("claude-own").ownerHost = "mini1";
    for (const id of more) { s.hosts.mini1.logins[id] = { provider: "anthropic", ownerHost: "mini1" }; s.connections.push({ ...row("claude-own"), id, name: id === more[0] ? "Claude for the whole platform team and its night shift, two" : null, credit: null }); }
  });
  const file = { ...MESSAGES_FILE, version: 24, residents: { ...Object.fromEntries(Object.entries(MESSAGES_FILE.residents).map(([name, entry]) => [name, { ...entry, worker: "mini1" }])), triage: { ...MESSAGES_FILE.residents.triage, worker: "mini1", models: ["anthropic/claude-sonnet-5-5"], secrets: undefined, ...(chosen === null ? {} : { logins: { anthropic: chosen } }) } } };
  return { file, selfHost: "mini1", over: { subscriptionAuth: status }, loginText: async () => text, ...over };
}

const waitsFull = (now) => full(now, "too-little-left", { trigger: 1 });
const live = (row, role) => drawEnded({ role, ...runWorld(inLine(row), { logins: (({ status, text }) => ({ status, loginText: async () => text }))(shutLogins(NOW)) }) });

export const LOGIN_WAITS_DRAW = Object.freeze({
  "tasks-logins.operator": async () => drawTasks(await tasksInLine()),
  "tasks-logins.viewer": async () => drawTasks(await tasksInLine({ role: "viewer" })),
  "tasks-logins-agent.viewer": async () => drawTasks(await tasksInLine({ role: "agent" })),
  "needs-logins.operator": async () => drawNeeds(await needsLogins()),
  "needs-logins.viewer": async () => drawNeeds(await needsLogins({ role: "viewer" })),
  "needs-logins-agent.viewer": async () => drawNeeds(await needsLogins({ role: "agent" })),
  "needs-logins-readonly.operator": async () => drawNeeds(await needsLogins({ readOnly: true })),
  "jobs-logins.operator": () => drawFleetPage("jobs", jobsLogins()),
  "jobs-logins.viewer": () => drawFleetPage("jobs", { role: "viewer", ...jobsLogins() }),
  "run-live-login-full.operator": () => live(waitsFull(NOW)),
  "run-live-login-full.viewer": () => live(waitsFull(NOW), "viewer"),
  "run-live-login-credit.operator": () => live(heldToCredit(NOW)),
  "run-live-login-out.operator": () => live(signedOut(NOW)),
  "run-ended-login.operator": () => drawEnded(runWorld({ record: onLogin() })),
  "run-ended-login.viewer": () => drawEnded({ role: "viewer", ...runWorld({ record: onLogin() }) }),
  "run-ended-credit.operator": () => drawEnded(runWorld({ record: onCredit(), work: { record: creditWork() } })),
  "run-ended-credit.viewer": () => drawEnded({ role: "viewer", ...runWorld({ record: onCredit(), work: { record: creditWork() } }) }),
  "run-ended-credit-agent.viewer": () => drawEnded({ role: "agent", ...runWorld({ record: onCredit(), work: { record: creditWork() } }) }),
  "run-ended-credit-back.operator": () => drawEnded(runWorld({ record: onCredit({ outcome: "failed", reason: "container-exit", planCredit: { ...onCredit().planCredit, settledMicros: 0, basis: "refunded" } }), work: { record: creditWork() } })),
  "runs-logins.operator": () => drawRunsOf(),
  "runs-logins.viewer": () => drawRunsOf({ role: "viewer" }),
  "resident-edit-login.operator": () => drawResident("resident-edit", residentWorld()),
  "resident-edit-login-chosen.operator": () => drawResident("resident-edit", residentWorld({ chosen: "claude-own", more: Array.from({ length: 10 }, (_, i) => (i === 0 ? `claude-${"x".repeat(50)}` : `claude-${i + 1}`)) })),
  "resident-edit-login-gone.operator": () => drawResident("resident-edit", residentWorld({ chosen: "claude-old" })),
  "resident-edit-login-away.operator": () => drawResident("resident-edit", residentWorld({ chosen: "claude-own", away: true })),
  "resident-edit-login-readonly.operator": () => drawResident("resident-edit", { ...residentWorld({ chosen: "claude-own" }), readOnly: true }),
});
