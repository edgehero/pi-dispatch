/**
 * What pi is shown to write a To do's steps from (issue #1743, `INT-STEPS-DRAFTS`): the files the steps name, at the newest commit of the
 * request's own repository, and the text of its issue or pull request where a step points at that. Each with every bound of a repository's
 * Skills read (`readRepositoryHead`: no checkout, no code run, a read token that reaches git alone).
 *
 * A NAME IS LOOKED UP, NEVER FOLLOWED. A path has to be a file of that commit. One that is only a name is the one file that has it, and of
 * two with the same name neither is taken, since the wrong one would hold another command.
 */
import { MERGE_GATE_READ_MS } from "./merge-gate-reads.mjs";
import { oidOf, readRepositoryHead, REPOSITORY_SKILLS_LIMITS } from "./repository-skills.mjs";
import { STEPS_DRAFT_FILES, STEPS_DRAFT_FILE_BYTES, STEPS_DRAFT_ITEM_BYTES } from "./steps-draft.mjs";

/** The names of every file of a commit, in bytes: about 200,000 files. */
const NAMES_BYTES = 16 << 20;
const PLACE = "README.md";

/** A path a step names as a commit has it, or null for one no file can have. */
export function pathNamed(text) {
	const path = String(text).replace(/^(?:\.?\/)+/, "");
	return path !== "" && path.length <= 200 && !path.startsWith("-") && !/[\p{C}\p{Zl}\p{Zp}:\\]/u.test(path) && !path.split("/").some((part) => part === "" || part === "." || part === "..") ? path : null;
}

/** Each name's one file among `paths`: itself, or for a bare name the only file that ends with it. */
export function filesNamed(names, paths) {
	const there = new Set(paths);
	const out = [];
	for (const name of names.map(pathNamed).filter((path) => path !== null)) {
		const found = there.has(name) ? [name] : paths.filter((path) => path.endsWith(`/${name}`));
		if (found.length === 1 && !out.includes(found[0])) out.push(found[0]);
	}
	return out.slice(0, STEPS_DRAFT_FILES);
}

/**
 * The files `names` name: `{ state: "read", commit, files: [{ path, text }] }`, or as `readRepositoryHead` says that it could not. A file that
 * is no text, or longer than the bound, is not among them. Never throws.
 */
export async function readNamedFiles({ names, read = readRepositoryHead, limits = REPOSITORY_SKILLS_LIMITS, ...given }) {
	const past = () => ({ state: "unread", why: "too-large" });
	const list = await read({ ...given, limits, paths: [PLACE], past, take: async ({ run, gitDir, at }) => ({ state: "read", commit: at.commit, paths: String(await run(gitDir, ["ls-tree", "-r", "-z", "--name-only", at.commit], { maxBuffer: NAMES_BYTES })).split("\0").filter(Boolean) }) });
	if (list.state !== "read") return list;
	const paths = filesNamed(names, list.paths);
	if (paths.length === 0) return { state: "read", commit: list.commit, files: [] };
	return read({ ...given, limits, paths, past, take: async ({ run, gitDir, at, listed }) => {
		const files = [];
		for (const path of paths) {
			// A link is a file too, whose text is a path: a plain file alone counts.
			const record = listed.find((row) => row.endsWith(`\t${path}`) && row.startsWith("100"));
			const bytes = record === undefined ? null : await run(gitDir, ["cat-file", "blob", oidOf(record)], { raw: true, maxBuffer: STEPS_DRAFT_FILE_BYTES + 1 }).catch(() => null);
			if (bytes === null || bytes.length > STEPS_DRAFT_FILE_BYTES || bytes.includes(0)) continue;
			files.push({ path, text: new TextDecoder().decode(bytes) });
		}
		return { state: "read", commit: at.commit, files };
	} });
}

const encoded = (repo) => String(repo).split("/").map(encodeURIComponent).join("/");
/** One item's title and text, by forge. Azure DevOps keeps a work item's text as markup, which holds no command as it was written. */
const ITEMS = Object.freeze({
	github: async ({ request, repo, number }) => {
		const [owner, name] = String(repo).split("/");
		const { data } = await request("GET /repos/{owner}/{repo}/issues/{issue_number}", { owner, repo: name, issue_number: number, request: { signal: AbortSignal.timeout(MERGE_GATE_READ_MS) } });
		return { title: data?.title, text: data?.body, by: data?.user?.login };
	},
	forgejo: async ({ request, repo, number }) => {
		const data = await request("GET", `/repos/${encoded(repo)}/issues/${number}`);
		return { title: data?.title, text: data?.body, by: data?.user?.login };
	},
	gitlab: async ({ request, repo, number, change }) => {
		const data = await request("GET", `/projects/${encodeURIComponent(repo)}/${change ? "merge_requests" : "issues"}/${number}`);
		return { title: data?.title, text: data?.description, by: data?.author?.username };
	},
});
/** The title and the text of the item a request stands on, or null where there is none to read. Throws where the forge did not answer. */
export async function readItemText({ kind, request, repo, number, change = false }) {
	if (!Object.hasOwn(ITEMS, kind) || !Number.isSafeInteger(number)) return null;
	const { title, text, by } = await ITEMS[kind]({ request, repo, number, change });
	if (typeof text !== "string" || text.trim() === "") return null;
	return { title: typeof title === "string" ? title.slice(0, 300) : "", text: new TextDecoder().decode(new TextEncoder().encode(text).subarray(0, STEPS_DRAFT_ITEM_BYTES), { stream: true }), ...(typeof by === "string" && by !== "" ? { by } : {}) };
}
