/**
 * A paid model pool check (issue #1108, the WorkModelsEditCalm card's Check): one minimal call to each candidate of one
 * trigger row's random pool, the way a job of that row reaches it: on the queue its jobs take (its `run.worker`'s, else
 * the shared one), so on a host that would run them (INT-MODEL-POOL-CHECK-JOB).
 * A person's action alone (`action-policy.mjs`, person): an agent token reads the check lines and starts nothing.
 *
 * THE PREVIEW reads the row as the triggers file holds it and says, for each candidate, whether it is called or left out:
 * left out where a free key read already says it cannot run (the page's own line, `poolChecksOf`), or where the runner's
 * cost guard could not admit its one call under the cap (`checkCallBoundMicros`, an upper bound on the guard's own). The
 * cap is the person's, or, left blank, the least that admits every candidate, to the cent. It holds that much per call in
 * each dollar window that applies, until the call settles. The row's digest rides the ticket and each job, so a row that
 * changes after the preview queues nothing (`enqueueModelPoolChecks`) or is refused at pickup as stale.
 */
import { automationName } from "@edgehero/pi-dispatch/automation-name";
import * as nodeFs from "node:fs";
import { WORKER_NAME_RE } from "@edgehero/pi-dispatch/config";
import { boundModelOf, checkCallBoundMicros } from "@edgehero/pi-dispatch/model-catalog";
import { readOverlayModels } from "@edgehero/pi-dispatch/model-endpoints";
import { planPoolCheck, POOL_CHECK_CAP_MAX_MICROS, poolCandidatesOf, poolRowDigest } from "@edgehero/pi-dispatch/model-pool-checks";
import { splitModelEntry } from "@edgehero/pi-dispatch/model-ref";
import { formatMicros, parseUsdMicros } from "@edgehero/pi-dispatch/money";
import { everythingPauseRefusal } from "@edgehero/pi-dispatch/pause-windows";
import { poolChecksOf } from "../models-view.mjs";
import { poolsIn } from "../pool-names.mjs";
import { readPauseWindows } from "../read-model.mjs";

/** The states a current free read gives (`poolCheckLine`): a candidate in one needs no paid call. */
const FREE_READ_STATES = Object.freeze(["can-run", "little-room", "budget-spent", "key-refused"]);
const usd = (micros) => `$${formatMicros(micros)}`;

/** The row and its pool, held to their rules before any read of the fleet. */
function rowOf(body, ctx) {
  const index = body?.index;
  if (!Number.isSafeInteger(index) || index < 0 || index > 9999) return { refusal: "index must be a row of the triggers file; nothing was queued" };
  let doc;
  try { doc = JSON.parse((ctx.fs ?? nodeFs).readFileSync(ctx.a.paths.triggersPath, "utf8")); }
  catch { return { refusal: "The triggers file could not be read here. Nothing was queued.", status: 503 }; }
  // Issue #1683: a shared pool's models, in each version the file holds, and its review's, as the worker's own check counts them.
  const row = doc?.triggers?.[index], asked = row?.run ? poolCandidatesOf(row.run, poolsIn(doc)) : { work: [], review: [] };
  const candidates = [...new Set([...asked.work, ...asked.review])];
  if (candidates.length === 0) return { refusal: `Row ${index + 1} has no random model pool. Nothing was queued.`, status: 404 };
  const worker = typeof row.run.worker === "string" && WORKER_NAME_RE.test(row.run.worker) ? row.run.worker : null;
  const called = automationName(row, index, () => `row ${index + 1}`);
  return { index, row, candidates, called, where: worker ? `on ${worker}, the one host ${called}'s jobs run on` : `on whichever host picks it up, as a job of ${called} would be` };
}

function capOf(body) {
  const raw = body?.capUsd;
  if (raw === undefined || raw === null || raw === "") return { blank: true };
  let micros;
  try { micros = parseUsdMicros(raw, "capUsd"); } catch { return { refusal: "Cap per call must be a dollar amount above 0, such as 0.05; nothing was queued" }; }
  if (micros > POOL_CHECK_CAP_MAX_MICROS) return { refusal: `Cap per call is at most ${usd(POOL_CHECK_CAP_MAX_MICROS)}: one check is one short call; nothing was queued` };
  return { micros };
}

/** Issue #1604: a check a person starts is refused inside a pause window over everything, instead of waiting unseen until it ends. */
function pausedNow(ctx) {
  const { windows } = readPauseWindows({ pauseWindowsPath: ctx.a.paths.pauseWindowsPath, fs: ctx.fs ?? nodeFs });
  const why = everythingPauseRefusal(windows ?? null, typeof ctx.now === "function" ? ctx.now() : Date.now());
  return why === null ? null : { refusal: `${why}. Nothing was queued. Check again when it ends, or change the window first.` };
}

export const POOL_CHECK_ACTIONS = [
  {
    name: "model-pool-check",
    kind: "model-pool-check",
    paid: true,
    bulk: false,
    needs: Object.freeze(["paths", "fleet"]),
    async preview(body, ctx) {
      // Every field read first, so what the preview takes is exactly its fields whichever one is refused.
      const cap = capOf(body);
      const r = rowOf(body, ctx);
      if (r.refusal) return r;
      if (cap.refusal) return cap;
      const paused = pausedNow(ctx);
      if (paused) return paused;
      let snapshot = null;
      try { snapshot = typeof ctx.a.fleet?.snapshot === "function" ? await ctx.a.fleet.snapshot() : null; } catch { snapshot = null; }
      const lines = poolChecksOf({ entry: r.row, candidates: r.candidates, snapshot, forwardEnv: String(ctx.a.env?.PI_FORWARD_ENV ?? "").split(",").map((n) => n.trim()).filter(Boolean) });
      let overlay = null;
      try { overlay = readOverlayModels(ctx.a.paths.globalPiDir ?? null); } catch { overlay = null; }
      const builtinModel = typeof ctx.a.builtinModel === "function" ? ctx.a.builtinModel : () => null;
      const plan = planPoolCheck(r.candidates, {
        capMicros: cap.blank ? null : cap.micros,
        // A current free read already says whether it can run: no call is needed for it.
        settled: (ref) => (FREE_READ_STATES.includes(lines.get(ref)?.state) ? `its free key read already says: ${lines.get(ref).text}` : null),
        boundOf: (ref) => {
          const parsed = splitModelEntry(ref);
          const model = parsed ? boundModelOf({ provider: parsed.provider, id: parsed.model }, { builtinModel, overlay }) : null;
          return model ? checkCallBoundMicros(model) : null;
        },
      });
      if (plan.refusal) return { refusal: `${plan.refusal[0].toUpperCase()}${plan.refusal.slice(1)}. Nothing was queued.` };
      const { capMicros, left } = plan;
      const admitted = plan.calls;
      if (admitted.length === 0) return { refusal: `No candidate of ${r.called} needs or can take a check now. ${left.join(". ")}. Nothing was queued.` };
      const n = admitted.length;
      return {
        target: `row ${r.index + 1} pool`,
        payload: { index: r.index, ...(r.called !== `row ${r.index + 1}` ? { called: r.called } : {}), rowDigest: poolRowDigest(r.row), capMicros, candidates: admitted.map((c) => c.ref) },
        reserve: { dollarsMicros: capMicros * n },
        summary: [
          `Check ${r.called}'s pool: ${n === 1 ? "1 call, to" : `${n} calls, one to each of`} ${admitted.map((c) => `${c.ref} (at most ${usd(c.bound)})`).join(", ")}`,
          ...(n > 1 ? [`Together they cost at most ${usd(admitted.reduce((sum, c) => sum + c.bound, 0))}, and hold ${usd(capMicros * n)} until they settle`] : []),
          ...left,
          `Each runs ${r.where}, and reaches its model the way that job does: the job image, the job's egress, and the key resolved as a job resolves it, run.secrets first, then the worker's own`,
          "Each waits for a free job slot, like a run, and holds it for the seconds the call takes",
          `Each holds ${usd(capMicros)} in each dollar window that applies until it settles; a one-word answer costs a fraction of a cent`,
          "A model whose check is still in line or running gets no second one",
          "Each result replaces that candidate's line on Models. A check never takes a candidate out of the pool, and a failed call cools nothing down",
          "Audited as model-pool-check",
        ],
      };
    },
    async apply(entry, ctx) {
      // A window that came on since the preview.
      const paused = pausedNow(ctx);
      if (paused) return { invalid: paused.refusal };
      const res = await ctx.a.rm.enqueueModelPoolChecks(entry.payload, { url: ctx.a.paths.valkeyUrl, triggersPath: ctx.a.paths.triggersPath, ticketDigest: entry.ticketDigest, fs: ctx.fs ?? nodeFs });
      if (res?.ok) return { ok: true, jobId: res.jobIds[0] ?? null, queue: res.queue ?? null };
      if (res?.unreachable) return { unreachable: true };
      return { invalid: res?.refusal ?? res?.invalid ?? "Nothing was queued.", ...(res?.partial ? { partial: true } : {}) };
    },
  },
];

export const POOL_CHECK_WRITE_RULES = {
  "model-pool-check": {
    fields: ["index", "capUsd"],
    danger: false,
    undo: () => "A check that started cannot be withdrawn; cancel a queued one from Runs",
    inverse: () => null,
    confirmLabel: (out) => `Check for up to ${usd(out.reserve?.dollarsMicros ?? 0)}`,
    done: (out) => `Queued ${out.payload.candidates.length} model pool check${out.payload.candidates.length === 1 ? "" : "s"} of ${out.payload.called ?? `row ${out.payload.index + 1}`}`,
  },
};
