import assert from "node:assert/strict";
import { agentReadProjection } from "../../src/agent-read.mjs";
import { parsePageQuery, renderPage } from "../../src/console/pages.mjs";

// Central lists: Projects > Lists in the states no seeded deployment holds at once (the RoadmapLists card): a list drawn
// whole with a pin, a blocked item, a pull request, an item no longer open, a project that left it, its goals and its
// log; no list yet; a Valkey that did not answer; a console that takes no changes; and an address naming no list. Each
// is a whole page drawn from the page's own data, as a load hands it.

export const LISTS_NOW = Date.UTC(2026, 9, 8, 15, 39, 8);
const W = (n) => `github:acme/web#${n}`;
const A = (n) => `github:acme/api#${n}`;
const ID = "3f9a0c1d2e4b5a67";
const item = (ref, project, extra = {}) => ({ ref, project, member: ref.slice(0, ref.indexOf("#")), kind: "issue", draft: false, updatedAt: LISTS_NOW - 3_600_000, blockedBy: [], blocks: [], parent: null, children: [], closes: [], ...extra });

/** The lanes `lists-board.operator` draws. */
export const LISTS_BOARD_LANES = Object.freeze({ now: [W(12)], next: [A(3), W(15)], later: [W(21), A(99)], notPlanned: [{ ref: A(4), why: "a person's move" }] });

const SNAPSHOT = Object.freeze({
  projects: { projects: [{ id: "web", members: ["github:acme/web"] }, { id: "api", members: ["github:acme/api"] }, { id: "billing", members: ["github:acme/billing"] }] },
  triggers: { triggers: [] },
  // Issue #1363: a run of web#12 waits on a question, which the WorkListsCalm card marks on its lane.
  parked: [{ kind: "github", target: "acme/web#12", jobId: "gh-7a1c2e", answered: false, question: { state: "open" } }],
});
export const LAUNCH = Object.freeze({ id: "launch", name: "Launch week", projects: ["web", "api"], goals: "Ship exports before the launch on 15 Jan.\nSecurity fixes first.", nowLimit: 2, dropped: [{ project: "docs", at: "2026-10-07T09:00:00.000Z" }] });
const SECURITY = Object.freeze({ id: "security", name: "Security fixes", projects: ["api"] });
/** Security's record as the Lists tab's read of every list holds it (issue #1363): none written yet, so its lanes are empty. */
const SECURITY_CURRENT = Object.freeze({ id: null, roadmap: { version: 1, list: "security", lanes: { now: [], next: [], later: [], notPlanned: [] }, why: {}, forecast: {}, dependsOn: {} }, placed: null });
/** Issue #1346: Launch with its switch off, so its projects' jobs and residents may not move or pin its items. */
export const LAUNCH_OFF = Object.freeze({ ...LAUNCH, projectEdits: false });

/** The board's read of list `launch` (`list`, else as declared) with `lanes`, as `deps.roadmap.lists.read` answers it. */
function boardRead(lanes = LISTS_BOARD_LANES, list = LAUNCH) {
  return {
    list,
    text: JSON.stringify(list),
    current: { id: ID, at: "2026-10-08T14:00:00.000Z", roadmap: { version: 1, list: "launch", lanes, why: {}, forecast: {}, dependsOn: {} }, placed: null },
    pins: { [A(3)]: "next" },
    facts: { cut: false, repos: [], items: [item(W(12), "web"), item(A(3), "api", { blockedBy: [W(12)] }), item(W(15), "web", { kind: "pr", closes: [W(21)] }), item(W(21), "web"), item(A(4), "api"), item(W(30), "web", { draft: true }), item(A(31), "api")] },
    log: [
      { at: "2026-10-08T14:00:00.000Z", outcome: "applied", kind: "person-move", ref: W(12), from: "next", to: "now", writer: { kind: "person", by: "ops" } },
      { at: "2026-10-08T11:00:00.000Z", outcome: "applied", edit: true, applied: 1, clamped: false, requests: 0, changes: [{ ref: W(21), from: null, to: "later", kind: "add-later", outcome: "applied" }], writer: { kind: "job", jobId: "gh-5d1a2b" } },
      { at: "2026-10-08T09:30:00.000Z", outcome: "applied", kind: "person-move", ref: A(3), from: null, to: "next", applied: 2, changes: [{ ref: A(3), from: null, to: "next", kind: "person-move", outcome: "applied" }, { ref: W(15), from: null, to: "next", kind: "person-move", outcome: "applied" }], writer: { kind: "agent", by: "ops" } },
    ],
  };
}

/** Issue #1720: what pi-dispatch keeps of these tasks' titles, an operator's alone; api#99 and web#30 it never worked on, so they stand by their reference. */
export const LISTS_TITLES = Object.freeze({ [W(12)]: "Finish the browser tests", [A(3)]: "Export limit per account", [W(15)]: "Filter controls for exports", [W(21)]: "Exports page for the launch", [A(4)]: "Pages of the old API" });

/** The page's data as the load hands it: every list, and the one drawn whole. */
export function listsData({ lists = [{ id: "launch", list: LAUNCH }, { id: "security", list: SECURITY, current: SECURITY_CURRENT }], board = boardRead(), id = "launch", titles = LISTS_TITLES } = {}) {
  return { snapshot: SNAPSHOT, now: LISTS_NOW, centralLists: { lists }, ...(board === null ? {} : { listBoard: { id, read: board } }), ...(titles === null ? {} : { listTitles: titles }) };
}

async function draw({ data = listsData(), role = "operator", readOnly = false, query = "" } = {}) {
  const parsed = parsePageQuery("projects-lists", new URLSearchParams(query));
  assert.ok(parsed.query, parsed.refusal);
  const result = await renderPage("projects-lists", { query: parsed.query, session: { name: role === "operator" ? "ops" : role === "agent" ? "agent-1" : "watcher", role }, data: role === "agent" ? agentReadProjection(data) : data, readOnly, theme: null, maxStreams: 4 });
  assert.equal(result.status, 200);
  return String(result.html);
}
export { draw as drawLists };

export const LISTS_DRAW = Object.freeze({
  // A list drawn whole: its lanes with a pin, a blocked item, a pull request and an item no longer open, a project that
  // left it, its goals, Not on the list and what changed; and the same for a viewer.
  "lists-board.operator": () => draw(),
  "lists-board.viewer": () => draw({ role: "viewer" }),
  // No list yet: what a list is and how to declare one, by who reads it.
  "lists-none.operator": () => draw({ data: listsData({ lists: [], board: null }) }),
  "lists-none.viewer": () => draw({ data: listsData({ lists: [], board: null }), role: "viewer" }),
  // A console that takes no changes: the same lanes, no form, no Move menu.
  "lists-read-only.operator": () => draw({ readOnly: true }),
  // Valkey did not answer: said, never drawn as no list.
  "lists-unread.operator": () => draw({ data: { snapshot: SNAPSHOT, now: LISTS_NOW, centralLists: { unreadable: "timeout" } } }),
  // An address that names no declared list.
  "lists-unknown.operator": () => draw({ data: listsData({ board: { list: null }, id: "gone" }), query: "id=gone" }),
  // Issue #1346: a list whose projects' jobs and residents may not move or pin its items: noted on its row, said in About
  // this list, and the Change form's box unticked.
  "lists-project-edits-off.operator": () => draw({ data: listsData({ lists: [{ id: "launch", list: LAUNCH_OFF }, { id: "security", list: SECURITY }], board: boardRead(LISTS_BOARD_LANES, LAUNCH_OFF) }) }),
  // Issue #1363: long names and many rows, every mark on them, as an operator reads them.
  "lists-long.operator": () => draw({ data: listsLongData() }),
});

export const LISTS_PANEL_STATES = Object.freeze(Object.keys(LISTS_DRAW));

/**
 * Issue #1363, long names and many rows: twelve lists, the one drawn whole of an 80-character name and a 32-character id across ten
 * projects of long ids, its Now of fourteen items on repositories of long names, each with a mark, and a log of many lines.
 */
export function listsLongData() {
  const ids = Array.from({ length: 10 }, (_, n) => `northwind-checkout-platform-service-${n + 1}`);
  const repo = (n) => `github:northwind-platform/checkout-platform-service-${n}`;
  const ref = (n, k) => `${repo(n)}#${1580 + k}`;
  const projects = ids.map((id, n) => ({ id, members: [repo(n + 1)] }));
  const long = { id: "northwind-checkout-launch-2027q1", name: "The northwind checkout launch across every service, before the first quarter closes", projects: ids, goals: "Every service takes the new checkout before the quarter closes.", nowLimit: 20, dropped: [{ project: "northwind-legacy-billing-exports", at: "2026-10-07T09:00:00.000Z" }] };
  const lists = [{ id: long.id, list: long, current: { id: "abcdefabcdef0123", roadmap: { lanes: { now: Array.from({ length: 14 }, (_, k) => ref((k % 10) + 1, k)) } } } }, ...Array.from({ length: 11 }, (_, n) => ({ id: `list-${n + 1}`, list: { id: `list-${n + 1}`, name: `Release train ${n + 1}`, projects: ids.slice(0, (n % 4) + 1), nowLimit: 5, ...(n % 3 === 0 && { projectEdits: false }) }, current: { id: "0011223344556677", roadmap: { lanes: { now: [ref(1, 40 + n)] } } } }))];
  const now = Array.from({ length: 14 }, (_, k) => ref((k % 10) + 1, k));
  const facts = [...now.map((r, k) => item(r, ids[k % 10], { ...(k % 3 === 1 && { blockedBy: [now[0]] }), ...(k % 4 === 2 && { kind: "pr", draft: k % 8 === 2 }) })), item(ref(2, 30), ids[1], { kind: "pr", closes: [now[3]] }), item(ref(3, 31), ids[2])];
  const log = Array.from({ length: 10 }, (_, k) => ({ at: new Date(LISTS_NOW - (k + 1) * 3_600_000).toISOString(), outcome: "applied", kind: "person-move", ref: now[k], from: "next", to: "now", writer: { kind: "person", by: "ops" } }));
  const board = { list: long, text: JSON.stringify(long), current: { id: "abcdefabcdef0123", at: "2026-10-08T14:00:00.000Z", roadmap: { version: 1, list: long.id, lanes: { now, next: [ref(3, 31)], later: [], notPlanned: [] }, why: {}, forecast: {}, dependsOn: {} }, placed: null }, pins: { [now[0]]: "now", [now[5]]: "now" }, facts: { cut: false, repos: [], items: facts }, log };
  return { snapshot: { projects: { projects }, triggers: { triggers: [] }, parked: [{ kind: "github", target: "northwind-platform/checkout-platform-service-2#1581", jobId: "gh-1b2c3d", answered: false, reason: "awaiting-approval", approval: { action: "deploy:prod" } }] }, now: LISTS_NOW, centralLists: { lists }, listBoard: { id: long.id, read: board }, listTitles: Object.fromEntries(now.map((r, k) => [r, `${["Take the new checkout in the reconciliation of every payment provider", "Retry the export", "Show who approved a refund, and when, on the page of its order"][k % 3]} ${k + 1}`])) };
}

/**
 * `renderPage`'s and `pagePanels`' context for `lists-board.operator`, its lanes as `lanes` says, so the board's browser
 * check (`.github/scripts/console-roadmap-drag-browser.mjs`) draws the board again after each move it makes from the
 * very page the golden holds.
 */
export function listsContext(lanes = LISTS_BOARD_LANES) {
  const parsed = parsePageQuery("projects-lists", new URLSearchParams(""));
  return { query: parsed.query, session: { name: "ops", role: "operator" }, data: listsData({ board: boardRead(lanes) }), readOnly: false, theme: null, maxStreams: 4 };
}
