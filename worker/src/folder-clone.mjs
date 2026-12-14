/**
 * The copy of a folder a task's run works on (issue #1358, `DES-FOLDER-TASK`): the folder's last commit, with the person's uncommitted
 * work in it where they asked for that, and never the folder itself.
 *
 * THE FOLDER'S GIT CONFIG IS NOT OURS. A run that works in a folder in place can write its `.git/config`, so nothing here lets the folder's
 * repository say what runs: the one git that reads it is `upload-pack`, which hands over objects and takes its hook only from
 * the machine's own config. What is uncommitted is found by a git over a directory of our own, given the folder as its work tree:
 * it reads the folder's files and its ignore rules, and none of its config, so a filter or a driver its attributes name does
 * nothing. Which of it goes along is one answer for the form, the preview and here (folder-work.mjs); each file is then copied by name.
 *
 * NOTHING OF THE HOST GOES ALONG: no remote, no path of the folder in what git wrote down, and the clone has the one commit.
 */
import * as nodeFsp from "node:fs/promises";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { gitOver, objectFormatOf, ownGit, readChange } from "./folder-change.mjs";
import { FOLDER_ASIDE_RE } from "./folder-apply.mjs";
import { localShort } from "./local-item.mjs";
import { digestOf, openPlain, readFolderPath, readFolderTree } from "./folder-tree.mjs";
import { FOLDER_WORK_LIMITS, workDigest, workOf } from "./folder-work.mjs";

/** Why a copy was not made, each a run record's reason. */
export const FOLDER_CLONE_REASONS = Object.freeze(["folder-copy-too-large", "folder-copy-unsettled", "folder-work-changed", "folder-change-misfit"]);
/** `file` is the one protocol a copy of a folder needs, and no other is let in. */
const FETCH_FLAGS = Object.freeze(["-c", "protocol.allow=never", "-c", "protocol.file.allow=always", "-c", "core.logAllRefUpdates=false"]);
const failed = (what, code) => Object.assign(new Error(`the copy of the folder could not be made (${what})`), { code });

/** Copy one file of the folder into the clone, whole, its run bit with it, over whatever stood there. */
async function copyFile(from, root, path, fs) {
	const open = await openPlain(join(from, ...path.split("/")), fs);
	if (open === null) return null;
	try {
		const to = await roomFor(root, path, fs);
		const out = await fs.open(to, "wx", (Number(open.stat.mode) & 0o111) !== 0 ? 0o755 : 0o644);
		try {
			return await digestOf(open.handle, (piece) => out.write(piece));
		} finally {
			await out.close();
		}
	} finally {
		await open.handle.close();
	}
}

/** The place of `path` in the clone, empty, its parents plain folders: the clone is this worker's own, and a link of the commit's is in the way. */
async function roomFor(root, path, fs) {
	const parts = path.split("/");
	let dir = root;
	for (const part of parts.slice(0, -1)) {
		dir = join(dir, part);
		const stat = await fs.lstat(dir).catch(() => null);
		if (stat !== null && !stat.isDirectory()) await fs.rm(dir);
		if (stat === null || !stat.isDirectory()) await fs.mkdir(dir);
	}
	const at = join(dir, parts.at(-1));
	await fs.rm(at, { recursive: true, force: true });
	return at;
}

/** Whether something is being written in the folder right now (folder-apply.mjs): no state of it is settled then. */
const unsettled = async (folder, fs) => (await fs.readdir(folder)).some((name) => FOLDER_ASIDE_RE.test(name));

/**
 * The folder's last commit in `workspace`, a repository of its own with that one commit and no word of where it came from: `{ own, links }`,
 * `own` the git over this host's scratch that fetched it and `links` the repositories inside it, or `{ refused }` where the folder got
 * another commit meanwhile. Nothing of the folder's own files is read. Throws where the machine did not let it be made.
 */
export async function checkOutHead({ folder, sha, workspace, scratch, branch, fs = nodeFsp }) {
	const own = await ownGit(join(scratch, "own"), { fs, sha });
	const fetched = await own(["fetch", "-q", "--depth=1", "--no-tags", "--no-recurse-submodules", "--no-write-fetch-head", pathToFileURL(folder).href, `+HEAD:refs/pi-dispatch/head`], { more: FETCH_FLAGS });
	if (fetched.code !== 0) throw failed("its last commit could not be fetched", "fetch");
	const head = (await own(["rev-parse", "--verify", "refs/pi-dispatch/head^{commit}"])).stdout.toString("utf8").trim();
	// The folder got another commit between the look and the copy: the instructions were read at the first.
	if (head !== sha) return { refused: "folder-copy-unsettled" };
	const links = (await own(["ls-tree", "-r", "-z", "--full-tree", sha])).stdout.toString("utf8").split("\0").filter((row) => row.startsWith("160000 ")).map((row) => row.slice(row.indexOf("\t") + 1));
	await fs.mkdir(workspace, { recursive: true });
	const theirs = gitOver(join(workspace, ".git"), join(scratch, "own", "home"));
	const there = async (args, opts) => {
		if ((await theirs(args, opts)).code !== 0) throw failed("its last commit could not be checked out", args[0]);
	};
	await there(["init", "-q", "--template=", objectFormatOf(sha)]);
	await there(["fetch", "-q", "--depth=1", "--no-tags", "--no-write-fetch-head", pathToFileURL(join(scratch, "own", "git")).href, `+refs/pi-dispatch/head:refs/heads/${branch}`], { more: FETCH_FLAGS });
	await there(["symbolic-ref", "HEAD", `refs/heads/${branch}`]);
	await there(["reset", "-q", "--hard"], { workTree: workspace, cwd: workspace });
	return { own, links };
}

/**
 * Make the copy in `workspace`: `{ start, gitlinks, copied, without }`, `start` the tree the run begins with as the person's folder has it
 * (`readFolderTree`'s entries), `copied` how many files of uncommitted work came along, `without` how many files of the last change were
 * too large to keep and are not on top; or `{ refused }`, one of `FOLDER_CLONE_REASONS`. `work` is the digest of the uncommitted work the person
 * was shown (`workDigest`), and the one way to have any of it copied: what was copied has to be that, to the byte. Null for none of it. `onto` is this host's store of changes: the task's own last change is then put on top, so the run goes on
 * from it, while `start` stays the folder. Throws where the machine did not let it be made.
 */
export async function cloneFolder({ folder, sha, workspace, scratch, item, work = null, onto = null, branch = `pi/${localShort(item)}`, fs = nodeFsp, limits = FOLDER_WORK_LIMITS }) {
	if (await unsettled(folder, fs)) return { refused: "folder-copy-unsettled" };
	const { own, links, refused } = await checkOutHead({ folder, sha, workspace, scratch, branch, fs });
	if (refused) return { refused };

	let copied = 0;
	let without = 0;
	if (work !== null) {
		const { files } = await workOf({ git: own, folder, sha, scratch, fs });
		if (files.length > limits.files || files.reduce((sum, f) => sum + f.size, 0) > limits.bytes) return { refused: "folder-copy-too-large" };
		const went = [];
		// What was deleted first, so a file has room where a folder was and the other way round.
		for (const { path, gone } of [...files].sort((a, b) => Number(b.gone) - Number(a.gone))) {
			if (gone) {
				await fs.rm(join(workspace, ...path.split("/")), { force: true, recursive: true });
				went.push({ path, gone });
				copied += 1;
				continue;
			}
			const was = await copyFile(folder, workspace, path, fs);
			const after = await readFolderPath(folder, path, { fs });
			// Someone writes in the folder right now: what was copied is nobody's work yet.
			if (was === null || after.kind !== "file" || after.sha256 !== was.sha256) return { refused: "folder-copy-unsettled" };
			went.push({ ...after, path });
			copied += 1;
		}
		if (workDigest(sha, went) !== work) return { refused: "folder-work-changed" };
	}
	if (await unsettled(folder, fs)) return { refused: "folder-copy-unsettled" };
	const start = await readFolderTree(workspace, { fs });
	if (start.over) return { refused: "folder-copy-too-large" };
	if (onto !== null) {
		const change = await readChange(onto, item, { fs });
		if (change === null) return { refused: "folder-change-misfit" };
		for (const f of change.files) {
			const now = start.entries.get(f.path) ?? null;
			if (f.was === null ? now !== null : now?.kind !== "file" || now.sha256 !== f.was.sha256) return { refused: "folder-change-misfit" };
		}
		for (const f of change.files.filter((x) => x.now === null)) await fs.rm(join(workspace, ...f.path.split("/")), { force: true });
		for (const f of change.files.filter((x) => x.now !== null)) {
			// One that was too large to keep is as the folder has it; pi is told which (folder-task-runtime.mjs).
			const from = f.now.sha256 === null ? null : join(change.dir, "files", f.now.sha256);
			if (f.how !== "mode" && (from === null || (await fs.lstat(from).catch(() => null)) === null)) {
				without += 1;
				continue;
			}
			const to = f.how === "mode" ? join(workspace, ...f.path.split("/")) : await roomFor(workspace, f.path, fs);
			if (f.how !== "mode") await fs.copyFile(from, to);
			await fs.chmod(to, f.now.exec ? 0o755 : 0o644);
		}
	}
	return { start: start.entries, gitlinks: links, copied, without };
}
