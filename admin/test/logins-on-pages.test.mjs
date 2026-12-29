/**
 * What the pages say of several logins of one provider (issue #1605) and of the credit their plans include (issue #1606), over the
 * four logins of `logins-fixture.mjs`: each login under its own name with its own limits, an operator's names and a viewer's ids, and the
 * page as it always was where there is one login and no credit.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { NOW } from "../../launch/fixture-deployment.mjs";
import { homePlansLine } from "../src/console/panels/home.mjs";
import { subscriptionAuthView } from "../src/subscription-auth-view.mjs";
import { loginsFixture } from "./helpers/logins-fixture.mjs";
import { weeklyAlone } from "./helpers/logins-goldens.mjs";
import { drawModels, modelsSnapshot } from "./helpers/models-goldens.mjs";
import { drawSpend } from "./helpers/spend-goldens.mjs";

const wordsOf = (page) => String(page).replace(/<script[^]*?<\/script>/g, " ").replace(/<[^>]+>/g, " ").replace(/&#39;/g, "'").replace(/\s+/g, " ");
/** One panel's words, by its id. */
const panel = (page, id) => { const at = String(page).indexOf(`id="${id}"`); assert.ok(at > 0, `the page has ${id}`); return wordsOf(String(page).slice(at, String(page).indexOf("</section>", at)).replace(/^[^>]*>/, "")); };
const NAMES = ["Claude, work", "Claude, own", "Claude Max", "Claude Ultra", "ChatGPT Pro", "same-as", "PI_PLAN_CREDIT_KEY"];
const spend = ({ role = "operator", change = () => {}, ...more } = {}) => { const { status, text } = loginsFixture(NOW, change); return drawSpend("insights", { role, plans: status, loginText: text, ...more }); };
const models = async ({ role = "operator", change = () => {} } = {}) => {
  const { status, text } = loginsFixture(NOW, change), auth = subscriptionAuthView(status, { now: NOW });
  return String(await drawModels("models-all", { role, change: (m) => { m.subscriptionAuth = auth; m.keyReads = []; }, data: { ...(role === "agent" ? {} : { snapshot: { ...modelsSnapshot(), subscriptionAuth: status } }), ...(role === "operator" ? { loginText: text } : {}) } }));
};

test("Spend and Models draw each login of a provider with its own limits, by its name for an operator and by its id for the others", async () => {
  const operator = panel(await spend(), "p-wspc-planall");
  for (const said of ["Claude, work, 5 hours", "Claude, own, 5 hours", "22% / 100%"]) assert.ok(operator.includes(said), said);
  const viewer = await spend({ role: "viewer" });
  assert.match(panel(viewer, "p-wspc-planall"), /Claude, claude-own, 5 hours[^%]*22%/);
  for (const name of NAMES) assert.ok(!viewer.includes(name), `a viewer's Spend holds no ${name}`);
  assert.match(panel(await models(), "p-wm2-plans"), /Claude, own claude-own/);
  for (const role of ["viewer", "agent"]) {
    const page = await models({ role });
    assert.match(panel(page, "p-wm2-plans"), /Claude, claude-own claude-own/, role);
    for (const name of NAMES) assert.ok(!page.includes(name), `${role}: Models holds no ${name}`);
  }
});

test("one login of a provider goes by the plan's own name, as before there could be two; two of one id also by their machine", async () => {
  assert.match(panel(await spend(), "p-wspc-planall"), /ChatGPT ?: within limit/);
  const one = (s) => { s.connections = s.connections.filter((row) => row.id === "claude-team"); };
  assert.match(panel(await spend({ change: one }), "p-wspc-planall"), /Claude, 5 hours/);
  // One that is nobody's default and that no work chose is no plan of today's page.
  const spare = (s) => { one(s); s.connections[0].active = false; s.hosts.mini1.bound = {}; };
  assert.match(panel(await spend({ change: spare }), "p-wspc-planall"), /No plan is signed in/);
  const twins = (s) => { for (const row of s.connections) if (row.provider === "anthropic") { row.id = "claude"; delete row.name; } s.hosts.mini1.bound.anthropic.id = "claude"; };
  const both = panel(await spend({ change: twins }), "p-wspc-planall");
  assert.ok(both.includes("Claude, claude on mini1, 5 hours") && both.includes("Claude, claude on mini2, 5 hours"), both);
});

test("Home's line names each login, and counts those past the first few", () => {
  const line = (change) => { const { status } = loginsFixture(NOW, change); return wordsOf(homePlansLine({ subscriptionAuth: status }, { now: NOW, role: "viewer", data: { snapshot: { subscriptionAuth: status } } }, 0)); };
  assert.match(line(), /Claude, claude-team: 5h: exhausted, 7d: 61% used · Claude, claude-own: 5h: 22% used/);
  assert.match(line(weeklyAlone), /Claude, claude-team: 7d: 61% used · Claude, claude-own: other limit: 12% used, month: 40% used/);
  const refused = (s, { row }) => { row("claude-team").quota.windows.push({ id: "provider-error", window: "other", scope: "account", usedPercent: null, resetAt: null, state: "exhausted" }); };
  assert.doesNotMatch(line(refused), /other limit/, "a refusal that named no limit is none of its own");
  const many = line((s, { row }) => { for (let n = 0; n < 8; n += 1) s.connections.push({ ...row("claude-own"), id: `claude-${n}` }); });
  assert.match(many, /· 8 more logins on Models/);
});
