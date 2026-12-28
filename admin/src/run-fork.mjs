/** Managed forks use current trigger policy and immutable run sources, never the target's moving canonical file. */
import { forkAskOf, forkBranch, FORK_THINKING_LEVELS } from "@edgehero/pi-dispatch/fork-job";
import { createHash, randomBytes } from "node:crypto";
import { join } from "node:path";
import { drawnModels, modelIdProblem, providerIdProblem, modelOnList, splitModelEntry } from "@edgehero/pi-dispatch/model-ref";
import { DEFAULT_MODEL, DEFAULT_PROVIDER } from "@edgehero/pi-dispatch/config";
import { canonicalJson } from "@edgehero/pi-dispatch/priorities";
import { formatMicros } from "@edgehero/pi-dispatch/money";
import { estimateReserve } from "@edgehero/pi-dispatch/reserve-estimate";
import { poolOfJob } from "./pool-names.mjs";
import { ALREADY_MATCH, planRerun, enqueueRerun, queuedAlreadyOn, waitsForConditions } from "./job-actions.mjs";

const JOB_RE = /^[A-Za-z0-9._:-]{1,200}$/;
const ENTRY_RE = /^[A-Za-z0-9_-]{1,128}$/;
export { FORK_THINKING_LEVELS };

/** Issue #1360: how long the page reuses that a run's saved files are there: a list of points is read again on every load, and git is asked. */
const BASE_KEPT_MS = 30_000;
const baseKept = new Map();
/**
 * Whether the files a run started from are gone, which every point of it needs and the list alone does not tell: asked by the first
 * point a person could pick. The refusal's code, or null: what is wrong with one point alone is its own preview's to say.
 */
async function forkBaseRefusal(store, { jobId, source, dir, now }) {
  const entry = source.entries.find((e) => e.positions?.length);
  if (!entry || typeof store.readPoint !== "function") return null;
  const key = `${dir}\0${jobId}\0${source.sourceDigest}`;
  const hit = dir === null ? undefined : baseKept.get(key);
  if (hit && now() - hit.at < BASE_KEPT_MS && now() >= hit.at) return hit.refusal;
  const got = await store.readPoint({ runId: jobId, entryId: entry.id, position: entry.positions[0], sourceDigest: source.sourceDigest });
  const refusal = got.refused === "fork-source-base-missing" ? got.refused : null;
  if (dir !== null && (got.ok || got.refused)) {
    if (baseKept.size >= 64) baseKept.delete(baseKept.keys().next().value);
    baseKept.set(key, { at: now(), refusal });
  }
  return refusal;
}

export async function readForkPoints({ jobId, env = {}, now = Date.now, store = null, entry, position, sourceDigest } = {}) {
  if (typeof jobId !== "string" || !JOB_RE.test(jobId)) return { refusal: "fork-source-invalid-run" };
  const dir = store ? null : env.PI_SESSIONS_DIR;
  if (!store) {
    if (!env.PI_SESSIONS_DIR) return { refusal: "fork-source-store-unset" };
    const { createForkStore } = await import("@edgehero/pi-dispatch/fork-store");
    store = createForkStore({ dir: join(env.PI_SESSIONS_DIR, ".fork-sources"), now });
  }
  const got = await store[entry ? "readPoint" : "read"]({ runId: jobId, ...(entry ? { entryId: entry, position } : {}), ...(sourceDigest ? { sourceDigest } : {}) });
  if (!got.ok) return { refusal: got.refused ?? "fork-source-unavailable" };
  if (got.manifest.venue === "openshell") return { refusal: "openshell-fork-unsupported" };
  const missing = entry ? null : await forkBaseRefusal(store, { jobId, source: got, dir, now });
  return missing === null ? got : { refusal: missing };
}

/**
 * Whether what a re-run would start (`judgeRerun`'s answer, or a re-run plan) can be forked, before anybody chose a point, a
 * model or a message (issue #1360): `planRunFork`'s judgement, which the run page asks too before it offers the form. Its
 * saved session is the other half (`readForkPoints`). `{ refusal }`, or `{ digest, provider, model, models }`: the policy it
 * would run under, the model it has where nobody picks one, and the list a pick must be on (null for none).
 *
 * Issue #1619: a fork runs on one model, so of an automation that draws one from a pool it has the model the run drew (`drawn`, null
 * where its record does not say), and a pick is one of the pool that the allowed list still holds. `pool` is true of it.
 */
export async function judgeFork({ kind, forge, job, neverStarted, drawn = null }, { triggersPath, fs, overlay, env, policyDigestFn, pools = null } = {}) {
  if (neverStarted === true) return { refusal: "fork-never-started" };
  if (kind !== "forge" || job?.target?.type !== "issue") return { refusal: "fork-target-unsupported" };
  if (job.replica !== undefined || job.replicas !== undefined) return { refusal: "fork-replicas-unsupported" };
  if (job.awaitInput === true) return { refusal: "fork-await-input-unsupported" };
  const checkPolicy = policyDigestFn ?? (await import("@edgehero/pi-dispatch/fork-policy")).forkPolicyDigest;
  const policy = await checkPolicy({ triggersPath, job: { ...job, kind: forge }, fs });
  if (!policy.ok) return { refusal: policy.refused ?? "fork-policy-unavailable" };
  const allowed = job.models ?? (env?.PI_ALLOWED_MODELS ? env.PI_ALLOWED_MODELS.split(",") : null);
  // Issue #1683: a shared pool allows its own models, so a pick is one of them whatever the deployment's list says.
  const shared = poolOfJob(job, pools);
  if (shared !== null) {
    if (shared.unread) return { refusal: "fork-policy-unavailable" };
    if (shared.missing) return { refusal: "model-pool-unknown" };
    return { digest: policy.digest, pool: true, provider: drawn?.provider ?? null, model: drawn?.model ?? null, models: [...shared.candidates] };
  }
  if (job.modelSelection !== undefined) {
    const models = job.modelSelection.candidates.filter((ref) => { const { provider, model } = splitModelEntry(ref); return modelOnList(allowed, provider, model); });
    return models.length === 0 ? { refusal: "fork-pool-not-allowed" } : { digest: policy.digest, pool: true, provider: drawn?.provider ?? null, model: drawn?.model ?? null, models };
  }
  return { digest: policy.digest, provider: job.provider || overlay?.provider || env?.PI_PROVIDER || DEFAULT_PROVIDER, model: job.model || overlay?.model || env?.PI_MODEL || DEFAULT_MODEL, models: allowed };
}

/** What a fork of a pool run may use: the one model it runs on and the auxiliary ones, as the job its pool draws may. Nothing changes without a pool. */
const narrowed = (fork, job, provider, model) => (fork.pool === true ? { models: drawnModels(`${provider}/${model}`, job.auxiliaryModels) } : {});

/**
 * What the run page says of a fork nobody has filled in yet (issue #1360), from `judgeFork`'s own answer: `{ refusal }`, or its model,
 * the list a pick must be on, whether that model is on it (`listed`; the planner refuses one that is not, so the form then asks for
 * a pick), and what the fork's preview will say it holds. `model` is null for a pool whose draw the run's record does not say.
 */
export function forkFormOf(judged, fork, deps = {}) {
  if (fork.refusal) return { refusal: fork.refusal };
  if (fork.model === null) return { model: null, models: fork.models, listed: false, reserve: null };
  const { thinkingLevel: _level, modelSelection: _pool, ...base } = judged.job;
  const reserve = estimateReserve({ ...base, provider: fork.provider, model: fork.model, ...narrowed(fork, base, fork.provider, fork.model) }, deps);
  if (reserve.invalid) return { refusal: "fork-reserve-invalid" };
  const listed = modelOnList(fork.models, fork.provider, fork.model);
  return { model: `${fork.provider}/${fork.model}`, models: fork.models, listed, reserve: listed ? reserve : null };
}

/**
 * A run like this fork that is queued or running, for its preview (issue #1360): `queuedAlready`'s answer over the queues it and
 * its item's runs stand in, with `same` for the very same fork (`forkAskOf`), which the queue takes once in ten minutes.
 */
async function forkAlready(job, kind, names, deps) {
  if (typeof deps.url !== "string") return { unchecked: true, why: "unread" };
  const like = ALREADY_MATCH.forge({ kind, repo: job.repo, target: job.target, flow: job.flow });
  const ask = forkAskOf(job);
  let same = null;
  const got = await (deps.alreadyFn ?? queuedAlreadyOn)({ url: deps.url, names, ...(deps.queueFn ? { queueFn: deps.queueFn } : {}), ...(deps.parseConnectionFn ? { parseConnectionFn: deps.parseConnectionFn } : {}), match: (queued, state) => {
    if (!like(queued)) return false;
    if (queued.data.fork && forkAskOf(queued.data) === ask) {
      same ??= { jobId: String(queued.id), queuedAt: Number.isFinite(queued.timestamp) ? queued.timestamp : null, same: true };
      // Issue #1602: the worker ends a second one that meets it there.
      if (waitsForConditions(queued, state)) same.waits = true;
    }
    return true;
  } });
  return same ?? got;
}

/**
 * Preview and pickup validate separately: a ticket must not freeze privileges the trigger has since withdrawn. With the plan come
 * `already`, a run like it that is queued or running (never looked for at Confirm, `lookAlready: false`), and `goesOnUnread`, as
 * the re-run's planner gives them.
 */
export async function planRunFork({ jobId, entry, position = "before", provider, model, thinking, message, forkId, sourceDigest, maxCostUsd, ...deps } = {}) {
  if (typeof entry !== "string" || !ENTRY_RE.test(entry)) return { refusal: "fork-entry-invalid" };
  if (position !== "before" && position !== "at") return { refusal: "fork-position-invalid" };
  if (provider != null && provider !== "" && providerIdProblem(provider)) return { refusal: "fork-provider-invalid" };
  if (model != null && model !== "" && modelIdProblem(model)) return { refusal: "fork-model-invalid" };
  if (thinking != null && thinking !== "" && !FORK_THINKING_LEVELS.includes(thinking)) return { refusal: "fork-thinking-invalid" };
  if (message != null && (typeof message !== "string" || Buffer.byteLength(message, "utf8") > 16_384 || message.includes("\0"))) return { refusal: "fork-message-invalid" };
  const source = await (deps.readSource ?? readForkPoints)({ jobId, entry, position, sourceDigest, env: deps.env, now: deps.now, store: deps.store });
  if (!source.ok) return source;
  const got = await (deps.planRerunFn ?? planRerun)({ ...deps, jobId, lookAlready: false });
  if (!got.plan) return got;
  // What the run drew is the judgement's to read, and no part of what is queued.
  const { drawn, ...p } = got.plan;
  const judged = await judgeFork({ ...p, drawn }, deps);
  if (judged.refusal) return judged;
  const id = forkId ?? (deps.random ?? randomBytes)(16).toString("hex");
  if (!/^[0-9a-f]{32}$/.test(id)) return { refusal: "fork-id-invalid" };
  // The paid preview names one model. Freeze it in both queue data and the confirmation request so a later
  // settings change cannot substitute another model between the preview, confirm and worker pickup.
  const effectiveProvider = provider || judged.provider;
  const effectiveModel = model || judged.model;
  // Issue #1409: the trigger's `run.thinkingLevel` rides the re-run plan, and a fork does not take it. A fork's level is the
  // one a person picks here, checked strictly against its one frozen model (`INT-MANAGED-FORK-CONTRACT`); with none picked
  // it continues at the level its source transcript holds, which is the trigger's level as pi clamped it for the source's
  // model. Kept, the trigger's level would turn into a strict choice nobody made. The worker's skew check exempts a fork.
  // Issue #1619: nor does it take the pool, which the worker refuses beside a model of the job's own. Its trigger's digest
  // (`forkPolicy`) still covers the pool, so one that changed before the pickup refuses the fork.
  const { thinkingLevel: _triggerLevel, modelSelection: _pool, ...base } = p.job;
  const { thinkingLevel: _triggerShown, modelSelection: _poolShown, ...shown } = p.runFields ?? {};
  if (judged.pool === true && !modelOnList(judged.models, effectiveProvider, effectiveModel)) {
    const why = effectiveProvider === null || effectiveModel === null ? "its automation draws one of several models, and the run's record does not say which it drew"
      : provider || model ? `${effectiveProvider}/${effectiveModel} is not one its automation may draw` : `the run drew ${effectiveProvider}/${effectiveModel}, which its automation may no longer draw`;
    return { refusal: `Pick the model the fork runs on: ${why}. It can be ${judged.models.join(", ")}. Nothing was queued` };
  }
  const own = narrowed(judged, base, effectiveProvider, effectiveModel);
  const job = { ...base, provider: effectiveProvider, model: effectiveModel, ...own, ...(maxCostUsd !== undefined ? { maxCostUsd } : {}), ...(thinking ? { thinkingLevel: thinking } : {}), fork: { id, fromJob: jobId, fromEntry: entry, position, sourceDigest: source.manifest.sourceDigest, rootKey: source.manifest.sessionKey, ...(message ? { message } : {}) } };
  job.forkPolicy = judged.digest;
  if (!modelOnList(judged.models, effectiveProvider, effectiveModel)) return { refusal: "model-not-allowed" };
  const reserve = estimateReserve(job, deps);
  if (reserve.invalid) return { refusal: reserve.invalid };
  job.forkReserveMicros = reserve.dollarsMicros;
  // The hold shown at preview is also a per-job ceiling. Deployment defaults may narrow it later,
  // but a wider default must never widen what this confirmation authorized.
  if (Number.isSafeInteger(reserve.capMicros) && reserve.capMicros > 0) job.maxCostUsd = formatMicros(reserve.capMicros);
  const queue = source.manifest.hostQueue ?? p.queue;
  const request = { jobId, entry, position, provider: effectiveProvider, model: effectiveModel, ...(job.maxCostUsd !== undefined ? { maxCostUsd: job.maxCostUsd } : {}), ...(thinking ? { thinking } : {}), ...(message ? { message } : {}), forkId: id, sourceDigest: source.manifest.sourceDigest };
  return { plan: { ...p, queue, branch: forkBranch(job), job, request, sourceDigest: source.manifest.sourceDigest, policyDigest: policyDigest(job, reserve), reserve, runFields: { ...shown, ...own, maxCostUsd: job.maxCostUsd ?? null, model: effectiveProvider && effectiveModel ? `${effectiveProvider}/${effectiveModel}` : effectiveModel } }, already: deps.lookAlready === false ? null : await forkAlready(job, p.forge, [...new Set([p.queue, queue])], deps), ...(got.goesOnUnread === true ? { goesOnUnread: true } : {}) };
}

function policyDigest(job, reserve) {
  const { fork, trigger, ...policy } = job;
  return createHash("sha256").update(canonicalJson({ ...policy, trigger: { ...trigger, deliveryId: null }, reserve })).digest("hex");
}

/** `goesOnUnread` is whether the preview said that it could not read whether the run still goes on. */
export async function enqueueRunFork(plan, { goesOnUnread = false, ...deps } = {}) {
  if (!plan?.request || !plan?.job?.fork) return { refusal: "not a fork plan" };
  const checked = await (deps.planForkFn ?? planRunFork)({ ...deps, ...plan.request, lookAlready: false });
  if (checked.unread === true) return { unreachable: checked.refusal };
  // It was read at the preview and is not now: the person was not told that this may be a second run beside it.
  if (checked.goesOnUnread === true && goesOnUnread !== true) return { unreachable: true };
  if (!checked.plan) return checked;
  if (checked.plan.policyDigest !== plan.policyDigest || checked.plan.queue !== plan.queue) return { refusal: "the trigger or fork destination changed since the preview; preview again" };
  return (deps.enqueueFn ?? enqueueRerun)(plan, deps);
}
