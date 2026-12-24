/**
 * The commit of a change a person approved (issue #1571): the one place in the worker that writes to a branch. It adds one
 * commit on the exact head the person looked at, holding exactly the files' approved blobs, or it adds nothing. It holds no
 * call that ends a pull request's life or gives a review, and the CI scan for those reads this file like any other.
 *
 * THE FORGE IS THE JUDGE OF THE HEAD. The push names the commit the branch must be at (`--force-with-lease`, one ref, one id)
 * and the new commit's parent is that very commit, so the forge's own compare-and-set decides and the push can only ever move
 * the branch forward. A branch that moved in between refuses it, whatever this worker read a moment before.
 *
 * A RETRY LOOKS BEFORE IT WRITES. The commit is made of fixed parts alone (the tree, the parent, the message and the moment
 * the person approved), so the same approval makes the same commit id however often it is tried. The id is handed to
 * `recorded` before the push. A branch that has it, at its tip or below it, was written; one still at the parent was not.
 */
import { fetchCommits, parseTreeDiff } from "./protected-patch.mjs";

const SHA = /^[0-9a-f]{40}$/;
/** The branches this worker writes to: a job's own, as the worker names them. Never a default branch. */
export const JOB_BRANCH_RE = /^pi\/[A-Za-z0-9][A-Za-z0-9._-]*$/;
/** Whose name stands as author and committer. No account of a forge has the address, so no forge links it to a person. */
export const APPLY_AUTHOR = Object.freeze({ name: "pi-dispatch", email: "pi-dispatch@noreply.invalid" });
/** How deep a retry looks for its commit below a branch that went on. */
export const APPLY_LOOK_DEPTH = 100;
/** And how deep before it is said that a commit was pushed over: that is told to a person and to pi. */
export const GONE_LOOK_DEPTH = 1_000;

/** A name in a commit message: one plain line that calls nobody (`@name`) and refers to nothing (`#1`). */
export function nameInMessage(name) {
	const plain = String(name ?? "").replace(/[^\p{L}\p{N} ._-]/gu, " ").replace(/\s+/g, " ").trim().slice(0, 60);
	return plain === "" ? "a person" : plain;
}

/** What the commit is about. A path is a job's word: one that could call somebody or close an issue (`closes #1.yml`) is not named. */
const whatOf = (files) => (files.length > 1 ? `${files.length} protected files` : /^[A-Za-z0-9._/-]+$/.test(files[0].path) ? files[0].path : "a protected file");

export function applyMessage({ files, by, head }) {
	const what = whatOf(files);
	return `Change ${what}\n\nApproved by ${nameInMessage(by)} in the pi-dispatch console, on ${head.slice(0, 7)}.\n`;
}

export function takeBackMessage({ files, by, commit }) {
	const what = whatOf(files);
	return `Take back the change of ${what}\n\nTaken back by ${nameInMessage(by)} in the pi-dispatch console. It undoes ${commit.slice(0, 7)}.\n`;
}

/** The branch's tip as the forge says it now, or null for a branch that is gone. */
export async function branchTip(repo, branch) {
	if (!JOB_BRANCH_RE.test(branch)) throw new TypeError("not a job's branch");
	const said = String(await repo.net(["ls-remote", "--refs", repo.remoteUrl, `refs/heads/${branch}`])).trim();
	if (said === "") return null;
	const [tip, ref] = said.split(/\s+/);
	if (!SHA.test(tip) || ref !== `refs/heads/${branch}`) throw new Error("the branch could not be read");
	return tip;
}

/** One commit of `tree` on `parent`, its id fixed by its parts. `at` in milliseconds. */
export async function makeCommit(repo, { tree, parent, message, at }) {
	const date = `${Math.floor(at / 1000)} +0000`;
	const who = { GIT_AUTHOR_NAME: APPLY_AUTHOR.name, GIT_AUTHOR_EMAIL: APPLY_AUTHOR.email, GIT_AUTHOR_DATE: date, GIT_COMMITTER_NAME: APPLY_AUTHOR.name, GIT_COMMITTER_EMAIL: APPLY_AUTHOR.email, GIT_COMMITTER_DATE: date };
	return repo.text(["-c", "commit.gpgSign=false", "-c", "i18n.commitEncoding=UTF-8", "commit-tree", "-p", parent, "-F", repo.file("message", message), tree], who);
}

/**
 * What a refused push means, from what the forge said: `moved` (the branch is not at the commit named), `identity` (this
 * identity may not write it: no Workflows permission, no access, a rule of the branch), or null for anything unclear.
 */
export function pushRefusal(stderr) {
	const said = String(stderr ?? "");
	if (/stale info|fetch first|non-fast-forward|cannot lock ref|reference already exists|incorrect old value/i.test(said)) return "moved";
	if (/without [`'"]?workflows?[`'"]? (?:permission|scope)|refusing to allow|permission to .* denied|\b403\b|protected branch|GH006|GH013|pre-receive hook declined|not allowed to push|Authentication failed|Repository not found|could not read Password/i.test(said)) return "identity";
	return null;
}

/**
 * Put one commit of `tree` on `branch`, which must stand at `parent`: `{ commit, applied: true }`, `{ moved: <tip or null> }` or
 * `{ refused: "identity" }`. `recorded(commit)` is awaited before anything is pushed, and its false stops the push. A failure
 * nobody can read is looked at on the forge; one that still leaves it open throws, for the caller to try again.
 */
export async function pushCommit(repo, { branch, parent, tree, message, at, recorded = async () => true }) {
	const commit = await makeCommit(repo, { tree, parent, message, at });
	if (!SHA.test(commit)) throw new Error("git made no commit");
	const there = await standsOn(repo, { branch, commit, parent });
	if (there !== "parent") return there === "applied" ? { commit, applied: true } : { moved: there.tip };
	if ((await recorded(commit)) !== true) return { moved: parent };
	try {
		await repo.net(["push", "--porcelain", "--no-verify", "--no-follow-tags", "--recurse-submodules=no", `--force-with-lease=refs/heads/${branch}:${parent}`, repo.remoteUrl, `${commit}:refs/heads/${branch}`]);
		return { commit, applied: true };
	} catch (error) {
		// Whatever it said, the branch answers whether it was written: an answer can be lost after the push went through.
		const after = await standsOn(repo, { branch, commit, parent });
		if (after === "applied") return { commit, applied: true };
		if (after !== "parent") return { moved: after.tip };
		const why = pushRefusal(`${error?.stderr ?? ""}\n${String(error?.stdout ?? "")}`);
		if (why === "identity") return { refused: "identity" };
		throw error;
	}
}

/** Whether the branch has `commit` (`applied`), stands at `parent`, or is somewhere else, `{ tip }`. */
async function standsOn(repo, { branch, commit, parent }) {
	const tip = await branchTip(repo, branch);
	if (tip === commit) return "applied";
	if (tip === parent) return "parent";
	return tip !== null && (await holdsCommit(repo, { tip, commit })) ? "applied" : { tip };
}

/** Whether `commit` stands in the history of `tip`, as far down as `APPLY_LOOK_DEPTH`. */
export async function holdsCommit(repo, { tip, commit }) {
	return (await commitsUnder(repo, tip)).has(commit);
}

/** `tip` and the commits below it, as far down as `depth`. */
export async function commitsUnder(repo, tip, depth = APPLY_LOOK_DEPTH) {
	await fetchCommits(repo, [tip], { depth });
	return new Set(String(await repo.git(["rev-list", `--max-count=${depth * 10}`, tip])).split("\n").filter(Boolean));
}

/** What `commit` holds at each of `paths`: a Map of path to `{ blob, mode }` or null. */
export async function filesAt(repo, commit, paths) {
	const out = new Map(paths.map((path) => [path, null]));
	for (const path of paths) {
		const said = String(await repo.git(["ls-tree", "-z", "--full-tree", commit, "--", `:(literal)${path}`])).split("\0")[0];
		if (said === "") continue;
		const m = /^(\d{6}) (\w+) ([0-9a-f]{40})\t([\s\S]*)$/.exec(said);
		if (m !== null && m[4] === path) out.set(path, { blob: m[3], mode: m[1] });
	}
	return out;
}

export const sameSide = (a, b) => (a === null || b === null ? a === b : a.blob === b.blob && a.mode === b.mode);

/**
 * The tree that takes `files` back on `tip`: each file as it was before the approved commit, on the branch as it stands now, and
 * nothing else touched. Null where any of them is no longer what was approved, since taking it back would undo somebody
 * else's lines.
 */
export async function takeBackTree(repo, { tip, parent, files }) {
	// The parent is fetched for the old blobs, which the branch's own tip no longer has.
	await fetchCommits(repo, [tip, parent]);
	const now = await filesAt(repo, tip, files.map((f) => f.path));
	if (files.some((f) => !sameSide(now.get(f.path), f.after))) return null;
	await repo.git(["read-tree", tip]);
	// Mode 0 takes a path out of the index.
	const entries = files.map((f) => `${f.before === null ? `0 ${"0".repeat(40)}` : `${f.before.mode} ${f.before.blob}`}\t${f.path}\0`);
	await repo.git(["update-index", "-z", "--index-info"], {}, entries.join(""));
	const tree = await repo.text(["write-tree"]);
	const changed = parseTreeDiff(await repo.git(["diff-tree", "-r", "-z", "--raw", "--no-renames", "--no-abbrev", tip, tree]));
	const exact = changed.length === files.length && changed.every((c) => files.some((f) => f.path === c.path && sameSide(c.before, f.after) && sameSide(c.after, f.before)));
	if (!exact) throw new Error("the tree that takes the change back holds something else");
	return tree;
}
