/**
 * A person's changes to the logins (issue #1605, REQ-WORK-LOGINS, REQ-OPERATOR-CONSOLE-ACTIONS):
 *
 *   host-auth-add, -edit, -default, -next, -credit, -credit-stop, -credit-count, -remove   a machine's own logins, asked of its worker, which writes its own
 *                      connections file (`INT-HOST-REQUESTS`). The plan and the apply are that worker's; the words are
 *                      login-words.mjs', the same as `pi-dispatch auth` prints there.
 *   login-choose       which login a project or an automation runs on, in the deployment's own files (login-plans.mjs)
 *
 * Each decides who pays, so each is a person's, previewed and confirmed, audited by the machine and the login's id: never by a name
 * or a plan a person typed. No tool, agent, chat card or kept page asks one.
 */
import { createHash } from "node:crypto";
import { loginInputOf } from "@edgehero/pi-dispatch/login-contract";
import { loginPlanLines, loginReasonWords } from "@edgehero/pi-dispatch/login-words";
import { loginChoiceOf, planProjectLogin, planTriggerLogin } from "../login-plans.mjs";
import { listed } from "../egress-plans.mjs";
import { byOf } from "./host-auth.mjs";
import { hostReasonWords } from "./host-actions.mjs";

export const HOST_LOGIN_ACTION_NAMES = Object.freeze(["host-auth-add", "host-auth-edit", "host-auth-default", "host-auth-next", "host-auth-credit", "host-auth-credit-stop", "host-auth-credit-count", "host-auth-remove"]);
export const LOGIN_CHOOSE_ACTION = "login-choose";
export const LOGIN_ACTION_NAMES = Object.freeze([...HOST_LOGIN_ACTION_NAMES, LOGIN_CHOOSE_ACTION]);
const FIELDS = Object.freeze({
  "host-auth-add": Object.freeze(["host", "connection", "provider", "name", "plan", "client", "terms"]),
  "host-auth-edit": Object.freeze(["host", "connection", "name", "plan"]),
  "host-auth-default": Object.freeze(["host", "connection"]),
  "host-auth-next": Object.freeze(["host", "provider", "logins", "terms"]),
  "host-auth-credit": Object.freeze(["host", "connection", "usd", "renews", "nextBilling", "usedBy", "spent", "key", "confirmed"]),
  "host-auth-credit-stop": Object.freeze(["host", "connection"]),
  "host-auth-credit-count": Object.freeze(["host", "connection", "spent"]),
  "host-auth-remove": Object.freeze(["host", "connection"]),
});
const WORKER_NAME_RE = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/;
const PROJECT_RE = /^[a-z0-9][a-z0-9-]{0,31}$/;
const DIGEST_RE = /^[a-f0-9]{64}$/;
const NOTHING = "Nothing was changed.";
const bad = (refusal) => ({ refusal: `${refusal} ${NOTHING}`, status: 400 });
const sha = (v) => createHash("sha256").update(JSON.stringify(v)).digest("hex");

/** A form's body as the host's input: an empty text is left out of a new login and takes away one that is there. */
function inputOf(name, body) {
  const op = name.slice("host-".length);
  const { host: _host, ...asked } = Object.fromEntries(FIELDS[name].map((field) => [field, body[field]]).filter(([, value]) => value !== undefined));
  for (const field of ["name", "plan", "client"]) if (asked[field] === "") { if (op === "auth-edit") asked[field] = null; else delete asked[field]; }
  // A tick is a person's word, so only a tick is one.
  if (asked.terms === "true" || asked.terms === "on") asked.terms = true;
  if (asked.terms === "" || asked.terms === false) delete asked.terms;
  if (op === "auth-credit") {
    for (const field of ["usedBy", "spent", "key"]) if (asked[field] === "") delete asked[field];
    if (asked.confirmed === "true" || asked.confirmed === "on") asked.confirmed = true;
    if (asked.confirmed === "" || asked.confirmed === false) delete asked.confirmed;
  }
  if (typeof asked.logins === "string") asked.logins = asked.logins.split(/[\s,]+/).filter(Boolean);
  return { op, input: loginInputOf(op, asked) };
}

const words = (got, { host, input, op }) => loginReasonWords(got?.reason, { host, connection: input.connection ?? null, plan: got?.plan ?? null })
  ?? (got?.reason === "plan-stale" ? `The connections file on ${host} changed meanwhile. ${NOTHING} Preview it again.`
    : got?.reason === "invalid-value" ? `A name is 1 to 60 characters on one line, a plan 1 to 40, and a list holds 2 to 16 different logins. ${NOTHING}`
      : got?.reason === "auth-unconfigured" ? `${host} has no connections file: set PI_AUTH_CONNECTIONS_FILE there first. ${NOTHING}`
        : got?.reason === "setup-lock-stale" ? `The lock beside the connections file on ${host} is held by a process that is gone. Remove the file .pi-dispatch-setup.lock from that file's folder there, then try again. ${NOTHING}`
        : got?.reason === "unsupported" ? `${host}'s worker${got.version ? ` (version ${got.version})` : ""} is from before logins could be changed from here. Upgrade that machine first. ${NOTHING}`
          : hostReasonWords(got?.reason ?? "unavailable", { host, version: got?.version ?? null, op }));

const hostActions = HOST_LOGIN_ACTION_NAMES.map((name) => ({
  name, kind: name, paid: false, bulk: false, needs: ["hostRequests"],
  async preview(body, ctx) {
    const { host } = body;
    if (typeof host !== "string" || !WORKER_NAME_RE.test(host)) return bad("host must be a worker's name.");
    const { op, input } = inputOf(name, body);
    if (input === null) return bad("This is not a change the machine takes: look at the login's id, its provider and each text.");
    const got = await ctx.a.hostRequests.askHost({ host, op, phase: "plan", input, by: byOf(ctx.session) });
    if (got?.state === "unchanged") return { unchanged: `It is so already on ${host}; nothing was changed` };
    if (got?.state !== "planned" || !got.plan || !got.digest || got.transport === "child") return { refusal: words(got, { host, input, op }), status: got?.reason === "host-did-not-answer" ? 504 : 409 };
    if ((got.plan.connection ?? null) !== (input.connection ?? null) || (input.provider !== undefined && got.plan.provider !== input.provider)) return { refusal: `The login the machine planned is not the one asked for. ${NOTHING}`, status: 409 };
    const [title, ...rest] = loginPlanLines(op, got.plan, { host });
    return {
      target: `${host}/${input.connection ?? input.provider}`,
      payload: { host, op, input, digest: got.digest, plan: got.plan },
      plan: got.plan,
      beforeDigest: got.digest,
      afterDigest: sha({ host, op, input }),
      summary: [title, ...rest],
    };
  },
  async apply(entry, ctx) {
    const { host, op, input, digest } = entry.payload;
    const got = await ctx.a.hostRequests.askHost({ host, op, phase: "apply", input, expected: digest, by: byOf(ctx.session) });
    if (got?.state === "applied" || got?.state === "unchanged") return { ok: true, state: got.state, host };
    if (got?.reason === "host-did-not-answer" || got?.state === "unknown") return { invalid: `${host}'s worker did not answer in time, so whether it changed its file is not known. Preview it again to see.`, partial: true };
    return { invalid: words(got, { host, input, op }) };
  },
}));

function chooseAsk(body) {
  const { level, project, index: row, pageDigest } = body;
  const choice = loginChoiceOf(body);
  if (choice.refusal) return choice;
  if (level === "project") return typeof project === "string" && PROJECT_RE.test(project) ? { level, id: project, ...choice } : bad("project must be a project's id.");
  if (level !== "automation") return bad("level must be project or automation.");
  const index = typeof row === "string" && /^\d{1,6}$/.test(row) ? Number(row) : row;
  if (!Number.isSafeInteger(index) || index < 0) return bad("index must be a trigger's row number, 0 or more.");
  if (pageDigest !== undefined && (typeof pageDigest !== "string" || !DIGEST_RE.test(pageDigest))) return bad("pageDigest must be the page's 64-hex digest.");
  return { level, index, pageDigest, ...choice };
}

/** Where the login is now, in the preview's words: no machine that says it keeps it is no refusal, since one that is off may. */
async function whereLines({ provider, login }, ctx) {
  if (login === null) return [];
  let timer;
  const late = new Promise((resolve) => { timer = setTimeout(resolve, 3000, null); });
  const status = await Promise.race([Promise.resolve().then(() => ctx.a.readSubscriptionStatus?.()).catch(() => null), late]).finally(() => clearTimeout(timer));
  if (!status?.hosts) return [`Which machine has ${login} could not be read just now`];
  const keepers = Object.entries(status.hosts).filter(([host, said]) => said?.logins?.[login]?.provider === provider && said.logins[login].ownerHost === host).map(([host]) => host);
  if (keepers.length > 0) return [`${listed(keepers)} ${keepers.length === 1 ? "has" : "have"} this login, so the jobs run there`];
  return [`No machine that runs now says it has ${login}: until one does, these jobs wait, and are refused after ten minutes where none is known to have it`];
}

/** Every action here, `login-choose` over the table's own file action and its two writers. */
export function makeLoginActions({ fileAction, writeProjects, writeTriggers }) {
  const name = LOGIN_CHOOSE_ACTION;
  const files = {
    project: fileAction({ name, kind: name, build: (ask, ctx) => planProjectLogin({ params: ask, paths: ctx.a.paths, env: ctx.a.env, fs: ctx.fs }), target: (ctx) => ctx.a.paths.projectsFile, write: writeProjects }),
    automation: fileAction({ name, kind: name, build: (ask, ctx) => planTriggerLogin({ params: ask, paths: ctx.a.paths, fs: ctx.fs }), target: (ctx) => ctx.a.paths.triggersPath, write: writeTriggers }),
  };
  return [...hostActions, {
    ...files.project,
    async preview(body, ctx) {
      const ask = chooseAsk(body);
      if (ask.refusal) return ask;
      const out = await files[ask.level].preview(ask, ctx);
      if (!out.plan) return out;
      return { ...out, summary: [...out.summary, ...await whereLines(ask, ctx)] };
    },
  }];
}

const at = (out) => out.payload.host;
const id = (out) => out.payload.input.connection;
const sameText = (before, after) => Object.fromEntries(["name", "plan"].filter((field) => before[field] !== after[field]).map((field) => [field, before[field] ?? ""]));
const chooseBack = ({ plan: p }) => ({ action: LOGIN_CHOOSE_ACTION, body: { level: p.level, ...(p.level === "project" ? { project: p.project } : { index: p.index, pageDigest: p.after }), provider: p.provider, login: p.before ?? "" } });
const whose = (p) => (p.level === "project" ? p.project : p.row);

export const LOGIN_WRITE_RULES = Object.freeze({
  "host-auth-add": { fields: FIELDS["host-auth-add"], danger: false, undo: () => "Remove it again, signed out", inverse: (out) => ({ action: "host-auth-remove", body: { host: at(out), connection: id(out) } }), confirmLabel: () => "Add the login", done: (out) => `Added ${id(out)} on ${at(out)}; sign it in before work uses it` },
  "host-auth-edit": { fields: FIELDS["host-auth-edit"], danger: false, undo: () => "Put its name and plan back", inverse: (out) => ({ action: "host-auth-edit", body: { host: at(out), connection: id(out), ...sameText(out.payload.plan.before, out.payload.plan.after) } }), confirmLabel: () => "Change it", done: (out) => `Changed what people read of ${id(out)} on ${at(out)}` },
  "host-auth-default": { fields: FIELDS["host-auth-default"], danger: true, undo: (out) => (out.payload.plan.defaultNow === null ? "No page takes a default away: do that in the connections file on that machine" : `Make ${out.payload.plan.defaultNow} the default again`), inverse: (out) => (out.payload.plan.defaultNow === null ? null : { action: "host-auth-default", body: { host: at(out), connection: out.payload.plan.defaultNow } }), confirmLabel: () => "Make it the default", done: (out) => `Work on ${at(out)} that chose no login runs on ${id(out)} from now on` },
  // A list that was there is not put back by one step: a person says again that they read the terms.
  "host-auth-next": { fields: FIELDS["host-auth-next"], danger: true, undo: (out) => (out.payload.plan.before === null ? "Take the list away again" : "Write the list again, and say again that the plans allow it"), inverse: (out) => (out.payload.plan.before === null ? { action: "host-auth-next", body: { host: at(out), provider: out.payload.plan.provider, logins: "" } } : null), confirmLabel: (out) => (out.payload.plan.after === null ? "Take the list away" : "Use the list"), done: (out) => (out.payload.plan.after === null ? `Jobs on ${at(out)} wait for their own login again` : `New jobs on ${at(out)} go on with the next login at a limit`) },
  "host-auth-credit": { fields: FIELDS["host-auth-credit"], danger: true, undo: (out) => (out.payload.plan.before === null ? "Stop using it again" : "Set it as it was, and say again that no credits were bought"), inverse: (out) => (out.payload.plan.before === null ? { action: "host-auth-credit-stop", body: { host: at(out), connection: id(out) } } : null), confirmLabel: () => "Use this credit", done: (out) => `Set the included credit of ${id(out)} on ${at(out)}` },
  "host-auth-credit-stop": { fields: FIELDS["host-auth-credit-stop"], danger: true, undo: () => "Set it up again, and say again that no credits were bought", inverse: () => null, confirmLabel: () => "Stop using it", done: (out) => `${id(out)} on ${at(out)} no longer uses its included credit` },
  "host-auth-credit-count": { fields: FIELDS["host-auth-credit-count"], danger: true, undo: () => "Set the count again", inverse: () => null, confirmLabel: () => "Set the count", done: (out) => `Set what was spent of ${id(out)}'s included credit on ${at(out)}` },
  "host-auth-remove": { fields: FIELDS["host-auth-remove"], danger: true, undo: () => "Add it again and sign it in", inverse: () => null, confirmLabel: () => "Remove the login", done: (out) => `Removed ${id(out)} from ${at(out)}` },
  [LOGIN_CHOOSE_ACTION]: { fields: Object.freeze(["level", "project", "index", "pageDigest", "provider", "login"]), danger: true, undo: ({ plan: p }) => (p.before === null ? "Take the choice away again" : `Choose ${p.before} again`), inverse: chooseBack, confirmLabel: ({ plan: p }) => (p.login === null ? "Take it away" : "Use this login"), done: ({ plan: p }) => (p.login === null ? `${whose(p)} chooses no login for ${p.provider} any more` : `${whose(p)} runs on ${p.login}`) },
});
