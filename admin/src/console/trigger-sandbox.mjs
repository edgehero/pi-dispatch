/** Host facts qualify the venue declaration; an unreported blessing is never a negative verdict. */
import { ARCH_LABELS, hostAgainstNeeds, hostsForNeeds, hostsPlacedOn, jobNeeds } from "@edgehero/pi-dispatch/capabilities";

/** The snapshot's host rows as the routing rule reads the registry's (issue #1321): their tokens joined, an undated row undated. */
export const placementRows = (rows) => (Array.isArray(rows) ? rows : []).map((h) => ({ name: h.name, routes: h.routes, caps: (h.caps ?? []).join(","), staleMs: h.staleMs ?? undefined }));

/** What a trigger's jobs ask of a machine, from the console's view of it, whose `secrets` is a count and never the map. */
export const triggerNeeds = (trigger) => jobNeeds({ secretsProfile: trigger.secretsProfile, ...(trigger.secrets > 0 ? { secrets: { declared: true } } : {}), waitFor: trigger.waitFor, backend: trigger.backend, requires: trigger.requires });

/**
 * The live machines a trigger's jobs may meet, each with what it says of the venue. A machine without a secret or wait profile
 * they need is left out where it publishes its list, and so is one these jobs are not sent to because another can run them and
 * takes them on its own queue (issue #1321): it would refuse one, and is handed none. Any other that does not run the venue
 * (`blessed`) or lacks a label they require (`lacksLabels`) is kept, since that is a refusal to say.
 */
export function triggerSandboxHosts(trigger, snapshot = {}) {
  const needs = jobNeeds({ secretsProfile: trigger.secretsProfile, ...(trigger.secrets > 0 ? { secrets: { declared: true } } : {}), waitFor: trigger.waitFor });
  const labels = jobNeeds({ requires: trigger.requires });
  const rows = Array.isArray(snapshot.hostBudgets) ? snapshot.hostBudgets : [];
  const placed = trigger.type === "cron" || trigger.runKind === "local" ? [] : hostsPlacedOn({ hosts: placementRows(rows), needs: triggerNeeds(trigger) });
  return rows.filter((host) => (!trigger.worker || host.name === trigger.worker) && (placed.length === 0 || placed.includes(host.name)) && (trigger.type === "cron" || !needs.length || host.capsSeen !== true || needs.every((n) => host.caps?.includes(n)))).map((host) => {
    const backend = trigger.backend ?? host.backends?.default ?? null;
    const lacks = labels.filter((n) => !host.caps?.includes(n)).map((n) => n.slice(2));
    return { name: host.name, backend, deploymentDefault: trigger.backend == null,
      blessed: backend === null || !Array.isArray(host.backends?.blessed) ? null : host.backends.blessed.includes(backend),
      capabilityUnknown: needs.length > 0 && host.capsSeen !== true, ...(lacks.length > 0 ? { lacksLabels: lacks } : {}) };
  });
}

/**
 * Which live machines can run a trigger's jobs (issue #1321), for its pages: `{ needs, placed, serving, lacking, unsure, nobody, inPart }`,
 * names each. `nobody` is true where there is a live machine and every one certainly lacks its venue or a label, and false where
 * one never said which venues it runs, or where a machine's row was not read (`inPart`): that one may be the machine. A schedule
 * and a local command run on a machine of their own, so only that one is asked, where the trigger names it. Null where the
 * machines were not read, or the trigger asks nothing of a machine.
 */
export function machinesFor(trigger, snapshot = {}) {
  const needs = jobNeeds({ backend: trigger?.backend, requires: trigger?.requires });
  if (needs.length === 0 || !Array.isArray(snapshot?.hostBudgets)) return null;
  const rows = placementRows(snapshot.hostBudgets).filter((h) => !trigger.worker || h.name === trigger.worker);
  const lacks = Object.fromEntries(rows.map((h) => [h.name, hostAgainstNeeds(h, needs).lacks]));
  const { live: _live, ...found } = hostsForNeeds({ hosts: rows, needs });
  const inPart = snapshot.queue?.registryReadInPart === true && !(trigger.worker && snapshot.hostBudgets.some((h) => h.name === trigger.worker && h.notRead !== true));
  return { needs, ...found, nobody: found.nobody && !inPart, inPart, lacks, placed: trigger.type === "cron" || trigger.runKind === "local" ? [] : hostsPlacedOn({ hosts: placementRows(snapshot.hostBudgets), needs: triggerNeeds(trigger) }) };
}

const NEED_WORDS = Object.freeze({ b: "the venue", l: "the label", s: "the secret profile", w: "the check" });
/** A need's token in words: `the label gpu`, `the venue podman`. */
export const needWords = (token) => `${NEED_WORDS[token.slice(0, 1)] ?? "a need"} ${token.slice(2)}`;

/** The labels the live machines hold, sorted, each with the machines that hold it: what `run.requires` can ask for now. */
export function labelsHeld(snapshot = {}) {
  const held = new Map();
  for (const host of Array.isArray(snapshot?.hostBudgets) ? snapshot.hostBudgets : []) {
    for (const token of Array.isArray(host.caps) ? host.caps : []) if (token.startsWith("l:")) held.set(token.slice(2), [...(held.get(token.slice(2)) ?? []), host.name]);
  }
  return [...held].sort(([a], [b]) => (ARCH_LABELS.includes(a) - ARCH_LABELS.includes(b)) || (a < b ? -1 : 1)).map(([label, hosts]) => ({ label, hosts }));
}
