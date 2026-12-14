import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import * as nodeFs from "node:fs";
import { mkdirSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { GIT_FILE_MAX_BYTES, NO_PLAIN_FILE, isOwnGitDir, readJobFile } from "../src/job-file.mjs";
import { tempDir } from "./helpers/temp-dir.mjs";

const git = (dir, ...args) => execFileSync("git", ["-C", dir, ...args], { encoding: "utf8", env: { PATH: process.env.PATH, HOME: "/nonexistent", GIT_CONFIG_NOSYSTEM: "1", GIT_CONFIG_GLOBAL: "/dev/null", GIT_AUTHOR_NAME: "t", GIT_AUTHOR_EMAIL: "t@example.invalid", GIT_COMMITTER_NAME: "t", GIT_COMMITTER_EMAIL: "t@example.invalid" }, stdio: ["ignore", "pipe", "pipe"] }).trim();

test("a plain file is read whole up to its bound, a longer one is refused with its length, and what the disk says is the disk's", () => {
	const dir = tempDir("job-file-");
	const path = join(dir, "a");
	writeFileSync(path, "twelve bytes");
	assert.equal(readJobFile(path, { maxBytes: 12 }).toString(), "twelve bytes");
	assert.throws(() => readJobFile(path, { maxBytes: 11 }), { code: NO_PLAIN_FILE, size: 12 });
	writeFileSync(join(dir, "empty"), "");
	assert.equal(readJobFile(join(dir, "empty"), { maxBytes: 0 }).length, 0);
	assert.throws(() => readJobFile(join(dir, "none"), { maxBytes: 12 }), { code: "ENOENT" });
	for (const code of ["EACCES", "EIO"]) assert.throws(() => readJobFile(path, { maxBytes: 12, fs: { ...nodeFs, openSync: () => { throw Object.assign(new Error(code), { code }); } } }), { code });
	// One that grew after it was looked at is read as long as it was then.
	const grown = { ...nodeFs, fstatSync: (fd) => Object.assign(nodeFs.fstatSync(fd), { size: 6 }) };
	assert.equal(readJobFile(path, { maxBytes: 6, fs: grown }).toString(), "twelve");
	// The file is closed whatever comes of it.
	const open = new Set();
	const counting = { ...nodeFs, openSync: (...args) => { const fd = nodeFs.openSync(...args); open.add(fd); return fd; }, closeSync: (fd) => { open.delete(fd); nodeFs.closeSync(fd); } };
	readJobFile(path, { maxBytes: 12, fs: counting });
	assert.throws(() => readJobFile(path, { maxBytes: 1, fs: counting }));
	assert.equal(open.size, 0);
});

test("a folder is no file, and a link is followed only where that was asked for", { skip: process.platform === "win32" }, () => {
	const dir = tempDir("job-file-");
	writeFileSync(join(dir, "a"), "a");
	symlinkSync("a", join(dir, "link"));
	assert.throws(() => readJobFile(dir, { maxBytes: 12, follow: true }), { code: NO_PLAIN_FILE, folder: true });
	assert.throws(() => readJobFile(join(dir, "link"), { maxBytes: 12 }), { code: "ELOOP" });
	assert.equal(readJobFile(join(dir, "link"), { maxBytes: 12, follow: true }).toString(), "a");
});

test("a folder's own git directory is its .git, or what its .git file names, however either is spelled", () => {
	const main = join(tempDir("own-git-"), "main");
	mkdirSync(main);
	git(main, "init", "-q", "-b", "main");
	git(main, "commit", "-q", "--allow-empty", "-m", "x");
	const worktree = join(tempDir("own-git-"), "wt");
	git(main, "worktree", "add", "-q", "--detach", worktree);
	const above = tempDir("own-git-");
	git(above, "init", "-q");
	git(above, "-c", "protocol.file.allow=always", "submodule", "add", "-q", main, "sub");
	for (const folder of [main, worktree, join(above, "sub")]) assert.equal(isOwnGitDir(folder, git(folder, "rev-parse", "--absolute-git-dir")), true, folder);
	// Another's: the repository a folder lies in, the main one of a worktree, and one that is not there.
	mkdirSync(join(above, "inner"));
	assert.equal(isOwnGitDir(join(above, "inner"), git(join(above, "inner"), "rev-parse", "--absolute-git-dir")), false);
	assert.equal(isOwnGitDir(join(above, "sub"), join(above, ".git")), false);
	assert.equal(isOwnGitDir(worktree, join(main, ".git")), false);
	assert.equal(isOwnGitDir(main, join(main, "gone")), false);
	for (const text of ["", "gitdir:", "somewhere", `gitdir: ${"x".repeat(GIT_FILE_MAX_BYTES)}`]) {
		const odd = tempDir("own-git-");
		writeFileSync(join(odd, ".git"), text);
		assert.equal(isOwnGitDir(odd, join(main, ".git")), false, text.slice(0, 20));
	}
});

test("what is no plain file is refused by what was opened, and nothing waits for it or reads of it", () => {
	const flags = [];
	const fs = (st) => ({ openSync: (_path, how) => { flags.push(how); return 7; }, fstatSync: () => st, closeSync: () => {}, readSync: () => assert.fail("read") });
	assert.throws(() => readJobFile("/any", { maxBytes: 10, fs: fs({ isFile: () => false, size: 0 }) }), { code: NO_PLAIN_FILE });
	assert.throws(() => readJobFile("/any", { maxBytes: 10, fs: fs({ isFile: () => true, size: 2 ** 40 }) }), { code: NO_PLAIN_FILE, size: 2 ** 40 });
	const { O_NONBLOCK = 0, O_NOFOLLOW = 0 } = nodeFs.constants;
	for (const how of flags) assert.equal(how & (O_NONBLOCK | O_NOFOLLOW), O_NONBLOCK | O_NOFOLLOW);
});
