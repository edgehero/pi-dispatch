import { lstatSync } from "node:fs";
import { homedir } from "node:os";
import { isAbsolute, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { tierOf } from "./loaded.mjs";

/**
 * Which skills a job used (issue #1201, `DES-RUN-TOOL-LOG`): pi lists each loaded skill's name, description and file in
 * the prompt, and the agent reads a skill's `SKILL.md` with the `read` tool when it chooses to, so a skill loaded is not
 * a skill used. The runner knows every loaded skill's real name (its frontmatter's), its file and where it came from
 * (`tierOf`), so it notes each skill the agent reads, once, as a custom session entry (`appendEntry`, which pi never
 * sends to the model): `pi-dispatch-skill` with `{ name, tier }`. The worker's tail reads the session file and shows it
 * (live-transcript.mjs, run-tool-log.mjs).
 *
 * THE MARKER. At the first `agent_start`, before any tool runs, the runner also appends `pi-dispatch-skills` with
 * `{ reporting: true }`: a runner that reports skills says so, so the worker can tell "used none" from "this job image
 * does not say" (an image from before this, which writes neither). No image capability and no worker flag is needed.
 *
 * WHAT IT IS NOT. Display only. The session file is writable by the job, so the agent could write these entries itself;
 * nothing decides on them. A repository's skill names reach the session file, never the exit line (loaded.mjs's
 * hostile-name rule holds for the record), and the worker shows them to an operator alone.
 */

/** The custom type of one skill's note. */
export const SKILL_USED_TYPE = "pi-dispatch-skill";
/** The custom type of the marker that says this runner reports skills. */
export const SKILLS_REPORTED_TYPE = "pi-dispatch-skills";
/** The factory's name, on the loader's list of the job's own factories. */
export const SKILLS_USED_FACTORY = "job-skills-used";
/** pi's skill-name rule (the Agent Skills specification): lowercase letters, digits and hyphens, at most 64. */
export const SKILL_NAME_RE = /^[a-z0-9-]{1,64}$/;

/** pi's Unicode-space class (`dist/core/tools/path-utils.js` `UNICODE_SPACES`), copied; a test pins the literal. */
export const PI_UNICODE_SPACES = /[\u00A0\u2000-\u200A\u202F\u205F\u3000]/g;

/** pi's `resolveToCwd` since 1.11.0: the path as written, `~` and `~/` expanded, a `file://` URL as its path, against `cwd`. */
function resolveToCwd(path, cwd) {
	let p = path;
	if (p === "~") p = homedir();
	else if (p.startsWith("~/")) p = join(homedir(), p.slice(2));
	else if (/^file:\/\//.test(p)) p = fileURLToPath(p);
	return isAbsolute(p) ? resolve(p) : resolve(cwd, p);
}

/** pi's `variants`: the path, then the spellings macOS gives a name a model types otherwise (AM/PM space, NFD, apostrophe). */
function variants(path) {
	const decomposed = path.normalize("NFD");
	return [path, path.replace(/ (AM|PM)\./gi, "\u202F$1."), decomposed, path.replace(/'/g, "\u2019"), decomposed.replace(/'/g, "\u2019")];
}

/** pi's `forms`: the variants of the path, then those of the path with its Unicode spaces as plain ones. */
function forms(path) {
	return [...variants(path), ...variants(path.replace(PI_UNICODE_SPACES, " "))];
}

/** pi's `urlForms`: a file URL's other spellings, its decoded names varied form by form, each written back encoded. */
function urlForms(href) {
	let url;
	let names;
	try {
		url = new URL(href);
		names = url.pathname.split("/").map((name) => forms(decodeURIComponent(name)));
	} catch {
		return [];
	}
	const changed = new Set();
	for (let form = 1; form < names[0].length; form++) {
		if (names.every((name) => name[form] === name[0])) continue;
		const varied = new URL(url);
		varied.pathname = names.map((name) => encodeURIComponent(name[form]).replace(/%3A/gi, ":")).join("/");
		changed.add(varied.href);
	}
	return [...changed];
}

/**
 * pi's `readCandidates(path, cwd)` since 1.11.0 (`path-utils.js`), as absolute paths: every place pi's `read` tool may
 * open, in pi's order, the path as written first, deduplicated. Throws where pi's own does (a `file://` URL it cannot
 * place).
 */
export function readCandidates(path, cwd) {
	const spellings = path.startsWith("file://") ? [path, ...urlForms(path)] : forms(path);
	return [...new Set(spellings.map((spelling) => resolveToCwd(spelling, cwd)))];
}

/**
 * The file a successful `read` of `path` opened, as pi 1.11.0's read tool finds it: the first of `readCandidates` that
 * names an entry (by `lstat`, a failure other than absence counting as one, as pi's `resolveReadPath` counts it), else
 * the path as written. Before 1.11.0 pi dropped a leading `@` and turned Unicode spaces into plain ones; it now uses the
 * path as written and tries the other spellings in turn. Null for an argument that is not a path.
 */
export function resolveReadArg(path, cwd, { lstat = lstatSync } = {}) {
	if (typeof path !== "string" || path === "") return null;
	let candidates;
	try {
		candidates = readCandidates(path, cwd);
	} catch {
		return null;
	}
	for (const candidate of candidates) {
		try {
			lstat(candidate);
			return candidate;
		} catch (error) {
			if (error?.code !== "ENOENT") return candidate;
		}
	}
	return candidates[0];
}

/**
 * `createSkillsUsed({ cwd })` returns `{ factories, setSkills(skills, roots), used() }`.
 *
 *   - `factories`: the one factory to hand the loader with the job's others. Its `tool_result` handler notes a skill
 *     the first time a `read` of its file succeeds; its `agent_start` handler appends the marker once.
 *   - `setSkills(skills, roots)`: what the loader loaded (`resourceLoader.getSkills().skills`) and the roots `tierOf`
 *     reads, set once they are known, after the loader is built and before the prompt.
 *   - `used()`: the notes appended so far, `[{ name, tier }]`, for the runner's log and tests.
 */
export function createSkillsUsed({ cwd = process.cwd() } = {}) {
	let byFile = new Map();
	const noted = new Map();
	let marked = false;
	return {
		setSkills(skills, roots) {
			const next = new Map();
			for (const skill of Array.isArray(skills) ? skills : []) {
				if (typeof skill?.filePath !== "string" || skill.filePath === "") continue;
				const name = typeof skill.name === "string" && SKILL_NAME_RE.test(skill.name) ? skill.name : "?";
				next.set(resolve(skill.filePath), { name, tier: tierOf(skill.filePath, roots) ?? "other" });
			}
			byFile = next;
		},
		used: () => [...noted.values()].map((s) => ({ ...s })),
		factories: [
			{
				name: SKILLS_USED_FACTORY,
				factory: (api) => {
					api.on("agent_start", () => {
						if (marked) return undefined;
						marked = true;
						try {
							api.appendEntry(SKILLS_REPORTED_TYPE, { reporting: true });
						} catch {}
						return undefined;
					});
					api.on("tool_result", (event) => {
						try {
							if (event?.toolName !== "read" || event.isError === true) return undefined;
							const file = resolveReadArg(event.input?.path, cwd);
							const skill = file === null ? undefined : byFile.get(file);
							if (skill === undefined) return undefined;
							const key = `${skill.tier}\u0000${skill.name}`;
							if (noted.has(key)) return undefined;
							noted.set(key, skill);
							api.appendEntry(SKILL_USED_TYPE, { name: skill.name, tier: skill.tier });
						} catch {}
						return undefined;
					});
				},
			},
		],
	};
}
