import assert from "node:assert/strict";
import { test } from "node:test";
import { REACH_WORDS, reachOf } from "../src/protected-reach.mjs";
import { WORKFLOW } from "./helpers/protected-site.mjs";

const WF = ".github/workflows/test.yml";
const reach = (afterText, { beforeText = WORKFLOW, path = WF } = {}) => reachOf({ path, beforeText, afterText, before: beforeText === null ? null : {}, after: afterText === null ? null : {}, ...(beforeText === null ? { beforeText: "" } : {}), ...(afterText === null ? { afterText: "" } : {}) });
const words = (r) => r.items.map((i) => [i.w, i.level, i.name].filter((x) => x !== undefined).join(" "));
const step = (text) => `${WORKFLOW}${text}`;

test("a permission, a secret, an action, an image and a trigger the workflow did not have are each named", () => {
	const cases = [
		[WORKFLOW.replace("contents: read", "contents: read\n  pull-requests: write"), ["permission write pull-requests"]],
		[WORKFLOW.replace("contents: read", "contents: write"), ["permission write contents"]],
		[WORKFLOW.replace("permissions:\n  contents: read\n", "permissions: write-all\n"), ["permission write *"]],
		[WORKFLOW.replace("permissions:\n  contents: read\n", ""), ["permission-default"]],
		[WORKFLOW.replace("    runs-on: ubuntu-24.04\n", "    runs-on: ubuntu-24.04\n    permissions:\n      id-token: write\n"), ["permission write id-token"]],
		[step("      - uses: acme-tools/setup@v3\n"), ["action acme-tools/setup@v3"]],
		[step(`      - uses: acme-tools/setup@${"a".repeat(40)}\n`), [`action-pinned acme-tools/setup@${"a".repeat(40)}`]],
		[step("      - uses: ./tools/setup\n"), ["action-local ./tools/setup"]],
		[step("      - uses: docker://postgres:17.2\n"), ["image postgres:17.2"]],
		[WORKFLOW.replace("    steps:", "    services:\n      db:\n        image: postgres:17.2\n    steps:"), ["image postgres:17.2"]],
		[WORKFLOW.replace("    steps:", "    container: node:22\n    steps:"), ["image node:22"]],
		[WORKFLOW.replace("on: pull_request", "on: [pull_request, pull_request_target]"), ["trigger pull_request_target"]],
		[WORKFLOW.replace("ubuntu-24.04", "[self-hosted, big]"), ["runner self-hosted", "runner big"]],
		[WORKFLOW.replace("    steps:", "    environment: production\n    steps:"), ["environment production"]],
		[step("      - run: npm run lint\n"), ["command"]],
	];
	for (const [text, want] of cases) {
		const got = reach(text);
		assert.equal(got.checked, true, text);
		assert.deepEqual(words(got), want, text);
		for (const item of got.items) assert.ok(REACH_WORDS.includes(item.w), item.w);
	}
	assert.deepEqual(reach(`${WORKFLOW}\n# a note\n`), { path: WF, checked: true, items: [] }, "nothing new, and it says it looked");
});

test("a secret is found however it is written, and one whose name is made as it runs is said to be unknown", () => {
	const run = (text) => words(reach(step(`      - run: echo\n        env:\n          X: \${{ ${text} }}\n`))).filter((w) => w.startsWith("secret"));
	assert.deepEqual(run("secrets.DEPLOY_KEY"), ["secret DEPLOY_KEY"]);
	assert.deepEqual(run("secrets['deploy_key']"), ["secret DEPLOY_KEY"]);
	assert.deepEqual(run("SECRETS.Deploy_Key"), ["secret DEPLOY_KEY"]);
	assert.deepEqual(run("toJSON(secrets)"), ["secrets-all"]);
	assert.deepEqual(run("join(secrets.*, ',')"), ["secrets-all"]);
	assert.deepEqual(run("secrets[format('{0}_KEY', 'DEPLOY')]"), ["secret-unknown"]);
	for (const whole of ["github.token", "github['token']", "toJSON(github)", "toJSON( github )", "github[format('{0}', 'token')]", "github[env.WHAT]", "join(github.*, ',')", "format('{0}', github)"]) assert.deepEqual(run(whole), whole.startsWith("format") ? [] : ["secret GITHUB_TOKEN"], whole);
	for (const part of ["github.sha", "github['sha']", "github.event.number"]) assert.deepEqual(run(part), [], part);
	const uses = step("      - run: a\n        env:\n          X: ${{ secrets.A }}\n");
	assert.deepEqual(words(reach(`${uses}      - run: b\n        env:\n          X: \${{ secrets.A }}\n`, { beforeText: uses })), ["secret-more A", "command"], "one it had, in one more place");
	assert.ok(words(reach(`${WORKFLOW}  call:\n    uses: ./.github/workflows/x.yml\n    secrets: inherit\n`)).includes("secrets-all"));
});

test("a new job gets no more than is said, and a job with no word on its rights says so", () => {
	const job = "  more:\n    runs-on: ubuntu-24.04\n    steps:\n      - run: npm test\n";
	assert.deepEqual(words(reach(WORKFLOW + job)), [], "the file's own limit holds for it");
	const open = WORKFLOW.replace("permissions:\n  contents: read\n", "");
	assert.deepEqual(words(reach(open + job, { beforeText: open })), ["permission-default"]);
	assert.deepEqual(words(reach(open, { beforeText: null })).slice(0, 1), ["permission-default"], "a new file");
	assert.ok(words(reach(WORKFLOW, { beforeText: null })).includes("permission read contents"));
});

test("what it cannot read is not checked, never nothing new", () => {
	for (const text of ["on: [push\n", `${WORKFLOW}on: push\n`, `${WORKFLOW}---\non: push\n`, "- a\n", WORKFLOW.replace("      - run: npm test\n", "      - &x\n        run: npm test\n      - *x\n")]) assert.deepEqual(reach(text), { path: WF, checked: false, items: [] }, text);
	assert.equal(reach("a: 1\n", { path: ".github/dependabot.yml", beforeText: null }).checked, false);
	assert.equal(reach("x\n", { path: ".husky/pre-commit", beforeText: null }).checked, false);
});

test("review rules, what every later job reads, a file taken away and other letters", () => {
	assert.deepEqual(words(reach("web/ @a\napi/ @c\n", { path: ".github/CODEOWNERS", beforeText: "web/ @a\napi/ @b\n" })), ["review-rule api/"]);
	assert.deepEqual(words(reach("two\n", { path: "AGENTS.md", beforeText: "one\n" })), ["reads-this"]);
	assert.deepEqual(words(reach("two\n", { path: "web/.pi/SYSTEM.md", beforeText: "one\n" })), ["reads-this"]);
	assert.deepEqual(words(reach(null)), ["removed"]);
	// A Cyrillic letter in an action's name reads as the action everybody knows.
	assert.deepEqual(words(reach(step("      - uses: \u0430ctions/checkout@v5\n"))), ["action ?ctions/checkout@v5", "other-letters"]);
	const many = reach(step(Array.from({ length: 30 }, (_, i) => `      - uses: a/b${i}@v1\n`).join("")));
	assert.deepEqual([many.items.length, many.more], [20, 10]);
});
