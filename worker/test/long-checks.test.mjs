import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { parse } from "yaml";
import { RELEASE_VERSIONED, longChecksWanted, main, readPullRequest } from "../../.github/scripts/long-checks.mjs";
import { BRANCH, PI_PIN_SITES } from "../../.github/scripts/pi-bump.mjs";

// The long checks (about two runner hours) run on a release, the pi bump, a CI change, the weekly run and a manual
// run; every other pull request and every merge skips them (owner, 2026-12-09). A required job skipped by its `if:`
// reports as passed, so every doubt answers "run".

const BASE = "a".repeat(40);
const same = (list) => ({ before: [...list], now: [...list] });
const VERSIONS = same(RELEASE_VERSIONED.map(() => "5.6.1"));
const PINS = same(PI_PIN_SITES.map(() => "1.8.0"));
const pr = (over = {}) => ({ event: "pull_request", headRef: "fix/x", changed: ["worker/src/a.mjs", "docs/a.md"], versions: VERSIONS, pins: PINS, ...over });

test("an ordinary pull request and a merge skip the long checks; the schedule and a manual run take them", () => {
	assert.equal(longChecksWanted(pr()).run, false);
	assert.match(longChecksWanted(pr()).why, /^not a release: the long checks run on the release pull request/);
	assert.equal(longChecksWanted({ event: "push" }).run, false);
	assert.equal(longChecksWanted({ event: "schedule" }).run, true);
	assert.equal(longChecksWanted({ event: "workflow_dispatch" }).run, true);
	assert.equal(longChecksWanted({ event: "pull_request_target" }).run, true, "an event it does not know runs everything");
	assert.equal(longChecksWanted({ event: "" }).run, true);
});

test("a release runs them: the root version or any published workspace's version moves", () => {
	for (const [i, path] of RELEASE_VERSIONED.entries()) {
		const now = [...VERSIONS.now];
		now[i] = "5.6.2";
		assert.deepEqual(longChecksWanted(pr({ versions: { before: VERSIONS.before, now } })), { run: true, why: `a release: ${path} moves from 5.6.1 to 5.6.2` }, path);
	}
	const gone = [...VERSIONS.now];
	gone[0] = null;
	assert.equal(longChecksWanted(pr({ versions: { before: VERSIONS.before, now: gone } })).run, true, "a version that cannot be read counts as moved");
});

test("the pi bump runs them, by its branch or by any pin it moves", () => {
	assert.deepEqual(longChecksWanted(pr({ headRef: BRANCH })), { run: true, why: "the pi bump's pull request" });
	for (const [i, site] of PI_PIN_SITES.entries()) {
		const now = [...PINS.now];
		now[i] = "1.9.0";
		assert.deepEqual(longChecksWanted(pr({ pins: { before: PINS.before, now } })), { run: true, why: `the pull request moves a pi pin in ${site.path}` }, site.path);
	}
	assert.equal(longChecksWanted(pr({ changed: ["README.md", "docs/console.md"] })).run, false, "a file that holds a pin is not a moved pin");
});

test("a change to CI runs them, so a broken check shows on its own pull request", () => {
	for (const path of [".github/workflows/pi-upgrade-check.yml", ".github/scripts/console-width-check.mjs", ".github/chrome-for-testing.json"]) {
		assert.deepEqual(longChecksWanted(pr({ changed: ["docs/a.md", path] })), { run: true, why: `the pull request changes CI (${path})` }, path);
	}
	assert.equal(longChecksWanted(pr({ changed: ["docs/github.md", "worker/src/.github-x.mjs"] })).run, false);
});

// A fake git over two trees: the base's files and the merge commit's.
function repo(baseFiles, headFiles, { failFetch = false } = {}) {
	const calls = [];
	const run = (cmd, args) => {
		calls.push([cmd, ...args].join(" "));
		if (args[0] === "fetch") {
			if (failFetch) throw new Error("fatal: could not read from remote");
			return "";
		}
		if (args[0] === "diff") return `${[...new Set([...Object.keys(baseFiles), ...Object.keys(headFiles)])].filter((p) => baseFiles[p] !== headFiles[p]).join("\n")}\n`;
		if (args[0] === "show") {
			const path = args[1].slice(BASE.length + 1);
			if (!(path in baseFiles)) throw new Error(`fatal: path '${path}' does not exist`);
			return baseFiles[path];
		}
		throw new Error(`unexpected ${cmd} ${args.join(" ")}`);
	};
	const readFile = (path) => {
		if (!(path in headFiles)) throw new Error(`ENOENT ${path}`);
		return headFiles[path];
	};
	return { run, readFile, calls };
}

const real = (path) => readFileSync(new URL(`../../${path}`, import.meta.url), "utf8");
const TREE = Object.fromEntries([...new Set([...RELEASE_VERSIONED, ...PI_PIN_SITES.map((s) => s.path)])].map((p) => [p, real(p)]));
const bumpVersion = (text, to) => text.replace(/("version": ")[^"]+(")/, `$1${to}$2`);

test("readPullRequest reads the real pin sites and versions at the base and the merge commit", () => {
	const ordinary = repo(TREE, { ...TREE, "worker/src/a.mjs": "x" });
	const read = readPullRequest({ base: BASE, ...ordinary });
	assert.deepEqual(read.changed, ["worker/src/a.mjs"]);
	assert.ok(read.versions.now.every((v) => typeof v === "string"), "every versioned package.json has a version");
	assert.ok(read.pins.now.every((v) => typeof v === "string"), "every pin site holds a pin today (the table matches the files)");
	assert.equal(longChecksWanted({ event: "pull_request", ...read }).run, false);
	assert.ok(ordinary.calls[0].startsWith(`git fetch --no-tags --depth=1 origin ${BASE}`));

	const release = repo(TREE, { ...TREE, "package.json": bumpVersion(TREE["package.json"], "99.0.0") });
	assert.match(longChecksWanted({ event: "pull_request", ...readPullRequest({ base: BASE, ...release }) }).why, /^a release: package\.json moves from \S+ to 99\.0\.0$/);

	const runner = "image/runner/package.json";
	const bump = repo(TREE, { ...TREE, [runner]: TREE[runner].replace(/("@earendil-works\/pi-coding-agent": ")[^"]+(")/, "$19.9.9$2") });
	assert.equal(longChecksWanted({ event: "pull_request", headRef: "someone/manual-bump", ...readPullRequest({ base: BASE, ...bump }) }).why, `the pull request moves a pi pin in ${runner}`);

	const readme = repo(TREE, { ...TREE, "README.md": `${TREE["README.md"]}\nA new paragraph.\n` });
	assert.equal(longChecksWanted({ event: "pull_request", ...readPullRequest({ base: BASE, ...readme }) }).run, false, "editing a file that holds a pin, not the pin");
});

test("main: anything it cannot read answers long=true, and every answer is written once", () => {
	const outputs = [];
	const summaries = [];
	const env = (over) => ({ GITHUB_EVENT_NAME: "pull_request", GITHUB_HEAD_REF: "fix/x", BASE_SHA: BASE, ...over });
	const io = { writeOutput: (l) => outputs.push(l), writeSummary: (t) => summaries.push(t), log: () => {} };

	const broken = repo(TREE, TREE, { failFetch: true });
	assert.equal(main({ env: env({}), run: broken.run, readFile: broken.readFile, ...io }).run, true);
	assert.match(summaries.at(-1), /^\*\*Long checks run:\*\* could not tell whether this run needs them \(fatal: could not read from remote\), so they run\.\n$/);

	assert.equal(main({ env: env({ BASE_SHA: "" }), run: broken.run, readFile: broken.readFile, ...io }).run, true, "no base sha");
	const garbled = repo({ ...TREE, "package.json": "{" }, TREE);
	assert.equal(main({ env: env({}), run: garbled.run, readFile: garbled.readFile, ...io }).run, true, "a package.json it cannot parse");

	const ordinary = repo(TREE, { ...TREE, "worker/src/a.mjs": "x" });
	assert.equal(main({ env: env({}), run: ordinary.run, readFile: ordinary.readFile, ...io }).run, false);
	assert.equal(main({ env: { GITHUB_EVENT_NAME: "push" }, run: () => assert.fail("a push reads nothing"), ...io }).run, false);
	assert.deepEqual(outputs, ["long=true", "long=true", "long=true", "long=false", "long=false"]);
});

// The wiring: each long job waits for its workflow's scope job and runs unless that job said "false", so a failed
// scope job runs them. A long job that is skipped reports as passed, which is why nothing else may skip it.
const workflow = (name) => readFileSync(new URL(`../../.github/workflows/${name}`, import.meta.url), "utf8");
const IF = "    if: ${{ !cancelled() && needs.scope.outputs.long != 'false' }}";

function jobBlock(text, id) {
	const lines = text.split("\n");
	const start = lines.indexOf(`  ${id}:`);
	assert.ok(start >= 0, `job ${id}`);
	const end = lines.findIndex((line, i) => i > start && /^ {2}[a-z0-9_-]+:$/.test(line));
	return lines.slice(start, end < 0 ? undefined : end);
}

test("every long job waits for its scope job and is skipped only on its word", () => {
	const LONG = [
		// Issues #1589 and #1768: the three jobs of the required check "pinned assumptions still hold", which the test below holds together.
		["pi-upgrade-check.yml", "contract-tests", "the suite passes and reports every test"],
		["pi-upgrade-check.yml", "console-browsers", "the console holds in a real browser"],
		["pi-upgrade-check.yml", "console-width", "the console fits at every width"],
		["pi-upgrade-check.yml", "image", "the job image holds its contract"],
		["podman-conformance.yml", "conformance", "the rootless podman venue holds its declarations"],
		["openshell-conformance.yml", "conformance", "the openshell venue holds its declarations"],
		// Issue #1322: the crash drill, a long check that is not required (owner, 2026-12-09).
		["crash-drill.yml", "drill", "durable runs come back once after a crash"],
	];
	for (const [file, id, name] of LONG) {
		const text = workflow(file);
		const job = jobBlock(text, id);
		assert.equal(job[1], `    name: ${name}`, `${file} ${id}: the job whose name is the check`);
		assert.ok(job.includes("    needs: scope"), `${file} ${id} needs scope`);
		assert.deepEqual(job.filter((line) => /^ {4}if:/.test(line)), [IF], `${file} ${id}: exactly the scope's if`);
		const scope = jobBlock(text, "scope");
		assert.ok(scope.includes("      long: ${{ steps.scope.outputs.long }}"), `${file}: scope hands on long`);
		assert.ok(scope.some((line) => line.trim() === "run: node .github/scripts/long-checks.mjs"), `${file}: scope runs the script`);
		assert.ok(scope.some((line) => line.trim() === "BASE_SHA: ${{ github.event.pull_request.base.sha }}"), `${file}: scope gets the base`);
		assert.match(text, /^ {2}pull_request:\n/m, `${file}: still reports on every pull request, unfiltered`);
		assert.doesNotMatch(text.slice(text.indexOf("  pull_request:")), /^ {4}paths(-ignore)?:/m, `${file}: no path filter on pull_request`);
	}
	for (const file of ["podman-conformance.yml", "openshell-conformance.yml", "crash-drill.yml"]) assert.doesNotMatch(workflow(file), /^ {2}push:/m, `${file}: a merge runs nothing here`);
	// The drill also runs weekly and by hand, which long-checks.mjs answers "run" for.
	assert.match(workflow("crash-drill.yml"), /^ {2}schedule:\n {4}# [^\n]*\n {4}- cron: "[0-9 *]+"\n/m);
	assert.match(workflow("crash-drill.yml"), /^ {2}workflow_dispatch:\n/m);
});

test("the required check over the suite, the browsers and the widths passes only where all three passed, and never by being skipped (issues #1589, #1768)", () => {
	const { jobs } = parse(workflow("pi-upgrade-check.yml"));
	const gate = jobs["pinned-assumptions"];
	assert.equal(gate.name, "pinned assumptions still hold (offline, no API key)", "the name branch protection requires");
	assert.deepEqual(Object.entries(jobs).filter(([, job]) => job.name === gate.name).map(([id]) => id), ["pinned-assumptions"], "no second job reports under it: a green one could hide a red one");
	assert.deepEqual(gate.needs, ["scope", "contract-tests", "console-browsers", "console-width"]);
	// GitHub skips a job whose needs did not pass unless its `if:` calls a status function, and skipped reads as passed.
	assert.equal(gate.if, "${{ always() && needs.scope.outputs.long != 'false' }}", "it runs after a red, a cancelled and a skipped one too");
	assert.deepEqual(Object.keys(gate).sort(), ["if", "name", "needs", "runs-on", "steps", "timeout-minutes"], "no continue-on-error, no matrix, nothing else");
	assert.equal(gate.steps.length, 1);
	const [step] = gate.steps;
	assert.deepEqual(Object.keys(step).sort(), ["env", "name", "run"]);
	assert.deepEqual(step.env, { SUITE: "${{ needs.contract-tests.result }}", BROWSERS: "${{ needs.console-browsers.result }}", WIDTHS: "${{ needs.console-width.result }}" });
	// Run as GitHub runs it, over every mix of results a job can have, and none at all.
	const results = ["success", "failure", "cancelled", "skipped", ""];
	for (const SUITE of results) {
		for (const BROWSERS of results) {
			for (const WIDTHS of results) {
				const r = spawnSync("bash", ["--noprofile", "--norc", "-eo", "pipefail", "-c", step.run], { encoding: "utf8", env: { PATH: "/usr/bin:/bin", SUITE, BROWSERS, WIDTHS } });
				assert.equal(r.status === 0, [SUITE, BROWSERS, WIDTHS].every((x) => x === "success"), `suite ${SUITE || "none"}, browsers ${BROWSERS || "none"}, widths ${WIDTHS || "none"}: exit ${r.status}`);
			}
		}
	}
	// None of them can go green over a red step of its own.
	for (const id of ["contract-tests", "console-browsers", "console-width"]) {
		assert.equal(jobs[id]["continue-on-error"], undefined, id);
		for (const s of jobs[id].steps) assert.equal(s["continue-on-error"], undefined, `${id}: ${s.name ?? s.run ?? s.uses}`);
	}
	// The width check's parts: 1 to however many there are, each told out of how many by GitHub's own count, so a part taken out of
	// the list leaves the others making all the runs, and none can be left unmeasured in silence.
	const widths = jobs["console-width"];
	assert.deepEqual(Object.keys(widths.strategy).sort(), ["fail-fast", "matrix"]);
	assert.equal(widths.strategy["fail-fast"], false, "one part's failure does not hide the other's");
	assert.deepEqual(Object.keys(widths.strategy.matrix), ["part"], "no include or exclude that changes the list");
	assert.deepEqual(widths.strategy.matrix.part, widths.strategy.matrix.part.map((_, i) => i + 1));
	assert.equal(widths.strategy.matrix.part.length, 2);
	const run = widths.steps.map((s) => s.run ?? "").filter((r) => r.includes("console-width-check.mjs --require"));
	assert.equal(run.length, 1);
	assert.match(run[0], / --part \$\{\{ matrix\.part \}\}\/\$\{\{ strategy\.job-total \}\}$/);
});

test("the native opener smoke runs on a pull request only when the opener's own files change, the same list as a push", () => {
	const text = workflow("opener-native.yml");
	const list = (trigger) => {
		const lines = text.split("\n");
		const at = lines.indexOf(`  ${trigger}:`);
		assert.ok(at >= 0, trigger);
		const paths = lines.indexOf("    paths:", at);
		const out = [];
		for (let i = paths + 1; i < lines.length && /^ {6}- /.test(lines[i]); i++) out.push(lines[i].trim());
		return out;
	};
	assert.ok(list("pull_request").length > 0, "a path filter on pull_request");
	assert.deepEqual(list("pull_request"), list("push"));
});
