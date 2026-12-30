/**
 * The browser sign-in's routes (issue #1193), over `setup-login.mjs`'s sessions: an operator's alone
 * (never the fleet chat's role, never an agent's), refused on a read-only console like every write, and audited as a
 * `write` of kind `subscription-login` naming the connection, never a link, a code or an answer.
 *
 *   POST /api/setup/login          { connection }, or { provider, another?, terms? } from Set up (issue #1762)   -> { id, connection }
 *   GET  /api/setup/login?id=                        -> { state, frames, ask }, or ?provider= for the person's own that still runs (issue #1762)
 *   POST /api/setup/login/answer   { id, text }     -> { ok }
 *   POST /api/setup/login/cancel   { id }           -> { ok }
 */
import { auditedWrite } from "../audited-write.mjs";

const NOT_HERE = "Signing in from the browser needs host setup on this console (pi-dispatch service install --console --host-setup).";
const logins = (ctx) => ctx.deps.setupLogins ?? null;
const answer = (ctx, out) => (out.refusal ? ctx.json(out.status ?? 400, { error: out.refusal }) : ctx.json(200, out));

export async function postSetupLogin(ctx) {
  const l = logins(ctx);
  if (l === null) return ctx.json(409, { error: NOT_HERE });
  const connection = typeof ctx.body?.connection === "string" ? ctx.body.connection : null;
  const provider = typeof ctx.body?.provider === "string" ? ctx.body.provider : null;
  const target = (connection ?? provider ?? "unknown").slice(0, 64);
  // #1226's read: audit first, then start: the sign-in writes the auth store (signing in again logs the connection out
  // until it finishes), so a sign-in that cannot be audited does not start, as every console write (`auditedWrite`).
  const out = auditedWrite({ audit: ctx.deps.audit, actor: ctx.actor(), kind: "subscription-login", target, failure: (r) => r?.refusal ?? null, refusal: (s) => ({ refusal: s, status: 503 }) }, () => l.start({ person: ctx.session.name, ...(provider === null ? { connection } : { provider, another: ctx.body.another === true, terms: ctx.body.terms === true }) }));
  return answer(ctx, out);
}

export async function getSetupLogin(ctx) {
  const l = logins(ctx);
  if (l === null) return ctx.json(409, { error: NOT_HERE });
  return answer(ctx, l.read({ person: ctx.session.name, id: ctx.searchParams.get("id") ?? l.mine({ person: ctx.session.name, provider: ctx.searchParams.get("provider") }) }));
}

export async function postSetupLoginAnswer(ctx) {
  const l = logins(ctx);
  if (l === null) return ctx.json(409, { error: NOT_HERE });
  return answer(ctx, l.answer({ person: ctx.session.name, id: ctx.body?.id, text: ctx.body?.text }));
}

export async function postSetupLoginCancel(ctx) {
  const l = logins(ctx);
  if (l === null) return ctx.json(409, { error: NOT_HERE });
  const out = l.cancel({ person: ctx.session.name, id: ctx.body?.id });
  if (!out.refusal) ctx.record({ actor: ctx.actor(), action: "write", kind: "subscription-login-cancel", target: "subscription-login", outcome: "ok" });
  return answer(ctx, out);
}

export const SETUP_LOGIN_ROUTES = Object.freeze([
  { method: "POST", path: "/api/setup/login", auth: "operator", write: true, handler: postSetupLogin },
  { method: "GET", path: "/api/setup/login", auth: "operator", write: false, handler: getSetupLogin },
  { method: "POST", path: "/api/setup/login/answer", auth: "operator", write: true, handler: postSetupLoginAnswer },
  { method: "POST", path: "/api/setup/login/cancel", auth: "operator", write: true, handler: postSetupLoginCancel },
]);
