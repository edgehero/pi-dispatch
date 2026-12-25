/** Where the audit log of every machine is read from (issue #1382), for the page and its export: the page loader's deps as `readAuditAll` takes them. */
export function auditSources(deps, now) {
  const fleet = deps.fleet ?? {};
  const has = typeof fleet.residentAuditHosts === "function" && typeof fleet.residentAuditRows === "function";
  return {
    read: (a) => deps.audit({ ...a, positions: true }),
    verify: deps.auditVerify,
    hosts: has ? () => fleet.residentAuditHosts() : null,
    rows: has ? (machine, opts) => fleet.residentAuditRows(machine, opts) : null,
    live: typeof fleet.workersAtWork === "function" ? () => fleet.workersAtWork() : null,
    links: typeof fleet.residentMessageLinks === "function" ? (id) => fleet.residentMessageLinks(id) : null,
    now,
  };
}
