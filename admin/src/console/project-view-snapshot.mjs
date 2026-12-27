/**
 * The numbers a custom view's page is given (issue #1329, `INT-PROJECT-VIEW`): one closed snapshot of the view's source, posted by the
 * console's own script into the page's sealed frame.
 *
 *   { type: "pi-dispatch.snapshot", v: 1, source, at, state, total, cut?, rows: [{ <field>: <value> }] }
 *
 * THE AGENT'S COPY, WHOEVER WATCHES. A page is written by an agent, a job or whoever may merge, and nothing stops it from telling what it
 * was given (docs/artifacts.md says how). So it never gets more than its author may read already: the snapshot is built from
 * `agentReadProjection` of the page's data, by the readers every view has, and is the same for an operator. No title, no question, no link, no
 * word a person or a model wrote; ids, numbers, fixed words and times. A name a filter holds and the project does not have is not in it either.
 *
 * WHAT A VALUE IS. A number is a number, money in dollars; a time is ISO 8601 in UTC, a day `YYYY-MM-DD`; anything else is the word the spec's own
 * filter takes. `null` is not known and `""` is nothing there, which are never one another. A field an agent's copy leaves out is absent. A row
 * whose `spent` is a floor or an estimate has `atLeast` or `estimated`, as the console's own pages mark it.
 *
 * AT MOST 256 KiB. Past that the last rows are left out and `cut` says so; `total` is always how many there are.
 */
import { PROJECT_VIEW_SOURCES, projectViewWithoutText } from "@edgehero/pi-dispatch/project-view";
import { agentReadProjection } from "../agent-read.mjs";
import { LEFT_OUT_TEXT } from "./panels/machine-parts.mjs";
import { NOTHING, projectViewModel } from "./project-view-sources.mjs";

export const VIEW_SNAPSHOT_TYPE = "pi-dispatch.snapshot";
export const VIEW_SNAPSHOT_VERSION = 1;
/** What the browser holds a custom view's page to: numbers at most this often, and a height within these, said at most this often. */
export const VIEW_NUMBERS_EVERY_MS = 1000;
export const VIEW_HEIGHT_MIN = 80;
export const VIEW_HEIGHT_MAX = 2000;
export const VIEW_HEIGHT_EVERY_MS = 250;
export const VIEW_SNAPSHOT_MAX_BYTES = 256 * 1024;

const TIMES = new Set(["since", "started", "ended", "merged"]);
const number = (v) => (v !== null && v !== "" && Number.isFinite(Number(v)) ? Number(v) : null);
const dollars = (micros) => (micros === null ? null : Math.round(micros) / 1_000_000);

/** One field of a row, or undefined where the copy leaves it out. */
function valueOf(spec, field, cell) {
  if (cell.key === null) return cell.words === LEFT_OUT_TEXT ? undefined : null;
  if (cell.key === NOTHING) return field === "dependsOn" ? [] : NOTHING;
  if (TIMES.has(field)) { const at = number(cell.key); return at === null ? null : new Date(at).toISOString(); }
  if (field === "runs") return number(cell.key);
  if (field === "spent") return spec.source === "runs" ? number(cell.key) : dollars(number(cell.key));
  if (field === "dependsOn") return String(cell.key).split(" ");
  // An automation has a name, and a row number where it has none.
  return field === "trigger" || (field === "group" && spec.groupBy === "trigger") ? cell.words : cell.key;
}

const copies = new WeakMap();
/** An agent's copy of what a view is drawn from, made once for each load however many roles watch it. */
function copyOf(data) {
  const reads = data.viewReads;
  const held = copies.get(reads);
  if (held !== undefined && held.snapshot === data.snapshot) return held.copy;
  const copy = agentReadProjection({ snapshot: data.snapshot ?? null, viewReads: reads });
  copies.set(reads, { snapshot: data.snapshot, copy });
  return copy;
}

/** The snapshot for `spec`, a view of the project the page is about, or null where the page read nothing for it. */
export function projectViewSnapshot(spec, view, { max = VIEW_SNAPSHOT_MAX_BYTES } = {}) {
  const data = view?.data ?? {};
  if (spec?.source === "resident" || data.viewReads === null || typeof data.viewReads !== "object") return null;
  const copy = copyOf(data);
  const names = copy.viewReads?.names ?? {};
  const own = projectViewWithoutText(spec, (field, value) => names[field]?.includes(value) === true);
  const at = data.now ?? view.now;
  const m = projectViewModel(own, { role: "agent", now: view.now, query: { id: view.query?.id }, pages: view.pages, readOnly: true, env: {}, data: copy });
  const fields = Object.keys(PROJECT_VIEW_SOURCES[spec.source].columns).filter((f) => f !== "title");
  const out = { type: VIEW_SNAPSHOT_TYPE, v: VIEW_SNAPSHOT_VERSION, source: spec.source, at: new Date(at).toISOString(), state: m.state, total: m.total, rows: [] };
  let bytes = Buffer.byteLength(JSON.stringify(out)) + 16;
  for (const row of m.shown) {
    const said = {};
    for (const field of fields) { const value = valueOf(spec, field, row.of(field)); if (value !== undefined) said[field] = value; }
    if (Number.isFinite(said.spent)) for (const mark of ["atLeast", "estimated"]) if (row.of("spent")[mark] === true) said[mark] = true;
    bytes += Buffer.byteLength(JSON.stringify(said)) + 1;
    if (bytes > max) { out.cut = true; break; }
    out.rows.push(said);
  }
  return out;
}
