import assert from "node:assert/strict";
import { test } from "node:test";
import { join } from "node:path";
import { tempDir } from "./helpers/temp-dir.mjs";
import { parseTriggersDocument } from "../src/triggers.mjs";
import { DISPATCHER_LIMITS, dispatchersOfRule, isDispatchersNearMiss } from "../src/dispatcher-contract.mjs";

// Issue #1097: the dispatchers block, read through the real triggers loader and the pinned catalog.
const folder = tempDir("pi-dispatchers-");
const watchRule = (id) => ({ on: { type: "watch", id, source: "prod", fingerprint: ["service"], minCount: 5, window: "10m", cooldown: "6h", maxPerDay: 4 }, run: { kind: "local", mode: "investigate", folder, flow: "triage", task: "Investigate", maxCostUsd: "0.40" } });
const decide = (changes = {}) => ({ model: "openrouter/typesafe/jev-1.13", maxCostUsd: "0.001", questions: { act: { type: "choice", criteria: { investigate: "A new failure worth a look.", ignore: "Noise that needs nothing." } } }, act: { investigate: 0.7, ignore: 0.9 }, fields: ["service"], ...changes });
const dispatcher = (changes = {}) => ({ purpose: "Decide each admitted prod event; journal only.", mode: "shadow", inputs: [{ watchRule: "checkout-errors" }], decide: decide(), would: { investigate: "start triage-incident, read-only" }, limits: { decisionsPerDay: 200, maxUsdPerDay: "0.50" }, ...changes });
const load = (dispatchers, extra = {}) => parseTriggersDocument(JSON.stringify({ watchSources: { prod: { verify: "hmac-sha256", secretEnv: "WATCH_PROD_SECRET" } }, triggers: [watchRule("checkout-errors"), watchRule("billing-oom")], dispatchers, ...extra }), join(folder, "triggers.json"));

test("issue #1097: a dispatcher in shadow mode loads, normalized, beside the watch rules it names", () => {
	const doc = load({ "infra-dispatch": dispatcher() });
	const got = doc.dispatchers["infra-dispatch"];
	assert.equal(got.id, "infra-dispatch");
	assert.equal(got.mode, "shadow");
	assert.deepEqual(got.inputs, [{ watchRule: "checkout-errors" }]);
	assert.equal(got.decide.model, "openrouter/typesafe/jev-1.13");
	assert.equal(got.capMicros, 1000);
	assert.deepEqual(got.would, { investigate: "start triage-incident, read-only" });
	assert.deepEqual(got.limits, { decisionsPerDay: 200, maxUsdPerDay: "0.50", maxUsdPerDayMicros: 500_000 });
	assert.ok(Object.isFrozen(got) && Object.isFrozen(doc.dispatchers));
	assert.deepEqual(dispatchersOfRule(doc.dispatchers, "checkout-errors").map((d) => d.id), ["infra-dispatch"]);
	assert.deepEqual(dispatchersOfRule(doc.dispatchers, "billing-oom"), []);
	// Numbers for the dollar fields are read as the watch rule reads them.
	assert.equal(load({ a: dispatcher({ decide: decide({ maxCostUsd: 0.001 }), limits: { decisionsPerDay: 5, maxUsdPerDay: 1 } }) }).dispatchers.a.limits.maxUsdPerDayMicros, 1_000_000);
	// A file without the block has none, and an empty block is an empty map.
	assert.equal(Object.hasOwn(load(undefined), "dispatchers"), false);
	assert.deepEqual(load({}).dispatchers, {});
});

test("issue #1097: every bound of the block refuses the whole file, naming the dispatcher", () => {
	const refused = (dispatchers, pattern, why) => assert.throws(() => load(dispatchers), (error) => error.piDispatchConfig === true && pattern.test(error.message), why);
	refused([], /dispatchers must be an object/, "an array");
	refused({ "Infra": dispatcher() }, /dispatcher id "Infra" must be/, "an id that is not lowercase");
	refused({ a: dispatcher({ mode: "active" }) }, /dispatcher "a": mode must be "shadow"/, "a mode that is not built");
	refused({ a: dispatcher({ mode: undefined }) }, /mode must be "shadow"/, "no mode");
	refused({ a: dispatcher({ extra: 1 }) }, /"extra" is not a dispatcher field/, "an unknown field");
	refused({ a: dispatcher({ purpose: "two\nlines" }) }, /purpose must be one line/, "a purpose on two lines");
	refused({ a: dispatcher({ purpose: "x".repeat(DISPATCHER_LIMITS.purposeBytes + 1) }) }, /purpose must be one line/, "a long purpose");
	refused({ a: dispatcher({ inputs: [] }) }, /inputs must list 1 to 8/, "no input");
	refused({ a: dispatcher({ inputs: Array.from({ length: 9 }, () => ({ watchRule: "checkout-errors" })) }) }, /inputs must list 1 to 8/, "nine inputs");
	refused({ a: dispatcher({ inputs: [{ watchRule: "nope" }] }) }, /names "nope", which is no watch rule in this file/, "an unknown rule");
	refused({ a: dispatcher({ inputs: [{ source: "prod" }] }) }, /other inputs wait for OQ-055/, "a watch source as input");
	refused({ a: dispatcher({ inputs: [{ watchRule: "checkout-errors" }, { watchRule: "checkout-errors" }] }) }, /twice/, "the same rule twice");
	refused({ a: dispatcher({ decide: decide({ model: "radius/balanced" }) }) }, /decide-refused/, "a model the watch rule's admission refuses");
	refused({ a: dispatcher({ decide: decide({ model: "radius/clef" }) }) }, /decide-refused/, "a builtin classifier on pi-decision, an api the runner's bound does not price");
	refused({ a: dispatcher({ decide: decide({ model: "openai/gpt-5-mini" }) }) }, /decide-refused/, "a chat model");
	refused({ a: dispatcher({ decide: decide({ maxCostUsd: undefined }) }) }, /decide requires a model, a cost cap/, "no cap");
	refused({ a: dispatcher({ decide: decide({ act: {} }) }) }, /decide-refused/, "no threshold at all");
	refused({ a: dispatcher({ decide: decide({ act: { investigate: 0.5 } }) }) }, /decide-refused/, "a threshold of 0.5");
	refused({ a: dispatcher({ decide: decide({ act: { investigate: 0.7, otherwise: "file_issue" } }) }) }, /decide-refused/, "a watch rule's otherwise");
	refused({ a: dispatcher({ decide: decide({ act: { escalate: 0.7 } }) }) }, /decide-refused/, "a threshold for no option");
	refused({ a: dispatcher({ decide: decide({ questions: { other: { type: "bool", criteria: { true: "x", false: "y" } } } }) }) }, /decide-refused/, "no act question");
	refused({ a: dispatcher({ would: { escalate: "page someone" } }) }, /would names "escalate", which is no option/, "words for no option");
	refused({ a: dispatcher({ would: { investigate: "x".repeat(161) } }) }, /would.investigate must be one line/, "long words");
	refused({ a: dispatcher({ limits: undefined }) }, /limits must be/, "no limits");
	refused({ a: dispatcher({ limits: { decisionsPerDay: 0, maxUsdPerDay: "1" } }) }, /decisionsPerDay must be a whole number/, "no decisions a day");
	refused({ a: dispatcher({ limits: { decisionsPerDay: 10_001, maxUsdPerDay: "1" } }) }, /decisionsPerDay must be a whole number/, "too many");
	refused({ a: dispatcher({ limits: { decisionsPerDay: 5 } }) }, /maxUsdPerDay must be a dollar amount/, "no dollar limit");
	refused({ a: dispatcher({ limits: { decisionsPerDay: 5, maxUsdPerDay: "0.0005" } }) }, /below one decision's cap/, "a day limit below one decision");
	refused({ a: dispatcher({ limits: { decisionsPerDay: 5, maxUsdPerDay: "1", hourly: 1 } }) }, /limits must be/, "an unknown limit");
	refused(Object.fromEntries(Array.from({ length: 17 }, (_, i) => [`d${i}`, dispatcher()])), /at most 16/, "seventeen dispatchers");
});

test("issue #1097: a misspelt dispatchers block is refused rather than ignored", () => {
	for (const key of ["dispatcher", "Dispatchers", "dispatchers_", "dispatcher-list"]) {
		assert.equal(isDispatchersNearMiss(key), true, key);
		assert.throws(() => load(undefined, { [key]: { a: dispatcher() } }), /did you mean "dispatchers"/, key);
	}
	assert.equal(isDispatchersNearMiss("dispatchers"), false);
	assert.equal(isDispatchersNearMiss("watchSources"), false);
});

test("issue #1097: doctor names each dispatcher's mode, inputs, model and limits, under an id that holds no name", async () => {
	const { dispatcherDoctorChecks } = await import("../src/doctor.mjs");
	const { CHECK_ID_RE } = await import("../src/doctor-results.mjs");
	const doc = load({ "infra-dispatch": dispatcher(), "two-rules": dispatcher({ inputs: [{ watchRule: "checkout-errors" }, { watchRule: "billing-oom" }] }) });
	const checks = dispatcherDoctorChecks({ dispatchers: doc.dispatchers });
	assert.equal(checks.length, 2);
	assert.ok(checks.every((check) => check.ok === true && CHECK_ID_RE.test(check.id) && check.id.startsWith("dispatchers.") && !check.id.includes("infra")));
	assert.equal(checks[0].label, "Dispatcher infra-dispatch: shadow mode, decides each event watch rule checkout-errors admits, with openrouter/typesafe/jev-1.13 at most $0.001 a decision, 200 decisions and $0.50 a day; in shadow mode it starts no job and proposes nothing");
	assert.match(checks[1].label, /watch rules checkout-errors, billing-oom admit,/);
	assert.deepEqual(dispatcherDoctorChecks(), []);
});
