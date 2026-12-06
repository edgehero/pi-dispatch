/** Fresh producer admission for model-requested local starts (#766). No persona or request rationale is authority. */
import { ALLOWANCE_UNREAD } from "./read-model.mjs";

export function paidStartEnvironment(env, grantsEnv) {
  const roots = grantsEnv?.PI_DISPATCH_RUN_ROOTS;
  const hourly = grantsEnv?.PI_DISPATCH_RUN_PER_HOUR;
  if (typeof roots !== "string" || !roots.trim() || typeof hourly !== "string" || !/^\d+$/.test(hourly) || !Number.isSafeInteger(Number(hourly))) return { refusal: "Agent starts require explicit PI_DISPATCH_RUN_ROOTS and PI_DISPATCH_RUN_PER_HOUR in this process's environment." };
  return { env: { ...env, PI_DISPATCH_RUN_ROOTS: roots, PI_DISPATCH_RUN_PER_HOUR: hourly } };
}

export async function checkAgentRerun(plan, { rm, env, grantsEnv, now, consumeRate = false } = {}) {
  if (!["local", "cron"].includes(plan?.kind)) return { refusal: "A forge rerun is person-only; agent reruns are local or cron runs." };
  const job = plan.job;
  if (!job || job.command !== undefined || job.portfolio === true || job.roadmap !== undefined) return { refusal: "Command, portfolio and roadmap runs cannot be started by an agent." };
  const granted = paidStartEnvironment(env, grantsEnv);
  if (granted.refusal) return granted;
  const result = await rm.checkDispatchRun({ folder: job.folder, flow: job.flow, aiInvoked: true, consumeRate, env: granted.env, now });
  // The count against the hour was sent and not answered (issue #961): nothing was queued, and nothing is given back.
  if (result.allowanceMayBeUsed) return { refusal: "Nothing was queued. The paid-start allowance was sent this start and did not answer, so one start of this hour may have been used.", partial: true };
  if (result.refused) return { refusal: result.refused };
  // Valkey did not answer the hour's allowance, with nothing counted: the one sentence for it (issue #987), which Fire
  // now and the `run-enqueue` preview say too. It had words of its own here, "The paid-start admission could not read
  // its shared allowance.", which did not say that nothing was queued.
  if (result.unreachable) return { refusal: ALLOWANCE_UNREAD };
  return { ok: true };
}
