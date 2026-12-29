/**
 * What a person asks of one fault behind several stopped runs (issue #1580, the WorkFaultCalm card), beside running the doctor (`host-doctor`):
 * two acts of the console's one table, a person's alone (`action-policy.mjs`).
 *
 *   fault-try     Try one job now: its next try is due, and the first job in line that would hit it runs, under its own limits.
 *   fault-go-on   Let jobs go on: the fault is over, and everything that waits for it goes on, the oldest first.
 *
 * Neither starts a job itself: the worker does, at its next look, and every limit a job has is judged again as it starts.
 */
import { faultId, faultJobs } from "../faults-view.mjs";
import { writeUnanswered } from "../job-actions.mjs";
import { plural } from "../words.mjs";

export const FAULT_ACTION_NAMES = Object.freeze(["fault-try", "fault-go-on"]);
const UNREAD = "The fault could not be read, so nothing was changed. Try again in a moment.";
const OVER = "This fault is over, or it is not kept any more, so there is nothing to change. Read the page again.";
const TRYING = "One job is trying it now. Wait for how it ends. Nothing was changed.";
const refuse = (refusal, status = 409) => ({ refusal, status });

/** The fault a body names, open and as it stands now, or a refusal. */
async function standing(body, ctx, { trying }) {
  const id = faultId(body?.fault);
  if (id === null) return refuse("fault must name one", 400);
  const got = await ctx.a.fleet.faults.read(id);
  if (got.unread) return { ...refuse(UNREAD, 503), state: "valkey" };
  if (got.fault === null || got.fault.closedAt !== null) return refuse(OVER);
  if (!trying && got.fault.trying !== null) return refuse(TRYING);
  return { id, fault: got.fault };
}

const act = (name, { trying, summary, write, unanswered }) => ({
  name, kind: name, paid: true, bulk: false, needs: ["fleet"],
  async preview(body, ctx) {
    const at = await standing(body, ctx, { trying });
    if (at.refusal !== undefined) return at;
    return { target: at.id, payload: { fault: at.id }, plan: {}, reserve: null, summary: summary(at.fault) };
  },
  async apply(entry, ctx) {
    const at = await standing(entry.payload, ctx, { trying });
    if (at.refusal !== undefined) return at.state === "valkey" ? { unreachable: true } : { invalid: at.refusal };
    const got = await write(ctx.a.fleet.faults, at.id, ctx);
    if (got.gone) return { invalid: trying ? OVER : TRYING };
    return got.ok === true ? { ok: true } : writeUnanswered(got, unanswered);
  },
});

const stopped = (fault) => fault.runs.filter((run) => run.gone !== true && run.goes !== false).length;
export const FAULT_ACTIONS = [
  act("fault-try", {
    trying: false, write: (faults, id) => faults.tryNow(id), unanswered: { what: "The next try", done: "asked for now", asked: "it", next: "Read the page again before you ask once more." },
    summary: (fault) => [`Try one job ${faultJobs(fault)} now`, "The first in line runs, for real, under its own limits. The others wait for how it ends", "If it gets through, all of them go on. If not, the next try is at its usual time"],
  }),
  act("fault-go-on", {
    trying: true, write: (faults, id, ctx) => faults.letGo(id, typeof ctx.session?.name === "string" ? ctx.session.name : null), unanswered: { what: "The fault", done: "ended", asked: "it", next: "Read the page again before you ask once more." },
    summary: (fault) => [`Start jobs ${faultJobs(fault)} again: ${plural(stopped(fault), "stopped task")}, and every one in line for it`, "They start in their old order, each under its own limits", "Stopped runs in a row with the same fault stop it again"],
  }),
];

const rule = (undo, confirmLabel, done) => ({ fields: ["fault"], danger: false, undo: () => undo, inverse: () => null, confirmLabel: () => confirmLabel, done: () => done });
export const FAULT_WRITE_RULES = Object.freeze({
  "fault-try": rule("Cancel the run that tries it. What it spent by then stays spent.", "Try one job", "One job tries it within a minute"),
  "fault-go-on": rule("Nothing stops them again by hand. If the fault is still there, the next stopped runs in a row do.", "Let jobs go on", "Its jobs go on, the oldest first"),
});
