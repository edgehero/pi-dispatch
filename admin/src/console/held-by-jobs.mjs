/**
 * What the jobs of one automation would hold if one started now (issue #1311), from the triggers file, the project and what each live
 * machine publishes: for Settings > What jobs hold and the automation's own page. It says what a job is due to get. What one did get is on its
 * run's page, from its record. Sentences and closed words; the names of secrets are not in here, only how many.
 */
import { RELAY_STAYS } from "@edgehero/pi-dispatch/model-relay-record";
import { venueCustody } from "../read-model.mjs";
import { triggerSandboxHosts } from "./trigger-sandbox.mjs";
import { listed, plural } from "../words.mjs";

const FORGES = Object.freeze({ gitlab: "GitLab", forgejo: "Forgejo", azure: "Azure DevOps" });
/** What puts a key in the job, for a machine whose relay cannot be used now. */
const WITHOUT = Object.freeze({ off: "the model relay is off there", "no-policy": "its network policy is off", "not-set-up": "the model relay is not set up there" });
const own = (value, key) => (typeof key === "string" && Object.hasOwn(value ?? {}, key) ? value[key] : undefined);

/** Whether this is an agent's copy, which leaves out what each machine has a key for (agent-read.mjs `keysHeld`): then only the relay's state is known. */
export const relayKeysHeld = (relay) => relay?.keysHeld === true;
/** Whether a machine has a model key a job could be given: with subscriptions and endpoints that take none, it has not. Null where that is held back. */
export const relayHasKey = (relay) => relayKeysHeld(relay) ? null : Object.values(relay?.providers ?? {}).some((how) => !["subscription", "no-key"].includes(how));
/** Whether its relay has a key to pass on. A job without such a key never asks the relay, so it waits for none (the worker's relay gate). */
export const relayCarries = (relay) => Object.values(relay?.providers ?? {}).includes("relay");
/** Whether jobs wait for a relay that does not answer. */
export const relayWaits = (relay) => ["down", "other", "unasked"].includes(relay?.state) && relay.due === true && relayCarries(relay);

/** One sentence for every machine, or one for each group of machines that say the same. */
function byMachine(rows) {
  const groups = new Map();
  for (const { name, words } of rows) groups.set(words, [...(groups.get(words) ?? []), name]);
  return groups.size === 1 ? [...groups.keys()][0] : [...groups].map(([words, names]) => `on ${listed(names)}, ${words}`).join("; ");
}

/** What a job on this machine gets for the provider, in a few words. */
export function modelHeldOn(host, { provider, backend, optedOut = false }) {
  if (backend !== null && venueCustody(backend) === "layer") return "a placeholder its venue fills in outside the sandbox";
  const relay = host.modelRelay ?? null;
  if (relay === null) return "not published: its worker is of an earlier release";
  if (relayKeysHeld(relay)) return "not in an agent's read: it depends on which keys the machine has";
  const how = own(relay.providers, provider ?? relay.main);
  if (how === undefined) return "no login for this provider here";
  if (how === "subscription") return "a subscription's access token, for a short while at a time";
  if (how === "no-key") return "nothing: the endpoint takes no key";
  if (how !== "relay") return `the key itself: ${RELAY_STAYS[how]}`;
  if (optedOut) return "the key itself: its project opted out of the model relay";
  if (optedOut === null && (relay.state === "up" || relay.due)) return "not known: the projects file could not be read, and its project may have opted out of the model relay";
  if (relay.state === "up") return "a token of its own, for the model relay";
  if (relay.due) return "nothing yet: jobs wait until the model relay answers";
  return `the key itself: ${own(WITHOUT, relay.state) ?? "its model relay does not answer yet"}`;
}

/** What an agent's copy leaves out of an automation (agent-read.mjs `credentialsHeld`): there may be some, and none is not what it says. */
const NOT_SHOWN = "not in an agent's read";
/** The forge token a job on this machine gets. A task on a folder gets one only where its automation asks for it. */
function forgeHeldOn(host, trigger, backend) {
  if (trigger.credentialsHeld === true) return NOT_SHOWN;
  const whole = forgeTokenOn(host, trigger);
  return whole !== null && backend !== null && venueCustody(backend) === "layer" ? `a placeholder its venue fills in outside the sandbox, for ${whole}` : whole ?? (host.githubLoginHeld === true ? "a GitHub token. Whose it is, is not in an agent's read" : "a GitHub token. Whose it is, its worker does not say: it is of an earlier release");
}
function forgeTokenOn(host, trigger) {
  const forge = own(FORGES, trigger.forge);
  if (forge !== undefined) return `the machine's ${forge} access token, which goes on after the job`;
  if (host.githubLogin === "app") return "a token of the GitHub App, for one repository, which ends with the job";
  if (host.githubLogin === "gh") return "the machine's own gh login, which goes on after the job";
  if (host.githubLogin === "pat") return "the machine's GitHub access token, which goes on after the job";
  return null;
}

/** Whether the projects file is there and was not read: then nobody knows which project opted out of the relay, nor whose job gets a bundle. */
export const projectsUnread = (snapshot) => snapshot?.projects !== undefined && !snapshot.projects?.unset && !snapshot.projects?.missing && !Array.isArray(snapshot.projects?.projects);
/** Whether no machine is here because the machines were not read, which is not that none would run a job. */
const machinesUnread = (snapshot) => !Array.isArray(snapshot?.hostBudgets) || Boolean(snapshot?.queue?.fleetDegraded) && !(snapshot.hostBudgets?.length > 0);
/** Whether some machines were read and others were not: what is said of every machine is then said of the ones that were. */
export const machinesInPart = (snapshot) => snapshot?.queue?.registryReadInPart === true;
/** Why no machine is named for an automation, in words. */
export const nobodyRuns = (snapshot) => (machinesUnread(snapshot) ? "the machines could not be read" : machinesInPart(snapshot) ? "not every machine could be read, and one of those may run it" : "no live machine would run it");

/** What a job of `trigger` is given, and by which live machines: the facts both the sentences and the drawing are made of. */
function dueOf(trigger, snapshot) {
  const hosts = triggerSandboxHosts(trigger, snapshot ?? {}).filter((row) => row.blessed !== false && row.lacksLabels === undefined)
    .map((row) => ({ row: (snapshot.hostBudgets ?? []).find((h) => h.name === row.name), backend: row.backend })).filter(({ row }) => row !== undefined);
  const project = typeof trigger.project === "string" ? (snapshot?.projects?.projects ?? []).find((p) => p.id === trigger.project) : undefined;
  const local = trigger.runKind === "local" || (trigger.type === "cron" && typeof trigger.repository !== "string");
  const bundle = own(snapshot?.secretBundles?.byIndex, String(trigger.index)) ?? null, unread = projectsUnread(snapshot);
  return {
    hosts, optedOut: unread ? null : Array.isArray(project?.optOut) && project.optOut.includes("model-relay"),
    // Which bundle a job gets is known by its project; a deployment without bundles gives none, whoever's it is.
    // Read from the files alone, there is a binding in the triggers file and nobody worked out whose it is.
    bundleUnread: trigger.secretBundle !== false && (snapshot?.secretBundles === undefined ? (snapshot?.triggers?.secretBundles?.length ?? 0) > 0 : unread && snapshot.secretBundles !== null), provider: trigger.provider ?? snapshot?.settings?.overlay?.provider ?? null,
    noForge: local && trigger.github !== true, names: Number.isSafeInteger(trigger.secrets) ? trigger.secrets : 0,
    profile: typeof trigger.secretsProfile === "string" ? trigger.secretsProfile : null, bundle: bundle?.id && !bundle.optedOut ? bundle.id : null,
    // An event's repository decides the project, so before one there is only which bundles it can be (issue #1742).
    maybe: unread || trigger.secretBundle === false || !Array.isArray(bundle?.maybe) ? [] : bundle.maybe,
  };
}

/** The bundles a job can get by the repository of its event, in words: the first few by name. */
const BUNDLES_NAMED = 3;
const maybeBundle = (ids) => (ids.length === 1 ? `the bundle ${ids[0]}, if the repository is in its project`
  : `the bundle of its repository's project, if it has one: ${ids.length <= BUNDLES_NAMED ? `${ids.slice(0, -1).join(", ")} or ${ids.at(-1)}` : `${ids.slice(0, BUNDLES_NAMED).join(", ")} or ${plural(ids.length - BUNDLES_NAMED, "other")}`}`);

/** `{ model, forge, secrets }`, each a sentence, or null for all where no live machine is known that could run it. */
export function jobsHold(trigger, snapshot) {
  const { hosts, optedOut, provider, noForge, names, profile, bundle, maybe, bundleUnread } = dueOf(trigger, snapshot);
  const secrets = [
    names > 0 ? `${plural(names, "secret")} of its own${profile === null ? "" : `, through ${profile}`}` : null,
    bundle === null ? null : `the bundle ${bundle} of its project`,
    maybe.length === 0 ? null : maybeBundle(maybe),
    bundleUnread ? (names > 0 ? "maybe a bundle of its project, which could not be read" : "not known: the projects file could not be read, and its project may have a bundle") : null,
  ].filter((part) => part !== null);
  return {
    model: hosts.length === 0 ? null : byMachine(hosts.map(({ row, backend }) => ({ name: row.name, words: modelHeldOn(row, { provider, backend, optedOut }) }))),
    forge: noForge ? "none" : hosts.length === 0 ? null : byMachine(hosts.map(({ row, backend }) => ({ name: row.name, words: forgeHeldOn(row, trigger, backend) }))),
    secrets: trigger.credentialsHeld === true ? NOT_SHOWN : secrets.length === 0 ? "none" : listed(secrets),
  };
}

/**
 * The same in a mark and a few words, for the drawing (issue #1717): `key` is the key itself, `on` goes on after the job or waits, `ends` ends
 * with it, `none` is nothing and `unknown` is what nobody published. `text` is a sentence's end, or a function of the machines it is true of
 * where others give the job something else.
 */
const RANK = Object.freeze(["key", "on", "unknown", "ends", "none"]);
const PLACEHOLDER = Object.freeze({ tone: "ends", title: "a placeholder", text: "filled in outside the sandbox" });
const HELD_BACK = Object.freeze({ tone: "unknown", title: "not shown", text: "not in an agent's read" });
function modelShort(host, { provider, backend, optedOut }) {
  if (backend !== null && venueCustody(backend) === "layer") return PLACEHOLDER;
  const relay = host.modelRelay ?? null;
  if (relay === null) return { tone: "unknown", title: "not known", text: "its worker is too old to say" };
  if (relayKeysHeld(relay)) return HELD_BACK;
  const how = own(relay.providers, provider ?? relay.main);
  if (how === undefined) return { tone: "none", title: "no login", text: "for this provider" };
  if (how === "subscription") return { tone: "on", title: "a short token", text: "of a subscription, good for a while after the job" };
  if (how === "no-key") return { tone: "none", title: "nothing", text: "the endpoint takes no key" };
  if (how !== "relay") return { tone: "key", title: "the key itself", text: RELAY_STAYS[how] };
  if (optedOut) return { tone: "key", title: "the key itself", text: "its project opted out of the relay", optedOut: true };
  if (optedOut === null && (relay.state === "up" || relay.due)) return { tone: "unknown", title: "not known", text: "its project may have opted out of the relay", optUnread: true };
  if (relay.state === "up") return { tone: "ends", title: "its own token", text: "for the relay" };
  if (relay.due) return { tone: "on", title: "its own token", text: (names) => (names === null ? "its jobs wait for the relay" : `on ${names} its jobs wait`) };
  return { tone: "key", title: "the key itself", text: own(WITHOUT, relay.state) ?? "its relay does not answer yet" };
}
function forgeShort(host, trigger, backend) {
  if (trigger.credentialsHeld === true) return HELD_BACK;
  if (backend !== null && venueCustody(backend) === "layer") return PLACEHOLDER;
  const forge = own(FORGES, trigger.forge);
  if (forge !== undefined) return { tone: "on", title: `a ${forge} token`, text: "goes on after the job" };
  if (host.githubLogin === "app") return { tone: "ends", title: "one repository", text: "ends with the job" };
  if (host.githubLogin === "gh") return { tone: "on", title: `${host.name}'s gh login`, text: "goes on after the job" };
  if (host.githubLogin === "pat") return { tone: "on", title: `${host.name}'s token`, text: "goes on after the job" };
  if (host.githubLoginHeld === true) return { tone: "unknown", title: "a GitHub token", text: "whose is not in an agent's read" };
  return { tone: "unknown", title: "a GitHub token", text: "whose is not known: its worker is too old to say" };
}
/** One cell for every machine: the worst any of them gives, where that is, and whether the others are better. */
function worst(rows) {
  const groups = new Map();
  for (const { name, ...held } of rows) {
    const id = JSON.stringify([held.tone, held.title, typeof held.text === "function" ? held.text(null) : held.text]);
    groups.set(id, { ...held, names: [...(groups.get(id)?.names ?? []), name] });
  }
  const [first, ...others] = [...groups.values()].sort((a, b) => RANK.indexOf(a.tone) - RANK.indexOf(b.tone));
  const alone = others.length === 0, where = first.names.length > 2 ? plural(first.names.length, "machine") : listed(first.names);
  const text = typeof first.text === "function" ? first.text(alone ? null : where) : alone || first.title.startsWith(`${first.names[0]}'s`) ? first.text : `on ${where}: ${first.text}`;
  const rest = !alone && first.tone !== "ends" && others.every((o) => o.tone === "ends") && typeof first.text !== "function" ? ". Elsewhere it ends" : "";
  return { tone: first.tone, title: first.title, text: `${text}${rest}`, names: first.names, optedOut: first.optedOut === true, optUnread: rows.some((row) => row.optUnread === true) };
}
const NOBODY = Object.freeze({ tone: "unknown", title: "not known", names: [] });
/** On which live machines a job of `trigger` holds the model key itself: each asked for itself, since they can differ in why. */
export function keyHeldAt(trigger, snapshot) {
  const { hosts, optedOut, provider } = dueOf(trigger, snapshot);
  return hosts.filter(({ row, backend }) => modelShort(row, { provider, backend, optedOut }).tone === "key").map(({ row }) => row.name);
}
export function jobsHoldShort(trigger, snapshot) {
  const nobody = { ...NOBODY, text: nobodyRuns(snapshot) };
  const { hosts, optedOut, provider, noForge, names, profile, bundle, maybe, bundleUnread } = dueOf(trigger, snapshot);
  const nothing = { tone: "none", title: "none", text: null };
  const through = [profile === null || names === 0 ? null : `through ${profile}`, bundle === null ? null : names === 0 ? "of its project" : `and the bundle ${bundle}`].filter((part) => part !== null);
  return {
    model: hosts.length === 0 ? nobody : worst(hosts.map(({ row, backend }) => ({ name: row.name, ...modelShort(row, { provider, backend, optedOut }) }))),
    forge: noForge ? nothing : hosts.length === 0 ? nobody : worst(hosts.map(({ row, backend }) => ({ name: row.name, ...forgeShort(row, trigger, backend) }))),
    secrets: trigger.credentialsHeld === true ? HELD_BACK : bundleUnread ? { tone: "unknown", title: names > 0 ? `${names}, maybe more` : "not known", text: "its project may have a bundle" } : maybe.length > 0 ? { tone: "ends", title: names > 0 ? `${names}, maybe more` : "maybe a bundle", text: "by the project of its repository" } : names === 0 && bundle === null ? nothing : { tone: "ends", title: names > 0 ? String(names) : `the bundle ${bundle}`, text: through.length === 0 ? "of its own" : through.join(" ") },
  };
}
