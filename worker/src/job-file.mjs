/**
 * Files in a folder that a job may have written: a local job's own folder with its `.git`, an outbox, what a run left behind. What is read
 * there is a plain file of a length that is expected, and nothing else. A leaf, so that every reader of such a place can take it.
 */
import * as nodeFs from "node:fs";
import { join, resolve } from "node:path";

/** The code of a name that holds no plain file, or one past the bound it was read with. */
export const NO_PLAIN_FILE = "NO_PLAIN_FILE";
/** The most that one of git's own small files (a HEAD, a ref, a config, a `.git` file) is read of. */
export const GIT_FILE_MAX_BYTES = 1024 * 1024;

/**
 * The bytes of the plain file at `path`, at most `maxBytes` of them: opened without waiting, judged by what was opened and not by its
 * name, and read no further than its length then. Anything else is refused (`NO_PLAIN_FILE`, with its `size` where it is a file and only
 * longer, or `folder` where it is one), and what the disk itself refuses is thrown as it came. A link is followed only where `follow` says so, and what it leads to
 * is held to the same.
 */
export function readJobFile(path, { maxBytes, follow = false, fs = nodeFs } = {}) {
	const { O_RDONLY, O_NONBLOCK = 0, O_NOFOLLOW = 0 } = nodeFs.constants;
	const fd = fs.openSync(path, O_RDONLY | O_NONBLOCK | (follow ? 0 : O_NOFOLLOW));
	try {
		const st = fs.fstatSync(fd);
		if (!st.isFile() || st.size > maxBytes) throw Object.assign(new Error("not a plain file of a size that is read"), { code: NO_PLAIN_FILE, ...(st.isFile() ? { size: st.size } : st.isDirectory?.() && { folder: true }) });
		const bytes = Buffer.alloc(st.size);
		let at = 0;
		while (at < bytes.length) {
			const read = fs.readSync(fd, bytes, at, bytes.length - at, at);
			if (read === 0) break;
			at += read;
		}
		return bytes.subarray(0, at);
	} finally {
		fs.closeSync(fd);
	}
}

/**
 * Whether the git directory that git named for `folder` is the folder's own: its `.git`, or the place its `.git` file names (a linked
 * worktree, a submodule). Compared by what they are and not by how they are spelled. False where either cannot be looked at.
 */
export function isOwnGitDir(folder, gitDir, { fs = nodeFs } = {}) {
	try {
		const dot = join(folder, ".git");
		let own = fs.statSync(dot, { bigint: true });
		if (own.isFile()) {
			const named = /^gitdir: ?(.+?)[\r\n]*$/.exec(readJobFile(dot, { maxBytes: GIT_FILE_MAX_BYTES, follow: true, fs }).toString("utf8"))?.[1];
			if (named === undefined) return false;
			own = fs.statSync(resolve(folder, named), { bigint: true });
		}
		const found = fs.statSync(gitDir, { bigint: true });
		return own.isDirectory() && own.dev === found.dev && own.ino === found.ino;
	} catch {
		return false;
	}
}
