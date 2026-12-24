/**
 * `GET /api/audit/export` (issue #1382): the audit page's filtered list as JSON lines, each row naming who kept it. An operator's,
 * as the page is. The page's own parser judges the query; a place, a row's own page and a message take no export.
 */
import { auditExportLines } from "./audit-all.mjs";
import { parseAuditQuery } from "./audit-view.mjs";
import { auditSources } from "./audit-sources.mjs";

export async function getAuditExport(ctx) {
  const parsed = parseAuditQuery(ctx.searchParams);
  if (parsed.refusal) return ctx.json(400, { error: parsed.refusal });
  const { before, past, seq, message } = parsed.query;
  if (before || past || seq || message) return ctx.json(400, { error: "an export takes the page's filters: whose, machine, who, role, action, outcome and q" });
  const deps = ctx.deps.pageDeps;
  if (typeof deps?.audit !== "function") return ctx.json(503, { error: "The audit log is not available in this console." });
  const now = ctx.deps.now();
  const sources = auditSources(deps, now);
  // The chain's files are read in one go, so a long export lets every other request in between its reads.
  const read = async (a) => (await new Promise((resolve) => void setImmediate(resolve)), sources.read(a));
  const lines = auditExportLines({ ...sources, read, query: parsed.query });
  let next;
  // The first page is read before anything is sent, so a failure there is an answer and not a file cut off. A log or a machine that
  // could not be read is no failure: the file holds the rest and its last line says what is missing.
  try { next = await lines.next(); } catch { return ctx.json(503, { error: "The audit log could not be read. Try again." }); }
  if (ctx.res.headersSent) return;
  const { res } = ctx;
  res.writeHead(200, { "content-type": "application/x-ndjson; charset=utf-8", "content-disposition": `attachment; filename="audit-${new Date(now).toISOString().slice(0, 10)}.jsonl"`, "cache-control": "no-store", "x-content-type-options": "nosniff" });
  try {
    for (; !next.done && !res.destroyed; next = await lines.next()) {
      if (!res.write(next.value)) await new Promise((resolve) => {
        const on = () => (res.off("drain", on), res.off("close", on), resolve());
        res.on("drain", on).on("close", on);
      });
    }
    res.end();
  } catch {
    // Cut off: a file that just ends would read as the whole log.
    res.destroy();
  } finally {
    await lines.return?.();
  }
}
