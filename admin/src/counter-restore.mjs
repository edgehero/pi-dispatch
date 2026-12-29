/**
 * A lost spend counter, raised again from what the machines' own runs counted in it (issue #1361, `DES-DOLLAR-RESERVE-AND-SETTLE`).
 *
 * A deployment's day, week and month counters live in Valkey alone. After a flush, a restore or an eviction the cap opens again
 * for what was spent already (docs/costs.md, "When a counter resets"). Each machine's worker adds up its own runs
 * (`counted-dollars`, worker/src/counted-dollars.mjs); this file adds the machines up, and says no where one is missing.
 *
 * THE RULES. (1) Only up: the amount is a lower bound of what was spent, and the write is `raiseWindowCounter`'s, which never
 * lowers. It writes only where nothing moved since the machines were asked: the counter still holds exactly the value read here,
 * AND the token this restore put in Valkey before it read anything is still its own. The value alone is not enough, since a job
 * that settles into a missing counter, or into one that is clamped at 0, leaves the value as it was while its money is no longer
 * what its machine answered. Every settlement that moves money removes the token in its own script (`settle_key`), a flush takes it
 * along, and another console's restore puts its own over it, so each of them refuses the write. A worker from before the token
 * would not remove it, and does not answer the question either, so rule 2 refuses for it. (2) Every machine or none: a machine that is off, did not answer, is
 * from an older release, or could not read some of its runs refuses the window by name, never a smaller sum. (3) What cannot be
 * known is said: a machine no record, row or automation names any more, and runs whose records do not say where they counted.
 *
 * The preview and the Confirm both ask everybody, and the Confirm goes on only where every figure is the same: a run that ended
 * meanwhile, a second click and midnight each change one, and then nothing is written. Only the Confirm puts a token: what changes
 * between the two is found by the figures, what changes after the Confirm's own answers by the token.
 */
import { createHash } from "node:crypto";
import * as nodeFs from "node:fs";
import { DEPLOYMENT_WINDOWS, counterMicrosOf, deploymentWindowsAt } from "@edgehero/pi-dispatch/dollar-budget";
import { parseTriggersDocument } from "@edgehero/pi-dispatch/triggers";

export const RESTORE_WINDOWS = DEPLOYMENT_WINDOWS;
export const WINDOW_WORDS = Object.freeze({
  day: { its: "today's", cap: "daily", began: "today began" },
  week: { its: "this week's", cap: "weekly", began: "this week began" },
  month: { its: "this month's", cap: "monthly", began: "this month began" },
});
/** The way where no button can help: the commands, a lower cap or a pause, each written out there. */
export const BY_HAND = "Lower the cap until it resets, or raise the counter by hand, as docs/costs.md says under When a counter resets";
/** The same for more than one. */
export const BY_HAND_EACH = "Lower the caps until they reset, or raise the counters by hand, as docs/costs.md says under When a counter resets";
const SHORT_WORDS = Object.freeze({
  "runs-removed": (name, w) => `${name} removes its run records sooner than ${w.began} (PI_LOG_RETENTION_DAYS), so some of them are gone`,
  "runs-unread": (name) => `${name} has files of its runs and what they cost that it could not read or write`,
  "holds-unknown": (name) => `a job on ${name} is taking or settling money right now, or what one left in this counter is not known`,
  "tries-unsaid": (name, w) => `${name} ran jobs since ${w.began} under a version that did not write down each try, so what a retried or crashed one left in the counter is not known. That ends when this counter resets. ${BY_HAND}`,
  residents: (name) => `${name} has an always-on automation that may hold money in this counter, and no run record says how much. ${BY_HAND}`,
});

/**
 * Who has to answer for the windows: `[{ name, live, version, lastMs, pinned }]`, every machine a live row, a run record or an
 * automation names. `lastMs` is when its last run on record ended, null for none.
 */
export function machinesToAsk({ rows = [], records = [], pinned = [], told = [] }) {
  const by = new Map();
  const at = (name) => { if (!by.has(name)) by.set(name, { name, live: false, version: null, lastMs: null, pinned: false }); return by.get(name); };
  for (const row of rows) Object.assign(at(row.name), { live: true, version: typeof row.version === "string" ? row.version : null });
  const seen = (name, ms) => { if (typeof name === "string" && name !== "" && Number.isFinite(ms)) at(name).lastMs = Math.max(at(name).lastMs ?? 0, ms); };
  for (const r of records) seen(r?.host, Date.parse(r?.endedAt ?? ""));
  for (const { name, lastMs } of told) seen(name, lastMs);
  for (const name of pinned) at(name).pinned = true;
  return [...by.values()].sort((a, b) => (a.name < b.name ? -1 : 1));
}

/** Why a machine that did not give its figures did not, in words. */
const noAnswer = (m, answer) => {
  if (!m.live) return `${m.name} is off or not connected, and only its own worker can read its runs`;
  if (answer?.reason === "unsupported") return `${m.name}'s worker${m.version ? ` (version ${m.version})` : ""} is from before the console could ask this`;
  if (answer?.reason === "logs-unreadable") return `${m.name}'s worker could not read its run records`;
  if (answer?.reason === "host-takes-no-requests") return `${m.name}'s worker takes no requests from the console (PI_HOST_REQUESTS=0)`;
  return `${m.name}'s worker did not answer`;
};

/**
 * One window's judgement, PURE: `{ window, key, bucket, ttlSeconds, endMs, capMicros, held, counterMicros, state, toMicros, machines,
 * uncounted, why }`. `state` is `raise` (the counter is below the sum), `whole` (it is not, so nothing was lost that this can see)
 * or `refused` with every reason in `why`; no amount is given for a refused one.
 */
export function judgeWindow({ window, nowMs, capMicros, held, machines, answers }) {
  const at = deploymentWindowsAt(nowMs)[window];
  const words = WINDOW_WORDS[window];
  const why = [];
  const rows = [];
  const counterMicros = counterMicrosOf(held);
  if (counterMicros === null) why.push(`${words.its} counter (${at.key}) does not hold a whole number, so it is not written over`);
  for (const m of machines) {
    const answer = answers.get(m.name);
    if (answer?.state === "planned") {
      const v = answer.plan.windows[window];
      if (v.bucket !== at.bucket) { why.push(`${m.name}'s clock is in another ${window} than this console's`); continue; }
      for (const s of v.short) why.push(SHORT_WORDS[s](m.name, words));
      if (answer.plan.hostsMore > 0) why.push(`${m.name}'s logs folder holds runs of more machines than it can name`);
      rows.push({ name: m.name, settledMicros: v.settledMicros, heldMicros: v.heldMicros, runs: v.runs, uncounted: v.uncounted });
    } else if (m.live || m.pinned || (m.lastMs !== null && m.lastMs >= at.startMs)) why.push(noAnswer(m, answer));
  }
  if (rows.length === 0 && why.length === 0) why.push("no machine is connected, and only a machine's own worker can read its runs");
  const toMicros = rows.reduce((n, r) => n + r.settledMicros + r.heldMicros, 0);
  if (!Number.isSafeInteger(toMicros)) why.push("the sum is out of range");
  const base = { window, key: at.key, bucket: at.bucket, ttlSeconds: at.ttlSeconds, endMs: at.endMs, capMicros, held, counterMicros, machines: rows, uncounted: rows.reduce((n, r) => n + r.uncounted, 0) };
  if (why.length > 0) return { ...base, state: "refused", toMicros: null, why: [...new Set(why)] };
  return { ...base, state: toMicros > counterMicros ? "raise" : "whole", toMicros, why: [] };
}

/** The always-on automations whose own money is in the deployment's counters, `[{ name, worker }]`: one with a day hold, paused too, since it may hold some from before. */
export const holdersOf = (residents) => Object.entries(residents ?? {}).filter(([, r]) => Number(r.dayHoldMicros) > 0).map(([name, r]) => ({ name, worker: r.worker }));
/** The same off the triggers file, for a page that offers no button that could only refuse; null where the file does not read, `[]` where there is none. */
export function restoreHolders({ triggersPath, fs = nodeFs }) {
  try {
    return holdersOf(parseTriggersDocument(fs.readFileSync(triggersPath, "utf8"), triggersPath).residents);
  } catch (error) {
    return error?.code === "ENOENT" ? [] : null;
  }
}

/** Every figure a Confirm holds to, as one digest. */
export const restoreDigest = (j) => createHash("sha256").update(JSON.stringify({ window: j.window, bucket: j.bucket, held: j.held, to: j.toMicros, machines: j.machines })).digest("hex");

/**
 * Ask everybody and judge `window`: a judgement, or `{ unread }` with why nothing could be asked. `deps`: `caps()` the deployment's
 * `{ day, week, month }`, `counter(key)` the raw value, `fleet(sinceMs)` `{ rows, records }` or `{ unread }`, `pinned()` the names
 * automations are pinned to, and `ask(host)` one machine's answer. The counter is read BEFORE the machines are asked, so a job that
 * reserves while they answer is found by the write, and `begin()`, the Confirm's alone, puts the token before the counter is read, so
 * a job that settles is found too. The judgement carries that `token`.
 */
export async function readCounterRestore({ window, now, caps, counter, fleet, pinned, ask, begin = null }) {
  const nowMs = Number(now());
  const at = deploymentWindowsAt(nowMs);
  let capMicros;
  try { capMicros = caps()?.[window] ?? null; } catch { return { unread: "the deployment's caps could not be read" }; }
  if (capMicros === null) return { noCap: true };
  let held;
  let token = null;
  try { if (begin !== null) token = await begin(); } catch { return { unread: "Valkey did not answer" }; }
  try { held = await counter(at[window].key); } catch { return { unread: "Valkey did not answer" }; }
  const seen = await fleet(at[window].startMs);
  if (seen.unread) return { unread: seen.unread };
  let names;
  try { names = await pinned(); } catch { return { unread: "the triggers file does not read, so which machines have automations of their own is not known" }; }
  const answers = new Map();
  const told = [];
  const askAll = async (list) => Promise.all(list.map(async (m) => {
    let answer;
    try { answer = await ask(m.name); } catch { answer = { state: "refused", reason: "host-did-not-answer" }; }
    answers.set(m.name, answer);
    if (answer?.state === "planned") told.push(...answer.plan.hosts);
  }));
  const list = () => machinesToAsk({ rows: seen.rows, records: seen.records, pinned: names, told });
  await askAll(list().filter((m) => m.live));
  // The clock again: a counter read before midnight says nothing of the window that began since.
  const endMs = Number(now());
  if (deploymentWindowsAt(endMs)[window].key !== at[window].key) return { unread: `a new ${window} began while the machines were asked` };
  return { ...judgeWindow({ window, nowMs: endMs, capMicros, held, machines: list(), answers }), token };
}

/**
 * The console's own, over its readers: `{ read(window, { confirm }), raise(judgement) }`, `raise` for a judgement a Confirm read. A mirror or a registry that did not answer in full
 * refuses, since a machine may be missing from it; a deployment with no mirror was read whole.
 */
export function makeCounterRestore({ rm, paths, env, hostRequests, triggersPath = null, fs = nodeFs, now = Date.now }) {
  // The machines this console's own triggers file sends work to, a resident's included. No file is no automations; one that does not read throws.
  const pinned = () => {
    let text;
    try { text = fs.readFileSync(triggersPath, "utf8"); } catch (error) { if (error?.code === "ENOENT") return []; throw error; }
    const { triggers, residents } = parseTriggersDocument(text, triggersPath);
    return [...new Set([...triggers.flatMap((t) => (typeof t?.run?.worker === "string" && t.off !== true ? [t.run.worker] : [])), ...holdersOf(residents).map((r) => r.worker)])];
  };
  return {
    read: (window, { confirm = false } = {}) => readCounterRestore({
      window, now, begin: confirm ? () => rm.beginCounterRestore({ url: paths.valkeyUrl }) : null,
      caps: () => rm.deploymentCaps({ settingsFile: paths.settingsFile, env }),
      counter: (key) => rm.readRawCounter({ url: paths.valkeyUrl, key }),
      async fleet(sinceMs) {
        const [hosts, seen] = await Promise.all([rm.readHosts({ url: paths.valkeyUrl, now, prune: false }), rm.readFleetRecords({ url: paths.valkeyUrl, env, sinceMs, now, fs }).catch(() => null)]);
        if (!Array.isArray(hosts?.hosts) || hosts.unreachable || hosts.incomplete) return { unread: "the list of machines could not be read in full" };
        if (seen === null || seen.unread) return { unread: "the fleet's run records could not be read in full, so which machines ran jobs is not known" };
        return { rows: hosts.hosts, records: seen.records };
      },
      pinned: triggersPath === null ? () => [] : pinned,
      ask: (host) => hostRequests.askHost({ host, op: "counted-dollars", phase: "plan", input: {}, by: "console" }),
    }),
    raise: async (j) => {
      // The last answers and the write have midnight between them once in a while: yesterday's counter is nobody's any more.
      if (deploymentWindowsAt(Number(now()))[j.window].key !== j.key) return { invalid: `A new ${j.window} began before the counter was raised. Nothing was changed. Look again.` };
      return rm.raiseCounter({ url: paths.valkeyUrl, window: { key: j.key, ttlSeconds: j.ttlSeconds }, held: j.held, toMicros: j.toMicros, token: j.token });
    },
  };
}
