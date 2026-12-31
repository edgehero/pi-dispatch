import assert from "node:assert/strict";
import { test } from "node:test";
import { LOGIN_ALONE_CAPABILITY } from "@edgehero/pi-dispatch/image-preflight";
import { hrefOf } from "../src/console/addresses.mjs";
import { draftLoginLive } from "../src/console/draft-login-live.mjs";
import { draftLoginSaid } from "../src/draft-login.mjs";
import { draftStopSaid } from "../src/task-draft-view.mjs";
import { drawGoals } from "./helpers/goals-goldens.mjs";
import { DRAFTER, drawNewTask } from "./helpers/new-task-goldens.mjs";

// Issue #1840: a look at the goals and every draft of pi run on the deployment's own model. Where its login can carry none of them, the page says so before anybody presses.
const NOW = Date.UTC(2026, 11, 9, 15, 13);
const login = (over = {}) => ({ id: "claude", provider: "anthropic", adapter: "pi-anthropic-oauth@0.3.11", ownerHost: "studio", active: true, state: "connected", compatibility: "ready", ...over });
const statusOf = (rows, hosts = { studio: { bound: { anthropic: { id: "claude", ownerHost: "studio" } }, logins: {} } }) => ({ state: "ready", partial: false, missing: false, silent: false, connections: rows, hosts });
const NEW = ["exitAuth", "goalsDraft", LOGIN_ALONE_CAPABILITY], OLD = ["exitAuth", "goalsDraft"];
const machine = (imageCaps, over = {}) => ({ name: "studio", imageCaps, credProviders: ["anthropic"], ...over });
const said = (rows, hosts, status = statusOf(rows)) => draftLoginSaid({ provider: "anthropic", noun: "look" }, { subscriptionAuth: status, hosts, now: NOW });

test("a job image that is too old is named with its machine, and one that is new, or does not say, is not", () => {
  assert.deepEqual(said([login()], [machine(OLD)]), {
    why: "The job image on studio is too old for a look on a login of a plan.", way: "Rebuild it, or choose another default model on Settings.", open: { page: "fleet", label: "Open Fleet" },
  });
  for (const caps of [NEW, null, undefined]) assert.equal(said([login()], [machine(caps)]), null, String(caps));
});

test("a login that a person has to mend is named, whatever the image", () => {
  for (const [state, words] of [["reauth-required", "needs signing in again"], ["disconnected", "is disconnected"], ["refresh-uncertain", "needs connecting again"], ["adapter-unavailable", "misses the package that signs in with it"]]) {
    assert.deepEqual(said([login({ state })], [machine(NEW)]), { why: `The login claude on studio ${words}, so it carries no look.`, way: "Look at Connections, or choose another default model on Settings.", open: { page: "connections", label: "Open Connections" } }, state);
  }
  assert.equal(said([login({ state: "quota-exhausted" })], [machine(NEW)]), null, "a full plan is not one a person mends");
});

test("nothing is said while one login or one key can carry it, or where that is not known", () => {
  assert.equal(said([login({ state: "reauth-required" }), login({ id: "second", active: false })], [machine(NEW)]), null, "a project may name the second");
  const two = [machine(OLD), machine(OLD, { name: "attic" })];
  const both = { studio: { bound: { anthropic: { id: "claude", ownerHost: "studio" } }, logins: {} }, attic: { bound: { anthropic: { id: "claude", ownerHost: "studio" } }, logins: {} } };
  assert.match(said([login()], two, statusOf([login()], both)).why, /on studio is too old/, "attic leaves the login to its owner, so it takes no look");
  assert.equal(said([login()], two), null, "attic has no login and pays with its key");
  assert.equal(said([login()], [machine(OLD), machine(OLD, { name: "attic", credProviders: null })]), null, "or does not say whether it has one");
  assert.match(said([login()], [machine(OLD), machine(OLD, { name: "attic", credProviders: ["openai"] })]).why, /on studio/, "attic has neither");
  assert.equal(said([login()], [machine(OLD, { name: "attic" })]), null, "its owner is away");
  assert.equal(said([], [machine(OLD)]), null, "an API key pays");
  assert.equal(said([login()], [machine(OLD)], { ...statusOf([login()]), missing: true, partial: true }), null, "a machine whose logins were not read may have one that can");
  assert.equal(said([login()], [machine(OLD)], null), null);
  assert.equal(said([login()], null), null);
});

test("the login is named before what the look costs, and an API key is still held to its cap", () => {
  const terms = { provider: "anthropic", model: "m", capMicros: 50_000 };
  const view = (hosts, rows) => ({ now: NOW, data: { snapshot: { subscriptionAuth: statusOf(rows), hostBudgets: hosts } } });
  assert.equal(draftStopSaid(terms, 90_000, view([{ name: "studio", loginAlone: false, credProviders: ["anthropic"] }], [login()])).login, true);
  assert.equal(draftStopSaid(terms, 90_000, view([{ name: "studio", loginAlone: true, credProviders: ["anthropic"] }], [login()])), null, "no cap judges a login");
  assert.deepEqual(draftStopSaid(terms, 90_000, { now: NOW, data: {} }), { login: false, why: "One draft with anthropic/m can cost up to $0.09, and a draft may spend $0.05 here.", way: "Choose another default model on Settings, or set PI_TASK_DRAFT_COST_USD to at least 0.09.", open: { page: "config", label: "Open Settings" } });
});

test("Goals and New task say it in place of the button, with the page that mends it", async () => {
  const snapshot = { subscriptionAuth: statusOf([login()]), hostBudgets: [{ name: "studio", loginAlone: false, credProviders: ["anthropic"] }] };
  const text = (html) => html.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ");
  const goals = (await drawGoals("goals", { query: "form=pi", told: { pi: { looks: [] } }, data: (d) => ({ ...d, snapshot: { ...d.snapshot, ...snapshot } }) })).html;
  assert.match(text(goals), /pi can not look with this model The job image on studio is too old for a look on a login of a plan\. Rebuild it, or choose another default model on Settings\. Open Fleet/);
  assert.doesNotMatch(goals, /data-action="goals-organise"/);
  const task = await drawNewTask({ query: "project=web", drafter: DRAFTER, snapshot });
  assert.match(text(task), /pi can not draft with this model The job image on studio is too old for a draft on a login of a plan\. Rebuild it, or choose another default model on Settings\. You can write the task yourself, which is free\. Open Fleet/);
  assert.doesNotMatch(task, /wn-ask/);
  // A page with no address would leave a button that does nothing.
  for (const [html, page] of [[goals, "fleet"], [task, "fleet"], [await drawNewTask({ query: "project=web", drafter: { ...DRAFTER, needsMicros: 70_000 } }), "config"]]) assert.match(html, new RegExp(`<a class="btn[^"]*" href="${hrefOf(page)}">`), page);
});

test("a preview asks again at the press, and what it cannot read says nothing against it", async () => {
  const terms = { provider: "anthropic", noun: "look" };
  const ctx = (over = {}) => ({ now: () => NOW, a: { paths: { valkeyUrl: "x" }, readSubscriptionStatus: async () => statusOf([login()]), rm: { readHosts: async () => ({ hosts: [machine(OLD)] }) }, ...over } });
  assert.deepEqual(await draftLoginLive(ctx(), terms), { refusal: "The job image on studio is too old for a look on a login of a plan. Rebuild it, or choose another default model on Settings. Nothing was asked" });
  assert.equal(await draftLoginLive(ctx({ rm: { readHosts: async () => ({ hosts: [machine(NEW)] }) } }), terms), null);
  for (const over of [{ readSubscriptionStatus: async () => null }, { readSubscriptionStatus: async () => { throw new Error("down"); } }, { rm: { readHosts: async () => ({ unreachable: "down" }) } }, { rm: { readHosts: async () => ({ hosts: [machine(OLD)], incomplete: "part" }) } }, { rm: {} }, { readSubscriptionStatus: () => new Promise(() => {}), subscriptionStatusMs: 5 }]) assert.equal(await draftLoginLive(ctx(over), terms), null);
});
