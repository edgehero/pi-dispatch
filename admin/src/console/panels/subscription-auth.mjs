import { html } from "../html.mjs";
import * as ui from "../kit.mjs";
import { SUBSCRIPTION_ADAPTERS, subscriptionAuthView } from "../../subscription-auth-view.mjs";
import { PLAN_MAY_BE_MISSING, providerPlanOrKey } from "../../pool-cost-words.mjs";
import { hrefOf } from "../addresses.mjs";
import { wfCard } from "./automation-page.mjs";
import { subscriptionRoute } from "@edgehero/pi-dispatch/subscription-routes";
import { GOOGLE_TERMS, PROVIDER_AUTH_GUIDES } from "../../provider-help.mjs";
import { clockHtml, deploymentUnread, exactTimeHtml, hostRowOf, timeHtml } from "./common.mjs";

export const STATES = Object.freeze({
  connected: ["ok", "Connected"], disconnected: ["idle", "Disconnected"],
  "reauth-required": ["attention", "Sign-in required"], "refresh-uncertain": ["attention", "Refresh outcome uncertain"],
  "other-host": ["idle", "Owned by another host"], "adapter-unavailable": ["attention", "Adapter unavailable"], unknown: ["idle", "Credential status unknown"],
});
const COMPATIBILITY = Object.freeze({
  verified: ["ok", "Pinned artifact verified; job checks remain"], disabled: ["attention", "Extension disabled"],
  unstaged: ["attention", "Extension not staged"], unpinned: ["attention", "Exact version not pinned"],
  conflicting: ["attention", "Conflicting provider overrides"], "version-mismatch": ["attention", "Adapter version mismatch"],
  unavailable: ["attention", "Adapter unavailable"], unknown: ["idle", "Compatibility not published"],
});
const exact = value => value === null ? "Not published" : exactTimeHtml(value);
const code = value => html`<span class="code">${value}</span>`;
const facts = rows => html`<dl class="sa-facts">${rows.map(([label, value]) => html`<dt>${label}</dt><dd>${value}</dd>`)}</dl>`;
const selected = value => value === true ? "selected" : value === false ? "not selected" : "selection unknown";
const owner = row => row.ownerHost ? html`<a href="${`/fleet/host?name=${encodeURIComponent(row.ownerHost)}`}">${row.ownerHost}</a>` : "Owner not published";
const extra = row => row.quota.extraUsage.enabled === true ? "Enabled" : row.quota.extraUsage.enabled === false ? "Disabled" : row.extraUsage === "enabled" ? "Enabled" : row.extraUsage === "disabled" ? "Disabled" : "Unknown";
// Issue #1008: what the credit bounds now. With none (or 0, which the worker reads as none) the provider bills no call, so
// the calls leave the job cap and every dollar window; with one any call may be billed, so each counts in both, and the
// job's cap may be no larger than the credit (auth-credit-cap-required).
export const CREDIT_NONE_TEXT = "Not authorized for paid overage: its calls bill nothing, so the job cap and the dollar windows do not count them; quota and a trigger's run.maxSubscriptionUsd bound them";
const credit = row => !(row.extraUsageCreditMicros > 0) ? CREDIT_NONE_TEXT : `${row.extraUsageCreditMicros / 1_000_000} USD per job: any call may be billed, so every call counts against the job cap, which may not exceed this, and the deployment dollar windows`;
const allowed = view => view.role === "operator" && !view.readOnly;
const source = (view, page) => subscriptionAuthView(view.data?.[page]?.subscriptionAuth ?? view.data?.subscriptionAuth, { now: view.now ?? view.data?.now ?? 0 });
const title = (row, status) => html`<div class="sa-title"><h3>${code(row.id)}</h3>${ui.badge(...status)}</div>`;

// Issue #1046: `auth usage` only where the connection's adapter reads usage (the reviewed adapter table's `usage`, held
// to the real adapters by the worker's tests). ChatGPT's has no usage read, so the command could only answer
// `auth-usage-unsupported`; an adapter the page does not know is offered nothing it cannot vouch for either.
export const readsUsage = row => row.adapter !== null && SUBSCRIPTION_ADAPTERS[row.adapter]?.usage === true;
export const NO_USAGE_READ_TEXT = "This connection reports no usage, so its quota is known only from refusals and the automatic retest.";

/**
 * Issue #1193, the SetupLogin card: sign this connection in here, in this browser, where this console has host setup and
 * the connection's owner host is the console's own. The page's script drives it (`/api/setup/login`). Since issue #1293
 * (PR 6b) it is the way in only where that host's worker takes no requests from the console: one that does signs the
 * connection in itself, as any other host's does.
 */
export const BROWSER_LOGIN_WORDS = "Sign it in here: this console starts the login on its own host, shows the provider's page and any code it gives, and asks you what the provider asks. Signing in again logs the connection out until it finishes.";
function browserLogin(view, row) {
  const here = view?.data?.browserLogin ?? null;
  if (!allowed(view) || here === null || typeof row?.id !== "string" || (row.ownerHost !== null && row.ownerHost !== undefined && here.host !== null && row.ownerHost !== here.host)) return null;
  return html`<div class="sa-login" data-login-box data-connection="${row.id}"><p class="sa-note">${BROWSER_LOGIN_WORDS}</p>${ui.btn({ label: `Sign in ${row.id} here`, kind: ["sm", "primary"], type: "button" })}<div class="sa-login__live" data-login-live hidden aria-live="polite"></div></div>`;
}

/**
 * Issue #1293 (PR 6b, `INT-HOST-REQUESTS`): what a host's registry row says of its worker's answer to a sign-in, a sign-out,
 * a usage read and a trial: `ok`, `none` (it takes no requests from the console), `no-seal` (it takes them and publishes no
 * seal key, so no sign-in's answer could reach it sealed), or `unknown` (no row read through this release's reader: the
 * button is drawn, and the preview asks the host).
 */
export function authRowState(view, host) {
  const r = hostRowOf(view, host);
  if (!r || r.notRead === true || r.hostRequests === undefined) return "unknown";
  if (!(Number.isSafeInteger(r.hostRequests) && r.hostRequests >= 1)) return "none";
  return r.sealKeyId === null ? "no-seal" : "ok";
}
const versionOf = (view, host) => { const v = hostRowOf(view, host)?.version; return typeof v === "string" && v !== "" ? ` (version ${v})` : ""; };
export const AUTH_ACTION_OF = Object.freeze({ login: "host-auth-login", logout: "host-auth-logout", usage: "host-auth-usage", trial: "host-auth-trial" });
const AUTH_LABELS = Object.freeze({ logout: "Sign out", usage: "Read usage", trial: "Authorize one quota trial" });

/**
 * A connection's sign-in on the host that owns it: the button, and the box the page's script fills with the session once
 * it is confirmed (the provider's link to open in a new tab, a code, a paste box for what it asks, Cancel). On the
 * console's own host whose worker takes no requests, the browser sign-in above; on another host whose worker takes none,
 * or publishes no seal key, the reason.
 */
export function signIn(view, row, host) {
  if (authRowState(view, host) === "no-seal") return html`<p class="sa-note">${host}'s worker publishes no seal key, so no sign-in is started from here: what the provider asks would reach it unsealed. It is from before sealed values, or it refused its key file (its log says host_seal_key_refused).</p>`;
  return html`<div class="sa-login" data-host-login-box data-host="${host}" data-connection="${row.id}">${ui.actForm({ action: AUTH_ACTION_OF.login, hidden: [["host", host], ["connection", row.id]], label: "Sign in", kind: ["sm", "primary"] })}<div class="sa-login__live" data-host-login-live hidden aria-live="polite"></div></div>`;
}

function trialNote(row) {
  if (!row.quota.blockedUnknownReset) return null;
  if (row.quota.retestAt) return row.quota.trialAvailable ? "One quota trial is already authorized. It starts no job here; a trial job the provider answers clears the refusal." : "Trial authorizes one fresh, normally budgeted pickup check. It starts no job here; a trial job the provider answers clears the refusal.";
  return row.quota.trialAvailable ? "One quota trial is already authorized. It does not clear account exhaustion or start a job here." : "Trial authorizes one fresh, normally budgeted pickup check; it does not clear account exhaustion or start a job here.";
}

/**
 * Issue #1293 (PR 6b): a connection's operations as buttons, each a person's preview and Confirm that the worker of the host
 * that owns it carries out (`host-auth.mjs`), with their commands folded below them ("Or on the host"): sign in (on
 * Connections), sign out (a danger confirm), read usage (where its adapter reads usage) and one quota trial (where its quota
 * is exhausted with an unknown reset and none waits). `quotaOnly` (Models) offers the last two. `drawn` are the ones a login's
 * card has as buttons of its own (issue #1605): their commands stay in the fold.
 */
export function commands(view, row, quotaOnly, drawn = []) {
  if (!allowed(view)) return null;
  const trial = row.quota.blockedUnknownReset && !row.quota.trialAvailable ? ["trial"] : [];
  const usage = readsUsage(row) ? ["usage"] : [];
  const verbs = quotaOnly ? [...usage, ...trial] : ["login", "logout", ...usage, ...trial];
  if (verbs.length === 0) return null;
  const host = typeof row.ownerHost === "string" && row.ownerHost !== "" ? row.ownerHost : null;
  const fold = ui.fallback(verbs.map((verb) => ["pi-dispatch", "auth", verb, row.id]), { host: host ? `On ${host}.` : null });
  const note = html`<p class="sa-note">${host ? `${host}'s worker does each of these where the credentials are kept; a refresh never runs in this browser.` : "The host that owns it is not published, so these are done on that host."}${trialNote(row) ? ` ${trialNote(row)}` : null}</p>`;
  if (host === null) return html`<div class="sa-commands">${note}${fold}</div>`;
  // A page that could not read the deployment asks no host (issue #988's rule): the request travels through that Valkey.
  if (deploymentUnread(view)) return html`<div class="sa-commands">${note}<p class="sa-note">The deployment could not be read, so this page asks no host for these. Reload to try again.</p>${fold}</div>`;
  const state = authRowState(view, host);
  // The console's own host whose worker takes no requests keeps its browser sign-in; every other operation there, and
  // every one on another host whose worker takes none, is done on the host, said once.
  const box = verbs.includes("login") && state !== "ok" && view?.data?.browserLogin?.host === host ? browserLogin(view, row) : null;
  const rest = box === null ? verbs : verbs.filter((verb) => verb !== "login");
  if (state === "none") return html`<div class="sa-commands">${note}${box}${rest.length > 0 ? html`<p class="sa-note">${host}'s worker${versionOf(view, host)} takes no requests from the console, so ${rest.length === 1 ? "this is" : "these are"} done on the host.</p>` : null}${fold}</div>`;
  const controls = rest.filter((verb) => !drawn.includes(verb)).map((verb) => (verb === "login" ? signIn(view, row, host) : ui.actForm({ action: AUTH_ACTION_OF[verb], hidden: [["host", host], ["connection", row.id]], label: AUTH_LABELS[verb], kind: ["sm"] })));
  return html`<div class="sa-commands">${note}${box}${controls}${fold}</div>`;
}

// Issue #1361: only over a status that did not arrive whole. A host that publishes nothing has no connections file, which is
// nothing missing; where that leaves no connection at all, `empty` says what is known of it.
const partial = data => data.connections.length && data.partial ? ui.banner({ status: "attention", sm: true, title: "Partial subscription observations", body: data.truncated ? "The display limit was reached. Additional connection records are not shown; missing observations are unknown." : "Some host observations are missing or incomplete. Published facts remain visible; missing observations are unknown." }) : null;

/**
 * Over a status that was not read (issue #1073, the view's `unread`: no snapshot, or the status read failed): what the
 * hosts publish is not known, which is not a host that published nothing. "Not published" is kept for a status that
 * was read and holds no connection.
 */
export const SUBSCRIPTION_UNREAD_TITLE = "Subscription status not known";
export const SUBSCRIPTION_UNREAD_TEXT = "The hosts' published subscription status could not be read, so no credential or quota inference is made here. Reload to try again.";

function empty(view) {
  if (view.state === "ready" && !view.partial) return html`<p>${view.silent ? "No machine reports a subscription connection." : "No subscription connection is configured."}</p>`;
  if (view.unread === true) return html`<p>${ui.badge("idle", SUBSCRIPTION_UNREAD_TITLE)}</p><p class="sa-note">${SUBSCRIPTION_UNREAD_TEXT}</p>`;
  if (view.state === "ready") return html`<p>${ui.badge("idle", "Not read whole")}</p><p class="sa-note">${PLAN_MAY_BE_MISSING}</p>`;
  return html`<p>${ui.badge("idle", "Subscription status not published")}</p><p class="sa-note">No credential or quota inference can be made from missing host observations.</p>`;
}

export function subscriptionGuides(view) {
  return html`<div class="pk-help">${Object.entries(PROVIDER_AUTH_GUIDES).map(([provider, guide]) => html`<details class="pk-guide" data-subscription-help="${provider}"><summary>${guide.label}</summary><div class="pk-links">${ui.outLink({ href: guide.docsUrl, label: "Host connection guide", btn: "sm" })}${ui.outLink({ href: guide.officialUrl, label: guide.officialLabel ?? "Official provider guidance" })}</div><ol>${guide.steps.map(step => html`<li>${step}</li>`)}</ol><p class="pk-note pk-notice">${guide.notice}</p>${allowed(view) && guide.command ? html`<p class="pk-note pk-notice">Each connection below has its own Sign in, run by the worker of the host that owns it. On that host, the command takes the connection's name.</p>${ui.fallback([guide.command.split(" ")])}` : null}</details>`)}</div>`;
}

/**
 * An expired access token's words. Issue #1397: a Google AI Ultra plan's access token lives an hour, and the owner host
 * renews it only when a job needs it, so between jobs it reads expired, as expected, and the connection is still signed
 * in; nothing is required of the host.
 */
function expiredWords(row) {
  if (!row.expired) return null;
  if (row.provider !== "google-ai-ultra") return " (access token expired; host refresh required)";
  return row.state === "connected" ? " (access token expired, as expected: it lives an hour, and the host renews it when a job needs it)" : null;
}

// The week is an estimate, not a credential check. Only a refusal from Google changes a connected grant's state, so a
// passed end keeps the card's Connected and marks this one value for attention, as the Compatibility row marks its own.
// The words are one span: a badge lays out its children as flex items, which would set the time apart as a column.
function weeklySignIn(row, now) {
  if (row.state === "disconnected" || row.state === "reauth-required") return "Not signed in";
  if (row.estimatedGrantEndAt == null) return "End not published";
  const end = exactTimeHtml(row.estimatedGrantEndAt);
  return row.estimatedGrantEndAt <= now
    ? ui.badge("attention", html`<span>Expected end reached at ${end}. Sign in again.</span>`)
    : html`Expected to end ${end}, 7 days after sign-in. Sign in again then.`;
}

// The terms' link sits in the value, after Google's notice, as the sign-in shows it: a label is a name, not a way out.
function googleFacts(row, now) {
  if (row.provider !== "google-ai-ultra") return [];
  const { text, label, url } = GOOGLE_TERMS;
  const client = row.googleClientKind === "pi" ? "pi's client. pi says Google approved it for pi only. Use your own client if possible."
    : row.googleClientKind === "own" ? "Your own client" : "Not published";
  return [
    ["Google client", client],
    ["Google terms", html`${row.acceptsGoogleUnpaidServicesTerms === true ? "Accepted" : "Acceptance not published"}. ${text} ${ui.outLink({ href: url, label })}`],
    ["Weekly sign-in", weeklySignIn(row, now)],
  ];
}

/** The rows of one connection's facts on Connections, as the panel of before issue #1605 drew them; `machine` where the card does not name it. */
export function connectionFacts(row, now, { machine = true } = {}) {
  const metadata = row.adapter ? SUBSCRIPTION_ADAPTERS[row.adapter] : null;
  return facts([
    ["Provider", `${row.provider ?? "Unknown"}, ${selected(row.active)}`],
    ["Credentials", ui.badge(...STATES[row.state])],
    ["Adapter", metadata ? html`${code(row.adapter)}${metadata.community ? " (community)" : " (pi-dispatch built-in)"}` : "Unsupported or unpublished adapter"],
    ...(machine ? [["Owner host", owner(row)]] : []), ["Compatibility", ui.badge(...COMPATIBILITY[row.compatibility])],
    ...googleFacts(row, now),
    ["Access token expiry", html`${exact(row.expiresAt)}${expiredWords(row)}`],
    ["Last refresh", row.lastRefreshAt === null ? "Not published" : timeHtml(row.lastRefreshAt, now)], ["Extra usage", extra(row)], ["Paid overage ceiling", credit(row)],
  ]);
}

/** What a connection's credential record means and, for a state that needs more, what to do. */
export const connectionNote = (row) => html`<p class="sa-note">Credentials stay on the owning host. Connected describes the credential record, not a successful paid request. ${row.state === "refresh-uncertain" ? "The refresh result could not be durably established. Sign in again on the owning host before retrying." : row.state === "other-host" ? "Only the owning host may refresh or sign in for this connection." : row.state === "adapter-unavailable" ? "Check the selected exact package, staged extension and provider override before signing in." : null}</p>`;

/** What each provider's sign-in asks, and the state of a status that holds no connection, for logins.mjs. */
export { partial as subscriptionPartial, empty as subscriptionEmpty };

function windowTitle(window) {
  // Issue #1397: the one allowance every model of a plan shares (the Google AI Ultra plan's), which its refusal writes.
  if (window.window === "monthly") return "The plan's monthly allowance";
  return `${window.window === "five-hour" ? "Five-hour" : window.window === "seven-day" ? "Seven-day" : "Other"} ${window.scope === "account" ? "account" : window.scope === "scoped" ? "scoped" : "quota"} window`;
}

/** The period of the allowance the connection's route shares across its models (issue #1397), or null. */
const allowanceOf = row => (row.provider === null ? null : subscriptionRoute(row.provider).quota.allowance);

function monitoringFocus(row) {
  if (allowanceOf(row) === "monthly") return "None to choose: the plan has one monthly allowance and no usage windows";
  if (row.quotaWindows === null) return "Not published; all windows shown";
  if (row.quotaWindows.length === 0) return "None selected";
  return row.quotaWindows.length === 2 ? "Five-hour and seven-day account windows" : row.quotaWindows[0] === "five-hour" ? "Five-hour account window" : "Seven-day account window";
}

function outsideFocus(row, window) {
  return row.quotaWindows !== null && window.scope === "account" && ["five-hour", "seven-day"].includes(window.window) && !row.quotaWindows.includes(window.window);
}

function focusedWindows(row, now) {
  // A display preference cannot hide a known blocker, the quota reserve's included. Scoped/other windows have no
  // selectable policy token.
  return row.quota.windows.filter(window => window.state === "exhausted" || atReserve(row, window, now) || !outsideFocus(row, window));
}

function quotaState(row, now) {
  const quota = row.quota;
  if (quota.state === "exhausted") return ["attention", quota.fresh ? "Quota exhausted" : "Exhaustion retained"];
  // Issue #1008: "available" would read as room while the reserve holds unmarked jobs.
  if (heldByReserve(row, now)) return ["attention", scopedOnly(row, now) ? "A scoped window is at or above the quota reserve" : "At or above the quota reserve"];
  return quota.fresh && quota.state === "available" ? ["ok", "Quota observed available"] : ["idle", "Quota unknown"];
}

/**
 * Issue #1008: the owner host's quota reserve, only where the host publishes one, so a connection without it reads as it
 * always did.
 */
function reserveFacts(row) {
  if (row.reservePercent === null) return [];
  return [["Quota reserve", html`${row.reservePercent}%. At or above it, only jobs of triggers with ${code("run.quotaReserve")} start; the others wait until the window drops below it or resets.`]];
}

/**
 * A window the reserve holds, by the worker's rule (`quotaReserveBlock`) as far as this page can see it: a measured
 * percentage at or above the reserve, with its reset still ahead, or with no reset on a fresh reading. A passed reset
 * opened a new window, which the worker no longer counts. The host publishes no freshness per window, so a window with
 * no reset is judged on its connection's reading. The worker decides at pickup; this is what the page can show of it.
 */
const atReserve = (row, window, now) => row.reservePercent !== null && window.usedPercent !== null && window.usedPercent >= row.reservePercent && (window.resetAt !== null ? window.resetAt > now : row.quota.fresh);

/** Whether the reserve holds this connection's unmarked jobs (exhaustion says its own words first). */
export const heldByReserve = (row, now) => row.quota.state !== "exhausted" && row.quota.windows.some(window => atReserve(row, window, now));

/**
 * Whether only scoped windows hold: the worker counts a scoped window for every route it applies to, and the reviewed
 * Fable weekly scope does not apply to `anthropic/claude-opus-5-5` (`statusForModel`), so such a hold may leave some
 * models' jobs free. The page cannot tell which scope a window is, so it says so rather than claim every job waits.
 */
const scopedOnly = (row, now) => row.quota.windows.filter(window => atReserve(row, window, now)).every(window => window.scope === "scoped");

/** What a pickup makes of this plan now, the old Models panel's sentences: which jobs start on it and which wait, and until when. */
function pickupWords(row, now) {
  const q = row.quota;
  if (q.blockedUnknownReset) {
    if (q.trialAvailable) return "Exhausted; reset unknown. One trial is authorized; other pickup gates still apply.";
    if (q.retestAt === null) return "Exhausted; reset unknown. A fresh observation or explicit host trial is needed.";
    if (q.trialClaimedAt !== null && now < q.retestAt) return html`Exhausted; reset unknown. One job is retesting the connection since ${clockHtml(q.trialClaimedAt, now)}; a retest the provider answers clears it.`;
    return html`Exhausted; reset unknown. One job retests the connection from ${exact(q.retestAt)}; a retest the provider answers clears it; an explicit host trial can come sooner.`;
  }
  if (q.state === "exhausted") return q.until === null ? "Exhausted; reset not published" : html`Waiting until ${exact(q.until)}`;
  if (heldByReserve(row, now)) return scopedOnly(row, now) ? html`A scoped window is at or above the quota reserve: on the models it applies to, only jobs of triggers with ${code("run.quotaReserve")} start (the reviewed Fable weekly scope does not apply to ${code("anthropic/claude-opus-5-5")})` : html`Only jobs of triggers with ${code("run.quotaReserve")} start while a window is at or above the quota reserve; the others wait`;
  return q.fresh && q.state === "available" ? "Quota observation permits checking other pickup gates" : "Quota availability is not known";
}
/** One window: its meter, with the reserve as the mark it stops at, or a line of words where no use was measured. */
function quotaWindow(row, window, now) {
  const held = atReserve(row, window, now);
  const resets = window.resetAt === null ? "Reset unknown" : html`Resets ${exact(window.resetAt)}`;
  const state = window.state === "exhausted" ? "Observed exhausted." : window.state === "unknown" ? "Window status unknown." : null;
  const outside = !outsideFocus(row, window) ? null : window.state === "exhausted" ? "Required exhaustion evidence outside the monitoring focus. This choice does not disable the cooldown." : "Outside the monitoring focus, shown because the quota reserve holds jobs on it.";
  const words = html`${resets}${state === null ? null : html`. ${state}`}${held ? ". At or above the quota reserve." : null}${outside === null ? null : html` ${outside}`}`;
  const name = windowTitle(window);
  if (window.usedPercent === null) return html`<p class="wf-sys__l"><b>${name}</b>: usage unknown. ${words}</p>`;
  // The number as it was read, so 99.6% is never drawn as a full window.
  const used = window.usedPercent;
  return html`<div class="meterrow"><span class="meterrow__l">${name}<small>${words}</small></span>${ui.meter({ value: Math.round(used), max: 100, label: `${row.id}, ${name}`, status: window.state === "exhausted" ? "failed" : held ? "attention" : "ok", hold: row.reservePercent, height: 10 })}<span class="meterrow__v">${used}% <span>/ 100%</span></span></div>`;
}
/** Models > Change, Plans (the WorkModelsEdit card): every plan with its windows, what a pickup makes of it now, and its own acts. */
export function modelsSubscriptionQuota(view) {
  const data = source(view, "models");
  const props = (rows) => html`<dl class="wf-props">${rows.map(([label, value]) => html`<div><dt>${label}</dt><dd>${value}</dd></div>`)}</dl>`;
  const plans = data.connections.map((row) => {
    const extraUse = row.quota.extraUsage;
    const named = row.provider === null ? row.id : providerPlanOrKey(row.provider, { subscription: true });
    // Two sign-ins of one plan (two machines) are told apart by the connection's own name.
    const plan = row.provider !== null && data.connections.filter((c) => c.provider === row.provider).length > 1 ? `${named}, ${row.id}` : named;
    return html`<h3 class="wf-h4">${plan} ${ui.badge(...quotaState(row, data.now))}</h3>${focusedWindows(row, data.now).map((window) => quotaWindow(row, window, data.now))}${row.adapter !== null && SUBSCRIPTION_ADAPTERS[row.adapter]?.usage === false ? html`<p class="wf-sys__l">${NO_USAGE_READ_TEXT}</p>` : null}${props([
      ["Now", pickupWords(row, data.now)],
      ["Read", row.quota.observedAt === null ? "Not published" : html`${row.quota.fresh ? "Fresh" : "Stale or freshness unknown"}, observed ${timeHtml(row.quota.observedAt, data.now)}`],
      ["Extra use", extra(row)],
    ])}<details class="wf-fold"><summary>${ui.icon("chev-r", { size: "sm" })}<b>More about ${plan}</b></summary><div class="wf-fold__b">${props([
      ["Connection", html`<span>${code(row.id)}</span>`], ["Machine", owner(row)], ["Monitoring focus", monitoringFocus(row)], ...reserveFacts(row),
    ])}<p class="wf-sys__l">Paid overage ceiling:</p><p class="wf-sys__l">${credit(row)}.</p>${extraUse.usedCredits !== null && extraUse.monthlyLimit !== null ? html`<p class="wf-sys__l">Extra usage: ${extraUse.usedCredits} of ${extraUse.monthlyLimit} provider credit units${extraUse.currency ? ` (${extraUse.currency}, decimal scale ${extraUse.decimalPlaces ?? "unknown"})` : " (currency unknown)"}. This is separate from deployment dollar spend.</p>` : null}${commands(view, row, true)}</div></details>`;
  });
  return wfCard({ title: "Plans", end: html`<a class="link" href="${hrefOf("connections")}">Connections</a>`, body: html`${partial(data)}${plans}${data.connections.length > 0 ? null : empty(data)}<p class="wf-sys__l">A full plan leaves its models out of new draws. A job that drew it waits, or draws again among the other plans, never onto a key.</p><p class="wf-sys__l">An unknown or old reading is not room left, and the dollar caps still apply.</p>` });
}
