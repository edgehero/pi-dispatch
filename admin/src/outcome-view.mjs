/**
 * What became of a run's work, as the console reads it (issue #1308, `INT-RUN-OUTCOME`). Nothing here writes, and nothing here
 * asks a forge: a worker follows the run and keeps the record, and this reads it with the console's own bound.
 */
import { cleanOutcome } from "@edgehero/pi-dispatch/outcome-record";
import { makeOutcomeStore } from "@edgehero/pi-dispatch/outcome-store";

export function makeOutcomeService({ redis }) {
  const store = makeOutcomeStore({ redis });
  return {
    /** One run's record: `{ record }` (null for a run nobody followed), `{ newer: true }`, or `{ unread: true }`. */
    async run(id) {
      try { return await store.get(id); } catch { return { unread: true }; }
    },
    /** Which of these runs left their branch as it was, as a set of ids. A run nobody followed, or whose record could not be read, is not in it. */
    async unchanged(ids) {
      try { return new Set((await store.getMany(ids)).filter((o) => o?.change === "none").map((o) => o.runId)); } catch { return new Set(); }
    },
  };
}

/**
 * The `outcome` of a run's document, the same for an operator, a viewer and an agent: null for a run nobody followed,
 * `{ unread: true }` where Valkey did not answer and `{ newer: true }` for a newer pi-dispatch's record, neither of which is
 * "nothing happened"; else the record rebuilt from its contract, which holds closed words, counts, times and commits alone.
 * The run's id and repository are left to the document's own `run`.
 */
export function outcomeFactOf(got) {
  if (got?.newer === true) return { newer: true };
  if (got === null || typeof got !== "object" || got.unread === true || !("record" in got)) return { unread: true };
  if (got.record === null) return null;
  const record = cleanOutcome(got.record);
  if (record === null) return { unread: true };
  const { v: _v, runId: _runId, repo: _repo, kind: _kind, ...facts } = record;
  return facts;
}
