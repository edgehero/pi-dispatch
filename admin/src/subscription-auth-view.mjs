/** Closed subscription DTO (#781). Credential documents and provider payloads never cross this boundary. */
import { notionalConnection } from "@edgehero/pi-dispatch/reserve-estimate";
import { AGENT_FAILED, AGENT_JOBS_USE_STATES, AGENT_OVERAGES, AGENT_USE_STATES } from "@edgehero/pi-dispatch/plan-use-view";
import { modelListProblem } from "@edgehero/pi-dispatch/model-ref";
import { limitName } from "@edgehero/pi-dispatch/subscription-quota";
import { signInEndSaid } from "@edgehero/pi-dispatch/sign-in-ends";
import { SUBSCRIPTION_ROUTE_PROVIDERS, subscriptionRoute } from "@edgehero/pi-dispatch/subscription-routes";
import { limitFamilies, limitFamily } from "@edgehero/pi-dispatch/subscription-quota";
export const SUBSCRIPTION_ADAPTERS = Object.freeze({
  "openai-chatgpt": Object.freeze({ provider: "openai", package: null, version: null, community: false, usage: false }),
  "pi-anthropic-oauth@0.3.6": Object.freeze({ provider: "anthropic", package: "pi-anthropic-oauth", version: "0.3.6", community: true, usage: true }),
  "pi-anthropic-oauth@0.3.11": Object.freeze({ provider: "anthropic", package: "pi-anthropic-oauth", version: "0.3.11", community: true, usage: true }),
  "@gotgenes/pi-anthropic-auth@3.4.3": Object.freeze({ provider: "anthropic", package: "@gotgenes/pi-anthropic-auth", version: "3.4.3", community: true, usage: true }),
  // Issue #1397: pi's own Google AI Ultra plan sign-in. Its usage read is only shown (issue #1746).
  "google-ai-ultra": Object.freeze({ provider: "google-ai-ultra", package: null, version: null, community: false, usage: true }),
});
export const SUBSCRIPTION_VIEW_LIMITS = Object.freeze({ windows: 64, connections: 128, freshMs: 300_000, awayMs: 7 * 86_400_000, maxInstant: 253_402_300_799_999 });
const STATES = new Set(["connected", "disconnected", "reauth-required", "refresh-uncertain", "other-host", "adapter-unavailable"]);
const COMPATIBILITY = new Set(["verified", "disabled", "unstaged", "unpinned", "conflicting", "version-mismatch", "unavailable", "unknown"]);
const id = value => typeof value === "string" && /^[a-zA-Z0-9][a-zA-Z0-9._-]{0,63}$/.test(value) ? value : null;
const instant = value => Number.isSafeInteger(value) && value >= 0 && value <= SUBSCRIPTION_VIEW_LIMITS.maxInstant ? value : null;
const number = value => typeof value === "number" && Number.isFinite(value) && value >= 0 ? value : null;
const percent = value => number(value) !== null && value <= 10_000 ? value : null;
const bool = value => typeof value === "boolean" ? value : null;
const list = value => Array.isArray(value) ? value : [];

/**
 * Until when its machine says a login is signed in (issue #1756), since when it is out, and whether that machine keeps the old sign-in while a
 * person makes a new one: it does from the release on that publishes the first. An older one says Google's week alone. A view read again
 * (an agent's) already has the three. No day is taken from a row whose adapter is another provider's (`fits`); that copy has none.
 */
function signInOf(row, state, fits) {
  const keeps = Object.hasOwn(row, "loginEnds") || row.keepsSignIn === true;
  const week = fits && row.provider === "google-ai-ultra" ? instant(row.estimatedGrantEndAt) || null : null;
  const ends = state !== "connected" ? null : signInEndSaid(fits ? row.loginEnds ?? row.ends : null) ?? signInEndSaid({ basis: "expected", from: week, to: week }) ?? signInEndSaid({ basis: "unknown" });
  return { ends, outSince: state === "connected" ? null : instant(row.outSince) || null, keepsSignIn: keeps };
}

function extraUsage(value) {
  return {
    enabled: bool(value?.enabled), usedPercent: percent(value?.usedPercent),
    usedCredits: number(value?.usedCredits), monthlyLimit: number(value?.monthlyLimit),
    currency: typeof value?.currency === "string" && /^[A-Z]{3}$/.test(value.currency) ? value.currency : null,
    decimalPlaces: Number.isInteger(value?.decimalPlaces) && value.decimalPlaces >= 0 && value.decimalPlaces <= 4 ? value.decimalPlaces : null,
  };
}

/**
 * Whether a provider's quota has the five-hour and seven-day account windows a usage read reports (issue #1397): a route
 * with a usage normalizer, or a provider the table does not hold, as before. Only for those does a window not yet read
 * stand as unknown; the Google AI Ultra plan reports none, and its one window is the monthly allowance a refusal writes.
 * Once a limit of the account was measured, the reading itself says what is not known, and a limit it does not name is one the
 * plan does not have (issue #1646).
 */
const usageWindowsOf = provider => provider === null || subscriptionRoute(provider).quota.normalizer !== null;

const MODEL = /^[A-Za-z0-9][A-Za-z0-9._:/-]{0,79}$/;
/** How full a plan was when it was last read (issue #1746, plan-use.mjs), rebuilt field by field, or null where its machine keeps none. */
function useOf(value) {
  if (value === null || typeof value !== "object" || Array.isArray(value)) return null;
  const { reading, full } = value, observedAt = instant(reading?.observedAt), from = instant(full?.from);
  return {
    reading: observedAt === null ? null : {
      observedAt,
      windows: list(reading.windows).slice(0, 16).flatMap(row => row?.usedPercent !== null && percent(row?.usedPercent) === null || !["account", "scoped"].includes(row.scope) ? [] : [{
        window: ["five-hour", "seven-day", "monthly", "other"].includes(row.window) ? row.window : "other", scope: row.scope, name: limitName(row.name),
        usedPercent: row.usedPercent, resetAt: instant(row.resetAt), state: ["exhausted", "available"].includes(row.state) ? row.state : "unknown", ...(instant(row.at) === null ? {} : { at: row.at }),
      }]),
      models: list(reading.models).slice(0, 16).filter(row => typeof row?.id === "string" && MODEL.test(row.id) && percent(row.usedPercent) !== null).map(row => ({ id: row.id, usedPercent: row.usedPercent })),
    },
    failedAt: instant(value.failedAt), full: from === null ? null : { from, until: instant(full.until), to: instant(full.to) },
    runs7d: instant(value.runs7d), runsToday: instant(value.runsToday), workedAt: instant(value.workedAt),
  };
}

function quotaOf(value, now, provider = null) {
  const observedAt = instant(value?.observedAt);
  // The published freshness flag is evidence only until its five-minute bound. Future observations are unknown.
  const fresh = value?.fresh === true && observedAt !== null && observedAt <= now && now - observedAt <= SUBSCRIPTION_VIEW_LIMITS.freshMs;
  const windows = list(value?.windows).slice(0, SUBSCRIPTION_VIEW_LIMITS.windows).map(row => ({
    id: id(row?.id), window: ["five-hour", "seven-day", "monthly", "other"].includes(row?.window) ? row.window : "other",
    scope: row?.scope === "account" ? "account" : row?.scope === "scoped" ? "scoped" : "unknown",
    usedPercent: percent(row?.usedPercent), resetAt: instant(row?.resetAt),
    state: ["available", "exhausted"].includes(row?.state) ? row.state : "unknown",
    // Issue #1751: the family of models it is for, by its provider's name for it ("Fable"); null counts for every model of the login.
    // A page closes a view that was closed before, where the limit's long id is gone and the name stands.
    family: provider === null ? null : limitFamily(row, provider) ?? (row?.scope === "scoped" && row.id == null && limitFamilies(provider).includes(row.family) ? row.family : null),
  }));
  if (usageWindowsOf(provider) && !windows.some(row => row.scope === "account" && row.usedPercent !== null)) for (const window of ["five-hour", "seven-day"]) if (!windows.some(row => row.window === window && row.scope === "account")) windows.push({ id: null, window, scope: "account", usedPercent: null, resetAt: null, state: "unknown", family: null });
  return {
    observedAt, fresh, state: ["available", "exhausted"].includes(value?.state) ? value.state : "unknown",
    until: instant(value?.until), blockedUnknownReset: value?.blockedUnknownReset === true,
    trialAvailable: value?.trialAvailable === true, retestAt: instant(value?.retestAt), trialClaimedAt: instant(value?.trialClaimedAt), windows, extraUsage: extraUsage(value?.extraUsage),
  };
}

/**
 * `unread` (issue #1073) is set only where the published status was not read: no value at all (null: a snapshot that
 * failed, a read seam that threw), the snapshot's own `{ state: "unavailable" }` for a status read that failed, or a
 * view already marked so. A page then says the status is not known, where it said "not published" of hosts nobody
 * read. An undefined value is a caller that holds no status field, and keeps the words it had.
 *
 * `state` is `ready` for a status that was read, whole or not (issue #1361). `partial` then says that something published did
 * not arrive, so a connection may be missing here, and `silent` that a live host published nothing, which a host with no
 * connections file does: no failure and nothing missing, yet no word from it either. A value from before the reader told
 * the two apart (`missing`) is taken as the first.
 * @returns {{state:string,partial:boolean,now:number,connections:Array<object>,unread?:true,silent?:true}}
 */
export function subscriptionAuthView(value, { now = Date.now() } = {}) {
  now = typeof now === "function" ? now() : now;
  if (!Number.isSafeInteger(now) || now < 0) throw new TypeError("subscription view needs a valid clock");
  const rows = list(Array.isArray(value) ? value : value?.connections);
  const truncated = rows.length > SUBSCRIPTION_VIEW_LIMITS.connections;
  const uses = new Map(Object.entries(value?.uses ?? {}).flatMap(([host, logins]) => Object.entries(logins ?? {}).map(([login, use]) => [`${host}:${login}`, use])));
  const connections = rows.slice(0, SUBSCRIPTION_VIEW_LIMITS.connections).flatMap(row => {
    const connectionId = id(row?.id);
    if (!connectionId) return [];
    const adapter = typeof row.adapter === "string" && Object.hasOwn(SUBSCRIPTION_ADAPTERS, row.adapter) ? row.adapter : null;
    // A provider the worker's subscription route table holds (issue #1397), else none.
    const provider = SUBSCRIPTION_ROUTE_PROVIDERS.includes(row.provider) ? row.provider : null;
    const metadata = adapter ? SUBSCRIPTION_ADAPTERS[adapter] : null;
    const compatibility = COMPATIBILITY.has(row.compatibility) ? row.compatibility : "unknown";
    const quotaWindows = Array.isArray(row.quotaWindows) && row.quotaWindows.length <= 2 && new Set(row.quotaWindows).size === row.quotaWindows.length && row.quotaWindows.every(window => ["five-hour", "seven-day"].includes(window)) ? [...row.quotaWindows] : null;
    const expiresAt = instant(row.expiresAt), expired = expiresAt !== null && expiresAt <= now;
    const state = STATES.has(row.state) ? row.state : "unknown";
    const ownerHost = id(row.ownerHost);
    const ownerReported = ownerHost !== null && state !== "other-host" && state !== "unknown";
    return [{
      id: connectionId, provider, adapter, ownerHost, active: bool(row.active), state,
      compatibility: metadata && metadata.provider === provider ? compatibility : "unavailable",
      expiresAt, expired, lastRefreshAt: instant(row.lastRefreshAt),
      // Only an owner's Google observation speaks for its policy. Older workers published none of these facts;
      // neither a token's expiry nor the last refresh tells us when the person signed in.
      ...(ownerReported && provider === "google-ai-ultra" && metadata?.provider === provider ? {
        googleClientKind: ["pi", "own"].includes(row.googleClientKind) ? row.googleClientKind : null,
        acceptsGoogleUnpaidServicesTerms: row.acceptsGoogleUnpaidServicesTerms === true ? true : null,
        estimatedGrantEndAt: state === "connected" ? instant(row.estimatedGrantEndAt) || null : null,
      } : {}),
      // An agent's copy names no machine, and had these from its owner's row.
      ...(ownerReported || (typeof row.keepsSignIn === "boolean" && !["other-host", "unknown"].includes(state)) ? signInOf(row, state, row.adapter === undefined || metadata?.provider === provider) : {}),
      extraUsageCreditMicros: Number.isSafeInteger(row.extraUsageCreditMicros) && row.extraUsageCreditMicros >= 0 ? row.extraUsageCreditMicros : null,
      extraUsage: ["enabled", "disabled"].includes(row.extraUsage) ? row.extraUsage : "unknown",
      quotaWindows, quota: quotaOf(row.quota, now, provider),
      // Issue #1746: only where a machine keeps it, so a view of older machines is what it was.
      ...(uses.has(`${ownerHost}:${connectionId}`) || row.use ? { use: useOf(uses.get(`${ownerHost}:${connectionId}`) ?? row.use) } : {}),
      // Issue #1008: the owner host's quota reserve, a whole percent 1-99, published on a Claude connection it owns; null
      // when it publishes none (no reserve set, or a host older than the reserve, which holds nothing either way).
      reservePercent: Number.isInteger(row.reservePercent) && row.reservePercent >= 1 && row.reservePercent <= 99 ? row.reservePercent : null,
      // Issue #1847: the helpers a job on that machine may go without, where its owner named some.
      ...(modelListProblem(row.optionalModels) === null ? { optionalModels: [...row.optionalModels] } : {}),
    }];
  });
  // Issue #1746: the plans of a machine that is off now, by the last number it kept. No page says of one that it can run a job.
  const listed = new Set(connections.map(row => `${row.ownerHost}:${row.id}`));
  const away = [
    ...list(value?.away).map(row => [id(row?.ownerHost), id(row?.id), row?.provider, row?.use]),
    ...[...uses].map(([key, use]) => [id(key.slice(0, key.indexOf(":"))), id(key.slice(key.indexOf(":") + 1)), use?.provider, use]),
  ].filter(([host, login, provider, use]) => host !== null && login !== null && SUBSCRIPTION_ROUTE_PROVIDERS.includes(provider) && !listed.has(`${host}:${login}`) && now - Math.max(use?.reading?.observedAt ?? 0, use?.workedAt ?? 0) <= SUBSCRIPTION_VIEW_LIMITS.awayMs)
    .slice(0, 16).map(([ownerHost, login, provider, use]) => ({ id: login, provider, ownerHost, state: "unknown", use: useOf(use) }));
  // Issue #1778: an agent with limits of its own, by its machine. One that is off keeps its last number for as long as a login's.
  const said = [
    ...list(value?.agents).map(row => [id(row?.host), row?.forJobs === true ? `${row.agent}Jobs` : row?.agent, row, row?.away === true]),
    ...Object.entries(value?.agentUse ?? {}).flatMap(([host, rows]) => Object.entries(rows ?? {}).map(([agent, row]) => [id(host), agent, row, !Object.hasOwn(value.hosts ?? {}, host)])),
  ].filter(([host, agent, row, off]) => host !== null && (agent === "antigravity" ? AGENT_USE_STATES : agent === "antigravityJobs" ? AGENT_JOBS_USE_STATES : []).includes(row?.state) && (!off || now - (row.reading?.observedAt ?? row.askedAt ?? 0) <= SUBSCRIPTION_VIEW_LIMITS.awayMs));
  // Issue #1896: the sign-in of a machine's jobs is a row of its own (`forJobs`), since it can be another account than that of the program there.
  const agents = said.filter(([, , row]) => row.state !== "off").slice(0, 32).map(([host, agent, row, off]) => ({ agent: "antigravity", ...(agent === "antigravity" ? {} : { forJobs: true }), host, away: off, state: row.state, overage: AGENT_OVERAGES.includes(row.overage) ? row.overage : "unknown", reading: useOf({ reading: row.reading })?.reading ?? null, askedAt: instant(row.askedAt), failedAt: instant(row.failedAt), ...(row.state === "failed" && AGENT_FAILED.includes(row.why) ? { why: row.why } : {}) }));
  // Issue #1841: one that is on a machine and that nobody turned on is no plan and has no number, so it is in no list of those. Of a machine that is off nothing is said: nothing can be done there now.
  const agentsOff = [
    ...list(value?.agentsOff).map(row => [id(row?.host), row?.agent]), ...said.filter(([, , row, off]) => row.state === "off" && !off).map(([host, agent]) => [host, agent]),
  ].filter(([host, agent]) => host !== null && agent === "antigravity").slice(0, 16).map(([host, agent]) => ({ agent, host }));
  const unread = value === null || value?.state === "unavailable" || value?.unread === true;
  const missing = typeof value?.missing === "boolean" ? value.missing : value?.partial !== false;
  return { now, state: !unread && (Array.isArray(value) || value?.state === "ready" || value?.state === "partial") ? "ready" : "unknown", partial: missing || truncated || connections.length < Math.min(rows.length, SUBSCRIPTION_VIEW_LIMITS.connections), truncated: value?.truncated === true || truncated, connections, ...(away.length > 0 ? { away } : {}), ...(agents.length > 0 ? { agents } : {}), ...(agentsOff.length > 0 ? { agentsOff } : {}), ...(unread ? { unread: true } : {}), ...(value?.silent === true && !unread ? { silent: true } : {}) };
}

/**
 * The providers the published status says a subscription with no paid extra usage carries (issue #1008): each provider
 * with a bound (`active`) connection whose `extraUsageCreditMicros` is unset, the worker's own rule
 * (`notionalConnection`), as any live host publishes it: the union of the hosts' bindings. Where it holds: on a host
 * whose own connections file binds that provider, a current worker marks its calls notional and a current image leaves
 * them out of the job cap, and a bound provider never falls back to an API key whatever its connection's state. Where it
 * does not: a host without that binding (each host reads its own file) runs the provider on an API key under the cap, a
 * worker from before issue #1008 never marks a connection, and an image from before it counts every subscription call,
 * so a preview read from this set can say less than such a host does (docs/upgrading.md, mixed versions). A Set; empty
 * for a status that is missing or names none, so a doubt keeps every model under the cap. `value` is raw published
 * status, normalized here.
 *
 * Issue #1605: a job may run on a login that is not the default, and nothing here knows which job is asked about. So a provider with
 * any login that may bill extra is left out too, which keeps its models under the cap. `any` turns the doubt round, for a reader
 * that must not say a cap never counts for what it may count for: every provider with a login that bills none, default or not.
 */
export function notionalBoundProviders(value, { now = Date.now(), any = false } = {}) {
  let view;
  try {
    view = subscriptionAuthView(value, { now });
  } catch {
    return new Set();
  }
  const rows = view.connections.filter((row) => row.provider !== null);
  if (any) return new Set(rows.filter(notionalConnection).map((row) => row.provider));
  const paid = new Set(rows.filter((row) => !notionalConnection(row)).map((row) => row.provider));
  return new Set(rows.filter((row) => row.active === true && !paid.has(row.provider)).map((row) => row.provider));
}

/**
 * The providers a login pays for on this deployment's machines (issue #1778), whatever that login's state: a model of one never falls back to a key. Null where not every
 * live machine's logins were read, since then nobody can say that none does.
 */
export function planProvidersOf(value, { now = Date.now() } = {}) {
  let view;
  try { view = subscriptionAuthView(value, { now }); } catch { return null; }
  return view.state !== "ready" || view.partial ? null : new Set(view.connections.map((row) => row.provider).filter((provider) => provider !== null));
}

/** Optional reader seam: the console observes published safe status and never opens a host credential file. */
export async function readSubscriptionAuthView({ snapshot = null, read = null, now = Date.now() } = {}) {
  // No snapshot is a status nobody read (issue #1073): null, so the view says so, never "not published".
  try { return subscriptionAuthView(typeof read === "function" ? await read() : snapshot === null ? null : snapshot?.subscriptionAuth, { now }); }
  catch { return subscriptionAuthView(null, { now }); }
}

/** A view without how full each plan is and what ran on it: that is a person's (issue #1746). */
export function withoutPlanUse({ away, agents, agentsOff, ...view }) {
  return { ...view, connections: view.connections.map(({ use, ...row }) => row) };
}
/** Repeat the same allowlist for model context; never spread a DTO supplied by a caller. */
export function subscriptionAuthForAgent(view) {
  return withoutPlanUse(subscriptionAuthView(view, { now: instant(view?.now) ?? 0 }));
}
