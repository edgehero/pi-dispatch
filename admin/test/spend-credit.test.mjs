/**
 * Spend with several logins and the credit their plans include (issues #1605 and #1606): a third number that is in neither of the other two, a
 * credit for each login, and which of the plan, its credit and the wait pays for the next job, over the story of `helpers/spend-logins.mjs`.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { creditOfDraw, planStopOf } from "../src/login-reach.mjs";
import { creditsNow, spendApi, spendNumbers } from "../src/spend-view.mjs";
import { orderOf } from "../src/console/panels/spend-credit.mjs";
import { loginsOf } from "../src/console/panels/logins.mjs";
import { NOW } from "../../launch/fixture-deployment.mjs";
import { creditFixture, loginsFixture } from "./helpers/logins-fixture.mjs";
import { drawSpend } from "./helpers/spend-goldens.mjs";
import { fleetPayload } from "./helpers/spend-fleet.mjs";
import { loginRecords, loginSpend } from "./helpers/spend-logins.mjs";

const HOUR = 3_600_000;
const wordsOf = (page) => String(page).replace(/<script[^]*?<\/script>/g, " ").replace(/<[^>]+>/g, " ").replace(/&#39;/g, "'").replace(/\s+/g, " ").trim();
const panel = (page, id) => { const at = page.indexOf(`id="${id}"`); assert.ok(at > 0, `the page has ${id}`); return page.slice(page.indexOf(">", at) + 1, page.indexOf("</section>", at)); };

test("a run on a credit is in no paid and no plan number, and stands on its login's row alone", async () => {
  const records = loginRecords(), n = spendNumbers(await fleetPayload("spend", { records }));
  const mine = records.filter((r) => r.planCredit && Date.parse(r.endedAt) >= NOW - 7 * 24 * HOUR), sum = mine.reduce((t, r) => t + r.planCredit.settledMicros, 0);
  assert.ok(mine.length > 0 && sum > 0);
  assert.deepEqual([n.paid.creditRuns, n.paid.creditMicros], [mine.length, sum]);
  assert.equal(n.byCredit.reduce((t, r) => t + r.creditMicros, 0), sum);
  assert.equal(n.days.reduce((t, d) => t + (d.creditMicros ?? 0), 0), sum, "and each day has its own");
  // The same runs billed to a key: only that sum is different, so nothing of a credit was in it.
  const billed = spendNumbers(await fleetPayload("spend", { records: records.filter((r) => !r.planCredit) }));
  assert.deepEqual([n.paid.paidMicros, n.paid.planRuns, n.paid.planListMicros], [billed.paid.paidMicros, billed.paid.planRuns, billed.paid.planListMicros]);
  const plan = (id) => records.filter((r) => !r.planCredit && r.logins?.[0].id === id && Date.parse(r.endedAt) >= NOW - 7 * 24 * HOUR).length;
  assert.deepEqual(n.byLogin.map((r) => [r.login, r.machine, r.runs]), [["claude-team", "mini1", plan("claude-team")], ["claude-own", "mini2", plan("claude-own")]]);
});

test("the JSON has each login's credit by its id: an amount nobody could read is null, and a machine that is away is named, never none", async () => {
  const p = await fleetPayload("spend", { records: loginRecords() });
  const { status } = loginsFixture(NOW, (s, { row }) => { row("claude-own").state = "other-host"; delete s.hosts.mini2; Object.assign(row("chatgpt-main").credit, { spent: null, reserved: null, left: null, before: null, sure: null, start: null, end: null }); });
  const { credits, byLogin, byCredit } = JSON.parse(JSON.stringify(spendApi(p, status)));
  assert.deepEqual(credits.rows.map((r) => [r.login, r.machine, r.amountMicros, r.spentMicros, r.setAsideMicros, r.leftMicros, r.closed]), [["claude-team", "mini1", 100e6, 34_100_000, 4e6, 61_900_000, null], ["chatgpt-main", "mini1", 500e6, null, null, null, "count-unknown"]]);
  assert.deepEqual(credits.unsaid, [{ login: "claude-own", machine: "mini2", provider: "anthropic", why: "away" }]);
  assert.ok(byLogin.length === 2 && byCredit.length === 1);
  assert.equal(creditsNow(null), null); assert.equal(creditsNow({ state: "unavailable", connections: [] }), null, "not read is not none");
  assert.equal(spendApi(p).credits, null);
});

/** The order for one login, over a changed status. */
const order = (id, change = () => {}) => {
  const { status, text } = loginsFixture(NOW, change), m = loginsOf({ role: "operator", now: NOW, data: { subscriptionAuth: status, loginText: text } });
  const login = m.logins.find((l) => l.id === id), said = orderOf(m, login, NOW);
  assert.equal(said.steps.filter(([state]) => state === "now" || state === "wait").length, 1, "exactly one is now");
  return { ...said, words: wordsOf(`${said.title} ${said.text} ${said.steps.map(([, text]) => text).join(" / ")}`), now: said.steps.findIndex(([state]) => state === "now" || state === "wait"), login, status };
};
const full = (s, { row, now }) => { Object.assign(row("claude-own").quota, { state: "exhausted", until: now + HOUR }); };

test("the plan, then its credit, then wait: exactly one is now, whatever the plan and its credit say", () => {
  const PLAN = 0, CREDIT = 1, WAIT = 2;
  const cases = [
    ["claude-own", undefined, PLAN, /has room\. Its credit is kept\. 22% of its 5 hours/],
    ["claude-own", (s, { row }) => { row("claude-own").quota.fresh = false; }, PLAN, /22% of its 5 hours when last read/],
    ["chatgpt-main", undefined, PLAN, /not known to be full.*how much is used is not known/],
    ["claude-team", undefined, CREDIT, /The next job marked for it takes the credit.*\$61\.90 left, on the same model \/ not needed/],
    ["claude-own", full, CREDIT, /The next job takes the credit/],
    ["claude-team", (s, { row, now }) => { row("claude-team").quota.until = now - 1; }, PLAN, /has reset\. The next job is on the plan again/],
    ["claude-team", (s, { row, now }) => { row("claude-team").credit = creditFixture(now, { spent: 100e6, reserved: 0, left: 0 }); }, WAIT, /nothing is billed.*used up until/],
    ["claude-team", (s, { row, now }) => { row("claude-team").credit = creditFixture(now, { closed: "key-refused" }); row("claude-team").quota.until = null; }, WAIT, /full, its reset is not known.*until the plan resets/],
    ["claude-own", (s, { row }) => { row("claude-own").reservePercent = 20; }, PLAN, /Only work that may use the reserve starts.*at its reserve of 20%/],
    ["claude-own", (s, { row }) => { row("claude-own").state = "disconnected"; }, WAIT, /does not take the place of a sign-in.*signed out/],
    ["claude-own", (s, { row }) => { row("claude-own").state = "reauth-required"; }, WAIT, /until a person signs in again/],
    // A list: every plan in it goes first, then the credits.
    ["claude-team", (s) => { s.hosts.mini1.logins["claude-own"] = { provider: "anthropic", ownerHost: "mini2" }; s.hosts.mini1.next = { anthropic: ["claude-team", "claude-own"] }; }, PLAN, /its list goes on with Claude, own.*so Claude, own is next/],
    ["claude-team", (s, c) => { full(s, c); s.hosts.mini1.logins["claude-own"] = { provider: "anthropic", ownerHost: "mini2" }; s.hosts.mini1.next = { anthropic: ["claude-team", "claude-own"] }; }, CREDIT, /takes the credit/],
  ];
  for (const [id, change, now, words] of cases) { const got = order(id, change); assert.equal(got.now, now, got.words); assert.match(got.words, words); }
  // A credit that is tried again sooner than the plan resets ends the wait.
  const soon = order("claude-team", (s, { row, now }) => { row("claude-team").credit = creditFixture(now, { closed: "refused-for-now", opens: now + 20 * 60_000 }); });
  assert.match(String(soon.steps[2][1]), new RegExp(new Date(NOW + 20 * 60_000).toISOString().slice(0, 16)));
});

test("the page's order is the engine's own answer for a job whose limit fits", () => {
  for (const change of [undefined, full, (s, { row, now }) => { row("claude-team").credit = creditFixture(now, { closed: "provider-closed" }); }, (s, { row }) => { row("claude-team").credit.key = "missing"; }]) for (const id of ["claude-team", "claude-own"]) {
    const { now, login, status } = order(id, change);
    const stop = planStopOf(login, { now: NOW });
    const could = creditOfDraw({ status, run: { provider: "anthropic", model: "claude-opus-5-5", models: ["anthropic/claude-opus-5-5"], maxCostUsd: "1", planCredit: true }, at: { id, host: login.host }, provider: "anthropic", ref: "anthropic/claude-opus-5-5", capMicros: 1e6, priced: true });
    assert.equal(now, stop === null ? 0 : could.ok ? 1 : 2, `${id}: ${JSON.stringify(could)}`);
  }
});

test("no credit and one login: no panel, no number and no column of it", async () => {
  const page = await drawSpend("insights", { payload: fleetPayload() }), breakdown = await drawSpend("insights-breakdown", { payload: fleetPayload("breakdown") });
  assert.equal(panel(page, "p-wpc-spend").trim() + panel(page, "p-wpc-order").trim(), "");
  assert.ok(!/ncluded credit/.test(wordsOf(panel(page, "p-wsp-top")) + wordsOf(breakdown)));
  const n = spendNumbers(await fleetPayload());
  assert.ok(![n.paid, ...n.days, ...n.byModel].some((row) => "creditRuns" in row));
});

test("a login's name and plan are an operator's: a viewer and an agent read its id, on both pages and in the JSON", async () => {
  const names = ["Claude, work", "Claude, own", "Claude Max", "Claude Ultra", "ChatGPT Pro", "PI_PLAN_CREDIT"];
  for (const [page, view] of [["insights", "spend"], ["insights-breakdown", "breakdown"]]) {
    const operator = wordsOf(await drawSpend(page, await loginSpend({ view })));
    assert.ok(operator.includes("Claude, work") && operator.includes("Claude, own"), page);
    for (const role of ["viewer", "agent"]) {
      const words = await drawSpend(page, await loginSpend({ view, role }));
      for (const name of names) assert.ok(!words.includes(name), `${role} reads ${name} on ${page}`);
      assert.ok(words.includes("claude-team"), `${role}: ${page}`);
    }
  }
  const { text } = loginsFixture(NOW);
  const api = JSON.stringify(spendApi(await fleetPayload("spend", { records: loginRecords() }), text));
  for (const name of names) assert.ok(!api.includes(name), name);
});
