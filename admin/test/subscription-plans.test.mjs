import assert from "node:assert/strict";
import { test } from "node:test";
import { parseSubscriptions } from "@edgehero/pi-dispatch/subscriptions";
import { PLAN_FORM_FIELDS, PLAN_WINDOWS_MAX, planEntryOf, planFieldsOf, planPlanRemove, planPlanSave } from "../src/subscription-plans.mjs";

// Issue #1361: the form for subscriptions.json. What it posts is an entry the worker's own parser takes, and a plan it shows comes
// back from it as it was.

const BODY = { id: "kimi", vendor: "Moonshot", provider: "kimi-coding", amount: "19", currency: "", models: "", baseline: "" };
const loads = (entry) => parseSubscriptions(JSON.stringify({ version: 1, subscriptions: [entry] }), "s.json").subscriptions[0];

test("the form's fields are an entry the worker loads, with what was left empty said as not known", () => {
  assert.deepEqual(loads(planEntryOf(BODY).entry), { id: "kimi", vendor: "Moonshot", provider: "kimi-coding", models: ["*"], price: { amount: 19, currency: "USD", per: "month" }, sharedWithOtherProducts: false, hypothetical: false, counterfactualModel: null, windows: [] });
  const full = planEntryOf({ ...BODY, models: "k2*, k3", currency: "eur", shared: true, considered: true, baseline: "openrouter/moonshotai/kimi-k2", w1per: "5h", w1rolling: true, w1unit: "prompts", w1min: "1500", w1limit: "2000", w3per: "month", w3limit: "2.5", w3scope: "k3" }).entry;
  const plan = loads(full);
  assert.deepEqual([plan.models, plan.price.currency, plan.sharedWithOtherProducts, plan.hypothetical, plan.counterfactualModel], [["k2*", "k3"], "EUR", true, true, { provider: "openrouter", id: "moonshotai/kimi-k2" }]);
  assert.deepEqual(plan.windows, [{ per: "5h", rolling: true, unit: "prompts", limit: [1500, 2000], scope: null }, { per: "month", rolling: false, unit: null, limit: 2.5, scope: ["k3"] }]);
});

test("a plan put in the form and saved as it is stays the same, limit by limit", () => {
  const windows = [{ per: "5h", rolling: true, unit: "tokens", limit: [1, 2], scope: ["k3"] }, { per: "7d", rolling: false, unit: null, limit: null, scope: null }, { per: "30d", rolling: false, unit: "credits", limit: 50, scope: null }];
  const plan = loads({ id: "zai", vendor: "Z.ai", provider: "zai", models: ["glm-*"], price: { amount: 30.5, currency: "USD", per: "month" }, sharedWithOtherProducts: true, hypothetical: true, counterfactualModel: { provider: "zai", id: "glm-5" }, windows });
  const fields = planFieldsOf(plan);
  assert.ok(Object.keys(fields).every((k) => PLAN_FORM_FIELDS.includes(k)), "it fills only fields the form has");
  assert.deepEqual(loads(planEntryOf(fields).entry), plan);
  assert.equal(planFieldsOf({ ...plan, windows: Array.from({ length: PLAN_WINDOWS_MAX + 1 }, () => windows[1]) }), null, "a plan with more limits is not cut to fit");
});

test("what cannot be a plan is refused in a sentence, and never guessed", () => {
  const no = (body, re) => assert.match(planEntryOf({ ...BODY, ...body }).refusal ?? "", re);
  no({ id: "" }, /short name/);
  no({ id: "<b>" }, /short name/);
  no({ vendor: " " }, /who sells it/);
  no({ provider: "" }, /the provider it covers/);
  for (const amount of ["0", "-1", "", "19,99", "1e3"]) no({ amount }, /amount a month/);
  for (const baseline of ["kimi", "/k", "p/"]) no({ baseline }, /provider\/model/);
  no({ w2limit: "5" }, /Limit 2 says how much, and not over how long/);
  no({ w1per: "5h", w1limit: "many" }, /is a number/);
  no({ w1per: "5h", w1min: "5" }, /the least and not the most/);
});

test("a save adds or changes one plan and keeps the others; a file that cannot be read is never written over", () => {
  const held = { subscriptions: [loads(planEntryOf(BODY).entry), loads(planEntryOf({ ...BODY, id: "zai" }).entry)] };
  const ids = (plan) => plan.mutate(held.subscriptions).map((p) => [p.id, p.price.amount]);
  assert.deepEqual(ids(planPlanSave({ ...BODY, id: "new" }, held).plan), [["kimi", 19], ["zai", 19], ["new", 19]]);
  assert.deepEqual(ids(planPlanSave({ ...BODY, was: "kimi", id: "kimi-2", amount: "20" }, held).plan), [["kimi-2", 20], ["zai", 19]]);
  assert.deepEqual(ids(planPlanSave({ ...BODY, was: "kimi", amount: "21" }, held).plan), [["kimi", 21], ["zai", 19]], "a plan keeps its own name");
  assert.match(planPlanSave(BODY, held).refusal, /named kimi already/);
  assert.match(planPlanSave({ ...BODY, was: "kimi", id: "zai" }, held).refusal, /named zai already/);
  assert.match(planPlanSave({ ...BODY, was: "gone" }, held).refusal, /no plan named gone any more/);
  assert.deepEqual(ids(planPlanRemove("kimi", held).plan), [["zai", 19]]);
  assert.match(planPlanRemove("nope", held).refusal, /no plan named nope/);
  for (const bad of [{ invalid: "x" }, { missing: true, unreadable: true }]) for (const got of [planPlanSave(BODY, bad), planPlanRemove("kimi", bad)]) assert.match(got.refusal, /could not be read|does not load/);
});

test("a plan that is only considered says its runs still count as paid, and one that is owned that they do not", () => {
  const lines = (over) => planPlanSave({ ...BODY, ...over }, { missing: true }).plan.summary.join(" ");
  assert.match(lines({ considered: true }), /still count as paid/);
  assert.match(lines({}), /no longer as paid/);
  assert.match(lines({}), /moves no cap/);
});
