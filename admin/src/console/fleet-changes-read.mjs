/**
 * What the pages that change the fleet itself read beside the snapshot (issue #1361, `REQ-OPERATOR-CONSOLE-SCREENS`): the machines
 * that are being renamed or retired and how a retirement ended (Fleet), what is still bound to one machine (its Retire page), where
 * Valkey listens (Add a machine), and the fleet's upgrade with what is left after it (Upgrade).
 *
 * NOTHING IS ASKED OF A MACHINE HERE. What only a machine's own files say, its always-on automations, its kept sandboxes and its
 * sign-ins, is said by its row or by its plan, and a page that has neither says so. A read that failed is `{ unread: true }` and never an
 * empty answer.
 *
 * NO KEYSPACE SCAN ON A LIVE LOAD. A machine that left has no row, so its record is found by its name: the names this console saw, and at
 * most once a minute, on a person's own request, one scan for the rest.
 */
import { networkInterfaces } from "node:os";
import { boundInValkey, failedOn, hostChangingKey } from "@edgehero/pi-dispatch/machine-names";
import { hostRetiredKey, parseRetired } from "@edgehero/pi-dispatch/machine-journal";
import { machineName } from "@edgehero/pi-dispatch/setup-contract";

/** How long Fleet says how a retirement ended; the machine's own page says it for the record's 30 days. */
export const ENDED_SHOWN_MS = 24 * 3_600_000;
const SCAN_EVERY_MS = 60_000;
const NAMES_MAX = 512;
const BOUND_KEPT_MS = 5_000;
const SKEWED_KEPT_MS = 30_000;
const LOOPBACK = new Set(["127.0.0.1", "localhost", "::1", "[::1]"]);

/** Where a Valkey address points, `{ host, port, local }`, and never the password in it; null for text that is no address. */
export function valkeyPlace(url) {
  if (url === null || url === undefined || url === "") return { host: "127.0.0.1", port: 6379, local: true };
  try {
    const u = new URL(url);
    if (!/^rediss?:$/.test(u.protocol) || u.hostname === "") return null;
    return { host: u.hostname, port: u.port === "" ? 6379 : Number(u.port), local: LOOPBACK.has(u.hostname) };
  } catch { return null; }
}

/**
 * `gone` is `makeGoneMachines`' service with its `open`, `questions` and `tasks`, `upgrade()` the fleet upgrade's, `readEnv` the
 * deployment's `.env` as its services read it, `hostSetup()` whether this console may set its machine up.
 */
export function makeFleetChangeReads({ redis = null, gone = null, upgrade = () => null, self = () => null, readEnv = () => { throw new Error("no reader"); }, hostSetup = () => false, finished = () => null, interfaces = networkInterfaces, now = Date.now } = {}) {
  const names = new Set();
  let scannedAt = -Infinity;
  const kept = new Map();
  /** One read of `key` at a time, its answer kept `ms`: a page that is open reads again every few seconds. */
  const once = (key, ms, read) => {
    const had = kept.get(key);
    if (had && (had.until === null || Number(now()) < had.until)) return had.got;
    const entry = { until: null, got: Promise.resolve().then(read).catch(() => ({ unread: true })) };
    kept.set(key, entry);
    if (kept.size > 64) kept.delete(kept.keys().next().value);
    entry.got.then(() => { entry.until = Number(now()) + ms; });
    return entry.got;
  };
  const note = (name) => { if (machineName(name) && (names.has(name) || names.size < NAMES_MAX)) names.add(name); };
  async function scan() {
    for (const of of [hostChangingKey, hostRetiredKey]) {
      let cursor = "0";
      do {
        const [next, keys] = await redis.scan(cursor, "MATCH", of("*"), "COUNT", 1000);
        cursor = next;
        for (const key of keys) note(key.slice(of("").length));
      } while (cursor !== "0");
    }
  }
  const me = () => { try { return self(); } catch { return null; } };
  /** An address of this very machine, which its worker calls holding Valkey as much as a loopback one. */
  const isOwn = (host) => { try { return Object.values(interfaces()).flat().some((i) => i?.address === host.replace(/^\[|\]$/g, "")); } catch { return false; } };
  /** Where the Valkey this console reads is, off its deployment's `.env`: `here` where that is this console's own machine. */
  function valkey() {
    let read = null;
    try { read = readEnv(["VALKEY_URL", "PI_VALKEY_LISTEN"]); } catch { return { unread: true }; }
    if ((read?.unread ?? []).length > 0) return { unread: true };
    const place = valkeyPlace(read.env?.VALKEY_URL ?? null);
    if (place === null) return { unread: true };
    const listen = read.env?.PI_VALKEY_LISTEN;
    return { ...place, here: place.local || isOwn(place.host), listen: typeof listen === "string" && listen !== "" ? listen : null, self: me(), hostSetup: hostSetup() === true, finished: place.local ? finished() : null };
  }

  return {
    valkey,
    /** For Fleet and Upgrade: `{ changing: [{ host, op }], ended }`, `ended` the retirements of the last day, the newest first. */
    async changes(rows = [], { live = false } = {}) {
      if (redis === null) return { unread: true };
      for (const h of rows) note(h?.name);
      try {
        if (!live && Number(now()) - scannedAt >= SCAN_EVERY_MS) { await scan(); scannedAt = Number(now()); }
        const all = [...names];
        if (all.length === 0) return { changing: [], ended: [] };
        const got = await redis.mget(...all.map(hostChangingKey), ...all.map(hostRetiredKey));
        const changing = all.flatMap((host, i) => (["rename", "retire"].includes(got[i]) ? [{ host, op: got[i] }] : []));
        const ended = all.flatMap((host, i) => {
          const r = parseRetired(got[all.length + i]);
          return r !== null && r.host === host && Number(now()) - r.at < ENDED_SHOWN_MS && !changing.some((c) => c.host === host) ? [r] : [];
        });
        return { changing: changing.sort((a, b) => a.host.localeCompare(b.host)), ended: ended.sort((a, b) => b.at - a.at) };
      } catch { return { unread: true }; }
    },
    /**
     * What is bound to `host`, as far as Valkey and this console's own triggers file say: `{ live, bound, failed, cut, upgrading, changing,
     * unknown, refused }`. Of a machine that runs, what is in its own files is not in here. `{ unread: true }` where any of it was not read.
     */
    async leaving(host) {
      if (redis === null || gone === null) return { unread: true };
      const [got, changing] = await Promise.all([
        once(`leaving:${host}`, BOUND_KEPT_MS, async () => {
          const got = await gone.facts(host, "none");
          if (got.unknown) return { unknown: true };
          if (got.facts.live !== true) return { live: false, bound: got.facts.bound, failed: got.facts.failed, cut: got.facts.cut, upgrading: got.facts.upgrading === true };
          const [bound, failed, automations] = await Promise.all([boundInValkey(redis, host, gone.reads), failedOn(host, gone.reads), gone.automations(host)]);
          return { live: true, bound, failed, automations };
        }),
        Promise.resolve().then(() => redis.get(hostChangingKey(host))).then((op) => ({ op: ["rename", "retire"].includes(op) ? op : null }), () => ({ unread: true })),
      ]);
      return got.unread || changing.unread ? { unread: true } : { ...got, changing: changing.op };
    },
    /**
     * The fleet's upgrade: `{ record, stranded, unreadable, version, managed, self }`, and once it is over `left`, the runs an older
     * release refused meanwhile that nobody ran again: `{ runs, claimed, short }`.
     */
    async upgrade() {
      const svc = upgrade();
      if (!svc) return { unread: true };
      let got;
      try { got = await svc.read(); } catch { return { unread: true }; }
      const record = got.record ?? null;
      const out = { record, stranded: got.stranded === true, unreadable: got.unreadable === true, version: svc.version ?? null, managed: svc.consoleManaged() === true, self: me() };
      if (record === null || !["done", "ended"].includes(record.state)) return out;
      return { ...out, left: await once(`skewed:${record.id}:${record.rev}`, SKEWED_KEPT_MS, async () => {
        const skewed = await svc.skewed(record.at, record.endedAt ?? record.resumedAt ?? undefined);
        const before = await svc.reruns(skewed.runs.map((run) => run.jobId));
        return { runs: skewed.runs.filter((run) => !Object.hasOwn(before, run.jobId)).map((run) => run.jobId), claimed: Object.keys(before).length, short: skewed.short === true };
      }) };
    },
  };
}
