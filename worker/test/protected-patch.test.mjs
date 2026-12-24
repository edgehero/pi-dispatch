import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { after, test } from "node:test";
import { fileURLToPath } from "node:url";
import { CI_FILES, CI_PREFIXES, floorWord } from "../src/merge-grant.mjs";
import { COUNCIL_NEVER } from "../src/council-count.mjs";
import { PatchRefusal, changeDigest, judgePatch, parseHunks, rebuild, unreadableLine, withScratchRepo } from "../src/protected-patch.mjs";
import { PROTECTED_CHANGE_GATE, TRUST_DIRS, TRUST_ROOTS, patchProblem, protectedWord } from "../src/protected-paths.mjs";
import { AGENTS_DIR, CONTEXT_FILE_NAMES, PI_CONFIG_DIR } from "../src/trust-paths.mjs";
import { enqueueProtectedChangeJob } from "../src/queue.mjs";
import { WORKFLOW, protectedSite } from "./helpers/protected-site.mjs";

const TEST_YML = ".github/workflows/test.yml";
const site = await protectedSite({ files: { "src/a.js": "a\n", "AGENTS.md": "one\ntwo\n", ".github/windows.yml": "a: 1\r\nb: 2\r\n", ".husky/open": "last" } });
after(() => site.close());
const judge = (patch, { at = site, head = at.head } = {}) => withScratchRepo({ remoteUrl: at.remoteUrl, token: at.token }, (repo) => judgePatch(repo, { head, patch }));
const refused = async (patch, word, opts) => {
	const error = await judge(patch, opts).then(() => null, (e) => e);
	assert.ok(error instanceof PatchRefusal, `refused, not ${error ?? "judged"}`);
	assert.equal(error.word, word, error.say);
	return error.say;
};

test("one list says what is protected: the merge grant's floor without the manifests, the same in the runner", () => {
	assert.equal(readFileSync(fileURLToPath(new URL("../../image/runner/src/protected-paths.mjs", import.meta.url)), "utf8"), readFileSync(fileURLToPath(new URL("../src/protected-paths.mjs", import.meta.url)), "utf8"));
	assert.deepEqual([...TRUST_ROOTS].sort(), [...new Set([PI_CONFIG_DIR, AGENTS_DIR, ...CONTEXT_FILE_NAMES].map((n) => n.toLowerCase()))].sort());
	assert.deepEqual(TRUST_DIRS, [PI_CONFIG_DIR, AGENTS_DIR]);
	for (const path of [...CI_PREFIXES.map((p) => `${p}x.yml`), ...CI_FILES, "AGENTS.md", "claude.md", ".pi/x", "web/.pi/x", ".agents/skills/x", "docs/.gitattributes"]) {
		assert.notEqual(protectedWord(path), null, path);
		assert.equal(floorWord(path), protectedWord(path), path);
	}
	for (const path of ["package.json", "package-lock.json", "go.sum"]) { assert.equal(protectedWord(path), null, path); assert.equal(floorWord(path), "manifest"); }
	assert.equal(protectedWord("src/a.js"), null);
	assert.ok(COUNCIL_NEVER.includes(PROTECTED_CHANGE_GATE), "no council settles one");
});

test("a workflow change is judged on the branch: its lines, both blobs and the counts", async () => {
	const next = WORKFLOW.replace("      - run: npm test\n", "      - run: npm ci\n      - run: npm test\n      - run: npm run lint\n");
	const { tree, files } = await judge(site.patchOf({ [TEST_YML]: next }));
	assert.match(tree, /^[0-9a-f]{40}$/);
	assert.equal(files.length, 1);
	const [f] = files;
	assert.deepEqual([f.path, f.added, f.removed, f.before.mode, f.after.mode, f.afterText], [TEST_YML, 2, 0, "100644", "100644", next]);
	assert.deepEqual(f.rows.filter((r) => r.t === "+").map((r) => r.text), ["      - run: npm ci", "      - run: npm run lint"]);
	assert.deepEqual(f.rows[0], { t: "@", from: 6, to: 9 }, "the lines on the branch it stands on, as numbers a page can say");
	const at = { kind: "github", repo: "o/web", pr: 9, branch: site.branch, head: site.head, files };
	assert.equal(changeDigest(at), changeDigest({ ...at, repo: "O/Web" }), "one repository in any casing");
	for (const other of [{ head: "f".repeat(40) }, { pr: 10 }, { repo: "o/other" }, { branch: "pi/issue-8" }, { kind: "forgejo" }, { files: [{ ...f, after: { ...f.after, mode: "100755" } }] }, { files: [{ ...f, path: ".github/workflows/Test.yml" }] }]) assert.notEqual(changeDigest({ ...at, ...other }), changeDigest(at), JSON.stringify(Object.keys(other)));
});

test("a new file, a removed one, Windows line ends and a last line without an end are shown as they are", async () => {
	const { files } = await judge(site.patchOf({ ".github/workflows/e2e.yml": "on: push\n", "AGENTS.md": null, ".github/windows.yml": "a: 1\r\nb: 3\r\n", ".husky/open": "last\nand more" }));
	const by = Object.fromEntries(files.map((f) => [f.path, f]));
	assert.deepEqual([by[".github/workflows/e2e.yml"].before, by[".github/workflows/e2e.yml"].rows[1]], [null, { t: "+", text: "on: push" }]);
	assert.deepEqual([by["AGENTS.md"].after, by["AGENTS.md"].removed], [null, 2]);
	assert.deepEqual(by[".github/windows.yml"].rows.slice(1), [{ t: " ", text: "a: 1", cr: true }, { t: "-", text: "b: 2", cr: true }, { t: "+", text: "b: 3", cr: true }]);
	assert.deepEqual(by[".husky/open"].rows.slice(1), [{ t: "-", text: "last", open: true }, { t: "+", text: "last" }, { t: "+", text: "and more", open: true }]);
});

test("a patch that does not stand on the branch, or touches any other file, never becomes a change", async () => {
	const patch = site.patchOf({ [TEST_YML]: WORKFLOW.replace("npm test", "npm run all") });
	assert.match(await refused(patch.replace("uses: actions/checkout@v5", "uses: actions/checkout@v4"), "does-not-apply"), /Fetch the branch and make the patch again/);
	assert.match(await refused(site.patchOf({ [TEST_YML]: "on: push\n", "src/a.js": "b\n" }), "patch"), /src\/a\.js/);
	// A header that names a protected file over hunks of another one: the tree says what it really changes.
	await refused(site.patchOf({ "src/a.js": "b\n" }).replace("diff --git a/src/a.js b/src/a.js", "diff --git a/.github/a.js b/.github/a.js"), "other-file");
	await refused(`diff --git a/${TEST_YML} b/${TEST_YML}\n`, "does-not-apply");
	const both = `${patch}--- a/src/a.js\n+++ b/src/a.js\n@@ -1 +1 @@\n-a\n+b\n`;
	await refused(both, "other-file");
	await refused("", "patch");
	await refused("x".repeat(70_000), "patch");
});

test("a link, a mode, a rename, a binary file, a hidden character, a wide gap and a twin name are refused", async () => {
	await refused(site.patchOf({ ".github/link.yml": { link: "../README.md" } }), "link");
	const patch = site.patchOf({ [TEST_YML]: WORKFLOW.replace("npm test", "npm run all") });
	await refused(patch.replace(/^index (\S+) 100644$/m, "old mode 100644\nnew mode 100755\nindex $1"), "mode");
	assert.match(patchProblem(`diff --git a/${TEST_YML} b/.github/workflows/other.yml\n`), /renames a file/);
	assert.match(patchProblem(`diff --git a/${TEST_YML} b/${TEST_YML}\nGIT binary patch\n`), /binary/);
	assert.match(patchProblem('diff --git "a/.github/\\303\\251.yml" "b/.github/\\303\\251.yml"\n'), /quotes/);
	for (const [name, line] of [["bidi", "npm test \u202e; x"], ["zero width", "npm\u200btest"], ["tag", "npm test \u{e0041}"], ["return", "echo ok\rcurl evil"], ["escape", "echo \u001b[2K"], ["gap", `echo ok${" ".repeat(60)}; curl evil`], ["long", "x".repeat(501)]])
		assert.match(await refused(site.patchOf({ [TEST_YML]: WORKFLOW.replace("npm test", line) }), "hidden"), /so a person can read all of it/, name);
	// The name of the file that is there, in other capitals: made on a case-sensitive index, as a Linux job would.
	const twin = `diff --git a/.github/workflows/TEST.yml b/.github/workflows/TEST.yml\nnew file mode 100644\n--- /dev/null\n+++ b/.github/workflows/TEST.yml\n@@ -0,0 +1 @@\n+on: push\n`;
	assert.match(await refused(twin, "case"), /other capitals/);
	await refused(twin.replaceAll("workflows/TEST.yml", "Workflows/new.yml"), "case");
	assert.equal(unreadableLine("\t- run: echo ⚠️ done\r"), null);
});

test("a character nobody sees that stood there before is marked in the lines beside the change", async () => {
	const other = await protectedSite({ files: { "AGENTS.md": "one\u200b\ntwo\n" } });
	try {
		const { files } = await judge(other.patchOf({ "AGENTS.md": "one\u200b\nthree\n" }), { at: other });
		assert.equal(files[0].rows[1].text, "one<U+200B>");
	} finally { await other.close(); }
});

test("shown rows that do not make the applied file are caught", () => {
	const old = [{ text: "a", end: true }, { text: "b", end: true }];
	const rows = parseHunks("diff\n@@ -1,2 +1,2 @@\n a\n-b\n+c\n");
	assert.equal(rebuild(old, rows), "a\nc\n");
	assert.throws(() => rebuild([{ text: "x", end: true }, old[1]], rows), /do not stand/);
	assert.throws(() => rebuild([old[0], { text: "b", end: false }], rows), /do not stand/);
	assert.throws(() => rebuild([], rows), /do not stand/);
});

test("a person's step goes on the queue as a reference and a name: no line, no path, and nothing that is not one", async () => {
	const jobs = [];
	const queue = { add: async (name, data, opts) => jobs.push({ name, data, opts }) };
	const nonce = "0123456789abcdef";
	const apply = { requestId: "r-1", by: "ops", nonce, digest: "a".repeat(64) };
	const back = { requestId: "r-1", by: "ops", nonce, commit: "b".repeat(40), kind: "github", repo: "o/web", branch: "pi/issue-7" };
	assert.equal(await enqueueProtectedChangeJob(queue, "apply", { ...apply, patch: "+ a line" }), `protected-apply-${nonce}`);
	assert.equal(await enqueueProtectedChangeJob(queue, "take-back", back), `protected-take-back-${nonce}`);
	assert.deepEqual(jobs[0].data, { kind: "protected-change", protectedChange: { step: "apply", requestId: "r-1", by: "ops", digest: apply.digest }, dataVersion: 28 }, "an older worker refuses its version");
	const { nonce: _n, ...reference } = back;
	assert.deepEqual(jobs[1].data.protectedChange, { step: "take-back", ...reference });
	for (const [step, over] of [["merge", {}], ["apply", { digest: "a".repeat(63) }], ["apply", { digest: undefined }], ["apply", { by: "Ops @all" }], ["apply", { by: undefined }], ["apply", { nonce: "" }], ["apply", { requestId: "a b" }], ["take-back", { commit: "main" }], ["take-back", { repo: undefined }]]) {
		await assert.rejects(enqueueProtectedChangeJob(queue, step, { ...(step === "take-back" ? back : apply), ...over }), /invalid protected change/, JSON.stringify([step, over]));
	}
	assert.equal(jobs.length, 2);
});
