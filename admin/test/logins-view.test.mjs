/** The logins of a deployment and who uses each (issue #1605): the closed view, who may read a name, and Connections' cards. */
import { AUTOMATION_LOGIN_WORDS, automationCreditLine, automationLoginPart } from "../src/console/panels/automation-login.mjs";
import { loginsOf } from "../src/console/panels/logins.mjs";
import { AUTOMATION_DRAW } from "./helpers/automation-page-goldens.mjs";
import assert from "node:assert/strict";
import { test } from "node:test";
import { subscriptionAuthView } from "../src/subscription-auth-view.mjs";
import { loginsView, machineChangesLogins, planProviderName } from "../src/logins-view.mjs";
import { creditLine, creditShut, leftText, spentText } from "../src/console/panels/plan-credit-parts.mjs";
import { readSubscriptionStatusOf } from "../src/read-model.mjs";
import { CONSOLE_SCRIPT } from "../src/console/script.mjs";
import { parseDocument } from "./helpers/script-dom.mjs";
import { creditFixture, loginsFixture, loginsWork } from "./helpers/logins-fixture.mjs";
import { drawLogins } from "./helpers/logins-goldens.mjs";

const NOW = Date.UTC(2026, 6, 18, 15, 50);
const text = (value) => String(value).replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").replaceAll("&#39;", "'").replace(/ ([.,;])/g, "$1");
const part = (html, id) => new RegExp(`<section id="${id}" data-panel>([^]*?)</section>`).exec(html)?.[1] ?? null;
const card = (html, title) => part(html, "p-subscription-auth").split('<article class="lgn"').slice(1).find((one) => one.includes(title)) ?? null;
const view = ({ change, work = () => {}, operator = true, text: said } = {}) => {
  const { status, text: all } = loginsFixture(NOW, change), files = {};
  loginsWork(files);
  work(files);
  return loginsView({ auth: subscriptionAuthView(status, { now: NOW }), status, text: said === undefined ? all : said, files, operator });
};
const login = (v, id) => v.logins.find((l) => l.id === id);

test("a login's name, plan and account are an operator's: any other reader gets its id", () => {
  const operator = view({ change: (s, { row }) => { row("claude-own").sameAccount = "same-as:claude-team"; } });
  assert.deepEqual([login(operator, "claude-own").name, login(operator, "claude-own").plan, login(operator, "claude-own").sameAccount], ["Claude, own", "Claude Ultra", "same-as:claude-team"]);
  const other = view({ operator: false, change: (s, { row }) => { row("claude-own").sameAccount = "same-as:claude-team"; } });
  assert.deepEqual([login(other, "claude-own").name, login(other, "claude-own").plan, login(other, "claude-own").sameAccount, login(other, "claude-own").title], [null, null, null, "claude-own"]);
  assert.ok(!JSON.stringify(other).includes("Claude Ultra"));
});

test("who uses a login: its projects, automations and always-on automations by the provider they chose it for, and the machines it is the default on", () => {
  const v = view({ work: (f) => { f.residents.rows.push({ name: "triage", entry: { logins: { openai: "chatgpt-main" } } }); f.triggers.triggers.push({ index: 4, name: "Wrong provider", logins: { openai: "claude-own" } }); } });
  assert.deepEqual(login(v, "claude-own").uses.map((u) => [u.level, u.id ?? u.index]), [["project", "docs"], ["automation", 1]]);
  assert.deepEqual(login(v, "chatgpt-main").uses.map((u) => [u.level, u.name]), [["resident", "triage"]]);
  assert.deepEqual([login(v, "claude-team").defaultOn, login(v, "claude-own").defaultOn], [["mini1"], []]);
  // An id another provider's login has is not this provider's.
  assert.equal(v.choices.find((c) => c.index === 4).missing, true);
});

test("a chosen login is missing only where every machine that runs was read, and an unread file is never no choice", () => {
  const gone = (s) => { s.connections = s.connections.filter((row) => row.id !== "claude-own"); s.hosts.mini2.logins = {}; };
  assert.deepEqual(view({ change: gone }).choices.map((c) => c.missing), [true, true]);
  assert.deepEqual(view({ change: (s) => { gone(s); s.partial = true; } }).choices.map((c) => c.missing), [false, false]);
  assert.deepEqual(view({ work: (f) => { f.triggers = { unreadable: "EACCES" }; f.projects = { invalid: "x" }; f.residents = null; } }).unreadFiles, ["automations", "projects", "always-on automations"]);
  assert.deepEqual(view({ work: (f) => { f.projects = { missing: true }; } }).unreadFiles, [], "no projects file is no choice");
});

test("a machine of an earlier release is known by the row it publishes, and one that was not read is not one", () => {
  assert.equal(machineChangesLogins({ capsSeen: true, caps: ["a:anthropic:claude-team"] }), true);
  assert.equal(machineChangesLogins({ capsSeen: true, caps: ["l:arch:arm64"] }), true, "a machine with no login says its architecture");
  assert.equal(machineChangesLogins({ capsSeen: true, caps: ["s:default"] }), false);
  assert.equal(machineChangesLogins({ capsSeen: false, caps: [] }), false);
  for (const row of [null, {}, { capsSeen: true, caps: [], notRead: true }]) assert.equal(machineChangesLogins(row), null);
  assert.equal(planProviderName("elsewhere"), "Another provider");
});

test("a credit's line never says there is more than there is, nor that nothing was spent where nobody knows", () => {
  assert.deepEqual([leftText(61_909_999), leftText(9_999), leftText(-5), spentText(34_100_001), spentText(null)], ["$61.90", "under $0.01", "$0.00", "$34.11", "not known"]);
  const line = (more) => text(creditLine(creditFixture(NOW, more), NOW));
  assert.equal(line({}), "$61.90 left of $100.00");
  const none = { spent: null, reserved: null, left: null, before: null, sure: null, start: null, end: null, closed: "count-unknown", opens: null };
  assert.match(line(none), /^not known, of \$100\.00\. Closed until you say what was spent$/);
  assert.doesNotMatch(line(none), /\$0\.00/);
  assert.match(line({ closed: "refused-for-now", opens: NOW + 40 * 60_000 }), /opens at 16:30 UTC/);
  assert.match(line({ closed: "refused-for-now", opens: null }), /one job is trying it/);
  assert.match(line({ closed: "provider-closed" }), /Closed until 28 Jul/);
  assert.match(line({ closed: "key-refused" }), /the provider refused its key/);
  assert.match(line({ key: "missing" }), /not used until its key is in/);
  assert.match(line({ left: 0, spent: 100_000_000 }), /^used up until 28 Jul$/);
  assert.equal(creditShut(creditFixture(NOW)), null);
});

test("the names are read for an operator's page alone, and a failed read leaves the page with the ids", async () => {
  const asked = [];
  const deps = { loginText: async () => { asked.push(1); return null; } };
  for (const role of ["viewer", "agent"]) {
    const html = await drawLogins({ role, deps });
    for (const words of ["Claude, own", "Claude Ultra", "Claude Max"]) assert.ok(!html.includes(words), `${role}: ${words}`);
  }
  assert.equal(asked.length, 0, "no other reader's page asks for them");
  const html = await drawLogins({ deps });
  assert.equal(asked.length, 1);
  assert.match(text(part(html, "p-subscription-auth")), /could not be read just now, so they go by their ids/);
  assert.doesNotMatch(html, /data-action="host-auth-edit"/, "no form that would take away a name nobody could show");
  assert.match(html, /claude-own/);
});

test("the reader of the names gives them only where they are asked for", async () => {
  const value = { state: "ready", partial: false, connections: loginsFixture(NOW).text.connections.filter((r) => r.ownerHost === "mini1") };
  const redisFn = () => ({ async smembers() { return ["mini1"]; }, async hgetall() { return { host: "mini1", heartbeatAt: String(NOW) }; }, async get() { return JSON.stringify(value); }, disconnect() {} });
  const read = (more) => readSubscriptionStatusOf({ url: "redis://x", redisFn, now: () => NOW, ...more });
  const plain = await read({}), said = await read({ text: true });
  assert.equal(plain.connections.length, 3);
  assert.ok(!JSON.stringify(plain).includes("Claude, work"));
  assert.equal(said.connections.find((r) => r.id === "claude-team").name, "Claude, work");
});

test("Connections: a card a login, its buttons for a person, its state before its limits, and nothing to press for anybody else", async () => {
  const html = await drawLogins();
  assert.equal(part(html, "p-subscription-auth").match(/<article class="lgn"/g).length, 4);
  assert.match(text(card(html, "claude-team")), /Default Full until 17:10/);
  assert.match(text(card(html, "claude-own")), /Used by project docs and Nightly tests/);
  assert.match(card(html, "claude-own"), /data-action="host-auth-default"[^>]*><input type="hidden" name="host" value="mini2"><input type="hidden" name="connection" value="claude-own">/);
  assert.doesNotMatch(card(html, "claude-team"), /data-action="host-auth-default"/);
  assert.match(text(card(html, "chatgpt-main")), /Reports no use\. A limit shows when it is met\./);
  for (const more of [{ role: "viewer" }, { role: "agent" }, { readOnly: true }]) assert.doesNotMatch(part(await drawLogins(more), "p-subscription-auth"), /<form|data-action=/, JSON.stringify(more));
  assert.equal(part(await drawLogins({ role: "agent" }), "p-wlg-who").trim(), "", "an agent token reads no choice of login");
});

test("Connections: a provider's logins stand together, whichever machine keeps them", async () => {
  const page = part(await drawLogins({ logins: (s) => { const k = s.connections.findIndex((c) => c.id === "claude-own"); s.connections.push(...s.connections.splice(k, 1)); } }), "p-subscription-auth");
  assert.deepEqual([...text(page).matchAll(/ · (\S+) · kept on/g)].map((m) => m[1]), ["claude-team", "claude-own", "chatgpt-main", "ultra-main"]);
});

test("Connections: signed out, away and of an earlier release each say what its jobs do and offer only what works", async () => {
  const out = card(await drawLogins({ logins: (s, { row }) => { row("claude-own").state = "disconnected"; } }), "claude-own");
  assert.match(text(out), /Signed out.*7 days at most/);
  assert.equal(out.match(/data-host-login-box/g).length, 1, "one box follows its sign-in");
  const away = card(await drawLogins({ logins: (s, { row }) => { s.partial = true; Object.assign(row("claude-own"), { state: "other-host", quota: undefined }); delete s.hosts.mini2; } }), "claude-own");
  assert.match(text(away), /Its machine is away.*its jobs wait for mini2/);
  assert.match(text(away), /not known/);
  assert.doesNotMatch(away, /data-action="host-auth-(default|remove|edit)"/);
  assert.doesNotMatch(text(away), /\d%/);
  const older = card(await drawLogins({ work: (s) => { Object.assign(s.hostBudgets[1], { version: "5.8.1", caps: [] }); } }), "claude-own");
  assert.match(text(older), /earlier release, which changes no login from here.*Upgrade mini2 to 5\.9\.0/);
  assert.doesNotMatch(older, /data-action="host-auth-(default|remove|edit)"/);
});

const both = (s) => { s.hosts.mini1.logins["claude-own"] = { provider: "anthropic", ownerHost: "mini2" }; };

test("Add a login: a machine of an earlier release is not in the list and is said with its upgrade, and Google's terms are sent only for Google", async () => {
  const html = part(await drawLogins({ work: (s) => { Object.assign(s.hostBudgets[1], { version: "5.8.1", caps: [] }); } }), "p-subscription-auth");
  const form = /<form class="act" data-action="host-auth-add"[^]*?<\/form>/.exec(html)[0];
  assert.match(form, /<select id="lgn-add-host"[^>]*><option value="mini1"|<select id="lgn-add-host"[^>]*><option selected>mini1<\/option><\/select>/);
  assert.match(text(html), /mini2 is not in the list: its worker is of an earlier release/);
  assert.match(form, /<div data-with="google-ai-ultra" data-shown-with="google-ai-ultra" hidden>[^]*name="client"[^]*name="terms"/);
  assert.doesNotMatch(form, /name="terms"[^>]*checked/, "a person's word is never filled in");
});

test("what the forms send, by the browser script's own reading: a tick of a provider not picked is left out, and the list goes in its order", async () => {
  const at = CONSOLE_SCRIPT.indexOf("function withPicked(el"), from = CONSOLE_SCRIPT.indexOf("function bodyOf(form");
  const cut = (i) => CONSOLE_SCRIPT.slice(i, CONSOLE_SCRIPT.indexOf("\n  }", i) + 4);
  const bodyOf = new Function(`${cut(at)}${cut(from)}; return bodyOf;`)();
  const formOf = (markup, i) => {
    const form = parseDocument(`<html><body>${markup}</body></html>`).querySelectorAll("form")[i];
    if (!form.elements) Object.defineProperty(form, "elements", { value: [...form.querySelectorAll("input"), ...form.querySelectorAll("select"), ...form.querySelectorAll("button")] });
    return form;
  };
  const add = formOf(/<form class="act" data-action="host-auth-add"[^]*?<\/form>/.exec(await drawLogins())[0], 0);
  const field = (name, value) => add.elements.find((el) => el.name === name && (value === undefined || el.value === value));
  field("connection").value = "one-more";
  field("terms").checked = true;
  assert.deepEqual(Object.keys(bodyOf(add)).sort(), ["connection", "host", "provider"], "Claude is picked, so nothing of Google's goes along");
  for (const el of add.elements.filter((one) => one.name === "provider")) el.checked = el.value === "google-ai-ultra";
  assert.deepEqual([bodyOf(add).provider, bodyOf(add).terms], ["google-ai-ultra", true]);
  const next = part(await drawLogins({ logins: (s) => { both(s); s.hosts.mini1.next = { anthropic: ["claude-own", "claude-team"] }; } }), "p-wlg-next").match(/<form[^]*?<\/form>/g);
  assert.deepEqual([bodyOf(formOf(next[0], 0)).logins, bodyOf(formOf(next[1], 0)).logins], ["", ["claude-own", "claude-team"]]);
});

test("Go on with the next login: only a machine whose file holds two has a form, off says so, and the terms link to the provider's own page", async () => {
  const off = part(await drawLogins(), "p-wlg-next");
  assert.doesNotMatch(off, /<form/);
  assert.match(text(off), /mini1's file does not name Claude, own, so it can't go on with it\. How to add it/);
  const on = part(await drawLogins({ logins: (s) => { both(s); s.hosts.mini1.next = { anthropic: ["claude-own", "claude-team"] }; } }), "p-wlg-next");
  assert.match(text(on), /On: Claude, own, then Claude, work/);
  assert.deepEqual([...on.matchAll(/name="logins" data-in-list="logins" value="([^"]+)"/g)].map((x) => x[1]), ["claude-own", "claude-team"], "in the list's own order, each with the name without which the script sends nothing");
  assert.match(on, /href="https:\/\/www\.anthropic\.com\/legal\/aup"/);
  assert.match(on, /<input type="hidden" name="logins" value="" data-sends-empty>/, "taking it away sends an empty list");
  assert.doesNotMatch(on, /name="terms"[^>]*checked/);
  const viewer = part(await drawLogins({ role: "viewer", logins: (s) => { both(s); s.hosts.mini1.next = { anthropic: ["claude-own", "claude-team"] }; } }), "p-wlg-next");
  assert.match(text(viewer), /On: claude-own, then claude-team/);
  assert.doesNotMatch(viewer, /<form|How to add it/);
  const older = part(await drawLogins({ logins: both, work: (s) => { Object.assign(s.hostBudgets[0], { version: "5.8.1", caps: [], capsSeen: true }); } }), "p-wlg-next");
  assert.doesNotMatch(older.split("Claude on mini2")[0], /<form/);
  assert.match(text(older), /mini1's worker takes no change of this from here/);
});

test("the included credit: a viewer reads the amounts and the day, never the key, and an agent token nothing of it", async () => {
  const operator = part(await drawLogins(), "p-wpc-each"), viewer = part(await drawLogins({ role: "viewer" }), "p-wpc-each");
  assert.match(text(operator), /Key.*stored on mini1/);
  assert.match(operator, /PI_PLAN_CREDIT_KEY_CLAUDE_TEAM/);
  assert.match(text(viewer), /claude-team Claude \$100\.00 \$61\.90 left every month, 28 Jul marked automations 2 are marked/);
  assert.doesNotMatch(viewer, /PI_PLAN_CREDIT_KEY|stored|<form|Key</);
  assert.equal(part(await drawLogins({ role: "agent" }), "p-wpc-each").trim(), "");
});

test("the included credit: nothing a person must read off the provider's page is filled in, and what mends a closed one stands first", async () => {
  const html = part(await drawLogins({ logins: (s, { row, now }) => { row("claude-team").credit = undefined; row("claude-own").credit = creditFixture(now, { closed: "provider-closed" }); row("chatgpt-main").credit = creditFixture(now, { key: "missing" }); } }), "p-wpc-each");
  const shared = part(await drawLogins({ logins: (s, { row, now }) => { row("claude-team").credit = creditFixture(now, { key: "shared" }); } }), "p-wpc-each");
  assert.match(shared.slice(0, shared.indexOf("PI_PLAN_CREDIT_KEY_CLAUDE_OWN")), /Store another key<\/summary>[^]*<option value="replace" selected>/, "a slot whose value is another one's too is set");
  const add = /<form class="act" data-action="host-auth-credit" autocomplete="off">[^]*?<\/form>/.exec(html)[0];
  assert.match(add, /name="host" value="mini1"><input type="hidden" name="connection" value="claude-team"/);
  assert.doesNotMatch(add, /name="usd"[^>]* value=|name="nextBilling"[^>]* value=|name="confirmed"[^>]*checked/);
  assert.match(add, /<option value="" selected>Choose one<\/option>/);
  const change = html.slice(html.indexOf('id="crd-0-usd"'));
  assert.match(change, /id="crd-0-next"/);
  assert.doesNotMatch(change, /name="nextBilling"[^>]* value=/, "the day is asked again at each change");
  const first = [...html.matchAll(/<tr class="crd-more">[^]*?<summary class="btn btn--sm">([^<]+)</g)].map((x) => x[1]);
  assert.deepEqual(first, ["Set the count", "Store its key"]);
});

test("the included credit: a count nobody knows is never an amount, and a refusal that may pass says when it opens", async () => {
  const html = text(part(await drawLogins({ logins: (s, { row, now }) => { row("claude-team").credit = creditFixture(now, { spent: null, reserved: null, left: null, before: null, sure: null, start: null, end: null, closed: "count-unknown", opens: null }); row("claude-own").credit = creditFixture(now, { closed: "refused-for-now", opens: now + 40 * 60_000 }); row("chatgpt-main").credit = undefined; } }), "p-wpc-each"));
  assert.match(html, /what is left is not known\. Closed until you say what was spent/);
  assert.doesNotMatch(html, /\$0\.00/);
  assert.match(html, /refused just now, opens at 16:30/);
});

const edit = (name) => AUTOMATION_DRAW[`automation-edit-${name}`]();
const loginPart = (html) => { const at = html.indexOf('id="p-wlg-set"'); return at < 0 ? "" : html.slice(at, html.indexOf("</details>", at)); };

test("an automation's Edit tab: a login for each provider, one form a choice, and what everyone has said beside it", async () => {
  const part = loginPart(await edit("login.operator"));
  const forms = [...part.matchAll(/<form class="act" data-action="login-choose"[^]*?<\/form>/g)].map(([form]) => form);
  assert.deepEqual(forms.map((form) => /name="provider" value="([^"]+)"/.exec(form)[1]), ["anthropic", "openai", "google-ai-ultra"]);
  assert.match(forms[0], /name="pageDigest" value="[0-9a-f]{64}"/);
  assert.match(forms[0], /<select[^>]*name="login"[^>]*data-sends-empty/, "Same as everyone is sent, as no choice");
  assert.match(forms[0], /<option value="claude-own" selected>Claude, own, claude-own<\/option>/);
  assert.match(text(part), /The default is Claude, work/);
  assert.match(part, /<form class="act" data-action="plan-credit-use"[^]*name="on" value="false"[^]*aria-checked="true"/);
  assert.doesNotMatch(text(part), /Claude, work: /, "only the credit of the login it chose");
  assert.match(text(loginPart(await edit("login-gone.operator"))), /No machine has claude-gone: its jobs wait, and are refused after ten minutes/);
});

test("the credit's switch is a choice only where it is one: not without dollars a run, and not under every automation", async () => {
  for (const [state, says] of [["credit-no-limit.operator", /It has No limit, so it can't: set dollars a run first/], ["login-every.operator", /open to every automation, so it is no choice here/]]) {
    const part = loginPart(await edit(state));
    assert.match(text(part).replace(/&#39;/g, "'"), says);
    assert.doesNotMatch(part, /data-action="plan-credit-use"/);
  }
  assert.match(loginPart(await edit("login-default.operator")), /name="on" value="true"/);
});

test("nobody but an operator reads a login's name on that tab, and one login with no credit asks nothing", async () => {
  for (const state of ["login.viewer", "login-agent.viewer"]) {
    const html = await edit(state);
    assert.equal(loginPart(html), "");
    assert.doesNotMatch(html, /Claude, own|Claude Ultra|139\.00/);
  }
  const one = String(await AUTOMATION_DRAW["automation-edit-login-one.operator"]());
  assert.equal(loginPart(one), "");
  assert.doesNotMatch(one, /included credit/);
  // The part itself, given all there is to read: it keeps to an operator whatever its page did.
  const published = loginsFixture(NOW), t = { type: "issue", maxCostUsd: "2", planCredit: true, logins: { anthropic: "claude-own" } };
  const given = (role, more = {}) => ({ role, now: NOW, data: { now: NOW, loginText: published.text, snapshot: { subscriptionAuth: published.status }, ...more } });
  const at = { index: 0, pageDigest: "a".repeat(64), slot: "x" };
  assert.match(String(automationLoginPart(given("operator"), t, at).body), /Claude, own/);
  assert.match(automationCreditLine(given("operator"), t), /goes on with the included credit/);
  for (const role of ["viewer", "agent", undefined]) assert.deepEqual([automationLoginPart(given(role), t, at), automationCreditLine(given(role), t)], [null, null], String(role));
  for (const [role, name] of [["operator", "Claude, own"], ["viewer", null], ["agent", null]]) assert.equal(loginsOf(given(role)).logins.find((l) => l.id === "claude-own").name, name, role);
  const unread = automationLoginPart(given("operator", { loginText: null, snapshot: { subscriptionAuth: { state: "unavailable", partial: true, connections: [] } } }), t, at);
  assert.deepEqual([unread.says, String(unread.body).includes(AUTOMATION_LOGIN_WORDS.unread)], ["claude-own", true], "a choice stays said where the logins were not read");
});
