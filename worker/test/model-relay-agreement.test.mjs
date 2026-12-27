import assert from "node:assert/strict";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { noteRelayAgreement, relayAgreement, relayFolders } from "../src/model-relay-files.mjs";
import { RELAY_AGREEING_RUNS, relayAgrees } from "../src/model-relay-record.mjs";
import { relayForJob } from "../src/model-relay-job.mjs";
import { tempDir } from "./helpers/temp-dir.mjs";

const run = (more = {}) => ({ mode: "count", providers: ["anthropic"], calls: 10, failed: 0, unread: 0, unpriced: 0, costMicros: 100_000, meterCalls: 10, meterMicros: 100_000, unmetered: 0, ...more });

test("two counts of one run agree within a hundredth, each call rounded up here and the run as a whole there", () => {
	assert.equal(relayAgrees(run()), true);
	assert.deepEqual([101_000, 101_001, 99_000, 98_999].map((costMicros) => relayAgrees(run({ costMicros }))), [true, false, true, false]);
	assert.deepEqual([[20, 10], [21, 10], [0, 10]].map(([costMicros, meterMicros]) => relayAgrees(run({ costMicros, meterMicros }))), [true, false, true], "ten calls can be ten micro-dollars apart");
	assert.equal(relayAgrees(run({ calls: 12, failed: 2 })), true, "a call the provider refused is none to compare");
	assert.equal(relayAgrees(run({ meterCalls: 12 })), true, "one it refused is a call to the meter");
	assert.equal(relayAgrees(run({ meterCalls: 9 })), false, "a call of pi's own that the meter did not see is what this is here to find");
});

test("a run that cost nothing on either side says nothing of how the two count", () => {
	assert.equal(relayAgrees(run({ costMicros: 0, meterMicros: 0 })), null);
	assert.equal(relayAgrees(run({ costMicros: 50_000, meterMicros: 0 })), false);
});

test("another program's calls are told apart and compared on neither side, and a run that cannot tell says nothing", () => {
	assert.equal(relayAgrees(run({ calls: 13, outside: 3, outsideMicros: 5_000, costMicros: 105_000 })), true);
	assert.equal(relayAgrees(run({ calls: 13, outside: 2, outsideMicros: 5_000, costMicros: 105_000 })), false);
	for (const none of [null, undefined, { mode: "count", providers: ["anthropic"], lost: true }, run({ meterMicros: undefined }), run({ unread: 1 }), run({ unpriced: 1 }), run({ cut: 1 }), run({ calls: 2, failed: 2 }), run({ calls: 3, outside: 3 })]) assert.equal(relayAgrees(none), null, JSON.stringify(none));
});

test("a machine moves on to enforce once, after fifty runs in a row that agree, and stays there", async () => {
	const cwd = tempDir("pd-relay-agrees-");
	const note = (agrees, at = "2026-12-27T00:00:00.000Z") => noteRelayAgreement(cwd, { agrees, relay: run(), wanted: RELAY_AGREEING_RUNS, at });
	const mode = async (setting) => (await relayForJob({ setting, bin: "docker", armed: true, cwd, ask: async () => ({ up: true }), enforced: () => relayAgreement(cwd).enforceSince !== null })).mode;
	assert.equal(RELAY_AGREEING_RUNS, 50);
	for (let i = 0; i < 49; i += 1) assert.equal(note(true), false);
	assert.equal(note(null), false);
	assert.equal(relayAgreement(cwd).runs, 49, "a run that cannot tell neither adds nor takes away");
	assert.equal(note(false, "2026-12-26T00:00:00.000Z"), false);
	assert.deepEqual(relayAgreement(cwd), { runs: 0, enforceSince: null, off: { at: "2026-12-26T00:00:00.000Z", calls: 10, meterCalls: 10, costMicros: 100_000, meterMicros: 100_000 } });
	for (let i = 0; i < 49; i += 1) note(true);
	assert.equal(await mode("auto"), "count");
	assert.equal(note(true), true);
	assert.equal(await mode("auto"), "enforce");
	assert.equal(await mode("count"), "count", "a machine that is told to count counts");
	assert.equal(note(true), false, "said once");
	note(false);
	assert.deepEqual([relayAgreement(cwd).runs, relayAgreement(cwd).enforceSince], [0, "2026-12-27T00:00:00.000Z"]);
	writeFileSync(join(relayFolders(cwd).root, "agreement.json"), "{");
	assert.deepEqual(relayAgreement(cwd), { runs: 0, enforceSince: null, off: null });
});
