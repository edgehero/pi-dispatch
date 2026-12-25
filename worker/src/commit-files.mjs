/**
 * The plain files of a commit, as git lists them (issue #1317): path to blob id, never a file's bytes. A leaf of its own because the console's
 * bundle reaches the answer drafts' runtime, which asks this, and must reach no more of a repository's reads by it.
 */
import { askFolder } from "./folder-git.mjs";
import { isBlobId } from "./knowledge.mjs";

const PLAIN = new Set(["100644", "100755"]);

/** The plain files of an `ls-tree -z` answer, path to blob id. */
export function plainFilesOf(output) {
	const out = new Map();
	for (const record of String(output).split("\0")) {
		const tab = record.indexOf("\t");
		if (tab === -1) continue;
		const [mode, type, oid] = record.slice(0, tab).split(" ");
		if (type === "blob" && PLAIN.has(mode)) out.set(record.slice(tab + 1), oid);
	}
	return out;
}

/** The plain files of a commit, path to blob id, or null where git does not say. */
export const commitFiles = (dir, sha, { ask = askFolder } = {}) => (isBlobId(sha) ? ask(dir, ["ls-tree", "-r", "-z", sha], { maxBuffer: 64 * 1024 * 1024 }).then(plainFilesOf, () => null) : Promise.resolve(null));
