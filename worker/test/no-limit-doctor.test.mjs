import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { PassThrough } from "node:stream";
import { test } from "node:test";
import { NO_LIMIT_NAMED_MAX, limitedRunsOf, noLimitChecks } from "../src/no-limit-doctor.mjs";
import { TRIGGERS_FILE_VERSION, parseTriggers } from "../src/triggers.mjs";
import { collectChecks } from "./helpers/doctor.mjs";
import { tempDir } from "./helpers/temp-dir.mjs";

// Issue #1456: the automations of this host that run with a limit lifted: no turn limit, no dollar cap, and those with
// neither and no time limit, which is the one state nothing a person set ends by itself.

const DEPLOYMENT = Object.freeze({ maxTurns: 30, maxCostUsd: null, maxMinutes: null, idleMinutes: 15, stallMinutes: 0, maxTokens: null });
const run = (label, over = {}) => ({ label, cron: false, watch: false, ...over });
const labels = (checks) => checks.map((c) => [c.ok, c.warn === true, c.label]);
const IDLE = "the idle limit (15 minutes), a subscription's window or allowance and Stop";
const AGAIN = ". A schedule's run that stalls, or whose worker is lost, starts again and is paid for again";

test("each line names the automations in it, by the trigger's word or the deployment's, and says what is left to end such a run", () => {
	assert.deepEqual(noLimitChecks({ runs: [], deployment: DEPLOYMENT }), []);
	assert.deepEqual(noLimitChecks({ runs: [run("a")], deployment: { ...DEPLOYMENT, maxCostUsd: "5" } }), [], "both limits stand");
	const turns = (words) => [[true, false, `1 automation on this host runs with no turn limit: a. What ends such a run early: ${words}`]];
	assert.deepEqual(labels(noLimitChecks({ runs: [run("a", { maxTurns: "none" }), run("b")], deployment: { ...DEPLOYMENT, maxCostUsd: "5" } })), turns(`its dollar cap, ${IDLE}`), "under the deployment's cap too");
	assert.deepEqual(labels(noLimitChecks({ runs: [run("a", { maxCostUsd: "2" }), run("b", { maxTurns: 12, maxCostUsd: "2" })], deployment: { ...DEPLOYMENT, maxTurns: "none" } })), turns(`its dollar cap, ${IDLE}`));
	// A trigger's "none" under a deployment cap runs with that cap, so it is in no line of dollars.
	assert.deepEqual(noLimitChecks({ runs: [run("a", { maxCostUsd: "none" })], deployment: { ...DEPLOYMENT, maxCostUsd: "5" } }), []);
	assert.deepEqual(labels(noLimitChecks({ runs: [run("a", { maxCostUsd: "none" }), run("b"), run("c", { maxCostUsd: "2" })], deployment: DEPLOYMENT })), [[true, false, `2 automations on this host run with no dollar cap, neither their own nor the deployment's (PI_MAX_COST_USD): a, b. What ends such a run early: its turn limit, ${IDLE}`]]);
	assert.deepEqual(noLimitChecks({ runs: [run("a")], deployment: { ...DEPLOYMENT, maxCostUsd: "lots" } }), [], "a deployment cap that does not parse is the dollar lines' to say");
});

test("what is left is each run's own, the deployment's under it, and said of those that have it; a schedule's lost run is paid for again on every line", () => {
	const [line] = noLimitChecks({ runs: [run("a", { maxTurns: "none", maxCostUsd: "2", idleTimeoutMinutes: 45 }), run("b", { maxTurns: "none", maxMinutes: 60 }), run("w", { maxTurns: "none", maxCostUsd: "1", watch: true })], deployment: { ...DEPLOYMENT, stallMinutes: 240, maxTokens: 5_000_000 } });
	assert.match(line.label, /: its dollar cap where it has one, the idle limit \(15 to 45 minutes\), the stall limit \(240 minutes\), the time limit \(30 to 60 minutes where one is set\), PI_MAX_TOKENS \(5000000\), a subscription's window or allowance and Stop$/, "a watch rule's 30 minutes among them");
	const cron = run('cron "nightly"', { cron: true, maxTurns: "none", maxCostUsd: "none" });
	for (const deployment of [DEPLOYMENT, { ...DEPLOYMENT, maxCostUsd: "5" }]) for (const check of noLimitChecks({ runs: [cron], deployment })) assert.ok(check.label.endsWith(AGAIN), check.label);
	assert.ok(noLimitChecks({ runs: [run("cron turns", { cron: true, maxTurns: "none", maxCostUsd: "2" })], deployment: DEPLOYMENT })[0].label.endsWith(AGAIN), "turns alone are enough to pay for a run twice");
});

test("with neither and no time limit it warns, and says the worst case where it holds: on an API key only Stop ends a busy run", () => {
	const bare = { maxTurns: "none", maxCostUsd: "none" };
	const [, , warned] = noLimitChecks({ runs: [run("a", bare), run("b", { ...bare, maxMinutes: 60 }), run("c", { maxTurns: "none", maxCostUsd: "2" })], deployment: DEPLOYMENT });
	assert.deepEqual([warned.ok, warned.warn], [false, true]);
	assert.equal(warned.label, `1 automation on this host has no turn limit, no dollar cap and no time limit: a. Only ${IDLE} end such a run early; on an API key, a run that stays busy ends only by Stop`);
	assert.match(warned.fix, /run\.maxTurns.*run\.maxCostUsd.*run\.maxMinutes.*PI_JOB_MAX_MINUTES or PI_MAX_COST_USD/);
	for (const set of [{ stallMinutes: 240 }, { maxTokens: 5_000_000 }]) assert.doesNotMatch(noLimitChecks({ runs: [run("a", bare)], deployment: { ...DEPLOYMENT, ...set } })[2].label, /only by Stop/, JSON.stringify(set));
	assert.equal(noLimitChecks({ runs: [run("a", bare)], deployment: { ...DEPLOYMENT, maxMinutes: 120 } }).some((c) => c.warn), false, "the deployment's ceiling ends it");
	const many = noLimitChecks({ runs: Array.from({ length: NO_LIMIT_NAMED_MAX + 3 }, (_, i) => run(`t${i}`)), deployment: DEPLOYMENT });
	assert.match(many[0].label, /^23 automations .* t19 and 3 more\. What ends/);
});

test("a watch rule that only opens an issue, a spent one-shot and a trigger another host serves are in no line; one that investigates is", () => {
	const watch = (id, run) => ({ on: { type: "watch", id, source: "prod", fingerprint: ["service"], window: "10m", cooldown: "6h", maxPerDay: 4 }, run });
	const file = { version: TRIGGERS_FILE_VERSION, watchSources: { prod: { verify: "hmac-sha256", secretEnv: "WATCH_SECRET" } }, triggers: [
		watch("errors", { kind: "local", mode: "investigate", folder: "/srv/app", flow: "look", task: "t", maxCostUsd: "1", maxTurns: "none" }),
		watch("opens", { kind: "local", mode: "issue", issue: { kind: "github", repo: "acme/web" } }),
		{ on: { type: "issue", action: ["closed"], number: 4, once: true, disarmed: { at: "2026-12-01T00:00:00.000Z" } }, run: { kind: "github", flow: "fix", maxTurns: "none" } },
		{ on: { type: "cron", id: "there", pattern: "0 3 * * *" }, run: { kind: "local", folder: "/srv/there", flow: "fix", task: "t", maxTurns: "none" } },
		{ on: { type: "label", any: ["pi"] }, run: { kind: "github", flow: "fix", maxTurns: "none", maxMinutes: 60 } },
		// Switched off (issue #1359), so it starts no run to name.
		{ off: true, on: { type: "label", any: ["pi:off"] }, run: { kind: "github", flow: "fix", maxTurns: "none", maxCostUsd: "none" } },
	] };
	const got = limitedRunsOf(parseTriggers(JSON.stringify(file), "/t.json"), { servedHere: (t) => t.on.id !== "there", labelOf: (t, i) => `${t.on.type} #${i}` });
	assert.deepEqual(got.map((r) => [r.label, r.cron, r.watch, r.maxTurns, r.maxMinutes]), [["watch #0", false, true, "none", undefined], ["label #4", false, false, "none", 60]]);
});

function missingBinary() {
	const child = new EventEmitter();
	child.stdout = new PassThrough(); child.stderr = new PassThrough(); child.stdin = new PassThrough(); child.kill = () => {};
	queueMicrotask(() => child.emit("error", Object.assign(new Error("not installed"), { code: "ENOENT" })));
	return child;
}

test("doctor reads both limits as the worker resolves them, the settings file over the environment, and fails a PI_MAX_TURNS no worker boots on", async () => {
	const root = tempDir("no-limit-doctor-");
	const triggers = join(root, "triggers.json");
	const folder = join(root, "site");
	mkdirSync(folder);
	writeFileSync(triggers, JSON.stringify({ version: TRIGGERS_FILE_VERSION, triggers: [{ on: { type: "label", any: ["pi:fix"] }, run: { kind: "github", flow: "fix" } }, { on: { type: "cron", id: "nightly", pattern: "0 3 * * *" }, run: { kind: "local", folder, flow: "fix", task: "t", maxTurns: 12, maxCostUsd: "none" } }] }));
	const settings = join(root, "settings.json");
	const read = async (env, overlay = null) => {
		if (overlay !== null) writeFileSync(settings, JSON.stringify(overlay));
		const here = new Set([triggers, folder, ...(overlay !== null ? [settings] : [])]);
		const checks = await collectChecks({ PI_PROVIDER: "openai", PI_MODEL: "gpt-5.5", GITHUB_AUTH_SOURCE: "invalid-forge-value", PI_TRIGGERS_FILE: triggers, PI_SETTINGS_FILE: settings, ...env }, { cwd: root, home: root, out() {}, spawn: missingBinary, fileExists: (p) => here.has(p), probeValkey: async () => false, nodeVersion: "22.19.0", platform: "linux", agentDir: join(root, "agent"), wallClock: () => 1_800_000_000_000, modelCatalog: async () => null });
		return checks.filter((c) => /no turn limit|no dollar cap,|PI_MAX_TURNS/.test(c.label)).map((c) => [c.ok, c.label]);
	};
	const [turns, dollars, bare] = await read({ PI_MAX_TURNS: "none" });
	assert.equal(turns[0], true);
	assert.match(turns[1], /^1 automation on this host runs with no turn limit: label trigger #1\. What ends such a run early: the idle limit \(15 minutes\), /);
	assert.match(dollars[1], /^2 automations on this host run with no dollar cap, .*: label trigger #1, cron "nightly"\. What ends/);
	assert.match(bare[1], /^1 automation on this host has no turn limit, no dollar cap and no time limit: label trigger #1\. /);
	const capped = await read({ PI_MAX_TURNS: "none", PI_MAX_COST_USD: "5" });
	assert.equal(capped.length, 1);
	assert.match(capped[0][1], /: label trigger #1\. What ends such a run early: its dollar cap, the idle limit/);
	assert.deepEqual(await read({ PI_MAX_TURNS: "none", PI_MAX_COST_USD: "5" }, { maxTurns: 40 }), [], "a number in the settings file is over the environment's none");
	assert.deepEqual(await read({ PI_MAX_COST_USD: "5" }, { version: 2, maxTurns: "none" }), capped);
	const [bad] = await read({ PI_MAX_TURNS: "0", PI_MAX_COST_USD: "5" }, {});
	assert.equal(bad[0], false);
	assert.match(bad[1], /^PI_MAX_TURNS is .*0.*, which is neither a positive integer nor none: the worker refuses to boot on it \(exit 2\)/);
});
