/**
 * Which console action each `dispatch_*` tool asks for, and which of them the Assistant always brings as a card. Names alone, and no
 * import: the pages read them for the Assistant's rules (`chat-changes.mjs`), and `tool-actions.mjs`, which carries the calls out,
 * reaches the pages itself.
 */
export const TOOL_ACTIONS = Object.freeze({
  dispatch_set: "setting-set", dispatch_trigger_add: "trigger-add", dispatch_trigger_edit: "trigger-edit", dispatch_trigger_delete: "trigger-delete", dispatch_trigger_fire: "trigger-fire",
  // Issue #1359: an automation's switch, off at once and on by a person's confirm, and its name.
  dispatch_trigger_off: "trigger-off", dispatch_trigger_on: "trigger-on", dispatch_trigger_name: "trigger-name",
  dispatch_pause_add: "pause-window-add", dispatch_pause_edit: "pause-window-edit", dispatch_pause_delete: "pause-window-delete",
  dispatch_limit_add: "limit-add", dispatch_limit_edit: "limit-edit", dispatch_limit_delete: "limit-delete",
  dispatch_project_add: "project-add", dispatch_project_edit: "project-edit", dispatch_project_delete: "project-delete",
  dispatch_envelope_set: "envelope-set", dispatch_priorities_set: "priorities-set", dispatch_allocation_revert: "allocation-revert",
  dispatch_wait_cancel: "cancel-held", dispatch_cancel: "cancel-active", dispatch_retry_failed: "retry-failed", dispatch_remove_failed: "remove-failed",
  dispatch_rerun: "rerun", dispatch_pause: "fleet-pause", dispatch_resume: "fleet-resume", dispatch_run: "run-enqueue",
  dispatch_resident_pause: "resident-pause", dispatch_resident_resume: "resident-resume", dispatch_resident_restart: "resident-restart",
  // Issue #1193: the fleet chat's proposals of a resident's entry (CHAT_ONLY_TOOLS, chat-service.mjs): never a pi tool.
  dispatch_resident_add: "resident-add", dispatch_resident_edit: "resident-edit", dispatch_resident_delete: "resident-delete",
  // Issue #1242: a project's council. Narrowing is an act of its own, made at once; more to decide, and the notes, a person confirms.
  dispatch_council_narrow: "council-narrow", dispatch_council_mandate: "council-mandate", dispatch_council_notes: "council-notes",
  dispatch_starter_apply: "starter-apply", dispatch_starter_undo: "starter-undo", dispatch_starter_upgrade: "starter-upgrade",
  dispatch_artifact_pin: "artifact-pin", dispatch_artifact_unpin: "artifact-unpin",
  dispatch_merge_stop: "merge-gate-stop", dispatch_merge_shadow: "merge-grant-shadow",
  // Issue #1254: a roadmap item moved, pinned or unpinned, and what waits applied or kept as is, by an agent at once.
  // Issue #1294: an item added by its reference or address at once; a new one made on the forge as a proposal.
  dispatch_roadmap_add: "roadmap-add", dispatch_roadmap_make: "roadmap-make",
  dispatch_roadmap_move: "roadmap-move", dispatch_roadmap_pin: "roadmap-pin", dispatch_roadmap_unpin: "roadmap-unpin", dispatch_roadmap_apply: "roadmap-apply", dispatch_roadmap_dismiss: "roadmap-dismiss", dispatch_roadmap_view: "roadmap-view", dispatch_roadmap_drive_on: "roadmap-drive-on", dispatch_roadmap_drive_off: "roadmap-drive-off", dispatch_roadmap_drive_stop: "roadmap-drive-stop",
  // Issue #1292: a central list's items moved, pinned or unpinned, as a project's roadmap's are (the fleet chat's tools).
  dispatch_list_move: "list-move", dispatch_list_pin: "list-pin", dispatch_list_unpin: "list-unpin",
  // Issue #1328: a view proposed for a project, and which of its adopted views it opens with.
  dispatch_view_propose: "project-view-propose", dispatch_view_default: "project-view-default",
  // Issue #1292 (the owner's decision, 2026-12-07): the fleet chat's answer card, `parked-answer` or, for a question
  // record, `question-answer` (issue #1470: for a To do, `todo-report` or `todo-hold`). Policy `chat-card`: no tool applies it (`executeToolAction` refuses it first); the fleet
  // chat only drafts the card, which the person confirms in their own session (`chat-service.mjs`).
  dispatch_answer: "parked-answer",
  // Issue #1310: a goal as several tasks, a card bound to its very body the person confirms in their own session (`chat-card`); no
  // tool applies it, and the fleet chat drafts it (`chat-service.mjs`, `draftPlan`).
  dispatch_plan: "plan-create",
  // Issue #1674: a look at the goals by pi, asked for in the person's words: a card of the same kind.
  dispatch_goals_organise: "goals-organise",
});

/** Issue #1364: the writes the chat proposes whatever their action's mark says (the owner, 2026-12-10): it never makes one of these alone. */
export const CHAT_ALWAYS_ASKS = Object.freeze(["dispatch_set", "dispatch_run", "dispatch_rerun", "dispatch_retry_failed", "dispatch_remove_failed", "dispatch_wait_cancel", "dispatch_envelope_set", "dispatch_priorities_set", "dispatch_allocation_revert"]);
