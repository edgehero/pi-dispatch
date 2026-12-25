/**
 * What the console reads of a deployment's health targets (issue #1316): the worker's own reader (`readHealth`) over the triggers
 * file as it stands now, with the machines that declare each probe. Reads only, and never throws: a file or a store that could not
 * be read is a word, and no target is then said to be met.
 *
 * ROLES. An operator reads all of it. A viewer and an agent token read the same without a probe's path, which is asked for by the
 * role alone and read from this machine's own `PI_HEALTH_PROBES`: another machine's path is that machine's, and no answer has it.
 */
import * as nodeFs from "node:fs";
import { parseHealthProbes } from "@edgehero/pi-dispatch/health-profiles";
import { readHealth } from "@edgehero/pi-dispatch/health-view";
import { parseTriggersDocument } from "@edgehero/pi-dispatch/triggers";

/** The words of an answer that could not be made. */
export const HEALTH_UNREAD = Object.freeze(["file-unreadable", "file-invalid", "store-unreadable"]);

/** This machine's probes with their paths, an operator's; none where the setting is unset or the worker would refuse it. */
function probePathsOf(env) {
  try {
    return { ...parseHealthProbes(env?.PI_HEALTH_PROBES) };
  } catch {
    return {};
  }
}

/**
 * This machine's own probes for the page of the machine (an operator's alone, which the caller holds): `{ state: "read", probes: [{ name,
 * path }] }` in the order they are declared, or `{ state: "refused", why }` where the worker would not start with the value. `why` is the
 * parser's, which names an entry and never a path.
 */
export function ownProbes(env) {
  try {
    return { state: "read", probes: Object.entries(parseHealthProbes(env?.PI_HEALTH_PROBES)).map(([name, path]) => ({ name, path })) };
  } catch (error) {
    return { state: "refused", why: error?.piDispatchConfig === true ? error.message : "it could not be read" };
  }
}

/** The probes the registry's rows advertise, `[{ name, hosts }]` by name: what a target's form can offer. */
export function declaredProbes(hosts) {
  const by = new Map();
  for (const host of Array.isArray(hosts) ? hosts : []) {
    for (const cap of Array.isArray(host?.caps) ? host.caps : []) {
      if (typeof cap !== "string" || !cap.startsWith("h:") || typeof host.name !== "string") continue;
      by.set(cap.slice(2), [...(by.get(cap.slice(2)) ?? []), host.name]);
    }
  }
  return [...by].map(([name, on]) => ({ name, hosts: on.sort() })).sort((a, b) => (a.name < b.name ? -1 : 1));
}

/**
 * `makeHealthReads({ redis, triggersPath, env, hosts, fs, now })` -> `{ read({ project, role }) }`. `read` answers
 * `{ sources, projects, probes }` (`readHealth`'s, with `declaredProbes`), or `{ unread }`, one of `HEALTH_UNREAD`. `project` is one
 * project's id, or null for all; `role` is an operator's only where it says `operator`. `hosts` answers the registry rows last read.
 */
export function makeHealthReads({ redis, triggersPath, env = () => ({}), hosts = () => [], fs = nodeFs, now = Date.now }) {
  return {
    async read({ project = null, role = "viewer" } = {}) {
      let text = null;
      try {
        text = fs.readFileSync(triggersPath, "utf8");
      } catch (error) {
        if (error?.code !== "ENOENT") return { unread: "file-unreadable" };
      }
      // No file holds no target, as it holds no rule.
      let doc = { watchSources: {}, triggers: [] };
      try {
        if (text !== null) doc = parseTriggersDocument(text, triggersPath);
      } catch {
        return { unread: "file-invalid" };
      }
      try {
        return { ...(await readHealth({ redis, doc, project, probePaths: role === "operator" ? probePathsOf(env() ?? {}) : null, now })), probes: declaredProbes(hosts()) };
      } catch {
        return { unread: "store-unreadable" };
      }
    },
  };
}
