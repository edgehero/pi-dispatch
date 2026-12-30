/**
 * Which login a project's or an automation's work runs on (`logins` in projects.json, `run.logins` in triggers.json), planned and
 * not written (issue #1605, REQ-WORK-LOGINS): one provider at a time, chosen by the login's id or taken away. The file is judged by
 * its own loader. It decides who pays, so it is a person's alone: no tool plans one (`action-policy.mjs`).
 *
 * And whether an automation's jobs may go on with the credit that comes with their login's plan (`run.planCredit`, issue #1606,
 * REQ-PLAN-CREDIT), the same person's choice on the same page.
 */
import * as nodeFs from "node:fs";
import { LOGIN_ID_RE, storedLogins } from "@edgehero/pi-dispatch/login-choice";
import { SUBSCRIPTION_ROUTE_PROVIDERS, subscriptionRoute } from "@edgehero/pi-dispatch/subscription-routes";
import { runsNoModel } from "./login-reach.mjs";
import { capText, isNoLimit } from "./no-limit-words.mjs";
import { confirmOf, triggerEntryDigest } from "./trigger-edit-core.mjs";
import { projectAt, projectPlan, projectsPlanned, triggerToMark } from "./write-plans.mjs";

export const planName = (provider) => subscriptionRoute(provider).name;

/** What a form asks, `{ provider, login }` with null for no choice, or a refusal. */
export function loginChoiceOf({ provider, login }) {
  if (!SUBSCRIPTION_ROUTE_PROVIDERS.includes(provider)) return { refusal: `provider must be one of ${SUBSCRIPTION_ROUTE_PROVIDERS.join(", ")}. Nothing was changed.`, status: 400 };
  if (login === "" || login === null) return { provider, login: null };
  if (typeof login !== "string" || !LOGIN_ID_RE.test(login)) return { refusal: "login must be the id of a login, or empty for no choice. Nothing was changed.", status: 400 };
  return { provider, login };
}

/** `held` with the choice made, or null where it is so already. */
function chosen(held, { provider, login }) {
  const before = held?.[provider] ?? null;
  if (before === login) return null;
  const { [provider]: _was, ...others } = held ?? {};
  return { before, logins: storedLogins(login === null ? others : { ...others, [provider]: login }) };
}

const same = (whose, { provider, login }) => ({ unchanged: login === null ? `${whose} chooses no ${planName(provider)} login; nothing was changed` : `${whose} runs on ${login} already; nothing was changed` });
const title = (whose, { provider, login }) => (login === null ? `Take away the ${planName(provider)} login ${whose} chose` : `Run ${whose} on ${login}`);
const said = (jobs, { provider, login }, behind) => [
  login === null ? `${jobs} use ${behind} for ${planName(provider)} again` : `${jobs} run on ${login}, and its plan pays, where they use ${planName(provider)}. No API key takes its place: where it cannot be used they wait or are refused`,
  "Jobs in line take it when they start. A job that started stays on the login it has, and so do its later attempts and the run after an answer",
];

/** Plan project `params.id`'s choice: `{ plan }`, `{ unchanged }` or `{ refusal }`. */
export function planProjectLogin({ params, paths, env, fs = nodeFs }) {
  const at = projectAt(paths, params.id, fs);
  if (at.refusal) return { refusal: at.refusal };
  const { cur } = at;
  const edit = chosen(cur.logins, params);
  if (edit === null) return same(cur.id, params);
  // An Undo (`was`, what its own change chose) puts nothing back over a choice somebody made since.
  if (params.was !== undefined && params.was !== edit.before) return { refusal: `${cur.id}'s ${planName(params.provider)} login was changed again since: it is ${edit.before ?? "no choice of its own"} now. This Undo would take that away. Nothing was changed.`, status: 409 };
  const { logins: _was, ...kept } = cur;
  const mutate = (rows) => rows.map((p) => (p.id === cur.id ? { ...kept, ...(edit.logins ? { logins: edit.logins } : {}) } : p));
  const judged = projectsPlanned(paths, env, mutate, fs);
  if (judged.refusal) return judged;
  return projectPlan({
    paths, env, mutate, planned: judged.planned, fs, title: title(cur.id, params),
    // Which automations change and which keep a login of their own is the preview's to name (`projectChoiceLines`, login-actions.mjs).
    message: said(`The jobs of ${cur.id}`, params, "their machine's default login, or an API key where it has none,").join("\n"),
    extra: { level: "project", project: cur.id, provider: params.provider, login: params.login, before: edit.before },
  });
}

/** Plan automation `params.index`'s own choice, which wins over its project's. */
export function planTriggerLogin({ params, paths, fs = nodeFs }) {
  const { index, pageDigest } = params;
  const found = triggerToMark({ index, pageDigest, paths, surface: "console", fs });
  if (found.refusal) return found;
  const { entry, row, expect } = found;
  const edit = chosen(entry.run?.logins, params);
  if (edit === null) return same(row, params);
  const marked = (t) => {
    const { logins: _was, ...run } = t.run ?? {};
    return { ...t, run: edit.logins ? { ...run, logins: edit.logins } : run };
  };
  return {
    plan: {
      level: "automation", index, row, provider: params.provider, login: params.login, before: edit.before,
      after: triggerEntryDigest(marked(entry)),
      mutate: (raw) => raw.map((t, i) => (i === index ? marked(t) : t)),
      target: paths.triggersPath, expect,
      ...confirmOf(title(row, params), said(`The jobs of ${row}`, params, "their project's login, or their machine's default,").join("\n")),
    },
  };
}

/** Why an automation can't be marked for the credit, or null: a run sets its own limit aside of it, so it needs one. */
export function creditMarkRefusal(on, run) {
  if (runsNoModel({ on, run })) return "It runs no model itself, so no plan pays for it.";
  if (run?.maxCostUsd === undefined || run.maxCostUsd === null) return "Set dollars a run first: each run sets that much aside of the credit.";
  return isNoLimit(run.maxCostUsd) ? "It has No limit, so it can't: set dollars a run first." : null;
}

/**
 * Plan automation `params.index`'s own word on the credit: on, off, or `null`, which takes that word away again, as an Undo of the first one
 * does. Turning it off needs nothing; putting it on needs dollars a run. Which credits it
 * then uses, and which it uses whatever the mark says, is what the machines publish: login-actions.mjs adds it (login-reach.mjs).
 */
export function planTriggerCredit({ params, paths, fs = nodeFs }) {
  const { index, pageDigest, on } = params;
  const found = triggerToMark({ index, pageDigest, paths, surface: "console", fs });
  if (found.refusal) return found;
  const { entry, row, expect } = found;
  // On is a mark of its own, and off is a word too (issue #1751): a credit for every automation is kept from it by that alone.
  const before = typeof entry.run?.planCredit === "boolean" ? entry.run.planCredit : null;
  if (before === on) return { unchanged: on === null ? `${row} says nothing of the included credit itself; nothing was changed` : `${row} ${on ? "may use" : "does not use"} the included credit already; nothing was changed` };
  const why = on ? creditMarkRefusal(entry.on, entry.run) : null;
  if (why !== null) return { refusal: `${why} Nothing was changed.` };
  const marked = (t) => {
    const { planCredit: _was, ...run } = t.run ?? {};
    return { ...t, run: on === null ? run : { ...run, planCredit: on } };
  };
  const lines = on
    ? [`When its login's plan is full, a job of it goes on with the credit that comes with that plan, on the same model. ${capText(entry.run.maxCostUsd)} a run at most, its own limit: that much is set aside first`,
      "Where that does not fit in what is left, or the login has no credit set up, it waits for the plan as now"]
    : ["A run at work on a credit goes on with it"];
  return {
    plan: {
      index, row, on, was: before, after: triggerEntryDigest(marked(entry)),
      mutate: (raw) => raw.map((t, i) => (i === index ? marked(t) : t)),
      target: paths.triggersPath, expect,
      ...confirmOf(on === null ? `Let ${row} follow what is set for every automation` : on ? `Let ${row} use the included credit when the plan is full` : `Stop ${row} from using the included credit`, lines.join("\n")),
    },
  };
}
