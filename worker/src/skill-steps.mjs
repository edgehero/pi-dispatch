import { SKILL_NAME_RE, STEP_FAULTS, STEP_ID_RE, stepNameAllowed, STEPS_MAX } from "./flow-gate.mjs";
import { isPackageName } from "./package-names.mjs";

/**
 * The steps a run's skill declares (issue #1355, `DES-SKILL-STEPS`), as the run record and the run's steps key hold them:
 * one shape, rebuilt by one function on every way in, so the worker that writes it and the console that reads it cannot
 * come to mean two things. skill-steps-read.mjs finds the file and fills this in; this module opens nothing.
 *
 *   skill      the flow's name
 *   source     where the job loads the skill from, the loader's own precedence: `repository`, `trigger`, `overlay`, `package`
 *   commit     `repository` alone: the commit the file was read at
 *   package    `package` alone: the staged package's name
 *   file       the file's path, only where it is not `<skill>/SKILL.md`: pi names a skill by its frontmatter, so `fix` may be
 *              in `frontend/SKILL.md`. Under the source's skills folder, for a package under the package; `?` for one outside
 *              `FILE_RE`, which is said without its name
 * and then either
 *   steps      `[{ id, name, uses? }]`, 1 to 12, as the file declares them
 *   reported   whether the run was asked to report against them; `why` when it was not (`SKILL_STEPS_WHY`)
 *   reached    the indexes the run reported, ascending, absent when nothing read them; `last` the newest of them
 *   took       how long each step took, in ms and in the steps' order, null where it is not known (issue #1603): from its report
 *              to the next step's, without the time a question waited for its answer. Absent when no step was measured
 * or
 *   unreadable `{ line?, fault }`, a word of `STEP_FAULTS`, the line absent for a file that did not open, with `why` beside it
 *              only where the run was not going to report any steps (`progress-off`)
 *
 * STEPS ARE LABELS. They add no tool, stage, permission or gate, and nothing decides anything from them.
 *
 * WHOSE WORDS. `steps[].name` is the repository's text (or the operator's, for the other three sources), read before the
 * agent runs from a file the agent cannot write for this run, so a viewer may read it, where a phase name is the agent's
 * and only an operator may. `reached` and `last` come from the transcript, which the agent can write: indexes into the
 * list and nothing else, so a forged one can at most mark a step that was not done.
 */

/** Where a job loads a skill from, in the loader's order (image/runner/src/loader.mjs; host-loads.mjs `flowTierOf`). */
export const SKILL_STEPS_SOURCES = Object.freeze(["repository", "trigger", "overlay", "package"]);

/**
 * Why a run whose skill declares steps did not report against them. `progress-off`: its trigger does not set
 * `run.progress`, which declared steps do not turn on (the owner's decision on #1355). `image`: the job image does not
 * declare `progressSteps`, so its runner would refuse the argument, and the run reports phases as before. `not-written`:
 * the steps could not be put in the job directory, the same.
 */
export const SKILL_STEPS_WHY = Object.freeze(["progress-off", "image", "not-written"]);

/** A path as it may be kept and shown: folders and a name in plain letters, digits, dots, dashes and underscores, and short. */
const FILE_RE = /^(?=.{1,200}$)(?:\w[\w.-]*\/)*\w[\w.-]*\.md$/;

/** `file` for a path (a string with `/` between its parts): itself, or `?` for one outside the charset or the length. */
export const recordedStepsFile = (path) => (typeof path === "string" && FILE_RE.test(path) ? path : "?");

const COMMIT_RE = /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/;
const isObject = (v) => v !== null && typeof v === "object" && !Array.isArray(v);

/** Declared steps rebuilt field by field, or null when they are not the parser's: 1 to 12, each id its own. */
export function recordedSteps(list) {
	if (!Array.isArray(list) || list.length < 1 || list.length > STEPS_MAX) return null;
	const ids = new Set();
	const out = [];
	for (const step of list) {
		if (!isObject(step) || typeof step.id !== "string" || !STEP_ID_RE.test(step.id) || ids.has(step.id) || !stepNameAllowed(step.name)) return null;
		if (step.uses !== undefined && !(typeof step.uses === "string" && SKILL_NAME_RE.test(step.uses))) return null;
		ids.add(step.id);
		out.push({ id: step.id, name: step.name, ...(step.uses === undefined ? {} : { uses: step.uses }) });
	}
	return out;
}

/** The longest a step is said to have taken: a job's own ceiling is under it, so past it a time is a clock's fault. */
export const STEP_TIME_MAX_MS = 7 * 86_400_000;

/** One time per step rebuilt, or null when the list is not that or knows none of them. */
export function recordedStepTimes(list, steps) {
	if (!Array.isArray(list) || list.length !== steps) return null;
	const out = list.map((ms) => (Number.isSafeInteger(ms) && ms >= 0 && ms <= STEP_TIME_MAX_MS ? ms : null));
	return out.some((ms) => ms !== null) ? out : null;
}

/** The shape above, REBUILT from what a caller, a record or a key holds, or null when there is nothing to show or it is not the shape. */
export function recordedSkillSteps(raw) {
	if (!isObject(raw) || typeof raw.skill !== "string" || !SKILL_NAME_RE.test(raw.skill) || !SKILL_STEPS_SOURCES.includes(raw.source)) return null;
	const at = {
		skill: raw.skill,
		source: raw.source,
		...(raw.source === "repository" && typeof raw.commit === "string" && COMMIT_RE.test(raw.commit) ? { commit: raw.commit } : {}),
		...(raw.source === "package" && isPackageName(raw.package) ? { package: raw.package } : {}),
		...(raw.file === undefined ? {} : { file: recordedStepsFile(raw.file) }),
	};
	if (isObject(raw.unreadable)) {
		const { line, fault } = raw.unreadable;
		if (typeof fault !== "string" || !Object.hasOwn(STEP_FAULTS, fault)) return null;
		return { ...at, unreadable: { ...(Number.isSafeInteger(line) && line > 0 ? { line } : {}), fault }, ...(raw.why === "progress-off" ? { why: raw.why } : {}) };
	}
	const steps = recordedSteps(raw.steps);
	if (steps === null) return null;
	if (raw.reported !== true) return { ...at, steps, reported: false, ...(SKILL_STEPS_WHY.includes(raw.why) ? { why: raw.why } : {}) };
	if (!Array.isArray(raw.reached)) return { ...at, steps, reported: true };
	const isStep = (i) => Number.isSafeInteger(i) && i >= 0 && i < steps.length;
	const reached = [...new Set(raw.reached.slice(0, STEPS_MAX).filter(isStep))].sort((a, b) => a - b);
	const took = recordedStepTimes(raw.took, steps.length)?.map((ms, i) => (reached.includes(i) ? ms : null));
	return { ...at, steps, reported: true, reached, ...(isStep(raw.last) && reached.includes(raw.last) ? { last: raw.last } : {}), ...(took?.some((ms) => ms !== null) ? { took } : {}) };
}
