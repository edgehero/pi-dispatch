/**
 * What a person calls an automation (issue #1359): the `name` of its entry in the triggers file, else its skill and its row,
 * the words every page used before an entry could have a name. ONE function, so a list, a Confirm, a chat's answer, doctor
 * and the command line say the same automation the same way.
 *
 * A module of its own and nearly a leaf: the console's pages import it without the triggers loader.
 */
import { outOfSight } from "./unseen.mjs";

/** The longest name, in characters as a reader counts them. A label on a row, never a description. */
export const AUTOMATION_NAME_MAX = 60;

/**
 * What is wrong with a name, as the end of a sentence about it, or null. The rule of a project's name and a council's words
 * (`outOfSight`, issue #1446): nothing in it that a reader does not see, since a person reads a name on a Confirm and signs
 * for what it names. One line. Never repeats the text, which is free text on its way to a log.
 */
export function automationNameProblem(value) {
	const size = `must be text of 1 to ${AUTOMATION_NAME_MAX} characters`;
	if (typeof value !== "string") return size;
	const text = value.trim();
	if (text === "") return `${size} (leave it out to have none)`;
	if ([...text].length > AUTOMATION_NAME_MAX) return `${size}, and this one has ${[...text].length}`;
	if (/[\r\n\u0085\u2028\u2029]/.test(text)) return "must be on one line";
	const unseen = outOfSight(text);
	return unseen === null ? null : `holds ${unseen}`;
}

/** An automation's skill and row, for one with no name: `triage (Trigger 3)`. One with no skill is named by its row alone. */
export function automationRowWords(automation, index) {
	const flow = automation?.run?.flow ?? automation?.flow;
	return typeof flow === "string" && flow !== "" ? `${flow} (Trigger ${index + 1})` : `Trigger ${index + 1}`;
}

/**
 * The automation at raw position `index`, as a person knows it: its name, else `words` (a surface's own for one with no name,
 * the skill and the row where it has none). `automation` is an entry of the file, raw or as the loader reads it, or a display
 * row with `name` and `flow`. Rows count from 1, as they do on every page. A name that is not one is none.
 */
export function automationName(automation, index, words = automationRowWords) {
	return automationNameProblem(automation?.name) === null ? automation.name.trim() : words(automation, index);
}

/**
 * How a line of doctor, a backup or the command line names an automation, inside a sentence of its own: the name in quotes
 * with its row, else what starts it, a schedule by its id and any other by its row. Rows count from 1 here too: they counted
 * from 0 until issue #1359, one below the row the console showed for the same automation.
 */
export function automationLabel(entry, index) {
	const type = entry?.on?.type;
	const named = automationNameProblem(entry?.name) === null ? entry.name.trim() : null;
	if (named !== null) return `"${named}" (trigger #${index + 1})`;
	if (type === "after_merge") return `after_merge "${entry.on.id}"`;
	return type === "cron" ? `cron "${entry.on.id}"` : `${type} trigger #${index + 1}`;
}
