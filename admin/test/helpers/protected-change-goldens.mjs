import { loadPageData } from "../../src/console/pages.mjs";
import { reachOf } from "@edgehero/pi-dispatch/protected-reach";
import { changeShown } from "../../src/protected-change-view.mjs";
import { parseHunks, rebuild, shownRows } from "../../../worker/src/protected-patch.mjs";
import { drawNeeds, needsFleet } from "./needs-goldens.mjs";
import { TASKS_NOW, tasksSnapshot } from "./task-goldens.mjs";
import { ANSWER_JOB, ASK, ASK_TEXT, PLAN, drawTask, gh, inLine, recordOf, run, taskFleet } from "./task-page-goldens.mjs";

// A change to a protected file on its task and in Needs you (issue #1571, the WorkApproveChangeCalm card): the card's own words and lines, the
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
/** One file of a change with the rows the worker keeps of git's own difference `diff`, which must make `after` out of `before`. */
const file = (path, diff, before, after, [beforeText, afterText]) => {
  const lines = beforeText === "" ? [] : beforeText.split("\n").map((text, i, all) => ({ text, end: i < all.length - 1 })).filter((l, i, all) => l.end || i < all.length - 1 || l.text !== "");
  if (rebuild(lines, parseHunks(diff)) !== afterText) throw new Error(`the difference of ${path} makes another file`);
  const rows = shownRows(diff);
  return { path, before, after, rows, added: rows.filter((r) => r.t === "+").length, removed: rows.filter((r) => r.t === "-").length, reach: reachOf({ path, beforeText, afterText, rows }) };
};
const OLD = "name: test\non: [push]\npermissions: {}\njobs:\n  exports:\n    runs-on: ubuntu-24.04\n    steps:\n      - uses: actions/checkout@v4\n      - run: npm ci\n      - run: npm run test:exports\n";
const FIVE = ["    services:", "      postgres:", "        image: postgres:17.2", "        env: { POSTGRES_HOST_AUTH_METHOD: trust }", "    timeout-minutes: 20"];
const NEW = OLD.replace("ubuntu-24.04\n", `ubuntu-24.04\n${FIVE.join("\n")}\n`);
const DIFF = ["@@ -4,6 +4,11 @@", " jobs:", "   exports:", "     runs-on: ubuntu-24.04", ...FIVE.map((l) => `+${l}`), "     steps:", "       - uses: actions/checkout@v4", "       - run: npm ci", ""].join("\n");
const WORKFLOW = file(".github/workflows/test.yml", DIFF, side(1), side(2), [OLD, NEW]);
const change = (files, over = {}) => ({
  v: 1, step: "ask", kind: "github", repo: "acme/api", target: { type: "issue", number: 183 }, pr: 184, branch: "pi/issue-183", head: CHANGE_HEAD, at: ago(19 * MIN), patch: "diff --git a/.github/workflows/test.yml b/.github/workflows/test.yml\n--- a/.github/workflows/test.yml\n+++ b/.github/workflows/test.yml\n",
  files, added: files.reduce((n, f) => n + f.added, 0), removed: files.reduce((n, f) => n + f.removed, 0), digest: CHANGE_DIGEST, ...over,
});
/** The card's change, as an operator's page reads it out of its record. */
const shown = (value) => changeShown({ change: JSON.stringify(value) });
export const CHANGE = shown(change([WORKFLOW]));

const deployed = "name: ship\non: [push]\njobs:\n  ship:\n    runs-on: ubuntu-24.04\n    permissions:\n      contents: read\n      pull-requests: write\n    steps:\n      - uses: acme-tools/setup@v3\n      - run: ./ship.sh\n        env:\n          KEY: ${{ secrets.DEPLOY_KEY }}\n";
const added = (text) => `@@ -0,0 +1,${text.split("\n").length - 1} @@\n${text.split("\n").slice(0, -1).map((l) => `+${l}\n`).join("")}`;
const HOOK = "#!/bin/sh\nnpm test\n";
/** A new workflow, a rule for reviews with a letter that looks like another and a Windows line end, beside a hidden character that was there, a program a commit starts, and a file taken away: longer than a page draws at once. */
const MANY = shown(change([
  file(".github/workflows/ship.yml", added(deployed), null, side(3), ["", deployed]),
  file("CODEOWNERS", "@@ -1 +1,2 @@\n * @acme/a\u200bll\n+web/ @acme/w\u0435b\r\n", side(4), side(5), ["* @acme/a\u200bll\n", "* @acme/a\u200bll\nweb/ @acme/w\u0435b\r\n"]),
  file(".github/hooks/check", added(HOOK), null, side(7, "100755"), ["", HOOK]),
  file(".pi/old.md", `@@ -1 +0,0 @@\n-${"W".repeat(220)}\n\\ No newline at end of file\n`, side(6), null, ["W".repeat(220), ""]),
]));

export const CHANGE_ROW = Object.freeze({ kind: "github", answered: false, chainCount: 0, pendingScan: { jobId: null }, answering: false, target: "acme/api#183", project: "api", jobId: CHANGE_JOB, parkedAt: ago(19 * MIN), ageMs: 19 * MIN, reason: "awaiting-approval", approval: { requestId: CHANGE_REQUEST, action: "protected-change" }, request: { priority: "normal" } });
const TEXT = "Let CI run the export tests against a real database? They need one beside them. I can't push a workflow file. The rest is on #184.";
export const textsOf = (value) => ({ [CHANGE_REQUEST]: { expiresAt: TASKS_NOW + 72 * 60 * MIN, summary: TEXT, request: { priority: "normal", blocks: [], links: [], details: [] }, change: value } });
const CHECK = { ok: true, limitMicros: 2_000_000 };
export const RECORD = recordOf(CHANGE_ITEM, "api", { runs: [run(CHANGE_JOB, { flow: "fix", reason: "awaiting-approval", settledMicros: 410_000, endedAt: ago(19 * MIN) })], spentMicros: 410_000, pr: { state: "open", number: 184, head: CHANGE_HEAD, movedAt: ago(20 * MIN) }, since: ago(60 * MIN) });
const fleetOf = (value, { check = CHECK, changes = [] } = {}) => (s) => taskFleet(s, { titles: { [CHANGE_ITEM]: "Run the export tests in CI" }, openers: { [CHANGE_ITEM]: "lee" }, texts: textsOf(value), checks: { [CHANGE_JOB]: check }, over: { changesOn: async () => (Array.isArray(changes) ? { changes } : changes) } });
export const drawChange = (value = CHANGE, { row = CHANGE_ROW, check, changes, ...opts } = {}) => drawTask(CHANGE_ITEM, { parked: row === null ? [] : [row], records: { [CHANGE_ITEM]: RECORD }, fleet: fleetOf(value, { check, changes }), ...opts });
/** The data of its task's page as a load for `who` reads it, an operator's own where it says nothing. */
export async function changeData(who) {
  const snapshot = await tasksSnapshot({ parked: [CHANGE_ROW] });
  return loadPageData("task", { item: CHANGE_ITEM }, { fleet: fleetOf(CHANGE, { changes: [applied()] })(snapshot), now: () => TASKS_NOW, deployment: { folder: "pi-dispatch" }, work: { ofItem: async () => ({ record: RECORD }) } }, { role: "operator", readOnly: false, ...who });
}
/** An open question of another run on the change's own task, whose answer starts a run: `first` is what has to be over before it. */
export const BESIDE = Object.freeze({ ...ASK, target: "acme/api#183", jobId: "gh-other", first: undefined, question: { ...ASK.question, mode: "fresh" } });
export const drawBeside = (first, { row = CHANGE_ROW, over = {}, ...opts } = {}) => {
  const texts = { ...textsOf(CHANGE), [ASK.question.id]: ASK_TEXT };
  return drawTask(CHANGE_ITEM, { parked: [...(row === null ? [] : [row]), { ...BESIDE, first }], records: { [CHANGE_ITEM]: RECORD }, fleet: (s) => taskFleet(s, { titles: { [CHANGE_ITEM]: "Run the export tests in CI" }, openers: { [CHANGE_ITEM]: "lee" }, texts, over: { changesOn: async () => ({ changes: row === null ? [applied()] : [] }), ...over } }), ...opts });
};
/** Issue #1734: the change a person declined, with their answer in line, or taken by a worker. */
export const drawDeclined = async ({ taken = false, ...opts } = {}) => {
  const said = { ...PLAN, what: "approval", target: "acme/api#183", said: { decision: "declined", label: null, words: "Not in this pull request", action: "protected-change" } };
  const { snapshot, fleet } = await inLine(null, { ...CHANGE_ROW, answering: ANSWER_JOB });
  const back = taken ? { why: "taken", refusal: "A worker took it.", answer: { what: said.what, by: said.by, at: said.at, target: said.target, said: said.said }, auditSeq: 45 } : { plan: said, auditSeq: 45 };
  return drawTask(CHANGE_ITEM, { snapshot, records: { [CHANGE_ITEM]: RECORD }, fleet: (s) => ({ ...fleet(s), ...fleetOf(CHANGE)(s), answerBackCheck: async () => back }), ...opts });
};
const needs = async ({ role = "operator", readOnly = false } = {}) => {
  const snapshot = await tasksSnapshot({ parked: [CHANGE_ROW] });
  return drawNeeds({ snapshot, role, readOnly, query: "kind=change", fleet: { ...needsFleet(snapshot), requestTexts: async () => ({ texts: textsOf(CHANGE) }) } });
};
/** One change as the ledger names it for its task: a commit, its files and who, and no line. */
export const applied = (over = {}) => ({ kind: "github", repo: "acme/api", branch: "pi/issue-183", requestId: CHANGE_REQUEST, runId: CHANGE_JOB, pr: 184, head: CHANGE_HEAD, commit: CHANGE_COMMIT, by: "ops", at: ago(2 * MIN), state: "applied", added: 5, removed: 0, paths: [".github/workflows/test.yml"], ...over });

/** What the planners answer for the two steps on it (`protected-change-jobs.mjs`). */
export const CHANGE_PLAN = Object.freeze({ kind: "change-approve", requestId: CHANGE_REQUEST, digest: CHANGE_DIGEST, jobId: CHANGE_JOB, forge: "github", repo: "acme/api", pr: 184, head: CHANGE_HEAD, added: CHANGE.added, removed: 0, paths: [".github/workflows/test.yml"], modes: [], queue: "pi-jobs", nonce: "0123456789abcdef01234567" });
export const TAKE_BACK_PLAN = Object.freeze({ kind: "change-take-back", requestId: CHANGE_REQUEST, commit: CHANGE_COMMIT, forge: "github", repo: "acme/api", branch: "pi/issue-183", pr: 184, jobId: CHANGE_JOB, by: "ops", added: CHANGE.added, removed: 0, paths: [".github/workflows/test.yml"], queue: "pi-jobs", nonce: "0123456789abcdef01234567" });

export const CHANGE_DRAW = Object.freeze({
  "task-change.operator": () => drawChange(),
  "task-change.viewer": () => drawChange(CHANGE, { role: "viewer" }),
  "task-change-read-only.operator": () => drawChange(CHANGE, { readOnly: true }),
  "task-change-long.operator": () => drawChange(MANY),
  "task-change-all.operator": () => drawChange(MANY, { query: "lines=all" }),
  "task-change-moved.operator": () => drawChange({ ...CHANGE, last: { word: "moved", at: ago(MIN) } }),
  "task-change-identity.operator": () => drawChange(shown(change([WORKFLOW], { last: { word: "identity", at: ago(MIN) } }))),
  "task-change-workflows.operator": () => drawChange(shown(change([WORKFLOW], { last: { word: "no-workflows", at: ago(MIN) } }))),
  "task-change-unread.operator": () => drawChange({ ...CHANGE, last: { word: "unread", at: ago(MIN) } }, { changes: [applied({ state: "applying", last: { word: "unread", at: ago(MIN) } })] }),
  "task-change-stuck.operator": () => drawChange(CHANGE, { row: null, changes: [applied({ last: { word: "unreached", at: ago(MIN) }, undo: { by: "sam", at: ago(9 * MIN), commit: "9a3".padEnd(40, "1") } })] }),
  "task-change-done.operator": () => drawChange(CHANGE, { row: null, changes: [applied()] }),
  "task-change-applying.operator": () => drawChange(CHANGE, { row: null, changes: [applied({ state: "applying", commit: undefined })], beside: { doneAsks: { of: async () => null, ready: async () => true } } }),
  "task-change-done.viewer": () => drawChange(CHANGE, { row: null, changes: [applied()], role: "viewer" }),
  "task-change-declined.operator": () => drawDeclined(),
  "task-change-over.operator": () => drawChange(CHANGE, { row: null, changes: [applied({ last: { word: "dropped", at: ago(MIN) } })] }),
  "task-change-first.operator": () => drawBeside({ change: true, state: "waits" }),
  "task-change-first.viewer": () => drawBeside({ change: true, state: "waits" }, { role: "viewer" }),
  "task-change-checks.operator": () => drawBeside({ change: true, state: "checks" }, { row: null }),
  "task-change-back.operator": () => drawChange(CHANGE, { row: null, changes: [applied({ state: "applying" }), applied({ requestId: "f".repeat(64), state: "taken-back", undo: { by: "sam", at: ago(MIN), commit: "9a3".padEnd(40, "1") } })] }),
  "needs-change.operator": () => needs(),
  "needs-change.viewer": () => needs({ role: "viewer" }),
  "needs-change-read-only.operator": () => needs({ readOnly: true }),
});
export const CHANGE_PANEL_STATES = Object.freeze(Object.keys(CHANGE_DRAW));
