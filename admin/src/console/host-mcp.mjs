/**
 * A host's sign-in to an MCP server from the console, and its end (issue #1264, `REQ-MCP-HOST-SIGN-IN`,
 * `INT-HOST-REQUESTS`), done by the worker the server's `signIn` names. The person signs in; that host keeps the sign-in and
 * hands a job one short-lived token for the servers its trigger names. Nothing of it crosses Valkey but what is typed here,
 * sealed to the host's key.
 *
 *   host-mcp-login   start a sign-in there. The preview names the ONE site the person signs in at, which the host read from
 *                    the server just now; the confirm starts the session `host-auth.mjs` follows, with that site as the only
 *                    one its links may go to.
 *   host-mcp-logout  end it there: the host forgets it, then asks the vendor to take back the access where it can. The
 *                    answer says which of the two happened, since a vendor that did not is the person's to finish.
 *
 * Both are a person's alone (`action-policy.mjs`) and never a kept page's (`PAGE_UNASKABLE`): whoever signs in decides in
 * whose account the jobs then act.
 */
import { createHash } from "node:crypto";
import { MCP_SERVER_NAME_RE } from "@edgehero/pi-dispatch/mcp-config";
import { MCP_SIGN_IN_REDIRECT } from "@edgehero/pi-dispatch/mcp-sign-in-view";
import { authReasonWords, byOf } from "./host-auth.mjs";
import { plural } from "./confirm-view.mjs";

export const HOST_MCP_ACTION_NAMES = Object.freeze(["host-mcp-login", "host-mcp-logout"]);
const OP_OF = Object.freeze({ "host-mcp-login": "mcp-login", "host-mcp-logout": "mcp-logout" });
const WORKER_NAME_RE = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/;
const SESSION_RE = /^[a-f0-9]{32}$/;
const sha = (v) => createHash("sha256").update(JSON.stringify(v)).digest("hex");

/** What a refusal says, by its closed reason; a sign-in's and a host request's own words for the rest. */
export function mcpReasonWords(reason, { host = "the host", server = "this server", version = null } = {}) {
  const own = {
    "mcp-auth-server-unknown": `${host}'s own mcp.json has no ${server} with a \`signIn\`, so there is nothing to sign in to there. Nothing was asked.`,
    "mcp-auth-discovery-failed": `${server} did not say where to sign in. It may be down, or its address in mcp.json may be wrong. Nothing was started.`,
    "mcp-auth-address-refused": `${server} sent the sign-in to an address that is not a public https one, so nothing was sent there. Check its address in mcp.json.`,
    "auth-other-host": `${host}'s mcp.json gives ${server}'s sign-in to another host. Use that host's button, or make the files the same.`,
    "host-older-for-mcp": `${host}'s worker${version === null ? "" : ` (version ${version})`} is too old to sign in to an MCP server. Upgrade that host first. Nothing was asked.`,
    unavailable: `${host} could not read its sign-in to ${server} just now. Nothing was changed; pi-dispatch doctor on that host says why.`,
  };
  return own[reason] ?? authReasonWords(reason, { host, connection: server, version });
}

function requestOf(name, body) {
  const { host, server } = body;
  if (typeof host !== "string" || !WORKER_NAME_RE.test(host)) return { refusal: "host must be a worker name; nothing was changed", status: 400 };
  if (typeof server !== "string" || !MCP_SERVER_NAME_RE.test(server)) return { refusal: "server must be the name of an MCP server in mcp.json; nothing was changed", status: 400 };
  return { host, server, input: name === "host-mcp-login" ? { connection: server, step: "start" } : { connection: server } };
}

/** Whether a host holds a sign-in it uses, by the state its plan answered. */
const inUse = (state) => state === "connected" || state === "refresh-uncertain";

/** The preview's words for the host's plan: the title first. */
export function mcpPlanLines(name, { host, server, plan, keyId = null }) {
  if (name === "host-mcp-login") {
    const own = plan.client === "own";
    return [
      `Sign in to ${server} on ${host}`,
      `You sign in at ${plan.site}, for the server at ${plan.where}. No other site is linked, so stop if that is not the vendor you expect.`,
      ...(plan.tokenSite === plan.site ? [] : [`${host} gets its tokens from ${plan.tokenSite}.`]),
      `Jobs act in the account you sign in with. ${plan.scopes === null ? "mcp.json asks for no permission in particular, so the vendor decides what it gives." : plan.scopes === 0 ? "mcp.json asks for no permission." : `mcp.json asks for ${plural(plan.scopes, "permission")}, which the vendor shows you.`}`,
      `${host} keeps the sign-in in a private folder. A job gets only a token that ends by itself, and only where its automation names ${server}.`,
      ...(own ? [`This vendor wants an app you make there, with the return address ${MCP_SIGN_IN_REDIRECT}. Make it first: once you start, you have the time below to enter its client id and client secret.`] : []),
      `What you type is sealed to ${host}'s key${keyId ? ` ${keyId}` : ""} and opened only there.`,
      ...(inUse(plan.state) ? ["The sign-in in use goes on until this one is done, and stays if this one is not."] : []),
      ...(plan.revocable ? [] : ["This vendor has no way to take the access back from here: that is done in your account there."]),
      `It stops after ${plural(Math.round(plan.boundSec / 60), "minute")} if it has not finished. Cancel ends it sooner.`,
    ];
  }
  const ended = plan.state === "reauth-required";
  return [
    `Sign out of ${server} on ${host}`,
    ended ? `${host} forgets what it still keeps of a sign-in that has already ended.` : `${host} forgets the sign-in${plan.revocable === true ? `, then asks the vendor to take the access back.` : ". This vendor has no way to take the access back from here: do that in your account there."}`,
    // One left over is used by no job, whatever another server of that name does; one that ended stops its jobs already.
    plan.state === "left-over" ? `No job uses it: mcp.json no longer gives ${server} to ${host}.` : `Jobs that use ${server}${ended ? " already" : ""} stop before they start, and cost nothing, until someone signs in again.`,
    ...(ended || plan.state === "left-over" ? [] : ["A job that runs now keeps its token until that ends."]),
  ];
}

/** What a sign-out leaves, said after it: `says`, or `todo` where the person has something left to do. Null where nothing was held. */
export function mcpSignedOut(revoked) {
  if (revoked === true) return { says: "The vendor took the access back, so nothing is left to do." };
  if (revoked === null) return { says: "There was no access left to take back, so nothing is left to do." };
  return { todo: "Your turn: remove pi-dispatch in your account at the vendor, which did not confirm that it took the access back." };
}

export const HOST_MCP_ACTIONS = HOST_MCP_ACTION_NAMES.map((name) => ({
  name, kind: name, paid: false, bulk: false, needs: ["hostRequests", "hostAuth"],
  async preview(body, ctx) {
    const req = requestOf(name, body);
    if (req.refusal) return req;
    const op = OP_OF[name];
    const got = await ctx.a.hostRequests.askHost({ host: req.host, op, phase: "plan", input: req.input, by: byOf(ctx.session) });
    const words = (reason) => mcpReasonWords(reason, { host: req.host, server: req.server, version: got?.version ?? null });
    if (got?.state === "unchanged") return { unchanged: got.reason === "ready" ? `${req.host} is not signed in to ${req.server}, so there is nothing to end.` : words(got.reason) };
    if (got?.state !== "planned" || !got.plan || !got.digest || got.transport === "child") return { refusal: words(got?.reason ?? "unavailable"), status: got?.reason === "host-did-not-answer" ? 504 : 409 };
    if (got.plan.connection !== req.server) return { refusal: "The server the host planned is not the one asked for. Nothing was changed.", status: 409 };
    const login = name === "host-mcp-login";
    const keyId = login && typeof got.sealKeyId === "string" ? got.sealKeyId : null;
    const changed = keyId ? ctx.a.hostAuth.pinLine(req.host, keyId) : null;
    if (keyId) ctx.a.hostAuth.pin(req.host, keyId);
    return {
      target: `${req.host}/${req.server}`,
      // The site is kept with the ticket: the session's links are held to what this preview said, never to its record.
      payload: { host: req.host, server: req.server, op, input: req.input, digest: got.digest, ...(login ? { site: got.plan.site } : {}), ...(keyId ? { keyId } : {}) },
      beforeDigest: got.digest,
      afterDigest: sha({ host: req.host, op, input: req.input }),
      summary: [...mcpPlanLines(name, { host: req.host, server: req.server, plan: got.plan, keyId }), ...(changed ? [changed] : [])],
      danger: changed !== null,
    };
  },
  async apply(entry, ctx) {
    const p = entry.payload;
    const got = await ctx.a.hostRequests.askHost({ host: p.host, op: p.op, phase: "apply", input: p.input, expected: p.digest, by: byOf(ctx.session) });
    const words = (reason) => mcpReasonWords(reason, { host: p.host, server: p.server, version: got?.version ?? null });
    if (got?.state === "applied" && name === "host-mcp-login") {
      const session = got.plan?.session;
      if (typeof session !== "string" || !SESSION_RE.test(session)) return { invalid: `${p.host} started the sign-in but did not name it, so this page cannot follow it. It ends by itself in 5 minutes.`, partial: true };
      ctx.a.hostAuth.started({ person: ctx.session?.name, host: p.host, connection: p.server, session, keyId: p.keyId ?? got.sealKeyId ?? null, op: p.op, site: p.site });
      const repinned = ctx.a.hostAuth.confirmPin(p.host, p.keyId ?? null);
      return { ok: true, state: "applied", host: p.host, connection: p.server, loginOp: p.op, loginSession: session, ...(repinned ? { auditNote: repinned } : {}) };
    }
    if (got?.state === "applied") return { ok: true, state: "applied", host: p.host, connection: p.server, ...mcpSignedOut(got.plan?.revoked) };
    if (got?.state === "unchanged") return { ok: true, state: "unchanged", host: p.host, connection: p.server };
    if (got?.state === "unknown" || got?.state === "partial") return { invalid: got.reason === "host-did-not-answer" ? `${p.host}'s worker did not answer in time, so whether it acted is not known. Look again on this page.` : words(got.reason), partial: true };
    return { invalid: words(got?.reason ?? "unavailable") };
  },
}));

export const HOST_MCP_WRITE_RULES = Object.freeze({
  "host-mcp-login": { fields: ["host", "server"], danger: false, undo: () => "Sign out of the server on that host.", inverse: () => null, confirmLabel: () => "Start the sign-in", done: (out) => `Started the sign-in to ${out.payload.server} on ${out.payload.host}; go on in its box on this page` },
  "host-mcp-logout": { fields: ["host", "server"], danger: true, undo: () => "Signing out cannot be taken back; signing in again is a new sign-in.", inverse: () => null, confirmLabel: () => "Sign out", done: (out) => `Signed out of ${out.payload.server} on ${out.payload.host}` },
});
