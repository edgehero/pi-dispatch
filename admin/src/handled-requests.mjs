/**
 * What became of a request that was handled for a person, or for a reason a person gave (issue #1736): who did it, for whom, why and
 * where the work was done. The question's own record keeps who withdrew it as a digest alone, so a page could say no more than "by an
 * operator". One value a request, for its run's page, and one short list an item, for its task's page. Both hold names and a
 * person's words, so an operator's page alone reads them; what the person said is in the audit log and never here.
 */
export const HANDLED_PREFIX = "requests:handled:";
/** How long one is kept, and how many of an item's. */
export const HANDLED_KEEP_MS = 90 * 86_400_000;
export const HANDLED_ITEM_MAX = 10;
const ID_RE = /^[a-f0-9]{64}$/;
const NAME_RE = /^[a-z0-9][a-z0-9._-]{0,31}$/;
const ACTIONS = Object.freeze(["withdraw", "answer", "report"]);
const text = (x, max) => (typeof x === "string" && x !== "" ? [...x].slice(0, max).join("") : undefined);
/** One an asking: a question asked again under its id is another request, and the earlier run's page keeps its own line. */
export const handledKey = (id, generation) => `${HANDLED_PREFIX}${id}:${generation}`;
const askingOk = (id, generation) => ID_RE.test(id ?? "") && Number.isSafeInteger(generation) && generation > 0;
const itemKey = (item) => `${HANDLED_PREFIX}item:${item}`;
const itemOk = (item) => typeof item === "string" && item !== "" && item.length <= 300;

/** One as it is kept, or null for anything else: a later release's, or a value nobody here wrote. */
export function handledOf(raw) {
  let v;
  try { v = JSON.parse(raw ?? "null"); } catch { return null; }
  if (v === null || typeof v !== "object" || v.v !== 1 || !ID_RE.test(v.id ?? "") || !ACTIONS.includes(v.action) || !NAME_RE.test(v.by ?? "") || !Number.isSafeInteger(v.at)) return null;
  if (v.for !== undefined && !NAME_RE.test(v.for)) return null;
  const why = text(v.why, 300), link = text(v.link, 300);
  if (!askingOk(v.id, v.generation)) return null;
  return { id: v.id, action: v.action, by: v.by, generation: v.generation, ...(v.for === undefined ? {} : { for: v.for }), ...(why === undefined ? {} : { why }), ...(link === undefined ? {} : { link }), at: v.at };
}

export function makeHandledRequests({ redis, now = Date.now }) {
  return {
    /** Keep one. `item` is the forge item it stood on, or null. */
    async keep({ id, action, by, generation, forPerson = null, why = null, link = null, item = null }) {
      const value = JSON.stringify({ v: 1, id, action, by, generation, ...(forPerson === null ? {} : { for: forPerson }), ...(why ? { why } : {}), ...(link ? { link } : {}), at: now() });
      if (handledOf(value) === null) return;
      const multi = redis.multi().set(handledKey(id, generation), value, "PX", HANDLED_KEEP_MS);
      if (itemOk(item)) multi.lpush(itemKey(item), value).ltrim(itemKey(item), 0, HANDLED_ITEM_MAX - 1).pexpire(itemKey(item), HANDLED_KEEP_MS);
      const done = await multi.exec();
      const failed = (done ?? []).find(([error]) => error);
      if (failed) throw failed[0];
    },
    /** Take that of this very asking off its run's page and its item's list. An earlier asking's stays. */
    async forget(id, generation, item = null) {
      if (!askingOk(id, generation)) return;
      await redis.del(handledKey(id, generation));
      if (!itemOk(item)) return;
      for (const raw of (await redis.lrange(itemKey(item), 0, HANDLED_ITEM_MAX - 1)) ?? []) {
        const kept = handledOf(raw);
        if (kept?.id === id && kept.generation === generation) await redis.lrem(itemKey(item), 0, raw);
      }
    },
    /** That of the request `id` as it was asked then, or null. */
    async of(id, generation) {
      return askingOk(id, generation) ? handledOf(await redis.get(handledKey(id, generation))) : null;
    },
    /** Those of a forge item, newest first. */
    async on(item) {
      if (!itemOk(item)) return [];
      return ((await redis.lrange(itemKey(item), 0, HANDLED_ITEM_MAX - 1)) ?? []).map(handledOf).filter((h) => h !== null);
    },
  };
}
