// Issue #1233: the run record's `roleChoice`, rebuilt from ids and closed words, or left out whole.
import { test } from "node:test";
import assert from "node:assert/strict";
import { ROLE_CHOICE_ROLES_MAX, ROLE_CLASSES } from "../src/model-roles.mjs";
import { ROLE_CLASSES as HOLDS_CLASSES } from "../src/role-holds.mjs";
import { buildRecord, roleChoiceOf } from "../src/run-history.mjs";

const GOOD = { main: "openai/gpt-5.6-luna", cls: "subscription", chosen: { strong: "openai/gpt-5.6-luna", cheap: "ollama/qwen3:8b" }, omitted: ["explorer"] };

test("roleChoiceOf rebuilds a choice and refuses anything else whole (#1233)", () => {
	assert.deepEqual(roleChoiceOf(GOOD), GOOD);
	assert.notEqual(roleChoiceOf(GOOD), GOOD, "rebuilt, never the object it was handed");
	assert.deepEqual(roleChoiceOf({ main: null, cls: null, chosen: { strong: "openai/gpt-5.6-luna" }, omitted: [] }), { main: null, cls: null, chosen: { strong: "openai/gpt-5.6-luna" }, omitted: [] }, "a job that named no model and asked no role");
	for (const bad of [
		null, [], "x",
		{ ...GOOD, cls: "paid" },
		{ ...GOOD, cls: null },
		{ ...GOOD, main: "not a ref" },
		{ ...GOOD, chosen: { Strong: "openai/gpt-5.6-luna" } },
		{ ...GOOD, chosen: { strong: "openai" } },
		{ ...GOOD, chosen: { strong: "openai/a b" } },
		{ ...GOOD, chosen: [] },
		{ ...GOOD, omitted: ["strong"] },
		{ ...GOOD, omitted: ["explorer", "explorer"] },
		{ ...GOOD, omitted: [7] },
		{ ...GOOD, omitted: "explorer" },
		{ ...GOOD, chosen: Object.fromEntries(Array.from({ length: ROLE_CHOICE_ROLES_MAX }, (_, i) => [`r${i}`, "openai/gpt-5.6-luna"])) },
	]) assert.equal(roleChoiceOf(bad), null, JSON.stringify(bad));
	assert.equal(roleChoiceOf({ ...GOOD, chosen: JSON.parse('{"__proto__":"openai/gpt-5.6-luna"}') }), null, "a role name the rule refuses");
	assert.deepEqual(ROLE_CLASSES, HOLDS_CLASSES, "one list of classes");
});

test("the record carries roleChoice only when the pickup chose, and nothing else changes (#1233)", () => {
	const base = { job: { id: "j1", data: { kind: "github", repo: "acme/web" } }, result: { outcome: "completed", provider: "openai", model: "gpt-5.6-luna" }, startedAt: 1, endedAt: 2 };
	const without = buildRecord(base);
	const withChoice = buildRecord({ ...base, result: { ...base.result, roleChoice: GOOD } });
	assert.equal(Object.hasOwn(without, "roleChoice"), false);
	assert.deepEqual(withChoice.roleChoice, GOOD);
	const { roleChoice: _c, ...rest } = withChoice;
	assert.deepEqual(rest, without, "the record gains roleChoice and nothing else");
	assert.equal(Object.hasOwn(buildRecord({ ...base, result: { ...base.result, roleChoice: { ...GOOD, cls: "paid" } } }), "roleChoice"), false, "a choice the rule refuses is left out");
});
