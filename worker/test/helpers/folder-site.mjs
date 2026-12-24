import { execFileSync } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { keepChange } from "../../src/folder-change.mjs";
import { cloneFolder } from "../../src/folder-clone.mjs";
import { lookAtFolder } from "../../src/folder-look.mjs";
import { tempDir } from "./temp-dir.mjs";

// A person's folder and the copies a task's runs work on, for the tests of a task with no forge (issue #1358): real files, a real git.

const ITEM = "local:ops#15";
/** This process's file mask, read once as the file loads: what a worker reads at its start and hands on (issue #1611). */
export const MASK = process.umask();
export const git = (cwd, ...args) => execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@t", "-c", "commit.gpgsign=false", "-c", "protocol.file.allow=always", ...args], { cwd, encoding: "utf8" }).trim();
export const put = (root, path, text, mode) => {
	mkdirSync(join(root, path, ".."), { recursive: true });
	writeFileSync(join(root, path), text);
	if (mode) chmodSync(join(root, path), mode);
};

/** A person's folder, a git repository with a commit, and what a run of a task on it needs. */
export function folderSite(files = { "index.html": "<h1>Home</h1>\n", "img/a.txt": "a\n", "run.sh": "#!/bin/sh\n", ".gitignore": "dist/\n" }) {
	const root = realpathSync(tempDir("folder-task-"));
	const folder = join(root, "site");
	mkdirSync(folder);
	for (const [path, text] of Object.entries(files)) put(folder, path, text);
	git(folder, "init", "-q", "-b", "main");
	git(folder, "add", "-A");
	git(folder, "commit", "-q", "-m", "one");
	const w = { root, folder, store: join(root, "changes"), sha: git(folder, "rev-parse", "HEAD"), n: 0 };
	/** A run's copy of it; `uncommitted` as a person asks for it, with the work that is there as it is shown right before, or `work` as they were shown it. */
	w.clone = async ({ uncommitted = false, ...over } = {}) => {
		if (uncommitted && over.work === undefined) over.work = (await lookAtFolder(over.folder ?? folder, { roots: [root], perHour: 1, scratchRoot: join(root, "shown"), exact: true })).work?.digest ?? "0".repeat(64);
		w.n += 1;
		const job = join(root, `job-${w.n}`);
		const got = await cloneFolder({ folder, sha: git(folder, "rev-parse", "HEAD"), workspace: join(job, "workspace"), scratch: join(job, "scratch"), item: ITEM, ...over });
		return { ...got, at: join(job, "workspace"), job };
	};
	/** What that run left, kept. */
	w.keep = (run, over = {}) => keepChange({ root: w.store, item: ITEM, n: w.n, host: "mini1", workspace: run.at, start: run.start, gitlinks: run.gitlinks, at: 0, oldOf: async (path, sha256) => { void sha256; return existsSync(join(folder, path)) ? readFileSync(join(folder, path)) : null; }, ...over });
	return w;
}

/** Wait until `there()`, and say so where it never comes, rather than for ever. */
export async function until(there, what = "the moment to stop at") {
	for (let i = 0; i < 2000; i += 1) {
		if (there()) return;
		await new Promise((resolve) => setTimeout(resolve, 5));
	}
	throw new Error(`${what} never came`);
}

/** What a writing in a folder came to, without which one it was. */
export const came = ({ way, id, digest, by, ...rest }) => rest;
