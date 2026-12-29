/**
 * Models with several logins of one provider and the credit a plan includes (issues #1605 and #1606): what each automation of one pool runs
 * on, why a full plan's credit keeps a model in the draw or does not, and what a viewer and an agent read of it.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { CREDIT_WHYS } from "@edgehero/pi-dispatch/plan-credit";
import { DEFER_CREDIT_WHYS } from "@edgehero/pi-dispatch/defer-reasons";
import { creditWhyHtml } from "../src/console/panels/plan-credit-parts.mjs";
import { cardDocument, cardText } from "./helpers/card-structure.mjs";
import { MODELS_DRAW, MODELS_EDIT_DRAW, consoleModelsFixture, drawModels, modelsLogins } from "./helpers/models-goldens.mjs";
import { NOW } from "../../launch/fixture-deployment.mjs";

const text = (markup) => cardText(markup).replace(/&#39;/g, "'").replace(/ +([.,;:)])/g, "$1");
const panel = (doc, id) => { const d = cardDocument(String(doc)); return d.byId.has(id) ? d.within(d.byId.get(id)) : ""; };
const said = async (name, id) => text(panel(await (MODELS_DRAW[name] ?? MODELS_EDIT_DRAW[name])(), id));

test("one pool, each automation on its own login: a full one leaves the draw for the automations on it alone (#1605)", async () => {
  const own = await said("models-logins.operator", "p-wlg-pool");
  assert.match(own, /The pool\s+Fix frontend issues\s+Nightly tests\s+claude-sonnet-5-5\s+43% of the draws\s+Claude, work\s+full until [^,]+, left out\s+Claude, own\s+can run/);
  assert.match(own, /OpenRouter\s+paid, as in any pool/);
  const pools = await said("models-logins.operator", "p-wm2-pools");
  assert.match(pools, /Fix frontend issues\s+1 of 4 is left out now/); assert.match(pools, /Nightly tests\s+No model is left out now/);
  // A list goes on with the next login, which the pool's own table says; a machine that has not said it does is not guessed for.
  assert.match(await said("models-logins-next.operator", "p-wm2-pools"), /Claude, work\s+then claude-spare/);
});

test("a full plan's credit keeps the model in the draw, or its own sentence says why it does not (#1606)", async () => {
  const pools = await said("models-logins-credit.operator", "p-wm2-pools");
  assert.match(pools, /On its plan's included credit\s+The plan is full until [^,]+, and the model stays in the draw\./);
  for (const why of ["not-marked", "other-provider"]) assert.ok(pools.includes(DEFER_CREDIT_WHYS[why]), why);
  assert.match(await said("models-logins-credit.operator", "p-wlg-pool"), /Claude, work\s+full until [^,]+, on its included credit/);
  assert.match(await said("models-logins-credit-shut.viewer", "p-wm2-pools"), /asked again a while later; opens again at [^.]+\./);
  // Nobody could say whether there is a credit: that, and never that there is none.
  const unsaid = await said("models-logins-unsaid.operator", "p-wm2-pools");
  assert.match(unsaid, /Whether its plan's included credit could pay is not known: mini1 does not say\./);
  assert.match(await said("models-edit-logins.operator", "p-wmec-weights"), /Claude, work\s+/);
});

test("each login's credit stands under its limits in one line, and one nobody could say is not left out in silence", async () => {
  const plans = await said("models-logins-credit.operator", "p-wm2-plans");
  assert.match(plans, /Claude, work\s+claude-team[^]*Included credit: \$61\.90 left of \$100\.00\.[^]*Claude, own[^]*\$139\.00 left of \$200\.00\./);
  assert.match(await said("models-logins-unsaid.operator", "p-wm2-plans"), /Whether its plan has an included credit is not known: mini1 does not say\./);
});

test("a viewer and an agent read a login by its id alone, and one login with no credit draws nothing new", async () => {
  for (const [name, own] of [["models-logins.viewer", true], ["models-logins-credit-shut.viewer", true], ["models-logins-agent.viewer", false]]) {
    const doc = String(await MODELS_DRAW[name]());
    assert.doesNotMatch(doc, /Claude, work|Claude, own|Claude Max|Claude Ultra|ChatGPT Pro/, name);
    assert.equal(/claude-own/.test(doc), true, name);
    assert.equal(panel(doc, "p-wlg-pool") !== "" && /claude-team/.test(panel(doc, "p-wlg-pool")), own, name);
  }
  // An agent's copy says that the credit keeps a model in, by the login's id, and gives no reason's detail.
  assert.match(await said("models-logins-agent.viewer", "p-wm2-pools"), /On its plan's included credit/);
  assert.equal(text(panel(await drawModels("models-all", modelsLogins({ runs: [{}, {}] })), "p-wlg-pool")).trim(), "", "the same logins make no difference to show");
  assert.equal(text(panel(await drawModels("models-all"), "p-wlg-pool")).trim(), "");
  assert.ok(consoleModelsFixture(NOW).randomPools.every((pool) => pool.candidates.every((c) => c.logins === undefined)));
});

test("every reason the worker gives has its sentence here, with the moment it passes only where one is known", () => {
  for (const why of CREDIT_WHYS) assert.ok(String(creditWhyHtml(why, { now: NOW })).startsWith(DEFER_CREDIT_WHYS[why].replaceAll("'", "&#39;").slice(0, 20)), why);
  assert.match(text(creditWhyHtml("renewal-pending", { until: NOW + 3_600_000, now: NOW })), /counts alone from /);
  assert.doesNotMatch(text(creditWhyHtml("refused-for-now", { until: NOW - 1, now: NOW })), /opens again/, "a moment that has passed is not said");
  assert.doesNotMatch(text(creditWhyHtml("not-marked", { until: NOW + 1000, now: NOW })), /;/);
  assert.equal(creditWhyHtml("new-word", { now: NOW }), null); assert.equal(creditWhyHtml(null, { now: NOW }), null);
});
