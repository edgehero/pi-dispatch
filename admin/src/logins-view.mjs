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
import { creditOfRow } from "./login-reach.mjs";

export const loginKey = (host, id) => `${host}:${id}`;
/** A provider as a person knows its plans: Claude, ChatGPT, Google AI Ultra. */
export const planProviderName = (provider) => (SUBSCRIPTION_ROUTE_PROVIDERS.includes(provider) ? subscriptionRoute(provider).name : "Another provider");
const own = (value, key) => (value !== null && typeof value === "object" && !Array.isArray(value) && Object.hasOwn(value, key) ? value[key] : undefined);
const rowsOf = (value) => (Array.isArray(value) ? value : null);

/** Every choice of a login a person made, in the order the last one that is set wins: `{ level, provider, login, ... }`. */
function choicesOf({ projects, triggers, residents }) {
  const out = [];
  const add = (level, logins, more) => { for (const [provider, login] of Object.entries(logins ?? {})) if (typeof login === "string") out.push({ level, provider, login, ...more }); };
  for (const project of projects ?? []) add("project", project?.logins, { id: project?.id, name: project?.name ?? null });
  for (const row of triggers ?? []) add("automation", row?.logins, { index: row?.index, row });
  for (const row of residents ?? []) add("resident", row?.entry?.logins, { name: row?.name, project: row?.entry?.project ?? null });
  return out;
}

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
  const choices = choicesOf({ projects, triggers, residents });
  const logins = auth.connections.map((row) => {
    const key = loginKey(row.ownerHost, row.id), more = raw.get(key), words = operator ? said.get(key) : null;
    const word = (field) => (typeof words?.[field] === "string" && words[field] !== "" ? words[field] : null);
    const { credit, unsaid } = more === undefined ? { credit: null, unsaid: null } : creditOfRow(more, machines);
    return {
      ...row, credit, creditUnsaid: unsaid, key, host: row.ownerHost, label: planProviderName(row.provider),
      name: word("name"), plan: word("plan"), title: word("name") ?? row.id,
      defaultOn: Object.entries(machines).filter(([, m]) => { const b = own(m?.bound, row.provider); return b?.id === row.id && b.ownerHost === row.ownerHost; }).map(([host]) => host),
      sameAccount: operator && typeof more?.sameAccount === "string" ? more.sameAccount : null,
      uses: choices.filter((c) => c.provider === row.provider && c.login === row.id),
    };
  });
  const partial = auth.partial === true || auth.unread === true;
  const has = (provider, id) => Object.values(machines).some((m) => own(m?.logins, id)?.provider === provider);
  const providers = [...new Set(logins.map((l) => l.provider).filter((p) => p !== null))].map((provider) => ({
    provider, label: planProviderName(provider), logins: logins.filter((l) => l.provider === provider),
    defaults: [...new Set(logins.filter((l) => l.provider === provider && (l.defaultOn.length > 0 || l.active === true)))],
  }));
  return {
    // A provider's logins stand together, whatever machine keeps them.
    logins: [...providers.flatMap((p) => p.logins), ...logins.filter((l) => l.provider === null)], providers, machines, partial, unread: auth.unread === true,
    choices: choices.map((c) => ({ ...c, label: planProviderName(c.provider), missing: !partial && !has(c.provider, c.login), title: titleNamed({ logins }, c.provider, c.login) })),
    // What could not be read of who uses what; a file that is not there is no choice, and nothing unread.
    unreadFiles: [...(triggers === null && !noTriggers ? ["automations"] : []), ...(projects === null && !noProjects ? ["projects"] : []), ...(residents === null ? ["always-on automations"] : [])],
    namesUnread: operator && text === null && logins.length > 0,
    next: Object.entries(machines).flatMap(([host, m]) => Object.entries(m?.next ?? {}).map(([provider, ids]) => ({ host, provider, ids: [...ids] }))),
  };
}
