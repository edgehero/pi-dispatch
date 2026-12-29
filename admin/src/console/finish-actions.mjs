/**
 * What a person does about when a task is done (issue #1568, `REQ-FINISH-LINE`, the WorkQuestionsCalm card's Done means): sets its lines.
 * One act of the console's one table, a person's alone (`action-policy.mjs`), since a review holds the agent's change to these lines.
 *
 *   finish-set   Set Done means: later runs work to these lines and reviews judge by them. An emptied box hands the task back:
 *                the issue's own list counts again, or pi writes one on its next run.
 *
 * It starts nothing and says nothing on the forge. It is written over the lines its preview showed and over no others (`was`), so two
 * people never overwrite one another unseen. The preview shows the lines as they will stand and each that goes, to the operator who
 * asked for it; the audit row names the task alone, since the lines are people's words.
 */
import { finishDigest, finishTyped } from "@edgehero/pi-dispatch/finish-line";
import { WORK_ITEM_RE } from "@edgehero/pi-dispatch/work-record";
import { writeUnanswered } from "../job-actions.mjs";
import { shortRef } from "../words.mjs";

export const FINISH_ACTION_NAMES = Object.freeze(["finish-set"]);
const DIGEST_RE = /^[0-9a-f]{64}$/;

const UNREAD = "What this task is done by could not be read, so nothing was changed. Try again in a moment.";
const MOVED = "Done means changed since you read it, so nothing was changed. Read the task again.";
const SAME = "These are the lines that stand already, set by a person.";
/** What the store says of its own accord, here and in `task-end`. */
export const FINISH_FAILED = Object.freeze({
  newer: "A newer release of pi-dispatch wrote this task's Done means, so this console cannot change it. Upgrade the console.",
  contended: "Other writes to this task's Done means kept winning, so nothing was changed. Try again.",
});
/** Lines that were sent and not answered (issue #1614), here and in `task-end`. */
export const FINISH_UNANSWERED = Object.freeze({ what: "Done means", done: "set", asked: "the change", next: "Read the task again before you set it once more." });
const refuse = (refusal, status = 409) => ({ refusal, status });
const count = (n) => `${n} ${n === 1 ? "line" : "lines"}`;
const listed = (lines) => lines.map((line, i) => `${i + 1}. ${line}`);

const set = {
  name: "finish-set", kind: "finish-set", paid: false, bulk: false, needs: ["fleet"],
  async preview(body, ctx) {
    const { item, was, lines: text = "" } = body ?? {};
    if (typeof item !== "string" || !WORK_ITEM_RE.test(item)) return refuse("item must name a task, such as github:owner/repo#12", 400);
    if (typeof was !== "string" || !DIGEST_RE.test(was)) return refuse("was must name the lines this change is made over", 400);
    const typed = finishTyped(text);
    if (typed.refusal !== undefined) return refuse(typed.refusal, 400);
    const { lines } = typed;
    const got = await ctx.a.fleet.finishLine.read(item);
    if (got.unread) return { ...refuse(UNREAD, 503), state: "valkey" };
    if (got.digest !== was) return refuse(MOVED);
    const before = got.finish?.lines ?? [];
    if (finishDigest({ lines }) === got.digest && (lines.length === 0 || got.finish.by === "person")) return refuse(lines.length === 0 ? "This task has no Done means, and the box is empty." : SAME);
    const ref = shortRef(item);
    const gone = before.filter((line) => !lines.includes(line));
    return {
      target: item,
      payload: { item, lines, was },
      plan: { ref, lines: lines.length, before },
      summary: [
        lines.length === 0 ? `Take Done means off ${ref}` : `Set when ${ref} is done`,
        ...listed(lines),
        ...gone.map((line) => `No longer: ${line}`),
        ...(before.length > 0 && lines.length > 0 && gone.length === 0 && lines.length === before.length ? [`The same ${count(lines.length)} as before, ${lines.join("\n") === before.join("\n") ? "and now yours" : "in another order"}`] : []),
        lines.length === 0 ? "The issue's own list counts again, or pi writes one on its next run" : "Later runs work to these lines, a review judges the change by them alone, and no run changes them",
        "A run or a review that works now keeps the lines it started with",
      ],
    };
  },
  async apply(entry, ctx) {
    const { item, lines, was } = entry.payload ?? {};
    const got = await ctx.a.fleet.finishLine.set(item, { lines, was });
    if (got.error !== undefined) return FINISH_FAILED[got.error] === undefined ? writeUnanswered(got, FINISH_UNANSWERED) : { invalid: FINISH_FAILED[got.error] };
    return got.set ? { ok: true } : { invalid: MOVED };
  },
};

export const FINISH_ACTIONS = [set];

export const FINISH_WRITE_RULES = Object.freeze({
  "finish-set": {
    fields: ["item", "lines", "was"], danger: false,
    undo: (out) => (out.plan.before.length === 0 ? "Take the lines off again" : "Put the lines from before back, as yours"),
    inverse: (out) => ({ action: "finish-set", body: { item: out.payload.item, lines: out.plan.before.join("\n"), was: finishDigest({ lines: out.payload.lines }) } }),
    confirmLabel: (out) => (out.plan.lines === 0 ? "Take it off" : `Set ${count(out.plan.lines)}`),
    done: (out) => (out.plan.lines === 0 ? `Done means is off ${out.plan.ref}` : `${out.plan.ref} is done by ${out.plan.lines === 1 ? "this line" : `these ${out.plan.lines} lines`}`),
  },
});
