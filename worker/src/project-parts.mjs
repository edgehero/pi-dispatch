/**
 * The parts of a project (issue #1668, `REQ-PROJECT-PROGRESS`): `progress: { parts, repair }` of a project in projects.json, a person's to
 * write. A part is something the product does, such as Sign in or Checkout: `{ id, name, test?, label?, files?, repo?, check? }`.
 *
 * A TASK BELONGS TO A PART by the part's `label`, or by a file its pull request changes (`files`, path rules as a merge grant's are
 * written), and where a part has both either is enough. With files alone nothing belongs to it until a pull request touches one, since an
 * issue says no file.
 *
 * THE ID NEVER CHANGES. A part's facts and its kept weeks are held under it, so a new name keeps the history, and a part that is taken out
 * keeps its past weeks under an id no later part gets.
 *
 * `test` is the line a test of main is told to try, `repo` the one member it is in (absent: every member of the project), and `check` the
 * name of the repository's own check that says whether it works, where the repository's checks are the test. `repair` holds the labels of a
 * task that puts right what already worked.
 *
 * Pure and nearly a leaf: the file's reader, the look at the parts, the test of main and the console read the same rules.
 */
import { configError } from "./config.mjs";
import { globProblem } from "./merge-grant.mjs";
import { pathAllowed } from "./protected-paths.mjs";
import { taskLabelProblem } from "./task-kinds.mjs";
import { hiddenCharacter, outOfSight, withoutHidden } from "./unseen.mjs";
import { workLabelOf } from "./work-record.mjs";

export const PARTS_MAX = 10;
export const PART_NAME_MAX = 40;
export const PART_TEST_MAX = 200;
export const PART_FILES_MAX = 10;
/** The longest name of a repository's check, as a forge writes one. */
export const PART_CHECK_MAX = 200;
export const REPAIR_LABELS_MAX = 5;
export const PART_ID_RE = /^[a-z0-9][a-z0-9-]{0,31}$/;
const PART_KEYS = Object.freeze(["id", "name", "test", "label", "files", "repo", "check"]);

/** What is wrong with one line of a person's words of at most `max` characters, as the end of a sentence, or null. */
function lineProblem(value, max) {
	if (typeof value !== "string" || value.trim() === "" || value.trim().length > max) return `must be 1 to ${max} characters`;
	if (/[\p{Cc}\u2028\u2029]/u.test(value)) return "must be on one line";
	const unseen = outOfSight(value);
	return unseen === null ? null : `holds ${unseen}`;
}
export const partNameProblem = (value) => lineProblem(value, PART_NAME_MAX);
export const partTestProblem = (value) => lineProblem(value, PART_TEST_MAX);
export const partCheckProblem = (value) => lineProblem(value, PART_CHECK_MAX);
/** The same for its path rules: a list of 1 to `PART_FILES_MAX`, each once. */
export function partFilesProblem(value) {
	if (!Array.isArray(value) || value.length === 0 || value.length > PART_FILES_MAX) return `must be 1 to ${PART_FILES_MAX} paths`;
	const wrong = value.map(globProblem).find((why) => why !== null);
	if (wrong !== undefined) return `do not read as paths: ${wrong}`;
	return new Set(value).size === value.length ? null : "name one path twice";
}
/** Two names that a reader cannot tell apart are one. */
export const partNameKey = (name) => name.normalize("NFC").trim().replace(/\s+/gu, " ").toLowerCase();

/**
 * One line of the file as it is read: refused where `write` is about to store what nobody sees, else read without it, as a project's own name
 * is, so that no worker stops over it.
 */
function read(value, max, where, path, write) {
	const hidden = typeof value === "string" && !write && hiddenCharacter(value) !== null;
	const text = hidden ? withoutHidden(value) : value;
	const why = lineProblem(text, max);
	// Never the words: they are free text, and this message can reach a log line.
	if (why !== null) throw configError(`${where} ${why}: ${path}`);
	return text.trim();
}

function parsePart(raw, where, path, { write, members }) {
	if (raw === null || typeof raw !== "object" || Array.isArray(raw)) throw configError(`${where}: must be an object with an id, a name, and a label or files: ${path}`);
	const other = Object.keys(raw).find((key) => !PART_KEYS.includes(key));
	if (other !== undefined) throw configError(`${where}: takes ${PART_KEYS.join(", ")} and nothing else: ${path}`);
	if (typeof raw.id !== "string" || !PART_ID_RE.test(raw.id)) throw configError(`${where}: id must be 1 to 32 lowercase letters, digits and "-", starting with a letter or digit: ${path}`);
	const part = { id: raw.id, name: read(raw.name, PART_NAME_MAX, `${where}: its name`, path, write) };
	if (raw.test !== undefined) part.test = read(raw.test, PART_TEST_MAX, `${where}: its test`, path, write);
	if (raw.label === undefined && raw.files === undefined) throw configError(`${where}: needs a label, files or both, so that a task can belong to it: ${path}`);
	if (raw.label !== undefined) {
		const why = taskLabelProblem(raw.label);
		if (why !== null) throw configError(`${where}: its label ${why}: ${path}`);
		part.label = raw.label.trim();
	}
	if (raw.files !== undefined) {
		const why = partFilesProblem(raw.files);
		if (why !== null) throw configError(`${where}: its files ${why}: ${path}`);
		part.files = Object.freeze([...raw.files]);
	}
	if (raw.repo !== undefined) {
		if (!members.includes(raw.repo)) throw configError(`${where}: its repo must be one of the project's own members: ${path}`);
		part.repo = raw.repo;
	}
	if (raw.check !== undefined) part.check = read(raw.check, PART_CHECK_MAX, `${where}: its check`, path, write);
	return Object.freeze(part);
}

/**
 * The `progress` of one project entry, or null where it has none or an empty one. Throws `configError` on anything else, with the part's
 * place and never its words. A near miss of the key is refused: a list this file's readers drop shows a project without parts.
 */
export function parseProgress(entry, at, path, { write = false, members = [] } = {}) {
	for (const key of Object.keys(entry)) {
		if (key !== "progress" && ["progress", "parts"].includes(key.replace(/[^a-z0-9]/gi, "").toLowerCase())) throw configError(`${at}: ${key} is not a field: did you mean "progress", with "parts" and "repair" in it? A near miss is refused rather than ignored: ${path}`);
	}
	const raw = entry.progress;
	if (raw === undefined) return null;
	if (raw === null || typeof raw !== "object" || Array.isArray(raw)) throw configError(`${at}: progress must be an object with "parts" and "repair": ${path}`);
	if (Object.keys(raw).some((key) => key !== "parts" && key !== "repair")) throw configError(`${at} progress: takes parts and repair and nothing else: ${path}`);
	const { parts = [], repair = [] } = raw;
	if (!Array.isArray(parts) || parts.length > PARTS_MAX) throw configError(`${at} progress: parts must be a list of at most ${PARTS_MAX}: ${path}`);
	if (!Array.isArray(repair) || repair.length > REPAIR_LABELS_MAX) throw configError(`${at} progress: repair must be a list of at most ${REPAIR_LABELS_MAX} labels: ${path}`);
	const out = parts.map((part, i) => parsePart(part, `${at} progress part ${i + 1}`, path, { write, members }));
	for (const [i, part] of out.entries()) {
		if (out.slice(0, i).some((p) => p.id === part.id)) throw configError(`${at} progress part ${i + 1}: an earlier part has its id: ${path}`);
		if (out.slice(0, i).some((p) => partNameKey(p.name) === partNameKey(part.name))) throw configError(`${at} progress part ${i + 1}: an earlier part has its name: ${path}`);
	}
	const labels = repair.map((label, i) => {
		const why = taskLabelProblem(label);
		if (why !== null) throw configError(`${at} progress: repair label ${i + 1} ${why}: ${path}`);
		return label.trim();
	});
	if (new Set(labels.map(workLabelOf)).size !== labels.length) throw configError(`${at} progress: repair names one label twice: ${path}`);
	return out.length === 0 && labels.length === 0 ? null : Object.freeze({ parts: Object.freeze(out), repair: Object.freeze(labels) });
}

/** The block as the file stores it, for a writer that rebuilds a project's entry whole. */
export const storedProgress = (progress) => ({
	...(progress.parts.length > 0 && { parts: progress.parts.map((part) => ({ ...part, ...(part.files && { files: [...part.files] }) })) }),
	...(progress.repair.length > 0 && { repair: [...progress.repair] }),
});

/** A project's parts, `[]` for one that names none. */
export const partsOf = (project) => project?.progress?.parts ?? [];
/** Whether a part is in `member`, by a forge's own reading of a repository's name: without letter case. */
export const partIsIn = (part, member) => part.repo === undefined || part.repo.toLowerCase() === String(member).toLowerCase();
/** The parts of a project that a test of `member` can speak of. */
export const partsIn = (project, member) => partsOf(project).filter((part) => partIsIn(part, member));

/**
 * Whether a task belongs to `part`: true, false, or null where that is not known. `labels` its labels as they compare (`workLabelsOf`), or
 * null where nobody read them; `paths` the files its pull request changes, or null where it has none yet or they were not read, and
 * `whole` false where the list is longer than what was read. `member` the repository it is in.
 */
export function partFits(part, { member, labels = null, paths = null, whole = true }) {
	if (!partIsIn(part, member)) return false;
	if (part.label !== undefined && labels?.includes(workLabelOf(part.label))) return true;
	if (part.files !== undefined && paths?.some((file) => pathAllowed(file, part.files))) return true;
	return (part.label !== undefined && labels === null) || (part.files !== undefined && (paths === null || !whole)) ? null : false;
}

/** Whether a task puts right what worked before, by its labels: true, false, or null where a label could say so and none were read. */
export function isRepair(project, labels) {
	const repair = project?.progress?.repair ?? [];
	if (repair.length === 0) return false;
	return labels === null || labels === undefined ? null : repair.some((label) => labels.includes(workLabelOf(label)));
}
