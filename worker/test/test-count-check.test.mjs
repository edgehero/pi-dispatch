import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { readFileSync, readdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";
import { CONTROL, REPORTER, controlProblems, countProblems, main, readCounts, testFiles } from "../../.github/scripts/test-count-check.mjs";
import { tempDir } from "./helpers/temp-dir.mjs";

// Issue #266's check, over the suite's own run since issue #1589: what a file's process says it ran beside what arrived.

const ROOT = "/repo/";
const FILES = ["worker/test/a.test.mjs", "worker/test/b.test.mjs"];
const row = (file, ran, arrived = ran) => JSON.stringify({ file: ROOT + file, ran, arrived });
const end = (files, tests) => JSON.stringify({ end: true, files, tests });
const problems = (...lines) => countProblems(readCounts(`${lines.join("\n")}\n`, ROOT), FILES);

test("whole counts pass, and each way one can be short, missing or cut fails by name", () => {
	assert.deepEqual(problems(row(FILES[0], 3), row(FILES[1], 5), end(2, 8)), []);
	assert.deepEqual(problems(row(FILES[0], 3, 1), row(FILES[1], 5), end(2, 6)), ["worker/test/a.test.mjs: it ran 3 tests and 1 results arrived -- 2 lost"]);
	// A file whose own total was lost too: its results are counted with the next file's, and both are said.
	assert.deepEqual(problems(row(FILES[1], 5, 7), end(1, 7)), [
		"worker/test/b.test.mjs: it ran 5 tests and 7 results arrived, so some are another file's whose own count is missing",
		"worker/test/a.test.mjs: no test count reported (it declares no test, or the end of its output was lost)",
	]);
	assert.deepEqual(problems(row(FILES[0], 0), row(FILES[1], 5), end(2, 5)), ["worker/test/a.test.mjs: it reported no test"]);
	assert.match(problems(row(FILES[0], 3), row(FILES[1], 5))[0], /no end line/);
	assert.match(problems("")[0], /no end line/, "an empty file is a run that never was");
	assert.match(problems(row(FILES[0], 3), row(FILES[1], 5).slice(0, 20))[0], /line 2 of the counts is not whole/);
	assert.match(problems(row(FILES[0], 3), "{}", end(2, 8))[0], /line 2 of the counts is not one/);
	assert.match(problems(row(FILES[0], 3), end(1, 3), row(FILES[1], 5))[0], /after the end of the run/);
	assert.match(problems(row(FILES[0], 3), row(FILES[0], 3), end(2, 6))[0], /counted twice/);
	assert.deepEqual(problems(row(FILES[0], 3), row(FILES[1], 5), row("worker/test/c.test.mjs", 1), end(3, 9)), ["worker/test/c.test.mjs: counted, and not one of the suite's files; the suite's globs and this check's list differ"]);
	assert.match(problems(row(FILES[0], 3), row(FILES[1], 5), end(3, 8))[0], /ended after 3 files and 2 are counted/);
	assert.match(problems(row(FILES[0], 3), row(FILES[1], 5), end(2, 9))[0], /says 9 tests in all and its files add up to 8/);
});

test("the control finds results lost on purpose with this Node, and a reporter that cannot see them fails the check", () => {
	assert.deepEqual(controlProblems(), []);
	const said = [];
	const io = { log: (line) => said.push(line), fail: (line) => said.push(line) };
	assert.equal(main(["/nowhere/counts.jsonl"], { ...io, control: () => ["steals.test.mjs runs 5 tests and loses some of their results, and was counted as 5 run and 5 arrived"] }), 1);
	assert.match(said[0], /did not see it, so it proves nothing on this Node/);
	said.length = 0;
	assert.equal(main(["/nowhere/counts.jsonl"], { ...io, control: () => [] }), 1, "a missing count file is no pass");
	assert.match(said[0], /could not be read \(ENOENT\)/);
	// Over every file of the suite: whole counts pass, and one lost result fails by the file's name.
	const files = testFiles();
	const at = join(tempDir("pd-counts-main-"), "counts.jsonl");
	const repo = fileURLToPath(new URL("../../", import.meta.url));
	const write = (lost) => writeFileSync(at, `${[...files.map((file, i) => JSON.stringify({ file: repo + file, ran: 2, arrived: i === 0 ? 2 - lost : 2 })), end(files.length, files.length * 2 - lost)].join("\n")}\n`);
	write(0);
	said.length = 0;
	assert.equal(main([at], { ...io, control: () => [] }), 0, said.join("\n"));
	assert.match(said.at(-1), new RegExp(`${files.length} files, every declared test reported`));
	write(1);
	said.length = 0;
	assert.equal(main([at], { ...io, control: () => [] }), 1);
	assert.ok(said.some((line) => line.includes(`${files[0]}: it ran 2 tests and 1 results arrived -- 1 lost`)), said.join("\n"));
	assert.equal(main([], io), 2);
	assert.equal(main([""], io), 2, "an unset TEST_COUNTS names no file");
});

test("one real run: helpers, nested tests, skips and describes are counted as the runner counts them, and a lost result turns it red", () => {
	const dir = tempDir("pd-counts-");
	writeFileSync(join(dir, "helper.mjs"), `import test from "node:test";\nexport const shared = (n) => { for (let i = 0; i < n; i++) test("shared " + i, () => {}); };\n`);
	writeFileSync(join(dir, "slow.test.mjs"), `import test, { describe, it } from "node:test";\nimport { shared } from "./helper.mjs";\nshared(3);\ntest("slow", async (t) => { await new Promise((r) => setTimeout(r, 400)); await t.test("sub", () => {}); await t.test("skipped", { skip: true }, () => {}); });\ndescribe("s", () => { it("one", () => {}); it("two", { todo: true }, () => {}); });\n`);
	writeFileSync(join(dir, "quick.test.mjs"), `import { shared } from "./helper.mjs";\nshared(5);\n`);
	const { NODE_OPTIONS, NODE_TEST_CONTEXT, ...env } = process.env;
	const counted = () => {
		const names = readdirSync(dir).filter((name) => name.endsWith(".test.mjs"));
		const r = spawnSync(process.execPath, ["--test", `--test-reporter=${pathToFileURL(REPORTER).href}`, ...names], { cwd: dir, env, encoding: "utf8" });
		// The runner names a file by its real path, and macOS has two names for its temp directory.
		const text = r.stdout.replace(/"file":"[^"]*\/([^/"]+)"/g, `"file":"${ROOT}$1"`);
		return { status: r.status, problems: countProblems(readCounts(text, ROOT), names), text };
	};
	const whole = counted();
	assert.deepEqual(whole.problems, []);
	assert.match(whole.text, /slow\.test\.mjs","ran":8,"arrived":8/);
	assert.match(whole.text, /quick\.test\.mjs","ran":5,"arrived":5/, "a test a helper declares counts for the file that ran it");
	writeFileSync(join(dir, "steals.test.mjs"), CONTROL["steals.test.mjs"].source);
	const lost = counted();
	assert.equal(lost.status, 0, "the suite itself still says that all is well: the failure this check exists for");
	assert.deepEqual(lost.problems.length, 1);
	assert.match(lost.problems[0], /^steals\.test\.mjs: it ran 5 tests and [1-4] results arrived -- [1-4] lost$/);
});

test("the check's list is every test file of the repository's workspaces", () => {
	const files = testFiles();
	assert.ok(files.includes("worker/test/test-count-check.test.mjs"));
	assert.ok(files.length > 1000 && files.every((file) => /^[a-z/]+\/test\/[^/]+\.test\.mjs$/.test(file)));
	assert.deepEqual(testFiles(tempDir("pd-no-tests-")), []);
});

test("the browser checks share one click and one page load, and prove them first (issue #1590)", () => {
	const dir = fileURLToPath(new URL("../../.github/scripts/", import.meta.url));
	const own = readdirSync(dir).filter((name) => /browser\.mjs$/.test(name) && /mousePressed/.test(readFileSync(join(dir, name), "utf8")));
	// A drag (map, roadmap, timeline), a hover that presses (tasks), a press on a place instead of a control (artifact frame) and the gateway's terminal are not a click on a control.
	assert.deepEqual(own, ["console-artifact-frame-browser.mjs", "console-map-browser.mjs", "console-roadmap-drag-browser.mjs", "console-tasks-browser.mjs", "console-timeline-browser.mjs", "sandbox-gateway-browser.mjs"]);
	for (const name of ["answerer", "map", "models", "sandboxes", "setup", "spend", "timeline"]) assert.match(readFileSync(join(dir, `console-${name}-browser.mjs`), "utf8"), /import \{ clickOn(, loadPage)?(, readAgain)?(, sendOn)? \} from "\.\/browser-input\.mjs";/, name);
	const workflow = readFileSync(new URL("../../.github/workflows/pi-upgrade-check.yml", import.meta.url), "utf8");
	const at = (script) => workflow.indexOf(`node .github/scripts/${script} --require`);
	// The map, spend and timeline scripts run inside the width check, so the self-check stands before that one too.
	const users = ["console-width-check.mjs", "console-sandboxes-browser.mjs", "console-answerer-browser.mjs", "console-setup-browser.mjs"].map(at);
	assert.ok(at("browser-input-check.mjs") > 0 && users.every((user) => user > at("browser-input-check.mjs")), "the self-check runs before every check that uses them");
});
