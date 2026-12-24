/**
 * Assert that `node --test` reports every test a file actually declares (issue #266).
 *
 *   npm run test:counted                                       the suite, with its counts written to $TEST_COUNTS
 *   node .github/scripts/test-count-check.mjs "$TEST_COUNTS"   this check, over them
 *
 * THE FAILURE THIS EXISTS FOR IS SILENT. `node --test` runs each file in a CHILD PROCESS that serialises
 * its own results over `process.stdout`. Anything that writes to that stream out of band -- most sharply, a
 * test helper that replaces `process.stdout.write` and holds the replacement across an `await` -- destroys
 * whatever result frames flush inside that window. The parent then renumbers what it did receive, so the
 * output is a clean contiguous `1..N` with `fail 0`, `skipped 0`, `cancelled 0` and exit code 0. Three
 * tests in `worker/test/start-wiring.test.mjs` were invisible this way, and the suite reported success.
 *
 * WHY THIS COMPARES TWO COUNTS RATHER THAN COUNTING SOURCE. The obvious guard is to grep `^test(` and
 * compare, and it is wrong twice over: `image/runner/test/sources-parse.test.mjs` and
 * `worker/test/env-file.test.mjs` generate their cases in `for` loops (24 and 37 real tests from 1 and 9
 * literal declarations), so a grep guard needs an allowlist, and an allowlist is a thing that erodes.
 * The two counts are what the file's own process says it RAN and what ARRIVED of it, both read from the suite's one run
 * by `test-count-reporter.mjs`: exact for every file, loops included, and true for any future cause of lost frames.
 *
 * ONE RUN, NOT THREE (issue #1589). Until then this ran every file twice more, once under `--test` and once without, and
 * took up to 62 of the job's 120 minutes. The child's own total is the number the run without `--test` printed, from the
 * same counter. A Node that counted it in the parent instead would make the two always agree and this check blind, so a
 * CONTROL runs first: a small file that loses results on purpose must be found short, and one that loses none
 * must not.
 *
 * NOTHING MISSING PASSES. A file with no count (its total was lost too, or it declares no test), a run with no end line, no
 * count file at all, or an end line that does not agree with the lines above it each fail, by name.
 *
 * A mismatch is a REPORTING failure, not a test failure: the tests themselves ran. What is lost is which
 * ones, which is precisely what makes a red build unreadable.
 */

import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, relative, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const REPO = fileURLToPath(new URL("../../", import.meta.url));
export const REPORTER = fileURLToPath(new URL("./test-count-reporter.mjs", import.meta.url));
export const DIRS = Object.freeze(["image/runner/test", "worker/test", "receiver/test", "admin/test", "gateway/test"]);

/** Every test file the suite's globs name, repo-relative. A workspace that is not present is not a failure. */
export function testFiles(root = REPO) {
	return DIRS.flatMap((dir) => {
		let names = [];
		try {
			names = readdirSync(join(root, dir));
		} catch {
			return [];
		}
		return names.filter((name) => name.endsWith(".test.mjs")).map((name) => `${dir}/${name}`);
	}).sort();
}

/** The reporter's lines: `{ counts, end, bad }`, the counts by repo-relative path, `bad` a sentence for a file that is not one. */
export function readCounts(text, root = REPO) {
	const counts = new Map();
	let end = null;
	for (const [i, line] of text.split("\n").entries()) {
		if (line === "") continue;
		let row;
		try {
			row = JSON.parse(line);
		} catch {
			return { counts, end, bad: `line ${i + 1} of the counts is not whole` };
		}
		if (end !== null) return { counts, end, bad: `line ${i + 1} of the counts comes after the end of the run` };
		if (row?.end === true) end = row;
		else if (typeof row?.file === "string" && Number.isSafeInteger(row.ran) && Number.isSafeInteger(row.arrived)) {
			const file = relative(root, row.file).split("\\").join("/");
			if (counts.has(file)) return { counts, end, bad: `${file} is counted twice` };
			counts.set(file, { ran: row.ran, arrived: row.arrived });
		} else return { counts, end, bad: `line ${i + 1} of the counts is not one` };
	}
	return { counts, end, bad: null };
}

/** What is wrong with a run's counts, one sentence each; none when every declared test of every file was reported. */
export function countProblems({ counts, end, bad }, files) {
	if (bad !== null) return [`${bad}, so no count of this run can be trusted`];
	if (end === null) return ["the counts have no end line: the run stopped before it was over, or its counts were cut"];
	const problems = [];
	let arrived = 0;
	for (const [file, count] of counts) {
		arrived += count.arrived;
		if (count.ran !== count.arrived) problems.push(`${file}: it ran ${count.ran} tests and ${count.arrived} results arrived${count.ran > count.arrived ? ` -- ${count.ran - count.arrived} lost` : ", so some are another file's whose own count is missing"}`);
		else if (count.ran === 0) problems.push(`${file}: it reported no test`);
	}
	for (const file of files) if (!counts.has(file)) problems.push(`${file}: no test count reported (it declares no test, or the end of its output was lost)`);
	const known = new Set(files);
	for (const file of counts.keys()) if (!known.has(file)) problems.push(`${file}: counted, and not one of the suite's files; the suite's globs and this check's list differ`);
	if (end.files !== counts.size) problems.push(`the run ended after ${end.files} files and ${counts.size} are counted`);
	if (problems.length === 0 && end.tests !== arrived) problems.push(`the run says ${end.tests} tests in all and its files add up to ${arrived}`);
	return problems;
}

/**
 * The control's files: what each declares, and whether results of it must be lost. Never HOW MANY: a frame already on its way
 * when the write is stolen still arrives, so the number moves with the machine's load. Three tests end inside the stolen
 * window and the last one long after it, so that some are always lost and the file's own total never is.
 */
export const CONTROL = Object.freeze({
	"holds.test.mjs": { ran: 4, loses: false, source: `import test from "node:test";\nfor (let i = 0; i < 4; i++) test("holds " + i, () => {});\n` },
	"steals.test.mjs": {
		ran: 5,
		loses: true,
		source: `import test from "node:test";
const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
test("steals stdout and gives it back later", () => {
	const write = process.stdout.write;
	process.stdout.write = () => true;
	setTimeout(() => { process.stdout.write = write; }, 400);
});
for (let i = 0; i < 3; i++) test("ends while it is stolen " + i, () => wait(20));
test("ends long after", () => wait(900));
`,
	},
});

/** Run the control and say what it did not find: `[]` when this check still sees a lost result. */
export function controlProblems({ node = process.execPath } = {}) {
	const dir = realpathSync(mkdtempSync(join(tmpdir(), "pd-test-count-"))); // the name the runner gives a file: macOS has two for its temp directory
	try {
		for (const [name, { source }] of Object.entries(CONTROL)) writeFileSync(join(dir, name), source);
		const { NODE_OPTIONS, NODE_TEST_CONTEXT, ...env } = process.env;
		const out = join(dir, "counts.jsonl");
		const names = Object.keys(CONTROL);
		const run = spawnSync(node, ["--test", `--test-reporter=${pathToFileURL(REPORTER).href}`, `--test-reporter-destination=${out}`, ...names], { cwd: dir, env, encoding: "utf8", timeout: 60_000 });
		let text = "";
		try {
			text = readFileSync(out, "utf8");
		} catch {
			return [`the control's run wrote no counts (exit ${run.status ?? run.signal}): ${(run.stderr ?? "").trim().slice(-400)}`];
		}
		const { counts } = readCounts(text, dir);
		const problems = [];
		for (const [name, want] of Object.entries(CONTROL)) {
			const got = counts.get(name);
			if (got === undefined) problems.push(`${name} was not counted`);
			else if (got.ran !== want.ran || got.arrived < got.ran !== want.loses) problems.push(`${name} runs ${want.ran} tests and loses ${want.loses ? "some" : "none"} of their results, and was counted as ${got.ran} run and ${got.arrived} arrived`);
		}
		return problems;
	} finally {
		rmSync(dir, { recursive: true, force: true });
	}
}

export function main(argv = process.argv.slice(2), { log = (line) => process.stdout.write(`${line}\n`), fail = (line) => process.stderr.write(`${line}\n`), control = controlProblems, files = testFiles() } = {}) {
	const path = argv[0];
	if (argv.length !== 1 || path === "") {
		fail("test-count-check: name the file the suite's counts were written to: TEST_COUNTS=<file> npm run test:counted, then this with <file>");
		return 2;
	}
	const blind = control();
	if (blind.length > 0) {
		fail(`::error::test-count-check: the control lost results on purpose and this check did not see it, so it proves nothing on this Node (${process.version})`);
		for (const line of blind) fail(`  ${line}`);
		return 1;
	}
	let text;
	try {
		text = readFileSync(resolve(path), "utf8");
	} catch (error) {
		fail(`::error::test-count-check: the suite's counts could not be read (${error?.code ?? "error"}): ${path}`);
		return 1;
	}
	const read = readCounts(text);
	const problems = countProblems(read, files);
	if (problems.length > 0) {
		fail(`::error::test-count-check: ${problems.length} problem(s) with what the suite reported\n`);
		for (const line of problems) fail(`  ${line}`);
		fail(
			"\nThe tests RAN; their result frames never reached the parent. The usual cause is something writing\n" +
				"to the child's stdout out of band -- most often a test helper that reassigns `process.stdout.write`\n" +
				"across an `await`. Inject a writer seam into the code under test instead (issue #266).",
		);
		return 1;
	}
	log(`test-count-check: ${read.counts.size} files, every declared test reported (${read.end.tests} tests); the control's lost results were found`);
	return 0;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) process.exitCode = main();
