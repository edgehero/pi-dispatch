import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { parse } from "yaml";
import { DIRS } from "../../.github/scripts/test-count-check.mjs";
import { tempDir } from "./helpers/temp-dir.mjs";

// Issue #813: release.yml's suite ran with no Valkey and none of the REQUIRE flags, so every integration test skipped
// there, and from 2026-10-17 a test that booted the worker anyway hung the step until Actions' six-hour cap cancelled
// the run. Its test step now runs as the contract job's does (pi-upgrade-check.yml), and this holds the two together:
// a setup dropped or moved on one side alone fails here, not as a release that stops publishing again.

const REPO = resolve(dirname(fileURLToPath(import.meta.url)), "..", "..");
const workflow = (file) => parse(readFileSync(join(REPO, ".github", "workflows", file), "utf8"));
/** The one step of `job` whose name starts with `name`. */
const stepOf = (job, name) => {
	const found = (job?.steps ?? []).filter((step) => typeof step?.name === "string" && step.name.startsWith(name));
	assert.equal(found.length, 1, `one step named "${name}..."`);
	return found[0];
};
const SUITE_ENV = ["VALKEY_TEST_URL", "PI_DISPATCH_REQUIRE_LOADER_TESTS", "PI_DISPATCH_REQUIRE_WORKER_TESTS", "PI_DISPATCH_REQUIRE_RECEIVER_TESTS"];
const suiteEnv = (step) => Object.fromEntries(SUITE_ENV.map((key) => [key, step?.env?.[key]]));

test("release.yml's suite runs with the contract job's Valkey, VALKEY_TEST_URL and REQUIRE flags, inside a 60-minute limit (issue #813)", () => {
	const contract = workflow("pi-upgrade-check.yml").jobs?.["contract-tests"];
	const release = workflow("release.yml").jobs?.release;
	assert.ok(contract && release, "both jobs are where this test reads them");
	const contractSuite = stepOf(contract, "Contract tests");
	const releaseSuite = stepOf(release, "Test everything being shipped");
	assert.equal(releaseSuite.run, "npm test", "the release's step is the one that runs the whole suite");
	// Non-vacuous: the contract job's own step sets all four, so "equal" cannot mean "both unset".
	assert.deepEqual(suiteEnv(contractSuite), { VALKEY_TEST_URL: "redis://127.0.0.1:6379", PI_DISPATCH_REQUIRE_LOADER_TESTS: "1", PI_DISPATCH_REQUIRE_WORKER_TESTS: "1", PI_DISPATCH_REQUIRE_RECEIVER_TESTS: "1" });
	assert.deepEqual(suiteEnv(releaseSuite), suiteEnv(contractSuite), "the release's suite step sets what the contract job's does");
	assert.ok(contract.services?.valkey?.image, "the contract job's Valkey service is where this test reads it");
	assert.deepEqual(release.services?.valkey, contract.services.valkey, "the release job runs the contract job's Valkey service");
	assert.ok(release.services.valkey.ports.includes(`${new URL(releaseSuite.env.VALKEY_TEST_URL).port}:6379`), "VALKEY_TEST_URL names the port the service publishes");
	assert.equal(release["timeout-minutes"], 60, "the release runs one suite and retains its one-hour bound");
	assert.equal(contract["timeout-minutes"], 45, "the suite took 15 to 21 minutes when this was set, and runs once here (issue #1589)");
});

test("the contract job's suite is npm test with the count reporter beside it, and its counts are checked (issues #266 and #1589)", () => {
	const { scripts } = JSON.parse(readFileSync(join(REPO, "package.json"), "utf8"));
	const globs = scripts.test.replace(/^node --test /, "");
	assert.equal(scripts["test:counted"], `node --test --test-reporter=tap --test-reporter-destination=stdout --test-reporter=./.github/scripts/test-count-reporter.mjs --test-reporter-destination="$TEST_COUNTS" ${globs}`, "the same files as npm test, its output as CI always had it");
	assert.deepEqual(globs.match(/"([^"]+)"/g).map((g) => g.slice(1, -1)), DIRS.map((dir) => `${dir}/*.test.mjs`), "the check looks for the files the globs name");
	const job = workflow("pi-upgrade-check.yml").jobs["contract-tests"];
	const suite = stepOf(job, "Contract tests");
	const count = stepOf(job, "Every declared test is actually reported");
	assert.match(suite.run, /^npm run test:counted$/m);
	assert.doesNotMatch(suite.run, /npm test/, "once, not twice");
	assert.equal(count.run, 'node .github/scripts/test-count-check.mjs "$TEST_COUNTS"');
	assert.equal(count.env.TEST_COUNTS, suite.env.TEST_COUNTS, "the file the suite wrote");
	assert.match(suite.run, /^rm -f .*"\$TEST_COUNTS"$/m, "never one an earlier run left");
	assert.equal(count.if, undefined, "a red suite is red already");
	assert.ok(job.steps.indexOf(count) > job.steps.indexOf(suite));
});

test("the suite's run 399 days ahead is in the image job, with the contract job's Valkey, suite env and clock preload (issue #1193)", () => {
	const jobs = workflow("pi-upgrade-check.yml").jobs ?? {};
	const contract = jobs["contract-tests"];
	const image = jobs.image;
	assert.ok(contract && image, "both jobs are where this test reads them");
	assert.ok(!(contract.steps ?? []).some((step) => typeof step?.name === "string" && step.name.startsWith("The suite survives a clock 399 days")), "the contract job no longer runs it: it runs beside the image build instead");
	const shifted = stepOf(image, "The suite survives a clock 399 days from now");
	assert.deepEqual(suiteEnv(shifted), suiteEnv(stepOf(contract, "Contract tests")), "the moved step sets what the contract job's suite does");
	assert.equal(shifted.env.TZ, "UTC", "the clock runs in UTC, as before the move");
	assert.match(shifted.env.NODE_OPTIONS, /shift-clock\.mjs/, "the clock preload is still the step's");
	assert.match(shifted.run, /npm test/, "it runs the whole suite");
	assert.deepEqual(image.services?.valkey, contract.services.valkey, "the image job runs the contract job's Valkey service");
	assert.ok(image.services.valkey.ports.includes(`${new URL(shifted.env.VALKEY_TEST_URL).port}:6379`), "VALKEY_TEST_URL names the port the service publishes");
	const install = (image.steps ?? []).findIndex((step) => typeof step?.run === "string" && step.run.includes("npm ci"));
	assert.ok(install >= 0 && image.steps.indexOf(shifted) > install, "after the image job's own install");
	assert.equal(image["timeout-minutes"], 60, "a slow runner needs 44 minutes, and the image job is bounded well inside Actions' own cap");
});

// Since 2026-12-09 (the owner's decision, to stop spending runners on every merge) a push that ships nothing skips the
// install and the suite. The four gates therefore run first, and the install and the suite wait for any one of them.
test("release.yml asks every gate before the install, and installs and tests whenever any gate says yes", async () => {
	const steps = workflow("release.yml").jobs?.release?.steps ?? [];
	const at = (name) => steps.findIndex((step) => typeof step?.name === "string" && step.name.startsWith(name));
	const gates = ["worker", "receiver", "admin", "gateway"].map((w) => at(`${w}: resolve version + decide publish/release`));
	const ships = at("Does this push publish or release anything?");
	const install = at("Install");
	const suite = at("Test everything being shipped");
	const publishes = ["worker", "receiver", "admin", "gateway"].map((w) => at(`${w}: publish to npm`));
	assert.ok(gates.every((g) => g >= 0) && Math.max(...gates) < ships, "every gate before the decision");
	assert.ok(ships < install && install < suite && suite < Math.min(...publishes), "the decision, then the install and the suite, then the first publish");
	assert.deepEqual(publishes, [...publishes].sort((a, b) => a - b), "publish order is worker, receiver, admin, gateway");
	for (const i of [install, suite]) assert.equal(steps[i].if, "steps.ships.outputs.any == 'true'", steps[i].name);
	for (const w of ["worker", "receiver", "admin", "gateway"]) {
		for (const out of ["publish", "release"]) assert.ok(steps[ships].env.GATES.includes(`\${{ steps.${w}.outputs.${out} }}`), `${w} ${out} is asked`);
	}
	// The decision's shell, run on what the gates can answer.
	const { spawnSync } = await import("node:child_process");
	const { rmSync } = await import("node:fs");
	const dir = tempDir("release-ships-");
	for (const [gates, any] of [["no no no no no no no no", "false"], ["no yes no no no no no no", "true"], ["no no no no no no yes no", "true"], ["yes yes yes yes no no no no", "true"], ["       ", "false"], ["no no no no no no no yesterday", "false"]]) {
		const out = join(dir, "out");
		const result = spawnSync("bash", ["-e", "-c", steps[ships].run], { encoding: "utf8", env: { ...process.env, GATES: gates, GITHUB_OUTPUT: out } });
		assert.equal(result.status, 0, result.stderr);
		assert.equal(readFileSync(out, "utf8"), `any=${any}\n`, gates);
		rmSync(out);
	}
});
