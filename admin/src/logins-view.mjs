/**
 * The logins of every subscription provider and the work that uses each (issue #1605), with the credit their plans include (issue #1606),
 * as Connections and an automation's Edit tab draw them. Pure: it reads what a page already read, and asks nothing.
 *
 * WHO READS WHAT. A login's id, its machine, its state and its amounts are every person's. The name a person gave it, the plan they say it
 * is and whose account it is are an operator's alone, so they are here only where `operator` says so. `text` is a read of its own
 * (`readSubscriptionStatusOf({ text: true })`), so a snapshot, a log or an agent never holds one: null is a read that failed, and the ids
 * stand in for the names.
 *
 * NOTHING UNREAD IS NONE. Where the status, the triggers or the projects could not be read, `unread` says so and no line claims that nothing
 * uses a login. A chosen login no machine has is `missing` only where every machine that runs was read. A credit is `null` for none, and
 * `creditUnsaid` says where that is not known: its machine is "away", or does not say ("silent").
 *
 * AN ID IS ONE MACHINE'S. Two machines can each keep a login of one id, so a login is found by its machine with it (`loginOn`), and what
 * names an id alone, a choice, is of each of them (`loginsNamed`).
 */
import { saysLogins } from "@edgehero/pi-dispatch/capabilities";
import { SUBSCRIPTION_ROUTE_PROVIDERS, subscriptionRoute } from "@edgehero/pi-dispatch/subscription-routes";
import { leftOutOf } from "./login-holds.mjs";
import { choiceParts, choiceWord } from "./login-words.mjs";
import { automationOfRow, creditOfRow } from "./login-reach.mjs";
import { capitalised } from "./words.mjs";

export const loginKey = (host, id) => `${host}:${id}`;
/** A provider as a person knows its plans: Claude, ChatGPT, Google AI Ultra. */
export const planProviderName = (provider) => (SUBSCRIPTION_ROUTE_PROVIDERS.includes(provider) ? subscriptionRoute(provider).name : "Another provider");
const own = (value, key) => (value !== null && typeof value === "object" && !Array.isArray(value) && Object.hasOwn(value, key) ? value[key] : undefined);
const rowsOf = (value) => (Array.isArray(value) ? value : null);

/**
 * Every choice of a login a person made, in the order the last one that is set wins: `{ level, provider, login, only, group, ids, unknown, ... }`. `login` is the
 * one its work starts on, a group's first (issue #1778), `ids` every one the choice names, and `unknown` a group nobody has, of which there is neither (`unread` where the groups themselves could not be read).
 */
function choicesOf({ projects, triggers, residents, groups }) {
  const out = [];
  const add = (level, at, more) => {
    for (const provider of new Set([...Object.keys(at?.logins ?? {}), ...Object.keys(at?.onlyLogins ?? {})])) {
      const word = choiceWord(at, provider);
      if (typeof word !== "string") continue;
      const { login, only, group } = choiceParts(word), of = group === null ? null : groupOf(groups, group, provider);
      out.push({ level, provider, login: group === null ? login : of?.logins[0] ?? null, only, group, ids: group === null ? [login] : [...of?.logins ?? []], unknown: group !== null && of === null, ...more });
    }
  };
  for (const project of projects ?? []) add("project", project, { id: project?.id, name: project?.name ?? null });
  for (const row of triggers ?? []) add("automation", row, { index: row?.index, row });
  // An always-on automation never goes on with another login, so it has no limit of its own.
  for (const row of residents ?? []) add("resident", { logins: row?.entry?.logins }, { name: row?.name, project: row?.entry?.project ?? null });
  return out;
}
/** The group a choice of `provider` names, or null where there is none of that name for it. */
export const groupOf = (groups, name, provider) => (Object.hasOwn(groups ?? {}, name) && groups[name].provider === provider ? groups[name] : null);
/** A choice at the head of a line: its words with a capital, and a login by the name it has. */
export const choiceHead = (c) => (c.only || c.group !== null ? capitalised(c.title) : c.title);
/** A choice in a person's words, its logins by their names: `only Client B`, `group batch`. */
const saidOf = (c, title) => (c.group !== null ? `group ${c.group}` : c.only ? `only ${title}` : title);

/**
 * Whether a machine's worker can change its logins from here: false for one of an earlier release, by the row it publishes, null where
 * nothing read says. Such a worker also refuses the plan, so this only draws no form that could not work.
 */
export const machineChangesLogins = (row) => (!row || row.notRead === true || row.capsSeen === undefined ? null : row.capsSeen === true && saysLogins((row.caps ?? []).join(",")));

/** The login that machine `host`'s own file means by `id`, by the machine that file says keeps it; undefined where its row is not there. */
export const loginOn = (m, host, provider, id) => m.logins.find((l) => l.provider === provider && l.id === id && l.host === (own(m.machines[host]?.logins, id)?.ownerHost ?? host));
/** Every login a choice of `id` is of, one for each machine that keeps one. */
export const loginsNamed = (m, provider, id) => m.logins.filter((l) => l.provider === provider && l.id === id);
/** What a person calls the logins a choice is of: one name, or each where two machines call theirs differently. */
export const titleNamed = (m, provider, id) => { const names = [...new Set(loginsNamed(m, provider, id).map((l) => l.title))]; return names.length === 0 ? id : names.join(" or "); };

/**
 * `auth` is the closed view of the connections (subscription-auth-view.mjs), `status` the published status behind it (`hosts`, each
 * login's credit), `text` the operator's own read of it, `files` what the deployment's files say (`triggers`, `projects`, `residents`).
 */
export function loginsView({ auth, status = null, text = undefined, files = null, operator = false }) {
  const raw = new Map((rowsOf(status?.connections) ?? []).map((row) => [loginKey(row?.ownerHost, row?.id), row]));
  const said = new Map((rowsOf(text?.connections) ?? []).map((row) => [loginKey(row?.ownerHost, row?.id), row]));
  const machines = status?.hosts !== null && typeof status?.hosts === "object" ? status.hosts : {};
  const triggers = rowsOf(files?.triggers?.triggers), projects = rowsOf(files?.projects?.projects), residents = rowsOf(files?.residents?.rows);
  const noProjects = files?.projects?.missing === true || files?.projects?.unset === true;
  const noTriggers = files?.triggers?.missing === true || files?.triggers?.unset === true;
  const groups = files?.triggers?.loginGroups ?? {};
  // Without the triggers file, or with a wrong group in it, nobody knows which groups there are: none is called missing then, and no project held to one is said to leave a choice out.
  const groupsUnread = (triggers === null && !noTriggers) || files?.triggers?.loginGroupsUnread === true, heldToGroup = (row, provider) => typeof row?.onlyLogins?.[provider] === "string";
  // Whose own choice their project leaves out (login-holds.mjs), by the project's id: such a choice starts nothing there.
  const shut = new Map(SUBSCRIPTION_ROUTE_PROVIDERS.flatMap((provider) => leftOutOf({
    triggers: (triggers ?? []).map(automationOfRow), residents: Object.fromEntries((residents ?? []).filter((row) => typeof row?.name === "string").map((row) => [row.name, row.entry])), projects: (projects ?? []).filter((row) => !(groupsUnread && heldToGroup(row, provider))), groups, provider,
  }).map((one) => [`${one.kind}:${one.kind === "automation" ? triggers[one.index]?.index : one.name}:${provider}`, one.projects])));
  // With no triggers file at all a worker finds no group either, and waits: nothing is refused (issue #1844).
  const groupsMissing = triggers === null && noTriggers;
  const choices = choicesOf({ projects, triggers, residents, groups }).map((c) => ({ ...c, unknown: c.unknown && !groupsUnread && !groupsMissing, unread: c.unknown && groupsUnread, noFile: c.unknown && groupsMissing, leftOutBy: c.level === "project" ? [] : shut.get(`${c.level}:${c.level === "automation" ? c.index : c.name}:${c.provider}`) ?? [] }));
  const logins = auth.connections.map((row) => {
    const key = loginKey(row.ownerHost, row.id), more = raw.get(key), words = operator ? said.get(key) : null;
    const word = (field) => (typeof words?.[field] === "string" && words[field] !== "" ? words[field] : null);
    const { credit, unsaid } = more === undefined ? { credit: null, unsaid: null } : creditOfRow(more, machines);
    return {
      ...row, credit, creditUnsaid: unsaid, key, host: row.ownerHost, label: planProviderName(row.provider),
      name: word("name"), plan: word("plan"), title: word("name") ?? row.id,
      defaultOn: Object.entries(machines).filter(([, m]) => { const b = own(m?.bound, row.provider); return b?.id === row.id && b.ownerHost === row.ownerHost; }).map(([host]) => host),
      sameAccount: operator && typeof more?.sameAccount === "string" ? more.sameAccount : null,
      uses: choices.filter((c) => c.provider === row.provider && c.ids.includes(row.id)),
    };
  });
  const partial = auth.partial === true || auth.unread === true;
  const has = (provider, id) => Object.values(machines).some((m) => own(m?.logins, id)?.provider === provider);
  const providers = [...new Set(logins.map((l) => l.provider).filter((p) => p !== null))].map((provider) => ({
    provider, label: planProviderName(provider), logins: logins.filter((l) => l.provider === provider),
    defaults: [...new Set(logins.filter((l) => l.provider === provider && (l.defaultOn.length > 0 || l.active === true)))],
  }));
  // What could not be read of who uses what; a file that is not there is no choice, and nothing unread.
  const unreadFiles = [...(triggers === null && !noTriggers ? ["automations"] : []), ...(projects === null && !noProjects ? ["projects"] : []), ...(residents === null ? ["always-on automations"] : [])];
  return {
    // A provider's logins stand together, whatever machine keeps them.
    logins: [...providers.flatMap((p) => p.logins), ...logins.filter((l) => l.provider === null)], providers, machines, partial, unread: auth.unread === true,
    choices: choices.map((c) => ({ ...c, label: planProviderName(c.provider), missing: c.unknown || (!partial && !c.unread && !c.noFile && !has(c.provider, c.login)), title: saidOf(c, c.login === null ? null : titleNamed({ logins }, c.provider, c.login)) })), groups,
    unreadFiles, groupsUnread, groupsMissing,
    // The same of one login: a wrong group in a file that was read hides who uses the logins in it.
    usesUnread: [...unreadFiles, ...(groupsUnread && triggers !== null ? ["groups of logins"] : [])],
    namesUnread: operator && text === null && logins.length > 0,
    next: Object.entries(machines).flatMap(([host, m]) => Object.entries(m?.next ?? {}).map(([provider, ids]) => ({ host, provider, ids: [...ids] }))),
  };
}
