/**
 * The servers of the MCP card that take a sign-in (issue #1264, the WorkMcpSignInCalm card): each with one state, one sentence,
 * who gets a token for it, and Sign in or Sign out, carried out by the worker of the host that keeps it (`host-mcp.mjs`).
 * The box under Sign in is the one a subscription's sign-in has, followed by the page's script.
 */
import { html } from "../html.mjs";
import * as ui from "../kit.mjs";
import { ageText, deploymentUnread, exactTimeHtml, hostRowOf, timeHtml, triggerNameAt } from "./common.mjs";
import { hrefOf } from "../addresses.mjs";
import { mcpNeedsSignIn } from "../../mcp-sign-ins.mjs";

const STOPS = " Its jobs stop before they start, and cost nothing.";
/** What a server's jobs do without a sign-in: nothing to say where mcp.json turns the server off, since no job gets it. */
const stops = (row) => (row.enabled === false ? "" : STOPS);
/** Each state's mark, its word and its sentence; `h` is the host, `row` what it published, `can` whether a sign-in is offered here. */
export const MCP_STATE_WORDS = Object.freeze({
  connected: ["ok", "Signed in", (h, row, now) => (row.renewable === false ? html`${h} is signed in. The vendor gave no way to renew it, so it ends ${row.expiresAt === null ? "when the vendor says so" : html`at ${exactTimeHtml(row.expiresAt)}`}.` : `${h} is signed in and renews it by itself.`)],
  "refresh-uncertain": ["attention", "Renewal not confirmed", (h) => `The vendor did not answer the last renewal. ${h} uses the token it has while that lasts, and asks again.`],
  "reauth-required": ["attention", "Sign in again", (h, row) => `The sign-in ended: the vendor ended it, or its token ran out with nothing to renew it.${stops(row)}`],
  disconnected: ["idle", "Not signed in", (h, row, now, can) => `Nobody is signed in. ${h} keeps this one${row.enabled === false ? "" : can ? ": sign in here, and it does the rest" : ": an operator signs in, and it does the rest"}.${row.enabled === false ? "" : " Until then its jobs stop before they start, and cost nothing."}`],
  changed: ["attention", "Sign in again", (h, row) => `mcp.json changed since the sign-in, so its token is not used: it was given for another address or other permissions.${stops(row)}`],
  "left-over": ["attention", "Left over", (h) => `mcp.json no longer gives this server to ${h}, which still holds a sign-in to it. No job uses it.`],
  "other-host": ["attention", "Files differ", (h) => `${h}'s own mcp.json gives this sign-in to another host. Make the files the same.`],
  unavailable: ["attention", "Not readable", (h) => `${h} could not read its sign-ins. Run pi-dispatch doctor there.`],
  "not-there": ["attention", "Files differ", (h) => `${h}'s own mcp.json has no sign-in for this server. Make the files the same.`],
  older: ["idle", "Upgrade first", (h) => `${h} runs a version that can't sign in to an MCP server. Upgrade it first.`],
  away: ["idle", "Not known", (h) => `${h} keeps this sign-in, and its worker is not running. Jobs that need it wait for that host.`],
  unread: ["idle", "Not known", () => "The hosts could not be read. Reload to try again."],
});
const HELD = Object.freeze(["connected", "refresh-uncertain", "reauth-required", "changed", "left-over"]);
const MAY_SIGN_IN = Object.freeze(["connected", "refresh-uncertain", "reauth-required", "changed", "disconnected"]);
const IN_USE = Object.freeze(["connected", "refresh-uncertain"]);

const allowed = (view) => view.role === "operator" && !view.readOnly;

/** What Connections says to do about a server that needs a sign-in, for who reads it, and its one button. */
export function mcpSignInFix(view, { host, server }) {
  if (view.role !== "operator") return { fix: `An operator signs in, under MCP servers or on ${host}.`, action: null };
  if (view.readOnly) return { fix: `This console is read-only: run pi-dispatch mcp login ${server} on ${host}.`, action: null };
  return { fix: "Sign in under MCP servers.", action: ui.btn({ href: hrefOf("connections-mcp"), label: "Open MCP servers" }) };
}
const names = (view, rows) => (rows === null ? "not known: the triggers were not read" : rows.length === 0 ? "no automation yet" : html`${rows.map((i, n) => html`${n ? ", " : null}<a href="${hrefOf("trigger", { index: i })}">${triggerNameAt(view, i, `trigger ${i + 1}`)}</a>`)}`);

function token(row, now) {
  if (!IN_USE.includes(row.state)) return null;
  const parts = [row.lifetimeMs === null ? "how long it lasts is not said" : `lasts ${ageText(row.lifetimeMs).replace(/ 0[mh]$/, "")}`];
  if (row.lastRefreshAt !== null) parts.push(html`renewed ${timeHtml(row.lastRefreshAt, now)}`);
  else if (row.signedInAt !== null) parts.push(html`signed in ${timeHtml(row.signedInAt, now)}`);
  return html`${parts.map((p, n) => html`${n ? ", " : null}${p}`)}`;
}

/** Why no button is drawn for a host, or null: its worker takes no requests here, or could take no sealed answer. */
function blocked(view, row) {
  if (deploymentUnread(view)) return "The deployment could not be read, so this page asks no host. Reload to try again.";
  const r = hostRowOf(view, row.host);
  if (r === null || r.hostRequests === undefined) return null;
  if (!(Number.isSafeInteger(r.hostRequests) && r.hostRequests >= 1)) return `${row.host}'s worker takes no requests from the console, so this is done on the host.`;
  return null;
}

const ON_TOP = 4;
/** What is wrong with a server that a sign-in here does not mend. */
const NEEDS_A_LOOK = Object.freeze(["other-host", "not-there", "unavailable", "older", "away"]);
const usedBySome = (row) => row.triggers === null || row.triggers.length > 0;
/**
 * What the top of the page says a person has to do, as `{ shown, more }` of `{ kind, row }` (issue #1717): the sign-ins that hold work up
 * first, then what a sign-in does not mend, one left over, and a sign-in nothing waits for. The one place that says which are drawn there: a
 * server whose box is not among them keeps it where it is in full, or it would have none.
 */
export function mcpNeedRows(signIns) {
  const servers = (signIns?.servers ?? []).flatMap((row) => (mcpNeedsSignIn(row) ? [{ kind: "sign-in", rank: usedBySome(row) ? 0 : 3, row }]
    : row.enabled !== false && usedBySome(row) && NEEDS_A_LOOK.includes(row.state) ? [{ kind: "look", rank: 1, row }] : []));
  const rows = [...servers, ...(signIns?.leftOver ?? []).map((row) => ({ kind: "left-over", rank: 2, row }))].sort((a, b) => a.rank - b.rank);
  return { shown: rows.slice(0, ON_TOP), more: Math.max(0, rows.length - ON_TOP) };
}
const boxOnTop = (view, row) => mcpNeedRows(view.data?.connections?.mcpSignIns).shown.some((need) => need.kind === "sign-in" && need.row.server === row.server);
/** Why a person signs in to this server on the machine and not here, in a sentence, or null where it goes from here (issue #1717). */
export function mcpRowBlocked(view, row) {
  if (view.role !== "operator") return null;
  if (view.readOnly) return `This console is read-only: run pi-dispatch mcp login ${row.server} on ${row.host}.`;
  return blocked(view, row) ?? (hostRowOf(view, row.host)?.sealKeyId === null ? `${row.host}'s worker publishes no key to seal your answers to.` : null);
}
/** The button that starts a sign-in, and the box the page's script follows it in: once on a page for each server. */
export const mcpSignInBox = (view, row, { label, kind }) => html`<div class="lgn-in" data-host-login-box data-login-op="mcp-login" data-host="${row.host}" data-connection="${row.server}">${ui.actForm({ action: "host-mcp-login", hidden: [["host", row.host], ["server", row.server]], label, kind, icon: "plug" })}<div class="lgn-in__live" data-host-login-live hidden aria-live="polite"></div></div>`;

function controls(view, row) {
  if (view.role !== "operator") return null;
  const login = MAY_SIGN_IN.includes(row.state) && row.enabled !== false;
  const logout = HELD.includes(row.state);
  if (!login && !logout) return null;
  const fold = ui.fallback([...(login ? [["pi-dispatch", "mcp", "login", row.server]] : []), ...(logout ? [["pi-dispatch", "mcp", "logout", row.server]] : [])], { host: `On ${row.host}.` });
  // A read-only console signs nobody in, and says how it is done on the host.
  if (view.readOnly) return fold;
  const why = blocked(view, row);
  if (why !== null) return html`<p class="wf-sys__l">${why}</p>${fold}`;
  const hidden = [["host", row.host], ["server", row.server]];
  const sealed = hostRowOf(view, row.host)?.sealKeyId !== null;
  // A server whose box the top of the page draws has a link to it here, since the script follows one box a server.
  const box = !login || !sealed ? null : boxOnTop(view, row) ? html`<a class="btn btn--sm btn--primary" href="#p-wmcc-need">${ui.icon("plug", { size: "sm" })}Sign in</a>`
    : mcpSignInBox(view, row, { label: IN_USE.includes(row.state) || row.state === "changed" ? "Sign in again" : "Sign in", kind: IN_USE.includes(row.state) ? ["sm"] : ["sm", "primary"] });
  const none = login && !sealed ? html`<p class="wf-sys__l">${row.host}'s worker publishes no key to seal your answers to, so no sign-in starts from here. Its log says host_seal_key_refused, or it is from before sealed values.</p>` : null;
  return html`<div class="msi__acts">${box}${logout ? ui.actForm({ action: "host-mcp-logout", hidden, label: "Sign out", kind: login ? ["sm", "ghost"] : ["sm"] }) : null}</div>${none}${fold}`;
}

function item(view, row, now) {
  const [tone, word, say] = MCP_STATE_WORDS[row.state];
  const tokenWords = token(row, now);
  const facts = [
    ["Kept on", html`<a href="${`/fleet/host?name=${encodeURIComponent(row.host)}`}">${row.host}</a>`],
    ...(tokenWords === null ? [] : [["Its token", tokenWords]]),
    ...(row.state === "left-over" ? [] : [["Given to jobs of", names(view, row.triggers)]]),
  ];
  return html`<li class="msi" data-mcp-server="${row.server}" data-slot-here><div class="msi__h"><b class="code">${row.server}</b><span class="muted">${row.where}</span>${ui.badge(tone, word)}</div><p class="msi__s">${say(row.host, row, now, allowed(view) && blocked(view, row) === null)}${row.enabled === false && row.state !== "left-over" ? " The server is off in mcp.json, so no job gets it." : null}</p><dl class="sa-facts">${facts.map(([k, v]) => html`<dt>${k}</dt><dd>${v}</dd>`)}</dl>${controls(view, row)}</li>`;
}

/** The list, or null where no server takes a sign-in and no host holds one. */
export function mcpSignInList(view, signIns) {
  const now = view.now ?? view.data?.now ?? 0;
  const rows = [...(signIns?.servers ?? []), ...(signIns?.leftOver ?? [])];
  return rows.length === 0 ? null : html`<ul class="msis">${rows.map((row) => item(view, row, now))}</ul>`;
}
