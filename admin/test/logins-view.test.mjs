/** The logins of a deployment and who uses each (issue #1605): the closed view, who may read a name, and Connections' cards. */
import { AUTOMATION_LOGIN_WORDS, automationCreditLine, automationLoginPart } from "../src/console/panels/automation-login.mjs";
import { fullestOf, loginsOf } from "../src/console/panels/logins.mjs";
import { lineOf } from "./helpers/edit-lines.mjs";
import { AUTOMATION_DRAW, drawAutomation } from "./helpers/automation-page-goldens.mjs";
import assert from "node:assert/strict";
import { test } from "node:test";
import { agentReadProjection } from "../src/agent-read.mjs";
import { loginReasonWords } from "@edgehero/pi-dispatch/login-words";
import { subscriptionAuthView } from "../src/subscription-auth-view.mjs";
import { loginsView, machineChangesLogins, planProviderName } from "../src/logins-view.mjs";
import { creditMarkRefusal } from "../src/login-plans.mjs";
import { creditLine, creditShut, leftText, spentText } from "../src/console/panels/plan-credit-parts.mjs";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { readSubscriptionStatusOf, readTriggers } from "../src/read-model.mjs";
import { CONSOLE_SCRIPT } from "../src/console/script.mjs";
import { keptLoginLines } from "../src/console/login-leaving.mjs";
import { parseDocument } from "./helpers/script-dom.mjs";
import { creditFixture, loginsFixture, loginsWork } from "./helpers/logins-fixture.mjs";
import { SIGNED_OUT, weeklyAlone, drawLogins } from "./helpers/logins-goldens.mjs";
import { PROJECT_SETTINGS_DRAW, projectSettingsPage } from "./helpers/project-settings-goldens.mjs";
import { tempDir } from "./helpers/temp-dir.mjs";
import { normalizeClaudeQuota } from "@edgehero/pi-dispatch/subscription-quota";

const NOW = Date.UTC(2026, 6, 18, 15, 50);
const loginPlanAdvice = (plan) => loginReasonWords("login-in-use", { host: "mini1", connection: "gpt-b", plan });
const text = (value) => String(value).replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").replaceAll("&#39;", "'").replace(/ ([.,;])/g, "$1");
const part = (html, id) => new RegExp(`<section id="${id}" data-panel>([^]*?)</section>`).exec(html)?.[1] ?? null;
const card = (html, title) => part(html, "p-wlgc-all").split('<article class="lgn"').slice(1).find((one) => one.includes(title)) ?? null;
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
  // Nothing left only because the last cycle counts too: that ends when the new one is certain, not when it ends.
  assert.match(line({ left: 0, spent: 0, before: 100_000_000, sure: NOW + 30 * 3_600_000 }), /^not used yet: the new cycle counts alone from .*19 Jul/);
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
  assert.match(text(part(html, "p-wlgc-all")), /could not be read just now, so they go by their ids/);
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
  assert.equal(part(html, "p-wlgc-all").match(/<article class="lgn"/g).length, 4);
  assert.match(text(card(html, "claude-team")), /Default Full until 17:10/);
  assert.match(text(card(html, "claude-own")), /Used by project docs and Nightly tests/);
  assert.match(card(html, "claude-own"), /data-action="host-auth-default"[^>]*><input type="hidden" name="host" value="mini2"><input type="hidden" name="connection" value="claude-own">/);
  assert.doesNotMatch(card(html, "claude-team"), /data-action="host-auth-default"/);
  assert.match(text(card(html, "chatgpt-main")), /OpenAI gives apps no number\./);
  for (const more of [{ role: "viewer" }, { role: "agent" }, { readOnly: true }]) assert.doesNotMatch(part(await drawLogins(more), "p-wlgc-all"), /<form|data-action=/, JSON.stringify(more));
  assert.equal(part(await drawLogins({ role: "agent" }), "p-wlgc-rules").trim(), "", "an agent token reads no choice of login");
});

test("Connections: a provider's logins stand together, whichever machine keeps them", async () => {
  const page = part(await drawLogins({ logins: (s) => { const k = s.connections.findIndex((c) => c.id === "claude-own"); s.connections.push(...s.connections.splice(k, 1)); } }), "p-wlgc-all");
  assert.deepEqual([...text(page).matchAll(/ · (\S+) · kept on/g)].map((m) => m[1]), ["claude-team", "claude-own", "chatgpt-main", "ultra-main"]);
});

test("issue #1734: a login to sign in to stands first, the most awaited before the others, with the work that waits for it", async () => {
  for (const role of ["operator", "viewer"]) {
    const page = await drawLogins({ ...SIGNED_OUT, role });
    const at = ["ultra-main", "claude-own", "claude-team", "chatgpt-main"].map((id) => page.indexOf(card(page, id)));
    assert.deepEqual(at, [...at].sort((a, b) => a - b), `${role}: ${at}`);
    assert.match(text(card(page, "ultra-main")), /3 tasks wait for it, and cost nothing\. Work that needs it goes on by itself once somebody signed in\. It waits 7 days at most, then ends and says so\./);
    // A login of the same id on another machine is another one.
    assert.match(text(card(page, "claude-own")), /1 task waits for it, and costs nothing\./);
    // And on the page's front, where the cards stand.
    const front = text(part(page, "p-wlgc-each")), names = role === "viewer" ? ["ultra-main", "claude-own", "claude-team"] : ["Google", "Claude, own", "Claude, work"];
    const places = names.map((name) => front.indexOf(name));
    assert.deepEqual(places, [...places].sort((a, b) => a - b), `${role}: ${places} in ${front.slice(0, 400)}`);
    assert.ok(places.every((n) => n >= 0), front.slice(0, 600));
    assert.match(front, /3 tasks wait for it, and cost nothing\. Its jobs wait for the sign-in, 7 days at most\./);
  }
  assert.doesNotMatch(await drawLogins({ ...SIGNED_OUT, role: "agent" }), /wait for it, and cost/);
});

test("Connections: signed out, away and of an earlier release each say what its jobs do and offer only what works", async () => {
  const page = await drawLogins({ logins: (s, { row }) => { row("claude-own").state = "disconnected"; } }), out = card(page, "claude-own");
  assert.match(text(out), /Signed out.*7 days at most/);
  const steps = /<a class="btn [^"]*" href="\/settings\/connections\/subscriptions\/sign-in\?host=mini2&amp;connection=claude-own#p-wsia-steps">/;
  assert.match(part(page, "p-wlgc-each"), steps, "on its card at the front"); assert.match(out, steps, "and in full");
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
  const html = part(await drawLogins({ work: (s) => { Object.assign(s.hostBudgets[1], { version: "5.8.1", caps: [] }); } }), "p-wlgc-add");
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
  const add = formOf(/<form class="act" data-action="host-auth-add"[^]*?<\/form>/.exec(part(await drawLogins(), "p-wlgc-add"))[0], 0);
  const field = (name, value) => add.elements.find((el) => el.name === name && (value === undefined || el.value === value));
  field("connection").value = "one-more";
  field("terms").checked = true;
  assert.deepEqual(Object.keys(bodyOf(add)).sort(), ["connection", "host", "provider"], "Claude is picked, so nothing of Google's goes along");
  for (const el of add.elements.filter((one) => one.name === "provider")) el.checked = el.value === "google-ai-ultra";
  assert.deepEqual([bodyOf(add).provider, bodyOf(add).terms], ["google-ai-ultra", true]);
  const next = part(await drawLogins({ logins: (s) => { both(s); s.hosts.mini1.next = { anthropic: ["claude-own", "claude-team"] }; } }), "p-wlgc-next").match(/<form[^]*?<\/form>/g);
  assert.deepEqual([bodyOf(formOf(next[0], 0)).logins, bodyOf(formOf(next[1], 0)).logins], ["", ["claude-own", "claude-team"]]);
  // A list of a choice nobody picked is not sent at all: empty would say that it was emptied.
  const lists = formOf(`<form><input type="radio" name="how" data-key="how" value="a" checked><input type="radio" name="how" data-key="how" value="b">${["a", "b"].map((of) => `<div data-with="${of}"><input type="checkbox" name="${of}s" data-in-list="${of}s" value="x" checked><input type="checkbox" name="${of}s" data-in-list="${of}s" value="y"></div>`).join("")}</form>`, 0);
  assert.deepEqual(bodyOf(lists), { how: "a", as: ["x"] });
});

test("a login in a list of next logins is used by that list, on the machine that has it (#1605)", async () => {
  const on = (s) => { both(s); s.hosts.mini1.next = { anthropic: ["claude-own", "claude-team"] }; };
  const drawn = (id, more = {}) => drawLogins({ logins: on, work: (s) => { s.triggers = { triggers: [] }; s.projects = { missing: true }; }, ...more }).then((html) => text(card(html, id)));
  assert.match(await drawn("claude-own"), /Used by the list of next logins on mini1/);
  assert.match(await drawn("claude-team"), /Used by everything without a login of its own and the list of next logins on mini1/);
  assert.match(await drawn("claude-own", { logins: () => {} }), /Nothing uses it yet/);
});

test("one id on two machines: each machine's list shows its own login, and the choices name both (#1605)", async () => {
  const twins = (s, { row }) => {
    s.connections.push({ ...row("claude-team"), ownerHost: "mini2", active: false, name: "Claude, spare", quota: { ...row("claude-own").quota } });
    s.hosts.mini2.logins["claude-team"] = { provider: "anthropic", ownerHost: "mini2" };
    both(s);
    for (const host of ["mini1", "mini2"]) s.hosts[host].next = { anthropic: ["claude-team", "claude-own"] };
  };
  const [mini1, mini2] = text(part(await drawLogins({ logins: twins }), "p-wlgc-next")).split(/Claude on mini2 (?=On:)/);
  assert.match(mini1, /On: Claude, work, then Claude, own[^]*Claude, work full until 17:10/);
  assert.match(mini2, /On: Claude, spare, then Claude, own[^]*Claude, spare 22% of its 5 hours/);
  assert.doesNotMatch(mini2, /Claude, work/);
  const choice = view({ change: twins, work: (f) => { f.triggers.triggers.push({ index: 4, logins: { anthropic: "claude-team" } }); } });
  assert.deepEqual([choice.choices.at(-1).title, choice.logins.filter((l) => l.id === "claude-team").map((l) => [l.host, l.uses.length])], ["Claude, work or Claude, spare", [["mini1", 1], ["mini2", 1]]]);
});

test("a limit whose time has passed reads the same on the card and in the list, and each button there says of what (#1605)", async () => {
  const html = await drawLogins({ logins: (s, { row, now }) => { both(s); Object.assign(row("claude-team").quota, { state: "exhausted", until: now - 60_000 }); } });
  assert.match(text(card(html, "claude-team")), /Default Signed in/);
  const next = part(html, "p-wlgc-next");
  assert.match(text(next), /Claude, work signed in, and its limit has passed/);
  assert.doesNotMatch(text(next), /\bfull\b(?! goes on)/);
  for (const page of [["p-wlgc-all", "p-wlgc-next", "p-wlgc-credit"].map((id) => part(html, id)).join(""), loginPart(String(await edit("login.operator")))]) {
    const names = [...page.matchAll(/<button[^>]*>([^]*?)<\/button>/g)].map(([, words]) => text(words).trim()).filter((words) => /^(Preview|Move up)\b/.test(words));
    assert.ok(names.length >= 3, names.join());
    assert.equal(new Set(names).size, names.length, `each its own name: ${names.join(" | ")}`);
  }
});

test("Go on with the next login: only a machine whose file holds two has a form, off says so, and the terms link to the provider's own page", async () => {
  const off = part(await drawLogins(), "p-wlgc-next");
  assert.doesNotMatch(off, /data-action="host-auth-next"/);
  assert.match(text(off), /mini1's file does not name this login of Claude, so it can't go on with it: Add Claude, own, kept on mini2 to mini1's file/);
  const on = part(await drawLogins({ logins: (s) => { both(s); s.hosts.mini1.next = { anthropic: ["claude-own", "claude-team"] }; } }), "p-wlgc-next");
  assert.match(text(on), /On: Claude, own, then Claude, work/);
  assert.deepEqual([...on.matchAll(/name="logins" data-in-list="logins" value="([^"]+)"/g)].map((x) => x[1]), ["claude-own", "claude-team"], "in the list's own order, each with the name without which the script sends nothing");
  assert.match(on, /href="https:\/\/www\.anthropic\.com\/legal\/aup"/);
  assert.match(on, /<input type="hidden" name="logins" value="" data-sends-empty>/, "taking it away sends an empty list");
  assert.doesNotMatch(on, /name="terms"[^>]*checked/);
  const viewer = part(await drawLogins({ role: "viewer", logins: (s) => { both(s); s.hosts.mini1.next = { anthropic: ["claude-own", "claude-team"] }; } }), "p-wlgc-next");
  assert.match(text(viewer), /On: claude-own, then claude-team/);
  assert.doesNotMatch(viewer, /<form|How to add it/);
  const older = part(await drawLogins({ logins: both, work: (s) => { Object.assign(s.hostBudgets[0], { version: "5.8.1", caps: [], capsSeen: true }); } }), "p-wlgc-next");
  assert.doesNotMatch(older.split("Claude on mini2")[0], /<form/);
  assert.match(text(older), /mini1's worker takes no change of this from here/);
});

const forms = (html, action) => [...html.matchAll(new RegExp(`<form class="act" data-action="${action}"[^]*?</form>`, "g"))].map(([form]) => form);
const hiddenOf = (form) => Object.fromEntries([...form.matchAll(/<input type="hidden" name="([^"]+)" value="([^"]*)"/g)].map(([, name, value]) => [name, value]));

test("paid extra usage: a form where the provider sells it, with a tick that is never filled in, and off only where it is set (#1640)", async () => {
  const html = await drawLogins({ logins: (s, { row }) => { row("claude-own").extraUsageCreditMicros = 2_500_000; } });
  const [none, set, bought, google] = ["claude-team", "claude-own", "chatgpt-main", "ultra-main"].map((id) => card(html, id));
  assert.match(text(none), /Set paid extra usage .*Anthropic bills it once the plan is full/);
  assert.deepEqual([forms(none, "host-auth-extra").length, forms(none, "host-auth-extra-stop").length], [1, 0]);
  assert.deepEqual(hiddenOf(forms(set, "host-auth-extra")[0]), { host: "mini2", connection: "claude-own" });
  assert.match(set, /name="usd"[^>]*value="2\.50"|value="2\.50"[^>]*name="usd"/);
  assert.equal(forms(set, "host-auth-extra-stop").length, 1);
  assert.match(text(bought), /Only where credits were bought for this account\. A full plan still stops new jobs/);
  assert.doesNotMatch(google, /host-auth-extra/, "Google sells no such use here");
  for (const one of [none, set, bought]) assert.match(one, /<input type="checkbox" name="confirmed">/);
  const older = card(await drawLogins({ work: (s) => { Object.assign(s.hostBudgets[1], { version: "5.8.1", caps: [] }); } }), "claude-own");
  assert.doesNotMatch(older, /host-auth-extra/);
});

test("the same login on another machine: its id and provider go along, a machine that names it is left out, and no credential is said to go (#1642)", async () => {
  const html = await drawLogins();
  const own = card(html, "claude-own"), [form] = forms(own, "host-auth-add");
  assert.deepEqual(hiddenOf(form), { connection: "claude-own", provider: "anthropic" });
  assert.match(form, /name="host"[^>]*>(?:(?!mini2)[^])*?mini1(?:(?!mini2)[^])*?<\/select>/, "every machine but its own");
  assert.match(form, /value="Claude, own"/);
  assert.match(text(own), /added there signed out, as claude-own\. Then sign in on its new card, to the same account\. No credential is copied/);
  const google = forms(card(html, "ultra-main"), "host-auth-add")[0];
  assert.match(google, /name="client"[^]*name="terms"/);
  assert.doesNotMatch(google, /name="terms"[^>]*checked/);
  const named = card(await drawLogins({ logins: both }), "claude-own");
  assert.equal(forms(named, "host-auth-add").length, 0, "mini1's file has a row of that id");
  assert.match(text(named), /Use it on another machine too mini1's file names it already, as one that mini2 keeps\. Take it off the list there and out of that file first/);
  const twin = card(await drawLogins({ logins: (s) => { s.hosts.mini1.logins["claude-own"] = { provider: "anthropic", ownerHost: "mini1" }; } }), "claude-own");
  assert.doesNotMatch(text(twin), /Use it on another machine too/, "mini1 has one of its own by that id");
  const unread = card(await drawLogins({ text: null }), "claude-own");
  assert.doesNotMatch(forms(unread, "host-auth-add")[0], /name="name"/);
  assert.match(text(unread), /could not be read just now, so it is added without them/);
  const older = card(await drawLogins({ work: (s) => { Object.assign(s.hostBudgets[0], { version: "5.8.1", caps: [] }); } }), "claude-own");
  assert.equal(forms(older, "host-auth-add").length, 0);
  assert.match(text(older), /mini1 is not in the list: its worker is of an earlier release/);
});

test("a login another machine keeps: a button names it here while that machine runs, and takes it out where no list uses it (#1642)", async () => {
  const at = async (more) => part(await drawLogins(more), "p-wlgc-next");
  const off = await at();
  assert.deepEqual(forms(off, "host-auth-link").map(hiddenOf)[0], { host: "mini1", connection: "claude-own", provider: "anthropic", owner: "mini2" });
  assert.equal(forms(off, "host-auth-unlink").length, 0);
  const google = (s, { row }) => { s.connections.push({ ...row("ultra-main"), id: "ultra-two", ownerHost: "mini2", active: false, name: "Google two" }); s.hosts.mini2.logins["ultra-two"] = { provider: "google-ai-ultra", ownerHost: "mini2" }; };
  const terms = forms(await at({ logins: google }), "host-auth-link").find((form) => hiddenOf(form).connection === "ultra-two");
  assert.match(terms, /name="terms"/);
  assert.doesNotMatch(terms, /name="terms"[^>]*checked/);
  // Named and on no list: it can go again. On a list: not while it is there.
  assert.deepEqual(forms(await at({ logins: both }), "host-auth-unlink").map(hiddenOf), [{ host: "mini1", connection: "claude-own" }]);
  assert.equal(forms(await at({ logins: (s) => { both(s); s.hosts.mini1.next = { anthropic: ["claude-own", "claude-team"] }; } }), "host-auth-unlink").length, 0);
  // Its machine is away: nothing to press that would only be refused.
  const away = await at({ logins: (s, { row }) => { s.partial = true; Object.assign(row("claude-own"), { state: "other-host", quota: undefined }); delete s.hosts.mini2; } });
  assert.deepEqual(forms(away, "host-auth-link").filter((form) => hiddenOf(form).connection === "claude-own"), []);
  // Taken out on its own machine by hand: its card offers nothing of that machine, only the row that is left.
  const gone = card(await drawLogins({ logins: (s, { row }) => { both(s); Object.assign(row("claude-own"), { state: "other-host", quota: undefined }); delete s.hosts.mini2.logins["claude-own"]; } }), "claude-own");
  assert.match(text(gone), /Not named by its machine .*mini2 runs and does not say that it has this login\. If it was taken out there, only another machine's file still names it/);
  assert.deepEqual([...gone.matchAll(/data-action="([^"]+)"/g)].map(([, action]) => action), ["host-auth-unlink"]);
  assert.deepEqual(hiddenOf(forms(gone, "host-auth-unlink")[0]), { host: "mini1", connection: "claude-own" });
  const left = (s, { row }) => { both(s); Object.assign(row("claude-own"), { state: "other-host", quota: undefined }); delete s.hosts.mini2.logins["claude-own"]; };
  const old = card(await drawLogins({ logins: left, work: (s) => { Object.assign(s.hostBudgets[0], { version: "5.8.1", caps: [], capsSeen: true }); } }), "claude-own");
  assert.equal(forms(old, "host-auth-unlink").length, 0);
  assert.match(text(old), /mini1's worker is of an earlier release: upgrade it, or take the row out of its file by hand/);
  const bot = text(card(await drawLogins({ role: "agent", logins: left }), "claude-own"));
  assert.match(bot, /No word from its machine/);
  assert.doesNotMatch(bot, /away|jobs wait/, "an agent cannot tell which machines run");
  for (const more of [{ role: "viewer" }, { role: "agent" }, { readOnly: true }]) assert.doesNotMatch(await at({ ...more, logins: both }), /host-auth-(link|unlink)/);
  assert.match(text(await at({ readOnly: true })), /How to add it/, "a console that changes nothing says how it is done elsewhere");
});

test("the included credit: a viewer reads the amounts and the day, never the key, and an agent token nothing of it", async () => {
  const operator = part(await drawLogins(), "p-wlgc-credit"), viewer = part(await drawLogins({ role: "viewer" }), "p-wlgc-credit");
  assert.match(text(operator), /Key.*stored on mini1/);
  assert.match(operator, /PI_PLAN_CREDIT_KEY_CLAUDE_TEAM/);
  assert.match(text(viewer), /claude-team Claude \$100\.00 \$61\.90 left every month, 28 Jul marked automations 2 are marked/);
  assert.doesNotMatch(viewer, /PI_PLAN_CREDIT_KEY|stored|<form|Key</);
  assert.equal(part(await drawLogins({ role: "agent" }), "p-wlgc-credit").trim(), "");
});

test("the included credit: nothing a person must read off the provider's page is filled in, and what mends a closed one stands first", async () => {
  const html = part(await drawLogins({ logins: (s, { row, now }) => { row("claude-team").credit = null; row("claude-own").credit = creditFixture(now, { closed: "provider-closed" }); row("chatgpt-main").credit = creditFixture(now, { key: "missing" }); } }), "p-wlgc-credit");
  const shared = part(await drawLogins({ logins: (s, { row, now }) => { row("claude-team").credit = creditFixture(now, { key: "shared" }); } }), "p-wlgc-credit");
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

test("the included credit: a machine that is away or does not say is not known, and no form is offered for its login (#1606)", async () => {
  const away = (s, { row }) => { s.partial = true; Object.assign(row("claude-own"), { state: "other-host", quota: undefined, credit: undefined }); delete s.hosts.mini2; };
  const none = (s, more) => { for (const row of s.connections) row.credit = null; away(s, more); };
  const html = part(await drawLogins({ logins: none }), "p-wlgc-credit");
  assert.match(html, /name="connection" value="claude-team"/);
  assert.doesNotMatch(html, /name="connection" value="claude-own"/);
  assert.match(text(html), /Whether Claude, own has one is not known: mini2 is away\./);
  const only = (credit) => (s, { row }) => { s.connections = [Object.assign(row("claude-team"), { credit })]; };
  const silent = text(part(await drawLogins({ logins: only(undefined) }), "p-wlgc-credit") ?? "");
  assert.doesNotMatch(silent, /Not set up|Preview the credit/, "a worker that says nothing of a credit is not one without");
  const older = text(part(await drawLogins({ logins: only(undefined), work: (s) => { Object.assign(s.hostBudgets[0], { version: "5.8.1", caps: [] }); } }), "p-wlgc-credit"));
  assert.match(older, /mini1 is not in the list[^]*Whether Claude, work has one is not known: mini1 does not say/);
  assert.doesNotMatch(older, /Not set up/);
  assert.match(text(part(await drawLogins({ logins: only(null) }), "p-wlgc-credit")), /Not set up/);
  assert.match(text(part(await drawLogins({ role: "viewer", logins: none }), "p-wlgc-credit")), /Whether claude-own has one is not known: mini2 is away/);
});

test("the included credit: what was spent already is asked for a new one alone, and a change points to the count (#1606)", async () => {
  const html = part(await drawLogins({ logins: (s, { row }) => { row("claude-team").credit = null; } }), "p-wlgc-credit");
  assert.deepEqual([...html.matchAll(/id="(crd-[^"]+)-spent"/g)].map((x) => x[1]), ["crd-add"]);
  assert.match(text(html.slice(html.indexOf('id="crd-0-usd"'))), /What was counted of it stays\. To change that, use Set the count\./);
});

test("the included credit: a count nobody knows is never an amount, and a refusal that may pass says when it opens", async () => {
  const html = text(part(await drawLogins({ logins: (s, { row, now }) => { row("claude-team").credit = creditFixture(now, { spent: null, reserved: null, left: null, before: null, sure: null, start: null, end: null, closed: "count-unknown", opens: null }); row("claude-own").credit = creditFixture(now, { closed: "refused-for-now", opens: now + 40 * 60_000 }); row("chatgpt-main").credit = null; } }), "p-wlgc-credit"));
  assert.match(html, /what is left is not known\. Closed until you say what was spent/);
  assert.doesNotMatch(html, /\$0\.00/);
  assert.match(html, /refused just now, opens at 16:30/);
});

const edit = (name) => AUTOMATION_DRAW[`automation-edit-${name}`]();
/** The two lines of its Edit tab that say whose plan pays (#1710). */
const loginPart = (html) => `${lineOf(html, "login") ?? ""}${lineOf(html, "credit") ?? ""}`;

test("an automation's Edit tab: a login for each provider, one form a choice, and what everyone has said beside it", async () => {
  const part = loginPart(await edit("login.operator"));
  const forms = [...part.matchAll(/<form class="act" data-action="login-choose"[^]*?<\/form>/g)].map(([form]) => form);
  assert.deepEqual(forms.map((form) => /name="provider" value="([^"]+)"/.exec(form)[1]), ["anthropic", "openai", "google-ai-ultra"]);
  assert.match(forms[0], /name="pageDigest" value="[0-9a-f]{64}"/);
  assert.match(forms[0], /<select[^>]*name="login"[^>]*data-sends-empty/, "Same as everyone is sent, as no choice");
  assert.match(forms[0], /<option value="claude-own" selected>Claude, own, claude-own<\/option>/);
  assert.match(text(part), /The default is Claude, work/);
  // A mark on the default login, whose credit is for marked automations alone, is a switch that is on; a credit open to every one is none.
  const marked = loginPart(await drawAutomation({ page: "trigger-edit", logins: true, file: { run: { maxCostUsd: "2.00", planCredit: true } } }));
  assert.match(marked, /<form class="act" data-action="plan-credit-use"[^]*name="on" value="false"[^]*aria-checked="true"/);
  assert.match(part, /data-action="plan-credit-use"[^]*name="on" value="false"[^]*aria-checked="true"/, "and one for every automation is on from the start, to turn off here");
  assert.doesNotMatch(text(part), /Claude, work: /, "only the credit of the login it chose");
  assert.match(text(loginPart(await edit("login-gone.operator"))), /No machine has claude-gone: its jobs wait, and are refused after ten minutes/);
});

const settingsPart = (html) => { const at = html.indexOf('id="p-wlg-set"'); const part = at < 0 ? "" : html.slice(at, html.indexOf("</section>", at)); return part.endsWith("data-panel>") ? "" : part; };
const project = async (state) => settingsPart(await PROJECT_SETTINGS_DRAW[`project-settings-${state}`]());
const plain = (html) => text(html).replace(/&#39;/g, "'");

test("a project's Settings: a login for each provider, with what everyone has beside it, the machine it is kept on and its credit", async () => {
  const part = await project("login.operator");
  const forms = [...part.matchAll(/<form class="act" data-action="login-choose"[^]*?<\/form>/g)].map(([form]) => form);
  assert.deepEqual(forms.map((form) => /name="provider" value="([^"]+)"/.exec(form)[1]), ["anthropic", "openai", "google-ai-ultra"]);
  for (const form of forms) assert.match(form, /name="level" value="project"[^]*name="project" value="billing"/);
  assert.match(forms[0], /<select[^>]*name="login"[^>]*data-sends-empty/, "Same as everyone is sent, as no choice");
  assert.match(forms[0], /<option value="claude-own" selected>Claude, own, claude-own<\/option>/);
  assert.match(plain(forms[0]), /The default is Claude, work.*Claude, own · kept on mini2 · Included credit: \$139\.00 left of \$200\.00/);
  assert.match(plain(part), /Nightly tests has a choice of its own and keeps it/);
  assert.match(plain(part), /Who may use an included credit is set on Subscriptions and on an automation, not here/);
  assert.doesNotMatch(part, /plan-credit-use/);
  // With no choice the default pays, and what stops it is said.
  assert.match(plain(await project("login-default.operator")), /Claude, work Full until \d\d:\d\d UTC · kept on mini1/);
  assert.match(plain(await project("login-gone.operator")), /No machine has claude-gone: its jobs wait, and are refused after ten minutes\. Choose another/);
});

test("a project's Settings: no card where there is nothing to choose, and a choice nobody can read about is shown without a form", async () => {
  const one = (s) => { s.connections = s.connections.filter((row) => row.id !== "claude-own"); delete s.hosts.mini2; };
  assert.equal(settingsPart(await projectSettingsPage({ page: "project-money", logins: one })), "", "one login of each provider");
  assert.equal(settingsPart(await projectSettingsPage({})), "", "none at all");
  assert.match(plain(settingsPart(await projectSettingsPage({ page: "project-money", logins: one, chosen: { anthropic: "claude-team" } }))), /Preview the login of Claude/, "a choice in the file can be taken away");
  const unread = await project("login-unread.operator");
  assert.match(plain(unread), /claude-own.*The logins could not be read just now/);
  assert.doesNotMatch(unread, /<form/);
  for (const files of [{ triggers: { invalid: true } }, { triggers: { unreadable: "EACCES" }, residents: { unreadable: "EACCES" } }]) assert.match(plain(settingsPart(await projectSettingsPage({ page: "project-money", logins: true, snapshotMore: files }))), /automations.*could not be read, so which of them chose a login of their own is not known/);
});

test("a project's Settings: a viewer and a read-only console read the choice and change nothing, a viewer by its id, and an agent token reads none", async () => {
  for (const state of ["login.viewer", "login-read-only.operator"]) assert.doesNotMatch(await project(state), /<form|<select/, state);
  const viewer = plain(await project("login.viewer"));
  assert.match(viewer, /claude-own · kept on mini2/);
  assert.doesNotMatch(viewer, /Claude, own|Claude, work|Claude Ultra/);
  assert.match(plain(await project("login-read-only.operator")), /Claude, own/);
  assert.equal(await project("login-agent.viewer"), "");
});

test("the credit's switch is a choice only where it is one: not without dollars a run, and off from the start only where it is for marked automations", async () => {
  const none = loginPart(await edit("credit-no-limit.operator"));
  assert.match(text(none).replace(/&#39;/g, "'"), /It has No limit, so it can't: set dollars a run first/);
  assert.doesNotMatch(none, /data-action="plan-credit-use"/);
  const every = loginPart(await edit("login-every.operator"));
  assert.match(text(every), /On from the start, for each automation with a limit in dollars\. Off here keeps the credit for the others/); assert.match(every, /name="on" value="false"[^]*aria-checked="true"/);
  assert.match(loginPart(await edit("login-default.operator")), /name="on" value="true"/);
});

test("nobody but an operator reads a login's name on that tab, and one login with no credit asks nothing", async () => {
  for (const state of ["login.viewer", "login-agent.viewer"]) {
    const html = await edit(state);
    assert.doesNotMatch(loginPart(html), /<form|<select/);
    assert.doesNotMatch(html, /Claude, own|Claude Ultra|139\.00/);
  }
  const one = String(await AUTOMATION_DRAW["automation-edit-login-one.operator"]());
  assert.doesNotMatch(loginPart(one), /<form|<select|Claude/);
  assert.match(text(loginPart(one)), /It can run on no plan, so there is no login to choose|No login it can run on has an extra credit/);
  // The part itself, given all there is to read: it keeps to an operator whatever its page did.
  const published = loginsFixture(NOW), t = { type: "issue", maxCostUsd: "2", planCredit: true, logins: { anthropic: "claude-own" } };
  const given = (role, more = {}) => ({ role, now: NOW, data: { now: NOW, loginText: published.text, snapshot: { subscriptionAuth: published.status }, ...more } });
  const at = { index: 0, pageDigest: "a".repeat(64), slot: "x" };
  assert.match(String(automationLoginPart(given("operator"), t, at).login.body), /Claude, own/);
  assert.match(automationCreditLine(given("operator"), t), /^first, when the plan is full: that of Claude, own/);
  for (const role of ["viewer", "agent", undefined]) assert.deepEqual([automationLoginPart(given(role), t, at), automationCreditLine(given(role), t)], [null, null], String(role));
  for (const [role, name] of [["operator", "Claude, own"], ["viewer", null], ["agent", null]]) assert.equal(loginsOf(given(role)).logins.find((l) => l.id === "claude-own").name, name, role);
  // Issue #1581: a test of main that a skill proves runs on a login; the repository's own checks run nothing.
  const tests = (proof) => automationLoginPart(given("operator"), { ...t, type: "after_merge", id: "works", main: { proof } }, at);
  assert.match(String(tests("skill").login.body), /Claude, own/);
  assert.equal(tests("checks"), null);
  assert.match(creditMarkRefusal({ type: "after_merge" }, { main: { proof: "checks" }, maxCostUsd: "2" }), /runs no model itself/);
  assert.equal(creditMarkRefusal({ type: "after_merge" }, { main: {}, maxCostUsd: "2" }), null);
  const unread = automationLoginPart(given("operator", { loginText: null, snapshot: { subscriptionAuth: { state: "unavailable", partial: true, connections: [] } } }), t, at);
  assert.deepEqual([unread.login.names, String(unread.login.body).includes(AUTOMATION_LOGIN_WORDS.unread)], [["claude-own"], true], "a choice stays said where the logins were not read");
});

test("a login shows the limits its plan has, and one that could not be read stays not known (#1646)", async () => {
  const bars = (html, id) => [...card(html, id).matchAll(/<span class="plu-n">([^<]*)/g)].map(([, word]) => word);
  const page = await drawLogins({ logins: weeklyAlone });
  assert.deepEqual([bars(page, "claude-team"), bars(page, "claude-own")], [["Week"], ["Month", "Another limit"]]);
  const listed = text(await drawLogins({ logins: (s, tools) => { weeklyAlone(s, tools); s.hosts.mini1.logins["claude-own"] = { provider: "anthropic", ownerHost: "mini2" }; } }));
  assert.match(listed, /61% of its week/);
  assert.match(listed, /40% of its month/);
  assert.doesNotMatch(listed, /of its 5 hours/);
  // As an earlier release publishes it, or a damaged reading: a row that says it is not known.
  const unread = (s, tools) => { weeklyAlone(s, tools); tools.row("claude-team").quota.windows.push({ id: "five-hour", window: "five-hour", scope: "account", usedPercent: null, resetAt: null, state: "unknown" }); };
  const said = await drawLogins({ logins: unread });
  assert.deepEqual(bars(said, "claude-team"), ["5 hours", "Week"]);
  assert.match(text(card(said, "claude-team")), /5 hours not known/);
  // One of another length that was not read says so too, and a limit of some models measures nothing of the account.
  const week = (s, tools) => tools.row("claude-team").quota.windows;
  assert.deepEqual(bars(await drawLogins({ logins: (s, tools) => { weeklyAlone(s, tools); week(s, tools).push({ id: "other:primary", window: "other", scope: "account", usedPercent: null, resetAt: null, state: "unknown" }); } }), "claude-team"), ["Week", "Another limit"]);
  assert.deepEqual(bars(await drawLogins({ logins: (s, tools) => { weeklyAlone(s, tools); week(s, tools)[0].scope = "scoped"; } }), "claude-team"), ["5 hours", "Week", "Week, for some models"]);
  const limit = (window, scope, usedPercent, resetAt) => ({ window, scope, usedPercent, resetAt });
  const fullest = (...windows) => fullestOf({ provider: "anthropic", state: "connected", quota: { observedAt: 1_000, windows } }, 1_000);
  assert.equal(fullest(limit("seven-day", "account", 100, 999), limit("five-hour", "account", 10, 2_000)), "10% of its 5 hours", "a week that began anew");
  assert.equal(fullest(limit("seven-day", "scoped", 90, 2_000), limit("seven-day", "account", 20, null)), "90% of its week, for some models", "the limit that fills first, whichever models it is of");
  assert.equal(fullest(limit("seven-day", "account", 100, 1_000)), null);
  // Only a refusal, or nothing at all: neither limit was read. The refusal's own row is no limit with a use.
  for (const windows of [[], [{ id: "provider-error", window: "other", scope: "account", usedPercent: null, resetAt: null, state: "exhausted" }]]) assert.deepEqual(bars(await drawLogins({ logins: (s, { row }) => { row("claude-team").quota.windows = windows; } }), "claude-team"), ["5 hours", "Week"]);
});

test("a full limit of one family stops its models alone on every line of the page, and one that nobody here knows stops the login and says why (#1751)", async () => {
  const at = Date.UTC(2027, 0, 1), scope = { model: { id: null, display_name: "Fable" }, surface: null };
  const fable = normalizeClaudeQuota({ limits: [{ kind: "weekly_scoped", group: "weekly", scope, percent: 100, resets_at: new Date(at).toISOString() }] }, { observedAt: at - 1 }).windows.find((w) => w.scope === "scoped").id;
  const only = (id, more = {}) => (s, { row, now }) => {
    const { quota } = row("claude-own"), until = now + 72 * 3_600_000;
    Object.assign(quota, { state: "exhausted", until, blockedUnknownReset: false }); quota.windows.push({ id, window: "seven-day", scope: "scoped", usedPercent: 100, resetAt: until, state: "exhausted", ...more });
  };
  const page = async (change) => { const html = await drawLogins({ logins: change }); return { card: text(card(html, "claude-own") ?? card(html, "Claude, own")), all: text(html) }; };
  const published = (id, more = {}) => subscriptionAuthView({ state: "ready", partial: false, connections: [{ id: "a", provider: "anthropic", quota: { windows: [{ id, window: "seven-day", scope: "scoped", usedPercent: 9, resetAt: at, state: "available", ...more }] } }] }, { now: NOW });
  const familyIn = (v) => v.connections[0].quota.windows.find((w) => w.scope === "scoped").family;
  assert.equal(familyIn(published(fable)), "Fable"); assert.equal(familyIn(subscriptionAuthView(published(fable), { now: NOW })), "Fable", "a page closes the view it was handed once more");
  assert.equal(familyIn(published("seven-day:0123", { family: "Fable" })), null, "a word beside another limit says nothing");
  const known = await page(only(fable));
  assert.match(known.card, /Fable full until/); assert.match(known.card, /Week, Fable only/);
  assert.match(known.card, /Only the Fable models wait or go by the plan's credit\. Every other model goes on/);
  assert.match(known.all, /Fable is full until [^.]+, and the other Claude models go on\./); assert.doesNotMatch(known.card, /Everything on this login waits/);
  const other = await page(only("seven-day:0123456789abcdef"));
  assert.match(other.card, /Full until/); assert.doesNotMatch(other.card, /Fable/);
  assert.match(other.card, /Week, for some models/); assert.match(other.card, /Everything on this login waits: pi-dispatch does not know which models that limit is for/);
  // On the card itself, and nothing of the kind where its week is full too: then everything waits.
  assert.match(other.all, /A limit nobody here knows is full, so everything on it waits\./);
  const both = await page((s, tools) => { only(fable)(s, tools); Object.assign(tools.row("claude-own").quota.windows.find((w) => w.id === "seven-day"), { usedPercent: 100, state: "exhausted" }); });
  assert.doesNotMatch(both.all, /other Claude models go on|nobody here knows/); assert.match(both.all, /Full until/);
});

test("work that is held to some logins: each choice says who may pay, and a group nobody has reads as refused jobs (#1778)", async () => {
  const held = (f) => {
    f.triggers.loginGroups = { batch: { provider: "anthropic", logins: ["claude-own", "claude-team"] }, other: { provider: "openai", logins: ["chatgpt-main"] } };
    delete f.triggers.triggers[1].logins; f.triggers.triggers[1].onlyLogins = { anthropic: "batch" };
    f.triggers.triggers.push({ index: 7, name: "Gone", onlyLogins: { anthropic: "gone" } }, { index: 8, name: "Of another provider", onlyLogins: { anthropic: "other" } });
    f.projects.projects[0].onlyLogins = { anthropic: true };
  };
  const v = view({ work: held }), of = (at) => v.choices.find((c) => (at === "project" ? c.level === "project" : c.index === at));
  assert.deepEqual([of("project"), of(1), of(7), of(8)].map((c) => [c.title, c.login, c.ids, c.unknown, c.missing]), [
    ["only Claude, own", "claude-own", ["claude-own"], false, false], ["group batch", "claude-own", ["claude-own", "claude-team"], false, false],
    ["group gone", null, [], true, true], ["group other", null, [], true, true],
  ]);
  assert.deepEqual(login(v, "claude-team").uses.map((u) => u.index), [1], "a login is used by what a group lets use it");
  assert.equal(view({ work: held, operator: false }).choices.find((c) => c.level === "project").title, "only claude-own");
  const page = await drawLogins({ logins: (s) => s, work: held }), who = text(part(page, "p-wlgc-who") ?? page);
  assert.match(who, /A project held to some logins holds its automations to them/);
});

const HELD = { batch: { provider: "anthropic", logins: ["claude-own", "claude-team"] } };
const picked = (html) => /<select[^>]*name="login"[^]*?<option value="([^"]*)" selected>([^<]*)/.exec(html)?.slice(1);
test("an automation's Edit tab: only this login is a tick, a group stands with the logins, and no tick where there is no other login (#1778)", async () => {
  const forms = (html) => Object.fromEntries([...html.matchAll(/<form class="act" data-action="login-choose"[^]*?<\/form>/g)].map(([form]) => [/name="provider" value="([^"]+)"/.exec(form)[1], form]));
  const drawn = async (run, more = {}) => loginPart(await drawAutomation({ page: "trigger-edit", logins: true, file: { groups: HELD, run: { maxCostUsd: "2.00", ...run } }, ...more }));
  const free = forms(await drawn({ logins: { anthropic: "claude-own" } })), only = forms(await drawn({ logins: { anthropic: "claude-own" }, onlyLogins: { anthropic: true } })), group = forms(await drawn({ onlyLogins: { anthropic: "batch" } }));
  const tick = (form) => /<input[^>]*name="only"[^>]*>/.exec(form)?.[0] ?? null;
  assert.deepEqual([tick(free.anthropic), tick(only.anthropic)].map((input) => / checked/.test(input)), [false, true]);
  assert.deepEqual([tick(free.openai), tick(free["google-ai-ultra"])], [null, null], "one login of a provider leaves nothing to keep out");
  assert.match(picked(group.anthropic)[1], /batch/);
  assert.match(text(group.anthropic), /A group uses no login outside it already/);
  const viewer = await drawn({ logins: { anthropic: "claude-own" }, onlyLogins: { anthropic: true } }, { role: "viewer" });
  assert.doesNotMatch(viewer, /<form|<select|Claude, own/);
  assert.match(text(viewer), /only claude-own/i);
});

test("a project that leaves an automation's login out says so on both pages (#1778)", async () => {
  assert.match(plain(await project("login-group.operator")), /Nightly tests\s+chose a login that is left out here: its jobs are refused before they start/);
  assert.match(text(loginPart(await edit("login-left-out.operator"))), /Its project web allows only Claude, work, and this is none of it: its jobs are refused/);
});

test("a choice its project leaves out is no ordinary one on Subscriptions, a group with no login anywhere warns, and groups nobody could read are not none (#1778)", async () => {
  const work = (f) => {
    f.triggers.loginGroups = { away: { provider: "anthropic", logins: ["claude-x", "claude-y"] } };
    f.projects.projects = [{ id: "web", members: ["github:acme/web"], logins: { anthropic: "claude-team" }, onlyLogins: { anthropic: true } }];
    f.triggers.triggers = [
      { index: 0, name: "Nightly", type: "cron", runKind: "github", forge: "github", repository: "acme/web", logins: { anthropic: "claude-own" } },
      { index: 1, name: "Every repo", type: "label", runKind: "github", forge: "github", logins: { anthropic: "claude-own" } },
      { index: 2, name: "Right", type: "cron", runKind: "github", forge: "github", repository: "acme/web", logins: { anthropic: "claude-team" } },
    ];
    f.residents.rows = [{ name: "desk", entry: { project: "web", logins: { anthropic: "claude-own" } } }];
  };
  const v = view({ work });
  assert.deepEqual(v.choices.map((c) => [c.name ?? c.row?.name ?? c.id, c.leftOutBy]), [[null, []], ["Nightly", ["web"]], ["Every repo", ["web"]], ["Right", []], ["desk", ["web"]]].map(([name, by]) => [name ?? "web", by]));
  const page = await drawLogins({ logins: (s) => s, work });
  assert.match(text(page), /web leaves this out, so its jobs there are refused before they start/);
  assert.match(text(page), /web leaves this out, so it does not start/, "an always-on automation has no jobs");
  assert.match(text(part(page, "p-wlgc-who")), /Nightly set on the automation Claude, own web leaves it out/, "the card in front says it too");
  const unread = text(await drawLogins({ logins: (s) => s, work: (f) => { f.triggers = { invalid: "broken" }; } }));
  assert.match(unread, /The groups could not be read just now/);
  assert.doesNotMatch(unread, /No group yet/);
  const away = await drawAutomation({ page: "trigger-edit", logins: true, file: { groups: { away: { provider: "anthropic", logins: ["claude-x", "claude-y"] } }, run: { maxCostUsd: "2.00", onlyLogins: { anthropic: "away" } } } });
  assert.match(text(loginPart(away)), /No machine has a login of the group away: its jobs wait, and are refused after ten minutes\. Choose another\./);
  const settings = await PROJECT_SETTINGS_DRAW["project-settings-login-group-away.operator"]();
  assert.match(plain(settingsPart(settings)), /No machine has a login of the group batch: its jobs wait, and are refused after ten minutes\. Choose another\./);
  // An automation of every repository is in no one project: the one that leaves its choice out is named.
  const every = await drawAutomation({ page: "trigger-edit", logins: true, file: { run: { maxCostUsd: "2.00", logins: { anthropic: "claude-own" } }, projects: [{ id: "web", members: ["github:acme/web"], logins: { anthropic: "claude-team" }, onlyLogins: { anthropic: true } }] } });
  assert.match(text(loginPart(every)), /web \(only claude-team\) holds its work to other logins: the jobs of this automation for it are refused before they start/);
});

test("a group's form lists every login of its provider, and says so where there are more than it can hold (#1778)", async () => {
  const more = (count) => (s, { row }) => { for (let i = 0; i < count; i += 1) { const id = `claude-n${i}`; s.connections.push({ ...structuredClone(row("claude-own")), id, name: `Night ${i}`, active: false }); s.hosts.mini2.logins[id] = { provider: "anthropic", ownerHost: "mini2" }; } };
  const drawn = async (count) => { const page = await drawLogins({ logins: more(count), work: (f) => { f.triggers.loginGroups = { batch: { provider: "anthropic", logins: ["claude-own"] } }; } }); return [new Set([...part(page, "p-wlgc-groups").matchAll(/value="(claude-n\d+)"/g)].map(([, id]) => id)).size, /Tick at most 16\./.test(page)]; };
  assert.deepEqual([await drawn(3), await drawn(20)], [[3, false], [20, true]]);
});

test("an agent reads a group's name and the ids in it, and a login that a group lists says where to take it out (#1778)", async () => {
  const groups = { batch: { provider: "openai", logins: ["gpt-a", "gpt-b"] } };
  assert.deepEqual(agentReadProjection({ loginGroups: groups }).loginGroups, groups);
  assert.equal(agentReadProjection({ loginGroups: { batch: { provider: "openai", logins: ["someone@example.com"] } } }).loginGroups, undefined, "no group that would not load");
  const kept = loginPlanAdvice({ provider: "openai", uses: [{ kind: "group", name: "batch" }] });
  assert.match(kept, /used by the group batch\. Take gpt-b out of the group batch first, under Groups of logins on Subscriptions\.$/);
  assert.doesNotMatch(kept, /Give the work that names it/);
});

test("a project's limit is said at the provider it is of, and never of one that has none (#1778)", async () => {
  const drawn = async (row, role = "operator") => {
    const loginGroups = { some: { provider: "anthropic", logins: ["claude-team", "claude-own"] } };
    return plain(settingsPart(await projectSettingsPage({ page: "project-money", role, logins: true, snapshotMore: { triggers: { triggers: [], loginGroups }, projects: { projects: [{ id: "billing", members: ["github:acme/billing"], ...row }] } } })));
  };
  const free = /An automation's own choice wins over this one\./, others = /Without a limit, an automation's own choice wins\./, held = /Its automations can use no [^.]*\./g;
  for (const role of ["operator", "viewer"]) {
    const none = await drawn({}, role), named = await drawn({ logins: { anthropic: "claude-team" } }, role);
    for (const page of [none, named]) assert.deepEqual([free.test(page), others.test(page), page.match(held)], [true, false, null], role);
    const one = await drawn({ logins: { anthropic: "claude-team" }, onlyLogins: { anthropic: true } }, role);
    assert.deepEqual([free.test(one), others.test(one), one.match(held)], [false, true, ["Its automations can use no other Claude login."]], role);
    const group = await drawn({ onlyLogins: { anthropic: "some" } }, role);
    assert.deepEqual([others.test(group), group.match(held)], [true, ["Its automations can use no Claude login outside the group."]], role);
    const gone = await drawn({ onlyLogins: { anthropic: "nobody" } }, role);
    assert.deepEqual([others.test(gone), gone.match(held), /its jobs are refused/.test(gone)], [true, null, true], role);
    const all = await drawn({ logins: { anthropic: "claude-team", openai: "chatgpt-main", "google-ai-ultra": "ultra-main" }, onlyLogins: { anthropic: true, openai: true, "google-ai-ultra": true } }, role);
    assert.deepEqual([free.test(all), others.test(all), all.match(held).length], [false, false, 3], role);
  }
});

test("the groups can be reached from the top of the page, also where no login is left (#1778)", async () => {
  const links = async (o) => ((await drawLogins(o)).match(/href="#p-wlgc-groups"/g) ?? []).length;
  const work = (f) => { f.triggers.loginGroups = { some: { provider: "anthropic", logins: ["claude-team"] } }; };
  const noLogin = (s) => { s.connections = []; for (const host of Object.values(s.hosts)) { host.logins = {}; host.bound = {}; } };
  assert.equal(await links({ logins: noLogin, work }), 1);
  assert.equal(await links({ logins: (s) => s, work }), 1);
});

test("a group is not called gone where the file it stands in could not be read (#1778)", async () => {
  const row = { id: "billing", members: ["github:acme/billing"], onlyLogins: { anthropic: "some" } };
  const residents = [{ name: "desk", entry: { project: "billing", logins: { anthropic: "claude-own" } } }];
  for (const triggers of [{ unreadable: "EACCES" }, { invalid: "broken" }]) {
    const settings = plain(settingsPart(await projectSettingsPage({ page: "project-money", logins: true, snapshotMore: { triggers, projects: { projects: [row] } } })));
    assert.match(settings, /The logins of group some could not be read just now\./);
    assert.match(settings, /Its automations can use no Claude login outside the group\./, "the limit itself is known");
    assert.doesNotMatch(settings, /There is no group|its jobs are refused|Choose another/);
    const page = plain(await drawLogins({ logins: (s) => s, work: (f) => { f.triggers = triggers; f.projects.projects = [row]; f.residents.rows = residents; } }));
    assert.match(page, /its logins could not be read/);
    assert.match(page, /Which logins are in this group could not be read just now\./);
    assert.doesNotMatch(page, /There is no group|there is no such group|leaves (?:it|this) out/);
  }
  // One wrong group leaves the file unread by the worker, and the others in it are no more gone than before.
  const triggersPath = join(tempDir("login-groups-"), "triggers.json");
  const read = (loginGroups) => { writeFileSync(triggersPath, JSON.stringify({ version: 28, triggers: [], loginGroups })); return readTriggers({ triggersPath }); };
  const some = { provider: "anthropic", logins: ["claude-team"] };
  const wrong = read({ some, oops: { provider: "anthropic", logins: [] } }), right = read({ some });
  assert.deepEqual([wrong.loginGroupsUnread, wrong.loginGroups, right.loginGroupsUnread, right.loginGroups], [true, undefined, undefined, { some }]);
  const page = plain(await drawLogins({ logins: (s) => s, work: (f) => { f.triggers = { ...f.triggers, loginGroups: undefined, loginGroupsUnread: true }; f.projects.projects = [row]; f.residents.rows = residents; } }));
  assert.match(page, /The groups could not be read just now/);
  assert.doesNotMatch(page, /There is no group|there is no such group|No group yet|leaves (?:it|this) out/);
  // Nor is a login unused, or its credit not to be had, where who is in a group could not be read.
  const { status } = loginsFixture(NOW), auth = subscriptionAuthView(status, { now: NOW }), files = (triggers) => ({ triggers, projects: { projects: [{ ...row, onlyLogins: { anthropic: "some" } }] }, residents: { rows: [] } });
  const left = (triggers) => keptLoginLines(loginsView({ auth, status, files: files(triggers) }), "mini2", "remove").join(" ");
  assert.match(left({ triggers: [], loginGroups: { some: { provider: "anthropic", logins: ["claude-own"] } } }), /claude-own \(Claude\) is used by [^.]*billing/);
  assert.match(left({ triggers: [], loginGroupsUnread: true }), /claude-own \(Claude\) is used by nothing that could be read\..*the groups of logins could not be read\./);
  const groups = { some, oops: { provider: "anthropic", logins: [] } }, web = { id: "web", members: ["/srv/site"], onlyLogins: { anthropic: "some" } };
  for (const [index, run, projects, words] of [
    [1, { onlyLogins: { anthropic: "some" } }, undefined, /The logins of group some could not be read just now\./],
    [0, {}, [web], /Its project web is held to group some, whose logins could not be read just now\./],
  ]) {
    const edit = text(loginPart(await drawAutomation({ page: "trigger-edit", index, logins: true, file: { groups, run: { maxCostUsd: "2.00", ...run }, ...(projects === undefined ? {} : { projects }) } })));
    assert.match(edit, words);
    assert.doesNotMatch(edit, /No login it can run on has an included credit/);
    assert.doesNotMatch(edit, /There is no group|names a group that is not there|jobs are refused|Choose another/);
  }
  const missing = plain(settingsPart(await projectSettingsPage({ page: "project-money", logins: true, snapshotMore: { triggers: { triggers: [] }, projects: { projects: [row] } } })));
  assert.match(missing, /There is no group some for it: its jobs are refused\. Choose another\./, "and one that is not in the file still is");
});
