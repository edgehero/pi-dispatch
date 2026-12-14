import assert from "node:assert/strict";
import { triggersFileVersionFor } from "@edgehero/pi-dispatch/triggers";
import { loadPageData, pagePanels, parsePageQuery, renderPage } from "../../src/console/pages.mjs";
import { readTaskTriggers, taskPlaces } from "../../src/new-task-view.mjs";
import { TASKS_NOW, tasksFleet, tasksSnapshot } from "./task-goldens.mjs";

// New task (issue #1358, the WorkNewTask card) in each of its states: the form on the card's own project; one with every
// choice a form can have; each thing that stands in its place; and every end an ask has. Each is drawn by the page's own load
// over the Tasks board's canned fleet, its choices by the real planner over a triggers file and projects, so what the page
// offers here is what its preview takes.

const PATH = "/etc/pi/triggers.json";
const label = (any, run, on = {}) => ({ on: { type: "label", any, ...on }, run: { kind: "github", flow: "fix", ...run } });
export const NEW_TASK_TRIGGERS = Object.freeze([
  { on: { type: "cron", id: "nightly-tidy", pattern: "0 3 * * *" }, run: { kind: "local", folder: "/srv/site", flow: "tidy", task: "Tidy." } },
  label(["pi:frontend"], { flow: "frontend-fix", provider: "anthropic", model: "claude-sonnet-5-5", maxTurns: 60, image: "pi-job:5.6.1", maxCostUsd: "2.00", resume: true }),
  { on: { type: "comment", phrase: "@pi" }, run: { kind: "github", flow: "fix" } },
]);
/** Four automations on a label, of which two are offered; GitLab's and Azure DevOps' own. */
export const NEW_TASK_MANY = Object.freeze([
  ...NEW_TASK_TRIGGERS,
  label(["pi:fix"], { flow: "fix" }, { all: ["team", "small"] }),
  label(["pi:review"], { flow: undefined, command: "review" }),
  label(["pi:race"], { flow: "fix", replicas: 3 }),
  label(["pi:ui"], { kind: "gitlab", flow: "ui" }),
  label(["pi:ops"], { kind: "azure", flow: "ops", repository: "runbooks", modelSelection: { strategy: "random", candidates: ["openai/gpt-x", "openai/gpt-y"] }, models: ["openai/gpt-x", "openai/gpt-y"], maxCostUsd: "1.00" }),
]);
/** One automation a merge grant merges for, one whose own run may, and one whose grant only watches (shadow mode). */
export const NEW_TASK_MERGES = Object.freeze([
  label(["pi:gate"], { flow: "gate-fix", mergeGrant: { mode: "merge", from: ["label"], paths: ["src/**"], maxFiles: 5, maxLines: 200 }, maxCostUsd: "2.00" }),
  label(["pi:self"], { flow: "self-fix", mayMerge: true, maxCostUsd: "2.00" }),
  label(["pi:shadow"], { flow: "shadow-fix", mergeGrant: { mode: "shadow", from: ["label"], paths: ["src/**"], maxFiles: 5, maxLines: 200 } }),
]);
const PROJECTS = Object.freeze([{ id: "api", members: ["github:acme/api"] }, { id: "web", members: ["github:acme/web"] }, { id: "billing", members: ["github:acme/billing", "gitlab:acme/billing-ui"] }, { id: "docs", members: ["github:acme/docs"] }, { id: "ops", members: ["/srv/site"] }]);
const LONG = "a-repository-whose-name-goes-on-for-as-long-as-a-forge-allows-one-to-go-on-for-and-then-a-little-more-100";
const WIDE = Object.freeze([{ id: "a-project-of-thirty-two-letters1", members: [`github:acme/${LONG}`, "azure:Platform and operations/runbooks"] }, ...PROJECTS, { id: "mobile", members: ["forgejo:acme/mobile"] }, { id: "platform", members: [] }]);

const reserveOf = (run) => (run.maxCostUsd === undefined ? { capMicros: null, dollarsMicros: null } : { capMicros: Math.round(Number(run.maxCostUsd) * 1e6), dollarsMicros: Math.round(Number(run.maxCostUsd) * 1e6) });
const DAY = Object.freeze({ dollars: { rows: [{ ledger: "deployment", window: "day", capMicros: 25_000_000, counterMicros: 15_040_000 }] } });

/** An ask as the worker left it. */
export const ASK = Object.freeze({ v: 1, id: "0123456789abcdef", at: new Date(TASKS_NOW - 40_000).toISOString(), by: "ops", mode: "start", project: "web", member: "github:acme/web", same: "a".repeat(64), automation: { index: 1, digest: "b".repeat(64), flow: "frontend-fix", labels: ["pi:frontend"] }, options: {} });
const at = (ms) => new Date(TASKS_NOW - ms).toISOString();
const taken = { host: "mini1", takenAt: at(30_000) };
const made = { ...taken, ref: "github:acme/web#530", madeAt: at(20_000) };
const settled = { settledAt: at(5_000) };

/** The page's data, as a load for an operator reads it. */
export async function newTaskData({ query = "", triggers = NEW_TASK_TRIGGERS, projects = PROJECTS, snapshot = {}, asked = null, role = "operator", readOnly = false, env = {}, who = { role, readOnly } } = {}) {
  const parsed = parsePageQuery("task-new", new URLSearchParams(query));
  assert.ok(parsed.query, parsed.refusal);
  const s = await tasksSnapshot({ over: { ...DAY, ...(projects === null ? {} : { projects: { projects } }), ...snapshot } });
  const fs = { readFileSync: () => { if (triggers === null) throw Object.assign(new Error("x"), { code: "EACCES" }); return JSON.stringify({ version: triggersFileVersionFor({ triggers }), triggers }); } };
  const deps = {
    fleet: { ...tasksFleet(s), newTask: { read: async () => (asked === "unread" ? { unreadable: "ETIMEDOUT" } : { ask: asked }) } }, now: () => TASKS_NOW, deployment: { folder: "pi-dispatch" }, env,
    work: { ofItem: async (item) => ({ none: true, item }) },
    roadmap: { placeOf: async () => ({ lane: null }) },
    newTask: async (q) => taskPlaces({ projects, triggers: readTaskTriggers({ path: PATH, fs }), query: q, reserveOf }),
  };
  if (triggers !== null) assert.equal(readTaskTriggers({ path: PATH, fs }).unread, undefined, "the sample triggers file loads");
  return { query: parsed.query, data: await loadPageData("task-new", parsed.query, deps, who) };
}

export async function drawNewTask(opts = {}) {
  const { role = "operator", readOnly = false, flash = null } = opts;
  const { query, data } = await newTaskData(opts);
  const ctx = { query, session: { name: role === "operator" ? "ops" : "watcher", role }, data, readOnly, theme: null, flash, maxStreams: 4 };
  const page = await renderPage("task-new", ctx);
  assert.equal(page.status, role === "operator" ? 200 : 403);
  if (role === "operator") for (const { id, html } of await pagePanels("task-new", ctx)) if (id.startsWith("p-wn")) assert.ok(html === "" || String(page.html).includes(`id="${id}" data-panel>${html}</`), `task-new: panel ${id}`);
  return String(page.html);
}
const after = (over, flash = null) => () => drawNewTask({ query: "ask=0123456789abcdef", asked: { ...ASK, ...over }, flash });
/** The done banner the confirm leaves for the next page, which is this one. */
const DONE = Object.freeze({ kind: "task-create", target: "github:acme/web", at: TASKS_NOW - 40_000, by: "ops", auditSeq: 14, summary: "Asked a machine to open an issue on github:acme/web and start its run", undo: "The issue stays on its forge, where nothing is deleted from here; cancel its run on its task.", inverse: null });

export const NEW_TASK_DRAW = Object.freeze({
  "task-new.operator": () => drawNewTask({ query: "project=web" }),
  "task-new.viewer": () => drawNewTask({ role: "viewer" }),
  "task-new-read-only.operator": () => drawNewTask({ readOnly: true }),
  // Two repositories, two automations, one it does not offer for each reason; a second one is a pick of the first's.
  "task-new-choices.operator": () => drawNewTask({ query: "project=billing&automation=4", triggers: NEW_TASK_MANY, snapshot: { hostBudgets: [] } }),
  "task-new-azure.operator": () => drawNewTask({ query: "project=a-project-of-thirty-two-letters1&repository=azure%3APlatform+and+operations%2Frunbooks", triggers: NEW_TASK_MANY, projects: WIDE }),
  "task-new-long.operator": () => drawNewTask({ triggers: [label(["a-label-of-many-letters-that-goes-on-for-a-while-longer-than-a-row"], { flow: "a-flow-with-the-longest-name-that-a-skill-may-have-of-sixty-four", maxCostUsd: "12345.67" })], projects: WIDE, snapshot: { queueCounts: [{ queue: "pi-jobs", paused: true }] } }),
  // An automation whose pull requests pi-dispatch may merge: the form, and a task on its way, as it is and with an option.
  "task-new-merge.operator": () => drawNewTask({ query: "project=web&automation=1", triggers: NEW_TASK_MERGES }),
  "task-new-merge-started.operator": after({ state: "started", ...made, ...settled, automation: { ...ASK.automation, merge: "gate" }, jobId: "gh-console-task-0123456789abcdef" }),
  "task-new-merge-own.operator": after({ state: "started", ...made, ...settled, automation: { ...ASK.automation, merge: "gate" }, options: { maxTurns: 40 }, jobId: "gh-console-task-0123456789abcdef" }),
  "task-new-none.operator": () => drawNewTask({ query: "project=docs", triggers: [] }),
  "task-new-triggers-unread.operator": () => drawNewTask({ query: "project=web", triggers: null }),
  "task-new-folder.operator": () => drawNewTask({ query: "project=ops" }),
  "task-new-no-project.operator": () => drawNewTask({ projects: [] }),
  "task-new-projects-unread.operator": () => drawNewTask({ projects: null }),
  "task-new-other-project.operator": () => drawNewTask({ query: "project=gone" }),
  "task-new-other-repository.operator": () => drawNewTask({ query: "project=billing&repository=github%3Aacme%2Fgone" }),
  "task-new-goal.operator": () => drawNewTask({ query: "project=web&goal=1" }),
  // What became of one, in every state it can be in.
  "task-new-pending.operator": after({ state: "pending" }, DONE),
  "task-new-taken.operator": after({ state: "taken", ...taken }),
  "task-new-made.operator": after({ state: "made", ...made }),
  "task-new-started.operator": after({ state: "started", ...made, ...settled, jobId: "gh-console-task-0123456789abcdef" }),
  "task-new-theirs.operator": after({ state: "started", ...made, ...settled, jobId: "gh-4f0e", theirs: true }),
  "task-new-unlabelled.operator": after({ state: "started", ...made, ...settled, jobId: "gh-console-task-0123456789abcdef", why: "label-failed", status: 403 }),
  "task-new-opened.operator": after({ state: "opened", ...made, ...settled, mode: "open", automation: undefined }),
  "task-new-unstarted.operator": after({ state: "unstarted", ...made, ...settled, why: "not-finished" }),
  "task-new-refused.operator": after({ state: "refused", ...taken, ...settled, why: "forge-refused", status: 403 }),
  "task-new-changed.operator": after({ state: "refused", ...settled, why: "automation-changed" }),
  "task-new-unknown.operator": after({ state: "unknown", ...taken, ...settled, why: "no-answer" }),
  "task-new-expired.operator": after({ state: "expired", ...settled, why: "no-host" }),
  "task-new-gone.operator": () => drawNewTask({ query: "ask=0123456789abcdef" }),
  "task-new-unread.operator": () => drawNewTask({ query: "ask=0123456789abcdef", asked: "unread" }),
});
export const NEW_TASK_PANEL_STATES = Object.freeze(Object.keys(NEW_TASK_DRAW));
