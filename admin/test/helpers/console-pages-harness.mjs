import { agentTrial } from "./agent-trial.mjs";
import { WATCH_FILE, watchStoreFixture } from "./watch-fixture.mjs";
import { cannedOutcomes, LEARNED, weekGot } from "./outcome-goldens.mjs";
import { dispatchersFixture, WORKFLOW_ID } from "./dispatcher-fixture.mjs";
import { readFileFormEntries } from "../../src/file-form-fields.mjs";
import { readStaged, readTriggersDocument, readUpdates } from "../../src/updates-view.mjs";
import { parseSandboxOpenUrl } from "@edgehero/pi-dispatch/opener-protocol";
import { KEPT_WHOLE } from "./kept-goldens.mjs";
import { ZERO_TOUCH_PROJECTS, zeroTouchFixture } from "./zero-touch-goldens.mjs";
import { DEVICES_FIXTURE } from "./devices-fixture.mjs";
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { appendFileSync, mkdirSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import { hostname } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { tempDir } from "./temp-dir.mjs";
import { bound, fleetChanges, upgradeRead, upgradeRecord, valkeyAt } from "./fleet-change-fixture.mjs";
import { chatService } from "./chat-goldens.mjs";
import { starterGalleryView } from "../../src/starter-apply.mjs";
import { builtinStarters } from "@edgehero/pi-dispatch/starter-format";
import { projectsRead, readTaskTriggers, taskPlaces } from "../../src/new-task-view.mjs";

/**
 * The render behind `console-pages.test.mjs` (issue #641; moved here in issue #737 so later files can share it): the
 * canned deployment seeded through the project's own writers, every screen read and rendered for both roles at the
 * fixture's frozen instant (and once more for the operator on a read-only console), and the properties every rendered
 * page must hold (`assertClean`, `assertPanelsMatch`).
 *
 * HOW IT RUNS. The render happens in a CHILD process (this module, run with `CONSOLE_PAGES_CHILD` set), for
 * render-images' reasons: the readers take the clock from `Date` (the day's budget keys, a held job's age, a scheduler's
 * next fire), so `Date` is frozen at the fixture's `NOW` before any project module loads, and the environment is
 * emptied so no deployment pointer or key of this machine is read. The child writes its pages to a JSON file the parent
 * reads.
 *
 * Only the queue's live state is canned (`cannedQueues`, render-images' own): counts, workers, the active jobs and the
 * failed one, which only a running fleet produces. The pricing façade is the real one with its `piAiVersion` pinned to
 * the version the fixture's records carry, so a pi bump does not rewrite the spend footer.
 *
 * THE JOBS IN LINE (issue #737) are real: `WAITING_SEEDS`, added to the shared queue with BullMQ's own `add` and handed
 * to a real BullMQ Worker whose processor is the worker's own deferral (`defer-write.mjs` `makeDeferTo`): each job is
 * deferred with its reason (`deferTo`, which writes the record and moves the job to the delayed set) or fails once and
 * is retried on its backoff (`noteRetry`, then a throw), exactly as the processor does. So the overview's In line,
 * timeline and Waitlists read records and delayed jobs the shipped worker writes, through the real `readWaiting`. The
 * shared queue's waiting, delayed and paused counts are then read from it, so its counts agree with what waits. The
 * held job the fixture seeds (`gh-77c1`, held on `run.waitFor`) is one of them, deferred until its hold's instant.
 *
 * VALKEY: `VALKEY_TEST_URL`, database 8. Not render-images' 7: without a server binary on PATH that test seeds
 * database 7 of the same server, and the two files run concurrently. The database must be empty and is emptied again
 * when done. Without `VALKEY_TEST_URL` the render tests are skipped.
 *
 * THE PAGES THAT ARE NOT SCREENS (issue #737) are listed here too, in `STATIC_SHOTS`, and drawn in this process
 * with no deployment at all (`renderStatic`): the sign-in pages and the error pages, goldens beside the screens' in
 * `fixtures/console/`. The states of a page no deployment reaches (a preview open, a live note, a sign-in notice) are
 * `helpers/panel-goldens.mjs`'s, under `fixtures/console/panels/`.
 */

const SELF = fileURLToPath(import.meta.url);
// The frame's panels (`shell.mjs` `SHELL_PANEL_IDS`), for the parent's panel check. Imported in the parent alone: the
// child runs this file too, and there no project module may load before its clock is frozen.
const { SHELL_PANEL_IDS } = process.env.CONSOLE_PAGES_CHILD ? { SHELL_PANEL_IDS: [] } : await import("../../src/console/shell.mjs");
export const FIXTURES = fileURLToPath(new URL("../fixtures/console/", import.meta.url));
const BASE = process.env.VALKEY_TEST_URL;
const URL_8 = BASE ? `${BASE.replace(/\/\d*$/, "")}/8` : null;
export const skip = URL_8 === null ? "needs VALKEY_TEST_URL" : false;
const run = promisify(execFile);

/** The screens and the query each is rendered with. */
export const SHOTS = Object.freeze([
  ["setup", "setup", ""],
  ["setup-talk", "setup-talk", ""],
  ["models", "models", ""],
  // Issue #1361: what is changed there, over a deployment with no file of checks yet.
  ["models-edit", "models-edit", ""],
  // Issue #1683: the page before it, whole; the form of a new shared pool, over a deployment that has none.
  ["models-all", "models-all", ""],
  ["model-pool", "model-pool", "new=1"],
  ["overview", "overview", ""],
  // Issue #1356: the run timeline, a page of its own; and by machine over its widest window, its other grouping, through
  // its query (issue #737, the overview's until #1356).
  ["timeline", "timeline", ""],
  ["timeline-host", "timeline", "rows=host&zoom=24h"],
  // Issue #1356: the overview's machinery, held on the System page.
  ["system", "system", ""],
  ["runs", "runs", ""],
  ["sandboxes", "sandboxes", ""],
  // Issue #1308: what the runs delivered, over canned runs that were followed (`outcome-goldens.mjs`).
  ["outcomes", "outcomes", ""],
  // Issue #1416: what the proxies refused and the lists, over the card's own rows (`network-goldens.mjs`).
  ["network", "network", ""],
  ["zero-touch", "zero-touch", "days=30"],
  ["runs-filtered", "runs", "project=web&outcome=completed"],
  // Issue #737: the runs that did not complete, and a search by a job id (the parked run's), its row found by its id.
  ["runs-problems", "runs", "problems=1"],
  ["runs-search", "runs", "q=gh-2f6a"],
  // Issue #1271: every page and file the hosts kept, over a canned answer of three (`KEPT_SHOT`).
  ["kept-pages", "kept-pages", ""],
  ["run", "run", "id=gh-2f6a"],
  // Issue #644: a running job's detail (no record yet), with a progress snapshot that declared phases and left a note.
  ["run-live", "run", "id=gh-b3d7"],
  // Issue #1357: the Tasks board over the fixture's work records and its own waiting, running and parked jobs, and as a list
  // with the parked question's task open beside it.
  ["tasks", "tasks", ""],
  ["tasks-open", "tasks", "view=list&open=github%3Aacme%2Fapi%23131"],
  // And that task's own page, with its question in full.
  ["task", "task", "item=github%3Aacme%2Fapi%23131"],
  // Issue #1358: New task over the same board, its places from the fixture's own projects and triggers files.
  ["task-new", "task-new", ""],
  ["parked", "parked", ""],
  // Issue #1580: the page of a fault that is not kept any more; `fault-page.test.mjs` draws one in each of its states.
  ["fault", "fault", "id=0123456789abcdef"],
  ["answer-rules", "answer-rules", ""],
  ["insights", "insights", "range=7d"],
  // The what-if (the insights move to the console): a priced model over the fixture's ledgered fix runs, at the scan's
  // own ceiling, with the canned pricing below so a pi bump moves no byte of it.
  ["insights-whatif", "insights-breakdown", "whatif=acme%2Fmodel-1&flow=fix"],
  ["insights-budget-split", "insights-budget-split", "range=7d"],
  ["insights-capacity", "insights-capacity", "range=24h"],
  ["insights-breakdown", "insights-breakdown", "range=7d"],
  ["fleet", "fleet", ""],
  ["host", "host", "name=build3"],
  // Issue #1715: its disk, a page of its own.
  ["host-disk", "host-disk", "name=build3"],
  // Issue #1361: a machine's Settings, an operator's alone.
  ["host-settings", "host-settings", "name=build3"],
  // Issue #1361: the pages that change the fleet itself, an operator's alone.
  ["host-retire", "host-retire", "name=build3"],
  ["host-add", "host-add", "name=build4"],
  ["upgrade", "upgrade", ""],
  // Issue #1361: Fleet's Jobs and Venues tabs.
  ["jobs", "jobs", ""],
  ["venues", "venues", "name=podman"],
  // Issue #1394: Fleet's Locks tab, over canned locks (`LOCKS_SHOT`).
  ["locks", "locks", ""],
  // Issue #1136: the Residents tab of Fleet and a resident's page, over the fixture's two residents.
  ["residents", "residents", ""],
  ["resident", "resident", "name=triage"],
  // Issue #1359: its other tabs, Messages and History, and its Edit.
  ["resident-messages", "resident-messages", "name=triage"],
  ["resident-history", "resident-history", "name=triage"],
  ["resident-edit", "resident-edit", "name=triage"],
  // Issue #1359: New always-on automation, the WorkResidentEditCalm card's way to add one from nothing.
  ["resident-new", "resident-new", ""],
  // Issue #1192: a run's kept HTML report inside the console, its scripts on (the fixture keeps no file, so the shot's
  // manifest is canned: `ARTIFACT_SHOT`).
  ["artifact", "artifact", "id=gh-2f6a&name=report.html"],
  // Issue #1191: the fleet chat's page over a canned chat service (`CHAT_SHOT`): the WorkAssistantCalm card's conversation.
  ["chat", "chat", "conv=c4f21a9e0d3b7c6e5a10"],
  // Issue #1193: the StarterGallery card, with one starter applied, and the StarterApply card for dev-team.
  ["starters", "starters", ""],
  ["starter", "starter", "name=dev-team"],
  ["trigger-check", "trigger-check", ""],
  // Issue #1359: Automations > Map over the fixture's triggers file (the WorkFlowsMapCalm card), its list, and a rule selected.
  ["automation-map", "automation-map", ""],
  ["automation-map-list", "automation-map", "view=list"],
  ["automation-map-selected", "automation-map", "select=0"],
  ["trigger", "trigger", "index=2"],
  // Issue #1359: the automation's other tabs (the WorkAutomation card's).
  ["trigger-tasks", "trigger-tasks", "index=2"],
  ["trigger-edit", "trigger-edit", "index=2"],
  ["trigger-merging", "trigger-merging", "index=2"],
  ["trigger-history", "trigger-history", "index=2"],
  ["trigger-add", "trigger-add", ""],
  ["config", "config", ""],
  // Issue #1722: Defaults for every job (the WorkDefaultsCalm card).
  ["settings-defaults", "settings-defaults", ""],
  ["secrets", "secrets", ""],
  ["connections", "connections", ""],
  // Issue #1717: what Connections has a page of its own for.
  ["connections-subscriptions", "connections-subscriptions", ""],
  ["connections-sign-in", "connections-sign-in", ""],
  ["connections-mcp", "connections-mcp", ""],
  // Issue #1362: the three pages of Settings that are new in its one frame.
  ["settings-notifications", "settings-notifications", ""],
  ["settings-integrations", "settings-integrations", ""],
  ["settings-credentials", "settings-credentials", ""],
  ["settings-backup", "settings-backup", ""],
  ["updates", "updates", ""],
  ["devices", "devices", ""],
  ["project", "project", "id=billing"],
  ["project-council", "project-council", "id=billing"],
  ["project-answers", "project-answers", "id=billing"],
  ["project-health", "project-health", "id=billing"],
  ["project-money", "project-money", "id=billing"],
  ["project-kinds", "project-kinds", "id=billing"],
  ["project-secrets", "project-secrets", "id=billing"],
  ["project-repositories", "project-repositories", "id=billing"],
  // Issue #1259: the Projects section (every project; billing's Overview and its runs) and Automation's All.
  ["projects", "projects", ""],
  // Issue #1708: New project, a page of its own.
  ["project-new", "project-new", ""],
  // Issue #1254: every project's roadmap on one timeline (billing's, the one seeded), with the central list seeded
  // (`seedLists`) as a header row of its own.
  ["projects-timeline", "projects-timeline", ""],
  // Central lists: every list, and the first drawn whole, through the worker's own store (`seedLists`).
  ["projects-lists", "projects-lists", ""],
  ["project-home", "project-home", "id=billing"],
  ["project-runs", "project-runs", "id=billing"],
  // Issue #1254: billing's roadmap (its lanes, a pin, its requests, a failed mirror, a closed item), one repository of it,
  // and api's, which has none.
  ["project-roadmap", "project-roadmap", "id=billing"],
  ["project-roadmap-repo", "project-roadmap", "id=billing&repo=gitlab%3Aacme%2Fbilling-ui"],
  ["project-roadmap-none", "project-roadmap", "id=api"],
  // The same roadmap as a timeline: its forecasts and what each waits on, with the table beside the chart.
  ["project-roadmap-timeline", "project-roadmap", "id=billing&view=timeline"],
  // Issue #1363: one item of billing's roadmap, its own page (the WorkRoadmapItemCalm card): #44, which the flow added to Next,
  // alice moved to Later and a job put into Now, so its history has three rows; no portfolio snapshot has measured billing.
  ["project-roadmap-item", "project-roadmap-item", "id=billing&item=github%3Aacme%2Fbilling%2344"],
  // Issue #1363: billing's newest update, from the same store: its changes, its requests, its checks and the failed mirror.
  ["project-roadmap-update", "project-roadmap-update", "id=billing"],
  // Issue #1355: web's skills as the workers keep them (`seedSkills`).
  ["project-skills", "project-skills", "id=web"],
  // Issue #1317: what a project knows; the fixture's knowledge is not read, which the page says.
  ["project-knowledge", "project-knowledge", "id=web"],
  // Issue #1668: how a project's parts move; the fixture's web has none.
  ["project-progress", "project-progress", "id=web"],
  ["project-main", "project-main", "id=web"],
  // Issue #1674: the goals over time, and one goal, over their own sample.
  ["goals", "goals", ""],
  ["goal", "goal", "id=g000000000003"],
  ["project-views", "project-views", "id=web"],
  // Issue #1240: a project's latest councils; one council is drawn over the panel goldens (council-goldens.mjs).
  ["council", "council", "id=web"],
  // Issue #1359: the Automations list (the WorkAutomations card), and narrowed to one kind, as its old Triggers address leads.
  ["automation", "automation", ""],
  ["automation-forge", "automation", "kind=forge"],
  ["watch", "watch", "rule=shop-5xx"],
  ["watch-board", "watch-board", "rule=shop-5xx&finding=finding-1"],
  // One dispatcher in shadow, and one in steps with a workflow chosen; every one of them stands on Watch (issue #1711).
  ["dispatchers", "dispatchers", "id=infra-dispatch"],
  ["dispatcher-workflow", "dispatchers", `id=release-watch&wf=${WORKFLOW_ID}`],
  ["audit", "audit", ""],
]);
export const ROLES = Object.freeze(["viewer", "operator"]);

/**
 * The pages that are not screens (issue #737), each a golden of its own beside the screens': the two sign-in pages
 * and the error pages, `<shot>.<role>`, the role `anonymous` where nobody is signed in (the sign-in pages, and the 421,
 * 503 and 500 pages, which never draw a session). A closed list, so every page the server can answer is held to the
 * page rules, a golden and the width check (which requires the two sign-in goldens by name). Drawn by the real modules
 * with no deployment at all (`renderStatic`), so `console-static-pages.test.mjs` needs no Valkey.
 */
export const STATIC_SHOTS = Object.freeze(["login.anonymous", "login-code.anonymous", "error-404.operator", "error-404.viewer", "error-400.operator", "error-403.viewer", "error-421.anonymous", "error-503.anonymous"]);

/** The people the static shots are drawn for: the screens' own (`renderInChild` signs them in by these names). */
const STATIC_SESSIONS = Object.freeze({ operator: Object.freeze({ name: "ops", role: "operator" }), viewer: Object.freeze({ name: "watcher", role: "viewer" }) });

/**
 * Every `STATIC_SHOTS` page, `{ [shot]: { status, html } }`, drawn as `server.mjs` draws it: the sign-in page with the
 * limits and the listen word a console started with no settings has (`consoleConfig`'s defaults, read the way
 * `getLogin` reads them: 60 idle minutes, 12 hours, a loopback TCP listener), the one-time link page in its first
 * state, and each error page through `errorPage` with the kind, status and session `sendFailure` gives it. A kind says
 * its own catalog sentence, so only the 400 is handed one: the page parser's refusal of a query it refuses. The 421
 * asks for the WorkSignIn card's sample host and port (`myhost.lan`, 7788; the page prints the request's, whatever they
 * are). The project modules are imported here, never at the top of this file, which the child also runs: there they
 * must load after its clock is frozen.
 */
/**
 * Issue #1254: billing's roadmap, through the worker's own store (a kept update with a change of each kind, a pin, the
 * requests it left, the forge mirror that failed, and the facts of its last read, which miss one item: closed), an item
 * that waits for the owner, and what the last read found done in the last 14 days (one done, one merged, one not planned).
 */
/** Issue #1291: a repository whose owner and name are 31 characters, and an item of it (`seedRoadmap`). */
const LONG_MEMBER = "github:northwind-platform/checkout-api";
const LONG_REF = `${LONG_MEMBER}#1589`;
async function seedRoadmap(redis, logsDir, NOW_MS) {
  const { makeRoadmapAudit, makeRoadmapStore } = await import("../../../worker/src/roadmap-store.mjs");
  const store = makeRoadmapStore({ redis, audit: makeRoadmapAudit({ logsDir }), host: "build3" });
  const gh = (n) => `github:acme/billing#${n}`;
  const gl = (n) => `gitlab:acme/billing-ui#${n}`;
  const at = (minutes) => NOW_MS - minutes * 60_000;
  const first = { version: 1, project: "billing", lanes: { now: [gh(41)], next: [gh(38), gl(7), gh(44)], later: [gh(52), "gitlab:acme/billing-ui!12"], notPlanned: [{ ref: gh(19), why: "superseded by the invoice rewrite" }] }, why: { [gh(41)]: "invoices fail to post for EU customers", [gh(38)]: "the tax table the rewrite reads", [gl(7)]: "the checkout form the release waits on" }, forecast: { [gh(41)]: { start: "2026-10-07", days: 3 }, [gh(38)]: { start: "2026-10-09", days: 5 }, [gl(7)]: { start: "2026-10-12", days: 4 } }, dependsOn: { [gl(7)]: [gh(38)] } };
  const kept = await store.write("billing", { roadmap: first, expectedId: null, writer: { kind: "roadmap-job", jobId: "local-3c9e1d" }, row: { outcome: "applied", applied: 2, clamped: 0, requests: 2, changes: [{ ref: gh(44), from: null, to: "next", kind: "next-later", outcome: "applied" }, { ref: gh(52), from: "next", to: "later", kind: "next-later", outcome: "applied" }, { ref: gl(7), from: "next", to: "now", kind: "into-now", outcome: "request" }] }, now: at(90) });
  const moved = { ...first, lanes: { ...first.lanes, next: [gh(38), gl(7)], later: [gh(44), gh(52), "gitlab:acme/billing-ui!12"] } };
  await store.write("billing", { roadmap: moved, expectedId: kept.id, writer: { kind: "person", by: "alice" }, row: { outcome: "applied", kind: "person-move", ref: gh(44), from: "next", to: "later" }, now: at(30) });
  await store.pin("billing", gh(38), "next", { by: "alice", now: at(29) });
  // Issue #1254, edits by jobs: a job of the project put an item into Now; the page marks it, and drive passes it over.
  // #41 came into Now by a person's applied request, as the judge requires (the seed writes it in the flow's update).
  const { roadmapKeys } = await import("../../../worker/src/roadmap-store.mjs");
  await redis.hset(roadmapKeys("billing").placed, gh(41), "person");
  // The owner's ask of 7 Dec: the flow's update says merge request !12 waits for the owner's review, so the Timeline
  // draws it parked from that day. Issue #1291: an item of a repository with a long owner and name (31 characters),
  // which left the project's members after the last read, so it is drawn whole: it wraps inside its lane, and what !12
  // depends on names it.
  const placed = { ...moved, lanes: { ...moved.lanes, now: [gh(41), gh(44)], later: [gh(52), LONG_REF, "gitlab:acme/billing-ui!12"] }, dependsOn: { ...moved.dependsOn, "gitlab:acme/billing-ui!12": [LONG_REF] }, waitsFor: { "gitlab:acme/billing-ui!12": { who: "owner", since: "2026-10-05", why: "it waits for the owner's review" } } };
  const current = await store.current("billing");
  await store.write("billing", { roadmap: placed, expectedId: current.id, writer: { kind: "job", jobId: "gh-5d1a2b" }, row: { outcome: "applied", edit: true, applied: 1, clamped: false, requests: 0, changes: [{ ref: gh(44), from: "later", to: "now", kind: "into-now", outcome: "applied" }] }, now: at(20) });
  await store.setProposal("billing", { basis: kept.id, roadmap: null, requests: [{ kind: "into-now", ref: gl(7), from: "next", to: "now", why: "the checkout form the release waits on" }, { kind: "goals", text: "Ship invoicing v2 before the October close.\nKeep the public API stable.\nRetire the legacy CSV export." }], changes: [], at: new Date(at(90)).toISOString(), jobId: "local-3c9e1d" });
  await store.setLast("billing", { at: new Date(at(90)).toISOString(), outcome: "applied", reason: null, jobId: "local-3c9e1d", keptAt: new Date(at(90)).toISOString(), mirror: { ref: gh(60), outcome: "failed" } });
  const item = (ref, extra = {}) => ({ ref, member: ref === LONG_REF ? LONG_MEMBER : ref.startsWith("gitlab:") ? "gitlab:acme/billing-ui" : "github:acme/billing", kind: ref.includes("!") ? "pr" : "issue", draft: false, updatedAt: at(120), blockedBy: [], blocks: [], parent: null, children: [], closes: [], ...extra });
  await store.setItems("billing", { at: new Date(at(90)).toISOString(), cut: false, repos: [{ member: "github:acme/billing", state: "read" }, { member: "gitlab:acme/billing-ui", state: "read" }, { member: LONG_MEMBER, state: "read" }], items: [item(gh(41), { blockedBy: [gl(7)] }), item(gh(38)), item(gl(7), { blocks: [gh(41)] }), item(gh(44)), item(LONG_REF), item("gitlab:acme/billing-ui!12", { draft: true }), item(gh(19)), item(gh(60))], done: [
    { ref: gh(36), member: "github:acme/billing", kind: "issue", createdAt: at(30 * 1440), closedAt: at(2 * 1440), reason: "completed", entered: at(9 * 1440) },
    { ref: "gitlab:acme/billing-ui!11", member: "gitlab:acme/billing-ui", kind: "pr", createdAt: at(4 * 1440), closedAt: at(1440), reason: "merged", entered: null },
    { ref: gh(33), member: "github:acme/billing", kind: "issue", createdAt: at(60 * 1440), closedAt: at(5 * 1440), reason: "not-planned", entered: at(12 * 1440) },
  ] });
}

/**
 * Issue #1356: the work records' lane facts (#1309), as the worker's look writes them, so Home's strip has a card in
 * each lane: a pull request in review, one approved and green, two merged in the last day with what they cost, the
 * chained job's issue (queued behind gh-b3d7), and the parked question's issue (it asks). Each on its forge's due set.
 */
async function seedWork(redis, NOW_MS) {
  const { WORK_RECORD_VERSION, makeWorkStore, workDueKey, workDueMember, workFactsKey } = await import("../../../worker/src/work-record.mjs");
  const at = (minutes) => NOW_MS - minutes * 60_000;
  const facts = (item, project, over = {}) => ({ v: WORK_RECORD_VERSION, item, type: "issue", project, pr: null, checks: null, review: null, mergeable: null, measured: true, gate: null, itemState: "open", closedAt: null, look: null, runs: 1, lastRunAt: at(90), spentMicros: 0, since: at(120), lookedAt: at(4), ...over });
  const pr = (number, state, over = {}) => ({ number, state, draft: false, ours: true, closedAt: null, movedAt: at(50), ...over });
  const items = [
    facts("github:acme/web#521", "web", { pr: pr(529, "open"), checks: { state: "pending", failed: 0, pending: 2 }, review: "none", mergeable: "clean", spentMicros: 640_000 }),
    facts("github:acme/web#516", "web", { pr: pr(523, "open", { movedAt: at(35) }), checks: { state: "passed", failed: 0, pending: 0 }, review: "approved", mergeable: "clean", spentMicros: 910_000 }),
    facts("github:acme/api#157", "api", { pr: pr(158, "merged", { closedAt: at(130) }), checks: { state: "passed", failed: 0, pending: 0 }, review: "approved", mergeable: "clean", spentMicros: 1_250_000 }),
    facts("github:acme/web#512", "web", { pr: pr(514, "merged", { closedAt: at(300) }), checks: { state: "passed", failed: 0, pending: 0 }, review: "approved", mergeable: "clean", spentMicros: 850_000 }),
    facts("github:acme/web#455", "web", { runs: 0, lastRunAt: null, spentMicros: 0 }),
    facts("github:acme/api#131", "api", { spentMicros: 420_000 }),
  ];
  for (const f of items) {
    await redis.set(workFactsKey(f.item), JSON.stringify(f));
    await redis.zadd(workDueKey("github"), String(NOW_MS + 30 * 60_000), workDueMember(f.item, f.project));
  }
  // Issue #1357: their titles, through the worker's own writer; web#512 has none, so its card is its reference.
  const store = makeWorkStore({ redis, now: () => NOW_MS });
  for (const [item, title] of Object.entries({ "github:acme/web#521": "Empty state when an export is empty", "github:acme/web#516": "Sort exports by date", "github:acme/api#157": "Page the export list", "github:acme/web#455": "Save a filter on the exports page", "github:acme/api#131": "Export limit: per API key or per account?" })) await store.noteTitle(item, title);
}

/**
 * Central lists: "Invoicing release" across billing, web and docs (a project projects.json does not name, so the page
 * leaves it out and notes it, and its GET writes nothing), through the worker's own declarations and store, its lanes
 * three of billing's items (each with a bar on the Timeline) and one of its Later, a pin, and a person's move in its log;
 * and a second list with no lanes yet.
 */
async function seedLists(redis, logsDir, NOW_MS) {
  const { makeRoadmapAudit, makeRoadmapListStore } = await import("../../../worker/src/roadmap-store.mjs");
  const { makeRoadmapLists } = await import("../../../worker/src/roadmap-lists.mjs");
  const audit = makeRoadmapAudit({ logsDir });
  const at = (minutes) => NOW_MS - minutes * 60_000;
  const lists = makeRoadmapLists({ redis, audit, host: "build3", keepDrops: false, now: () => at(180) });
  assert.equal((await lists.add({ id: "release", name: "Invoicing release", projects: ["billing", "web", "docs"], goals: "Ship invoicing v2 with the web checkout.", nowLimit: 3 }, { by: "alice" })).outcome, "added");
  assert.equal((await lists.add({ id: "security", name: "Security fixes", projects: ["api"] }, { by: "alice" })).outcome, "added");
  const store = makeRoadmapListStore({ redis, audit, host: "build3" });
  const gh = (n) => `github:acme/billing#${n}`;
  const roadmap = { version: 1, list: "release", lanes: { now: [gh(41)], next: ["gitlab:acme/billing-ui#7", gh(38)], later: [gh(52)], notPlanned: [] }, why: {}, forecast: {}, dependsOn: {} };
  const row = { outcome: "applied", kind: "person-move", ref: gh(41), from: null, to: "now", applied: 4, changes: [gh(41), "gitlab:acme/billing-ui#7", gh(38), gh(52)].map((ref, i) => ({ ref, from: null, to: ["now", "next", "next", "later"][i], kind: "person-move", outcome: "applied" })) };
  assert.equal((await store.write("release", { roadmap, expectedId: null, writer: { kind: "person", by: "alice" }, row, now: at(60), touched: [gh(41)] })).outcome, "applied");
  await store.pin("release", gh(38), "next", { by: "alice", now: at(59) });
}

/**
 * Issue #1322 (#1293 PR 11): each host's published backups, as its worker publishes them (`backup-record.mjs`): mini1 runs
 * the deployment's Valkey and holds two full backups, its last one a backup that completed yesterday; build3 keeps its
 * own files, its last a backup refused because its jobs were still running when the wait ran out; mini2 names no folder.
 */
async function seedBackups(redis, NOW_MS) {
  const { publishBackups } = await import("../../../worker/src/backup-record.mjs");
  const at = (day, hour) => Date.UTC(2026, 9, day, hour);
  const row = (id, when, scope, extra = {}) => ({ id, at: when, scope, release: "5.6.1", from: null, entries: 412, bytes: 3_250_000, withSessions: false, newer: false, ...extra });
  const keep = { ttlMs: 3_600_000 };
  await publishBackups(redis, { v: 1, host: "mini1", at: NOW_MS, dir: true, backups: [row("2026-10-07T020000Z", at(7, 2), "full", { from: "mini1" }), row("2026-09-30T020000Z", Date.UTC(2026, 8, 30, 2), "full", { from: "mini1", entries: 380, bytes: 2_900_000, release: "5.6.0" })], more: 0, unsafe: 0, last: { op: "backup", backup: "2026-10-07T020000Z", state: "completed", reason: null, at: at(7, 2), endedAt: at(7, 2) + 64_000, stoppedSec: 38, entries: 412 } }, keep);
  await publishBackups(redis, { v: 1, host: "build3", at: NOW_MS, dir: true, backups: [row("2026-10-01T020000Z", at(1, 2), "files-only", { from: "build3", entries: 96, bytes: 410_000 })], more: 0, unsafe: 0, last: { op: "backup", backup: "2026-10-08T140000Z", state: "refused", reason: "drain-timeout", at: at(8, 14), endedAt: at(8, 14) + 600_000, stoppedSec: null, entries: null } }, keep);
  await publishBackups(redis, { v: 1, host: "mini2", at: NOW_MS, dir: false, backups: [], more: 0, unsafe: 0, last: null }, keep);
}

/**
 * Issue #1355: what the workers read of web's skills, as they keep it (`skill-asks.mjs`): the repository's own at a commit,
 * and each machine's overlay. Two triggers of the fixture start a skill there (the label's `frontend-fix` and the comment's
 * `fix`), one the repository's `triage`, whose steps do not read; build3 has said nothing of its own yet.
 */
async function seedSkills(redis, NOW_MS) {
  const { hostSkillsKey, repositorySkillsKey, SKILLS_KEEP_MS } = await import("../../../worker/src/skill-asks.mjs");
  const { listOf, skillMd, WEB_FILES } = await import("./skills-goldens.mjs");
  const at = new Date(NOW_MS - 2 * 60_000).toISOString();
  const member = "github:acme/web";
  const files = { ...WEB_FILES, "fix/SKILL.md": skillMd("fix", "Fix a bug and open a pull request.", [["read", "Read the issue and the code"], ["fix", "Change the code"], ["test", "Run the tests"]], ["ai-trigger: allow"]) };
  await redis.set(repositorySkillsKey(member), JSON.stringify({ v: 1, member, at, host: "mini1", state: "read", commit: "9c1e2f4b7d3a5c6e8f0a1b2c3d4e5f6a7b8c9d0e", branch: "main", author: "sam", committedAt: new Date(NOW_MS - 3 * 86_400_000).toISOString(), ...listOf(files) }), "PX", SKILLS_KEEP_MS);
  const overlay = { source: "overlay", ...listOf({ "lint-fix/SKILL.md": skillMd("lint-fix", "Mend what the linter says.") }) };
  for (const host of ["mini1", "mini2"]) await redis.set(hostSkillsKey(host), JSON.stringify({ v: 1, at, host, places: [overlay] }), "PX", SKILLS_KEEP_MS);
}

export async function renderStatic() {
  const { parsePageQuery } = await import("../../src/console/pages.mjs");
  const { loginCodePage, loginPage } = await import("../../src/console/shell.mjs");
  const { errorPage } = await import("../../src/console/error-pages.mjs");
  const { consoleConfig } = await import("../../src/console/config.mjs");
  const config = consoleConfig({ env: {}, dir: "/deployment" });
  assert.equal(config.listen.kind, "tcp", "the default console listens on loopback TCP");
  const limits = { idleMinutes: Math.floor(config.idleMs / 60000), maxHours: Math.floor(config.maxMs / 3600000) };
  const refusal = parsePageQuery("runs", "before=xyzzy").refusal;
  assert.equal(typeof refusal, "string", "the runs page refuses a cursor that is not a number");
  const err = (opts) => errorPage({ theme: null, readOnly: false, ...opts });
  const draws = {
    // A default console listens on loopback, where a browser may be remembered (issue #849), so its sign-in page offers it.
    "login.anonymous": () => ({ status: 200, html: loginPage({ theme: null, notice: null, limits, listen: "localhost", remember: true }) }),
    "login-code.anonymous": () => ({ status: 200, html: loginCodePage({ theme: null }) }),
    "error-404.operator": () => err({ kind: "no-page", status: 404, session: STATIC_SESSIONS.operator }),
    "error-404.viewer": () => err({ kind: "no-page", status: 404, session: STATIC_SESSIONS.viewer }),
    "error-400.operator": () => err({ kind: "bad-query", status: 400, sentence: refusal, page: "runs", session: STATIC_SESSIONS.operator }),
    "error-403.viewer": () => err({ kind: "operators-only", status: 403, session: STATIC_SESSIONS.viewer, page: "audit", answerers: { answer: ["ops", "sam"], by: {} } }),
    "error-421.anonymous": () => err({ kind: "host", status: 421, host: "myhost.lan", port: 7788 }),
    "error-503.anonymous": () => err({ kind: "unavailable", status: 503 }),
  };
  assert.deepEqual(Object.keys(draws), [...STATIC_SHOTS], "a drawing for every static shot, in its order");
  return Object.fromEntries(STATIC_SHOTS.map((shot) => {
    const { status, html } = draws[shot]();
    return [shot, { status, html: String(html) }];
  }));
}

// Control bytes are built, never typed.
export const ESC = String.fromCharCode(27);
const CONTROL_RE = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f\u202a-\u202e\u2066-\u2069]/;
const HOST_PATH_RE = /\/Users\/|\/home\/|\/private\/|\/tmp\/|\/var\/folders\//;
const EMAIL_RE = /[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+\.[A-Za-z]{2,}/;
// Inside a tag only: escaped text never holds a `<`, and a hostile value that reads "onload=" as text is the point.
const ACTIVE_MARKUP_RE = /<script(?! src="\/static\/console\.js" defer><\/script>)|<style|<[^>]*\s(?:on[a-z]+|style)\s*=|<[^>]*\s(?:href|src)\s*=\s*"?\s*javascript:/i;

/** The hostile values the second variant seeds. */
const HOSTILE = Object.freeze({
  jobId: `gh-<script>alert(1)</script>"'${ESC}[31m`,
  target: `acme/web"><script>alert(2)</script>${ESC}#7`,
  jsTarget: "javascript:alert(3)/x#5",
  reason: `SECRET-FAILURE-TEXT <img src=x onerror=alert(4)>${ESC}[0m`,
  activeId: `gh-<b onmouseover=alert(5)>`,
  // Issue #644: model text in the progress key. Raw control bytes on purpose, although the worker escapes them: the
  // console's own scrub is the belt this pins.
  phase: `<script>alert(6)</script>${ESC}[2J`,
  note: `PHASE-NOTE-TEXT <img src=x onerror=alert(7)>${ESC}]8;;x${String.fromCharCode(7)}`,
});

/**
 * The jobs waiting to start (issue #737), the OverviewScreen card's own: one per kind of wait the card draws. `host` is
 * the worker that deferred it (the record's host), `queuedMs` how long before `NOW` it was enqueued, and either `why`
 * with its `untilMs` after `NOW` (and the record's extras), or `retryMs`, the backoff of a job that fails its first of
 * three attempts. The fixture's own names: build3's slot is held by the cancelled gh-4a7e (an orphan of the registry),
 * gh-b3d7 runs on mini1, and gh-77c1 is the job the fixture holds on `run.waitFor` until 07:00 the next day.
 */
export const WAITING_SEEDS = Object.freeze([
  Object.freeze({ id: "gh-77c1", project: "web", repo: "acme/web", number: 415, host: "mini1", queuedMs: (2 * 3600 + 14 * 60) * 1000, why: "wait-after", untilMs: Date.UTC(2026, 9, 9, 7), trigger: 2 }),
  Object.freeze({ id: "gh-c9e1", project: "billing", repo: "acme/billing", number: 301, host: "build3", queuedMs: 3 * 60_000, why: "host-slot", untilMs: 5_000 }),
  Object.freeze({ id: "gh-d4f0", project: "web", repo: "acme/web", number: 455, host: "mini1", queuedMs: 6 * 60_000, why: "chained", untilMs: 5_000, holder: "gh-b3d7" }),
  Object.freeze({ id: "gh-71b2", project: "api", repo: "acme/api", number: 137, host: "mini1", queuedMs: 21 * 60_000, retryMs: 4 * 60_000 }),
  Object.freeze({ id: "gh-38aa", project: "web", repo: "acme/web", number: 448, host: "mini2", queuedMs: 16 * 60_000, retryMs: 9 * 60_000 }),
  // Issue #1298: a job whose pool tried every model (one subscription used up, one key cooling down), and one held by its
  // repository's limit row, named by the row's scope hash, as the worker records them.
  Object.freeze({ id: "gh-5e10", project: "api", repo: "acme/api", number: 162, host: "mini1", queuedMs: 12 * 60_000, why: "model-cooldown", untilMs: 60_000, record: { strategy: "random", models: [{ ref: "openai/gpt-5.5", blocker: "subscription-quota", freeAt: Date.UTC(2026, 9, 8, 18, 0) }, { ref: "openrouter/anthropic/claude-sonnet-5.5", blocker: "cooldown", freeAt: Date.UTC(2026, 9, 8, 15, 52) }] } }),
  Object.freeze({ id: "gh-6a21", project: "web", repo: "acme/web", number: 460, host: "mini1", queuedMs: 9 * 60_000, why: "scope-repo", untilMs: 5_000, record: { scope: "github:acme/web", limit: 6 } }),
]);

/**
 * Put `WAITING_SEEDS` in line on the shared queue at `url`, through BullMQ and the worker's deferral (see the header):
 * add each, run a Worker whose processor defers or fails each as its seed says, and close it once all of them are in
 * the delayed set. `W` is the worker modules, `NOW` the frozen instant (an absolute `untilMs` is kept, a small one is
 * an offset from it).
 */
async function seedWaiting({ url, W, NOW }) {
  const { DelayedError, Worker } = await import("bullmq");
  const { makeDeferTo } = await import("../../../worker/src/defer-write.mjs");
  const redis = W.connection.makeRedisClient(url);
  const queue = W.queue.makeQueue(W.connection.parseConnection(url));
  const writers = new Map();
  // The writer's nonce is never shown; a counter keeps two renders' records alike.
  let n = 0;
  const nonce = () => (n += 1).toString(16).padStart(16, "0");
  // One deferral writer per host, as each host's processor builds its own, so the record names the host that deferred.
  const writerOf = (host) => {
    if (!writers.has(host)) writers.set(host, makeDeferTo({ redis, DelayedError, now: () => NOW, hostName: host, nonce }));
    return writers.get(host);
  };
  const seeds = new Map(WAITING_SEEDS.map((s) => [s.id, s]));
  let worker = null;
  try {
    for (const s of WAITING_SEEDS) {
      const data = { kind: "github", repo: s.repo, target: { type: "issue", number: s.number }, flow: "fix", ...(s.holder ? { parentJobId: s.holder } : {}), ...(s.trigger !== undefined ? { trigger: { matched: { index: s.trigger } } } : {}) };
      // No stack trace kept for the seeded failure: a trace names this machine's paths, and nothing reads it.
      const retry = s.retryMs ? { attempts: 3, backoff: { type: "fixed", delay: s.retryMs } } : {};
      await queue.add("github", data, { jobId: s.id, timestamp: NOW - s.queuedMs, stackTraceLimit: 0, ...retry });
    }
    worker = new Worker(
      W.queue.QUEUE,
      async (job, token) => {
        const s = seeds.get(job.id);
        const d = writerOf(s.host);
        if (s.retryMs) {
          await d.noteRetry(job, { project: s.project });
          throw new Error("seeded: the clone timed out");
        }
        const until = s.untilMs > NOW ? s.untilMs : NOW + s.untilMs;
        // A limit row is recorded by its scope's hash16, as the worker records it (INT-DEFER-REASON-KEY).
        const record = s.record?.scope ? { ...s.record, scope: W.fleetLease.hash16(s.record.scope) } : s.record ?? {};
        await d.deferTo(job, token, until, s.why, { project: s.project, ...(s.holder ? { holder: s.holder } : {}), ...record });
      },
      { connection: W.connection.parseConnection(url) },
    );
    worker.on("error", () => {});
    const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
    // A real deadline (`performance`, which the frozen `Date` does not touch), generous for a loaded CI runner.
    const deadline = performance.now() + 60_000;
    for (;;) {
      const states = await Promise.all(WAITING_SEEDS.map((s) => queue.getJobState(s.id)));
      if (states.every((st) => st === "delayed")) break;
      if (performance.now() > deadline) throw new Error(`the waiting seeds did not all reach the delayed set: ${states.join(", ")}`);
      await sleep(25);
    }
  } finally {
    await worker?.close().catch(() => {});
    await queue.close().catch(() => {});
    redis.disconnect();
  }
}

/** The progress snapshots the child seeds (issue #644): a phased run on mini1, a phaseless one on the remote build3. */
function progressSeeds(NOW, hostile) {
  const base = { v: 1, interrupted: 0, prior: null, startedAt: NOW - 12 * 60_000, updatedAt: NOW - 2_000, ended: false, outcome: null, commentId: null };
  return {
    "gh-b3d7": {
      ...base,
      turn: 7,
      steps: 12,
      failed: 1,
      running: [{ tool: "bash", since: NOW - 40_000 }],
      recent: [
        { tool: "read", status: "ok", durationMs: 120, at: NOW - 90_000 },
        { tool: "bash", status: "error", durationMs: 2300, at: NOW - 60_000 },
        { tool: "edit", status: "ok", durationMs: null, at: NOW - 45_000 },
      ],
      phase: { index: 1, done: 3, total: 10 },
      phases: hostile ? ["survey", HOSTILE.phase, "verify", "report"] : ["survey", "migrate the schema", "verify", "report"],
      note: hostile ? HOSTILE.note : "three of ten tables migrated",
    },
    "gh-e802": { ...base, turn: 31, steps: 58, failed: 0, running: [], recent: [{ tool: "grep", status: "ok", durationMs: 15, at: NOW - 5_000 }], phase: null, phases: [], note: null, prior: { turns: 4, steps: 9 } },
  };
}

// ---------------------------------------------------------------------------------------------------------------------
// The child: seed, read, render, write JSON. Runs only with CONSOLE_PAGES_CHILD set.
// ---------------------------------------------------------------------------------------------------------------------

async function renderInChild() {
  const variant = process.env.CONSOLE_PAGES_CHILD;
  const url = process.env.CONSOLE_PAGES_URL;
  const out = process.env.CONSOLE_PAGES_OUT;
  const { NOW, QUEUE_STATE, WORKERS, FAILED, RUNNING, LOCAL_HOST, PARKED, seedDeployment, writeDeployment } = await import("../../../launch/fixture-deployment.mjs");

  // The environment, emptied; the clock, frozen; both before any project module loads.
  for (const k of Object.keys(process.env)) delete process.env[k];
  // The real host planner rejects source paths whose spelling traverses a symlink.
  // Normalize the fixture before declaring absolute sources, including macOS's /var alias.
  const work = realpathSync(tempDir("console-pages-"));
  Object.assign(process.env, { TZ: "UTC", HOME: join(work, "home"), PI_CODING_AGENT_DIR: join(work, "agent") });
  mkdirSync(process.env.HOME, { recursive: true });
  mkdirSync(process.env.PI_CODING_AGENT_DIR, { recursive: true });
  const RealDate = Date;
  class FrozenDate extends RealDate {
    constructor(...a) {
      if (a.length === 0) super(NOW);
      else super(...a);
    }
    static now() {
      return NOW;
    }
  }
  globalThis.Date = FrozenDate;

  const W = {
    connection: await import("../../../worker/src/connection.mjs"),
    queue: await import("../../../worker/src/queue.mjs"),
    fleetLease: await import("../../../worker/src/fleet-lease.mjs"),
    runHistory: await import("../../../worker/src/run-history.mjs"),
    runMirror: await import("../../../worker/src/run-mirror.mjs"),
    hostRegistry: await import("../../../worker/src/host-registry.mjs"),
    liveJobs: await import("../../../worker/src/live-jobs.mjs"),
    backends: await import("../../../worker/src/backends.mjs"),
    budget: await import("../../../worker/src/budget.mjs"),
    scopedLimits: await import("../../../worker/src/scoped-limits.mjs"),
    allocation: await import("../../../worker/src/allocation.mjs"),
    waitState: await import("../../../worker/src/wait-state.mjs"),
    dollarBudget: await import("../../../worker/src/dollar-budget.mjs"),
    doctorResults: await import("../../../worker/src/doctor-results.mjs"),
    residentState: await import("../../../worker/src/resident-state.mjs"),
  };
  const RM = await import("../../src/read-model.mjs");
  const { readModelChecks } = await import("../../src/model-checks-file.mjs");
  const { makeAppliesReader } = await import("../../src/applies-view.mjs");
  const { readTriggerDigests } = await import("../../src/trigger-gets-view.mjs");
  const { triggerListOf } = await import("../../src/trigger-list.mjs");
  const { secretsView } = await import("../../src/secrets-view.mjs");
  const { readConnections } = await import("../../src/connections-view.mjs");
  const { readProjectView } = await import("../../src/project-view.mjs");
  const DW = await import("../../src/dollar-windows.mjs");
  const { assembleInsightsView } = await import("../../src/insights-assembly.mjs");
  const { makeWhatIfReader } = await import("../../src/console/whatif.mjs");
  const pricing = await import("../../../worker/src/pricing.mjs");
  const { makeConsoleAudit, readConsoleAudit, verifyConsoleAudit } = await import("../../../worker/src/console-audit.mjs");
  const { sessionKeyFor } = await import("../../../worker/src/session-key.mjs");
  const P = await import("../../src/console/pages.mjs");
  const version = JSON.parse(readFileSync(fileURLToPath(new URL("../../../worker/package.json", import.meta.url)), "utf8")).version;

  const admin = W.connection.makeRedisClient(url);
  admin.on?.("error", () => {});
  let seeded = false;
  let reader = null;
  const opened = [];
  try {
    const size = await admin.dbsize();
    if (size !== 0) throw new Error(`database 8 of VALKEY_TEST_URL holds ${size} keys: these render tests need it empty`);
    seeded = true;
    const deployment = join(work, "deployment");
    const paths = writeDeployment(deployment);
    const env = {
      VALKEY_URL: url,
      PI_WORKER_NAME: LOCAL_HOST,
      PI_LOG_RETENTION_DAYS: "30",
      PI_LOGS_DIR: paths.logs,
      PI_SETTINGS_FILE: paths.settings,
      PI_TRIGGERS_FILE: paths.triggers,
      PI_PAUSE_WINDOWS_FILE: paths.pause,
      PI_SCOPED_LIMITS_FILE: paths.limits,
      PI_PROJECTS_FILE: paths.projects,
      PI_ENVELOPE_FILE: paths.envelope,
      PI_SUBSCRIPTIONS_FILE: paths.subs,
      PI_GLOBAL_PI_DIR: paths.overlay,
    };
    Object.assign(process.env, env);
    // Issue #712: records naming a real venue, so the goldens are a normal local run's pages.
    await seedDeployment({ url, paths, mods: { W, RM, DW, version }, venue: "local" });
    await seedRoadmap(admin, paths.logs, NOW);
    await seedLists(admin, paths.logs, NOW);
    await seedBackups(admin, NOW);
    await seedSkills(admin, NOW);
    await seedWork(admin, NOW);
    // Issue #737: the jobs in line, through BullMQ and the worker's own deferral.
    await seedWaiting({ url, W, NOW });

    // The parked run's session chain counter, as the session store keeps it, so the inbox shows a known count.
    const sessionsDir = join(deployment, "sessions");
    const parkedKey = sessionKeyFor({ kind: "github", repo: PARKED.repo, target: { type: "issue", number: PARKED.number } });
    mkdirSync(join(sessionsDir, parkedKey), { recursive: true });
    writeFileSync(join(sessionsDir, parkedKey, "resume-chain"), "2\n");

    // The console's audit log: four rows through its own writer, then one damaged line.
    const audit = makeConsoleAudit({ logsDir: paths.logs, now: () => NOW - 3600_000, alive: () => true });
    audit.append({ actor: { name: "console", role: "operator", session: null }, action: "serve-started", outcome: "ok" });
    const at = (ms) => makeConsoleAudit({ logsDir: paths.logs, now: () => ms, alive: () => true });
    at(NOW - 1800_000).append({ actor: { name: "ops", role: "operator", session: "a1b2c3d4" }, action: "login", outcome: "ok" });
    at(NOW - 1700_000).append({ actor: { name: "anonymous", role: "none", session: null }, action: "login-failed", target: "/login", outcome: "refused", reason: "no token matched" });
    at(NOW - 1600_000).append({ actor: { name: "ops", role: "operator", session: "a1b2c3d4" }, action: "write", target: "pause-windows.json", outcome: "ok", beforeDigest: "0".repeat(64), afterDigest: "1".repeat(64), ticket: "abcdef012345" });
    appendFileSync(join(paths.logs, "console-audit", "2026-10.jsonl"), "this line is not an audit row\n");

    const hostile = variant === "hostile";
    // The progress keys (issue #644), written as the worker writes them (`serializeProgress` under `progressKeyFor`).
    const RP = await import("../../../worker/src/run-progress.mjs");
    for (const [id, snap] of Object.entries(progressSeeds(NOW, hostile))) await admin.set(RP.progressKeyFor(id), RP.serializeProgress(snap));
    if (hostile) {
      // Records written as a file another writer could leave: the local index reads every *.json in the logs dir.
      const base = { flow: "triage", host: "mini1", provider: "anthropic", model: "claude-sonnet-5-5", tokens: null, dollars: null };
      const iso = (ms) => new RealDate(ms).toISOString();
      writeFileSync(join(paths.logs, "hostile-1.json"), JSON.stringify({ ...base, jobId: HOSTILE.jobId, kind: "github", target: HOSTILE.target, outcome: "completed", reason: "awaiting-input", startedAt: iso(NOW - 9 * 60_000), endedAt: iso(NOW - 8 * 60_000) }));
      writeFileSync(join(paths.logs, "hostile-2.json"), JSON.stringify({ ...base, jobId: "gh-js01", kind: "github", target: HOSTILE.jsTarget, outcome: "completed", reason: "awaiting-input", startedAt: iso(NOW - 7 * 60_000), endedAt: iso(NOW - 6 * 60_000), parentJobId: HOSTILE.jobId }));
    }

    // The queue's live state, canned by queue name (render-images' own), with the real BullMQ queue for schedulers.
    const queueFn = (connection, { name = W.queue.QUEUE } = {}) => {
      const real = name === W.queue.QUEUE ? W.queue.makeQueue(connection) : null;
      if (real) opened.push(real);
      const host = name.includes("@") ? name.slice(name.indexOf("@") + 1) : null;
      // Issue #1356: gh-b3d7 works on web#520 (its job data's forge target), so Home's Working lane has its card.
      const active = host ? [...(RUNNING[host] ?? [])].sort((a, b) => a.at - b.at).map((e) => ({ id: e.id, processedOn: e.at, ...(e.id === "gh-b3d7" ? { data: { kind: "github", repo: e.repo, target: { type: "issue", number: 520 } } } : {}) })) : [];
      if (hostile && host === "mini1") active.push({ id: HOSTILE.activeId, processedOn: NOW - 60_000 });
      const canned = { ...(QUEUE_STATE[name]?.counts ?? { waiting: 0, active: 0, paused: 0, delayed: 0, failed: 0 }) };
      return {
        name,
        isPaused: async () => false,
        // Issue #737: what waits in the shared queue is real (`seedWaiting`), so its counts are the queue's own.
        getJobCounts: async () => (real ? { ...canned, ...(await real.getJobCounts("waiting", "paused", "delayed")) } : canned),
        getWorkers: async () => WORKERS.map((w) => ({ name: w })),
        getJobSchedulers: (...a) => (real ? real.getJobSchedulers(...a) : Promise.resolve([])),
        getActive: async () => active,
        // Issue #647: the run page's Chat panel asks the queue for the job's state; an active job reads as active, with
        // no `.data` (so it is not steer-armed and its run id is its own), and any other id is not this queue's.
        getJob: async (id) => (active.some((e) => e.id === id) ? { id, data: {}, getState: async () => "active" } : null),
        // The pending-answer scan (issue #647) lists the running and waiting jobs: the running ones, with no `.data`.
        // Issue #1356: the shared queue's waiting jobs are real (`seedWaiting`), so a scan of the waiting states (Home's In
        // line lane) meets them as the deployment's would.
        getJobs: async (states, ...rest) => (states?.[0] === "active" ? active.map((e) => ({ id: e.id, data: {} })) : real ? real.getJobs(states, ...rest) : []),
        getFailed: async () => (name === W.queue.QUEUE ? [hostile ? { ...FAILED, id: HOSTILE.jobId, failedReason: HOSTILE.reason } : { ...FAILED }] : []),
        pause: async () => {},
        resume: async () => {},
        close: async () => {},
      };
    };
    const fleetPaths = { ...RM.resolvePaths(env), sessionsDir };
    // The registry's rows as read the moment they were written (issue #737): a row's age is Valkey's own clock (its
    // PTTL against the TTL its beat set), which no frozen `Date` reaches, so a render a second slower would read its
    // rows a second older and draw another clock-skew sentence. Every live row reads its TTL whole, as at the beat; a
    // row with no expiry, or none at all, reads as it is. build3's beat, stamped 150 s before `NOW` on a row Valkey
    // keeps for 90 s, is then what the reader calls a clock out of step, which it is.
    const atBeat = (redis) => new Proxy(redis, {
      get(target, key) {
        if (key === "pttl") return async (k) => ((n) => (Number.isSafeInteger(n) && n > 0 ? W.hostRegistry.HOST_TTL_MS : n))(await target.pttl(k));
        const v = Reflect.get(target, key, target);
        return typeof v === "function" ? v.bind(target) : v;
      },
    });
    // As serve builds it (`cli.mjs`); the overview's load asks it for the waiting jobs (issue #737, `PAGE_READS`).
    reader = RM.createFleetReader(fleetPaths, { countNeedsFn: P.countNeeds, makeQueueFn: queueFn, dollarEnvFn: () => ({ PI_WORKER_NAME: LOCAL_HOST }), nowFn: () => NOW, readLiveHostsFn: (redis, opts) => W.hostRegistry.readLiveHosts(atBeat(redis), opts) });
    const deps = {
      // Issue #849: the remembered browsers as `serve` lists them for the page (no hashes), from the WorkSignIn card's fixture.
      devices: () => ({ devices: DEVICES_FIXTURE, unreadable: 0, unreadableIds: [] }),
      secretsView: (snapshot, files = null) => secretsView({ snapshot, files, env }),
      connections: (snapshot) => readConnections({ snapshot, env, deploymentDir: deployment, paths: fleetPaths, now: NOW, redis: admin }),
      // Issue #1322 (#1293 PR 11): this console's own host's folder for backups, as `readDeploymentUpdates` reads it.
      updates: async () => ({ backupDir: { value: "/srv/pi-dispatch/backups" }, ...(await readUpdates({ redis: admin, staged: readStaged({ globalPiDir: fleetPaths.globalPiDir }), triggersDocument: readTriggersDocument({ triggersPath: fleetPaths.triggersPath }), records: [], audit: [], pinned: pricing.piAiVersion(), now: NOW })) }),
      // Issue #1320: Venues beside what the trial of another agent saw.
      agentTrials: async () => [agentTrial({ at: NOW - 7_200_000 })],
      projectView: (id, snapshot) => readProjectView({ id, snapshot, env, paths: fleetPaths, now: NOW, fleet: reader, pricing }),
      // Issue #1254: billing's roadmap, from the store seeded above, as serve hands it (`fleet.roadmap`).
      roadmap: reader.roadmap,
      // Issue #1674: the goals, over the same store.
      goals: reader.goals,
      // Issue #1363: a roadmap item's project's measured item cost, `alloc:snapshot` through the reader Budget split's goes
      // through, as serve hands it, over the seeded store, which keeps no snapshot.
      portfolioEvidence: () => RM.readPortfolioEvidence({ redis: admin }),
      newTask: async (query) => ({ drafter: { capMicros: 50_000, picturesCapMicros: 150_000, sees: true, provider: "anthropic", model: "claude-sonnet-5-5" }, ...taskPlaces({ projects: projectsRead(RM.readProjects({ projectsPath: fleetPaths.projectsFile })), triggers: readTaskTriggers({ path: fleetPaths.triggersPath, fs: { readFileSync } }), query, reserveOf: (run) => RM.estimateReserve(run, { env }) }) }),
      paths: fleetPaths,
      // Issue #1359: the switches' digests, of the file with its folders at one path whatever this run's temporary folder is, so
      // the goldens hold the same bytes on every machine.
      triggerDigests: () => readTriggerDigests({ triggersPath: fleetPaths.triggersPath, fs: { readFileSync: (file, enc) => readFileSync(file, enc).replaceAll(deployment, "/srv/fixture") } }),
      // Issue #1359: what never takes effect, over the page's own snapshot and the fixture's files, as serve builds it (`cli.mjs`).
      applies: makeAppliesReader({ triggersPath: fleetPaths.triggersPath, readEnv: () => ({ env: {}, unread: [], hazardLine: null }), now: () => NOW }),
      // Issue #1193: the release's starters, with dev-light applied on this computer from it. Issue #1324: from 5.7.9, edited here
      // since, and this release's copy differs (`appliedStateOf`'s answer, as the console's read hands it on).
      starters: () => starterGalleryView({ builtins: builtinStarters(), applied: [{ name: "dev-light", state: "applied", at: "2026-10-08T09:00:00.000Z", source: "builtin", ledger: { version: 2, release: "5.7.9", filesDigest: `sha256:${"9c41e07b".repeat(8)}` }, previous: false, copy: { states: ["newer", "edited"], differsOn: [], newer: { release: "5.8.0", files: 5, parts: 4 }, edited: ["skills/answer/SKILL.md"] } }] }),
      // Registry fixture workers all publish UTC. Use the actual read snapshot and its wide window, with the window's
      // own word for whether it is whole, as serve does (issue #988), rather than inventing card totals.
      triggerList: (snapshot) => triggerListOf({
        snapshot, now: NOW,
        records: snapshot.recordDetails instanceof Map ? [...snapshot.recordDetails.values()] : snapshot.runs,
        scheduleZones: { "nightly-tidy": "UTC", "pm-weekly": "UTC" },
        subscriptions: RM.readSubscriptions({ subscriptionsPath: paths.subs }).subscriptions ?? [],
        coverage: { partial: snapshot.parkedUnreachable ? "a side of the fleet's run records could not be read" : false, whole: snapshot.recordDetails instanceof Map && snapshot.recordsWhole === true, cut: RM.WIDE_RUNS_CUT_TEXT },
      }),
      // The fixture serves GitHub webhooks. Presence is metadata, never a credential in rendered output.
      modelsView: async (snapshot, { comparisonDays = null } = {}) => { const { readModelsView } = await import("../../src/models-view.mjs"); return readModelsView({ paths: fleetPaths, env, now: NOW, snapshot, fleet: reader, comparisonDays }); },
      modelChecks: () => readModelChecks({ dir: deployment }),
      triggerEditor: () => RM.readTriggerEditor({ paths: fleetPaths, env: { ...env, WEBHOOK_SECRET: "fixture-webhook-configured" } }),
      // The transport endpoint comes from the test environment, not the fixture deployment. Keep its display
      // deterministic across local/CI ports; read-model tests separately assert the real urlShown projection.
      fleet: { ...reader, snapshot: async (...args) => ({ ...await reader.snapshot(...args), valkey: "redis://valkey:6379" }) },
      // Issue #1359: the watch the WorkWatchCalm card draws (`watch-fixture.mjs`).
      watch: watchStoreFixture(NOW),
      // Issue #1359: what applies to an automation's jobs, as serve wires it (`cli.mjs` `applies`), over the fixture's file, its
      // environment and the fleet's own one round trip; and the merge gate's reads, the fleet reader's.
      applies: (await import("../../src/applies-view.mjs")).makeAppliesReader({ triggersPath: fleetPaths.triggersPath, now: () => NOW, readEnv: () => ({ env, unread: [], hazardLine: null }), readNow: (needs) => reader.appliesNow(needs) }),
      mergeGate: reader.mergeGate,
      // Issue #1359: the card's two dispatchers through the console's own read over the card's day (`dispatcher-fixture.mjs`).
      dispatchers: dispatchersFixture(NOW).service,
      outcomes: async (asked) => cannedOutcomes(asked),
      // Issue #1572: the WorkOutcomesCalm card's week and what the runs taught, as the week's service answers them.
      weeks: { read: async ({ project }) => weekGot({}, { project: project.id }), lastOf: async (ids) => new Map(ids.map((id) => [id, null])) },
      learned: async () => LEARNED,
      insights: (window, opts) => assembleInsightsView(fleetPaths, window, { ...opts, pricing: { ...pricing, piAiVersion: () => "0.99.1" }, nowMs: NOW, envFn: () => env }),
      // A canned catalog of two ids and a rate of $1 in and $5 out per million tokens: the what-if's own arithmetic over
      // the fixture's real records, with nothing a pi bump can move.
      whatIf: makeWhatIfReader({
        pricing: {
          getPricedModel: (p, id) => (p === "acme" && (id === "model-1" || id === "model-2") ? { provider: p, id } : null),
          listPricedModels: () => [{ provider: "acme", id: "model-1" }, { provider: "acme", id: "model-2" }],
          reprice: (q) => ({ usd: (q.input + 5 * q.output) / 1_000_000, ratesVersion: "0.99.1" }),
        },
        scan: () => RM.scanRunRecords({ logsDir: paths.logs, nowMs: NOW }),
        now: () => NOW,
      }),
      pricedModels: () => ["acme/model-1", "acme/model-2"],
      zeroTouch: async () => zeroTouchFixture(NOW),
      projects: () => ZERO_TOUCH_PROJECTS,
      // The audit page as serve wires it (`cli.mjs` `pageDeps`, issue #737): the reader asked for each row's place, and
      // the chain's walk asked for its last good row, stamped with when it ran (serve caches it for 30 s, so the page
      // says how old it is). The fixture's four rows and the damaged line after them are what both read.
      audit: ({ limit, before, positions }) => readConsoleAudit({ logsDir: paths.logs, limit, before, positions }),
      auditVerify: () => ({ ...verifyConsoleAudit({ logsDir: paths.logs, withLast: true }), checkedAt: NOW }),
      subscriptions: () => RM.readSubscriptions({ subscriptionsPath: paths.subs }),
      configLocations: () => RM.configLocationsOf({ paths: fleetPaths, deploymentDir: work }),
      // Issue #1136: a resident's page's own reads as serve wires them (`cli.mjs`), this host the residents' own.
      residentLocal: async (name, { operator, now, logs = false, logSegment = null, items = false }) => (await import("../../src/residents-view.mjs")).readResidentLocal({ name, triggersPath: fleetPaths.triggersPath, logsDir: paths.logs, residentsDir: paths.residents, selfHost: LOCAL_HOST, operator, logs, logSegment, items, now }),
      env: { ...env, GITLAB_URL: "https://gitlab.example.com" },
      now: () => NOW,
    };
    const pages = {};
    const readOnly = {};
    // As serve draws a page (`server.mjs` `pageHandler`): with the token's live-stream limit a console started with no
    // settings has (PI_CONSOLE_MAX_STREAMS, 4), which a live page's limit note states, and no flash.
    const draw = async (name, ctx) => {
      const full = { ...ctx, theme: null, flash: null, maxStreams: 4 };
      const rendered = await P.renderPage(name, full);
      return { status: rendered.status, html: String(rendered.html), panels: await P.pagePanels(name, full) };
    };
    // Issue #1192: the fixture deployment keeps no artifact, so the artifact page's shot reads the run's real record and
    // a canned manifest of one kept HTML report, on a console whose host runs a page's scripts.
    const ARTIFACT_SHOT = {
      ...deps,
      fleet: { ...deps.fleet, artifacts: async () => ({ state: "kept", counts: { kept: 1, bytes: 11_571, dropped: {} }, files: [{ name: "report.html", size: 11_571, type: "text/plain", sha256: "c".repeat(64), scrubbed: true }], dropped: {}, keepUntil: new Date(NOW + 14 * 24 * 3_600_000).toISOString() }) },
      artifactSettings: () => ({ renderHtml: true, scripts: true }),
    };
    // Issue #1271: nor does it run a worker that lists its store, so the list is what three hosts would have answered.
    const KEPT_SHOT = { ...deps, fleet: { ...deps.fleet, keptFiles: async () => KEPT_WHOLE } };
    // Issue #1361: nor does it run a worker that measures its disk or carries a request out, so a machine's pages read canned ones.
    const { machineReads } = await import(new URL("./machine-fixture.mjs", import.meta.url));
    const MACHINE_SHOT = { ...deps, machine: machineReads() };
    // Issue #1191: the fixture deployment runs no fleet chat, so its page's shot reads a canned chat service for the
    // operator (the viewer's page is refused before any read).
    const CHAT_SHOT = { ...deps, fleetChat: chatService() };
    // Issue #1394: the fixture's triggers file names no lock, so the Locks tab's shot reads canned locks: one free, one
    // held by a running job of build3 with two jobs in its line.
    const LOCKS_SHOT = {
      ...deps,
      fleet: {
        ...deps.fleet,
        locks: async () => ({
          locks: [
            { name: "billing", triggers: [{ index: 1, type: "label" }], holder: null, holderOdd: false, claimLeftMs: null, waiting: 0, line: [] },
            { name: "web-test-stack", triggers: [{ index: 0, type: "label" }, { index: 2, type: "cron" }], holder: { host: "build3", jobId: "gh-578" }, holderOdd: false, claimLeftMs: 31 * 60_000, waiting: 2, line: [{ jobId: "gh-580", madeAt: NOW - 40 * 60_000, since: NOW - 38 * 60_000 }, { jobId: "gh-581", madeAt: NOW - 20 * 60_000, since: NOW - 19 * 60_000 }] },
          ],
          unread: false,
          unreachable: false,
        }),
      },
    };
    // Issue #1363: a roadmap item's page reads its work record too (`fleet.work`, as serve hands it), which no other shot here
    // is given, so theirs stay as they were drawn.
    // Issue #1361: and what the pages that change the fleet read.
    const CHANGE_SHOT = { ...MACHINE_SHOT, consoleVersion: "5.9.0", fleetChanges: fleetChanges({ leaving: bound(), upgrade: upgradeRead(upgradeRecord()), valkey: valkeyAt({ listen: "10.0.0.5" }) }) };
    const ITEM_SHOT = { ...deps, work: reader.work };
    // Issue #1674: the goals of the card's sample beside this fixture's own fleet, so the frame around them is every page's.
    const GOALS_SHOT = await (async () => {
      const sample = await (await import("./goals-goldens.mjs")).goalDepsOf();
      return { ...deps, goals: sample.goals, projectProgress: sample.projectProgress, fleet: { ...deps.fleet, workTitles: sample.fleet.workTitles } };
    })();
    // Issue #1416: no proxy refuses anything here, so Network's shot reads the card's own rows, for who asks.
    const NETWORK_SHOT = { ...deps, fleet: { ...deps.fleet, refusedHosts: (await import("./network-goldens.mjs")).networkReads().refusedHosts } };
    for (const [shot, name, qs] of SHOTS) {
      const parsed = P.parsePageQuery(name, new URLSearchParams(qs));
      if (parsed.refusal) throw new Error(`${shot}: ${parsed.refusal}`);
      const data = await P.loadPageData(name, parsed.query, name === "overview" ? GOALS_SHOT : name === "artifact" ? ARTIFACT_SHOT : name === "kept-pages" ? KEPT_SHOT : name === "chat" ? CHAT_SHOT : name === "locks" ? LOCKS_SHOT : name === "host" || name === "host-settings" ? MACHINE_SHOT : ["host-retire", "host-add", "upgrade"].includes(name) ? CHANGE_SHOT : name === "project-roadmap-item" ? ITEM_SHOT : ["goals", "goal"].includes(name) ? GOALS_SHOT : deps, name === "chat" ? { role: "operator", person: "ops" } : name === "models-edit" ? { role: "operator" } : undefined);
      if (name === "connections") {
        // Assert outside the page's tolerant read boundary: a reader failure must not
        // become a newly accepted unavailable-state golden in this healthy fixture.
        assert.equal(data.connections?.providerKeys.state, "ready", "healthy fixture sources use canonical owned paths on every platform");
        assert.equal(data.connections.providerKeys.defaultProvider, "anthropic");
        assert.ok(data.connections.providerKeys.rows.some(row => row.provider === "anthropic" && row.usage.includes("default")));
        assert.ok(data.connections.providerKeys.rows.some(row => row.provider === "kimi-coding" && row.usage.includes("trigger")));
      }
      // Issue #1359: Watch's shots read the file forms of the fixture's watch rules (`WATCH_FILE`), for an operator, as the page reads its own.
      const watchForms = (role, read) => (["watch", "watch-board"].includes(name) && role === "operator" && read?.fileForms ? { ...read, fileForms: readFileFormEntries({ triggersPath: "/fixture/watch-triggers.json", fs: { readFileSync: () => JSON.stringify(WATCH_FILE) } }) } : read);
      for (const role of ROLES) {
        pages[`${shot}.${role}`] = await draw(name, { query: parsed.query, session: { name: role === "operator" ? "ops" : "watcher", role }, data: watchForms(role, ["overview", "goals", "goal"].includes(name) ? await P.loadPageData(name, parsed.query, GOALS_SHOT, { role }) : name === "network" ? await P.loadPageData(name, parsed.query, NETWORK_SHOT, { role }) : ["watch", "watch-board", "zero-touch", "trigger", "trigger-tasks", "trigger-edit", "trigger-merging", "trigger-history", "resident", "resident-messages", "resident-history", "resident-edit", "dispatchers", "tasks", "task", "task-new"].includes(name) ? await P.loadPageData(name, parsed.query, deps, { role }) : data), readOnly: false });
      }
      // The operator's page on a read-only console (serve's read-only mode, issue #737 review round 2): the frame draws
      // its chip and every write form is withheld, so it is a page of its own, held to the same rules but to no golden.
      readOnly[shot] = await draw(name, { query: parsed.query, session: { name: "ops", role: "operator" }, data: ["overview", "goals", "goal"].includes(name) ? await P.loadPageData(name, parsed.query, GOALS_SHOT, { role: "operator", readOnly: true }) : name === "network" ? await P.loadPageData(name, parsed.query, NETWORK_SHOT, { role: "operator", readOnly: true }) : ["watch", "watch-board", "zero-touch", "trigger", "trigger-tasks", "trigger-edit", "trigger-merging", "trigger-history", "resident", "resident-messages", "resident-history", "resident-edit", "dispatchers", "tasks", "task", "task-new"].includes(name) ? await P.loadPageData(name, parsed.query, deps, { role: "operator", readOnly: true }) : data, readOnly: true });
    }
    if (hostile) {
      // The hostile run's own detail page: its id is outside the run-id charset, so the query is refused before any read.
      pages.hostileRunQuery = P.parsePageQuery("run", new URLSearchParams({ id: HOSTILE.jobId }));
    }
    writeFileSync(out, JSON.stringify({ pages, readOnly }));
  } finally {
    await reader?.dispose();
    await Promise.all(opened.map((q) => q.close().catch(() => {})));
    if (seeded) await admin.flushdb().catch(() => {});
    admin.disconnect();
  }
}

if (process.env.CONSOLE_PAGES_CHILD) {
  try {
    await renderInChild();
    process.exit(0);
  } catch (err) {
    console.error(err?.stack ?? err);
    process.exit(1);
  }
}

// ---------------------------------------------------------------------------------------------------------------------
// The parent's side: the render in a child, and the checks every rendered page gets.
// ---------------------------------------------------------------------------------------------------------------------

/**
 * Render every screen in a child process for `variant` ("plain" or "hostile"): `{ pages, readOnly }`, where `pages` is
 * keyed `<shot>.<role>` (the goldens' names) and `readOnly` by shot alone, each the operator's page on a read-only
 * console. A page is `{ status, html, panels }`.
 */
export async function renderAll(variant) {
  const dir = tempDir("console-pages-out-");
  const out = join(dir, "pages.json");
  const env = { PATH: process.env.PATH ?? "", CONSOLE_PAGES_CHILD: variant, CONSOLE_PAGES_URL: URL_8, CONSOLE_PAGES_OUT: out, ...(process.env.TMPDIR ? { TMPDIR: process.env.TMPDIR } : {}) };
  try {
    await run(process.execPath, [SELF], { env, timeout: 180_000, maxBuffer: 16 * 1024 * 1024 });
  } catch (err) {
    throw new Error(`the render child failed:\n${err.stderr ?? err.message}`);
  }
  return JSON.parse(readFileSync(out, "utf8"));
}

/** A link out of the console that a person follows: http(s), and it hands the other page no opener and no Referer. */
const OUTBOUND_LINK_RE = /^<a [^>]*href="https?:\/\/[^"]+" rel="noreferrer noopener" target="_blank">$/;

/**
 * A start tag as a browser reads it: `<` and a letter, the name up to a space, `/` or `>`, then attributes up to the
 * first `>` that is not inside a quoted value (a quoted `>` does not end the tag, so `title="a>b" src=...` still has
 * its `src`).
 */
const TAG_RE = /<([A-Za-z][^\s/>]*)((?:"[^"]*"|'[^']*'|[^"'>])*)>/g;
/**
 * One attribute: its name after a space, a `/` (`<img/src=...>`) or straight after the closing quote of the one before
 * (`alt=""src=...`), all three of which a browser reads as a new attribute, and its value double-, single- or unquoted.
 */
const ATTR_RE = /(?:[\s/]|(?<=["']))([^\s=>"'/]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+)))?/g;

/**
 * Each start tag of a page, `{ tag, name, attrs }`, its name and attribute names lower-cased and its attributes as
 * `[name, value]` (null for a bare one). THE one parser every page rule reads, so an id in single quotes, an `<H1>`
 * and an unquoted `src` count the same as the forms `html` writes. Asserted to have read every tag the page opens
 * (each `<` before a letter: escaped text never holds a `<`), so a tag it cannot read fails the page instead of
 * hiding its attributes from every rule.
 */
function tagsOf(key, html) {
  const tags = [...html.matchAll(TAG_RE)].map((t) => ({
    tag: t[0],
    name: t[1].toLowerCase(),
    attrs: [...t[2].matchAll(ATTR_RE)].map((a) => [a[1].toLowerCase(), a[2] ?? a[3] ?? a[4] ?? null]),
  }));
  assert.equal(tags.length, (html.match(/<[A-Za-z]/g) ?? []).length, `${key}: the page rules read every tag it opens`);
  return tags;
}

/** Every `id` a page's tags carry, in order, a repeated one repeated. */
const idsOf = (tags) => tags.flatMap((t) => t.attrs.filter(([a, v]) => a === "id" && v !== null).map(([, v]) => v));

/**
 * The attributes whose value is one URL, on any element: `href`, `src`, `action`, `formaction`, `xlink:href`, `poster`,
 * `data` (an `<object>`'s), `background` (a table's, a cell's, the body's) and `codebase` (an `<object>`'s base, which
 * its `data` resolves against). On any element, never only the one that fetches it today: no element of the console
 * carries one of these names for anything but a URL, and a rule that asks which element it is on is one more place
 * for a gap.
 */
const URL_ATTRS = new Set(["src", "href", "action", "formaction", "xlink:href", "poster", "data", "background", "codebase"]);
/** The attributes whose value is a list of image candidates, "url width, url width": `srcset` and a preload's `imagesrcset`. */
const SRCSET_ATTRS = new Set(["srcset", "imagesrcset"]);
/** The five entities `html` writes; a browser decodes any other (`&#x2F;`, `&sol;`) into the URL it requests. */
const ENTITIES = Object.freeze({ "&amp;": "&", "&quot;": '"', "&#39;": "'", "&lt;": "<", "&gt;": ">" });

/**
 * An attribute's URL as the browser requests it: the five entities decoded (any other `&` fails: `/&#x2F;evil.example`
 * is `//evil.example`, a host), each tab and newline removed and the ends trimmed, as the URL parser does (`/` then a
 * newline then `/evil.example` is `//evil.example` too).
 */
function urlOf(key, value, tag) {
  const decoded = value.replace(/&(?:amp|quot|#39|lt|gt);/g, (e) => ENTITIES[e]);
  const at = value.replace(/&(?:amp|quot|#39|lt|gt);/g, "").indexOf("&");
  assert.equal(at, -1, `${key}: a URL attribute writes an & only as one of html's five entities (${tag.slice(0, 120)})`);
  return decoded.replace(/[\t\n\r]/g, "").replace(/^[\u0000-\u0020]+|[\u0000-\u0020]+$/g, "");
}

/**
 * Every reference a page makes is this console's own (issue #737 extends the spend screen's zero-external-requests rule
 * to every page): each `URL_ATTRS` value, every URL of a `srcset`, an `imagesrcset` and a `ping`, and each `url(...)`,
 * read as the browser reads it (`urlOf`), is a path on this console (`/...`, never `//host` or `/\host`) or an element
 * of this very page (`#id`, the skip link's `#main`, a sprite icon's `#i-name`, a pattern's `url(#hatch)`) whose `id`
 * the page holds; and no `<meta http-equiv>` at all, since a `refresh` is a navigation no attribute above names (the
 * headers are the server's, never the page's). The one exception is a link a person follows out of the console (a
 * run's issue on its forge, a reason's docs page): an `<a>`, never a request the page makes, and only in
 * `OUTBOUND_LINK_RE`'s shape, which is the one `kit.mjs` `outLink` writes (the kit test holds each of its link forms to
 * this rule).
 *
 * What it does NOT read: an `<iframe srcdoc>` (a whole document in one attribute), and the values SVG animation sets
 * (`<animate>`'s and `<set>`'s `values`, `from`, `to` and `by`, which can animate an `href`). No page draws either.
 * What they could FETCH the CSP holds instead: a `srcdoc` document inherits the page's policy, and an image or a
 * script an animation points elsewhere is refused by the same `img-src` and `script-src` the page's own answer to,
 * which the width check, reporting every violation, would show. A link an animation pointed elsewhere is not a
 * request, so nothing here or in the CSP stops it: a page that draws `<animate>` must first teach this rule to read it.
 */
export function assertOwnReferences(key, html) {
  const tags = tagsOf(key, html);
  const ids = new Set(idsOf(tags));
  const refs = [...html.matchAll(/url\(\s*([^)]*?)\s*\)/g)].map((m) => ({ attr: "url", ref: m[1].replace(/^["']|["']$/g, ""), tag: m[0] }));
  for (const { tag, attrs } of tags) {
    for (const [attr, value] of attrs) {
      if (attr === "http-equiv") assert.fail(`${key}: a <meta http-equiv> is a header in the page (${tag.slice(0, 120)})`);
      if (value === null) continue;
      if (URL_ATTRS.has(attr)) refs.push({ attr, ref: urlOf(key, value, tag), tag });
      // A srcset is "url width, url width"; a ping is URLs split on spaces.
      if (SRCSET_ATTRS.has(attr)) for (const part of value.split(",")) refs.push({ attr, ref: urlOf(key, part, tag).split(/\s+/)[0], tag });
      if (attr === "ping") for (const part of value.trim().split(/\s+/)) refs.push({ attr, ref: urlOf(key, part, tag), tag });
    }
  }
  assert.ok(refs.length > 5, `${key}: the check sees the page's references`);
  for (const { attr, ref, tag } of refs) {
    const own = /^#([a-z][a-z0-9-]*)$/.exec(ref);
    if (own) assert.ok(ids.has(own[1]), `${key}: ${ref} names an element this page holds`);
    else if (/^\/(?![/\\])/.test(ref)) continue;
    else if (ref.startsWith("mailto:")) {
      // Issue #1743: a To do's message opens in the person's own mail. A link they press, whose words are all encoded, and no other element's.
      assert.equal(attr, "href", `${key}: a mail address belongs only to a link`);
      assert.match(tag, /^<a [^>]*href="mailto:/, `${key}: a mail address belongs only to a link`);
      assert.match(ref, /^mailto:[A-Za-z0-9%@.,_~!'()*-]+\?(?:[a-z]+=[A-Za-z0-9%._~!'()*-]*(?:&|&amp;)?)+$/, `${key}: every word of a mail link is encoded`);
    }
    else if (ref.startsWith("pi-dispatch-open:")) {
      assert.equal(attr, "href", `${key}: opener schemes belong only to anchor links`);
      assert.match(tag, /^<a [^>]*href="[^"]+" rel="noreferrer noopener" target="_blank">$/, `${key}: opener anchor uses the protected outbound shape`);
      assert.doesNotThrow(() => parseSandboxOpenUrl(ref), `${key}: a canonical opener link`);
    }
    else assert.ok(attr === "href" && OUTBOUND_LINK_RE.test(tag), `${key}: ${attr}="${ref}" is neither this console's nor this page's (${tag.slice(0, 120)})`);
  }
}

/**
 * A page's structure (review D3, REQ-OPERATOR-CONSOLE-SCREENS), read off the parsed tags (`tagsOf`, so `id='x'` and
 * `<H1>` count): every id once, exactly one `<main>` and it is `#main` (the skip link's target), one `<h1>`, one icon
 * sprite (an element of class `sprite`), and every live panel (`data-panel`) an element that carries its `id` and
 * `data-panel` and nothing else, so the stream's swap of its inner HTML can never lose a class or a role it had.
 */
export function assertStructure(key, html) {
  const tags = tagsOf(key, html);
  const ids = idsOf(tags);
  const twice = [...new Set(ids.filter((id, i) => ids.indexOf(id) !== i))];
  assert.deepEqual(twice, [], `${key}: every id once`);
  const mains = tags.filter((t) => t.name === "main");
  assert.equal(mains.length, 1, `${key}: one main`);
  assert.deepEqual(idsOf(mains), ["main"], `${key}: the main is #main`);
  assert.equal(tags.filter((t) => t.name === "h1").length, 1, `${key}: one h1`);
  assert.equal(tags.filter((t) => t.attrs.some(([a, v]) => a === "class" && v !== null && v.split(/\s+/).includes("sprite"))).length, 1, `${key}: one sprite`);
  for (const { tag, attrs } of tags.filter((t) => t.attrs.some(([a]) => a === "data-panel"))) {
    // And that it stands open, where the page's address asks for the part behind a line (issue #1712).
    assert.deepEqual(attrs.map(([a]) => a).filter((a) => a !== "data-part-open").sort(), ["data-panel", "id"], `${key}: a panel carries only its id and data-panel (${tag})`);
  }
}

/**
 * No page shows a value it did not have (issue #1361): a missing field drawn as "undefined", a sum of nothing as "NaN", an object as
 * "[object Object]", or "null", which only a custom view's numbers (a hidden box its page is posted) and a file's own JSON and the schema's sentence about it may say. Attributes count: a title is read too (only a
 * title, a label or an alt for "null", which a form's own field may send).
 */
export function assertValuesSaid(key, html) {
  const page = html.replace(/<(script|style|template)\b[^]*?<\/\1>/g, " ").replace(/&quot;: null\b/g, " ").replace(/<div hidden data-view-numbers=[^]*?<\/div>/g, " ").replaceAll("; null for none yet", " ").replace(/ (?!title|aria-label|alt)[a-z-]+="null"/g, " ");
  const found = /[^<>]{0,60}(?:\b(?:undefined|NaN|null|Infinity)\b|\[object )[^<>]{0,40}/.exec(page);
  assert.equal(found?.[0], undefined, `${key} shows a value it does not have`);
}

/** The properties every rendered page holds, whatever it shows. */
export function assertClean(key, html) {
  assertValuesSaid(key, html);
  assert.ok(!CONTROL_RE.test(html), `${key} carries no control byte`);
  const terminalPaths = /<aside data-sandbox-(?:command|target)>[\s\S]*?<\/aside>/g;
  if (/<aside data-sandbox-(?:command|target)>/.test(html)) assert.ok(/\.operator(?:$| |\.html)/.test(key) && /<body[^>]*data-page="(?:run|host|sandboxes)"/.test(html), `${key}: absolute terminal paths belong only to declared operator command/configuration regions`);
  // Issue #1841: where Google's own agent is on a machine, in the line that turns its limits on.
  const agentPaths = /<aside data-agent-path>[\s\S]*?<\/aside>/g;
  if (agentPaths.test(html)) assert.ok(/\.operator(?:$| |\.html)/.test(key) && /<body[^>]*data-page="connections-subscriptions"/.test(html), `${key}: where an agent is on a machine belongs to an operator's Subscriptions alone`);
  assert.doesNotMatch(html.replace(terminalPaths, "").replace(agentPaths, ""), HOST_PATH_RE, `${key} names no path outside a declared terminal command or mapping`);
  // Issue #1743: whom a To do's message goes to, which an operator alone reads. A sample's is in the domain that is nobody's (RFC 2606).
  const written = /\.operator(?:$| |\.html)/.test(key) ? html.replace(/[\w.]+@[\w.-]+\.example\b/g, "") : html;
  assert.doesNotMatch(written, EMAIL_RE, `${key} holds no email address`);
  assert.doesNotMatch(html, ACTIVE_MARKUP_RE, `${key} carries no inline script, style, handler or javascript: link`);
  const host = hostname().split(".")[0];
  if (host.length >= 3) assert.ok(!html.toLowerCase().includes(host.toLowerCase()), `${key} does not name this machine`);
  assertOwnReferences(key, html);
  assertStructure(key, html);
}

/**
 * Each panel `pagePanels` returns is exactly the inner HTML of its element in the page: a screen's `<section>`, or one
 * of the frame's panels (`SHELL_PANEL_IDS`, issue #737), a `<span>`: the Parked count in the navigation, the headline
 * under the title; or a title bar's own (issue #1357: a task's Open on its forge and Message pi; issue #1360: a run's crumbs, title and buttons), a `<div>`.
 */
export function assertPanelsMatch(key, page) {
  assert.ok(page.panels.length > 0, `${key} has panels`);
  for (const { id, html } of page.panels) {
    // A card's ids may hold a digit (WorkAutomation's `p-wa1-`, issue #1359), as the card names them.
    assert.match(id, /^(?:p|cf)-[a-z0-9-]+$/, `${key}: panel id ${id}`);
    // A page of setting up has no menu (issue #1762), so the menu's own have no place there and the script passes them by.
    if (page.html.includes('<div class="wlc">') && SHELL_PANEL_IDS.includes(id)) { assert.ok(!page.html.includes(`id="${id}"`), `${key}: ${id} without a menu`); continue; }
    const tag = SHELL_PANEL_IDS.includes(id) && id !== "p-nav-projects" ? "span" : ["p-nav-projects", "p-wfrc-way", "p-wt-head", "p-wco-head", "p-wamc-head", "p-wlc-head", "p-wsc-head", "p-wfc-head", "p-wjc-head", "p-whc-head", "p-wr-crumbs", "p-wr-title", "p-wr-acts"].includes(id) ? "div" : "section";
    assert.ok(page.html.includes(`<${tag} id="${id}" data-panel>${html}</${tag}>`), `${key}: panel ${id} is the page's ${tag}, byte for byte`);
  }
}
