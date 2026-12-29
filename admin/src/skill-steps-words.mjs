/**
 * The words for the steps a run's skill declares (issue #1355, `DES-SKILL-STEPS`), from the worker's one shape
 * (`recordedSkillSteps`), the same for a running job's key and an ended run's record. Pure, and text only: a caller puts
 * every string through its own escaping, since a step's name is whatever the skill's file says.
 *
 * A step's name is the file's, read before the agent ran, so these are for every role, where a phase name is the agent's
 * and an operator's alone.
 */
import { STEP_FAULTS } from "@edgehero/pi-dispatch/flow-gate";

/** Where each step stands. `last` is the newest report of a run that is not running: neither finished nor under way, as far as anyone can say. */
export const STEP_STATE_WORDS = Object.freeze({ done: "done", now: "now", last: "the last one reported", next: "not reached" });

/**
 * Each declared step's state. A step with a later report after it is done and the newest report is now; on a run that
 * completed the newest is done too, and on one that ended any other way it is only the last one reported.
 */
export function stepStates(s, { running = false, completed = false } = {}) {
  const reached = new Set(s.reached ?? []);
  return s.steps.map((_, i) => (!reached.has(i) ? "next" : i !== s.last ? "done" : running ? "now" : completed ? "done" : "last"));
}

/** "Step 3 of 5: Change the code", with the parts the agent counted; a run that is not running says it as the last report. */
export function stepLine(s, { running = false, done = null, total = null } = {}) {
  const n = s.steps.length;
  if (!Array.isArray(s.reached)) return `${n === 1 ? "1 step" : `${n} steps`} declared. Nothing read which one the run was on.`;
  if (s.last === undefined) return `No step reported${running ? " yet" : ""}, of ${n} declared.`;
  const { name } = s.steps[s.last];
  if (!running) return `Last step reported: ${s.last + 1} of ${n}, ${name}`;
  const parts = Number.isSafeInteger(done) ? `, ${done}${Number.isSafeInteger(total) ? ` of ${total}` : ""} done` : "";
  return `Step ${s.last + 1} of ${n}: ${name}${parts}`;
}

/**
 * The file the steps are in, as a reader would look for it: a repository's path and commit, or which of the host's own
 * places. The file pi loaded, which is not always the one in the folder of the skill's name: the record's `file` is its path
 * then, and `?` one that is not said.
 */
export function stepsFileText(s) {
  const other = s.file === "?";
  const file = s.file ?? `${s.skill}/SKILL.md`;
  if (s.source === "repository") return `${other ? "another file under .pi/skills" : `.pi/skills/${file}`}${s.commit ? ` at ${s.commit.slice(0, 7)}` : ""}`;
  const place = s.source === "trigger" ? "the trigger's skills folder" : s.source === "overlay" ? "the host's overlay" : s.package ? `the staged package ${s.package}` : "a staged package";
  return `${other ? "another file" : file} in ${place}`;
}

const WHY = Object.freeze({
  "progress-off": "The run's trigger does not turn progress on, so it reported none of them.",
  image: "The run's job image does not take a skill's steps, so the run reports its own phases.",
  "not-written": "The worker could not hand the steps to the run, so the run reports its own phases.",
});

/** Why a run whose skill declares steps did not report against them, or null where it was asked to. */
export const stepsWhyText = (s) => (s.reported === true ? null : WHY[s.why] ?? "The run was not asked to report them.");

/**
 * Why declared steps did not read: the WorkSkillsCalm card's words with the line, the fault in the worker's, and what the run
 * does in their place. Not that nothing else changes: pi drops a skill whose frontmatter is not valid YAML, whole, and a
 * fault in the steps can be one of those. "steps unreadable, line N" is of the skill's file and not of a read the page
 * made, so the live pill's rule excepts that phrase by name (admin/test/console-pill.test.mjs); a file that did not open
 * has no line, and is said without the word.
 */
export function stepsUnreadableText(s) {
  const { line, fault } = s.unreadable;
  const what = line === undefined ? `no steps were taken from ${stepsFileText(s)}` : `steps unreadable, line ${line} of ${stepsFileText(s)}`;
  return `${s.skill}: ${what}: ${STEP_FAULTS[fault]}. ${s.why === "progress-off" ? WHY["progress-off"] : "This run reports its own phases."}`;
}

/** How long a step took the last time its skill ran to the end (issue #1603), as a person says it: rounded, since the next one will differ. */
export function lastTookText(ms) {
  if (!Number.isSafeInteger(ms) || ms < 0) return null;
  const seconds = Math.round(ms / 1000);
  if (seconds < 1) return "under a second last time";
  if (seconds < 60) return `about ${seconds} s last time`;
  const minutes = Math.round(seconds / 60);
  if (minutes < 60) return `about ${minutes} min last time`;
  return `about ${Math.floor(minutes / 60)} h${minutes % 60 === 0 ? "" : ` ${minutes % 60} min`} last time`;
}

/** What an operator is told of the notes under the steps, and a viewer of where they are: pi's words are an operator's alone. */
export const STEP_NOTES_TEXT = Object.freeze({ operator: "Under a step is pi's last note on it, shown to operators only.", viewer: "pi's notes on the steps are shown to operators only." });
