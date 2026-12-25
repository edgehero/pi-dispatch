import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { plainFilesOf } from "../src/commit-files.mjs";
import { readFolderFiles, readRepositoryFiles } from "../src/knowledge-git.mjs";
import { serveGit } from "./helpers/git-http.mjs";
import { tempDir } from "./helpers/temp-dir.mjs";

// Issue #1317: what a source file is now, from the real git: over HTTP as a forge answers, and in a folder.
const git = (dir, ...args) => execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@example.invalid", "-c", "init.defaultBranch=main", "-c", "commit.gpgsign=false", ...args], { cwd: dir, encoding: "utf8" }).trim();
const PATHS = ["package.json", "docs/run it.md", "link.md", "linked/run it.md", "docs", "none.md", ":(top)package.json", "*.json"];

function repo(root, name = "web") {
	const dir = join(root, name);
	mkdirSync(join(dir, "docs"), { recursive: true });
	git(dir, "init", "-q");
	writeFileSync(join(dir, "package.json"), "{}\n");
	writeFileSync(join(dir, "docs/run it.md"), "npm test\n");
	symlinkSync("package.json", join(dir, "link.md"));
	symlinkSync("docs", join(dir, "linked"));
	git(dir, "add", ".");
	git(dir, "commit", "-qm", "one");
	writeFileSync(join(dir, "untracked.md"), "x");
	return dir;
}
const expected = (dir) => new Map([["package.json", git(dir, "rev-parse", "HEAD:package.json")], ["docs/run it.md", git(dir, "rev-parse", "HEAD:docs/run it.md")], ...PATHS.slice(2).map((path) => [path, null])]);

test("a folder's committed plain files, and nothing through a link, untracked or changed and not committed", async () => {
	const dir = repo(tempDir("knowledge-"));
	const want = expected(dir);
	writeFileSync(join(dir, "package.json"), "{ \"changed\": 1 }\n");
	const got = await readFolderFiles({ folder: dir, paths: [...PATHS, "untracked.md"] });
	assert.deepEqual([got.state, got.commit], ["read", git(dir, "rev-parse", "HEAD")]);
	assert.deepEqual(got.files, new Map([...want, ["untracked.md", null]]));
});

test("a folder that is a link, that has no commit, or that is only inside a repository is not read", async () => {
	const root = tempDir("knowledge-");
	const dir = repo(root);
	symlinkSync(dir, join(root, "alias"));
	assert.deepEqual(await readFolderFiles({ folder: join(root, "alias"), paths: ["package.json"] }), { state: "unread", why: "link" });
	assert.deepEqual(await readFolderFiles({ folder: join(dir, "docs"), paths: ["run it.md"] }), { state: "unread", why: "no-commit" });
	mkdirSync(join(root, "plain"));
	assert.deepEqual(await readFolderFiles({ folder: join(root, "plain"), paths: ["a"] }), { state: "unread", why: "no-commit" });
	assert.deepEqual(await readFolderFiles({ folder: join(root, "gone"), paths: ["a"] }), { state: "unread", why: "failed" });
});

test("a repository's tip, with the token, once a commit; a refusal is unread and never gone", async (t) => {
	const root = tempDir("knowledge-");
	const dir = repo(root);
	const forge = await serveGit(root, { token: "read-token" });
	t.after(() => forge.close());
	const read = (over = {}) => readRepositoryFiles({ remoteUrl: forge.url("web/.git"), token: "read-token", paths: PATHS, tmp: tempDir("knowledge-tmp-"), ...over });
	const got = await read();
	assert.deepEqual([got.state, got.commit], ["read", git(dir, "rev-parse", "HEAD")]);
	assert.deepEqual(got.files, expected(dir));
	const asked = forge.requests.length;
	assert.deepEqual(await read({ known: got.commit }), { state: "same", commit: got.commit });
	assert.ok(forge.requests.length - asked < asked, "the same tip is not fetched");
	assert.deepEqual(await read({ token: "wrong" }), { state: "unread", why: "refused" });
	assert.equal((await read({ remoteUrl: forge.url("none/.git") })).state, "unread");
	assert.deepEqual(await read({ remoteUrl: "file:///etc" }), { state: "unread", why: "failed" });
});

test("only plain files count in a tree's list", () => {
	const oid = "a".repeat(40);
	assert.deepEqual([...plainFilesOf(["100644 blob", "100755 blob", "120000 blob", "160000 commit", "040000 tree"].map((what, i) => `${what} ${oid}\tf${i}`).join("\0") + "\0").keys()], ["f0", "f1"]);
});
