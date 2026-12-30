import assert from "node:assert/strict";
import { test } from "node:test";
import { NOW } from "../../launch/fixture-deployment.mjs";
import { connectedForges, connectedLogins, forgeLines, ownConnections } from "../src/console/panels/connections-front.mjs";
import { mcpSignInsOf } from "../src/mcp-sign-ins.mjs";
import { credentialsEnded, credentialsKeys, credentialsLook } from "../src/console/panels/credentials-front.mjs";
import { credentialsRelay } from "../src/console/panels/credentials.mjs";
import { consoleConnectionsFixture, receiverFixture } from "./helpers/configuration-goldens.mjs";
import { credentialsSnapshot } from "./helpers/credentials-goldens.mjs";
import { drawLogins } from "./helpers/logins-goldens.mjs";
import { relayRow } from "./helpers/relay-row.mjs";
import { consoleSubscriptionFixture } from "./helpers/subscription-auth-fixture.mjs";
import { parseDocument } from "./helpers/script-dom.mjs";

// Issue #1717: what the calm pages of Connections, Subscriptions and What jobs hold say is fine, and when they may not.

const textOf = (html) => String(html).replace(/<svg[^]*?<\/svg>/g, " ").replace(/<[^>]+>/g, " ").replaceAll("&#39;", "'").replace(/\s+/g, " ").trim();
const viewOf = (connections, more = {}) => ({ role: "operator", readOnly: false, now: NOW, query: {}, data: { connections, snapshot: {} }, ...more });
const github = async (change, more = {}) => forgeLines(viewOf(await consoleConnectionsFixture(NOW, { change }), more)).find((row) => row.title === "GitHub");
const receivers = (read) => (_, reads) => { reads.receivers = async () => read; };

test("a forge works where its events arrive, and every way they may not has words of its own", async () => {
  const fine = await github(receivers({ complete: true, more: 0, hosts: [receiverFixture(NOW)] }));
  assert.deepEqual([fine.bad, fine.works], [false, true]); assert.match(fine.small, /its own App/);
  for (const [name, change, words] of [
    ["no secret", (_, reads) => { const read = reads.environment; reads.environment = (options) => { const { WEBHOOK_SECRET: _gone, ...env } = read(options).env; return { env }; }; }, /webhook secret is not set/],
    ["receivers read in part", receivers({ complete: false, more: 1, hosts: [receiverFixture(NOW)] }), /could not be read/],
    ["no receiver", receivers({ complete: true, more: 0, hosts: [] }), /No receiver runs/],
    ["an older receiver", receivers({ complete: true, more: 0, hosts: [receiverFixture(NOW, { forges: ["gitlab"] })] }), /Restart it/],
    ["every event refused", receivers({ complete: true, more: 0, hosts: [receiverFixture(NOW, { onlyUnauthorized: true })] }), /Every event was refused/],
    ["events lost", receivers({ complete: true, more: 0, hosts: [receiverFixture(NOW, { answered503: true })] }), /3 events of the last 24 hours did not get through/],
  ]) {
    const row = await github(change);
    assert.deepEqual([row.bad, row.works], [true, false], name); assert.match(row.small, words, name);
  }
  const agent = await github(() => {}, { role: "agent" });
  assert.deepEqual([agent.bad, agent.works], [false, null], "an agent is told neither");
});

test("only somebody who may connect a forge has a button for it", async () => {
  const connections = await consoleConnectionsFixture(NOW), drawn = (more) => textOf(connectedForges(viewOf(connections, more)));
  assert.match(drawn(), /Connect Forgejo/);
  for (const more of [{ role: "viewer" }, { role: "agent" }, { readOnly: true }]) assert.doesNotMatch(drawn(more), /Connect /, JSON.stringify(more));
});

const part = (html, id) => { const el = parseDocument(html).getElementById(id); assert.ok(el, id); return el; };
const tile = (html, name) => { const el = part(html, "p-wlgc-each").querySelectorAll("li").find((li) => li.textContent.includes(name)); assert.ok(el, name); return el; };
const saidOf = (el) => textOf(el.textContent);

test("a login has room only where its use was read and stands below its reserve", async () => {
  const own = async (change) => tile(await drawLogins({ logins: (s, { row, now }) => change(row("claude-own"), now) }), "Claude, own");
  assert.match(saidOf(await own(() => {})), /has room/);
  const held = await own((row) => { row.reservePercent = 20; });
  assert.match(saidOf(held), /at its reserve/); assert.doesNotMatch(saidOf(held), /has room/);
  for (const change of [(row) => { row.quota.fresh = false; }, (row) => { row.quota.observedAt = null; }]) { const old = saidOf(await own(change)); assert.match(old, /signed in/); assert.doesNotMatch(old, /has room/); }
  const unknown = await own((row) => { row.quota.windows[0].usedPercent = null; });
  assert.match(saidOf(unknown), /5 hours.*not known/); assert.doesNotMatch(saidOf(unknown), /(?:^| )0%|null%/, "what was not read is never 0");
  assert.match(saidOf(await own((row) => { row.quota.state = "exhausted"; row.quota.until = NOW; row.state = "reauth-required"; })), /wait for the sign-in/);
});

test("only a second login of a provider can be made the default, and only by who may", async () => {
  const asks = (html) => part(html, "p-wlgc-each").querySelectorAll('form[data-action="host-auth-default"]').map((f) => f.querySelector('input[name="connection"]').getAttribute("value"));
  assert.deepEqual(asks(await drawLogins()), ["claude-own"], "ChatGPT and Google have one login each, and claude-team is the default");
  assert.deepEqual(asks(await drawLogins({ logins: (s, { row }) => { row("chatgpt-main").active = false; } })), ["claude-own"]);
  for (const more of [{ role: "viewer" }, { role: "agent" }, { readOnly: true }]) assert.deepEqual(asks(await drawLogins(more)), [], JSON.stringify(more));
});

test("jobs that wait for a login are never none where the line could not be read", async () => {
  const full = async (waiting) => saidOf(part(await drawLogins({ work: (s) => { s.waiting = waiting; } }), "p-wlgc-full"));
  const none = { at: NOW, rows: [], scheduled: [], byBucket: {}, byQueue: [], truncated: false };
  assert.match(await full(none), /No job waits for a login now/);
  for (const waiting of [{ unreachable: true }, { ...none, listsUnread: [{ queue: "pi-dispatch", code: "ETIMEDOUT" }] }]) {
    const said = await full(waiting);
    assert.match(said, /could not be read/); assert.doesNotMatch(said, /No job waits/);
  }
});

test("tokens of the runs that were read in part are at least that many", () => {
  const today = credentialsSnapshot().runs.filter((r) => NOW - Date.parse(r.endedAt ?? r.startedAt) < 20 * 3_600_000);
  const drawn = (recordsWhole) => { const snapshot = { ...credentialsSnapshot(), runs: today, recordsWhole }; return String(credentialsEnded({ role: "operator", readOnly: false, now: NOW, data: { snapshot: { ...snapshot, recordDetails: new Map(snapshot.runs.map((r) => [r.jobId, r])) } } })); };
  const whole = drawn(true), short = drawn(false);
  assert.match(whole, /aria-label="What became of \d+ token/); assert.doesNotMatch(whole, /≥/);
  assert.match(short, /aria-label="What became of at least \d+ token/); assert.match(short, /≥/);
});

test("the line of the MCP servers is fine only where each sign-in was read and none waits or needs a look", async () => {
  const connections = await consoleConnectionsFixture(NOW), server = { name: "notion", enabled: true, where: "mcp.notion.com", signIn: { host: "mini1" } };
  const row = (state) => [{ name: "mini1", mcpSignIns: [{ server: "notion", state }] }], triggers = [{ index: 0, mcp: ["notion"] }];
  const line = (hosts, used = triggers) => {
    const html = String(ownConnections(viewOf({ ...connections, mcp: { servers: [server] }, mcpSignIns: mcpSignInsOf({ servers: [server], hosts, triggers: used }) })));
    const li = parseDocument(`<!doctype html><html><head></head><body>${html}</body></html>`).querySelectorAll("li")[0];
    return [textOf(li.innerHTML), /mk--fix/.test(li.innerHTML)];
  };
  const fine = line(row("connected"));
  assert.match(fine[0], /1 MCP server none waits for a sign-in/); assert.equal(fine[1], false);
  for (const [hosts, words] of [[null, /whether their sign-ins work could not be read/], [[], /notion needs a look/], [row("unavailable"), /notion needs a look/], [row("other-host"), /notion needs a look/], [row("reauth-required"), /notion needs a sign-in/], [row("disconnected"), /notion has none yet/]]) {
    const [said, marked] = line(hosts);
    assert.match(said, words); assert.doesNotMatch(said, /none waits/); assert.equal(marked, true, said);
  }
  assert.equal(line(row("disconnected"), [])[1], false, "nothing waits for it");
  assert.match(line(row("unavailable"), [])[0], /none waits for a sign-in/, "no automation uses it");
});

test("a login that is not signed out is not said to wait for a sign-in", async () => {
  const connections = await consoleConnectionsFixture(NOW);
  const drawn = (state) => textOf(connectedLogins(viewOf({ ...connections, subscriptionAuth: consoleSubscriptionFixture(NOW, (v) => { v.connections[0].state = state; v.connections[0].quota.windows = []; }) })));
  for (const state of ["disconnected", "reauth-required"]) assert.match(drawn(state), /its jobs wait for the sign-in/, state);
  for (const state of ["other-host", "adapter-unavailable", "unknown"]) { assert.doesNotMatch(drawn(state), /wait for the sign-in|has room/, state); assert.match(drawn(state), /how much is used is not known/, state); }
});

test("an agent reads of a login whose machine is silent only that, in every part of Subscriptions", async () => {
  const drawn = async (role) => textOf(await drawLogins({ role, logins: (s, { row }) => { row("claude-own").state = "other-host"; } }));
  assert.doesNotMatch(await drawn("agent"), /another host/i); assert.match(await drawn("agent"), /No word from its machine/); assert.match(await drawn("operator"), /Owned by another host/);
});

test("each login that wants a sign-in has its way to the steps on Subscriptions, on its card and in full, past the first four too", async () => {
  const ids = Array.from({ length: 6 }, (_, i) => `claude-x${i}`);
  const html = await drawLogins({ logins: (s, { row }) => { for (const id of ids) { s.connections.push({ ...row("claude-own"), id, name: null, state: "disconnected", active: false, credit: null }); s.hosts.mini2.logins[id] = { provider: "anthropic", ownerHost: "mini2" }; } } });
  const steps = (el) => [...new Set(el.querySelectorAll("a").map((a) => /subscriptions\/sign-in\?host=mini2&(?:amp;)?connection=([^#]+)#p-wsia-steps/.exec(a.getAttribute("href") ?? "")?.[1]))].filter((id) => ids.includes(id));
  assert.equal(steps(part(html, "p-wlgc-each")).length, 4); assert.deepEqual(steps(part(html, "p-wlgc-all")).sort(), ids);
  assert.doesNotMatch(html, /data-host-login-box/, "the box a sign-in is followed in stands on the page of its steps");
});

test("where the model keys are is said of the jobs too: one that holds its key itself is named beside a relay that answers", () => {
  const all = credentialsSnapshot(), up = all.hostBudgets.slice(0, 2);
  const drawn = (over) => textOf(credentialsKeys({ role: "operator", readOnly: false, now: NOW, query: {}, data: { snapshot: { ...all, hostBudgets: up, ...over } } }));
  assert.match(drawn({}), /On the machines, but a job of Nightly tidy can hold the key itself on mini1\./, "its project opted out");
  const kept = { projects: { projects: [] } };
  assert.match(drawn(kept), /On the machines\. A job that needs a key asks the relay on its machine, and never sees it\./);
  const other = { triggers: { triggers: [{ index: 0, type: "label", name: "Try groq", flow: "x", provider: "groq" }] } }, hosts = [{ ...up[0], modelRelay: { ...relayRow({}), providers: { ...relayRow({}).providers, groq: "protocol" } } }];
  assert.match(drawn({ ...kept, ...other, hostBudgets: hosts }), /a job of Try groq can hold the key itself\./, "the relay does not serve its provider");
  assert.doesNotMatch(drawn({ triggers: { unreadable: "EACCES" } }), /never sees it/, "and nothing is promised for automations nobody read");
  // Each machine is asked for itself, whatever its name and why the other one gives the key.
  const off = relayRow({ state: "not-set-up", due: false }), token = { ...relayRow({}), providers: { ...relayRow({}).providers, anthropic: "sign-in-token", openai: "relay" } };
  const one = { ...kept, triggers: { triggers: [{ index: 0, type: "label", name: "Fix it", flow: "x", provider: "anthropic" }] } }, at = (...rows) => drawn({ ...one, hostBudgets: rows.map(([name, modelRelay]) => ({ ...up[0], name, modelRelay })) });
  assert.match(at(["alpha", off], ["beta", relayRow({})]), /Elsewhere a job that needs a key holds it itself\. alpha/);
  for (const rows of [[["alpha", off], ["beta", token]], [["alpha", token], ["beta", off]]]) assert.match(at(...rows), /Elsewhere a job that needs a key holds it itself\. Jobs of Fix it can hold it beside a relay too\./);
  assert.match(at(["a", relayRow({})], ["b", token], ["c", off]), /Jobs of Fix it can hold it beside a relay too on b\./);
  assert.match(at(["a", relayRow({})], ["b", token]), /a job of Fix it can hold the key itself on b\./);
  // A worker too old to say is not one whose jobs hold the key.
  assert.match(at(["a", relayRow({})], ["b", null]), /What a job holds elsewhere is not known/); assert.doesNotMatch(at(["a", relayRow({})], ["b", null]), /holds it itself/);
  assert.match(at(["b", null]), /Not known: the workers are too old to say/);
  // A machine with subscriptions alone has no key a job could hold.
  const plan = { ...relayRow({}), providers: { anthropic: "subscription" } }, planOff = { ...off, providers: { anthropic: "subscription", local: "no-key" } };
  for (const row of [plan, planOff]) { const said = at(["mini1", row]); assert.match(said, /Nowhere\. No machine has a model key to give a job\./); assert.doesNotMatch(said, /hold the key|holds|never sees/); }
  assert.match(at(["a", relayRow({})], ["b", planOff]), /Elsewhere no job is given a key\. .*b not set up no key to give a job/);
  // A relay with no key to pass on: no job waits for it, and it keeps none on its machine.
  const looks = (row) => textOf(credentialsLook({ role: "operator", readOnly: false, now: NOW, query: {}, data: { snapshot: { ...all, ...one, hostBudgets: [{ ...up[0], name: "mini1", modelRelay: row }] } } }));
  for (const [providers, words] of [[{ anthropic: "subscription" }, /It has no key to give a job\./], [{ anthropic: "sign-in-token" }, /Its jobs hold the key itself\./]]) for (const state of ["down", "other"]) {
    const row = { ...relayRow({ state, due: true }), providers };
    assert.match(looks(row), words); assert.doesNotMatch(looks(row) + at(["mini1", row]), /jobs wait/i);
  }
  assert.match(looks(relayRow({ state: "down", due: true })), /Its jobs wait\. No key goes into a job instead\./); assert.match(at(["mini1", relayRow({ state: "unasked", due: true })]), /jobs wait/);
  const behind = textOf(credentialsRelay({ role: "operator", readOnly: false, now: NOW, query: {}, data: { snapshot: { ...all, hostBudgets: [{ ...up[0], modelRelay: { ...relayRow({}), providers: { local: "no-key", groq: "not-served" } } }] } } }));
  assert.match(behind, /groq the key is in the job/); assert.doesNotMatch(behind, /local/, "an endpoint that takes no key puts none in the job");
  // The table behind it says the same, and names no provider that only OpenShell machines have.
  const table = (...rows) => textOf(credentialsRelay({ role: "operator", readOnly: false, now: NOW, query: {}, data: { snapshot: { ...all, hostBudgets: rows } } }));
  assert.match(table({ ...up[0], modelRelay: { ...relayRow({}), providers: { anthropic: "sign-in-token" } } }), /No job here asks a model relay/);
  assert.doesNotMatch(table({ ...up[0], modelRelay: { ...relayRow({}), providers: { anthropic: "relay" } } }, { ...up[1], backends: { ...up[1].backends, blessed: ["openshell"] }, modelRelay: { ...relayRow({ state: "no-policy" }), providers: { groq: "not-served" } } }), /groq/);
  // A relay that answers and has nothing to pass on is not one that keeps the key away from its jobs.
  assert.match(at(["a", relayRow({})], ["b", { ...relayRow({}), providers: { anthropic: "sign-in-token" } }]), /On the machines whose relay passes it on\. Elsewhere a job that needs a key holds it itself\./);
  assert.match(at(["a", plan], ["b", off]), /In the jobs that need one\. None asks a relay\./);
  assert.match(at(["a", planOff], ["b", null]), /In no job, as far as the workers say/);
  assert.match(drawn({ hostBudgets: [up[0], { ...up[1], modelRelay: off }], triggers: { unreadable: "EACCES" } }), /Which jobs ask the relay could not be read\./);
});

test("a GitHub that is asked for news works only where a poller is known to run", async () => {
  const polled = (pollers) => github((_, reads) => { const read = reads.environment; reads.environment = (o) => ({ env: { ...read(o).env, GITHUB_INGEST: "poll", POLL_REPOS: "acme/web" } }); reads.pollers = async () => pollers; });
  for (const [read, words] of [[{ complete: true, more: 0, hosts: [] }, /No poller runs, so nothing arrives/], [{ complete: false, more: 1, hosts: [] }, /Whether its poller runs is not known/], [{ complete: true, more: 0, hosts: [{ name: "mini2", unreadable: true }] }, /could not be read/]]) {
    const row = await polled(read);
    assert.deepEqual([row.bad, row.works], [true, false], String(words)); assert.match(row.small, words);
  }
});

test("logins that were read in part, or whose work was, are said as that: no default, no second login and no choice is a guess", async () => {
  const page = async (o) => textOf(await drawLogins(o)), bare = (s) => { s.triggers = { triggers: [] }; s.projects = { projects: [] }; };
  // The machine that says which login is the default is the one that was missed.
  const part = (s) => { Object.assign(s, { state: "partial", partial: true }); delete s.hosts.mini1; for (const row of s.connections) row.active = null; };
  const missed = await page({ logins: part });
  assert.match(missed, /not known not every machine's logins were read/); assert.match(missed, /Which login is its default is not known/); assert.doesNotMatch(missed, /the API key pays|key pays for work that chose no login/);
  assert.match(missed, /Go on with the next login whether it is on could not be read not known/);
  const plain = (s) => { for (const row of s.connections) { row.reservePercent = null; delete row.extraUsageCreditMicros; } };
  assert.match(await page({ logins: plain }), /Paid extra usage off Keep in reserve none/);
  assert.match(await page({ logins: (s) => { plain(s); part(s); } }), /Paid extra usage not every login could be read Keep in reserve not every login could be read/);
  assert.match(missed, /The credit a plan includes \d of \d have one[^A-Z]*, of those that could be read/);
  assert.match(await page({ work: (s) => { s.waiting = { ...s.waiting, queuesCut: 2 }; } }), /No job waits for a login in the part of the line that could be read\./); assert.match(await page({}), /No job waits for a login now\./);
  assert.match(await page({ page: "connections", logins: (s) => { plain(s); part(s); } }), /Paid extra usage not every login could be read/);
  const one = (s) => { s.connections = s.connections.filter((row) => row.id === "claude-team"); s.hosts = { mini1: { bound: {}, logins: {} } }; };
  assert.match(await page({ role: "viewer", logins: one }), /Go on with the next login needs two logins of one provider/);
  assert.doesNotMatch(await page({ role: "viewer", logins: (s) => { one(s); Object.assign(s, { state: "partial", partial: true }); } }), /needs two logins/, "a second one may be on the machine that was missed");
  // Two of them, each on its own machine: not that there are not two.
  const two = await page({ role: "viewer" }); assert.match(two, /Go on with the next login off\. It takes two logins of one provider on one machine/);
  assert.match(await page({ work: bare }), /everything on the defaults/);
  assert.match(await page({ work: (s) => { s.triggers = { missing: true }; s.projects = { missing: true }; } }), /everything on the defaults/, "files that are not there chose nothing");
  for (const work of [(s) => { bare(s); s.projects = { unreadable: "EACCES" }; }, (s) => { bare(s); s.triggers = { unreadable: "EACCES" }; }]) { const said = await page({ work }); assert.match(said, /what work chose could not be read whole/); assert.doesNotMatch(said, /everything on the defaults/); }
});

test("whether jobs are held to the list of hosts is said only where it was read", async () => {
  const at = async (egress) => { const c = await consoleConnectionsFixture(NOW); return textOf(ownConnections(viewOf({ ...c, egress: { ...c.egress, ...egress } }))); };
  assert.match(await at({ on: true }), /9 hosts for every job more on Fleet, Network/); assert.match(await at({ on: false }), /not held to it/);
  const unread = await at({ on: null }); assert.match(unread, /9 hosts on the list whether jobs are held to it could not be read/); assert.doesNotMatch(unread, /for every job/);
  assert.match(await at({ on: null, problem: "PI_EGRESS must be 0 or 1" }), /9 hosts on the list its setting is not valid, so this machine's worker does not start/);
});
