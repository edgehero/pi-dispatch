/**
 * What the previews of a rename and a retirement say of the logins the machine keeps (issues #1605 and #1606): each by its id with the work
 * that uses it and what its included credit has left, that neither goes along, and nothing that was not read as nothing.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { loginsFixture, loginsWork } from "./helpers/logins-fixture.mjs";
import { MACHINE_ACTIONS } from "../src/console/machine-actions.mjs";

const NOW = Date.UTC(2026, 6, 18, 15, 50);
const act = (name) => MACHINE_ACTIONS.find((a) => a.name === name);
const BOUND = [{ what: "subscription", count: 3, names: ["claude-team", "chatgpt-main", "ultra-main"] }];
const PLAN = { rename: { to: "attic", bound: BOUND, automations: 0, receiver: "none", console: false, manager: "systemd" }, retire: { jobs: "none", deadlineMin: 30, bound: BOUND, proxies: [], timer: false, receiver: false, console: false, manager: "systemd", failed: 0 } };

/** The console's own reads over the fixture; `status` null is a read that failed. */
function world({ change = () => {}, status = undefined, files = {}, reason = "machine-bound", plan = (op) => PLAN[op] } = {}) {
  const snapshot = {};
  loginsWork(snapshot);
  const reads = { triggers: snapshot.triggers, projects: snapshot.projects, ...files };
  const rm = { readSubscriptionStatusOf: async ({ text }) => { assert.notEqual(text, true, "no name a person gave is asked for"); return status === undefined ? loginsFixture(NOW, change).status : status; }, readTriggers: () => reads.triggers, readProjects: () => reads.projects };
  return { session: { name: "ann" }, now: () => NOW, a: {
    rm, paths: { valkeyUrl: "redis://127.0.0.1:1" }, hostRequests: { askHost: async ({ op }) => ({ state: "refused", reason, plan: plan(op) }) },
    goneMachines: { facts: async () => ({ facts: { live: false, bound: [], cut: [], failed: 0 } }), automations: async () => [] },
  } };
}
const refusal = async (name, ctx) => { const out = await act(name).preview({ host: "mini1", ...(name === "host-rename" ? { to: "attic" } : { jobs: "none", deadlineMin: "30" }) }, ctx); assert.equal(out.status, 409); return out.refusal; };
const gone = async (ctx) => (await act("host-retire-gone").preview({ host: "mini2", jobs: "none" }, ctx)).summary.join("\n");
const away = (s) => { s.hosts.mini1.logins["claude-own"] = { provider: "anthropic", ownerHost: "mini2" }; delete s.hosts.mini2; Object.assign(s.connections[1], { state: "other-host", quota: undefined, credit: undefined }); };

test("a rename and a retirement are refused while a login is there, and name each login, its work and what its credit has left", async () => {
  for (const [name, end] of [["host-rename", "neither goes along to a new name"], ["host-retire", "neither goes to another machine by itself"]]) {
    const said = await refusal(name, world());
    assert.match(said, /3 plans are signed in on it: claude-team, chatgpt-main, ultra-main\. To settle it: take it out on Connections first/, name);
    assert.match(said, /claude-team \(Claude\) is used by everything on mini1 without a login of its own\. Of its included credit \$61\.90 of \$100\.00 is left, and \$4\.00 is set aside for runs at work\./, name);
    assert.match(said, /chatgpt-main \(ChatGPT\) is used by[^.]*\. Of its included credit \$500\.00 of \$500\.00 is left\. ultra-main/, name);
    assert.ok(said.includes(end) && said.endsWith("it goes on from what was spent. Nothing was changed."), said);
    for (const own of ["Claude, work", "Claude Max", "ChatGPT Pro"]) assert.ok(!said.includes(own), `${name}: no ${own}, since a refusal is in the audit`);
  }
  const lists = (s) => { s.hosts.mini2.next = { anthropic: ["claude-own", "claude-team"] }; };
  assert.match(await refusal("host-rename", world({ change: lists })), /claude-team \(Claude\) is used by everything on mini1 without a login of its own and the list of next logins on mini2\./);
});

test("what was not read is said, and never nothing", async () => {
  assert.match(await refusal("host-retire", world({ status: null })), /What its logins are used for could not be read just now\. Nothing was changed\.$/);
  assert.match(await refusal("host-retire", world({ files: { projects: { unreadable: "EACCES" } } })), /Whether more work uses it is not known: the projects could not be read\./);
  const unknown = (s, { row }) => { row("claude-team").credit = { ...row("claude-team").credit, left: null, spent: null, reserved: null, before: null, start: null, end: null, closed: "count-unknown" }; };
  assert.match(await refusal("host-retire", world({ change: unknown })), /What is left of its included credit of \$100\.00 is not known\./);
  // Held by something else alone: today's words, and nothing of logins.
  assert.doesNotMatch(await refusal("host-retire", world({ plan: (op) => ({ ...PLAN[op], bound: [{ what: "approval", count: 1, names: ["gh-1"] }] }) })), /login|credit/);
});

test("of a machine that is gone: the login another file still names, or that work chose and no machine keeps", async () => {
  const named = await gone(world({ change: away }));
  assert.match(named, /claude-own \(Claude\) was signed in on mini2 and is used by project docs and Nightly tests\. A job that needs it waits about ten minutes and then ends with that reason: it goes to no other login and to no key\./);
  assert.match(named, /stays in Valkey, so a login of the same id goes on from it/);
  const lost = await gone(world({ change: (s) => { delete s.hosts.mini2; s.connections = s.connections.filter((row) => row.id !== "claude-own"); } }));
  assert.match(lost, /No machine that runs keeps claude-own \(Claude\), which project docs and Nightly tests chose\. If it was on mini2, it is gone with it\./);
  assert.match(await gone(world({ status: null })), /Which logins mini2 kept could not be read\./);
  assert.doesNotMatch(await gone(world({ change: (s) => { s.connections = s.connections.filter((row) => row.ownerHost === "mini1"); delete s.hosts.mini2; }, files: { triggers: { triggers: [] }, projects: { missing: true } } })), /login|credit/);
});
