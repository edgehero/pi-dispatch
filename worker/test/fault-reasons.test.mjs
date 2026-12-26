import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { FAULT_CAUSES, FAULT_REASONS, faultOf, isFaultReason } from "../src/fault-reasons.mjs";
import { REASONS } from "../src/reason-catalog.mjs";

/** Issue #1580: which reasons are faults, decided for every reason there is. */

const NOT_FAULTS = JSON.parse(readFileSync(new URL("./fixtures/reasons-no-fault.json", import.meta.url), "utf8"));
const DOC = readFileSync(new URL("../../docs/reasons.md", import.meta.url), "utf8");

test("issue #1580: every reason of the catalogue is a fault or is said to be none, never both and never neither", () => {
	const none = new Set(NOT_FAULTS);
	assert.equal(none.size, NOT_FAULTS.length);
	const undecided = Object.keys(REASONS).filter((reason) => isFaultReason(reason) === none.has(reason));
	assert.deepEqual(undecided, [], "a new reason: name it in FAULT_REASONS with its cause (and in docs/reasons.md), or in fixtures/reasons-no-fault.json");
	assert.deepEqual([...Object.keys(FAULT_REASONS), ...NOT_FAULTS].filter((reason) => !Object.hasOwn(REASONS, reason)), [], "no reason that is gone");
});

test("issue #1580: docs/reasons.md names exactly the faults, each under its cause", () => {
	const section = DOC.split("\n## Which reasons are faults\n")[1].split("\n## ")[0];
	const rows = [...section.matchAll(/^\| `([a-z]+)` \|.*\| (.+) \|$/gm)].map(([, cause, cell]) => [cause, [...cell.matchAll(/`([a-z0-9-]+)`/g)].map(([, reason]) => reason).sort()]);
	const byCause = Object.keys(FAULT_CAUSES).map((cause) => [cause, Object.keys(FAULT_REASONS).filter((reason) => FAULT_REASONS[reason] === cause).sort()]);
	assert.deepEqual(Object.fromEntries(rows), Object.fromEntries(byCause));
});

test("issue #1580: a fault takes the word of the place that ended the run, a setup refusal is one with its own kind, and one request too long is none", () => {
	assert.deepEqual(faultOf({ reason: "container-never-started" }), { cause: "runtime", group: "runtime" });
	assert.deepEqual(faultOf({ reason: "container-never-started", cause: "forge" }), { cause: "forge", group: "forge" });
	assert.deepEqual(faultOf({ reason: "worker-error", cause: "toString" }), { cause: "unknown", group: "unknown" }, "a word it does not know is no word");
	assert.deepEqual(faultOf({ reason: "job-image-steer-unsupported" }), { cause: "setup", group: "setup:job-image-steer-unsupported" });
	assert.equal(faultOf({ reason: "container-infra-exit", providerFailure: { kind: "overloaded" } }).cause, "provider");
	assert.equal(faultOf({ reason: "container-infra-exit", providerFailure: { kind: "context-overflow" } }), null);
	for (const reason of [null, undefined, 3, "", "constructor", "over-budget", "runner-policy", "oom-killed", "operator-cancel", "awaiting-input"]) {
		assert.equal(isFaultReason(reason), false);
		assert.equal(faultOf({ reason, cause: "runtime" }), null);
	}
});
