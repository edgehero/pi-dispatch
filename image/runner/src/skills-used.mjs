import { homedir } from "node:os";
import { isAbsolute, resolve } from "node:path";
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

/** A `read` argument as pi's read tool resolves it (path-utils `resolveToCwd`): a leading `@` dropped, `~` expanded, then against `cwd`. */
export function resolveReadArg(path, cwd) {
	if (typeof path !== "string" || path === "") return null;
	let p = path.startsWith("@") ? path.slice(1) : path;
	if (p === "~") p = homedir();
	else if (p.startsWith("~/")) p = `${homedir()}${p.slice(1)}`;
	return isAbsolute(p) ? resolve(p) : resolve(cwd, p);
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
