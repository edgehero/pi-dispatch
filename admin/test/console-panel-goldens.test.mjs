import { SETUP_PANEL_STATES } from "./helpers/setup-goldens.mjs";
import { NEEDS_WORDS_OF_PAGE } from "../src/console/panels/needs.mjs";
import { NETWORK_PANEL_STATES } from "./helpers/network-goldens.mjs";
import { OUTCOMES_PANEL_STATES } from "./helpers/outcome-goldens.mjs";
import { MODELS_PANEL_STATES } from "./helpers/models-goldens.mjs";
import { AUTOMATIONS_PANEL_STATES } from "./helpers/automations-goldens.mjs";
import { POOLS_PANEL_STATES } from "./helpers/pools-goldens.mjs";
import { ANSWERER_PANEL_STATES, AGENT_WRITES_DRAW } from "./helpers/answerer-goldens.mjs";
import { SANDBOX_PANEL_STATES } from "./helpers/sandbox-goldens.mjs";
import { UPDATES_CONFIRM_STATES, UPDATES_PANEL_STATES } from "./helpers/updates-goldens.mjs";
import { DEVICES_PANEL_STATES } from "./helpers/devices-goldens.mjs";
import { ZERO_TOUCH_PANEL_STATES } from "./helpers/zero-touch-goldens.mjs";
import { CONFIGURATION_PANEL_STATES } from "./helpers/configuration-goldens.mjs";
import { TRIGGER_LIST_PANEL_STATES } from "./helpers/trigger-list-goldens.mjs";
import { EVENT_CHECK_PANEL_STATES } from "./helpers/event-check-goldens.mjs";
import { MAP_PANEL_STATES } from "./helpers/automation-map-goldens.mjs";
import { test } from "node:test";
import assert from "node:assert/strict";
import { TRIGGER_PANEL_STATES } from "./helpers/trigger-goldens.mjs";
import { SPEND_PANEL_STATES } from "./helpers/spend-goldens.mjs";
import { WORKSPACE_PANEL_STATES } from "./helpers/workspace-goldens.mjs";
import { LOADED_PANEL_STATES } from "./helpers/loaded-goldens.mjs";
import { TRIGGER_GETS_PANEL_STATES } from "./helpers/trigger-gets-goldens.mjs";
import { FAULT_PANEL_STATES } from "./helpers/fault-goldens.mjs";
import { FLEET_PANEL_STATES } from "./helpers/fleet-goldens.mjs";
import { RESIDENTS_PANEL_STATES } from "./helpers/residents-goldens.mjs";
import { KEPT_DRAW } from "./helpers/kept-goldens.mjs";
import { RUN_ENDED_DRAW } from "./helpers/run-ended-goldens.mjs";
import { RUN_ACTIONS_DRAW } from "./helpers/run-actions-goldens.mjs";
import { RUN_LIVE_DRAW } from "./helpers/run-live-goldens.mjs";
import { LOGIN_WAITS_DRAW } from "./helpers/login-waits-goldens.mjs";
import { ARTIFACT_PANEL_STATES } from "./helpers/artifact-goldens.mjs";
import { CHAT_PANEL_STATES } from "./helpers/chat-goldens.mjs";
import { MARKS_PANEL_STATES } from "./helpers/marks-goldens.mjs";
import { ROADMAP_PANEL_STATES, keptContext } from "./helpers/roadmap-goldens.mjs";
import { ROADMAP_UPDATE_PANEL_STATES } from "./helpers/roadmap-update-goldens.mjs";
import { TIMELINE_PANEL_STATES } from "./helpers/timeline-goldens.mjs";
import { HOURS_PANEL_STATES } from "./helpers/hours-goldens.mjs";
import { SKILLS_PANEL_STATES } from "./helpers/skills-goldens.mjs";
import { COUNCIL_PANEL_STATES } from "./helpers/council-goldens.mjs";
import { COUNCIL_REQUEST_STATES } from "./helpers/council-requests.mjs";
import { LISTS_PANEL_STATES, listsContext } from "./helpers/list-goldens.mjs";
import { COUNCIL_SETTINGS_PANEL_STATES } from "./helpers/council-settings-goldens.mjs";
import { TASKS_PANEL_STATES } from "./helpers/task-goldens.mjs";
import { PROJECT_VIEW_PANEL_STATES } from "./helpers/project-view-goldens.mjs";
import { PROJECT_PAGE_STATES } from "./helpers/project-page-goldens.mjs";
import { PROJECT_KNOWLEDGE_STATES } from "./helpers/project-knowledge-goldens.mjs";
import { PROJECT_PROGRESS_STATES } from "./helpers/project-progress-goldens.mjs";
import { GOALS_PAGE_STATES } from "./helpers/goals-goldens.mjs";
import { ROADMAP_BY_GOAL_STATES } from "./helpers/roadmap-by-goal-goldens.mjs";
import { CHAT_VIEW_STATES } from "./helpers/chat-proposed-view-goldens.mjs";
import { PROJECT_VIEWS_STATES } from "./helpers/project-views-page-goldens.mjs";
import { FOLLOW_DRAW } from "./helpers/follow-up-goldens.mjs";
import { NEEDS_PANEL_STATES } from "./helpers/needs-goldens.mjs";
import { DECISIONS_PANEL_STATES } from "./helpers/decision-goldens.mjs";
import { COUNCIL_SET_PANEL_STATES } from "./helpers/council-set-goldens.mjs";
import { QUESTION_SET_PANEL_STATES } from "./helpers/question-set-goldens.mjs";
import { CHANGE_PANEL_STATES } from "./helpers/protected-change-goldens.mjs";
import { FINISH_PANEL_STATES } from "./helpers/finish-goldens.mjs";
import { PAUSE_PANEL_STATES } from "./helpers/pause-goldens.mjs";
import { END_PANEL_STATES } from "./helpers/end-goldens.mjs";
import { CHAIN_PANEL_STATES } from "./helpers/chain-goldens.mjs";
import { MAIN_PANEL_STATES } from "./helpers/main-check-goldens.mjs";
import { WORK_SET_PANEL_STATES } from "./helpers/work-set-goldens.mjs";
import { PROJECT_SETTINGS_PANEL_STATES } from "./helpers/project-settings-goldens.mjs";
import { PROJECT_SETTINGS_CONFIRM_STATES } from "./helpers/project-settings-previews.mjs";
import { SETTLED_PANEL_STATES } from "./helpers/settled-goldens.mjs";
import { TODO_ACTS_PANEL_STATES } from "./helpers/todo-acts-goldens.mjs";
import { TASK_PAGE_STATES } from "./helpers/task-page-goldens.mjs";
import { NEW_TASK_PANEL_STATES } from "./helpers/new-task-goldens.mjs";
import { GOAL_PANEL_STATES } from "./helpers/goal-goldens.mjs";
import { FOLDER_TASK_PANEL_STATES } from "./helpers/folder-task-goldens.mjs";
import { AUTOMATION_PANEL_STATES } from "./helpers/automation-page-goldens.mjs";
import { STARTERS_PANEL_STATES } from "./helpers/starters-goldens.mjs";
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { CONFIRM_SLOT_ID } from "../src/console/confirm-view.mjs";
import { ENDED_REASONS } from "../src/console/session-ends.mjs";
import { LIVE_NOTES, READ_ONLY_TITLE } from "../src/console/shell.mjs";
import { RESTART_TITLE } from "../src/console/restart-notice.mjs";
import { UNDO_SENTENCES } from "../src/console/actions.mjs";
import { PERSON_CHANGED } from "../src/console/server.mjs";
import { DEFER_BUCKETS } from "@edgehero/pi-dispatch/defer-reasons";
import { WAIT_BUCKET_WORDS } from "../src/console/panels/common.mjs";
import { FREE_SLOT_TEXT, HOST_NO_EXPIRY_TEXT } from "../src/console/panels/overview.mjs";
import { assertClean } from "./helpers/console-pages-harness.mjs";
import { WORKER_NAME_RE } from "@edgehero/pi-dispatch/config";
import { WATCH_PANEL_STATES } from "./helpers/watch-goldens.mjs";
import { DISPATCHER_PANEL_STATES } from "./helpers/dispatcher-goldens.mjs";
import { CREDENTIAL_PAGE_GOLDENS } from "./helpers/credentials-goldens.mjs";
import { SETTINGS_DRAW } from "./helpers/settings-goldens.mjs";
import { ELSEWHERE_CONFIRM_STATES, FILE_FORM_CONFIRM_STATES, LONG_NAMES, MODEL_ROLE_CONFIRM_STATES, PANELS, PANEL_STATES, RUN_PANEL_STATES, TRIGGER_GETS_CONFIRM_STATES, renderPanelStates } from "./helpers/panel-goldens.mjs";
import { renderPage } from "../src/console/pages.mjs";
import { CRON_ID_MAX } from "@edgehero/pi-dispatch/triggers";

/**
 * The panel goldens (issue #737): every state of a page the fixture deployment cannot reach (each confirm state,
 * the banner after a write, each live note, the read-only banner, a damaged audit chain, every sign-in notice and the
 * one-time link's states), drawn as a whole page by `helpers/panel-goldens.mjs` (its header says how) and pinned byte
 * for byte as `admin/test/fixtures/console/panels/<state>.<role>.html`. Pure: no Valkey, so it runs everywhere; the
 * width check loads every file here as it loads the screens' goldens.
 *
 *   UPDATE_CONSOLE_FIXTURES=1 node --test test/console-panel-goldens.test.mjs    rewrite them from this render
 *
 * (then read the diff: each file IS the page a person sees in that state).
 */

const update = process.env.UPDATE_CONSOLE_FIXTURES === "1";
const rendered = renderPanelStates();

test("the panel goldens are the states the cards name, by name: the ledgers and the width check read them so", () => {
  const confirm = ["previewing", "preview", "preview-paid", "preview-widening", "preview-danger", "unchanged", "bulk-preview", "bulk-results", "refused-preview", "refused-confirm", "preview-long-line", "preview-long-names", "preview-long-queue", "refused-partial", "refused-person", "preview-cancel-queued", "preview-start-now", "preview-cooldown-clear", "refused-started", "secret-shown", "done", "done-rerun", "done-no-undo"].map((s) => `confirm-${s}.operator`);
  const live = ["reconnecting", "not-live", "signed-out", "stale", "kept-still"].map((s) => `live-${s}.operator`);
  const signIn = [...ENDED_REASONS.map((r) => `login-ended-${r}.anonymous`), ...["wrong", "code", "rate", "tokens", "audit", "other"].map((k) => `login-refused-${k}.anonymous`), "login-unreachable.anonymous", "login-lan.anonymous"];
  // The link page: its two states the script switches to, then each notice it can show (signin.mjs LINK_NOTICES).
  const link = ["login-code-used.anonymous", "login-code-expired.anonymous", "login-code-signed-in.anonymous", "login-code-nocode.anonymous", ...["rate", "tokens", "audit", "other"].map((k) => `login-code-refused-${k}.anonymous`), "login-code-unreachable.anonymous"];
  // The overview's states (issue #737): all clear and the first run for both roles where the role changes the page, the
  // waitlists with each kind of wait alone (`DEFER_BUCKETS`), and the two hosts the registry has something to say of.
  // Issue #917: and an owner decision a review asked, for both roles; issue #1166: and a question a resident asked.
  // Issue #1356: the machinery's own states are drawn on the System page, where it now stands, under their names.
  // Issue #1356: and Needs you with an operator's request texts, and as a viewer reads it.
  // Issue #1356: and Home's Last 7 days on Today.
  // Issue #1360: and System with its problems, for both roles and on a read-only console, paused, and with reads that failed.
  const overview = ["needs-you-texts.operator", "needs-you-texts.viewer", "needs-you-images.operator", "needs-you-images.viewer", "overview-all-clear.operator", "overview-all-clear.viewer", "overview-week-merged.operator", "overview-full.operator", "overview-full.viewer", "overview-looks.viewer", "overview-week-merged-part.viewer", "overview-week-merged-early.operator", "overview-week-not-started.operator", "overview-week-not-followed.viewer", "overview-week-unread.operator", "overview-week-today.operator", "system-problems.operator", "system-problems.viewer", "system-repaired.operator", "system-repaired-alone.operator", "system-repaired-alone.viewer", "system-machine-away.operator", "system-machine-away.viewer", "overview-machine-away.operator", "system-readonly.operator", "system-paused.operator", "system-pauses-on.operator", "system-none-scheduled.viewer", "system-disk-held.operator", "system-unread.operator", "system-unread.viewer", "system-all-clear.operator", "system-all-clear.viewer", "overview-question.operator", "overview-question.viewer", "overview-question-resident.operator", "overview-question-resident-request.operator", "overview-question-resident.viewer", "setup-nothing-ready.operator", "setup-partial.operator", "setup-partial.viewer", "setup-connected.operator", "setup-unplaced.operator", "setup-chosen.operator", "setup-chosen-failed.operator", "setup-connected.viewer", ...DEFER_BUCKETS.map((b) => `waitlist-${b}.operator`), "system-host-skew.operator", "system-host-no-expiry.operator", "overview-host-long-names.operator", "system-host-long-names.operator", "overview-running-unread.operator", "overview-no-snapshot.operator", "system-no-snapshot.operator", "overview-snapshot-error.operator"];
  // The runs page's footer states, the run-not-found page for both roles and for a
  // short link (issue #882: none found, and a queue that could not be read), and three
  // more bars: a preview the fleet did not answer in time, a resume over a scan that did not finish, and one over more
  // paused queues than a sentence names.
  const runs = ["runs-mirror-off.operator", "runs-full.operator", "runs-full.viewer", "runs-delivered-part.operator", "runs-delivered-not-started.viewer", "runs-delivered-off.operator", "runs-delivered-unread.viewer", "runs-delivered-none.operator", "runs-no-change.operator", "runs-no-change.viewer", "runs-readonly.operator", "runs-asks-none.operator", "runs-asks-not-started.operator", "runs-asks-part.operator", "runs-asks-unread.operator", "runs-touched.operator", "runs-mirror-degraded.operator", "runs-truncated.operator", "runs-unreadable.viewer", "runs-empty.viewer", "runs-unknown-reason.viewer", "runs-outage.viewer"];
  const more = ["run-not-found.operator", "run-not-found.viewer", "run-path-not-found.operator", "run-path-unknown.operator", "confirm-refused-timeout.operator", "confirm-preview-resume-incomplete.operator", "confirm-preview-many-queues.operator"];
  assert.deepEqual([...PANEL_STATES], [...SETUP_PANEL_STATES, ...ANSWERER_PANEL_STATES, ...Object.keys(AGENT_WRITES_DRAW), ...SANDBOX_PANEL_STATES, ...UPDATES_PANEL_STATES, ...UPDATES_CONFIRM_STATES, ...DEVICES_PANEL_STATES, ...WORKSPACE_PANEL_STATES, ...LOADED_PANEL_STATES, ...TRIGGER_GETS_PANEL_STATES, ...TRIGGER_GETS_CONFIRM_STATES, ...MODELS_PANEL_STATES, ...POOLS_PANEL_STATES, ...AUTOMATIONS_PANEL_STATES, ...OUTCOMES_PANEL_STATES, ...NETWORK_PANEL_STATES, ...MODEL_ROLE_CONFIRM_STATES, ...FILE_FORM_CONFIRM_STATES, ...ZERO_TOUCH_PANEL_STATES, ...CONFIGURATION_PANEL_STATES, ...Object.keys(SETTINGS_DRAW), ...Object.keys(CREDENTIAL_PAGE_GOLDENS), ...TRIGGER_LIST_PANEL_STATES, ...EVENT_CHECK_PANEL_STATES, ...MAP_PANEL_STATES, ...TRIGGER_PANEL_STATES, ...SPEND_PANEL_STATES, ...FLEET_PANEL_STATES, ...FAULT_PANEL_STATES, ...RESIDENTS_PANEL_STATES, ...ARTIFACT_PANEL_STATES, ...Object.keys(KEPT_DRAW), ...Object.keys(RUN_ENDED_DRAW), ...Object.keys(RUN_ACTIONS_DRAW), ...Object.keys(RUN_LIVE_DRAW), ...Object.keys(LOGIN_WAITS_DRAW), "artifact-ask-preview.operator", "artifact-ask-viewer.viewer", "kept-pages-unpin.operator", ...CHAT_PANEL_STATES, "chat-ask-preview.operator", "chat-answer-refused.operator", ...MARKS_PANEL_STATES, ...ROADMAP_PANEL_STATES, ...ROADMAP_UPDATE_PANEL_STATES, ...TIMELINE_PANEL_STATES, ...HOURS_PANEL_STATES, ...SKILLS_PANEL_STATES, ...WATCH_PANEL_STATES, ...DISPATCHER_PANEL_STATES, ...COUNCIL_PANEL_STATES, ...COUNCIL_REQUEST_STATES, ...LISTS_PANEL_STATES, ...PROJECT_VIEW_PANEL_STATES, ...PROJECT_PAGE_STATES, ...PROJECT_KNOWLEDGE_STATES, ...PROJECT_PROGRESS_STATES, ...GOALS_PAGE_STATES, ...ROADMAP_BY_GOAL_STATES, ...PROJECT_VIEWS_STATES, ...CHAT_VIEW_STATES, ...TASKS_PANEL_STATES, ...TASK_PAGE_STATES, ...Object.keys(FOLLOW_DRAW), "trigger-follow-up-preview.operator", "project-follow-ups-preview.operator", "task-end-preview.operator", "task-end-close-preview.operator", "task-question-preview.operator", "task-approval-preview.operator", ...TODO_ACTS_PANEL_STATES, "task-todo-report-preview.operator", "task-todo-site-preview.operator", "task-todo-order-preview.operator", ...QUESTION_SET_PANEL_STATES, ...COUNCIL_SET_PANEL_STATES, "task-set-keep-preview.operator", "task-set-preview.operator", ...CHANGE_PANEL_STATES, "task-change-preview.operator", "task-change-back-preview.operator", ...PAUSE_PANEL_STATES, "task-pause-keep-preview.operator", ...FINISH_PANEL_STATES, ...END_PANEL_STATES, ...CHAIN_PANEL_STATES, ...MAIN_PANEL_STATES, ...WORK_SET_PANEL_STATES, "task-finish-preview.operator", ...SETTLED_PANEL_STATES, "task-settled-preview.operator", "project-settled-preview.operator", ...PROJECT_SETTINGS_PANEL_STATES, ...PROJECT_SETTINGS_CONFIRM_STATES, "dispatcher-resume-preview.operator", "dispatcher-start-on-preview.operator", "project-view-adopt-custom-preview.operator", "workflow-cancel-preview.operator", "workflow-resume-preview.operator", "workflow-resume-refused.operator", ...NEEDS_PANEL_STATES, ...DECISIONS_PANEL_STATES, "needs-decisions-preview.operator", "tasks-meanwhile.operator", "needs-meanwhile.operator", "overview-meanwhile.operator", "overview-meanwhile.viewer", "overview-health.operator", "overview-health.viewer", "overview-health-unread.operator", "overview-suggestions.operator", "overview-asks-drafted.operator", "overview-asks.operator", "overview-suggestions-read-only.operator", "overview-suggestions-unread.operator", "overview-follow-ups.operator", "overview-follow-ups.viewer", ...COUNCIL_SETTINGS_PANEL_STATES, "project-council-preview.operator", "project-council-decide-preview.operator", "project-council-first-preview.operator", "project-council-at-once.operator", ...NEW_TASK_PANEL_STATES, ...GOAL_PANEL_STATES, "plan-create-preview.operator", "plan-create-drive-preview.operator", "plan-close-preview.operator", ...FOLDER_TASK_PANEL_STATES, ...AUTOMATION_PANEL_STATES, "automation-edit-preview.operator", "automation-edit-stale.operator", "automation-edit-refused.operator", "automation-new-preview.operator", "run-no-limit.operator", "automation-new-paste.operator", "automation-grant-on.operator", ...STARTERS_PANEL_STATES, "starter-upgrade-preview.operator", "starter-back-preview.operator", "starter-apply-preview.operator", "starter-apply-two-preview.operator", "starter-apply-refused.operator", "starters-outside-preview.operator", "starters-outside-refused.operator", "automation-grant-shadow.operator", "automation-history-delete.operator", "automation-history-delete-none.operator", "automation-history-fired.operator", ...ELSEWHERE_CONFIRM_STATES, ...RUN_PANEL_STATES, ...confirm, ...live, "read-only.operator", "read-only.viewer", "restart-needed.operator", "restart-needed.viewer", "restart-needed-managed.operator", "audit-damaged.operator", "audit-not-verified.operator", "audit-machines.operator", "audit-always-on.operator", "audit-message.operator", "audit-no-match.operator", "audit-machines-unread.operator", "audit-machines-damaged.operator", "audit-newer.operator", ...overview, ...runs, ...more, ...signIn, ...link]);
  // `<state>.<role>`, the role one the width check knows (`console-width-check.mjs` `GOLDEN_ROLES`).
  for (const state of PANEL_STATES) assert.match(state, /^[a-z0-9][a-z0-9-]*\.(?:operator|viewer|anonymous)$/, state);
});

test("panel goldens: each byte-identical to its file and to a second render, a whole page, held to every page rule, and no other file in panels/", async () => {
  const first = await rendered;
  const second = await renderPanelStates();
  if (update) mkdirSync(PANELS, { recursive: true });
  for (const state of PANEL_STATES) {
    const file = join(PANELS, `${state}.html`);
    if (update) writeFileSync(file, first[state]);
    assert.ok(existsSync(file), `${file} exists (UPDATE_CONSOLE_FIXTURES=1 writes it)`);
    assert.ok(first[state] === readFileSync(file, "utf8"), `fixtures/console/panels/${state}.html is not what the console draws now: run with UPDATE_CONSOLE_FIXTURES=1, read the diff, and commit it`);
    assert.equal(second[state], first[state], `${state} is the same bytes on a second render`);
    // The width check loads whole pages only: a fragment would load in quirks mode, unstyled.
    assert.match(first[state], /^<!doctype html>\n/, `${state} is a whole page`);
    assertClean(`panels/${state}`, first[state]);
    assert.ok(!first[state].includes("pdc_"), `${state}: no token prefix (the server's leak canary)`);
  }
  // A file nothing draws is a stale golden (a renamed state) or a hand-made one: either way it fails.
  assert.deepEqual(readdirSync(PANELS).sort(), PANEL_STATES.map((s) => `${s}.html`).sort(), "a file per panel state, and no other");
});

/** The slot's opening tag and where it sits: open or not, and the element right before it. */
function slotOf(page) {
  const tag = new RegExp(`<div id="${CONFIRM_SLOT_ID}" class="cslot" role="region" aria-live="polite" aria-label="Preview"( hidden)?>`).exec(page);
  if (!tag) return null;
  const before = page.slice(0, tag.index);
  const panel = [...before.matchAll(/<section id="((?:p|cf)-[a-z0-9-]+)" data-panel>/g)].at(-1)?.[1] ?? null;
  return { open: tag[1] === undefined, at: tag.index, panel, closesWrapper: before.endsWith("</section></div>"), closesPanel: before.endsWith("</section>"), body: page.slice(tag.index + tag[0].length) };
}

/** The live notes shown (not hidden) on a page, by state. */
const notesShown = (page) => [...page.matchAll(/<div data-live-note="([a-z]+)">/g)].map((m) => m[1]);

test("the confirm states: the slot open right after the wrapper of the card that asked, never inside a panel, holding that state's bar", async () => {
  const pages = await rendered;
  const want = {
    "confirm-previewing": ["p-wjc-state", '<span data-slot-title>Previewing: Pause everything</span>'],
    "confirm-preview": ["p-wdfc-xchange", '<p class="confirm__undo">'],
    "confirm-preview-paid": ["p-wjc-fall", '<div class="wf-card pv pv--pay">'],
    "confirm-preview-danger": ["p-wjc-state", '<div class="wf-card pv pv--stop">'],
    "confirm-unchanged": ["p-wdfc-xchange", '<div class="confirm confirm--none">'],
    "confirm-bulk-preview": ["p-wjc-fall", '<div class="wf-card pv pv--pay">'],
    "confirm-bulk-results": ["p-wjc-fall", '<ul class="confirm__results">'],
    "confirm-refused-preview": ["p-wdfc-xchange", "The change was refused"],
    "confirm-refused-confirm": ["p-wjc-fall", "This confirmation cannot be used"],
    "confirm-preview-long-line": ["p-wdfc-xchange", '<ul class="confirm__list">'],
    "confirm-refused-partial": ["p-wjc-state", "The change did not finish"],
    "confirm-refused-person": ["p-wjc-qall", "This browser is now signed in as someone else"],
    "confirm-preview-cancel-queued": ["p-wjc-qall", "build3 has no free job slot"],
    "confirm-refused-started": ["p-wjc-qall", "started since the preview; nothing was changed"],
    // Issue #1293 (PR 5): a generated webhook secret, shown once with Copy, as the script draws it.
    "confirm-secret-shown": ["p-wcc-look", '<div data-secret-shown="" role="status"><div class="cmd"><code>'],
  };
  for (const [state, [panel, shows]] of Object.entries(want)) {
    const page = pages[`${state}.operator`];
    const slot = slotOf(page);
    assert.ok(slot?.open, `${state}: the slot is open`);
    assert.equal(slot.panel, panel, `${state}: after ${panel}`);
    assert.ok(page.includes('class="legacy"') ? slot.closesWrapper : slot.closesPanel, `${state}: immediately after the asking panel or its legacy wrapper, outside it`);
    assert.equal(page.split(`id="${CONFIRM_SLOT_ID}"`).length, 2, `${state}: one slot`);
    assert.ok(slot.body.slice(0, slot.body.indexOf("<template")).includes(shows), `${state}: the slot holds ${shows}`);
  }
  // The bars that carry the longest names (`LONG_NAMES`), asked from System's own cards: the slot right after
  // that card, in its column (no grid there is marked `data-slot-after`), so the width check measures each bar where the
  // script puts it. Resume fleet over two such host queues paused names both in its waiting line and its Undo; one such
  // queue's Pause names it in the summary, the Undo and the Confirm label.
  const { host, peer } = LONG_NAMES;
  for (const [state, panel, shows] of [
    ["confirm-preview-long-names", "p-wsc-now", [`(pi-jobs@${host}, pi-jobs@${peer}): each reserves`, `Pause queues pi-jobs@${host}, pi-jobs@${peer} again, each with its own Pause`]],
    ["confirm-preview-long-queue", "p-wsc-health", [`Pause queue pi-jobs@${peer}: nothing new starts there`, `<b>Resume queue pi-jobs@${peer}</b>`, `<h2>Pause the line pi-jobs@${peer}?</h2>`, "data-confirm>Pause the line</button>"]],
  ]) {
    const page = pages[`${state}.operator`];
    const slot = slotOf(page);
    assert.ok(slot?.open, `${state}: the slot is open`);
    assert.equal(slot.panel, panel, `${state}: after the card that asked`);
    assert.equal(slot.closesPanel, true, `${state}: under its panel`);
    assert.equal(page.split(`id="${CONFIRM_SLOT_ID}"`).length, 2, `${state}: one slot`);
    const bar = slot.body.slice(0, slot.body.indexOf("<template"));
    for (const text of shows) assert.ok(bar.includes(text), `${state}: the bar says ${text.slice(0, 60)}`);
  }
  // What the bars say, from the real action table: the paid retry's reserve and its Undo. A retry keeps the job's
  // attempts, so the cancel of a queued job never takes it back: the ConfirmStates ledger names the design's "Cancel
  // the new run" as absent for a retry, and a re-run's banner offers it.
  const paid = pages["confirm-preview-paid.operator"];
  assert.ok(paid.includes(">Try again, up to $2.00</button>") && paid.includes("It holds 1 job slot and $2.00 (the per-job cap)"), "the paid label and the reserve");
  assert.ok(paid.includes(`<span>No undo: ${UNDO_SENTENCES.retried}</span>`), "retry's Undo is the retried sentence, muted after No undo");
  assert.ok(pages["confirm-preview-danger.operator"].includes(">Pause everything</button>"), "the danger label");
  assert.ok(pages["confirm-bulk-preview.operator"].includes(">Try 3 again, at least $4.00</button>") && pages["confirm-bulk-preview.operator"].includes("2 more match and are <b>not in this action</b>"), "the bulk label, each reserve, how many more");
  assert.ok(pages["confirm-bulk-results.operator"].includes(">3 audit rows, from row 44</a>") && pages["confirm-bulk-results.operator"].includes("data-reload>Reload</button>"), "the rows the confirm wrote, and Reload");
  assert.ok(pages["confirm-preview.operator"].includes('<small>open for <b data-expires="300000">5:00</b></small>'), "the expiry");
  // The partial refusal says some of it may have been done, never that nothing was; the person refusal names the
  // other sign-in; the long line is the new window as JSON, one word with no space in it.
  const partial = pages["confirm-refused-partial.operator"];
  assert.ok(partial.includes("Some of it may have been done, so this page may be out of date.") && !partial.slice(partial.indexOf('id="confirm-slot"')).split("<template")[0].includes("Nothing was changed"), "partial: what may have changed");
  assert.ok(pages["confirm-refused-person.operator"].includes(`${PERSON_CHANGED.charAt(0).toUpperCase()}${PERSON_CHANGED.slice(1)}.`), "the person refusal's sentence, the server's own");
  assert.match(pages["confirm-preview-long-line.operator"], /<li>\{&quot;scope&quot;:&quot;github:acme\/api&quot;,&quot;from&quot;:&quot;01:00&quot;,[^ <]*\}<\/li>/, "the window's JSON, one line with no space");
  // After a write the slot is closed again, and the page opens with the done banner (its Undo a form where it has one).
  for (const [state, undo] of [["confirm-done", true], ["confirm-done-no-undo", false]]) {
    const page = pages[`${state}.operator`];
    assert.equal(slotOf(page).open, false, `${state}: the slot closed, at the end of main`);
    assert.ok(page.includes("Changed by ops. <a class=\"link\" href=\"/settings/audit?seq=44#seq-44\">Audit row 44</a>."), `${state}: who, and the row`);
    assert.equal(page.includes('<form data-action="fleet-resume" class="undo" autocomplete="off">'), undo, `${state}: the Undo form`);
  }
  assert.ok(pages["confirm-done-no-undo.operator"].includes(` No undo: ${UNDO_SENTENCES.held}</p>`), "a cancelled hold says why there is no way back");
  // A re-run's Undo, decided at the confirm: the cancel of the job it queued, offered while that job has not started.
  const rerun = pages["confirm-done-rerun.operator"];
  assert.equal(slotOf(rerun).open, false, "confirm-done-rerun: the slot closed");
  assert.ok(rerun.includes('<form data-action="cancel-queued" class="undo" autocomplete="off">') && rerun.includes('value="cron:nightly:1760010000000"'), "the Undo form cancels the new job");
  // What happened, in the past tense, the act's own summary staying the preview's.
  assert.ok(pages["confirm-done.operator"].includes('<p class="banner__t">Paused everything</p>') && pages["confirm-done-no-undo.operator"].includes('<p class="banner__t">Cancelled held job gh-h41c</p>'));
});

test("the live states: the pill and exactly one note each, the page dimmed when shown as last seen, the kept-still note in the held panel", async () => {
  const pages = await rendered;
  const want = { reconnecting: ["live live--retry", "Reconnecting", ["retry"]], "not-live": ["live live--off", "Not live", ["limit"]], "signed-out": ["live live--off live--out", "Signed out", ["out"]], stale: ["live", "Live", ["stale"]], "kept-still": ["live", "Live", []] };
  for (const [state, [cls, word, notes]] of Object.entries(want)) {
    const page = pages[`live-${state}.operator`];
    assert.ok(page.includes(`<span id="live-status" class="${cls}" role="status" aria-live="polite"`), `${state}: the pill's classes`);
    assert.ok(page.includes(`<span data-live-word>${word}</span>`), `${state}: the pill's word`);
    assert.deepEqual(notesShown(page), notes, `${state}: the notes shown`);
    assert.equal(slotOf(page).open, false, `${state}: no preview open`);
  }
  assert.deepEqual(Object.values(want).flatMap(([, , notes]) => notes).sort(), Object.keys(LIVE_NOTES).sort(), "every live note is some state's, once");
  const stale = pages["live-stale.operator"];
  assert.ok(stale.includes('<main id="main" class="wf-main stale" tabindex="-1">') && stale.includes('<time data-since data-time="exact" datetime="2026-10-08T15:37:08.000Z">2026-10-08 15:37 UTC</time>'), "dimmed, with when it was last seen");
  assert.ok(pages["live-not-live.operator"].includes("One token may hold 4 live tabs"), "the token's limit, as serve passes it");
  const held = pages["live-kept-still.operator"];
  assert.ok(held.includes('<section id="p-wjc-fall" data-panel><div class="held"><p class="wf-say" role="status">'), "the note leads the held panel, its sentence the live region");
  assert.equal(held.split('<div class="held">').length, 3, "once in the panel, once in the shell's template");
});

test("the read-only banner for both roles, with no form and no slot; the damaged audit chain and the rows after it", async () => {
  const pages = await rendered;
  for (const role of ["operator", "viewer"]) {
    const page = pages[`read-only.${role}`];
    assert.ok(page.includes(`<p class="banner__t">${READ_ONLY_TITLE}</p>`) && page.includes('<code class="wf-mono">PI_CONSOLE_READ_ONLY=1</code>'), `${role}: the banner`);
    assert.ok(!page.includes("<form data-action") && slotOf(page) === null, `${role}: no write form, no slot`);
    assert.ok(!page.includes(RESTART_TITLE), `${role}: no restart banner on a console that needs none`);
  }
  // Issue #845: the restart banner, for both roles, under the title bar: the setting by name and the database by number,
  // never a value or an address (the readings behind it hold both).
  for (const role of ["operator", "viewer"]) {
    const page = pages[`restart-needed.${role}`];
    assert.ok(page.includes(`<p class="banner__t">${RESTART_TITLE}</p>`), `${role}: the banner`);
    assert.ok(page.includes('<span class="code">VALKEY_URL</span> has changed in the deployment&#39;s .env since this console started') && page.includes("Valkey refused database 16, the one"), `${role}: what changed, by name`);
    assert.ok(page.indexOf(`<p class="banner__t">${RESTART_TITLE}</p>`) < page.search(/<section id="p-[a-z-]*" data-panel/), `${role}: under the title bar, above the panels`);
    for (const value of ["redis://", "127.0.0.1", "/srv/pi-dispatch"]) assert.ok(!page.includes(value), `${role}: no value (${value})`);
  }
  // Row 5's prev was rewritten: row 5 is the damaged place, and row 4, the other end of the broken link, is not vouched
  // for either (the chain cannot tell which of the two changed), so the verified range ends at row 3.
  const damaged = pages["audit-damaged.operator"];
  assert.ok(damaged.includes("Chain verified through row 3. Line 5 of 2026-10.jsonl is damaged."), "the chain banner, naming the line the check names");
  // A damaged row is tinted and keyed by its place, not its seq (its seq is what the chain cannot vouch for).
  assert.ok(damaged.includes('<tr id="line-2026-10-5" class="row--failed">'), "the damaged row is marked");
  assert.ok(!damaged.includes("Not verified: it follows the damaged row."), "nothing after it, so nothing after it unverified");
  assert.equal(damaged.split("Not verified: the link to the row after it does not hold.").length - 1, 1, "the row before it says why it is not verified");
  const after = pages["audit-not-verified.operator"];
  assert.ok(after.includes("Chain verified through row 2. Line 4 of 2026-10.jsonl is damaged."), "the chain banner");
  assert.equal(after.split("Not verified: it follows the damaged row.").length - 1, 2, "both rows written after it say so");
  assert.equal(after.split("Not verified: the link to the row after it does not hold.").length - 1, 1, "and the row before it");
  assert.ok(after.includes('<tr id="line-2026-10-4" class="row--failed">') && after.includes('<tr id="seq-6">') && after.includes('<tr id="seq-5">') && after.includes('<tr id="seq-3">'), "the damaged row, then the two after it and the one before it by their seq");
  // Issue #761: rows with a shaped action or outcome this console does not know are linked, so the chain is intact; each
  // verified one names the word it does not know, and About counts them.
  const newer = pages["audit-newer.operator"];
  assert.ok(newer.includes("Chain verified through row 6") && !newer.includes("row--failed"), "intact");
  assert.ok(newer.includes("Not known to this console: the action token-expired (a newer release writes such rows).") && newer.includes("Not known to this console: the outcome deferred (a newer release writes such rows)."), "each row's note");
  assert.ok(newer.includes('<span class="badge tone-attention"><svg class="ic" aria-hidden="true"><use href="#i-attention"></use></svg>deferred</span>'), "the unknown outcome as written, on the attention badge");
  assert.ok(newer.includes("<dt>Not known to this console</dt><dd>2 rows (a newer release writes such rows)</dd>"), "About counts them");
  for (const page of [damaged, after]) assert.ok(!page.includes("newer release") && !page.includes("Not known to this console"), "nothing of it on a chain of known rows");
});

/** A panel's section in a page, its inner HTML, or null. */
const panelOf = (page, id) => new RegExp(`<section id="${id}" data-panel>([^]*?)</section>`).exec(page)?.[1] ?? null;

/** The headline's text in a page. */
const headlineOf = (page) => /<span id="p-headline" data-panel>([^<]*)<\/span>/.exec(page)?.[1] ?? null;

test("the overview's states: all clear, the first run for each role, each kind of wait alone, and the hosts' registry notes", async () => {
  const pages = await rendered;
  const esc = (t) => t.replace(/&/g, "&amp;").replace(/'/g, "&#39;");
  for (const role of ["operator", "viewer"]) {
    const page = pages[`overview-all-clear.${role}`];
    // Issue #1298: All clear says what still waits.
    assert.equal(headlineOf(page), `All clear. 4 jobs running, nothing ${role === "viewer" ? "waits for a person" : "needs you"}; 1 waits in retry backoff, the longest 21m.`, role);
    // Issue #1706: Home's Needs you says it in a line.
    // Issue #1734: for who looks along, for whom nothing ever waits, it draws nothing.
    if (role === "viewer") assert.equal(panelOf(page, "p-whc-you"), "", "a viewer's has no empty state");
    else assert.ok(panelOf(page, "p-whc-you").includes(`<span>${NEEDS_WORDS_OF_PAGE.emptyTitle}</span>`), "Needs you's empty state");
    // The same panels as the problem state, so nothing jumps; the first run's five are empty.
    for (const id of ["p-wfrc-way", "p-wfrc-pick", "p-wfrc-moves", "p-wfrc-task", "p-wfrc-talk"]) assert.equal(panelOf(page, id), "", `${role}: ${id} is empty`);
    // Issue #1360: In line, and its calm line, are the System page's.
    assert.equal(panelOf(page, "p-wsc-line"), null, `${role}: no In line on the overview`);
    assert.ok(!page.includes("data-action=") || role === "operator", `${role}: a viewer has no form`);
  }
  // The first run (issue #1365, the WorkFirstHome card since #1721): its panels stand for Home's, whose own are empty; a viewer reads the steps
  // without a button, a form or a command.
  for (const state of ["setup-nothing-ready.operator", "setup-partial.operator", "setup-partial.viewer", "setup-connected.operator", "setup-connected.viewer"]) {
    const page = pages[state];
    assert.match(panelOf(page, "p-wfrc-way"), /<h2>Three steps to your first finished task<\/h2>/, state);
    assert.match(panelOf(page, "p-wfrc-moves"), /<h2>What happens to a task<\/h2>/, state);
    for (const id of ["p-whc-next", "p-whc-you", "p-whc-goals", "p-whc-work", "p-whc-today", "p-whc-pins", "p-whc-tips", "p-whc-week"]) assert.equal(panelOf(page, id), "", `${state}: ${id} waits for the first task`);
    assert.match(page, /<h1>Welcome(?:, [a-z]+)?<\/h1>/, state);
    assert.ok(!page.includes("id=\"p-setup"), `${state}: no old panel`);
  }
  assert.match(panelOf(pages["setup-partial.operator"], "p-wfrc-way"), /href="\/setup">.*Finish this in Set up/s);
  assert.match(panelOf(pages["setup-connected.operator"], "p-wfrc-pick"), /data-action="starter-apply"/);
  assert.match(panelOf(pages["setup-connected.operator"], "p-wfrc-talk"), /data-chat-say-field="wfr-say"/);
  for (const state of ["setup-partial.viewer", "setup-connected.viewer"]) {
    for (const absent of ["data-action=", 'class="cmd"', 'href="/setup"']) assert.ok(!panelOf(pages[state], "p-wfrc-way").includes(absent), `${state}: no ${absent}`);
    for (const id of ["p-wfrc-pick", "p-wfrc-task", "p-wfrc-talk"]) assert.equal(panelOf(pages[state], id), "", `${state}: ${id} is an operator's`);
  }
  // Each waitlist state holds its kind of wait alone, under the bucket's title, with the row's one action.
  // What each kind of wait's rows offer, by bucket; the buckets themselves are the leaf's (DEFER_BUCKETS), so one it gains
  // fails here by name until its actions are written down.
  // Issues #1336 and #1337: a held or dated job's Start now, and a cooling model's Clear cooldown, in the check bucket.
  const actions = { slot: ["Open build3", "Cancel"], run: ["Chain"], check: ["Edit", "Start now", "Clear cooldown"], retry: [], pause: ["Cancel"], ready: ["Cancel"], paused: ["Cancel"], due: ["Cancel", "Edit"], unknown: ["Cancel"], none: ["Cancel"] };
  for (const b of DEFER_BUCKETS) {
    assert.ok(Object.hasOwn(actions, b), `the waitlist state of bucket ${b} has its actions written down here`);
    const list = panelOf(pages[`waitlist-${b}.operator`], "p-wsc-queues");
    const titles = DEFER_BUCKETS.filter((x) => list.includes(`<b>${esc(WAIT_BUCKET_WORDS[x].title)}</b>`));
    assert.deepEqual(titles, [b], `waitlist-${b}: its bucket alone`);
    const drawn = [...list.matchAll(/<(?:a class="btn[^"]*" href="[^"]*"|button class="btn[^"]*" type="submit")>(?:<svg[^]*?<\/svg>)?([A-Za-z0-9 -]+)<\/(?:a|button)>/g)].map((m) => m[1]).filter((w) => w !== "Spend");
    assert.deepEqual([...new Set(drawn)].sort(), [...actions[b]].sort(), `waitlist-${b}: its actions`);
  }
  assert.ok(panelOf(pages["waitlist-slot.operator"], "p-wsc-queues").includes(esc(FREE_SLOT_TEXT)), "the free slot's sentence");
  assert.ok(panelOf(pages["waitlist-unknown.operator"], "p-wsc-queues").includes('<span class="code">brand-new-why</span>'), "an operator reads a reason this console has no words for as its token");
  // A scheduler's overdue next run, named by its trigger and its run time (the raw id in its title): its cron trigger's
  // Edit, and no Cancel, which the queue would refuse.
  const due = panelOf(pages["waitlist-due.operator"], "p-wsc-queues");
  // Issue #1298: its id opens its run, and the row says what a person can do (Fleet) beside its trigger's Edit, its Edit tab (#1359).
  assert.match(due, /<span class="code" title="repeat:hourly-sync:\d+">hourly-sync, <time[^>]*>[^<]+<\/time> run<\/span><\/a><\/span><span>Due since <time[^>]*>[^<]+<\/time>; no worker has taken it\. What you can do: <span class="wl__do"><a class="link" href="\/fleet">Open Fleet<\/a><\/span><\/span><a class="btn btn--sm" href="\/automation\/triggers\/4\/edit">Edit<\/a><\/li>/);
  assert.equal((due.match(/data-action="cancel-queued"/g) ?? []).length, 1, "Cancel for the job that never started alone");
  // The registry's notes on a host.
  assert.ok(panelOf(pages["system-host-skew.operator"], "p-wsc-health").includes(esc("build3's clock is about 1m 48s behind this console's: its beat says 2m ago, and Valkey last refreshed its row 12s ago.")), "the skew");
  assert.ok(panelOf(pages["system-host-no-expiry.operator"], "p-wsc-health").includes(esc(HOST_NO_EXPIRY_TEXT)), "no expiry");
  // The long names, each legal and each drawn where running text holds it, so the width check measures every one.
  const { host, gone, cron } = LONG_NAMES;
  for (const name of [host, gone]) assert.ok(WORKER_NAME_RE.test(name) && name.length === 64, `${name}: the longest name a worker can declare`);
  assert.ok(/^[A-Za-z0-9._-]+$/.test(cron) && cron.length === CRON_ID_MAX, "a cron trigger id, the longest the triggers file takes, with no place to break");
  // Issue #1360: on the System page; the overview's state keeps Needs you's.
  const long = pages["system-host-long-names.operator"];
  assert.ok(panelOf(pages["overview-host-long-names.operator"], "p-whc-you").includes(`${host}&#39;s doctor fails`), "Needs you names the long host");
  assert.ok(panelOf(long, "p-wsc-now").includes("Part paused: 1 host queue"), "the state counts the paused queue, never names it");
  const hosts = panelOf(long, "p-wsc-health");
  assert.ok(hosts.includes(`<b>${host}</b>`) && hosts.includes(`<span class="code">@${host}</span>: paused, `) && hosts.includes(`Resume ${host}</button>`), "the host, its paused queue and its resume");
  const waitlists = panelOf(long, "p-wsc-queues");
  assert.ok(waitlists.includes(`<span>${host} has no free job slot. <span class="code">gh-4a7e</span> still holds one of its slots. What you can do: `), "a job waiting for the long host's slot");
  assert.ok(waitlists.includes(`. It is in <span class="code">pi-jobs@${gone}</span>, whose machine does not answer`), "a job in a gone host's queue");
  assert.ok(waitlists.includes(`<dt><span class="code">@${host}</span></dt><dd>paused, 1 delayed</dd>`) && waitlists.includes(`<dt><span class="code">@${gone}</span></dt><dd>1 in line, its machine not in the registry</dd>`), "both queues in What each queue holds");
  assert.ok(panelOf(long, "p-wsc-next").includes(cron), "the cron trigger in Next");
});

test("the sign-in states: exactly one notice each, the reason's or the refusal's; the link page in each state", async () => {
  const pages = await rendered;
  const shownNotices = (page) => [...page.matchAll(/<div data-notice="([a-z-]+)">/g)].map((m) => m[1]);
  for (const r of ENDED_REASONS) assert.deepEqual(shownNotices(pages[`login-ended-${r}.anonymous`]), [`ended-${r}`], r);
  for (const k of ["wrong", "code", "rate", "tokens", "audit", "other"]) assert.deepEqual(shownNotices(pages[`login-refused-${k}.anonymous`]), [k], k);
  assert.deepEqual(shownNotices(pages["login-unreachable.anonymous"]), ["unreachable"]);
  // A refusal no notice names says the server's own sentence, set as text, in both pages' `other` notice.
  for (const state of ["login-refused-other.anonymous", "login-code-refused-other.anonymous"]) {
    assert.ok(pages[state].includes("<span data-notice-text>a write must come from the console&#39;s own origin, and its Origin header named another</span>"), state);
  }
  assert.ok(pages["login-ended-idle.anonymous"].includes("You were signed out after 60 minutes without a request"), "the console's own idle limit");
  assert.ok(pages["login-ended-restart.anonymous"].includes("it may have restarted"), "restart worded as a possibility");
  // The state a page opens in is drawn for the script to reveal (signin.mjs: without a script none shows), the others
  // hidden for it to switch to.
  const states = (page) => [...page.matchAll(/<div class="signin__state" data-link-state="([a-z-]+)"( hidden data-reveal| hidden)>/g)].map((m) => [m[1], m[2] === " hidden data-reveal"]);
  for (const state of ["used", "expired", "signed-in", "nocode"]) {
    assert.deepEqual(states(pages[`login-code-${state}.anonymous`]), ["wait", "used", "expired", "signed-in", "nocode", "invited", "invite-late"].map((s) => [s, s === state]), state);
  }
  // The link page's notices: a refusal is the used state with the notice that says why, except too many attempts, which
  // leaves the link untried (the limiter answers before the code is read), so the page keeps waiting; out of reach, it
  // keeps waiting too.
  for (const k of ["rate", "tokens", "audit", "other"]) {
    const page = pages[`login-code-refused-${k}.anonymous`];
    assert.deepEqual([shownNotices(page), states(page).filter(([, opens]) => opens).map(([s]) => s)], [[k], [k === "rate" ? "wait" : "used"]], k);
  }
  const far = pages["login-code-unreachable.anonymous"];
  assert.deepEqual([shownNotices(far), states(far).filter(([, opens]) => opens).map(([s]) => s)], [["unreachable"], ["wait"]]);
  assert.ok(pages["login-code-used.anonymous"].includes("<code><span>./pi-dispatch</span> <span>console</span></code>"), "a used link names the command for a new one");
  assert.ok(!pages["login-code-used.anonymous"].includes("&lt;you&gt;"), "with nothing for the person to fill in");
});

test("the contexts the drag check draws its boards from draw the stored pages, byte for byte", async () => {
  // `.github/scripts/console-roadmap-drag-browser.mjs` holds this too, but a browser runs it only on the long checks: here a page that gets another read (#1674's goals) shows at once.
  const pages = await rendered;
  assert.equal(String((await renderPage("project-roadmap", keptContext())).html), pages["roadmap-kept.operator"]);
  assert.equal(String((await renderPage("projects-lists", listsContext())).html), pages["lists-board.operator"]);
});
