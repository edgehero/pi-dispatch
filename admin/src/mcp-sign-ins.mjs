/**
 * The sign-ins behind the MCP servers of mcp.json, as a page shows them (issue #1264, `REQ-MCP-HOST-SIGN-IN`): the console
 * host's own file says which servers need one and which host keeps it, each host's registry row what it holds. Names, closed
 * words and instants only, since a host publishes nothing else.
 *
 * The two can disagree, and each way is a state of its own, since "Not signed in" would send a person to a button that
 * cannot help: the host is not running (`away`), it is from before this (`older`), its own mcp.json gives it no such
 * server (`not-there`) or gives it to another host (`other-host`), or the hosts could not be read (`unread`).
 */
import { MCP_SIGN_IN_STATES } from "@edgehero/pi-dispatch/mcp-sign-in-view";

/** The states a page draws: a host's own, and the four ways its row does not answer for a server. */
export const MCP_SHOWN_STATES = Object.freeze([...MCP_SIGN_IN_STATES, "away", "older", "not-there", "unread"]);
/** The states in which the server's jobs stop or wait until a person signs in. */
export const MCP_NEEDS_SIGN_IN = Object.freeze(["disconnected", "reauth-required", "changed"]);

const facts = (row) => ({ issuer: row?.issuer ?? null, signedInAt: row?.signedInAt ?? null, lastRefreshAt: row?.lastRefreshAt ?? null, expiresAt: row?.expiresAt ?? null, lifetimeMs: row?.lifetimeMs ?? null, renewable: row?.renewable ?? null, revocable: row?.revocable ?? null });

/**
 * `{ servers, leftOver }`: each server of `servers` (`readOverlayMcpView`) that takes a sign-in, with its host's answer and
 * the positions of the triggers that name it (null where the triggers were not read), and each sign-in a host still holds
 * for a server nothing gives it. `hosts` are the registry rows, null where they were not read.
 */
export function mcpSignInsOf({ servers = [], hosts = null, hostsInPart = false, triggers = null } = {}) {
  const rows = (host) => (Array.isArray(hosts) ? hosts.find((h) => h?.name === host) ?? null : null);
  const usedBy = (name) => (Array.isArray(triggers) ? triggers.filter((t) => Array.isArray(t?.mcp) && t.mcp.includes(name) && Number.isInteger(t.index)).map((t) => t.index) : null);
  const wanted = (Array.isArray(servers) ? servers : []).filter((s) => typeof s?.signIn?.host === "string");
  const out = wanted.map((server) => {
    const { host } = server.signIn;
    const row = rows(host);
    const held = Array.isArray(row?.mcpSignIns) ? row.mcpSignIns.find((s) => s.server === server.name && s.state !== "left-over") ?? null : null;
    const state = !Array.isArray(hosts) || (row === null && hostsInPart) ? "unread" : row === null ? "away" : !Array.isArray(row.mcpSignIns) ? "older" : held === null ? "not-there" : held.state;
    return { server: server.name, where: server.where, enabled: server.enabled === true, host, scopes: server.signIn.scopes ?? null, state, triggers: usedBy(server.name), ...facts(held) };
  });
  const leftOver = (Array.isArray(hosts) ? hosts : []).flatMap((h) => (Array.isArray(h?.mcpSignIns) ? h.mcpSignIns : []).filter((s) => s.state === "left-over").map((s) => ({ server: s.server, where: s.where, host: h.name, state: "left-over", triggers: [], scopes: null, enabled: false, ...facts(s) })));
  return { servers: out, leftOver };
}

/** The sign-ins as one snapshot tells them. A registry read that failed leaves every state unread, never the last one seen. */
export function mcpSignInsIn(snapshot, triggers = null) {
  const queue = snapshot?.queue ?? null;
  const part = queue?.registryReadInPart === true;
  return mcpSignInsOf({ servers: snapshot?.overlayMcp?.servers ?? [], hosts: !snapshot || (queue?.fleetDegraded && !part) ? null : snapshot.hostBudgets ?? null, hostsInPart: part, triggers });
}

/** Whether a server an automation names stops its jobs until a person signs in: what its row and its closed line warn of. */
export const mcpNeedsSignIn = (row) => row?.enabled !== false && MCP_NEEDS_SIGN_IN.includes(row?.state);

/** What a server's sign-in means for an automation's jobs, in one phrase for its "Its jobs get" row, or null for none; `on` is whether it names the server. */
export function mcpTokenWords(row, on = true) {
  if (!row) return null;
  if (row.state === "connected" || row.state === "refresh-uncertain") return `a short-lived token for ${row.where} only, from the sign-in on ${row.host}`;
  if (MCP_NEEDS_SIGN_IN.includes(row.state)) return on ? `needs a sign-in on ${row.host} first: its jobs stop before they start` : `would need a sign-in on ${row.host} first`;
  return `takes a sign-in on ${row.host}, whose state is not known here`;
}

/** A model's copy: the server and its state, never a host's instants or who signs people in. */
export function mcpSignInsForAgent(view) {
  const states = (rows) => (Array.isArray(rows) ? rows : []).filter((r) => MCP_SHOWN_STATES.includes(r?.state)).slice(0, 64);
  return new Map(states(view?.servers).map((r) => [r.server, r.state]));
}
