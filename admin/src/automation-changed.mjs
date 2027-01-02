/**
 * What a person last changed of an automation's models, limits or instructions (issue #1724, `INT-AUTOMATION-CHANGED-KEY`): its values from before beside what they became, so its page can set the runs
 * before beside the runs since and put it back. The triggers file holds the values of now and no other.
 *
 *   automation:changed   HASH   the automation's mark (`automationMark`: its event, name, kind and flow, never its place) to `{ v, at, by, was, now }`,
 *                             and `made <its mark>` to `{ v, at, by }`, who added it in the console and when
 *
 * ONE CHANGE AN AUTOMATION, the newest. Changes within `ONE_CHANGE_MS` of each other are one, from what stood before the first: a person who corrects a number a minute later tried one thing. One that
 * ends where it began is no change any more. Two automations with one mark cannot be told apart, so neither has one.
 */
import { isOver, outcomeCostOf } from "@edgehero/pi-dispatch/outcomes";
import { automationMark } from "@edgehero/pi-dispatch/trigger-identity";
import { triggerEntryDigest } from "./trigger-edit-core.mjs";

export const AUTOMATION_CHANGED_KEY = "automation:changed";
/** What the page calls its models, its limits and its instructions, in the words of the file. */
export const CHANGE_FIELDS = Object.freeze({
  models: Object.freeze(["provider", "model", "models", "modelSelection", "fallbackModels", "auxiliaryModels", "optionalModels", "thinkingLevel"]),
  limits: Object.freeze(["maxTurns", "maxCostUsd", "maxSubscriptionUsd", "idleTimeoutMinutes", "stallTimeoutMinutes", "maxMinutes"]),
  instructions: Object.freeze(["instructions", "task"]),
});
const FIELDS = Object.freeze(Object.values(CHANGE_FIELDS).flat());
/** One of them in words, where its value is one number or word: on the automation's page and in the preview of Put it back alike. */
const NAMES = Object.freeze({
  maxTurns: "turns a run", maxCostUsd: "limit in dollars a run", maxSubscriptionUsd: "limit on a plan a run", idleTimeoutMinutes: "minutes without a sign of life", stallTimeoutMinutes: "minutes one command may take", maxMinutes: "minutes a run",
  provider: "provider", model: "model", thinkingLevel: "thinking",
});
/** What a change of `key` is in one phrase with both its values, "turns a run from 60 to 40", null for one that has no such words. A side that is not set is the deployment's. */
export function valueChange(key, was, now) {
  const short = (v) => v === null || v === undefined || (["string", "number"].includes(typeof v) && String(v).length <= 60);
  if (!Object.hasOwn(NAMES, key) || !short(was) || !short(now)) return null;
  const value = (v) => (v === null || v === undefined ? "the deployment's" : key.endsWith("Usd") && Number.isFinite(Number(v)) ? `$${Number(v).toFixed(2)}` : String(v));
  return `${NAMES[key]} from ${value(was)} to ${value(now)}`;
}
export const ONE_CHANGE_MS = 60 * 60_000;
/** How long one is kept, and the most there are: past either the oldest goes. */
export const CHANGED_KEEP_MS = 60 * 86_400_000;
export const CHANGED_MAX = 128;
export const CHANGED_COMMAND_MS = 1_000;
const VALUE_MAX_BYTES = 16 * 1024;

const ordered = (value) => (Array.isArray(value) ? value.map(ordered) : value !== null && typeof value === "object" ? Object.fromEntries(Object.keys(value).sort().map((k) => [k, ordered(value[k])])) : value);
const same = (a, b) => JSON.stringify(ordered(a ?? null)) === JSON.stringify(ordered(b ?? null));
const own = (o, k) => (o !== null && typeof o === "object" && Object.hasOwn(o, k) ? o[k] : undefined);
const plain = (v) => v !== null && typeof v === "object" && !Array.isArray(v);

/** The entries of a triggers file's text by their mark, those with one of their own; null for a text that is no such file. */
function entriesOf(text) {
  let doc;
  try { doc = JSON.parse(text); } catch { return null; }
  if (!Array.isArray(doc?.triggers)) return null;
  const by = new Map();
  for (const entry of doc.triggers) { const mark = automationMark(entry); by.set(mark, by.has(mark) ? null : entry); }
  return by;
}

/** What a write of the triggers file changes of these fields, `[{ mark, was, now }]`, each side the fields that differ, null for one that is not set. Pure: both texts are the plan's own. */
export function automationChanges(beforeText, afterText) {
  if (typeof beforeText !== "string" || typeof afterText !== "string" || beforeText === afterText) return [];
  const [before, after] = [entriesOf(beforeText), entriesOf(afterText)];
  if (before === null || after === null) return [];
  return [...after].flatMap(([mark, entry]) => {
    const old = before.get(mark);
    if (!entry || !old) return [];
    const moved = FIELDS.filter((k) => !same(own(old.run, k), own(entry.run, k)));
    const side = (run) => Object.fromEntries(moved.map((k) => [k, own(run, k) ?? null]));
    return moved.length === 0 ? [] : [{ mark, was: side(old.run), now: side(entry.run) }];
  });
}

const MADE = "made ";
/** The automations a write of the triggers file adds, `[{ mark, made: true }]`. One whose name, event or flow changed has another mark and is no new one: the file has as many entries as before. */
export function automationsMade(beforeText, afterText) {
  if (typeof beforeText !== "string" || typeof afterText !== "string") return [];
  const [before, after] = [entriesOf(beforeText), entriesOf(afterText)];
  if (before === null || after === null || JSON.parse(afterText).triggers.length <= JSON.parse(beforeText).triggers.length) return [];
  const added = [...after].filter(([mark, entry]) => entry && !before.has(mark)).map(([mark]) => ({ mark, made: true }));
  return added.length === JSON.parse(afterText).triggers.length - JSON.parse(beforeText).triggers.length ? added : [];
}
/** Who added one and when, as it is read back, or null. */
export function madeOf(text) {
  let v;
  try { v = JSON.parse(text); } catch { return null; }
  return v?.v === 1 && Number.isSafeInteger(v.at) && typeof v.by === "string" && v.was === undefined ? { at: v.at, by: v.by } : null;
}

/** One as it is read back, or null: a shape this release does not know is nobody's change. */
export function changedOf(text) {
  let v;
  try { v = JSON.parse(text); } catch { return null; }
  if (v?.v !== 1 || !Number.isSafeInteger(v.at) || typeof v.by !== "string" || !plain(v.was) || !plain(v.now)) return null;
  const keys = Object.keys(v.was);
  if (keys.length === 0 || keys.length !== Object.keys(v.now).length || keys.some((k) => !FIELDS.includes(k) || !Object.hasOwn(v.now, k))) return null;
  return { at: v.at, by: v.by, was: v.was, now: v.now };
}

/** `next` after `last`, as one change where they are close, or null where nothing is left of it. */
export function changeAfter(last, next) {
  if (last === null || next.at - last.at >= ONE_CHANGE_MS || next.at < last.at) return next;
  const [was, now] = [{ ...next.was, ...last.was }, { ...last.now, ...next.now }];
  const left = Object.keys(was).filter((k) => !same(was[k], now[k]));
  return left.length === 0 ? null : { ...next, was: Object.fromEntries(left.map((k) => [k, was[k]])), now: Object.fromEntries(left.map((k) => [k, now[k]])) };
}

/** Whether the automation still has what the change made of it: one that was changed elsewhere since is no longer this change's to put back. */
export const stillChanged = (change, run) => Object.entries(change.now).every(([k, v]) => same(own(run, k), v));

/** KEYS: the hash. ARGV: the field, the bytes that were read ("" for none), the bytes to write ("" to take it away). 1 where they stood as read. */
const SWAP = `-- automation-changed
if (redis.call('HGET', KEYS[1], ARGV[1]) or '') ~= ARGV[2] then return 0 end
if ARGV[3] == '' then redis.call('HDEL', KEYS[1], ARGV[1]) else redis.call('HSET', KEYS[1], ARGV[1], ARGV[3]) end
return 1`;

export function makeAutomationChanged({ redis, now = () => Date.now(), log = () => {}, key = AUTOMATION_CHANGED_KEY, commandMs = CHANGED_COMMAND_MS }) {
  const bounded = async (run, late) => {
    let timer;
    const over = new Promise((resolve) => { timer = setTimeout(resolve, commandMs, late); });
    try { return await Promise.race([run(), over]); } finally { clearTimeout(timer); }
  };
  async function keep(changes, by) {
    const at = now();
    const all = Object.entries((await redis.hgetall(key)) ?? {});
    const fieldOf = (c) => (c.made === true ? `${MADE}${c.mark}` : c.mark);
    for (const change of changes) {
      if (change.made === true) {
        // One of the same mark was there before and is gone: what a person changed of that one is not this one's.
        await redis.hset(key, fieldOf(change), JSON.stringify({ v: 1, at, by }));
        await redis.hdel(key, change.mark);
        continue;
      }
      const text = all.find(([mark]) => mark === change.mark)?.[1] ?? "";
      const next = changeAfter(changedOf(text), { at, by, was: change.was, now: change.now });
      const bytes = next === null ? "" : JSON.stringify({ v: 1, ...next });
      if (Buffer.byteLength(bytes) > VALUE_MAX_BYTES) { await redis.eval(SWAP, 1, key, change.mark, text, ""); continue; }
      if (text !== "" || bytes !== "") await redis.eval(SWAP, 1, key, change.mark, text, bytes);
    }
    const others = all.filter(([mark]) => !changes.some((c) => fieldOf(c) === mark)).map(([mark, text]) => ({ mark, at: (mark.startsWith(MADE) ? madeOf(text) : changedOf(text))?.at ?? 0 })).sort((a, b) => b.at - a.at);
    const gone = others.filter((row, i) => at - row.at > CHANGED_KEEP_MS || i >= CHANGED_MAX - changes.length).map((row) => row.mark);
    if (gone.length > 0) await redis.hdel(key, ...gone);
  }
  return {
    /** After a write landed. It never fails the write: a change that could not be kept is a line in the log, and its page then says nothing of it. */
    keep: async (changes, by) => {
      if (changes.length === 0 || changes.length > CHANGED_MAX) return false;
      try { return await bounded(() => keep(changes, by).then(() => true), false); } catch (error) { log(`console: what an automation was before its change could not be kept (${error?.code ?? "error"})`); return false; }
    },
    /** `{ changes, made }`, each by mark, or `{ unread: true }`. */
    read: async () => {
      try {
        const got = await bounded(() => redis.hgetall(key), null);
        if (got === null) return { unread: true };
        const kept = (rows) => new Map(rows.filter(([, row]) => row !== null && now() - row.at <= CHANGED_KEEP_MS));
        const all = Object.entries(got), isMade = ([field]) => field.startsWith(MADE);
        return { changes: kept(all.filter((r) => !isMade(r)).map(([mark, text]) => [mark, changedOf(text)])), made: kept(all.filter(isMade).map(([field, text]) => [field.slice(MADE.length), madeOf(text)])) };
      } catch { return { unread: true }; }
    },
  };
}

/** From how many runs since a change on its panel makes place for a mark in Last 30 days (the WorkAutomationCalm card). */
export const SINCE_ENOUGH = 10;
/** How far back "before" reaches: the runs of the 30 days up to the change. A change is kept 60 days, so a report of 90 holds both sides. */
export const BEFORE_MS = 30 * 86_400_000;

/**
 * The runs before a change beside the runs since (issue #1724), from the outcomes report of this one automation (`computeOutcomes`: `rows`, `pulls`) and when its runs began.
 * A run belongs to the side it STARTED on, since it took its settings then; one whose start is not known goes by its end. A pull request counts once, on the side of the first of its runs there is:
 * its later runs only made more work of it. Nothing is concluded here: two sides, each with its number of runs. `paidMicros` is what a run cost on average where that is known, plans apart as
 * everywhere, null where it is known of none.
 */
export function comparedBy(change, report, startedAt = new Map()) {
  if (change === null || !Array.isArray(report?.rows) || !Array.isArray(report?.pulls)) return null;
  const rows = report.rows.map((r) => ({ ...r, from: startedAt.get(r.runId) ?? r.endedAt })).filter((r) => Number.isSafeInteger(r.from)).sort((a, b) => a.from - b.from);
  const pulls = new Map(report.pulls.map((p) => [p.key, p]));
  const seen = new Set();
  const side = (list, from) => {
    const own = [];
    for (const r of list) if (r.pull !== null && !seen.has(r.pull)) { seen.add(r.pull); if (r.from >= from && pulls.has(r.pull)) own.push(pulls.get(r.pull)); }
    const runs = list.filter((r) => r.from >= from), paid = runs.map((r) => r.billedMicros).filter(Number.isFinite), merged = own.filter((p) => p.delivery === "merged");
    return {
      runs: runs.length, unfollowed: runs.filter((r) => r.unfollowed === true).length, paidMicros: paid.length === 0 ? null : Math.round(paid.reduce((n, v) => n + v, 0) / paid.length), unpriced: runs.length - paid.length,
      merged: merged.length, open: own.filter((p) => p.delivery === "open").length, firstPass: merged.filter((p) => p.firstPass === true).length, firstPassUnknown: merged.filter((p) => p.firstPass === null).length,
    };
  };
  const before = side(rows.filter((r) => r.from < change.at), change.at - BEFORE_MS), since = side(rows.filter((r) => r.from >= change.at), change.at);
  return { before, since, enough: since.runs >= SINCE_ENOUGH, short: report.totals?.partial === true };
}

/** An automation's own history as the rows of a report that says nothing of what they opened. */
const runRows = (history) => history.filter(isOver).map((r) => ({ runId: r.jobId, endedAt: Date.parse(r.endedAt), pull: null, billedMicros: outcomeCostOf(r).billed })).filter((r) => Number.isFinite(r.endedAt));
/** A report with the runs of the automation's history that it does not hold: a machine follows no run where its outcomes are off, and those ran all the same. */
const withRuns = (report, history) => {
  if (!Array.isArray(report?.rows)) return report;
  const held = new Set(report.rows.map((r) => r.runId));
  return { ...report, rows: [...report.rows, ...runRows(history).filter((r) => !held.has(r.runId)).map((r) => ({ ...r, unfollowed: true }))] };
};
/** `comparedBy` for an automation that opens no pull request: its runs and what they cost, off its own history. */
const comparedByRuns = (change, history, short) => {
  const rows = runRows(history);
  const got = comparedBy(change, { rows, pulls: [], totals: { partial: short } }, startsOf(history));
  return { ...got, pulls: false };
};
const startsOf = (history) => new Map(history.map((r) => [r.jobId, Date.parse(r.startedAt)]).filter(([, at]) => Number.isFinite(at)));

/**
 * What a page says of its automation's first days and its last change: `{ made, changed }`, `made` who added it and when (`{ at, by }`) or null. `changed` is `{ change, compared, index, pageDigest }`, or null: none is kept, or none can be told of this row. `detail` is `triggerDetailOf`'s, `report` reads the outcomes of
 * 90 days of this one automation, or is null where it opens no pull request. One that was changed again in a way nobody kept has no "since" to tell of, so nothing is said. The entry is read off the file here, as the button's own write will be judged against it.
 */
export async function changedAutomation({ store, triggersPath, fs, index, detail, report }) {
  const texts = [];
  const none = { made: null, changed: null };
  try { texts.push(...JSON.parse(fs.readFileSync(triggersPath, "utf8")).triggers); } catch { return none; }
  const entry = texts[index];
  if (!plain(entry)) return none;
  const mark = automationMark(entry);
  if (texts.filter((e) => automationMark(e) === mark).length !== 1) return none;
  const { changes, made: added } = await store.read();
  const made = added?.get(mark) ?? null;
  const change = changes?.get(mark) ?? null;
  if (change === null || !stillChanged(change, entry.run)) return { made, changed: null };
  const history = Array.isArray(detail?.history) ? detail.history : [];
  const compared = report === null ? comparedByRuns(change, history, detail?.historyIncomplete === true) : comparedBy(change, withRuns(await Promise.resolve().then(report).catch(() => null), history), startsOf(history));
  return { made, changed: { change, compared, index, pageDigest: triggerEntryDigest(entry) } };
}
