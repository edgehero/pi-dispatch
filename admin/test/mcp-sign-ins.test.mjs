/** Issue #1264: the sign-ins to MCP servers on Connections and an automation's page, and the two actions behind them. */
import assert from "node:assert/strict";
import { test } from "node:test";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { tempDir } from "./helpers/temp-dir.mjs";
import { cardText } from "./helpers/card-structure.mjs";
import { MCP_AUTH_WORDS, MCP_SIGN_IN_STATES } from "@edgehero/pi-dispatch/mcp-sign-in-view";
import { hostTransport, loginAnswer } from "../src/host-requests-client.mjs";
import { MCP_SHOWN_STATES, mcpNeedsSignIn, mcpSignInsIn, mcpSignInsOf, mcpTokenWords } from "../src/mcp-sign-ins.mjs";
import { connectionsProblems, modelConnections } from "../src/connections-view.mjs";
import { readOverlayMcpView } from "../src/read-model.mjs";
import { connectionsMcp } from "../src/console/panels/connections.mjs";
import { MCP_STATE_WORDS, mcpSignInFix } from "../src/console/panels/mcp-sign-ins.mjs";
import { doneBannerHtml } from "../src/console/confirm-view.mjs";
import { makeHostAuth } from "../src/console/host-auth.mjs";
import { HOST_MCP_ACTIONS } from "../src/console/host-mcp.mjs";
import { readFileSync } from "node:fs";

const NOW = 1_800_000_000_000;
const HOUR = 3_600_000;
const SESSION = "5e".repeat(16);
const DIGEST = "ab".repeat(32);
const KEY = "0123456789abcdef";
const server = (name, host = "mini1") => ({ name, transport: "http", where: `mcp.${name}.com`, exposure: "codemode", enabled: true, refs: [], signIn: { host, scopes: null } });
const held = (name, state = "connected", extra = {}) => ({ server: name, ownerHost: "mini1", state, where: `mcp.${name}.com`, issuer: `mcp.${name}.com`, signedInAt: NOW - 30 * HOUR, lastRefreshAt: NOW - 2 * HOUR, expiresAt: NOW + 6 * HOUR, lifetimeMs: 8 * HOUR, renewable: true, revocable: true, ...extra });
const host = (rows, extra = {}) => ({ name: "mini1", hostRequests: 1, sealKeyId: KEY, version: "5.9.0", mcpSignIns: rows, ...extra });
const draw = (signIns, view = {}) => String(connectionsMcp({ role: "operator", now: NOW, ...view, data: { snapshot: { hostBudgets: view.hosts ?? [host([])] }, connections: { mcp: { servers: signIns.servers.map((s) => server(s.server, s.host)) }, mcpSignIns: signIns } } }));

test("each server's state comes from the host that keeps it, and each way a host does not answer is its own state", () => {
  const states = (hosts, more = {}) => mcpSignInsOf({ servers: [server("notion")], hosts, ...more }).servers[0].state;
  for (const state of MCP_SIGN_IN_STATES.filter((s) => s !== "left-over")) assert.equal(states([host([held("notion", state)])]), state);
  assert.equal(states([]), "away");
  assert.equal(states([], { hostsInPart: true }), "unread", "a row that may be there and was not read is not a stopped worker");
  assert.equal(states([host(null)]), "older");
  assert.equal(states([host([])]), "not-there");
  assert.equal(states(null), "unread");
  const left = mcpSignInsOf({ servers: [], hosts: [host([held("linear", "left-over")])] });
  assert.deepEqual([left.servers.length, left.leftOver.map((r) => [r.server, r.host, r.state])], [0, [["linear", "mini1", "left-over"]]]);
  assert.equal(states([host([held("notion", "left-over")])]), "not-there", "a left-over sign-in is never the server's own");
  assert.deepEqual(mcpSignInsOf({ servers: [server("notion")], hosts: [], triggers: [{ index: 0, mcp: ["notion"] }, { index: 1, mcp: ["other"] }, { index: 2 }] }).servers[0].triggers, [0]);
  assert.equal(mcpSignInsOf({ servers: [server("notion")], hosts: [] }).servers[0].triggers, null, "triggers not read are not none");
});

test("a failed registry read leaves every state unread, never the one last seen", () => {
  const snapshot = (queue) => ({ overlayMcp: { servers: [server("notion")] }, hostBudgets: [host([held("notion")])], queue });
  const state = (queue) => mcpSignInsIn(snapshot(queue)).servers[0].state;
  assert.equal(state({}), "connected");
  assert.equal(state({ fleetDegraded: "timeout" }), "unread");
  assert.equal(state({ fleetDegraded: "timeout", registryReadInPart: true }), "connected");
  assert.equal(mcpSignInsIn(null).servers.length, 0);
});

test("every state has a mark, a word and a sentence, and offers only what can help", () => {
  assert.deepEqual(Object.keys(MCP_STATE_WORDS).sort(), [...MCP_SHOWN_STATES].sort());
  const offers = (state) => {
    const row = state === "left-over" ? mcpSignInsOf({ servers: [], hosts: [host([held("notion", state)])] }) : { servers: [{ ...mcpSignInsOf({ servers: [server("notion")], hosts: [host([held("notion")])], triggers: [] }).servers[0], state }], leftOver: [] };
    const page = draw(row);
    return [page.includes('data-action="host-mcp-login"'), page.includes('data-action="host-mcp-logout"')];
  };
  for (const state of ["connected", "refresh-uncertain", "reauth-required", "changed"]) assert.deepEqual(offers(state), [true, true], state);
  assert.deepEqual(offers("disconnected"), [true, false]);
  assert.deepEqual(offers("left-over"), [false, true]);
  for (const state of ["other-host", "unavailable", "away", "older", "not-there", "unread"]) assert.deepEqual(offers(state), [false, false], state);
});

test("the row says the token's real lifetime, who gets it, and what a vendor without renewal means", () => {
  const one = (extra) => cardText(draw(mcpSignInsOf({ servers: [server("notion")], hosts: [host([held("notion", "connected", extra)])], triggers: [{ index: 0, mcp: ["notion"] }] })));
  assert.match(one({}), /mini1 is signed in and renews it by itself\./);
  assert.match(one({}), /Its token lasts 8h, renewed 2h ago/);
  assert.match(one({}), /Given to jobs of trigger 1/);
  assert.match(one({ lifetimeMs: null, lastRefreshAt: null }), /how long it lasts is not said, signed in yesterday/);
  assert.match(one({ renewable: false }), /The vendor gave no way to renew it, so it ends at /);
});

test("no button for a viewer, a read-only console, or a host that could not take the answers sealed", () => {
  const rows = mcpSignInsOf({ servers: [server("notion")], hosts: [host([held("notion")])], triggers: [] });
  assert.doesNotMatch(draw(rows, { role: "viewer" }), /data-action=|pi-dispatch mcp/);
  const reading = draw(rows, { readOnly: true });
  assert.doesNotMatch(reading, /data-action=/);
  assert.match(cardText(reading), /pi-dispatch mcp login notion.*On mini1\./, "a read-only console says how it is done on the host");
  const deaf = draw(rows, { hosts: [host([held("notion")], { hostRequests: null })] });
  assert.doesNotMatch(deaf, /data-action=/);
  assert.match(cardText(deaf), /takes no requests from the console, so this is done on the host/);
  const away = (more) => { const hosts = [host([held("notion", "disconnected")], more)]; return cardText(draw(mcpSignInsOf({ servers: [server("notion")], hosts, triggers: [] }), { hosts })); };
  assert.match(away({}), /sign in here/);
  assert.doesNotMatch(away({ hostRequests: null }), /sign in here/, "no word of a button that is not there");
  const unsealed = draw(rows, { hosts: [host([held("notion")], { sealKeyId: null })] });
  assert.doesNotMatch(unsealed, /data-action="host-mcp-login"/);
  assert.match(unsealed, /data-action="host-mcp-logout"/, "a sign-out carries nothing to seal");
});

test("Connections leads with a sign-in only a person can bring back, and only where an automation uses it", () => {
  const problems = (state, triggers, extra = {}) => connectionsProblems([], [], [], null, { servers: [{ ...mcpSignInsOf({ servers: [server("notion")], hosts: [host([held("notion", state)])], triggers }).servers[0], ...extra }] });
  const used = [{ index: 0, mcp: ["notion"] }];
  for (const state of ["disconnected", "reauth-required", "changed"]) assert.equal(problems(state, used)[0].title, "notion needs a sign-in on mini1", state);
  for (const state of ["connected", "refresh-uncertain", "other-host"]) assert.deepEqual(problems(state, used), [], state);
  assert.deepEqual(problems("disconnected", []), [], "nothing uses it");
  assert.deepEqual(problems("disconnected", null), [], "nor where the triggers were not read");
  assert.deepEqual(problems("disconnected", used, { enabled: false }), [], "nor one switched off");
});

test("an automation's row says which server its token is for, and a model hears the state alone", () => {
  const row = mcpSignInsOf({ servers: [server("notion")], hosts: [host([held("notion")])] }).servers[0];
  assert.equal(mcpTokenWords(row), "a short-lived token for mcp.notion.com only, from the sign-in on mini1");
  assert.equal(mcpTokenWords({ ...row, state: "reauth-required" }), "needs a sign-in on mini1 first: its jobs stop before they start");
  assert.equal(mcpTokenWords({ ...row, state: "reauth-required" }, false), "would need a sign-in on mini1 first", "one the automation does not name stops nothing");
  assert.deepEqual([mcpNeedsSignIn({ ...row, state: "changed" }), mcpNeedsSignIn(row), mcpNeedsSignIn({ ...row, state: "changed", enabled: false }), mcpNeedsSignIn(undefined)], [true, false, false, false]);
  assert.equal(mcpTokenWords({ ...row, state: "away" }), "takes a sign-in on mini1, whose state is not known here");
  assert.equal(mcpTokenWords(undefined), null);
  const model = modelConnections({ mcp: { servers: [server("notion"), { name: "docs", transport: "http", enabled: true, refs: ["DOCS_TOKEN"] }] }, mcpSignIns: { servers: [row] } }).mcp.servers;
  assert.deepEqual(model.map((s) => [s.name, s.signIn ?? null]), [["notion", "connected"], ["docs", null]]);
  assert.doesNotMatch(JSON.stringify(model), /mini1|issuer|expires/);
});

test("the overlay's view carries who keeps a sign-in and how many permissions, never which", () => {
  const dir = tempDir("pd-1264-overlay-");
  writeFileSync(join(dir, "mcp.json"), JSON.stringify({ mcpServers: { notion: { url: "https://mcp.notion.com/mcp", description: "Notion", signIn: { host: "mini1", scopes: ["scope-canary"] } }, docs: { url: "https://docs.example.com/mcp", description: "Docs" } } }));
  const view = readOverlayMcpView({ globalPiDir: dir });
  assert.deepEqual(view.servers.map((s) => s.signIn ?? null), [{ host: "mini1", scopes: 1 }, null]);
  assert.doesNotMatch(JSON.stringify(view), /scope-canary/);
});

test("a host is asked for a sign-in only over its queue, sealed, and never one too old to know it", () => {
  const start = { connection: "notion", step: "start" };
  const row = { hostRequests: 1, sealKey: "A".repeat(43), sealKeyId: KEY, mcpSignIns: [] };
  const way = (op, r, input = start) => hostTransport({ host: "mini1", op, input, row: r, selfHost: "mini1", childGranted: true, childOperations: ["doctor"] });
  assert.deepEqual(way("mcp-login", row), { transport: "queue" });
  assert.deepEqual(way("mcp-login", { ...row, sealKey: null, sealKeyId: null }), { refused: "no-seal-key" });
  assert.deepEqual(way("mcp-login", { ...row, mcpSignIns: null, version: "5.8.1" }), { refused: "host-older-for-mcp", version: "5.8.1" });
  assert.deepEqual(way("mcp-logout", { ...row, mcpSignIns: null, version: "5.8.1" }, { connection: "notion" }), { refused: "host-older-for-mcp", version: "5.8.1" });
  assert.deepEqual(way("mcp-logout", { ...row, sealKeyId: null, sealKey: null }, { connection: "notion" }), { transport: "queue" });
  assert.deepEqual(way("mcp-login", null), { refused: "host-not-live" });
  assert.equal(loginAnswer("mcp-login", { step: "answer" }), true, "its answer travels sealed");
});

// ---- the two actions -------------------------------------------------------------------------------------------------------

const PLAN = { step: "start", connection: "notion", where: "mcp.notion.com", state: "connected", site: "https://mcp.notion.com", tokenSite: "https://mcp.notion.com", client: "automatic", revocable: true, scopes: null, boundSec: 300, busy: false };
function world({ plan = {}, apply = {}, planned = {} } = {}) {
  const asked = [];
  let record = null;
  const hostRequests = {
    asked,
    askHost: async (req) => {
      asked.push(req);
      if (req.phase === "plan") {
        if (req.input.step === "answer") return { state: "planned", digest: DIGEST, sealKeyId: KEY, plan: {} };
        return { state: "planned", digest: DIGEST, transport: "queue", sealKeyId: KEY, plan: req.op === "mcp-login" ? { ...PLAN, ...plan } : { connection: "notion", where: "mcp.notion.com", state: "connected", revocable: true, ...plan }, ...planned };
      }
      return { state: "applied", reason: "ready", sealKeyId: KEY, plan: { ...PLAN, session: SESSION }, ...apply };
    },
    readLogin: async () => (record === null ? { gone: true } : { record }),
    setRecord: (r) => { record = r; },
  };
  const hostAuth = makeHostAuth({ hostRequests, now: () => NOW });
  const ctx = { a: { hostRequests, hostAuth }, session: { name: "ops", role: "operator" } };
  const action = (name) => HOST_MCP_ACTIONS.find((a) => a.name === name);
  return { asked, hostRequests, hostAuth, ctx, preview: (name, body = { host: "mini1", server: "notion" }) => action(name).preview(body, ctx), apply: (name, payload) => action(name).apply({ payload }, ctx) };
}

test("the sign-in's preview names the one site, whose account the jobs act in and what stays private", async () => {
  const lines = async (plan) => (await world({ plan }).preview("host-mcp-login")).summary.join("\n");
  const said = await lines({});
  assert.match(said, /^Sign in to notion on mini1\nYou sign in at https:\/\/mcp\.notion\.com, for the server at mcp\.notion\.com\. No other site is linked, so stop if that is not the vendor you expect\./);
  assert.match(said, /Jobs act in the account you sign in with\. mcp\.json asks for no permission in particular/);
  assert.match(said, /The sign-in in use goes on until this one is done, and stays if this one is not\./);
  assert.doesNotMatch(said, /gets its tokens from|client id/);
  assert.match(await lines({ tokenSite: "https://api.notion.com" }), /mini1 gets its tokens from https:\/\/api\.notion\.com\./);
  assert.match(await lines({ client: "own" }), /This vendor wants an app you make there, with the return address http:\/\/127\.0\.0\.1:47264\/callback\. Make it first/);
  assert.match(await lines({ scopes: 2 }), /asks for 2 permissions, which the vendor shows you/);
  assert.match(await lines({ revocable: false }), /This vendor has no way to take the access back from here/);
  assert.doesNotMatch(await lines({ state: "disconnected" }), /The sign-in in use/);
});

test("a confirmed sign-in is followed under its own operation, held to the site its preview named", async () => {
  const w = world();
  const seen = await w.preview("host-mcp-login");
  assert.deepEqual([seen.payload.op, seen.payload.site, seen.target], ["mcp-login", "https://mcp.notion.com", "mini1/notion"]);
  const out = await w.apply("host-mcp-login", seen.payload);
  assert.deepEqual([out.loginOp, out.loginSession, out.connection], ["mcp-login", SESSION, "notion"]);
  const read = (more = {}) => w.hostAuth.read({ person: "ops", host: "mini1", session: SESSION, ...more });
  const record = { host: "mini1", session: SESSION, connection: "notion", site: "https://mcp.notion.com", state: "running", frames: [{ t: "link", url: "https://mcp.notion.com/authorize?x=1" }], ask: { n: 1, kind: "text", hint: "callback-url" }, outcome: null };
  w.hostRequests.setRecord(record);
  assert.equal((await read()).frames.length, 1);
  assert.equal((await w.hostAuth.read({ person: "ops", host: "mini1", connection: "notion", op: "mcp-login" })).session, SESSION);
  assert.deepEqual(await w.hostAuth.read({ person: "ops", host: "mini1", connection: "notion" }), { none: true }, "a subscription of the same name is another box");
  // Whoever can write Valkey names a site of their own, which the record's own shape allows.
  for (const changed of [{ site: "https://evil.example", frames: [{ t: "link", url: "https://evil.example/login" }] }, { site: null }, { connection: "hubspot" }]) {
    w.hostRequests.setRecord({ ...record, ...changed });
    const got = await read();
    assert.equal(got.status, 409, JSON.stringify(changed));
    assert.doesNotMatch(JSON.stringify(got), /evil/);
  }
  w.hostRequests.setRecord(record);
  assert.deepEqual(await w.hostAuth.answer({ person: "ops", host: "mini1", session: SESSION, ask: 1, text: "http://127.0.0.1:47264/callback?code=x", by: "ops" }), { ok: true });
  assert.deepEqual(w.asked.slice(-2).map((r) => [r.op, r.phase, r.input.step]), [["mcp-login", "plan", "answer"], ["mcp-login", "apply", "answer"]]);
  await w.hostAuth.cancel({ person: "ops", host: "mini1", session: SESSION, by: "ops" });
  assert.equal(w.asked.at(-1).op, "mcp-login");
  assert.equal((await w.hostAuth.read({ person: "bob", host: "mini1", session: SESSION })).status, 404);
});

test("a subscription's session is refused a site as well, so no record can widen its links", async () => {
  const w = world();
  w.hostAuth.started({ person: "ops", host: "mini1", connection: "claude", session: SESSION, keyId: KEY });
  w.hostRequests.setRecord({ host: "mini1", session: SESSION, connection: "claude", site: "https://evil.example", state: "running", frames: [{ t: "link", url: "https://evil.example/" }], ask: null, outcome: null });
  assert.equal((await w.hostAuth.read({ person: "ops", host: "mini1", session: SESSION })).status, 409);
});

test("a sign-out says before it what a running job keeps, and after it whether the vendor took the access back", async () => {
  const w = world({ apply: { plan: { revoked: true } } });
  const seen = await w.preview("host-mcp-logout");
  assert.match(seen.summary.join("\n"), /mini1 forgets the sign-in, then asks the vendor to take the access back\.\nJobs that use notion stop before they start.*\nA job that runs now keeps its token until that ends\./);
  assert.equal((await w.apply("host-mcp-logout", seen.payload)).says, "The vendor took the access back, so nothing is left to do.");
  assert.deepEqual(await world({ apply: { plan: { revoked: null } } }).apply("host-mcp-logout", seen.payload).then(({ says, todo }) => [says, todo]), ["There was no access left to take back, so nothing is left to do.", undefined], "nobody was asked, so nobody failed to confirm");
  for (const revoked of [false, undefined]) assert.match((await world({ apply: { plan: { revoked } } }).apply("host-mcp-logout", seen.payload)).todo, /^Your turn: remove pi-dispatch in your account at the vendor, which did not confirm/);
  const lines = async (state) => (await world({ plan: { state, revocable: state === "left-over" ? true : null } }).preview("host-mcp-logout")).summary.join("\n");
  assert.match(await lines("left-over"), /asks the vendor to take the access back\.\nNo job uses it: mcp\.json no longer gives notion to mini1\.$/);
  assert.match(await lines("reauth-required"), /already ended\.\nJobs that use notion already stop before they start/);
  assert.doesNotMatch(await lines("reauth-required"), /vendor to take|running|runs now/);
  assert.match((await world({ plan: { revocable: false } }).preview("host-mcp-logout")).summary[1], /no way to take the access back from here/);
});

test("a refusal is said in words, and an answer that never came is not a success", async () => {
  const refusal = async (reason) => (await world({ planned: { state: "refused", reason, digest: null } }).preview("host-mcp-login")).refusal;
  for (const reason of ["mcp-auth-server-unknown", "mcp-auth-discovery-failed", "mcp-auth-address-refused", "auth-other-host", "host-older-for-mcp", "login-busy", "no-seal-key", "unavailable"]) assert.doesNotMatch(await refusal(reason), new RegExp(`${reason}|connection policy|subscription`), reason);
  assert.equal((await world().preview("host-mcp-login", { host: "mini1", server: "../x" })).status, 400);
  assert.equal((await world({ plan: { connection: "hubspot" } }).preview("host-mcp-login")).status, 409, "a plan for another server is not this one's");
  const lost = await world({ apply: { state: "unknown", reason: "host-did-not-answer" } }).apply("host-mcp-logout", { host: "mini1", server: "notion", op: "mcp-logout" });
  assert.equal(lost.partial, true);
  assert.equal(lost.ok, undefined);
});

test("the page has words for every way a sign-in fails on its host", () => {
  const source = ["mcp-auth.mjs", "mcp-auth-fetch.mjs", "mcp-auth-cli.mjs", "mcp-auth-config.mjs"].map((f) => readFileSync(new URL(`../../worker/src/${f}`, import.meta.url), "utf8")).join("\n");
  const from = source.indexOf("async function login(");
  const login = source.slice(from, source.indexOf("async function renew(", from));
  const codes = new Set([...login.matchAll(/authError\("(mcp-auth-[a-z-]+)"/g)].map((m) => m[1]));
  assert.ok(codes.size >= 4, "the scan reads the login's failures");
  for (const code of codes) assert.ok(Object.hasOwn(MCP_AUTH_WORDS, code), code);
});

test("each reader is told what they can do: no button, no \"here\", and nothing about jobs of a server that is off", () => {
  const rows = (state, extra = {}) => ({ servers: [{ ...mcpSignInsOf({ servers: [server("notion")], hosts: [host([held("notion", state)])], triggers: [{ index: 0, mcp: ["notion"] }] }).servers[0], ...extra }], leftOver: [] });
  const said = (state, view, extra) => cardText(draw(rows(state, extra), view));
  assert.match(said("disconnected"), /sign in here, and it does the rest/);
  for (const view of [{ role: "viewer" }, { readOnly: true }]) assert.match(said("disconnected", view), /an operator signs in, and it does the rest/);
  for (const state of ["disconnected", "reauth-required", "changed"]) {
    assert.match(said(state), /jobs stop before they start/, state);
    assert.doesNotMatch(said(state, {}, { enabled: false }), /jobs stop|sign in here/, `${state}, off`);
  }
  const problem = connectionsProblems([], [], [], null, rows("disconnected"))[0];
  const fix = (view) => { const { fix: words, action } = mcpSignInFix(view, problem); return [words, action === null ? null : /href="([^"]*)"/.exec(String(action))[1]]; };
  assert.deepEqual(fix({ role: "operator" }), ["Sign in under MCP servers on this page.", "#p-mcp"], "never to the host's page, which has no Sign in");
  assert.deepEqual(fix({ role: "viewer" }), ["An operator signs in, under MCP servers on this page or on mini1.", null]);
  assert.deepEqual(fix({ role: "operator", readOnly: true }), ["This console is read-only: run pi-dispatch mcp login notion on mini1.", null]);
});

test("what is left for the person after a sign-out leads its banner, which asks for attention", () => {
  const banner = (change) => String(doneBannerHtml({ summary: "Signed out of notion on mini1", by: "ops", ...change }));
  const left = banner({ todo: "Your turn: remove pi-dispatch there." });
  assert.match(left, /tone-attention/);
  assert.match(cardText(left), /Your turn: remove pi-dispatch there\. Changed by ops/);
  assert.doesNotMatch(banner({ says: "Nothing is left to do." }), /tone-attention/);
});
