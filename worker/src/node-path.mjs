/**
 * The path of Node that a file which outlives this process should name (issue #1849). A LEAF.
 *
 * Homebrew keeps each version in a folder of its own, `<prefix>/Cellar/<formula>/<version>/`, and `process.execPath` is that path. An
 * update removes the folder, so a service that names it cannot start again. `<prefix>/opt/<formula>` is Homebrew's own link to the version
 * it has now, and stays.
 */
import { realpathSync } from "node:fs";

const CELLAR = /^(.*)\/Cellar\/([^/]+)\/[^/]+\/bin\/node$/;

/** Homebrew's fixed path for a Node that stands in a version's folder, or null for any other path. */
export function homebrewLinkOf(path) {
	const found = CELLAR.exec(path);
	return found === null ? null : `${found[1]}/opt/${found[2]}/bin/node`;
}

/** `execPath`, or Homebrew's link where that is the same file now. */
export function lastingNodePath(execPath = process.execPath, { realpath = realpathSync } = {}) {
	const link = homebrewLinkOf(execPath);
	if (link === null) return execPath;
	try { return realpath(link) === realpath(execPath) ? link : execPath; } catch { return execPath; }
}
