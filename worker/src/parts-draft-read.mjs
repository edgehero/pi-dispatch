/**
 * What pi is shown of a repository to propose a project's parts from (issue #1668, `INT-PARTS-DRAFTS`): its folders, its labels and the head of its
 * README, and no other file. The folders and the README are the newest commit's, by the Skills page's read with every bound of it
 * (`readRepositoryHead`: no checkout, no code run, a read token that reaches git alone); the labels are one page of the forge's own list.
 */
import { MERGE_GATE_READ_MS } from "./merge-gate-reads.mjs";
import { PARTS_DRAFT_FOLDERS, PARTS_DRAFT_LABELS, PARTS_DRAFT_README_BYTES } from "./parts-draft.mjs";
import { oidOf, readRepositoryHead, REPOSITORY_SKILLS_LIMITS } from "./repository-skills.mjs";
import { taskLabelProblem } from "./task-kinds.mjs";

const READMES = Object.freeze(["README.md", "Readme.md", "readme.md", "README", "README.rst", "README.txt"]);
/** The names of every file of a commit, in bytes: about 200,000 files. A larger repository says that it could not be read. */
const NAMES_BYTES = 16 << 20;
/** How deep the folders go that a model is shown: below it stands how the code is built, not what the product does. */
const DEPTH = 3;
/** Folders that hold what others wrote or what a build made. */
const OTHERS = /^(?:node_modules|vendor|third_party|dist|build|out|target|coverage|__pycache__)$/;

/**
 * What a list of a commit's files says, `{ folders, paths }`: `folders` a line for each, the shallow and the large ones first, and `paths` every folder and
 * file there is, by which of the two it is, which a proposal is held to.
 */
export function foldersOf(names) {
	const paths = new Map();
	const counts = new Map();
	for (const name of names) {
		paths.set(name, "file");
		const parts = name.split("/").slice(0, -1);
		for (let i = 1; i <= parts.length; i += 1) {
			const folder = parts.slice(0, i).join("/");
			paths.set(folder, "folder");
			counts.set(folder, (counts.get(folder) ?? 0) + 1);
		}
	}
	const shown = [...counts].map(([folder, files]) => ({ folder, files, parts: folder.split("/") }))
		.filter(({ folder, parts }) => parts.length <= DEPTH && folder.length <= 200 && !/\p{Cc}/u.test(folder) && !parts.some((part) => part.startsWith(".") || OTHERS.test(part)))
		.sort((a, b) => a.parts.length - b.parts.length || b.files - a.files || (a.folder < b.folder ? -1 : 1));
	return { folders: shown.slice(0, PARTS_DRAFT_FOLDERS).map(({ folder, files }) => `${folder}/ (${files} ${files === 1 ? "file" : "files"})`), paths };
}

const encoded = (repo) => String(repo).split("/").map(encodeURIComponent).join("/");
/** One page of a repository's labels, by forge. Azure DevOps has tags on work items and no list of a repository's own. */
const LABELS = Object.freeze({
	github: async ({ request, repo }) => {
		const [owner, name] = String(repo).split("/");
		return (await request("GET /repos/{owner}/{repo}/labels", { owner, repo: name, per_page: PARTS_DRAFT_LABELS, request: { signal: AbortSignal.timeout(MERGE_GATE_READ_MS) } })).data;
	},
	forgejo: ({ request, repo }) => request("GET", `/repos/${encoded(repo)}/labels?limit=50&page=1`),
	gitlab: ({ request, repo }) => request("GET", `/projects/${encodeURIComponent(repo)}/labels?per_page=${PARTS_DRAFT_LABELS}`),
});
/** The names of a repository's labels, `[]` on a forge that has no such list. Throws where the forge did not answer one. */
export async function labelNamesOf({ kind, request, repo }) {
	if (!Object.hasOwn(LABELS, kind)) return [];
	const rows = await LABELS[kind]({ request, repo });
	if (!Array.isArray(rows)) throw new Error("the forge answered no list");
	return [...new Set(rows.map((row) => row?.name).filter((name) => taskLabelProblem(name) === null))].slice(0, PARTS_DRAFT_LABELS);
}

/** One repository: `{ state: "read", folders, paths, readme }`, or as `readRepositoryHead` says that it could not. Never throws. */
export const readPartsRepository = ({ limits = REPOSITORY_SKILLS_LIMITS, ...given }) => readRepositoryHead({
	...given, limits, paths: READMES, past: () => ({ state: "unread", why: "too-large" }),
	take: async ({ run, gitDir, at, listed }) => {
		const names = String(await run(gitDir, ["ls-tree", "-r", "-z", "--name-only", at.commit], { maxBuffer: NAMES_BYTES })).split("\0").filter(Boolean);
		// The first name a forge would show: a link is one too, whose text is a path and no README, so a plain file alone counts.
		const first = READMES.map((name) => listed.find((record) => record.endsWith(`\t${name}`) && record.startsWith("100"))).find(Boolean);
		const bytes = first === undefined ? null : await run(gitDir, ["cat-file", "blob", oidOf(first)], { raw: true }).catch(() => null);
		// Read as a stream is, so that a character the cut fell in is left out and not replaced.
		const readme = bytes === null ? "" : new TextDecoder().decode(bytes.subarray(0, PARTS_DRAFT_README_BYTES), { stream: true });
		return { state: "read", ...foldersOf(names), readme: readme.includes("\u0000") ? null : readme.trim() || null };
	},
});
