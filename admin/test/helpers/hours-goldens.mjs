/**
 * The states of Home > Timeline (issue #1721, the WorkRunTimelineCalm card) that the page's own golden does not show, each a whole page:
 * every bar with its task's title and one picked, the same for a viewer, seven days and a time of a person's own from the retained history,
 * each run of one project on its own line, many projects with long names, nothing yet, and reads that failed.
 */
import assert from "node:assert/strict";
import { historyRow } from "@edgehero/pi-dispatch/history-reader";
import { loadPageData, pagePanels, parsePageQuery, renderPage } from "../../src/console/pages.mjs";
import { H, M, NOW, at, row, snapshot, waitingOf } from "./overview-snapshot.mjs";

const DAY = 24 * H;
export const HOURS_TITLES = Object.freeze({
  "github:acme/web#412": "Date format for exports", "github:acme/web#431": "New checkout tests", "github:acme/web#433": "Cache the export list", "github:acme/web#408": "Fix the export button",
  "github:acme/api#171": "Export limit", "github:acme/api#180": "Rate limit docs page", "github:acme/api#166": "Clear error for expired keys",
  "github:acme/billing#77": "Round refunds", "github:acme/billing#81": "Usage metering", "github:acme/billing#90": "Invoices as PDF", "local:ops#15": "Tidy the site folder",
});
const run = (jobId, project, n, from, to, over = {}) => ({ jobId, kind: "github", target: `acme/${project}#${n}`, project, host: "mini1", outcome: "completed", reason: null, startedAt: from, endedAt: to, parentJobId: null, ...over });
const active = (jobId, project, n, from, host, over = {}) => ({ jobId, queue: `pi-jobs@${host}`, startedAt: from, host, project, kind: "github", target: `acme/${project}#${n}`, ...over });
const waits = (jobId, project, n, over) => row({ jobId, kind: "github", project, item: `github:acme/${project}#${n}`, known: true, ...over });
const project = (id, repo = `acme/${id}`) => ({ id, members: [`github:${repo}`] });

/** Home's day as the card has it: four projects, one run that asked, five at work and four in line. */
export const hoursSnapshot = (over = {}) => snapshot({
  runsDay: { floor: false, partial: false, runs: [
    run("gh-w1", "web", 408, at(13, 39), at(13, 57)), run("gh-w2", "web", 408, at(14, 21), at(14, 36)), run("gh-w3", "web", 433, at(13, 48), at(14, 9), { outcome: "failed" }),
    run("gh-a1", "api", 171, at(14, 52), at(15, 13), { reason: "awaiting-input" }), run("gh-b1", "billing", 77, at(13, 36), at(13, 51)), run("gh-b2", "billing", 77, at(14, 22), at(14, 50)),
    run("gh-r1", "web", 431, at(13, 20), at(13, 20), { outcome: "policy", reason: "repo-not-allowed" }),
  ] },
  runs: [], failures24h: null, refusals24h: null, failed: { rows: [] },
  active: [active("gh-w9", "web", 412, at(14, 58), "mini1", { progress: { phase: { index: 2, count: 5 } } }), active("gh-a9", "api", 166, at(15, 33), "mini2"), active("gh-b9", "billing", 81, at(14, 18), "build3"), active("local:ops#15", "ops", 15, at(15, 30), "mini1", { kind: "local", target: "local:ops#15" })],
  activeUnreachable: false,
  hostBudgets: [{ name: "build3", concurrency: "1", jobs: [{ id: "gh-b9", p: "billing", at: at(14, 18), o: false }] }, { name: "mini1", concurrency: "3", jobs: [{ id: "gh-w9", p: "web", at: at(14, 58), o: false }, { id: "local:ops#15", p: "ops", at: at(15, 30), o: false }] }, { name: "mini2", concurrency: "2", jobs: [{ id: "gh-a9", p: "api", at: at(15, 33), o: false }] }].map((h) => ({ jobsMore: 0, staleMs: 9_000, ttlAgeMs: 9_000, skewMs: null, noExpiry: false, backends: { docker: "ok" }, ...h })),
  parked: [{ jobId: "gh-a1", kind: "github", target: "acme/api#171", project: "api", parkedAt: at(15, 13), answered: false, question: { text: null } }],
  waiting: waitingOf([
    waits("gh-q1", "web", 431, { bucket: "check", why: "wait-after", untilAt: at(16, 20), dueAt: at(16, 20) }),
    waits("gh-q2", "web", 433, { bucket: "retry", why: "retry", attempt: 2, attempts: 3, untilAt: NOW + 9 * M, dueAt: NOW + 9 * M }),
    waits("gh-q3", "api", 180, { bucket: "run", why: "chained", holder: "gh-a1" }),
    waits("gh-q4", "billing", 90, { bucket: "slot", why: "host-slot", host: "build3" }),
  ]),
  projects: { projects: ["web", "api", "billing", "ops"].map((id) => project(id)) },
  ...over,
});

/** The same day with its reviews (issue #1884), the card's `p-wrtc-rv`: two that found something or not, and one at work; and the work record of the one that is picked. */
export const reviewsSnapshot = (over = {}) => {
  const day = hoursSnapshot(), look = (jobId, id, n, from, to) => ({ ...run(jobId, id, n, from, to, { kind: "merge-review", host: "build3" }), review: true });
  return hoursSnapshot({
    runsDay: { ...day.runsDay, runs: [...day.runsDay.runs, look("gh-v1", "web", 408, at(14, 10), at(14, 16)), look("gh-v2", "billing", 77, at(14, 50), at(14, 57))] },
    active: [...day.active, { jobId: "gh-v3", queue: "pi-jobs@mini2", startedAt: at(15, 33), host: "mini2", project: "web", review: true, reviewed: "acme/web#433" }],
    hostBudgets: day.hostBudgets.map((h) => (h.name === "mini2" ? { ...h, jobs: [...h.jobs, { id: "gh-v3", p: "web", at: at(15, 33), o: false }] } : h)),
    ...over,
  });
};
const REVIEW_WORK = Object.freeze({ record: { item: "github:acme/billing#77", verdicts: [{ of: "gh-b2", runId: "gh-v2", head: "a1b2c3d", verdict: "reject", count: 2 }, { of: "gh-b3", runId: "gh-v4", head: "e4f5a6b", verdict: "approve", count: 0 }], followUps: null } });

/** The retained history as a machine hands it over: rows of the reader's own shape, in pages of 100. */
const kept = (rows, { partial = false, fail = false } = {}) => ({
  historySources: async () => { if (fail) throw new Error("no history"); return { hosts: [], partial }; },
  historyPage: async ({ query, cursor, host }) => {
    if (host !== null) return { runs: [], next: null, partial: false };
    const all = rows.filter((r) => (r.startedAt ?? r.endedAt) < query.end && r.endedAt >= query.start), from = cursor === null ? 0 : Number.parseInt(cursor, 16);
    return { runs: all.slice(from, from + 100).map((r) => historyRow({ ...r, startedAt: new Date(r.startedAt).toISOString(), endedAt: new Date(r.endedAt).toISOString() })), next: from + 100 < all.length ? (from + 100).toString(16).padStart(32, "0") : null, partial };
  },
});
/** `n` runs over the last `days`, spread over the projects by a fixed rule. */
export const olderRuns = (n, days = 9) => Array.from({ length: n }, (_, i) => {
  const start = NOW - DAY - Math.floor(((i * 7919) % (n * 31)) / (n * 31) * (days - 1) * DAY), id = ["web", "api", "billing"][i % 3];
  return run(`gh-old${i}`, id, [408, 171, 77][i % 3], start, start + (8 + (i * 13) % 50) * M, i % 11 === 0 ? { outcome: "failed" } : {});
});

const LONG = "a-project-with-a-very-long-name1";
/** Fourteen projects, each with a long title and many runs, and a job in line for each. */
const many = () => {
  const ids = [LONG.slice(0, 32), ...Array.from({ length: 13 }, (_, i) => `project-${i + 2}`)];
  const runsOf = ids.flatMap((id, p) => Array.from({ length: 12 }, (_, i) => run(`gh-m${p}x${i}`, id, 500 + i, NOW - (i * 100 + p * 9 + 40) * M, NOW - (i * 100 + p * 9 + 4) * M, i % 5 === 0 ? { outcome: "failed" } : {})));
  return hoursSnapshot({
    runsDay: { floor: true, partial: false, runs: runsOf }, active: ids.map((id, p) => active(`gh-n${p}`, id, 700 + p, NOW - (p + 1) * 7 * M, "mini1")), parked: [],
    hostBudgets: [{ name: "mini1", concurrency: "14", jobs: ids.map((id, p) => ({ id: `gh-n${p}`, p: id, at: NOW - (p + 1) * 7 * M, o: false })), jobsMore: 0, staleMs: 9_000, ttlAgeMs: 9_000, skewMs: null, noExpiry: false, backends: { docker: "ok" } }],
    waiting: waitingOf(ids.map((id, p) => waits(`gh-v${p}`, id, 800 + p, { bucket: "slot", why: "host-slot", host: "build3", dueAt: NOW + p * 20 * M }))), projects: { projects: ids.map((id) => project(id)) },
  });
};
const longTitles = async (items) => ({ titles: Object.fromEntries(items.map((item) => [item, `Make the export of ${item.split("#")[1]} say which rows it left out, and why, for every customer`])), openedBy: {} });

async function page(snap, { role = "operator", query = "", fleet = {}, titles = async (items) => ({ titles: Object.fromEntries(items.flatMap((i) => (HOURS_TITLES[i] ? [[i, HOURS_TITLES[i]]] : []))), openedBy: {} }), work = null } = {}) {
  const parsed = parsePageQuery("timeline", new URLSearchParams(query));
  assert.ok(parsed.query, parsed.refusal);
  const progress = { state: "running", startedAt: at(14, 58), phases: ["Read", "Reproduce", "Change", "Test", "Open"], phase: { index: 2, count: 5 } };
  const reader = { snapshot: async () => snap, workTitles: titles, progressOfRuns: async (ids) => Object.fromEntries(ids.filter((id) => id === "gh-w9").map((id) => [id, progress])), ...fleet };
  const data = await loadPageData("timeline", parsed.query, { fleet: reader, now: () => NOW, deployment: { folder: "pi-dispatch" }, ...(work && { work: { ofRun: async ({ kind, target }) => (`${kind}:${target}` === work.record.item ? work : { none: true }) } }) }, { role });
  const ctx = { query: parsed.query, session: { name: role === "operator" ? "ops" : "watcher", role }, data, readOnly: false, theme: null, flash: null, maxStreams: 8 };
  const got = await renderPage("timeline", ctx);
  assert.equal(got.status, 200);
  for (const { id, html: inner } of await pagePanels("timeline", ctx)) assert.ok(String(got.html).includes(`id="${id}" data-panel>${inner}</`), `timeline: panel ${id}`);
  return String(got.html);
}
export const hoursPage = page;
export const keptHistory = kept;

export const HOURS_DRAW = Object.freeze({
  "hours-titles.operator": () => page(hoursSnapshot(), { query: "zoom=3h&run=gh-w9" }),
  "hours-titles.viewer": () => page(hoursSnapshot(), { role: "viewer", query: "zoom=3h&run=gh-w9" }),
  "hours-review.operator": () => page(reviewsSnapshot(), { query: "zoom=3h&run=gh-v2", work: REVIEW_WORK }),
  "hours-review.viewer": () => page(reviewsSnapshot(), { role: "viewer", query: "zoom=3h&run=gh-v2", work: REVIEW_WORK }),
  "hours-waits.operator": () => page(hoursSnapshot(), { query: "zoom=3h&run=gh-q4" }),
  "hours-machines.operator": () => page(hoursSnapshot(), { query: "zoom=3h&rows=host" }),
  "hours-week.operator": () => page(hoursSnapshot(), { query: "zoom=7d", fleet: kept(olderRuns(120)) }),
  "hours-past.operator": () => page(hoursSnapshot(), { query: `zoom=24h&anchor=${NOW - 3 * DAY}`, fleet: kept(olderRuns(120), { partial: true }) }),
  "hours-every.operator": () => page(hoursSnapshot(), { query: "zoom=3h&project=web&every=1" }),
  "hours-many.operator": () => page(many(), { titles: longTitles }),
  "hours-quiet.operator": () => page(hoursSnapshot({ runsDay: { runs: [], floor: false, partial: false }, active: [], parked: [], hostBudgets: [], waiting: waitingOf([]) })),
  "hours-unread.operator": () => page(hoursSnapshot({ runsDay: null, waiting: { unreachable: true }, active: [], activeUnreachable: true, hostBudgets: [], parked: [] }), { query: "zoom=7d", fleet: kept([], { fail: true }) }),
});
export const HOURS_PANEL_STATES = Object.freeze(Object.keys(HOURS_DRAW));
