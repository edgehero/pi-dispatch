import assert from "node:assert/strict";
import { test } from "node:test";
import { readFileSync, readdirSync } from "node:fs";
import { MACHINE_BOUND } from "../src/machine-contract.mjs";
import { NAME_KEYS, NAME_QUEUES, mergeBound } from "../src/machine-names.mjs";

// Issue #1361 (DES-MACHINE-LEAVES-NOTHING-UNREAD): every key that carries a machine's name is in the one table a rename and a
// retirement work from. This reads the source, so a key added elsewhere fails here until somebody says what becomes of it.

const NAMES = /^(?:host|hostName|name|worker|workerName|h|config\.workerName|row\.host|data\.host|request\.host|known\.host|claim\.host|record\.host|v\.host|deps\.host|entry\.host|ownerHost|q)$/;
/** The families whose keys are a machine's by their first word, whatever the code calls the name. */
const SPACES = /^(?:host|doctor|updates|skills|receiver|poller|hook|sandbox)$/;
/** A key by a name that is no machine's, or that only looks like a key. Each with why. */
const NOT_A_MACHINE = {
	"updates:canary": "a package's name and version, one row for the fleet",
	local: "a folder task's item", "resident:roadmap": "a resident's name", "skills:repo": "a repository's",
	"sandbox:end": "a session's own number", "sandbox:ended": "a session's own number",
};
const src = ["../src/", "../../receiver/src/"].flatMap((dir) => readdirSync(new URL(dir, import.meta.url)).filter((f) => f.endsWith(".mjs")).map((f) => [f, readFileSync(new URL(dir + f, import.meta.url), "utf8")]));

/** Every template that starts as a key and continues with a value: `[family, value, file]`. */
function keysInSource() {
	const found = [];
	for (const [file, text] of src) for (const m of text.matchAll(/`([a-z][a-z-]*(?::[a-z][a-z-]*)*):\$\{([^}`]+)\}/g)) found.push([m[1], m[2].trim(), file]);
	return found;
}

test("every key with a machine's name in it is in the table, with what becomes of it", () => {
	const known = new Set(NAME_KEYS.map((k) => k.family));
	const missing = keysInSource().filter(([family, value]) => (SPACES.test(family.split(":")[0]) || NAMES.test(value)) && !known.has(family) && !(family in NOT_A_MACHINE));
	assert.deepEqual([...new Set(missing.map(([family, value, file]) => `${family}:\${${value}} in ${file}`))], [], "say in machine-names.mjs what a rename and a retirement do with each");
});

test("and nothing is in the table that the code no longer writes", () => {
	const there = new Set(keysInSource().map(([family]) => family));
	const text = src.map(([, t]) => t).join("\n");
	for (const { family } of NAME_KEYS) assert.ok(there.has(family) || text.includes(`"${family}:`) || text.includes(`\`${family}:`), `${family} is written nowhere`);
	assert.equal(new Set(NAME_KEYS.map((k) => k.family)).size, NAME_KEYS.length);
	for (const { family, fate, of } of NAME_KEYS) {
		assert.ok(["moved", "removed", "expires", "holds", "kept", "shared"].includes(fate), family);
		if (["moved", "removed", "holds"].includes(fate)) assert.equal(of("worker-a"), `${family}:worker-a`, "its builder is the one the code uses");
	}
});

test("every queue of one machine is in the table", () => {
	const built = new Set();
	for (const [, text] of src) for (const m of text.matchAll(/`(\$\{[A-Z_]+\}|pi-[a-z-]+)@\$\{/g)) built.add(m[1] === "${QUEUE}" ? "pi-jobs" : m[1]);
	assert.equal(built.size, NAME_QUEUES.length, [...built].join(", "));
	assert.deepEqual(NAME_QUEUES.map((q) => q.of("worker-a")), ["pi-jobs@worker-a", "pi-sandbox-prepare@worker-a", "pi-host-requests@worker-a"]);
});

test("whoever puts a job on one machine's queue is known here: a new one asks whether its work is bound to the machine", () => {
	const senders = src.filter(([file, text]) => !file.startsWith("machine-") && file !== "queue.mjs" && /hostQueueName\(|pi-jobs@\$\{/.test(text.replace(/^import .*$/gm, ""))).map(([file]) => file).sort();
	assert.deepEqual(senders, ["approval-state.mjs", "backup.mjs", "cli.mjs", "consumer-status.mjs", "job-placement.mjs", "model-pool-check-cli.mjs", "recovery-queue.mjs", "route.mjs", "service.mjs", "start.mjs"]);
});

test("what is bound in two places is said once, with the larger count, in the plan's order", () => {
	assert.deepEqual(mergeBound(MACHINE_BOUND, [{ what: "queued", count: 2, names: [] }, { what: "running", count: 1, names: ["a"] }], [{ what: "running", count: 3, names: ["a", "b"] }]), [{ what: "running", count: 3, names: ["a", "b"] }, { what: "queued", count: 2, names: [] }]);
});
