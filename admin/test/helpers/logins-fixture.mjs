/**
 * Four logins of three providers on two machines, as their workers publish them (issues #1605 and #1606): the WorkLoginsCalm card's own, with
 * an included credit each where the plan has one. `change` alters the published status before it is read, as a test needs it. Every
 * number is made up; nothing here is an account.
 */
const HOUR = 3_600_000, DAY = 24 * HOUR;
const USD = 1_000_000;

export const creditFixture = (now, more = {}) => ({ usedBy: "marked", renews: "monthly", amount: 100 * USD, key: "ok", spent: 34_100_000, reserved: 4 * USD, left: 61_900_000, before: 0, sure: null, start: now - 20 * DAY, end: now + 10 * DAY, closed: null, opens: null, counted: null, ...more });

const windows = (now, five, week, until = null) => [
  { id: "five-hour", window: "five-hour", scope: "account", usedPercent: five, resetAt: now + 80 * 60_000, state: five >= 100 ? "exhausted" : "available" },
  { id: "seven-day", window: "seven-day", scope: "account", usedPercent: week, resetAt: now + 3 * DAY, state: "available" },
];
const claude = (now, id, ownerHost, five, week, more = {}) => ({
  id, provider: "anthropic", adapter: "pi-anthropic-oauth@0.3.11", ownerHost, active: false, compatibility: "verified", state: "connected", expiresAt: now + 5 * HOUR, lastRefreshAt: now - 2 * HOUR, extraUsage: "disabled", quotaWindows: ["five-hour", "seven-day"],
  quota: { version: 1, observedAt: now - 60_000, fresh: true, state: five >= 100 ? "exhausted" : "available", until: five >= 100 ? now + 80 * 60_000 : null, blockedUnknownReset: false, trialAvailable: false, windows: windows(now, five, week), extraUsage: { enabled: false } }, ...more,
});
const quiet = (now, id, provider, more = {}) => ({ id, provider, adapter: provider === "openai" ? "openai-chatgpt" : "google-ai-ultra", ownerHost: "mini1", active: true, compatibility: "verified", state: "connected", expiresAt: now + HOUR, lastRefreshAt: now - HOUR, extraUsage: "disabled", quotaWindows: [], quota: { version: 1, observedAt: null, fresh: false, state: "unknown", until: null, blockedUnknownReset: false, trialAvailable: false, windows: [] }, ...more });

/** Until when a login is signed in, from and to days from now (issue #1756). */
export const endsIn = (now, basis, from, to = from) => ({ basis, from: now + from * DAY, to: now + to * DAY });

/** `{ status, text }`: what a snapshot reads of it, and what an operator's own read adds (`readSubscriptionStatusOf({ text: true })`). */
export function loginsFixture(now, change = () => {}) {
  const rows = [
    claude(now, "claude-team", "mini1", 100, 61, { active: true, name: "Claude, work", plan: "Claude Max", credit: creditFixture(now), sameAccount: "unknown", loginEnds: endsIn(now, "said", 21, 24) }),
    claude(now, "claude-own", "mini2", 22, 18, { name: "Claude, own", plan: "Claude Ultra", credit: creditFixture(now, { usedBy: "every", amount: 200 * USD, spent: 61 * USD, reserved: 0, left: 139 * USD, end: now + 27 * DAY }), loginEnds: endsIn(now, "expected", 12, 15) }),
    quiet(now, "chatgpt-main", "openai", { name: "ChatGPT", plan: "ChatGPT Pro", credit: creditFixture(now, { amount: 500 * USD, spent: 0, reserved: 0, left: 500 * USD, end: now + 19 * DAY }), loginEnds: endsIn(now, "renews", 28) }),
    quiet(now, "ultra-main", "google-ai-ultra", { name: "Google", plan: "Google AI Ultra", googleClientKind: "pi", acceptsGoogleUnpaidServicesTerms: true, estimatedGrantEndAt: now + 5 * DAY, loginEnds: endsIn(now, "expected", 5) }),
  ];
  const of = (id) => rows.find((row) => row.id === id);
  const at = (id) => ({ id, ownerHost: of(id).ownerHost });
  const told = (host) => Object.fromEntries(rows.filter((row) => row.ownerHost === host).map((row) => [row.id, { provider: row.provider, ownerHost: row.ownerHost }]));
  const text = { state: "ready", partial: false, connections: rows, hosts: {
    mini1: { bound: { anthropic: at("claude-team"), openai: at("chatgpt-main"), "google-ai-ultra": at("ultra-main") }, logins: told("mini1") },
    mini2: { bound: {}, logins: told("mini2") },
  } };
  change(text, { row: of, now });
  const status = { ...text, connections: text.connections.map(({ name: _n, plan: _p, ...row }) => row) };
  // Issue #1841: where a program is on its machine stands in the operator's own read alone, as `readSubscriptionStatus` leaves it out of every other.
  if (text.agentUse) status.agentUse = Object.fromEntries(Object.entries(text.agentUse).map(([host, rows]) => [host, Object.fromEntries(Object.entries(rows).map(([agent, { path: _p, found: _f, ...row }]) => [agent, row]))]));
  return { status, text };
}

/** The work of the card: project docs and one automation of web on the second login, two automations marked for the credit. */
export function loginsWork(snapshot) {
  snapshot.triggers = { triggers: [
    { index: 0, name: "Fix frontend issues", forge: "github", type: "issue", flow: "fix", privateEndpoints: [] },
    { index: 1, name: "Nightly tests", type: "cron", id: "nightly", flow: "tests", logins: { anthropic: "claude-own" } },
    { index: 2, name: "Fix api issues", forge: "github", type: "issue", flow: "fix", planCredit: true },
    { index: 3, name: "Fix billing issues", forge: "github", type: "issue", flow: "fix", planCredit: true },
  ] };
  snapshot.projects = { projects: [{ id: "docs", name: null, members: ["github:acme/docs"], logins: { anthropic: "claude-own" } }, { id: "web", name: null, members: ["github:acme/web"] }] };
  snapshot.residents = { rows: [] };
  const machine = (name, id, provider) => ({ name, hostRequests: 1, sealKeyId: "0123456789abcdef", version: "5.9.0", capsSeen: true, caps: [`a:${provider}:${id}`, "l:arch:arm64"] });
  snapshot.hostBudgets = [machine("mini1", "claude-team", "anthropic"), machine("mini2", "claude-own", "anthropic")];
}
