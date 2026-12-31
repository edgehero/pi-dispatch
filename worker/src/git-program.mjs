/** Which git a command runs (issues #1812, #1823). A leaf: it imports nothing of ours. */
import { execFile } from "node:child_process";
import { accessSync, constants } from "node:fs";
import { homedir } from "node:os";
import { isAbsolute, join } from "node:path";

/** How long `xcrun` may take to say where git is. */
const XCRUN_MS = 20_000;

const isProgram = (path) => {
	try {
		accessSync(path, constants.X_OK);
		return true;
	} catch {
		return false;
	}
};
/**
 * The git to run. On a Mac `/usr/bin/git` is not git but Apple's `xcrun`, which finds it and keeps where, in one file, for every home
 * folder it was asked from. A git of a job has a new one, so each made that file longer (issue #1823), and under the limit a repository read holds
 * git's files to, a write of the whole file ended the command: a repository of one file was `too-large` (issue #1812: the file was 42 MB). So
 * `xcrun` is asked once, by every command that starts meanwhile together, from this process's own home and with no limit, and git itself is run. It
 * is asked again where that git is gone (an Xcode that moved) or it had no answer, and then `git` is run, as before.
 */
export function makeGitProgram({ platform = process.platform, apples = "/usr/bin/git", ask = askXcrun } = {}) {
	let found = null;
	let asking = null;
	return async (path) => {
		if (platform !== "darwin") return "git";
		if (String(path ?? "").split(":").filter(Boolean).map((dir) => join(dir, "git")).find(isProgram) !== apples) return "git";
		if (found !== null && isProgram(found)) return found;
		asking ??= ask().finally(() => (asking = null));
		const said = await asking;
		found = isAbsolute(said) && said !== apples && isProgram(said) ? said : null;
		return found ?? "git";
	};
}
/** From the worker's own home, the key of `xcrun`'s list, so that asking adds one line to it for good. */
export const askXcrun = ({ run = execFile, home = homedir() } = {}) => new Promise((resolve) => run("/usr/bin/xcrun", ["--find", "git"], { env: { PATH: "/usr/bin:/bin", HOME: home }, timeout: XCRUN_MS, encoding: "utf8" }, (error, stdout) => resolve(error ? "" : stdout.trim())));

const found = makeGitProgram();
/** The git of every command here that has a home of its own, for a search path. A git with the worker's own home adds no line, so it runs as it did. */
export const gitProgram = (path) => found(path);
