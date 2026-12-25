/**
 * Which logins an automation's jobs can run on, and so which included credits they can spend (issues #1605 and #1606): the one answer
 * that the Edit tab's switch, its two previews and a login's own preview are drawn from. Pure: it reads what the machines published and
 * what the files say, and asks nothing.
 *
 * AS THE WORKER DECIDES IT. The automation's own choice, else its project's, else the default of a machine (login-source.mjs); then,
 * where the machine that keeps that login has a list with it, the others of that list in its order (login-next.mjs). Whether a credit
 * is open to a job is `creditOpenTo`, which the worker's own verdict asks. An automation whose repository is known only when an event
 * comes can be any project's, so each project's choice counts.
 *
 * WHAT NO MACHINE SAID IS NOT "NONE": a credit whose machine is away or does not say is `unsaid`, and a file or a list that could not be
 * read is named, for the words to say so.
 */
import { automationScope } from "@edgehero/pi-dispatch/never-takes-effect";
import { splitModelEntry } from "@edgehero/pi-dispatch/model-ref";
import { CREDIT_PROVIDERS, creditOpenTo, creditSaid } from "@edgehero/pi-dispatch/plan-credit";
import { projectOf } from "@edgehero/pi-dispatch/projects";
import { subscriptionRoute } from "@edgehero/pi-dispatch/subscription-routes";
import { listed } from "./words.mjs";

const own = (value, key) => (value !== null && typeof value === "object" && !Array.isArray(value) && Object.hasOwn(value, key) ? value[key] : undefined);
const rowsOf = (value) => (Array.isArray(value) ? value : []);

/** What a published row says of its login's credit: `{ credit, unsaid }`, `unsaid` "away" or "silent" where nobody can say there is none. */
export function creditOfRow(row, hosts) {
  if (!CREDIT_PROVIDERS.includes(row?.provider)) return { credit: null, unsaid: null };
  if (row.state === "other-host") return { credit: null, unsaid: own(hosts, row.ownerHost) === undefined ? "away" : "silent" };
  const credit = creditSaid(row.credit ?? null);
  return { credit, unsaid: credit === null && row.credit !== null ? "silent" : null };
}
/** Why a credit is not known, after its login's name. */
export const unsaidWords = ({ host, unsaid }) => (unsaid === "away" ? `${host} is away` : `${host} does not say`);

/** An automation as a page's row holds it, in the file's own shape, as far as this asks. */
export const automationOfRow = (t) => ({ on: { type: t.type }, run: { ...t, kind: t.runKind ?? t.forge ?? (t.type === "cron" ? "local" : undefined) } });

/** The providers its own models are of, or null where a default, a role or a list may choose any. */
function providersOf({ provider, model, models, fallbackModels, modelSelection, auxiliaryModels }) {
  if (modelSelection == null && (typeof provider !== "string" || provider === "" || typeof model !== "string" || model.startsWith("role:"))) return null;
  const refs = [...(modelSelection == null ? [] : rowsOf(modelSelection.candidates)), ...rowsOf(fallbackModels), ...rowsOf(models), ...rowsOf(auxiliaryModels)].map((ref) => splitModelEntry(ref)?.provider);
  return refs.includes(undefined) ? null : [...new Set([...(modelSelection == null ? [provider] : []), ...refs])];
}

/** The lists of next logins that reach on from `row`, as the machine that keeps it has them: `null` where that machine says nothing. */
function listFrom(row, { status, worker }) {
  const keeper = own(status.hosts, row.ownerHost);
  if (row.state === "other-host" || keeper === undefined || keeper === null) return null;
  const ids = own(keeper.next, row.provider);
  if (!Array.isArray(ids) || !ids.includes(row.id)) return [];
  return ids.filter((id) => id !== row.id).flatMap((id) => {
    const ownerHost = own(keeper.logins, id)?.ownerHost;
    // A job on one machine's own queue is met by no other, so it goes on with that machine's logins alone.
    if (ownerHost === undefined || (worker !== null && ownerHost !== worker)) return [];
    return [{ id, provider: row.provider, ownerHost, row: status.connections.find((one) => one?.provider === row.provider && one.id === id && one.ownerHost === ownerHost) }];
  });
}

/**
 * `{ credits, lists, listUnread, projectsUnread, lost }` for the automation `{ on, run }`, or null where the logins were not read. `credits`
 * is each login of a plan that can bring one, its own first and then those of the lists in their order: `{ provider, id, host, next,
 * credit, unsaid, open }`, `open` where it is spent with no mark. `lists` is each list it can go on with, `{ provider, host, from, to }`.
 * `projects` is null where that file could not be read; `lost` the chosen logins no machine has said it keeps while not every one was read.
 */
export function loginReach({ status, on, run, projects }) {
  if (!Array.isArray(status?.connections) || status.state === "unavailable") return null;
  const asked = { status, worker: typeof run?.worker === "string" ? run.worker : null };
  const only = providersOf(run ?? {}), scope = automationScope({ on, run });
  const project = scope === null || projects === null ? null : projectOf(scope, projects);
  const reach = { credits: [], lists: [], listUnread: false, projectsUnread: false, lost: [] };
  const seen = new Set();
  const add = (at, row, next) => {
    const key = `${at.ownerHost}:${at.id}`;
    if (seen.has(key)) return;
    seen.add(key);
    const { credit, unsaid } = row === undefined ? { credit: null, unsaid: "silent" } : creditOfRow(row, status.hosts);
    reach.credits.push({ provider: at.provider, id: at.id, host: at.ownerHost, next, credit, unsaid, open: credit !== null && creditOpenTo(credit) });
  };
  for (const provider of CREDIT_PROVIDERS.filter((one) => only === null || only.includes(one))) {
    const rows = status.connections.filter((row) => row?.provider === provider);
    const kept = (id) => { const all = rows.filter((row) => row.id === id), here = all.filter((row) => row.ownerHost === asked.worker); return here.length > 0 ? here : all; };
    const defaults = () => Object.entries(status.hosts ?? {}).filter(([host]) => asked.worker === null || host === asked.worker).map(([, host]) => own(host?.bound, provider)).filter(Boolean).flatMap((at) => rows.filter((row) => row.id === at.id && row.ownerHost === at.ownerHost));
    const chosen = own(run?.logins, provider);
    let mine;
    if (chosen !== undefined) mine = kept(chosen);
    else {
      if (projects === null) reach.projectsUnread = true;
      const said = rowsOf(projects).filter((one) => (scope === null || one.id === project) && own(one.logins, provider) !== undefined).map((one) => one.logins[provider]);
      mine = [...(scope !== null && said.length > 0 ? [] : defaults()), ...said.flatMap(kept)];
      if (status.partial === true) reach.lost.push(...said.filter((id) => kept(id).length === 0).map((id) => ({ provider, id })));
    }
    if (chosen !== undefined && mine.length === 0 && status.partial === true) reach.lost.push({ provider, id: chosen });
    for (const row of mine) add(row, row, false);
    for (const row of mine) {
      const to = listFrom(row, asked);
      if (to === null) reach.listUnread = true;
      else if (to.length > 0) {
        reach.lists.push({ provider, host: row.ownerHost, from: row.id, to: to.map(({ id, ownerHost }) => ({ id, host: ownerHost })) });
        for (const at of to) add(at, at.row, true);
      }
    }
  }
  return reach;
}

// ---- in words, by the logins' ids ----------------------------------------------------------------------------------------------

/** A login by its id, with its machine where two of `all` have that id. */
const nameIn = (all) => (at) => (all.some((one) => one.id === at.id && one.host !== at.host) ? `${at.id} on ${at.host}` : at.id);
const many = (items, one, more) => (items.length === 1 ? one : more);
const CHANGE = "Who may use a credit is changed on Connections";

/** In which order the plans and the credits of `credits` go, or where that is not known, that a list may be on. */
function orderLines({ lists, listUnread, credits }, name, used) {
  const lines = lists.flatMap((list) => {
    const paid = [{ id: list.from, host: list.host }, ...list.to].filter((at) => used.some((one) => one.provider === list.provider && one.id === at.id && one.host === at.host));
    return paid.length === 0 ? [] : [`A list of next logins is on for ${subscriptionRoute(list.provider).name} on ${list.host}: every plan in it goes first, then the ${many(paid, "credit", "credits")} of ${listed(paid.map(name))}${paid.length > 1 ? ", in this order" : ""}`];
  });
  if (listUnread) return [...lines, "Where a list of next logins is on, every plan in it goes first, then their included credits"];
  return lists.length === 0 && credits.length > 0 && used.length > 0 ? ["It spends no other login's credit"] : lines;
}

/**
 * What a switch of the mark does to the credits of `reach`, in the previews' words. `limited` is whether a run has dollars of its own to
 * set aside: without them nothing is spent of any credit, whoever it is open to.
 */
export function creditMarkLines(reach, on, { limited = true } = {}) {
  if (reach === null) return [on ? "Which logins have an included credit could not be read just now" : "Which credits are open to every automation could not be read just now. Its jobs still go on with those"];
  if (!limited) return ["When its login's plan is full, its jobs wait. A run of it has no dollar limit, so it spends no credit"];
  const name = nameIn(reach.credits), set = reach.credits.filter((one) => one.credit !== null), open = set.filter((one) => one.open), marked = set.filter((one) => !one.open), unsaid = reach.credits.filter((one) => one.unsaid !== null);
  const names = (items) => listed(items.map(name));
  const doubt = [
    ...unsaid.map((one) => `Whether ${name(one)} has a credit${on ? "" : " that is open to every automation"} is not known: ${unsaidWords(one)}`),
    ...reach.lost.map(({ id }) => `No machine that could be read has ${id}, so whether it has a credit is not known`),
    ...(reach.projectsUnread ? ["Its project may have chosen another login: the projects file could not be read"] : []),
  ];
  if (on) {
    if (set.length === 0) return doubt.length > 0 ? doubt : ["No login it can run on has an included credit, so nothing changes until one is set up on Connections"];
    return [
      ...(marked.length > 0 ? [`It may then go on with the ${many(marked, "credit", "credits")} of ${names(marked)}`] : []),
      ...(open.length > 0 ? [`The ${many(open, "credit", "credits")} of ${names(open)} ${many(open, "is", "are")} open to every automation, so its jobs use ${many(open, "it", "them")} already${marked.length === 0 && doubt.length === 0 ? ", and nothing changes now" : ""}. ${CHANGE}`] : []),
      ...orderLines(reach, name, set), ...doubt,
    ];
  }
  return [
    ...(marked.length > 0 ? [`Its jobs go on no more with the ${many(marked, "credit", "credits")} of ${names(marked)}`] : []),
    ...(open.length > 0 ? [`Its jobs still go on with the ${many(open, "credit", "credits")} of ${names(open)} when the plan is full: ${many(open, "it is", "they are")} open to every automation, whatever this says. ${CHANGE}`, ...orderLines(reach, name, open)]
      : doubt.length === 0 ? [reach.lists.length > 0 ? "When no login in its list has room in its plan, its jobs wait for one that has" : "When its login's plan is full, its jobs wait for the plan"] : []),
    ...doubt,
  ];
}

/** What may take the place of the login `id`, once work runs on it, for the preview that chooses it: `on` and `run` as chosen there. */
export function takesItsPlaceLines(status, { provider, login }) {
  const UNKNOWN = "No other login takes its place, unless a list of next logins is on for it. Then every plan in the list goes first, then their included credits";
  if (!Array.isArray(status?.connections) || !status.hosts) return [UNKNOWN];
  const reach = loginReach({ status, on: { type: "cron" }, run: { logins: { [provider]: login } }, projects: [] });
  const rows = status.connections.filter((row) => row?.provider === provider && row.id === login);
  const lists = rows.map((row) => ({ row, to: listFrom(row, { status, worker: null }) }));
  if (rows.length === 0 || lists.some(({ to }) => to === null)) return [UNKNOWN];
  const all = lists.flatMap(({ row, to }) => [{ id: row.id, host: row.ownerHost }, ...to.map(({ id, ownerHost }) => ({ id, host: ownerHost }))]), name = nameIn(all);
  const ofRow = (at) => reach.credits.find((one) => one.provider === provider && one.id === at.id && one.host === at.host);
  return lists.flatMap(({ row, to }) => {
    const mine = { id: row.id, host: row.ownerHost }, chain = [mine, ...to.map(({ id, ownerHost }) => ({ id, host: ownerHost }))];
    const paid = chain.filter((at) => (ofRow(at)?.credit ?? null) !== null), unsaid = chain.map(ofRow).filter((one) => (one?.unsaid ?? null) !== null);
    const where = rows.length > 1 ? ` on ${row.ownerHost}` : "";
    return [
      ...(to.length === 0 ? [`No other login takes its place${where}`] : [`A list of next logins is on for it on ${row.ownerHost}: when its plan is full, new jobs go on with ${listed(to.map(({ id, ownerHost }) => name({ id, host: ownerHost })))}${to.length > 1 ? ", in this order" : ""}`]),
      ...(paid.length === 0 ? [] : [`Work that may use an included credit goes on with ${listed(paid.map(name))}'s once ${to.length === 0 ? "the plan is" : "every plan in the list is"} full${paid.length > 1 ? ", in this order" : ""}`]),
      ...unsaid.map((one) => `Whether ${name(one)} has an included credit is not known: ${unsaidWords(one)}`),
    ];
  });
}
