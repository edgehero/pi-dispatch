/** #750: trigger states outside the fixture deployment, drawn by production renderers. */
import { councilOf } from "./council-fixture.mjs";
import assert from "node:assert/strict";
import { TURNS_REFUSED } from "../../src/trigger-environment-plans.mjs";
import { html } from "../../src/console/html.mjs";
import { NOW } from "../../../launch/fixture-deployment.mjs";
import { loadPageData, renderPage } from "../../src/console/pages.mjs";
import { normalizeTriggerForDisplay } from "../../src/read-model.mjs";
import { noSnapshotFleet } from "./no-snapshot.mjs";
const cron = {
  type: "cron",
  index: 0,
  id: "nightly",
  flow: "tidy",
  pattern: "0 3 * * *",
  task: true,
  backend: "openshell",
  stalls: 1,
};
export async function triggerGolden({
  trigger = cron,
  role = "operator",
  invalid = false,
  editor = false,
  forges = ["github", "gitlab"],
  githubRestart = false,
  localEventStatus,
  skew = null,
  mergeGate = null,
  // Issue #834: the digest of the entry the page drew (`triggerGets.pageDigest`), which the grant's mode switch sends.
  pageDigest = null,
  // Issue #1309: the write the page was read again after, whose done banner it draws.
  flash = null,
  // Issue #1355: the projects its event's repositories are in, and what was read of their skills and of a folder's.
  projects = null,
  skills = null,
  folderSkills = null,
  hosts = null,
  // Issue #1309: what the trigger's follow-ups did (`followUpTotals`' answer), and a console that takes no changes.
  followUpTotals = null,
  readOnly = false,
  // Issue #1359: which of the automation's tabs to draw (`TRIGGER_PAGES`), its Overview by default.
  page = "trigger",
} = {}) {
  const snapshot = {
    readAt: NOW,
    ...(projects ? { projects: { projects } } : {}),
    ...(hosts ? { hostBudgets: hosts.map((host) => ({ name: host })) } : {}),
    triggers: invalid ? { invalid: true } : { triggers: [trigger] },
    triggerTasks: { 0: "Review the repository safely." },
    triggerInstructions: { 0: "Keep changes focused." },
    runs: [],
    ...(localEventStatus ? { localEventStatuses: { 0: { status: localEventStatus } } } : {}),
    waiting: { rows: [] },
    schedulers: [],
    settings: { overlay: {} },
    ...(invalid ? { doctorSelf: "build3", doctor: { hosts: [{ name: "build3", ageMs: 120000, checks: [{ id: "triggers.file", level: "fail", label: "trigger 5: once needs number", fix: "Set on.number before re-arming the trigger" }] }] } } : {}),
  };
  const name = editor ? "trigger-add" : page;
  const query = editor ? {} : { index: 0 };
  const data = await loadPageData(
    name,
    query,
    {
      now: () => NOW,
      // `skew`: what the fleet reader's trigger skew read answers (`readTriggerSkew`), for a page that names jobs in line.
      fleet: { snapshot: async () => snapshot, ...(skew ? { triggerSkew: async () => skew } : {}), ...(skills ? { skills: { read: async () => skills } } : {}), ...(followUpTotals ? { followUpTotals: async () => followUpTotals } : {}) },
      ...(folderSkills ? { folderSkills } : {}),
      // Issue #834: what the merge gate's journal read answers for a trigger that holds a grant.
      ...(mergeGate ? { mergeGate } : {}),
      triggerEditor: () => ({
        limits: { idleMinutes: 15, stallMinutes: null, maxMinutes: null, capUsd: null, dayJobs: null, dayTokens: null, dayUsd: null },
        backends: [
          {
            name: "local",
            serves: {
              liveTranscript: "yes",
              steering: "yes",
              recovery: "yes",
              sandboxShell: "yes",
            },
          },
        ],
        forges,
        ...(githubRestart ? { githubRestart } : {}),
        flows: [{ name: "tidy", tier: "repository" }],
        defaults: { backend: "local", maxTurns: 30, mayMerge: false, privateEndpoints: "none" },
      }),
      triggerFireCheck: () => ({
        refusal: "The schedule is not served by this deployment's queue.",
      }),
    },
    { role, readOnly },
  );
  if (pageDigest !== null) data.triggerGets = { ...(data.triggerGets ?? {}), pageDigest };
  return (
    await renderPage(name, { query, session: { name: "ops", role }, data, readOnly, flash })
  ).html;
}
/**
 * Issue #962: a trigger's page over a Valkey that does not answer, the snapshot and the hosts' doctor runs alike. The
 * row and its bundle come from the files; what only Valkey holds is said as not read, never as none.
 */
async function triggerNoSnapshot(name = "trigger-edit") {
  const entry = { on: { type: "cron", id: "nightly", pattern: "0 3 * * *" }, run: { kind: "local", folder: "/srv/shop", flow: "tidy", task: "tidy up" } };
  const text = `${JSON.stringify({ triggers: [entry], secretBundles: { shop: { profile: "shop", ref: "shop/env", project: "shop" } } }, null, 2)}\n`;
  const down = async () => { throw new Error("Valkey does not answer"); };
  const fileViews = () => ({
    triggers: { path: "/deployment/triggers.json", count: 1, triggers: [{ ...normalizeTriggerForDisplay(entry), index: 0 }], secretBundles: [{ id: "shop", profile: "shop", project: "shop", forkReviews: false, endpoints: [] }] },
    projects: { projects: [{ id: "shop", members: ["/srv/shop"] }] },
    settings: { path: "/deployment/settings.json", overlay: {} },
    schedulerStallMax: 2,
  });
  const query = name.startsWith("trigger-") && name !== "trigger-add" ? { index: 0 } : {};
  const data = await loadPageData(name, query, {
    now: () => NOW, env: {}, fleet: noSnapshotFleet({ fileViews }), hostLoads: down,
    paths: { triggersPath: "/deployment/triggers.json" }, fs: { readFileSync: () => text },
    triggerEditor: () => ({ limits: { idleMinutes: 15, stallMinutes: null, maxMinutes: null, capUsd: null, dayJobs: null, dayTokens: null, dayUsd: null }, backends: [{ name: "local", serves: { liveTranscript: "yes", steering: "yes", recovery: "yes", sandboxShell: "yes" } }], forges: ["github"], flows: [{ name: "tidy", tier: "repository" }], defaults: { backend: "local", maxTurns: 30 } }),
  }, { role: "operator" });
  return (await renderPage(name, { query, session: { name: "ops", role: "operator" }, data })).html;
}
/** Issue #834: a cron run on a repository holding a merge grant, as the display carries it. */
const GRANTED = { type: "cron", index: 0, id: "docs", flow: "tidy", pattern: "0 3 * * *", task: true, forge: "github", repository: "acme/web", mergeGrant: { mode: "shadow", from: ["cron"], paths: ["docs/**"], maxFiles: 10, maxLines: 300, allowManifests: false, checksWaitMinutes: 120, review: { flow: "review", maxCostUsd: "0.30" } } };
export const TRIGGER_DRAW = {
  "trigger-no-snapshot.operator": () => triggerNoSnapshot(),
  // Issue #988: the page that adds one, over the same deployment that could not be read: it offers no change.
  "trigger-add-no-snapshot.operator": () => triggerNoSnapshot("trigger-add"),
  "trigger-editor-no-webhook.operator": () => triggerGolden({ editor: true, forges: [] }),
  // Issue #879: the first GitHub trigger of a receiver that started without a GitHub route.
  "trigger-editor-github-restart.operator": () => triggerGolden({ editor: true, forges: ["github", "gitlab"], githubRestart: true }),
  // Issue #1359: its schedule and Fire now on its History tab, its sandbox on its Edit tab.
  "trigger-cron.operator": () => triggerGolden({ page: "trigger-history" }),
  "trigger-cron-edit.operator": () => triggerGolden({ page: "trigger-edit" }),
  // Issue #1359: what starts it and what it runs on its Edit tab; its generations, with its runs, on its History tab.
  ...Object.fromEntries([["trigger-local-event.operator", "trigger-edit"], ["trigger-local-event-history.operator", "trigger-history"]].map(([name, page]) => [name, () => triggerGolden({
    page,
    trigger: { type: "pull_request", index: 0, forge: "github", runKind: "local", id: "maintain-prs", action: ["review_submitted"], folder: "/srv/maintenance", command: "maintain-prs", worker: "build1", debounceSeconds: 10, reviewAuthors: ["reviewer-app[bot]"] },
    localEventStatus: { current: { jobId: "event-current", phase: "running", count: 3, dueAt: NOW - 60000 }, next: { jobId: "event-followup", phase: "pending", count: 2, dueAt: NOW + 10000 } },
  })])),
  // Issue #1242: whether the project's council looks at this trigger's requests first, its switch on and off, and as a viewer reads it.
  ...Object.fromEntries([["trigger-council.operator", {}], ["trigger-council-off.operator", { council: false }]].map(([name, over]) => [name, () => triggerGolden({ page: "trigger-edit", pageDigest: "a".repeat(64), projects: [{ id: "api", members: ["github:acme/api"], council: councilOf() }], trigger: { type: "label", index: 0, forge: "github", flow: "fix", any: ["pi"], ...over } })])),
  // Issue #1359: an automation with a name of its own that is switched off: the name is its title, what is off says so first, and
  // the switch is a person's on a console that takes changes.
  ...Object.fromEntries(["operator", "viewer"].map((role) => [`trigger-off.${role}`, () => triggerGolden({ role, ...(role === "operator" && { pageDigest: "a".repeat(64) }), trigger: { type: "label", index: 0, name: "Frontend fixes", off: true, forge: "github", flow: "fix", any: ["pi:frontend"] } })])),
  // Issue #1359: its By hand row and whom it trusts on its Edit tab; what a change does to its jobs in line on its History tab.
  "trigger-may-merge.operator": () => triggerGolden({ page: "trigger-edit", trigger: { type: "label", index: 0, forge: "github", flow: "fix", any: ["pi"], instructions: true, mayMerge: true } }),
  // Issue #1359 row 4: with a job in line, which is when History says what a change does to one.
  "trigger-may-merge-history.operator": () => triggerGolden({ page: "trigger-history", trigger: { type: "label", index: 0, forge: "github", flow: "fix", any: ["pi"], instructions: true, mayMerge: true }, skew: { rows: [{ jobId: "gh-4f21", queue: "pi-jobs", reason: "merge-policy-changed" }], queued: [{ jobId: "gh-4f21", queue: "pi-jobs" }], incomplete: false } }),
  // Issue #834: a cron run on a repository with a merge grant in shadow mode, and the gate's decisions on its runs.
  "trigger-merge-grant.operator": () => triggerGolden({ page: "trigger-merging", pageDigest: "a".repeat(64), trigger: GRANTED, mergeGate: { journal: async () => ({ decisions: [], counts: { wouldMerge: 6, left: 2, waiting: 1, agreed: 5, disagreed: 1, pending: 2 }, total: 9 }), stopOf: async () => ({ row: null }) } }),
  // Issue #1228: the stop every worker reads, holding: a banner, and Resume merging for a person.
  "trigger-merge-grant-stopped.operator": () => triggerGolden({ page: "trigger-merging", pageDigest: "a".repeat(64), trigger: GRANTED, mergeGate: { journal: async () => ({ decisions: [], counts: { wouldMerge: 6, left: 2, waiting: 1, agreed: 5, disagreed: 1, pending: 2 }, total: 9 }), stopOf: async () => ({ row: { by: "ops", at: Date.UTC(2026, 9, 8, 15, 0) } }) } }),
  "trigger-merge-grant.viewer": () => triggerGolden({ page: "trigger-merging", pageDigest: "a".repeat(64), trigger: GRANTED, role: "viewer", mergeGate: { journal: async () => ({ decisions: [], counts: { wouldMerge: 6, left: 2, waiting: 1, agreed: 5, disagreed: 1, pending: 2 }, total: 9 }) } }),
  "trigger-merge-grant-unread.operator": () => triggerGolden({ page: "trigger-merging", pageDigest: "a".repeat(64), trigger: { ...GRANTED, mergeGrant: { ...GRANTED.mergeGrant, allowManifests: true, method: "squash" } }, mergeGate: { journal: async () => ({ unread: true }) } }),
  // Issue #1078: jobs in line the file refuses now, one by its random pool and one by a field it lacks.
  "trigger-pool-refused.operator": () => triggerGolden({
    page: "trigger-history",
    trigger: { type: "label", index: 0, forge: "github", flow: "fix", any: ["pi"], models: ["google/gemini-2.5-flash"], modelSelection: { strategy: "random", candidates: ["google/gemini-2.5-flash"] } },
    skew: { rows: [{ jobId: "gh-4f21", queue: "pi-jobs", reason: "model-selection-policy-changed" }, { jobId: "gh-c9e1", queue: "pi-jobs", field: "mcp" }], queued: [{ jobId: "gh-4f21", queue: "pi-jobs" }, { jobId: "gh-c9e1", queue: "pi-jobs" }], incomplete: false },
  }),
  // Issue #1135: the three shapes a refused job's row takes, each worded as the edit preview words it: a field the job lacks,
  // its wait conditions, and the worker's own reason.
  "trigger-refused.operator": () => triggerGolden({
    page: "trigger-history",
    trigger: { type: "label", index: 0, forge: "github", flow: "fix", any: ["pi"], models: ["google/gemini-2.5-flash"], modelSelection: { strategy: "random", candidates: ["google/gemini-2.5-flash"] }, mcp: ["docs"] },
    skew: { rows: [{ jobId: "gh-4f21", queue: "pi-jobs", reason: "model-selection-policy-changed" }, { jobId: "gh-7a20", queue: "pi-jobs", conditions: 2 }, { jobId: "gh-c9e1", queue: "pi-jobs", field: "mcp" }], queued: [{ jobId: "gh-4f21", queue: "pi-jobs" }, { jobId: "gh-7a20", queue: "pi-jobs" }, { jobId: "gh-c9e1", queue: "pi-jobs" }], incomplete: false },
  }),
  // Issue #1140: a continuation in line the file refuses now, by the question check's reason, beside one a field refuses.
  "trigger-question-refused.operator": () => triggerGolden({
    page: "trigger-history",
    trigger: { type: "comment", index: 0, forge: "github", flow: "fix", phrase: "@pi", awaitInput: true },
    skew: { rows: [{ jobId: "gh-c9e1", queue: "pi-jobs", field: "mcp" }, { jobId: "gh-question-4f21a9c03b7e-1", queue: "pi-jobs", reason: "question-policy-changed" }], queued: [{ jobId: "gh-c9e1", queue: "pi-jobs" }, { jobId: "gh-question-4f21a9c03b7e-1", queue: "pi-jobs" }], incomplete: false },
  }),
  // Issue #1141: a gated trigger's job in line the file refuses now by the approval check's reason, and what a change does
  // to its approvals; a trigger that may merge, its job refused by the merge check's.
  "trigger-approval-refused.operator": () => triggerGolden({
    page: "trigger-history",
    trigger: { type: "label", index: 0, forge: "github", flow: "deploy", any: ["pi:gate"], resume: true, gates: ["deploy:staging"], maxCostUsd: "1.5" },
    skew: { rows: [{ jobId: "gh-4f21", queue: "pi-jobs", reason: "approval-policy-changed" }], queued: [{ jobId: "gh-4f21", queue: "pi-jobs" }], incomplete: false },
  }),
  "trigger-merge-refused.operator": () => triggerGolden({
    page: "trigger-history",
    trigger: { type: "label", index: 0, forge: "github", flow: "land", any: ["pi:merge"], mayMerge: true },
    skew: { rows: [{ jobId: "gh-4f21", queue: "pi-jobs", reason: "merge-policy-changed" }], queued: [{ jobId: "gh-4f21", queue: "pi-jobs" }], incomplete: false },
  }),
  // Issue #918: a trigger whose jobs may reach a device: the By hand row, at the end, and nothing else moves.
  "trigger-private-endpoints.operator": () => triggerGolden({ page: "trigger-edit", trigger: { type: "label", index: 0, forge: "github", flow: "fix", any: ["hil"], privateEndpoints: ["dev-board"] } }),
  // Issue #1293 (PR 7): with the digest of the entry the page drew, so Arm again and Set by a person here's forms are drawn.
  "trigger-spent.operator": () =>
    triggerGolden({
      page: "trigger-history",
      pageDigest: "b".repeat(64),
      trigger: {
        type: "issue",
        index: 0,
        action: ["closed"],
        flow: "close",
        forge: "github",
        number: 42,
        once: true,
        disarmed: { jobId: "gh-spent" },
        instructions: true,
      },
    }),
  "trigger-file-invalid.operator": () => triggerGolden({ page: "trigger-history", invalid: true }),
  "trigger-readonly.viewer": () => triggerGolden({ page: "trigger-history", role: "viewer" }),
  "trigger-editor-refusals.operator": async () => {
    let page = String(await triggerGolden({ editor: true }));
    // Issue #1359: New automation's own planner refuses a turn limit that is none, in the card's words, under its field.
    const error = `${TURNS_REFUSED}.`;
    // Issue #1710: New automation's Turns line, opened, as a refusal under its field opens it (the script's `fieldErrors`).
    const limits = /<details id="wanc-turns" data-setting/g;
    assert.equal([...page.matchAll(limits)].length, 1, "one Turns line to open");
    page = page.replace(limits, '$& open');
    const control = /<input\b[^>]*name="maxTurns"[^>]*>/g;
    assert.equal([...page.matchAll(control)].length, 1, "one maxTurns control to refuse");
    page = page.replace(control, tag => tag.replace(/value="[^"]*"/, 'value="0"').replace(/<input/, '<input aria-invalid="true" aria-describedby="trigger-turns-error"'));
    const slot = /<p class="field__err" data-field-error="maxTurns" hidden><\/p>/g;
    assert.equal([...page.matchAll(slot)].length, 1, "one inline error slot");
    return page.replace(slot, String(html`<p class="field__err" id="trigger-turns-error" data-field-error="maxTurns">${error} Nothing was changed.</p>`));
  },
};
export const TRIGGER_PANEL_STATES = Object.freeze(Object.keys(TRIGGER_DRAW));
