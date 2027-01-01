/**
 * How full each plan is, the same on every page and in the terminal (issue #1746): the number a provider gave with the time it was read, ChatGPT without
 * one, and what each reader gets.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { NOW } from "../../launch/fixture-deployment.mjs";
import { PAGES, PLAN_PAGES, loadPageData } from "../src/console/pages.mjs";
import { plansApi } from "../src/console/plans-api.mjs";
import { planWatch, planWatchLines } from "../src/console/panels/plan-watch.mjs";
import { plansPart } from "../src/console/panels/plans-part.mjs";
import { explainWait } from "../src/console/wait-words.mjs";
import { agentReadProjection } from "../src/agent-read.mjs";
import { subscriptionAuthForAgent, subscriptionAuthView } from "../src/subscription-auth-view.mjs";
import { agentsReady, drawLogins } from "./helpers/logins-goldens.mjs";
import { loginsFixture } from "./helpers/logins-fixture.mjs";
import { drawModels, modelsSnapshot } from "./helpers/models-goldens.mjs";
import { agentJobsUsed, agentsOff, agentsUsed, chatgptFull, plansUsed } from "./helpers/plan-use-fixture.mjs";
import { drawSpend } from "./helpers/spend-goldens.mjs";

const HOUR = 3_600_000, DAY = 24 * HOUR;
const wordsOf = (html) => String(html).replace(/<script[^]*?<\/script>/g, " ").replace(/<[^>]+>/g, " ").replace(/&#39;/g, "'").replace(/\s+/g, " ").replace(/ ([.,;])/g, "$1");
const panel = (page, id) => { const at = String(page).indexOf(`id="${id}"`); assert.ok(at > 0, `the page has ${id}`); return String(page).slice(at, String(page).indexOf("</section>", at)).replace(/^[^>]*>/, ""); };
const data = (change, role = "operator") => {
  const { status, text } = loginsFixture(NOW, change), auth = subscriptionAuthView(status, { now: NOW });
  return { role, now: NOW, data: { now: NOW, subscriptionAuth: role === "agent" ? subscriptionAuthForAgent(auth) : status, snapshot: { subscriptionAuth: status, triggers: { triggers: [] } }, ...(role === "operator" ? { loginText: text } : {}) } };
};
const spend = (change, role = "operator") => { const { status, text } = loginsFixture(NOW, change); return drawSpend("insights", { role, plans: status, loginText: text }); };
const models = async (name, change, role = "operator") => {
  const { status, text } = loginsFixture(NOW, change), auth = subscriptionAuthView(status, { now: NOW });
  return String(await drawModels(name, { role, change: (m) => { m.subscriptionAuth = auth; m.keyReads = []; }, data: { ...(role === "agent" ? {} : { snapshot: { ...modelsSnapshot(), subscriptionAuth: status } }), ...(role === "operator" ? { loginText: text } : {}) } }));
};
/** Every bar of a page by its label for a screen reader, without which plan it is of: two pages name a plan their own way. */
const bars = (html) => [...String(html).matchAll(/aria-label="([^"]* used(?:, an old number)?)"/g)].map(([, label]) => label.replace(/&#39;/g, "'"));

test("a plan has the same number on Subscriptions, Connections, Models, Change models, Spend and in the terminal", async () => {
  const pages = {
    subscriptions: panel(await drawLogins({ logins: plansUsed }), "p-wlgc-each"), models: panel(await models("models-all", plansUsed), "p-wm2-plans"),
    change: panel(await models("models-edit", plansUsed), "p-wmec-quota"), front: panel(await models("models", plansUsed), "p-wpls-plans"), spend: await spend(plansUsed),
  };
  const said = plansApi(data(plansUsed)).plans.map((plan) => `${plan.name} ${plan.read} ${plan.lines.join(" ")}`).join(" ");
  for (const [name, page] of Object.entries({ ...pages, said })) {
    const words = wordsOf(page);
    for (const share of ["38%", "61%", "84%", "44%"]) assert.ok(words.includes(share), `${name} has ${share}: ${words}`);
    assert.ok(words.includes("Week, Fable only"), `${name} names the limit of one family`);
  }
  // Connections has room for the two fullest of each.
  const front = wordsOf(panel(await drawLogins({ page: "connections", logins: plansUsed }), "p-wcc-subs"));
  for (const share of ["61%", "84%", "44%"]) assert.ok(front.includes(share), front);
  const times = (html) => new Set([...String(html).matchAll(/read (?:<[^>]+>)*([0-9A-Z][^<,]*)/g)].map(([, at]) => at.trim()));
  // The two fixtures have a clock each: Connections and Subscriptions one, the pages of Spend another.
  for (const name of ["change", "front", "spend"]) assert.deepEqual(times(pages[name]), times(pages.models), `${name} says the same times`);
  assert.equal(times(pages.models).size, 2);
});

test("ChatGPT has no bar, no percent and no room on any page, and says what is known", async () => {
  for (const change of [plansUsed, chatgptFull]) {
    const alone = (s, tools) => { change(s, tools); s.connections = s.connections.filter((row) => row.provider === "openai"); for (const row of s.connections) row.credit = null; for (const host of Object.values(s.hosts)) host.logins = Object.fromEntries(Object.entries(host.logins).filter(([id]) => id === "chatgpt-main")); };
    const pages = { subscriptions: panel(await drawLogins({ logins: alone }), "p-wlgc-each"), connections: panel(await drawLogins({ page: "connections", logins: alone }), "p-wcc-subs"), models: panel(await models("models-all", alone), "p-wm2-plans"), change: panel(await models("models-edit", alone), "p-wmec-quota") };
    for (const [name, page] of Object.entries(pages)) {
      assert.deepEqual(bars(page), [], name); assert.doesNotMatch(wordsOf(page).replace("from 10% to 100%", ""), /\d%|has room/, name);
    }
    assert.match(wordsOf(pages.subscriptions), /OpenAI gives apps no number\. pi-dispatch did 53 runs on it in 7 days/);
    assert.match(pages.subscriptions, /href="https:\/\/chatgpt\.com\/[^"]*"/);
  }
  const full = wordsOf(panel(await drawLogins({ logins: chatgptFull }), "p-wlgc-each"));
  assert.match(full, /OpenAI did not say until when\. One run tries it again at/); assert.match(full, /OpenAI does not say which/);
});

test("a number of more than 5 minutes ago is grey, and Read again is offered beside it to an operator alone", async () => {
  const page = panel(await drawLogins({ logins: plansUsed }), "p-wlgc-each");
  const own = page.slice(page.indexOf("Claude, own")), team = page.slice(page.indexOf("Claude, work"), page.indexOf("Claude, own"));
  assert.match(own, /tone-old/); assert.match(own, /Read again/); assert.doesNotMatch(team, /tone-old|Read again/);
  assert.doesNotMatch(panel(await drawLogins({ logins: plansUsed, role: "viewer" }), "p-wlgc-each"), /Read again|chatgpt\.com/);
});

test("Google opened has each model's part, its week and its last day; ChatGPT opened has its runs and what counts for it", async () => {
  const page = wordsOf(panel(await drawLogins({ logins: plansUsed }), "p-wlgc-each"));
  for (const said of ["Which models used it gemini-4-neon 70% of what was used gemini-3.5-flash-lite 30% of what was used", "What you use in Gemini yourself", "Google asks for it every week", "Until 9 Jan", "See what uses it", "9 of them today", "Last worked", "Last full on", "For 2h", "Keep some of it for yourself"]) assert.ok(page.includes(said), `${said} in ${page}`);
  // Issue #1874: right after one question, all of the little that was used went to one model, and no page calls that one full.
  const first = panel(await drawLogins({ logins: (s, at) => { plansUsed(s, at); const { reading } = at.row("ultra-main").use; reading.windows[0].usedPercent = 0; reading.models = [{ id: "gemini-4-neon", usedPercent: 100 }]; } }), "p-wlgc-each"), from = first.indexOf("Which models used it");
  assert.match(wordsOf(first.slice(from)), /^Which models used it gemini-4-neon 100% of what was used What you use in Gemini yourself/); assert.doesNotMatch(first.slice(from), /class="pbar|tone-failed/);
  // The end Google named is that day, in place of the week from the sign-in.
  const named = wordsOf(panel(await drawLogins({ logins: (s, at) => { plansUsed(s, at); at.row("ultra-main").loginEnds = { basis: "said", from: at.now + 2 * 86_400_000, to: at.now + 2 * 86_400_000 }; } }), "p-wlgc-each"));
  assert.match(named, /Sign in again on (?:\w+ )?20 Jul[^]*Google named this end/);
  assert.doesNotMatch(named, /Google asks for it every week/);
  // Once it passed, every place says that it has ended, and none that it still works or that nothing waits.
  const past = (s, at) => { plansUsed(s, at); at.row("ultra-main").loginEnds = { basis: "said", from: at.now - 600_000, to: at.now - 600_000, short: true }; };
  const each = wordsOf(panel(await drawLogins({ logins: past }), "p-wlgc-each")), when = wordsOf(await drawLogins({ page: "connections-sign-in", logins: past }));
  assert.match(each, /Its sign-in has ended Google named this end/); assert.match(each, /Ended at 15:40 UTC/);
  assert.match(when, /Google: its sign-in has ended[^]*A person has to sign in again\./); assert.match(when, /Ended at 15:40 UTC/);
  for (const page of [each, when]) assert.doesNotMatch(page.slice(page.indexOf("Google")), /still works|expected to end/i);
});

test("a plan asks for a look when it is full or from 80% used, and Google from two weeks before its last day, with what has no other model", () => {
  const kinds = (change, over = {}) => planWatch({ ...data(change), ...over }).map((row) => row.kind);
  assert.deepEqual(kinds(plansUsed), ["plan-high"]); assert.deepEqual(kinds(chatgptFull), ["plan-full", "plan-high"]);
  assert.match(wordsOf(planWatch(data(chatgptFull))[0].small), /OpenAI did not say until when\. The next try is/);
  const late = data(plansUsed); late.now = late.data.now = Date.parse("2026-12-29T09:00:00Z");
  late.data.snapshot.triggers.triggers = [{ index: 0, name: "Fix api issues", provider: "google-ai-ultra", model: "gemini-4-neon" }, { index: 1, name: "Nightly", modelSelection: { candidates: ["google-ai-ultra/gemini-4-neon", "openai/gpt-6.2-sol"] } }, { index: 2, name: "Other", provider: "anthropic" }];
  const ends = planWatch(late).find((row) => row.kind === "plan-ends");
  assert.match(wordsOf(ends.title), /Google AI Ultra may stop after 9 Jan/); assert.match(ends.small, /2 automations can run on it\. Fix api issues has no other model, so its jobs would wait/);
  assert.match(wordsOf(planWatchLines(data(plansUsed))), /84% of its week, Fable only/);
  assert.deepEqual(planWatch(data(plansUsed, "agent")), [], "an agent's page names no plan");
});

test("a number that only shows, Google's, never says that jobs wait for it, and a limit the newest answer left out says when it was read", async () => {
  const change = (s, tools) => {
    plansUsed(s, tools); const { row, now } = tools;
    row("ultra-main").use.reading.windows[0] = { ...row("ultra-main").use.reading.windows[0], usedPercent: 100, state: "exhausted" };
    row("claude-team").use.reading.windows[2].at = now - 2 * HOUR;
  };
  const [full, ...others] = planWatch(data(change)); assert.equal(full.kind, "plan-full");
  assert.match(wordsOf(full.small), /By its number alone: no job waits for it until Google refuses one/); assert.doesNotMatch(wordsOf(full.small), /Its jobs wait/);
  assert.deepEqual(others, [], "an old number is no warning");
  const page = panel(await drawLogins({ logins: change }), "p-wlgc-each"), team = page.slice(page.indexOf("Claude, work"), page.indexOf("Claude, own"));
  assert.match(wordsOf(team), /Fable only 84% read \d\d:\d\d/); assert.equal(bars(team).filter((label) => /an old number/.test(label)).length, 1);
  assert.match(plansApi(data(change)).plans[0].lines.join(" "), /Fable only: 84%, read \d\d:\d\d/);
});

test("a page with a plan asks for a new number when a person opens it, never for an agent, and is drawn whatever that does", async () => {
  for (const name of PLAN_PAGES) assert.ok(Object.hasOwn(PAGES, name), name);
  const asked = async (name, who, planLook) => { let n = 0; await loadPageData(name, {}, { now: () => NOW, env: {}, planLook: () => { n += 1; return planLook?.(); } }, who).catch(() => {}); return n; };
  assert.equal(await asked("connections-subscriptions", { role: "operator" }), 1); assert.equal(await asked("models", { role: "viewer" }, () => Promise.reject(new Error("no Valkey"))), 1);
  assert.equal(await asked("models", { role: "agent" }), 0); assert.equal(await asked("models", { role: "operator", chat: true }), 0); assert.equal(await asked("runs", { role: "operator" }), 0);
  // `GET /api/spend` is read as a viewer whatever the token, an agent's too, and a dashboard asks for it all day. `/plans` in the terminal is a person.
  assert.equal(await asked("insights", { role: "viewer" }), 1); assert.equal(await asked("insights", { role: "viewer", dashboard: true }), 0); assert.equal(await asked("connections-subscriptions", { role: "viewer", dashboard: true }), 1);
});

test("the terminal's answer has a person's plans, names for an operator alone, and nothing for an agent", () => {
  const plans = (role) => plansApi(data(chatgptFull, role));
  assert.deepEqual(plans("operator").plans.map((plan) => plan.name).slice(0, 2), ["Claude, work", "Claude, own"]);
  const viewer = JSON.stringify(plans("viewer")); assert.doesNotMatch(viewer, /Claude, work|Claude Max/); assert.match(viewer, /claude-team/);
  assert.equal(plans("agent"), null);
  assert.equal(plansApi({ role: "operator", now: NOW, data: { now: NOW, subscriptionAuth: { state: "unavailable", partial: true, connections: [] }, snapshot: null } }), null);
  const chat = plans("operator").plans.find((plan) => plan.provider === "openai"); assert.doesNotMatch(chat.lines.join(" "), /%/); assert.match(chat.lines.join(" "), /did not say until when/);
});

test("a job that waits for a full ChatGPT says when the next try is, and one with an end says that", () => {
  const { status } = loginsFixture(NOW, chatgptFull), connections = subscriptionAuthView(status, { now: NOW }).connections;
  const words = (row, role = "operator") => JSON.stringify(explainWait({ known: true, bucket: "check", why: "subscription-quota", connection: "chatgpt-main", host: "mini1", ...row }, { now: NOW, role, connections }));
  assert.match(words({ resetAt: null }), /did not say until when\. The next try is at/); assert.doesNotMatch(words({ resetAt: NOW + HOUR }), /next try/);
  assert.doesNotMatch(words({ resetAt: null }, "agent"), /next try/);
});

test("a login's machine that is off keeps its last number, grey, with its time", () => {
  const view = data(plansUsed), away = { id: "claude-far", provider: "anthropic", ownerHost: "mini9", state: "unknown", use: { reading: { observedAt: NOW - 2 * DAY, windows: [{ window: "seven-day", scope: "account", name: null, usedPercent: 71, resetAt: NOW + DAY, state: "available" }], models: [] }, failedAt: null, full: null, runs7d: null, runsToday: null, workedAt: null } };
  view.data.subscriptionAuth.away = [away];
  const html = String(plansPart(view).list); assert.match(wordsOf(html), /claude-far on mini9.*71%/); assert.match(wordsOf(html), /its machine is off/); assert.ok(bars(html).some((label) => /71% used, an old number/.test(label)));
});

test("REQ-AGENT-USE-SHOWN: Antigravity's limits stand by its machine, apart from every login, on Subscriptions, Models and in the terminal (#1778)", async () => {
  const page = await drawLogins({ logins: agentsUsed() }), own = wordsOf(panel(page, "p-wlgc-agent"));
  assert.match(own, /Antigravity on mini1.*5 hours, Gemini models only.*82%.*Week, Gemini models only.*35%.*it stops: Google AI credits are off/);
  assert.match(own, /Antigravity on mini2.*It gave no number, so how much is used is not known\. When a limit is full it goes on with Google AI credits\. Whether jobs run with it there is not known\./);
  assert.match(own, /Antigravity on mini9.*asked .*, its machine is off.*It said that nobody is signed in to it there\. Whether it uses Google AI credits once it is full is not known\. Whether jobs run with it there is not known\./);
  assert.equal(own.split("Whether jobs run with it there is not known.").length, 4);
  // Issue #1843: what each machine says of its jobs, which have a sign-in of their own there.
  const told = wordsOf(panel(await drawLogins({ logins: agentsUsed(), work: agentsReady }), "p-wlgc-agent"));
  assert.match(told, /Antigravity on mini1.*mini1 runs jobs with it Signed in since .*Nobody signed in for the jobs of mini2/); assert.match(told, /Jobs have a sign-in of their own on each machine.*On the same account both use the same limits\. Jobs never use Google AI credits\./);
  assert.equal(bars(panel(page, "p-wlgc-agent")).length, 2, "no bar without a number");
  assert.doesNotMatch(wordsOf(panel(page, "p-wlgc-each")), /Antigravity|82%/, "never in the row of a login");
  const listed = wordsOf(panel(await models("models-all", agentsUsed()), "p-wm2-plans"));
  for (const words of [/Antigravity on mini1/, /82%/, /Whether jobs run with it there is not known/, /Google AI credits are off/]) assert.match(listed, words);
  const said = plansApi(data(agentsUsed())).plans.filter((plan) => plan.name.startsWith("Antigravity"));
  assert.deepEqual(said.map((plan) => [plan.name, plan.provider]), [["Antigravity on mini1", "google"], ["Antigravity on mini2", "google"], ["Antigravity on mini9", "google"]]);
  assert.match(said[0].lines.join("; "), /5 hours, Gemini models only: 82%.*; Week, Gemini models only: 35%.*; When a limit is full it stops: Google AI credits are off\. Whether jobs run with it there is not known/);
  assert.match(said[2].lines[0], /nobody is signed in/); assert.equal(said[2].lines[1], "its machine is off");
});

test("an answer of Antigravity that nobody can read is not known, one that nobody used is at 0% without a reset, one without it has no panel, and an agent reads nothing of it", async () => {
  const today = wordsOf(panel(await drawLogins({ logins: agentsUsed({ states: false }) }), "p-wlgc-agent"));
  assert.match(today, /how much is used is not known/); assert.doesNotMatch(today, /%|has room/);
  const unused = panel(await drawLogins({ logins: agentsUsed({ unused: true }) }), "p-wlgc-agent");
  assert.equal(bars(unused).length, 4); assert.match(wordsOf(unused), /5 hours, Gemini Models only ?0%/); assert.match(wordsOf(unused), /Week, Claude and GPT models only ?0%/); assert.doesNotMatch(wordsOf(unused), /resets|not known since/);
  assert.doesNotMatch(await drawLogins({ logins: plansUsed }), /Antigravity/);
  assert.match(wordsOf(panel(await drawLogins({ role: "viewer", logins: agentsUsed() }), "p-wlgc-agent")), /82%/, "it names no login, so a viewer reads it as it is");
  assert.doesNotMatch(await drawLogins({ role: "agent", logins: agentsUsed() }), /Antigravity|82%/);
  assert.doesNotMatch(await models("models-all", agentsUsed(), "agent"), /Antigravity/);
  const { status } = loginsFixture(NOW, agentsUsed());
  assert.doesNotMatch(JSON.stringify([agentReadProjection({ subscriptionAuth: status }), subscriptionAuthForAgent(subscriptionAuthView(status, { now: NOW }))]), /antigravity|Gemini models/i);
  // A machine whose word is damaged is none, and one that is off is gone after a week, as a login is.
  const odd = subscriptionAuthView({ ...status, agentUse: { mini1: { antigravity: { state: "fine" }, other: { state: "signed-in" } }, "<b>": status.agentUse.mini1, mini9: { antigravity: { ...status.agentUse.mini9.antigravity, askedAt: NOW - 40 * DAY } } } }, { now: NOW });
  assert.equal(odd.agents, undefined);
});

test("Antigravity that is on a machine and not turned on is said with the line that does it, to an operator alone (#1841)", async () => {
  const page = await drawLogins({ logins: agentsOff({ only: true }) }), own = panel(page, "p-wlgc-agent");
  assert.match(wordsOf(own), /Antigravity is on mini1 ?Its limits are not shown yet\. Put this line in the ?\.env of mini1 and start its worker again\. ?PI_ANTIGRAVITY_BIN=\/Users\/me\/\.local\/bin\/agy ?Copy ?The worker then asks it how full it is, while a page like this one is open\./);
  assert.doesNotMatch(wordsOf(own), /%|not read yet|could not be read|month that pi draws from/);
  // No line of it where no path may be shown, was read, or fits on one.
  const viewer = wordsOf(panel(await drawLogins({ role: "viewer", logins: agentsOff({ only: true }) }), "p-wlgc-agent"));
  assert.match(viewer, /Its limits are not shown yet\. An operator can turn that on\./); assert.doesNotMatch(viewer, /\/Users|\.env/);
  for (const text of [null, undefined]) assert.match(wordsOf(panel(await drawLogins({ logins: agentsOff({ only: true }), ...(text === null ? { text } : { text: { connections: [] } }) }), "p-wlgc-agent")), /Set PI_ANTIGRAVITY_BIN in the ?\.env of mini1 to where it is, and start its worker again\./);
  const quoted = (s, tools) => { agentsOff({ only: true })(s, tools); s.agentUse.mini1.antigravity.path = "/Users/it's me/agy"; };
  assert.match(wordsOf(panel(await drawLogins({ logins: quoted }), "p-wlgc-agent")), /Set PI_ANTIGRAVITY_BIN in/);
  // Models leads to it, and it is in no list of plans, on no other page and not in the terminal.
  for (const [name, id] of [["models", "p-wpls-plans"], ["models-all", "p-wm2-plans"]]) {
    const drawn = panel(await models(name, agentsOff({ only: true })), id);
    assert.match(wordsOf(drawn), /Antigravity is on mini1\. Its limits are not shown yet\. Subscriptions says how to show them\./, name);
    assert.match(drawn, /href="\/settings\/connections\/subscriptions#p-wlgc-agent"/);
    assert.doesNotMatch(wordsOf(panel(await models(name, plansUsed), id)), /Antigravity/, "a machine without it has no word more");
  }
  assert.deepEqual(plansApi(data(agentsOff({ only: true }))).plans.filter((plan) => plan.agent), []);
  assert.doesNotMatch(await drawLogins({ role: "agent", logins: agentsOff() }), /Antigravity|\.env/);
  assert.doesNotMatch(await models("models-all", agentsOff(), "agent"), /Antigravity/);
  const { status } = loginsFixture(NOW, agentsOff());
  assert.doesNotMatch(JSON.stringify([agentReadProjection({ subscriptionAuth: status }), subscriptionAuthForAgent(subscriptionAuthView(status, { now: NOW }))]), /antigravity|agentsOff/i);
  // A machine that is off can't be mended now, and says nothing of one it did not turn on.
  assert.equal(subscriptionAuthView({ ...status, agentUse: { mini9: status.agentUse.mini1 } }, { now: NOW }).agentsOff, undefined);
  const twice = subscriptionAuthView(status, { now: NOW });
  assert.deepEqual(subscriptionAuthView(twice, { now: NOW }).agentsOff, [{ agent: "antigravity", host: "mini1" }]);
});

test("who signed in for the jobs in the console sees the limits of that sign-in, with no file to change (#1896)", async () => {
  const page = await drawLogins({ logins: agentJobsUsed(), work: (s) => agentsReady(s, { mini1: "ready", mini2: "ready" }) }), own = panel(page, "p-wlgc-agent");
  assert.match(wordsOf(own), /Antigravity on mini1, for jobs ?read .*5 hours, Gemini Models only ?12%.*Week, Gemini Models only ?4%.*Jobs never use Google AI credits\. ?Antigravity on mini2, for jobs ?being asked now, reload in a moment/);
  assert.equal(bars(own).length, 2); assert.doesNotMatch(own, /PI_ANTIGRAVITY_BIN|\.env|not shown yet|data-agent-path|Antigravity is on/);
  assert.doesNotMatch(wordsOf(panel(await drawLogins({ logins: agentJobsUsed() }), "p-wlgc-agent")), /\.env|Antigravity is on/, "also where the machine's own row was not read");
  // A program of the machine's own answers for its own sign-in: two rows, since it can be two accounts.
  const two = wordsOf(panel(await drawLogins({ logins: agentJobsUsed({ own: true }) }), "p-wlgc-agent"));
  assert.match(two, /Antigravity on mini1 ?read .*82%.*Antigravity on mini1, for jobs ?read .*12%/);
  for (const [name, id] of [["models-all", "p-wm2-plans"]]) assert.match(wordsOf(panel(await models(name, agentJobsUsed()), id)), /Antigravity on mini1, for jobs.*12%/);
  const plans = plansApi(data(agentJobsUsed())).plans.filter((plan) => plan.agent);
  assert.deepEqual(plans.map((plan) => plan.name), ["Antigravity on mini1, for jobs", "Antigravity on mini2, for jobs"]);
  assert.match(plans[0].lines.join("; "), /5 hours, Gemini Models only: 12%.*; Week, Gemini Models only: 4%.*; Jobs never use Google AI credits\./);
  assert.deepEqual([plans[1].read, plans[1].lines], ["being asked now, reload in a moment", ["Jobs never use Google AI credits."]]);
  assert.match(wordsOf(panel(await drawLogins({ role: "viewer", logins: agentJobsUsed() }), "p-wlgc-agent")), /12%/);
  assert.doesNotMatch(await drawLogins({ role: "agent", logins: agentJobsUsed() }), /Antigravity|12%/);
  const { status } = loginsFixture(NOW, agentJobsUsed());
  assert.doesNotMatch(JSON.stringify([agentReadProjection({ subscriptionAuth: status }), subscriptionAuthForAgent(subscriptionAuthView(status, { now: NOW }))]), /antigravity|Gemini models/i);
  const once = subscriptionAuthView(status, { now: NOW });
  assert.deepEqual(subscriptionAuthView(once, { now: NOW }).agents, once.agents, "a view that is read again says the same");
});

test("each way the sign-in of the jobs can answer has its own words (#1896)", async () => {
  const said = async (state) => { const logins = agentJobsUsed({ state }); return [wordsOf(panel(await drawLogins({ logins }), "p-wlgc-agent")), plansApi(data(logins)).plans.filter((plan) => plan.agent)[0].lines.join("; ")]; };
  for (const [state, words] of [
    [{ state: "signed-out", reading: null }, /Google says this sign-in has ended\. Sign in again\./], [{ state: "failed", failedAt: NOW - 60_000, reading: null }, /It gave no answer\. It is asked again by itself\./],
    [{ state: "not-tried", reading: null, askedAt: null }, /Shown once it was tried out there, before the first job\./], [{ failedAt: NOW - 60_000, reading: null }, /It gave no number, so how much is used is not known\./],
  ]) for (const text of await said(state)) { assert.match(text, words); assert.doesNotMatch(text, /%|being asked now/); }
  const [old] = await said({ state: "failed", failedAt: NOW - 60_000 });
  assert.match(old, /12%.*It gave no answer/, "the last number stays beside it");
  // An old number is asked again by this very look, and the page says so; a new one, and one of a machine that is off, is not.
  const late = (away) => (s, tools) => { agentJobsUsed({ state: {} })(s, tools); const row = s.agentUse.mini1; row.antigravityJobs.reading.observedAt = tools.now - 24 * 60_000; if (away) s.agentUse = { mini9: row }; };
  for (const [logins, asks] of [[late(false), true], [late(true), false], [agentJobsUsed({ state: {} }), false]]) for (const text of [wordsOf(panel(await drawLogins({ logins }), "p-wlgc-agent")), plansApi(data(logins)).plans.filter((plan) => plan.agent)[0].read]) assert.equal(/read .*, asked again now, reload in a moment/.test(text), asks, text);
  // Before the worker wrote its first word, and where nobody signed in yet.
  const first = async (state, role = "operator") => wordsOf(panel(await drawLogins({ role, logins: agentsOff({ only: true }), work: (s) => agentsReady(s, { mini1: state }) }), "p-wlgc-agent"));
  assert.match(await first("ready"), /Antigravity is on mini1 ?Its limits are being asked now\. Reload in a moment\./);
  assert.match(await first("signed-out"), /Antigravity is on mini1 ?Sign in for its jobs, and its limits are shown here\./);
  assert.match(await first("signed-out", "viewer"), /Its limits are shown once an operator signs in for its jobs\./);
  for (const state of ["ready", "trial-needed", "signed-out"]) assert.doesNotMatch(await first(state), /\.env|PI_ANTIGRAVITY_BIN/);
  for (const state of ["no-venue", "trial-failed", "address-blocked"]) assert.match(await first(state), /PI_ANTIGRAVITY_BIN/, "no sign-in helps there");
});

test("a wrong path of Antigravity and a program that gives no answer each have their own words, and what mends them (#1841)", async () => {
  const own = wordsOf(panel(await drawLogins({ logins: agentsOff() }), "p-wlgc-agent"));
  assert.match(own, /Antigravity on mini2 ?could not be read [^.]*There is no program where its machine was told that it is, so nothing was asked\. ?mini2 has \/opt\/agy in its ?\.env\. This one is there\. Put it in its place, and start the worker again\. ?PI_ANTIGRAVITY_BIN='\/home\/me\/My Tools\/agy' ?Copy/);
  const silent = wordsOf(panel(await drawLogins({ logins: agentsOff({ silent: true }) }), "p-wlgc-agent"));
  assert.match(silent, /Antigravity on mini2 ?could not be read [^.]*It could not be run, or gave no answer in time\. ?Ask it yourself on mini2, as the account that runs its worker: ?\/usr\/local\/bin\/agy login --status ?Copy/);
  const nowhere = (s, tools) => { agentsOff()(s, tools); delete s.agentUse.mini2.antigravity.found; };
  assert.match(wordsOf(panel(await drawLogins({ logins: nowhere }), "p-wlgc-agent")), /mini2 has \/opt\/agy in its ?\.env\. Correct PI_ANTIGRAVITY_BIN there, or take the line out, and start its worker again\./);
  const viewer = wordsOf(panel(await drawLogins({ role: "viewer", logins: agentsOff() }), "p-wlgc-agent"));
  assert.match(viewer, /There is no program where its machine was told that it is/); assert.doesNotMatch(viewer, /\/opt|\/home|\/usr|\.env/);
  const said = [false, true].flatMap((silent) => plansApi(data(agentsOff({ silent }))).plans.filter((plan) => plan.agent));
  assert.ok(said.every((plan) => /^could not be read at /.test(plan.lines[0])));
  assert.deepEqual(said.map((plan) => [plan.name, plan.lines[1]]), [["Antigravity on mini2", "There is no program where its machine was told that it is, so nothing was asked."], ["Antigravity on mini2", "It could not be run, or gave no answer in time."]]);
  // Of a machine that is off nothing can be done now.
  const away = (s, tools) => { agentsOff()(s, tools); s.agentUse = { mini9: s.agentUse.mini2 }; };
  assert.doesNotMatch(wordsOf(panel(await drawLogins({ logins: away }), "p-wlgc-agent")), /\.env|Put it/);
  assert.doesNotMatch(JSON.stringify(said), /\/opt|\/home|\/usr/);
});

test("a machine that is off is said to be off without a number too, and Antigravity never stands in for a plan (#1778)", async () => {
  const off = (more) => (s, tools) => { agentsUsed()(s, tools); s.agentUse = { mini9: { antigravity: { ...s.agentUse.mini2.antigravity, ...more } } }; };
  assert.match(wordsOf(panel(await drawLogins({ logins: off() }), "p-wlgc-agent")), /Antigravity on mini9 ?could not be read [^.]*, its machine is off/);
  // With no login at all each page says so, and Antigravity after it.
  const none = (s, tools) => { agentsUsed()(s, tools); s.connections = []; s.uses = {}; for (const host of Object.values(s.hosts)) if (Array.isArray(host?.connections)) host.connections = []; };
  const part = plansPart(data(none));
  assert.deepEqual([part.bare, part.none, part.partial], [true, null, false]); assert.match(wordsOf(String(part.list)), /Antigravity on mini1/);
  for (const [name, id] of [["models", "p-wpls-plans"], ["models-all", "p-wm2-plans"]]) {
    const drawn = wordsOf(panel(await models(name, none), id));
    assert.match(drawn, /No plan is signed in, and no key has a budget to read\..*Antigravity on mini1/, name);
  }
  // Spend draws its plans twice: on its front and with every one.
  assert.equal(wordsOf(await spend(none)).match(/No plan is signed in, so every run is paid by its key\. Antigravity on mini1/g)?.length, 2);
});
