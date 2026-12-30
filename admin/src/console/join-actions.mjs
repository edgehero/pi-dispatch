/**
 * The buttons of Add a machine (issue #1762, `REQ-OPERATOR-CONSOLE-ACTIONS`, the WorkHostAddCalm card), entries of the one action table. Each is
 * a person's alone (`action-policy.mjs`): a line and a key let a computer into the fleet, and no agent or chat ever does that.
 *
 *   host-join-line      Make one line. Its press confirms itself (`atOnce`): it opens a way in for one machine for an hour, and can be taken back.
 *   host-join-drop      Take a line back, or a machine's password: that machine is out at once, and no other notices.
 *   host-own-password   A password of its own for a machine that joined with the shared one.
 *   host-key-send       A key or a git account of this machine, sealed to the new one.
 *
 * No code, password or key is in a payload, a summary or an audit row. A line is audited by the machine user it made.
 */
import { createHash } from "node:crypto";
import { FORGE_NAMES } from "./setup-talk-words.mjs";
import { PROVIDER_HELP } from "../provider-help.mjs";

const FIELDS = Object.freeze({ "host-join-line": [], "host-join-drop": ["user"], "host-own-password": ["host"], "host-key-send": ["host", "id"] });
export const JOIN_ACTION_NAMES = Object.freeze(Object.keys(FIELDS));
const HOST_RE = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/;
const sha = (v) => createHash("sha256").update(JSON.stringify(v)).digest("hex");
const refuse = (refusal, status = 409) => ({ refusal, status });
const byOf = (session) => (/^[a-z0-9][a-z0-9._-]{0,31}$/.test(session?.name ?? "") ? session.name : "console");
const answered = (got, more = {}) => (got.refusal ? { invalid: got.refusal, ...(got.unknown ? { unknown: true } : {}) } : { ok: true, ...(got.note ? { auditNote: got.note } : {}), ...more });
/** What is sent, as a person calls it: "the OpenRouter key", "GitLab's account". */
export const sentName = ({ kind, name }) => (kind === "forge" ? `${FORGE_NAMES[name] ?? name}'s account` : `the ${PROVIDER_HELP[name]?.label ?? name} key`);
const hostOf = (body) => (typeof body.host === "string" && HOST_RE.test(body.host) ? body.host : null);

export const JOIN_ACTIONS = Object.freeze([{
  name: "host-join-line", kind: "host-join-line", paid: false, bulk: false, needs: ["joinLines"],
  async preview(_body, ctx) {
    const why = await ctx.a.joinLines.cannot();
    if (why !== null) return refuse(ctx.a.joinLines.words[why]);
    if (ctx.a.joinLines.address() === null) return refuse("Other machines can't reach this one yet. Let them in first.");
    return { target: "a new machine", payload: {}, summary: ["Make a line for one new machine", "It works once, within an hour. It holds a code and no password."], extra: { atOnce: true } };
  },
  async apply(_entry, ctx) {
    const got = await ctx.a.joinLines.make();
    return answered(got, { auditNote: `a way in for one machine as ${got.user}, until ${got.ok ? new Date(got.until).toISOString() : ""}` });
  },
}, {
  name: "host-join-drop", kind: "host-join-drop", paid: false, bulk: false, needs: ["joinLines"],
  async preview(body, ctx) {
    const { user } = body, m = typeof user === "string" ? ctx.a.joinLines.of(user) : null;
    if (m === null) return refuse("It has no password here any more. Reload the page.");
    const machine = m.until === null || m.line === null;
    return {
      target: m.name ?? (machine ? "the machine that used it" : "a line that waits"), payload: { user, machine }, danger: machine, beforeDigest: sha({ user, on: true }), afterDigest: sha({ user, on: false }),
      summary: machine
        ? [`Take ${m.name ?? "the machine that used the line"} off`, "Its password for the queue ends now, so it is out at once. The other machines work on.", "A job that runs there can't report how it ended. To let it finish first, retire the machine from its own page.", "pi-dispatch stays installed there. To bring it back, make a new line."]
        : ["Take this line back", "It works no more. Nobody has used it."],
    };
  },
  async apply(entry, ctx) { return answered(await ctx.a.joinLines.drop(entry.payload.user, { line: entry.payload.machine === false })); },
}, {
  name: "host-own-password", kind: "host-own-password", paid: false, bulk: false, needs: ["joinLines", "hostRequests"],
  async preview(body, ctx) {
    const host = hostOf(body);
    if (host === null) return refuse("host must be a machine's name", 400);
    const got = await ctx.a.joinLines.canGive({ host, by: byOf(ctx.session) });
    if (got.refusal) return got;
    return {
      target: host, payload: { host, keyId: got.keyId }, danger: got.changed !== null, beforeDigest: sha({ host, own: false }), afterDigest: sha({ host, own: true }),
      summary: [`Give ${host} a password of its own`, "It is made here, sealed to that machine and tried there before it is kept. Nobody sees it.", `${host} stops taking jobs, lets those it runs finish, and starts again with it.`, "After that, taking this machine off ends its password and no other. A console or a panel that runs there has to be started again too.", ...(got.changed === null ? [] : [got.changed])],
    };
  },
  async apply(entry, ctx) { return answered(await ctx.a.joinLines.give({ host: entry.payload.host, keyId: entry.payload.keyId, by: byOf(ctx.session) })); },
}, {
  name: "host-key-send", kind: "host-key-send", paid: false, bulk: false, needs: ["joinLines", "hostRequests"],
  async preview(body, ctx) {
    const host = hostOf(body);
    if (host === null || typeof body.id !== "string") return refuse("host and id must name a machine and what to send it", 400);
    const got = await ctx.a.joinLines.canSend({ id: body.id, host, by: byOf(ctx.session) });
    if (got.refusal) return got;
    const what = sentName(got.row);
    return {
      target: host, payload: { host, id: got.row.id, what, keyId: got.keyId }, danger: got.changed !== null, beforeDigest: sha({ host, key: got.row.secret, set: false }), afterDigest: sha({ host, key: got.row.secret, set: true }),
      summary: [`Send ${what} to ${host}`, `It is sealed to ${host}, so nobody on the way can read it. This page and the log never show it.`, `${host} can then ${got.row.kind === "forge" ? "work on the repositories that this account opens" : "use it for jobs, which cost what they cost here"}.`, `${host} stops taking jobs, lets those it runs finish, and starts again with it.`, `To end it there, take ${got.row.secret} away on ${host}'s settings.`, ...(got.changed === null ? [] : [got.changed])],
    };
  },
  async apply(entry, ctx) { const { host, id, keyId } = entry.payload; return answered(await ctx.a.joinLines.send({ host, id, keyId, by: byOf(ctx.session) })); },
}]);

const rule = (name, danger, undo, confirmLabel, done) => [name, { fields: FIELDS[name], danger, undo: typeof undo === "function" ? undo : () => undo, inverse: () => null, confirmLabel: () => confirmLabel, done }];
export const JOIN_WRITE_RULES = Object.freeze(Object.fromEntries([
  rule("host-join-line", false, "you can take the line back while nobody has used it.", "Make the line", () => "Made a line for one machine"),
  rule("host-join-drop", true, "make a new line for it.", "Take it off", (out) => (out.payload?.machine ? `${out.target} is off` : "Took the line back")),
  rule("host-own-password", false, "it keeps its own. The shared one is not given back from here.", "Give it its own", (out) => `${out.target} has a password of its own, and starts again with it`),
  rule("host-key-send", false, (out) => `take it away on ${out.target}'s settings.`, "Send it", (out) => `Sent ${out.payload?.what ?? "it"} to ${out.target}`),
]));
