/**
 * What New task says of a folder before a task is made on it (issue #1358, `REQ-FOLDER-TASK`), read on the machine that has it: whether
 * it is a git folder, which of its committed skills may be started from here, what of it is not committed, by name, and whether this
 * host starts a run in it at all. It is the taker's own judgement (folder-task-taker.mjs), which is made again when the task is taken.
 *
 * The folder's git config is not ours: only plain reads ask its repository (`askFolder`), and what is not committed is found as the copy
 * finds it (folder-work.mjs), by a git over a directory of our own.
 */
import { createHash } from "node:crypto";
import * as nodeFsp from "node:fs/promises";
import { isAbsolute, join } from "node:path";
import { folderUnderRoots } from "./dispatch-run.mjs";
import { SKILL_NAME_RE, readFlowGate } from "./flow-gate.mjs";
import { ownGit } from "./folder-change.mjs";
import { askFolder as read, headOf } from "./folder-git.mjs";
import { folderMember } from "./folder-tasks.mjs";
import { workOf, workSaid, workSaidOf } from "./folder-work.mjs";
import { localRepoProblem } from "./git-dirty.mjs";

export const FOLDER_LOOK_SKILLS = 64;
/** How long a person who opens New task on a folder waits for its machine at most (folder-apply-operation.mjs), and so how long one of a look's gits has. */
export const FOLDER_LOOK_MS = 4_000;
/** And one who asks what exactly would go along: its machine reads every byte of it. */
export const FOLDER_LOOK_EXACT_MS = 20_000;
/** A folder by its path's digest, so a question on the wire names none. */
export const folderDigest = (folder) => createHash("sha256").update(folder).digest("hex");


/** What of the folder is not in its last commit, what of it would go along in a copy and what stays (folder-work.mjs), or null where that was not found out. */
async function uncommittedWork(folder, sha, { scratchRoot, exact, fs }) {
	await fs.mkdir(scratchRoot, { recursive: true, mode: 0o700 });
	const scratch = await fs.mkdtemp(join(scratchRoot, ".run-"));
	try {
		const own = await ownGit(join(scratch, "own"), { fs, sha, timeoutMs: exact ? FOLDER_LOOK_EXACT_MS : FOLDER_LOOK_MS });
		const objects = join((await read(folder, ["rev-parse", "--path-format=absolute", "--git-common-dir"])).trim(), "objects");
		if (!isAbsolute(objects) || /[\n"]/.test(objects)) return null;
		await fs.writeFile(join(scratch, "own", "git", "objects", "info", "alternates"), `${objects}\n`);
		return workSaid(await workOf({ git: own, folder, sha, scratch, exact, fs }));
	} catch {
		return null;
	} finally {
		await fs.rm(scratch, { recursive: true, force: true }).catch(() => {});
	}
}

/** Why this host starts nothing in the folder, the taker's word for it, or `ok`. */
const startsIn = (folder, { roots, perHour }) => (!folderUnderRoots(folder, roots) ? "run-roots" : perHour === 0 ? "allowance" : "ok");
/** The skills of the folder's commit `sha`, `{ name, may }` each, by what each says of itself there. */
async function skillsAt(folder, sha) {
	const names = (await read(folder, ["ls-tree", "-z", "--name-only", sha, ".pi/skills/"]).catch(() => "")).split("\0").map((path) => path.split("/").at(-1)).filter((name) => SKILL_NAME_RE.test(name)).slice(0, FOLDER_LOOK_SKILLS);
	const skills = [];
	for (const name of names) {
		const { gate } = await readFlowGate({ folder, flow: name, sha });
		if (gate !== "no-skill") skills.push({ name, may: gate === "allow" });
	}
	return skills;
}

/**
 * The look: `{ git, starts, work, skills }`. `git` `ok`, `no-repo` or `no-commit`; `starts` `ok`, or the taker's word for why this host starts
 * none there; `work` what is not committed, by name (`workSaid`), or null; `skills` `{ name, may }` each, `may` whether it lets itself be
 * started from here. `exact` reads every file that would go along as well, for the digest a person says yes to.
 */
export async function lookAtFolder(folder, { roots, perHour, scratchRoot, exact = false, fs = nodeFsp }) {
	const starts = startsIn(folder, { roots, perHour });
	if ((await fs.stat(join(folder, ".git")).catch(() => null)) === null) return { git: "no-repo", starts, work: null, skills: [] };
	if (localRepoProblem(folder) !== null) return { git: "no-commit", starts, work: null, skills: [] };
	const sha = await headOf(folder);
	if (sha === null) return { git: "no-repo", starts, work: null, skills: [] };
	return { git: "ok", starts, work: await uncommittedWork(folder, sha, { scratchRoot, exact, fs }), skills: await skillsAt(folder, sha) };
}

/**
 * A folder for pi's draft of a task on it (task-draft-runtime.mjs), as this host has it now: null where its projects do not name it for that
 * project or it is not here, `{ may: false }` where this host starts nothing in it or it has no commit, else `{ may: true, sha, skills }`, its
 * last commit and the names of the skills there that may be started from here. What is not committed is neither read nor counted.
 */
export function makeDraftFolder({ projects, roots, perHour, fs = nodeFsp }) {
	const serves = makeServesFolder({ projects, fs });
	return async ({ project, folder }) => {
		if (!(await serves({ project, folder }))) return null;
		if (startsIn(folder, { roots, perHour }) !== "ok" || localRepoProblem(folder) !== null) return { may: false };
		const sha = await headOf(folder);
		if (sha === null) return { may: false };
		return { may: true, sha, skills: (await skillsAt(folder, sha)).filter((s) => s.may).map((s) => s.name) };
	};
}

/** The same for a folder a console asks of by its digest: null where this host's projects name none such, or it is not there. */
export function makeFolderLook({ projects, fs = nodeFsp, ...opts }) {
	return async (digest, { exact = false } = {}) => {
		const folder = (projects() ?? []).flatMap((p) => p?.members ?? []).find((m) => folderMember(m) !== null && folderDigest(m) === digest);
		if (folder === undefined || (await fs.stat(folder).catch(() => null))?.isDirectory() !== true) return null;
		return lookAtFolder(folder, { fs, ...opts, exact });
	};
}

/** Whether a task's folder is in its project by this host's own projects file, and is there. */
export const makeServesFolder = ({ projects, fs = nodeFsp }) => async ({ project, folder }) => {
	const entry = (projects() ?? []).find((p) => p?.id === project);
	return (entry?.members ?? []).includes(folder) && (await fs.stat(folder).catch(() => null))?.isDirectory() === true;
};

/**
 * Why nothing is written in a task's folder by this host now, or null: it is not its project's any more, or not there, or this host lets no
 * run start in it any more. Asked again at the Apply, since what a person set may be another by then.
 */
export function makeRefusesFolder({ projects, roots, fs = nodeFsp }) {
	const serves = makeServesFolder({ projects, fs });
	return async (task) => (!(await serves(task)) ? "folder-gone" : folderUnderRoots(task.folder, roots) ? null : "run-roots");
}

const GITS = Object.freeze(["ok", "no-repo", "no-commit"]);
const STARTS = Object.freeze(["ok", "run-roots", "allowance"]);
/** A host's look rebuilt from its closed fields, or null. */
export function folderLookOf(raw) {
	if (raw === null || typeof raw !== "object" || !GITS.includes(raw.git) || !STARTS.includes(raw.starts) || !Array.isArray(raw.skills)) return null;
	return {
		git: raw.git, starts: raw.starts, work: workSaidOf(raw.work ?? null),
		skills: raw.skills.filter((s) => typeof s?.name === "string" && SKILL_NAME_RE.test(s.name)).slice(0, FOLDER_LOOK_SKILLS).map((s) => ({ name: s.name, may: s.may === true })),
	};
}
