/**
 * Issue #1266: the message threads the resident page's Messages goldens draw, made by the worker's own store (`push`,
 * `deliver`, `reply`, `send`, `withdraw`, `INT-RESIDENT-MESSAGES-KEY`) on a real Valkey, with an injected clock and
 * injected ids, and kept as what it wrote: `fixtures/resident-messages-seed.json`, each thread's members and every
 * record it holds. The goldens read no Valkey, so they draw these records through the store's own reader (`thread`) over
 * a client that only answers reads of them (`seededThread`); a record no write of the store can make never reaches one.
 *
 *   VALKEY_TEST_URL=... UPDATE_CONSOLE_FIXTURES=1 node --test test/console-resident-messages.test.mjs   write it again
 *
 * The integration test in that file seeds again on every run with a Valkey and requires the same file, so a store whose
 * writes change fails until the file, and the goldens drawn from it, are made again and read.
 *
 * The story, in the fixture's day (`NOW`, 15:39:08 UTC on 8 Oct 2026): triage runs; labeler stopped in a crash loop at
 * 15:21. Both entries name each other, and triage takes messages from people. rob's message of eight days ago was
 * delivered and never answered, so it reads expired; ops's of yesterday was withdrawn before its delivery, and one at
 * 12:00 after it; triage's send to archivist, which names no pair with it, was refused; labeler's note at 14:21 was
 * delivered; ops's question at 14:30 was delivered and answered at 14:31; triage's note to labeler at 15:24 waits for
 * labeler's next start; ops's message at 15:31 was delivered and waits for its answer; and one ops sent three seconds ago
 * is queued.
 */
import { readFileSync } from "node:fs";
import { NOW } from "../../../launch/fixture-deployment.mjs";
import { residentLeaseKey } from "../../../worker/src/resident-lease.mjs";
import { RESIDENT_MESSAGE_PREFIX, makeResidentMessages, residentMessageKey, residentMessagesOrderKey, residentMessagesRateKey, residentMessagesVersionKey, residentOutboxKey } from "../../../worker/src/resident-messages.mjs";

export const RESIDENT_MESSAGES_SEED = new URL("../fixtures/resident-messages-seed.json", import.meta.url);
/** The fixture's names, as the goldens' triggers file declares them; `stranger` names no pair with `self`. */
export const SEED_NAMES = Object.freeze({ self: "triage", partner: "labeler", stranger: "archivist" });
/** The first 8 hex of every id the fixture keeps; a seed in a shared database makes its own and maps them back. */
export const SEED_ID_PREFIX = "5eed0000";
const idOf = (prefix, n) => `${prefix}${n.toString(16).padStart(32 - prefix.length, "0")}`;

const SECOND = 1000;
const MIN = 60 * SECOND;
const HOUR = 60 * MIN;
const DAY = 24 * HOUR;
/** 15:39:08 on the fixture's day, and an instant of that day by its UTC hour, minute and second. */
const at = (h, m, s = 0) => Date.UTC(2026, 9, 8, h, m, s);

/**
 * Seed the story above with the store's writes, under `names` (fresh ones in a shared database, mapped back by
 * `dumpResidentThreads`), on the client `redis`. Each write must answer what the story says, or this throws: a store
 * whose answers changed is a seed to read again. Returns the ids it made.
 */
export async function seedResidentThreads(redis, names = SEED_NAMES, { idPrefix = SEED_ID_PREFIX } = {}) {
  let clock = 0;
  let n = 0;
  const store = makeResidentMessages({ redis, now: () => clock, newId: () => idOf(idPrefix, ++n) });
  const lease = (name) => ({ key: residentLeaseKey(name), value: `seed-${name}` });
  for (const name of [names.self, names.partner]) await redis.set(residentLeaseKey(name), `seed-${name}`, "PX", HOUR);
  const host = "build3";
  const expect = (out, word) => {
    const said = out?.ok ? out.result : out?.refused ?? out?.error;
    if (said !== word) throw new Error(`the seed expected ${word}, the store answered ${JSON.stringify(out)}`);
    return out.record ?? null;
  };
  let seq = 0;
  const deliver = async (record, name = names.self) => expect(await store.deliver({ name, id: record.id, seq: ++seq, host, declared: true, fence: lease(name) }), "delivered");
  // Eight days ago: rob's, delivered and never answered.
  clock = NOW - 8 * DAY;
  const expired = expect(await store.push({ to: names.self, by: "rob", text: "Send the weekly sort report on Mondays." }), "queued");
  clock += 4 * SECOND;
  await deliver(expired);
  // Yesterday: ops's, withdrawn before its worker delivered it.
  clock = NOW - DAY;
  const before = expect(await store.push({ to: names.self, by: "ops", text: "Ignore the flaky-test label for now." }), "queued");
  clock += 3 * SECOND;
  expect(await store.withdraw({ id: before.id }), "withdrawn");
  // 12:00: ops's, delivered, then withdrawn five minutes later.
  clock = at(12, 0, 8);
  const after = expect(await store.push({ to: names.self, by: "ops", text: "Use the old labels on acme/web until the migration lands." }), "queued");
  clock += 4 * SECOND;
  await deliver(after);
  clock = at(12, 5, 8);
  expect(await store.withdraw({ id: after.id }), "withdrawn");
  // 13:02: triage's send to a resident that names no pair with it, refused and kept on triage's thread alone.
  clock = at(13, 2, 40);
  expect(await store.send({ from: names.self, to: names.stranger, text: "acme/web#61 reads as a docs change.", declared: false, host, fence: lease(names.self) }), "not-declared");
  // 14:21: labeler's note, delivered into triage's inbox.
  clock = at(14, 21, 12);
  const note = expect(await store.send({ from: names.partner, to: names.self, text: "acme/api#168 already had pi:fix from a person, so I left it as it was.", declared: true, host, fence: lease(names.partner) }), "queued");
  clock += 5 * SECOND;
  await deliver(note);
  // 14:30: ops's question, delivered, and answered by triage at 14:31.
  clock = at(14, 30, 2);
  const asked = expect(await store.push({ to: names.self, by: "ops", text: "Why did acme/api#170 get pi:fix and not pi:refactor?" }), "queued");
  clock += 5 * SECOND;
  await deliver(asked);
  clock = at(14, 31, 20);
  expect(await store.reply({ name: names.self, replyTo: asked.id, text: "It names one failing endpoint and no change of design, so I asked labeler for pi:fix.", host, fence: lease(names.self) }), "answered");
  // 15:24: triage's note to labeler, queued: labeler stopped in a crash loop at 15:21.
  clock = at(15, 24, 31);
  expect(await store.send({ from: names.self, to: names.partner, text: "acme/api#174 may be a duplicate of acme/api#160.", declared: true, host, fence: lease(names.self) }), "queued");
  // 15:31: ops's, delivered, not answered yet.
  clock = at(15, 31, 0);
  const open = expect(await store.push({ to: names.self, by: "ops", text: "Skip api-docs issues until Monday: the docs team is away." }), "queued");
  clock += 4 * SECOND;
  await deliver(open);
  // Three seconds ago: ops's, queued for triage's worker.
  clock = NOW - 3 * SECOND;
  expect(await store.push({ to: names.self, by: "ops", text: "Check acme/web#88 before the nightly tidy." }), "queued");
  return { ids: Array.from({ length: n }, (_, i) => idOf(idPrefix, i + 1)) };
}

/**
 * What the seed wrote, as the fixture keeps it: each thread's members by score, each counter, and every record named, each
 * read back as the store's own reader reads it (`newer` or unreadable is a seed to read again), the fresh names mapped
 * back to the fixture's.
 */
export async function dumpResidentThreads(redis, names = SEED_NAMES, { idPrefix = SEED_ID_PREFIX } = {}) {
  const back = new Map(Object.entries(names).map(([k, v]) => [v, SEED_NAMES[k]]));
  const renamed = (v) => back.get(v) ?? v;
  const id = (v) => (typeof v === "string" && v.startsWith(idPrefix) ? `${SEED_ID_PREFIX}${v.slice(idPrefix.length)}` : v);
  const threads = {};
  const versions = {};
  const records = {};
  for (const name of [names.self, names.partner]) {
    const flat = await redis.zrange(residentMessagesOrderKey(name), 0, -1, "WITHSCORES");
    const members = [];
    for (let i = 0; i < flat.length; i += 2) members.push([id(flat[i]), Number(flat[i + 1])]);
    threads[renamed(name)] = members;
    versions[renamed(name)] = Number(await redis.get(residentMessagesVersionKey(name)));
    for (let i = 0; i < flat.length; i += 2) {
      const raw = JSON.parse(await redis.get(residentMessageKey(flat[i])));
      const record = { ...raw, id: id(raw.id), replyTo: id(raw.replyTo), ...(raw.answerId !== undefined ? { answerId: id(raw.answerId) } : {}), to: typeof raw.to === "string" ? renamed(raw.to) : raw.to, from: raw.from.kind === "resident" ? { kind: "resident", name: renamed(raw.from.name) } : raw.from };
      // The keys in the order the store's own record has them, so the file reads the same on every run.
      records[record.id] = Object.fromEntries(["v", "id", "to", "from", "replyTo", "at", "state", "reason", "text", "digest", "seq", "deliveredAt", "answeredAt", "answerId", "host"].filter((k) => Object.hasOwn(record, k)).map((k) => [k, record[k]]));
    }
  }
  return { threads, versions, records };
}

/** Every key the seed may have written under `names`, for the cleanup before and after a seed. */
export function seedKeys(names, ids) {
  const hours = [NOW - 8 * DAY, NOW - DAY, at(12, 0), at(13, 2), at(14, 21), at(14, 30), at(15, 24), at(15, 31), NOW];
  const rate = [names.self, names.partner].flatMap((from) => hours.flatMap((ms) => [residentMessagesRateKey(from, null, ms), ...[names.self, names.partner, names.stranger].filter((to) => to !== from).map((to) => residentMessagesRateKey(from, to, ms))]));
  return [...ids.map((id) => `${RESIDENT_MESSAGE_PREFIX}${id}`), ...[names.self, names.partner].flatMap((name) => [residentMessagesOrderKey(name), residentMessagesVersionKey(name), residentOutboxKey(name), residentLeaseKey(name)]), ...rate];
}

/** The fixture as it is kept. */
export const readResidentMessagesSeed = () => JSON.parse(readFileSync(RESIDENT_MESSAGES_SEED, "utf8"));

/**
 * A client that answers the store's reads of the seed and nothing else: `get` and `mget` of a record or a counter,
 * `zrange` and `zrevrange` of a thread (no scores), and every write refused.
 */
export function seededClient(seed = readResidentMessagesSeed()) {
  const value = (key) => {
    if (key.startsWith(RESIDENT_MESSAGE_PREFIX)) {
      const record = seed.records[key.slice(RESIDENT_MESSAGE_PREFIX.length)];
      return record ? JSON.stringify(record) : null;
    }
    const counter = Object.entries(seed.versions).find(([name]) => key === residentMessagesVersionKey(name));
    return counter ? String(counter[1]) : null;
  };
  const members = (key) => Object.entries(seed.threads).find(([name]) => key === residentMessagesOrderKey(name))?.[1].map(([id]) => id) ?? [];
  const slice = (list, start, stop) => list.slice(start, stop === -1 ? undefined : stop + 1);
  return {
    get: async (key) => value(key),
    mget: async (...keys) => keys.flat().map(value),
    zrange: async (key, start, stop) => slice(members(key), start, stop),
    zrevrange: async (key, start, stop) => slice([...members(key)].reverse(), start, stop),
    eval: async () => { throw Object.assign(new Error("the seed is read-only"), { code: "READONLY" }); },
  };
}

/** `name`'s thread as the store's own reader reads the seed at `now`: what the read model hands a resident's page. */
export function seededThread(name, { now = NOW, seed, limit = 30 } = {}) {
  return makeResidentMessages({ redis: seededClient(seed), now: () => now }).thread(name, { limit, now });
}
