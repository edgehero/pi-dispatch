/**
 * The rows of `snapshot.away` (issue #1734, `away-reads.mjs`), as every page asks them: which machine does not answer, which one is back, and which
 * one a task waits for. No words and no drawing (`panels/host-away.mjs`), so that a lane's line may ask it too.
 */
const list = (value) => (Array.isArray(value) ? value : []);
const rowsOf = (s) => (s?.away?.unreadable === undefined ? list(s?.away?.rows) : []);
/** A machine nothing waits for stops being a problem after a day: it was put away. Its own page still says it. */
export const AWAY_IDLE_MS = 86_400_000;
export const WAITS = Object.freeze(["kept", "again", "line"]);
/** What of an away machine's work waits for it, and what is not known yet. */
export const waitsOn = (row) => list(row.work).filter((w) => WAITS.includes(w.what) || w.what === "unknown");

/** What an absence cut short for good (`cut`): nobody runs it again by itself. */
export const cutOn = (row) => list(row.work).filter((w) => w.what === "cut");
/**
 * The run of a task that ended because its machine stopped, `{ row, work, at }`, or null: also for a day after that machine is back. `runs` are the
 * task's own runs as its record has them; one that ended since is what the task is about now.
 */
export function cutTaskOf(s, item, runs = []) {
  for (const row of rowsOf(s)) {
    const work = cutOn(row).find((w) => w.item === item), at = row.away === true ? row.at : row.back?.from;
    if (work !== undefined && !list(runs).some((run) => run?.endedAt > at)) return { row, work, at };
  }
  return null;
}

/** Every machine that does not answer. */
export const awayRows = (s) => rowsOf(s).filter((row) => row.away === true);
/** `name`'s row where it does not answer, or null. */
export const awayOf = (s, name) => rowsOf(s).find((row) => row.name === name && row.away === true) ?? null;
/** `name`'s row where it is back since less than a day, or null. */
export const backOf = (s, name) => rowsOf(s).find((row) => row.name === name && row.away !== true && row.back !== null) ?? null;
/** The machines that are a problem now: away, and something waits for them or they went less than a day ago. */
export const awayProblems = (s) => rowsOf(s).filter((row) => row.away === true && (waitsOn(row).length > 0 || row.ageMs < AWAY_IDLE_MS));
/** The away machine a task waits for, with its job there, `{ row, work }`, or null. */
export function awayTaskOf(s, item) {
  for (const row of rowsOf(s)) if (row.away === true) { const work = waitsOn(row).find((w) => w.item === item); if (work !== undefined) return { row, work }; }
  return null;
}
