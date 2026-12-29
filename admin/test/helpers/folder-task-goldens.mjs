import assert from "node:assert/strict";
import { folderTaskOf } from "@edgehero/pi-dispatch/folder-tasks";
import { questionSetText } from "@edgehero/pi-dispatch/request-contract";
import { TASKS_NOW, tasksSnapshot, waitRow } from "./task-goldens.mjs";
import { drawTask, recordOf, taskFleet } from "./task-page-goldens.mjs";
import { ORDERED, todoRecord, todoRow, todoTexts } from "./todo-acts-goldens.mjs";

// A task pi-dispatch keeps itself (issue #1358, the WorkNewTaskCalm card's `p-wntc-applied`), on its own page in every state it draws. Each task is a
// stored one that reads back, on the board's own sample day.

const MIN = 60_000;
export const ITEM = "local:ops#15";
const iso = (msAgo) => new Date(TASKS_NOW - msAgo).toISOString();
const D = "d".repeat(64);
const SAID = "I shrank 11 images and loaded them later on the page.\nThe logo stays as it was: it is an SVG already.";
export const CHANGE = Object.freeze({ state: "waiting", n: 1, host: "mini1", at: iso(6 * MIN), digest: D, files: 12, added: 14, removed: 14, bytes: 2_100_000, was: 10_700_000, list: [{ path: "img/hero.jpg", how: "changed" }, { path: "index.html", how: "changed" }], blocked: [] });
const RUN = Object.freeze({ n: 1, state: "ended", at: iso(20 * MIN), by: "ops", on: "folder", jobId: "folder-task-ops-15-1", queuedAt: iso(20 * MIN), endedAt: iso(6 * MIN), outcome: "completed", reason: "stop", ran: true, changed: true });
/** The task, `over` put over it, read back as any reader reads it. */
export function task(over = {}) {
  const t = folderTaskOf(JSON.stringify({ v: 1, item: ITEM, project: "ops", folder: "/srv/site", by: "ops", at: iso(20 * MIN), title: "Shrink the images on the home page", body: "Every image of the home page, not the logo.", flow: "tidy", uncommitted: true, host: "mini1", run: RUN, change: CHANGE, closed: null, said: SAID, ...over }));
  assert.ok(t, "a stored task reads back");
  return t;
}
const LINES = [["at", "@@ -3,4 +3,4 @@"], ["same", "  <main>"], ["del", '    <img src="img/hero.jpg">'], ["add", '    <img src="img/hero.jpg" loading="lazy">'], ["same", "  </main>"]];
/** The change as its machine shows it. */
export const SEEN = Object.freeze({
  change: {
    item: ITEM, n: 1, digest: D, expected: "e".repeat(64), keeps: { files: 4, paths: ["index.html", "img/hero.jpg", "img/team.jpg", "run.sh"], bytes: 120_000, over: false, added: 3 }, misfits: [], misfitsMore: 0,
    files: [
      { path: "index.html", how: "changed", was: 900, now: 915, added: 1, removed: 1, lines: LINES },
      { path: "img/hero.jpg", how: "changed", was: 4_200_000, now: 610_000, added: 0, removed: 0, lines: [], binary: true },
      { path: "img/old.gif", how: "deleted", was: 80_000, now: null, added: 0, removed: 0, lines: [], binary: true },
      { path: "run.sh", how: "mode", was: 40, now: 40, exec: true, added: 0, removed: 0, lines: [] },
      { path: "data/all.json", how: "changed", was: 9_000_000, now: 9_100_000, added: 0, removed: 0, lines: [], large: true },
    ],
  },
});
const RECORD = { [ITEM]: recordOf(ITEM, "ops", { type: null, runs: [{ runId: RUN.jobId, flow: "tidy", triggerIndex: null, cause: "start", outcome: "completed", reason: "stop", final: true, settledMicros: 410_000, endedAt: TASKS_NOW - 6 * MIN }], spentMicros: 410_000, since: TASKS_NOW - 19 * MIN }) };

/** A run of it at work, as the fleet's reader names one (`admin/test/read-model-pages.test.mjs` holds the two equal). */
export const WORKING = Object.freeze({ jobId: RUN.jobId, kind: "local", target: ITEM, queue: "pi-jobs@mini1", startedAt: TASKS_NOW - 2 * MIN, host: "mini1", project: "ops" });

/** What its worker says of it while it runs: the task's own skill, and no trigger. */
const LIVE = Object.freeze({ target: ITEM, kind: "local", flow: "tidy", backend: "local", provider: "anthropic", model: "claude-sonnet-5-5", maxTurns: 30, project: "ops", host: "mini1", queue: "pi-jobs@mini1" });

/** The page of one such task, for `role`. `own` null is one Valkey no longer has, and `unread` one it did not answer for. */
export async function drawFolderTask(own, { role = "operator", query = "", seen = SEEN, records = RECORD, running = [], waiting = [], parked = [], fleetOver = {}, unread = false, ...more } = {}) {
  const snapshot = await tasksSnapshot({ list: [], running, waiting, parked, folder: own === null ? [] : [{ item: ITEM, task: own }] });
  return drawTask(ITEM, {
    role, query, records, snapshot, ...more,
    fleet: (s) => taskFleet(s, { titles: { [ITEM]: own?.title }, openers: { [ITEM]: "ops" }, live: LIVE, over: fleetOver }),
    folderTasks: { read: async () => (unread ? { unreadable: "ETIMEDOUT" } : { task: own }), change: async () => seen },
  });
}
const closed = (how, more = {}) => task({ change: { ...CHANGE, state: how, by: "ops", stateAt: iso(MIN) }, closed: { how, at: iso(MIN), by: "ops" }, ...more });
const LONG = "packages/a-very-long-folder-name-for-generated-assets/with-another-long-folder-inside-it/and-one-more-for-good-measure/a-file-whose-name-goes-on-and-on-without-a-single-space-in-it.generated.json";
/** Four files of the person's that the Apply wrote over, and three new ones it added. */
export const KEPT = Object.freeze({ id: "fedcba9876543210", files: 4, paths: ["index.html", "img/hero.jpg", "img/team.jpg", "run.sh"], bytes: 4_400_000, added: 3, at: iso(MIN), state: "kept" });
const over = (run, more = {}) => task({ run: { ...RUN, changed: undefined, ...run }, change: null, said: undefined, ...more });

// What pi asks on such a task (issue #1474, the WorkNeedsYou card's battery on ops-16): a To do that asks for a photo (#1475), and a set of questions.
const ASKED_ID = "16".repeat(32);
const ASKED = Object.freeze({ id: ASKED_ID, generation: 1 });
const asking = (over = {}) => task({ v: 3, title: "Find out why the UPS beeps", body: "It is under mini1.", uncommitted: undefined, question: ASKED, said: "The UPS says that its battery is worn out. I wrote that on mini1's page.", change: { ...CHANGE, files: 1, added: 6, removed: 0, bytes: 1_900, was: 1_500, list: [{ path: "machines/mini1.md", how: "changed" }] }, ...over });
export const BATTERY = todoRecord({
  version: 5, id: ASKED_ID, kind: "local", repo: "ops", target: { type: "issue", number: 15 }, flow: "tidy", askedRunId: RUN.jobId, runs: [RUN.jobId],
  todo: { ...todoRecord().todo, report: { reference: "order number", date: "the day they went in", photo: "the label on the new batteries", note: true }, effects: { done: "pi writes the new battery's date and your minutes on mini1's page", cannot: "pi looks for a service that swaps them on site" } },
});
const SET = Object.freeze([
  { key: "which", name: "Which battery", question: "Which battery does the UPS take?", choices: [{ key: "f2", label: "12 V 7 Ah, F2", note: "The label on the old one says so", effect: "Writes that type on mini1's page" }, { key: "f1", label: "12 V 7 Ah, F1", note: "The narrow terminals" }], suggested: "f2" },
  { key: "minutes", name: "Minutes", question: "How many minutes must it hold?" },
]);
const setRow = (over = {}) => ({ ...todoRow(BATTERY), target: ITEM, project: "ops", question: { ...todoRow(BATTERY).question, options: "free-text", cue: "decision", cueWords: "Needs a decision", todo: undefined }, request: { priority: "normal", blocks: 0, choices: 0, details: 0, links: 0, questions: 2 }, ...over });
const setTexts = { [ASKED_ID]: { text: questionSetText(SET), request: { summary: "Two things about the UPS.", questions: SET } } };
/** The page of a task that asks: `row` its parked row, `texts` what an operator's load reads of it, `more` as `drawFolderTask`'s. */
const drawAsking = (own, { row = { ...todoRow(BATTERY), target: ITEM, project: "ops" }, texts = todoTexts(BATTERY, null), over = {}, ...more } = {}) => drawFolderTask(own, { parked: [row], fleetOver: { requestTexts: async () => ({ texts }), todoCheck: async () => ({ ok: true, limitMicros: 1_000_000 }), ...over }, ...more });

export const FOLDER_TASK_DRAW = Object.freeze({
  "task-folder-asks.operator": () => drawAsking(asking(), { row: setRow(), texts: setTexts }),
  "task-folder-asks.viewer": () => drawAsking(asking(), { row: setRow(), texts: setTexts, role: "viewer" }),
  "task-folder-asks-lost.operator": () => drawAsking(asking({ change: null, said: undefined, run: { ...RUN, changed: undefined, unkept: true } }), { row: setRow(), texts: setTexts }),
  "task-folder-todo.operator": () => drawAsking(asking()),
  "task-folder-todo-read-only.operator": () => drawAsking(asking(), { readOnly: true }),
  "task-folder-todo-ordered.operator": () => { const held = { ...BATTERY, hold: ORDERED, expiresAt: ORDERED.until + 30 * 24 * 60 * MIN }; return drawAsking(asking(), { row: { ...todoRow(held), target: ITEM, project: "ops" }, texts: todoTexts(held, null) }); },
  "task-folder-change.operator": () => drawFolderTask(task()),
  "task-folder-change.viewer": () => drawFolderTask(task(), { role: "viewer" }),
  "task-folder-change-read-only.operator": () => drawFolderTask(task(), { readOnly: true }),
  "task-folder-seen.operator": () => drawFolderTask(task(), { query: "change=1" }),
  "task-folder-misfit.operator": () => drawFolderTask(task(), { query: "change=1", seen: { change: { ...SEEN.change, misfits: [{ path: "index.html", why: "changed" }] } } }),
  // Paths with nowhere to break, in every place that names one, and what is not shown, not kept and not at hand, each with its size.
  "task-folder-long.operator": () => drawFolderTask(task({
    change: { ...CHANGE, undone: { at: iso(MIN), why: "changed", path: LONG }, list: [{ path: LONG, how: "changed" }], blocked: [{ path: LONG, why: "link" }, { path: "gen/all.json", why: "too-large" }] },
    left: [{ id: "0123456789abcdef", files: 7, at: iso(MIN), paths: [LONG, `${LONG}.bak`] }],
  }), { query: "change=1", seen: { change: { ...SEEN.change, misfits: [{ path: LONG, why: "changed" }], files: [
    { path: LONG, how: "changed", was: 900, now: 915, added: 1, removed: 1, lines: [["at", "@@ -1 +1 @@"], ["del", "x".repeat(300)], ["add", "y".repeat(300)]] },
    { path: "pages/p14.html", how: "changed", was: 24_000, now: 23_000, added: 0, removed: 0, lines: [], cut: true },
    { path: "gen/all.json", how: "added", was: null, now: 71_000_000, added: 0, removed: 0, lines: [], unkept: true },
    { path: "data/old.csv", how: "deleted", was: 5_000_000, now: null, added: 0, removed: 0, lines: [], large: true },
    { path: "empty.txt", how: "added", was: null, now: 0, added: 0, removed: 0, lines: [] },
  ] } } }),
  "task-folder-unseen.operator": () => drawFolderTask(task(), { query: "change=1", seen: { error: "host-unavailable" } }),
  "task-folder-partial.operator": () => drawFolderTask(task({ run: { ...RUN, outcome: "failed", reason: "timeout" }, change: { ...CHANGE, partial: true }, said: undefined })),
  "task-folder-undone.operator": () => drawFolderTask(task({ change: { ...CHANGE, undone: { at: iso(MIN), why: "changed", path: "index.html" } } })),
  "task-folder-blocked.operator": () => drawFolderTask(task({ change: { ...CHANGE, blocked: [{ path: "current", why: "link" }, { path: ".git/hooks/post-checkout", why: "git" }] } })),
  "task-folder-applying.operator": () => drawFolderTask(task({ change: { ...CHANGE, state: "asked", expected: "e".repeat(64), by: "ops", stateAt: iso(2_000) } })),
  "task-folder-applied.operator": () => drawFolderTask(closed("applied")),
  // What Apply wrote over of the person's own: kept, on its way back, refused, back, and past its days; and what they saved while one failed.
  "task-folder-kept.operator": () => drawFolderTask(closed("applied", { kept: KEPT })),
  "task-folder-kept.viewer": () => drawFolderTask(closed("applied", { kept: KEPT }), { role: "viewer" }),
  // More than a page names, and enough to matter on the machine's disk; and what an Apply that did not go in had copied first.
  "task-folder-kept-large.operator": () => drawFolderTask(closed("applied", { kept: { ...KEPT, files: 40, paths: [LONG, ...Array.from({ length: 11 }, (_, i) => `photos/2026/december/IMG_${4100 + i}.tif`)], bytes: 431 * 1024 ** 2 } })),
  "task-folder-copies.operator": () => drawFolderTask(task({ change: { ...CHANGE, undone: { at: iso(MIN), why: "write-failed", path: "img/hero.jpg" } }, copies: [{ id: "0123456789abcdef", files: 3, bytes: 312 * 1024 ** 2, at: iso(MIN) }] })),
  "task-folder-kept-read-only.operator": () => drawFolderTask(closed("applied", { kept: KEPT }), { readOnly: true }),
  "task-folder-putting.operator": () => drawFolderTask(closed("applied", { kept: { ...KEPT, state: "asked", expected: "e".repeat(64), by: "ops", stateAt: iso(2_000) } })),
  "task-folder-kept-moved.operator": () => drawFolderTask(closed("applied", { kept: { ...KEPT, by: "ops", stateAt: iso(MIN), undone: { at: iso(MIN), why: "changed", path: "index.html" } } })),
  "task-folder-back.operator": () => drawFolderTask(closed("applied", { kept: { ...KEPT, state: "back", by: "ops", stateAt: iso(MIN) } })),
  "task-folder-back.viewer": () => drawFolderTask(closed("applied", { kept: { ...KEPT, state: "back", by: "ops", stateAt: iso(MIN) } }), { role: "viewer" }),
  // A dropped task whose person's files are still kept, one whose machine was lost in the middle of it, and one past the seven days.
  "task-folder-dropped-left.operator": () => drawFolderTask(closed("dropped", { left: [{ id: "0123456789abcdef", files: 2, at: iso(MIN), paths: ["index.html", "img/hero.jpg"] }] })),
  "task-folder-dropped-lost.operator": () => drawFolderTask(task({ change: { ...CHANGE, state: "dropped", by: "ops", stateAt: iso(MIN), undone: { at: iso(5 * MIN), why: "host-lost" } }, closed: { how: "dropped", at: iso(MIN), by: "ops" } })),
  "task-folder-left-gone.operator": () => drawFolderTask({ ...closed("dropped"), left: [{ id: "0123456789abcdef", files: 2, at: iso(8 * 24 * 60 * MIN), paths: ["index.html", "img/hero.jpg"], gone: true }] }),
  "task-folder-back-stays.operator": () => drawFolderTask(closed("applied", { kept: { ...KEPT, state: "back", by: "ops", stateAt: iso(MIN), stays: { files: 2, paths: ["img/small.jpg", "pages/new.html"] } } })),
  "task-folder-kept-over.operator": () => drawFolderTask(closed("applied", { kept: { ...KEPT, files: 1, added: undefined, at: iso(9 * 24 * 60 * MIN), state: "gone" } })),
  "task-folder-left.operator": () => drawFolderTask(task({ change: { ...CHANGE, undone: { at: iso(MIN), why: "write-failed", path: "img/hero.jpg" } }, left: [{ id: "0123456789abcdef", files: 1, at: iso(MIN), paths: ["index.html"] }] })),
  "task-folder-late.operator": () => drawFolderTask(closed("applied", { left: [{ id: "0123456789abcdef", files: 1, at: iso(MIN), paths: ["logs/site.log"], late: true }] })),
  "task-folder-dropped.viewer": () => drawFolderTask(closed("dropped"), { role: "viewer" }),
  "task-folder-unchanged.operator": () => drawFolderTask(over({}, { said: "Which page is the home page: index.html or start.html?" })),
  "task-folder-not-started.operator": () => drawFolderTask(over({ jobId: undefined, queuedAt: undefined, outcome: undefined, reason: undefined, ran: undefined, why: "run-roots" }), { records: {} }),
  "task-folder-failed.viewer": () => drawFolderTask(over({ outcome: "failed", reason: "container-exit" }), { role: "viewer" }),
  "task-folder-asked.operator": () => drawFolderTask(over({ state: "asked", at: iso(4_000), jobId: undefined, queuedAt: undefined, endedAt: undefined, outcome: undefined, reason: undefined, ran: undefined }), { records: {} }),
  "task-folder-working.operator": () => drawFolderTask(over({ state: "queued", endedAt: undefined, outcome: undefined, reason: undefined, ran: undefined }), { records: {}, running: [WORKING] }),
  "task-folder-in-line.operator": () => drawFolderTask(over({ state: "queued", endedAt: undefined, outcome: undefined, reason: undefined, ran: undefined }), { records: {}, waiting: [waitRow({ jobId: RUN.jobId, queue: "pi-jobs@mini1", item: ITEM, project: "ops", kind: "local", state: "waiting", bucket: "slot", queuedAt: TASKS_NOW - MIN })] }),
  "task-folder-gone.operator": () => drawFolderTask(null, { records: {} }),
  "task-folder-unread.operator": () => drawFolderTask(task(), { unread: true }),
});
export const FOLDER_TASK_PANEL_STATES = Object.freeze(Object.keys(FOLDER_TASK_DRAW));
