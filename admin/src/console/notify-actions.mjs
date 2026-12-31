/**
 * The switches of "When it tells you" on Settings (issue #1717, the WorkSettingsCalm card): whether the machines run their script
 * when a job fails, when something waits for a person, when a machine that work waits for goes away (issue #1734), when a task takes much longer than usual (issue #1699), and when a task somebody asked about is done (issue #1724). For the whole deployment (`INT-NOTIFY-SWITCH`); the scripts stay each machine's.
 *
 *   notify-off   Nothing of that kind is told from now on, and what happens meanwhile is not told later.
 *   notify-on    It is told again, by each machine that has a script.
 *
 * EACH APPLIES AT ONCE, both ways (`atOnce`): it starts, stops and spends nothing, and the same switch takes it back. A person's alone
 * (`action-policy.mjs`): what would tell them of a job is not that job's to silence.
 */
import { NOTIFY_KINDS } from "@edgehero/pi-dispatch/notify-switch";
import { writeUnanswered } from "../job-actions.mjs";

export const NOTIFY_ACTION_NAMES = Object.freeze(["notify-off", "notify-on"]);
/** What each kind is, in the middle of a sentence. */
const WHEN = Object.freeze({ needs: "when something needs you", failure: "when a job fails", machine: "when a machine with work goes away", late: "when a task takes much longer than usual", done: "when a task you asked about is done" });
const UNREAD = "Whether it is on could not be read, so nothing was changed. Try again in a moment.";
const refuse = (refusal, status = 409) => ({ refusal, status });

const act = (name, on) => ({
  name, kind: name, paid: false, bulk: false, needs: ["fleet"],
  async preview(body, ctx) {
    const kind = body?.kind;
    if (!NOTIFY_KINDS.includes(kind)) return refuse(`kind must be one of ${NOTIFY_KINDS.join(", ")}`, 400);
    const now = await ctx.a.fleet.notifySwitch.read();
    if (now.unread) return { ...refuse(UNREAD, 503), state: "valkey" };
    if ((now[kind] === null) === on) return refuse(`It is ${on ? "on" : "off"} already. Read the page again.`);
    return {
      target: kind, payload: { kind }, plan: { kind }, reserve: null,
      summary: [on ? `Tell you again ${WHEN[kind]}` : `Stop telling you ${WHEN[kind]}`, on ? "Each machine that has a script for it runs it again, from now on" : "No machine runs its script for it, and what happens meanwhile is not told later", "Home and the comments on the forge stay as they are"],
      extra: { atOnce: true },
    };
  },
  async apply(entry, ctx) {
    const { kind } = entry.payload;
    const got = await ctx.a.fleet.notifySwitch.set(kind, { on, by: typeof ctx.session?.name === "string" ? ctx.session.name : null });
    return got?.ok === true ? { ok: true } : writeUnanswered(got, { what: "The switch", done: `turned ${on ? "on" : "off"}`, asked: "it", next: "Read the page again before you press it once more." });
  },
});
export const NOTIFY_ACTIONS = Object.freeze([act("notify-off", false), act("notify-on", true)]);

const rule = (on) => ({
  fields: ["kind"], danger: false,
  undo: () => `Turn it ${on ? "off" : "on"} again on Settings`,
  inverse: (out) => ({ action: on ? "notify-off" : "notify-on", body: { kind: out.payload.kind } }),
  confirmLabel: () => (on ? "Tell again" : "Stop telling"),
  done: (out) => (on ? `It tells you again ${WHEN[out.payload.kind]}` : `It no longer tells you ${WHEN[out.payload.kind]}`),
});
export const NOTIFY_WRITE_RULES = Object.freeze({ "notify-off": rule(false), "notify-on": rule(true) });
