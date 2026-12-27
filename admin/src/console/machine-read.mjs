/**
 * What a machine's own page and its Settings read beside the snapshot (issue #1361, `REQ-OPERATOR-CONSOLE-SCREENS`): the machine's disk
 * record (issue #1422), whether it retired, and for an operator's Settings the last requests to it, what this console keeps of its log
 * and its images for ten minutes, and what is known of the console's OWN machine alone: its folders, what its `.env` says of the settings,
 * where Valkey listens, and this console's service.
 *
 * A read that failed is `{ unread: true }` or null and never an empty answer. No machine publishes a path or a setting's value beyond
 * its row (four plain settings, issue #1632), so another machine's folders are not here to draw. An agent's load reads none of this (`pages.mjs`).
 */
import { existsSync } from "node:fs";
import { readDiskRecord } from "@edgehero/pi-dispatch/disk-doctor";
import { readRenamed, readRetired } from "@edgehero/pi-dispatch/machine-journal";
import { readReceiverStatus } from "@edgehero/pi-dispatch/receiver-status";
import { hostDiskOf } from "../machine-view.mjs";

/** The settings of the console's own machine its page draws beside the field that changes each: no secret, and no address but Valkey's. */
export const OWN_KEYS = Object.freeze(["VALKEY_URL", "PI_VALKEY_LISTEN", "PI_EGRESS", "PI_GLOBAL_ALLOW_EXTENSIONS", "PI_SANDBOX_IDLE_MINUTES", "PI_LOG_RETENTION_DAYS", "PI_BACKENDS", "PI_BACKEND_FLOOR"]);
/** Whether this release has the metrics command a machine's timer runs. */
const metricsThere = () => { try { return existsSync(new URL("./metrics-cli.mjs", import.meta.resolve("@edgehero/pi-dispatch/machine-journal"))); } catch { return false; } };
const LOOPBACK = new Set(["127.0.0.1", "localhost", "::1", "[::1]"]);
const loopback = (url) => { try { return LOOPBACK.has(new URL(url).hostname); } catch { return false; } };

/**
 * `readEnv(keys)` the deployment's `.env` as its services read it, `{ env, unread }`, which throws where it does not read; `paths` the
 * console's own; `finished()` the word of a change of Valkey's address that was cut short, or null.
 */
export function makeMachineReads({ redis = null, hostRequests = null, self = () => null, readEnv = () => { throw new Error("no reader"); }, paths = {}, dir = null, version = null, managed = () => false, hostSetup = () => false, startedAt = null, finished = () => null, metricsReady = metricsThere } = {}) {
  const held = async (read) => { if (redis === null) return { unread: true }; try { return { value: await read() }; } catch { return { unread: true }; } };
  const disk = async (host) => { const got = await held(() => readDiskRecord(redis, host)); return got.unread ? got : hostDiskOf(got.value); };
  const retired = async (host) => { const got = await held(() => readRetired(redis, host)); return got.unread ? got : got.value; };
  const renamed = async (host) => (await held(() => readRenamed(redis, host))).value ?? null;
  /** Its receiver as it reported itself: `{ version, startedAt }`, null for none, or unread. */
  const receiver = async (host) => {
    const got = await held(() => readReceiverStatus(redis, { names: [host] }));
    const row = got.unread ? null : got.value.hosts.find((h) => h.name === host) ?? null;
    if (got.unread || row?.unreadable || (row === null && got.value.complete !== true)) return { unread: true };
    return row === null ? null : { version: row.version, startedAt: row.startedAt };
  };
  function own() {
    let read = null;
    try { read = readEnv(OWN_KEYS); } catch { read = null; }
    const unread = Array.isArray(read?.unread) ? read.unread : [];
    // A key of the file: its value, null where it is not set, and undefined where a line of it could not be read.
    const of = (key) => (read === null || unread.includes(key) ? undefined : read.env?.[key] ?? null);
    const [url, listen] = [of("VALKEY_URL"), of("PI_VALKEY_LISTEN")];
    // Valkey's address is shown where a change of it can be made: on Valkey's own machine, by a console that may set the machine up. No
    // address in the file is the shipped one, on this machine.
    const here = url !== undefined && listen !== undefined && (url === null || url === "" || loopback(url)) && hostSetup() === true;
    return {
      settings: Object.fromEntries(OWN_KEYS.filter((key) => key.startsWith("PI_") && key !== "PI_VALKEY_LISTEN").map((key) => [key, of(key)])),
      folders: { logs: paths.logsDir ?? null, jobs: paths.jobsDir ?? null, sandboxes: paths.sandboxDir ?? null, settings: paths.settingsFile ?? null },
      valkey: here ? { listen: typeof listen === "string" && listen !== "" ? listen : null, finished: finished() } : null,
    };
  }
  /** What its Settings draw without Valkey: what this console keeps for ten minutes, and its own machine's. */
  function local(host) {
    let me = null;
    try { me = self(); } catch { me = null; }
    const isOwn = me !== null && me === host;
    return {
      metrics: metricsReady(), log: hostRequests?.serviceLog?.(host) ?? null, images: hostRequests?.images?.(host) ?? null,
      own: isOwn ? own() : null,
      console: isOwn ? { version, dir, startedAt, managed: managed() === true, hostSetup: hostSetup() === true } : null,
    };
  }
  return {
    disk, retired,
    /** For the Overview: `{ disk, retired, renamed }`, `renamed` `{ to, at }` under a name a machine had before. */
    overview: async (host) => { const [d, r, n] = await Promise.all([disk(host), retired(host), renamed(host)]); return { disk: d, retired: r, renamed: n }; },
    /** For the Settings, an operator's alone. `own` null where the page is another machine's. */
    async settings(host) {
      const [d, r, took, requests] = await Promise.all([disk(host), retired(host), receiver(host), Promise.resolve().then(() => hostRequests?.requests?.(host)).then((got) => got ?? { unreachable: true }, () => ({ unreachable: true }))]);
      return { ...local(host), disk: d, retired: r, receiver: took, requests };
    },
    /** The same where the page stopped waiting for Valkey. */
    settingsUnread: (host) => ({ ...local(host), disk: { unread: true }, retired: { unread: true }, receiver: { unread: true }, requests: { unreachable: true } }),
  };
}
