import assert from "node:assert/strict";
import { test } from "node:test";
import { makeProjectDayCap } from "../src/health-day-cap.mjs";
import { parseScopedLimits, scopeDollarKeyPrefix, scopeKeyPrefix } from "../src/scoped-limits.mjs";
import { parseTriggersDocument } from "../src/triggers.mjs";

const AT = Date.UTC(2026, 11, 20, 15);
/** A project's row, what its two counters of today hold, and the deployment's own per-job cap. */
const cap = ({ row, counters = {}, maxCostUsd = "1.00" }) => {
	const asked = [];
	const limits = parseScopedLimits(JSON.stringify({ version: 2, limits: [{ scope: "project:web", ...row }] }), "/limits.json");
	const reached = makeProjectDayCap({ redis: { get: async (key) => { asked.push(key); return counters[key] ?? null; } }, limits: () => limits, maxCostUsd: () => maxCostUsd, now: () => AT });
	return { reached, asked };
};
const JOBS = `${scopeKeyPrefix("project:web")}:2026-12-20`;
const DOLLARS = `${scopeDollarKeyPrefix("project:web")}:2026-12-20`;

test("a project that has spent its day refuses, and so does one with less left than the job holds", async () => {
	for (const [spent, expected] of [["10000000", true], ["9500000", true], ["9000000", false], [undefined, false]]) {
		const { reached, asked } = cap({ row: { dayUsd: "10" }, counters: { [DOLLARS]: spent } });
		assert.equal(await reached("web", {}), expected, `${spent} of 10 dollars, and a job of 1`);
		assert.deepEqual(asked, [DOLLARS], "the counter the job's pickup holds in");
	}
	const { reached } = cap({ row: { dayUsd: "10" }, counters: { [DOLLARS]: "9500000" } });
	assert.deepEqual([await reached("web", { maxCostUsd: "0.50" }), await reached("web", { maxCostUsd: "0.51" }), await reached("web", { maxCostUsd: "0" })], [false, true, false], "by the trigger's own cap where it is lower");
	assert.equal(await cap({ row: { dayUsd: "10" }, counters: { [DOLLARS]: "10000000" }, maxCostUsd: null }).reached("web", {}), true);
});

test("a day of jobs refuses as before, beside a dollar cap or without one, and another window or project does not", async () => {
	assert.equal(await cap({ row: { day: 5 }, counters: { [JOBS]: "5" } }).reached("web", {}), true);
	assert.equal(await cap({ row: { day: 5 }, counters: { [JOBS]: "4" } }).reached("web", {}), false);
	assert.equal(await cap({ row: { day: 5, dayUsd: "10" }, counters: { [JOBS]: "1", [DOLLARS]: "10000000" } }).reached("web", {}), true);
	assert.equal(await cap({ row: { weekUsd: "10" }, counters: { [DOLLARS]: "10000000" } }).reached("web", {}), false);
	const other = cap({ row: { day: 1, dayUsd: "1" }, counters: { [DOLLARS]: "10000000" } });
	assert.deepEqual([await other.reached("api", {}), other.asked], [false, []]);
});

test("the trigger's own cap is on the parsed entry the record hands over", () => {
	const doc = parseTriggersDocument(JSON.stringify({ version: 24, triggers: [{ on: { type: "label", any: ["pi-fix"] }, run: { kind: "github", flow: "fix", maxCostUsd: "0.50", healthRepair: { project: "web" } } }] }), "/t.json");
	assert.equal(doc.triggers[0].run.maxCostUsd, "0.50");
});
