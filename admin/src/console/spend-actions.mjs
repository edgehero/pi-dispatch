/**
 * Spend's own actions (issue #1361, `DES-CONSOLE-ACTIONS`), each through the pipeline of `actions.mjs`: a preview, a Confirm bound to
 * it, one audit row. All of them are a person's (`action-policy.mjs`): no tool, no agent token, no fleet chat card, no kept page.
 *
 *   dollar-counter-restore   a day, week or month counter that was lost, raised to what the machines' runs counted in it
 */
import { formatMicros } from "@edgehero/pi-dispatch/money";
import { RESTORE_WINDOWS, WINDOW_WORDS, restoreDigest } from "../counter-restore.mjs";

export const SPEND_ACTION_NAMES = Object.freeze(["dollar-counter-restore"]);

const usd = (micros) => `$${formatMicros(micros)}`;
const plural = (n, word) => `${n} ${word}${n === 1 ? "" : "s"}`;
const operatorOnly = (ctx, what) => (ctx.session?.role === "operator" ? null : { refusal: `Only a person signed in as an operator ${what}. Nothing was changed.`, status: 403 });
const NOTHING = "Nothing was changed.";
const endText = (ms) => `${new Date(ms).toISOString().slice(0, 16).replace("T", " ")} UTC`;

/** Why a window is not raised, as one refusal, or null where it may be. */
function restoreRefusal(got, window) {
  const { its, cap } = WINDOW_WORDS[window];
  if (got.noCap) return { refusal: `There is no ${cap} cap in the settings, so ${its} counter holds nothing back. ${NOTHING}`, status: 409 };
  if (got.unread) return { refusal: `${got.unread.charAt(0).toUpperCase()}${got.unread.slice(1)}. ${NOTHING} Try again.`, status: 503 };
  if (got.state === "refused") return { refusal: `The counter is not raised, because the sum would be too low: ${got.why.join("; ")}. ${NOTHING}`, status: 409 };
  return null;
}

const restoreAction = {
  name: "dollar-counter-restore", kind: "dollar-counter-restore", paid: false, bulk: false, needs: ["counterRestore"],
  async preview(body, ctx) {
    const no = operatorOnly(ctx, "raises a spend counter");
    if (no) return no;
    const window = body?.window;
    if (!RESTORE_WINDOWS.includes(window)) return { refusal: "window must be day, week or month" };
    const got = await ctx.a.counterRestore.read(window);
    const refused = restoreRefusal(got, window);
    if (refused) return refused;
    const { its, cap } = WINDOW_WORDS[window];
    if (got.state === "whole") return { unchanged: `${its.charAt(0).toUpperCase()}${its.slice(1)} counter holds ${usd(got.counterMicros)}, and the machines' runs come to ${usd(got.toMicros)}, so there is nothing to put back.` };
    const left = Math.max(0, got.capMicros - got.toMicros);
    return {
      target: got.key,
      payload: { window, digest: restoreDigest(got) },
      plan: { window, key: got.key, from: got.counterMicros, to: got.toMicros },
      summary: [
        `Raise ${its} spend counter from ${usd(got.counterMicros)} to ${usd(got.toMicros)}`,
        ...got.machines.map((m) => `${m.name}: ${usd(m.settledMicros)} from ${plural(m.runs, "run")}${m.heldMicros > 0 ? `, and ${usd(m.heldMicros)} held for jobs that run now` : ""}`),
        left > 0 ? `The ${cap} cap of ${usd(got.capMicros)} then has ${usd(left)} left until ${endText(got.endMs)}.` : `The ${cap} cap of ${usd(got.capMicros)} is then used up, so no job starts until ${endText(got.endMs)}.`,
        "This is the least that was spent. A machine that is not in this list, what a resident spent and an earlier try of a job that ran again are not in it. If another machine ran jobs, start it first.",
        ...(got.uncounted > 0 ? [`${plural(got.uncounted, "run")} with a cost ${got.uncounted === 1 ? "is" : "are"} not in it either, because ${got.uncounted === 1 ? "its record does" : "their records do"} not say that this counter had it.`] : []),
        "It is only ever raised. If a run ends or a job starts before you confirm, nothing is written and you look again.",
        "Audited as dollar-counter-restore, with your name.",
      ],
    };
  },
  async apply(entry, ctx) {
    const { window, digest } = entry.payload ?? {};
    if (!RESTORE_WINDOWS.includes(window) || typeof digest !== "string") return { invalid: `This confirmation holds no counter. ${NOTHING}` };
    const got = await ctx.a.counterRestore.read(window);
    const refused = restoreRefusal(got, window);
    if (refused) return { invalid: refused.refusal };
    if (restoreDigest(got) !== digest) return { invalid: `The spend moved since this preview: a run ended, a job started, or the counter was raised already. ${NOTHING} Look again.` };
    if (got.state !== "raise") return { invalid: `There is nothing to put back. ${NOTHING}` };
    return ctx.a.counterRestore.raise(got);
  },
};

export const SPEND_ACTIONS = Object.freeze([restoreAction]);

export const SPEND_WRITE_RULES = Object.freeze({
  "dollar-counter-restore": {
    fields: ["window"], danger: false,
    undo: () => "A counter is not lowered from here: money that was spent stays counted until its window ends.",
    inverse: () => null,
    confirmLabel: (out) => `Raise it to ${usd(out.plan.to)}`,
    done: (out) => `Raised ${WINDOW_WORDS[out.plan.window].its} spend counter to ${usd(out.plan.to)}`,
  },
});
