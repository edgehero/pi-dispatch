import * as nodeFs from "node:fs";
import { join, resolve, sep } from "node:path";
import { LAYOUT } from "./layout.mjs";

/**
 * A repository's files for a job that may only read them: an answer draft (answerer.mjs) and a draft of a task
 * (task-draft.mjs). Paths are the repository's own. A link, a path that leaves the folder, `.git`, a file past its bound and a
 * name that holds one of the container's secrets are refused alike, each as an error whose message is a closed word.
 */
const unavailable = () => new Error("source-unavailable");
const plain = (v, n) => typeof v === "string" && Buffer.byteLength(v) <= n && !/[\u0000-\u0008\u000b-\u001f\u007f-\u009f\u061c\u200e\u200f\u202a-\u202e\u2066-\u2069]/u.test(v);

export function createRepositoryReader({ workspace = LAYOUT.workspace, fs = nodeFs, containsSecret = () => false, maxFileBytes = 16384, maxPaths = 200, maxEntries = 2000 } = {}) {
	function pathOf(path) {
		if (typeof path !== "string" || !path || path.length > 512 || /[\u0000-\u001f\u007f]/.test(path) || path.split(/[\\/]/).some(p => !p || p === "." || p === ".." || p === ".git") || path.includes("\\") || path.startsWith("/")) throw unavailable();
		let current = workspace;
		for (const part of path.split("/")) { current = join(current, part); if (fs.lstatSync(current).isSymbolicLink()) throw unavailable(); }
		if (!resolve(current).startsWith(`${resolve(workspace)}${sep}`)) throw unavailable();
		return current;
	}
	return {
		/** One file's text, at most `maxFileBytes`, read off one open file that is the one that was looked at. */
		read(path) {
			const file = pathOf(path), before = fs.lstatSync(file);
			if (!before.isFile() || before.size > maxFileBytes) throw new Error("source-oversize");
			let fd;
			try {
				fd = fs.openSync(file, nodeFs.constants.O_RDONLY | (nodeFs.constants.O_NOFOLLOW ?? 0));
				const stat = fs.fstatSync(fd);
				if (!stat.isFile() || stat.dev !== before.dev || stat.ino !== before.ino || stat.size > maxFileBytes) throw unavailable();
				const bytes = Buffer.alloc(stat.size + 1), n = fs.readSync(fd, bytes, 0, bytes.length, 0);
				if (n > stat.size) throw new Error("source-oversize");
				return bytes.subarray(0, n).toString("utf8");
			} finally { if (fd !== undefined) fs.closeSync(fd); }
		},
		/** The paths under `prefix`, at most `maxPaths`, looking at no more than `maxEntries` entries: `{ paths, partial }`. */
		list(prefix = "") {
			if (prefix && (typeof prefix !== "string" || prefix.startsWith("/") || prefix.includes("..") || prefix.includes("\\"))) throw unavailable();
			const found = []; let examined = 0;
			function walk(dir, stem) {
				if (++examined > maxEntries || found.length >= maxPaths) return;
				for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
					if (++examined > maxEntries || found.length >= maxPaths) break;
					if (entry.name === ".git" || entry.isSymbolicLink()) continue;
					const path = stem ? `${stem}/${entry.name}` : entry.name;
					if (!plain(path, 200) || /[\r\n]/.test(path) || containsSecret(path)) continue;
					if (entry.isDirectory() && (!prefix || prefix.startsWith(`${path}/`) || path.startsWith(prefix))) walk(join(dir, entry.name), path);
					else if (entry.isFile() && path.startsWith(prefix)) found.push(path);
				}
			}
			walk(workspace, "");
			return { paths: found, partial: examined > maxEntries || found.length >= maxPaths };
		},
	};
}
