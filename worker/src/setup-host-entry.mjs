/** Resolve only the installed worker's own entry; npm's disposable execution cache is never a service target. */
import { existsSync, readFileSync, realpathSync, statSync } from "node:fs";
import { dirname, isAbsolute, join, relative } from "node:path";
import { fileURLToPath } from "node:url";

export function setupCachePath(path) {
	// pnpm's, yarn's and bun's temporary stores are as disposable as npm's own. Matched by their whole shape, because a folder someone named
	// `dlx` is an ordinary folder.
	const text = String(path);
	return /(?:^|[/\\])(?:_npx|_cacache|npm-cache|\.cache)(?:[/\\]|$)/.test(text) || /(?:^|[/\\])pnpm[/\\]dlx(?:[/\\]|$)/.test(text) || /(?:^|[/\\])xfs-[^/\\]+[/\\]dlx-\d+(?:[/\\]|$)/.test(text) || /(?:^|[/\\])bunx-\d+-[^/\\]+(?:[/\\]|$)/.test(text) || /(?:^|[/\\])\.yarn[/\\]berry[/\\]cache(?:[/\\]|$)/.test(text);
}
/** Can its group or others write it? A folder with the sticky bit (`/tmp`) lets nobody replace what another account put there. */
const looseMode = (st) => Boolean(st.mode & 0o022) && !(st.isDirectory() && (st.mode & 0o1000));
export function trustedSetupFile(entry, { uid = process.geteuid?.(), realpath = realpathSync, stat = statSync } = {}) {
	try {
		const path = realpath(entry);
		const facts = stat(path);
		if (!facts.isFile() || (facts.uid !== uid && facts.uid !== 0) || looseMode(facts) || setupCachePath(path)) return null;
		for (let parent = dirname(path); ; parent = dirname(parent)) {
			const st = stat(parent);
			if (!st.isDirectory() || (st.uid !== uid && st.uid !== 0) || looseMode(st)) return null;
			if (parent === dirname(parent)) break;
		}
		return path;
	} catch { return null; }
}
/**
 * The first of the file and the folders above it that `trustedSetupFile` refuses for its mode, as `{ path, mode }`, or null. npm
 * installs everything group-writable under a umask of 002 (issue #1354), and a refusal that names that is one a person can act on.
 * Never for a path in a cache: there the cache is the answer, whatever its modes.
 */
export function looseSetupPath(entry, { realpath = realpathSync, stat = statSync } = {}) {
	try {
		const real = realpath(entry);
		if (setupCachePath(real)) return null;
		for (let path = real; ; path = dirname(path)) {
			const st = stat(path);
			if (looseMode(st)) return { path, mode: st.mode & 0o7777 };
			if (path === dirname(path)) return null;
		}
	} catch { return null; }
}
export const shellWord = (value) => /^[A-Za-z0-9_./+-]+$/.test(value) ? value : `'${value.replaceAll("'", "'\\''")}'`;
/**
 * What to run for a `looseSetupPath` answer. Inside the deployment, the whole folder, since npm left all of it that way; a folder above
 * it, that folder alone, since a recursive change there would reach far more than this deployment. `then` is what to do after it
 * (issue #1371: the console's setup page says to restart the console, which checks the entry when it starts).
 */
export function looseSetupAdvice({ path, mode }, deployment, { then = "run this again" } = {}) {
	const rel = relative(deployment, path);
	const inside = rel === "" || (!rel.startsWith("..") && !isAbsolute(rel));
	const above = !inside && !relative(path, deployment).startsWith("..");
	const what = `${path} can be written by its group or others (mode ${mode.toString(8).padStart(3, "0")}), so another account could change what a service runs`;
	if (inside) return `${what}. npm installs that way under a umask of 002, which Debian and Ubuntu give a user with a group of their own. Run chmod -R go-w ${shellWord(deployment)}, and umask 022 before any later npm install here, then ${then}.`;
	if (above) return `${what}. Run chmod go-w ${shellWord(path)}, then ${then}.`;
	return `${what}. Run chmod -R go-w on the folder it was installed in, then ${then}.`;
}
export function resolveSetupWorkerEntry({ entry = fileURLToPath(new URL("./cli.mjs", import.meta.url)), uid = process.geteuid?.(), realpath = realpathSync, readFile = readFileSync, stat = statSync, exists = existsSync } = {}) {
	// `loose` says when a mode is what refused it; the refusal itself is the same either way.
	const refuse = (...paths) => {
		for (const path of paths) { const loose = looseSetupPath(path, { realpath, stat }); if (loose) return { refusal: "unsafe-entry", loose }; }
		return { refusal: "unsafe-entry" };
	};
	try {
		const path = trustedSetupFile(entry, { uid, realpath, stat });
		if (path === null) return refuse(entry);
		const metadata = join(dirname(path), "..", "package.json");
		const pkg = JSON.parse(readFile(metadata, "utf8"));
		const facts = stat(path);
		const safeFile = (st) => st.isFile() && (st.uid === uid || st.uid === 0) && !looseMode(st);
		if (setupCachePath(path) || !exists(path) || !safeFile(facts) || !safeFile(stat(metadata)) || pkg.name !== "@edgehero/pi-dispatch" || !/^\d+\.\d+\.\d+(?:-[a-z0-9.-]+)?$/i.test(pkg.version) || !path.endsWith(`${String(path).includes("\\") ? "\\" : "/"}src${String(path).includes("\\") ? "\\" : "/"}cli.mjs`)) return refuse(path, metadata);
		return { entry: path, version: pkg.version };
	} catch { return refuse(entry); }
}
