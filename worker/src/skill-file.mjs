import { basename, dirname } from "node:path";
import { createContext, Script } from "node:vm";
import { parse as parseYaml } from "yaml";
import { frontmatterHead } from "./flow-gate.mjs";

/**
 * One skill file, named as pi names it (issue #1355, `DES-SKILL-STEPS`): what a run's steps are read from
 * (skill-steps-read.mjs), and what a project's Skills page lists, which has a folder's files from its object store. Apart from
 * the walk over a job's places, which brings the preparers with it.
 */

/**
 * The most of a frontmatter handed to the YAML reader: its length, and how many places it could start another entry at, where
 * the reader compares each key of a mapping with every key before it (90,000 of them held this process for 109 seconds). It
 * is a cheap no for what no skill is, and no more than that: the longest list of steps is 37 lines.
 */
const FRONTMATTER_MAX_CHARS = 64 * 1024;
const FRONTMATTER_MAX_ENTRIES = 1000;

/**
 * How long reading one skill file may take, and all the files of one walk, in milliseconds: its YAML, its steps and whatever
 * else is made of its text. Counting what stands in a text does not bound what it costs: a mistake on every character took
 * the YAML reader 1.4 seconds, and 300 `? - ` on one line, which name nothing wrong, 4.6. A skill's own file takes a
 * millisecond or two. pi has no such limit, so past it what pi does with the file is not known from here.
 */
export const READ_FILE_MS = 250;
export const READ_WALK_MS = 1000;

/**
 * One walk's time: a function that does one file's `work` and answers `{ value }`, or null once the time is gone, this file's
 * or the walk's. `node:vm` is here for its `timeout` alone, which ends what runs inside it whatever it is doing, in the middle
 * of a loop or of a regular expression too; a file's text is data to what runs and never code. It is the clock's time, so on
 * a machine that does much else it can go with nothing wrong in the file, and every reader says that and not the file.
 *
 * That timer and the clock that counts here (`now`) are two, and the timer may be a fraction ahead. So work that was ended by what the
 * walk had left leaves nothing, whatever the clock says: no next file is begun on the difference.
 */
export function readingTime({ fileMs = READ_FILE_MS, walkMs = READ_WALK_MS, now = () => performance.now() } = {}) {
	let left = walkMs;
	return (work) => {
		if (left <= 0) return null;
		const from = now();
		limit.work = work;
		try {
			return { value: WORK.runInContext(limit, { timeout: Math.ceil(Math.min(fileMs, left)) }) };
		} catch (error) {
			if (error?.code !== "ERR_SCRIPT_EXECUTION_TIMEOUT") throw error;
			if (left <= fileMs) left = 0;
			return null;
		} finally {
			limit.work = null;
			left -= now() - from;
		}
	};
}
const limit = createContext({ work: null });
const WORK = new Script("work()");

/**
 * Between two files: with each held to its time (`READ_FILE_MS`) and the process let go after it, no text keeps a job's lock
 * from being renewed, whatever a repository holds.
 */
export const letGo = () => new Promise((resolve) => setImmediate(resolve));

/**
 * The text pi hands its YAML reader (dist/utils/frontmatter.js), "" for a file with none: from the fifth character on, so
 * what stands on the first line past `---` and one more is in it too, where `frontmatterOf`'s lines leave that line out. Null
 * past the bounds above.
 */
function yamlOf(bytes) {
	const head = frontmatterHead(bytes);
	if (head === null) return "";
	if (head.length > FRONTMATTER_MAX_CHARS) return null;
	const yaml = head.replace(/\r\n?/g, "\n").slice(4);
	return (yaml.match(/[\n:,?[{]/g)?.length ?? 0) > FRONTMATTER_MAX_ENTRIES ? null : yaml;
}

/**
 * What pi loads a skill file as, `{ name, description }`: the name it goes under, or null for one it drops (`loadSkillFromFile`): its frontmatter's `name`, else
 * its folder's, where the frontmatter is valid YAML and has a description. Undefined where the frontmatter is past the bounds.
 * Its cost is the text's to choose, so what a repository holds goes through `skillFileOf`.
 */
export function loadedSkill(bytes, path) {
	const yaml = yamlOf(bytes);
	if (yaml === null) return undefined;
	let matter = {};
	try {
		// `logLevel` keeps the reader's warnings, which quote the file, off this worker's stderr, and a drawn excerpt for every
		// mistake (`prettyErrors`) is nobody's to read here and most of what a text of mistakes costs.
		if (yaml !== "") matter = parseYaml(yaml, { logLevel: "error", prettyErrors: false }) ?? {};
	} catch {
		return null;
	}
	if (typeof matter.description !== "string" || matter.description.trim() === "") return null;
	return { name: typeof matter.name === "string" && matter.name !== "" ? matter.name : basename(dirname(path)), description: matter.description };
}
/** Its name alone, null and undefined as they are. */
export const loadedSkillName = (bytes, path) => { const got = loadedSkill(bytes, path); return got ? got.name : got; };

/**
 * One file as a list has it (`skillsIn`), read in the walk's time (`within`): `{ path, bytes, name, facts? }`, `path` the
 * parts under its place, `name` null for one pi drops and `facts` what `look` makes of the bytes and of the description pi reads (null for a file it drops). `bytes` null is a file that
 * was not read or is past a bound, with `busy` where the time was gone. `at` is where the file is, whose folder gives a skill
 * with no name of its own one.
 */
export function skillFileOf(path, bytes, { at = path, within = readingTime(), look = null } = {}) {
	const read = bytes === null ? null : within(() => {
		const got = loadedSkill(bytes, at);
		return { name: got ? got.name : got, facts: got === undefined || look === null ? null : look(bytes, got?.description ?? null) };
	});
	if (read === null) return { path, bytes: null, name: null, ...(bytes === null ? {} : { busy: true }) };
	const { name, facts } = read.value;
	return name === undefined ? { path, bytes: null, name: null } : { path, bytes, name, ...(facts === null ? {} : { facts }) };
}
