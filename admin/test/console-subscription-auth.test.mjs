import { loadPageData, renderPage } from "../src/console/pages.mjs";
import assert from "node:assert/strict";
import { test } from "node:test";
import { NO_USAGE_READ_TEXT, modelsSubscriptionQuota } from "../src/console/panels/subscription-auth.mjs";
import { connectionsSubscriptionAuth } from "../src/console/panels/logins.mjs";
import { loginsEach } from "../src/console/panels/logins-front.mjs";
import { consoleSubscriptionFixture } from "./helpers/subscription-auth-fixture.mjs";
import { subscriptionAuthForAgent } from "../src/subscription-auth-view.mjs";
import { publishedAdmission } from "@edgehero/pi-dispatch/subscription-quota";
import { LOGIN_NOTICES } from "@edgehero/pi-dispatch/auth-login-frames";
import { readConnections, modelConnections } from "../src/connections-view.mjs";
import { readModelsView, modelsForAgent } from "../src/models-view.mjs";
import { withoutShellSearch } from "./helpers/shell-search.mjs";

const NOW = Date.UTC(2026, 9, 31, 12);
const draw = (page, value, options = {}) => String((page === "connections" ? connectionsSubscriptionAuth : modelsSubscriptionQuota)({ role: "operator", readOnly: false, now: NOW, data: { now: NOW, [page === "models-all" ? "models" : page]: { subscriptionAuth: value } }, ...options }));
const text = value => value.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").replace(/ ([.,;])/g, "$1");

test("Connections separates exact adapter compatibility from credential health, and offers its owner host's buttons with the commands folded below (#1293 PR 6b)", () => {
  const value = consoleSubscriptionFixture(NOW), doc = draw("connections", value);
  for (const fact of ["pi-anthropic-oauth@0.3.6", "mini1", "Pinned artifact verified; job checks remain", "Connected", "2026-10-31 13:00 UTC", "Disabled"]) assert.ok(text(doc).includes(fact), fact);
  // Sign out and Read usage, each a person's form naming the owner host and the connection, never a token.
  for (const action of ["host-auth-logout", "host-auth-usage"]) assert.ok(doc.includes(`<form class="act" data-action="${action}" autocomplete="off"><input type="hidden" name="host" value="mini1"><input type="hidden" name="connection" value="claude-work">`), action);
  // Sign in opens the steps on their own page (issue #1756), where the page's script follows the session.
  assert.ok(doc.includes('href="/settings/connections/subscriptions/sign-in?host=mini1&amp;connection=claude-work#p-wsia-steps"'));
  assert.doesNotMatch(doc, /host-auth-login"|data-host-login-box/);
  // The commands stay, folded below the buttons, closed.
  const fold = /<details class="fallback"><summary>[^]*?Or on the host<\/summary><div class="fallback__b">([^]*?)<\/div><\/details>/g;
  const folded = [...doc.matchAll(fold)].map((m) => text(m[1])).join(" ");
  assert.match(folded, /pi-dispatch auth login claude-work/); assert.match(folded, /pi-dispatch auth logout claude-work/); assert.match(folded, /pi-dispatch auth usage claude-work/);
  assert.doesNotMatch(doc, /oauth\/|accessToken/);
  const unknown = draw("connections", consoleSubscriptionFixture(NOW, v => { delete v.connections[0].compatibility; }));
  assert.match(unknown, /Compatibility not published/); assert.doesNotMatch(unknown, /Pinned artifact verified; job checks remain/);
});

test("all adapter and credential exceptional states have truthful text and a glyph", () => {
  for (const [compatibility, words] of [["disabled", "Extension disabled"], ["unstaged", "Extension not staged"], ["unpinned", "Exact version not pinned"], ["conflicting", "Conflicting provider overrides"], ["version-mismatch", "Adapter version mismatch"], ["unavailable", "Adapter unavailable"]]) {
    const doc = draw("connections", consoleSubscriptionFixture(NOW, v => { v.connections[0].compatibility = compatibility; }));
    assert.ok(text(doc).includes(words)); assert.match(doc, /<svg[^>]*><use/);
  }
  for (const [state, words] of [["disconnected", "Disconnected"], ["reauth-required", "Sign-in required"], ["refresh-uncertain", "Refresh outcome uncertain"], ["other-host", "Owned by another host"], ["adapter-unavailable", "Adapter unavailable"]]) {
    assert.ok(text(draw("connections", consoleSubscriptionFixture(NOW, v => { v.connections[0].state = state; }))).includes(words), state);
  }
});

test("Models shows observed percentages and resets, preserves exhaustion on stale status, and never substitutes zero for unknown", () => {
  const doc = draw("models-all", consoleSubscriptionFixture(NOW));
  for (const fact of ["5 hours 100%", "Week 42%", "read 11:", "Quota exhausted", "Fresh, observed", "Waiting until 2026-10-31 12:30 UTC", "the dollar caps still apply"]) assert.ok(text(doc).includes(fact), fact);
  const stale = draw("models-all", consoleSubscriptionFixture(NOW, v => { v.connections[0].quota.observedAt = NOW - 600_000; }));
  assert.match(stale, /Exhaustion retained/); assert.match(stale, /Stale or freshness unknown/); assert.doesNotMatch(stale, /Quota observed available/);
  const unknown = draw("models-all", consoleSubscriptionFixture(NOW, v => { v.connections[0].quota = null; }));
  assert.match(unknown, /not read yet/); assert.doesNotMatch(unknown, /class="pbar|0%|Quota observed available/);
  const trial = draw("models-all", consoleSubscriptionFixture(NOW, v => { Object.assign(v.connections[0].quota, { blockedUnknownReset: true, until: null, trialAvailable: false }); }));
  assert.match(trial, /Exhausted; reset unknown/); assert.match(text(trial), /pi-dispatch auth trial claude-work/);
  assert.match(trial, /does not clear account exhaustion or start a job here/);
  assert.match(text(trial), /A fresh observation or explicit host trial is needed/, "no retest published: the words of before issue #960");
  const retest = draw("models-all", consoleSubscriptionFixture(NOW, v => { Object.assign(v.connections[0].quota, { blockedUnknownReset: true, until: null, trialAvailable: false, retestAt: NOW + 6 * 3_600_000, trialClaimedAt: null }); }));
  assert.match(text(retest), /One job retests the connection from 2026-10-31 18:00 UTC; a retest the provider answers clears it; an explicit host trial can come sooner\./);
  // A refusal the provider wrote is cleared by a trial job it answers, so the trial note says so; usage-read windows keep the old words.
  assert.match(text(retest), /Trial authorizes one fresh, normally budgeted pickup check\. It starts no job here; a trial job the provider answers clears the refusal\./);
  assert.doesNotMatch(retest, /does not clear account exhaustion/);
  // A claimed retest not yet settled says so, rather than its claim plus six hours as the next time.
  const running = draw("models-all", consoleSubscriptionFixture(NOW, v => { Object.assign(v.connections[0].quota, { blockedUnknownReset: true, until: null, trialAvailable: false, trialClaimedAt: NOW - 60_000, retestAt: NOW - 60_000 + 6 * 3_600_000 }); }));
  assert.match(text(running), /One job is retesting the connection since 11:59 UTC; a retest the provider answers clears it\./);
  assert.doesNotMatch(text(running), /retests the connection from/);
  // Six hours on, a claimed trial that never settled has its retest due again.
  const due = draw("models-all", consoleSubscriptionFixture(NOW, v => { Object.assign(v.connections[0].quota, { blockedUnknownReset: true, until: null, trialAvailable: false, trialClaimedAt: NOW - 7 * 3_600_000, retestAt: NOW - 3_600_000 }); }));
  assert.match(text(due), /One job retests the connection from 2026-10-31 11:00 UTC/);
  for (const bad of ["soon", -1, 1e20]) assert.match(text(draw("models-all", consoleSubscriptionFixture(NOW, v => { Object.assign(v.connections[0].quota, { blockedUnknownReset: true, trialAvailable: false, retestAt: bad }); }))), /explicit host trial is needed/, String(bad));
});

test("issue #1046: the usage refresh is offered only where the adapter reads usage; a ChatGPT connection says how its quota is known", () => {
  const chatgpt = (v) => { Object.assign(v.connections[0], { id: "chatgpt-main", provider: "openai", adapter: "openai-chatgpt" }); };
  for (const page of ["models-all", "connections"]) {
    const claude = text(draw(page, consoleSubscriptionFixture(NOW)));
    assert.match(claude, /Read usage/, page); assert.match(claude, /pi-dispatch auth usage claude-work/, page);
    const openai = text(draw(page, consoleSubscriptionFixture(NOW, chatgpt)));
    assert.doesNotMatch(openai, /Read usage|auth usage/, page);
    // An adapter the page does not know is offered no usage refresh either: it cannot vouch that one works.
    assert.doesNotMatch(text(draw(page, consoleSubscriptionFixture(NOW, v => { v.connections[0].adapter = "pi-anthropic-oauth@9.9.9"; }))), /auth usage/, page);
  }
  assert.ok(text(draw("models-all", consoleSubscriptionFixture(NOW, chatgpt))).includes(NO_USAGE_READ_TEXT), "the Models card says how a ChatGPT quota is known");
  assert.ok(!text(draw("models-all", consoleSubscriptionFixture(NOW))).includes(NO_USAGE_READ_TEXT), "never for a connection that reads usage");
  // The sentence is for every reader, the commands for a writable operator only; with no usage and no trial, no command block.
  assert.ok(text(draw("models-all", consoleSubscriptionFixture(NOW, chatgpt), { role: "viewer" })).includes(NO_USAGE_READ_TEXT));
  assert.doesNotMatch(draw("models-all", consoleSubscriptionFixture(NOW, chatgpt)), /sa-commands/);
  const trial = text(draw("models-all", consoleSubscriptionFixture(NOW, v => { chatgpt(v); Object.assign(v.connections[0].quota, { blockedUnknownReset: true, until: null, trialAvailable: false }); })));
  assert.match(trial, /pi-dispatch auth trial chatgpt-main/, "a ChatGPT connection keeps the trial command");
  assert.doesNotMatch(trial, /auth usage/);
});

test("viewer, agent and read-only operators read safe facts but receive no commands or authentication controls", () => {
  const safe = consoleSubscriptionFixture(NOW, v => { v.connections[0].quota.trialAvailable = true; });
  for (const page of ["connections", "models-all"]) for (const options of [{ role: "viewer" }, { role: "agent" }, { role: "operator", readOnly: true }]) {
    const doc = draw(page, options.role === "agent" ? subscriptionAuthForAgent(safe) : safe, options);
    assert.match(doc, /claude-work/); assert.match(doc, /mini1/);
    assert.doesNotMatch(doc, /pi-dispatch auth|data-copy|<form|data-action=/, `${page} ${JSON.stringify(options)}`);
  }
});

test("both actual readers use the injected published observation, and machine projections retain only typed safe status", async () => {
  const safe = consoleSubscriptionFixture(NOW); let reads = 0;
  const subscriptionAuth = async () => { reads++; return safe; };
  const connections = await readConnections({ now: NOW, snapshot: { triggers: { triggers: [] } }, reads: { environment: () => ({ env: {} }), allowlist: () => [], endpoints: () => [], subscriptionAuth } });
  const models = await readModelsView({ now: NOW, snapshot: { runs: [], waiting: { rows: [] }, settings: { overlay: {} } }, reads: { triggers: () => '{"triggers":[]}', projects: () => null, limits: () => null, overlay: () => null, records: () => [], cooldowns: () => [], subscriptionAuth } });
  assert.equal(reads, 2);
  for (const value of [connections.subscriptionAuth, models.subscriptionAuth, modelConnections(connections).subscriptionAuth, modelsForAgent(models).subscriptionAuth]) assert.deepEqual(value, safe);
});

test("agent Connections renders safely from the actual page projection instead of a half-stripped DTO", async () => {
  const connections = await readConnections({ now: NOW, snapshot: { subscriptionAuth: consoleSubscriptionFixture(NOW), triggers: { triggers: [] } }, reads: { environment: () => ({ env: {} }), allowlist: () => [], endpoints: () => [] } });
  const data = await loadPageData("connections-subscriptions", {}, { now: () => NOW, fleet: { snapshot: async () => ({}) }, connections: async () => connections }, { role: "agent" });
  const result = await renderPage("connections-subscriptions", { session: { name: "agent", role: "agent" }, data, query: {} });
  assert.equal(result.status, 200); assert.match(String(result.html), /claude-work/); assert.match(String(result.html), /pi-anthropic-oauth@0.3.6/);
  assert.doesNotMatch(withoutShellSearch(result.html), /pi-dispatch auth|data-copy|<form|could not read this page/);
  const over = await renderPage("connections", { session: { name: "agent", role: "agent" }, data: await loadPageData("connections", {}, { now: () => NOW, fleet: { snapshot: async () => ({}) }, connections: async () => connections }, { role: "agent" }), query: {} });
  assert.match(String(over.html), /Limited Connections view/);
  assert.match(String(over.html), /not published in this agent view/);
});

test("over-cap usage remains visible, granted trials are not offered again, and paid overage uses a per-job USD bound", () => {
  const value = consoleSubscriptionFixture(NOW, v => { const row = v.connections[0]; row.quota.windows[0].usedPercent = 101; row.quota.blockedUnknownReset = true; row.quota.trialAvailable = true; row.extraUsageCreditMicros = 250000; });
  const doc = text(draw("models-all", value));
  assert.ok(doc.includes("5 hours 101%")); assert.ok(doc.includes("One quota trial is already authorized")); assert.ok(doc.includes("One trial is authorized; other pickup gates still apply"));
  assert.ok(!doc.includes("pi-dispatch auth trial")); assert.ok(doc.includes("0.25 USD per job: any call may be billed, so every call counts against the job cap, which may not exceed this, and the deployment dollar windows"));
  assert.ok(!doc.includes("0.25 provider credits"));
});

test("issue #1008: the paid overage line says what the credit bounds: none leaves the cap and the windows, a credit holds every call to both", () => {
  const none = text(draw("models-all", consoleSubscriptionFixture(NOW, v => { v.connections[0].extraUsageCreditMicros = null; })));
  assert.ok(none.includes("Not authorized for paid overage: its calls bill nothing, so the job cap and the dollar windows do not count them; quota and a trigger&#39;s run.maxSubscriptionUsd bound them"));
  const zero = text(draw("models-all", consoleSubscriptionFixture(NOW, v => { v.connections[0].extraUsageCreditMicros = 0; })));
  assert.ok(zero.includes("Not authorized for paid overage: its calls bill nothing"), "a credit of 0 is none, the worker's rule");
  assert.ok(!zero.includes("0 USD per job"));
});

test("access-token expiry does not invent a sign-in refusal when the host may refresh it", () => {
  const value = consoleSubscriptionFixture(NOW, v => { v.connections[0].expiresAt = NOW - 1; });
  const doc = text(draw("connections", value));
  assert.ok(doc.includes("Connected")); assert.ok(doc.includes("Access token expiry"));
  assert.ok(doc.includes("access token expired; host refresh required")); assert.ok(!doc.includes("Sign-in required"));
  // Issue #1397: a Google AI Ultra connection's access token lives an hour and is renewed when a job needs it, so between
  // jobs it reads expired, as expected, and nothing is required of the host.
  const google = text(draw("connections", consoleSubscriptionFixture(NOW, v => Object.assign(v.connections[0], { provider: "google-ai-ultra", adapter: "google-ai-ultra", quotaWindows: [], expiresAt: NOW - 1 }))));
  assert.ok(google.includes("Connected"));
  assert.ok(google.includes("access token expired, as expected: it lives an hour, and the host renews it when a job needs it"));
  assert.ok(!google.includes("no job can use"));
  assert.ok(!google.includes("host refresh required")); assert.ok(!google.includes("Sign-in required"));
});

test("monitoring focus changes observed account rows but never hides excluded exhausted, scoped or other evidence", () => {
  const focused = consoleSubscriptionFixture(NOW, v => { v.connections[0].quotaWindows = ["five-hour"]; });
  const first = text(draw("models-all", focused));
  assert.ok(first.includes("5 hours 100%"));
  assert.ok(!first.includes("42%") && !first.includes("Week"), "the available weekly row is excluded from a five-hour focus");
  const unknownWeek = consoleSubscriptionFixture(NOW, v => { v.connections[0].quotaWindows = ["five-hour"]; Object.assign(v.connections[0].quota.windows[1], { state: "unknown", usedPercent: null }); });
  assert.ok(!text(draw("models-all", unknownWeek)).includes("Week"), "unknown unselected account rows follow the focus too");
  const exhausted = consoleSubscriptionFixture(NOW, v => {
    const row = v.connections[0]; row.quotaWindows = ["five-hour"];
    row.quota.windows[0].state = "available"; row.quota.windows[0].usedPercent = 12;
    Object.assign(row.quota.windows[1], { state: "exhausted", usedPercent: 100, resetAt: NOW + 7 * 86_400_000 });
    row.quota.until = NOW + 7 * 86_400_000;
  });
  for (const role of ["operator", "viewer", "agent"]) {
    const doc = text(draw("models-all", role === "agent" ? subscriptionAuthForAgent(exhausted) : exhausted, { role }));
    assert.ok(doc.includes("Week 100%"), "a limit that holds jobs is shown whatever the file leaves out");
    assert.ok(doc.includes("Waiting until 2026-11-07 12:00 UTC"), "the aggregate pickup remains blocked through the weekly reset");
  }
  const extra = consoleSubscriptionFixture(NOW, v => {
    v.connections[0].quotaWindows = [];
    v.connections[0].quota.windows.push({ id: "scoped-week", window: "seven-day", scope: "scoped", state: "available", usedPercent: 31, resetAt: null }, { id: "other", window: "other", scope: "account", state: "unknown", usedPercent: null, resetAt: null });
  });
  const more = text(draw("models-all", extra));
  assert.ok(more.includes("None selected") && more.includes("Week, for some models 31%") && more.includes("Another limit not known"));
  assert.ok(!more.includes("42%")); assert.ok(more.includes("5 hours 100%"));
  const unknown = text(draw("models-all", consoleSubscriptionFixture(NOW, v => { delete v.connections[0].quotaWindows; })));
  assert.ok(unknown.includes("Not published; all windows shown") && unknown.includes("Week 42%"));
});

test("issue #1293 PR 6b: the owner host's row decides the way in: its worker's buttons, this console's own browser sign-in, or why it is done on the host, the commands folded every time", () => {
  const value = consoleSubscriptionFixture(NOW);
  const withRow = (row, extra = {}) => draw("connections", value, { data: { now: NOW, connections: { subscriptionAuth: value }, snapshot: { hostBudgets: row === null ? [] : [{ name: "mini1", ...row }] }, ...extra } });
  const folded = (doc) => /<details class="fallback">[^]*pi-dispatch<\/span> <span>auth<\/span> <span>login<\/span>/.test(doc);
  const steps = /href="\/settings\/connections\/subscriptions\/sign-in\?host=mini1&amp;connection=claude-work#p-wsia-steps"/;
  // A worker that takes requests and publishes a seal key: every button, and Sign in opens its steps (issue #1756).
  const ok = withRow({ hostRequests: 1, sealKeyId: "0123456789abcdef", version: "5.7.0" });
  assert.match(ok, steps); assert.match(ok, /data-action="host-auth-logout"/); assert.ok(folded(ok));
  // One with no seal key: no sign-in from here (its answer could not travel sealed), the rest still asked.
  const unsealed = withRow({ hostRequests: 1, sealKeyId: null });
  assert.doesNotMatch(unsealed, steps);
  assert.match(text(unsealed).replaceAll("&#39;", "'"), /mini1's worker publishes no seal key, so no sign-in is started from here/);
  assert.match(unsealed, /data-action="host-auth-logout"/); assert.ok(folded(unsealed));
  // One that takes no requests: said once, with its version, and nothing asked.
  const none = withRow({ hostRequests: null, version: "5.6.1" });
  assert.doesNotMatch(none, /data-action="host-auth-/);
  assert.match(text(none), /mini1's worker \(version 5\.6\.1\) takes no requests from the console, so these are done on the host\./); assert.ok(folded(none));
  // This console's own host, whose worker takes none: the browser sign-in it always had (issue #1193), the rest said.
  const own = withRow({ hostRequests: null, version: "5.6.1" }, { browserLogin: { host: "mini1" } });
  assert.match(own, /data-login-box data-connection="claude-work"/);
  assert.doesNotMatch(own, steps);
  assert.match(text(own), /takes no requests from the console, so these are done on the host\./);
  // Its own host whose worker takes requests: the same sign-in as any host's, through its worker.
  const ownLive = withRow({ hostRequests: 1, sealKeyId: "0123456789abcdef" }, { browserLogin: { host: "mini1" } });
  assert.match(ownLive, steps); assert.doesNotMatch(ownLive, /data-login-box/);
  // A row not read: the button, and the steps ask.
  assert.match(withRow(null), steps);
  // A page that could not read the deployment asks no host.
  const unread = draw("connections", value, { data: { now: NOW, connections: { subscriptionAuth: value }, readFailed: true, snapshot: null } });
  assert.doesNotMatch(unread, /data-action="host-auth-/);
  assert.match(text(unread), /The deployment could not be read, so this page asks no host for these\./); assert.ok(folded(unread));
});

// Test the login itself, not the folded guides under them all.
const account = (value, role = "operator") => draw("connections", value, { role }).match(/<article class="lgn" data-slot-here>([\s\S]*?)<\/article>/)[1];

test("#1397: Connections shows the Google client, terms and weekly estimate before sign-in, separately from access expiry", () => {
  const notice = LOGIN_NOTICES["google-unpaid-services"];
  const plan = { id: "ultra", ownerHost: "host-a", provider: "google-ai-ultra", adapter: "google-ai-ultra", state: "connected", googleClientKind: "pi", acceptsGoogleUnpaidServicesTerms: true, estimatedGrantEndAt: NOW + 2 * 86_400_000, expiresAt: NOW - 60_000 };
  const value = { state: "ready", partial: false, connections: [plan] };
  for (const role of ["operator", "viewer", "agent"]) {
    const doc = account(role === "agent" ? subscriptionAuthForAgent({ ...value, now: NOW }) : value, role);
    const words = text(doc).replaceAll("&#39;", "'");
    assert.match(words, /Google client pi's client.*Google approved it for pi only/);
    // The notice and its link, as sign-in shows them, in the value: no label is a link.
    assert.ok(words.includes(`A person accepted Google's terms. ${notice.text} ${notice.label}`));
    assert.ok(doc.includes(`href="${notice.url}" rel="noreferrer noopener" target="_blank"`));
    assert.doesNotMatch(doc, /<dt>(?:(?!<\/dt>)[^])*<a /);
    assert.match(words, /Sign-in ends Signed in until 2 Nov expected, 7 days after the sign-in/);
    assert.match(doc, /<dt>Sign-in ends<\/dt><dd><span>Signed in until /, "an end still ahead is not marked");
    assert.match(words, /Access token expiry 2026-10-31 11:59 UTC \(access token expired, as expected/);
    if (role === "operator") assert.ok(doc.includes('href="/settings/connections/subscriptions/sign-in?host=host-a&amp;connection=ultra#p-wsia-steps"'), "the steps say Google's terms again");
    else assert.doesNotMatch(doc, /subscriptions\/sign-in|<form/);
  }
  const ownDoc = account({ connections: [{ ...plan, googleClientKind: "own", estimatedGrantEndAt: NOW }] }), own = text(ownDoc);
  assert.match(own, /Google client Your own client/);
  assert.doesNotMatch(own, /approved it for pi only/);
  assert.match(own, /Sign-in ends Expected to end 31 Oct, and still works/);
  // A passed end is marked for attention, and it stays an estimate: the card keeps its Signed in.
  assert.match(ownDoc, /<dt>Sign-in ends<\/dt><dd><span class="badge tone-attention">(?:(?!<\/dd>)[^])*Expected to end 31 Oct, and still works/);
  assert.match(ownDoc, /<div class="lgn__h">(?:(?!<\/div>)[^])*<span class="badge tone-ok">(?:(?!<\/span>)[^])*<\/svg>Signed in<\/span>/);
  assert.doesNotMatch(own, /Sign-in required/);
  assert.doesNotMatch(account(consoleSubscriptionFixture(NOW)), /Google client|Google ends it|Unpaid Services/);
});

test("#1397: a missing, foreign, malformed or obsolete observation is not evidence of a particular Google sign-in", () => {
  const plan = { id: "ultra", ownerHost: "host-a", provider: "google-ai-ultra", adapter: "google-ai-ultra", state: "connected", expiresAt: NOW + 60_000, lastRefreshAt: NOW };
  const facts = { googleClientKind: "pi", acceptsGoogleUnpaidServicesTerms: true, estimatedGrantEndAt: NOW };
  for (const fields of [
    {}, { googleClientKind: "sentinel", acceptsGoogleUnpaidServicesTerms: "true", estimatedGrantEndAt: 1e20 },
    { googleClientKind: { secret: "sentinel" }, estimatedGrantEndAt: "sentinel" }, { estimatedGrantEndAt: 0 },
    { ...facts, state: "other-host" }, { ...facts, adapter: "openai-chatgpt" }, { ...facts, ownerHost: null },
    // A state this console does not know is no owner's report, so nothing it carries speaks for the policy.
    { ...facts, state: "sentinel" },
  ]) {
    const value = { now: NOW, connections: [{ ...plan, ...fields, client: { id: "sentinel", secret: "sentinel" }, grantStartedAt: NOW, notice: "sentinel" }] };
    const doc = account(value);
    assert.doesNotMatch(JSON.stringify(subscriptionAuthForAgent(value)) + doc, /sentinel|grantStartedAt/);
    assert.match(text(doc), /Sign-in ends (?:When it ends is not known|Not known).*Google client Not published.*Whether Google(?:'|&#39;)s terms were accepted is not published/);
    assert.match(doc, /Google may log and review prompts and responses/);
  }
  // Only a connected grant's date is shown: the owner's other states publish the client and the terms, never a week
  // that a refresh left uncertain or an unavailable adapter cannot vouch for.
  for (const state of ["refresh-uncertain", "adapter-unavailable"]) {
    const value = { now: NOW, connections: [{ ...plan, ...facts, state, estimatedGrantEndAt: NOW + 86_400_000 }] };
    const words = text(account(value)).replaceAll("&#39;", "'");
    assert.match(words, state === "refresh-uncertain" ? /Sign-in ends Signed out nobody knows how its last renewal ended/ : /Sign-in ends Not known Adapter unavailable/, state);
    assert.match(words, /Google client pi's client.*A person accepted Google's terms/, state);
    assert.doesNotMatch(words, /Signed in until|Expected to end/, state);
    assert.equal(subscriptionAuthForAgent(value).connections[0].estimatedGrantEndAt, null, state);
  }
  for (const state of ["disconnected", "reauth-required"]) {
    const words = text(account({ connections: [{ ...plan, state, estimatedGrantEndAt: NOW + 60_000, expiresAt: NOW - 1 }] }));
    assert.match(words, /Sign-in ends Signed out/);
    assert.doesNotMatch(words, /Signed in until|the host renews it/);
  }
});

test("issue #1630: each login's card says when its sign-in ends, what is kept in reserve and whether a full plan goes on the bill", () => {
  const said = (change = () => {}, options = {}) => text(draw("connections", consoleSubscriptionFixture(NOW, (v) => change(v.connections[0])), options)).replaceAll("&#39;", "'");
  assert.match(said(), /Sign-in ends When it ends is not known its provider gave no day, and it was signed in before this release or elsewhere Keep in reserve None mini1 publishes none\. Set one Paid extra usage Off nothing goes on the provider's bill/);
  for (const [state, words] of [["disconnected", /Sign-in ends Signed out its jobs wait/], ["reauth-required", /Sign-in ends Signed out its provider wants a new sign-in/], ["refresh-uncertain", /Sign-in ends Signed out nobody knows/], ["unknown", /Sign-in ends Not known Credential status unknown/]]) assert.match(said((c) => { c.state = state; }), words, state);
  // The reserve is a setting of its machine, so its Change opens that setting there, for a person who can change it.
  const kept = (c) => { c.reservePercent = 90; };
  assert.match(said(kept), /Keep in reserve From 90% used only work you marked for it starts\. Change/);
  assert.match(draw("connections", consoleSubscriptionFixture(NOW, (v) => kept(v.connections[0]))), /href="\/settings\/defaults\?host=mini1&amp;change=PI_QUOTA_RESERVE_PERCENT#p-wdfc-xchange"/);
  for (const options of [{ role: "viewer" }, { role: "agent" }, { readOnly: true }]) assert.match(said(kept, options), /From 90% used only work you marked for it starts\. Paid extra usage/, JSON.stringify(options));
  // Paid extra usage is what a person allowed. Where the provider's own switch stops every job, that is said beside it.
  // It pays only where it is on at the provider too, as the pickup's own answer over a full plan has it: off or not known there, the included credit pays or the job waits.
  for (const [enabled, words] of [[true, /Paid extra usage Up to \$0\.25 a job on the provider's bill, once no plan and no credit can pay/], [false, /Paid extra usage Allowed up to \$0\.25 a job but it is off at the provider, so a full plan does not go on its bill/], [null, /Paid extra usage Allowed up to \$0\.25 a job but not known to be on at the provider, and until it is a full plan does not go on its bill/]]) {
    let quota;
    const page = said((c) => { c.extraUsageCreditMicros = 250_000; c.quota.extraUsage = { enabled }; quota = c.quota; });
    assert.match(page, words, String(enabled));
    assert.equal(quota.state, "exhausted");
    const got = publishedAdmission(quota, { provider: "anthropic", at: NOW, allowExtraUsage: true, maxCreditMicros: 250_000, requireExtraUsageKnownDisabled: true });
    assert.equal(/on the provider's bill, once no plan/.test(page), got.ok, `the engine, ${enabled}`);
  }
  const room = (enabled) => (c) => { c.quota.state = "available"; c.quota.until = null; c.quota.windows = []; c.quota.extraUsage = { enabled }; c.extraUsage = "unknown"; };
  assert.match(said(room(true)), /Paid extra usage Off but it is on at the provider, so no job starts on this plan/);
  assert.match(said(room(null)), /Paid extra usage Off whether it is on at the provider is not known, so no job starts on this plan/);
  // A provider with no reserve or no such thing to sell has no line of it.
  const chatgpt = said((c) => { Object.assign(c, { id: "chatgpt-main", provider: "openai", adapter: "openai-chatgpt" }); });
  assert.doesNotMatch(chatgpt, /Keep in reserve/); assert.match(chatgpt, /Paid extra usage Off/);
  assert.doesNotMatch(said((c) => { Object.assign(c, { id: "ultra", provider: "google-ai-ultra", adapter: "google-ai-ultra" }); }), /Keep in reserve|Paid extra usage/);
});

test("issue #1630: a login's buttons are on its card: Read usage where its provider reports it, one trial where nobody knows the reset, and a limit of some models has its own bar", () => {
  const drawn = (change = () => {}, options = {}) => draw("connections", consoleSubscriptionFixture(NOW, (v) => change(v.connections[0])), options);
  const card = (doc) => doc.split('<details class="wf-fold"')[0];
  const acts = (doc) => [...card(doc).matchAll(/data-action="host-auth-(\w+)"/g)].map((m) => m[1]);
  assert.deepEqual(acts(drawn()), ["edit", "extra", "usage", "logout", "remove"]);
  const full = (c) => { Object.assign(c.quota, { blockedUnknownReset: true, trialAvailable: false, retestAt: NOW + 6 * 3_600_000, until: null }); };
  assert.deepEqual(acts(drawn(full)), ["trial", "edit", "extra", "usage", "logout", "remove"]);
  for (const options of [{}, { role: "viewer" }]) assert.match(text(card(drawn(full, options))), /One job retests the connection from 2026-10-31 18:00 UTC/);
  assert.ok(!acts(drawn((c) => { full(c); c.quota.trialAvailable = true; })).includes("trial"), "one that waits already is no button");
  // A sign-in opens its steps from both of its cards, first in the one that wants it (#1756), and is no form on this page.
  const front = (change) => String(loginsEach({ role: "operator", readOnly: false, now: NOW, data: { now: NOW, connections: { subscriptionAuth: consoleSubscriptionFixture(NOW, (v) => change(v.connections[0])) } } }));
  const out = (c) => { full(c); c.state = "disconnected"; };
  const signs = (doc) => [...card(doc).matchAll(/<a class="btn ([^"]*)" href="[^"]*subscriptions\/sign-in[^"]*">(?:(?!<\/a>)[^])*?<\/svg>([^<]*)/g)].map((m) => [m[2], /ghost/.test(m[1])]);
  assert.deepEqual([acts(drawn(out)), acts(front(out))], [["edit", "extra", "remove"], []]);
  assert.deepEqual([signs(drawn(out)), signs(front(out))], [[["Sign in", false]], [["Sign in", false]]]);
  assert.deepEqual([signs(drawn()), signs(front(() => {}))], [[["Sign in again", true]], [["Sign in again", true]]], "there all the same where all is well, and quiet");
  // Google's week over, or in its last day: the button asks now.
  const google = (end) => (c) => { Object.assign(c, { id: "ultra", provider: "google-ai-ultra", adapter: "google-ai-ultra", estimatedGrantEndAt: end }); };
  for (const end of [NOW, NOW + 1]) assert.deepEqual([signs(drawn(google(end))), signs(front(google(end))), acts(drawn(google(end)))], [[["Sign in now", false]], [["Sign in now", false]], ["edit", "usage", "logout", "remove"]]);
  assert.deepEqual(signs(front(google(NOW + 3 * 86_400_000))), [["Sign in again", true]]);
  assert.match(text(card(drawn((c) => { c.quota.windows.push({ id: "scoped", window: "seven-day", scope: "scoped", state: "exhausted", usedPercent: 100, resetAt: null }); }))), /Week, for some models 100%/);
  // A machine that takes no request says so without a click: the fold with its commands stands open there, and nowhere else.
  const fold = (row) => draw("connections", consoleSubscriptionFixture(NOW), { data: { now: NOW, connections: { subscriptionAuth: consoleSubscriptionFixture(NOW) }, snapshot: { hostBudgets: [{ name: "mini1", ...row }] } } });
  assert.match(fold({ hostRequests: null, version: "5.6.1" }), /<details class="wf-fold" open><summary>(?:(?!<\/summary>)[^])*Sign-in and its details/);
  assert.doesNotMatch(fold({ hostRequests: 1, sealKeyId: "0123456789abcdef" }), /<details class="wf-fold" open>/);
});

test("issue #1397: a Google AI Ultra connection shows the plan's monthly allowance its refusal wrote, and no five-hour or seven-day window it does not have", () => {
  // The page writes an apostrophe as an entity; these words are read as a person reads them.
  const words = (value) => text(value).replace(/&#39;/g, "'");
  const google = (quota) => consoleSubscriptionFixture(NOW, v => Object.assign(v.connections[0], { id: "ultra", provider: "google-ai-ultra", adapter: "google-ai-ultra", quotaWindows: [], extraUsage: "unknown", quota }));
  const monthly = (resetAt) => ({ id: "provider-error", window: "monthly", scope: "account", usedPercent: null, resetAt, state: "exhausted" });
  // Nothing written yet: no window at all, where a usage route shows its two as unknown.
  const fresh = google(null);
  assert.deepEqual(fresh.connections[0].quota.windows, []);
  assert.deepEqual(consoleSubscriptionFixture(NOW, v => { v.connections[0].quota = null; }).connections[0].quota.windows.map(w => w.window), ["five-hour", "seven-day"], "a usage route keeps its two placeholders");
  const none = words(draw("models-all", fresh));
  assert.ok(none.includes("None to choose: the plan has one monthly allowance and no usage windows"));
  assert.ok(!none.includes("Five-hour") && !none.includes("Seven-day") && !none.includes("None selected"));
  // The allowance with Google's reset: the connection waits until then.
  const reset = NOW + 12 * 86_400_000;
  const waiting = google({ version: 2, observedAt: NOW - 10_000, fresh: true, state: "exhausted", until: reset, blockedUnknownReset: false, trialAvailable: false, retestAt: null, windows: [monthly(reset)], extraUsage: { enabled: null } });
  assert.deepEqual(waiting.connections[0].quota.windows.map(w => [w.window, w.state, w.resetAt]), [["monthly", "exhausted", reset]]);
  for (const role of ["operator", "viewer", "agent"]) {
    const doc = words(draw("models-all", role === "agent" ? subscriptionAuthForAgent(waiting) : waiting, { role }));
    assert.match(doc, /Google AI Ultra .*Month full until 12 Nov/, role);
    assert.ok(doc.includes("Waiting until 2026-11-12 12:00 UTC"), role);
    assert.ok(!doc.includes("Five-hour") && !doc.includes("Seven-day") && !doc.includes("Other account window"), role);
  }
  // With no reset: the six-hour retest, in the words every provider refusal has.
  const retest = words(draw("models-all", google({ version: 2, observedAt: NOW - 10_000, fresh: true, state: "exhausted", until: null, blockedUnknownReset: true, trialAvailable: false, retestAt: NOW + 6 * 3_600_000, trialClaimedAt: null, windows: [monthly(null)], extraUsage: { enabled: null } })));
  assert.match(retest, /Month full(?! until)/);
  assert.match(retest, /One job retests the connection from 2026-10-31 18:00 UTC/);
});
