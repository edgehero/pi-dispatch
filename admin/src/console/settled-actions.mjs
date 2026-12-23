/**
 * What a person does about an answer that stands on a task (issue #1568, `REQ-SETTLED-ANSWERS`, the WorkQuestions card's What is
 * settled): lets pi ask it again. One act of the console's one table, a person's alone (`action-policy.mjs`), which takes the one
 * answer off the task's list and writes nothing else.
 *
 *   settled-drop   Let pi ask again: later runs and reviews no longer get the answer, and a run may ask the question again.
 *
 * It starts nothing, changes no answer a run already has, and says nothing on the forge. The preview shows the question and its
 * answer to the operator who asked for it; the audit row names the task alone, since an answer is a person's words.
 */
import { WORK_ITEM_RE } from "@edgehero/pi-dispatch/work-record";
import { shortRef } from "../words.mjs";

export const SETTLED_ACTION_NAMES = Object.freeze(["settled-drop"]);
/** An answer's id on its task, as the worker writes it: the question's id cut short, its generation and its place in a set. */
const ID_RE = /^[0-9a-f]{16}-[1-9][0-9]{0,8}(?:-[1-5])?$/;
const SHOWN_MAX = 280;

const UNREAD = "What is settled on this task could not be read, so nothing was changed. Try again in a moment.";
const GONE = "This answer is settled on the task no more: someone took it off, or a newer answer took its place. Read the task again.";
const FAILED = Object.freeze({
  newer: "A newer release of pi-dispatch wrote this task's settled answers, so this console cannot change them. Upgrade the console.",
  contended: "Other writes to this task's settled answers kept winning, so nothing was changed. Try again.",
});
const refuse = (refusal, status = 409) => ({ refusal, status });
const cut = (words) => { const line = words.replace(/\s+/g, " ").trim(); return line.length > SHOWN_MAX ? `${line.slice(0, SHOWN_MAX - 1).trimEnd()}…` : line; };

const drop = {
  name: "settled-drop", kind: "settled-drop", paid: false, bulk: false, needs: ["fleet"],
  async preview(body, ctx) {
    const { item, id } = body ?? {};
    if (typeof item !== "string" || !WORK_ITEM_RE.test(item)) return refuse("item must name a task, such as github:owner/repo#12", 400);
    if (typeof id !== "string" || !ID_RE.test(id)) return refuse("id must name an answer that is settled on the task", 400);
    const got = await ctx.a.fleet.settledAnswers.read(item);
    if (got.unread) return { ...refuse(UNREAD, 503), state: "valkey" };
    const entry = got.settled.find((e) => e.id === id);
    if (entry === undefined) return refuse(GONE, 404);
    const ref = shortRef(item);
    return {
      target: item,
      payload: { item, id },
      plan: { ref },
      summary: [`Let pi ask again on ${ref}`, `Asked: ${cut(entry.question)}`, `Answered: ${cut(entry.answer)}`, "Later runs and reviews no longer get this answer, and one of them may ask the question again", "A run that works now keeps the answers it started with"],
    };
  },
  async apply(entry, ctx) {
    const got = await ctx.a.fleet.settledAnswers.drop(entry.payload?.item, entry.payload?.id);
    if (got.error !== undefined) return FAILED[got.error] === undefined ? { unreachable: true } : { invalid: FAILED[got.error] };
    return got.dropped === null ? { invalid: GONE } : { ok: true };
  },
};

export const SETTLED_ACTIONS = [drop];

export const SETTLED_WRITE_RULES = Object.freeze({
  "settled-drop": {
    fields: ["item", "id"], danger: false,
    undo: () => "The next answer to the question settles it again.",
    inverse: () => null,
    confirmLabel: () => "Let pi ask again",
    done: (out) => `pi may ask again on ${out.plan.ref}`,
  },
});
