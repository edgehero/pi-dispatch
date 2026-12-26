/**
 * A change of a machine's health probes (issue #1316), as the preview of `PI_HEALTH_PROBES` says it. The key is one value that holds every
 * probe, so two tabs each write all of them: a form sends the value its page was drawn from (`seen`), and one that is not what the file
 * holds by now is refused, since it would take away what the other tab added.
 */
import { ownProbes } from "../health-view.mjs";
import { listed } from "../words.mjs";

export const PROBES_KEY = "PI_HEALTH_PROBES";
export const probesText = (probes) => probes.map(({ name, path }) => `${name}:${path}`).join(",");
/** The probes of one side of a plan (`{ set, value }`), or null for a value the worker refuses. */
const probesOf = (side) => { const got = ownProbes({ [PROBES_KEY]: side?.set ? side.value : "" }); return got.state === "read" ? got.probes : null; };
/** What differs, by name: `{ added, changed, removed, same }`. */
function between(before, after) {
  const [was, is] = [before, after].map((probes) => new Map(probes.map((p) => [p.name, p.path])));
  return {
    added: after.filter((p) => !was.has(p.name)),
    changed: after.filter((p) => was.has(p.name) && was.get(p.name) !== p.path).map((p) => ({ ...p, from: was.get(p.name) })),
    removed: before.filter((p) => !is.has(p.name)),
    same: after.filter((p) => was.get(p.name) === p.path).length,
  };
}

/** Why a form drawn from `seen` may not write over `before`, in names and never a path, or null. Every form a page draws sends `seen`: this machine's own page and Settings, General; with none it is a caller's own request. */
export function probesMoved(seen, before, host) {
  if (seen === undefined) return null;
  const [drawn, now] = [probesOf({ set: true, value: seen }), probesOf(before)];
  if (drawn !== null && now !== null && probesText(drawn) === probesText(now)) return null;
  const end = "Nothing was changed. Reload the page and make your change again.";
  if (drawn === null || now === null) return `The health probes of ${host} are not the ones this page was drawn from. ${end}`;
  const d = between(drawn, now);
  const names = (rows) => listed(rows.map((p) => p.name));
  const since = [d.added.length > 0 ? `${names(d.added)} added` : null, d.changed.length > 0 ? `${names(d.changed)} changed` : null, d.removed.length > 0 ? `${names(d.removed)} removed` : null].filter(Boolean);
  return `The health probes of ${host} changed since this page was drawn${since.length > 0 ? `: ${since.join(", ")}` : ""}. ${end}`;
}

/** What the write does, a line for each probe it touches; null where a side cannot be read, whose whole value is then shown. */
export function probeChangeLines(before, after) {
  const [was, is] = [probesOf(before), probesOf(after)];
  if (was === null || is === null) return null;
  const d = between(was, is);
  return [
    ...d.added.map((p) => `Adds the probe ${p.name}: ${p.path}`),
    ...d.changed.map((p) => `Changes the probe ${p.name}: ${p.path}, where it was ${p.from}`),
    ...d.removed.map((p) => `Removes the probe ${p.name} (${p.path}): a health target that names it is then not known here`),
    d.same === 0 ? (is.length === 0 ? "No probe is left on this machine" : null) : `${d.same === 1 ? "The other one stays" : `The other ${d.same} stay`} as ${d.same === 1 ? "it is" : "they are"}`,
  ].filter((l) => l !== null);
}
