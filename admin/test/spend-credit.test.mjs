/**
 * Spend with several logins and the credit their plans include (issues #1605 and #1606): a third number that is in neither of the other two, a
 * credit for each login, and which of the plan, its credit and the wait pays for the next job, over the story of `helpers/spend-logins.mjs`.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { modelsAsked, nextPublished, publishedCheck } from "@edgehero/pi-dispatch/login-next";
import { normalizeClaudeQuota } from "@edgehero/pi-dispatch/subscription-quota";
import { creditsNow, spendApi, spendNumbers } from "../src/spend-view.mjs";
import { orderOf } from "../src/console/panels/pays-next.mjs";
import { loginsOf } from "../src/console/panels/logins.mjs";
import { NOW } from "../../launch/fixture-deployment.mjs";
import { creditFixture, loginsFixture } from "./helpers/logins-fixture.mjs";
import { drawSpend } from "./helpers/spend-goldens.mjs";
import { fleetPayload } from "./helpers/spend-fleet.mjs";
import { loginRecords, loginSpend } from "./helpers/spend-logins.mjs";

const HOUR = 3_600_000;
/** The limit of Fable alone, by the id a reading of the plan gives it. */
const FABLE = normalizeClaudeQuota({ limits: [{ kind: "weekly_scoped", group: "weekly", scope: { model: { id: null, display_name: "Fable" }, surface: null }, percent: 100, resets_at: new Date(NOW + 72 * HOUR).toISOString() }] }, { observedAt: NOW }).windows.find((w) => w.scope === "scoped").id;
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
  assert.equal(said.steps.filter(({ state }) => state === "now").length, 1, "exactly one is now");
  return { ...said, words: wordsOf(`${said.title} ${said.text} ${said.steps.map(({ text }) => text).join(" / ")}`), now: said.steps.find(({ state }) => state === "now").step, step: Object.fromEntries(said.steps.map(({ step, text }) => [step, String(text)])), login, status };
};
const full = (s, { row, now }) => { Object.assign(row("claude-own").quota, { state: "exhausted", until: now + HOUR }); };

test("the plan, then its credit, then wait: exactly one is now, whatever the plan and its credit say", () => {
  const PLAN = "plan", CREDIT = "credit", NEXT = "next", WAIT = "wait";
  const cases = [
    ["claude-own", undefined, PLAN, /has room\. Its credit is kept\. 22% of its 5 hours/],
    ["claude-own", (s, { row }) => { row("claude-own").quota.fresh = false; }, PLAN, /22% of its 5 hours when last read/],
    ["chatgpt-main", undefined, PLAN, /not known to be full.*how much is used is not known/],
    ["claude-team", undefined, CREDIT, /The next job marked for it takes the credit.*Any other waits\. until .* \/ \$61\.90 left \/ off \/ not needed/],
    ["claude-own", full, CREDIT, /The next job takes the credit/],
    ["claude-team", (s, { row, now }) => { const q = row("claude-team").quota; q.until = now - 1; q.windows[0].resetAt = now - 1; }, PLAN, /has reset\. The next job is on the plan again/],
    ["claude-team", (s, { row, now }) => { row("claude-team").credit = creditFixture(now, { spent: 100e6, reserved: 0, left: 0 }); }, WAIT, /its credit can't pay\. Its jobs wait, and nothing is billed\..*used up until/],
    ["claude-team", (s, { row, now }) => { row("claude-team").credit = creditFixture(now, { closed: "key-refused" }); row("claude-team").quota.until = null; }, WAIT, /its reset is not known .*until the plan resets/],
    ["claude-own", (s, { row }) => { row("claude-own").reservePercent = 20; }, PLAN, /Only work that may use the reserve starts.*at its reserve of 20%/],
    ["claude-own", (s, { row }) => { row("claude-own").state = "disconnected"; }, WAIT, /does not take the place of a sign-in.*signed out/],
    ["claude-own", (s, { row }) => { row("claude-own").state = "reauth-required"; }, WAIT, /until a person signs in again/],
    // A list: its own credit goes before the plan of the next, which takes what that credit can't carry.
    ["claude-team", (s) => { s.hosts.mini1.logins["claude-own"] = { provider: "anthropic", ownerHost: "mini2" }; s.hosts.mini1.next = { anthropic: ["claude-team", "claude-own"] }; }, CREDIT, /takes the credit the plan came with.*Any other goes on with Claude, own\./],
    ["claude-team", (s, c) => { full(s, c); s.hosts.mini1.logins["claude-own"] = { provider: "anthropic", ownerHost: "mini2" }; s.hosts.mini1.next = { anthropic: ["claude-team", "claude-own"] }; }, CREDIT, /takes the credit.*Any other goes on with the credit of Claude, own/],
    ["claude-team", (s, { row, now }) => { row("claude-team").credit = creditFixture(now, { spent: 100e6, reserved: 0, left: 0 }); s.hosts.mini1.logins["claude-own"] = { provider: "anthropic", ownerHost: "mini2" }; s.hosts.mini1.next = { anthropic: ["claude-team", "claude-own"] }; }, NEXT, /its list goes on with Claude, own\. Its own credit: used up until/],
    // Only the limit of one family of models is full: every other model of the login goes on with the plan (issue #1751).
    ["claude-own", (s, { row, now }) => { const q = row("claude-own").quota; Object.assign(q, { state: "exhausted", until: now + 72 * HOUR }); q.windows.push({ id: FABLE, window: "seven-day", scope: "scoped", usedPercent: 100, resetAt: now + 72 * HOUR, state: "exhausted" }); }, CREDIT, /^Fable is full until .*, and the other Claude models go on\. The next job takes the credit/],
  ];
  for (const [id, change, now, words] of cases) { const got = order(id, change); assert.equal(got.now, now, got.words); assert.match(got.words, words); }
  // A credit that is tried again sooner than the plan resets ends the wait.
  const soon = order("claude-team", (s, { row, now }) => { row("claude-team").credit = creditFixture(now, { closed: "refused-for-now", opens: now + 20 * 60_000 }); });
  assert.match(soon.step.wait, new RegExp(new Date(NOW + 20 * 60_000).toISOString().slice(0, 16)));
});

/** What a login's plan and its credit may say, each a change of the published row. */
const resets = (q, at) => q.windows.map((w) => (w.state === "exhausted" ? { ...w, resetAt: at } : w));
const fullPlan = (row, more = {}) => Object.assign(row.quota, { fresh: true, state: "exhausted", until: NOW + 80 * 60_000, windows: [{ id: "five-hour", window: "five-hour", scope: "account", usedPercent: 100, resetAt: NOW + 80 * 60_000, state: "exhausted" }, { id: "seven-day", window: "seven-day", scope: "account", usedPercent: 20, resetAt: NOW + 72 * HOUR, state: "available" }], ...more });
const roomy = (row, five = 22) => Object.assign(row.quota, { fresh: true, state: "available", until: null, windows: [{ id: "five-hour", window: "five-hour", scope: "account", usedPercent: five, resetAt: NOW + 80 * 60_000, state: "available" }, { id: "seven-day", window: "seven-day", scope: "account", usedPercent: 20, resetAt: NOW + 72 * HOUR, state: "available" }] });
const PLANS = {
  room: (row) => roomy(row), full: (row) => fullPlan(row), stale: (row) => Object.assign(roomy(row), { fresh: false, observedAt: NOW - 3 * HOUR }),
  reserve: (row) => { roomy(row, 90); row.reservePercent = 20; }, "full, with a reserve": (row) => { fullPlan(row); row.reservePercent = 20; },
  "extra usage allowed": (row) => { fullPlan(row, { extraUsage: { enabled: true } }); row.extraUsageCreditMicros = 5e6; },
  "extra usage allowed, with a reserve": (row) => { fullPlan(row, { extraUsage: { enabled: true } }); row.extraUsageCreditMicros = 5e6; row.reservePercent = 20; },
  "extra usage allowed and off there": (row) => { fullPlan(row); row.extraUsageCreditMicros = 5e6; },
  "extra usage on and not allowed": (row) => fullPlan(row, { extraUsage: { enabled: true } }),
  "extra usage not read": (row) => fullPlan(row, { extraUsage: {} }),
  "a trial": (row) => { fullPlan(row, { until: null, trialAvailable: true, blockedUnknownReset: true }); row.quota.windows = resets(row.quota, null); },
  "a trial that is taken": (row) => { fullPlan(row, { until: null, trialClaimedAt: NOW - 1000, blockedUnknownReset: true }); row.quota.windows = resets(row.quota, null); },
  "a retest that is due": (row) => { fullPlan(row, { until: null, observedAt: NOW - 24 * HOUR, blockedUnknownReset: true, retestAt: NOW - 1 }); row.quota.windows = resets(row.quota, null); },
  "signed out": (row) => { row.state = "reauth-required"; },
};
const CREDITS = {
  every: { usedBy: "every" }, marked: { usedBy: "marked" }, "used up": { spent: 100e6, reserved: 0, left: 0 }, "a new cycle": { spent: 0, reserved: 0, left: 0, before: 100e6, sure: NOW + 30 * HOUR }, refused: { closed: "refused-for-now", opens: NOW + 20 * 60_000 }, none: null,
};
const REF = "anthropic/claude-opus-4-1";
const JOB = { provider: "anthropic", model: "claude-opus-4-1", models: [REF], maxCostUsd: "1", maxCostMicros: 1e6, backend: "local" };
const lookup = (provider, id) => ({ provider, id, api: "anthropic-messages", baseUrl: "https://api.anthropic.com", cost: { input: 1, output: 1, cacheRead: 1, cacheWrite: 1 } });

/** What the engine does with one new job of claude-team: `{ id, pays }`, or null where it waits or is refused. */
async function engine(status, marked) {
  const facts = { now: () => NOW, lookup, reserveGranted: async () => false, creditMarked: async () => marked };
  const at = (await nextPublished({ logins: { anthropic: "claude-team" }, status, host: "mini1", base: JOB, asked: modelsAsked(JOB), ...facts })).logins.anthropic;
  const answer = await publishedCheck(status, at === "claude-team" ? "mini1" : "mini2", facts)({ ...JOB, logins: { anthropic: at }, payers: {}, planOnly: at === "claude-team" ? [] : ["anthropic"] });
  if (!answer.ok) return null;
  const [row] = answer.managed, quota = status.connections.find((one) => one.id === at).quota;
  return { id: at, pays: row.onCredit ? "credit" : row.trial ? "trial" : quota.state === "exhausted" ? "extra-usage" : "plan" };
}

test("the page's order is the engine's own answer: over a list or none, every plan, paid extra usage, a trial and every credit", async () => {
  const wrong = [], seen = new Map();
  for (const list of [false, true]) for (const own of Object.keys(PLANS)) for (const ownCredit of Object.keys(CREDITS)) for (const next of list ? Object.keys(PLANS) : ["room"]) for (const nextCredit of list ? Object.keys(CREDITS) : ["every"]) {
    if (CREDITS[ownCredit] === null) continue;
    const said = order("claude-team", (s, { row }) => {
      if (list) { s.hosts.mini1.logins["claude-own"] = { provider: "anthropic", ownerHost: "mini2" }; s.hosts.mini1.next = { anthropic: ["claude-team", "claude-own"] }; }
      for (const [id, plan, credit] of [["claude-team", own, ownCredit], ["claude-own", next, nextCredit]]) { PLANS[plan](row(id)); row(id).credit = CREDITS[credit] === null ? null : creditFixture(NOW, CREDITS[credit]); }
    });
    for (const marked of [true, null]) {
      // Work with no word of its own takes only a credit that is open to every automation.
      const page = marked ? said.by : said.other;
      const does = await engine(said.status, marked), key = does === null ? "wait" : `${does.id === "claude-team" ? "own" : "next"} ${does.pays}`;
      seen.set(key, (seen.get(key) ?? 0) + 1);
      if (JSON.stringify(page) !== JSON.stringify(does)) wrong.push(`${list ? `${own}, ${ownCredit}; then ${next}, ${nextCredit}` : `${own}, ${ownCredit}`}; ${marked ? "marked" : "not marked"}: page ${JSON.stringify(page)}, engine ${JSON.stringify(does)}`);
    }
  }
  assert.deepEqual([...seen.keys()].sort(), ["next credit", "next plan", "own credit", "own extra-usage", "own plan", "own trial", "wait"], "every answer is among the cases");
  assert.deepEqual(wrong.slice(0, 12), [], `${wrong.length} are told wrong`);
});

test("a family that opens later than its login says both ends, and one that is full alone says what the reserve holds the others by (#1751)", async () => {
  const fable = (row, now) => { row.quota.windows.push({ id: FABLE, window: "seven-day", scope: "scoped", usedPercent: 100, resetAt: now + 72 * HOUR, state: "exhausted" }); };
  const both = (s, { row, now }) => { const own = row("claude-own"); fable(own, now); Object.assign(own.quota.windows.find((w) => w.id === "five-hour"), { usedPercent: 100, resetAt: now + HOUR, state: "exhausted" }); Object.assign(own.quota, { state: "exhausted", until: now + 72 * HOUR }); own.credit = null; };
  const late = order("claude-own", both);
  assert.equal(late.family, null, "every model waits now");
  assert.match(late.words, /Its jobs wait, and nothing is billed\. Its Fable models are full until \d+ \w{3} \d/);
  assert.ok(!/ \w{3} \d/.test(wordsOf(late.step.plan)) && !/ \w{3} \d/.test(wordsOf(late.step.wait)), `the other models open first: ${late.words}`);
  const held = order("claude-own", (s, { row, now }) => { const own = row("claude-own"); fable(own, now); own.reservePercent = 20; Object.assign(own.quota.windows.find((w) => w.id === "five-hour"), { usedPercent: 22 }); Object.assign(own.quota, { state: "exhausted", until: now + 72 * HOUR }); });
  assert.equal(held.family, "Fable");
  assert.match(held.words, /and the other Claude models are at the reserve of 20%\..*On those only work you marked for the reserve starts\./);
  const free = order("claude-own", (s, { row, now }) => { const own = row("claude-own"); fable(own, now); own.reservePercent = 80; Object.assign(own.quota, { state: "exhausted", until: now + 72 * HOUR }); });
  assert.match(free.words, /and the other Claude models go on\./); assert.doesNotMatch(free.words, /reserve/);
  const sooner = order("claude-own", (s, at) => { both(s, at); const own = at.row("claude-own"); Object.assign(own.quota.windows.find((w) => w.id === "five-hour"), { resetAt: at.now + 80 * HOUR }); own.quota.until = at.now + 80 * HOUR; });
  assert.doesNotMatch(sooner.words, /Its Fable models/, "a family that opens before the rest has no end of its own to say");
  // The same two on Subscriptions: the login's own line, and what stands behind Each in full.
  const { drawLogins } = await import("./helpers/logins-goldens.mjs"), page = wordsOf(await drawLogins({ logins: both }));
  assert.match(page, /Full until [^,]+, its Fable models until 21 Jul/); assert.match(page, /Claude, own full until \d\d:\d\d UTC/);
});

test("where only marked work may use the credit, Subscriptions says what any other job does (#1751)", async () => {
  const { drawLogins } = await import("./helpers/logins-goldens.mjs");
  assert.match(wordsOf(await drawLogins()), /Claude, work is full, and marked work goes on\. Any other waits\./);
  assert.doesNotMatch(wordsOf(await drawLogins({ logins: (s, { row }) => { row("claude-team").credit.usedBy = "every"; } })), /Any other waits/);
});

test("a page names who pays and up to what: extra usage after the credit, the next login's credit, and the moment a new cycle is certain", () => {
  const listed = (s) => { s.hosts.mini1.logins["claude-own"] = { provider: "anthropic", ownerHost: "mini2" }; s.hosts.mini1.next = { anthropic: ["claude-team", "claude-own"] }; };
  const paid = (credit) => order("claude-team", (s, { row }) => { PLANS["extra usage allowed"](row("claude-team")); Object.assign(row("claude-team").credit, credit); });
  const last = paid({ spent: 100e6, reserved: 0, left: 0 });
  assert.match(last.words, /^Claude, work is full, and paid extra usage pays\. Nothing else can carry the next job, so it goes on past the plan, on your bill, up to \$5\.00 a job\. A job that may spend more is refused\./);
  assert.deepEqual([last.steps.map(({ step }) => step), last.now], [["plan", "credit", "next", "extra", "wait"], "extra"], "the last step before the wait, and only where a person turned it on");
  const first = paid({ usedBy: "marked" });
  assert.deepEqual([first.now, first.by, first.other], ["credit", { id: "claude-team", pays: "credit" }, { id: "claude-team", pays: "extra-usage" }], "never while the credit can carry it");
  assert.match(first.words, /Any other goes on past the plan, on your bill, up to \$5\.00 a job/);
  const next = order("claude-team", (s, { row }) => { listed(s); PLANS.full(row("claude-own")); row("claude-team").credit = creditFixture(NOW, CREDITS["used up"]); }).words;
  assert.match(next, /goes on with the credit of Claude, own\. Its own credit: used up until .*\. The next job takes it, where its own dollar limit fits in what is left/);
  // With nothing left anywhere, the wait ends when the first plan of the list is free, whosever it is.
  const free = order("claude-team", (s, { row }) => { listed(s); PLANS.full(row("claude-own")); row("claude-own").quota.until = row("claude-own").quota.windows[0].resetAt = NOW + HOUR / 2; for (const id of ["claude-team", "claude-own"]) row(id).credit = creditFixture(NOW, CREDITS["used up"]); });
  assert.match(free.step.wait, new RegExp(new Date(NOW + HOUR / 2).toISOString().slice(0, 16))); assert.match(free.words, /nothing in its list can pay/);
  const fresh = order("claude-team", (s, { row }) => { row("claude-team").quota.until = NOW + 5 * 24 * HOUR; row("claude-team").quota.windows[0].resetAt = NOW + 5 * 24 * HOUR; row("claude-team").credit = creditFixture(NOW, CREDITS["a new cycle"]); });
  const sure = new RegExp(new Date(NOW + 30 * HOUR).toISOString().slice(0, 16));
  assert.match(fresh.step.credit, sure, "not used up until the end of the new cycle"); assert.match(fresh.step.wait, sure, "and the wait ends there, before the plan's own");
});

test("no credit and one login: no panel, no number and no column of it", async () => {
  const page = await drawSpend("insights", { payload: fleetPayload() }), breakdown = await drawSpend("insights-breakdown", { payload: fleetPayload("breakdown") });
  assert.equal(panel(page, "p-wspc-credit").trim() + panel(page, "p-wspc-credit").trim(), "");
  assert.ok(!/ncluded credit/.test(wordsOf(panel(page, "p-wspc-days")) + wordsOf(breakdown)));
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
