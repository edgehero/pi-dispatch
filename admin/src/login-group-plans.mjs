/**
 * A person's change of the groups of logins (issue #1778, REQ-LOGIN-LIMITS): `loginGroups` in the triggers file, planned and not written. A
 * group is a name for some logins of one provider in an order, and work that names it may use those and no other (login-limits.mjs).
 *
 * IT DECIDES WHO PAYS, for every automation and project that names it, so it is a person's alone: no tool, chat or agent plans one. A group
 * that something names is not deleted: its jobs would be refused, by a name nobody has any more. And the preview says whose work changes,
 * which of its logins go away for it, and whom the change leaves with none.
 */
import { createHash } from "node:crypto";
import * as nodeFs from "node:fs";
import { automationName } from "@edgehero/pi-dispatch/automation-name";
import { LOGIN_ID_RE } from "@edgehero/pi-dispatch/login-choice";
import { isLoginGroupName, LOGIN_GROUP_LOGINS_MAX, LOGIN_GROUPS_MAX, validateLoginGroups } from "@edgehero/pi-dispatch/login-limits";
import { SUBSCRIPTION_ROUTE_PROVIDERS } from "@edgehero/pi-dispatch/subscription-routes";
import { leftOutOf, mayUse } from "./login-holds.mjs";
import { planName } from "./login-plans.mjs";
import { confirmOf } from "./trigger-edit-core.mjs";
import { writeInputs } from "./read-model.mjs";
import { listed } from "./words.mjs";

export const LOGIN_GROUP_OPS = Object.freeze(["new", "change", "delete"]);
export const LOGIN_GROUP_FIELDS = Object.freeze(["op", "name", "provider", "logins", "expected"]);
const NOTHING = "Nothing was changed.";
const NAMED_MAX = 4;
const refuse = (words, status = 400) => ({ refusal: `${words} ${NOTHING}`, status });
const few = (names) => listed(names.length > NAMED_MAX + 1 ? [...names.slice(0, NAMED_MAX), `${names.length - NAMED_MAX} more`] : names);
export const loginGroupDigest = (group) => createHash("sha256").update(JSON.stringify([group.provider, ...group.logins])).digest("hex");

/** The groups of a triggers document as its loader reads them, or null where it refuses them. */
export function groupsOf(raw) {
  try { return validateLoginGroups(raw?.loginGroups); } catch { return null; }
}

/** Every automation and project that names the group `name`, for `provider` alone where one is asked: `{ automations: [{ index, name, entry }], projects: [row] }`. */
export function groupUses({ triggers, projects }, name, provider = null) {
  const names = (level) => Object.entries(level?.onlyLogins ?? {}).some(([of, group]) => group === name && (provider === null || of === provider));
  return { automations: (triggers ?? []).flatMap((entry, index) => (names(entry?.run) ? [{ index, name: automationName(entry, index, () => `Row ${index + 1}`), entry }] : [])), projects: (projects ?? []).filter(names) };
}

/** The logins a form sends: a list, or one text with a comma or a space between them. */
const loginsOf = (value) => (typeof value === "string" ? value.split(/[\s,]+/).filter(Boolean) : value);

function asked(body) {
  const { op, name, provider, expected, logins: given } = body ?? {};
  if (!LOGIN_GROUP_OPS.includes(op)) return refuse("op must be new, change or delete.");
  if (!isLoginGroupName(name)) return refuse("A group's name is a lowercase letter, then letters, digits, dash and underscore, at most 32 characters.");
  if (op !== "new" && (typeof expected !== "string" || !/^[a-f0-9]{64}$/.test(expected))) return refuse("expected must be the group as its page drew it, a 64-hex digest.");
  if (op === "delete") return { op, name, expected };
  if (op === "new" && !SUBSCRIPTION_ROUTE_PROVIDERS.includes(provider)) return refuse(`provider must be one of ${SUBSCRIPTION_ROUTE_PROVIDERS.join(", ")}.`);
  const logins = loginsOf(given);
  if (!Array.isArray(logins) || logins.length === 0 || logins.length > LOGIN_GROUP_LOGINS_MAX || !logins.every((id) => typeof id === "string" && LOGIN_ID_RE.test(id)) || new Set(logins).size !== logins.length) return refuse(`A group holds 1 to ${LOGIN_GROUP_LOGINS_MAX} different logins. Tick at least one.`);
  return { op, name, logins, ...(op === "new" ? { provider } : { expected }) };
}

/**
 * Plan a group's change: `{ plan }`, `{ unchanged }` or `{ refusal }`. `projects` are the projects as their loader reads them, or null where
 * that file could not be read: then what names a group is not known, and none is made, changed or deleted.
 */
export function planLoginGroup({ body, paths, projects, fs = nodeFs }) {
  const ask = asked(body);
  if (ask.refusal) return ask;
  const { op, name } = ask;
  const expect = writeInputs({ paths: [paths.triggersPath, ...(paths.projectsFile ? [paths.projectsFile] : [])], fs });
  let raw;
  try { raw = JSON.parse(String(expect[0].text)); } catch { return refuse("The triggers file could not be read, so its groups can't be changed here.", 409); }
  const groups = groupsOf(raw);
  if (groups === null) return refuse("The groups in the triggers file do not load. Correct the file first.", 409);
  const had = Object.hasOwn(groups, name) ? groups[name] : null;
  if (op === "new" && had !== null) return refuse(`There is a group ${name} already.`, 409);
  if (op === "new" && Object.keys(groups).length >= LOGIN_GROUPS_MAX) return refuse(`There are ${LOGIN_GROUPS_MAX} groups already, which is the most.`, 409);
  if (op !== "new" && had === null) return refuse(`There is no group ${name} any more. Reload the page.`, 409);
  if (op !== "new" && loginGroupDigest(had) !== ask.expected) return refuse(`The group ${name} changed since the page drew it. Reload the page and do it again.`, 409);
  if (projects === null) return refuse("The projects file could not be read, so which of them use this group is not known.", 409);
  // Who names it for another provider than its logins are of is no use of it: that work is refused, and only deleting it is held to that too.
  const uses = groupUses({ triggers: raw.triggers, projects }, name, op === "delete" ? null : had?.provider ?? ask.provider), who = [...uses.automations.map((one) => one.name), ...uses.projects.map((one) => one.id)];
  if (op === "delete" && who.length > 0) return refuse(`${few(who)} ${who.length === 1 ? "uses" : "use"} the group ${name}, and ${who.length === 1 ? "its" : "their"} jobs would be refused without it. Choose other logins there first.`, 409);
  const after = op === "delete" ? null : Object.freeze({ provider: had?.provider ?? ask.provider, logins: ask.logins });
  if (had !== null && after !== null && loginGroupDigest(had) === loginGroupDigest(after)) return { unchanged: `The group ${name} holds those logins in that order already; nothing was changed` };
  const next = { ...groups };
  if (after === null) delete next[name]; else next[name] = after;
  const title = op === "new" ? `Make the group ${name} of ${planName(after.provider)} logins` : op === "delete" ? `Delete the group ${name}` : `Change the group ${name}`;
  return {
    plan: {
      op, name, provider: (after ?? had).provider, before: had === null ? null : [...had.logins], after: after === null ? null : [...after.logins], digest: after === null ? null : loginGroupDigest(after), uses: who,
      mutate: (rows) => rows,
      mutateDocument: (doc) => { const { loginGroups: _was, ...rest } = doc; return Object.keys(next).length === 0 ? rest : { ...rest, loginGroups: next }; },
      target: paths.triggersPath, expect,
      ...confirmOf(title, linesOf({ op, name, had, after, uses, who, raw, was: groups, groups: next, projects }).join("\n")),
    },
  };
}

/** Whom the group as it becomes leaves with no login at all: one that names it and whose project allows none of it, or whose project names it and leaves the own choice out. */
const leftOut = ({ name, uses, raw, groups, projects, provider }) => leftOutOf({ triggers: raw.triggers, residents: raw.residents, projects, groups, provider })
  .filter((one) => uses.automations.some((used) => one.kind === "automation" && used.index === one.index) || one.projects.some((id) => uses.projects.some((row) => row.id === id)));

function linesOf({ op, name, had, after, uses, who, raw, was: groupsWere, groups, projects }) {
  if (op === "delete") return ["Nothing uses it, so no job changes"];
  const order = after.logins.length === 1 ? `It holds ${after.logins[0]} alone: when its plan is full, the work waits` : `In this order: ${after.logins.join(", then ")}. New work starts on ${after.logins[0]}`;
  const narrow = after.logins.length === 1 ? [] : ["When a plan is full, a job goes on with the next of them only on a machine whose own list of next logins has both. A group opens no login by itself"];
  const provider = after.provider, all = groupUses({ triggers: raw.triggers, projects }, name), others = [...all.automations.filter((one) => !uses.automations.some((used) => used.index === one.index)).map((one) => one.name), ...all.projects.filter((row) => !uses.projects.includes(row)).map((row) => row.id)];
  const apart = others.length === 0 ? [] : [`${few(others)} ${others.length === 1 ? "names" : "name"} it for another provider, and ${others.length === 1 ? "its" : "their"} jobs stay refused`];
  if (who.length === 0) return [order, ...narrow, ...apart, op === "new" ? "Nothing uses it until a project or an automation chooses it" : "Nothing uses it, so no job changes"];
  const was = had?.logins ?? [], gone = was.filter((id) => !after.logins.includes(id)), more = after.logins.filter((id) => !was.includes(id));
  // Whom this change leaves out, and not whom something left out already: a group that was missing left everyone out who names it.
  const at = { name, uses, raw, projects, provider }, before = had === null ? [] : leftOut({ ...at, groups: groupsWere }), is = (one) => (row) => row.kind === one.kind && row.index === one.index && row.name === one.name;
  const out = leftOut({ ...at, groups }).map((one) => ({ ...one, projects: one.projects.filter((id) => !(before.find(is(one))?.projects ?? []).includes(id)) })).filter((one) => one.projects.length > 0 || !before.some(is(one)));
  const shut = out.filter((one) => one.whole), wide = out.filter((one) => !one.whole), started = shut.filter((one) => one.kind === "resident"), jobs = shut.filter((one) => one.kind !== "resident");
  const shutOut = leftOut({ ...at, groups }).filter((one) => one.whole && one.kind === "automation"), rows = [...uses.automations, ...uses.projects.map((row) => ({ name: row.id }))].filter((one) => !shutOut.some((none) => none.index === one.index));
  // Whom a login can pay for, or could: what its project leaves out never paid for it.
  const pays = (ids, by) => [...uses.automations.filter((one) => { const may = mayUse(one.entry, projects, by, provider); return ids.some((id) => may.has(id)); }), ...uses.projects.map((row) => ({ name: row.id }))].map((one) => one.name), paid = pays(more, groups), lost = pays(gone, groupsWere);
  const again = rows.filter((one) => one.entry === undefined || one.entry.off !== true).map((one) => one.name), names = (rows) => few(rows.map((one) => one.name));
  return [
    order, ...narrow, ...apart,
    ...(op === "new" && again.length > 0 ? [`${few(again)} ${again.length === 1 ? "names" : "name"} it already, and ${again.length === 1 ? "its" : "their"} jobs were refused without it: they start again`] : []),
    ...(more.length === 0 || paid.length === 0 ? [] : [`${listed(more)} can pay for ${few(paid)} from now on`]),
    ...(gone.length === 0 || lost.length === 0 ? [] : [`${listed(gone)} ${gone.length === 1 ? "pays" : "pay"} no more for ${few(lost)}`]),
    ...(jobs.length === 0 ? [] : [`${names(jobs)} ${jobs.length === 1 ? "has" : "have"} no login left then, since ${jobs.length === 1 ? "its project allows" : "their projects allow"} none of these: ${jobs.length === 1 ? "its" : "their"} jobs are refused before they start`]),
    ...(started.length === 0 ? [] : [`${names(started)} ${started.length === 1 ? "has" : "have"} no login left then: ${started.length === 1 ? "it does" : "they do"} not start again`]),
    ...wide.map((one) => `${one.name} has no login left then for ${listed(one.projects)}: those jobs are refused before they start, and its others go on`),
    "Jobs in line take it when they start. A job that started stays on the login it has, and so do its later attempts and the run after an answer",
  ];
}
