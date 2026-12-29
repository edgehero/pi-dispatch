/**
 * What a project's Settings say of its network (issue #1416, the WorkProjectSettingsCalm card's `p-wpsc-secret`): the hosts its own lists
 * allow and block beyond everyone's, and what its jobs were refused in the last seven days, out of the fleet's one read of it
 * (`refusedFor`, egress-view.mjs).
 *
 * WHO READS A HOST. A host in a refused request is whatever a job typed, and a project's lists name where its work goes: both are an
 * operator's. Any other load is given numbers and closed words, made here, so no page data of one holds a host.
 */
const TOP_SHOWN = 10;
const count = (n) => (Number.isSafeInteger(n) && n >= 0 ? n : 0);

/** The project's own refusals, or that they were not read. `more` where a day kept no more rows, or some were of no single job. */
function refusedOf(id, got, hosts) {
  const recorded = got?.counts?.recorded ?? "unknown";
  if (got?.counts?.read !== "whole" || !Array.isArray(got.rows)) return { read: "unreadable", recorded };
  const by = new Map();
  for (const row of got.rows) {
    if (row.project !== id) continue;
    const had = by.get(row.host) ?? { host: row.host, count: 0, last: null };
    by.set(row.host, { host: row.host, count: had.count + count(row.count), last: Number.isFinite(row.last) ? Math.max(row.last, had.last ?? 0) : had.last });
  }
  const rows = [...by.values()].sort((a, b) => b.count - a.count || (a.host < b.host ? -1 : 1));
  return { read: "whole", recorded, requests: rows.reduce((n, row) => n + row.count, 0), hosts: rows.length, more: count(got.more) + count(got.untied) > 0, ...(hosts ? { top: rows.slice(0, TOP_SHOWN) } : {}) };
}

/**
 * `{ allow, block, refused }`: each list as `{ count }`, with its `hosts` where the load may hold them; a list is `{ count: null }`
 * where the projects file was not read. `projects` is the snapshot's read of that file, `refused` an operator's answer of
 * `fleet.refusedHosts`, or null where it did not answer.
 */
export function projectNetworkOf({ id, projects, refused, hosts = false }) {
  const project = Array.isArray(projects?.projects) ? projects.projects.find((p) => p?.id === id) ?? null : null;
  const list = (key) => {
    if (project === null) return { count: null };
    const names = Array.isArray(project.egress?.[key]) ? project.egress[key] : [];
    return { count: names.length, ...(hosts ? { hosts: [...names] } : {}) };
  };
  return { allow: list("allow"), block: list("block"), refused: refusedOf(id, refused, hosts) };
}
