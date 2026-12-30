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
import { chooseLogins, isLoginGroupName, storedOnlyLogins } from "@edgehero/pi-dispatch/login-limits";
import { SUBSCRIPTION_ROUTE_PROVIDERS, subscriptionRoute } from "@edgehero/pi-dispatch/subscription-routes";
import { goesOtherWay } from "./login-how.mjs";
import { choiceParts, choiceSaid, choiceWord, onlyChoice } from "./login-words.mjs";
import { runsNoModel } from "./login-reach.mjs";
import { capText, isNoLimit } from "./no-limit-words.mjs";
import { listed } from "./words.mjs";
import { leavesOut, levelAt, projectsOfEntry } from "./login-holds.mjs";
import { confirmOf, triggerEntryDigest } from "./trigger-edit-core.mjs";
import { writeInputs } from "./read-model.mjs";
import { projectAt, projectPlan, projectsPlanned, triggerToMark } from "./write-plans.mjs";

export const planName = (provider) => subscriptionRoute(provider).name;

/** What a form asks, `{ provider, login }`, the login as `choiceWord` writes one, or a refusal. `only` is the form's own tick beside a login's id. */
export function loginChoiceOf({ provider, login, only }) {
  if (only !== undefined && ![true, false, "true", "false", "on", ""].includes(only)) return { refusal: "only must be a tick or nothing. Nothing was changed.", status: 400 };
  const ticked = only === true || only === "true" || only === "on";
  if (!SUBSCRIPTION_ROUTE_PROVIDERS.includes(provider)) return { refusal: `provider must be one of ${SUBSCRIPTION_ROUTE_PROVIDERS.join(", ")}. Nothing was changed.`, status: 400 };
  if ((login === "" || login === null) && ticked) return { refusal: "Only this login needs a login: choose the one its work may use, or take the tick off. Nothing was changed.", status: 400 };
  if (login === "" || login === null) return { provider, login: null };
  const parts = typeof login === "string" ? choiceParts(login) : null;
  if (parts === null || (parts.group !== null ? !isLoginGroupName(parts.group) : !LOGIN_ID_RE.test(parts.login))) return { refusal: "login must be the id of a login or a group of them, or empty for no choice. Nothing was changed.", status: 400 };
  // A group holds the work to its own logins already, so the tick beside it says nothing more.
  return { provider, login: ticked && parts.group === null ? onlyChoice(parts.login) : login };
}

/** `level`'s two fields with the choice made: `{ before, fields }`, or null where it is so already. */
function chosen(level, { provider, login }) {
  const before = choiceWord(level, provider);
  if (before === login) return null;
  const without = (map) => { const { [provider]: _was, ...others } = map ?? {}; return others; };
  const parts = choiceParts(login), logins = storedLogins(parts.login === null ? without(level?.logins) : { ...without(level?.logins), [provider]: parts.login });
  const only = storedOnlyLogins(parts.group !== null ? { ...without(level?.onlyLogins), [provider]: parts.group } : parts.only ? { ...without(level?.onlyLogins), [provider]: true } : without(level?.onlyLogins));
  return { before, fields: { ...(logins ? { logins } : {}), ...(only ? { onlyLogins: only } : {}) } };
}
/** `level` without the two, for the fields of `chosen` to stand in their place. */
const unchosen = ({ logins: _logins, onlyLogins: _only, ...rest } = {}) => rest;

/**
 * What an automation and its project come to for `provider` after a change: `{ login, may }` as the worker works it out, `may` null for no limit; or a refusal in a
 * person's words, since every job of it would be refused for that before it starts. `whose` is the one that changes.
 */
export function limitsAfter({ automation = null, project = null, groups, provider, whose }) {
  const got = chooseLogins({ automation: levelAt(automation, provider), project: levelAt(project, provider), groups });
  if (got.refused === "login-group-unknown") return { refusal: groupProblem(got.group, groups, provider) };
  if (got.refused !== undefined) {
    const held = choiceSaid(choiceWord(project, provider)), own = choiceSaid(choiceWord(automation, provider));
    return { refusal: `${project?.id ?? "Its project"} holds its work to ${held}, and that leaves ${own} out: every job of ${whose} would be refused. An automation can only narrow what its project allows. Nothing was changed.` };
  }
  return { login: got.logins[provider] ?? null, may: got.allowed[provider] ?? null };
}
const groupProblem = (name, groups, provider) => (Object.hasOwn(groups, name) ? `The group ${name} holds logins of ${planName(groups[name].provider)}, not of ${planName(provider)}. Nothing was changed.` : `There is no group ${name} any more. Reload the page. Nothing was changed.`);

const same = (whose, { provider, login }) => ({ unchanged: login === null ? `${whose} chooses no ${planName(provider)} login; nothing was changed` : `${whose} runs on ${choiceSaid(login)} already; nothing was changed` });
const title = (whose, { provider, login }) => (login === null ? `Take away the ${planName(provider)} login ${whose} chose` : `Run ${whose} on ${choiceSaid(login)}`);
const said = (jobs, { provider, login }, behind, groups = {}) => [
  login === null ? `${jobs} use ${behind} for ${planName(provider)} again` : choiceParts(login).group !== null ? `${jobs} run on the logins of the group ${choiceParts(login).group}${goesOtherWay(groups[choiceParts(login).group]) ? "" : ", the first of them first"}, and those plans pay, where they use ${planName(provider)}. No API key and no other login takes their place` : `${jobs} run on ${choiceParts(login).login}, and its plan pays, where they use ${planName(provider)}. No API key takes its place: where it cannot be used they wait or are refused`,
  "Jobs in line take it when they start. A job that started stays on the login it has, and so do its later attempts and the run after an answer",
];

/** Plan project `params.id`'s choice: `{ plan }`, `{ unchanged }` or `{ refusal }`. */
export function planProjectLogin({ params, paths, env, groups = {}, fs = nodeFs }) {
  const at = projectAt(paths, params.id, fs);
  if (at.refusal) return { refusal: at.refusal };
  const { cur } = at;
  const edit = chosen(cur, params);
  if (edit === null) return same(cur.id, params);
  // An Undo (`was`, what its own change chose) puts nothing back over a choice somebody made since.
  if (params.was !== undefined && params.was !== edit.before) return { refusal: `${cur.id}'s ${planName(params.provider)} login was changed again since: it is ${choiceSaid(edit.before) ?? "no choice of its own"} now. This Undo would take that away. Nothing was changed.`, status: 409 };
  const after = { ...unchosen(cur), ...edit.fields }, held = limitsAfter({ project: after, groups, provider: params.provider, whose: cur.id });
  if (held.refusal) return { refusal: held.refusal, status: 409 };
  const mutate = (rows) => rows.map((p) => (p.id === cur.id ? after : p));
  const judged = projectsPlanned(paths, env, mutate, fs);
  if (judged.refusal) return judged;
  return projectPlan({
    paths, env, mutate, planned: judged.planned, fs, title: title(cur.id, params),
    // Which automations change and which keep a login of their own is the preview's to name (`projectChoiceLines`, login-actions.mjs).
    message: said(`The jobs of ${cur.id}`, params, "their machine's default login, or an API key where it has none,", groups).join("\n"),
    extra: { level: "project", project: cur.id, provider: params.provider, login: params.login, before: edit.before, starts: held.login, may: held.may },
  });
}

/** The projects whose own hold leaves the choice of an automation of every repository out, in a sentence, or null: its jobs start for the others. */
export function leftOutLine(row, level, projects, groups, provider) {
  const out = leavesOut(level, projects.filter((one) => one !== null), groups, provider);
  if (out.length === 0) return null;
  const cut = (names) => listed(names.length > 5 ? [...names.slice(0, 4), `${names.length - 4} more`] : names);
  const gone = out.filter((one) => one.refused === "login-group-unknown").map(({ project, group }) => `${project.id} (the group ${group})`), held = out.filter((one) => one.refused !== "login-group-unknown").map(({ project }) => `${project.id} (${choiceSaid(choiceWord(project, provider))})`);
  return [
    ...(held.length === 0 ? [] : [`${cut(held)} ${held.length === 1 ? "holds its" : "hold their"} work to other logins: the jobs of ${row} for ${held.length === 1 ? "it" : "them"} are refused before they start`]),
    ...(gone.length === 0 ? [] : [`${cut(gone)} ${gone.length === 1 ? "names a group that is not there" : "name groups that are not there"}: every job for ${gone.length === 1 ? "it" : "them"} is refused before it starts`]),
  ].join(". ");
}

/**
 * Plan automation `params.index`'s own choice, which its project's hold can leave out. `projects` are the projects as their loader reads them,
 * null where that file could not be read. It is one of the files the confirm is held to: a project held to another login meanwhile is asked again.
 */
export function planTriggerLogin({ params, paths, groups = {}, projects = [], fs = nodeFs }) {
  const { index, pageDigest } = params;
  const found = triggerToMark({ index, pageDigest, paths, surface: "console", fs });
  if (found.refusal) return found;
  const { entry, row } = found, expect = [...found.expect, ...writeInputs({ paths: [paths.projectsFile], fs })];
  const edit = chosen(entry.run, params);
  if (edit === null) return same(row, params);
  const marked = (t) => {
    return { ...t, run: { ...unchosen(t.run), ...edit.fields } };
  };
  // Its project, where the file says which: one whose events come from anywhere is judged by each job's own when it starts.
  const reached = projectsOfEntry(entry, projects ?? []), after = marked(entry).run;
  const held = limitsAfter({ automation: after, project: reached.length === 1 ? reached[0] : null, groups, provider: params.provider, whose: row });
  if (held.refusal) return { refusal: held.refusal, status: 409 };
  return {
    plan: {
      level: "automation", index, row, provider: params.provider, login: params.login, before: edit.before, starts: held.login, may: held.may,
      after: triggerEntryDigest(marked(entry)),
      mutate: (raw) => raw.map((t, i) => (i === index ? marked(t) : t)),
      target: paths.triggersPath, expect,
      ...confirmOf(title(row, params), [
        ...said(`The jobs of ${row}`, params, "their project's login, or their machine's default,", groups),
        ...(projects === null ? ["The projects file could not be read, so whether a project allows this is not known. Where it does not, those jobs are refused before they start"] : reached.length === 1 ? [] : [leftOutLine(row, after, reached, groups, params.provider)].filter((line) => line !== null)),
      ].join("\n")),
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
