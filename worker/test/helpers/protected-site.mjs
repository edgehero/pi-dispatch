import { execFileSync } from "node:child_process";
import { mkdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { serveGit } from "./git-http.mjs";
import { tempDir } from "./temp-dir.mjs";

const ENV = { PATH: process.env.PATH, HOME: "/nonexistent", GIT_CONFIG_NOSYSTEM: "1", GIT_CONFIG_GLOBAL: "/dev/null", GIT_AUTHOR_NAME: "job", GIT_AUTHOR_EMAIL: "job@example.invalid", GIT_COMMITTER_NAME: "job", GIT_COMMITTER_EMAIL: "job@example.invalid", GIT_AUTHOR_DATE: "1790000000 +0000", GIT_COMMITTER_DATE: "1790000000 +0000" };

export const WORKFLOW = "on: pull_request\npermissions:\n  contents: read\njobs:\n  test:\n    runs-on: ubuntu-24.04\n    steps:\n      - uses: actions/checkout@v5\n      - run: npm test\n";

/**
 * A forge's repository over HTTP with a job's branch on it, and a clone to work in (issue #1571): `commit(files)` puts files
 * on the branch as a push from elsewhere does, `patchOf(files)` is what `git diff` says of a change nobody committed.
 */
export async function protectedSite({ files = {}, branch = "pi/issue-7", token = "merge-token", answer = null } = {}) {
	const root = tempDir("pi-protected-site-");
	const git = (cwd, args, extra = {}) => execFileSync("git", args, { cwd, env: { ...ENV, ...extra }, encoding: "utf8", stdio: ["pipe", "pipe", "pipe"] });
	git(root, ["init", "-q", "--bare", "web.git"]);
	const bare = join(root, "web.git");
	git(root, ["init", "-q", "-b", "main", "work"]);
	const work = join(root, "work");
	const put = (all) => {
		for (const [path, value] of Object.entries(all)) {
			const at = join(work, path);
			if (value === null) { rmSync(at, { force: true }); continue; }
			mkdirSync(dirname(at), { recursive: true });
			if (typeof value === "object" && !Buffer.isBuffer(value)) { rmSync(at, { force: true }); symlinkSync(value.link, at); }
			else writeFileSync(at, value);
		}
	};
	const push = (message = "work") => {
		git(work, ["add", "-A"]);
		git(work, ["commit", "-q", "--allow-empty", "-m", message]);
		git(work, ["push", "-q", "-f", bare, `HEAD:refs/heads/${branch}`]);
		return git(work, ["rev-parse", "HEAD"]).trim();
	};
	put({ "README.md": "web\n", ".github/workflows/test.yml": WORKFLOW, ...files });
	const head = push("start");
	const served = await serveGit(root, { token, answer });
	return {
		root, bare, work, branch, head, token, requests: served.requests, remoteUrl: served.url("web.git"), close: served.close, git,
		commit(all, message) { git(work, ["checkout", "-q", "--", "."]); put(all); return push(message); },
		patchOf(all, args = []) {
			put(all);
			git(work, ["add", "-A"]);
			const patch = git(work, ["diff", "--cached", ...args]);
			git(work, ["reset", "-q", "--hard"]);
			return patch;
		},
		tip: () => git(bare, ["rev-parse", `refs/heads/${branch}`]).trim(),
		show: (path, at = `refs/heads/${branch}`) => git(bare, ["show", `${at}:${path}`]),
		log: (at = `refs/heads/${branch}`) => git(bare, ["log", "--format=%H %an <%ae> %s", at]).trim().split("\n"),
		body: (at = `refs/heads/${branch}`) => git(bare, ["log", "-1", "--format=%B", at]).trim(),
		read: (path) => readFileSync(join(work, path), "utf8"),
	};
}
