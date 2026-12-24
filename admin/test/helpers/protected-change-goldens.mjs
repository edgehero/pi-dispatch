import { loadPageData } from "../../src/console/pages.mjs";
import { reachOf } from "@edgehero/pi-dispatch/protected-reach";
import { changeShown } from "../../src/protected-change-view.mjs";
import { drawNeeds, needsFleet } from "./needs-goldens.mjs";
import { TASKS_NOW, tasksSnapshot } from "./task-goldens.mjs";
import { drawTask, gh, recordOf, run, taskFleet } from "./task-page-goldens.mjs";

// A change to a protected file on its task and in Needs you (issue #1571, the WorkApproveChange card): the card's own words and lines, the
// ones that take, a branch that moved, an identity that cannot push it, a long one, and what stands on the branch after an approval.

const MIN = 60_000;
const ago = (ms) => TASKS_NOW - ms;
export const CHANGE_ITEM = gh("api", 183);
export const CHANGE_JOB = "gh-b7d2";
export const CHANGE_REQUEST = "e".repeat(64);
export const CHANGE_DIGEST = "d1".repeat(32);
export const CHANGE_HEAD = "4be1c07".padEnd(40, "0");
export const CHANGE_COMMIT = "7c2e9b4".padEnd(40, "0");
const side = (n, mode = "100644") => ({ blob: String(n).repeat(40), mode });
const rowsOf = (text) => text.split("\n").map((l) => ({ t: l[0], text: l.slice(1) }));
const OLD = "name: test\non: [push]\njobs:\n  exports:\n    runs-on: ubuntu-24.04\n    steps:\n      - uses: actions/checkout@v4\n      - run: npm ci\n      - run: npm run test:exports\n";
const ROWS = Object.freeze([{ t: "@", text: "Lines 4 to 9", from: 4 }, ...rowsOf([
  "   exports:", "     runs-on: ubuntu-24.04", "+    services:", "+      postgres:", "+        image: postgres:17.2", "+    timeout-minutes: 20", "     steps:", "       - uses: actions/checkout@v4", "       - run: npm ci",
  "       - run: npm run test:exports", "+        env:"].join("\n"))]);
const NEW = OLD.replace("ubuntu-24.04\n", "ubuntu-24.04\n    services:\n      postgres:\n        image: postgres:17.2\n    timeout-minutes: 20\n").concat("        env:\n          DATABASE_URL: postgres://postgres@localhost:5432/postgres\n");
const file = (path, rows, before, after, texts) => ({
  path, before, after, rows, added: rows.filter((r) => r.t === "+").length, removed: rows.filter((r) => r.t === "-").length,
  reach: reachOf({ path, beforeText: texts[0], afterText: texts[1], rows }),
});
const WORKFLOW = file(".github/workflows/test.yml", ROWS, side(1), side(2), [OLD, NEW]);
const change = (files, over = {}) => ({
  v: 1, step: "ask", kind: "github", repo: "acme/api", target: { type: "issue", number: 183 }, pr: 184, branch: "pi/issue-183", head: CHANGE_HEAD, at: ago(19 * MIN), patch: "diff --git a/.github/workflows/test.yml b/.github/workflows/test.yml\n--- a/.github/workflows/test.yml\n+++ b/.github/workflows/test.yml\n",
  files, added: files.reduce((n, f) => n + f.added, 0), removed: files.reduce((n, f) => n + f.removed, 0), digest: CHANGE_DIGEST, ...over,
});
/** The card's change, as an operator's page reads it out of its record. */
const shown = (value) => changeShown({ change: JSON.stringify(value) });
export const CHANGE = shown(change([WORKFLOW]));

const deployed = "name: ship\non: [push]\njobs:\n  ship:\n    runs-on: ubuntu-24.04\n    permissions:\n      contents: read\n      pull-requests: write\n    steps:\n      - uses: acme-tools/setup@v3\n      - run: ./ship.sh\n        env:\n          KEY: ${{ secrets.DEPLOY_KEY }}\n";
const added = (text) => [{ t: "@", text: `Lines 1 to ${text.split("\n").length - 1}`, from: 1 }, ...text.split("\n").slice(0, -1).map((l) => ({ t: "+", text: l }))];
/** A new workflow, a rule for reviews with a hidden character and a Windows line end, and a file taken away: longer than a page draws at once. */
const MANY = shown(change([
  file(".github/workflows/ship.yml", added(deployed), null, side(3), ["", deployed]),
  file("CODEOWNERS", [{ t: "@", text: "Lines 1 to 2", from: 1 }, { t: " ", text: "* @acme/all" }, { t: "+", text: "web/ @acme/we<U+200B>b", cr: true }], side(4), side(5), ["* @acme/all\n", "* @acme/all\nweb/ @acme/we\u200bb\r\n"]),
  file(".pi/old.md", [{ t: "@", text: "Line 1", from: 1 }, { t: "-", text: "W".repeat(220), open: true }], side(6), null, ["W".repeat(220), ""]),
]));

export const CHANGE_ROW = Object.freeze({ kind: "github", answered: false, chainCount: 0, pendingScan: { jobId: null }, answering: false, target: "acme/api#183", project: "api", jobId: CHANGE_JOB, parkedAt: ago(19 * MIN), ageMs: 19 * MIN, reason: "awaiting-approval", approval: { requestId: CHANGE_REQUEST, action: "protected-change" }, request: { priority: "normal" } });
const TEXT = "Let CI run the export tests against a real database? They need one beside them. I can't push a workflow file. The rest is on #184.";
const textsOf = (value) => ({ [CHANGE_REQUEST]: { expiresAt: TASKS_NOW + 72 * 60 * MIN, summary: TEXT, request: { priority: "normal", blocks: [], links: [], details: [] }, change: value } });
const CHECK = { ok: true, limitMicros: 2_000_000 };
const RECORD = recordOf(CHANGE_ITEM, "api", { runs: [run(CHANGE_JOB, { flow: "fix", reason: "awaiting-approval", settledMicros: 410_000, endedAt: ago(19 * MIN) })], spentMicros: 410_000, pr: { state: "open", number: 184, head: CHANGE_HEAD, movedAt: ago(20 * MIN) }, since: ago(60 * MIN) });
const fleetOf = (value, { check = CHECK, changes = [] } = {}) => (s) => taskFleet(s, { titles: { [CHANGE_ITEM]: "Run the export tests in CI" }, openers: { [CHANGE_ITEM]: "lee" }, texts: textsOf(value), checks: { [CHANGE_JOB]: check }, over: { changesOn: async () => (Array.isArray(changes) ? { changes } : changes) } });
export const drawChange = (value = CHANGE, { row = CHANGE_ROW, check, changes, ...opts } = {}) => drawTask(CHANGE_ITEM, { parked: row === null ? [] : [row], records: { [CHANGE_ITEM]: RECORD }, fleet: fleetOf(value, { check, changes }), ...opts });
/** The data of its task's page as a load for `who` reads it, an operator's own where it says nothing. */
export async function changeData(who) {
  const snapshot = await tasksSnapshot({ parked: [CHANGE_ROW] });
  return loadPageData("task", { item: CHANGE_ITEM }, { fleet: fleetOf(CHANGE, { changes: [applied()] })(snapshot), now: () => TASKS_NOW, deployment: { folder: "pi-dispatch" }, work: { ofItem: async () => ({ record: RECORD }) } }, { role: "operator", readOnly: false, ...who });
}
const needs = async ({ role = "operator", readOnly = false } = {}) => {
  const snapshot = await tasksSnapshot({ parked: [CHANGE_ROW] });
  return drawNeeds({ snapshot, role, readOnly, query: "kind=change", fleet: { ...needsFleet(snapshot), requestTexts: async () => ({ texts: textsOf(CHANGE) }) } });
};
/** One change as the ledger names it for its task: a commit, its files and who, and no line. */
export const applied = (over = {}) => ({ kind: "github", repo: "acme/api", branch: "pi/issue-183", requestId: CHANGE_REQUEST, runId: CHANGE_JOB, pr: 184, head: CHANGE_HEAD, commit: CHANGE_COMMIT, by: "ops", at: ago(2 * MIN), state: "applied", added: 5, removed: 0, paths: [".github/workflows/test.yml"], ...over });

/** What the planners answer for the two steps on it (`protected-change-jobs.mjs`). */
export const CHANGE_PLAN = Object.freeze({ kind: "change-approve", requestId: CHANGE_REQUEST, digest: CHANGE_DIGEST, jobId: CHANGE_JOB, forge: "github", repo: "acme/api", pr: 184, head: CHANGE_HEAD, added: CHANGE.added, removed: 0, paths: [".github/workflows/test.yml"], queue: "pi-jobs", nonce: "0123456789abcdef01234567" });
export const TAKE_BACK_PLAN = Object.freeze({ kind: "change-take-back", requestId: CHANGE_REQUEST, commit: CHANGE_COMMIT, forge: "github", repo: "acme/api", branch: "pi/issue-183", pr: 184, jobId: CHANGE_JOB, by: "ops", added: CHANGE.added, removed: 0, paths: [".github/workflows/test.yml"], queue: "pi-jobs", nonce: "0123456789abcdef01234567" });

export const CHANGE_DRAW = Object.freeze({
  "task-change.operator": () => drawChange(),
  "task-change.viewer": () => drawChange(CHANGE, { role: "viewer" }),
  "task-change-read-only.operator": () => drawChange(CHANGE, { readOnly: true }),
  "task-change-long.operator": () => drawChange(MANY),
  "task-change-all.operator": () => drawChange(MANY, { query: "lines=all" }),
  "task-change-moved.operator": () => drawChange({ ...CHANGE, last: { word: "moved", at: ago(MIN) } }),
  "task-change-identity.operator": () => drawChange(shown(change([WORKFLOW], { last: { word: "identity", at: ago(MIN) } }))),
  "task-change-done.operator": () => drawChange(CHANGE, { row: null, changes: [applied()] }),
  "task-change-back.operator": () => drawChange(CHANGE, { row: null, changes: [applied({ state: "applying" }), applied({ requestId: "f".repeat(64), state: "taken-back", undo: { by: "sam", at: ago(MIN), commit: "9a3".padEnd(40, "1") } })] }),
  "needs-change.operator": () => needs(),
  "needs-change.viewer": () => needs({ role: "viewer" }),
  "needs-change-read-only.operator": () => needs({ readOnly: true }),
});
export const CHANGE_PANEL_STATES = Object.freeze(Object.keys(CHANGE_DRAW));
