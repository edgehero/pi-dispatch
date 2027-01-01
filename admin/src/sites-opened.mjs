/**
 * Who opened a site and when (issue #1872, REQ-QUESTION-LIFECYCLE "A To do"): a To do whose site was opened says so, and whether pi looked since. The audit log has who
 * pressed and never which host, on purpose, so this keeps the two together, for an operator's page alone.
 *
 * THE KEY. `egress:opened`, a hash: field the host as the list has it, value `{ v: 1, level, of?, by, at }`, the list it went on (`of` the project's id or the
 * automation's `automationMark`, since its row may become another's) by a name of the tokens file at a time in ms. The latest opening of a host alone. One that is closed here again has its field taken out, and each
 * goes `OPENED_KEPT_MS` after it was written, at the next opening; the hash itself goes that long after its last one.
 *
 * NOTHING STANDS ON IT. A list is changed whether this is kept or not, and a page that cannot read it, or a site somebody wrote on another list by hand, says which
 * list has the site and no name: a wrong name would be worse than none, so a line is used only where the list is the one that lets the site in now (`openedBy`). One that was taken
 * off and put back on that same list by hand still has the name of who opened it from a console last.
 */
import { TOKEN_NAME_RE } from "@edgehero/pi-dispatch/console-tokens";
import { automationMark } from "@edgehero/pi-dispatch/trigger-identity";

export const SITES_OPENED_KEY = "egress:opened";
export const OPENED_KEPT_MS = 30 * 24 * 60 * 60 * 1000;
export const OPENED_COMMAND_MS = 3_000;
/** What the automation on row `index` of `entries` is known by, or null where another has the same mark: whose opening it was can't be told then. */
export function markOf(entries, index) {
  const mark = automationMark(entries[index]);
  return entries.filter((entry) => automationMark(entry) === mark).length === 1 ? mark : null;
}
const LEVELS = new Set(["automation", "project", "everyone"]);

/** A stored value as `{ level, of, by, at }`, or null for one this console did not write. */
export function parseOpened(text) {
  let raw;
  try { raw = JSON.parse(text); } catch { return null; }
  if (raw === null || typeof raw !== "object" || raw.v !== 1 || !LEVELS.has(raw.level) || !TOKEN_NAME_RE.test(raw.by ?? "") || !Number.isSafeInteger(raw.at) || raw.at <= 0) return null;
  if (raw.level !== "everyone" && typeof raw.of !== "string") return null;
  return { level: raw.level, of: raw.of ?? null, by: raw.by, at: raw.at };
}

function bounded(promise, ms) {
  let timer;
  return Promise.race([promise, new Promise((_, reject) => { timer = setTimeout(() => reject(Object.assign(new Error("valkey did not answer"), { code: "ETIMEDOUT" })), ms); })]).finally(() => clearTimeout(timer));
}

/** Who opened `site` and when, `{ by, at }`, of the `rows` that were read, or null: only where the list that lets it in now is the one they put it on. */
export function openedBy(rows, site) {
  const { open } = site;
  if (open === undefined || rows === null || typeof rows !== "object" || !Object.hasOwn(rows, site.host)) return null;
  const row = rows[site.host];
  const of = open.level === "project" ? open.project : open.level === "automation" ? site.mark : null;
  return row.level === open.level && row.of === of ? { by: row.by, at: row.at } : null;
}

/** `redis` is the console's held client. No call of it throws: `read()` answers `{ rows: { [host]: { level, of, by, at } } }` or `{ unread }`. */
export function makeSitesOpened({ redis, now = Date.now, commandMs = OPENED_COMMAND_MS }) {
  const quiet = async (work) => { try { await bounded(work(), commandMs); return true; } catch { return false; } };
  return {
    async read() {
      try {
        const rows = {};
        for (const [host, text] of Object.entries((await bounded(redis.hgetall(SITES_OPENED_KEY), commandMs)) ?? {})) { const row = parseOpened(text); if (row !== null) rows[host] = row; }
        return { rows };
      } catch (error) {
        return { unread: typeof error?.code === "string" ? error.code : "error" };
      }
    },
    /** `names` went on the list of `level` (`of`), by `by`. */
    opened: ({ names, level, of = null, by }) => quiet(async () => {
      const at = now();
      const value = JSON.stringify({ v: 1, level, ...(of === null ? {} : { of: String(of) }), by, at });
      if (names.length === 0 || parseOpened(value) === null) return;
      const held = (await redis.hgetall(SITES_OPENED_KEY)) ?? {};
      const old = Object.entries(held).filter(([host, text]) => !names.includes(host) && !((parseOpened(text)?.at ?? 0) > at - OPENED_KEPT_MS)).map(([host]) => host);
      await redis.hset(SITES_OPENED_KEY, ...names.flatMap((name) => [name, value]));
      if (old.length > 0) await redis.hdel(SITES_OPENED_KEY, ...old);
      await redis.pexpire(SITES_OPENED_KEY, OPENED_KEPT_MS);
    }),
    /** `names` came off the list of `level` (`of`), so what was said of them there is over. One that was put on another list since keeps who did that. */
    closed: ({ names, level, of = null }) => quiet(async () => {
      if (names.length === 0) return;
      const held = (await redis.hgetall(SITES_OPENED_KEY)) ?? {};
      const over = names.filter((name) => { const row = Object.hasOwn(held, name) ? parseOpened(held[name]) : null; return row !== null && row.level === level && row.of === of; });
      if (over.length > 0) await redis.hdel(SITES_OPENED_KEY, ...over);
    }),
  };
}
