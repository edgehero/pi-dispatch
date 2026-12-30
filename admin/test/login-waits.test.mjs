/**
 * What a job in line and a run say of the login that pays and of its plan's included credit (issues #1605 and #1606). The engine's own
 * verdicts make the facts, the pages' own loads and words answer, and who reads what is asked of every page there is.
 */
import { loneOf } from "../src/console/project-needs.mjs";
import assert from "node:assert/strict";
import { test } from "node:test";
import { DEFER_CREDIT_WHYS, DEFER_FIELDS, deferHsetArgs, parseDefer } from "@edgehero/pi-dispatch/defer-reasons";
import { CREDIT_WHYS, creditSaid, saidVerdict } from "@edgehero/pi-dispatch/plan-credit";
import { workFactsOf } from "@edgehero/pi-dispatch/work-record";
import { agentReadProjection } from "../src/agent-read.mjs";
import { CONSOLE_SCRIPT } from "../src/console/script.mjs";
import { loadPageData, parsePageQuery, renderPage } from "../src/console/pages.mjs";
import { LOGIN_PASSED } from "@edgehero/pi-dispatch/login-pins";
import { groupLead, groupNames, namedOn, passedParts, passedWords } from "../src/login-how.mjs";
import { capMicrosOf, runLoginOf, runLoginsHtml, runLoginText, subscriptionsReadFor, withCreditHtml } from "../src/console/panels/common.mjs";
import { needsForAgent, waitsNeedingAPerson } from "../src/console/panels/overview.mjs";
import { safeRunOf } from "../src/console/run-api.mjs";
import { explainWait, partsText, waitContextOf, waitForAgent, waitNeedsPerson } from "../src/console/wait-words.mjs";
import { LOGIN_WAITS_DRAW, drawRunsOf, heldToCredit, jobsLogins, onCredit, onLogin, residentWorld, runWorld, signedOut } from "./helpers/login-waits-goldens.mjs";
import { creditFixture, loginsFixture, loginsWork } from "./helpers/logins-fixture.mjs";
import { endedDeps } from "./helpers/run-ended-goldens.mjs";
import { draw as drawResident } from "./helpers/residents-goldens.mjs";
import { Event, parseDocument, runConsoleScript } from "./helpers/script-dom.mjs";

const NOW = Date.UTC(2026, 9, 8, 15, 39, 8), HOUR = 3_600_000, DAY = 24 * HOUR, USD = 1_000_000;
const textOf = (node) => (node?.nodeType === 3 ? node.data : [...(node?.childNodes ?? [])].map(textOf).join(" ")).replace(/\s+/g, " ").trim();
const panel = (html, id) => textOf(parseDocument(html).getElementById(id));
const context = (role, { status, text }, more = {}) => waitContextOf({ subscriptionAuth: status, ...more }, role, NOW, role === "operator" ? text : null);
const full = (over = {}) => ({ jobId: "gh-1", bucket: "check", known: true, state: "delayed", why: "subscription-quota", connection: "claude-team", host: "mini1", resetAt: NOW + HOUR, dueAt: NOW + 60_000, ...over });
const said = (row, ctx) => { const ex = explainWait(row, ctx); return [ex.why, ex.blocker].filter(Boolean).map(partsText).join(" | "); };

// ---- what the engine decides, and what the page says of it ------------------------------------------------------------------

/** The card's table "Before a job starts, with the plan full": each fact, the engine's word for it, and what a person reads. */
const CLAUDE = [{ provider: "anthropic" }], JOB = { maxCostUsd: 2, maxCostMicros: 2 * USD };
const STARTS = [
  ["its limit fits", {}, {}, null],
  ["its limit does not fit", { left: 1_200_000, spent: 98_800_000, reserved: 0 }, {}, "too-little-left", /Less is left of the included credit than this run may spend: \$1\.20/],
  ["No limit", {}, { job: { maxCostUsd: "none" } }, "no-limit", /has no dollar limit of its own/],
  ["it is not marked", {}, { marked: null }, "not-marked", /for automations that are marked for it, and this is none/],
  ["it is turned off here", { usedBy: "every" }, { marked: false }, "turned-off", /This automation is set not to use the plan's included credit/],
  ["what its file says is not known", { usedBy: "every" }, { marked: "unread" }, "automation-unread", /its file was broken, and it may have turned it off/],
  ["it is used up", { left: 0, spent: 100 * USD, reserved: 0 }, {}, "used-up", /used up until its next cycle; its next cycle begins/],
  ["a refusal that may pass", { closed: "refused-for-now", opens: NOW + 3 * HOUR }, {}, "refused-for-now", /asked again a while later; opens again at/],
  ["a new cycle not certain yet", { left: 1 * USD, spent: 99 * USD, reserved: 0, before: 60 * USD, sure: NOW + DAY }, {}, "renewal-pending", /new cycle has just begun.*; (?!null).*2026-10-09/],
  ["the provider closed it", { closed: "provider-closed" }, {}, "provider-closed", /used up, sooner than was counted/],
  ["a count nobody knows", { left: null }, {}, "count-unknown", /not known, so it is closed until a person sets it/],
  ["no key", { key: "missing" }, {}, "key-missing", /key is not stored/],
  ["one key twice", { key: "shared" }, {}, "key-shared", /in another variable of that machine too/],
  ["a refused key", { closed: "key-refused" }, {}, "key-refused", /provider refused the included credit's key/],
  ["models of two providers", {}, { routes: [...CLAUDE, { provider: "openai" }] }, "other-provider", /may call a model of another provider/],
  ["a model with no price", {}, { priced: false }, "no-price", /has no price on the login's machine/],
  ["an always-on session", {}, { job: { ...JOB, kind: "resident" } }, "not-for-this-work", /never spends a plan's included credit/],
];

test("each reason the worker gives for a credit that did not help is what every page says, from the worker's own verdict on the published count", () => {
  const met = new Set();
  for (const [name, credit, of, why, words] of STARTS) {
    const published = creditSaid(creditFixture(NOW, credit));
    const verdict = saidVerdict(published, { job: JOB, provider: "anthropic", routes: CLAUDE, marked: true, ...of });
    assert.equal(verdict.ok ? null : verdict.why, why, name);
    if (why === null) continue;
    met.add(why);
    const logins = loginsFixture(NOW, (s, { row }) => { row("claude-team").credit = published; });
    // The record as the worker writes it and every reader parses it.
    const args = deferHsetArgs({ why: "subscription-quota", host: "mini1", connection: "claude-team", credit: verdict.why, resetAt: NOW + HOUR });
    const record = parseDefer(DEFER_FIELDS.map((field) => (args.indexOf(field) < 0 ? null : args[args.indexOf(field) + 1])));
    assert.equal(record.credit, why, `${name}: the record keeps the word`);
    for (const role of ["operator", "viewer"]) {
      const line = said(full(record), context(role, logins));
      assert.match(line, words, `${name}, ${role}`);
      assert.ok(line.includes(DEFER_CREDIT_WHYS[why]), `${name}: the worker's own sentence`);
      assert.ok(line.includes(role === "operator" ? "Claude, work" : "claude-team"), `${name}: the login it waits for`);
    }
  }
  // The two the verdict over a published credit never gives: no credit at all, said below, and a run that started on the plan.
  assert.deepEqual([...CREDIT_WHYS].filter((why) => !met.has(why)).sort(), ["held-to-plan", "none"]);
});

test("that no credit is set up is said only of an automation marked to use one, on the run's own page too", async () => {
  const logins = loginsFixture(NOW, (s, { row }) => { row("claude-team").credit = null; });
  const triggers = (planCredit) => ({ triggers: { triggers: [{ index: 3, ...(planCredit ? { planCredit: true } : {}) }] } });
  const row = full({ credit: "none", trigger: 3 });
  assert.match(said(row, context("operator", logins, triggers(true))), /No included credit is set up for this login/);
  assert.doesNotMatch(said(row, context("operator", logins, triggers(false))), /included credit/);
  // The run's page reads no triggers file whole: it asks for that one mark.
  const page = async (marked) => {
    const asked = [];
    const waiting = { rows: [{ ...row, jobId: "gh-9" }], truncated: false };
    const fleet = { waiting: async () => waiting, subscriptionAuth: async () => logins.status, runById: async () => ({ missing: true }), jobStatus: async () => ({ found: true, state: "delayed" }), runTriggerUsesCredit: (index) => { asked.push(index); return marked; } };
    const query = parsePageQuery("run", new URLSearchParams({ id: "gh-9" })).query;
    const data = await loadPageData("run", query, { now: () => NOW, fleet, loginText: async () => logins.text }, { role: "operator" });
    assert.deepEqual(asked, [3]);
    return String((await renderPage("run", { session: { name: "ops", role: "operator" }, query, data, readOnly: false })).html);
  };
  assert.match(panel(await page(true), "p-wrl-state"), /Claude, work .*No included credit is set up for this login/);
  assert.doesNotMatch(panel(await page(false), "p-wrl-state"), /included credit/);
});

test("Fleet's Jobs says every reason there is, once a job, for an operator and a viewer", async () => {
  for (const role of ["operator", "viewer"]) {
    const line = panel(String(await LOGIN_WAITS_DRAW[`jobs-logins.${role}`]()), "p-wjc-hall");
    for (const words of Object.values(DEFER_CREDIT_WHYS)) assert.ok(line.includes(words), `${role}: ${words}`);
  }
});

// ---- a login is an id on its machine ----------------------------------------------------------------------------------------

/** Two machines that each keep a login called claude-team: mini1's is well, mini2's is signed out. */
const twins = () => loginsFixture(NOW, (s, { row }) => { s.connections.push({ ...row("claude-team"), ownerHost: "mini2", state: "reauth-required", name: "Claude, old", credit: null }); });

test("a wait is said of the login its machine keeps, not of another machine's login with the same id", () => {
  const logins = twins(), ctx = context("operator", logins);
  assert.match(said(full({ credit: "too-little-left" }), ctx), /Claude, work/);
  assert.equal(waitNeedsPerson(full({ why: "subscription-auth" }), ctx), null, "mini1's is signed in");
  const other = full({ why: "subscription-auth", host: "mini2" });
  assert.equal(waitNeedsPerson(other, ctx), "subscription-sign-in");
  assert.match(said(other, ctx), /Claude, old/);
  // A wait for the login's own machine names it by the machine that keeps it, not by the one that wrote the wait.
  assert.match(said(full({ why: "subscription-owner", host: "mini1", owner: "mini2" }), ctx), /Claude, old, mini2/);
  // Whether the state of every login a wait names was read is asked of that machine's own.
  const waits = (rows) => ({ rows, truncated: false });
  const read = (s, rows) => subscriptionsReadFor({ subscriptionAuth: s }, waits(rows));
  assert.equal(read(logins.status, [other]), true);
  const part = { ...logins.status, state: "partial", connections: logins.status.connections.filter((c) => c.ownerHost !== "mini2") };
  assert.equal(read(part, [other]), false, "mini1's login of that id says nothing of mini2's");
  assert.equal(read(part, [full({ why: "subscription-owner", host: "mini2", owner: "mini1" })]), true, "and a wait for the login's machine asks for that machine's");
});

test("Needs you counts one need a login on its machine, with the first day a job of it ends, and a credit only a person opens as a need of its own", () => {
  const logins = twins();
  const rows = [
    signedOut(NOW, { jobId: "a", connection: "claude-team", host: "mini2", queuedAt: NOW - 2 * HOUR, giveUpAt: NOW + 6 * DAY }), signedOut(NOW, { jobId: "b", connection: "claude-team", host: "mini2", queuedAt: NOW - HOUR, giveUpAt: NOW + 5 * DAY }),
    signedOut(NOW, { jobId: "c", connection: "claude-team", host: "mini1", queuedAt: NOW - HOUR }),
    heldToCredit(NOW, { jobId: "d", queuedAt: NOW - HOUR, credit: "key-refused", resetAt: null, giveUpAt: NOW + 4 * DAY }), heldToCredit(NOW, { jobId: "e", queuedAt: NOW }),
  ];
  const status = structuredClone(logins.status);
  status.connections.find((c) => c.id === "claude-own").credit = creditFixture(NOW, { closed: "key-refused" });
  const s = { subscriptionAuth: status, waiting: { rows, truncated: false } };
  const got = waitsNeedingAPerson(s, NOW).map(({ kind, id, host, count, endsAt }) => [kind, id, host, count, endsAt]);
  assert.deepEqual(got, [["subscription-sign-in", "claude-team", "mini2", 2, NOW + 5 * DAY], ["included-credit", "claude-own", "mini2", 1, NOW + 4 * DAY]], "mini1's is signed in again, and a used-up credit opens by itself");
  // Signed out on both machines: two sign-ins, one on each, for a person to do.
  const both = structuredClone(status);
  both.connections.find((c) => c.id === "claude-team" && c.ownerHost === "mini1").state = "reauth-required";
  assert.deepEqual(waitsNeedingAPerson({ ...s, subscriptionAuth: both }, NOW).filter((n) => n.id === "claude-team").map((n) => [n.host, n.count]), [["mini2", 2], ["mini1", 1]]);
  // Put right since: the worker's next look goes on, so nobody is asked.
  status.connections.find((c) => c.id === "claude-own").credit = creditFixture(NOW);
  assert.deepEqual(waitsNeedingAPerson(s, NOW).map((n) => n.kind), ["subscription-sign-in"]);
  const agent = JSON.stringify(needsForAgent(s, NOW));
  assert.ok(!agent.includes("claude") && !agent.includes("mini2"), agent);
});

test("a run names its login only where there is another to tell it from, by its name for an operator and its id for everyone else", () => {
  const { status, text } = loginsFixture(NOW), record = onLogin();
  const at = (role, connections, more = {}) => ({ role, data: { snapshot: { subscriptionAuth: { connections } }, loginText: role === "operator" ? text : null, ...more } });
  assert.equal(runLoginText(record, at("operator", status.connections)), "Claude, own");
  assert.equal(runLoginText(record, at("viewer", status.connections, { loginText: text })), "claude-own", "names that reached a viewer's page by mistake are not drawn");
  const only = status.connections.filter((c) => c.id === "claude-own");
  assert.equal(runLoginOf(record, at("operator", only)), null, "one login: the page says the plan, as it did");
  assert.equal(runLoginText({ ...record, host: "mini9" }, at("operator", only)), "claude-own", "that id on another machine is another login, whose name is not known");
  // What could not be read is no proof there is one login only; a load that never asked says the plan.
  assert.equal(runLoginText(record, { role: "operator", data: { loginStatus: { connections: null } } }), "claude-own");
  assert.equal(runLoginOf(record, { role: "operator", data: {} }), null);
  assert.equal(runLoginOf({ ...record, logins: undefined }, at("operator", status.connections)), null);
});

// ---- the money of a run on a credit -----------------------------------------------------------------------------------------

test("what a credit paid stands beside the billed amount and is never added to it, and the run's cap is what was set aside of the credit", async () => {
  const words = (...of) => textOf(parseDocument(`<html><body><p id="x">${withCreditHtml(...of)}</p></body></html>`).getElementById("x"));
  assert.equal(words(1_120_000, 420_000), "$1.12 and $0.42 of included credit");
  assert.equal(words(0, 420_000), "$0.42 of included credit");
  assert.equal(words(1_120_000, 0), "$1.12");
  assert.equal(words(0, undefined), "$0.00");
  assert.equal(capMicrosOf(onCredit()), 2 * USD);
  const facts = panel(String(await LOGIN_WAITS_DRAW["run-ended-credit.operator"]()), "p-wr-props");
  assert.match(facts, /On the plan's included credit, \$0\.42/);
  assert.doesNotMatch(facts, /\$0\.00 of its/);
  const work = { v: 1, item: "github:acme/web#1", type: "issue", project: "web", runs: [], spentMicros: 180_000 };
  assert.equal(workFactsOf({ ...work, creditMicros: 420_000 }).creditMicros, 420_000);
  assert.equal(Object.hasOwn(workFactsOf(work), "creditMicros"), false);
});

// ---- the Assistant and the tools ---------------------------------------------------------------------------------------------

test("a tool says which login a job waits for by its id and machine, and what is left by our count, never a name", async () => {
  const logins = loginsFixture(NOW, (s, { row }) => { Object.assign(row("claude-team").credit, { left: 1_200_000 }); });
  const wait = waitForAgent(full({ credit: "too-little-left" }), context("operator", logins));
  assert.deepEqual(wait.login, { id: "claude-team", host: "mini1", includedCredit: { leftMicros: 1_200_000, closed: null } });
  assert.ok(!JSON.stringify(wait).includes("Claude, work"));
  const unknown = loginsFixture(NOW, (s, { row }) => { row("claude-team").credit = creditSaid(creditFixture(NOW, { left: null })); });
  assert.deepEqual(waitForAgent(full({ credit: "count-unknown" }), context("operator", unknown)).login.includedCredit, { leftMicros: null, closed: "count-unknown" }, "a count nobody knows is no zero");
  // One login and no credit: the answer is what it was.
  const one = loginsFixture(NOW, (s) => { s.connections = s.connections.filter((c) => c.id === "claude-team"); s.connections[0].credit = null; });
  assert.equal(Object.hasOwn(waitForAgent(full(), context("operator", one)), "login"), false);
});

test("the run a terminal or a tool asks for carries the ids of its logins and no more", () => {
  const got = safeRunOf("gh-4c2e", { ...onCredit(), logins: [{ provider: "anthropic", id: "claude-own", why: "project", name: "Claude, own", plan: "Claude Ultra" }] });
  assert.deepEqual(got.logins, [{ provider: "anthropic", id: "claude-own", why: "project" }]);
  assert.equal(Object.hasOwn(got, "planCredit"), false);
  assert.equal(Object.hasOwn(safeRunOf("gh-1", { jobId: "gh-1", logins: [{ provider: "nobody", id: "x", why: "default" }] }), "logins"), false);
});

// ---- the form of an always-on automation ------------------------------------------------------------------------------------

test("the login of an always-on automation is a choice of its one form: counted as a change, sent as its logins, and unset for the same as everyone", async () => {
  const edit = async (world) => {
    const w = runConsoleScript(CONSOLE_SCRIPT, String(await drawResident("resident-edit", world)), { url: "/automation/residents/triage/edit" });
    const form = w.document.querySelector('form[data-structured="resident-entry"]');
    const box = form.querySelector('[data-entry="logins.anthropic"]');
    return { w, form, box, bar: form.querySelector("[data-setting-bar]"), pick: (value) => { box.value = value; box.dispatchEvent(new Event("input", { bubbles: true })); } };
  };
  const first = await edit(residentWorld());
  assert.equal(first.bar.hidden, true, "a choice drawn is no change");
  first.pick("claude-own");
  assert.match(textOf(first.bar), /1 change\. Signed in as: .* to Claude, own/);
  first.w.submit(first.form);
  assert.deepEqual(first.w.fetch.calls.at(-1).body.logins, { anthropic: "claude-own" });
  const back = await edit(residentWorld({ chosen: "claude-own" }));
  back.pick("");
  back.w.submit(back.form);
  const body = back.w.fetch.calls.at(-1).body;
  assert.deepEqual([body.logins, body.unset], [undefined, ["logins"]]);
});

test("it is offered only where there is a choice, and says a login its machine does not have", async () => {
  const one = residentWorld(), { status } = loginsFixture(NOW, (s) => { s.connections = s.connections.filter((c) => c.id === "claude-team"); s.hosts = { mini1: { bound: s.hosts.mini1.bound, logins: { "claude-team": s.hosts.mini1.logins["claude-team"] } } }; });
  assert.ok(!String(await drawResident("resident-edit", { ...one, over: { subscriptionAuth: status } })).includes('data-entry="logins.'), "one login: the form as it was");
  assert.match(panel(String(await LOGIN_WAITS_DRAW["resident-edit-login-away.operator"]()), "p-wrec-form"), /mini1, its machine, does not have claude-own: its models do not start there/);
  assert.doesNotMatch(panel(String(await LOGIN_WAITS_DRAW["resident-edit-login-chosen.operator"]()), "p-wrec-form"), /does not have/);
});

// ---- who reads what ----------------------------------------------------------------------------------------------------------

/** What only an operator reads: the names and plans of the fixture, and where a credit's key is kept. */
const SECRET_WORDS = ["Claude, work", "Claude, own", "Claude Max", "Claude Ultra", "ChatGPT Pro", "PI_PLAN_CREDIT_KEY"];

test("nobody but an operator's own page asks what a person called a login: not a viewer's, an agent's or the Assistant's, on any page", async () => {
  const { status, text } = loginsFixture(NOW, (s, { row }) => { row("ultra-main").state = "reauth-required"; });
  const jobs = jobsLogins(NOW);
  const work = {};
  loginsWork(work);
  const snapshot = { ...jobs.snap, ...work, hostBudgets: jobs.snap.hostBudgets, residents: { state: "none", rows: [] }, subscriptionAuth: status };
  const PAGES = [["tasks"], ["parked"], ["jobs"], ["overview"], ["system"], ["fleet"], ["connections"], ["models"], ["models-edit"], ["insights"], ["insights-breakdown"], ["runs"], ["run", { id: "gh-4c2e" }], ["automation"], ["trigger-edit", { index: "1" }], ["host-retire", { name: "mini1" }], ["resident-edit", { name: "triage" }], ["project", { id: "web" }], ["project-home", { id: "web" }], ["secrets"], ["updates"], ["config"]];
  const load = async (page, params, who, asked) => {
    const parsed = parsePageQuery(page, new URLSearchParams(params ?? {}));
    assert.ok(parsed.query, `${page}: ${parsed.refusal}`);
    const ended = endedDeps({ record: onLogin() });
    const fleet = { ...ended.fleet, snapshot: async () => snapshot, waiting: async () => snapshot.waiting, runsPage: async () => ({ runs: [onLogin(), onCredit({ jobId: "gh-2" })], mirror: "ok", next: null }), subscriptionAuth: async () => status };
    const data = await loadPageData(page, parsed.query, { ...ended, fleet, now: () => NOW, loginText: async () => { asked.push(page); return text; } }, who);
    return JSON.stringify(data ?? null);
  };
  const by = {};
  for (const [name, who] of [["operator", { role: "operator" }], ["viewer", { role: "viewer" }], ["agent", { role: "agent" }], ["the Assistant for an operator", { role: "operator", chat: true }], ["the Assistant for a viewer", { role: "viewer", chat: true }]]) {
    by[name] = [];
    for (const [page, params] of PAGES) {
      const data = await load(page, params, who, by[name]);
      if (name !== "operator") for (const word of SECRET_WORDS) assert.ok(!data.includes(word), `${name}, ${page}: ${word}`);
    }
  }
  const { operator, ...others } = by;
  assert.deepEqual(others, { viewer: [], agent: [], "the Assistant for an operator": [], "the Assistant for a viewer": [] });
  for (const page of ["tasks", "parked", "jobs", "overview", "system", "connections", "models", "insights", "runs", "run", "trigger-edit", "host-retire"]) assert.ok(operator.includes(page), `an operator's ${page} asks, or this test proves nothing`);
});

test("no page of these draws a name, a plan or a key's slot for a viewer or an agent, and both read the id", async () => {
  for (const [state, drawn] of Object.entries(LOGIN_WAITS_DRAW)) {
    const html = String(await drawn());
    if (state.endsWith(".viewer")) for (const word of SECRET_WORDS) assert.ok(!html.includes(word), `${state}: ${word}`);
  }
  assert.match(await drawRunsOf({ role: "viewer" }), /on claude-own/);
  const agent = JSON.stringify(agentReadProjection({ run: { record: onCredit() } }));
  assert.ok(agent.includes("claude-own") && !SECRET_WORDS.some((word) => agent.includes(word)), agent);
});

test("a read of the names that fails costs the names alone, and one of the logins says the id", async () => {
  const world = runWorld({ record: onLogin() });
  const page = async (more) => {
    const query = parsePageQuery("run", new URLSearchParams({ id: "gh-4c2e" })).query;
    const deps = endedDeps({ ...world, ...more });
    const data = await loadPageData("run", query, deps, { role: "operator" });
    return panel(String((await renderPage("run", { session: { name: "ops", role: "operator" }, query, data, readOnly: false })).html), "p-wr-props");
  };
  assert.match(await page({}), /on Claude, own/);
  assert.match(await page({ loginText: async () => { throw new Error("ETIMEDOUT"); } }), /on claude-own/);
  assert.match(await page({ fleet: { ...world.fleet, subscriptionAuth: async () => { throw new Error("ETIMEDOUT"); } } }), /on Claude, own/);
});

test("a credit that waits for a person is a subscription's and no project's, as the sign-in and the plan's use are", () => {
  assert.deepEqual(loneOf(["included-credit", "subscription-sign-in", "subscription-used"].map((kind) => ({ kind }))), { whose: ["a subscription"], work: 0 });
});

// ---- why that login (#1778) ---------------------------------------------------------------------------------------------------

test("a wait says which other logins it passed over and why, by name for an operator alone, and an agent reads none of it", () => {
  const logins = loginsFixture(NOW), row = full({ passed: [{ id: "claude-own", why: "full", until: NOW + 2 * HOUR }, { id: "claude-c", why: "not-allowed", until: null }] });
  const operator = said(row, context("operator", logins)), viewer = said(row, context("viewer", logins));
  assert.match(operator, /\. Of the others, Claude, own is full until [^.]*17:39[^.]* and claude-c is not for this work/);
  assert.match(viewer, /\. Of the others, claude-own is full until/, "an id is exact, and gets no capital");
  assert.doesNotMatch(viewer, /Claude, own/);
  const agent = said(row, context("agent", logins));
  assert.doesNotMatch(agent, /claude-own|claude-c|is full until|not for this work/i);
  assert.doesNotMatch(said(full(), context("operator", logins)), /not for this work|is full until/, "nothing is said where nothing was passed over");
});

test("a run says why it was that login: the most room, its group's hours, or the order, and every other with a word of its own", () => {
  const logins = loginsFixture(NOW), record = onLogin(), view = { role: "operator", data: { snapshot: { subscriptionAuth: { connections: logins.status.connections } }, loginText: logins.text } };
  const text = (how, why = "next") => textOf(parseDocument(`<html><body><p id="x">${runLoginsHtml({ ...record, logins: record.logins.map((one) => ({ ...one, why, ...(how && { how }) })) }, view)}</p></body></html>`).getElementById("x"));
  assert.match(text({ by: "room", passed: [{ id: "claude-team", why: "less-room" }, { id: "claude-c", why: "not-allowed" }] }), /has less room,? and claude-c is not for this work$/);
  assert.match(text({ by: "room", passed: [{ id: "claude-team", why: "less-room" }] }), /^Claude, own, it had the most room: .+ has less room$/);
  assert.equal(text({ by: "hours", passed: [] }), "Claude, own, its group puts it first at that hour");
  assert.match(text({ by: "order", passed: [{ id: "claude-team", why: "full", until: NOW }] }), /^Claude, own, the next one, as the one before it was full: .+ is full until [^:]*15:39/);
  assert.equal(text(null, "project"), "Claude, own, its project chose it");
  for (const why of LOGIN_PASSED) assert.notEqual(passedWords([{ id: "a", why }]), "", why);
  assert.match(passedWords(Array.from({ length: 9 }, (_, i) => ({ id: `l${i}`, why: "full" }))), /5 more could not take it/);
});

test("a login another machine named is not called that where this one has a login of its own with that id", () => {
  const names = [{ id: "claude-team", host: "mini1", name: null }, { id: "claude-team", host: "mini2", name: "Claude, the client's" }, { id: "claude-b", host: "mini2", name: "Claude, b" }];
  assert.deepEqual([namedOn(names, "claude-team", "mini1"), namedOn(names, "claude-team", "mini2"), namedOn(names, "claude-b", "mini1"), namedOn(names, "claude-z", "mini1")], [null, "Claude, the client's", "Claude, b", null]);
});

test("an end that is past is not said, and a time and an id are drawn as every other one of a page", () => {
  const passed = [{ id: "claude-a", why: "full", until: NOW }, { id: "claude-b", why: "full", until: NOW + HOUR }];
  assert.deepEqual(passedParts(passed, { now: NOW + 1 }), [{ login: "claude-a" }, { text: " is full" }, { text: " and " }, { login: "claude-b" }, { text: " is full" }, { text: " until " }, { at: NOW + HOUR }]);
  const waits = explainWait(full({ passed }), context("viewer", loginsFixture(NOW)));
  assert.ok(waits.blocker.some((part) => part.time === NOW + HOUR), JSON.stringify(waits.blocker));
});

test("an agent reads who chose a run's login and never why it was no other, on the run and on a waiting job", () => {
  const how = { by: "room", passed: [{ id: "alice-private", why: "full", until: NOW }] };
  const out = agentReadProjection({ run: { logins: [{ provider: "anthropic", id: "claude-own", why: "next", how }] }, job: { why: "subscription-quota", passed: how.passed }, applies: { how } });
  assert.deepEqual(out.run.logins, [{ provider: "anthropic", id: "claude-own", why: "next" }]);
  assert.doesNotMatch(JSON.stringify(out), /alice-private|"passed"|"how"/);
});

test("logins that are on no list with it are named once for all, hours are said where the order is, and an agent is not told that a plan was full", () => {
  assert.equal(passedWords([{ id: "a", why: "full", until: null }, { id: "b", why: "not-listed" }, { id: "c", why: "not-listed" }]), "a is full; b and c can't take over from it: no list of next logins has them together");
  assert.equal(groupLead({ hours: [{}] }, ["a", "b"]), "First a, then b, and at some hours another one first");
  assert.equal(groupNames({ prefer: "room" }, ["a", "b"]), "the one with the most room of a and b");
  const record = onLogin(), logins = loginsFixture(NOW), view = (role) => ({ role, data: { snapshot: { subscriptionAuth: { connections: logins.status.connections } } } }), run = { ...record, logins: record.logins.map((one) => ({ ...one, why: "next", how: { by: "room", passed: [] } })) };
  assert.match(String(runLoginsHtml(run, view("viewer"))), /it had the most room/);
  assert.match(String(runLoginsHtml(run, view("agent"))), /its list of next logins chose it/); assert.doesNotMatch(String(runLoginsHtml(run, view("agent"))), /was full|most room/);
});
