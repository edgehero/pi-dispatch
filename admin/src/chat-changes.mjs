/**
 * Issue #1364 (the WorkAssistantChanges card): every change the Assistant can bring, by what it is about, each with its mark:
 * `alone` it makes it at once while no words from outside are in the conversation, `you` it waits for the person's Confirm,
 * `card` it waits for a Confirm bound to the words on its card, `person` it says where a person does it and does nothing itself.
 *
 * The groups and the words are this file's. The mark is not: it is read from the action's own policy (`ACTION_AGENT_POLICIES`) and
 * from the tools that always ask (`CHAT_ALWAYS_ASKS`), the two that `runTool` goes by, so the list cannot differ from what is done.
 */
import { ACTION_AGENT_POLICIES } from "./action-policy.mjs";
import { CHAT_ALWAYS_ASKS, TOOL_ACTIONS } from "./tool-names.mjs";

/** A third value is the mark of what one tool does in a case the console always asks for: it would stop the Assistant itself (`stopsTheChat`), or do more than narrow a council (`councilProposal`). */
export const CHAT_CHANGE_GROUPS = Object.freeze([
  ["Automations", [["dispatch_trigger_add", "New automation"], ["dispatch_trigger_edit", "Change an automation"], ["dispatch_trigger_name", "Rename an automation"], ["dispatch_trigger_on", "Switch an automation on"], ["dispatch_trigger_off", "Switch an automation off"], ["dispatch_trigger_fire", "Start a schedule now"], ["dispatch_trigger_delete", "Delete an automation"]]],
  ["Starters", [["dispatch_starter_apply", "Set up a starter"], ["dispatch_starter_upgrade", "Upgrade a starter"], ["dispatch_starter_undo", "Undo a starter"]]],
  ["Always on", [["dispatch_resident_add", "New always-on automation"], ["dispatch_resident_edit", "Change it"], ["dispatch_resident_resume", "Resume it"], ["dispatch_resident_restart", "Restart it"], ["dispatch_resident_pause", "Pause it"], ["dispatch_resident_delete", "Delete it"]]],
  ["Runs", [["dispatch_run", "Start a run in a folder"], ["dispatch_rerun", "Run again"], ["dispatch_retry_failed", "Try failed jobs again"], ["dispatch_remove_failed", "Clear failed jobs"], ["dispatch_wait_cancel", "Cancel a job that waits"], ["dispatch_cancel", "Cancel a job"]]],
  ["Pauses", [["dispatch_pause", "Pause a queue"], ["dispatch_pause", "Pause everything, the Assistant too", "you"], ["dispatch_resume", "Resume"], ["dispatch_pause_add", "Add quiet hours"], ["dispatch_pause_edit", "Change quiet hours"], ["dispatch_pause_delete", "Delete quiet hours"], ["dispatch_merge_stop", "Stop all merging"], ["dispatch_merge_shadow", "Put merging back in shadow"]]],
  ["Money and limits", [["dispatch_limit_add", "New limit"], ["dispatch_limit_edit", "Change a limit"], ["dispatch_limit_delete", "Delete a limit"], ["dispatch_set", "Change a setting"], ["dispatch_envelope_set", "Change what may be spent"], ["dispatch_priorities_set", "Split the money between projects"], ["dispatch_allocation_revert", "Put an earlier split back"]]],
  ["Projects", [["dispatch_project_add", "New project"], ["dispatch_project_edit", "Change a project"], ["dispatch_project_delete", "Delete a project"], ["dispatch_view_propose", "Propose a view of a project"], ["dispatch_view_default", "Choose the view a project opens with"], ["dispatch_plan", "A goal as several tasks"], ["dispatch_goals_organise", "Let pi organise the goals"], ["dispatch_council_narrow", "Let a council decide less"], ["dispatch_council_narrow", "Switch a council off", "you"], ["dispatch_council_mandate", "Let a council decide more"], ["dispatch_council_notes", "Your notes for a council"]]],
  ["Roadmaps", [["dispatch_roadmap_add", "Put a task on a roadmap"], ["dispatch_roadmap_make", "New issue on a roadmap"], ["dispatch_roadmap_move", "Move a task"], ["dispatch_roadmap_pin", "Pin a task"], ["dispatch_roadmap_unpin", "Unpin a task"], ["dispatch_roadmap_apply", "Apply what waits"], ["dispatch_roadmap_dismiss", "Keep it as it is"], ["dispatch_roadmap_view", "How it opens"], ["dispatch_roadmap_drive_on", "Let it start work"], ["dispatch_roadmap_drive_off", "Stop it starting work"], ["dispatch_roadmap_drive_stop", "Stop every roadmap"]]],
  ["Lists and Home", [["dispatch_list_move", "Move on a list"], ["dispatch_list_pin", "Pin on a list"], ["dispatch_list_unpin", "Unpin on a list"], ["dispatch_artifact_pin", "Pin a page to Home"], ["dispatch_artifact_unpin", "Unpin it"]]],
  ["Answers", [["dispatch_answer", "An answer, an approval, a To do"]]],
].map(([group, items]) => Object.freeze([group, Object.freeze(items.map((i) => Object.freeze(i)))])));

export const CHAT_MARKS = Object.freeze({ alone: Object.freeze(["ok", "at once"]), you: Object.freeze(["attention", "you confirm"]), card: Object.freeze(["attention", "you confirm its words"]), person: Object.freeze(["idle", "only you"]) });

/** A tool's mark, or null for a tool that changes nothing or is not known: never a guess. */
export function changeMarkOf(tool) {
  if (!CHAT_CHANGE_GROUPS.some(([, items]) => items.some(([name]) => name === tool))) return null;
  const mode = ACTION_AGENT_POLICIES[TOOL_ACTIONS[tool]]?.mode;
  if (mode === "person") return "person";
  if (mode === "chat-card") return "card";
  if (mode === "confirm" || CHAT_ALWAYS_ASKS.includes(tool)) return "you";
  return mode === "unattended" ? "alone" : null;
}

/** The groups with each change's tool, words and mark, as the Assistant's page lists them. */
export const chatChanges = () => CHAT_CHANGE_GROUPS.map(([group, items]) => ({ group, items: items.map(([tool, words, mark]) => ({ tool, words, mark: mark ?? changeMarkOf(tool) })) }));
