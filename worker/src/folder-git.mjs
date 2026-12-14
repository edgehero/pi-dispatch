/**
 * How a task on a folder asks the person's own repository (issue #1358, `DES-FOLDER-TASK`): plain reads with the flags, the environment and the
 * time of every read there is (git-hardening.mjs), of the repository that is the folder's own and of none above it. What is asked of a
 * repository this host made itself is `gitOver`'s (folder-change.mjs).
 */
import { execFile } from "node:child_process";
import { GIT_READ_FLAGS, gitFolderEnv, gitReadLimits } from "./git-hardening.mjs";
import { isOwnGitDir } from "./job-file.mjs";

/** A plain read of a repository on this machine is quick: one that takes longer does not answer. The last commit's name above all. */
const READ_MS = 20_000;
const HEAD_MS = 4_000;
const COMMIT_RE = /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/;

/** One read of a person's own repository, its stdout. A name is a name here, whatever it is spelled like. Never for what looks at the files themselves. */
export const askFolder = (folder, args, { maxBuffer = 4 * 1024 * 1024, timeoutMs = READ_MS } = {}) => new Promise((resolve, reject) => {
	const env = { GIT_OPTIONAL_LOCKS: "0", GIT_TERMINAL_PROMPT: "0" };
	execFile("git", [...GIT_READ_FLAGS, "--literal-pathspecs", "-C", folder, ...args], { env: { ...gitFolderEnv(folder), ...env }, encoding: "utf8", ...gitReadLimits(timeoutMs), maxBuffer }, (error, stdout) => (error ? reject(error) : resolve(stdout)));
});

/** The folder's last commit, or null: it has none, git does not say, or the repository git finds there is not the folder's own. */
export async function headOf(folder) {
	const [gitDir = "", sha = ""] = (await askFolder(folder, ["rev-parse", "--path-format=absolute", "--git-dir", "--verify", "HEAD^{commit}"], { timeoutMs: HEAD_MS }).catch(() => "")).split("\n");
	return COMMIT_RE.test(sha) && isOwnGitDir(folder, gitDir) ? sha : null;
}
