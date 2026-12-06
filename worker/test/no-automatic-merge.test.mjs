import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { tempDir } from "./helpers/temp-dir.mjs";

// CONST-MERGE-NEVER-AUTOMATIC's grep, run as CI runs it. The script is read out of the `no automatic merge` job, not
// copied here, so this tests the step itself: red on each planted merge or approval symbol in each path in scope (the
// pi bump workflow and its scripts since issue #587), red when a path in scope is missing, and clean on this tree.

const repo = fileURLToPath(new URL("../../", import.meta.url));

/** The `run:` block of the step named `name` in a workflow, dedented. */
function stepScript(workflow, name) {
	const lines = workflow.split("\n");
	const at = lines.findIndex((line) => line.trim() === `- name: ${name}`);
	assert.ok(at >= 0, `no step named ${name}`);
	assert.match(lines[at + 1], /^\s+run: \|$/, "the step's run block follows its name");
	const indent = lines[at + 2].match(/^ */)[0];
	const body = [];
	for (const line of lines.slice(at + 2)) {
		if (line.trim() !== "" && !line.startsWith(indent)) break;
		body.push(line.slice(indent.length));
	}
	return body.join("\n");
}

const script = stepScript(readFileSync(join(repo, ".github/workflows/pi-upgrade-check.yml"), "utf8"), "No merge API call anywhere");
// GitHub's own invocation of a `run:` step on Linux.
const runIn = (cwd) => spawnSync("bash", ["--noprofile", "--norc", "-eo", "pipefail", "-c", script], { cwd, encoding: "utf8" });

const SCOPE = ["worker/src/x.mjs", "image/runner/x.mjs", "receiver/src/x.mjs", "gateway/src/x.mjs", ".github/scripts/x.mjs", ".github/workflows/pi-bump.yml"];
const PLANTED = [
	"octokit.pulls.merge({ pull_number })",
	"gh pr merge 12 --rebase",
	"enableAutoMerge",
	"gh pr merge --auto",
	"auto-merge: true",
	"AUTOMERGE=1",
	"allow_auto_merge",
	"gh pr review 12 --approve",
	"gh pr review 12 -a",
	"mutation($input: AddPullRequestReviewInput!) { addPullRequestReview(input: $input) { clientMutationId } }",
	"mergePullRequest",
	"glab mr merge 3",
	"PUT /projects/1/merge_requests/2/merge",
	"gh  pr\tmerge 12",
	"await octokit.pulls.createReview({ pull_number })",
	'{ event: "APPROVE" }',
	'{"event":"APPROVE"}',
	"event=APPROVE",
	// Issue #1231: the other forges' approve and merge calls.
	"POST /projects/1/merge_requests/2/approve",
	"{ completionOptions: { mergeStrategy: \"squash\" } }",
	"{ head_commit_id: head }",
	'{ "vote": 10 }',
	"{ vote: 10 }",
];
// Reading a pull request's reviews is the receiver's job (the poller's review feed, issue #66), so this one is refused
// only where the pi bump runs.
const BUMP_ONLY = ["gh api repos/o/r/pulls/12/reviews -f event=COMMENT"];
const BUMP_SCOPE = SCOPE.filter((path) => path.startsWith(".github/"));

function cleanTree() {
	const dir = tempDir("merge-grep-");
	for (const path of SCOPE) {
		mkdirSync(dirname(join(dir, path)), { recursive: true });
		writeFileSync(join(dir, path), "// nothing here merges, approves or reviews\n");
	}
	return dir;
}

test("the grep is clean on this repository, whose patterns live outside its own scope", () => {
	const run = runIn(repo);
	assert.equal(run.status, 0, run.stdout + run.stderr);
	assert.match(run.stdout, /OK: no merge or approval symbols/);
});

test("each merge or approval symbol, planted in each path in scope, turns the grep red", () => {
	const dir = cleanTree();
	assert.equal(runIn(dir).status, 0, "the clean tree passes");
	for (const path of SCOPE) {
		const clean = readFileSync(join(dir, path), "utf8");
		for (const planted of PLANTED) {
			writeFileSync(join(dir, path), `${clean}${planted}\n`);
			const run = runIn(dir);
			assert.equal(run.status, 1, `${planted} in ${path} passed`);
			assert.match(run.stdout, new RegExp(path.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")), `${path}: the match is listed`);
		}
		writeFileSync(join(dir, path), clean);
	}
	for (const path of SCOPE) {
		const clean = readFileSync(join(dir, path), "utf8");
		for (const planted of BUMP_ONLY) {
			writeFileSync(join(dir, path), `${clean}${planted}\n`);
			assert.equal(runIn(dir).status, BUMP_SCOPE.includes(path) ? 1 : 0, `${planted} in ${path}`);
		}
		writeFileSync(join(dir, path), clean);
	}
});

test("a path in scope that is missing turns the grep red rather than reading as no match", () => {
	const dir = cleanTree();
	rmSync(join(dir, ".github/workflows/pi-bump.yml"));
	const run = runIn(dir);
	assert.equal(run.status, 1);
	assert.match(run.stdout + run.stderr, /a path in scope is missing/);
});

// Issue #1231: one exemption per forge, each a path, each imported by start.mjs alone.
for (const [file, merges] of [["merge-gate-github.mjs", /PUT \/repos\/\{owner\}\/\{repo\}\/pulls\/\{pull_number\}\/merge/], ["merge-gate-forgejo.mjs", /request\("POST", `\$\{pull\}\/merge`, \{ Do: style, head_commit_id: head \}\)/], ["merge-gate-gitlab.mjs", /request\("PUT", `\$\{mr\}\/merge`, \{ sha: head,/], ["merge-gate-azure.mjs", /request\("PATCH", `\$\{pull\}\?\$\{version\}`, \{ status: "completed", lastMergeSourceCommit: \{ commitId: head \}/]]) {
	test(`an exemption is worker/src/${file} by its path, and only start.mjs imports it (issues #834, #1231)`, () => {
		const dir = cleanTree();
		const exempt = join(dir, `worker/src/${file}`);
		writeFileSync(exempt, `${PLANTED.join("\n")}\n`);
		const run = runIn(dir);
		assert.equal(run.status, 0, run.stdout + run.stderr);
		assert.match(run.stdout, /OK: no merge or approval symbols outside worker\/src\/merge-gate-github\.mjs worker\/src\/merge-gate-forgejo\.mjs worker\/src\/merge-gate-gitlab\.mjs worker\/src\/merge-gate-azure\.mjs/);
		for (const elsewhere of [`image/runner/${file}`, `worker/src/lib/${file}`, `.github/scripts/${file}`, `receiver/src/${file}`]) {
			mkdirSync(dirname(join(dir, elsewhere)), { recursive: true });
			writeFileSync(join(dir, elsewhere), "// a second file of that name\n");
			const named = runIn(dir);
			assert.equal(named.status, 1, `${elsewhere} passed`);
			assert.ok(named.stdout.includes(`only worker/src/${file} is exempt`), named.stdout);
			rmSync(join(dir, elsewhere));
		}
		assert.equal(runIn(dir).status, 0);
		// On the real tree: the file exists, holds the merge, and start.mjs alone imports it, to hand the gate its one way to merge.
		const gate = readFileSync(join(repo, `worker/src/${file}`), "utf8");
		assert.match(gate, merges);
		const importers = spawnSync("grep", ["-rlE", "--include=*.mjs", `(from|import\\()[[:space:]]*["'][^"']*${file.replace(".", "\\.")}`, "worker/src", "image/runner", "receiver/src", "gateway/src", "admin/src"], { cwd: repo, encoding: "utf8" }).stdout.trim().split("\n").filter(Boolean);
		assert.deepEqual(importers, ["worker/src/start.mjs"], importers.join(", "));
	});
}
