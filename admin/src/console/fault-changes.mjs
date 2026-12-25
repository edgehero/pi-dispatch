/**
 * What changed just before several runs stopped (issue #1580): the writes in this console's audit log between the last run that got through
 * and the first that stopped, those that set, upgraded or edited something a job depends on. An operator's read alone. A change made
 * by hand in a file is in no log, and the page says so.
 */
const CHANGES = /^(host|egress|receiver|secret|trigger|model|package|update|fleet|mcp|subscription|config|scoped|private|elsewhere|github|gateway|starter|pi)-/;
const NOT = new Set(["host-doctor", "trigger-fire"]);
export const FAULT_CHANGES_SHOWN = 6;
const DAY_MS = 24 * 3600_000;
const PAGES = 4, PER_PAGE = 499;

/** `read({ limit, before, positions })` is the log's own (`readConsoleAudit`), the newest first. */
export async function faultChangesOf({ read, fault }) {
  const from = fault.goodAt ?? fault.since - DAY_MS;
  const rows = [];
  const answer = (more) => ({ rows: rows.slice(0, FAULT_CHANGES_SHOWN), more: more || rows.length > FAULT_CHANGES_SHOWN });
  let before = null;
  try {
    for (let page = 0; page < PAGES; page++) {
      const got = await read({ limit: PER_PAGE, before, positions: true });
      if (!Array.isArray(got?.rows) || typeof got.unreadable === "string") return { unread: true };
      for (const entry of got.rows) {
        const at = Date.parse(entry?.at ?? "");
        if (at < from) return answer(false);
        // A write has two rows, what was asked and that it landed.
        if (!(at <= fault.since) || entry.action !== "write-applied" || typeof entry.kind !== "string" || !CHANGES.test(entry.kind) || NOT.has(entry.kind)) continue;
        rows.push({ at, what: `${entry.kind.charAt(0).toUpperCase()}${entry.kind.slice(1).replaceAll("-", " ")}${typeof entry.target === "string" && entry.target !== "" ? ` ${entry.target}` : ""}`.slice(0, 160), who: typeof entry.actor?.name === "string" ? entry.actor.name : null });
      }
      if (got.rows.length < PER_PAGE) return answer(false);
      before = got.positions?.at(-1) ?? null;
      if (before === null) return answer(true);
    }
    return answer(true);
  } catch { return { unread: true }; }
}
