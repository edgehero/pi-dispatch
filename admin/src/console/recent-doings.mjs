/**
 * What the newest rows of this console's own audit log say of the people and agents on Access, and of the settings on Defaults (issue
 * #1722): when each name last did something here, how much an agent changed today, and how many settings were changed today. Read for an
 * operator's page alone, since the log is an operator's to read. A bounded read: a name with no row among the newest `ROWS` was not seen
 * lately, and that is what its line says.
 */

const PER_PAGE = 100;
const PAGES = 5;
// A key of the `.env` is a setting too, and the forms of Defaults change those as well.
const SETTING_KIND_RE = /(^|-)setting(-|$)|^host-env-(set|unset)$/;
export const RECENT_ROWS = PER_PAGE * PAGES;

/**
 * `{ seen: { [name]: { at, changes, changedAt } }, settingsToday, whole }`, or null where the log could not be read. `settingsToday` is null
 * where the rows read do not reach back to the start of the day, since the count would then be too low; `whole` is false there, and what each
 * name changed is then a "so many or more".
 */
export async function recentDoings({ read, now }) {
  const dayStart = Date.parse(`${new Date(now).toISOString().slice(0, 10)}T00:00:00Z`);
  const seen = Object.create(null);
  let settings = 0, whole = false, before = null;
  try {
    for (let page = 0; page < PAGES && !whole; page++) {
      const got = await read({ limit: PER_PAGE, before, positions: true });
      if (!Array.isArray(got?.rows) || typeof got.unreadable === "string") return null;
      for (const row of got.rows) {
        const at = Date.parse(row?.at ?? "");
        if (!Number.isFinite(at)) continue;
        if (at < dayStart) whole = true;
        // A worker that applies an approved change writes who approved it, and that person need not be here.
        const name = typeof row.actor?.name === "string" && !["none", "worker"].includes(row.actor.role) ? row.actor.name : null;
        // A write has two rows, what was asked and that it landed; the second alone is a change.
        const changed = row.action === "write-applied" && row.outcome === "ok" && at >= dayStart;
        if (changed && SETTING_KIND_RE.test(row.kind ?? "")) settings += 1;
        if (name === null) continue;
        seen[name] ??= { at, changes: 0, changedAt: null };
        if (changed) { seen[name].changes += 1; seen[name].changedAt ??= at; }
      }
      before = got.positions?.at(-1) ?? null;
      if (got.rows.length < PER_PAGE) whole = true;
      else if (before === null) break;
    }
  } catch { return null; }
  return { seen, settingsToday: whole ? settings : null, whole };
}
