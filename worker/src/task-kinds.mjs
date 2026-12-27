/**
 * What a project's tasks are for (issue #1572, `REQ-WEEK-RESULT`): the `taskKinds` of a project in projects.json, a list of rules a person
 * wrote, each `{ kind, label }` or `{ kind, automation }`. Three kinds: `product`, `upkeep`, and `self`, the pipeline itself.
 *
 * THE FIRST RULE THAT FITS WINS, in the person's own order, so a task with two labels has one kind and a page can say which rule gave
 * it. A task no rule fits is `none`, not sorted, and never product: a number that is too high for nobody's reason is what this replaces.
 *
 * No model, no title and no text is read. A label is compared as forges compare them (`workLabelOf`). An automation is named as a person
 * knows it: by its name, or by the id of one that has one. One with neither cannot be named, since a row's number is another
 * automation's as soon as one above it goes.
 *
 * Pure and nearly a leaf: the file's reader, the week's record and the console's settings read the same rules.
 */
import { AUTOMATION_NAME_MAX, automationNameProblem } from "./automation-name.mjs";
import { configError } from "./config.mjs";
import { outOfSight } from "./unseen.mjs";
import { WORK_LABEL_MAX, workLabelOf } from "./work-record.mjs";

export const TASK_KINDS = Object.freeze(["product", "upkeep", "self"]);
/** What a task no rule fits is. */
export const TASK_KIND_NONE = "none";
export const TASK_KIND_RULES_MAX = 50;
const ID_RE = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,159}$/;

/** What is wrong with a rule's label, as the end of a sentence, or null. */
export function taskLabelProblem(value) {
	if (typeof value !== "string" || workLabelOf(value) === "" || value.length > WORK_LABEL_MAX) return `must be a label of 1 to ${WORK_LABEL_MAX} characters`;
	if (/\p{Cc}/u.test(value)) return "must be on one line";
	const unseen = outOfSight(value);
	return unseen === null ? null : `holds ${unseen}`;
}
/** The same for its automation. */
export const taskAutomationProblem = (value) => (automationNameProblem(value) === null || (typeof value === "string" && ID_RE.test(value)) ? null : `must be an automation's name of at most ${AUTOMATION_NAME_MAX} characters, or its id`);

/** What makes two rules one: what they look for, since the second of two alike never fits anything. */
const ruleKey = (rule) => (rule.label !== undefined ? `label ${workLabelOf(rule.label)}` : `automation ${rule.automation.trim()}`);

/**
 * The `taskKinds` of one project entry as the file has it: the rules rebuilt, `[]` where it has none. Throws `configError` on anything else,
 * with the rule's place and never its words. A near miss of the key is refused: a list this file's readers drop sorts nothing.
 */
export function parseTaskKinds(entry, at, path) {
	for (const key of Object.keys(entry)) {
		if (key !== "taskKinds" && ["taskkind", "taskkinds", "kinds"].includes(key.replace(/[^a-z0-9]/gi, "").toLowerCase())) throw configError(`${at}: ${key} is not a field: did you mean "taskKinds"? A near miss is refused rather than ignored, since its rules would sort nothing: ${path}`);
	}
	if (entry.taskKinds === undefined) return [];
	if (!Array.isArray(entry.taskKinds) || entry.taskKinds.length > TASK_KIND_RULES_MAX) throw configError(`${at}: taskKinds must be a list of at most ${TASK_KIND_RULES_MAX} rules: ${path}`);
	const seen = new Set();
	return entry.taskKinds.map((raw, i) => {
		const where = `${at} taskKinds rule ${i + 1}`;
		if (raw === null || typeof raw !== "object" || Array.isArray(raw)) throw configError(`${where}: must be an object with a kind and a label or an automation: ${path}`);
		if (Object.keys(raw).some((key) => !["kind", "label", "automation"].includes(key))) throw configError(`${where}: takes kind, and label or automation, and nothing else: ${path}`);
		if (!TASK_KINDS.includes(raw.kind)) throw configError(`${where}: kind must be ${TASK_KINDS.join(", ")}: ${path}`);
		if ((raw.label === undefined) === (raw.automation === undefined)) throw configError(`${where}: needs a label or an automation, one of the two: ${path}`);
		const why = raw.label !== undefined ? taskLabelProblem(raw.label) : taskAutomationProblem(raw.automation);
		if (why !== null) throw configError(`${where}: its ${raw.label !== undefined ? "label" : "automation"} ${why}: ${path}`);
		const rule = Object.freeze(raw.label !== undefined ? { kind: raw.kind, label: raw.label.trim() } : { kind: raw.kind, automation: raw.automation.trim() });
		if (seen.has(ruleKey(rule))) throw configError(`${where}: an earlier rule looks for the same, so this one would never be used: ${path}`);
		seen.add(ruleKey(rule));
		return rule;
	});
}

/** The rules as the file stores them, for a writer that rebuilds a project's entry whole. */
export const storedTaskKinds = (rules) => rules.map((rule) => ({ ...rule }));

/**
 * What a task was for by `rules`: `{ kind, rule }`, `rule` its place in the list or null. `labels` the labels it has (`workLabelsOf`), or null
 * where nobody read them; `automation` the one that made it, `{ name, id }`, each null where it has none, or null for no automation.
 * `unsure` true where a rule on a label comes before the one that fits, or none fits, and the labels are not known: it may be another kind.
 */
export function taskKindOf(rules, { labels = null, automation = null } = {}) {
	const has = new Set(labels ?? []);
	let unsure = false;
	for (const [i, rule] of (rules ?? []).entries()) {
		if (rule.label !== undefined) {
			if (labels === null) unsure = true;
			else if (has.has(workLabelOf(rule.label))) return { kind: rule.kind, rule: i, unsure: false };
		} else if (automation !== null && [automation.name, automation.id].includes(rule.automation)) {
			// What nobody could judge comes first in the person's order, so this one is not said to be its kind.
			return unsure ? { kind: TASK_KIND_NONE, rule: null, unsure } : { kind: rule.kind, rule: i, unsure };
		}
	}
	return { kind: TASK_KIND_NONE, rule: null, unsure };
}
