/**
 * Spend's own actions (issue #1361, `DES-CONSOLE-ACTIONS`), each through the pipeline of `actions.mjs`: a preview, a Confirm bound to
 * it, one audit row. All of them are a person's (`action-policy.mjs`): no tool, no agent token, no fleet chat card, no kept page.
 *
 *   dollar-counter-restore   a day, week or month counter that was lost, raised to what the machines' runs counted in it
 *   plan-save, plan-remove   a plan in `subscriptions.json`: its price, its limits, what it is compared with (`subscription-plans.mjs`)
 *   model-checks-save        `model-proposals.json`, what doctor asks about the roles' models (`model-checks-file.mjs`)
 *   portfolio-manager-setup  the weekly automation that writes the budget split, set up whole (`portfolio-manager.mjs`)
 *   split-remove             the applied split and its digest, once no machine names an envelope
 */
import { formatMicros } from "@edgehero/pi-dispatch/money";
import { diffHtmlOf, textHtml } from "./confirm-view.mjs";
import { html, raw } from "./html.mjs";
import * as ui from "./kit.mjs";
import { MANAGER_FIELDS, MANAGER_NAME, splitDigestOf } from "../portfolio-manager.mjs";
import { PLAN_FORM_FIELDS, planPlanRemove, planPlanSave } from "../subscription-plans.mjs";
import { MODEL_CHECKS_FIELDS, modelChecksPath, planModelChecks, readModelChecks } from "../model-checks-file.mjs";
import { RESTORE_WINDOWS, WINDOW_WORDS, restoreDigest } from "../counter-restore.mjs";

export const SPEND_ACTION_NAMES = Object.freeze(["dollar-counter-restore", "plan-save", "plan-remove", "model-checks-save", "portfolio-manager-setup", "split-remove"]);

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
        ...got.machines.map((m) => `${m.name}: ${usd(m.settledMicros)} from ${plural(m.runs, "run")}${m.heldMicros > 0 ? `, and ${usd(m.heldMicros)} of jobs that run, or that ended with no record of it` : ""}`),
        left > 0 ? `The ${cap} cap of ${usd(got.capMicros)} then has ${usd(left)} left until ${endText(got.endMs)}.` : `The ${cap} cap of ${usd(got.capMicros)} is then used up, so no job starts until ${endText(got.endMs)}.`,
        "This is the least that was spent. A machine that is not in this list and what residents spent are not in it. If another machine ran jobs, start it first.",
        ...(got.uncounted > 0 ? [`${plural(got.uncounted, "run")} with a cost ${got.uncounted === 1 ? "is" : "are"} not in it either, because ${got.uncounted === 1 ? "its record does" : "their records do"} not say that this counter had it.`] : []),
        "It is only ever raised. If a run ends or a job starts before you confirm, nothing is written and you look again.",
        "Audited as dollar-counter-restore, with your name.",
      ],
    };
  },
  async apply(entry, ctx) {
    const { window, digest } = entry.payload ?? {};
    if (!RESTORE_WINDOWS.includes(window) || typeof digest !== "string") return { invalid: `This confirmation holds no counter. ${NOTHING}` };
    const got = await ctx.a.counterRestore.read(window, { confirm: true });
    const refused = restoreRefusal(got, window);
    if (refused) return { invalid: refused.refusal };
    if (restoreDigest(got) !== digest) return { invalid: `The spend moved since this preview: a run ended, a job started, or the counter was raised already. ${NOTHING} Look again.` };
    if (got.state !== "raise") return { invalid: `There is nothing to put back. ${NOTHING}` };
    return ctx.a.counterRestore.raise(got);
  },
};

const managerAction = {
  name: "portfolio-manager-setup", kind: "portfolio-manager-setup", paid: false, bulk: false, needs: ["portfolioManager"],
  async preview(body, ctx) {
    const no = operatorOnly(ctx, "sets up the portfolio manager");
    if (no) return no;
    const asked = Object.fromEntries(MANAGER_FIELDS.map((key) => [key, body?.[key]]).filter(([, v]) => v !== undefined));
    const p = ctx.a.portfolioManager.plan(asked);
    if (p.refusal) return p;
    const reports = { none: "Its report is kept with its run, and sent nowhere.", github: `Its report is written on ${asked.repo}#${asked.issue}, with the token your resolver reads.`, webhook: "Its report is sent to the webhook your resolver reads." }[p.channel];
    return {
      target: ctx.a.paths.triggersPath,
      payload: { asked, digest: p.digest },
      plan: { project: p.project },
      // Every file it writes, before the Confirm: the changed ones as their diff, the flow's own in full, folded under its name.
      diff: raw([
        ...p.steps.filter((s) => s.file).map((s) => diffHtmlOf(s.before, s.after, { file: s.file })),
        ...p.files.map((f) => html`<details class="wf-fold"><summary>${ui.icon("chev-r", { size: "sm" })}<b>${MANAGER_NAME}/skills/${MANAGER_NAME}/${f.name}</b><span>${(Buffer.byteLength(f.text) / 1000).toFixed(1)} KB${f.before.text === null ? ", new" : f.before.text === f.text ? ", as it is" : ", replaced"}</span></summary><div class="wf-fold__b">${textHtml(f.text)}</div></details>`),
      ]),
      summary: [
        "Set up the portfolio manager",
        `It writes ${p.steps.map((s) => s.said).join("; ")}.`,
        `Every Monday at 06:00 UTC it reads what each project spent and delivered, and writes a plan of weights. pi-dispatch works out the dollars and holds them inside the envelope.`,
        `Each run is paid from ${p.project}, and holds ${p.capMicros === null ? "no limit of its own, because this deployment has no limit per job" : `up to ${usd(p.capMicros)} until it ends`}.`,
        ...(p.capMicros !== null && p.floorMicros < p.capMicros ? [`${p.project} keeps ${usd(p.floorMicros)}, less than one run holds. A plan that gives it nothing more would stop the manager.`] : []),
        ...(p.floorKept ? [`${p.project} has a higher floor already, ${usd(p.floorMicros)}, and keeps it.`] : []),
        reports,
        ...(p.channel === "none" ? [] : [`Where a machine lets jobs reach only listed hosts, add ${p.channel === "github" ? "api.github.com" : "the webhook's host"} to them.`]),
        ...(p.steps.some((s) => s.step === "envelope") ? ["Every machine with an envelope needs this new one: one with another copy refuses its jobs until it has it."] : []),
        "Its flow is written on this machine. Another machine that runs its schedule needs the same folder.",
        "Audited as portfolio-manager-setup, with your name.",
      ],
    };
  },
  async apply(entry, ctx) {
    const { asked, digest } = entry.payload ?? {};
    if (typeof digest !== "string") return { invalid: `This confirmation holds no set-up. ${NOTHING}` };
    return ctx.a.portfolioManager.write(asked, digest);
  },
};

const splitRemoveAction = {
  name: "split-remove", kind: "split-remove", paid: false, bulk: false, needs: ["portfolioManager"],
  async preview(body, ctx) {
    const no = operatorOnly(ctx, "removes the budget split");
    if (no) return no;
    const got = await ctx.a.portfolioManager.readSplit();
    if (got.state === "refused") return { refusal: `The split is not removed: ${got.why}. ${NOTHING}`, status: got.unread ? 503 : 409 };
    if (got.state === "none") return { unchanged: "There is no split to remove." };
    return {
      target: "alloc:plan",
      payload: { digest: splitDigestOf(got.split) },
      plan: {},
      summary: [
        "Remove the budget split",
        "No project is held to a share any more. Every other cap stays: the day's, the week's and each project's own.",
        `None of the ${plural(got.machines, "machine")} this console can see names an envelope. One that is off and still names one writes the split again when it starts.`,
        ...(got.silent.length > 0 ? [`${got.silent.join(", ")} ${got.silent.length === 1 ? "does" : "do"} not say, which a version from before the split does not.`] : []),
        "The history of plans stays.",
        "Audited as split-remove, with your name.",
      ],
    };
  },
  async apply(entry, ctx) {
    const got = await ctx.a.portfolioManager.readSplit();
    if (got.state === "refused") return { invalid: `The split is not removed: ${got.why}. ${NOTHING}` };
    if (got.state === "none" || splitDigestOf(got.split) !== entry.payload?.digest) return { invalid: `The split changed since this preview. ${NOTHING} Look again.` };
    return ctx.a.portfolioManager.removeSplit(got.split);
  },
};

export const SPEND_ACTIONS = Object.freeze([restoreAction, managerAction, splitRemoveAction]);

/** The writes of the plans file and of the model checks', through `actions.mjs`' one pipeline for a file (`fileAction`), which hands itself in. */
export function planFileActions({ fileAction }) {
  const held = (ctx) => ctx.a.rm.readSubscriptions({ subscriptionsPath: ctx.a.paths.subscriptionsPath, fs: ctx.fs });
  const target = (ctx) => ctx.a.paths.subscriptionsPath;
  const write = (p, ctx, { fs, expect }) => ctx.a.rm.writeSubscriptions({ subscriptionsPath: ctx.a.paths.subscriptionsPath, mutate: p.mutate, fs, expect });
  const keep = (p) => ({ id: p.id, was: p.was ?? null, back: p.back ?? null });
  return [
    fileAction({ name: "plan-save", kind: "plan-save", build: (body, ctx) => operatorOnly(ctx, "changes the plans") ?? planPlanSave(Object.fromEntries(PLAN_FORM_FIELDS.map((key) => [key, body[key]])), held(ctx)), target, write, keep }),
    fileAction({ name: "plan-remove", kind: "plan-remove", build: (body, ctx) => operatorOnly(ctx, "changes the plans") ?? planPlanRemove(typeof body?.id === "string" ? body.id : "", held(ctx)), target, write, keep }),
    fileAction({
      name: "model-checks-save", kind: "model-checks-save",
      build: (body, ctx) => operatorOnly(ctx, "changes the model checks") ?? planModelChecks(Object.fromEntries(MODEL_CHECKS_FIELDS.map((key) => [key, body[key]])), readModelChecks({ dir: ctx.config?.dir, fs: ctx.fs })),
      target: (ctx) => modelChecksPath(ctx.config?.dir), write: (p, ctx, { fs, expect }) => ctx.a.rm.writeModelProposals({ path: modelChecksPath(ctx.config?.dir), text: p.text, fs, expect }), keep: (p) => ({ back: p.back, next: p.next }),
    }),
  ];
}

export const SPEND_WRITE_RULES = Object.freeze({
  "dollar-counter-restore": {
    fields: ["window"], danger: false,
    undo: () => "A counter is not lowered from here: money that was spent stays counted until its window ends.",
    inverse: () => null,
    confirmLabel: (out) => `Raise it to ${usd(out.plan.to)}`,
    done: (out) => `Raised ${WINDOW_WORDS[out.plan.window].its} spend counter to ${usd(out.plan.to)}`,
  },
  "plan-save": {
    fields: PLAN_FORM_FIELDS, danger: false,
    undo: (out) => (out.plan.was === null ? `Remove ${out.plan.id} again` : out.plan.back ? `Change ${out.plan.id} back` : "Change it back in the file: it had more limits than the form holds."),
    inverse: (out) => (out.plan.was === null ? { action: "plan-remove", body: { id: out.plan.id } } : out.plan.back ? { action: "plan-save", body: { ...out.plan.back, was: out.plan.id } } : null),
    confirmLabel: (out) => `${out.plan.was === null ? "Add" : "Change"} ${out.plan.id}`,
    done: (out) => `${out.plan.was === null ? "Added" : "Changed"} the plan ${out.plan.id}`,
  },
  "plan-remove": {
    fields: ["id"], danger: true,
    undo: (out) => (out.plan.back === null ? "It has more limits than the form holds: add it again in the file." : `Add ${out.plan.id} again`),
    inverse: (out) => { if (out.plan.back === null) return null; const { was, ...back } = out.plan.back; return { action: "plan-save", body: back }; },
    confirmLabel: (out) => `Remove ${out.plan.id}`,
    done: (out) => `Removed the plan ${out.plan.id}`,
  },
  "model-checks-save": {
    fields: MODEL_CHECKS_FIELDS, danger: false,
    undo: (out) => (out.plan.back === null ? "Change it back in the file: it had more lines than the form takes." : "Put the checks back as they were, while nobody changed them since"),
    inverse: (out) => (out.plan.back === null ? null : { action: "model-checks-save", body: { ...out.plan.back, seen: out.plan.next } }),
    confirmLabel: () => "Save the checks",
    done: () => "Saved the model checks",
  },
  "portfolio-manager-setup": {
    fields: MANAGER_FIELDS, danger: false,
    undo: () => "Turn it off on this page: delete its schedule. Its project and its floor stay.",
    inverse: () => null,
    confirmLabel: () => "Set it up",
    done: (out) => `Set up the portfolio manager, paid from ${out.plan.project}`,
  },
  "split-remove": {
    fields: [], danger: true,
    undo: () => "A split comes back when a machine names an envelope again, from its default weights.",
    inverse: () => null,
    confirmLabel: () => "Remove the split",
    done: () => "Removed the budget split",
  },
});
