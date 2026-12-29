/**
 * The skills of one place, as a project's Skills page shows them (issue #1355, `DES-SKILLS-PAGE`): one shape, built here from
 * the files `skillsIn` (skill-steps-read.mjs) found and named, and rebuilt here field by field from whatever a Valkey key
 * holds, so the worker that writes it and the console that draws it cannot come to mean two things. Pure: it opens nothing.
 *
 * EVERY WORD IS THE FILE'S, and the file is whatever its repository's authors merged. So nothing is kept as it stands: a name
 * is a skill's name by its charset or it is not kept, a path is `recordedStepsFile`'s, a step is the strict parser's, and the
 * frontmatter's own text is cut to bounds and has every character that would change what a reader sees written out. The
 * body is never kept: what it gives is which of the place's other skills it names.
 *
 * WHO READS WHAT. A name, its steps and where it is are for every role. The frontmatter's text (`front`, and `what`, which is of it) is an operator's.
 *
 *   { name, file, state, ai, what?, steps? | unreadable?, front?, mentions? }
 *
 *   name       the name pi loads it under; for a file pi does not load, or one whose own name no automation can give, its
 *              folder's
 *   file       its path under the place's skills folder (a package's under the package), or `?`
 *   state      `loads`; `skipped`, pi drops it (its frontmatter is not valid YAML, or it has no description); `taken`, another
 *              file of this place, met first, has the name; `odd`, it loads under a name no automation can give; `shut`, it
 *              did not open or is over 1 MiB
 *   ai         whether a job or an agent may start it, by the gate's own reading (`readFlowGate`): the file stands in the
 *              folder of the skill's name, the one path the gate looks at, and says `ai-trigger: allow`
 *   what       what the skill does (issue #1708): the first sentence of the description pi reads, on one line
 *   steps      what `parseSkillSteps` read; `unreadable` its `{ line?, fault }`; neither for a file that declares none
 *   front      `{ text, steps?, more? }`: the frontmatter's lines, which of them are `steps:` and its list, and how many
 *              lines were cut
 *   mentions   the place's other skills its text names, for a skill with no steps that read: a guess (`docs/graph.md`)
 */
import { aiTriggerAllows, frontmatterOf, parseSkillSteps, SKILL_NAME_RE, STEP_FAULTS, stepsLines } from "./flow-gate.mjs";
import { escapeControls } from "./projects.mjs";
import { letGo, readingTime } from "./skill-file.mjs";
import { recordedSteps, recordedStepsFile } from "./skill-steps.mjs";

/** Why a file is or is not a skill a job can run, the closed list above. */
export const SKILL_STATES = Object.freeze(["loads", "skipped", "taken", "odd", "shut", "busy"]);

/**
 * The bounds of one place's list. `lines`, `lineChars` and `frontChars` are one skill's frontmatter; a declared list of 12
 * steps is at most 37 lines, so the steps of any file that puts them first are whole. `bytes` is the whole list as JSON: past
 * it the frontmatters go, last first, and then the skills, counted in `more`.
 */
export const SKILL_LIST_LIMITS = Object.freeze({ skills: 128, lines: 64, lineChars: 200, frontChars: 4096, whatChars: 160, mentions: 8, textChars: 64 * 1024, bytes: 256 * 1024 });

const isObject = (v) => v !== null && typeof v === "object" && !Array.isArray(v);
const count = (v) => (Number.isSafeInteger(v) && v >= 0 ? v : 0);

/** What a description says a skill does: its first sentence on one line, cut to its bound with what does not show written out, or null. */
function whatOf(description) {
	if (typeof description !== "string") return null;
	// By code points and before it is written out, as a line of the frontmatter is; the bound is eight times over, so a sentence that is long is seen to be.
	const flat = description.slice(0, SKILL_LIST_LIMITS.whatChars * 8).toWellFormed().replace(/\s+/g, " ").trim();
	// A full stop ends a sentence where another one, or nothing, comes after it: not in "Node 22.19", "e.g. a flag" or "SKILL.md".
	const end = /(?<!\b(?:e\.g|i\.e|vs))[.!?](?= \p{Lu}|$)/u.exec(flat);
	const said = [...escapeControls(end === null ? flat : flat.slice(0, end.index))];
	return said.length === 0 ? null : said.length > SKILL_LIST_LIMITS.whatChars ? `${said.slice(0, SKILL_LIST_LIMITS.whatChars - 1).join("").trimEnd()}…` : said.join("");
}

/** The text of a frontmatter for a page: its lines, each cut and with what does not show written out. */
function frontOf(bytes) {
	const front = frontmatterOf(bytes);
	if (front === null) return null;
	const kept = [];
	let chars = 0;
	for (const line of front.lines.slice(0, SKILL_LIST_LIMITS.lines)) {
		// Cut before it is written out, so a line of a megabyte is not walked whole, and by code points, so no half of one stays.
		const shown = escapeControls([...line.slice(0, SKILL_LIST_LIMITS.lineChars * 2)].slice(0, SKILL_LIST_LIMITS.lineChars).join("").toWellFormed());
		chars += shown.length + 1;
		if (chars > SKILL_LIST_LIMITS.frontChars) break;
		kept.push(line.length > SKILL_LIST_LIMITS.lineChars ? `${shown}…` : shown);
	}
	const marked = stepsLines(front.lines);
	const steps = marked === null || marked[0] >= kept.length ? null : [marked[0], Math.min(marked[1], kept.length)];
	const more = front.lines.length - kept.length;
	return { text: kept.join("\n"), ...(steps === null ? {} : { steps }), ...(more > 0 ? { more } : {}) };
}

/**
 * Which of `names` a text gives, in their order: a name stands alone, with no character of the skill charset beside it, the
 * rule of the Flows map's `findSiblingMentions` (a test holds the two to one answer). One pass over the text's own words,
 * whatever the number of names: a place may hold a hundred skills of a megabyte each.
 */
export function namedSkills(text, names) {
	const said = new Set(String(text).slice(0, SKILL_LIST_LIMITS.textChars).match(/[a-z0-9_-]+/g) ?? []);
	return names.filter((name) => said.has(name));
}

/**
 * What a list says of one file, beside its name: `skillsIn`'s `look`, so it is made in the walk's time, a file at a time.
 * `open` is whether the AI trigger gate's line is there, and `text` as much of a skill with no steps as names are looked for in.
 */
export function listedFacts(bytes, description = null) {
	const { steps, unreadable } = parseSkillSteps(bytes);
	return { steps, unreadable, what: whatOf(description), front: frontOf(bytes), open: aiTriggerAllows(bytes), text: steps ? null : bytes.toString("utf8").slice(0, SKILL_LIST_LIMITS.textChars) };
}

/**
 * One place's list from the files found there: `{ skills, more, unnamed, unknown? }`, sorted by name. `unnamed` counts the
 * files with no name this can show, `more` the skills past the bound, `unknown` is `skillsIn`'s word for a list that may
 * not be whole, or `busy` where the time went before every file was read. A generator, which stops after each text it went
 * through: `listSkills` lets the process go there. `within` is the walk's time; a guess it has none left for is left out.
 */
export function* listing({ files, more = 0, unknown }, { within = readingTime() } = {}) {
	const out = [];
	const taken = new Set();
	let unnamed = 0;
	for (const { path, bytes, name, busy, facts } of files) {
		const folder = path.split("/").slice(0, -1).pop() ?? "";
		const usable = typeof name === "string" && SKILL_NAME_RE.test(name);
		const shown = usable ? name : SKILL_NAME_RE.test(folder) ? folder : null;
		if (shown === null) {
			unnamed++;
			continue;
		}
		const state = busy ? "busy" : bytes === null ? "shut" : name === null ? "skipped" : !usable ? "odd" : taken.has(name) ? "taken" : "loads";
		if (state === "loads") taken.add(name);
		const at = { name: shown, file: recordedStepsFile(path), state };
		if (bytes === null) {
			out.push({ ...at, ai: false });
			continue;
		}
		const { steps, unreadable, what, front, open, text } = facts;
		out.push({ ...at, ai: path === `${shown}/SKILL.md` && open, ...(what === null ? {} : { what }), ...(steps ? { steps } : {}), ...(unreadable ? { unreadable } : {}), ...(front === null ? {} : { front }), text });
	}
	const names = [...taken].sort();
	const skills = [];
	for (const { text, ...skill } of out.sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0))) {
		const said = typeof text === "string" && skill.state === "loads" ? (within(() => namedSkills(text, names.filter((name) => name !== skill.name)))?.value ?? []) : [];
		skills.push({ ...skill, ...(said.length > 0 ? { mentions: said.slice(0, SKILL_LIST_LIMITS.mentions) } : {}) });
		if (typeof text === "string") yield;
	}
	const why = unknown ?? (files.some(({ busy }) => busy) ? "busy" : undefined);
	return fit({ skills: skills.slice(0, SKILL_LIST_LIMITS.skills), more: more + Math.max(0, skills.length - SKILL_LIST_LIMITS.skills), unnamed, ...(why === undefined ? {} : { unknown: why }) });
}

/** `listing` with the process let go between two texts, so a list of the longest skills holds no more than one of them. */
export async function listSkills(found, opts) {
	const steps = listing(found, opts);
	for (;;) {
		const { done, value } = steps.next();
		if (done) return value;
		await letGo();
	}
}

/** A list held to its bytes: the frontmatters go first, from the last skill up, and then the skills. */
function fit(list) {
	const size = (value) => Buffer.byteLength(JSON.stringify(value), "utf8");
	let bytes = size(list);
	const skills = [...list.skills];
	for (let i = skills.length - 1; i >= 0 && bytes > SKILL_LIST_LIMITS.bytes; i--) {
		if (skills[i].front === undefined) continue;
		const { front, ...rest } = skills[i];
		bytes -= size(front) + 9;
		skills[i] = rest;
	}
	let { more } = list;
	while (skills.length > 0 && bytes > SKILL_LIST_LIMITS.bytes) {
		bytes -= size(skills.pop()) + 1;
		more++;
	}
	return { ...list, skills, more };
}

function listedFront(raw) {
	if (!isObject(raw) || typeof raw.text !== "string" || raw.text.length > SKILL_LIST_LIMITS.frontChars * 2) return null;
	// Written out again: what a key holds is whoever can write Valkey's, and the escape leaves its own output as it is.
	const text = raw.text.split("\n").slice(0, SKILL_LIST_LIMITS.lines).map(escapeControls).join("\n");
	const lines = text.split("\n").length;
	const at = Array.isArray(raw.steps) && raw.steps.length === 2 && raw.steps.every((n) => Number.isSafeInteger(n) && n >= 0 && n <= lines) && raw.steps[0] < raw.steps[1] ? { steps: [raw.steps[0], raw.steps[1]] } : {};
	return { text, ...at, ...(count(raw.more) > 0 ? { more: raw.more } : {}) };
}

/** One skill REBUILT from what a key holds, or null where it is not this shape. */
export function listedSkill(raw) {
	if (!isObject(raw) || typeof raw.name !== "string" || !SKILL_NAME_RE.test(raw.name) || !SKILL_STATES.includes(raw.state)) return null;
	const at = { name: raw.name, file: recordedStepsFile(raw.file), state: raw.state, ai: raw.ai === true && !["shut", "busy"].includes(raw.state) };
	const front = listedFront(raw.front);
	// Written out and cut again, as `front` is: a key is whoever can write Valkey's.
	const what = whatOf(raw.what);
	const steps = raw.steps === undefined ? null : recordedSteps(raw.steps);
	const { line, fault } = isObject(raw.unreadable) ? raw.unreadable : {};
	const unreadable = typeof fault === "string" && Object.hasOwn(STEP_FAULTS, fault) ? { ...(Number.isSafeInteger(line) && line > 0 ? { line } : {}), fault } : null;
	const mentions = (Array.isArray(raw.mentions) ? raw.mentions : []).filter((name) => typeof name === "string" && SKILL_NAME_RE.test(name)).slice(0, SKILL_LIST_LIMITS.mentions);
	return { ...at, ...(what === null ? {} : { what }), ...(steps ? { steps } : unreadable ? { unreadable } : {}), ...(front === null ? {} : { front }), ...(!steps && mentions.length > 0 ? { mentions } : {}) };
}

/** Why a list may not be whole: `skillsIn`'s words, `patterns`, a package that lists its skills by pattern, and `busy`, a machine that had no time to read every file. */
export const SKILL_LIST_UNKNOWN = Object.freeze(["busy", "ignore-file", "folder", "file", "too-deep", "too-many-files", "patterns"]);

/** A place's list REBUILT, or null where it is not one. A skill that is not this shape is left out and counted. */
export function listedSkills(raw) {
	if (!isObject(raw) || !Array.isArray(raw.skills)) return null;
	const skills = raw.skills.slice(0, SKILL_LIST_LIMITS.skills).map(listedSkill);
	const kept = skills.filter(Boolean);
	return { skills: kept, more: count(raw.more) + (raw.skills.length - kept.length), unnamed: count(raw.unnamed), ...(SKILL_LIST_UNKNOWN.includes(raw.unknown) ? { unknown: raw.unknown } : {}) };
}
