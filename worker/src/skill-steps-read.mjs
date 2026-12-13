import * as nodeFs from "node:fs";
import { basename, dirname, isAbsolute, join, relative, sep } from "node:path";
import { parseSkillSteps, SKILL_NAME_RE } from "./flow-gate.mjs";
import { PROGRESS_STEPS_CAPABILITY } from "./image-preflight.mjs";
import { PACKAGE_CANARY_SUBDIR } from "./package-canary.mjs";
import { PACKAGES_SUBDIR, readStageManifest, stagedSkillSources } from "./packages.mjs";
import { TRIGGER_SKILLS_SUBDIR } from "./prepare.mjs";
import { letGo, readingTime, skillFileOf } from "./skill-file.mjs";
import { recordedStepsFile } from "./skill-steps.mjs";

/**
 * Which file a run's flow is, and the steps that file declares (issue #1355, `DES-SKILL-STEPS`).
 *
 * ONE PLACE, AFTER THE PREPARE. Every job, of every forge, local, on a schedule or chained, and a recovery or a fork of
 * one, comes out of `prepareWorkspace` with its job directory written and its container not started, and this reads that
 * directory. So there is no read per forge or per preparer, and the file read is the file the job loads:
 *
 *   repository  `<jobDir>/pi/skills`, which the preparer wrote from the git object store at the commit the job pins (a
 *               forge's default branch, a folder's HEAD, a recovery's base commit). Never the working tree
 *   trigger     `<jobDir>/trigger-skills`, this job's copy of `run.skillsDir`
 *   overlay     `<overlay>/skills`, the folder the job mounts read-only
 *   package     the staged packages, unless the trigger withholds them or leaves one out; a canary job's candidate in
 *               place of the staged copy it replaces
 *
 * in that order, the runner's (image/runner/src/loader.mjs, `DES-FLOW-RESOLUTION-TWO-ADVISORY-LAYERS`).
 *
 * THE FILE PI LOADS, NOT THE ONE AT THE EXPECTED PATH. pi names a skill by its frontmatter, not its folder, and drops a
 * SKILL.md whose frontmatter is not valid YAML or has no description, so a repository's broken `fix` gives way to the
 * overlay's, whose steps are then the run's. So each tier is walked as pi walks it and each file is named as pi names it
 * (`pi-coding-agent` dist/core/skills.js and dist/utils/frontmatter.js, with the same YAML reader at the same version), and
 * the first file pi would load under the flow's name is the one read, whether or not it declares steps. MIRRORED, not
 * imported: the worker does not depend on pi-coding-agent. `worker/test/skill-steps.test.mjs` holds the two together over
 * the real loader and pins both files' hashes. Only WHICH file is judged by YAML; the steps are read by the strict parser.
 *
 * Where pi's answer cannot be told from here, there is no answer: a file or a folder that does not open, an ignore file
 * with a pattern that may name something on the way, a package that lists its skills by pattern. The run then has no
 * declared steps, and the log says so (`skill_steps_not_known`).
 *
 * AN AGENT CANNOT CHANGE ITS OWN RUN'S STEPS: the container has not started, and none of the four places is one a job can
 * write (the overlay is mounted read-only, the job directory is the worker's and read-only inside).
 *
 * NEVER REFUSES, NEVER THROWS. Steps decide nothing, so nothing about them may cost a run: a file that does not read is
 * said (`skill_steps_unreadable`, and the record), and the run reports its own phases.
 */

/** The most of a SKILL.md read: the materialiser's bound on one file of a repository's `.pi/`, for the other tiers too. */
const SKILL_FILE_MAX_BYTES = 1 << 20;
/** The most folders deep and files in all one job's walk goes: a link that leads back up must end somewhere. */
const WALK_DEPTH_MAX = 16;
const WALK_FILES_MAX = 2000;
/** The ignore files pi's skill walk honours (`IGNORE_FILE_NAMES`, dist/core/skills.js). */
const IGNORE_FILES = Object.freeze([".gitignore", ".ignore", ".fdignore"]);

/** The job input the runner reads its run's steps from (image/runner/src/progress-steps.mjs spells the same name). */
export const PROGRESS_STEPS_FILE = "progress-steps.json";

/** The exact text of that file: what the runner's reader takes, and nothing else is written. */
export function progressStepsDocument({ skill, steps }) {
	return `${JSON.stringify({ version: 1, skill, steps })}\n`;
}

/** The walk met something only the job can tell the answer to. `why` is one word for the log. */
class NotKnown extends Error {
	constructor(why) {
		super(why);
		this.why = why;
	}
}

const ABSENT = new Set(["ENOENT", "ENOTDIR"]);

/**
 * Where `path` really is inside `mount`, the folder the job gets, or null where the job finds nothing there. A link is
 * followed as the container follows it: a relative one from its own folder, while it stays inside; one that leads out, and
 * every absolute one, names a path of this host and dangles in there, even when it points back into the folder. Throws on
 * a path this cannot look at.
 */
function inMount(fs, mount, path) {
	let rest = relative(mount, path).split(sep);
	const at = [];
	for (let links = 0; rest.length > 0; ) {
		const part = rest.shift();
		if (part === "" || part === ".") continue;
		if (part === "..") {
			if (at.length === 0) return null;
			at.pop();
			continue;
		}
		const here = join(mount, ...at, part);
		let stat;
		try {
			stat = fs.lstatSync(here);
		} catch (error) {
			if (ABSENT.has(error?.code)) return null;
			throw error;
		}
		if (!stat.isSymbolicLink()) {
			at.push(part);
			continue;
		}
		const target = fs.readlinkSync(here);
		if (isAbsolute(target) || ++links > 40) return null;
		rest = [...target.split(/[\\/]/), ...rest];
	}
	return join(mount, ...at);
}

/** `"file"`, `"dir"` or null for what the job finds at `path`, and where it really is. */
function lookAt(fs, mount, path) {
	const real = inMount(fs, mount, path);
	if (real === null) return { kind: null, real };
	const stat = fs.statSync(real);
	return { kind: stat.isFile() ? "file" : stat.isDirectory() ? "dir" : null, real };
}

/**
 * An ignore file's patterns, each as a test on ONE name, the name of a file or of a folder on the way to one. A pattern
 * can only leave a path out when its last part matches one of the path's names, so a name that passes every test is not
 * ignored, and a name that fails one may be: pi's own matcher is not among the worker's dependencies, and a second reading
 * of its rules would be one more to keep right. A `!` line only brings back what another left out.
 */
function ignoreTests(text) {
	const tests = [];
	for (const line of text.split(/\r?\n/)) {
		const pattern = line.trim();
		if (pattern === "" || pattern.startsWith("#") || pattern.startsWith("!")) continue;
		const last = pattern.replace(/\/+$/, "").split("/").pop();
		const plain = last !== "" && !/[[\]\\]|\*\*/.test(last);
		tests.push(plain ? new RegExp(`^${last.replace(/[.+^${}()|]/g, "\\$&").replace(/\*/g, ".*").replace(/\?/g, ".")}$`, "i") : /^/);
	}
	return tests;
}

/**
 * The skill files under one folder, each once, in the order pi meets them (`loadSkillsFromDirInternal`): a folder with a
 * SKILL.md is one skill and is not searched further; any other gives its subfolders, and at the top its `.md` files too.
 * Throws `NotKnown` for what only the job can tell.
 */
function* skillFilesUnder(walk, dir, depth = 0, above = []) {
	const { fs, mount } = walk;
	if (depth > WALK_DEPTH_MAX) throw new NotKnown("too-deep");
	let entries;
	let ignored;
	try {
		const { kind, real } = lookAt(fs, mount, dir);
		if (kind !== "dir") return;
		entries = fs.readdirSync(real, { withFileTypes: true });
		ignored = [...above, ...IGNORE_FILES.filter((name) => entries.some((e) => e.name === name)).flatMap((name) => ignoreTests(fs.readFileSync(join(real, name), "utf8")))];
	} catch {
		throw new NotKnown("folder");
	}
	const taken = (name) => {
		if (ignored.some((test) => test.test(name))) throw new NotKnown("ignore-file");
	};
	const kindOf = (entry) => {
		if (!entry.isSymbolicLink()) return entry.isFile() ? "file" : entry.isDirectory() ? "dir" : null;
		try {
			return lookAt(fs, mount, join(dir, entry.name)).kind;
		} catch {
			throw new NotKnown("folder");
		}
	};
	const own = entries.find((e) => e.name === "SKILL.md");
	if (own && kindOf(own) === "file") {
		taken("SKILL.md");
		yield join(dir, "SKILL.md");
		return;
	}
	for (const entry of entries) {
		if (entry.name.startsWith(".") || entry.name === "node_modules") continue;
		const kind = kindOf(entry);
		if (kind === "dir") {
			taken(entry.name);
			yield* skillFilesUnder(walk, join(dir, entry.name), depth + 1, ignored);
		} else if (kind === "file" && depth === 0 && entry.name.endsWith(".md")) {
			taken(entry.name);
			yield join(dir, entry.name);
		}
	}
}

/** The skill files of one root of a tier: the one file it names, or those under the folder it names. */
function skillFilesOf(walk, root) {
	const single = root.endsWith(".md") && lookAt(walk.fs, walk.mount, root).kind === "file";
	return single ? [root] : skillFilesUnder(walk, root);
}

/** One skill file's bytes. Throws `NotKnown` for one that does not open or is past the bound. */
function bytesOf(walk, path) {
	if (++walk.files > WALK_FILES_MAX) throw new NotKnown("too-many-files");
	let bytes;
	try {
		const { kind, real } = lookAt(walk.fs, walk.mount, path);
		if (kind !== "file" || walk.fs.statSync(real).size > SKILL_FILE_MAX_BYTES) throw new NotKnown("file");
		bytes = walk.fs.readFileSync(real);
	} catch (error) {
		throw error instanceof NotKnown ? error : new NotKnown("file");
	}
	return bytes;
}

/**
 * Every skill file one tier holds (issue #1355, a project's Skills page), in the order pi meets them and each named as pi
 * names it: the walk and the naming above, so a page and a run cannot come to two answers about one folder. `mount`, `roots`
 * and `base` are a tier's below. `{ files, more, unknown? }`: a file is `skillFileOf`'s, `path` the parts under `base` joined
 * by `/`; `more` counts those past `max`, which are not opened; `unknown` is why the list may not be whole, the walk's own
 * word. Never rejects. `within` is one walk's time for several places read as one, and `look` what a list makes of each file.
 */
export async function skillsIn({ mount, roots, base }, { fs = nodeFs, max = WALK_FILES_MAX, within = readingTime(), look = null } = {}) {
	const walk = { fs, mount, files: 0 };
	const out = { files: [], more: 0 };
	try {
		for (const root of roots) {
			for (const path of skillFilesOf(walk, root)) {
				if (out.files.length >= max) {
					if (++out.more >= WALK_FILES_MAX) throw new NotKnown("too-many-files");
					continue;
				}
				let bytes = null;
				try {
					bytes = bytesOf(walk, path);
				} catch (error) {
					if (!(error instanceof NotKnown) || error.why !== "file") throw error;
				}
				out.files.push(skillFileOf(relative(base, path).split(sep).join("/"), bytes, { at: path, within, look }));
				await letGo();
			}
		}
	} catch (error) {
		out.unknown = error instanceof NotKnown ? error.why : "folder";
	}
	return out;
}

/**
 * The job's tiers in the runner's order: `{ source, mount, roots, base, commit?, package?, version? }`, `roots` the folders or
 * files its skills come from, `mount` the folder the job gets them in and `base` the one a file's path is said from. A package that lists its skills by pattern has `roots` null.
 */
function* tiers({ job, prepared, globalPiDir, fs }) {
	const { jobDir, sha, packageCanary = null } = prepared;
	yield { source: "repository", mount: jobDir, roots: [join(jobDir, "pi", "skills")], base: join(jobDir, "pi", "skills"), ...(sha ? { commit: sha } : {}) };
	if (job.skillsDir) yield { source: "trigger", mount: jobDir, roots: [join(jobDir, TRIGGER_SKILLS_SUBDIR)], base: join(jobDir, TRIGGER_SKILLS_SUBDIR) };
	if (!globalPiDir) return;
	yield { source: "overlay", mount: globalPiDir, roots: [join(globalPiDir, "skills")], base: join(globalPiDir, "skills") };
	if (job.packages === false) return;
	const readFile = (path, encoding) => fs.readFileSync(path, encoding);
	const left = Array.isArray(job.excludeExtensions) ? job.excludeExtensions : [];
	for (const pkg of readStageManifest({ globalPiDir, readFile, fileExists: (path) => fs.existsSync(path) })?.packages ?? []) {
		if (left.includes(pkg.name)) continue;
		const candidate = typeof packageCanary?.tree === "string" && pkg.name === job.packageCanary?.name;
		const root = candidate ? join(jobDir, PACKAGE_CANARY_SUBDIR, packageCanary.tree) : join(globalPiDir, PACKAGES_SUBDIR, pkg.dir);
		const sources = stagedSkillSources(root, { readFile });
		if (sources !== null) yield { source: "package", mount: candidate ? jobDir : globalPiDir, roots: sources === "patterns" ? null : sources, base: root, package: pkg.name, version: pkg.version };
	}
}

/** The tiers a host gives every job it runs, whatever the repository: its overlay and its staged packages, as `tiers` has them. */
export function hostTiers({ globalPiDir, fs = nodeFs }) {
	return globalPiDir ? [...tiers({ job: {}, prepared: { jobDir: globalPiDir }, globalPiDir, fs })].filter(({ source }) => source === "overlay" || source === "package") : [];
}

/** Whether a job finds a file at `path`; a path that cannot be looked at is no file here. */
function holds({ fs, mount }, path) {
	try {
		return lookAt(fs, mount, path).kind === "file";
	} catch {
		return false;
	}
}

/**
 * The file pi loads the flow from: `{ at, steps }`, with `at` the facts of its tier. Or `{ broken }`, the first file in a
 * folder of the flow's name that pi does not load under it, when no tier holds the flow: the likeliest reason is the very
 * mistake in its frontmatter its author wants to hear about. Or `{ unknown }`, why the answer cannot be told from here.
 * `steps` is `parseSkillSteps`' answer for the bytes, in the same time as the rest of the walk.
 */
async function findFlow({ job, prepared, globalPiDir, fs }) {
	const walk = { fs, mount: null, files: 0 };
	const within = readingTime();
	let broken = null;
	for (const { source, mount, roots, base, commit, package: pkg } of tiers({ job, prepared, globalPiDir, fs })) {
		const at = { skill: job.flow, source, ...(commit ? { commit } : {}), ...(pkg ? { package: pkg } : {}) };
		if (roots === null) return { broken, unknown: "patterns", at };
		walk.mount = mount;
		try {
			for (const root of roots) {
				for (const path of skillFilesOf(walk, root)) {
					const named = basename(path) === "SKILL.md" && basename(dirname(path)) === job.flow;
					const where = path === join(root, job.flow, "SKILL.md") ? at : { ...at, file: recordedStepsFile(relative(base, path).split(sep).join("/")) };
					let file;
					try {
						file = skillFileOf(path, bytesOf(walk, path), { within, look: parseSkillSteps });
					} catch (error) {
						// The flow's own folder, and its file does not open: that is worth its own word. Another's is not this flow's.
						return { broken, unknown: error.why, at: where, ...(named && error.why === "file" ? { shut: true } : {}) };
					}
					// Out of time: the flow's own file, where this place has one, is what could not be read. Anything else is past a bound.
					if (file.busy) return { unknown: "busy", at, held: roots.some((dir) => holds(walk, join(dir, job.flow, "SKILL.md"))) };
					if (file.bytes === null) return { unknown: "frontmatter", at: where };
					if (file.name === job.flow) return { at: where, steps: file.facts };
					if (named && broken === null) broken = { at: where, steps: file.facts };
					await letGo();
				}
			}
		} catch (error) {
			return { broken, unknown: error instanceof NotKnown ? error.why : "folder", at };
		}
	}
	return { broken };
}

/**
 * `makeSkillSteps({ globalPiDir, log, fs })` returns `async (job, prepared, { image, capabilities }) => facts | null`, asked once
 * per container, last before it starts (processor.mjs). `facts` is skill-steps.mjs's shape; null is a job with no flow, a
 * flow found in no tier, and a skill that declares no steps, and every such job is then exactly what it was.
 *
 * For a job that reports progress, on an image that declares `progressSteps`, it also writes `PROGRESS_STEPS_FILE` into
 * the job directory, and that file is what turns the runner's `report_progress` and its prompt over to the steps. One
 * input for both, so a prompt can never name an id the tool does not know.
 */
export function makeSkillSteps({ globalPiDir = null, log = () => {}, fs = nodeFs } = {}) {
	return async function skillStepsOf(job, prepared, { image = null, capabilities = [] } = {}) {
		if (typeof job?.flow !== "string" || !SKILL_NAME_RE.test(job.flow) || typeof prepared?.jobDir !== "string") return null;
		const off = job.progress === true ? {} : { why: "progress-off" };
		const unreadable = (at, fault) => {
			log("skill_steps_unreadable", { flow: job.flow, source: at.source, line: fault.line ?? null, fault: fault.fault });
			return { ...at, unreadable: fault, ...off };
		};
		const { at, steps: parsed, broken, unknown, shut, held } = await findFlow({ job, prepared, globalPiDir, fs });
		if (shut) return unreadable(at, { fault: "file" });
		if (held) return unreadable(at, { fault: "busy" });
		if (parsed === undefined) {
			if (unknown !== undefined && job.progress === true) log("skill_steps_not_known", { flow: job.flow, source: at.source, reason: unknown });
			// A skill pi does not load has no steps to report, so even a list that reads is not this run's. One that does not
			// read is said: its line is, more often than not, why pi dropped the skill.
			const fault = broken?.steps.unreadable;
			return unknown === undefined && fault ? unreadable(broken.at, fault) : null;
		}
		if (parsed.none) return null;
		if (parsed.unreadable) return unreadable(at, parsed.unreadable);
		const { steps } = parsed;
		if (job.progress !== true) return { ...at, steps, reported: false, ...off };
		let why = capabilities.includes(PROGRESS_STEPS_CAPABILITY) ? null : "image";
		if (why === null) {
			try {
				fs.writeFileSync(join(prepared.jobDir, PROGRESS_STEPS_FILE), progressStepsDocument({ skill: job.flow, steps }), { mode: 0o444 });
			} catch {
				why = "not-written";
			}
		}
		if (why !== null) {
			log("skill_steps_not_reported", { flow: job.flow, reason: why, image });
			return { ...at, steps, reported: false, why };
		}
		return { ...at, steps, reported: true };
	};
}
