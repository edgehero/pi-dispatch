/** Issue #1870: who signed in to an agent for a machine's jobs, the button and its steps, and the two actions behind them. */
import { test } from "node:test";
import assert from "node:assert/strict";
import { AGENT_STANDINGS } from "@edgehero/pi-dispatch/agents";
import { drawLogins, LOGINS_DRAW, agentsReady } from "./helpers/logins-goldens.mjs";
import { jobsOn } from "./helpers/pools-goldens.mjs";
import { PAGE_ASKABLE_ACTIONS, PAGE_UNASKABLE } from "../src/console/actions.mjs";
import { parsePageQuery } from "../src/console/pages.mjs";
import { HOST_AGENT_ACTIONS, HOST_AGENT_ACTION_NAMES, agentPlanLines, agentReasonWords } from "../src/console/host-agents.mjs";
import { makeHostAuth } from "../src/console/host-auth.mjs";
import { hostTransport } from "../src/host-requests-client.mjs";
import { LOGIN_ENDED_WORDS } from "../src/sign-in-words.mjs";
import { agentPlaceLines } from "../src/console/panels/agent-sign-in.mjs";

const NOW = 1_800_000_000_000, SESSION = "5e".repeat(16), DIGEST = "ab".repeat(32), KEY = "0123456789abcdef";
const STEPS = "/settings/connections/subscriptions/sign-in?host=mini2&amp;agent=antigravity#p-wsia-steps";
const part = (html, id) => { const from = html.indexOf(`id="${id}"`); if (from < 0) return ""; const next = html.slice(from + 1).search(/<(?:section|div) id="p-/); return html.slice(from, next < 0 ? undefined : from + 1 + next); };
const text = (html) => html.replace(/<svg[^]*?<\/svg>/g, " ").replace(/<[^>]+>/g, " ").replaceAll("&#39;", "'").replace(/\s+/g, " ").replace(/ ([.,])/g, "$1");
const card = async (options) => part(await drawLogins(options), "p-wlgc-agent");

test("Subscriptions says of each machine who signed in for its jobs, with the one button that changes it, also where nobody has the program", async () => {
  const own = part(await LOGINS_DRAW["connections-agent-jobs.operator"](), "p-wlgc-agent");
  assert.match(text(own), /Antigravity .*mini1 tries it out before the first job Signed in since .*Sign out of Antigravity on mini1 Nobody signed in for the jobs of mini2 Needed once you give it a model Sign in to Antigravity for the jobs of mini2/);
  assert.match(text(own), /an agy that you use there yourself keeps its own/); assert.doesNotMatch(text(own), /the month that pi draws from/, "no limits shown, so nothing is said of them");
  assert.ok(own.includes(`href="${STEPS}"`)); assert.match(own, /data-action="host-agent-logout"[^>]*>.*?name="host" value="mini1".*?name="agent" value="antigravity"/s);
  assert.equal((own.match(/data-action=/g) ?? []).length, 1, "one signed in, so one to sign out");
  // Beside the limits of the program on the machine, said once.
  const both = text(part(await LOGINS_DRAW["connections-plans-agent.operator"](), "p-wlgc-agent"));
  assert.match(both, /mini1 runs jobs with it Signed in since/); assert.match(both, /Its limits are apart from the month that pi draws from\. Jobs have a sign-in of their own.*Jobs never use Google AI credits\./); assert.doesNotMatch(both, /Jobs sign in apart/);
  assert.equal(await card({}), part(await drawLogins({}), "p-wlgc-agent")); assert.equal(/for jobs|runs jobs/i.test(text(await card({}))), false, "a machine that says nothing of it is not said to lack anything");
});

test("each way a machine stands has its own words, and a button only where a press can help", async () => {
  const said = {};
  for (const state of AGENT_STANDINGS) { const html = await card({ work: (s) => agentsReady(s, { mini1: state }) }); said[state] = [text(html), /data-action="host-agent-logout"/.test(html), /agent=antigravity#p-wsia-steps/.test(html)]; }
  assert.deepEqual(Object.fromEntries(Object.entries(said).map(([state, [, out, into]]) => [state, [out, into]])), { ready: [true, false], "trial-needed": [true, false], "signed-out": [false, true], "trial-failed": [true, false], "address-blocked": [true, false], "no-venue": [false, false] });
  assert.match(said["trial-failed"][0], /It did not pass its trial on mini1/); assert.match(said["address-blocked"][0], /A blocklist closes an address it needs on mini1/); assert.match(said["no-venue"][0], /mini1 runs no job in Docker or Podman It needs one of them/);
});

test("a trial that failed or an address that is shut is said with who is signed in, and nobody is asked to sign in for it", async () => {
  for (const [state, why, href] of [["trial-failed", /Antigravity did not pass its trial on mini2, so no job runs with it there\. What its trial saw/, "#p-wupc-xagent"], ["address-blocked", /A blocklist closes an address that Antigravity needs on mini2, so no job runs with it there\. Open Network/, 'href="/fleet/network"']]) {
    const work = (s) => { agentsReady(s, { mini2: state }); delete s.hostBudgets[1].agentJobs.antigravity.since; }, html = await card({ work });
    assert.match(text(html), /on mini2 Nobody signed in(?! for)/, state); assert.doesNotMatch(html, /data-action=|p-wsia-steps/, state);
    const steps = await drawLogins({ page: "connections-sign-in", query: "host=mini2&agent=antigravity", work });
    assert.match(text(part(steps, "p-wsia-steps")), why); assert.ok(part(steps, "p-wsia-steps").includes(href)); assert.doesNotMatch(steps, /data-host-login-box|can run jobs with/);
  }
});

test("many machines are folded after four, each with its button", async () => {
  const work = (s) => { const [one] = s.hostBudgets; s.hostBudgets = [...s.hostBudgets, ...Array.from({ length: 7 }, (_, i) => ({ ...one, name: `box${i + 1}` }))]; agentsReady(s, Object.fromEntries(s.hostBudgets.map((h) => [h.name, "signed-out"]))); };
  const html = await card({ work });
  assert.match(text(html), /5 more machines/); assert.equal(html.match(/#p-wsia-steps/g).length, 9);
});

test("a viewer reads the same with no button, an agent nothing, and a read-only console nothing to press", async () => {
  const viewer = part(await LOGINS_DRAW["connections-agent-jobs.viewer"](), "p-wlgc-agent");
  assert.match(text(viewer), /Nobody signed in for the jobs of mini2/); assert.doesNotMatch(viewer, /data-action=|p-wsia-steps/);
  const locked = await card({ readOnly: true, work: agentsReady }); assert.match(text(locked), /mini1 runs jobs with it/); assert.doesNotMatch(locked, /data-action=|p-wsia-steps/);
  const agent = await drawLogins({ role: "agent", work: agentsReady }); assert.doesNotMatch(agent, /For jobs|Nobody signed in for/);
});

test("the address names a machine and an agent that runs jobs, and no login beside it", () => {
  const of = (query) => parsePageQuery("connections-sign-in", new URLSearchParams(query));
  assert.deepEqual({ ...of("host=mini2&agent=antigravity").query }, { host: "mini2", agent: "antigravity" });
  for (const query of ["agent=antigravity", "host=mini2&agent=pi", "host=mini2&agent=%3Cb%3E", "host=mini2&agent=later", "host=../x&agent=antigravity", "host=mini2&connection=a&agent=antigravity"]) { const { refusal } = of(query); assert.equal(typeof refusal, "string", query); assert.doesNotMatch(refusal, /<b>|\.\.\/x/); }
});

test("its steps say whose account, that an own agy is left alone, and what a wrong turn changes", async () => {
  const html = await LOGINS_DRAW["connections-sign-in-antigravity.operator"](), steps = part(html, "p-wsia-steps");
  assert.match(text(steps), /Sign in to Antigravity for the jobs of mini2 Nobody signed in to it for jobs on mini2 Take the Google account whose plan these jobs may use\. An agy of your own on mini2 has another sign-in, and keeps it\. Sign in at Google .*Start .*Bring back the code it shows .*choose the plan.*mini2 checks it.*It stops after 15 minutes\. The first time, mini2 makes an image/);
  assert.match(steps, /data-action="host-agent-login" data-at-once[^>]*><input type="hidden" name="host" value="mini2"><input type="hidden" name="agent" value="antigravity">/);
  assert.equal(html.match(/data-host-login-box/g).length, 1); assert.doesNotMatch(steps, / data-keeps/);
  assert.match(text(part(html, "p-wsia-done")), /Once it is done mini2 can run jobs with Antigravity If it was not tried out here yet, the first job waits for that It costs nothing.*A job it refused for this stays refused.*Choose which models it runs/);
  for (const id of ["p-wsia-before", "p-wsia-msg", "p-wsia-how", "p-wsia-paste"]) assert.match(html, new RegExp(`id="${id}"[^>]*></(?:section|div)>`), `${id} is empty`);
  const again = await LOGINS_DRAW["connections-sign-in-antigravity-again.operator"]();
  assert.match(text(part(again, "p-wsia-steps")), /The sign-in in use goes on while you do this.*Cancel or a wrong code changes nothing/); assert.match(part(again, "p-wsia-steps"), / data-keeps/);
  assert.match(text(part(again, "p-wsia-done")), /The new sign-in is in use A job at work goes on with the one it has/);
  assert.doesNotMatch(await LOGINS_DRAW["connections-sign-in-antigravity.viewer"](), /data-host-login-box|host-agent-login/);
});

test("where a machine can take no sign-in from here the page says why, with the command last", async () => {
  const of = async (change, query = "host=mini2&agent=antigravity") => part(await drawLogins({ page: "connections-sign-in", query, work: (s) => { agentsReady(s); change(s); } }), "p-wsia-steps");
  const off = await of((s) => { s.hostBudgets[1].hostRequests = null; });
  assert.match(text(off), /mini2's worker takes no sign-in from the console: that is switched off there\. On mini2 one command does the same\.*.*pi-dispatch agent sign-in antigravity/);
  const older = await of((s) => { delete s.hostBudgets[1].agentJobs; }); assert.match(text(older), /mini2 did not say how it stands with Antigravity\. Its worker is older, or has just started/); assert.doesNotMatch(text(older), /pi-dispatch agent/);
  assert.match(text(await of((s) => { s.hostBudgets[1].agentJobs.antigravity.state = "no-venue"; })), /runs no job in Docker or Podman, and Antigravity needs one of them/);
  assert.match(text(await of(() => {}, "host=mini9&agent=antigravity")), /mini9 is not heard from now\. It keeps the sign-in, so it has to be on\. Open mini9/);
  for (const html of [off, older]) assert.doesNotMatch(html, /data-host-login-box/);
});

test("where a model's agent is chosen, a machine nobody signed in on has the button, and more than one the way to all", () => {
  const view = (more = {}) => ({ role: "operator", readOnly: false, now: NOW, data: { snapshot: { hostBudgets: [] } }, ...more });
  const stands = (names) => names.map((host) => ({ host, state: "signed-out" }));
  const one = String(agentPlaceLines(view(), "antigravity", stands(["mini2"]))), two = String(agentPlaceLines(view(), "antigravity", stands(["mini2", "mini3"])));
  assert.ok(one.includes(`href="${STEPS}"`)); assert.ok(two.includes('href="/settings/connections/subscriptions#p-wlgc-agent"')); assert.match(text(two), /Nobody signed in to it on mini2 and mini3/);
  assert.doesNotMatch(String(agentPlaceLines(view({ role: "viewer" }), "antigravity", stands(["mini2"]))), /p-wsia-steps/);
  assert.equal(jobsOn("signed-out")[0].agentJobs.antigravity.state, "signed-out");
});

function world({ plan = {}, planned = {}, apply = {} } = {}) {
  const asked = [], hostRequests = {
    askHost: async (req) => {
      asked.push(req);
      if (req.phase === "plan") return { state: "planned", digest: DIGEST, transport: "queue", sealKeyId: KEY, plan: req.op === "agent-login" ? { step: "start", connection: "antigravity", since: null, boundSec: 900, busy: false, ...plan } : { connection: "antigravity", since: NOW - 1000, ...plan }, ...planned };
      return { state: "applied", reason: "ready", sealKeyId: KEY, plan: { session: SESSION }, ...apply };
    },
  };
  const hostAuth = makeHostAuth({ hostRequests, now: () => NOW }), ctx = { a: { hostRequests, hostAuth }, session: { name: "ops", role: "operator" } }, action = (name) => HOST_AGENT_ACTIONS.find((a) => a.name === name);
  return { asked, hostAuth, preview: (name, body = { host: "mini2", agent: "antigravity" }) => action(name).preview(body, ctx), apply: (name, payload) => action(name).apply({ payload }, ctx) };
}

test("the preview says whose plan is used and where it is kept, and a sign-out what Google still lists", async () => {
  const lines = async (name, plan) => (await world({ plan }).preview(name)).summary.join("\n");
  const first = await lines("host-agent-login");
  assert.match(first, /^Sign in to Antigravity on mini2\nYou sign in at Google, with the account whose plan the jobs of mini2 use/); assert.match(first, /A job can't read it\./); assert.match(first, /It stops after 15 minutes/); assert.doesNotMatch(first, /in use stays/);
  assert.match(await lines("host-agent-login", { since: NOW - 1 }), /The sign-in in use stays until the new one works\./);
  assert.match(await lines("host-agent-logout"), /A job at work goes on with it until it ends\.\nGoogle still lists it\. End its access there too: https:\/\/myaccount\.google\.com\/connections$/);
  assert.equal(agentPlanLines("host-agent-login", { host: "mini2", agent: "antigravity", plan: { since: null, boundSec: 900 } }).length, 5);
});

test("no page that a job wrote, no agent and no Assistant asks for either", () => {
  assert.equal(HOST_AGENT_ACTION_NAMES.length, 2);
  for (const name of HOST_AGENT_ACTION_NAMES) assert.ok(PAGE_UNASKABLE.includes(name) && !PAGE_ASKABLE_ACTIONS.includes(name), name);
});

test("a seal key that changed is read before it starts, and else the press starts it", async () => {
  const w = world(); assert.deepEqual([(await w.preview("host-agent-login")).extra, (await w.preview("host-agent-login")).danger], [{ atOnce: true }, false]);
  const changed = world({ planned: { sealKeyId: "f".repeat(16) } }); changed.hostAuth.pin("mini2", KEY);
  const seen = await changed.preview("host-agent-login"); assert.deepEqual([seen.extra, seen.danger], [{ atOnce: false }, true]);
});

test("a refusal names what works there, nobody is signed in beside it, and an answer that never came is not a success", async () => {
  const refusal = async (reason, more = {}) => (await world({ planned: { state: "refused", reason, digest: null, ...more } }).preview("host-agent-login")).refusal;
  assert.match(await refusal("agent-auth-at-work", { plan: { above: ["pi-job-1", "pi-job-2"] } }), /^pi-job-1 and pi-job-2 work in a folder that holds the place where mini2 keeps the sign-in, and could read it\. Nothing was started\./);
  for (const reason of ["agent-unknown", "agent-no-runtime", "agent-auth-exposed", "agent-auth-at-work", "host-older-for-agents", "login-busy", "no-seal-key", "worker-stopping", "host-did-not-answer", "unavailable"]) { const said = await refusal(reason); assert.ok(said.length > 30, reason); assert.doesNotMatch(said, new RegExp(`${reason}|subscription|connection policy`), reason); }
  assert.match(agentReasonWords("host-older-for-agents", { host: "mini2", version: "5.9.1" }), /mini2's worker \(version 5\.9\.1\) did not say how it stands with Antigravity/);
  assert.equal((await world({ planned: { state: "unchanged", reason: "ready", digest: null } }).preview("host-agent-logout")).unchanged, "Nobody is signed in to Antigravity on mini2, so there is nothing to end.");
  assert.equal((await world({ plan: { connection: "another" } }).preview("host-agent-login")).status, 409, "a plan for another agent is not this one's");
  const lost = await world({ apply: { state: "unknown", reason: "host-did-not-answer" } }).apply("host-agent-logout", { host: "mini2", agent: "antigravity", op: "agent-logout" }); assert.equal(lost.partial, true); assert.match(lost.invalid, /whether it acted is not known/);
  assert.match((await world({ apply: { plan: {} } }).apply("host-agent-login", { host: "mini2", agent: "antigravity", op: "agent-login" })).invalid, /did not name it.*15 minutes/);
});

test("a machine that says nothing of its agents is asked nothing, and every end of a sign-in has words", () => {
  const row = { name: "mini2", hostRequests: 1, sealKey: "k", sealKeyId: KEY, version: "5.9.1" }, way = (op, more, input = { connection: "antigravity", step: "start" }) => hostTransport({ host: "mini2", op, input, row: { ...row, ...more } });
  assert.deepEqual(way("agent-login", { agentJobs: null }), { refused: "host-older-for-agents", version: "5.9.1" }); assert.deepEqual(way("agent-logout", {}), { refused: "host-older-for-agents", version: "5.9.1" });
  assert.deepEqual(way("agent-login", { agentJobs: {} }), { transport: "queue" }); assert.deepEqual(way("agent-login", { agentJobs: {}, sealKeyId: null }), { refused: "no-seal-key" });
  for (const code of ["at-work", "busy", "elsewhere", "exposed", "no-runtime", "refused", "runtime-away", "unavailable", "image-missing", "image-older", "build-failed", "moved", "no-code"]) assert.ok(Object.hasOwn(LOGIN_ENDED_WORDS, `agent-auth-${code}`), code);
});
