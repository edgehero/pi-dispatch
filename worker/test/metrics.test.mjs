import assert from "node:assert/strict";
import { chmodSync, mkdirSync, readFileSync, readdirSync, statSync, utimesSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { after, test } from "node:test";
import { main } from "../src/cli.mjs";
import { makeRedisClient, parseConnection } from "../src/connection.mjs";
import { deploymentWindowsAt, valkeyEndpointTag } from "../src/dollar-budget.mjs";
import { HOST_SET, hostKey } from "../src/host-registry.mjs";
import { runMetrics } from "../src/metrics-cli.mjs";
import { METRIC_LABEL_LIMITS, METRIC_SOURCES, metricsOf, metricsText } from "../src/metrics.mjs";
import { instantOf, newOutcome } from "../src/outcome-record.mjs";
import { makeOutcomeStore } from "../src/outcome-store.mjs";
import { hostQueueName, makeQueue } from "../src/queue.mjs";
import { RUNS_INDEX, makeRunMirror } from "../src/run-mirror.mjs";
import { spendSummaryOf } from "../src/spend-money.mjs";
import { subscriptionStatusKey } from "../src/subscription-status.mjs";
import { makeTouchStore } from "../src/touch-state.mjs";
import { cliDeploymentEnv } from "../src/service-env.mjs";
import { tempDir } from "./helpers/temp-dir.mjs";

// Issue #1312 (INT-METRICS-FILE). The builder on its own, then the command on a real Valkey with two machines in it.

const NOW = Date.parse("2026-12-24T10:00:00.000Z"); // a Thursday
const H = 3_600_000;
const DAY = 24 * H;
const iso = (ms) => new Date(ms).toISOString();
const row = (provider, model, cost) => ({ provider, model, calls: 1, input: 100, output: 10, cacheRead: 0, cacheWrite: 0, cacheWrite1h: 0, reasoning: 0, cost });
const CAP = { slots: 2, memMiB: 16384, cpuCenti: 800, cpus: 8 };
const run = (id, agoH, usd, over = {}) => ({
	jobId: id, kind: "github", target: "acme/secret-repo#7", flow: "fix", project: "web", host: "ada", provider: "openrouter", model: "m/one",
	queuedAt: iso(NOW - agoH * H - 630_000), startedAt: iso(NOW - agoH * H - 600_000), endedAt: iso(NOW - agoH * H), outcome: "completed", reason: null, exitCode: 0,
	tokens: { input: 100, output: 10, total: 110, cost: usd, metered: true }, usage: { models: [row("openrouter", "m/one", usd)], truncated: 0 }, dollars: { basis: "metered", settledMicros: Math.round(usd * 1e6) },
	size: { memMiB: 4096, cpuCenti: 200, source: "env" }, resources: { cpuUsec: 1000 }, capacity: CAP, touchTrackingVersion: 1, ...over,
});
/** A read of one machine whose files reach back `days`. */
const readOf = (records, { days = 40, mirrorState = "off", mirror = null, hosts = ["ada"], skipped = 0 } = {}) => ({ records, mirrorState, localAbsent: null, coverage: { local: { fromMs: NOW - days * DAY }, mirror, localHosts: hosts, skipped, newerSkipped: 0, source: "local", reason: null } });
const ADA = { name: "ada", staleMs: 4_000, jobs: [], jobsMore: 0 };
/** Every line of a text as `{ name, labels, value }`, read back by hand. */
const linesOf = (text) => text.split("\n").filter((l) => l !== "" && !l.startsWith("#")).map((l) => {
	const m = /^([a-z_]+)(?:\{(.*)\})? (\S+)$/.exec(l);
	assert.ok(m, `not a metric line: ${l}`);
	return { name: m[1].replace(/^pidispatch_/, ""), labels: Object.fromEntries([...(m[2] ?? "").matchAll(/([a-z]+)="((?:[^"\\]|\\.)*)"/g)].map((x) => [x[1], x[2]])), value: Number(m[3]) };
});
const pick = (lines, name, labels = {}) => lines.filter((l) => l.name === name && Object.entries(labels).every(([k, v]) => l.labels[k] === v));
const total = (list) => Math.round(list.reduce((n, l) => n + l.value, 0) * 1e6) / 1e6;
const evidence = (lines) => Object.fromEntries(pick(lines, "evidence_complete").map((l) => [l.labels.source, l.value]));

test("a window whose records are not whole has no line, and its source says so; never a zero", () => {
	const records = [run("a", 1, 0.5)];
	const lines = (over) => linesOf(metricsText(metricsOf({ nowMs: NOW, hosts: [ADA], localHost: "ada", ...over })));
	const good = lines({ read: readOf(records) });
	assert.equal(total(pick(good, "runs", { window: "24h" })), 1);
	assert.deepEqual([evidence(good).history, evidence(good).mirror, evidence(good).spend], [1, 1, 1]);

	// Another machine is there and no mirror holds its runs: this one's count is not the deployment's.
	const alone = lines({ read: readOf(records), hosts: [ADA, { ...ADA, name: "bob" }] });
	for (const name of ["runs", "run_seconds", "queue_wait_seconds", "settled_usd"]) assert.deepEqual(pick(alone, name), [], name);
	assert.deepEqual([evidence(alone).history, evidence(alone).mirror, evidence(alone).spend, evidence(alone).capacity], [1, 0, 0, 0]);

	const unread = lines({ read: readOf(records, { mirrorState: "unreachable (timeout)" }) });
	assert.deepEqual([pick(unread, "runs"), evidence(unread).mirror], [[], 0]);

	// Files that reach back three days: the day is whole, the week is not.
	const young = lines({ read: readOf(records, { days: 3 }) });
	assert.equal(pick(young, "runs", { window: "24h" }).length, 1);
	assert.deepEqual([pick(young, "runs", { window: "7d" }), pick(young, "settled_usd", { window: "week" }).length, pick(young, "settled_usd", { window: "month" }), evidence(young).history], [[], 0, [], 0]);

	// One file that could not be read may be any run.
	assert.deepEqual(pick(lines({ read: readOf(records, { skipped: 1 }) }), "runs"), []);
	// No run at all, read whole: no line, and the evidence says the read was whole.
	assert.deepEqual([pick(lines({ read: readOf([]) }), "runs"), evidence(lines({ read: readOf([]) })).history], [[], 1]);
});

test("a run whose cost is not known leaves the settled sum there, marks spend, and is no zero line", () => {
	const records = [run("a", 1, 0.5), run("b", 2, 0, { model: "m/two", tokens: null, usage: null, dollars: null })];
	const lines = linesOf(metricsText(metricsOf({ nowMs: NOW, hosts: [ADA], localHost: "ada", read: readOf(records) })));
	assert.deepEqual(pick(lines, "settled_usd", { window: "day" }).map((l) => [l.labels.model, l.value]), [["openrouter/m/one", 0.5]]);
	assert.equal(evidence(lines).spend, 0);
});

test("a run whose settled amount is only the least it cost says so in the evidence, beside a sum that is printed", () => {
	const spend = (basis) => {
		const lines = linesOf(metricsText(metricsOf({ nowMs: NOW, hosts: [ADA], localHost: "ada", read: readOf([run("a", 1, 0.5), run("b", 2, 0.25, { dollars: { basis, settledMicros: 250_000 } })]) })));
		return [total(pick(lines, "settled_usd", { window: "day" })), evidence(lines).spend];
	};
	assert.deepEqual(spend("metered"), [0.75, 1], "the control: every run settled whole");
	assert.deepEqual(spend("floor"), [0.75, 0], "one of them cost at least that");
});

test("100 flows, 200 models and 90 projects stay inside the bounds, and nothing is lost in other", () => {
	const records = Array.from({ length: 400 }, (_, i) => run(`r${i}`, 1 + (i % 9), 0.01, { flow: `flow-${i % 100}`, project: `p-${i % 90}`, model: `m${i % 200}`, reason: i % 2 ? `reason-${i % 50}` : null, usage: { models: [row("openrouter", `m${i % 200}`, 0.01)], truncated: 0 } }));
	const made = metricsOf({ nowMs: NOW, hosts: [ADA], localHost: "ada", read: readOf(records) });
	const lines = linesOf(metricsText(made));
	const values = (name, label) => new Set(pick(lines, name).map((l) => l.labels[label]));
	assert.equal(values("runs", "flow").size, METRIC_LABEL_LIMITS.flow + 1);
	assert.equal(values("runs", "project").size, METRIC_LABEL_LIMITS.project + 1);
	assert.equal(values("settled_usd", "model").size, METRIC_LABEL_LIMITS.model + 1);
	assert.equal(values("runs_by_reason", "reason").size, METRIC_LABEL_LIMITS.reason + 1);
	assert.equal(total(pick(lines, "runs", { window: "24h" })), 400);
	assert.equal(total(pick(lines, "settled_usd", { window: "month" })), 4);
	const keys = lines.map((l) => JSON.stringify([l.name, l.labels]));
	assert.equal(new Set(keys).size, keys.length, "no line is there twice");
});

test("a label is a closed word or a name of the deployment's, whatever a record holds", () => {
	const nasty = 'x"} 1\npidispatch_runs 9';
	const records = [run("a", 1, 0.5, { flow: nasty, project: nasty, outcome: nasty, reason: nasty, model: nasty, usage: { models: [row("openrouter", nasty, 0.5)], truncated: 0 } }), run("b", 1, 0.1, { flow: "other", project: null })];
	const text = metricsText(metricsOf({ nowMs: NOW, hosts: [ADA, { ...ADA, name: 'bad"host' }].slice(0, 1), localHost: "ada", read: readOf(records) }));
	assert.ok(!text.includes("9\n") && !text.includes("secret-repo"));
	const flows = new Set(pick(linesOf(text), "runs").map((l) => `${l.labels.outcome}|${l.labels.project}|${l.labels.flow}`));
	assert.deepEqual([...flows].sort(), ["completed|~|other", "other|other|other"]);
});

test("half and ninety-five in a hundred of the run times are the ones a count by hand gives", () => {
	const records = Array.from({ length: 20 }, (_, i) => run(`t${i}`, 1, 0.01, { startedAt: iso(NOW - H - (i + 1) * 10_000) }));
	const lines = linesOf(metricsText(metricsOf({ nowMs: NOW, hosts: [ADA], localHost: "ada", read: readOf(records) })));
	assert.deepEqual(pick(lines, "run_seconds", { window: "24h" }).map((l) => [l.labels.quantile, l.value]), [["0.5", 100], ["0.95", 190]]);
});

test("a touch report or an outcome report that is not whole gives no number, whatever it counted", () => {
	const touch = (over = {}) => ({ state: "ready", coverage: { partial: false, unknownRuns: 0, ...over.coverage }, totals: { pending: 2, waitingHours: 3.5, waitingPartial: false, ...over.totals }, projects: [{ project: "web", runs: 4, touched: 1 }, { project: "idle", runs: 0, touched: 0 }] });
	const outcome = (reasons = [], costUnknown = 0) => ({ state: "ready", totals: { reasons, merged: 3, closedUnmerged: 1, open: 2, costUnknown, costPerMergedMicros: 410_000 } });
	const lines = (t, o) => linesOf(metricsText(metricsOf({ nowMs: NOW, hosts: [ADA], localHost: "ada", read: readOf([]), touch: [{ days: 7, report: t }], outcomes: [{ days: 7, report: o }] })));
	const good = lines(touch(), outcome());
	assert.deepEqual([pick(good, "parked_runs")[0].value, pick(good, "waiting_hours")[0].value, pick(good, "touch_rate").map((l) => [l.labels.project, l.value])], [2, 3.5, [["web", 0.25]]], "a project no run of which ended has no rate");
	assert.deepEqual([total(pick(good, "pull_requests")), pick(good, "cost_per_merged_pr_usd")[0].value, evidence(good).touch, evidence(good).outcomes], [6, 0.41, 1, 1]);
	assert.deepEqual(pick(good, "credit_per_merged_pr_usd"), []);
	const credited = outcome();
	credited.totals.creditPerMergedMicros = 250_000;
	assert.deepEqual(["cost", "credit"].map((what) => pick(lines(touch(), credited), `${what}_per_merged_pr_usd`).map((l) => [l.labels.window, l.labels.state, l.value])), [[["7d", "merged", 0.41]], [["7d", "merged", 0.25]]], "#1606 beside what was billed, not in it");
	for (const bad of [touch({ coverage: { partial: true } }), touch({ coverage: { unknownRuns: 1 } }), { ...touch(), state: "unavailable" }, null]) {
		const got = lines(bad, outcome());
		assert.deepEqual([pick(got, "parked_runs"), pick(got, "waiting_hours"), pick(got, "touch_rate"), evidence(got).touch], [[], [], [], 0]);
	}
	const waitsShort = lines(touch({ totals: { waitingPartial: true, pending: null } }), outcome());
	assert.deepEqual([pick(waitsShort, "parked_runs"), pick(waitsShort, "touch_rate").length, evidence(waitsShort).touch], [[], 1, 0]);
	for (const bad of [outcome(["window-cut"]), { state: "off" }, null]) {
		const got = lines(touch(), bad);
		assert.deepEqual([pick(got, "pull_requests"), pick(got, "cost_per_merged_pr_usd"), evidence(got).outcomes], [[], [], 0]);
	}
	const unpriced = lines(touch(), outcome(["costs-unknown"], 1));
	assert.deepEqual([pick(unpriced, "pull_requests").length, pick(unpriced, "cost_per_merged_pr_usd"), evidence(unpriced).outcomes], [3, [], 0], "how many merged is known; what one cost is not");
});

test("what a subscription carried is its own metric, by model, and never in the settled sum", () => {
	const r = run("s", 1, 0, { notionalProviders: ["openai-codex"], tokens: { input: 1, output: 1, total: 2, cost: 0.7, costNotional: 0.5, metered: true }, usage: { models: [row("openrouter", "m/one", 0.2), row("openai-codex", "big", 0.5)], truncated: 0 }, dollars: { basis: "metered", settledMicros: 200_000 } });
	const lines = linesOf(metricsText(metricsOf({ nowMs: NOW, hosts: [ADA], localHost: "ada", read: readOf([r]) })));
	assert.deepEqual(pick(lines, "settled_usd", { window: "day" }).map((l) => [l.labels.model, l.value]), [["openrouter/m/one", 0.2]]);
	assert.deepEqual(pick(lines, "notional_usd", { window: "day" }).map((l) => [l.labels.model, l.value]), [["openai-codex/big", 0.5]]);
});

// ---- the command, on a real Valkey ----

const base = process.env.VALKEY_TEST_URL;
if (!base && process.env.PI_DISPATCH_REQUIRE_WORKER_TESTS === "1") throw new Error("the metrics tests require VALKEY_TEST_URL");
const opts = { skip: base ? false : "needs VALKEY_TEST_URL", timeout: 60_000 };
// Database 15, beside live-transcript-reader's `run:live:` streams: the machines, runs and money a deployment keeps have fixed names,
// so no other file that writes one of them may be here. What this file wrote goes again, and the database is never emptied whole.
const url = base ? Object.assign(new URL(base), { pathname: "/15" }).href : null;
const redis = url ? makeRedisClient(url) : null;
async function forget() {
	for (const own of ["budget:usd:*", "bull:pi-jobs@bob:*", "host:*", "outcome:*", "runs:*", "touch:*", subscriptionStatusKey("*")]) {
		const keys = await redis.keys(own);
		if (keys.length > 0) await redis.del(...keys);
	}
}
after(async () => {
	if (redis === null) return;
	await forget().catch(() => {});
	redis.disconnect();
});

async function deployment() {
	await forget();
	const dir = tempDir("pi-metrics-");
	const logs = join(dir, "logs");
	mkdirSync(logs);
	const tag = valkeyEndpointTag(url);
	const day = deploymentWindowsAt(NOW).day;
	const reservedIn = { valkey: tag, day: day.bucket };
	const records = [
		run("ada-1", 1, 0.25, { dollars: { basis: "metered", settledMicros: 250_000, reservedIn } }),
		run("ada-2", 30, 1.5, { flow: "triage", project: null }),
		// Reserved yesterday and ended today: the counter holds it in yesterday, and so does Spend.
		run("ada-3", 9.9, 0.75, { dollars: { basis: "metered", settledMicros: 750_000, reservedIn: { valkey: tag, day: deploymentWindowsAt(NOW - DAY).day.bucket } } }),
	];
	const bobs = [run("bob-1", 2, 0.5, { host: "bob", project: "api", dollars: { basis: "metered", settledMicros: 500_000, reservedIn } }), run("bob-2", 50, 0, { host: "bob", outcome: "policy", reason: "over-budget", tokens: null, usage: null, dollars: null, exitCode: null, budgetReserved: false, capacity: null })];
	for (const r of records) { const p = join(logs, `${r.jobId}.json`); writeFileSync(p, JSON.stringify(r)); utimesSync(p, NOW / 1000, NOW / 1000); }
	const old = run("old", 24 * 35, 0.1, { host: "bob" });
	const early = makeRunMirror({ redis, retentionDays: 60, now: () => NOW - 35 * DAY });
	await early.mirror(old, "old");
	const { mirror } = makeRunMirror({ redis, retentionDays: 60, now: () => NOW });
	for (const r of [...records, ...bobs]) await mirror(r, r.jobId);
	for (const name of ["ada", "bob"]) { await redis.sadd(HOST_SET, name); await redis.hset(hostKey(name), { name, beatAt: String(NOW - 5_000), jobs: "[]" }); }
	await redis.set(day.key, "750000");
	await makeTouchStore({ redis, retentionDays: 60, now: () => NOW - 59 * DAY }).initialize();
	await makeOutcomeStore({ redis, retentionDays: 60, now: () => NOW - 59 * DAY }).initialize();
	// ada-1 and bob-1 worked on one pull request, merged at the second one's head; the others changed nothing.
	const store = makeOutcomeStore({ redis, retentionDays: 60, now: () => NOW });
	for (const r of [...records, ...bobs, old]) {
		const endedAt = Date.parse(r.endedAt);
		const pull = r.jobId === "ada-1" || r.jobId === "bob-1";
		const opened = NOW - 2.05 * H;
		const made = {
			...newOutcome({ runId: r.jobId, kind: "github", repo: "acme/secret-repo", branch: "issue", endedAt, head: (r.jobId === "ada-1" ? "a" : "b").repeat(40), requests: 5 }),
			change: pull ? "pushed" : "none", pullRequest: pull ? 7 : null, openedAt: pull ? instantOf(opened) : null, delivery: pull ? (r.jobId === "ada-1" ? "merged" : "moved") : "none",
			...(pull ? { mergedAt: instantOf(NOW - H / 2), mergeSeenAt: instantOf(NOW - H / 2), mergeCommit: "c".repeat(40), mergedBy: "other", firstPass: r.jobId === "ada-1", after: "watching" } : {}),
			looks: [{ step: "look-0", at: instantOf(endedAt), read: true }],
		};
		assert.equal(await store.create(made), true, r.jobId);
	}
	const q = makeQueue(parseConnection(url), { name: hostQueueName("bob") });
	await q.add("run", {}, { jobId: "waiting-1" });
	await q.close();
	writeFileSync(join(dir, ".env"), `VALKEY_URL=${url}\nPI_LOGS_DIR=${logs}\nPI_WORKER_NAME=ada\nPI_LOG_RETENTION_DAYS=60\nPI_MAX_COST_USD=2\nPI_DAILY_COST_USD=10\nPI_GLOBAL_PI_DIR=${dir}\nPI_SETTINGS_FILE=${join(dir, "settings.json")}\n`);
	return { dir, records: [...records, ...bobs], tag, day };
}
async function command(dir, args = [], over = {}) {
	const out = [], err = [];
	// No environment but a PATH, as launchd starts it: everything comes from the folder's .env.
	const code = await runMetrics(args, { env: { PATH: process.env.PATH, HOME: dir }, cwd: dir, write: (c) => out.push(c), errWrite: (c) => err.push(c), now: () => NOW, deploymentEnv: (e, keys) => cliDeploymentEnv(e, keys, { cwd: dir }), pickUrls: ({ flagUrl }) => ({ urls: [flagUrl ?? url] }), ...over });
	return { code, out: out.join(""), err: err.join("") };
}


test("a run on a login counts by its id and its payer, and what its plan's credit paid is in no other line (#1605, #1606)", () => {
	const at = (id, host, why = "default") => ({ host, provider: "anthropic", model: "opus", logins: [{ provider: "anthropic", id, why }] });
	const usage = { models: [row("anthropic", "opus", 2)], truncated: 0 };
	const records = [
		run("paid", 1, 0.5),
		run("plan-1", 1, 2, { ...at("claude-a", "ada"), usage, notionalProviders: ["anthropic"], tokens: { input: 100, output: 10, total: 110, cost: 2, costNotional: 2, metered: true }, dollars: { basis: "metered", settledMicros: 0 } }),
		run("plan-2", 30, 2, { ...at("claude-b", "bob", "automation"), usage, notionalProviders: ["anthropic"], tokens: { input: 100, output: 10, total: 110, cost: 2, costNotional: 2, metered: true }, dollars: { basis: "metered", settledMicros: 0 } }),
		run("credit", 1, 2, { ...at("claude-a", "ada"), usage, dollars: null, planCredit: { login: "claude-a", start: NOW - DAY, end: NOW + DAY, reservedMicros: 3_000_000, settledMicros: 2_000_000, basis: "metered" } }),
	];
	const held = { login: "claude-a", host: "ada", amountMicros: 100e6, spentMicros: 34_100_000, setAsideMicros: 4e6, leftMicros: 61_900_000 };
	const lines = (over = {}) => linesOf(metricsText(metricsOf({ nowMs: NOW, hosts: [ADA], localHost: "ada", read: readOf(records), ...over })));
	const all = lines({ credits: { rows: [held], whole: true } });
	const runs = (list) => pick(list, "login_runs").map((l) => [l.labels.window, l.labels.payer, l.labels.login, l.labels.host, l.value]).sort();
	assert.deepEqual(runs(all), [["24h", "credit", "claude-a", "ada", 1], ["24h", "plan", "claude-a", "ada", 1], ["7d", "credit", "claude-a", "ada", 1], ["7d", "plan", "claude-a", "ada", 1], ["7d", "plan", "claude-b", "bob", 1]]);
	assert.deepEqual(pick(all, "credit_settled_usd", { window: "day" }).map((l) => [l.labels.login, l.labels.host, l.value]), [["claude-a", "ada", 2]]);
	assert.deepEqual([total(pick(all, "settled_usd", { window: "day" })), total(pick(all, "notional_usd", { window: "day" }))], [0.5, 2], "the credit is in neither");
	assert.deepEqual(pick(all, "credit_usd").map((l) => [l.labels.login, l.labels.host, l.labels.part, l.value]), [["claude-a", "ada", "amount", 100], ["claude-a", "ada", "spent", 34.1], ["claude-a", "ada", "set-aside", 4], ["claude-a", "ada", "left", 61.9]]);
	assert.equal(evidence(all).credit, 1);
	// A count nobody can read is no line and never a zero, and its source says so; so does a read that failed.
	const unknown = lines({ credits: { rows: [{ ...held, spentMicros: null, setAsideMicros: null, leftMicros: null }], whole: true } });
	assert.deepEqual([pick(unknown, "credit_usd").map((l) => l.labels.part), evidence(unknown).credit], [["amount"], 0]);
	assert.deepEqual([pick(lines({ credits: null }), "credit_usd"), evidence(lines({ credits: null })).credit], [[], 0]);
	assert.equal(evidence(lines({ credits: { rows: [held], whole: false } })).credit, 0);
	// With no login's credit anywhere the file is what it was.
	const none = linesOf(metricsText(metricsOf({ nowMs: NOW, hosts: [ADA], localHost: "ada", read: readOf([run("paid", 1, 0.5)]), credits: { rows: [], whole: true } })));
	assert.ok(!none.some((l) => /login|credit/.test(l.name) || l.labels.source === "credit"));
});

test("two machines: every number whose evidence is whole is printed, and today's money is Spend's", opts, async () => {
	const { dir, records, tag } = await deployment();
	const { code, out, err } = await command(dir);
	assert.equal(code, 0, err);
	const lines = linesOf(out);
	assert.deepEqual(evidence(lines), Object.fromEntries(METRIC_SOURCES.filter((s) => s !== "credit").map((s) => [s, 1])), out);
	assert.equal(pick(lines, "hosts_online")[0].value, 2);
	assert.deepEqual(pick(lines, "host_beat_age_seconds").map((l) => [l.labels.host, l.value]), [["ada", 5], ["bob", 5]]);
	assert.equal(pick(lines, "queue_jobs", { queue: "pi-jobs@bob", state: "waiting" })[0].value, 1);
	assert.equal(total(pick(lines, "runs", { window: "24h" })), 3);
	assert.equal(total(pick(lines, "runs", { window: "7d" })), 5);
	assert.deepEqual(pick(lines, "runs_by_reason").map((l) => [l.labels.window, l.labels.reason, l.value]), [["7d", "over-budget", 1]]);
	assert.deepEqual(pick(lines, "queue_wait_seconds", { window: "24h" }).map((l) => l.value), [30, 30]);
	assert.deepEqual(pick(lines, "run_seconds", { window: "24h", flow: "fix" }).map((l) => l.value), [600, 600]);
	assert.deepEqual(pick(lines, "cap_usd").map((l) => [l.labels.window, l.value]), [["day", 10]]);

	// Spend's own settled amount for today, from the same records and counter; and the same again by hand.
	const spend = spendSummaryOf({ records, hosts: [], budget: { dollars: { windows: [{ ledger: "deployment", window: "day", capMicros: 10_000_000, counterMicros: 750_000 }] } }, nowMs: NOW, valkeyTag: tag });
	const today = total(pick(lines, "settled_usd", { window: "day" }));
	assert.equal(today, spend.today.settledMicros / 1e6);
	assert.equal(today, 0.25 + 0.5, "the run that reserved yesterday is yesterday's");
	assert.equal(total(pick(lines, "settled_usd", { window: "week" })), 0.25 + 0.5 + 0.75 + 1.5);
	assert.deepEqual(pick(lines, "pull_requests", { window: "7d" }).map((l) => [l.labels.state, l.value]), [["merged", 1], ["closed", 0], ["open", 0]]);
	assert.deepEqual(pick(lines, "cost_per_merged_pr_usd").map((l) => [l.labels.window, l.value]), [["7d", 0.75], ["30d", 0.75]], "both runs on it, 0.25 and 0.50");
	assert.deepEqual(pick(lines, "touch_rate", { window: "7d" }).map((l) => [l.labels.project, l.value]).sort(), [["api", 0], ["web", 0], ["~", 0]]);
	assert.deepEqual([pick(lines, "parked_runs")[0].value, pick(lines, "waiting_hours")[0].value], [0, 0]);
	const names = [...new Set(lines.map((l) => l.name))].sort();
	assert.deepEqual(names, ["cap_usd", "cost_per_merged_pr_usd", "evidence_complete", "host_beat_age_seconds", "hosts_online", "parked_runs", "pull_requests", "queue_jobs", "queue_wait_seconds", "run_seconds", "runs", "runs_by_reason", "settled_usd", "touch_rate", "waiting_hours"]);
	assert.ok(!/secret-repo|ada-1|waiting-1/.test(out));

	// Issue #1606: with a login's credit published, each number of it by the login's id, and nothing a person called it.
	const credit = { usedBy: "marked", renews: "monthly", amount: 100e6, key: "ok", spent: 1e6, reserved: 0, left: 99e6, before: 0, sure: null, start: NOW - DAY, end: NOW + DAY, closed: null, opens: null, counted: null };
	const row_ = { id: "claude-a", provider: "anthropic", ownerHost: "ada", active: true, state: "connected", name: "My own plan", plan: "Claude Max", credit };
	const publish = (row) => redis.set(subscriptionStatusKey("ada"), JSON.stringify({ state: "ready", partial: false, connections: [row] }));
	await publish(row_);
	const said = await command(dir), more = linesOf(said.out);
	assert.deepEqual(pick(more, "credit_usd").map((l) => [l.labels.login, l.labels.part, l.value]), [["claude-a", "amount", 100], ["claude-a", "spent", 1], ["claude-a", "set-aside", 0], ["claude-a", "left", 99]], said.err);
	assert.equal(evidence(more).credit, 1);
	assert.ok(!/My own plan|Claude Max/.test(said.out));
	await publish({ ...row_, credit: { amount: "much" } });
	assert.equal(evidence(linesOf((await command(dir)).out)).credit, 0, "a damaged one is not none");
	await publish({ ...row_, ownerHost: "gone", state: "other-host" });
	const away = linesOf((await command(dir)).out);
	assert.deepEqual([pick(away, "credit_usd"), evidence(away).credit], [[], 0], "its machine is away, so whether it has one is not known");
});

test("a run mirror that does not answer costs the run counts only", opts, async () => {
	const { dir } = await deployment();
	await redis.del(RUNS_INDEX);
	await redis.set(RUNS_INDEX, "not a list");
	const { code, out } = await command(dir);
	assert.equal(code, 0);
	const lines = linesOf(out);
	assert.equal(evidence(lines).mirror, 0);
	for (const name of ["runs", "runs_by_reason", "settled_usd", "run_seconds"]) assert.deepEqual(pick(lines, name), [], name);
	assert.equal(pick(lines, "hosts_online")[0].value, 2);
});

test("--out writes the file whole, and a read that failed leaves the old one", opts, async () => {
	const { dir } = await deployment();
	const file = join(dir, "metrics", "pi-dispatch.prom");
	assert.equal((await command(dir, ["--out", file])).code, 1, "a folder nobody made is not made here");
	mkdirSync(join(dir, "metrics"));
	assert.equal((await command(dir, ["--out", "metrics/pi-dispatch.prom"])).code, 0);
	assert.equal(statSync(file).mode & 0o777, 0o644);
	const old = readFileSync(file, "utf8");
	assert.match(old, /pidispatch_hosts_online 2\n/);
	assert.ok(old.endsWith("\n"));
	assert.deepEqual(readdirSync(join(dir, "metrics")), ["pi-dispatch.prom"]);

	await redis.del(HOST_SET);
	await redis.set(HOST_SET, "not a set");
	const failed = await command(dir, ["--out", file]);
	assert.equal(failed.code, 1);
	assert.match(failed.err, /The old file is left as it was/);
	assert.equal(readFileSync(file, "utf8"), old);
	await redis.del(HOST_SET);
	const slow = await command(dir, ["--out", file], { timeoutMs: 300, makeQueueFn: () => ({ on() {}, getJobCounts: () => new Promise(() => {}), close: async () => {} }) });
	assert.equal(slow.code, 1, "a count nobody read is no zero");
	assert.equal(readFileSync(file, "utf8"), old);
	const denied = await command(dir, ["--out", file], { writeFile: () => { throw Object.assign(new Error("no"), { code: "EACCES" }); } });
	assert.deepEqual([denied.code, /EACCES/.test(denied.err)], [1, true]);
	chmodSync(file, 0o644);
});

test("the command is the CLI's, from the folder's own .env", opts, async () => {
	const { dir } = await deployment();
	const out = [];
	const code = await main(["metrics"], { PATH: process.env.PATH, HOME: dir }, { cwd: dir, write: (c) => out.push(c), writeErr: () => {}, now: () => NOW, valkeyRefusal: async () => null });
	assert.equal(code, 0);
	assert.match(out.join(""), /^# HELP pidispatch_queue_jobs /);
	const err = [];
	assert.equal(await main(["metrics", "--nope"], { PATH: process.env.PATH, HOME: dir }, { cwd: dir, write: () => {}, writeErr: (c) => err.push(c), now: () => NOW }), 1);
	assert.match(err.join(""), /usage: pi-dispatch metrics/);
});
