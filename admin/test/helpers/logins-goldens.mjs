/**
 * Connections > Subscriptions with several logins of one provider and the credit their plans include (issues #1605 and #1606): each state a person
 * can meet, and who reads what in it. Drawn from the fixture's published status through the real load, view and render.
 */
import assert from "node:assert/strict";
import { loadPageData, parsePageQuery, renderPage } from "../../src/console/pages.mjs";
import { creditFixture, endsIn, loginsFixture, loginsWork } from "./logins-fixture.mjs";
import { DAY, faultSnapshot } from "./fault-goldens.mjs";
import { NOW as DAY_NOW } from "./overview-snapshot.mjs";
import { agentJobsUsed, agentsOff, agentsUsed, chatgptFull, plansStates, plansUsed } from "./plan-use-fixture.mjs";
import { normalizeClaudeQuota } from "@edgehero/pi-dispatch/subscription-quota";

const NOW = Date.UTC(2026, 6, 18, 15, 50);

const noneWait = () => ({ at: NOW, rows: [], scheduled: [], byBucket: {}, byQueue: [], truncated: false });

/** The page's HTML. `logins` changes the published status, `work` the snapshot; `text: null` is an operator's read that failed. */
export async function drawLogins({ role = "operator", readOnly = false, logins = () => {}, work = () => {}, text = undefined, page = "connections-subscriptions", query = "", titles = null, deps = {}, now = NOW } = {}) {
  const parsed = parsePageQuery(page, query);
  assert.ok(!parsed.refusal, `${page}: fixture query is valid`);
  const published = loginsFixture(now, logins);
  // Imported here: that module lists these states among its own.
  const { consoleConnectionsFixture } = await import("./configuration-goldens.mjs");
  let snapshot;
  const connections = await consoleConnectionsFixture(now, { change: (s) => { loginsWork(s); s.subscriptionAuth = published.status; s.parked = []; s.doctorSelf = "mini1"; s.waiting = noneWait(); work(s); snapshot = s; } });
  const data = await loadPageData(page, parsed.query, {
    now: () => now, env: {}, consoleVersion: "5.9.0", fleet: { snapshot: async () => snapshot, parkedCount: async () => 0, workTitles: async () => ({ titles: titles ?? {}, openedBy: {} }) },
    loginText: async () => (text === undefined ? published.text : text), connections: async () => connections,
    setup: () => ({ enabled: true, actions: ["setup-provider-key", "setup-provider-key-replace"] }), ...deps,
  }, { role, readOnly });
  const result = await renderPage(page, { session: { name: { viewer: "watcher", agent: "bot" }[role] ?? "ops", role }, query: parsed.query, data, readOnly, theme: null });
  assert.equal(result.status, 200, `${page}: drawn`);
  return String(result.html);
}

const only = (id) => (s) => { s.connections = s.connections.filter((row) => row.id === id); for (const m of Object.values(s.hosts)) m.logins = Object.fromEntries(Object.entries(m.logins).filter(([key]) => key === id)); };
/** Issue #1843: how each machine stands with it for jobs, which is another sign-in than the one its limits were read with. */
export const agentsReady = (s, by = { mini1: "ready", mini2: "signed-out" }) => { s.hostBudgets = s.hostBudgets.map((h) => (by[h.name] === undefined ? h : { ...h, agentJobs: { antigravity: { state: by[h.name], venue: "local", ...(["signed-out", "no-venue"].includes(by[h.name]) ? {} : { since: NOW - 3 * 3_600_000 }) } } })); };
const LONG = "Claude for the whole platform team and its night shift, two";
const twelve = (s, { row }) => {
  for (let n = 1; n <= 8; n += 1) {
    const id = `claude-${n}${n === 1 ? "x".repeat(50) : ""}`;
    s.connections.push({ ...row("claude-own"), id, name: n === 1 ? LONG : null, plan: n === 1 ? "Claude Ultra of the platform team, paid" : null, credit: null });
    s.hosts.mini2.logins[id] = { provider: "anthropic", ownerHost: "mini2" };
  }
};
const details = (s, { row, now }) => {
  Object.assign(row("claude-team"), { reservePercent: 90, extraUsageCreditMicros: 2_000_000 });
  row("claude-team").quota.extraUsage = { ...row("claude-team").quota.extraUsage, enabled: true };
  const own = row("claude-own");
  // Allowed here, and off at the provider: it says so, and that the bill gets nothing.
  Object.assign(own, { reservePercent: 80, extraUsageCreditMicros: 5_000_000 });
  Object.assign(own.quota, { state: "exhausted", until: null, blockedUnknownReset: true, retestAt: now + 6 * 3_600_000, windows: [...own.quota.windows, { id: "scoped", window: "seven-day", scope: "scoped", usedPercent: 84, resetAt: now + 86_400_000, state: "available" }] });
  Object.assign(row("ultra-main"), { googleClientKind: "own", estimatedGrantEndAt: now - 3_600_000, loginEnds: endsIn(now, "expected", -1 / 24) });
};
export const fableFull = (s, { row, now }) => {
  const resetAt = now + 2 * 86_400_000, scope = { model: { id: null, display_name: "Fable" }, surface: null };
  const limit = normalizeClaudeQuota({ limits: [{ kind: "weekly_scoped", group: "weekly", scope, percent: 100, resets_at: new Date(resetAt).toISOString() }] }, { observedAt: now }).windows.find((w) => w.scope === "scoped");
  const { quota } = row("claude-own");
  Object.assign(quota, { state: "exhausted", until: resetAt, blockedUnknownReset: false, windows: [...quota.windows, limit] });
};
// Issue #1751: its plan is full, its credit is used up and so is the next login, so what its owner allowed on the bill pays.
const allFull = (s, { row, now }) => {
  both(s); s.hosts.mini1.next = { anthropic: ["claude-team", "claude-own"] };
  const own = row("claude-team"), next = row("claude-own"), until = own.quota.until ?? now + 80 * 60_000;
  Object.assign(own, { extraUsageCreditMicros: 2_000_000, credit: creditFixture(now, { spent: 100_000_000, reserved: 0, left: 0 }) }); own.quota.extraUsage = { ...own.quota.extraUsage, enabled: true };
  Object.assign(next, { credit: null }); Object.assign(next.quota, { state: "exhausted", until: until + 3_600_000, blockedUnknownReset: false, windows: next.quota.windows.map((w, i) => (i === 0 ? { ...w, usedPercent: 100, state: "exhausted", resetAt: until + 3_600_000 } : w)) });
};
// Issue #1646: a plan with a week and no 5-hour limit, and one with a month and a limit of another length.
export const weeklyAlone = (s, { row, now }) => {
  const account = (window, usedPercent, days) => ({ id: window, window, scope: "account", usedPercent, resetAt: now + days * 86_400_000, state: "available" });
  Object.assign(row("claude-team").quota, { state: "available", until: null, windows: [account("seven-day", 61, 3)] });
  Object.assign(row("claude-own").quota, { state: "available", until: null, windows: [account("other", 12, 9), account("monthly", 40, 20)] });
};
// mini1's file also has the login mini2 keeps, as going on with it needs.
const both = (s) => { s.hosts.mini1.logins["claude-own"] = { provider: "anthropic", ownerHost: "mini2" }; };
// Closed by the provider, closed for a moment, and a count nobody knows since a backup was put back.
const closed = (s, { row, now }) => { row("claude-team").credit = creditFixture(now, { closed: "provider-closed", spent: 91_200_000, reserved: 0, left: 8_800_000 }); row("claude-own").credit = creditFixture(now, { closed: "refused-for-now", opens: now + 40 * 60_000 }); row("chatgpt-main").credit = creditFixture(now, { spent: null, reserved: null, left: null, before: null, sure: null, start: null, end: null, closed: "count-unknown", opens: null }); };
/** Issue #1734: two logins signed out, with one task behind the first and three behind the other. */
export const SIGNED_OUT = Object.freeze({
  logins: (s, { row }) => { row("claude-own").state = "disconnected"; row("ultra-main").state = "reauth-required"; },
  work: (s) => { const wait = (n, connection, host) => ({ jobId: `gh-w${n}`, queue: "pi-jobs", state: "delayed", why: "login-signed-out", known: true, bucket: "check", connection, host }); s.waiting = { ...s.waiting, rows: [wait(1, "claude-own", "mini2"), ...[2, 3, 4].map((n) => wait(n, "ultra-main", "mini1")), wait(5, "claude-own", "mini1")] }; },
});
const noWork = (s) => { s.triggers = { triggers: [] }; s.projects = { missing: true }; };

/** Work that is held to some logins (issue #1778): a project to one, an automation to a group in use, a group nobody uses, and one whose group is gone. */
const heldWork = (s) => {
  s.triggers.loginGroups = { batch: { provider: "anthropic", logins: ["claude-own", "claude-team"] }, spare: { provider: "anthropic", logins: ["claude-team"] },
    // The most room, and one first at some hours.
    night: { provider: "anthropic", logins: ["claude-team", "claude-own"], prefer: "room", hours: [{ from: "22:00", to: "07:00", tz: "Europe/Amsterdam", days: ["mon", "tue"], first: "claude-own" }] } };
  delete s.triggers.triggers[1].logins; s.triggers.triggers[1].onlyLogins = { anthropic: "batch" };
  s.triggers.triggers[3].onlyLogins = { anthropic: "gone" };
  s.projects.projects[0].onlyLogins = { anthropic: true };
};
/** The WorkLoginsCalm card's own morning: one job waits for the full login, and what a job reads when nobody could tell which wait. */
const calmWork = (s) => {
  s.waiting = { at: NOW, rows: [{ jobId: "gh-api-41", item: "github:acme/api#41", queue: "pi-jobs", project: "api", why: "subscription-quota", bucket: "check", known: true, connection: "claude-team", host: "mini1", resetAt: NOW + 80 * 60_000, dueAt: NOW + 300_000, queuedAt: NOW - 1_200_000, recordedAt: NOW - 60_000 }], scheduled: [], byBucket: { check: 1 }, byQueue: [{ queue: "pi-jobs", inLine: 1, scheduled: 0, truncated: false }], truncated: false };
};
const reserved = (s, { row }) => { row("claude-team").reservePercent = 90; row("claude-own").reservePercent = 90; row("claude-own").extraUsageCreditMicros = 2_000_000; };
/** The WorkSignInAgain card's own morning (issue #1756): one ends in one to four days, and it is the one a button opened. */
const soon = (s, { row, now }) => { row("claude-own").loginEnds = endsIn(now, "expected", 1, 4); };
const OWN = "host=mini2&connection=claude-own";
const signIn = (options) => drawLogins({ page: "connections-sign-in", ...options });
const rowsOut = (n, now = NOW) => Array.from({ length: n }, (_, i) => ({ jobId: `gh-docs-${i}`, item: `github:acme/docs#${i + 1}`, queue: "pi-jobs", project: "docs", why: "login-signed-out", bucket: "check", known: true, connection: "claude-own", owner: "mini2", host: "mini2", queuedAt: now - 1_200_000, recordedAt: now - 60_000, giveUpAt: now + 6 * 86_400_000 }));
const outWith = (n) => (s) => { s.waiting = { at: NOW, rows: rowsOut(n), scheduled: [], byBucket: {}, byQueue: [], truncated: false }; };
const signedOut = (s, { row, now }) => Object.assign(row("claude-own"), { state: "reauth-required", loginEnds: null, outSince: now - 19 * 60_000 });
/** Home and System of a deployment that is well but for its sign-ins: two logins, and every read behind the pages made. */
const well = (page, { logins = soon, waiting = [], role = "operator" } = {}) => drawLogins({
  page, role, now: DAY_NOW, logins: (s, more) => { logins(s, more); s.connections = s.connections.filter((c) => ["claude-own", "chatgpt-main"].includes(c.id)); for (const m of Object.values(s.hosts)) m.logins = Object.fromEntries(Object.entries(m.logins).filter(([id]) => ["claude-own", "chatgpt-main"].includes(id))); },
  work: (s) => {
    const { subscriptionAuth, hostBudgets } = s, base = faultSnapshot({ faults: [], waiting }), rows = base.hostBudgets;
    Object.assign(s, base, DAY, { subscriptionAuth, pauseWindows: { windows: [] }, queue: { ...base.queue, workers: rows.length } }); loginsWork(s); s.hostBudgets = rows.map((row, i) => ({ ...row, ...hostBudgets[i] }));
  },
});
const calmTitles = Object.freeze({ "github:acme/api#41": "Exports fail in Safari" });

/** Connections over the logins and the WorkMcpSignInCalm card's servers: one ended, one nobody signed in to yet. */
const withServers = async (options) => {
  const { mcpCalmSnapshot } = await import("./configuration-goldens.mjs"), held = {};
  mcpCalmSnapshot(held);
  const signIns = (name) => held.hostBudgets.find((h) => h.name === name)?.mcpSignIns ?? null;
  return drawLogins({ page: "connections", ...options, work: (s) => { s.overlayMcp = held.overlayMcp; s.hostBudgets = s.hostBudgets.map((h) => ({ ...h, mcpSignIns: signIns(h.name) })); } });
};

export const LOGINS_DRAW = Object.freeze({
  "connections-sign-in-soon.operator": () => signIn({ logins: soon, query: OWN }),
  "connections-sign-in-days.operator": () => signIn({ logins: soon }),
  "connections-sign-in-soon.viewer": () => signIn({ role: "viewer", logins: soon }),
  "connections-sign-in-agent.viewer": () => signIn({ role: "agent", logins: soon }),
  "connections-sign-in-readonly.operator": () => signIn({ readOnly: true, logins: soon, query: OWN }),
  "connections-sign-in-chatgpt.operator": () => signIn({ query: "host=mini1&connection=chatgpt-main" }),
  "connections-sign-in-google.operator": () => signIn({ query: "host=mini1&connection=ultra-main", logins: (s, { row, now }) => { row("ultra-main").loginEnds = endsIn(now, "expected", -1); } }),
  "connections-sign-in-out.operator": () => signIn({ logins: signedOut, work: outWith(3), query: OWN }),
  "connections-sign-in-out-quiet.operator": () => signIn({ logins: signedOut, query: OWN }),
  "connections-sign-in-older.operator": () => signIn({ logins: (s, { row }) => { delete row("claude-own").loginEnds; }, work: (s) => { Object.assign(s.hostBudgets[1], { version: "5.8.1", hostRequests: null, caps: [], capsSeen: true }); }, query: OWN }),
  "connections-sign-in-unknown.operator": () => signIn({ logins: (s, { row }) => { delete row("claude-own").loginEnds; row("claude-team").loginEnds = { basis: "unknown", from: null, to: null }; }, query: OWN }),
  "connections-sign-in-away.operator": () => signIn({ logins: (s, { row }) => { s.partial = true; Object.assign(row("claude-own"), { state: "other-host", quota: undefined, credit: undefined, loginEnds: undefined }); delete s.hosts.mini2; }, query: OWN }),
  "connections-sign-in-gone.operator": () => signIn({ query: "host=mini2&connection=claude-old" }),
  "connections-sign-in-unread.operator": () => signIn({ logins: (s) => { Object.assign(s, { state: "unavailable", partial: true, connections: [], hosts: undefined }); }, text: null, query: OWN }),
  // Issue #1870: a machine's sign-in to an agent, for its jobs: nobody signed in yet, one in use, and a worker that says nothing of it.
  "connections-sign-in-antigravity.operator": () => signIn({ work: agentsReady, query: "host=mini2&agent=antigravity" }),
  "connections-sign-in-antigravity.viewer": () => signIn({ role: "viewer", work: agentsReady, query: "host=mini2&agent=antigravity" }),
  "connections-sign-in-antigravity-again.operator": () => signIn({ work: agentsReady, query: "host=mini1&agent=antigravity" }),
  "connections-sign-in-antigravity-older.operator": () => signIn({ query: "host=mini2&agent=antigravity" }),
  "connections-sign-in-twelve.operator": () => signIn({ logins: twelve }),
  "connections-subscriptions-soon.operator": () => drawLogins({ logins: soon }),
  "system-sign-in-soon.operator": () => well("system", { logins: soon }),
  "system-sign-in-soon.viewer": () => well("system", { logins: soon, role: "viewer" }),
  "system-sign-in-soon-agent.viewer": () => well("system", { logins: soon, role: "agent" }),
  "system-sign-in-out.operator": () => well("system", { logins: signedOut, waiting: rowsOut(3, DAY_NOW) }),
  "system-sign-in-out.viewer": () => well("system", { logins: signedOut, waiting: rowsOut(3, DAY_NOW), role: "viewer" }),
  "system-sign-in-out-quiet.operator": () => well("system", { logins: signedOut }),
  "overview-sign-in-soon.operator": () => well("overview", { logins: soon }),
  "overview-sign-in-soon.viewer": () => well("overview", { logins: soon, role: "viewer" }),
  "connections-subscriptions-calm.operator": () => drawLogins({ work: calmWork, titles: calmTitles, logins: reserved }),
  "connections-subscriptions-calm.viewer": () => drawLogins({ role: "viewer", work: calmWork, titles: calmTitles, logins: reserved }),
  // The page over them, Connections (WorkConnectionsCalm): the card's morning, what each reader gets, and what no machine said.
  "connections-calm.operator": () => withServers({ logins: reserved }),
  "connections-calm.viewer": () => withServers({ role: "viewer", logins: reserved }),
  "connections-calm-agent.viewer": () => drawLogins({ page: "connections", role: "agent" }),
  "connections-calm-readonly.operator": () => drawLogins({ page: "connections", readOnly: true }),
  "connections-calm-out.operator": () => drawLogins({ page: "connections", logins: (s, { row }) => { row("claude-own").state = "disconnected"; row("ultra-main").state = "reauth-required"; } }),
  "connections-calm-twelve.operator": () => drawLogins({ page: "connections", logins: twelve }),
  "connections-calm-unread.operator": () => drawLogins({ page: "connections", logins: (s) => { Object.assign(s, { state: "unavailable", partial: true, connections: [], hosts: undefined }); }, text: null }),
  // How full each plan is (issue #1746, the WorkPlanUse card): read, ChatGPT full, and each way a number is not there.
  "connections-plans.operator": () => drawLogins({ logins: plansUsed }),
  // Google's own agent, with limits of its own (issue #1778): in every state, as a viewer reads it, and what a machine says today.
  "connections-plans-agent.operator": () => drawLogins({ logins: agentsUsed(), work: agentsReady }),
  "connections-plans-agent.viewer": () => drawLogins({ role: "viewer", logins: agentsUsed(), work: agentsReady }),
  // Issue #1841: on a machine and not turned on, with a wrong path, and without an answer.
  "connections-plans-agent-off.operator": () => drawLogins({ logins: agentsOff() }),
  "connections-plans-agent-silent.operator": () => drawLogins({ logins: agentsOff({ silent: true }) }),
  "connections-plans-agent-off.viewer": () => drawLogins({ role: "viewer", logins: agentsOff({ only: true }) }),
  "connections-plans-agent-jobs.operator": () => drawLogins({ logins: agentJobsUsed(), work: (s) => agentsReady(s, { mini1: "ready", mini2: "ready" }) }),
  "connections-plans-agent-jobs-own.operator": () => drawLogins({ logins: agentJobsUsed({ own: true }), work: (s) => agentsReady(s, { mini1: "ready" }) }),
  "connections-plans-agent-jobs-first.operator": () => drawLogins({ logins: agentsOff({ only: true }), work: (s) => agentsReady(s, { mini1: "signed-out" }) }),
  "connections-plans-agent-today.operator": () => drawLogins({ logins: agentsUsed({ states: false }) }),
  "connections-plans-agent-unused.operator": () => drawLogins({ logins: agentsUsed({ unused: true }), work: (s) => agentsReady(s, { mini1: "trial-needed" }) }),
  // Issue #1870: no machine has the program, and each says who signed in for its jobs.
  "connections-agent-jobs.operator": () => drawLogins({ work: (s) => agentsReady(s, { mini1: "trial-needed", mini2: "signed-out" }) }),
  "connections-agent-jobs.viewer": () => drawLogins({ role: "viewer", work: (s) => agentsReady(s, { mini1: "trial-needed", mini2: "signed-out" }) }),
  "connections-plans.viewer": () => drawLogins({ role: "viewer", logins: plansUsed }),
  "connections-plans-full.operator": () => drawLogins({ logins: chatgptFull }),
  "connections-plans-states.operator": () => drawLogins({ logins: plansStates }),
  "connections-subscriptions-waits-unread.operator": () => drawLogins({ work: (s) => { s.waiting = { unreachable: true }; } }),
  "connections-logins.operator": () => drawLogins(),
  "connections-logins.viewer": () => drawLogins({ role: "viewer" }),
  "connections-logins-agent.viewer": () => drawLogins({ role: "agent" }),
  "connections-logins-readonly.operator": () => drawLogins({ readOnly: true }),
  "connections-logins-one.operator": () => drawLogins({ logins: (s, { row }) => { only("claude-team")(s); Object.assign(row("claude-team"), { credit: null, sameAccount: undefined, name: undefined, plan: undefined }); s.hosts.mini1.bound = { anthropic: s.hosts.mini1.bound.anthropic }; }, work: noWork }),
  "connections-logins-out.operator": () => drawLogins(SIGNED_OUT),
  "connections-logins-out.viewer": () => drawLogins({ ...SIGNED_OUT, role: "viewer" }),
  "connections-logins-away.operator": () => drawLogins({ logins: (s, { row }) => { s.partial = true; s.state = "partial"; Object.assign(row("claude-own"), { state: "other-host", quota: undefined, credit: undefined, name: undefined, plan: undefined }); delete s.hosts.mini2; s.hosts.mini1.logins["claude-own"] = { provider: "anthropic", ownerHost: "mini2" }; } }),
  "connections-logins-left.operator": () => drawLogins({ logins: (s, { row }) => { s.partial = true; s.state = "partial"; Object.assign(row("claude-own"), { state: "other-host", quota: undefined, credit: undefined, name: undefined, plan: undefined }); delete s.hosts.mini2.logins["claude-own"]; both(s); } }),
  "connections-logins-weekly.operator": () => drawLogins({ logins: weeklyAlone }),
  "connections-logins-same.operator": () => drawLogins({ logins: (s, { row }) => { Object.assign(row("claude-own"), { ownerHost: "mini1", sameAccount: "same-as:claude-team" }); s.hosts.mini1.logins["claude-own"] = { provider: "anthropic", ownerHost: "mini1" }; s.hosts.mini2.logins = {}; } }),
  "connections-logins-gone.operator": () => drawLogins({ logins: (s) => { only("claude-team")(s); s.hosts.mini1.bound = {}; s.connections[0].active = false; } }),
  "connections-logins-older.operator": () => drawLogins({ work: (s) => { Object.assign(s.hostBudgets[1], { version: "5.8.1", caps: [], capsSeen: true }); } }),
  "connections-logins-unread.operator": () => drawLogins({ logins: (s) => { Object.assign(s, { state: "unavailable", partial: true, connections: [], hosts: undefined }); }, text: null }),
  "connections-logins-names-unread.operator": () => drawLogins({ text: null, work: (s) => { s.triggers = { unreadable: "EACCES" }; } }),
  "connections-logins-next.operator": () => drawLogins({ logins: both }),
  "connections-logins-next-on.operator": () => drawLogins({ logins: (s) => { both(s); s.hosts.mini1.next = { anthropic: ["claude-own", "claude-team"] }; } }),
  "connections-logins-next-on.viewer": () => drawLogins({ role: "viewer", logins: (s) => { both(s); s.hosts.mini1.next = { anthropic: ["claude-own", "claude-team"] }; } }),
  "connections-credit-none.operator": () => drawLogins({ logins: (s) => { for (const row of s.connections) row.credit = null; } }),
  "connections-credit-closed.operator": () => drawLogins({ logins: closed }),
  "connections-credit-closed.viewer": () => drawLogins({ role: "viewer", logins: closed }),
  "connections-credit-key.operator": () => drawLogins({ logins: (s, { row, now }) => { row("claude-team").credit = creditFixture(now, { key: "missing" }); row("claude-own").credit = creditFixture(now, { key: "shared" }); row("chatgpt-main").credit = creditFixture(now, { closed: "key-refused" }); } }),
  "connections-credit-edge.operator": () => drawLogins({ logins: (s, { row, now }) => { row("claude-team").credit = creditFixture(now, { spent: 91_200_000, reserved: 0, left: 8_800_000, before: 91_200_000, start: now - 3_600_000, sure: now + 47 * 3_600_000 }); row("claude-own").credit = creditFixture(now, { spent: 100_000_000, reserved: 0, left: 0 }); row("chatgpt-main").credit = creditFixture(now, { closed: "refused-for-now", opens: null }); } }),
  // Issue #1630: a reserve, paid extra usage, a full plan nobody knows the reset of with a limit of some models, and Google's week over.
  "connections-logins-details.operator": () => drawLogins({ logins: details }),
  "connections-logins-details.viewer": () => drawLogins({ logins: details, role: "viewer" }),
  // Issue #1751: one login's limit of the Fable models is full, and its week is not.
  "connections-logins-fable.operator": () => drawLogins({ logins: fableFull }),
  "connections-logins-extra.operator": () => drawLogins({ logins: allFull }),
  "connections-logins-fable.viewer": () => drawLogins({ logins: fableFull, role: "viewer" }),
  "connections-logins-held.operator": () => drawLogins({ logins: both, work: heldWork }),
  "connections-logins-held.viewer": () => drawLogins({ role: "viewer", logins: both, work: heldWork }),
  "connections-logins-twelve.operator": () => drawLogins({ logins: twelve }),
});
