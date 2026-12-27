import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { chmodSync, mkdirSync, symlinkSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { after, test } from "node:test";
import { PROJECT_VIEWS_MAX, PROJECT_VIEW_MAX_BYTES } from "../src/project-view.mjs";
import { readRepositoryViews } from "../src/project-view-files.mjs";
import { projectViewFilesOf } from "../src/project-view-read.mjs";
import { serveGit } from "./helpers/git-http.mjs";
import { tempDir } from "./helpers/temp-dir.mjs";

// Issue #1328: a repository's `.pi/views/`, read with the real git over http on loopback, from a repository whose authors mean harm.

const root = tempDir("pviews-root-");
const servers = [];
after(() => Promise.all(servers.map((server) => server.close())));
const git = (dir, ...args) => execFileSync("git", ["-C", dir, ...args], { encoding: "utf8", env: { ...process.env, GIT_CONFIG_GLOBAL: "/dev/null", GIT_AUTHOR_NAME: "sam", GIT_AUTHOR_EMAIL: "t@t", GIT_COMMITTER_NAME: "sam", GIT_COMMITTER_EMAIL: "t@t", GIT_AUTHOR_DATE: "2026-12-10T08:00:00Z", GIT_COMMITTER_DATE: "2026-12-10T08:00:00Z" } }).trim();
async function repo(name, files, also = () => {}) {
	const server = await serveGit(root, {});
	servers.push(server);
	const dir = join(root, name);
	mkdirSync(dir, { recursive: true });
	git(dir, "init", "-q", "-b", "main");
	for (const [path, bytes] of Object.entries(files)) {
		mkdirSync(dirname(join(dir, path)), { recursive: true });
		writeFileSync(join(dir, path), bytes);
	}
	also(dir);
	git(dir, "add", "-A");
	git(dir, "commit", "-qm", "x", "--allow-empty");
	return { url: server.url(name), commit: git(dir, "rev-parse", "HEAD") };
}
const spec = (over = {}) => JSON.stringify({ layout: "table", source: "work", ...over });

test("each plain file named for a view is one, and every other is named with why", async () => {
	const { url, commit } = await repo("web", {
		".pi/views/lanes.json": spec({ title: "By lane" }),
		".pi/views/huge.json": spec({ title: "x" }).padEnd(PROJECT_VIEW_MAX_BYTES + 1),
		".pi/views/latin.json": Buffer.from([0x7b, 0xff, 0xfe, 0x7d]),
		".pi/views/odd.json": spec({ filter: { model: "x" } }),
		".pi/views/named.json": spec({ id: "another" }),
		".pi/views/work-board.json": spec(),
		".pi/views/Big.json": spec(),
		".pi/views/notes.md": "# x\n",
		".pi/views/run.json": spec(),
		".pi/views/deep/inner.json": spec(),
		"secret.json": spec({ title: "outside" }),
	}, (dir) => {
		symlinkSync("../../secret.json", join(dir, ".pi/views/link.json"));
		chmodSync(join(dir, ".pi/views/run.json"), 0o755);
	});
	const got = await readRepositoryViews({ remoteUrl: url });
	assert.deepEqual([got.state, got.commit, got.branch, got.author, got.more], ["read", commit, "main", "sam", 0]);
	assert.deepEqual(got.views.map((v) => [v.id, v.spec.title]), [["lanes", "By lane"]]);
	assert.deepEqual(Object.fromEntries(got.refused.map((r) => [r.file, r.why])), { "Big.json": "name", "huge.json": "too-large", "latin.json": "not-utf8", "link.json": "not-a-file", "named.json": "invalid", "notes.md": "name", "odd.json": "invalid", "run.json": "not-a-file", "work-board.json": "name" });
	assert.doesNotMatch(JSON.stringify(got), /outside/, "a link is never followed");
	assert.deepEqual(await readRepositoryViews({ remoteUrl: url, known: commit }), { state: "same", commit, branch: "main" });
});

test("a custom view of a repository draws the page beside it, whole, or is no view and says why", async () => {
	const page = "<!DOCTYPE html>\n<p>caf\u00e9</p>";
	const custom = (id) => spec({ layout: "custom", page: { file: `${id}.html` } });
	const { url } = await repo("pages", {
		".pi/views/deps.json": custom("deps"), ".pi/views/deps.html": page,
		".pi/views/bom.json": custom("bom"), ".pi/views/bom.html": `\ufeff${page}`,
		".pi/views/alone.json": custom("alone"),
		".pi/views/text.json": custom("text"), ".pi/views/text.html": "<p>no doctype</p>",
		".pi/views/big.json": custom("big"), ".pi/views/big.html": page.padEnd(256 * 1024 + 1),
		".pi/views/bytes.json": custom("bytes"), ".pi/views/bytes.html": Buffer.from([0x3c, 0xff]),
		".pi/views/orphan.html": page,
		".pi/views/theirs.json": spec({ layout: "custom", page: { file: "deps.html" } }),
		".pi/views/runs.json": spec({ layout: "custom", page: { run: "job-1", name: "x.html" } }),
	}, (dir) => { writeFileSync(join(dir, ".pi/views/link.json"), custom("link")); symlinkSync("../../secret.html", join(dir, ".pi/views/link.html")); });
	const got = await readRepositoryViews({ remoteUrl: url });
	assert.deepEqual(got.views.map((v) => [v.id, got.pages.get(v.page)]), [["bom", `\ufeff${page}`], ["deps", page]], "to the byte");
	assert.ok(got.views.every((v) => v.text === undefined), "the pages stand beside the views, never in them");
	assert.deepEqual(Object.fromEntries(got.refused.map((r) => [r.file, r.why])), { "alone.json": "page-missing", "big.json": "page-too-large", "bytes.json": "page-not-utf8", "link.json": "page-not-a-file", "orphan.html": "name", "runs.json": "invalid", "text.json": "page-not-html", "theirs.json": "invalid" });
	const { pages: _p, ...doc } = got;
	const shown = projectViewFilesOf({ v: 1, repository: "github:acme/web", at: "2026-12-10T08:00:00.000Z", ...JSON.parse(JSON.stringify(doc)) }, "github:acme/web");
	assert.deepEqual([shown.views.map((v) => v.page), shown.refused.every((r) => r.why !== null)], [got.views.map((v) => v.page), true]);
});

test("a folder that is a link, one with no views and one with too many", async () => {
	const linked = await repo("linked", { "elsewhere/a.json": spec() }, (dir) => { mkdirSync(join(dir, ".pi")); symlinkSync("../elsewhere", join(dir, ".pi/views")); });
	assert.deepEqual((({ state, views, refused }) => ({ state, views, refused }))(await readRepositoryViews({ remoteUrl: linked.url })), { state: "read", views: [], refused: [] });
	const many = await repo("many", Object.fromEntries(Array.from({ length: PROJECT_VIEWS_MAX * 2 + 3 }, (_, i) => [`.pi/views/v${String(i).padStart(2, "0")}.json`, spec()])));
	const got = await readRepositoryViews({ remoteUrl: many.url });
	assert.deepEqual([got.views.length, got.more], [PROJECT_VIEWS_MAX, PROJECT_VIEWS_MAX + 3]);
	const crowd = await repo("crowd", Object.fromEntries(Array.from({ length: 257 }, (_, i) => [`.pi/views/v${i}.json`, spec()])));
	assert.equal((await readRepositoryViews({ remoteUrl: crowd.url })).state, "over");
});

test("what was kept of a read is judged again before it is drawn", () => {
	const doc = { v: 1, repository: "github:acme/web", state: "read", commit: "z", branch: "<b>", at: "2026-12-10T08:00:00.000Z", views: [{ id: "a", spec: { layout: "table", source: "work" } }, { id: "b", spec: { layout: "x" } }, { id: "constructor", spec: { layout: "table", source: "work" } }], refused: [{ file: "<img>", why: "name" }, { file: "x", why: "made-up" }], more: -3 };
	const got = projectViewFilesOf(doc, "github:acme/web");
	assert.deepEqual([got.commit, got.branch, got.views.map((v) => v.id), got.refused.map((r) => [r.file, r.why, r.field]), got.more], [null, null, ["a"], [["b.json", "invalid", "layout"], [null, "invalid", "id"], [null, "name", undefined], ["x", null, undefined]], 0], "what this release does not take for a view is said, never left out");
	assert.equal(projectViewFilesOf({ ...doc, views: Array.from({ length: PROJECT_VIEWS_MAX + 3 }, (_, i) => ({ id: `v${i}`, spec: { layout: "table", source: "work" } })), more: 2 }, "github:acme/web").more, 5);
	assert.equal(projectViewFilesOf({ corrupt: true }, "github:acme/web").state, "unread");
	assert.equal(projectViewFilesOf(null, "github:acme/web"), null);
});
