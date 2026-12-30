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
import { isLoginGroupName, LOGIN_GROUP_HOURS_MAX, LOGIN_GROUP_LOGINS_MAX, LOGIN_GROUPS_MAX, validateLoginGroups } from "@edgehero/pi-dispatch/login-limits";
import { SUBSCRIPTION_ROUTE_PROVIDERS } from "@edgehero/pi-dispatch/subscription-routes";
import { leftOutOf, mayUse } from "./login-holds.mjs";
import { goesOtherWay, oneOf } from "./login-how.mjs";
import { planName } from "./login-plans.mjs";
import { confirmOf } from "./trigger-edit-core.mjs";
import { writeInputs } from "./read-model.mjs";
import { windowText } from "./window-words.mjs";
import { listed } from "./words.mjs";

export const LOGIN_GROUP_OPS = Object.freeze(["new", "change", "delete"]);
/** One row of a group's hours as its form sends it: `from_0`, `to_0`, and so on. */
export const LOGIN_HOURS_BOXES = Object.freeze(["from", "to", "days", "tz", "first"]);
export const LOGIN_GROUP_FIELDS = Object.freeze(["op", "name", "provider", "logins", "expected", "prefer", "hours", ...Array.from({ length: LOGIN_GROUP_HOURS_MAX }, (_, i) => LOGIN_HOURS_BOXES.map((box) => `${box}_${i}`)).flat()]);
/** What a row of hours picks beside a login's id: no login's id is one of these, for the star. */
export const ROOM_FIRST = "*room", ORDER_FIRST = "*order", NO_HOURS = "*none";
const NOTHING = "Nothing was changed.";
const NAMED_MAX = 4;
const refuse = (words, status = 400) => ({ refusal: `${words} ${NOTHING}`, status });
const few = (names) => listed(names.length > NAMED_MAX + 1 ? [...names.slice(0, NAMED_MAX), `${names.length - NAMED_MAX} more`] : names);
export const loginGroupDigest = (group) => createHash("sha256").update(JSON.stringify([group.provider, ...group.logins, ...(group.prefer === undefined && group.hours === undefined ? [] : [{ prefer: group.prefer ?? null, hours: group.hours ?? null }])])).digest("hex");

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

/**
 * How the group chooses, `{ prefer?, hours? }` of what was asked, each absent where the request does not say: a request that says nothing of it leaves it. A form
 * sends a row's boxes, `first` empty for one that is not used and `NO_HOURS` for one that is taken away. `prefer` "order" and an empty list take them away too.
 */
function howAsked(body) {
  const said = (value) => (typeof value === "string" ? value.trim() !== "" : value !== undefined && !(Array.isArray(value) && value.length === 0));
  const prefer = body?.prefer, given = body?.hours, rows = Array.from({ length: LOGIN_GROUP_HOURS_MAX }, (_, i) => Object.fromEntries(LOGIN_HOURS_BOXES.map((box) => [box, body?.[`${box}_${i}`]])));
  const half = rows.findIndex((row) => !said(row.first) && (said(row.from) || said(row.to)));
  const loose = rows.findIndex((row) => !said(row.first) && !said(row.from) && !said(row.to) && (said(row.days) || said(row.tz)));
  if (loose >= 0) return refuse(`Row ${loose + 1} of the hours has ${said(rows[loose].days) ? "days" : "a time zone"} and no times. Say from when to when, or empty it.`);
  if (half >= 0) return refuse(`Row ${half + 1} of the hours has a time and does not say which login goes first then.`);
  const form = rows.some((row) => Object.values(row).some((value) => value !== undefined));
  const used = rows.map((row, i) => ({ ...row, at: i + 1 })).filter((row) => said(row.first) && row.first !== NO_HOURS);
  const hours = !form ? given : used.map(({ from = "", to = "", tz, days, first }) => ({
    from, to, ...(said(tz) ? { tz } : {}), ...(said(days) ? { days: typeof days === "string" ? days.split(/[\s,]+/).filter(Boolean) : days } : {}), ...(first === ROOM_FIRST ? { prefer: "room" } : first === ORDER_FIRST ? { prefer: "order" } : { first }),
  }));
  return { ...(prefer === undefined ? {} : { prefer }), ...(hours === undefined ? {} : { hours }), ...(form ? { rowsAt: used.map((row) => row.at) } : {}) };
}
/** `had`'s way to choose with what was asked over it, as the file stores it: its order is said by saying nothing. */
function howAfter(had, ask) {
  const prefer = ask.prefer ?? had?.prefer ?? "order", hours = ask.hours ?? had?.hours ?? [];
  return { ...(prefer === "order" ? {} : { prefer }), ...(Array.isArray(hours) && hours.length === 0 ? {} : { hours }) };
}

function asked(body) {
  const { op, name, provider, expected, logins: given } = body ?? {}, how = howAsked(body);
  if (!LOGIN_GROUP_OPS.includes(op)) return refuse("op must be new, change or delete.");
  if (!isLoginGroupName(name)) return refuse("A group's name is a lowercase letter, then letters, digits, dash and underscore, at most 32 characters.");
  if (op !== "new" && (typeof expected !== "string" || !/^[a-f0-9]{64}$/.test(expected))) return refuse("expected must be the group as its page drew it, a 64-hex digest.");
  if (op === "delete") return { op, name, expected };
  if (op === "new" && !SUBSCRIPTION_ROUTE_PROVIDERS.includes(provider)) return refuse(`provider must be one of ${SUBSCRIPTION_ROUTE_PROVIDERS.join(", ")}.`);
  const logins = loginsOf(given);
  if (!Array.isArray(logins) || logins.length === 0 || logins.length > LOGIN_GROUP_LOGINS_MAX || !logins.every((id) => typeof id === "string" && LOGIN_ID_RE.test(id)) || new Set(logins).size !== logins.length) return refuse(`A group holds 1 to ${LOGIN_GROUP_LOGINS_MAX} different logins. Tick at least one.`);
  return how.refusal ? how : { op, name, logins, ...how, ...(op === "new" ? { provider } : { expected }) };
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
  let after = null;
  // The file's own rule, so nothing is previewed that its loader refuses. It names the place in the file, which is not the reader's.
  if (op !== "delete") try { after = validateLoginGroups({ [name]: { provider: had?.provider ?? ask.provider, logins: ask.logins, ...howAfter(had, ask) } })[name]; }
  catch (error) { return refuse(ruleSaid(String(error.message), name, had?.provider ?? ask.provider, ask.rowsAt)); }
  if (had !== null && after !== null && loginGroupDigest(had) === loginGroupDigest(after)) return { unchanged: `The group ${name} is like that already; nothing was changed` };
  const next = { ...groups };
  if (after === null) delete next[name]; else next[name] = after;
  const title = op === "new" ? `Make the group ${name} of ${planName(after.provider)} logins` : op === "delete" ? `Delete the group ${name}` : `Change the group ${name}`;
  return {
    plan: {
      op, name, provider: (after ?? had).provider, before: had === null ? null : [...had.logins], after: after === null ? null : [...after.logins], digest: after === null ? null : loginGroupDigest(after), how: { before: howOf(had), after: howOf(after) }, uses: who,
      mutate: (rows) => rows,
      mutateDocument: (doc) => { const { loginGroups: _was, ...rest } = doc; return Object.keys(next).length === 0 ? rest : { ...rest, loginGroups: next }; },
      target: paths.triggersPath, expect,
      ...confirmOf(title, linesOf({ op, name, had, after, uses, who, raw, was: groups, groups: next, projects }).join("\n")),
    },
  };
}

/** The file's own refusal of a group, in a person's words: it names fields of the file, which the form does not. */
function ruleSaid(message, name, provider, rowsAt = null) {
  // A row that was left empty is not in the file, so the form's own number is said and not the file's.
  const at = /\.hours\[(\d+)\]/.exec(message), row = at === null ? null : `Row ${rowsAt?.[Number(at[1])] ?? Number(at[1]) + 1} of the hours`, where = row === null ? "" : `${row}: `;
  if (row !== null) for (const [says, words] of [["from must be \"HH:MM\"", "needs a start time, such as 22:00"], ["to must be \"HH:MM\"", "needs an end time, such as 07:00"], ["from and to must differ", "starts and ends at the same time, so it holds no hours. Give it another end"],
    ["not a valid IANA timezone", "has a time zone nobody knows. Write it as Europe/Amsterdam, or leave it empty for UTC"], ["weekday", "has a day that is not one. Write the days as mon, tue"], ["days must be", "has a day that is not one. Write the days as mon, tue"]]) if (message.includes(says)) return `${row} ${words}.`;
  if (message.includes("there is nothing to compare")) return `${where}A group with one login has no other to compare it with. Choose the order, or tick another login.`;
  if (message.includes("can't be \"room\"")) return `${where}${planName(provider)} does not say how much of a plan is left, so its logins can't go by the most room. Choose the order.`;
  if (message.includes(".first must be one of")) return `${where}The login that goes first then is not in the group. Tick it, or pick another one.`;
  return `${message.replaceAll(`loginGroups.${name}`, `The group ${name}`).replace(/\.hours\[(\d+)\]/, (_, i) => `, row ${rowsAt?.[Number(i)] ?? Number(i) + 1} of its hours`)}.`;
}

/** Whom the group as it becomes leaves with no login at all: one that names it and whose project allows none of it, or whose project names it and leaves the own choice out. */
const leftOut = ({ name, uses, raw, groups, projects, provider }) => leftOutOf({ triggers: raw.triggers, residents: raw.residents, projects, groups, provider })
  .filter((one) => uses.automations.some((used) => one.kind === "automation" && used.index === one.index) || one.projects.some((id) => uses.projects.some((row) => row.id === id)));

/** How a group chooses, as a request says it again: what an Undo sends. */
const howOf = (group) => (group === null ? null : { prefer: group.prefer ?? "order", hours: (group.hours ?? []).map((row) => ({ ...row })) });
/** One row of its hours in words. `may` are the logins the work may use of the group, and `roomy` whether any two of them can be compared. */
const hoursLine = (row, may, roomy = true) => `From ${windowText(row)}, ${row.first !== undefined && may.includes(row.first) ? `new work starts on ${row.first}` : row.prefer === "room" && roomy ? "new work starts on the one with the most room" : "they go in their order"}`;
/** Its hours in words, one line each, and which of two decides. */
const chooseLines = (group, may = group.logins, roomy = true) => ((group.hours ?? []).length === 0 ? [] : [...group.hours.map((row) => hoursLine(row, may, roomy)), ...(group.hours.length === 1 ? [] : ["The first of these hours that is on decides"])]);
/** The hours `had` has and `after` has not, each named: a form sends every row, and one that was left out is taken away. */
const goneLines = (had, after) => (had?.hours ?? []).filter((row) => !(after.hours ?? []).some((one) => JSON.stringify(one) === JSON.stringify(row))).map((row) => `Taken away: ${hoursLine(row, had.logins).replace(/^F/, "f")}`);

/**
 * What the group chooses by where that is not its order alone, for the preview that picks it: the lines beside it speak of the order. `may` are the logins the work may use of it. `compared` is where
 * their room is compared (login-reach.mjs `comparedOn`): a line for each answer there is, since each machine asks its own list.
 */
export function wayLines(name, group, { may = group?.logins ?? [], compared = null } = {}) {
  if (!goesOtherWay(group) || may.length < 2) return [];
  const asks = group.prefer === "room" || (group.hours ?? []).some((row) => row.prefer === "room"), always = group.prefer === "room", first = may[0];
  const outside = (group.hours ?? []).length > 0 ? " outside these hours" : "", hours = (roomy) => chooseLines(group, may, roomy);
  if (!asks) return hours(true);
  if (compared === null) return [...(always ? [`The group ${name} starts new work on the one with the most room: ${oneOf(may)}, where the list of next logins of the machine has them. If that can't be compared, they go in their order`] : []), ...hours(true)];
  if (compared.length === 0) return [...(always ? [`The group ${name} goes by the most room, but not for a job that goes on with a pull request's conversation: that one starts on ${first}${outside}`] : []), ...hours(false)];
  const keyOf = ({ ids, dear = [] }) => `${ids.join(" ")}|${dear.join(" ")}`, answers = [...new Set(compared.map(keyOf))].map((key) => { const at = compared.filter((one) => keyOf(one) === key); return { ids: at[0].ids, dear: at[0].dear ?? [], hosts: at.map(({ host }) => host) }; }), some = answers.some(({ ids, dear }) => ids.length > 1 && dear.length === 0);
  const lines = answers.flatMap(({ ids, dear, hosts }) => { const on = answers.length > 1 ? ` on ${listed(hosts)}` : "";
    if (dear.length > 0 && ids.length > 1) return [`The group ${name} can't compare room${on}: a run of it may cost more than the paid extra usage allowed on ${listed(dear)}. New work starts${on} on ${first}${outside}`];
    return ids.length > 1 ? (always ? [`The group ${name} starts new work${on} on the one with the most room: ${oneOf(ids)}. If that can't be compared, they go in their order`] : on === "" ? [] : [`The room is compared${on} between ${listed(ids)}`])
      : [`The group ${name} can't compare room${on}: no list of next logins ${on === "" ? "" : "there "}has ${first} together with another of its logins that this work can use. New work starts${on} on ${first}${outside}`]; });
  return [...lines, ...hours(some)];
}

function linesOf({ op, name, had, after, uses, who, raw, was: groupsWere, groups, projects }) {
  if (op === "delete") return ["Nothing uses it, so no job changes"];
  const change = [...goneLines(had, after), ...chooseLines(after)];
  const order = after.prefer === "room" ? `New work starts on the one with the most room: ${oneOf(after.logins)}. If that can't be compared, they go in this order: ${after.logins.join(", then ")}` : after.logins.length === 1 ? `It holds ${after.logins[0]} alone: when its plan is full, the work waits` : `In this order: ${after.logins.join(", then ")}. New work starts on ${after.logins[0]}`;
  const narrow = after.logins.length === 1 ? [] : [`${after.prefer === "room" ? "Room is compared, and a job goes on when a plan is full," : "When a plan is full, a job goes on with the next of them"} only on a machine whose own list of next logins has ${after.prefer === "room" ? "them" : "both"}. A group opens no login by itself`];
  const provider = after.provider, all = groupUses({ triggers: raw.triggers, projects }, name), others = [...all.automations.filter((one) => !uses.automations.some((used) => used.index === one.index)).map((one) => one.name), ...all.projects.filter((row) => !uses.projects.includes(row)).map((row) => row.id)];
  const apart = others.length === 0 ? [] : [`${few(others)} ${others.length === 1 ? "names" : "name"} it for another provider, and ${others.length === 1 ? "its" : "their"} jobs stay refused`];
  if (who.length === 0) return [order, ...change, ...narrow, ...apart, op === "new" ? "Nothing uses it until a project or an automation chooses it" : "Nothing uses it, so no job changes"];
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
    order, ...change, ...narrow, ...apart,
    ...(op === "new" && again.length > 0 ? [`${few(again)} ${again.length === 1 ? "names" : "name"} it already, and ${again.length === 1 ? "its" : "their"} jobs were refused without it: they start again`] : []),
    ...(more.length === 0 || paid.length === 0 ? [] : [`${listed(more)} can pay for ${few(paid)} from now on`]),
    ...(gone.length === 0 || lost.length === 0 ? [] : [`${listed(gone)} ${gone.length === 1 ? "pays" : "pay"} no more for ${few(lost)}`]),
    ...(jobs.length === 0 ? [] : [`${names(jobs)} ${jobs.length === 1 ? "has" : "have"} no login left then, since ${jobs.length === 1 ? "its project allows" : "their projects allow"} none of these: ${jobs.length === 1 ? "its" : "their"} jobs are refused before they start`]),
    ...(started.length === 0 ? [] : [`${names(started)} ${started.length === 1 ? "has" : "have"} no login left then: ${started.length === 1 ? "it does" : "they do"} not start again`]),
    ...wide.map((one) => `${one.name} has no login left then for ${listed(one.projects)}: those jobs are refused before they start, and its others go on`),
    "Jobs in line take it when they start. A job that started stays on the login it has, and so do its later attempts and the run after an answer",
  ];
}
