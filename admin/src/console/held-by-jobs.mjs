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
  const how = own(relay.providers, provider ?? relay.main);
  if (how === undefined) return "no login for this provider here";
  if (how === "subscription") return "a subscription's access token, for a short while at a time";
  if (how === "no-key") return "nothing: the endpoint takes no key";
  if (how !== "relay") return `the key itself: ${RELAY_STAYS[how]}`;
  if (optedOut) return "the key itself: its project opted out of the model relay";
  if (relay.state === "up") return "a token of its own, for the model relay";
  if (relay.due) return "nothing yet: jobs wait until the model relay answers";
  return `the key itself: ${own(WITHOUT, relay.state) ?? "its model relay does not answer yet"}`;
}

/** The forge token a job on this machine gets. A task on a folder gets one only where its automation asks for it. */
function forgeHeldOn(host, trigger, backend) {
  const whole = forgeTokenOn(host, trigger);
  return whole !== null && backend !== null && venueCustody(backend) === "layer" ? `a placeholder its venue fills in outside the sandbox, for ${whole}` : whole ?? "a GitHub token. Whose it is, its worker does not say: it is of an earlier release";
}
function forgeTokenOn(host, trigger) {
  const forge = own(FORGES, trigger.forge);
  if (forge !== undefined) return `the machine's ${forge} access token, which goes on after the job`;
  if (host.githubLogin === "app") return "a token of the GitHub App, for one repository, which ends with the job";
  if (host.githubLogin === "gh") return "the machine's own gh login, which goes on after the job";
  if (host.githubLogin === "pat") return "the machine's GitHub access token, which goes on after the job";
  return null;
}

/** `{ model, forge, secrets }`, each a sentence, or null for all where no live machine is known that could run it. */
export function jobsHold(trigger, snapshot) {
  const hosts = triggerSandboxHosts(trigger, snapshot ?? {}).filter((row) => row.blessed !== false && row.lacksLabels === undefined)
    .map((row) => ({ row: (snapshot.hostBudgets ?? []).find((h) => h.name === row.name), backend: row.backend })).filter(({ row }) => row !== undefined);
  const project = typeof trigger.project === "string" ? (snapshot?.projects?.projects ?? []).find((p) => p.id === trigger.project) : undefined;
  const optedOut = Array.isArray(project?.optOut) && project.optOut.includes("model-relay");
  const provider = trigger.provider ?? snapshot?.settings?.overlay?.provider ?? null;
  const bundle = own(snapshot?.secretBundles?.byIndex, String(trigger.index)) ?? null;
  const names = Number.isSafeInteger(trigger.secrets) ? trigger.secrets : 0;
  const local = trigger.runKind === "local" || (trigger.type === "cron" && typeof trigger.repository !== "string");
  const secrets = [
    names > 0 ? `${plural(names, "secret")} of its own${typeof trigger.secretsProfile === "string" ? `, through ${trigger.secretsProfile}` : ""}` : null,
    bundle?.id && !bundle.optedOut ? `the bundle ${bundle.id} of its project` : null,
  ].filter((part) => part !== null);
  return {
    model: hosts.length === 0 ? null : byMachine(hosts.map(({ row, backend }) => ({ name: row.name, words: modelHeldOn(row, { provider, backend, optedOut }) }))),
    forge: local && trigger.github !== true ? "none" : hosts.length === 0 ? null : byMachine(hosts.map(({ row, backend }) => ({ name: row.name, words: forgeHeldOn(row, trigger, backend) }))),
    secrets: secrets.length === 0 ? "none" : listed(secrets),
  };
}
