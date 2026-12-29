/**
 * What a person asks of a sandbox that waits paused on a question (issue #1567, `DES-QUESTION-PAUSE`, the WorkQuestionsCalm card's line under
 * a question). Two acts of the console's one table, a person's alone (`action-policy.mjs`), since each decides how long a machine
 * keeps a job's memory, files and keys, or a lock others wait for:
 *
 *   question-keep   Keep a day longer: the sandbox waits a day more, and never past PAUSE_TOTAL_MAX_MS after it first waited.
 *   question-free   Free it now: the sandbox closes and gives back everything it holds. Its question stays open, and an answer
 *                   starts a new run, as it does once the time is over.
 *
 * Neither starts or spends anything. The word goes to the worker that holds the sandbox, which reads it as it next looks, a second
 * later, and judges it again: one that is gone by then hears nothing, and the page says what became of it.
 */
import { PAUSE_KEEP_MS, PAUSE_TOTAL_MAX_MS } from "@edgehero/pi-dispatch/question-pause";
import { writeUnanswered } from "../job-actions.mjs";
import { ageText } from "./panels/common.mjs";

export const PAUSE_ACTION_NAMES = Object.freeze(["question-keep", "question-free"]);
const ID_RE = /^[a-f0-9]{64}$/;
const MOST = `${PAUSE_TOTAL_MAX_MS / 3_600_000} hours`;
const UNREAD = "Whether its sandbox still waits could not be read, so nothing was changed. Try again in a moment.";
const GONE = "No sandbox waits on this question any more, so there is nothing to change. Read the task again.";
const refuse = (refusal, status = 409) => ({ refusal, status });

/** The pause of the question a body names, as it stands now: `{ id, generation, pause }`, or a refusal. */
async function standing(body, ctx) {
  const { questionId: id, generation } = body ?? {};
  if (typeof id !== "string" || !ID_RE.test(id)) return refuse("questionId must name a question", 400);
  if (!Number.isSafeInteger(generation) || generation < 1) return refuse("generation must be the one the page showed", 400);
  const got = await ctx.a.fleet.questionPause.read(id);
  if (got.unread) return { ...refuse(UNREAD, 503), state: "valkey" };
  if (got.pause?.live !== true || got.pause.generation !== generation) return refuse(GONE);
  return { id, generation, pause: got.pause };
}

const act = (name, what, plan, unanswered) => ({
  name, kind: name, paid: false, bulk: false, needs: ["fleet"],
  async preview(body, ctx) {
    const at = await standing(body, ctx);
    if (at.refusal !== undefined) return at;
    const planned = plan(at.pause, ctx.now());
    if (planned.refusal !== undefined) return refuse(planned.refusal);
    return { target: at.id, payload: { questionId: at.id, generation: at.generation }, plan: {}, summary: [...planned.summary, "It starts nothing and spends nothing."] };
  },
  async apply(entry, ctx) {
    const at = await standing(entry.payload, ctx);
    if (at.refusal !== undefined) return at.state === "valkey" ? { unreachable: true } : { invalid: at.refusal };
    // Somebody else may have pressed between the preview and the Confirm.
    const { refusal } = plan(at.pause, ctx.now());
    if (refusal !== undefined) return { invalid: refusal };
    const got = await ctx.a.fleet.questionPause.command(at.id, at.generation, what);
    return got.ok === true ? { ok: true } : writeUnanswered(got, unanswered);
  },
});

export const PAUSE_ACTIONS = [
  act("question-keep", "keep", (pause, now) => {
    if (pause.keep !== true || !Number.isSafeInteger(pause.until)) return { refusal: pause.state === "lock" ? "It holds something shared, which is never held longer for a question. Nothing was changed." : `A sandbox waits ${MOST} at most in all, counted from when it first waited, so this one cannot be kept longer. An answer after that starts a new run. Nothing was changed.` };
    const most = pause.most ?? Infinity;
    const until = Math.min(pause.until + PAUSE_KEEP_MS, most);
    const left = ageText(until - now);
    return { summary: [until < most ? "Keep pi's place a day longer" : `Keep pi's place for ${MOST} in all, the most there is`, until < most ? `It then keeps it for ${left} from now, and ${MOST} at most in all` : `It then keeps it for ${left} from now. An answer after that starts a new run`, "Its machine keeps the job's memory, files and keys until then, and nothing runs with them"] };
  }, { what: "The sandbox", done: "asked to wait longer", asked: "it", next: "Read the task again before you ask once more." }),
  act("question-free", "free", (pause) => ({ summary: ["Close the sandbox that waits on this question", pause.lock ? `${pause.lock.name} is free for the next job` : "Its machine gets the memory back", "The question stays open. An answer starts a new run on the same branch, with every earlier answer"] }), { what: "The sandbox", done: "asked to close", asked: "it", next: "Read the task again before you ask once more." }),
];

const rule = (undo, confirmLabel, done) => ({ fields: ["questionId", "generation"], danger: false, undo: () => undo, inverse: () => null, confirmLabel: () => confirmLabel, done: () => done });
export const PAUSE_WRITE_RULES = Object.freeze({
  "question-keep": rule("It closes by itself once the time is over, or when its question is answered or withdrawn.", "Keep it longer", "pi keeps its place longer"),
  "question-free": rule("The sandbox cannot be brought back. The question stays open for an answer.", "Free it now", "The sandbox closes now, and the question stays open"),
});
