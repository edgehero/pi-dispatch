/**
 * Settings > Connections > MCP servers (issues #1264 and #1717, the WorkMcpSignInCalm card): which one needs a person, and which jobs get
 * which? The sign-in that is needed is given here (`mcp-sign-ins.mjs`); every other one, and each server in full, is behind a line. A server's
 * box is drawn once on the page, since the script follows its sign-in by its machine and name.
 */
import { MCP_SIGN_IN_PORT } from "@edgehero/pi-dispatch/mcp-sign-in-view";
import { hrefOf } from "../addresses.mjs";
import { html } from "../html.mjs";
import * as ui from "../kit.mjs";
import { wfCard } from "./automation-page.mjs";
import { canAct, deploymentUnread, hostsUnread, plural, timeHtml, triggerNameAt } from "./common.mjs";
import { connectionsMcp } from "./connections.mjs";
import { hostHref, list, moreLink, note, tableOf } from "./fleet-parts.mjs";
import { namesServer, ownMcpServer, usersAt } from "./integrations.mjs";
import { says } from "./machine-parts.mjs";
import { mcpNeedRows, mcpRowBlocked, mcpSignInBox } from "./mcp-sign-ins.mjs";

export const MCP_WORDS = Object.freeze({
  unread: "Which servers there are could not be read. Reload to try again.",
  agentPart: "Which automations use a server, who is signed in and what the worker refused are not shown to an agent.",
  none: "No MCP server yet. An automation gets one only when it names it.",
  hosts: "The machines could not be read, so which sign-ins work is not known.",
});

const signInsOf = (view) => { const got = view.data?.connections?.mcpSignIns ?? null; return { servers: list(got?.servers), leftOver: list(got?.leftOver) }; };
const isUsed = (row) => row.triggers === null || row.triggers.length > 0;
const namesOf = (view, rows) => list(rows).map((i) => triggerNameAt(view, i, `trigger ${i + 1}`));
const HELD = Object.freeze(["connected", "refresh-uncertain"]);

/** What it stops, in the names of the automations. */
function stopped(view, row, until) {
  if (row.triggers === null) return " Which automations use it is not known.";
  const names = namesOf(view, row.triggers);
  if (names.length === 0) return " No automation uses it.";
  if (names.length > 2) return ` ${plural(names.length, "automation")} wait until ${until}, at no cost.`;
  return ` ${names.join(" and ")} ${names.length === 1 ? "does" : "do"} not start until ${until}, and that costs nothing.`;
}
/** What is wrong with a server that a sign-in here does not mend: its words and what to open. */
const OTHER = Object.freeze({
  "other-host": (h) => [`${h}'s own mcp.json gives this sign-in to another machine.`, "The files differ"],
  "not-there": (h) => [`${h}'s own mcp.json has no sign-in for it.`, "The files differ"],
  unavailable: (h) => [`${h} could not read its sign-ins. Run pi-dispatch doctor there.`, "Not readable"],
  older: (h) => [`${h} runs a version that can't sign in to a server. Upgrade it first.`, "Upgrade first"],
  away: (h) => [`${h} keeps the sign-in and is not running. Jobs that need it wait.`, "Its machine is off"],
});

/** `p-wmcc-need`: each server that waits for a person, the ones that hold work up first. Nothing where all is well. */
export function mcpNeeds(view) {
  // An agent's copy names no server that waits, so there is no line to draw: the card below says that it is left out.
  if ((view.data?.connections ?? null) === null || view.role === "agent") return html``;
  const signIns = signInsOf(view), { shown, more } = mcpNeedRows(signIns);
  // Some machines may have answered and others not: what is known of the first still waits for a person.
  const unread = signIns.servers.some((r) => r.state === "unread") ? says("attention", ui.mark("fix"), MCP_WORDS.hosts) : null;
  const act = canAct(view) && !deploymentUnread(view), until = view.role === "operator" ? "you sign in" : "an operator signs in";
  const line = ({ kind, row }) => {
    if (kind === "sign-in") {
      const say = { "reauth-required": "Its sign-in ended.", changed: "Its address or permissions changed since the sign-in.", disconnected: "Nobody is signed in yet." }[row.state];
      const why = mcpRowBlocked(view, row);
      return { mark: isUsed(row) ? ui.mark("fix") : "clock", small: html`${say}${stopped(view, row, until)}${why === null ? null : ` ${why}`}`, button: act && why === null ? mcpSignInBox(view, row, { label: "Sign in", kind: ["sm"] }) : null };
    }
    if (kind === "left-over") return { mark: "info", small: `mcp.json no longer names it, and ${row.host} still holds a sign-in. No job uses it.`, button: act ? ui.btn({ kind: "ghost", label: "Sign out", ariaLabel: `Sign out of ${row.server} on ${row.host}`, href: "#p-wmcc-each" }) : null };
    const [say, head] = OTHER[row.state](row.host);
    return { mark: ui.mark("fix"), small: `${head}. ${say}`, button: ui.btn({ kind: "ghost", label: "Open its machine", ariaLabel: `Open ${row.host}, for ${row.server}`, href: hostHref(row.host) }) };
  };
  if (shown.length === 0 && unread === null) return html``;
  const rows = shown.map((need) => ({ title: need.row.server, href: "#p-wmcc-each", ...line(need) }));
  return wfCard({ title: unread !== null || shown.some(({ kind }) => kind === "sign-in") ? "Needs a sign-in" : "Needs a look", body: html`${unread}${rows.length === 0 ? null : ui.lineList(rows, { say: true })}${moreLink(more, "#p-wmcc-each")}` });
}

/** How a server stands: a tone for its automations, a word and one fact. */
function stands(view, server, row) {
  if (server.refused) return ["bad", "refused", server.problem ?? "the worker does not take it"];
  if (!server.enabled) return ["k", "off", "in mcp.json, so no job gets it"];
  if (!row) return ["k", "needs no sign-in", server.refs.length > 0 ? html`its jobs bring ${server.refs.join(" and ")}` : server.transport === "http" ? "no secret is named" : "it runs in the job"];
  const now = view.now ?? 0, at = row.lastRefreshAt ?? row.signedInAt, when = at === null ? null : html`, ${row.lastRefreshAt === null ? "signed in" : "renewed"} ${timeHtml(at, now)}`;
  const uses = row.triggers === null || row.triggers.length > 0;
  switch (row.state) {
    case "connected": return ["k", "works", html`signed in on ${row.host}${when}`];
    case "refresh-uncertain": return ["k", "works for now", `the last renewal on ${row.host} was not confirmed`];
    case "reauth-required": case "changed": return ["bad", uses ? "stopped" : "sign in again", `kept on ${row.host}`];
    case "disconnected": return [uses ? "bad" : "k", "not signed in", `${row.host} will keep it`];
    case "away": return ["k", "not known", `${row.host} is not running`];
    case "older": return ["bad", "upgrade first", `${row.host} is too old`];
    case "unread": return ["k", "not known", "the machines could not be read"];
    default: return ["bad", row.state === "unavailable" ? "not readable" : "the files differ", `on ${row.host}`];
  }
}

const ROWS = 5, NAMES = 2;
/** For an agent: the servers by name, and whether each is on. Its copy holds nothing of who uses one, of a sign-in or of what was refused, and none of that is said to be none. */
function agentServers(title, mcp, all = false) {
  const servers = list(mcp.servers).filter((s) => typeof s?.name === "string");
  return wfCard({ title, end: all ? null : html`<a class="link" href="#p-wmcc-each">Each in full</a>`, body: html`${servers.length === 0 ? null : ui.lineList(servers.slice(0, all ? servers.length : ROWS).map((s) => ({ mark: "chain", title: s.name, small: s.enabled === false ? "off in mcp.json, so no job gets it" : "on", href: all ? null : "#p-wmcc-each" })), { say: true })}${all ? null : moreLink(servers.length - ROWS, "#p-wmcc-each")}${note(MCP_WORDS.agentPart)}` });
}
/** `p-wmcc-all`: each server, the automations it goes to and how it stands; red is stopped. */
export function mcpWhich(view) {
  const title = "Which jobs get which server", mcp = view.data?.connections?.mcp ?? null;
  if ((view.data?.connections ?? null) === null) return wfCard({ title, body: says("attention", ui.mark("fix"), MCP_WORDS.unread) });
  if (mcp === null || mcp.unreadable) return wfCard({ title, body: says("attention", ui.mark("fix"), MCP_WORDS.unread) });
  if (view.role === "agent") return agentServers(title, mcp);
  const signed = new Map(signInsOf(view).servers.map((r) => [r.server, r]));
  const servers = [
    ...list(mcp.servers).map((s) => ({ name: s.name, where: s.where, transport: s.transport, enabled: s.enabled !== false, refs: list(s.refs) })),
    ...list(mcp.refused).map((name) => ({ name, where: "not taken from mcp.json", refused: true, problem: list(mcp.problems).find((p) => p.name === name)?.problem ?? null })),
  ];
  const end = html`<a class="link" href="#p-wmcc-each">Each in full</a>`;
  if (servers.length === 0) return wfCard({ title, end, body: note(MCP_WORDS.none) });
  const rows = servers.map((server) => {
    const row = signed.get(server.name) ?? null, at = usersAt(view, [server.name]), users = at === null ? null : namesOf(view, at);
    const [tone, state, fact] = stands(view, server, row);
    return { server, users, tone, state, fact, rank: users?.length === 0 ? 2 : tone === "bad" ? 0 : 1 };
  });
  const shown = rows.length > ROWS ? [...rows].sort((a, b) => a.rank - b.rank).slice(0, ROWS) : rows;
  const pill = (tone, name, small = null) => html`<span class="${tone === "s" ? "fm-n" : `fm-n fm-n--${tone}`}"><b>${name}</b>${small === null ? null : html`<small>${small}</small>`}</span>`;
  return wfCard({
    title, end,
    body: html`<ul class="msv">${shown.map(({ server, users, tone, state, fact }) => html`<li><a href="#p-wmcc-each">${pill("s", server.name, server.where)}<span class="msv-u">${users === null ? html`<small>who uses it is not known</small>` : users.length === 0 ? html`<small>no automation yet</small>` : html`${users.slice(0, NAMES).map((name) => pill(tone, name))}${users.length > NAMES ? html`<small>and ${users.length - NAMES} more</small>` : null}`}</span><span class="msv-t"><b>${state}</b><small>${fact}</small></span></a></li>`)}</ul>${moreLink(rows.length - shown.length, "#p-wmcc-each")}`,
  });
}

const STEPS = Object.freeze([["steer", "You sign in", "at the vendor, in your browser"], ["fleet", "One machine keeps it", "and renews it by itself"], ["play", "A job gets a token", "for that server only, and it ends"]]);
/** `p-wmcc-how`: where a sign-in is kept, and what a job gets of it. */
export function mcpHow(view) { return wfCard({ title: "Who holds the sign-in", sub: "it never enters a job", body: html`<ol class="mst">${STEPS.map(([glyph, head, small], i) => html`<li><i>${ui.icon(glyph)}</i><b>${i === 0 && view.role !== "operator" ? "An operator signs in" : head}</b><small>${small}</small></li>`)}</ol>` }); }

const THEN = Object.freeze([["ok", "done", "Signed in", "it starts, with a fresh token"], ["to", "clock", "Its machine is off", "it waits for that machine"], ["no", "cancel", "Not signed in", "it stops, for $0.00"], ["no", "cancel", "The address changed", "it stops. The old token never goes there"]]);
/** `p-wmcc-then`: the four cases a person meets. */
export function mcpThen() {
  return wfCard({ title: "Before a job starts", end: html`<a class="link" href="#p-wmcc-stops">All 6</a>`, body: html`<ul class="ck">${THEN.map(([tone, glyph, head, small]) => html`<li${tone === "ok" ? null : html` class="ck--${tone}"`}><i>${ui.icon(glyph, { size: "sm" })}</i><span><b>${head}</b><small>${small}</small></span></li>`)}</ul>` });
}

/** `p-wmcc-stops`: all of them, with what a person does. */
export function mcpStops() {
  return wfCard({ title: "Before a job starts", body: tableOf("Before a job starts", ["What pi-dispatch finds", "What happens", "What you do"], [
  ["Signed in", "The job starts with a fresh token", "Nothing"],
  ["Another machine keeps it", "The job waits for that machine", "Nothing, or start that machine"],
  ["Not signed in, or the vendor ended it", "Stops, $0.00", "Sign in"],
  ["The server's address or permissions changed", "Stops, $0.00. The old token never goes to a new address", "Sign in again"],
  ["The vendor does not answer", "Tried again, while the token it has still works", "Nothing"],
  ["The job would run in OpenShell", "Stops, $0.00", "Run it on a machine with Docker or Podman"],
], { stack: true }) });
}

/** `p-wmcc-rest`: signing out, signing in as someone else, an app of one's own, and an automation's own servers. */
export function mcpRest(view) {
  const { servers, leftOver } = signInsOf(view), held = [...servers.filter((r) => HELD.includes(r.state)), ...leftOver].map((r) => r.server), again = servers.filter((r) => HELD.includes(r.state) && r.enabled !== false).map((r) => r.server);
  // A sign-in that a machine keeps is known only where that machine and the servers were read: with one of them unread, nobody signed in is a guess.
  const mcp = view.data?.connections?.mcp ?? null, snapshot = view.data?.snapshot ?? null;
  const unsaid = mcp === null || Boolean(mcp.unreadable) || hostsUnread(snapshot) || snapshot?.queue?.registryReadInPart === true || servers.some((r) => ["unread", "away", "unavailable"].includes(r.state));
  const nobody = unsaid ? "who is signed in could not be read whole" : "nobody is signed in", users = namesServer(view);
  const some = (names) => (names.length > 2 ? plural(names.length, "server") : names.join(" and "));
  const first = servers.concat(list(view.data?.connections?.mcp?.servers).map((s) => ({ triggers: usersAt(view, [s.name]) }))).flatMap((r) => list(r.triggers))[0] ?? users?.[0] ?? null;
  return wfCard({ title: ui.REST_TITLE, body: ui.ways([
    view.role !== "operator" ? null : { icon: "cancel", title: "Sign out", small: held.length === 0 ? nobody : some(held), href: held.length === 0 ? null : "#p-wmcc-each" },
    view.role !== "operator" ? null : { icon: "rerun", title: "Sign in again", small: again.length === 0 ? (held.length === 0 || unsaid ? nobody : "none that is signed in is on")  : `${some(again)}, as someone else`, href: again.length === 0 ? null : "#p-wmcc-each" },
    { icon: "key", title: "An app of your own", small: "HubSpot and Google ask for it", href: "#p-wmcc-own" },
    { icon: "bolt", title: "What its jobs get", small: view.role === "agent" ? "not in an agent's read" : first === null ? (users === null ? "which automations use one could not be read" : "no automation names a server") : namesOf(view, [first])[0], href: first === null ? hrefOf("triggers") : `${hrefOf("trigger", { index: first })}` },
  ]) });
}

/** `p-wmcc-own`: a vendor that registers nobody. The sign-in asks for both; this says what to make there first. */
export function mcpOwnApp() {
  return wfCard({
  title: "When the vendor wants an app of yours", sub: "HubSpot, Google",
  body: html`<p class="wf-say">HubSpot and Google register nobody by themselves. Make an app there once, with this return address:</p><p><span class="code">${`http://127.0.0.1:${MCP_SIGN_IN_PORT}/callback`}</span></p><p class="wf-say">The sign-in then asks for its client id, and after it the client secret, each sealed to the machine's key. A single - if the app has no secret.</p>${note("Asked once. The next sign-in uses the same app.")}`,
});
}

/** `p-wmcc-each`: every server with all that is known of it, and its buttons. An agent reads their names and which are on, as in the card on top. */
export function mcpEach(view) {
  const mcp = view.data?.connections?.mcp ?? null;
  if (view.role !== "agent") return connectionsMcp(view);
  return mcp === null || mcp.unreadable ? wfCard({ title: "MCP servers", body: says("attention", ui.mark("fix"), MCP_WORDS.unread) }) : agentServers("MCP servers", mcp, true);
}
/** `p-wmcc-add`: a server of one's own, and the ones a person added here. */
export function mcpAdd(view) { return ownMcpServer(view); }
/** The head's button, for who may add one. */
export function mcpHeadEnd(view) { return (canAct(view) && !deploymentUnread(view) ? html`<div class="wf-head__end"><a class="btn" href="#p-wmcc-add">${ui.icon("plus", { size: "sm" })}Add an MCP server</a></div>` : null); }
